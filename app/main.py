import sys
import os
import re
import time
import uuid
import subprocess
import platform
import asyncio
import threading
import math
from contextlib import suppress, asynccontextmanager
from typing import List, Optional, Tuple, Dict, Any, Literal
from datetime import datetime
from urllib.parse import quote

from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.gzip import GZipMiddleware
from pydantic import BaseModel, Field, field_validator, model_validator
from PIL import Image, UnidentifiedImageError

from app.converter import (
    inspect_pdf, convert_pdf_to_docx, create_zip_archive,
    render_pdf_page, edit_pdf as edit_pdf_legacy,
)
from app.image_tools import convert_to_ico, convert_image_format, remove_background
from app.pdf_merge import merge_pdfs
from app.pdf_editor import inspect_editor_page, render_editor_page, edit_pdf
from app.pdf_tools import split_pdf, compress_pdf, pdf_to_images, images_to_pdf
from app.updater import (
    APP_VERSION,
    APP_REPO,
    check_for_update,
    download_and_launch_installer,
)

if getattr(sys, "frozen", False):
    BASE_DIR = os.path.dirname(sys.executable)
    if hasattr(sys, "_MEIPASS"):
        STATIC_DIR = os.path.join(sys._MEIPASS, "app", "static")
    else:
        STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
else:
    BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")

UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
CONVERTED_DIR = os.path.join(BASE_DIR, "converted_files")

os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(CONVERTED_DIR, exist_ok=True)

# Límites de seguridad y caducidad para despliegue
MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024  # Límite de 50 MB por archivo
FILE_MAX_AGE_SECONDS = 3600  # 1 hora de vida máxima en servidor para privacidad total
MAX_IMAGE_PIXELS = 12_000_000
WORK_LOCK = threading.RLock()
# En escritorio aprovechamos los núcleos disponibles para mayor rendimiento; en Render limitamos a 1
CONCURRENCY_SEMAPHORE = threading.Semaphore(min(4, max(2, (os.cpu_count() or 2) // 2))) if not os.environ.get("RENDER") else None


def _serialized_work(function, *args, **kwargs):
    # Un solo trabajo pesado a la vez evita picos de memoria y carreras en el sistema de archivos.
    with WORK_LOCK:
        return function(*args, **kwargs)


async def run_heavy(function, *args, **kwargs):
    return await asyncio.to_thread(_serialized_work, function, *args, **kwargs)


@asynccontextmanager
async def lifespan(application):
    await run_heavy(cleanup_expired_files)
    task = asyncio.create_task(periodic_cleanup_loop())
    try:
        yield
    finally:
        from app.media_tools import jobs
        jobs.cancel_all()
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task

APP_EXIT_HANDLER = None

app = FastAPI(
    title="DocuMorph Pro",
    description="Conversor profesional y privado de PDF a documentos Word (.docx)",
    version=APP_VERSION,
    lifespan=lifespan,
)

app.add_middleware(GZipMiddleware, minimum_size=1000)


@app.exception_handler(RequestValidationError)
async def invalid_request_handler(request: Request, exc: RequestValidationError):
    # Evita devolver NaN/Infinity o imágenes completas en los errores de entrada.
    details = [{key: error[key] for key in ("type", "loc", "msg") if key in error}
               for error in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": details})

# In-memory registry of uploaded files scoped by session
UPLOADED_FILES: Dict[str, Dict[str, Any]] = {}


# ============================================================
# FUNCIONES DE SEGURIDAD Y AISLAMIENTO DE SESIÓN ANÓNIMA
# ============================================================

def sanitize_filename(filename: str, fallback_ext: str = "") -> str:
    """
    Sanitiza nombres de archivo para prevenir ataques de Path Traversal (ej. ../../)
    y caracteres peligrosos en el sistema de archivos.
    """
    if not filename:
        return f"documento_{uuid.uuid4().hex[:8]}{fallback_ext}"
    clean = filename.replace("\\", "/").rsplit("/", 1)[-1]
    clean = re.sub(r'[\\/*?:"<>|\x00-\x1f]', "_", clean).strip()
    if fallback_ext and clean.lower().endswith(fallback_ext.lower()):
        clean = clean[:-len(fallback_ext)]
    clean = clean.strip(". ")
    if not clean:
        clean = "documento" if fallback_ext else f"documento_{uuid.uuid4().hex[:8]}"
    if re.match(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", clean, re.I):
        clean = "_" + clean
    if fallback_ext:
        return clean[:180 - len(fallback_ext)] + fallback_ext
    return clean[:180]


def get_or_create_session(request: Request, response: Response) -> str:
    """
    Identifica la sesión privada anónima del usuario (sin registro).
    Lee la cookie 'documorph_session' o el encabezado 'x-session-id'.
    Si no existe o no es válida, genera una nueva clave criptográficamente segura.
    """
    sid = None
    header_sid = request.headers.get("x-session-id")
    if header_sid and re.match(r"^[a-zA-Z0-9_\-]{16,64}$", header_sid):
        sid = header_sid
    else:
        cookie_sid = request.cookies.get("documorph_session")
        if cookie_sid and re.match(r"^[a-zA-Z0-9_\-]{16,64}$", cookie_sid):
            sid = cookie_sid

    if not sid:
        sid = uuid.uuid4().hex

    # Los enlaces e imágenes del navegador envían cookies, pero no X-Session-ID.
    # Sincronizar ambos evita perder la sesión al descargar o previsualizar.
    if request.cookies.get("documorph_session") != sid:
        response.set_cookie(
            key="documorph_session",
            value=sid,
            max_age=30 * 24 * 3600,
            httponly=True,
            secure=request.url.scheme == "https" or bool(os.environ.get("RENDER")),
            samesite="lax"
        )
    return sid


def get_session_dirs(session_id: str) -> Tuple[str, str]:
    """
    Retorna las rutas aisladas para subidas y conversiones de este usuario específico.
    Cada usuario anónimo tiene su propia carpeta aislada e inaccesible para los demás.
    """
    safe_sid = re.sub(r"[^a-zA-Z0-9_\-]", "", session_id)[:64]
    user_upload = os.path.join(UPLOAD_DIR, safe_sid)
    user_converted = os.path.join(CONVERTED_DIR, safe_sid)
    os.makedirs(user_upload, exist_ok=True)
    os.makedirs(user_converted, exist_ok=True)
    return user_upload, user_converted


def cleanup_all_temp_files():
    """
    Elimina todos los archivos y subcarpetas temporales de uploads y converted_files,
    garantizando que no quede ningún rastro personal al iniciar o cerrar la aplicación.
    """
    for base in [UPLOAD_DIR, CONVERTED_DIR]:
        if not os.path.exists(base):
            continue
        for root, dirs, files in os.walk(base, topdown=False):
            for f in files:
                fp = os.path.join(root, f)
                with suppress(Exception):
                    os.remove(fp)
            for d in dirs:
                dp = os.path.join(root, d)
                with suppress(Exception):
                    os.rmdir(dp)
    UPLOADED_FILES.clear()


def cleanup_expired_files():
    """
    Elimina archivos temporales y convertidos caducados y elimina carpetas de sesión vacías
    para proteger la privacidad de los usuarios y evitar que se llene el disco en Render.
    """
    now = time.time()
    for base in [UPLOAD_DIR, CONVERTED_DIR]:
        if not os.path.exists(base):
            continue
        for root, dirs, files in os.walk(base, topdown=False):
            for f in files:
                fp = os.path.join(root, f)
                try:
                    if os.path.isfile(fp) and (now - os.path.getmtime(fp)) > FILE_MAX_AGE_SECONDS:
                        os.remove(fp)
                except Exception:
                    pass
            for d in dirs:
                dp = os.path.join(root, d)
                try:
                    if not os.listdir(dp):
                        os.rmdir(dp)
                except Exception:
                    pass
    for file_id, data in list(UPLOADED_FILES.items()):
        if not os.path.isfile(data["path"]):
            UPLOADED_FILES.pop(file_id, None)


async def periodic_cleanup_loop():
    """Ejecuta limpieza automática cada 30 minutos en segundo plano."""
    while True:
        await asyncio.sleep(1800)
        try:
            await run_heavy(cleanup_expired_files)
        except Exception:
            pass


# ============================================================
# MODELOS DE DATOS
# ============================================================

class ConvertRequest(BaseModel):
    file_id: str
    page_range: Optional[str] = None
    custom_name: Optional[str] = None
    force_ocr: bool = False
    apa_mode: bool = False
    exact_mode: bool = False


class BatchConvertRequest(BaseModel):
    items: List[ConvertRequest] = Field(min_length=1, max_length=20)
    create_zip: bool = True
    apa_mode: bool = False
    exact_mode: bool = False


class MergePDFRequest(BaseModel):
    file_ids: List[str] = Field(min_length=2, max_length=20)
    custom_name: Optional[str] = Field(default=None, max_length=180)

    @field_validator("file_ids")
    @classmethod
    def validate_file_ids(cls, value):
        if any(not 1 <= len(file_id) <= 128 for file_id in value):
            raise ValueError("Identificador de archivo inválido.")
        return value


class PDFEditOperation(BaseModel):
    kind: Literal["text", "highlight", "rectangle", "redact", "replace_text"]
    page: int = Field(ge=1, strict=True)
    rect: List[float] = Field(min_length=4, max_length=4)
    text: Optional[str] = Field(default=None, max_length=1000)
    font_size: Optional[float] = Field(default=None, ge=4, le=144, allow_inf_nan=False)
    color: Optional[str] = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    span_id: Optional[str] = Field(default=None, min_length=1, max_length=200)

    @field_validator("rect")
    @classmethod
    def validate_rect(cls, value):
        if any(not math.isfinite(coord) or not 0 <= coord <= 1 for coord in value):
            raise ValueError("El área debe usar coordenadas entre 0 y 1.")
        if value[0] >= value[2] or value[1] >= value[3]:
            raise ValueError("Selecciona un área con ancho y alto mayores que cero.")
        return value

    @model_validator(mode="after")
    def validate_text_operation(self):
        if self.kind in {"text", "replace_text"} and (self.text is None or not self.text.strip()):
            raise ValueError("Escribe el texto que deseas insertar.")
        if self.kind == "replace_text" and not self.span_id:
            raise ValueError("Selecciona un texto del PDF para reemplazarlo.")
        return self


class EditPDFRequest(BaseModel):
    file_id: str = Field(min_length=1, max_length=128)
    custom_name: Optional[str] = Field(default=None, max_length=180)
    operations: List[PDFEditOperation] = Field(min_length=1, max_length=200)


class PagePreviewRequest(BaseModel):
    file_id: str = Field(min_length=1, max_length=128)
    page_index: int = Field(default=0, ge=0, strict=True)
    dpi: int = Field(default=140, ge=72, le=250, strict=True)


class PageAnnotationItem(BaseModel):
    page_index: int = Field(ge=0, strict=True)
    rotation: int = Field(default=0, ge=-360, le=360, strict=True)
    texts: List[Dict[str, Any]] = Field(default_factory=list, max_length=500)
    drawings: List[Dict[str, Any]] = Field(default_factory=list, max_length=500)
    rectangles: List[Dict[str, Any]] = Field(default_factory=list, max_length=500)
    images: List[Dict[str, Any]] = Field(default_factory=list, max_length=25)

    @field_validator("rotation")
    @classmethod
    def validate_rotation(cls, value):
        if value % 90:
            raise ValueError("La rotación debe ser un múltiplo de 90 grados.")
        return value


class EditPdfRequest(BaseModel):
    file_id: str = Field(min_length=1, max_length=128)
    custom_name: Optional[str] = Field(default=None, max_length=180)
    page_annotations: List[PageAnnotationItem] = Field(default_factory=list, max_length=200)
    deleted_pages: List[int] = Field(default_factory=list, max_length=2000)

    @field_validator("deleted_pages", mode="before")
    @classmethod
    def validate_deleted_pages(cls, value):
        if not isinstance(value, list) or any(type(page) is not int or page < 0 for page in value):
            raise ValueError("Los índices de página deben ser enteros mayores o iguales a cero.")
        return value


class SplitPDFRequest(BaseModel):
    file_id: str = Field(min_length=1, max_length=128)
    mode: Literal["extract", "each"] = "extract"
    page_range: Optional[str] = Field(default=None, max_length=200)
    custom_name: Optional[str] = Field(default=None, max_length=180)


class CompressPDFRequest(BaseModel):
    file_id: str = Field(min_length=1, max_length=128)
    level: Literal["low", "medium", "high"] = "medium"
    custom_name: Optional[str] = Field(default=None, max_length=180)


class PDFToImagesRequest(BaseModel):
    file_id: str = Field(min_length=1, max_length=128)
    image_format: Literal["jpg", "png"] = "jpg"
    dpi: int = Field(default=150, ge=72, le=300, strict=True)
    page_range: Optional[str] = Field(default=None, max_length=200)
    custom_name: Optional[str] = Field(default=None, max_length=180)


# ============================================================
# RUTAS DE LA API
# ============================================================

@app.get("/healthz")
async def health_check():
    return {"status": "ok", "app": "DocuMorph Pro"}


@app.get("/api/app-info")
async def app_info():
    return {
        "app": "DocuMorph Pro",
        "version": APP_VERSION,
        "repo": APP_REPO,
        "releases_url": f"https://github.com/{APP_REPO}/releases",
    }


@app.get("/api/update/check")
async def api_check_update():
    try:
        return await asyncio.to_thread(check_for_update)
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/update/install")
async def api_install_update():
    def _exit_app():
        if callable(APP_EXIT_HANDLER):
            APP_EXIT_HANDLER()
        else:
            os._exit(0)

    try:
        return await asyncio.to_thread(download_and_launch_installer, _exit_app)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

@app.get("/api/check-ai")
def check_ai():
    import importlib.util
    installed = []
    for pkg in ["rembg", "onnxruntime", "torch", "torchvision", "mediapipe", "cv2"]:
        try:
            if importlib.util.find_spec(pkg) is not None:
                installed.append(pkg)
        except ImportError:
            pass
    return {"installed": installed}


async def save_upload(file: UploadFile, destination: str):
    total = 0
    try:
        with open(destination, "wb") as buffer:
            while chunk := await file.read(64 * 1024):
                total += len(chunk)
                if total > MAX_FILE_SIZE_BYTES:
                    raise HTTPException(status_code=413, detail="El archivo supera el límite de 50 MB.")
                buffer.write(chunk)
        if total == 0:
            raise HTTPException(status_code=400, detail="El archivo está vacío.")
    except BaseException:
        if os.path.isfile(destination):
            os.remove(destination)
        raise
    finally:
        await file.close()


@app.post("/api/upload")
async def upload_files(request: Request, response: Response, files: List[UploadFile] = File(...)):
    if len(files) > 20:
        raise HTTPException(status_code=400, detail="Selecciona un máximo de 20 archivos por lote.")
    session_id = get_or_create_session(request, response)
    user_upload, _ = get_session_dirs(session_id)
    results = []
    for file in files:
        safe_name = sanitize_filename(file.filename or "documento.pdf", fallback_ext=".pdf")
        file_id = str(uuid.uuid4())
        file_path = os.path.join(user_upload, f"{file_id}_{safe_name}")
        try:
            await save_upload(file, file_path)
            with open(file_path, "rb") as stream:
                if not stream.read(5).startswith(b"%PDF-"):
                    raise ValueError("El archivo subido no es un documento PDF válido.")
            info = await run_heavy(inspect_pdf, file_path, original_filename=safe_name)
            if info["is_encrypted"]:
                raise ValueError("El PDF está protegido con contraseña. Desbloquéalo antes de convertirlo.")
            if not info["total_pages"]:
                raise ValueError("El PDF no contiene páginas.")
            info.update(file_id=file_id, original_filename=safe_name)
            UPLOADED_FILES[file_id] = {
                "session_id": session_id, "path": file_path,
                "original_name": safe_name, "info": info,
            }
            results.append(info)
        except HTTPException as exc:
            if exc.status_code == 413:
                raise
            results.append({"filename": safe_name, "error": exc.detail})
        except Exception as exc:
            if os.path.isfile(file_path):
                os.remove(file_path)
            results.append({"filename": safe_name, "error": str(exc)})
    return {"files": results}


@app.delete("/api/upload/{file_id}")
async def delete_uploaded_file(file_id: str, request: Request, response: Response):
    """Elimina inmediatamente un archivo subido del disco al quitarlo de la cola."""
    session_id = get_or_create_session(request, response)
    user_upload, _ = get_session_dirs(session_id)
    file_data = UPLOADED_FILES.get(file_id)
    if file_data and file_data.get("session_id") == session_id:
        path = file_data.get("path")
        if path and os.path.isfile(path):
            with suppress(Exception):
                os.remove(path)
        UPLOADED_FILES.pop(file_id, None)
    elif os.path.exists(user_upload):
        for entry in os.scandir(user_upload):
            if entry.name.startswith(file_id):
                with suppress(Exception):
                    os.remove(entry.path)
    return {"status": "success", "deleted": file_id}


@app.post("/api/upload/clear")
async def clear_uploaded_queue(request: Request, response: Response):
    """Vacía todos los archivos subidos temporales de la sesión actual."""
    session_id = get_or_create_session(request, response)
    user_upload, _ = get_session_dirs(session_id)
    for fid, data in list(UPLOADED_FILES.items()):
        if data.get("session_id") == session_id:
            UPLOADED_FILES.pop(fid, None)
    if os.path.exists(user_upload):
        await asyncio.to_thread(clear_session_files, user_upload)
    return {"status": "success"}


@app.post("/api/convert")
async def convert_single(
    req: ConvertRequest,
    request: Request,
    response: Response
):
    """
    Convierte un PDF a DOCX, guardándolo en la carpeta privada del usuario de forma aislada.
    """
    session_id = get_or_create_session(request, response)
    user_upload, user_converted = get_session_dirs(session_id)

    if req.file_id not in UPLOADED_FILES:
        raise HTTPException(status_code=404, detail="Archivo no encontrado o sesión expirada.")

    file_data = UPLOADED_FILES[req.file_id]
    if file_data.get("session_id") != session_id:
        raise HTTPException(status_code=403, detail="Acceso denegado a este documento.")

    pdf_path = file_data["path"]
    if not os.path.exists(pdf_path):
        raise HTTPException(status_code=404, detail="El archivo temporal ya no existe.")

    raw_target = req.custom_name or os.path.splitext(file_data["original_name"])[0] + ".docx"
    clean_target_name = sanitize_filename(raw_target, fallback_ext=".docx")

    try:
        output_path, stats = await run_heavy(
            convert_pdf_to_docx,
            pdf_path,
            user_converted,
            clean_target_name,
            req.page_range,
            req.force_ocr,
            req.apa_mode,
            req.exact_mode
        )

        return {
            "status": "success",
            "file_id": req.file_id,
            "filename": stats["output_filename"],
            "download_url": f"/api/download/{quote(stats['output_filename'], safe='')}",
            "stats": stats
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error al convertir el PDF: {str(e)}")


@app.post("/api/convert-batch")
async def convert_batch(
    req: BatchConvertRequest,
    request: Request,
    response: Response
):
    """
    Convierte una cola de archivos PDF del usuario de forma privada y opcionalmente genera un ZIP.
    """
    session_id = get_or_create_session(request, response)
    user_upload, user_converted = get_session_dirs(session_id)

    results = []
    converted_paths = []

    for item in req.items:
        if item.file_id not in UPLOADED_FILES:
            results.append({
                "file_id": item.file_id,
                "status": "error",
                "error": "Archivo no encontrado"
            })
            continue

        file_data = UPLOADED_FILES[item.file_id]
        if file_data.get("session_id") != session_id:
            results.append({
                "file_id": item.file_id,
                "status": "error",
                "error": "Acceso no autorizado"
            })
            continue

        pdf_path = file_data["path"]
        raw_target = item.custom_name or os.path.splitext(file_data["original_name"])[0] + ".docx"
        clean_target_name = sanitize_filename(raw_target, fallback_ext=".docx")

        is_apa = item.apa_mode or req.apa_mode
        is_exact = item.exact_mode or req.exact_mode

        try:
            output_path, stats = await run_heavy(
                convert_pdf_to_docx,
                pdf_path,
                user_converted,
                clean_target_name,
                item.page_range,
                item.force_ocr,
                is_apa,
                is_exact
            )
            converted_paths.append(output_path)
            results.append({
                "file_id": item.file_id,
                "status": "success",
                "filename": stats["output_filename"],
                "download_url": f"/api/download/{quote(stats['output_filename'], safe='')}",
                "stats": stats
            })
        except Exception as e:
            results.append({
                "file_id": item.file_id,
                "status": "error",
                "error": str(e)
            })

    zip_url = None
    zip_name = None
    zip_error = None
    if req.create_zip and len(converted_paths) > 1:
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S") + "_" + uuid.uuid4().hex[:8]
        zip_name = f"Documentos_Word_{timestamp}.zip"
        zip_path = os.path.join(user_converted, zip_name)
        try:
            await run_heavy(create_zip_archive, converted_paths, zip_path)
            zip_url = f"/api/download/{quote(zip_name, safe='')}"
        except (OSError, ValueError):
            zip_name = None
            zip_error = "No se pudo crear el ZIP. Puedes descargar cada archivo por separado."

    return {
        "results": results,
        "zip_url": zip_url,
        "zip_name": zip_name,
        "zip_error": zip_error,
        "total_converted": len(converted_paths)
    }


def owned_uploaded_pdf(file_id, session_id):
    data = UPLOADED_FILES.get(file_id)
    if data is None:
        raise HTTPException(status_code=404, detail="Archivo no encontrado o sesión expirada.")
    if data.get("session_id") != session_id:
        raise HTTPException(status_code=403, detail="Acceso denegado a este documento.")
    if not os.path.isfile(data["path"]):
        raise HTTPException(status_code=404, detail="El archivo temporal ya no existe.")
    return data


def pdf_tool_result(output_path, stats):
    filename = os.path.basename(output_path)
    public_keys = (
        "total_pages", "files_merged", "merged_files_count", "file_size", "pages_edited",
        "operations_applied", "redactions_applied", "text_replacements", "edited_pages",
        "source_pages", "files_created", "mode", "original_size", "saved_bytes",
        "saved_percent", "level", "images_created", "format", "dpi",
        "images_included", "page_size",
    )
    return {
        "status": "success",
        "filename": filename,
        "download_url": f"/api/download/{quote(filename, safe='')}",
        "stats": {key: stats[key] for key in public_keys if key in stats},
    }


@app.post("/api/pdf/merge")
async def api_merge_pdfs(req: MergePDFRequest, request: Request, response: Response):
    session_id = get_or_create_session(request, response)
    _, user_converted = get_session_dirs(session_id)
    sources = [owned_uploaded_pdf(file_id, session_id)["path"] for file_id in req.file_ids]
    filename = sanitize_filename(req.custom_name or "documentos_unidos.pdf", fallback_ext=".pdf")
    try:
        output_path, stats = await run_heavy(merge_pdfs, sources, user_converted, filename)
        stats["merged_files_count"] = stats["files_merged"]
        return pdf_tool_result(output_path, stats)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudieron unir los PDF. Inténtalo de nuevo.") from exc


@app.post("/api/pdf/page-preview")
async def api_pdf_page_preview(req: PagePreviewRequest, request: Request, response: Response):
    session_id = get_or_create_session(request, response)
    source = owned_uploaded_pdf(req.file_id, session_id)
    response.headers["Cache-Control"] = "no-store"
    try:
        result = await run_heavy(render_pdf_page, source["path"], req.page_index, req.dpi)
        return {"status": "success", **result}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudo generar la vista previa del PDF.") from exc


@app.post("/api/pdf/edit")
async def api_pdf_edit(req: EditPdfRequest, request: Request, response: Response):
    session_id = get_or_create_session(request, response)
    source = owned_uploaded_pdf(req.file_id, session_id)
    _, user_converted = get_session_dirs(session_id)
    default_name = os.path.splitext(source["original_name"])[0] + "_editado.pdf"
    filename = sanitize_filename(req.custom_name or default_name, fallback_ext=".pdf")
    annotations = [item.model_dump() for item in req.page_annotations]
    try:
        output_path, stats = await run_heavy(edit_pdf_legacy, source["path"], user_converted,
                                            filename, annotations, req.deleted_pages)
        return pdf_tool_result(output_path, stats)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudo guardar el PDF editado. Inténtalo de nuevo.") from exc


@app.get("/api/pdf-editor/{file_id}/page/{page_number}")
async def api_inspect_editor_page(file_id: str, page_number: int, request: Request, response: Response):
    session_id = get_or_create_session(request, response)
    source = owned_uploaded_pdf(file_id, session_id)
    response.headers["Cache-Control"] = "no-store"
    try:
        return await run_heavy(inspect_editor_page, source["path"], page_number)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudo leer esta página del PDF.") from exc


@app.get("/api/pdf-editor/{file_id}/preview/{page_number}")
async def api_render_editor_page(file_id: str, page_number: int, request: Request, response: Response):
    session_id = get_or_create_session(request, response)
    source = owned_uploaded_pdf(file_id, session_id)
    try:
        png = await run_heavy(render_editor_page, source["path"], page_number)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudo generar la vista previa del PDF.") from exc
    preview = Response(content=png, media_type="image/png", headers={"Cache-Control": "no-store"})
    for cookie in response.headers.getlist("set-cookie"):
        preview.headers.append("set-cookie", cookie)
    return preview


@app.post("/api/pdf-editor/apply")
async def api_edit_pdf(req: EditPDFRequest, request: Request, response: Response):
    session_id = get_or_create_session(request, response)
    source = owned_uploaded_pdf(req.file_id, session_id)
    _, user_converted = get_session_dirs(session_id)
    default_name = os.path.splitext(source["original_name"])[0] + "_editado.pdf"
    filename = sanitize_filename(req.custom_name or default_name, fallback_ext=".pdf")
    operations = [operation.model_dump(exclude_none=True) for operation in req.operations]
    try:
        output_path, stats = await run_heavy(edit_pdf, source["path"], user_converted, filename, operations)
        return pdf_tool_result(output_path, stats)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudo guardar el PDF editado. Inténtalo de nuevo.") from exc


@app.post("/api/pdf/split")
async def api_split_pdf(req: SplitPDFRequest, request: Request, response: Response):
    session_id = get_or_create_session(request, response)
    source = owned_uploaded_pdf(req.file_id, session_id)
    _, user_converted = get_session_dirs(session_id)
    stem = os.path.splitext(source["original_name"])[0]
    default_name = f"{stem}_dividido.pdf" if req.mode == "extract" else f"{stem}_paginas.zip"
    filename = sanitize_filename(req.custom_name or default_name, fallback_ext=".pdf" if req.mode == "extract" else ".zip")
    try:
        output_path, stats = await run_heavy(
            split_pdf, source["path"], user_converted, req.mode, req.page_range, filename
        )
        return pdf_tool_result(output_path, stats)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudo dividir el PDF. Inténtalo de nuevo.") from exc


@app.post("/api/pdf/compress")
async def api_compress_pdf(req: CompressPDFRequest, request: Request, response: Response):
    session_id = get_or_create_session(request, response)
    source = owned_uploaded_pdf(req.file_id, session_id)
    _, user_converted = get_session_dirs(session_id)
    stem = os.path.splitext(source["original_name"])[0]
    filename = sanitize_filename(req.custom_name or f"{stem}_comprimido.pdf", fallback_ext=".pdf")
    try:
        output_path, stats = await run_heavy(
            compress_pdf, source["path"], user_converted, req.level, filename
        )
        return pdf_tool_result(output_path, stats)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudo comprimir el PDF. Inténtalo de nuevo.") from exc


@app.post("/api/pdf/to-images")
async def api_pdf_to_images(req: PDFToImagesRequest, request: Request, response: Response):
    session_id = get_or_create_session(request, response)
    source = owned_uploaded_pdf(req.file_id, session_id)
    _, user_converted = get_session_dirs(session_id)
    stem = os.path.splitext(source["original_name"])[0]
    filename = sanitize_filename(req.custom_name or f"{stem}_imagenes")
    try:
        output_path, stats = await run_heavy(
            pdf_to_images, source["path"], user_converted, req.image_format, req.dpi, req.page_range, filename
        )
        return pdf_tool_result(output_path, stats)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudieron exportar las páginas a imágenes.") from exc


@app.post("/api/pdf/from-images")
async def api_images_to_pdf(
    request: Request,
    response: Response,
    files: List[UploadFile] = File(...),
    page_size: str = Form("a4"),
    margin: str = Form("small"),
    custom_name: Optional[str] = Form(None),
):
    if not files or len(files) > 30:
        raise HTTPException(status_code=400, detail="Selecciona entre 1 y 30 imágenes para crear el PDF.")
    if page_size not in {"auto", "a4", "letter"}:
        raise HTTPException(status_code=400, detail="Tamaño de página inválido. Usa auto, a4 o letter.")
    if margin not in {"none", "small", "normal"}:
        raise HTTPException(status_code=400, detail="Margen inválido. Usa none, small o normal.")

    session_id = get_or_create_session(request, response)
    user_upload, user_converted = get_session_dirs(session_id)
    temp_paths: List[str] = []
    try:
        for idx, file in enumerate(files):
            if not file.filename:
                raise HTTPException(status_code=400, detail="Una de las imágenes no tiene nombre válido.")
            temp_path = os.path.join(user_upload, f"{uuid.uuid4().hex}_{idx}.img")
            await save_upload(file, temp_path)
            await run_heavy(validate_image, temp_path)
            temp_paths.append(temp_path)

        default_name = "imagenes_a_pdf.pdf"
        filename = sanitize_filename(custom_name or default_name, fallback_ext=".pdf")
        output_path, stats = await run_heavy(
            images_to_pdf, temp_paths, user_converted, page_size, margin, filename
        )
        return pdf_tool_result(output_path, stats)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudieron unir las imágenes en PDF.") from exc
    finally:
        for path in temp_paths:
            if os.path.isfile(path):
                with suppress(Exception):
                    os.remove(path)


def validate_image(path: str):
    try:
        with Image.open(path) as image:
            if image.width * image.height > MAX_IMAGE_PIXELS:
                raise ValueError("La imagen supera el máximo de 12 megapíxeles. Reduce su resolución e inténtalo de nuevo.")
            image.verify()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ValueError("La imagen está dañada o su formato no es compatible.") from exc


async def process_image(request, response, file, suffix, converter, **options):
    if not file.filename:
        raise HTTPException(status_code=400, detail="No se proporcionó archivo.")
    session_id = get_or_create_session(request, response)
    user_upload, user_converted = get_session_dirs(session_id)
    raw_name = sanitize_filename(os.path.splitext(sanitize_filename(file.filename))[0])
    temp_input = os.path.join(user_upload, f"{uuid.uuid4().hex}_{raw_name}.img")
    try:
        await save_upload(file, temp_input)
        await run_heavy(validate_image, temp_input)
        result, out_name = await run_heavy(convert_image_atomically, converter, temp_input,
                                          user_converted, raw_name, suffix, options)
        return {
            "status": "success", "filename": out_name,
            "download_url": f"/api/download/{quote(out_name, safe='')}",
            "file_size": result["file_size"],
            **{key: result[key] for key in ("sizes_included", "format", "mode", "detected_bg") if key in result},
        }
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudo procesar la imagen. Inténtalo de nuevo.") from exc
    finally:
        if os.path.isfile(temp_input):
            os.remove(temp_input)


def convert_image_atomically(converter, source, directory, raw_name, suffix, options):
    """Publica la imagen solo cuando el conversor ha terminado correctamente."""
    counter = 0
    while True:
        number = f"_{counter}" if counter else ""
        out_name = f"{raw_name}{number}{suffix}"
        destination = os.path.join(directory, out_name)
        try:
            with open(destination, "xb"):
                pass
            break
        except FileExistsError:
            counter += 1
    staging = destination + "." + uuid.uuid4().hex + ".tmp"
    completed = False
    try:
        result = converter(source, staging, **options)
        os.replace(staging, destination)
        completed = True
        return result, out_name
    finally:
        if os.path.isfile(staging):
            os.remove(staging)
        if not completed and os.path.isfile(destination):
            os.remove(destination)


@app.post("/api/image/to-ico")
async def api_image_to_ico(request: Request, response: Response, file: UploadFile = File(...),
                           sizes: Optional[str] = Form(None), keep_aspect: bool = Form(True)):
    selected_sizes = None
    if sizes is not None:
        try:
            selected_sizes = [int(size.strip()) for size in sizes.split(",")]
        except ValueError:
            raise HTTPException(status_code=400, detail="Los tamaños ICO deben ser números separados por comas.")
        if not selected_sizes or any(size not in (16, 24, 32, 48, 64, 128, 256) for size in selected_sizes):
            raise HTTPException(status_code=400, detail="Tamaños ICO permitidos: 16, 24, 32, 48, 64, 128 y 256 px.")
    return await process_image(request, response, file, ".ico", convert_to_ico,
                               selected_sizes=selected_sizes, keep_aspect_ratio=keep_aspect)


@app.post("/api/image/convert-format")
async def api_image_convert_format(request: Request, response: Response, file: UploadFile = File(...),
                                   target_format: str = Form("png"), quality: int = Form(95, ge=1, le=100)):
    ext = target_format.strip().lower()
    if ext == "jpeg":
        ext = "jpg"
    if ext not in {"png", "jpg", "webp", "bmp", "ico"}:
        raise HTTPException(status_code=400, detail="Formato no compatible. Usa PNG, JPG, WebP, BMP o ICO.")
    return await process_image(request, response, file, "." + ext, convert_image_format,
                               target_format=ext, quality=quality)


@app.post("/api/image/remove-bg")
async def api_image_remove_bg(request: Request, response: Response, file: UploadFile = File(...),
                              method: str = Form("ai"), tolerance: int = Form(25, ge=0, le=100),
                              feather: int = Form(1, ge=0, le=10), contiguous: bool = Form(True),
                              target_hex: Optional[str] = Form(None), invert: bool = Form(False),
                              iterations: int = Form(5, ge=1, le=10)):
    if method not in {"ai", "color"}:
        raise HTTPException(status_code=400, detail="Método no compatible. Usa ai o color.")
    target_rgb = None
    if target_hex is not None:
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", target_hex):
            raise HTTPException(status_code=400, detail="Color inválido. Usa un valor como #ffffff.")
        target_rgb = tuple(int(target_hex[index:index + 2], 16) for index in (1, 3, 5))
    return await process_image(request, response, file, "_transparente.png", remove_background,
                               method=method, tolerance=tolerance, feather=feather, contiguous=contiguous,
                               target_bg_color=target_rgb, invert_selection=invert, iterations=iterations)


def existing_session_file(directory, filename):
    if filename in {".", ".."} or any(char in filename for char in ("/", "\\", "\x00")):
        raise HTTPException(status_code=400, detail="Nombre de archivo inválido.")
    path = os.path.join(directory, filename)
    if not os.path.isfile(path) or os.path.getsize(path) == 0 or filename.lower().endswith(".tmp"):
        raise HTTPException(status_code=404, detail="El archivo no existe o no pertenece a tu sesión actual.")
    return path


@app.get("/api/download/{filename}")
async def download_file(
    filename: str,
    request: Request,
    response: Response
):
    """
    Descarga un archivo generado únicamente si pertenece a la sesión privada del visitante.
    Previene acceso no autorizado y ataques de Path Traversal.
    """
    session_id = get_or_create_session(request, response)
    _, user_converted = get_session_dirs(session_id)

    file_path = existing_session_file(user_converted, filename)
    clean_name = filename

    media_type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ext = os.path.splitext(clean_name)[1].lower()
    if ext == ".pdf":
        media_type = "application/pdf"
    elif ext == ".zip":
        media_type = "application/zip"
    elif ext == ".ico":
        media_type = "image/x-icon"
    elif ext == ".png":
        media_type = "image/png"
    elif ext in [".jpg", ".jpeg"]:
        media_type = "image/jpeg"
    elif ext == ".webp":
        media_type = "image/webp"
    elif ext == ".mp4":
        media_type = "video/mp4"
    elif ext == ".mp3":
        media_type = "audio/mpeg"
    elif ext == ".bmp":
        media_type = "image/bmp"

    download = FileResponse(
        path=file_path,
        filename=clean_name,
        media_type=media_type
    )
    # Una respuesta de archivo no hereda las cookies del parámetro Response.
    for cookie in response.headers.getlist("set-cookie"):
        download.headers.append("set-cookie", cookie)
    return download


@app.get("/api/history")
async def get_history(
    request: Request,
    response: Response
):
    """
    Obtiene la lista de archivos convertidos exclusivamente por el usuario actual.
    Ningún usuario puede ver los archivos de otra persona.
    """
    session_id = get_or_create_session(request, response)
    _, user_converted = get_session_dirs(session_id)

    allowed_exts = (".docx", ".pdf", ".zip", ".ico", ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".mp4", ".mp3")
    items = []
    if os.path.exists(user_converted):
        for entry in os.scandir(user_converted):
            try:
                if not entry.is_file() or not entry.name.lower().endswith(allowed_exts):
                    continue
                stat = entry.stat()
            except FileNotFoundError:
                continue
            if stat.st_size > 0:
                items.append({
                    "filename": entry.name,
                    "size": stat.st_size,
                    "mtime": stat.st_mtime,
                    "modified": datetime.fromtimestamp(stat.st_mtime).strftime("%d/%m/%Y %H:%M"),
                    "download_url": f"/api/download/{quote(entry.name, safe='')}"
                })
    items.sort(key=lambda x: x.get("mtime", 0), reverse=True)
    return {"history": items}


@app.delete("/api/history/{filename}")
async def delete_history_item(
    filename: str,
    request: Request,
    response: Response
):
    """
    Elimina un archivo únicamente del historial privado de la sesión actual.
    """
    session_id = get_or_create_session(request, response)
    _, user_converted = get_session_dirs(session_id)

    await run_heavy(delete_session_file, user_converted, filename)
    return {"status": "success", "deleted": filename}


def delete_session_file(directory, filename):
    file_path = existing_session_file(directory, filename)
    try:
        os.remove(file_path)
    except PermissionError as exc:
        raise HTTPException(status_code=409, detail="El archivo está en uso. Cierra su descarga e inténtalo de nuevo.") from exc


@app.post("/api/clear-history")
async def clear_history(
    request: Request,
    response: Response
):
    """
    Limpia todos los archivos convertidos y subidos de la sesión del usuario actual,
    asegurando privacidad completa.
    """
    session_id = get_or_create_session(request, response)
    user_upload, user_converted = get_session_dirs(session_id)

    count = await run_heavy(clear_session_files, user_converted)

    # Limpiar también archivos subidos asociados a esta sesión
    if os.path.exists(user_upload):
        for fid, data in list(UPLOADED_FILES.items()):
            if data.get("session_id") == session_id:
                path = data.get("path")
                if path and os.path.isfile(path):
                    with suppress(Exception):
                        os.remove(path)
                UPLOADED_FILES.pop(fid, None)

    return {"status": "success", "deleted_count": count}


def clear_session_files(directory):
    """Espera a los conversores y comunica archivos bloqueados por Windows."""
    count = 0
    for entry in os.scandir(directory):
        if entry.is_file():
            try:
                os.remove(entry.path)
                count += 1
            except PermissionError as exc:
                raise HTTPException(status_code=409, detail="Hay archivos en uso. Cierra sus descargas y vuelve a limpiar el historial.") from exc
            except FileNotFoundError:
                pass
    return count


@app.post("/api/open-folder")
async def open_output_folder(
    request: Request,
    response: Response
):
    """
    Abre la carpeta en explorador local si se ejecuta en escritorio.
    En servidor público (Render) se deshabilita de forma segura.
    """
    if os.environ.get("RENDER") or platform.system() not in ["Windows", "Darwin"]:
        return {
            "status": "disabled",
            "message": "Función disponible únicamente en ejecución de escritorio local."
        }

    session_id = get_or_create_session(request, response)
    _, user_converted = get_session_dirs(session_id)

    try:
        if platform.system() == "Windows":
            os.startfile(user_converted)
        elif platform.system() == "Darwin":
            subprocess.Popen(["open", user_converted])
        else:
            subprocess.Popen(["xdg-open", user_converted])
        return {"status": "success", "folder": user_converted}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"No se pudo abrir la carpeta: {str(e)}")


from app.media_tools import register_media
register_media(app, get_or_create_session, get_session_dirs)

# Serve Frontend static assets
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
