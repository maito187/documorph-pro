import copy
import functools
import io
import json
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
from mutagen.id3 import ID3, PictureType
from PIL import Image
from app import main, media_tools as media


class MediaTests(unittest.TestCase):
    def make_audio_fixture(self, path):
        result = subprocess.run([
            media.ffmpeg_path(), '-hide_banner', '-loglevel', 'error', '-y',
            '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4', str(path),
        ], capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def assert_mp3_cover(self, path, title, artist):
        tags = ID3(path)
        self.assertEqual(tags['TIT2'].text, [title])
        self.assertEqual(tags['TPE1'].text, [artist])
        pictures = tags.getall('APIC')
        self.assertEqual(len(pictures), 1)
        picture = pictures[0]
        self.assertEqual(picture.type, PictureType.COVER_FRONT)
        self.assertEqual(picture.mime, 'image/jpeg')
        with Image.open(io.BytesIO(picture.data)) as embedded:
            embedded.load()
            self.assertEqual(embedded.format, 'JPEG')
            self.assertEqual(embedded.size, (1000, 1000))

    def test_mp3_embeds_square_cover_title_and_artist(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / 'source.wav'
            thumbnail = root / 'thumbnail.png'
            cover = root / 'cover.jpg'
            target = root / 'ready.mp3'
            self.make_audio_fixture(source)
            Image.new('RGB', (1600, 900), '#e11d48').save(thumbnail, 'PNG')

            title = 'Canción de prueba 🎵'
            artist = 'Artista Ñ'
            metadata = media.mp3_metadata({
                'title': 'Título secundario',
                'track': title,
                'uploader': 'Canal secundario',
                'artist': artist,
            })
            self.assertEqual(media.create_album_cover(
                [thumbnail], cover, title, artist), 'thumbnail')
            with Image.open(cover) as prepared:
                prepared.load()
                self.assertEqual(prepared.format, 'JPEG')
                self.assertEqual(prepared.size, (1000, 1000))

            media.transcode(source, target, 'mp3', threading.Event(),
                            cover=cover, metadata=metadata)
            self.assert_mp3_cover(target, title, artist)

    def test_mp3_uses_generated_cover_when_thumbnail_is_missing_or_corrupt(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / 'source.wav'
            corrupt = root / 'thumbnail.jpg'
            corrupt.write_bytes(b'not an image')
            self.make_audio_fixture(source)
            title = 'Audio sin miniatura'
            artist = 'Canal de prueba'

            for name, thumbnails in [('missing', []), ('corrupt', [corrupt])]:
                with self.subTest(thumbnail=name):
                    cover = root / f'cover-{name}.jpg'
                    target = root / f'ready-{name}.mp3'
                    self.assertEqual(media.create_album_cover(
                        thumbnails, cover, title, artist), 'generated')
                    with Image.open(cover) as generated:
                        generated.load()
                        self.assertEqual(generated.format, 'JPEG')
                        self.assertEqual(generated.size, (1000, 1000))
                    media.transcode(
                        source, target, 'mp3', threading.Event(), cover=cover,
                        metadata={'title': title, 'artist': artist})
                    self.assert_mp3_cover(target, title, artist)

    def test_windows_path_budget_includes_unicode_and_extension(self):
        directory = 'C:\\programa\\' + 'a' * 145
        for title in ['Nombre muy largo ' * 30, '🎬' * 100, ' . ', 'test<>:"/\\|?*']:
            name = media.result_filename(title, '12345678abcdefgh', 'mp4', directory)
            self.assertLessEqual(len((directory + '\\' + name).encode('utf-16-le')) // 2, 240)
            self.assertTrue(name.endswith('_12345678.mp4'))
            self.assertFalse(any(x in name for x in '<>:"/\\|?*'))
        with self.assertRaises(RuntimeError):
            media.result_filename('Video', '12345678', 'mp4', 'C:\\' + 'a' * 240)

    def test_instagram_links_and_profiles(self):
        for url, expected in [
            ('https://www.instagram.com/reel/Chunk8-jurw/?igsh=abc', 'https://www.instagram.com/reel/Chunk8-jurw/'),
            ('https://instagram.com/p/aye83DjauH/', 'https://www.instagram.com/p/aye83DjauH/'),
            ('https://www.instagram.com/name/reels/Chunk8-jurw/', 'https://www.instagram.com/reel/Chunk8-jurw/')]:
            self.assertEqual(media.validate_url(url), ('instagram', expected))
        for url in ['https://instagram.com/profile/', 'https://instagram.com/stories/user/12345/',
                    'https://instagram.com.evil.test/reel/Chunk8-jurw/', 'https://user:pw@instagram.com/p/aye83DjauH/']:
            with self.assertRaises(HTTPException): media.validate_url(url)

    def test_facebook_video_links(self):
        for url in ['https://m.facebook.com/reel/1195289147628387/?mibextid=x',
                    'https://www.facebook.com/user/videos/1195289147628387/',
                    'https://facebook.com/videos/1195289147628387/',
                    'https://www.facebook.com/video.php?v=1195289147628387',
                    'https://www.facebook.com/watch/?v=1195289147628387&other=1']:
            self.assertEqual(media.validate_url(url), ('facebook', 'https://www.facebook.com/watch/?v=1195289147628387'))
        self.assertEqual(media.validate_url('https://fb.watch/AbCdEf123/')[0], 'facebook')
        self.assertEqual(media.validate_url('https://www.facebook.com/share/r/AbCdEf123/?mibextid=x'),
                         ('facebook', 'https://www.facebook.com/share/r/AbCdEf123/'))
        for url in ['https://www.facebook.com/user/', 'https://facebook.com/watch/',
                    'https://www.facebook.com/groups/12345', 'https://facebook.com.evil.test/reel/123456/']:
            with self.assertRaises(HTTPException): media.validate_url(url)

    def test_facebook_redirects_stay_on_supported_video_urls(self):
        from unittest.mock import MagicMock
        response = MagicMock(); response.__enter__.return_value = response
        response.status_code = 302
        for destination, valid in [('https://www.facebook.com/reel/1195289147628387/', True),
                                   ('https://127.0.0.1/secret', False), ('https://youtu.be/BaW_jenozKc', False),
                                   ('https://www.facebook.com/login/?next=video', False)]:
            response.headers = {'Location': destination}
            with patch('requests.get', return_value=response) as get:
                if valid:
                    self.assertEqual(media.resolve_facebook_link('https://fb.watch/AbCdEf123/', threading.Event()),
                                     'https://www.facebook.com/watch/?v=1195289147628387')
                else:
                    with self.assertRaises(RuntimeError):
                        media.resolve_facebook_link('https://fb.watch/AbCdEf123/', threading.Event())
                self.assertFalse(get.call_args.kwargs['allow_redirects'])
        response.status_code = 200
        with patch('requests.get', return_value=response), self.assertRaises(RuntimeError):
            media.resolve_facebook_link('https://fb.watch/AbCdEf123/', threading.Event())

    def test_instagram_album_rejected_without_partial_result(self):
        from yt_dlp import YoutubeDL
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); output = root / 'output'; output.mkdir()
            worker = media.MediaJobs()
            job = dict(id='album', cancel=threading.Event(), platform='instagram', title='')
            with patch.object(YoutubeDL, 'extract_info', return_value={'_type': 'playlist', 'entries': []}):
                worker.run(job, media.MediaRequest(url='https://instagram.com/p/aye83DjauH/'),
                           'https://www.instagram.com/p/aye83DjauH/', root / 'uploads', output)
            self.assertEqual(job['state'], 'error')
            self.assertEqual(list(output.iterdir()), [])
            self.assertIn('iniciar sesión', media.provider_error('login required'))
            worker.pool.shutdown(wait=True)

    def test_portrait_video_keeps_orientation_and_respects_quality(self):
        import cv2
        with tempfile.TemporaryDirectory() as temp:
            source, target = Path(temp) / 'vertical.mp4', Path(temp) / 'result.mp4'
            made = subprocess.run([media.ffmpeg_path(), '-hide_banner', '-loglevel', 'error', '-y',
                '-f', 'lavfi', '-i', 'color=c=red:s=1080x1920:r=5:d=0.2', '-c:v', 'libx264', str(source)], capture_output=True)
            self.assertEqual(made.returncode, 0, made.stderr)
            media.transcode(source, target, 'mp4', threading.Event(), 720)
            video = cv2.VideoCapture(str(target))
            try:
                self.assertEqual((int(video.get(cv2.CAP_PROP_FRAME_WIDTH)), int(video.get(cv2.CAP_PROP_FRAME_HEIGHT))), (720, 1280))
                self.assertTrue(video.read()[0])
            finally:
                video.release()

    def test_url_normalization(self):
        for url in ['https://youtu.be/BaW_jenozKc?si=abc', 'https://www.youtube.com/shorts/BaW_jenozKc',
                    'https://music.youtube.com/watch?v=BaW_jenozKc&list=xyz']:
            self.assertEqual(media.validate_url(url), ('youtube', 'https://www.youtube.com/watch?v=BaW_jenozKc'))
        self.assertEqual(media.validate_url('https://vm.tiktok.com/abcdef/')[0], 'tiktok')

    def test_reject_other_sites_credentials_ports_playlists(self):
        for url in ['http://youtu.be/BaW_jenozKc', 'https://127.0.0.1/video', 'https://youtube.com.evil.test/watch?v=BaW_jenozKc',
                    'https://user:pass@youtube.com/watch?v=BaW_jenozKc', 'https://youtube.com:8000/watch?v=BaW_jenozKc',
                    'https://youtube.com/playlist?list=PLx', 'https://www.tiktok.com/@someone']:
            with self.assertRaises(HTTPException, msg=url): media.validate_url(url)

    def test_clean_sources_only(self):
        info = {'formats': [{'format_id': 'play_addr'}, {'format_id': 'download_addr'},
                            {'format_id': 'x', 'has_watermark': True}, {'format_id': 'y', 'format_note': 'Watermarked'},
                            {'format_id': 'z', 'has_drm': True}]}
        self.assertEqual(media.clean_formats(info), [{'format_id': 'play_addr'}])

    def test_sessions_limits_cancel_and_history_types(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(main, 'UPLOAD_DIR', temp + '/uploads'), \
                patch.object(main, 'CONVERTED_DIR', temp + '/outputs'), patch.object(media.jobs.pool, 'submit'):
            client = TestClient(main.app)
            a = {'X-Session-ID': 'media_test_session_123456789'}
            b = {'X-Session-ID': 'media_other_session_12345678'}
            payload = {'url': 'https://youtu.be/BaW_jenozKc', 'format': 'mp4', 'quality': 720}
            response = client.post('/api/media/jobs', headers=a, json=payload)
            self.assertEqual(response.status_code, 200, response.text)
            key = response.json()['id']
            self.assertNotIn('session', response.json())
            self.assertEqual(client.post('/api/media/jobs', headers=a, json=payload).status_code, 409)
            self.assertEqual(client.get('/api/media/jobs/' + key, headers=b).status_code, 404)
            self.assertEqual(client.delete('/api/media/jobs/' + key, headers=b).status_code, 404)
            self.assertEqual(client.delete('/api/media/jobs/' + key, headers=a).json()['state'], 'cancelling')
            with media.jobs.lock: media.jobs.jobs.pop(key)
            _, output = main.get_session_dirs(a['X-Session-ID'])
            for ext, mime in [('mp4', 'video/mp4'), ('mp3', 'audio/mpeg')]:
                Path(output, 'test.' + ext).write_bytes(b'test')
                download = client.get('/api/download/test.' + ext, headers=a)
                self.assertEqual(download.headers['content-type'], mime)
                self.assertEqual(client.get('/api/download/test.' + ext, headers=b).status_code, 404)
            self.assertEqual(len(client.get('/api/history', headers=a).json()['history']), 2)
            self.assertEqual(client.post('/api/media/jobs', headers=a, json=dict(payload, format='exe')).status_code, 422)
            client.close()

    def test_real_download_merge_and_transcode(self):
        """Real HTTP download and real FFmpeg; only provider metadata is a fixture."""
        from yt_dlp import YoutubeDL
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            fixture = root / 'fixture.mp4'
            result = subprocess.run([media.ffmpeg_path(), '-hide_banner', '-loglevel', 'error', '-y',
                '-f', 'lavfi', '-i', 'color=c=blue:s=160x120:r=10:d=1', '-f', 'lavfi', '-i',
                'sine=frequency=440:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
                '-shortest', str(fixture)], capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            handler = functools.partial(SimpleHTTPRequestHandler, directory=str(root))
            server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
            url = f'http://127.0.0.1:{server.server_port}/fixture.mp4'
            output = root / 'output'; output.mkdir()
            try:
                for kind, platform in [('mp4', 'youtube'), ('mp3', 'youtube'), ('mp4', 'tiktok'), ('mp4', 'split'), ('mp4', 'instagram'), ('mp4', 'facebook')]:
                    info = dict(id='fixture', title='Prueba vídeo', extractor='youtube', extractor_key='Youtube',
                                webpage_url='https://www.youtube.com/watch?v=BaW_jenozKc', duration=1,
                                formats=[dict(format_id='play_addr', url=url, ext='mp4', vcodec='h264', acodec='aac',
                                              height=120, width=160, protocol='http')])
                    if platform == 'split':
                        info['formats'] = [dict(info['formats'][0], format_id='video', acodec='none'),
                            dict(info['formats'][0], format_id='audio', vcodec='none', ext='m4a')]
                    if platform == 'tiktok':
                        info['formats'].append(dict(info['formats'][0], format_id='download_addr', has_watermark=True))
                    worker = media.MediaJobs()
                    job = dict(id=kind + platform, state='working', cancel=threading.Event(), title='', platform=platform)
                    with patch.object(YoutubeDL, 'extract_info', return_value=copy.deepcopy(info)):
                        worker.run(job, media.MediaRequest(url='https://youtu.be/BaW_jenozKc', format=kind),
                                   'https://www.facebook.com/watch/?v=1195289147628387' if platform == 'facebook' else
                                   'https://youtu.be/BaW_jenozKc', root / 'uploads', output)
                    self.assertEqual(job['state'], 'done', job)
                    data = (output / job['filename']).read_bytes()
                    self.assertGreater(len(data), 1000)
                    if kind == 'mp4': self.assertIn(b'ftyp', data[:32])
                    else: self.assertTrue(data.startswith(b'ID3') or data[:1] == b'\xff')
                    self.assertFalse((root / 'uploads' / ('media_' + job['id'])).exists())
                    worker.pool.shutdown(wait=True)
                cancelled = threading.Event(); cancelled.set()
                with self.assertRaises(RuntimeError):
                    media.transcode(fixture, root / 'cancelled.mp3', 'mp3', cancelled)
            finally:
                server.shutdown(); server.server_close(); thread.join(timeout=5)

    def test_tiktok_no_clean_source_and_private_video(self):
        from yt_dlp import YoutubeDL
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); output = root / 'output'; output.mkdir()
            for info in [dict(formats=[dict(format_id='download_addr')]), dict(is_live=True)]:
                job = dict(id='bad', cancel=threading.Event(), platform='tiktok', title='')
                worker = media.MediaJobs()
                with patch.object(YoutubeDL, 'extract_info', return_value=info):
                    worker.run(job, media.MediaRequest(url='https://youtu.be/BaW_jenozKc'),
                               'https://youtu.be/BaW_jenozKc', root / 'uploads', output)
                self.assertEqual(job['state'], 'error')
                self.assertEqual(list(output.iterdir()), [])
                worker.pool.shutdown(wait=True)
