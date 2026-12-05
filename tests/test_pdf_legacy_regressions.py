import base64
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
from app.converter import edit_pdf, render_pdf_page


class LegacyPDFRegressionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.patches = [patch.object(main, 'UPLOAD_DIR', str(self.root / 'uploads')),
                        patch.object(main, 'CONVERTED_DIR', str(self.root / 'converted'))]
        for replacement in self.patches:
            replacement.start()
        main.UPLOADED_FILES.clear()
        self.client = TestClient(main.app, base_url='https://testserver')
        self.headers = {'X-Session-ID': 'legacy_pdf_session_123456789'}
        self.other = {'X-Session-ID': 'legacy_other_session_123456789'}

    def tearDown(self):
        self.client.close()
        main.UPLOADED_FILES.clear()
        for replacement in reversed(self.patches):
            replacement.stop()
        self.temp.cleanup()

    def source(self, pages=2, rotation=0, width=300, height=400):
        path = self.root / 'source.pdf'
        with pymupdf.open() as doc:
            for number in range(pages):
                page = doc.new_page(width=width, height=height)
                page.insert_text((20, 30), f'Page {number + 1}')
                page.set_rotation(rotation)
            doc.save(path)
        return path

    def upload(self):
        source = self.source()
        response = self.client.post('/api/upload', headers=self.headers,
            files={'files': ('source.pdf', source.read_bytes(), 'application/pdf')})
        return response.json()['files'][0]['file_id']

    def edit(self, file_id, **fields):
        return self.client.post('/api/pdf/edit', headers=self.headers,
            json={'file_id': file_id, **fields})

    def test_legacy_preview_and_edit_keep_session_private_and_hide_server_paths(self):
        file_id = self.upload()
        preview = self.client.post('/api/pdf/page-preview', headers=self.headers,
            json={'file_id': file_id, 'page_index': 0, 'dpi': 100})
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual(preview.headers['cache-control'], 'no-store')
        self.assertEqual(self.client.post('/api/pdf/page-preview', headers=self.other,
            json={'file_id': file_id}).status_code, 403)
        self.assertEqual(self.client.post('/api/pdf/edit', headers=self.other,
            json={'file_id': file_id}).status_code, 403)
        response = self.edit(file_id, deleted_pages=[1, 1])
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['stats']['total_pages'], 1)
        self.assertNotIn('output_path', str(response.json()))
        download = self.client.get(response.json()['download_url'])
        self.assertEqual(download.headers['content-type'], 'application/pdf')
        self.assertEqual(self.client.get(response.json()['download_url'], headers=self.other).status_code, 404)

    def test_invalid_legacy_payload_does_not_publish_result(self):
        file_id = self.upload()
        changes = [
            {'deleted_pages': [0, 1]}, {'deleted_pages': [7]},
            {'page_annotations': [{'page_index': 7}]},
            {'page_annotations': [{'page_index': 0}, {'page_index': 0}]},
            {'page_annotations': [{'page_index': 0, 'images': [{'image_b64': 'not-valid-base64'}]}]},
            {'page_annotations': [{'page_index': 0, 'texts': [{'text': 'valid', 'fontsize': 'large'}]}]},
            {'page_annotations': [{'page_index': 0, 'texts': [{'text': 'valid', 'color': [2, 0, 0]}]}]},
            {'page_annotations': [{'page_index': 0, 'drawings': [{'points': [[1, 2], [3]]}]}]},
        ]
        for change in changes:
            with self.subTest(change=change):
                result = self.edit(file_id, **change)
                self.assertEqual(result.status_code, 400, result.text)
        self.assertEqual(list((self.root / 'converted').rglob('*.pdf')), [])

    def test_model_rejects_boolean_fractional_negative_page_indices(self):
        file_id = self.upload()
        for value in (True, 1.2, -1, '1'):
            with self.subTest(value=value):
                self.assertEqual(self.edit(file_id, deleted_pages=[value]).status_code, 422)
                self.assertEqual(self.client.post('/api/pdf/page-preview', headers=self.headers,
                    json={'file_id': file_id, 'page_index': value}).status_code, 422)
        for dpi in (0, 251, True):
            self.assertEqual(self.client.post('/api/pdf/page-preview', headers=self.headers,
                json={'file_id': file_id, 'dpi': dpi}).status_code, 422)

    def test_huge_preview_is_bounded_before_rendering(self):
        source = self.source(pages=1, width=14000, height=14000)
        result = render_pdf_page(str(source), dpi=250)
        self.assertLessEqual(max(result['pixel_width'], result['pixel_height']), 4096)
        self.assertLessEqual(result['pixel_width'] * result['pixel_height'], 10_010_000)

    def test_rotated_page_keeps_text_image_and_shape_at_preview_positions(self):
        source = self.source(pages=1, rotation=90)
        picture = io.BytesIO()
        Image.new('RGB', (15, 10), 'red').save(picture, 'PNG')
        output, stats = edit_pdf(str(source), str(self.root / 'output'), 'result.pdf', [{
            'page_index': 0,
            'texts': [{'x': 40, 'y': 65, 'text': 'Aligned', 'fontsize': 12}],
            'rectangles': [{'x': 40, 'y': 100, 'width': 60, 'height': 20, 'fill': [0, 1, 0]}],
            'images': [{'x': 140, 'y': 100, 'width': 60, 'height': 40,
                        'image_b64': base64.b64encode(picture.getvalue()).decode('ascii')}],
        }])
        with pymupdf.open(output) as doc:
            page = doc[0]
            self.assertEqual(page.rotation, 90)
            span = next(s for block in page.get_text('dict')['blocks'] if 'lines' in block
                        for line in block['lines'] for s in line['spans'] if s['text'] == 'Aligned')
            visible = pymupdf.Rect(span['bbox']) * page.rotation_matrix
            self.assertAlmostEqual(visible.x0, 40, delta=2)
            self.assertAlmostEqual(visible.y0, 65, delta=6)
            self.assertEqual(len(page.get_images()), 1)
        self.assertEqual(stats['operations_applied'], 3)

    def test_text_that_does_not_fit_returns_error_instead_of_silent_loss(self):
        source = self.source(pages=1)
        with self.assertRaisesRegex(ValueError, 'no cabe'):
            edit_pdf(str(source), str(self.root / 'output'), 'result.pdf', [{
                'page_index': 0, 'texts': [{'x': 10, 'y': 10, 'width': 5, 'height': 5,
                                          'text': 'This text cannot fit', 'fontsize': 14}]
            }])
        self.assertEqual(list((self.root / 'output').iterdir()), [])


if __name__ == '__main__':
    unittest.main()
