"""Herramientas adicionales de PDF: dividir, comprimir, exportar a imágenes e imágenes a PDF."""

import io
import os
import re
import tempfile
import zipfile
from typing import Any, Dict, List, Optional, Sequence, Tuple

import pymupdf
from PIL import Image, ImageOps, UnidentifiedImageError

from app.converter import parse_page_range

MAX_SPLIT_PAGES = 2000
MAX_IMAGES_TO_PDF = 30
MAX_IMAGE_EXPORT_PAGES = 150
MAX_IMAGE_PIXELS = 12_000_000


def _safe_stem(name: Optional[str], default: str, ext: str = "") -> str:
    clean = str(name or default).replace("\\", "/").rsplit("/", 1)[-1]
    clean = re.sub(r'[\\/*?:"<>|\x00-\x1f]', "_", clean).strip()
    if ext and clean.lower().endswith(ext.lower()):
        clean = clean[: -len(ext)]
    clean = clean.strip(". ") or default
    if re.match(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", clean, re.I):
        clean = "_" + clean
    return clean[:160]


def _reserve_unique_path(output_dir: str, stem: str, ext: str) -> str:
    os.makedirs(output_dir, exist_ok=True)
    counter = 0
    while True:
        suffix = f"_{counter}" if counter else ""
        candidate = os.path.join(output_dir, f"{stem}{suffix}{ext}")
        try:
            with open(candidate, "xb"):
                pass
            return candidate
        except FileExistsError:
            counter += 1


def _open_valid_pdf(pdf_path: str) -> pymupdf.Document:
    try:
        doc = pymupdf.open(pdf_path)
    except (OSError, RuntimeError, ValueError) as exc:
        raise ValueError("No se pudo abrir el archivo PDF. Verifica que no esté dañado.") from exc
    if not doc.is_pdf:
        doc.close()
        raise ValueError("El archivo seleccionado no es un PDF válido.")
    if doc.needs_pass:
        doc.close()
        raise ValueError("El PDF está protegido con contraseña. Desbloquéalo primero.")
    if doc.page_count == 0:
        doc.close()
        raise ValueError("El PDF no contiene páginas.")
    return doc


def split_pdf(
    pdf_path: str,
    output_dir: str,
    mode: str = "extract",
    page_range: Optional[str] = None,
    output_name: Optional[str] = None,
) -> Tuple[str, Dict[str, Any]]:
    """Extrae páginas elegidas a un nuevo PDF o separa cada página en un ZIP."""
    if mode not in {"extract", "each"}:
        raise ValueError("Modo de división no compatible. Usa 'extract' o 'each'.")

    destination = None
    staging = None
    completed = False

    try:
        with _open_valid_pdf(pdf_path) as source:
            total_source_pages = source.page_count
            if total_source_pages > MAX_SPLIT_PAGES:
                raise ValueError(f"El PDF supera el límite de {MAX_SPLIT_PAGES} páginas.")

            selected = parse_page_range(page_range, total_source_pages)
            page_indices = list(range(total_source_pages)) if selected is None else selected

            base_stem = _safe_stem(output_name, "documento_dividido", ".pdf" if mode == "extract" else ".zip")

            if mode == "extract":
                destination = _reserve_unique_path(output_dir, base_stem, ".pdf")
                fd, staging = tempfile.mkstemp(prefix=".split_", suffix=".tmp", dir=output_dir)
                os.close(fd)

                with pymupdf.open() as out_doc:
                    for idx in page_indices:
                        out_doc.insert_pdf(source, from_page=idx, to_page=idx, links=True, annots=True, widgets=True)
                    out_doc.save(staging, garbage=4, deflate=True)

                with pymupdf.open(staging) as check:
                    if check.page_count != len(page_indices):
                        raise ValueError("No se pudieron guardar todas las páginas extraídas.")

                os.replace(staging, destination)
                completed = True
                return destination, {
                    "output_filename": os.path.basename(destination),
                    "total_pages": len(page_indices),
                    "source_pages": total_source_pages,
                    "mode": mode,
                    "file_size": os.path.getsize(destination),
                }

            # Modo 'each': cada página en un PDF independiente dentro de un ZIP
            if base_stem.lower().endswith(".pdf"):
                base_stem = base_stem[:-4] or "paginas_separadas"

            if len(page_indices) == 1:
                destination = _reserve_unique_path(output_dir, f"{base_stem}_pag_{page_indices[0] + 1}", ".pdf")
                fd, staging = tempfile.mkstemp(prefix=".split_", suffix=".tmp", dir=output_dir)
                os.close(fd)
                idx = page_indices[0]
                with pymupdf.open() as out_doc:
                    out_doc.insert_pdf(source, from_page=idx, to_page=idx, links=True, annots=True, widgets=True)
                    out_doc.save(staging, garbage=4, deflate=True)
                os.replace(staging, destination)
                completed = True
                return destination, {
                    "output_filename": os.path.basename(destination),
                    "total_pages": 1,
                    "source_pages": total_source_pages,
                    "files_created": 1,
                    "mode": mode,
                    "file_size": os.path.getsize(destination),
                }

            destination = _reserve_unique_path(output_dir, base_stem, ".zip")
            fd, staging = tempfile.mkstemp(prefix=".splitzip_", suffix=".tmp", dir=output_dir)
            os.close(fd)

            pad = max(3, len(str(total_source_pages)))
            with zipfile.ZipFile(staging, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                for idx in page_indices:
                    with pymupdf.open() as single_doc:
                        single_doc.insert_pdf(source, from_page=idx, to_page=idx, links=True, annots=True, widgets=True)
                        pdf_bytes = single_doc.tobytes(garbage=4, deflate=True)
                    entry_name = f"{base_stem}_pagina_{str(idx + 1).zfill(pad)}.pdf"
                    archive.writestr(entry_name, pdf_bytes)

            os.replace(staging, destination)
            completed = True
            return destination, {
                "output_filename": os.path.basename(destination),
                "total_pages": len(page_indices),
                "source_pages": total_source_pages,
                "files_created": len(page_indices),
                "mode": mode,
                "file_size": os.path.getsize(destination),
            }
    finally:
        if staging and os.path.exists(staging):
            os.remove(staging)
        if destination and not completed and os.path.exists(destination):
            os.remove(destination)


def _downsample_pdf_images(doc: pymupdf.Document, max_dpi: int, jpeg_quality: int) -> None:
    """Re-codifica imágenes grandes dentro del PDF preservando texto vectorial."""
    seen_xrefs = set()
    max_side = int(max_dpi * 11)  # ~11 pulgadas para página carta/A4 a max_dpi
    for page in doc:
        for img_info in page.get_images(full=True):
            xref = img_info[0]
            if xref in seen_xrefs:
                continue
            seen_xrefs.add(xref)
            try:
                extracted = doc.extract_image(xref)
                if not extracted or not extracted.get("image"):
                    continue
                if extracted.get("smask", 0) > 0:
                    continue
                raw = extracted["image"]
                with Image.open(io.BytesIO(raw)) as pil_img:
                    if pil_img.mode in ("RGBA", "LA", "P") and "transparency" in pil_img.info:
                        continue
                    w, h = pil_img.size
                    if w < 64 or h < 64:
                        continue
                    rgb = pil_img.convert("RGB")
                    if max(w, h) > max_side:
                        scale = max_side / float(max(w, h))
                        rgb = rgb.resize(
                            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                            Image.Resampling.LANCZOS,
                        )
                    buf = io.BytesIO()
                    rgb.save(buf, format="JPEG", quality=jpeg_quality, optimize=True)
                    new_bytes = buf.getvalue()
                    if len(new_bytes) < len(raw):
                        page.replace_image(xref, stream=new_bytes)
            except Exception:
                continue


def compress_pdf(
    pdf_path: str,
    output_dir: str,
    level: str = "medium",
    output_name: Optional[str] = None,
) -> Tuple[str, Dict[str, Any]]:
    """Reduce el peso del PDF conservando el documento legible y el original intacto."""
    if level not in {"low", "medium", "high"}:
        raise ValueError("Nivel de compresión inválido. Usa 'low', 'medium' o 'high'.")

    destination = None
    staging_lossless = None
    staging_reencoded = None
    completed = False

    try:
        original_size = os.path.getsize(pdf_path)
        clean_stem = _safe_stem(output_name, "documento_comprimido", ".pdf")
        destination = _reserve_unique_path(output_dir, clean_stem, ".pdf")

        # Paso 1: limpieza estructural sin pérdida
        with _open_valid_pdf(pdf_path) as doc:
            total_pages = doc.page_count
            fd1, staging_lossless = tempfile.mkstemp(prefix=".comp0_", suffix=".tmp", dir=output_dir)
            os.close(fd1)
            doc.save(staging_lossless, garbage=4, deflate=True, clean=True)

        best_staging = staging_lossless
        best_size = os.path.getsize(staging_lossless)

        # Paso 2: si el nivel es medium/high, optimiza imágenes embebidas si logra menor tamaño
        if level in {"medium", "high"}:
            max_dpi = 150 if level == "medium" else 105
            jpeg_quality = 75 if level == "medium" else 55
            with _open_valid_pdf(pdf_path) as doc2:
                _downsample_pdf_images(doc2, max_dpi=max_dpi, jpeg_quality=jpeg_quality)
                fd2, staging_reencoded = tempfile.mkstemp(prefix=".comp1_", suffix=".tmp", dir=output_dir)
                os.close(fd2)
                doc2.save(staging_reencoded, garbage=4, deflate=True, clean=True)
            reencoded_size = os.path.getsize(staging_reencoded)
            if reencoded_size < best_size:
                best_staging = staging_reencoded
                best_size = reencoded_size

        with pymupdf.open(best_staging) as verify:
            if verify.page_count != total_pages:
                raise ValueError("La verificación del PDF comprimido falló.")

        os.replace(best_staging, destination)
        completed = True
        final_size = os.path.getsize(destination)
        saved_bytes = max(0, original_size - final_size)
        saved_percent = round((saved_bytes / original_size) * 100.0, 1) if original_size > 0 else 0.0

        return destination, {
            "output_filename": os.path.basename(destination),
            "total_pages": total_pages,
            "original_size": original_size,
            "file_size": final_size,
            "saved_bytes": saved_bytes,
            "saved_percent": saved_percent,
            "level": level,
        }
    finally:
        for tmp in (staging_lossless, staging_reencoded):
            if tmp and os.path.exists(tmp):
                os.remove(tmp)
        if destination and not completed and os.path.exists(destination):
            os.remove(destination)


def pdf_to_images(
    pdf_path: str,
    output_dir: str,
    image_format: str = "jpg",
    dpi: int = 150,
    page_range: Optional[str] = None,
    output_name: Optional[str] = None,
) -> Tuple[str, Dict[str, Any]]:
    """Convierte cada página seleccionada del PDF en JPG o PNG (ZIP si hay varias)."""
    fmt = image_format.strip().lower()
    if fmt == "jpeg":
        fmt = "jpg"
    if fmt not in {"jpg", "png"}:
        raise ValueError("Formato de imagen inválido. Usa JPG o PNG.")
    if not 72 <= int(dpi) <= 300:
        raise ValueError("La resolución debe estar entre 72 y 300 DPI.")

    destination = None
    staging = None
    completed = False

    try:
        with _open_valid_pdf(pdf_path) as doc:
            total_pages = doc.page_count
            selected = parse_page_range(page_range, total_pages)
            page_indices = list(range(total_pages)) if selected is None else selected

            if len(page_indices) > MAX_IMAGE_EXPORT_PAGES:
                raise ValueError(
                    f"Selecciona como máximo {MAX_IMAGE_EXPORT_PAGES} páginas para exportar a imágenes."
                )

            scale = float(dpi) / 72.0
            matrix = pymupdf.Matrix(scale, scale)
            base_stem = _safe_stem(output_name, "paginas_pdf", ".zip")
            if base_stem.lower().endswith((".jpg", ".jpeg", ".png")):
                base_stem = os.path.splitext(base_stem)[0] or "paginas_pdf"

            if len(page_indices) == 1:
                ext = "." + fmt
                idx = page_indices[0]
                destination = _reserve_unique_path(output_dir, f"{base_stem}_pag_{idx + 1}", ext)
                fd, staging = tempfile.mkstemp(prefix=".pdfimg_", suffix=".tmp", dir=output_dir)
                os.close(fd)
                pix = doc[idx].get_pixmap(matrix=matrix, alpha=False)
                img_bytes = pix.tobytes("jpeg", jpg_quality=92) if fmt == "jpg" else pix.tobytes("png")
                with open(staging, "wb") as out_stream:
                    out_stream.write(img_bytes)
                os.replace(staging, destination)
                completed = True
                return destination, {
                    "output_filename": os.path.basename(destination),
                    "total_pages": 1,
                    "images_created": 1,
                    "format": fmt,
                    "dpi": int(dpi),
                    "file_size": os.path.getsize(destination),
                }

            destination = _reserve_unique_path(output_dir, base_stem, ".zip")
            fd, staging = tempfile.mkstemp(prefix=".pdfimgzip_", suffix=".tmp", dir=output_dir)
            os.close(fd)
            pad = max(3, len(str(total_pages)))
            with zipfile.ZipFile(staging, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                for idx in page_indices:
                    pix = doc[idx].get_pixmap(matrix=matrix, alpha=False)
                    if fmt == "jpg":
                        img_bytes = pix.tobytes("jpeg", jpg_quality=92)
                    else:
                        img_bytes = pix.tobytes("png")
                    entry_name = f"{base_stem}_pagina_{str(idx + 1).zfill(pad)}.{fmt}"
                    archive.writestr(entry_name, img_bytes)

            os.replace(staging, destination)
            completed = True
            return destination, {
                "output_filename": os.path.basename(destination),
                "total_pages": len(page_indices),
                "images_created": len(page_indices),
                "format": fmt,
                "dpi": int(dpi),
                "file_size": os.path.getsize(destination),
            }
    finally:
        if staging and os.path.exists(staging):
            os.remove(staging)
        if destination and not completed and os.path.exists(destination):
            os.remove(destination)


def images_to_pdf(
    image_paths: Sequence[str],
    output_dir: str,
    page_size: str = "a4",
    margin: str = "small",
    output_name: Optional[str] = None,
) -> Tuple[str, Dict[str, Any]]:
    """Convierte una secuencia de imágenes en un único documento PDF."""
    if not image_paths or not 1 <= len(image_paths) <= MAX_IMAGES_TO_PDF:
        raise ValueError(f"Selecciona entre 1 y {MAX_IMAGES_TO_PDF} imágenes para crear el PDF.")
    if page_size not in {"auto", "a4", "letter"}:
        raise ValueError("Tamaño de página inválido. Usa 'auto', 'a4' o 'letter'.")
    if margin not in {"none", "small", "normal"}:
        raise ValueError("Margen inválido. Usa 'none', 'small' o 'normal'.")

    margin_pts = {"none": 0.0, "small": 24.0, "normal": 48.0}[margin]
    destination = None
    staging = None
    completed = False

    try:
        clean_stem = _safe_stem(output_name, "imagenes_a_pdf", ".pdf")
        destination = _reserve_unique_path(output_dir, clean_stem, ".pdf")
        fd, staging = tempfile.mkstemp(prefix=".imgpdf_", suffix=".tmp", dir=output_dir)
        os.close(fd)

        with pymupdf.open() as out_doc:
            for pos, img_path in enumerate(image_paths, 1):
                try:
                    with Image.open(img_path) as raw_img:
                        if raw_img.width * raw_img.height > MAX_IMAGE_PIXELS:
                            raise ValueError(
                                f"La imagen {pos} supera el máximo de 12 megapíxeles."
                            )
                        oriented = ImageOps.exif_transpose(raw_img)
                        if oriented.mode in ("RGBA", "LA") or (
                            oriented.mode == "P" and "transparency" in oriented.info
                        ):
                            rgba = oriented.convert("RGBA")
                            bg = Image.new("RGB", rgba.size, (255, 255, 255))
                            bg.paste(rgba, mask=rgba.split()[3])
                            rgb = bg
                        elif oriented.mode != "RGB":
                            rgb = oriented.convert("RGB")
                        else:
                            rgb = oriented

                        img_w, img_h = rgb.size
                        buf = io.BytesIO()
                        rgb.save(buf, format="JPEG", quality=92, optimize=True)
                        jpeg_bytes = buf.getvalue()
                except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
                    raise ValueError(f"La imagen número {pos} está dañada o no es compatible.") from exc

                if page_size == "auto":
                    # Tamaño proporcional en puntos (máx ~792 pt de lado mayor si es enorme)
                    scale = min(1.0, 842.0 / max(img_w, img_h))
                    pw = max(72.0, img_w * scale) + 2 * margin_pts
                    ph = max(72.0, img_h * scale) + 2 * margin_pts
                elif page_size == "letter":
                    pw, ph = (792.0, 612.0) if img_w > img_h else (612.0, 792.0)
                else:  # a4
                    pw, ph = (842.0, 595.0) if img_w > img_h else (595.0, 842.0)

                page = out_doc.new_page(width=pw, height=ph)
                avail_w = max(10.0, pw - 2 * margin_pts)
                avail_h = max(10.0, ph - 2 * margin_pts)
                fit_scale = min(avail_w / img_w, avail_h / img_h)
                draw_w = img_w * fit_scale
                draw_h = img_h * fit_scale
                x0 = (pw - draw_w) / 2.0
                y0 = (ph - draw_h) / 2.0
                page.insert_image(pymupdf.Rect(x0, y0, x0 + draw_w, y0 + draw_h), stream=jpeg_bytes)

            out_doc.save(staging, garbage=4, deflate=True)

        with pymupdf.open(staging) as check:
            if check.page_count != len(image_paths):
                raise ValueError("No se pudieron incluir todas las imágenes en el PDF.")

        os.replace(staging, destination)
        completed = True
        return destination, {
            "output_filename": os.path.basename(destination),
            "total_pages": len(image_paths),
            "images_included": len(image_paths),
            "page_size": page_size,
            "file_size": os.path.getsize(destination),
        }
    finally:
        if staging and os.path.exists(staging):
            os.remove(staging)
        if destination and not completed and os.path.exists(destination):
            os.remove(destination)
