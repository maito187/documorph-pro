import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import docx
import pymupdf
from docx.shared import Pt
from PIL import Image, ImageDraw

from app import converter
from app.image_tools import convert_to_ico, remove_background_ai, remove_background_color


class ConversionRegressions(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.outputs = self.root / "outputs"
        self.outputs.mkdir()

    def tearDown(self):
        self.temp.cleanup()

    def pdf(self, pages=((300, 400, True),)):
        path = self.root / "sample.pdf"
        with pymupdf.open() as document:
            for index, (width, height, text) in enumerate(pages):
                page = document.new_page(width=width, height=height)
                if text:
                    page.insert_text((20, 40), f"Page {index + 1} has enough digital text for editing.")
                elif text is False:
                    page.draw_rect((20, 20, width - 20, height - 20), color=(1, 0, 0), fill=(1, 0, 0))
            document.save(path)
        return str(path)

    def test_ranges_validate_empty_documents_and_selection(self):
        self.assertEqual(converter.parse_page_range("3, 1-2, 2", 3), [0, 1, 2])
        self.assertIsNone(converter.parse_page_range(" todas ", 3))
        for selection, count in ((None, 0), ("1,,2", 3), ("2-1", 3), ("4", 3), ("0", 3)):
            with self.subTest(selection=selection, count=count), self.assertRaises(ValueError):
                converter.parse_page_range(selection, count)

    def test_exact_rejects_invalid_indices_instead_of_skipping_or_wrapping(self):
        source = self.pdf()
        for indices in ([], [-1], [1], [True]):
            with self.subTest(indices=indices), self.assertRaises(ValueError):
                converter.convert_as_exact_replica(source, str(self.outputs / "bad.docx"), indices)
        self.assertEqual(list(self.outputs.iterdir()), [])

    def test_exact_keeps_page_sizes_and_image_proportions(self):
        source = self.pdf(((300, 400, True), (500, 300, False)))
        path, stats = converter.convert_pdf_to_docx(source, str(self.outputs), exact_mode=True)
        word = docx.Document(path)
        self.assertEqual(stats["pages_converted"], 2)
        self.assertEqual(len(word.sections), 2)
        self.assertEqual(len(word.inline_shapes), 2)
        for section, shape, (width, height) in zip(word.sections, word.inline_shapes, ((300, 400), (500, 300))):
            self.assertEqual(section.page_width, Pt(width))
            self.assertEqual(section.page_height, Pt(height))
            self.assertAlmostEqual(shape.width / shape.height, width / height, places=4)
            self.assertLess(shape.height, section.page_height)
        breaks = [p for p in word.paragraphs if p._p.xpath("w:pPr/w:sectPr")]
        self.assertEqual(len(breaks), 1)
        self.assertEqual(breaks[0].paragraph_format.line_spacing, Pt(1))
        self.assertFalse(stats["used_ocr"])
        self.assertFalse(stats["text_editable"])

    def test_scanned_selection_from_mixed_pdf_uses_visual_copy(self):
        source = self.pdf(((300, 400, True), (500, 300, False)))
        with patch.object(converter, "Converter") as native:
            path, stats = converter.convert_pdf_to_docx(source, str(self.outputs), pages_range="2")
        native.assert_not_called()
        word = docx.Document(path)
        self.assertEqual(len(word.inline_shapes), 1)
        self.assertEqual(word.sections[0].page_width, Pt(500))
        self.assertEqual(stats["pages_converted"], 1)
        self.assertTrue(stats["exact_mode"])

    def test_native_selection_is_strict_and_published_only_after_completion(self):
        source = self.pdf(((300, 400, True), (500, 300, False)))
        def produce(path, **kwargs):
            self.assertEqual(kwargs["pages"], [0])
            self.assertFalse(kwargs["ignore_page_error"])
            self.assertEqual(list(self.outputs.glob("*.docx")), [])
            word = docx.Document()
            word.add_paragraph("Editable selected page")
            word.save(path)
        with patch.object(converter, "Converter") as native:
            native.return_value.convert.side_effect = produce
            path, stats = converter.convert_pdf_to_docx(source, str(self.outputs), pages_range="1", apa_mode=True)
        native.return_value.close.assert_called_once()
        self.assertEqual(docx.Document(path).paragraphs[0].text, "Editable selected page")
        self.assertTrue(stats["text_editable"])
        self.assertFalse(stats["apa_mode"])
        self.assertEqual([p.name for p in self.outputs.iterdir()], [Path(path).name])

    def test_empty_native_document_falls_back_to_visual_copy(self):
        with patch.object(converter, "Converter") as native:
            native.return_value.convert.side_effect = lambda path, **kwargs: docx.Document().save(path)
            path, stats = converter.convert_pdf_to_docx(self.pdf(), str(self.outputs))
        self.assertTrue(stats["exact_mode"])
        self.assertEqual(len(docx.Document(path).inline_shapes), 1)

    def test_blank_page_does_not_make_digital_document_non_editable(self):
        source = self.pdf(((300, 400, True), (300, 400, None)))
        def produce(path, **kwargs):
            word = docx.Document()
            word.add_paragraph("Digital document with a blank page")
            word.save(path)
        with patch.object(converter, "Converter") as native:
            native.return_value.convert.side_effect = produce
            _, stats = converter.convert_pdf_to_docx(source, str(self.outputs))
        native.return_value.convert.assert_called_once()
        self.assertTrue(stats["text_editable"])

    def test_failure_of_both_engines_removes_partial_output(self):
        def fail(path, **kwargs):
            Path(path).write_bytes(b"partial document")
            raise RuntimeError("native failed")
        with patch.object(converter, "Converter") as native, patch.object(converter, "convert_as_exact_replica", side_effect=RuntimeError("replica failed")):
            native.return_value.convert.side_effect = fail
            with self.assertRaisesRegex(RuntimeError, "replica failed"):
                converter.convert_pdf_to_docx(self.pdf(), str(self.outputs))
        native.return_value.close.assert_called_once()
        self.assertEqual(list(self.outputs.iterdir()), [])

    def test_zip_failure_preserves_previous_file_and_cleans_staging(self):
        archive = self.outputs / "documents.zip"
        archive.write_bytes(b"previous archive")
        with self.assertRaises(FileNotFoundError):
            converter.create_zip_archive([str(self.root / "missing.docx")], str(archive))
        self.assertEqual(archive.read_bytes(), b"previous archive")
        self.assertEqual([p.name for p in self.outputs.iterdir()], [archive.name])
        source = self.root / "one.docx"
        source.write_bytes(b"document")
        converter.create_zip_archive([str(source)], str(archive))
        with zipfile.ZipFile(archive) as saved:
            self.assertEqual(saved.read("one.docx"), b"document")

    def test_background_color_respects_exif_orientation(self):
        source, output = self.root / "phone.jpg", self.outputs / "phone.png"
        exif = Image.Exif()
        exif[274] = 6
        image = Image.new("RGB", (20, 40), "white")
        ImageDraw.Draw(image).rectangle((5, 10, 15, 30), fill="red")
        image.save(source, exif=exif)
        result = remove_background_color(str(source), str(output), target_bg_color=(255, 255, 255), feather=0)
        self.assertEqual(result["dimensions"], (40, 20))
        with Image.open(output) as removed:
            self.assertEqual(removed.size, (40, 20))
            self.assertEqual(removed.getpixel((0, 0))[3], 0)

    def test_disabled_corner_sampling_uses_white(self):
        source, output = self.root / "background.png", self.outputs / "background.png"
        Image.new("RGBA", (12, 12), (255, 0, 0, 128)).save(source)
        result = remove_background_color(str(source), str(output), sample_corner_points=False, feather=0)
        self.assertEqual(result["detected_bg"], (255, 255, 255))
        with Image.open(output) as removed:
            self.assertEqual(removed.getpixel((0, 0))[3], 128)

    def test_tiny_grabcut_fallback_is_identified_and_preserves_alpha(self):
        source, output = self.root / "tiny.png", self.outputs / "tiny.png"
        Image.new("RGBA", (2, 2), (255, 0, 0, 128)).save(source)
        result = remove_background_ai(str(source), str(output), feather=0)
        self.assertEqual(result["mode"], "color_threshold_fallback")
        self.assertEqual(result["dimensions"], (2, 2))
        with Image.open(output) as removed:
            self.assertLessEqual(removed.getpixel((0, 0))[3], 128)

    def test_ico_reports_oriented_dimensions(self):
        source, output = self.root / "phone.jpg", self.outputs / "phone.ico"
        exif = Image.Exif()
        exif[274] = 6
        Image.new("RGB", (20, 40), "red").save(source, exif=exif)
        result = convert_to_ico(str(source), str(output), selected_sizes=[32, 64])
        self.assertEqual(result["original_size"], (40, 20))
        with Image.open(output) as icon:
            self.assertEqual(icon.ico.sizes(), {(32, 32), (64, 64)})


if __name__ == "__main__":
    unittest.main(verbosity=2)
