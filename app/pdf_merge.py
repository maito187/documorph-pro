"""Unión de PDF sin rasterizar páginas ni modificar los documentos originales."""

import os
import tempfile

import pymupdf

from app.file_utils import open_valid_pdf, reserve_unique_path, safe_stem

MAX_MERGED_PAGES = 2000


def _safe_output_name(output_name):
    return safe_stem(output_name, "documentos_unidos", ".pdf", max_length=165) + ".pdf"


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
                with open_valid_pdf(source, position=position) as document:
                    if result.page_count + document.page_count > MAX_MERGED_PAGES:
                        raise ValueError(f"El documento unido supera el máximo de {MAX_MERGED_PAGES} páginas.")
                    # Se copian los objetos PDF: texto, imágenes, tamaño, rotación y anotaciones.
                    result.insert_pdf(document, links=True, annots=True, widgets=True)

            stem = safe_stem(output_name, "documentos_unidos", ".pdf", max_length=165)
            destination = reserve_unique_path(output_dir, stem, ".pdf")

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
