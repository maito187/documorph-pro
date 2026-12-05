import io
import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import pymupdf
from fastapi.testclient import TestClient
from PIL import Image

from app import main
from app.pdf_tools import compress_pdf, images_to_pdf, pdf_to_images, split_pdf


class NewPDFToolsUnitTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.output = self.root / "output"
        self.sample_pdf = self._make_pdf("sample.pdf", ["Uno", "Dos", "Tres", "Cuatro"], with_image=True)

    def tearDown(self):
        self.temp.cleanup()

    def _make_pdf(self, name, texts, with_image=False):
        path = self.root / name
        with pymupdf.open() as doc:
            for idx, txt in enumerate(texts):
                page = doc.new_page(width=400, height=600)
                page.insert_text((36, 48), txt, fontsize=14)
                if with_image and idx == 0:
                    img = Image.new("RGB", (600, 400))
                    for y in range(400):
                        for x in range(600):
                            img.putpixel((x, y), ((x * 3) % 255, (y * 5) % 255, ((x + y) * 2) % 255))
                    buf = io.BytesIO()
                    img.save(buf, format="PNG")
                    page.insert_image(pymupdf.Rect(30, 80, 350, 300), stream=buf.getvalue())
            doc.save(path)
        return path

    def _make_image(self, name, size=(120, 80), color=(220, 40, 40), fmt="PNG"):
        path = self.root / name
        Image.new("RGB", size, color).save(path, format=fmt)
        return path

    def test_split_extract_preserves_selected_pages(self):
        out_path, stats = split_pdf(str(self.sample_pdf), str(self.output), mode="extract", page_range="2, 4", output_name="extraido.pdf")
        self.assertTrue(os.path.isfile(out_path))
        self.assertEqual(stats["total_pages"], 2)
        self.assertEqual(stats["source_pages"], 4)
        with pymupdf.open(out_path) as doc:
            self.assertEqual([p.get_text().strip() for p in doc], ["Dos", "Cuatro"])

    def test_split_each_creates_zip_with_one_pdf_per_page(self):
        out_path, stats = split_pdf(str(self.sample_pdf), str(self.output), mode="each", output_name="sep")
        self.assertTrue(out_path.endswith(".zip"))
        self.assertEqual(stats["files_created"], 4)
        with zipfile.ZipFile(out_path, "r") as zf:
            names = sorted(zf.namelist())
            self.assertEqual(len(names), 4)
            with pymupdf.open(stream=zf.read(names[2]), filetype="pdf") as p3:
                self.assertEqual(p3.page_count, 1)
                self.assertEqual(p3[0].get_text().strip(), "Tres")

    def test_compress_pdf_reduces_or_preserves_valid_pdf(self):
        for level in ("low", "medium", "high"):
            out_path, stats = compress_pdf(str(self.sample_pdf), str(self.output), level=level, output_name=f"comp_{level}.pdf")
            self.assertTrue(os.path.isfile(out_path))
            self.assertEqual(stats["total_pages"], 4)
            self.assertLessEqual(stats["file_size"], stats["original_size"])
            with pymupdf.open(out_path) as doc:
                self.assertEqual(doc.page_count, 4)

    def test_pdf_to_images_single_and_zip(self):
        single_path, single_stats = pdf_to_images(str(self.sample_pdf), str(self.output), image_format="png", dpi=100, page_range="2")
        self.assertTrue(single_path.endswith(".png"))
        self.assertEqual(single_stats["images_created"], 1)
        with Image.open(single_path) as img:
            self.assertGreater(img.width, 0)

        zip_path, zip_stats = pdf_to_images(str(self.sample_pdf), str(self.output), image_format="jpg", dpi=100, page_range="1-3")
        self.assertTrue(zip_path.endswith(".zip"))
        self.assertEqual(zip_stats["images_created"], 3)
        with zipfile.ZipFile(zip_path, "r") as zf:
            self.assertEqual(len(zf.namelist()), 3)

    def test_images_to_pdf_combines_multiple_images(self):
        img1 = self._make_image("uno.png", (300, 200), (200, 10, 10))
        img2 = self._make_image("dos.jpg", (200, 400), (10, 200, 10), fmt="JPEG")
        out_path, stats = images_to_pdf([str(img1), str(img2)], str(self.output), page_size="a4", margin="small", output_name="album.pdf")
        self.assertEqual(stats["total_pages"], 2)
        self.assertEqual(stats["images_included"], 2)
        with pymupdf.open(out_path) as doc:
            self.assertEqual(doc.page_count, 2)
            # Paisaje vs vertical
            self.assertGreater(doc[0].rect.width, doc[0].rect.height)
            self.assertGreater(doc[1].rect.height, doc[1].rect.width)


class NewPDFToolsAPITests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.patches = [
            patch.object(main, "UPLOAD_DIR", str(self.root / "uploads")),
            patch.object(main, "CONVERTED_DIR", str(self.root / "converted")),
        ]
        for p in self.patches:
            p.start()
        main.UPLOADED_FILES.clear()
        self.client = TestClient(main.app, base_url="https://testserver")
        self.headers = {"X-Session-ID": "session_new_tools_123456789"}
        self.other_headers = {"X-Session-ID": "session_new_other_123456789"}

    def tearDown(self):
        self.client.close()
        main.UPLOADED_FILES.clear()
        for p in reversed(self.patches):
            p.stop()
        self.temp.cleanup()

    def _upload_sample_pdf(self, pages=3):
        with pymupdf.open() as doc:
            for idx in range(pages):
                page = doc.new_page(width=300, height=400)
                page.insert_text((30, 50), f"Pagina {idx + 1}")
            pdf_bytes = doc.tobytes()
        res = self.client.post(
            "/api/upload",
            headers=self.headers,
            files={"files": ("doc.pdf", pdf_bytes, "application/pdf")},
        )
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()["files"][0]["file_id"]

    def test_app_info_and_health(self):
        r = self.client.get("/api/app-info")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertEqual(data["version"], main.APP_VERSION)
        self.assertEqual(data["repo"], main.APP_REPO)

    def test_split_compress_to_images_and_from_images_endpoints(self):
        file_id = self._upload_sample_pdf(3)

        # Split
        r_split = self.client.post(
            "/api/pdf/split",
            headers=self.headers,
            json={"file_id": file_id, "mode": "extract", "page_range": "1,3", "custom_name": "p13.pdf"},
        )
        self.assertEqual(r_split.status_code, 200, r_split.text)
        self.assertEqual(r_split.json()["stats"]["total_pages"], 2)
        self.assertEqual(self.client.get(r_split.json()["download_url"], headers=self.headers).status_code, 200)
        self.assertEqual(self.client.get(r_split.json()["download_url"], headers=self.other_headers).status_code, 404)

        # Compress
        r_comp = self.client.post(
            "/api/pdf/compress",
            headers=self.headers,
            json={"file_id": file_id, "level": "high", "custom_name": "mini.pdf"},
        )
        self.assertEqual(r_comp.status_code, 200, r_comp.text)
        self.assertEqual(r_comp.json()["stats"]["total_pages"], 3)

        # PDF to images
        r_imgs = self.client.post(
            "/api/pdf/to-images",
            headers=self.headers,
            json={"file_id": file_id, "image_format": "png", "dpi": 100, "page_range": "1-2"},
        )
        self.assertEqual(r_imgs.status_code, 200, r_imgs.text)
        self.assertEqual(r_imgs.json()["stats"]["images_created"], 2)

        # Images to PDF
        img_buf = io.BytesIO()
        Image.new("RGB", (100, 100), "blue").save(img_buf, format="PNG")
        r_from_imgs = self.client.post(
            "/api/pdf/from-images",
            headers=self.headers,
            data={"page_size": "auto", "margin": "none", "custom_name": "fotos.pdf"},
            files=[
                ("files", ("a.png", img_buf.getvalue(), "image/png")),
                ("files", ("b.png", img_buf.getvalue(), "image/png")),
            ],
        )
        self.assertEqual(r_from_imgs.status_code, 200, r_from_imgs.text)
        self.assertEqual(r_from_imgs.json()["stats"]["total_pages"], 2)


if __name__ == "__main__":
    unittest.main()
