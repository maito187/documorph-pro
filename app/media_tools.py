"""Descargas públicas en segundo plano, aisladas por sesión."""
import copy
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit, parse_qs, quote, urljoin
from concurrent.futures import ThreadPoolExecutor

from fastapi import HTTPException
from pydantic import BaseModel, Field
from typing import Literal

LIMIT = 512 * 1024 * 1024
COVER_SOURCE_LIMIT = 20 * 1024 * 1024
COVER_SIZE = 1000


class MediaRequest(BaseModel):
    url: str = Field(min_length=10, max_length=2048)
    format: Literal['mp4', 'mp3'] = 'mp4'
    quality: Literal[720, 1080] = 720


def validate_url(url):
    try:
        p = urlsplit(url.strip())
        if p.scheme != 'https' or p.username or p.password or p.port not in (None, 443):
            raise ValueError()
        host = p.hostname
        if host in ('youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'):
            video = p.path.strip('/') if host == 'youtu.be' else (
                parse_qs(p.query).get('v', [''])[0] if p.path == '/watch' else
                p.path.split('/')[2] if re.fullmatch(r'/(shorts|live)/[\w-]{11}/?', p.path) else '')
            if not re.fullmatch(r'[A-Za-z0-9_-]{11}', video):
                raise ValueError()
            return 'youtube', 'https://www.youtube.com/watch?v=' + video
        if host in ('www.tiktok.com', 'tiktok.com', 'm.tiktok.com') and re.fullmatch(r'/@[\w.-]+/video/\d{10,25}/?', p.path):
            return 'tiktok', 'https://www.tiktok.com' + p.path.rstrip('/')
        if host in ('vm.tiktok.com', 'vt.tiktok.com') and re.fullmatch(r'/[A-Za-z0-9]{5,30}/?', p.path):
            return 'tiktok', f'https://{host}' + p.path
        if host in ('instagram.com', 'www.instagram.com', 'm.instagram.com'):
            match = re.fullmatch(r'/(?:[A-Za-z0-9_.]+/)?(p|tv|reels?)/([A-Za-z0-9_-]{5,64})/?', p.path)
            if match:
                kind = 'reel' if match[1].startswith('reel') else match[1]
                return 'instagram', f'https://www.instagram.com/{kind}/{match[2]}/'
        if host in ('fb.watch', 'www.fb.watch') and re.fullmatch(r'/[A-Za-z0-9_-]{3,80}/?', p.path):
            return 'facebook', 'https://fb.watch' + p.path
        if host in ('facebook.com', 'www.facebook.com', 'm.facebook.com', 'mbasic.facebook.com', 'web.facebook.com'):
            if p.path.rstrip('/') in ('/watch', '/video.php'):
                video = parse_qs(p.query).get('v', [''])[0]
                if re.fullmatch(r'\d{5,30}', video):
                    return 'facebook', 'https://www.facebook.com/watch/?v=' + video
            if re.fullmatch(r'/(?:reel/\d{5,30}|(?:[A-Za-z0-9_.-]+/)?videos/(?:[A-Za-z0-9_.-]+/)?\d{5,30}|share/[rv]/[A-Za-z0-9_-]{5,80})/?', p.path):
                if '/share/' not in p.path:
                    return 'facebook', 'https://www.facebook.com/watch/?v=' + p.path.rstrip('/').split('/')[-1]
                return 'facebook', 'https://www.facebook.com' + p.path.rstrip('/') + '/'
    except (ValueError, IndexError):
        pass
    raise HTTPException(422, 'Pega un enlace HTTPS de un video de YouTube, TikTok, Instagram o Facebook. No se admiten perfiles, listas ni otros sitios.')


def resolve_facebook_link(url, cancelled):
    """Resuelve los enlaces compartidos sin seguir redirecciones a otros sitios."""
    import requests
    for _ in range(5):
        if cancelled.is_set():
            raise RuntimeError('Descarga cancelada.')
        parsed = urlsplit(url)
        if parsed.hostname == 'www.facebook.com' and not parsed.path.startswith('/share/'):
            return url
        with requests.get(url, allow_redirects=False, stream=True, timeout=15,
                          headers={'User-Agent': 'Mozilla/5.0'}) as response:
            if response.status_code not in (301, 302, 303, 307, 308):
                break
            target = urljoin(url, response.headers.get('Location', ''))
            if urlsplit(target).path.startswith('/login'):
                raise RuntimeError('Facebook requiere iniciar sesión para abrir este enlace. Prueba con otro video público.')
            try:
                platform, url = validate_url(target)
            except HTTPException as exc:
                raise RuntimeError('Facebook no pudo resolver el enlace. Copia el enlace directo del video o reel.') from exc
            if platform != 'facebook':
                raise RuntimeError('Facebook redirige fuera de la plataforma. Usa el enlace directo del video.')
    raise RuntimeError('Facebook no pudo resolver el enlace. Copia el enlace directo del video o reel.')


def clean_formats(info):
    """Solo fuentes de reproducción; nunca la fuente de descarga con marca."""
    return [f for f in info.get('formats', []) if
            not f.get('has_watermark') and
            'watermark' not in str(f.get('format_note', '')).lower() and
            'download' not in str(f.get('format_id', '')).lower() and
            not f.get('has_drm')]


def result_filename(title, key, kind, directory):
    """Deja margen al límite de rutas de Windows, también con emojis."""
    suffix = '_' + key[:8] + '.' + kind
    budget = min(100, 240 - len(str(directory).encode('utf-16-le')) // 2 - len(suffix) - 1)
    if budget < 1:
        raise RuntimeError('La carpeta de salida tiene una ruta demasiado larga. Mueve la app a una carpeta más corta.')
    title = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', title).strip(' .') or 'Video'
    title = title.encode('utf-16-le')[:budget * 2].decode('utf-16-le', errors='ignore').strip(' .') or 'Video'[:budget]
    return title + suffix


def _clean_tag(value, limit=300):
    """Normaliza texto externo antes de guardarlo en las etiquetas ID3."""
    if value is None:
        return ''
    text = re.sub(r'[\x00-\x1f\x7f]+', ' ', str(value))
    return re.sub(r'\s+', ' ', text).strip()[:limit]


def mp3_metadata(info):
    """Extrae solo metadatos útiles y compatibles con reproductores comunes."""
    title = _clean_tag(info.get('track') or info.get('title') or 'Audio')
    artist = _clean_tag(info.get('artist') or info.get('creator') or
                        info.get('uploader') or info.get('channel'))
    album = _clean_tag(info.get('album'))
    year = re.sub(r'\D', '', str(info.get('release_year') or ''))[:4]
    if len(year) != 4:
        published = info.get('release_date') or info.get('upload_date') or ''
        published = re.sub(r'\D', '', str(published))
        year = published[:4] if len(published) >= 4 else ''
    tags = {'title': title}
    if artist:
        tags['artist'] = artist
    if album:
        tags['album'] = album
    album_artist = _clean_tag(info.get('album_artist'))
    if album_artist:
        tags['album_artist'] = album_artist
    if year:
        tags['date'] = year
    track = info.get('track_number')
    if isinstance(track, int) and track > 0:
        tags['track'] = str(track)
    elif isinstance(track, str) and re.fullmatch(r'\d{1,4}', track.strip()):
        tags['track'] = str(int(track))
    genre = info.get('genre')
    if not genre and isinstance(info.get('genres'), (list, tuple)):
        genre = ', '.join(str(item) for item in info['genres'][:5])
    genre = _clean_tag(genre)
    if genre:
        tags['genre'] = genre
    return tags


def find_thumbnail_files(staging):
    """Devuelve miniaturas descargadas por yt-dlp, primero las de mayor calidad."""
    allowed = {'.jpg', '.jpeg', '.png', '.webp', '.bmp', '.avif'}
    candidates = []
    for path in staging.glob('source.*'):
        try:
            size = path.stat().st_size
            if path.is_file() and path.suffix.lower() in allowed and 0 < size <= COVER_SOURCE_LIMIT:
                candidates.append((size, path))
        except OSError:
            continue
    return [path for _, path in sorted(candidates, key=lambda item: item[0], reverse=True)]


def _cover_font(size, bold=False):
    from PIL import ImageFont
    windows = Path(os.environ.get('WINDIR', r'C:\Windows')) / 'Fonts'
    candidates = [windows / ('segoeuib.ttf' if bold else 'segoeui.ttf'),
                  'DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf']
    for candidate in candidates:
        try:
            return ImageFont.truetype(str(candidate), size=size)
        except (OSError, ValueError):
            pass
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _draw_centered_text(draw, text, y, max_width, font_size, fill, max_chars):
    """Dibuja una línea legible sin desbordar la portada genérica."""
    original = _clean_tag(text, max_chars + 1) or 'Audio'
    truncated = len(original) > max_chars
    text = original[:max_chars].rstrip()
    if truncated:
        text = text.rstrip() + '…'
    font = _cover_font(font_size, bold=True)
    while font_size > 26 and _text_width(draw, text, font) > max_width:
        font_size -= 3
        font = _cover_font(font_size, bold=True)
    text = _fit_line(draw, text, font, max_width)
    box = draw.textbbox((0, 0), text, font=font)
    draw.text(((COVER_SIZE - (box[2] - box[0])) / 2 - box[0], y), text, font=font, fill=fill)


def _text_width(draw, text, font):
    box = draw.textbbox((0, 0), text, font=font)
    return box[2] - box[0]


def _fit_line(draw, text, font, max_width):
    """Recorta con puntos suspensivos si ni la fuente mínima cabe en la portada."""
    if _text_width(draw, text, font) <= max_width:
        return text
    stem = text.removesuffix('…').rstrip()
    while stem and _text_width(draw, stem + '…', font) > max_width:
        stem = stem[:-1].rstrip()
    return (stem + '…') if stem else '…'


def create_album_cover(thumbnails, target, title='Audio', artist=''):
    """Crea una carátula JPEG cuadrada; usa la miniatura o un diseño de respaldo."""
    from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps

    for thumbnail in thumbnails:
        try:
            with Image.open(thumbnail) as opened:
                if opened.width < 2 or opened.height < 2 or opened.width * opened.height > 50_000_000:
                    continue
                opened.load()
                source = ImageOps.exif_transpose(opened).convert('RGB')
            background = ImageOps.fit(source, (COVER_SIZE, COVER_SIZE), method=Image.Resampling.LANCZOS)
            background = background.filter(ImageFilter.GaussianBlur(COVER_SIZE // 32))
            background = ImageEnhance.Brightness(background).enhance(.58)
            foreground = ImageOps.contain(source, (COVER_SIZE, COVER_SIZE), method=Image.Resampling.LANCZOS)
            left = (COVER_SIZE - foreground.width) // 2
            top = (COVER_SIZE - foreground.height) // 2
            background.paste(foreground, (left, top))
            background.save(target, 'JPEG', quality=90, optimize=True, progressive=True)
            return 'thumbnail'
        except (OSError, ValueError, Image.DecompressionBombError):
            continue

    # Incluso sin miniatura, el MP3 conserva una carátula atractiva y reconocible.
    cover = Image.new('RGB', (COVER_SIZE, COVER_SIZE), '#312e81')
    draw = ImageDraw.Draw(cover)
    start, end = (79, 70, 229), (14, 165, 233)
    for y in range(COVER_SIZE):
        ratio = y / max(1, COVER_SIZE - 1)
        color = tuple(round(a + (b - a) * ratio) for a, b in zip(start, end))
        draw.line((0, y, COVER_SIZE, y), fill=color)
    draw.ellipse((180, 105, 820, 745), fill='#111827', outline='#94a3b8', width=8)
    for inset in (42, 94, 150):
        draw.ellipse((180 + inset, 105 + inset, 820 - inset, 745 - inset),
                     outline='#334155', width=5)
    draw.ellipse((425, 350, 575, 500), fill='#818cf8')
    draw.ellipse((478, 403, 522, 447), fill='#eef2ff')
    draw.rounded_rectangle((72, 760, 928, 936), radius=38, fill='#0f172a')
    _draw_centered_text(draw, title, 790, 770, 54, '#ffffff', 52)
    if artist:
        artist = _clean_tag(artist, 58)
        font_size = 30
        font = _cover_font(font_size)
        while font_size > 20 and _text_width(draw, artist, font) > 770:
            font_size -= 2
            font = _cover_font(font_size)
        artist = _fit_line(draw, artist, font, 770)
        box = draw.textbbox((0, 0), artist, font=font)
        draw.text(((COVER_SIZE - (box[2] - box[0])) / 2 - box[0], 870), artist,
                  font=font, fill='#c7d2fe')
    cover.save(target, 'JPEG', quality=90, optimize=True, progressive=True)
    return 'generated'


def ffmpeg_path():
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def node_path():
    bundled = Path(getattr(sys, '_MEIPASS', Path(__file__).resolve().parents[1])) / 'tools' / 'node.exe'
    return str(bundled) if bundled.is_file() else shutil.which('node')


def provider_error(message):
    text = message.lower()
    if 'ip address is blocked' in text or 'confirm you’re not a bot' in text or "confirm you're not a bot" in text:
        return 'La plataforma ha bloqueado la descarga desde esta conexión. Inténtalo más tarde.'
    if any(term in text for term in ('private video', 'login required', 'sign in', 'log in', 'requires login', 'login_required', 'private post')):
        return 'El video requiere iniciar sesión y no se puede descargar desde esta herramienta.'
    if 'video is unavailable' in text or 'video unavailable' in text or 'not available' in text:
        return 'Este video no está disponible. Prueba con otro enlace.'
    return 'No se pudo descargar. Comprueba el enlace; el video puede ser privado o la plataforma puede bloquear la descarga.'


def transcode(source, target, kind, cancelled, quality=720, cover=None, metadata=None):
    args = [ffmpeg_path(), '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', str(source)]
    has_cover = False
    if kind == 'mp3':
        try:
            has_cover = bool(cover and Path(cover).is_file())
        except OSError:
            has_cover = False
        if has_cover:
            args += ['-i', str(cover)]
        args += ['-map_metadata', '-1', '-map', '0:a:0']
        if has_cover:
            args += ['-map', '1:v:0']
        args += ['-c:a', 'libmp3lame', '-b:a', '192k', '-id3v2_version', '3']
        for key, value in (metadata or {}).items():
            if key in {'title', 'artist', 'album', 'album_artist', 'date', 'track', 'genre'} and value:
                args += ['-metadata', f'{key}={_clean_tag(value)}']
        if has_cover:
            # La imagen ya es un único fotograma. `-frames:v 1` también puede
            # hacer que FFmpeg termine el MP3 al cerrar ese flujo y corte el audio.
            args += ['-c:v', 'mjpeg', '-q:v', '2',
                     '-metadata:s:v:0', 'title=Album cover',
                     '-metadata:s:v:0', 'comment=Cover (front)',
                     '-disposition:v:0', 'attached_pic']
        else:
            args += ['-vn']
    else:
        args += ['-map', '0:v:0', '-map', '0:a:0?', '-vf',
                 f"scale=w='if(gte(iw,ih),-2,trunc(min(iw,{quality})/2)*2)':h='if(gte(iw,ih),trunc(min(ih,{quality})/2)*2,-2)'",
                 '-c:v', 'libx264', '-preset', 'fast', '-crf', '22',
                 '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart']
    args += [str(target)]
    with open(target.with_suffix('.log'), 'wb') as log:
        proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=log,
                                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        deadline = time.monotonic() + 1800
        while proc.poll() is None:
            if cancelled.wait(.25) or time.monotonic() > deadline:
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
                raise RuntimeError('Descarga cancelada.' if cancelled.is_set() else 'La conversión tardó demasiado.')
        if proc.returncode or not target.is_file() or not target.stat().st_size:
            raise RuntimeError('No se pudo preparar el archivo. Prueba con otro video.')
    return has_cover


class MediaJobs:
    def __init__(self):
        self.lock = threading.RLock()
        self.jobs = {}
        self.pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix='media')

    def update(self, job, **values):
        with self.lock:
            job.update(values)

    def cancel_all(self):
        with self.lock:
            for job in self.jobs.values():
                if job['state'] in ('working', 'cancelling'):
                    job['cancel'].set()

    def get(self, sid, key):
        with self.lock:
            job = self.jobs.get(key)
            if not job or job['session'] != sid:
                raise HTTPException(404, 'Descarga no encontrada.')
            return job

    def public(self, job):
        with self.lock:
            return {k: copy.deepcopy(v) for k, v in job.items() if k not in ('session', 'cancel', 'created')}

    def start(self, sid, request, upload, output):
        platform, url = validate_url(request.url)
        if os.environ.get('RENDER'):
            raise HTTPException(503, 'Las descargas de video están disponibles en la app de escritorio.')
        with self.lock:
            for key, old in list(self.jobs.items()):
                if old['state'] in ('done', 'error', 'cancelled') and time.time() - old['created'] > 7200:
                    del self.jobs[key]
            active = [j for j in self.jobs.values() if j['state'] in ('working', 'cancelling')]
            if any(j['session'] == sid for j in active):
                raise HTTPException(409, 'Espera a que termine tu descarga actual o cancélala.')
            if len(active) >= 2 or len(self.jobs) >= 200:
                raise HTTPException(429, 'Hay descargas en curso. Inténtalo dentro de unos minutos.')
            key = uuid.uuid4().hex
            job = dict(id=key, session=sid, cancel=threading.Event(), created=time.time(),
                       state='working', stage='Consultando el video…', progress=0, title='', platform=platform,
                       format=request.format, cover_embedded=False)
            self.jobs[key] = job
        self.pool.submit(self.run, job, request, url, Path(upload), Path(output))
        return self.public(job)

    def run(self, job, request, url, upload, output):
        from yt_dlp import YoutubeDL
        staging = upload / ('media_' + job['id'])
        staging.mkdir(parents=True, exist_ok=True)
        cancel = job['cancel']
        received = {}

        def check():
            if cancel.is_set():
                raise RuntimeError('Descarga cancelada.')

        def hook(data):
            check()
            filename = data.get('filename', '')
            received[filename] = data.get('downloaded_bytes', 0)
            if sum(received.values()) > LIMIT:
                raise RuntimeError('El video supera el límite de 512 MB.')
            total = data.get('total_bytes') or data.get('total_bytes_estimate')
            progress = min(85, round(85 * data.get('downloaded_bytes', 0) / total)) if total else 0
            self.update(job, stage='Descargando…', progress=progress)

        class Logger:
            def debug(self, message): pass
            def warning(self, message): pass
            def error(self, message): pass

        opts = dict(quiet=True, no_warnings=True, logger=Logger(), noplaylist=True,
                    socket_timeout=20, retries=2, fragment_retries=2, concurrent_fragment_downloads=1,
                    max_filesize=LIMIT, cachedir=False, windowsfilenames=True,
                    outtmpl=str(staging / 'source.%(ext)s'), progress_hooks=[hook],
                    postprocessor_hooks=[lambda data: check()],
                    writethumbnail=request.format == 'mp3',
                    ffmpeg_location=ffmpeg_path(), restrictfilenames=True,
                    format='bestaudio/best' if request.format == 'mp3' else
                    ('bestvideo+bestaudio/best' if job['platform'] != 'youtube' else
                     f'bestvideo[height<={request.quality}]+bestaudio/best[height<={request.quality}]'),
                    merge_output_format='mkv', js_runtimes={'node': {'path': node_path()}} if node_path() else {},
                    remote_components=set())
        try:
            if job['platform'] == 'facebook':
                url = resolve_facebook_link(url, cancel)
            with YoutubeDL(opts) as ydl:
                info = ydl.extract_info(url, download=False)
                check()
                if not info or info.get('_type') in ('playlist', 'multi_video') or info.get('is_live') or info.get('has_drm'):
                    raise RuntimeError('Este enlace no es un video público descargable.')
                if (info.get('duration') or 0) > 7200:
                    raise RuntimeError('El límite es de dos horas por video.')
                if job['platform'] == 'tiktok':
                    info['formats'] = clean_formats(info)
                    if not info['formats']:
                        raise RuntimeError('TikTok no ofrece una versión sin marca para este video.')
                    # Seleccionar de nuevo después de excluir las fuentes con marca.
                    for key in ('requested_formats', 'requested_downloads', 'url', 'format_id'):
                        info.pop(key, None)
                self.update(job, title=str(info.get('title') or 'Video')[:200], stage='Preparando la descarga…')
                processed = ydl.process_ie_result(info, download=True)
                if isinstance(processed, dict):
                    info = processed
            check()
            candidates = [p for p in staging.glob('source.*') if p.suffix in ('.mp4', '.mkv', '.webm', '.m4a', '.mp3', '.opus', '.ogg')]
            if not candidates:
                raise RuntimeError('No se recibió un archivo válido; puede superar el límite de 512 MB.')
            source = max(candidates, key=lambda p: p.stat().st_size)
            tags = {}
            cover = None
            cover_origin = ''
            if request.format == 'mp3':
                tags = mp3_metadata(info)
                self.update(job, stage='Creando MP3 con carátula…', progress=90)
                cover = staging / 'cover.jpg'
                cover_origin = create_album_cover(
                    find_thumbnail_files(staging), cover,
                    tags.get('title') or job['title'], tags.get('artist', ''))
            else:
                self.update(job, stage='Preparando MP4…', progress=90)
            target = staging / ('ready.' + request.format)
            cover_embedded = transcode(source, target, request.format, cancel, request.quality,
                                       cover=cover, metadata=tags)
            check()
            if target.stat().st_size > LIMIT:
                raise RuntimeError('El archivo final supera el límite de 512 MB.')
            filename = result_filename(job['title'], job['id'], request.format, output)
            with self.lock:
                check()
                os.replace(target, output / filename)
                self.update(job, state='done', stage='Tu archivo está listo', progress=100,
                            filename=filename, size=(output / filename).stat().st_size,
                            download_url='/api/download/' + quote(filename, safe=''),
                            cover_embedded=cover_embedded,
                            cover_source=cover_origin if cover_embedded else '',
                            artist=tags.get('artist', ''))
        except Exception as exc:
            # Los errores del proveedor contienen direcciones internas; no se exponen.
            message = str(exc)
            known = ('El video supera', 'El límite', 'TikTok no ofrece', 'Facebook ', 'Este enlace', 'El archivo final',
                     'No se pudo preparar', 'No se recibió', 'La conversión tardó', 'La carpeta de salida')
            self.update(job, state='cancelled' if cancel.is_set() else 'error',
                        stage='Descarga cancelada.' if cancel.is_set() else message if message.startswith(known) else
                        provider_error(message))
        finally:
            shutil.rmtree(staging, ignore_errors=True)


jobs = MediaJobs()


def register_media(app, session, directories):
    from fastapi import Request, Response

    @app.post('/api/media/jobs')
    def start_media(payload: MediaRequest, request: Request, response: Response):
        sid = session(request, response)
        upload, output = directories(sid)
        return jobs.start(sid, payload, upload, output)

    @app.get('/api/media/jobs/{key}')
    def get_media(key: str, request: Request, response: Response):
        return jobs.public(jobs.get(session(request, response), key))

    @app.delete('/api/media/jobs/{key}')
    def cancel_media(key: str, request: Request, response: Response):
        job = jobs.get(session(request, response), key)
        with jobs.lock:
            if job['state'] == 'working':
                job['cancel'].set()
                jobs.update(job, state='cancelling', stage='Cancelando…')
        return jobs.public(job)
