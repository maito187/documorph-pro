import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pymupdf
from PIL import Image

from app.pdf_merge import merge_pdfs


class PDFMergeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.output = self.root / 'output'
        self.first = self.make_pdf('first.pdf', ['First page', 'Second page'])
        self.second = self.make_pdf('second.pdf', ['Third page'], rotate=90, image=True)

    def tearDown(self):
        self.temp.cleanup()

    def make_pdf(self, name, texts, rotate=0, image=False, password=False):
        path = self.root / name
        with pymupdf.open() as document:
            for index, text in enumerate(texts):
                page = document.new_page(width=240 + index * 10, height=320)
                page.insert_text((24, 36), text)
                page.set_rotation(rotate)
                if image:
                    import io
                    picture = io.BytesIO()
                    Image.new('RGB', (12, 8), 'red').save(picture, 'PNG')
                    page.insert_image(pymupdf.Rect(20, 80, 80, 120), stream=picture.getvalue())
                    page.add_rect_annot(pymupdf.Rect(18, 78, 82, 122)).update()
            if password:
                document.save(path, encryption=pymupdf.PDF_ENCRYPT_AES_256,
                              owner_pw='owner', user_pw='secret')
            else:
                document.save(path)
        return path

    def test_preserves_order_sizes_rotations_images_annotations_and_originals(self):
        before = {path: hashlib.sha256(path.read_bytes()).digest() for path in (self.first, self.second)}
        path, stats = merge_pdfs([str(self.first), str(self.second)], str(self.output), 'unido.pdf')
        with pymupdf.open(path) as document:
            self.assertEqual(document.page_count, 3)
            self.assertEqual([page.get_text().strip() for page in document],
                             ['First page', 'Second page', 'Third page'])
            self.assertEqual(document[0].rect, pymupdf.Rect(0, 0, 240, 320))
            self.assertEqual(document[1].rect.width, 250)
            self.assertEqual(document[2].rotation, 90)
            self.assertEqual(document[2].rect, pymupdf.Rect(0, 0, 320, 240))
            self.assertEqual(len(document[2].get_images()), 1)
            self.assertEqual(len(list(document[2].annots())), 1)
        self.assertEqual(stats['total_pages'], 3)
        self.assertEqual(stats['files_merged'], 2)
        self.assertEqual(stats['file_size'], os.path.getsize(path))
        for source, digest in before.items():
            self.assertEqual(hashlib.sha256(source.read_bytes()).digest(), digest)

    def test_supports_repeated_inputs_and_reordering(self):
        path, _ = merge_pdfs([str(self.second), str(self.first), str(self.second)], str(self.output))
        with pymupdf.open(path) as document:
            self.assertEqual([page.get_text().strip() for page in document],
                             ['Third page', 'First page', 'Second page', 'Third page'])

    def test_unique_output_and_safe_filename(self):
        outputs = [merge_pdfs([str(self.first), str(self.second)], str(self.output), '..\\..\\CON.pdf')[0]
                   for _ in range(2)]
        self.assertNotEqual(outputs[0], outputs[1])
        for path in outputs:
            self.assertEqual(Path(path).parent.resolve(), self.output.resolve())
            self.assertTrue(Path(path).name.startswith('_CON'))
            self.assertGreater(os.path.getsize(path), 0)
        self.assertFalse(list(self.output.glob('*.tmp')))

    def test_rejects_count_password_corrupt_and_missing_files(self):
        password = self.make_pdf('locked.pdf', ['Locked'], password=True)
        broken = self.root / 'broken.pdf'
        broken.write_bytes(b'%PDF-broken')
        for sources in ([], [str(self.first)], [str(self.first)] * 21,
                        [str(self.first), str(password)], [str(self.first), str(broken)],
                        [str(self.first), str(self.root / 'missing.pdf')]):
            with self.subTest(sources=len(sources)):
                with self.assertRaises(ValueError):
                    merge_pdfs(sources, str(self.output))
        self.assertFalse(self.output.exists() and list(self.output.iterdir()))

    def test_rejects_empty_pdf(self):
        content = b'%PDF-1.4\n'
        objects = [b'1 0 obj\n<</Type /Catalog /Pages 2 0 R>>\nendobj\n',
                   b'2 0 obj\n<</Type /Pages /Kids [] /Count 0>>\nendobj\n']
        offsets = []
        for obj in objects:
            offsets.append(len(content))
            content += obj
        xref = len(content)
        content += b'xref\n0 3\n0000000000 65535 f \n'
        content += b''.join(f'{offset:010d} 00000 n \n'.encode() for offset in offsets)
        content += f'trailer\n<</Size 3 /Root 1 0 R>>\nstartxref\n{xref}\n%%EOF\n'.encode()
        empty = self.root / 'empty.pdf'
        empty.write_bytes(content)
        with self.assertRaisesRegex(ValueError, 'no contiene páginas'):
            merge_pdfs([str(self.first), str(empty)], str(self.output))

    def test_page_limit_and_failed_save_do_not_publish_partial_results(self):
        with patch('app.pdf_merge.MAX_MERGED_PAGES', 2):
            with self.assertRaisesRegex(ValueError, 'máximo'):
                merge_pdfs([str(self.first), str(self.second)], str(self.output))
        with patch.object(pymupdf.Document, 'save', side_effect=OSError('disk full')):
            with self.assertRaises(OSError):
                merge_pdfs([str(self.first), str(self.second)], str(self.output))
        self.assertEqual(list(self.output.iterdir()), [])


if __name__ == '__main__':
    unittest.main()
