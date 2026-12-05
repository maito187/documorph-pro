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
  constructor(id) { this.id = id; this.style = {}; this.value = ''; this.textContent = ''; this.classList = { add(){}, remove(){}, toggle(){} }; this.events = {}; }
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
}
const ids = ['mCatalog','mWorkspace','mToast','mSubVersion','mHomeBtn','mBtnTheme','mBtnUpdate'];
for (const id of ids) elements.set(id, new Element(id));
const cards = ['merge','split','compress','pdf-to-word','media-youtube','media-tiktok'].map(tool => { const el = new Element(tool); el['data-tool'] = tool; return el; });
const el = id => elements.get(id);
let saved = null, networkCalls = 0, mediaArgs = null, mediaCanceled = false, openedUri = null, sharedUri = null;
global.window = { PDFLib, JSZip, pdfjsLib, AndroidBridge: {
  getAppVersion: () => '2.0.9',
  saveBase64File: (filename, mime, base64) => { saved = { filename, mime, bytes: Buffer.from(base64, 'base64') }; return JSON.stringify({ ok: true, uri: 'content://downloads/test/' + filename, mime, name: filename, location: 'Descargas/DocuMorphPro/' + filename }); },
  downloadMedia: (...args) => { mediaArgs = args; },
  cancelMediaDownload: () => { mediaCanceled = true; return true; },
  openContentUri: (uri, mime) => { openedUri = { uri, mime }; return true; },
  shareContentUri: (uri, mime, title) => { sharedUri = { uri, mime, title }; return true; }
} };
global.document = { getElementById: el, querySelectorAll: () => [], documentElement: new Element('root') };
global.fetch = async () => { networkCalls++; throw Error('Network disabled in offline test'); };
vm.runInThisContext(fs.readFileSync(path.join(root, 'app.js'), 'utf8'));
pdfjsLib.GlobalWorkerOptions.workerSrc = path.join(root, 'vendor/pdf.worker.min.js');
function open(tool) { saved = null; cards.find(c => c['data-tool'] === tool).events.click(); }
async function input(...files) { el('mFileIn').files = files; await el('mFileIn').onchange(); }
async function run() { await el('mRunBtn').onclick(); }
function save() { el('mResSaveBtn').events.click(); assert.ok(saved, el('mToast').textContent); return saved; }
async function fixture(name, pages, text = true) {
  const doc = await PDFLib.PDFDocument.create();
  for(let i=0;i<pages;i++) { const page = doc.addPage([300+i*10,400]); if(text) page.drawText(`Documento ${name} pagina ${i+1} & prueba`, {size:10}); }
  const bytes = await doc.save();
  return { name: name+'.pdf', size: bytes.length, arrayBuffer: async () => bytes.slice().buffer };
}
(async () => {
  const a = await fixture('uno', 2), b = await fixture('dos', 1);
  assert.equal(networkCalls, 0); console.log('PASS startup without network');
  open('merge'); await input(a,b); await run();
  let doc = await PDFLib.PDFDocument.load(save().bytes);
  assert.equal(doc.getPageCount(),3); assert.equal(doc.getPage(1).getWidth(),310); console.log('PASS merge preserves page order and sizes');
  open('split'); await input(a); el('mMode').value='extract'; el('mRange').value='2'; await run();
  doc=await PDFLib.PDFDocument.load(save().bytes); assert.equal(doc.getPageCount(),1); assert.equal(doc.getPage(0).getWidth(),310); console.log('PASS extract selected page');
  open('split'); await input(a); el('mMode').value='each'; await run();
  const zip=await JSZip.loadAsync(save().bytes); assert.equal(Object.keys(zip.files).length,2);
  for(const name of Object.keys(zip.files)) assert.equal((await PDFLib.PDFDocument.load(await zip.file(name).async('uint8array'))).getPageCount(),1);
  console.log('PASS split ZIP contains valid single-page PDFs');
  open('split'); await input(a); el('mRange').value='0-9'; await run(); assert.match(el('mToast').textContent,/entre 1 y 2/); console.log('PASS invalid page range rejected');
  open('compress'); await input(a); el('mLevel').value='lossless'; await run();
  doc=await PDFLib.PDFDocument.load(save().bytes); assert.equal(doc.getPageCount(),2); assert.ok(saved.bytes.length<=a.size); console.log('PASS lossless compression preserves valid PDF');
  // Simulate PDF.js transferring its input buffer to a worker (detaching it).
  const realPdfjs = window.pdfjsLib;
  window.pdfjsLib = { getDocument({data}) { structuredClone(data, {transfer:[data.buffer]}); return {promise:Promise.resolve({numPages:0})}; } };
  open('compress'); await input(a); el('mLevel').value='medium'; await run();
  assert.ok(save().bytes.length > 0); assert.ok(!/NaN|Infinity/.test(el('mRes').innerHTML));
  window.pdfjsLib = realPdfjs;
  console.log('PASS compression retains original buffer after worker transfer (simulated worker)');
  open('pdf-to-word'); await input(a); el('mWordMode').value='text'; await run();
  const word=await JSZip.loadAsync(save().bytes); const xml=await word.file('word/document.xml').async('string');
  assert.match(xml,/Documento uno pagina 1 &amp; prueba/); assert.match(xml,/w:type="page"/); console.log('PASS PDF text to DOCX with escaped text and page break');
  open('pdf-to-word'); await input(await fixture('escaneado',1,false)); el('mWordMode').value='text'; await run(); assert.match(el('mToast').textContent,/no tiene texto digital/); console.log('PASS scanned PDF explains visual mode instead of producing empty Word');
  open('media-youtube'); el('mMediaUrl').value='https://www.youtube.com/watch?v=example'; el('mMediaFmt').value='mp4'; el('mMediaQual').value='720'; el('mMediaGoBtn').onclick();
  assert.equal(mediaArgs[1],'https://www.youtube.com/watch?v=example'); assert.equal(mediaArgs[3],720);
  window.__androidBridgeResolve(mediaArgs[0],JSON.stringify({progress:-1,stage:'Analizando enlace...'})); assert.equal(el('mMediaStatus').textContent,'Analizando enlace...');
  window.__androidBridgeResolve(mediaArgs[0],JSON.stringify({progress:42,stage:'Descargando'})); assert.match(el('mMediaStatus').textContent,/42%/);
  window.__androidBridgeResolve(mediaArgs[0],JSON.stringify({ok:true,location:'Descargas/DocuMorphPro/test.mp4',uri:'content://downloads/test/test.mp4',name:'test.mp4',mime:'video/mp4'})); assert.equal(el('mMediaGoBtn').disabled,false);
  el('mMediaOpenBtn').events.click(); assert.equal(openedUri.uri,'content://downloads/test/test.mp4');
  el('mMediaShareBtn').events.click(); assert.equal(sharedUri.uri,'content://downloads/test/test.mp4');
  console.log('PASS media uses native engine and supports open/share results');
  open('media-tiktok'); el('mMediaUrl').value='Mira este clip https://vm.tiktok.com/ZMexample/!'; el('mMediaFmt').value='mp3'; el('mMediaFmt').events.change();
  assert.equal(el('mMediaQualWrap').style.display,'none');
  el('mMediaGoBtn').onclick();
  assert.equal(mediaArgs[1],'https://vm.tiktok.com/ZMexample/'); assert.equal(mediaArgs[2],'mp3');
  el('mMediaCancelBtn').onclick(); assert.equal(mediaCanceled,true);
  window.__androidBridgeResolve(mediaArgs[0],JSON.stringify({ok:false,error:'Descarga cancelada.'})); assert.equal(el('mMediaGoBtn').disabled,false); console.log('PASS tiktok share URL extraction, mp3 quality toggle, and cancel');
  assert.equal(networkCalls,0); console.log('PASS all document operations without network');
})().catch(e=>{console.error(e);process.exitCode=1});

