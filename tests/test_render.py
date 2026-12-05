import asyncio
import io
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
import pymupdf
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
from app import main


class RenderTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        main.UPLOAD_DIR = str(self.root/'uploads')
        main.CONVERTED_DIR = str(self.root/'converted')
        main.UPLOADED_FILES.clear()
        self.client = TestClient(main.app, base_url='https://testserver')
        self.headers = {'X-Session-ID':'sess_render_tests_1234567890'}

    def tearDown(self):
        self.client.close()
        self.temp.cleanup()

    def image(self):
        image = Image.new('RGBA',(96,96),'white')
        ImageDraw.Draw(image).rectangle((24,24,72,72),fill=(255,0,0,128))
        content=io.BytesIO()
        image.save(content,'PNG')
        return content.getvalue()

    def post_image(self, route='/api/image/convert-format', content=None, **fields):
        return self.client.post(route, headers=self.headers,
            files={'file':('sample.png',self.image() if content is None else content,'image/png')},data=fields)

    def test_startup_health_and_shutdown(self):
        with TestClient(main.app) as client:
            self.assertEqual(client.get('/healthz').json(),{'status':'ok','app':'DocuMorph Pro'})
            self.assertEqual(client.get('/').status_code,200)

    def test_formats_and_downloads(self):
        for extension in ('png','jpg','webp','bmp','ico'):
            with self.subTest(extension=extension):
                result=self.post_image(target_format=extension)
                self.assertEqual(result.status_code,200,result.text)
                result=self.client.get(result.json()['download_url'])
                self.assertEqual(result.status_code,200)
                with Image.open(io.BytesIO(result.content)) as image:
                    self.assertEqual(image.format,{'jpg':'JPEG'}.get(extension,extension.upper()))

    def test_bad_formats_and_quality(self):
        for extension in ('gif','pdf','../png'):
            self.assertEqual(self.post_image(target_format=extension).status_code,400)
        for quality in (-1,101):
            self.assertEqual(self.post_image(quality=quality).status_code,422)

    def test_corrupt_images_on_every_tool(self):
        for route in ('/api/image/to-ico','/api/image/convert-format','/api/image/remove-bg'):
            with self.subTest(route=route):
                self.assertEqual(self.post_image(route,content=b'bad data').status_code,400)
        self.assertEqual(list(self.root.rglob('*.img')),[])
        self.assertEqual(list(self.root.rglob('*.png')),[])

    def test_every_tool_enforces_size_limit(self):
        with patch.object(main,'MAX_FILE_SIZE_BYTES',10):
            for route in ('/api/image/to-ico','/api/image/convert-format','/api/image/remove-bg'):
                self.assertEqual(self.post_image(route).status_code,413)
        self.assertEqual(list(self.root.rglob('*.img')),[])

    def test_pixel_limit(self):
        with patch.object(main,'MAX_IMAGE_PIXELS',10):
            self.assertEqual(self.post_image().status_code,400)

    def test_background_color_and_alpha(self):
        for contiguous in ('true','false'):
            result=self.post_image('/api/image/remove-bg',method='color',feather=0,contiguous=contiguous,target_hex='#ffffff')
            self.assertEqual(result.status_code,200,result.text)
            with Image.open(io.BytesIO(self.client.get(result.json()['download_url']).content)) as image:
                self.assertEqual(image.getpixel((0,0))[3],0)
                self.assertEqual(image.getpixel((48,48))[3],128)

    def test_background_ai(self):
        result=self.post_image('/api/image/remove-bg',method='ai',iterations=1,feather=0)
        self.assertEqual(result.status_code,200,result.text)
        with Image.open(io.BytesIO(self.client.get(result.json()['download_url']).content)) as image:
            self.assertEqual(image.mode,'RGBA')
            self.assertLessEqual(image.getpixel((48,48))[3],128)

    def test_bad_background_settings(self):
        for fields,code in [({'method':'wrong'},400),({'target_hex':'red'},400),({'tolerance':101},422),({'iterations':0},422),({'feather':20},422)]:
            self.assertEqual(self.post_image('/api/image/remove-bg',**fields).status_code,code)

    def test_indexed_png_transparency(self):
        image=Image.new('P',(32,32),0)
        image.putpalette([0,0,0]+[255,0,0]+[0]*762)
        data=io.BytesIO()
        image.save(data,'PNG',transparency=0)
        result=self.post_image(content=data.getvalue(),target_format='png')
        with Image.open(io.BytesIO(self.client.get(result.json()['download_url']).content)) as output:
            self.assertEqual(output.convert('RGBA').getpixel((0,0))[3],0)

    def test_session_isolation_deletion_and_clear(self):
        result=self.post_image()
        filename=result.json()['filename']
        outsider=TestClient(main.app,base_url='https://testserver')
        self.assertEqual(outsider.get(result.json()['download_url']).status_code,404)
        self.assertEqual(outsider.delete('/api/history/'+filename).status_code,404)
        self.assertEqual(outsider.post('/api/clear-history').json()['deleted_count'],0)
        self.assertEqual(self.client.delete('/api/history/'+filename,headers=self.headers).status_code,200)
        self.assertEqual(self.client.get(result.json()['download_url']).status_code,404)
        outsider.close()

    def test_secure_cookie_on_render(self):
        with patch.dict(os.environ,{'RENDER':'true'}):
            response=self.client.get('/api/history',headers=self.headers)
        self.assertIn('Secure',response.headers['set-cookie'])
        self.assertIn('HttpOnly',response.headers['set-cookie'])

    def test_folder_disabled_in_render(self):
        with patch.dict(os.environ,{'RENDER':'true'}):
            self.assertEqual(self.client.post('/api/open-folder').json()['status'],'disabled')

    def test_cross_origin_cannot_read_private_responses(self):
        response=self.client.get('/api/history',headers={**self.headers,'Origin':'https://other.example'})
        self.assertNotIn('access-control-allow-origin',response.headers)

    def test_unsafe_filename(self):
        with self.assertRaises(main.HTTPException):
            main.existing_session_file(str(self.root),'..\\secret.txt')
        self.assertTrue(main.sanitize_filename('CON.pdf').startswith('_'))
        self.assertTrue(main.sanitize_filename('x'*220,'.docx').endswith('.docx'))

    def test_invalid_batches(self):
        for items in ([],[{'file_id':'fake'}]*21):
            self.assertEqual(self.client.post('/api/convert-batch',json={'items':items}).status_code,422)

    def pdf(self,encrypted=False):
        document=pymupdf.open()
        page=document.new_page()
        page.insert_text((72,72),'Document for deployment regression testing with enough digital text.')
        data=document.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256,owner_pw='owner',user_pw='secret') if encrypted else document.tobytes()
        document.close()
        return data

    def test_encrypted_and_invalid_pdf(self):
        for data in (self.pdf(encrypted=True),b'not PDF',b'%PDF-invalid'):
            result=self.client.post('/api/upload',headers=self.headers,files={'files':('bad.pdf',data,'application/pdf')})
            self.assertIn('error',result.json()['files'][0])
        self.assertEqual(list(self.root.rglob('*.pdf')),[])

    def test_pdf_limit_applies_to_first_chunk(self):
        with patch.object(main,'MAX_FILE_SIZE_BYTES',10):
            result=self.client.post('/api/upload',files={'files':('sample.pdf',self.pdf(),'application/pdf')})
            self.assertEqual(result.status_code,413)
        self.assertEqual(list(self.root.rglob('*.pdf')),[])

    def test_expired_registry_is_pruned(self):
        result=self.client.post('/api/upload',headers=self.headers,files={'files':('sample.pdf',self.pdf(),'application/pdf')})
        file_id=result.json()['files'][0]['file_id']
        path=main.UPLOADED_FILES[file_id]['path']
        old=time.time()-main.FILE_MAX_AGE_SECONDS-5
        os.utime(path,(old,old))
        main.cleanup_expired_files()
        self.assertNotIn(file_id,main.UPLOADED_FILES)
        self.assertFalse(os.path.exists(path))

    def test_health_remains_responsive_while_converting(self):
        async def scenario():
            started,release=threading.Event(),threading.Event()
            original=main.convert_to_ico
            def slow_converter(*args,**kwargs):
                started.set()
                release.wait(5)
                return original(*args,**kwargs)
            with patch.object(main,'convert_to_ico',slow_converter):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app),base_url='https://testserver') as client:
                    task=asyncio.create_task(client.post('/api/image/to-ico',headers=self.headers,files={'file':('image.png',self.image(),'image/png')}))
                    try:
                        self.assertTrue(await asyncio.to_thread(started.wait,3))
                        health=await asyncio.wait_for(client.get('/healthz'),timeout=1)
                        self.assertEqual(health.status_code,200)
                    finally:
                        release.set()
                        self.assertEqual((await task).status_code,200)
        asyncio.run(scenario())


if __name__=='__main__':
    unittest.main(verbosity=2)
