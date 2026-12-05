import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pymupdf
from fastapi.testclient import TestClient
from PIL import Image

from app import main


class PDFToolsAPITests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.patches = [patch.object(main, 'UPLOAD_DIR', str(self.root / 'uploads')),
                        patch.object(main, 'CONVERTED_DIR', str(self.root / 'converted'))]
        for replacement in self.patches:
            replacement.start()
        main.UPLOADED_FILES.clear()
        self.client = TestClient(main.app, base_url='https://testserver')
        self.headers = {'X-Session-ID': 'session_pdf_tools_123456789'}
        self.other_headers = {'X-Session-ID': 'session_pdf_other_123456789'}

    def tearDown(self):
        self.client.close()
        main.UPLOADED_FILES.clear()
        for replacement in reversed(self.patches):
            replacement.stop()
        self.temp.cleanup()

    def pdf_bytes(self, text='Original phrase', rotate=0):
        with pymupdf.open() as document:
            page = document.new_page(width=300, height=400)
            page.insert_text((36, 48), text, fontsize=12)
            page.set_rotation(rotate)
            return document.tobytes()

    def upload(self, text='Original phrase', rotate=0, name='sample.pdf'):
        response = self.client.post('/api/upload', headers=self.headers,
            files={'files': (name, self.pdf_bytes(text, rotate), 'application/pdf')})
        self.assertEqual(response.status_code, 200, response.text)
        info = response.json()['files'][0]
        self.assertIn('file_id', info, info)
        return info['file_id']

    def operation(self, **changes):
        return {'kind': 'text', 'page': 1, 'rect': [0.1, 0.3, 0.9, 0.5],
                'text': 'Added text', 'font_size': 12, 'color': '#123456', **changes}

    def apply(self, file_id, operations=None, **fields):
        return self.client.post('/api/pdf-editor/apply', headers=self.headers,
            json={'file_id': file_id, 'operations': operations or [self.operation()], **fields})

    def test_merge_download_history_order_and_repeated_inputs(self):
        first, second = self.upload('First document'), self.upload('Second document', rotate=90)
        response = self.client.post('/api/pdf/merge', headers=self.headers,
            json={'file_ids': [second, first, second], 'custom_name': '../../result.pdf'})
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result['stats']['files_merged'], 3)
        self.assertEqual(result['stats']['total_pages'], 3)
        self.assertNotIn('output_path', str(result))
        self.assertEqual(result['filename'], 'result.pdf')
        download = self.client.get(result['download_url'])
        self.assertEqual(download.headers['content-type'], 'application/pdf')
        self.assertEqual(len(download.content), result['stats']['file_size'])
        with pymupdf.open(stream=download.content, filetype='pdf') as document:
            self.assertEqual([page.get_text().strip() for page in document],
                             ['Second document', 'First document', 'Second document'])
            self.assertEqual(document[0].rotation, 90)
        history = self.client.get('/api/history', headers=self.headers).json()['history']
        self.assertIn('result.pdf', [item['filename'] for item in history])
        self.assertEqual(self.client.get(result['download_url'], headers=self.other_headers).status_code, 404)

    def test_merge_model_limits_and_ownership(self):
        first, second = self.upload(), self.upload('Other document')
        for file_ids in ([], [first], [first] * 21):
            response = self.client.post('/api/pdf/merge', headers=self.headers, json={'file_ids': file_ids})
            self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(self.client.post('/api/pdf/merge', headers=self.other_headers,
            json={'file_ids': [first, second]}).status_code, 403)
        self.assertEqual(self.client.post('/api/pdf/merge', headers=self.headers,
            json={'file_ids': [first, 'missing']} ).status_code, 404)
        os.remove(main.UPLOADED_FILES[second]['path'])
        self.assertEqual(self.client.post('/api/pdf/merge', headers=self.headers,
            json={'file_ids': [first, second]}).status_code, 404)

    def test_metadata_and_preview_rotation_and_cookie(self):
        file_id = self.upload(rotate=90)
        metadata = self.client.get(f'/api/pdf-editor/{file_id}/page/1', headers=self.headers)
        self.assertEqual(metadata.status_code, 200, metadata.text)
        page = metadata.json()
        self.assertEqual(page['rotation'], 90)
        self.assertEqual(page['total_pages'], 1)
        self.assertEqual((page['width'], page['height']), (400, 300))
        self.assertTrue(page['text_spans'])
        self.assertIn('Original phrase', ''.join(span['text'] for span in page['text_spans']))
        for span in page['text_spans']:
            self.assertTrue(all(0 <= coord <= 1 for coord in span['rect']))
        self.client.cookies.clear()
        preview = self.client.get(f'/api/pdf-editor/{file_id}/preview/1', headers=self.headers)
        self.assertEqual(preview.status_code, 200, preview.text[:100] if preview.status_code != 200 else '')
        self.assertEqual(preview.headers['content-type'], 'image/png')
        self.assertEqual(preview.headers['cache-control'], 'no-store')
        self.assertIn('documorph_session=', preview.headers['set-cookie'])
        self.assertEqual(self.client.cookies.get('documorph_session'), self.headers['X-Session-ID'])
        with Image.open(io.BytesIO(preview.content)) as image:
            self.assertGreater(image.width, image.height)
            self.assertLessEqual(max(image.size), 1600)

    def test_editor_add_text_and_pdf_history(self):
        file_id = self.upload(rotate=90)
        response = self.apply(file_id, custom_name='edited.pdf')
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result['filename'], 'edited.pdf')
        self.assertEqual(result['stats']['pages_edited'], 1)
        self.assertEqual(result['stats']['operations_applied'], 1)
        self.assertNotIn('output_path', str(result))
        output = self.client.get(result['download_url'])
        self.assertEqual(output.headers['content-type'], 'application/pdf')
        with pymupdf.open(stream=output.content, filetype='pdf') as document:
            self.assertEqual(document[0].rotation, 90)
            self.assertIn('Added text', document[0].get_text())
            self.assertIn('Original phrase', document[0].get_text())
        history = self.client.get('/api/history', headers=self.headers).json()['history']
        self.assertIn('edited.pdf', [item['filename'] for item in history])
        self.assertEqual(self.client.get(result['download_url'], headers=self.other_headers).status_code, 404)

    def test_replace_text_uses_selected_span(self):
        file_id = self.upload()
        metadata = self.client.get(f'/api/pdf-editor/{file_id}/page/1', headers=self.headers).json()
        span = next(span for span in metadata['text_spans'] if 'Original phrase' in span['text'])
        rect = span['rect'][:]
        rect[2] = min(1, rect[2] + 0.2)
        rect[3] = min(1, rect[3] + 0.08)
        response = self.apply(file_id, [self.operation(kind='replace_text', span_id=span['id'],
                                                       rect=rect, text='NEW', font_size=10)])
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        with pymupdf.open(stream=self.client.get(result['download_url']).content, filetype='pdf') as document:
            text = document[0].get_text()
            self.assertIn('NEW', text)
            self.assertNotIn('Original phrase', text)
        self.assertEqual(result['stats']['text_replacements'], 1)

    def test_editor_sessions_missing_files_and_pages(self):
        file_id = self.upload()
        for route in (f'/api/pdf-editor/{file_id}/page/1', f'/api/pdf-editor/{file_id}/preview/1'):
            self.assertEqual(self.client.get(route, headers=self.other_headers).status_code, 403)
            self.assertEqual(self.client.get(route.replace(file_id, 'missing'), headers=self.headers).status_code, 404)
        for page in ('0', '2'):
            for kind in ('page', 'preview'):
                response = self.client.get(f'/api/pdf-editor/{file_id}/{kind}/{page}', headers=self.headers)
                self.assertEqual(response.status_code, 400, response.text)
        self.assertEqual(self.client.get(f'/api/pdf-editor/{file_id}/page/not-an-int', headers=self.headers).status_code, 422)
        self.assertEqual(self.client.post('/api/pdf-editor/apply', headers=self.other_headers,
            json={'file_id': file_id, 'operations': [self.operation()]}).status_code, 403)
        os.remove(main.UPLOADED_FILES[file_id]['path'])
        self.assertEqual(self.apply(file_id).status_code, 404)
        self.assertEqual(self.client.get(f'/api/pdf-editor/{file_id}/preview/1', headers=self.headers).status_code, 404)

    def test_editor_validation_limits(self):
        file_id = self.upload()
        changes = [{'kind': 'unknown'}, {'page': 0}, {'page': 1.2}, {'page': True},
                   {'rect': [-0.1, 0, 1, 1]}, {'rect': [0, 0, 1.1, 1]},
                   {'rect': [0.5, 0, 0.4, 1]}, {'rect': [0, 0, 0, 1]},
                   {'rect': [0, 0, 1]}, {'font_size': 0}, {'font_size': 145},
                   {'text': 'x' * 1001}, {'text': '   '}, {'color': 'red'},
                   {'kind': 'replace_text', 'span_id': None}]
        for change in changes:
            with self.subTest(change=change):
                response = self.apply(file_id, [self.operation(**change)])
                self.assertEqual(response.status_code, 422, response.text)
        for operations in ([], [self.operation()] * 201):
            response = self.client.post('/api/pdf-editor/apply', headers=self.headers,
                json={'file_id': file_id, 'operations': operations})
            self.assertEqual(response.status_code, 422, response.text)
        response = self.apply(file_id, [self.operation(page=2)])
        self.assertEqual(response.status_code, 400, response.text)
        self.assertEqual(list((self.root / 'converted' / self.headers['X-Session-ID']).iterdir()), [])

    def test_editor_validation_rejects_nonfinite_coordinates(self):
        # JSON permite que algunos clientes envíen NaN aunque no sea un número válido.
        file_id = self.upload()
        body = ('{"file_id":"' + file_id + '","operations":[{"kind":"rectangle",'
                '"page":1,"rect":[0,0,NaN,1]}]}')
        response = self.client.post('/api/pdf-editor/apply', headers={**self.headers, 'Content-Type': 'application/json'},
                                    content=body)
        self.assertEqual(response.status_code, 422, response.text)


if __name__ == '__main__':
    unittest.main()
