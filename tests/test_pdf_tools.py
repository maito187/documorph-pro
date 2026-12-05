import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import pymupdf
from fastapi.testclient import TestClient

from app import main


class PdfToolsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.upload_patch = patch.object(main, 'UPLOAD_DIR', str(self.root / 'uploads'))
        self.output_patch = patch.object(main, 'CONVERTED_DIR', str(self.root / 'converted'))
        self.upload_patch.start()
        self.output_patch.start()
        main.UPLOADED_FILES.clear()
        self.client = TestClient(main.app)
        self.headers = {'X-Session-ID': 'sess_pdf_tools_test_12345'}

    def tearDown(self):
        self.client.close()
        self.output_patch.stop()
        self.upload_patch.stop()
        main.UPLOADED_FILES.clear()
        self.temp.cleanup()

    def make_sample_pdf(self, pages=2, text="DocuMorph"):
        doc = pymupdf.open()
        for i in range(pages):
            page = doc.new_page(width=400, height=600)
            page.insert_text(pymupdf.Point(50, 50), f"{text} Pagina {i+1}", fontsize=14)
        stream = io.BytesIO()
        doc.save(stream)
        doc.close()
        return stream.getvalue()

    def test_merge_pdfs_success(self):
        pdf1 = self.make_sample_pdf(pages=2, text="PDF UNO")
        pdf2 = self.make_sample_pdf(pages=3, text="PDF DOS")

        up_resp = self.client.post(
            '/api/upload',
            headers=self.headers,
            files=[
                ('files', ('doc1.pdf', pdf1, 'application/pdf')),
                ('files', ('doc2.pdf', pdf2, 'application/pdf')),
            ]
        )
        self.assertEqual(up_resp.status_code, 200)
        uploaded = up_resp.json()['files']
        self.assertEqual(len(uploaded), 2)
        f1_id = uploaded[0]['file_id']
        f2_id = uploaded[1]['file_id']

        merge_resp = self.client.post(
            '/api/pdf/merge',
            headers=self.headers,
            json={'file_ids': [f1_id, f2_id], 'custom_name': 'resultado_unido.pdf'}
        )
        self.assertEqual(merge_resp.status_code, 200)
        data = merge_resp.json()
        self.assertEqual(data['status'], 'success')
        self.assertEqual(data['filename'], 'resultado_unido.pdf')
        self.assertEqual(data['stats']['total_pages'], 5)
        self.assertEqual(data['stats']['merged_files_count'], 2)

        # Download check
        dl_resp = self.client.get(data['download_url'], headers=self.headers)
        self.assertEqual(dl_resp.status_code, 200)
        self.assertEqual(dl_resp.headers['content-type'], 'application/pdf')

        # Check merged content
        merged_doc = pymupdf.open(stream=dl_resp.content, filetype="pdf")
        self.assertEqual(len(merged_doc), 5)
        merged_doc.close()

    def test_page_preview_and_edit_pdf(self):
        pdf = self.make_sample_pdf(pages=3, text="Editable PDF")

        up_resp = self.client.post(
            '/api/upload',
            headers=self.headers,
            files=[('files', ('editable.pdf', pdf, 'application/pdf'))]
        )
        f_id = up_resp.json()['files'][0]['file_id']

        # Page preview
        prev_resp = self.client.post(
            '/api/pdf/page-preview',
            headers=self.headers,
            json={'file_id': f_id, 'page_index': 0, 'dpi': 100}
        )
        self.assertEqual(prev_resp.status_code, 200)
        prev_data = prev_resp.json()
        self.assertEqual(prev_data['status'], 'success')
        self.assertTrue(prev_data['image_b64'].startswith('data:image/jpeg;base64,'))
        self.assertEqual(prev_data['total_pages'], 3)

        # Edit PDF: add text, draw rect, rotate, delete page 2
        edit_resp = self.client.post(
            '/api/pdf/edit',
            headers=self.headers,
            json={
                'file_id': f_id,
                'custom_name': 'mi_edicion.pdf',
                'page_annotations': [
                    {
                        'page_index': 0,
                        'rotation': 90,
                        'texts': [{'x': 100, 'y': 100, 'text': 'Texto Agregado', 'fontsize': 16, 'color': [0.1, 0.2, 0.8]}],
                        'rectangles': [{'x': 50, 'y': 200, 'width': 100, 'height': 50, 'fill': [1.0, 1.0, 1.0]}],
                        'drawings': [{'points': [[50, 50], [80, 80], [100, 60]], 'color': [1.0, 0.0, 0.0], 'width': 3}]
                    }
                ],
                'deleted_pages': [2]
            }
        )
        self.assertEqual(edit_resp.status_code, 200)
        data = edit_resp.json()
        self.assertEqual(data['status'], 'success')
        self.assertEqual(data['stats']['total_pages'], 2)

        # Download & verify
        dl_resp = self.client.get(data['download_url'], headers=self.headers)
        self.assertEqual(dl_resp.status_code, 200)
        edited_doc = pymupdf.open(stream=dl_resp.content, filetype="pdf")
        self.assertEqual(len(edited_doc), 2)
        # Page 0 should have 90 deg rotation
        self.assertEqual(edited_doc[0].rotation, 90)
        # Text in page 0
        text0 = edited_doc[0].get_text()
        self.assertIn("Texto Agregado", text0)
        edited_doc.close()


if __name__ == '__main__':
    unittest.main()
