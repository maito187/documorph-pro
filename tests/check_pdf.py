import io
import os
import sys
import tempfile
from pathlib import Path

import pymupdf
import docx
from fastapi.testclient import TestClient
from app import main
from app.converter import parse_page_range

checks = []
def check(name, condition):
    checks.append((name, bool(condition)))
    print(('PASS ' if condition else 'FAIL ') + name)

pdf = pymupdf.open()
for number in range(3):
    page = pdf.new_page()
    page.insert_text((72, 72), f'Page {number + 1}. This document contains editable digital text for conversion testing.')
payload = pdf.tobytes()
pdf.close()

with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as scratch:
    main.UPLOAD_DIR = os.path.join(scratch, 'uploads')
    main.CONVERTED_DIR = os.path.join(scratch, 'converted')
    main.UPLOADED_FILES.clear()
    client = TestClient(main.app)
    sid = 'sess_regression_test_12345678'
    headers = {'X-Session-ID': sid}
    response = client.post('/api/upload', headers=headers, files={'files': ('sample.pdf', payload, 'application/pdf')})
    check('PDF upload', response.status_code == 200)
    file_id = response.json()['files'][0]['file_id']
    check('Cookie matches upload session', client.cookies.get('documorph_session') == sid)
    result = client.post('/api/convert', headers=headers, json={'file_id': file_id, 'page_range': '2', 'custom_name': 'resultado.docx'})
    check('Editable conversion', result.status_code == 200)
    data = result.json()
    if result.status_code == 200:
        word = docx.Document(data['stats']['output_path'])
        check('Only requested page converted', data['stats']['pages_converted'] == 1 and 'Page 2.' in '\n'.join(p.text for p in word.paragraphs))
        download = client.get(data['download_url'])
        check('Browser download without custom headers', download.status_code == 200 and download.content.startswith(b'PK'))
        stranger = TestClient(main.app)
        check('Other session cannot download document', stranger.get(data['download_url']).status_code == 404)
    result = client.post('/api/convert', headers=headers, json={'file_id': file_id, 'page_range': '999'})
    check('Invalid page returns HTTP 400', result.status_code == 400)
    result = client.post('/api/convert', headers=headers, json={'file_id': file_id, 'exact_mode': True, 'page_range': '1'})
    check('Visual replica is not reported as OCR', result.status_code == 200 and result.json()['stats']['used_ocr'] is False)
    if result.status_code == 200:
        word = docx.Document(result.json()['stats']['output_path'])
        check('Visual replica includes image', len(word.inline_shapes) == 1)
    batch = client.post('/api/convert-batch', headers=headers, json={'items': [{'file_id': file_id, 'page_range': '1'}, {'file_id': file_id, 'page_range': 'abc'}]})
    statuses = [item['status'] for item in batch.json()['results']]
    check('Batch reports invalid item separately', statuses == ['success', 'error'])
    result = client.post('/api/convert', headers=headers, json={'file_id': file_id, 'page_range': '1', 'custom_name': 'informe #1.docx'})
    check('Special characters in download filename', result.status_code == 200 and client.get(result.json()['download_url']).status_code == 200)
    from PIL import Image
    image = io.BytesIO()
    Image.new('RGB', (32, 32), 'red').save(image, 'PNG')
    result = client.post('/api/image/convert-format', headers=headers, files={'file': ('foto #1.png', image.getvalue(), 'image/png')}, data={'target_format': 'jpg'})
    check('Image conversion and browser download', result.status_code == 200 and client.get(result.json()['download_url']).status_code == 200)
    result = client.post('/api/convert-batch', headers=headers, json={'items': [{'file_id': file_id, 'page_range': '1'}, {'file_id': file_id, 'page_range': '2'}]})
    check('Batch ZIP download', result.status_code == 200 and client.get(result.json()['zip_url']).content.startswith(b'PK'))
    check('History links use browser session', all(client.get(item['download_url']).status_code == 200 for item in client.get('/api/history', headers=headers).json()['history']))
    check('Valid page range deduplicates and sorts', parse_page_range('1-2, 2, 3', 3) == [0, 1, 2])
    for value in ['0', '999', '3-1', '1,abc', '1,,2', '1-999999999']:
        try:
            parse_page_range(value, 3)
            valid = False
        except ValueError:
            valid = True
        check('Reject invalid range ' + value, valid)

print(f'{sum(ok for _, ok in checks)}/{len(checks)} checks passed')
sys.exit(0 if all(ok for _, ok in checks) else 1)

