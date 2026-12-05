import asyncio
import io
import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import httpx
import pymupdf
from fastapi.testclient import TestClient
from PIL import Image

from app import main


class ApiRegressionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.upload_patch = patch.object(main, 'UPLOAD_DIR', str(self.root / 'uploads'))
        self.output_patch = patch.object(main, 'CONVERTED_DIR', str(self.root / 'converted'))
        self.upload_patch.start()
        self.output_patch.start()
        main.UPLOADED_FILES.clear()
        self.client = TestClient(main.app)
        self.headers = {'X-Session-ID': 'sess_api_regression_123456789'}

    def tearDown(self):
        self.client.close()
        self.output_patch.stop()
        self.upload_patch.stop()
        main.UPLOADED_FILES.clear()
        self.temp.cleanup()

    def image(self):
        stream = io.BytesIO()
        Image.new('RGB', (24, 24), 'red').save(stream, 'PNG')
        return stream.getvalue()

    def test_filename_normalizes_windows_paths_and_empty_stems(self):
        self.assertEqual(main.sanitize_filename(r'C:\temp\foto.png'), 'foto.png')
        self.assertEqual(main.sanitize_filename('.pdf', '.pdf'), 'documento.pdf')
        self.assertEqual(main.sanitize_filename('.docx', '.docx'), 'documento.docx')

    def test_download_synchronizes_header_session_cookie(self):
        converted = self.client.post('/api/image/convert-format', headers=self.headers,
            files={'file': ('foto.png', self.image(), 'image/png')}).json()
        self.client.cookies.clear()
        response = self.client.get(converted['download_url'], headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.cookies.get('documorph_session'), self.headers['X-Session-ID'])
        self.assertEqual(self.client.get(converted['download_url']).status_code, 200)

    def test_failed_image_does_not_publish_partial_file(self):
        def broken(source, destination, **kwargs):
            Path(destination).write_bytes(b'partial image')
            raise ValueError('No se pudo completar la imagen.')
        with patch.object(main, 'convert_image_format', broken):
            response = self.client.post('/api/image/convert-format', headers=self.headers,
                files={'file': ('foto.png', self.image(), 'image/png')})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(list((self.root / 'converted').rglob('*.*')), [])

    def test_history_and_download_cannot_expose_work_files(self):
        _, directory = main.get_session_dirs(self.headers['X-Session-ID'])
        Path(directory, 'empty.png').touch()
        Path(directory, 'image.png.work.tmp').write_bytes(b'partial image')
        self.assertEqual(self.client.get('/api/history', headers=self.headers).json()['history'], [])
        for filename in ('empty.png', 'image.png.work.tmp'):
            self.assertEqual(self.client.get('/api/download/' + filename, headers=self.headers).status_code, 404)

    def test_mixed_case_pdf_suffix_does_not_leak_into_docx_name(self):
        with pymupdf.open() as document:
            document.new_page().insert_text((72, 72), 'Digital text with enough words for conversion testing.')
            data = document.tobytes()
        uploaded = self.client.post('/api/upload', headers=self.headers,
            files={'files': ('Informe.PdF', data, 'application/pdf')}).json()['files'][0]
        response = self.client.post('/api/convert', headers=self.headers,
            json={'file_id': uploaded['file_id'], 'exact_mode': True})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['filename'], 'Informe.docx')

    def test_windows_locked_file_returns_actionable_conflict(self):
        _, directory = main.get_session_dirs(self.headers['X-Session-ID'])
        Path(directory, 'foto.png').write_bytes(self.image())
        with patch.object(main.os, 'remove', side_effect=PermissionError('locked')):
            response = self.client.delete('/api/history/foto.png', headers=self.headers)
        self.assertEqual(response.status_code, 409)
        self.assertIn('uso', response.json()['detail'])

    def test_clear_waits_for_conversion_and_removes_completed_result(self):
        async def scenario():
            started, release = threading.Event(), threading.Event()
            original = main.convert_image_format
            def slow(*args, **kwargs):
                started.set()
                release.wait(3)
                return original(*args, **kwargs)
            with patch.object(main, 'convert_image_format', slow):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app),
                        base_url='http://testserver', headers=self.headers) as client:
                    conversion = asyncio.create_task(client.post('/api/image/convert-format',
                        files={'file': ('foto.png', self.image(), 'image/png')}))
                    try:
                        self.assertTrue(await asyncio.to_thread(started.wait, 2))
                        history = await client.get('/api/history')
                        self.assertEqual(history.json()['history'], [])
                        clear = asyncio.create_task(client.post('/api/clear-history'))
                        await asyncio.sleep(0.03)
                        self.assertFalse(clear.done())
                    finally:
                        release.set()
                    self.assertEqual((await conversion).status_code, 200)
                    self.assertEqual((await clear).json()['deleted_count'], 1)
                    self.assertEqual((await client.get('/api/history')).json()['history'], [])
        asyncio.run(scenario())

    def test_queued_image_cannot_reuse_name_after_history_is_cleared(self):
        async def scenario():
            queued, release = asyncio.Event(), asyncio.Event()
            original_run = main.run_heavy
            first_pending = True

            async def delayed(function, *args, **kwargs):
                nonlocal first_pending
                if function is main.convert_image_atomically and first_pending:
                    first_pending = False
                    queued.set()
                    await release.wait()
                return await original_run(function, *args, **kwargs)

            blue = io.BytesIO()
            Image.new('RGB', (24, 24), 'blue').save(blue, 'PNG')
            with patch.object(main, 'run_heavy', delayed):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app),
                        base_url='http://testserver', headers=self.headers) as client:
                    first = asyncio.create_task(client.post('/api/image/convert-format',
                        files={'file': ('foto.png', self.image(), 'image/png')}))
                    try:
                        await asyncio.wait_for(queued.wait(), 2)
                        cleared = await client.post('/api/clear-history')
                        second_result = await client.post('/api/image/convert-format',
                            files={'file': ('foto.png', blue.getvalue(), 'image/png')})
                    finally:
                        release.set()
                        first_result = await first
                    self.assertEqual(cleared.status_code, 200)
                    self.assertEqual(cleared.json()['deleted_count'], 0)
                    self.assertEqual(first_result.status_code, 200, first_result.text)
                    self.assertEqual(second_result.status_code, 200, second_result.text)
                    self.assertNotEqual(first_result.json()['filename'], second_result.json()['filename'])
                    for response, expected in ((first_result, (255, 0, 0)), (second_result, (0, 0, 255))):
                        download = await client.get(response.json()['download_url'])
                        self.assertEqual(download.status_code, 200)
                        with Image.open(io.BytesIO(download.content)) as image:
                            self.assertEqual(image.convert('RGB').getpixel((0, 0)), expected)
        asyncio.run(scenario())

    def test_history_skips_entry_deleted_during_scan(self):
        _, directory = main.get_session_dirs(self.headers['X-Session-ID'])
        kept_path = Path(directory, 'kept.png')
        kept_path.write_bytes(self.image())
        vanished = Mock()
        vanished.name = 'deleted.png'
        vanished.is_file.return_value = True
        vanished.stat.side_effect = FileNotFoundError('removed concurrently')
        kept = Mock()
        kept.name = kept_path.name
        kept.is_file.return_value = True
        kept.stat.return_value = kept_path.stat()
        with patch.object(main.os, 'scandir', return_value=[vanished, kept]):
            response = self.client.get('/api/history', headers=self.headers)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([item['filename'] for item in response.json()['history']], ['kept.png'])
        kept.stat.assert_called_once_with()


if __name__ == '__main__':
    unittest.main()
