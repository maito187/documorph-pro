"""Edición de PDF por coordenadas visibles, sin fuentes ni servicios externos."""

import hashlib
import math
import os
import re
import tempfile
import unicodedata
import uuid
from contextlib import contextmanager

import pymupdf


MAX_OPERATIONS = 200
MAX_TEXT_LENGTH = 1000
MAX_RENDER_SIDE = 1600


def _font_resources():
    # No compartir objetos nativos Font entre las tareas de los distintos hilos.
    font = pymupdf.Font()  # Noto Serif incorporada en MuPDF, con mapa Unicode.
    return font.buffer, float(font.descender)


EDITOR_FONT_BUFFER, _EDITOR_FONT_DESCENDER = _font_resources()
_TEXT_FLAGS = pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES
_KINDS = {"text", "highlight", "rectangle", "redact", "replace_text"}


@contextmanager
def _open_pdf(pdf_path, *, in_memory=False):
    try:
        if in_memory:
            # Si MuPDF falla al abrir un archivo corrupto, su traceback puede
            # retener el handle nativo. Leer la copia temporal evita bloquearla
            # e impide que una verificación fallida deje basura en Windows.
            with open(pdf_path, "rb") as source:
                content = source.read()
            document = pymupdf.open(stream=content, filetype="pdf")
        else:
            document = pymupdf.open(pdf_path)
    except (OSError, RuntimeError, ValueError) as exc:
        raise ValueError("No se pudo abrir el PDF. Comprueba que el archivo no esté dañado.") from exc
    try:
        if not document.is_pdf or not len(document):
            raise ValueError("Selecciona un PDF válido que contenga al menos una página.")
        if document.needs_pass:
            raise ValueError("El PDF está protegido con contraseña. Desbloquéalo antes de editarlo.")
        yield document
    finally:
        document.close()


def _page(document, page_number):
    if type(page_number) is not int or not 1 <= page_number <= len(document):
        raise ValueError(f"La página debe ser un número entre 1 y {len(document)}.")
    page = document[page_number - 1]
    bounds = page.rect
    if not all(math.isfinite(value) for value in bounds) or min(bounds.width, bounds.height) <= 0:
        raise ValueError("Las dimensiones de esta página no son compatibles con el editor.")
    return page


def _normalized_rect(rect, bounds):
    return [(rect.x0 - bounds.x0) / bounds.width, (rect.y0 - bounds.y0) / bounds.height,
            (rect.x1 - bounds.x0) / bounds.width, (rect.y1 - bounds.y0) / bounds.height]


def _line_rotation(line):
    """Rotación cardinal nativa del texto; None para escritura no compatible."""
    if line.get("wmode", 0) != 0:
        return None
    direction = line.get("dir", (1, 0))
    if len(direction) != 2 or not all(math.isfinite(value) for value in direction):
        return None
    if math.hypot(*direction) < 0.001:
        return None
    angle = math.degrees(math.atan2(-direction[1], direction[0])) % 360
    rotation = int(round(angle / 90) * 90) % 360
    distance = abs((angle - rotation + 180) % 360 - 180)
    return rotation if distance < 0.01 else None


def _spans(page):
    """Metadatos públicos y caja original privada para validar los reemplazos."""
    result = []
    bounds = page.rect
    for block_number, block in enumerate(page.get_text("dict", flags=_TEXT_FLAGS)["blocks"]):
        if block.get("type") != 0:
            continue
        for line_number, line in enumerate(block.get("lines", [])):
            text_rotation = _line_rotation(line)
            for span_number, span in enumerate(line.get("spans", [])):
                text = span.get("text", "")
                original = pymupdf.Rect(span["bbox"])
                visible = (original * page.rotation_matrix) & bounds
                if not text.strip() or visible.is_empty or not all(math.isfinite(v) for v in original):
                    continue
                fingerprint = repr((page.number, block_number, line_number, span_number,
                                    text, tuple(original), span.get("font"), span.get("size"),
                                    line.get("dir"), line.get("wmode", 0)))
                span_id = hashlib.sha256(fingerprint.encode("utf-8")).hexdigest()[:24]
                color = int(span.get("color", 0)) & 0xFFFFFF
                result.append({
                    "id": span_id, "text": text, "rect": _normalized_rect(visible, bounds),
                    "font_size": float(span.get("size", 12)), "color": f"#{color:06x}",
                    "font_name": span.get("font", ""), "text_rotation": text_rotation,
                    "_pdf_rect": original,
                })
    return result


def inspect_editor_page(pdf_path, page_number):
    """Describe una página; todas las cajas son normalizadas en su orientación visible."""
    with _open_pdf(pdf_path) as document:
        page = _page(document, page_number)
        return {
            "page_number": page_number, "total_pages": len(document),
            "width": float(page.rect.width), "height": float(page.rect.height),
            "rotation": page.rotation,
            "text_spans": [{key: value for key, value in span.items() if not key.startswith("_")}
                           for span in _spans(page)],
        }


def render_editor_page(pdf_path, page_number):
    """Render RGB, como máximo 1600 × 1600 píxeles, sin transparencias costosas."""
    with _open_pdf(pdf_path) as document:
        page = _page(document, page_number)
        # MuPDF redondea los bordes hacia fuera: dejar un píxel evita un lado de 1601.
        scale = (MAX_RENDER_SIDE - 1) / max(page.rect.width, page.rect.height)
        pixmap = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale),
                                colorspace=pymupdf.csRGB, alpha=False, annots=True)
        if pixmap.width > MAX_RENDER_SIDE or pixmap.height > MAX_RENDER_SIDE:
            raise ValueError("No se pudo generar una vista previa con un tamaño seguro.")
        return pixmap.tobytes("png")


def _operation_rect(values, page):
    if (not isinstance(values, (list, tuple)) or len(values) != 4
            or any(type(value) not in (int, float) or not math.isfinite(value)
                   or not 0 <= value <= 1 for value in values)):
        raise ValueError("La caja debe contener cuatro coordenadas entre 0 y 1.")
    x0, y0, x1, y1 = values
    if x0 >= x1 or y0 >= y1:
        raise ValueError("La caja de edición debe tener ancho y alto mayores que cero.")
    bounds = page.rect
    visible = pymupdf.Rect(bounds.x0 + x0 * bounds.width, bounds.y0 + y0 * bounds.height,
                          bounds.x0 + x1 * bounds.width, bounds.y0 + y1 * bounds.height)
    return visible * page.derotation_matrix


def _color(value):
    if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
        raise ValueError("Usa un color con formato #rrggbb, por ejemplo #111827.")
    return tuple(int(value[index:index + 2], 16) / 255 for index in (1, 3, 5))


def _text(value, editor_font):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Escribe el texto que deseas añadir o reemplazar.")
    if len(value) > MAX_TEXT_LENGTH:
        raise ValueError("Cada cambio admite un máximo de 1000 caracteres.")
    value = unicodedata.normalize("NFC", value.replace("\r\n", "\n").replace("\r", "\n"))
    if any(unicodedata.category(char) == "Cc" and char not in "\n\t" for char in value):
        raise ValueError("El texto contiene caracteres de control no compatibles.")
    if any(not editor_font.has_glyph(ord(char)) for char in value if char not in "\n\t"):
        raise ValueError("La fuente del editor no admite algún carácter. Usa letras, números y puntuación compatibles; no admite emojis.")
    return value.expandtabs(4)


def _font_size(value):
    if type(value) not in (int, float) or not math.isfinite(value) or not 4 <= value <= 144:
        raise ValueError("El tamaño de letra debe estar entre 4 y 144 puntos.")
    return float(value)


def _insert_text(page, operation, font_name):
    page.insert_font(fontname=font_name, fontbuffer=EDITOR_FONT_BUFFER)
    # insert_textbox reserva un descendente adicional aunque los glifos ya caben.
    # Extender solo ese margen permite usar la caja exacta de un fragmento de texto.
    # La tinta y las líneas siguen limitadas por la caja de destino original.
    rotation = operation["_text_rotation"]
    layout_rect = pymupdf.Rect(operation["_rect"])
    padding = -_EDITOR_FONT_DESCENDER * operation["font_size"] + 0.001
    if rotation == 0:
        layout_rect.y1 += padding
    elif rotation == 90:
        layout_rect.x1 += padding
    elif rotation == 180:
        layout_rect.y0 -= padding
    else:
        layout_rect.x0 -= padding
    available = page.insert_textbox(layout_rect, operation["text"],
                                   fontname=font_name, fontsize=operation["font_size"],
                                   color=operation["_color"], rotate=rotation,
                                   overlay=True)
    if available < 0:
        raise ValueError("El texto no cabe en la caja seleccionada. Amplía la caja o reduce el tamaño de letra.")


def _validate_operations(document, operations):
    if not isinstance(operations, (list, tuple)) or not 1 <= len(operations) <= MAX_OPERATIONS:
        raise ValueError("Añade entre 1 y 200 cambios antes de guardar el PDF.")
    prepared, span_cache, replaced = [], {}, set()
    editor_font = pymupdf.Font(fontbuffer=EDITOR_FONT_BUFFER)
    for operation in operations:
        if (not isinstance(operation, dict) or not isinstance(operation.get("kind"), str)
                or operation["kind"] not in _KINDS):
            raise ValueError("El tipo de cambio no es compatible con el editor.")
        page_number = operation.get("page")
        page = _page(document, page_number)
        item = {"kind": operation["kind"], "page": page_number,
                "_rect": _operation_rect(operation.get("rect"), page),
                "_color": _color("#111827" if operation.get("color") is None else operation["color"]),
                "_text_rotation": page.rotation}
        original_size = 12
        if item["kind"] == "replace_text":
            if page_number not in span_cache:
                span_cache[page_number] = _spans(page)
            spans = span_cache[page_number]
            span_id = operation.get("span_id")
            span = next((span for span in spans if span["id"] == span_id), None)
            if span is None:
                raise ValueError("El fragmento original ya no coincide con el PDF. Vuelve a seleccionar el texto.")
            if span["text_rotation"] is None:
                raise ValueError("Este fragmento tiene texto inclinado o escritura vertical. Añade texto nuevo o elige un fragmento horizontal o girado 90 grados.")
            if (page_number, span_id) in replaced:
                raise ValueError("Un mismo fragmento no puede reemplazarse dos veces en una edición.")
            replaced.add((page_number, span_id))
            original_rect = span["_pdf_rect"]
            if not (item["_rect"] + (-0.5, -0.5, 0.5, 0.5)).contains(original_rect):
                raise ValueError("La caja de reemplazo debe incluir el fragmento de texto original.")
            for other in spans:
                overlap = original_rect & other["_pdf_rect"]
                if other["id"] != span_id and not overlap.is_empty and overlap.get_area() > 0.1:
                    raise ValueError("Este fragmento se superpone con otro texto y no se puede reemplazar de forma aislada.")
            item["_original_rect"] = original_rect
            item["_text_rotation"] = span["text_rotation"]
            original_size = span["font_size"]
        if item["kind"] in ("text", "replace_text"):
            item["text"] = _text(operation.get("text"), editor_font)
            item["font_size"] = _font_size(operation.get("font_size") if operation.get("font_size") is not None else original_size)
            # Comprobar el encaje antes de borrar contenido del documento original.
            with pymupdf.open() as scratch:
                unrotated = page.rect * page.derotation_matrix
                sample = scratch.new_page(width=unrotated.width, height=unrotated.height)
                sample.set_rotation(page.rotation)
                _insert_text(sample, item, "dmpfit")
        if item["kind"] in ("redact", "replace_text"):
            if any(annot.type[0] == pymupdf.PDF_ANNOT_REDACT for annot in (page.annots() or [])):
                raise ValueError("Esta página contiene marcas de censura pendientes. Aplícalas primero en el documento original.")
        prepared.append(item)
    return prepared


def _apply_erasures(page, operations, replacement=False):
    kind = "replace_text" if replacement else "redact"
    selected = [operation for operation in operations if operation["kind"] == kind]
    if not selected:
        return
    rectangles = [operation["_original_rect"] if replacement else operation["_rect"] for operation in selected]
    if not replacement:
        # Las anotaciones también pueden contener texto o adjuntos en la zona borrada.
        for annotation in list(page.annots() or []):
            if any(annotation.rect.intersects(rect) for rect in rectangles):
                page.delete_annot(annotation)
    for operation, rect in zip(selected, rectangles):
        page.add_redact_annot(rect, fill=False if replacement else operation["_color"], cross_out=False)
    page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE if replacement else pymupdf.PDF_REDACT_IMAGE_PIXELS,
                          graphics=pymupdf.PDF_REDACT_LINE_ART_NONE if replacement else pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                          text=pymupdf.PDF_REDACT_TEXT_REMOVE)
    if any(page.get_textbox(rect).strip() for rect in rectangles):
        raise ValueError("No se pudo eliminar por completo el texto seleccionado. Prueba otra caja de borrado.")


def _output_filename(pdf_path, output_name):
    if output_name is not None and not isinstance(output_name, str):
        raise ValueError("El nombre del archivo de salida no es válido.")
    name = output_name or os.path.splitext(os.path.basename(pdf_path))[0] + "_editado.pdf"
    name = name.replace("\\", "/").rsplit("/", 1)[-1]
    name = re.sub(r'[\\/*?:"<>|\x00-\x1f]', "_", name).strip()
    if name.lower().endswith(".pdf"):
        name = name[:-4]
    name = name.strip(". ") or "documento_editado"
    if re.match(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", name, re.I):
        name = "_" + name
    return name[:170] + ".pdf"


def _publish_file(staging, destination):
    """Publica un archivo completo sin reemplazar un resultado concurrente."""
    if os.name == "nt":
        # En Windows, rename es atómico y falla si el destino ya existe.
        os.rename(staging, destination)
    else:
        # POSIX rename sobrescribe el destino: un enlace duro crea sin sobrescribir.
        os.link(staging, destination)
        os.unlink(staging)


def edit_pdf(pdf_path, output_dir, output_name, operations):
    """Aplica hasta 200 operaciones y publica el resultado completo de forma atómica."""
    filename = _output_filename(pdf_path, output_name)
    with _open_pdf(pdf_path) as document:
        prepared = _validate_operations(document, operations)
        pages = sorted({operation["page"] for operation in prepared})
        font_name = "dmp" + uuid.uuid4().hex[:12]
        for page_number in pages:
            page = _page(document, page_number)
            page_operations = [operation for operation in prepared if operation["page"] == page_number]
            # Primero borrar el contenido antiguo; nunca borrar los cambios recién añadidos.
            _apply_erasures(page, page_operations, replacement=True)
            _apply_erasures(page, page_operations)
            for operation in page_operations:
                if operation["kind"] in ("text", "replace_text"):
                    _insert_text(page, operation, font_name)
                elif operation["kind"] == "rectangle":
                    page.draw_rect(operation["_rect"], color=operation["_color"], width=1.5, overlay=True)
                elif operation["kind"] == "highlight":
                    annotation = page.add_highlight_annot(operation["_rect"])
                    annotation.set_colors(stroke=operation["_color"])
                    annotation.set_opacity(0.3)
                    annotation.update()
        os.makedirs(output_dir, exist_ok=True)
        output_path = os.path.join(output_dir, filename)
        stem, extension = os.path.splitext(output_path)
        counter = 1
        while os.path.exists(output_path) or os.path.normcase(os.path.abspath(output_path)) == os.path.normcase(os.path.abspath(pdf_path)):
            output_path = f"{stem}_({counter}){extension}"
            counter += 1
        descriptor, staging = tempfile.mkstemp(prefix=".editor_", suffix=".tmp", dir=output_dir)
        os.close(descriptor)
        try:
            document.save(staging, garbage=4, deflate=True, encryption=pymupdf.PDF_ENCRYPT_KEEP)
            with _open_pdf(staging, in_memory=True) as saved:
                if len(saved) != len(document):
                    raise ValueError("No se pudieron conservar todas las páginas del PDF.")
            while True:
                try:
                    _publish_file(staging, output_path)
                    break
                except FileExistsError:
                    output_path = f"{stem}_({counter}){extension}"
                    counter += 1
        finally:
            if os.path.isfile(staging):
                os.remove(staging)
        stats = {
            "output_filename": os.path.basename(output_path), "output_path": output_path,
            "file_size": os.path.getsize(output_path), "total_pages": len(document),
            "pages_edited": len(pages), "edited_pages": pages,
            "operations_applied": len(prepared),
            "redactions_applied": sum(operation["kind"] == "redact" for operation in prepared),
            "text_replacements": sum(operation["kind"] == "replace_text" for operation in prepared),
        }
    return output_path, stats
