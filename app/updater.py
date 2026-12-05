"""ComprobaciÃƒÂ³n y descarga verificada de actualizaciones desde GitHub Releases."""

import hashlib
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

APP_VERSION = "2.0.3"
APP_REPO = "maito187/documorph-pro"
RELEASES_API = f"https://api.github.com/repos/{APP_REPO}/releases/latest"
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
        raise RuntimeError(
            "No se pudo consultar GitHub (revisa tu conexiÃƒÂ³n a Internet o intÃƒÂ©ntalo mÃƒÂ¡s tarde)."
        ) from exc

    if not isinstance(payload, dict) or payload.get("draft") or payload.get("prerelease"):
        raise RuntimeError("La ÃƒÂºltima publicaciÃƒÂ³n no es una versiÃƒÂ³n estable.")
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
    """Descarga DocuMorphPro-Setup.exe, verifica tamaÃƒÂ±o y SHA-256 y ejecuta la actualizaciÃƒÂ³n."""
    if sys.platform != "win32" or os.environ.get("RENDER"):
        raise RuntimeError("La instalaciÃƒÂ³n automÃƒÂ¡tica solo estÃƒÂ¡ disponible en Windows local.")

    release = fetch_latest_release()
    tag = str(release.get("tag_name", "")).strip()
    if not is_newer_version(tag, APP_VERSION):
        raise ValueError(f"Ya tienes la ÃƒÂºltima versiÃƒÂ³n (v{APP_VERSION}).")

    latest = tag.lstrip("vV")
    if parse_semver(latest) is None:
        raise RuntimeError("La versiÃƒÂ³n publicada no tiene un formato vÃƒÂ¡lido.")

    asset = _select_asset(release.get("assets") or [], INSTALLER_ASSET_NAME)
    if asset is None:
        raise RuntimeError(f"La nueva versiÃƒÂ³n no incluye {INSTALLER_ASSET_NAME}.")

    download_url = str(asset.get("browser_download_url") or "")
    if not download_url.startswith(ALLOWED_DOWNLOAD_PREFIX):
        raise RuntimeError("URL de descarga no autorizada.")

    expected_size = int(asset.get("size") or 0)
    if not (MIN_INSTALLER_BYTES <= expected_size <= MAX_INSTALLER_BYTES):
        raise RuntimeError("TamaÃƒÂ±o del instalador publicado invÃƒÂ¡lido.")

    expected_sha256 = parse_sha256_digest(asset.get("digest"))
    target_path = _update_dir() / f"DocuMorphPro-Setup-{latest}.exe"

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
                    raise RuntimeError("El instalador supera el tamaÃƒÂ±o mÃƒÂ¡ximo permitido.")
                out.write(chunk)
    except Exception:
        if target_path.exists():
            target_path.unlink(missing_ok=True)
        raise

    actual_size = target_path.stat().st_size
    if actual_size != expected_size:
        target_path.unlink(missing_ok=True)
        raise RuntimeError(
            f"El instalador descargado estÃƒÂ¡ incompleto ({actual_size} de {expected_size} bytes)."
        )

    if expected_sha256:
        actual_sha256 = _sha256_file(target_path)
        if actual_sha256 != expected_sha256:
            target_path.unlink(missing_ok=True)
            raise RuntimeError("La verificaciÃƒÂ³n SHA-256 del instalador fallÃƒÂ³.")

    creation_flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    subprocess.Popen(
        [str(target_path), "/SILENT", "/CLOSEAPPLICATIONS", "/NORESTART"],
        close_fds=True,
        creationflags=creation_flags,
    )

    if exit_callback is not None:
        threading.Timer(0.6, exit_callback).start()

    return {"status": "launching", "version": latest, "installer": str(target_path)}
