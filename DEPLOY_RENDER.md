# Subir DocuMorph Pro a Render

## Antes de subir

El paquete contiene el código, los estilos actuales, las dependencias fijadas y las pruebas. No incluye documentos de usuarios, archivos convertidos, cachés ni contraseñas.

1. Descomprime el ZIP.
2. Sube su contenido a un repositorio de GitHub. `render.yaml`, `requirements.txt` y la carpeta `app` deben quedar en la raíz del repositorio.
3. En Render elige **New → Blueprint**, conecta el repositorio y revisa el servicio `documorph-pro`.
4. El archivo `render.yaml` configura Python 3.12.14, la instalación, el puerto y `/healthz`.

Si prefieres crear un **Web Service** manualmente:

| Campo | Valor |
| --- | --- |
| Runtime | Python 3 |
| Python version / variable `PYTHON_VERSION` | `3.12.14` |
| Build Command | `pip install -r requirements.txt` |
| Start Command | `python -m uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1 --limit-concurrency 16` |
| Health Check Path | `/healthz` |

Mantén **un proceso y una instancia**: las sesiones de PDF usan memoria y archivos temporales de esa instancia. Para varias instancias se necesita almacenamiento y registro de trabajos compartidos.

## Verificación después del despliegue

- Abre `https://TU-SERVICIO.onrender.com/healthz`: debe responder `{"status":"ok"}`.
- Convierte una imagen PNG a ICO y descarga el resultado.
- Convierte un PDF digital a Word y comprueba su texto.
- Prueba PNG/JPG/WebP y quitar fondo.
- Abre la app en una ventana privada y confirma que no ve el historial de la otra sesión.

## Límites de esta versión

- Máximo 50 MB por archivo, 12 megapíxeles por imagen y 20 PDF por lote.
- Un trabajo pesado a la vez para reducir los picos de memoria. El servidor sigue respondiendo durante las conversiones.
- Los documentos se eliminan por antigüedad: 2 horas, con revisión cada 30 minutos.
- En Render, los archivos se envían al servidor para procesarlos. En ejecución local, se procesan en tu computadora.
- En Render Free, los archivos y el historial pueden perderse al reiniciar, desplegar o suspender el servicio. Descarga los resultados antes de salir.
- Los PDF escaneados y el modo réplica visual producen páginas como imágenes dentro de Word; no hay OCR de texto.
- El botón para abrir una carpeta del equipo está desactivado en Render.

El plan Free permite una demostración. Su memoria limitada puede resultar insuficiente para documentos complejos, aunque el archivo no exceda los límites. Las pruebas locales y la comprobación de paquetes Linux no sustituyen una prueba en el servicio real.

## Ejecutar pruebas

Desde la raíz del proyecto:

```text
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
python -m tests.check_pdf
```

## Documentación oficial

- [FastAPI en Render](https://render.com/docs/deploy-fastapi)
- [Versión de Python](https://render.com/docs/python-version)
- [Comprobación de salud](https://render.com/docs/health-checks)
- [Límites de Render Free y archivos temporales](https://render.com/docs/free)
