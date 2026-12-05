// Integration tests of the shipped mobile handlers with real bundled PDF/ZIP engines.
// Minimal DOM adapter: this does not replace testing Android WebView on a phone.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../android/app/src/main/assets/www');
process.chdir(root);
const PDFLib = require(path.join(root, 'vendor/pdf-lib.min.js'));
const JSZip = require(path.join(root, 'vendor/jszip.min.js'));
const pdfjsLib = require(path.join(root, 'vendor/pdf.min.js'));

const elements = new Map();
class Element {
  constructor(id) {
    this.id = id;
    this.style = {};
    this.value = '';
    this.textContent = '';
    this.width = 0;
    this.height = 0;
    this.checked = true;
    this.classList = { add() {}, remove() {}, toggle() {} };
    this.events = {};
    this.dataset = {};
    this._children = [];
  }
  set innerHTML(html) {
    this.html = html;
    for (const match of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
      const el = new Element(match[1]);
      el.value = match[0].match(/\bvalue="([^"]*)"/)?.[1] || '';
      elements.set(el.id, el);
    }
  }
  get innerHTML() { return this.html || ''; }
  addEventListener(type, fn) { this.events[type] = fn; }
  querySelectorAll() { return this.id === 'mCatalog' ? cards : []; }
  querySelector() { return null; }
  getAttribute(key) { return this[key]; }
  setAttribute(key, val) { this[key] = val; }
  appendChild(c) { this._children.push(c); }
  remove() {}
  focus() {}
  getContext() {
    return {
      fillStyle: '#fff',
      fillRect() {},
      drawImage() {},
      clearRect() {},
      getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)) }),
      putImageData() {},
    };
  }
  toDataURL() {
    // Valid tiny 1x1 PNG base64
    return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  }
}

const baseIds = ['mCatalog', 'mWorkspace', 'mFilesView', 'mSettingsView', 'mHeroBox', 'mToast', 'mHomeBtn', 'mProfileBtn', 'mBtnTheme', 'mBtnUpdate', 'mUpdateBanner'];
for (const id of baseIds) elements.set(id, new Element(id));
const cards = ['merge', 'split', 'compress', 'pdf-to-word', 'ocr', 'image-resize', 'media-youtube', 'media-tiktok'].map((tool) => {
  const el = new Element(tool);
  el['data-tool'] = tool;
  return el;
});
const el = (id) => elements.get(id);

let saved = null;
let networkCalls = 0;
let mediaArgs = null;
let mediaCanceled = false;
let openedUri = null;
let sharedUri = null;
let ocrArgs = null;
let ocrCanceled = false;
let chunkTransfers = [];
let removedHistoryUris = [];
let mockAvailableMb = 2048;
let mockHistoryFiles = [];
let mockMediaState = { busy: false };

global.window = {
  PDFLib,
  JSZip,
  pdfjsLib,
  AndroidBridge: {
    getAppVersion: () => '2.2.3',
    getAvailableStorageMb: () => mockAvailableMb,
    saveBase64File: (filename, mime, base64) => {
      saved = { filename, mime, bytes: Buffer.from(base64, 'base64'), mode: 'single' };
      return JSON.stringify({ ok: true, uri: 'content://downloads/test/' + filename, mime, name: filename, location: 'Descargas/Kiroku/' + filename });
    },
    beginChunkedSave: (filename, mime, tool) => {
      const id = 'tx_' + chunkTransfers.length;
      chunkTransfers.push({ id, filename, mime, tool, chunks: [], aborted: false, committed: false });
      return JSON.stringify({ ok: true, id });
    },
    appendSaveChunk: (id, b64) => {
      const tx = chunkTransfers.find((t) => t.id === id);
      assert.ok(tx, 'chunk transfer must exist');
      tx.chunks.push(Buffer.from(b64, 'base64'));
      return JSON.stringify({ ok: true, bytes: tx.chunks.reduce((s, b) => s + b.length, 0) });
    },
    commitChunkedSave: (id) => {
      const tx = chunkTransfers.find((t) => t.id === id);
      tx.committed = true;
      const bytes = Buffer.concat(tx.chunks);
      saved = { filename: tx.filename, mime: tx.mime, bytes, mode: 'chunked' };
      return JSON.stringify({ ok: true, uri: 'content://downloads/test/' + tx.filename, mime: tx.mime, name: tx.filename, location: 'Descargas/Kiroku/' + tx.filename });
    },
    abortChunkedSave: (id) => {
      const tx = chunkTransfers.find((t) => t.id === id);
      if (tx) tx.aborted = true;
    },
    downloadMedia: (...args) => { mediaArgs = args; },
    cancelMediaDownload: () => { mediaCanceled = true; return true; },
    getMediaDownloadState: () => JSON.stringify(mockMediaState),
    recognizeOcrImage: (id, lang, b64) => { ocrArgs = { id, lang, b64 }; },
    cancelOcr: () => { ocrCanceled = true; return true; },
    openContentUri: (uri, mime) => { openedUri = { uri, mime }; return true; },
    shareContentUri: (uri, mime, title) => { sharedUri = { uri, mime, title }; return true; },
    listSavedFiles: () => JSON.stringify(mockHistoryFiles),
    removeFromHistory: (uri) => { removedHistoryUris.push(uri); return true; },
    clearHistoryOnly: () => true,
    deleteContentUri: () => true,
  },
};

const docListeners = {};
global.document = {
  getElementById: el,
  querySelectorAll: () => [],
  querySelector: () => null,
  createElement: (tag) => new Element(tag),
  addEventListener: (ev, fn) => { docListeners[ev] = fn; },
  body: new Element('body'),
  documentElement: new Element('root'),
  visibilityState: 'visible',
};
global.fetch = async () => { networkCalls++; throw Error('Network disabled in offline test'); };

vm.runInThisContext(fs.readFileSync(path.join(root, 'pdf-helpers.js'), 'utf8'));
vm.runInThisContext(fs.readFileSync(path.join(root, 'app.js'), 'utf8'));
pdfjsLib.GlobalWorkerOptions.workerSrc = path.join(root, 'vendor/pdf.worker.min.js');

const H = global.window.KirokuHelpers;

function open(tool) {
  saved = null;
  cards.find((c) => c['data-tool'] === tool).events.click();
}
async function input(...files) {
  el('mFileIn').files = files;
  await el('mFileIn').onchange();
}
async function run() {
  await el('mRunBtn').onclick();
}
function save() {
  el('mResSaveBtn').events.click();
  assert.ok(saved, el('mToast').textContent);
  return saved;
}
async function fixture(name, pages, text = true) {
  const doc = await PDFLib.PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([300 + i * 10, 400]);
    if (text) page.drawText(`Documento ${name} pagina ${i + 1} & prueba`, { size: 10 });
  }
  const bytes = await doc.save();
  return { name: name + '.pdf', type: 'application/pdf', size: bytes.length, arrayBuffer: async () => bytes.slice().buffer };
}

(async () => {
  const a = await fixture('uno', 2);
  const b = await fixture('dos', 1);

  assert.equal(networkCalls, 0);
  console.log('PASS startup without network');

  // Validation & error-handling checks
  assert.throws(() => H.validatePickedFile({ name: 'vacio.pdf', size: 0, type: 'application/pdf' }, 'pdf'), /vacío/i);
  assert.throws(() => H.validatePickedFile({ name: 'gigante.pdf', size: H.MAX_PDF_BYTES + 1, type: 'application/pdf' }, 'pdf'), /80 MB/);
  assert.throws(() => H.validatePickedFile({ name: 'foto.jpg', size: H.MAX_IMAGE_BYTES + 1, type: 'image/jpeg' }, 'image'), /25 MB/);
  assert.throws(() => H.validatePickedFile({ name: 'notas.txt', size: 128, type: 'text/plain' }, 'pdf'), /no es un documento PDF/);
  assert.match(H.friendlyPdfError({ name: 'PasswordException', message: 'Password needed' }), /contraseña/i);
  assert.match(H.friendlyPdfError(new Error('Invalid PDF structure')), /dañado/i);
  console.log('PASS validation & friendly Spanish PDF error checks');

  // Editor rotated CropBox overlay geometry checks
  const crop = { x: 36, y: 48, width: 540, height: 700 };
  const p0 = H.computeRotatedOverlayPlacement(crop, 0);
  assert.deepEqual([p0.x, p0.y, p0.drawWidth, p0.drawHeight], [36, 48, 540, 700]);
  const p90 = H.computeRotatedOverlayPlacement(crop, 90);
  assert.deepEqual([p90.x, p90.y, p90.drawWidth, p90.drawHeight], [576, 48, 700, 540]);
  const p180 = H.computeRotatedOverlayPlacement(crop, 180);
  assert.deepEqual([p180.x, p180.y, p180.drawWidth, p180.drawHeight], [576, 748, 540, 700]);
  const p270 = H.computeRotatedOverlayPlacement(crop, 270);
  assert.deepEqual([p270.x, p270.y, p270.drawWidth, p270.drawHeight], [36, 748, 700, 540]);
  console.log('PASS rotated CropBox overlay geometry across 0/90/180/270 deg');

  // Core PDF Merge / Split / Compress / Word
  open('merge'); await input(a, b); await run();
  let doc = await PDFLib.PDFDocument.load(save().bytes);
  assert.equal(doc.getPageCount(), 3);
  assert.equal(doc.getPage(1).getWidth(), 310);
  console.log('PASS merge preserves page order and sizes');

  open('split'); await input(a); el('mMode').value = 'extract'; el('mRange').value = '2'; await run();
  doc = await PDFLib.PDFDocument.load(save().bytes);
  assert.equal(doc.getPageCount(), 1);
  assert.equal(doc.getPage(0).getWidth(), 310);
  console.log('PASS extract selected page');

  open('split'); await input(a); el('mMode').value = 'each'; await run();
  const zip = await JSZip.loadAsync(save().bytes);
  assert.equal(Object.keys(zip.files).length, 2);
  for (const name of Object.keys(zip.files)) {
    assert.equal((await PDFLib.PDFDocument.load(await zip.file(name).async('uint8array'))).getPageCount(), 1);
  }
  console.log('PASS split ZIP contains valid single-page PDFs');

  open('split'); await input(a); el('mRange').value = '0-9'; await run();
  assert.match(el('mToast').textContent, /entre 1 y 2/);
  console.log('PASS invalid page range rejected');

  open('compress'); await input(a); el('mLevel').value = 'lossless'; await run();
  doc = await PDFLib.PDFDocument.load(save().bytes);
  assert.equal(doc.getPageCount(), 2);
  assert.ok(saved.bytes.length <= a.size);
  console.log('PASS lossless compression preserves valid PDF');

  // Simulate PDF.js transferring its input buffer to a worker (detaching it).
  const realPdfjs = window.pdfjsLib;
  window.pdfjsLib = {
    getDocument({ data }) {
      structuredClone(data, { transfer: [data.buffer] });
      return { promise: Promise.resolve({ numPages: 0, destroy: async () => {} }) };
    },
  };
  open('compress'); await input(a); el('mLevel').value = 'medium'; await run();
  assert.ok(save().bytes.length > 0);
  assert.ok(!/NaN|Infinity/.test(el('mRes').innerHTML));
  window.pdfjsLib = realPdfjs;
  console.log('PASS compression retains original buffer after worker transfer');

  open('pdf-to-word'); await input(a); el('mWordMode').value = 'text'; await run();
  const word = await JSZip.loadAsync(save().bytes);
  const xml = await word.file('word/document.xml').async('string');
  assert.match(xml, /Documento uno pagina 1 &amp; prueba/);
  assert.match(xml, /w:type="page"/);
  console.log('PASS PDF text to DOCX with escaped text and page break');

  open('pdf-to-word'); await input(await fixture('escaneado', 1, false)); el('mWordMode').value = 'text'; await run();
  assert.match(el('mToast').textContent, /no contiene texto digital/);
  console.log('PASS scanned PDF explains OCR/visual options instead of empty Word');

  // Landscape replica DOCX preserves page orientation
  const landscapeDocx = await H.buildDocxFromPages([
    { kind: 'image', imgBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), widthPx: 1600, heightPx: 900 },
  ]);
  const landscapeZip = await JSZip.loadAsync(landscapeDocx);
  const lXml = await landscapeZip.file('word/document.xml').async('string');
  assert.match(lXml, /w:orient="landscape"/);
  console.log('PASS visual replica DOCX preserves landscape orientation');

  // Offline OCR pipeline via mocked PDF.js page render + mocked native Tesseract bridge
  window.pdfjsLib = {
    getDocument() {
      return {
        promise: Promise.resolve({
          numPages: 1,
          getPage: async () => ({
            getViewport: () => ({ width: 200, height: 300 }),
            render: () => ({ promise: Promise.resolve() }),
          }),
          destroy: async () => {},
        }),
      };
    },
  };
  open('pdf-to-word');
  await input(await fixture('escaneado_ocr', 1, false));
  el('mWordMode').value = 'ocr';
  el('mWordMode').onchange();
  el('mOcrLang').value = 'spa+eng';
  const ocrRunPromise = run();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(ocrArgs && ocrArgs.lang === 'spa+eng', 'native recognizeOcrImage should be called');
  window.__androidOcrResolve(ocrArgs.id, JSON.stringify({ progress: 50 }));
  window.__androidOcrResolve(ocrArgs.id, JSON.stringify({ ok: true, text: 'Factura de camión español €100', confidence: 92 }));
  await ocrRunPromise;
  const ocrWord = await JSZip.loadAsync(save().bytes);
  const ocrXml = await ocrWord.file('word/document.xml').async('string');
  assert.match(ocrXml, /camión español/);
  window.pdfjsLib = realPdfjs;
  console.log('PASS offline OCR pipeline generates Spanish DOCX without network');

  // Chunked save when result exceeds 1.5 MB + disk space check
  const bigDoc = await PDFLib.PDFDocument.create();
  bigDoc.addPage([600, 800]).drawText('Documento grande de prueba', { size: 12 });
  const incompressible = new Uint8Array(1700000);
  let seed = 0x12345678;
  for (let i = 0; i < incompressible.length; i++) {
    seed ^= (seed << 13);
    seed ^= (seed >>> 17);
    seed ^= (seed << 5);
    incompressible[i] = seed & 0xff;
  }
  await bigDoc.attach(incompressible, 'data.bin');
  const bigBytes = await bigDoc.save();
  assert.ok(bigBytes.length > 1.5 * 1024 * 1024, `expected >1.5MB PDF, got ${bigBytes.length}`);
  const bigFile = { name: 'grande.pdf', type: 'application/pdf', size: bigBytes.length, arrayBuffer: async () => bigBytes.slice().buffer };
  open('compress'); await input(bigFile); el('mLevel').value = 'lossless'; await run();
  const bigSaved = save();
  assert.equal(bigSaved.mode, 'chunked');
  assert.ok(chunkTransfers.length >= 1 && chunkTransfers[chunkTransfers.length - 1].committed);
  console.log('PASS >1.5MB file uses chunked AndroidBridge save');

  mockAvailableMb = 1;
  open('merge'); await input(a, b); await run();
  el('mResSaveBtn').events.click();
  assert.match(el('mToast').textContent, /Espacio insuficiente/);
  mockAvailableMb = 2048;
  console.log('PASS insufficient disk space check prevents corrupt partial save');

  // File history handles moved/deleted items (exists: false)
  mockHistoryFiles = [
    { uri: 'content://downloads/gone.pdf', name: 'gone.pdf', mime: 'application/pdf', size: 1200, dateMs: Date.now(), exists: false },
  ];
  el('mProfileBtn').events.click(); // switchTab('settings') first, then files via bottom nav check? Let's call listSavedFiles through files view trigger:
  // Re-open via media link button 'Ver archivos' is cleaner or test bridge directly; ensure history file badge renders when switched via media files btn!
  open('media-youtube');
  el('mMediaUrl').value = 'https://www.youtube.com/watch?v=example';
  el('mMediaFmt').value = 'mp4';
  el('mMediaQual').value = '720';
  el('mMediaGoBtn').onclick();
  assert.equal(mediaArgs[1], 'https://www.youtube.com/watch?v=example');
  assert.equal(mediaArgs[3], 720);
  window.__androidBridgeResolve(mediaArgs[0], JSON.stringify({ progress: -1, stage: 'Analizando enlace...' }));
  assert.equal(el('mMediaStatus').textContent, 'Analizando enlace...');
  window.__androidBridgeResolve(mediaArgs[0], JSON.stringify({ progress: 42, stage: 'Descargando' }));
  assert.match(el('mMediaStatus').textContent, /42%/);
  window.__androidBridgeResolve(mediaArgs[0], JSON.stringify({ ok: true, location: 'Descargas/Kiroku/test.mp4', uri: 'content://downloads/test/test.mp4', name: 'test.mp4', mime: 'video/mp4', size: 1048576 }));
  assert.equal(el('mMediaGoBtn').disabled, false);
  assert.equal(el('mMediaStatus').textContent, '');
  assert.equal(el('mMediaStatus').style.display, 'none');
  assert.match(el('mMediaResult').innerHTML, /Descarga lista/);
  assert.match(el('mMediaResult').innerHTML, /1\.0 MB/);
  el('mMediaOpenBtn').events.click();
  assert.equal(openedUri.uri, 'content://downloads/test/test.mp4');
  el('mMediaShareBtn').events.click();
  assert.equal(sharedUri.uri, 'content://downloads/test/test.mp4');
  el('mMediaFilesBtn').events.click();
  assert.match(el('mFilesView').innerHTML, /Movido o eliminado del teléfono/);
  console.log('PASS media download + open/share + missing file history state');

  // Media TikTok + resume sync
  open('media-tiktok');
  el('mMediaUrl').value = 'Mira este clip https://vm.tiktok.com/ZMexample/!';
  el('mMediaFmt').value = 'mp3';
  el('mMediaFmt').events.change();
  assert.equal(el('mMediaQualWrap').style.display, 'none');
  el('mMediaGoBtn').onclick();
  assert.equal(mediaArgs[1], 'https://vm.tiktok.com/ZMexample/');
  assert.equal(mediaArgs[2], 'mp3');
  mockMediaState = { busy: true, requestId: mediaArgs[0], event: { progress: 65, stage: 'Convirtiendo MP3...' } };
  docListeners.visibilitychange();
  assert.match(el('mMediaStatus').textContent, /65%/);
  el('mMediaCancelBtn').onclick();
  assert.equal(mediaCanceled, true);
  window.__androidBridgeResolve(mediaArgs[0], JSON.stringify({ ok: false, error: 'Descarga cancelada.' }));
  assert.equal(el('mMediaGoBtn').disabled, false);
  console.log('PASS tiktok share URL extraction, resume state sync, mp3 quality toggle, and cancel');

  assert.equal(networkCalls, 0);
  console.log('PASS all document operations without network');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
