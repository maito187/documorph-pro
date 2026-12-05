"""Utilidades compartidas de nombres seguros, reserva atómica de archivos y apertura de PDF."""

import os
import re
import uuid
from typing import Optional

import pymupdf

WINDOWS_RESERVED_RE = re.compile(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", re.I)


def safe_stem(name: Optional[str], default: str, ext: str = "", max_length: int = 160) -> str:
    """Normaliza un nombre base eliminando rutas y caracteres reservados en Windows."""
    clean = str(name or default).replace("\\", "/").rsplit("/", 1)[-1]
    clean = re.sub(r'[\\/*?:"<>|\x00-\x1f]', "_", clean).strip()
    if ext and clean.lower().endswith(ext.lower()):
        clean = clean[: -len(ext)]
    clean = clean.strip(". ") or default
    if WINDOWS_RESERVED_RE.match(clean):
        clean = "_" + clean
    return clean[:max_length]


def sanitize_filename(filename: Optional[str], fallback_ext: str = "", max_length: int = 180) -> str:
    """Sanitiza nombres de archivo para prevenir Path Traversal y nombres reservados."""
    if not filename:
        return f"documento_{uuid.uuid4().hex[:8]}{fallback_ext}"
    clean = str(filename).replace("\\", "/").rsplit("/", 1)[-1]
    clean = re.sub(r'[\\/*?:"<>|\x00-\x1f]', "_", clean).strip()
    if fallback_ext and clean.lower().endswith(fallback_ext.lower()):
        clean = clean[: -len(fallback_ext)]
    clean = clean.strip(". ")
    if not clean:
        clean = "documento" if fallback_ext else f"documento_{uuid.uuid4().hex[:8]}"
    if WINDOWS_RESERVED_RE.match(clean):
        clean = "_" + clean
    if fallback_ext:
        return clean[: max_length - len(fallback_ext)] + fallback_ext
    return clean[:max_length]


def reserve_unique_path(output_dir: str, stem: str, ext: str) -> str:
    """Reserva de forma atómica una ruta de salida libre mediante creación exclusiva."""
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


def open_valid_pdf(pdf_path: str, position: Optional[int] = None) -> pymupdf.Document:
    """Abre un PDF comprobando integridad, ausencia de contraseña y al menos una página."""
    prefix = f"el PDF número {position}" if position is not None else "el archivo PDF"
    try:
        doc = pymupdf.open(pdf_path)
    except (OSError, RuntimeError, ValueError) as exc:
        msg = (
            f"No se pudo abrir el PDF número {position}. Vuelve a subirlo."
            if position is not None
            else "No se pudo abrir el archivo PDF. Verifica que no esté dañado."
        )
        raise ValueError(msg) from exc

    if not doc.is_pdf:
        doc.close()
        msg = f"El documento número {position} no es un PDF válido." if position is not None else "El archivo seleccionado no es un PDF válido."
        raise ValueError(msg)
    if doc.needs_pass:
        doc.close()
        msg = f"El PDF número {position} está protegido con contraseña. Desbloquéalo primero." if position is not None else "El PDF está protegido con contraseña. Desbloquéalo primero."
        raise ValueError(msg)
    if doc.page_count == 0:
        doc.close()
        msg = f"El PDF número {position} no contiene páginas." if position is not None else "El PDF no contiene páginas."
        raise ValueError(msg)
    _ = prefix
    return doc
