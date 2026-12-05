# Pruebas y validación

## Suite automatizada

Las pruebas cubren conversión PDF→DOCX, unión, división, compresión, exportación a imágenes, creación de PDF desde imágenes, editor visual y de texto, herramientas de imagen, descarga multimedia y aislamiento de sesiones:

```powershell
python -m unittest discover -s tests -v
python -m tests.check_pdf
```

## Validación cruzada

- Las pruebas API usan `FastAPI TestClient` con directorios temporales aislados por prueba y comprobación de códigos HTTP (`200`, `400`, `403`, `404`, `409`, `413`, `422`).
- Cada salida PDF generada se reabre con `PyMuPDF` para validar número de páginas e integridad antes de publicarse al usuario.
- La compilación del APK Android se valida mediante GitHub Actions (`./gradlew assembleRelease`) sobre `ubuntu-latest`.
