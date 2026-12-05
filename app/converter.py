import os
import re
import io
import base64
import uuid
import zipfile
import logging
import tempfile
import math
import binascii
from PIL import Image, UnidentifiedImageError
from typing import List, Optional, Tuple, Dict, Any

import pymupdf  # PyMuPDF
from pdf2docx import Converter
import docx
from docx.shared import Inches, Pt
from docx.enum.text import WD_ALIGN_PARAGRAPH


logger = logging.getLogger(__name__)

UUID_PREFIX_REGEX = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}_")

def strip_uuid_prefix(filename: str) -> str:
    """Removes temporary UUID prefix from filenames."""
    return UUID_PREFIX_REGEX.sub("", filename)

def parse_page_range(range_str: Optional[str], max_pages: int) -> Optional[List[int]]:
    """
    Parses a page range string like '1-3, 5, 8-10' into 0-indexed list of page indices.
    Returns None if range_str is empty or represents all pages.
    """
    if type(max_pages) is not int or max_pages < 1:
        raise ValueError("El PDF no contiene páginas.")
    if not range_str or range_str.strip().lower() in ["todas", "all", "*", ""]:
        return None

    pages = set()
    parts = [p.strip() for p in range_str.split(",")]
    for part in parts:
        match = re.fullmatch(r"([0-9]+)(?:\s*-\s*([0-9]+))?", part)
        if not match:
            raise ValueError("Rango de páginas inválido. Usa un formato como: 1-3, 5, 8-10.")
        start_p = int(match.group(1))
        end_p = int(match.group(2) or match.group(1))
        if not (1 <= start_p <= end_p <= max_pages):
            raise ValueError(f"Las páginas deben estar entre 1 y {max_pages}, en orden ascendente.")
        pages.update(range(start_p - 1, end_p))
    return sorted(list(pages))


def inspect_pdf(pdf_path: str, original_filename: Optional[str] = None) -> Dict[str, Any]:
    """
    Inspects PDF to extract metadata, page count, text presence, and renders the 1st page thumbnail.
    """
    # Un PDF dañado puede dejar abierto el descriptor nativo al fallar su apertura.
    # El flujo en memoria permite eliminar siempre el archivo temporal en Windows.
    with open(pdf_path, "rb") as source:
        doc = pymupdf.open(stream=source.read(), filetype="pdf")
    try:
        total_pages = len(doc)
        metadata = doc.metadata or {}
    
        clean_name = original_filename or strip_uuid_prefix(os.path.basename(pdf_path))
        title = metadata.get("title") or clean_name
        author = metadata.get("author") or "Desconocido"
        is_encrypted = doc.is_encrypted

        total_text_chars = 0
        thumbnail_b64 = ""

        for i in range(min(total_pages, 5)):
            try:
                page_text = doc[i].get_text()
                total_text_chars += len(page_text.strip())
            except Exception:
                pass

        # A PDF is considered scanned if it has virtually no digital text layer.
        is_scanned = (total_text_chars < 15)

        if total_pages > 0 and not is_encrypted:
            try:
                page = doc[0]
                # Miniatura ligera para la tarjeta de archivo.
                scale = 140.0 / max(page.rect.width, 1.0)
                matrix = pymupdf.Matrix(scale, scale)
                pix = page.get_pixmap(matrix=matrix, alpha=False)
                jpeg_bytes = pix.tobytes("jpeg", jpg_quality=78)
                thumbnail_b64 = "data:image/jpeg;base64," + base64.b64encode(jpeg_bytes).decode("utf-8")
            except Exception as e:
                logger.warning(f"No se pudo generar miniatura: {e}")

        file_size = os.path.getsize(pdf_path)
    finally:
        doc.close()

    return {
        "filename": clean_name,
        "file_size": file_size,
        "total_pages": total_pages,
        "title": title,
        "author": author,
        "is_encrypted": is_encrypted,
        "is_scanned": is_scanned,
        "thumbnail": thumbnail_b64
    }


def apply_apa_formatting(docx_path: str) -> bool:
    """Compatibilidad histórica: el formato académico APA no está implementado."""
    return False


def convert_as_exact_replica(
    pdf_path: str,
    output_path: str,
    pages_list: Optional[List[int]] = None,
    lang: str = "es-MX",
    apa_mode: bool = False
) -> int:
    """
    Convierte el PDF a Word (.docx) como réplica visual de alta definición.
    Cada página mantiene su proporción y el tamaño de papel del PDF en su propia
    sección; una pequeña reserva permite el salto de sección de Word.
    """
    word_doc = docx.Document()
    with pymupdf.open(pdf_path) as document:
        if document.needs_pass:
            raise ValueError("El PDF está protegido con contraseña. Desbloquéalo antes de convertirlo.")
        indices = list(pages_list) if pages_list is not None else list(range(len(document)))
        if not indices or any(type(index) is not int or not 0 <= index < len(document) for index in indices):
            raise ValueError("La selección de páginas no es válida para este PDF.")

        for page_num_idx, page_idx in enumerate(indices):
            page = document[page_idx]

            w_pts = float(page.rect.width)
            h_pts = float(page.rect.height)

            # Configurar la sección para cada página.
            if page_num_idx == 0:
                section = word_doc.sections[0]
            else:
                section = word_doc.add_section()
                section_break = word_doc.paragraphs[-1]
                section_break.paragraph_format.space_before = Pt(0)
                section_break.paragraph_format.space_after = Pt(0)
                section_break.paragraph_format.line_spacing = Pt(1)
                section_break.paragraph_format.keep_with_next = False

            section.page_width = Pt(w_pts)
            section.page_height = Pt(h_pts)
            section.top_margin = Inches(0)
            section.bottom_margin = Inches(0)
            section.left_margin = Inches(0)
            section.right_margin = Inches(0)
            section.header_distance = Inches(0)
            section.footer_distance = Inches(0)

            # Un solo párrafo de imagen por página.
            p = word_doc.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.0

            # Renderizar en 200 DPI como JPEG de alta resolución.
            pix = page.get_pixmap(dpi=200, alpha=False)
            img_bytes = pix.tobytes("jpeg", jpg_quality=92)
            img_stream = io.BytesIO(img_bytes)

            run = p.add_run()
            run.font.size = Pt(1)
            # Reservar espacio para el párrafo y el salto sin estirar la página.
            scale = max(0.1, (h_pts - 4) / h_pts)
            run.add_picture(img_stream, width=Pt(w_pts * scale), height=Pt(h_pts * scale))

    word_doc.save(output_path)
    return len(indices)


# Alias para compatibilidad hacia atrás
convert_scanned_pdf_with_ocr = convert_as_exact_replica


def convert_pdf_to_docx(
    pdf_path: str,
    output_dir: str,
    output_name: Optional[str] = None,
    pages_range: Optional[str] = None,
    force_ocr: bool = False,
    apa_mode: bool = False,
    exact_mode: bool = False
) -> Tuple[str, Dict[str, Any]]:
    """
    Converts a PDF file to DOCX using pdf2docx for editable flow,
    or convert_as_exact_replica for a visual copy whose text is not editable.
    """
    if not os.path.exists(output_dir):
        os.makedirs(output_dir, exist_ok=True)

    # Determine clean output filename with strict path traversal prevention
    if not output_name:
        raw_name = strip_uuid_prefix(os.path.basename(pdf_path))
        base_name = os.path.splitext(raw_name)[0]
        clean_name = re.sub(r'[\\/*?:"<>|\x00-\x1f]', "_", base_name).strip(". ")
        output_name = f"{clean_name or 'documento'}.docx"
    else:
        # Strictly extract basename and replace unsafe characters
        clean_name = os.path.basename(output_name)
        clean_name = re.sub(r'[\\/*?:"<>|\x00-\x1f]', "_", clean_name).strip(". ")
        clean_name = strip_uuid_prefix(clean_name)
        if not clean_name:
            clean_name = "documento"
        if not clean_name.lower().endswith(".docx"):
            clean_name += ".docx"
        output_name = clean_name

    if re.match(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", output_name, re.I):
        output_name = "_" + output_name
    output_name = output_name[:-5][:175] + ".docx"

    output_path = os.path.join(output_dir, output_name)
    # Defense in depth: Verify absolute path stays within output_dir
    if os.path.commonpath([os.path.abspath(output_path), os.path.abspath(output_dir)]) != os.path.abspath(output_dir):
        output_name = f"documento_{uuid.uuid4().hex[:8]}.docx"
        output_path = os.path.join(output_dir, output_name)

    # Avoid overwriting existing files with same name
    counter = 1
    orig_output_path = output_path
    while os.path.exists(output_path):
        stem, ext = os.path.splitext(orig_output_path)
        output_path = f"{stem}_({counter}){ext}"
        counter += 1

    # Inspect total pages & digital text presence
    with pymupdf.open(pdf_path) as document:
        if document.needs_pass:
            raise ValueError("El PDF está protegido con contraseña. Desbloquéalo antes de convertirlo.")
        total_pages = len(document)
        parsed_pages = parse_page_range(pages_range, total_pages)
        selected_pages = parsed_pages if parsed_pages is not None else range(total_pages)
        total_words = 0
        has_visual_page_without_text = False
        for index in selected_pages:
            page = document[index]
            word_count = len(page.get_text().split())
            total_words += word_count
            if word_count < 5 and (page.get_images() or page.get_drawings()):
                has_visual_page_without_text = True
        # Conservar páginas visuales de PDFs mixtos; una hoja vacía no debe volver
        # no editable todo un documento que sí contiene texto digital.
        is_scanned_doc = total_words < 5 or has_visual_page_without_text
    pages_to_convert_count = len(parsed_pages) if parsed_pages is not None else total_pages

    used_exact_replica = False
    # El resultado solo aparece en el historial cuando se ha guardado por completo.
    descriptor, staging_path = tempfile.mkstemp(prefix=".conversion_", suffix=".tmp", dir=output_dir)
    os.close(descriptor)
    try:
        if exact_mode or force_ocr or is_scanned_doc:
            used_exact_replica = True
            convert_as_exact_replica(pdf_path, staging_path, parsed_pages)
        else:
            # Convert with native pdf2docx Converter with optimized layout tolerances.
            cv = None
            native_failed = False
            try:
                cv = Converter(pdf_path)
                cv_kwargs = {
                    "clip_image_res_ratio": 3.0,
                    "parse_lattice_table": True,
                    "parse_stream_table": True,
                    "line_overlap_threshold": 0.85,
                    "line_break_free_space_ratio": 0.1,
                    "connected_border_tolerance": 0.5,
                    "ignore_page_error": False,
                }
                if parsed_pages is not None:
                    cv.convert(staging_path, pages=parsed_pages, **cv_kwargs)
                else:
                    cv.convert(staging_path, start=0, end=None, **cv_kwargs)

                # Verify that the generated DOCX is valid and contains content.
                converted = docx.Document(staging_path)
                if not (any(paragraph.text.strip() for paragraph in converted.paragraphs)
                        or converted.tables or converted.inline_shapes):
                    raise ValueError("El archivo generado por pdf2docx está vacío.")

            except Exception as e:
                logger.warning(f"Conversión nativa falló o documento complejo: {e}. Usando réplica visual...")
                native_failed = True
            finally:
                if cv is not None:
                    cv.close()
            if native_failed:
                used_exact_replica = True
                convert_as_exact_replica(pdf_path, staging_path, parsed_pages)

        # Validar el contenedor DOCX antes de publicarlo con su nombre descargable.
        docx.Document(staging_path)
        os.replace(staging_path, output_path)
    finally:
        if os.path.exists(staging_path):
            os.remove(staging_path)

    file_size = os.path.getsize(output_path)

    stats = {
        "output_filename": os.path.basename(output_path),
        "output_path": output_path,
        "file_size": file_size,
        "pages_converted": pages_to_convert_count,
        "total_pages": total_pages,
        "used_ocr": False,
        "text_editable": not used_exact_replica,
        "exact_mode": used_exact_replica,
        "apa_mode": False
    }

    return output_path, stats


def create_zip_archive(files: List[str], zip_path: str) -> str:
    """Compresses a list of file paths into a single ZIP file."""
    descriptor, staging_path = tempfile.mkstemp(prefix=".archive_", suffix=".tmp", dir=os.path.dirname(os.path.abspath(zip_path)))
    os.close(descriptor)
    try:
        with zipfile.ZipFile(staging_path, 'w', zipfile.ZIP_DEFLATED) as zipf:
            for file in files:
                zipf.write(file, arcname=os.path.basename(file))
        os.replace(staging_path, zip_path)
    finally:
        if os.path.exists(staging_path):
            os.remove(staging_path)
    return zip_path


def merge_pdfs(pdf_paths, output_dir, output_name=None):
    """Conserva la función pública original con el motor de unión validado."""
    from app.pdf_merge import merge_pdfs as merge_pdf_documents
    output, stats = merge_pdf_documents(pdf_paths, output_dir, output_name)
    stats["merged_files_count"] = stats["files_merged"]
    return output, stats


def render_pdf_page(pdf_path, page_index=0, dpi=140):
    """Vista del editor creativo; reduce páginas enormes antes de renderizarlas."""
    if not os.path.isfile(pdf_path):
        raise ValueError("El archivo PDF no existe o ha expirado.")
    if type(page_index) is not int or page_index < 0:
        raise ValueError("El índice de página no es válido.")
    if type(dpi) is not int or not 72 <= dpi <= 250:
        raise ValueError("La resolución debe estar entre 72 y 250 puntos por pulgada.")
    with pymupdf.open(pdf_path) as doc:
        if doc.needs_pass:
            raise ValueError("El PDF está protegido con contraseña.")
        if not doc.is_pdf or not len(doc):
            raise ValueError("El documento PDF no contiene páginas.")
        if page_index >= len(doc):
            raise ValueError(f"Índice de página fuera de rango (0 a {len(doc) - 1}).")
        page = doc[page_index]
        width, height = page.rect.width, page.rect.height
        if not all(math.isfinite(n) and n > 0 for n in (width, height)):
            raise ValueError("La página tiene dimensiones no válidas.")
        scale = min(dpi / 72, 4096 / max(width, height), math.sqrt(10_000_000 / (width * height)))
        pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
        jpeg_bytes = pix.tobytes("jpeg", jpg_quality=85)
        return {
            "page_index": page_index, "total_pages": len(doc),
            "image_b64": "data:image/jpeg;base64," + base64.b64encode(jpeg_bytes).decode("ascii"),
            "width_pts": float(width), "height_pts": float(height),
            "pixel_width": pix.width, "pixel_height": pix.height, "rotation": page.rotation,
        }


def _edit_number(value, label, minimum=-100000, maximum=100000):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{label}: se requiere un número válido.")
    result = float(value)
    if not math.isfinite(result) or not minimum <= result <= maximum:
        raise ValueError(f"{label}: número fuera del intervalo permitido.")
    return result


def _edit_color(value):
    if not isinstance(value, (list, tuple)) or len(value) != 3:
        raise ValueError("El color debe contener tres componentes RGB entre 0 y 1.")
    return tuple(_edit_number(n, "Color", 0, 1) for n in value)


def _edit_items(item, name, limit):
    values = item.get(name, [])
    if not isinstance(values, list) or len(values) > limit or any(not isinstance(v, dict) for v in values):
        raise ValueError(f"La lista de {name} no es válida o supera el límite permitido.")
    return values


def _edit_image(encoded):
    if not isinstance(encoded, str) or not encoded or len(encoded) > 14_000_000:
        raise ValueError("La imagen debe ser válida y ocupar menos de 10 MB.")
    if encoded.startswith("data:"):
        if ";base64," not in encoded:
            raise ValueError("La imagen debe estar codificada en base64.")
        encoded = encoded.split(",", 1)[1]
    try:
        data = base64.b64decode(encoded, validate=True)
        with Image.open(io.BytesIO(data)) as image:
            if image.width * image.height > 12_000_000:
                raise ValueError("La imagen supera el máximo de 12 megapíxeles.")
            image.verify()
        return data
    except (binascii.Error, OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise ValueError("La imagen o firma está dañada o su formato no es compatible.") from exc


def edit_pdf(pdf_path, output_dir, output_name=None, page_annotations=None, deleted_pages=None):
    """Guarda textos, trazos, formas, firmas, rotaciones y páginas seleccionadas."""
    if not os.path.isfile(pdf_path):
        raise ValueError("El archivo PDF no existe o ha expirado.")
    page_annotations = [] if page_annotations is None else page_annotations
    deleted_pages = [] if deleted_pages is None else deleted_pages
    if not isinstance(page_annotations, list) or len(page_annotations) > 200:
        raise ValueError("Puedes editar un máximo de 200 páginas por operación.")
    if (not isinstance(deleted_pages, list) or len(deleted_pages) > 2000
            or any(type(p) is not int or p < 0 for p in deleted_pages)):
        raise ValueError("La selección de páginas para eliminar no es válida.")
    from app.file_utils import safe_stem
    raw_name = output_name or os.path.splitext(strip_uuid_prefix(os.path.basename(pdf_path)))[0] + "_editado.pdf"
    clean_name = safe_stem(raw_name, "documento_editado", ".pdf", max_length=165) + ".pdf"
    os.makedirs(output_dir, exist_ok=True)
    destination = staging = None
    completed = False
    try:
        with pymupdf.open(pdf_path) as doc:
            if doc.needs_pass:
                raise ValueError("El PDF está protegido con contraseña.")
            if not doc.is_pdf or not len(doc):
                raise ValueError("El documento PDF no contiene páginas.")
            total_orig_pages = len(doc)
            deleted = set(deleted_pages)
            if any(p >= total_orig_pages for p in deleted):
                raise ValueError("Una página seleccionada para eliminar no existe.")
            if len(deleted) >= total_orig_pages:
                raise ValueError("No se pueden eliminar todas las páginas del documento PDF.")
            total_items = total_points = total_image_bytes = 0
            seen_pages = set()
            for item in page_annotations:
                if not isinstance(item, dict):
                    raise ValueError("Las anotaciones de página no son válidas.")
                p_idx = item.get("page_index")
                if type(p_idx) is not int or not 0 <= p_idx < total_orig_pages:
                    raise ValueError("Una página seleccionada para editar no existe.")
                if p_idx in seen_pages:
                    raise ValueError("Cada página debe aparecer una sola vez en la edición.")
                seen_pages.add(p_idx)
                page = doc[p_idx]
                derotation = page.derotation_matrix
                rotation = page.rotation
                rot_delta = item.get("rotation", 0)
                if type(rot_delta) is not int or rot_delta % 90 or not -360 <= rot_delta <= 360:
                    raise ValueError("La rotación debe ser un múltiplo de 90 grados.")
                collections = {key: _edit_items(item, key, 25 if key == "images" else 500)
                               for key in ("rectangles", "drawings", "texts", "images")}
                total_items += sum(len(values) for values in collections.values())
                if total_items > 2000:
                    raise ValueError("La edición supera el máximo de 2000 elementos.")
                def point(data):
                    return pymupdf.Point(_edit_number(data.get("x", 0), "Posición X"),
                                         _edit_number(data.get("y", 0), "Posición Y"))
                def rectangle(data, default_width=0, default_height=0):
                    origin = point(data)
                    width = _edit_number(data.get("width", default_width), "Ancho", 0.01)
                    height = _edit_number(data.get("height", default_height), "Alto", 0.01)
                    return pymupdf.Rect(origin.x, origin.y, origin.x + width, origin.y + height) * derotation
                for data in collections["rectangles"]:
                    fill = _edit_color(data["fill"]) if data.get("fill") is not None else None
                    stroke = _edit_color(data["stroke"]) if data.get("stroke") is not None else None
                    page.draw_rect(rectangle(data), color=stroke, fill=fill,
                                   fill_opacity=_edit_number(data.get("fill_opacity", 1), "Opacidad", 0, 1),
                                   stroke_opacity=_edit_number(data.get("stroke_opacity", 1), "Opacidad", 0, 1),
                                   width=_edit_number(data.get("stroke_width", 1), "Grosor", 0.1, 200), overlay=True)
                for data in collections["drawings"]:
                    points = data.get("points")
                    if not isinstance(points, list) or not 2 <= len(points) <= 50000:
                        raise ValueError("Cada trazo debe contener entre 2 y 50000 puntos.")
                    total_points += len(points)
                    if total_points > 100000:
                        raise ValueError("Los trazos superan el máximo de 100000 puntos.")
                    poly_points = []
                    for pair in points:
                        if not isinstance(pair, (list, tuple)) or len(pair) != 2:
                            raise ValueError("Las coordenadas del trazo no son válidas.")
                        poly_points.append(pymupdf.Point(*[_edit_number(n, "Coordenada") for n in pair]) * derotation)
                    page.draw_polyline(poly_points, color=_edit_color(data.get("color", [0, 0, 0])),
                                       width=_edit_number(data.get("width", 2), "Grosor", 0.1, 200),
                                       stroke_opacity=_edit_number(data.get("opacity", 1), "Opacidad", 0, 1), overlay=True)
                for data in collections["texts"]:
                    text = data.get("text", "")
                    if not isinstance(text, str) or not text.strip() or len(text) > 10000:
                        raise ValueError("El texto debe contener entre 1 y 10000 caracteres.")
                    fontsize = _edit_number(data.get("fontsize", 14), "Tamaño del texto", 4, 144)
                    color = _edit_color(data.get("color", [0, 0, 0]))
                    tw = _edit_number(data.get("width", 0), "Ancho", 0)
                    th = _edit_number(data.get("height", 0), "Alto", 0)
                    if tw > 0 and th > 0:
                        space = page.insert_textbox(rectangle(data), text, fontsize=fontsize, color=color,
                                                    fontname="helv", rotate=rotation, overlay=True)
                        if space < -0.001:
                            raise ValueError("El texto no cabe en el área seleccionada. Amplía el área o reduce su tamaño.")
                    else:
                        origin = point(data)
                        baseline = pymupdf.Point(origin.x, origin.y + fontsize * 0.85) * derotation
                        page.insert_text(baseline, text, fontsize=fontsize, color=color,
                                         fontname="helv", rotate=rotation, overlay=True)
                for data in collections["images"]:
                    image = _edit_image(data.get("image_b64"))
                    total_image_bytes += len(image)
                    if total_image_bytes > 20 * 1024 * 1024:
                        raise ValueError("Las imágenes de la edición superan el límite de 20 MB.")
                    page.insert_image(rectangle(data, 100, 50), stream=image, rotate=rotation, overlay=True)
                page.set_rotation((rotation + rot_delta) % 360)
            if deleted:
                doc.delete_pages(sorted(deleted, reverse=True))
            total_pages = len(doc)
            stem = os.path.splitext(clean_name)[0]
            counter = 0
            while True:
                candidate = os.path.join(output_dir, f"{stem}{'_' + str(counter) if counter else ''}.pdf")
                try:
                    with open(candidate, "xb"):
                        pass
                    destination = candidate
                    break
                except FileExistsError:
                    counter += 1
            descriptor, staging = tempfile.mkstemp(prefix=".edit_", suffix=".tmp", dir=output_dir)
            os.close(descriptor)
            doc.save(staging, garbage=4, deflate=True)
        with pymupdf.open(staging) as verification:
            if len(verification) != total_pages:
                raise ValueError("No se pudieron guardar todas las páginas del documento.")
        os.replace(staging, destination)
        completed = True
        return destination, {
            "output_filename": os.path.basename(destination),
            "file_size": os.path.getsize(destination), "total_pages": total_pages,
            "pages_edited": len(seen_pages), "operations_applied": total_items,
        }
    finally:
        if staging and os.path.isfile(staging):
            os.remove(staging)
        if destination and not completed and os.path.isfile(destination):
            os.remove(destination)
