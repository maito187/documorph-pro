"""Unión de PDF sin rasterizar páginas ni modificar los documentos originales."""

import os
import re
import tempfile

import pymupdf


MAX_MERGED_PAGES = 2000


def _safe_output_name(output_name):
    clean = str(output_name or "documentos_unidos.pdf").replace("\\", "/").rsplit("/", 1)[-1]
    clean = re.sub(r'[\\/*?:"<>|\x00-\x1f]', "_", clean).strip()
    if clean.lower().endswith(".pdf"):
        clean = clean[:-4]
    clean = clean.strip(". ") or "documentos_unidos"
    if re.match(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", clean, re.I):
        clean = "_" + clean
    return clean[:165] + ".pdf"


def merge_pdfs(pdf_paths, output_dir, output_name=None):
    """Inserta los PDF en el orden solicitado y publica una salida completa y única."""
    if not isinstance(pdf_paths, (list, tuple)) or not 2 <= len(pdf_paths) <= 20:
        raise ValueError("Selecciona entre 2 y 20 documentos PDF para unir.")

    os.makedirs(output_dir, exist_ok=True)
    destination = None
    staging = None
    completed = False
    try:
        with pymupdf.open() as result:
            for position, source in enumerate(pdf_paths, 1):
                try:
                    document = pymupdf.open(source)
                except (OSError, RuntimeError, ValueError) as exc:
                    raise ValueError(f"No se pudo abrir el PDF número {position}. Vuelve a subirlo.") from exc
                with document:
                    if not document.is_pdf:
                        raise ValueError(f"El documento número {position} no es un PDF válido.")
                    if document.needs_pass:
                        raise ValueError(f"El PDF número {position} está protegido con contraseña. Desbloquéalo primero.")
                    if document.page_count == 0:
                        raise ValueError(f"El PDF número {position} no contiene páginas.")
                    if result.page_count + document.page_count > MAX_MERGED_PAGES:
                        raise ValueError(f"El documento unido supera el máximo de {MAX_MERGED_PAGES} páginas.")
                    # Se copian los objetos PDF: texto, imágenes, tamaño, rotación y anotaciones.
                    result.insert_pdf(document, links=True, annots=True, widgets=True)

            clean_name = _safe_output_name(output_name)
            stem = os.path.splitext(clean_name)[0]
            counter = 0
            while True:
                suffix = f"_{counter}" if counter else ""
                candidate = os.path.join(output_dir, f"{stem}{suffix}.pdf")
                try:
                    with open(candidate, "xb"):
                        pass
                    destination = candidate
                    break
                except FileExistsError:
                    counter += 1

            descriptor, staging = tempfile.mkstemp(prefix=".merge_", suffix=".tmp", dir=output_dir)
            os.close(descriptor)
            result.save(staging, garbage=4, deflate=True)
            total_pages = result.page_count

        with pymupdf.open(staging) as verification:
            if verification.page_count != total_pages:
                raise ValueError("No se pudieron guardar todas las páginas del PDF unido.")
        os.replace(staging, destination)
        completed = True
        return destination, {
            "output_filename": os.path.basename(destination),
            "total_pages": total_pages,
            "files_merged": len(pdf_paths),
            "file_size": os.path.getsize(destination),
        }
    finally:
        if staging and os.path.exists(staging):
            os.remove(staging)
        if destination and not completed and os.path.exists(destination):
            os.remove(destination)
