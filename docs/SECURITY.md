# Seguridad y privacidad

- **Procesamiento local:** En escritorio Windows y en modo offline Android los archivos nunca salen del dispositivo.
- **Aislamiento de sesiones:** Cada visitante recibe un identificador de sesión aleatorio (`documorph_session` / `X-Session-ID`); no es posible listar ni descargar archivos de otra sesión.
- **Prevención de Path Traversal y nombres reservados:** Todos los nombres de archivo pasan por `sanitize_filename()` y bloqueo de nombres reservados de Windows (`CON`, `PRN`, `AUX`, `NUL`, `COM*`, `LPT*`).
- **Límites de recursos:** Máximo `50 MB` por archivo, `12 megapíxeles` por imagen y `2000` páginas en unión/división.
- **Escritura atómica:** Los archivos de salida se escriben primero en temporales `.tmp` verificados antes de moverse al destino final.
- **Limpieza automática:** Los archivos temporales caducan automáticamente (1–2 horas) y se limpian al iniciar/cerrar la aplicación de escritorio.
- **Sin firma comercial:** El ejecutable Windows y el APK de distribución comunitaria no usan certificado comercial de pago; Windows SmartScreen o Android pueden mostrar el aviso estándar de editor desconocido. Verifica siempre los hashes SHA-256 publicados en Releases.
