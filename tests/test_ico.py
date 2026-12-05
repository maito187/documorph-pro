import io
import os
import sys
import tempfile
import unittest
import asyncio
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image
from fastapi.testclient import TestClient
from app import main
from app.image_tools import convert_to_ico

class IconTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=Path(__file__).parent)
        self.root = Path(self.temp.name)
        main.UPLOAD_DIR = str(self.root / 'uploads')
        main.CONVERTED_DIR = str(self.root / 'outputs')
        self.client = TestClient(main.app)
        self.headers = {'X-Session-ID': 'sess_ico_tests_1234567890'}

    def tearDown(self):
        self.client.close()
        self.temp.cleanup()

    def convert(self, dimensions, **options):
        src, dest = self.root / 'image.png', self.root / 'icon.ico'
        Image.new('RGBA', dimensions, (220, 60, 30, 128)).save(src)
        result = convert_to_ico(str(src), str(dest), **options)
        return result, Image.open(dest)

    def test_small_images_include_all_seven_sizes(self):
        for dimension in (1, 8, 16, 32, 256):
            with self.subTest(dimension=dimension):
                result, icon = self.convert((dimension, dimension))
                with icon:
                    self.assertEqual(icon.ico.sizes(), {(s, s) for s in (16,24,32,48,64,128,256)})
                    self.assertEqual(result['sizes_included'], [16,24,32,48,64,128,256])
                    for size in result['sizes_included']:
                        self.assertEqual(icon.ico.getimage((size, size)).size, (size, size))

    def test_transparency_preserved(self):
        _, icon = self.convert((128, 64))
        with icon:
            rgba = icon.ico.getimage((256,256)).convert('RGBA')
            self.assertEqual(rgba.getpixel((128,128))[3], 128)
            self.assertEqual(rgba.getpixel((0,0))[3], 0)

    def test_stretch_fills_square(self):
        _, icon = self.convert((100, 50), keep_aspect_ratio=False)
        with icon:
            self.assertEqual(icon.ico.sizes(), {(s,s) for s in (16,24,32,48,64,128,256)})
            self.assertEqual(icon.convert('RGBA').getpixel((0,0))[3], 128)

    def test_extreme_aspect_ratio(self):
        _, icon = self.convert((10000,1))
        with icon:
            self.assertEqual(len(icon.ico.sizes()),7)

    def test_menu_pack_and_duplicate_sizes(self):
        result, icon = self.convert((400,200), selected_sizes=[24,16,16])
        with icon:
            self.assertEqual(icon.ico.sizes(), {(16,16),(24,24)})
            self.assertEqual(result['sizes_included'], [16,24])

    def test_exif_orientation(self):
        src, dest = self.root / 'phone.jpg', self.root / 'phone.ico'
        exif = Image.Exif()
        exif[274] = 6
        Image.new('RGB',(20,40),'red').save(src, exif=exif)
        convert_to_ico(str(src), str(dest))
        with Image.open(dest) as icon:
            self.assertEqual(icon.convert('RGBA').getpixel((128,0))[3],0)
            self.assertEqual(icon.convert('RGBA').getpixel((0,128))[3],255)

    def png(self):
        content=io.BytesIO()
        Image.new('RGBA',(8,4),(255,0,0,128)).save(content,'PNG')
        return content.getvalue()

    def upload(self, data=None, **fields):
        return self.client.post('/api/image/to-ico', headers=self.headers,
            files={'file': ('ícono #1.png', self.png() if data is None else data, 'image/png')}, data=fields)

    def test_api_download_and_real_sizes(self):
        response=self.upload(sizes='16,24')
        self.assertEqual(response.status_code,200,response.text)
        download=self.client.get(response.json()['download_url'])
        self.assertEqual(download.status_code,200)
        self.assertIn('image/x-icon',download.headers['content-type'])
        with Image.open(io.BytesIO(download.content)) as icon:
            self.assertEqual(icon.ico.sizes(),{(16,16),(24,24)})

    def test_invalid_sizes_return_400(self):
        for sizes in ('abc','15','16,999','16,,24','0','-1'):
            with self.subTest(sizes=sizes):
                self.assertEqual(self.upload(sizes=sizes).status_code,400)

    def test_corrupt_file_returns_400_and_cleans_up(self):
        self.assertEqual(self.upload(data=b'not an image').status_code,400)
        self.assertEqual(list((self.root/'uploads').rglob('*.img')),[])
        self.assertEqual(list((self.root/'outputs').rglob('*.ico')),[])

    def test_empty_file_returns_400(self):
        self.assertEqual(self.upload(data=b'').status_code,400)

    def test_size_limit_and_cleanup(self):
        previous=main.MAX_FILE_SIZE_BYTES
        try:
            main.MAX_FILE_SIZE_BYTES=8
            self.assertEqual(self.upload().status_code,413)
            self.assertEqual(list((self.root/'uploads').rglob('*.img')),[])
            self.assertEqual(list((self.root/'outputs').rglob('*.ico')),[])
        finally:
            main.MAX_FILE_SIZE_BYTES=previous

    def test_concurrent_conversions_do_not_overwrite(self):
        def task(_):
            with TestClient(main.app) as client:
                return client.post('/api/image/to-ico', headers=self.headers,
                    files={'file': ('same.png',self.png(),'image/png')})
        with ThreadPoolExecutor(max_workers=4) as pool:
            responses=list(pool.map(task,range(6)))
        self.assertTrue(all(response.status_code==200 for response in responses))
        self.assertEqual(len({response.json()['filename'] for response in responses}),6)
        for path in (self.root/'outputs').rglob('*.ico'):
            with Image.open(path) as icon:
                self.assertEqual(len(icon.ico.sizes()),7)

    def test_ico_from_format_converter(self):
        result=self.client.post('/api/image/convert-format',headers=self.headers,
            files={'file':('image.png',self.png(),'image/png')},data={'target_format':'ico'})
        self.assertEqual(result.status_code,200,result.text)
        self.assertEqual(result.json()['format'],'ICO')

    def test_common_input_formats(self):
        for fmt in ('PNG','JPEG','WEBP','BMP','GIF','ICO'):
            with self.subTest(format=fmt):
                src=self.root / ('source.'+fmt.lower())
                Image.new('RGB',(256,256),'green').save(src,format=fmt)
                result=convert_to_ico(str(src),str(self.root/'output.ico'))
                self.assertEqual(result['sizes_included'],[16,24,32,48,64,128,256])

    def test_palette_transparency(self):
        src=self.root/'palette.png'
        image=Image.new('P',(64,32),1)
        image.putpalette([0,0,0,255,0,0]+[0]*762)
        image.putpixel((32,16),0)
        image.save(src,transparency=0)
        convert_to_ico(str(src),str(self.root/'palette.ico'),selected_sizes=[64])
        with Image.open(self.root/'palette.ico') as icon:
            self.assertEqual(icon.convert('RGBA').getpixel((32,32))[3],0)
            self.assertEqual(icon.convert('RGBA').getpixel((0,0))[3],0)

    def test_conversion_runs_outside_request_loop(self):
        original=main.convert_to_ico
        worker_has_loop=[]
        def wrapped(*args,**kwargs):
            try:
                asyncio.get_running_loop()
                worker_has_loop.append(True)
            except RuntimeError:
                worker_has_loop.append(False)
            return original(*args,**kwargs)
        with patch.object(main,'convert_to_ico',wrapped):
            self.assertEqual(self.upload().status_code,200)
        self.assertEqual(worker_has_loop,[False])

if __name__=='__main__':
    unittest.main(verbosity=2)

