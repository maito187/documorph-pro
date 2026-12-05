import io
import json
import os
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser


DIAGNOSTIC_LOG = os.environ.get("DOCUMORPH_DIAGNOSTIC_LOG")


def write_diagnostic(message):
    """Guarda detalles de arranque solo cuando se solicita para soporte técnico."""
    if not DIAGNOSTIC_LOG:
        return
    try:
        with open(DIAGNOSTIC_LOG, "a", encoding="utf-8") as log:
            log.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {message}\n")
    except OSError:
        pass


class NullWriter(io.StringIO):
    """Salida segura para el ejecutable de Windows sin consola."""

    def write(self, text):
        return len(text)

    def flush(self):
        pass

    def isatty(self):
        return False


import warnings
warnings.filterwarnings("ignore", category=UserWarning, module=".*fitz.*")
warnings.filterwarnings("ignore", message=".*fitz.*")

# Fijar identidad de proceso en Windows para que la barra de tareas muestre el icono de la app y no de Python
if sys.platform == "win32":
    try:
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("DocuMorphPro.App.1.7")
    except Exception:
        pass


# Configurar la salida antes de importar los componentes del servidor.
if sys.stdout is None:
    sys.stdout = NullWriter()
if sys.stderr is None:
    sys.stderr = NullWriter()

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(line_buffering=True)
    except (OSError, ValueError):
        pass


def is_port_free(port: int) -> bool:
    """Comprueba el puerto sin permitir compartir un listener en Windows."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        if sys.platform == "win32" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            listener.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def find_available_port(start_port=8000, max_attempts=20) -> int:
    for port in range(start_port, start_port + max_attempts):
        if is_port_free(port):
            return port
    raise RuntimeError("No hay un puerto local disponible para iniciar DocuMorph Pro.")


def is_documorph_running(port=8000) -> bool:
    """Un HTTP 200 de otro programa no identifica una instancia de esta app."""
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/healthz",
        headers={"User-Agent": "DocuMorphCheck"},
    )
    try:
        # El servidor local debe poder comprobarse incluso si hay un proxy del sistema.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=0.8) as response:
            if response.status != 200:
                return False
            health = json.loads(response.read(4096).decode("utf-8"))
            return isinstance(health, dict) and (
                health.get("status") == "ok" and health.get("app") == "DocuMorph Pro"
            )
    except (OSError, ValueError, urllib.error.URLError):
        return False


def get_app_icon():
    candidates = []
    if getattr(sys, "frozen", False):
        if hasattr(sys, "_MEIPASS"):
            candidates.append(os.path.join(sys._MEIPASS, "app_icon.ico"))
        candidates.append(os.path.join(os.path.dirname(sys.executable), "app_icon.ico"))
    current_dir = os.path.dirname(os.path.abspath(__file__))
    candidates.append(os.path.join(current_dir, "app_icon.ico"))
    candidates.append(os.path.join(current_dir, "app", "static", "assets", "favicon.ico"))
    return next((path for path in candidates if os.path.isfile(path)), None)


def start_server_thread(port, host=None):
    import uvicorn
    from app.main import app

    bind_host = host or ("0.0.0.0" if "--lan" in sys.argv else "127.0.0.1")
    config = uvicorn.Config(
        app=app,
        host=bind_host,
        port=port,
        loop="asyncio",
        http="h11",
        ws="none",
        lifespan="on",
        log_level="error",
        log_config=None,
        access_log=False,
    )
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, name="DocuMorphServer", daemon=True)
    thread.start()
    return server, thread


def wait_for_server(port, server, thread, timeout=60.0):
    """Espera al arranque completo, incluso durante una carga fría o revisión antivirus."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not thread.is_alive():
            return False
        if server.started and is_documorph_running(port):
            return True
        time.sleep(0.05)
    return False


def open_native_window(app_url):
    import webview
    import app.main as app_main

    # WebView2 bloquea descargas por defecto: las conversiones necesitan Guardar como.
    webview.settings["ALLOW_DOWNLOADS"] = True
    window = webview.create_window(
        title="DocuMorph Pro",
        url=app_url,
        width=1280,
        height=860,
        min_size=(960, 640),
        text_select=True,
        zoomable=True,
        background_color="#0f172a",
    )

    def _close_for_update():
        def _force_exit():
            os._exit(0)
        watchdog = threading.Timer(1.8, _force_exit)
        watchdog.daemon = True
        watchdog.start()
        try:
            window.destroy()
        except Exception:
            os._exit(0)

    app_main.APP_EXIT_HANDLER = _close_for_update
    webview.start(icon=get_app_icon(), private_mode=False)


def open_browser(app_url):
    print(f"[DocuMorph Pro] Abriendo navegador: {app_url}")
    if not webbrowser.open(app_url):
        raise RuntimeError(f"No se pudo abrir el navegador. Dirección de la aplicación: {app_url}")


def wait_for_browser_server(thread):
    print("[DocuMorph Pro] Para cerrar el servidor, pulsa Ctrl+C en esta ventana.")
    while thread.is_alive():
        thread.join(timeout=0.5)
    raise RuntimeError("El servidor local se detuvo inesperadamente. Vuelve a abrir la aplicación.")


def show_startup_error(error):
    message = f"No se pudo iniciar DocuMorph Pro.\n\n{error}"
    print(f"[ERROR] {message}", file=sys.stderr)
    if getattr(sys, "frozen", False) and sys.platform == "win32":
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, message, "DocuMorph Pro", 0x10)


def cleanup_local_temp_files():
    """Limpia archivos y carpetas temporales para que no queden datos personales al cerrar o distribuir."""
    base_dir = os.path.dirname(sys.executable) if getattr(sys, "frozen", False) else os.path.dirname(os.path.abspath(__file__))
    for folder in ("uploads", "converted_files"):
        target_dir = os.path.join(base_dir, folder)
        if os.path.exists(target_dir):
            try:
                for entry in os.scandir(target_dir):
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            import shutil
                            shutil.rmtree(entry.path, ignore_errors=True)
                        elif entry.is_file(follow_symlinks=False):
                            os.remove(entry.path)
                    except Exception:
                        pass
            except Exception:
                pass


def main():
    use_browser_only = "--browser" in sys.argv
    server = thread = None
    write_diagnostic(f"Inicio frozen={getattr(sys, 'frozen', False)} argv={sys.argv!r}")
    cleanup_local_temp_files()
    try:
        default_port_free = is_port_free(8000)
        existing_instance = not default_port_free and is_documorph_running(8000)
        target_port = 8000 if default_port_free or existing_instance else find_available_port(8001)
        app_url = f"http://127.0.0.1:{target_port}"

        if existing_instance:
            write_diagnostic(f"Instancia existente en {app_url}")
            print(f"[DocuMorph Pro] Ya existe una instancia activa en {app_url}")
        else:
            write_diagnostic(f"Iniciando servidor en {app_url}")
            print(f"[DocuMorph Pro] Iniciando núcleo en {app_url} ...")
            server, thread = start_server_thread(target_port)
            if not wait_for_server(target_port, server, thread):
                write_diagnostic(f"El servidor no inició; thread_alive={thread.is_alive()} started={server.started}")
                raise RuntimeError("El servidor local no pudo iniciarse. Comprueba el puerto e inténtalo de nuevo.")
            write_diagnostic("Servidor listo")

        if not use_browser_only:
            try:
                open_native_window(app_url)
                return 0
            except Exception as error:
                print(f"[AVISO] No se pudo abrir la ventana de escritorio ({error}).")

        open_browser(app_url)
        if thread is not None:
            wait_for_browser_server(thread)
        return 0
    except KeyboardInterrupt:
        return 0
    except Exception as error:
        write_diagnostic(f"Error de arranque: {type(error).__name__}: {error}")
        show_startup_error(error)
        return 1
    finally:
        if server is not None:
            server.should_exit = True
            if thread is not None:
                thread.join(timeout=10.0)
        cleanup_local_temp_files()
        write_diagnostic("Aplicación cerrada")


if __name__ == "__main__":
    raise SystemExit(main())
