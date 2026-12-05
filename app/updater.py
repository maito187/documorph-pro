"""Comprobación y descarga verificada de actualizaciones desde GitHub Releases."""

import hashlib
import http.client
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

APP_VERSION = "2.1.1"
APP_REPO = "maito187/documorph-pro"
RELEASES_API = f"https://api.github.com/repos/{APP_REPO}/releases/latest"
RELEASES_LATEST_WEB = f"https://github.com/{APP_REPO}/releases/latest"
ALLOWED_DOWNLOAD_PREFIX = f"https://github.com/{APP_REPO}/releases/download/"
INSTALLER_ASSET_NAME = "DocuMorphPro-Setup.exe"
APK_ASSET_NAME = "DocuMorphPro-Android.apk"
MIN_INSTALLER_BYTES = 100_000
MAX_INSTALLER_BYTES = 400 * 1024 * 1024


def parse_semver(raw: str) -> Optional[Tuple[int, int, int]]:
    """Convierte 'v2.0.1' o '2.0.1' en una tupla (major, minor, patch)."""
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip().lstrip("vV")
    core = cleaned.split("-", 1)[0].split("+", 1)[0]
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", core)
    if not match:
        return None
    return int(match.group(1)), int(match.group(2)), int(match.group(3))


def is_newer_version(latest: str, current: str = APP_VERSION) -> bool:
    next_ver = parse_semver(latest)
    curr_ver = parse_semver(current)
    if next_ver is None or curr_ver is None:
        return False
    return next_ver > curr_ver


def parse_sha256_digest(raw: Optional[str]) -> Optional[str]:
    """Extrae el hash SHA-256 hexadecimal del formato 'sha256:<hex>' de GitHub."""
    if not raw or not isinstance(raw, str):
        return None
    trimmed = raw.strip()
    if not trimmed.lower().startswith("sha256:"):
        return None
    digest = trimmed[7:].lower()
    if len(digest) == 64 and re.fullmatch(r"[0-9a-f]{64}", digest):
        return digest
    return None


def _select_asset(assets: list, name: str) -> Optional[Dict[str, Any]]:
    for asset in assets or []:
        if str(asset.get("name", "")).lower() == name.lower():
            return asset
    return None


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _probe_asset_size(url: str, timeout: float = 8.0) -> int:
    req = urllib.request.Request(
        url,
        method="HEAD",
        headers={"User-Agent": f"DocuMorphPro/{APP_VERSION}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw_len = resp.headers.get("Content-Length") or "0"
            return int(raw_len) if raw_len.isdigit() else 0
    except (OSError, ValueError, urllib.error.URLError):
        return 0


def _fetch_release_via_redirect(timeout: float = 10.0) -> Dict[str, Any]:
    """Resuelve la última versión vía redirección web cuando api.github.com limita el tráfico."""
    opener = urllib.request.build_opener(_NoRedirectHandler())
    req = urllib.request.Request(
        RELEASES_LATEST_WEB,
        method="HEAD",
        headers={"User-Agent": f"DocuMorphPro/{APP_VERSION}"},
    )
    location = ""
    try:
        with opener.open(req, timeout=timeout) as resp:
            location = str(resp.headers.get("Location") or resp.geturl() or "")
    except urllib.error.HTTPError as exc:
        location = str(exc.headers.get("Location") or "") if exc.headers else ""
        if not location:
            raise
    match = re.search(r"/releases/tag/([^/?#]+)", location)
    if not match:
        raise RuntimeError("No se pudo resolver la última versión publicada en GitHub.")
    tag = match.group(1)
    windows_url = f"{ALLOWED_DOWNLOAD_PREFIX}{tag}/{INSTALLER_ASSET_NAME}"
    apk_url = f"{ALLOWED_DOWNLOAD_PREFIX}{tag}/{APK_ASSET_NAME}"
    return {
        "tag_name": tag,
        "name": f"DocuMorph Pro {tag}",
        "body": f"Publicación oficial {tag} disponible en GitHub Releases.",
        "html_url": f"https://github.com/{APP_REPO}/releases/tag/{tag}",
        "draft": False,
        "prerelease": False,
        "assets": [
            {
                "name": INSTALLER_ASSET_NAME,
                "browser_download_url": windows_url,
                "size": _probe_asset_size(windows_url, timeout=timeout),
            },
            {
                "name": APK_ASSET_NAME,
                "browser_download_url": apk_url,
                "size": 0,
            },
        ],
    }


def fetch_latest_release(timeout: float = 12.0) -> Dict[str, Any]:
    req = urllib.request.Request(
        RELEASES_API,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": f"DocuMorphPro/{APP_VERSION}",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status != 200:
                raise RuntimeError("No se pudo consultar GitHub Releases.")
            payload = json.loads(resp.read(1024 * 1024).decode("utf-8"))
    except (OSError, ValueError, urllib.error.URLError) as exc:
        try:
            payload = _fetch_release_via_redirect(timeout=timeout)
        except (OSError, ValueError, urllib.error.URLError, RuntimeError):
            raise RuntimeError(
                "No se pudo consultar GitHub (revisa tu conexión a Internet o inténtalo más tarde)."
            ) from exc

    if not isinstance(payload, dict) or payload.get("draft") or payload.get("prerelease"):
        raise RuntimeError("La última publicación no es una versión estable.")
    return payload


def check_for_update() -> Dict[str, Any]:
    release = fetch_latest_release()
    tag = str(release.get("tag_name", "")).strip()
    latest = tag.lstrip("vV")
    assets = release.get("assets") or []
    installer_asset = _select_asset(assets, INSTALLER_ASSET_NAME)
    apk_asset = _select_asset(assets, APK_ASSET_NAME)
    can_self_install = (
        installer_asset is not None
        and sys.platform == "win32"
        and not os.environ.get("RENDER")
    )
    return {
        "current_version": APP_VERSION,
        "latest_version": latest,
        "release_name": str(release.get("name") or tag),
        "notes": str(release.get("body") or ""),
        "release_url": str(release.get("html_url") or f"https://github.com/{APP_REPO}/releases"),
        "available": is_newer_version(tag, APP_VERSION),
        "installable": can_self_install,
        "windows_url": installer_asset.get("browser_download_url") if installer_asset else None,
        "apk_url": apk_asset.get("browser_download_url") if apk_asset else None,
    }


def _sha256_file(path: Path) -> str:
    hasher = hashlib.sha256()
    with open(path, "rb") as stream:
        while chunk := stream.read(64 * 1024):
            hasher.update(chunk)
    return hasher.hexdigest().lower()


def _update_dir() -> Path:
    target = Path(tempfile.gettempdir()) / "DocuMorphPro-Update"
    target.mkdir(parents=True, exist_ok=True)
    for entry in target.iterdir():
        if entry.is_file():
            try:
                entry.unlink()
            except OSError:
                pass
    return target


def download_and_launch_installer(exit_callback=None) -> Dict[str, Any]:
    """Descarga DocuMorphPro-Setup.exe, verifica tamaño y SHA-256 y ejecuta la actualización."""
    if sys.platform != "win32" or os.environ.get("RENDER"):
        raise RuntimeError("La instalación automática solo está disponible en Windows local.")

    release = fetch_latest_release()
    tag = str(release.get("tag_name", "")).strip()
    if not is_newer_version(tag, APP_VERSION):
        raise ValueError(f"Ya tienes la última versión (v{APP_VERSION}).")

    latest = tag.lstrip("vV")
    if parse_semver(latest) is None:
        raise RuntimeError("La versión publicada no tiene un formato válido.")

    asset = _select_asset(release.get("assets") or [], INSTALLER_ASSET_NAME)
    if asset is None:
        raise RuntimeError(f"La nueva versión no incluye {INSTALLER_ASSET_NAME}.")

    download_url = str(asset.get("browser_download_url") or "")
    if not download_url.startswith(ALLOWED_DOWNLOAD_PREFIX):
        raise RuntimeError("URL de descarga no autorizada.")

    expected_size = int(asset.get("size") or 0)
    if expected_size and not (MIN_INSTALLER_BYTES <= expected_size <= MAX_INSTALLER_BYTES):
        raise RuntimeError("Tamaño del instalador publicado inválido.")

    expected_sha256 = parse_sha256_digest(asset.get("digest"))
    target_path = _update_dir() / f"DocuMorphPro-Setup-{latest}.exe"

    last_exc: Optional[Exception] = None
    for _attempt in range(2):
        req = urllib.request.Request(
            download_url,
            headers={"User-Agent": f"DocuMorphPro/{APP_VERSION}"},
        )
        try:
            with urllib.request.urlopen(req, timeout=300) as resp, open(target_path, "wb") as out:
                total = 0
                while chunk := resp.read(128 * 1024):
                    total += len(chunk)
                    if total > MAX_INSTALLER_BYTES:
                        raise RuntimeError("El instalador supera el tamaño máximo permitido.")
                    out.write(chunk)
            last_exc = None
            break
        except RuntimeError:
            target_path.unlink(missing_ok=True)
            raise
        except (OSError, urllib.error.URLError, http.client.HTTPException) as exc:
            last_exc = exc
            target_path.unlink(missing_ok=True)

    if last_exc is not None:
        raise RuntimeError(
            "No se pudo descargar el instalador desde GitHub. Comprueba tu conexión o descárgalo manualmente."
        ) from last_exc

    actual_size = target_path.stat().st_size
    if not (MIN_INSTALLER_BYTES <= actual_size <= MAX_INSTALLER_BYTES):
        target_path.unlink(missing_ok=True)
        raise RuntimeError("El instalador descargado tiene un tamaño inválido.")
    if expected_size and actual_size != expected_size:
        target_path.unlink(missing_ok=True)
        raise RuntimeError(
            f"El instalador descargado está incompleto ({actual_size} de {expected_size} bytes)."
        )

    if expected_sha256:
        actual_sha256 = _sha256_file(target_path)
        if actual_sha256 != expected_sha256:
            target_path.unlink(missing_ok=True)
            raise RuntimeError("La verificación SHA-256 del instalador falló.")

    with open(target_path, "rb") as probe:
        magic = probe.read(2)
    if magic != b"MZ":
        target_path.unlink(missing_ok=True)
        raise RuntimeError("El archivo descargado no es un instalador ejecutable válido.")

    creation_flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    try:
        subprocess.Popen(
            [str(target_path), "/SILENT", "/CLOSEAPPLICATIONS", "/NORESTART"],
            close_fds=True,
            creationflags=creation_flags,
        )
    except OSError as exc:
        raise RuntimeError(f"No se pudo ejecutar el instalador descargado: {exc}") from exc

    if exit_callback is not None:
        threading.Timer(0.6, exit_callback).start()

    return {"status": "launching", "version": latest, "installer": str(target_path)}
