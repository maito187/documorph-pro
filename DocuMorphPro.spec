# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
from PyInstaller.utils.hooks import collect_data_files, collect_submodules

project_dir = Path(SPECPATH)
datas = [
    (str(project_dir / 'app' / 'static'), 'app/static'),
    (str(project_dir / 'app_icon.ico'), '.'),
]
datas += collect_data_files('pdf2docx')
datas += collect_data_files('pymupdf')
datas += collect_data_files('imageio_ffmpeg')
datas += collect_data_files('yt_dlp_ejs')
datas += [(str(project_dir / 'tools'), 'tools')]
datas += collect_data_files('yt_dlp')

# Uvicorn carga estos mÃ³dulos mediante cadenas; fijamos los backends en run.py.
# El hook oficial de webview recoge WebView2 y sus DLL de Windows.
hiddenimports = [
    'uvicorn.logging',
    'uvicorn.loops.asyncio',
    'uvicorn.protocols.http.h11_impl',
    'uvicorn.lifespan.on',
    'webview.platforms.winforms',
    'webview.platforms.edgechromium',
    'pythonnet',
    'clr_loader',
    'fitz',
    'pymupdf',
]
hiddenimports += collect_submodules('pdf2docx')
hiddenimports += collect_submodules('fitz')
hiddenimports += collect_submodules('pymupdf')
hiddenimports += collect_submodules('yt_dlp')
hiddenimports += collect_submodules('yt_dlp_ejs')

a = Analysis(
    [str(project_dir / 'run.py')],
    pathex=[str(project_dir)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['tkinter', 'matplotlib', 'IPython', 'pytest'],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='DocuMorphPro',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    icon=str(project_dir / 'app_icon.ico'),
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name='DocuMorphPro',
)
