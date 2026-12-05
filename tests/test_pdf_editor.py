import hashlib
import io
import math
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pymupdf
from PIL import Image

from app import pdf_editor


class PDFEditorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.output = self.root / 'output'
        self.source = self.make_pdf('source.pdf')

    def tearDown(self):
        self.temp.cleanup()

    def make_pdf(self, name, rotation=0, crop=False, password=False):
        path = self.root / name
        with pymupdf.open() as document:
            page = document.new_page(width=400, height=500)
            page.insert_font(fontname='sourcefont', fontbuffer=pdf_editor.EDITOR_FONT_BUFFER)
            page.insert_text((90, 110), 'Texto original: información', fontname='sourcefont', fontsize=12)
            page.insert_text((90, 170), 'Vecino conservado', fontname='sourcefont', fontsize=12)
            page.insert_text((90, 230), 'CONFIDENCIAL 123456', fontname='sourcefont', fontsize=12)
            if crop:
                page.set_cropbox(pymupdf.Rect(50, 60, 350, 450))
            page.set_rotation(rotation)
            second = document.new_page(width=200, height=300)
            second.insert_text((20, 40), 'Segunda pagina intacta')
            if password:
                document.save(path, encryption=pymupdf.PDF_ENCRYPT_AES_256,
                              owner_pw='owner', user_pw='secret')
            else:
                document.save(path)
        return path

    def operation(self, **changes):
        return {'kind': 'text', 'page': 1, 'rect': [0.1, 0.6, 0.9, 0.9],
                'text': 'Añadido: áéíóú, ü, ñ, ¿qué? ¡Sí! € Ω',
                'font_size': 12, 'color': '#123456', **changes}

    def apply(self, operations, source=None, name='editado.pdf'):
        return pdf_editor.edit_pdf(str(source or self.source), str(self.output), name, operations)

    def span(self, text, source=None):
        metadata = pdf_editor.inspect_editor_page(str(source or self.source), 1)
        return next(span for span in metadata['text_spans'] if text in span['text'])

    def replacement(self, source=None, text='Nuevo: edición española, pingüino y €'):
        source = source or self.source
        span = self.span('Texto original', source)
        metadata = pdf_editor.inspect_editor_page(str(source), 1)
        # The destination is explicitly enlarged in visible page coordinates.
        rect = span['rect'][:]
        rect[0] = max(0, rect[0] - 0.01)
        rect[1] = max(0, rect[1] - 0.01)
        rect[2] = min(1, rect[2] + (0.25 if metadata['rotation'] in (0, 180) else 0.1))
        rect[3] = min(1, rect[3] + (0.1 if metadata['rotation'] in (0, 180) else 0.25))
        return self.operation(kind='replace_text', text=text, span_id=span['id'], rect=rect, font_size=10)

    def test_metadata_contains_stable_public_spans_and_visible_boxes(self):
        first = pdf_editor.inspect_editor_page(str(self.source), 1)
        self.assertEqual(first, pdf_editor.inspect_editor_page(str(self.source), 1))
        self.assertEqual((first['width'], first['height'], first['rotation']), (400, 500, 0))
        self.assertEqual(first['total_pages'], 2)
        for span in first['text_spans']:
            self.assertEqual(set(span), {'id', 'text', 'rect', 'font_size', 'color', 'font_name', 'text_rotation'})
            self.assertTrue(all(0 <= value <= 1 for value in span['rect']))
            self.assertRegex(span['color'], r'^#[0-9a-f]{6}$')

    def test_adds_unicode_text_and_preserves_all_original_pages(self):
        digest = hashlib.sha256(self.source.read_bytes()).digest()
        operation = self.operation()
        path, stats = self.apply([operation])
        with pymupdf.open(path) as document:
            self.assertIn(operation['text'], document[0].get_text())
            self.assertIn('Texto original: información', document[0].get_text())
            self.assertEqual(document[1].get_text().strip(), 'Segunda pagina intacta')
        self.assertEqual(stats['operations_applied'], 1)
        self.assertEqual(stats['pages_edited'], 1)
        self.assertEqual(stats['edited_pages'], [1])
        self.assertEqual(stats['total_pages'], 2)
        self.assertEqual(stats['file_size'], os.path.getsize(path))
        self.assertEqual(digest, hashlib.sha256(self.source.read_bytes()).digest())

    def test_replaces_unicode_text_and_keeps_neighbor_text(self):
        operation = self.replacement()
        path, stats = self.apply([operation])
        with pymupdf.open(path) as document:
            text = document[0].get_text()
            self.assertIn(operation['text'], text)
            self.assertNotIn('Texto original', text)
            self.assertNotIn('información', text)
            self.assertIn('Vecino conservado', text)
            self.assertIn('CONFIDENCIAL 123456', text)
            self.assertEqual(stats['text_replacements'], 1)

    def test_real_redaction_removes_extractable_content_and_intersecting_annotation(self):
        annotated = self.root / 'annotated.pdf'
        with pymupdf.open(self.source) as document:
            rect = document[0].search_for('CONFIDENCIAL 123456')[0]
            annotation = document[0].add_text_annot(rect.tl, 'CONFIDENCIAL annotation')
            annotation.update()
            document.save(annotated)
        span = self.span('CONFIDENCIAL', annotated)
        rect = span['rect'][:]
        rect[0] -= 0.02
        rect[1] -= 0.02
        rect[2] += 0.02
        rect[3] += 0.02
        path, stats = self.apply([self.operation(kind='redact', rect=rect)], source=annotated)
        with pymupdf.open(path) as document:
            self.assertNotIn('CONFIDENCIAL', document[0].get_text())
            self.assertFalse(document[0].search_for('123456'))
            self.assertIn('Vecino conservado', document[0].get_text())
            for number in range(1, document.xref_length()):
                self.assertNotIn(b'CONFIDENCIAL', document.xref_stream(number) or b'')
            self.assertFalse(list(document[0].annots() or []))
        self.assertEqual(stats['redactions_applied'], 1)

    def test_highlight_rectangle_and_text_are_applied_in_visible_coordinates(self):
        operations = [self.operation(kind='highlight', color='#ffff00'),
                      self.operation(kind='rectangle'), self.operation()]
        path, stats = self.apply(operations)
        with pymupdf.open(path) as document:
            page = document[0]
            self.assertEqual(len(list(page.annots())), 1)
            self.assertEqual(list(page.annots())[0].type[0], pymupdf.PDF_ANNOT_HIGHLIGHT)
            self.assertTrue(page.get_drawings())
            self.assertIn(operations[2]['text'], page.get_text())
        self.assertEqual(stats['operations_applied'], 3)

    def test_all_rotations_and_cropboxes_preserve_geometry_and_upright_added_text(self):
        for rotation in (0, 90, 180, 270):
            for crop in (False, True):
                with self.subTest(rotation=rotation, crop=crop):
                    source = self.make_pdf(f'geometry-{rotation}-{crop}.pdf', rotation, crop)
                    operation = self.operation(text='Edición nueva', rect=[0.2, 0.45, 0.9, 0.85])
                    path, _ = self.apply([operation], source)
                    with pymupdf.open(source) as original, pymupdf.open(path) as edited:
                        before, page = original[0], edited[0]
                        self.assertEqual(page.rotation, rotation)
                        self.assertEqual(page.cropbox, before.cropbox)
                        self.assertEqual(page.mediabox, before.mediabox)
                        self.assertIn(operation['text'], page.get_text())
                        span_rect = page.search_for(operation['text'])[0] * page.rotation_matrix
                        expected = pymupdf.Rect(0.2 * page.rect.width, 0.45 * page.rect.height,
                                                0.9 * page.rect.width, 0.85 * page.rect.height)
                        self.assertTrue((expected + (-0.1, -0.1, 0.1, 0.1)).contains(span_rect))
                        lines = [line for block in page.get_text('dict')['blocks'] if block['type'] == 0
                                 for line in block['lines'] if operation['text'] in ''.join(s['text'] for s in line['spans'])]
                        vector = pymupdf.Point(lines[0]['dir']) * pymupdf.Matrix(rotation)
                        self.assertAlmostEqual(vector.x, 1, places=4)
                        self.assertAlmostEqual(vector.y, 0, places=4)

    def test_replaces_and_redacts_rotated_cropped_documents(self):
        for rotation in (0, 90, 180, 270):
            with self.subTest(rotation=rotation):
                source = self.make_pdf(f'replace-{rotation}.pdf', rotation, True)
                redact = self.span('CONFIDENCIAL', source)
                path, _ = self.apply([self.replacement(source, text='Corregido: áéíóú ñ'),
                                     self.operation(kind='redact', rect=redact['rect'])], source)
                with pymupdf.open(path) as document:
                    text = document[0].get_text()
                    self.assertIn('Corregido: áéíóú ñ', ' '.join(text.split()))
                    self.assertNotIn('Texto original', text)
                    self.assertNotIn('CONFIDENCIAL', text)
                    self.assertIn('Vecino conservado', text)

    def test_preview_matches_rotated_page_and_is_at_most_1600_pixels(self):
        for rotation in (0, 90, 180, 270):
            source = self.make_pdf(f'preview-{rotation}.pdf', rotation, True)
            metadata = pdf_editor.inspect_editor_page(str(source), 1)
            with Image.open(io.BytesIO(pdf_editor.render_editor_page(str(source), 1))) as image:
                self.assertEqual(image.format, 'PNG')
                self.assertEqual(image.mode, 'RGB')
                self.assertLessEqual(max(image.size), 1600)
                self.assertAlmostEqual(image.width / image.height,
                                       metadata['width'] / metadata['height'], delta=0.002)

    def test_invalid_operations_do_not_publish_files(self):
        invalid = [None, {}, [], [self.operation()] * 201,
                   [None], [self.operation(kind='unknown')], [self.operation(kind=[])],
                   [self.operation(page=0)], [self.operation(page=3)], [self.operation(page=True)],
                   [self.operation(page=1.0)], [self.operation(rect=[0, 0, 1])],
                   [self.operation(rect=[0, 0, 0, 1])], [self.operation(rect=[0.8, 0, 0.2, 1])],
                   [self.operation(rect=[0, 0, 1.1, 1])], [self.operation(rect=[0, 0, math.nan, 1])],
                   [self.operation(rect=[0, 0, math.inf, 1])], [self.operation(rect=[False, 0, 1, 1])],
                   [self.operation(color='red')], [self.operation(color='')],
                   [self.operation(color=0)], [self.operation(font_size=True)],
                   [self.operation(font_size=3)], [self.operation(font_size=145)],
                   [self.operation(font_size=math.nan)], [self.operation(text=' ')],
                   [self.operation(text='x' * 1001)], [self.operation(text='\x00bad')],
                   [self.operation(kind='replace_text', span_id='unknown')]]
        for operations in invalid:
            with self.subTest(operations=repr(operations)[:120]):
                with self.assertRaises(ValueError):
                    self.apply(operations)
                self.assertFalse(self.output.exists() and list(self.output.iterdir()))

    def test_rejects_invalid_documents_and_page_numbers(self):
        broken = self.root / 'broken.pdf'
        broken.write_bytes(b'%PDF broken')
        image = self.root / 'image.png'
        Image.new('RGB', (10, 10), 'white').save(image)
        locked = self.make_pdf('locked.pdf', password=True)
        for path in (broken, image, locked, self.root / 'missing.pdf'):
            for reader in (pdf_editor.inspect_editor_page, pdf_editor.render_editor_page):
                with self.subTest(path=path, reader=reader.__name__), self.assertRaises(ValueError):
                    reader(str(path), 1)
            with self.assertRaises(ValueError):
                self.apply([self.operation()], path)
        for page in (0, 3, True, 1.0, '1', None):
            with self.subTest(page=page), self.assertRaises(ValueError):
                pdf_editor.inspect_editor_page(str(self.source), page)

    def test_preflight_fit_error_cannot_remove_original_or_publish_partial_output(self):
        digest = hashlib.sha256(self.source.read_bytes()).digest()
        replacement = self.replacement(text='Demasiado largo ' * 40)
        replacement['font_size'] = 144
        with self.assertRaisesRegex(ValueError, 'no cabe'):
            self.apply([self.operation(kind='redact', rect=[0, 0, 1, 1]), replacement])
        self.assertFalse(self.output.exists() and list(self.output.iterdir()))
        self.assertEqual(digest, hashlib.sha256(self.source.read_bytes()).digest())

    def test_rejects_duplicate_or_stale_replacements_and_wrong_original_box(self):
        replacement = self.replacement()
        cases = [[replacement, replacement],
                 [{**replacement, 'span_id': 'outdated'}],
                 [{**replacement, 'rect': [0.1, 0.6, 0.9, 0.9]}]]
        for operations in cases:
            with self.subTest(operations=operations), self.assertRaises(ValueError):
                self.apply(operations)
        self.assertFalse(self.output.exists() and list(self.output.iterdir()))

    def test_unique_safe_filename_and_existing_files_are_preserved(self):
        first, _ = self.apply([self.operation()], name='..\\..\\CON.pdf')
        before = Path(first).read_bytes()
        second, _ = self.apply([self.operation()], name='..\\..\\CON.pdf')
        self.assertNotEqual(first, second)
        self.assertEqual(Path(first).read_bytes(), before)
        self.assertTrue(Path(first).name.startswith('_CON'))
        self.assertEqual(Path(second).parent.resolve(), self.output.resolve())
        self.assertFalse(list(self.output.glob('*.tmp')))

    def test_failed_save_leaves_no_partial_file_and_preserves_existing_output(self):
        self.output.mkdir()
        existing = self.output / 'editado.pdf'
        existing.write_bytes(b'existing result')
        def fail_save(document, filename, *args, **kwargs):
            Path(filename).write_bytes(b'incomplete PDF')
            raise OSError('disk full')
        with patch.object(pymupdf.Document, 'save', fail_save), self.assertRaises(OSError):
            self.apply([self.operation()])
        self.assertEqual(existing.read_bytes(), b'existing result')
        self.assertEqual(list(self.output.iterdir()), [existing])

    def test_failed_publish_cleans_staging_file(self):
        with patch.object(pdf_editor, '_publish_file', side_effect=OSError('publication failed')):
            with self.assertRaises(OSError):
                self.apply([self.operation()])
        self.assertEqual(list(self.output.iterdir()), [])

    def test_racing_output_creation_does_not_overwrite_another_result(self):
        publish = pdf_editor._publish_file
        collisions = []
        def create_collision(staging, destination):
            if not collisions:
                Path(destination).write_bytes(b'concurrent result')
                collisions.append(Path(destination))
            return publish(staging, destination)
        with patch.object(pdf_editor, '_publish_file', side_effect=create_collision):
            path, stats = self.apply([self.operation()])
        self.assertEqual(collisions[0].read_bytes(), b'concurrent result')
        self.assertNotEqual(Path(path), collisions[0])
        self.assertEqual(stats['output_filename'], Path(path).name)
        with pymupdf.open(path) as document:
            self.assertIn(self.operation()['text'], document[0].get_text())
        self.assertFalse(list(self.output.glob('*.tmp')))

    def test_short_replacement_fits_the_exact_original_fragment_box(self):
        span = self.span('Texto original')
        operation = self.operation(kind='replace_text', span_id=span['id'], rect=span['rect'],
                                   text='Corto', font_size=span['font_size'])
        path, _ = self.apply([operation])
        with pymupdf.open(path) as document:
            self.assertIn('Corto', document[0].get_text())
            self.assertNotIn('Texto original', document[0].get_text())
            rect = document[0].search_for('Corto')[0]
            metadata = pdf_editor.inspect_editor_page(str(self.source), 1)
            expected = pymupdf.Rect(span['rect'][0] * metadata['width'],
                                    span['rect'][1] * metadata['height'],
                                    span['rect'][2] * metadata['width'],
                                    span['rect'][3] * metadata['height'])
            self.assertTrue((expected + (-0.01, -0.01, 0.01, 0.01)).contains(rect))

    def test_non_string_output_names_are_rejected(self):
        for name in (0, False, [], ['nombre'], {'name': 'nombre'}):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.apply([self.operation()], name=name)

    def test_replacement_eraser_does_not_remove_neighbor_in_expanded_destination(self):
        source = self.root / 'neighbors.pdf'
        with pymupdf.open() as document:
            page = document.new_page(width=400, height=300)
            page.insert_text((30, 60), 'Cambiar', fontsize=12, color=(1, 0, 0))
            page.insert_text((100, 60), 'Vecino cercano', fontsize=12)
            document.save(source)
        span = self.span('Cambiar', source)
        rect = span['rect'][:]
        rect[2] = 0.9  # Includes the neighbor, but the eraser must use only the source span.
        rect[3] += 0.15
        operation = self.operation(kind='replace_text', text='Nuevo', span_id=span['id'],
                                   rect=rect, font_size=10)
        path, _ = self.apply([operation], source)
        with pymupdf.open(path) as document:
            self.assertNotIn('Cambiar', document[0].get_text())
            self.assertIn('Nuevo', document[0].get_text())
            self.assertIn('Vecino cercano', document[0].get_text())

    def test_rejects_replacement_of_overlapping_text_without_modifying_original(self):
        source = self.root / 'overlapping.pdf'
        with pymupdf.open() as document:
            page = document.new_page(width=400, height=300)
            page.insert_text((30, 60), 'Cambiar', fontsize=12, color=(1, 0, 0))
            page.insert_text((32, 60), 'Vecino superpuesto', fontsize=12)
            document.save(source)
        span = self.span('Cambiar', source)
        operation = self.operation(kind='replace_text', text='Nuevo', span_id=span['id'],
                                   rect=[0, 0, 0.9, 0.5])
        before = source.read_bytes()
        with self.assertRaisesRegex(ValueError, 'superpone'):
            self.apply([operation], source)
        self.assertEqual(before, source.read_bytes())
        self.assertFalse(self.output.exists() and list(self.output.iterdir()))

    def test_pending_redactions_are_not_accidentally_applied(self):
        source = self.root / 'pending.pdf'
        with pymupdf.open(self.source) as document:
            document[0].add_redact_annot(document[0].search_for('Vecino conservado')[0])
            document.save(source)
        for operation in (self.operation(kind='redact'), self.replacement(source)):
            with self.subTest(kind=operation['kind']), self.assertRaisesRegex(ValueError, 'pendientes'):
                self.apply([operation], source)
        path, _ = self.apply([self.operation()], source)
        with pymupdf.open(path) as document:
            page = document[0]
            self.assertIn('Vecino conservado', page.get_text())
            self.assertEqual(len(list(page.annots())), 1)
            self.assertEqual(list(page.annots())[0].type[0], pymupdf.PDF_ANNOT_REDACT)

    def test_invalid_saved_pdf_is_not_published(self):
        def corrupt_save(document, filename, *args, **kwargs):
            Path(filename).write_bytes(b'%PDF corrupted staging file')
        with patch.object(pymupdf.Document, 'save', corrupt_save), self.assertRaises(ValueError):
            self.apply([self.operation()])
        self.assertEqual(list(self.output.iterdir()), [])

    def test_source_path_as_output_is_kept_and_new_copy_gets_unique_name(self):
        before = self.source.read_bytes()
        path, _ = pdf_editor.edit_pdf(str(self.source), str(self.source.parent), self.source.name,
                                      [self.operation()])
        self.assertNotEqual(Path(path), self.source)
        self.assertEqual(before, self.source.read_bytes())

    def test_replacement_preserves_native_orientation_in_exact_box_on_every_page_rotation(self):
        for page_rotation in (0, 90, 180, 270):
            for text_rotation in (0, 90, 180, 270):
                with self.subTest(page_rotation=page_rotation, text_rotation=text_rotation):
                    source = self.root / f'oriented-{page_rotation}-{text_rotation}.pdf'
                    anchors = {0: (90, 150), 90: (200, 450),
                               180: (450, 300), 270: (300, 90)}
                    with pymupdf.open() as document:
                        page = document.new_page(width=480, height=680)
                        page.insert_font(fontname='sourcefont', fontbuffer=pdf_editor.EDITOR_FONT_BUFFER)
                        page.insert_text(anchors[text_rotation], 'Texto original: información',
                                         fontname='sourcefont', fontsize=12, rotate=text_rotation)
                        page.set_rotation(page_rotation)
                        original_line = page.get_text('dict')['blocks'][0]['lines'][0]
                        document.save(source)
                    metadata = pdf_editor.inspect_editor_page(str(source), 1)
                    span = metadata['text_spans'][0]
                    self.assertEqual(span['text_rotation'], text_rotation)
                    operation = self.operation(kind='replace_text', span_id=span['id'],
                                               rect=span['rect'], text='Girado revisado', font_size=12)
                    path, _ = self.apply([operation], source)
                    with pymupdf.open(path) as document:
                        page = document[0]
                        lines = [line for block in page.get_text('dict')['blocks'] if block['type'] == 0
                                 for line in block['lines']]
                        # One complete line detects the previous broken column of syllables.
                        self.assertEqual(len(lines), 1)
                        self.assertEqual(''.join(s['text'] for s in lines[0]['spans']), 'Girado revisado')
                        self.assertEqual(lines[0]['dir'], original_line['dir'])
                        replacement_rect = pymupdf.Rect(lines[0]['bbox']) * page.rotation_matrix
                        expected = pymupdf.Rect(span['rect'][0] * metadata['width'],
                                                span['rect'][1] * metadata['height'],
                                                span['rect'][2] * metadata['width'],
                                                span['rect'][3] * metadata['height'])
                        self.assertTrue((expected + (-0.01, -0.01, 0.01, 0.01)).contains(replacement_rect))

    def test_rejects_replacement_of_inclined_text_with_clear_message(self):
        source = self.root / 'inclined.pdf'
        with pymupdf.open() as document:
            page = document.new_page(width=400, height=300)
            anchor = pymupdf.Point(80, 150)
            page.insert_text(anchor, 'Texto inclinado', fontsize=12,
                             morph=(anchor, pymupdf.Matrix(15)))
            document.save(source)
        metadata = pdf_editor.inspect_editor_page(str(source), 1)
        span = metadata['text_spans'][0]
        self.assertIsNone(span['text_rotation'])
        operation = self.operation(kind='replace_text', span_id=span['id'],
                                   rect=span['rect'], text='Reemplazo')
        with self.assertRaisesRegex(ValueError, 'texto inclinado'):
            self.apply([operation], source)
        self.assertFalse(self.output.exists() and list(self.output.iterdir()))


if __name__ == '__main__':
    unittest.main()
