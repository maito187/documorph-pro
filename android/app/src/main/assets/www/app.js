/* ============================================================
   DocuMorph Pro Mobile (Android Offline + LAN Bridge) v2.0.2
   ============================================================ */
(() => {
    const REPO = 'maito187/documorph-pro';
    const APP_VERSION = (window.AndroidBridge && window.AndroidBridge.getAppVersion()) || '2.0.2';
    const subVerEl = document.getElementById('mSubVersion');
    if (subVerEl) subVerEl.textContent = `Offline Android · v${APP_VERSION}`;

    if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    }

    const catalogEl = document.getElementById('mCatalog');
    const workspaceEl = document.getElementById('mWorkspace');
    const toastEl = document.getElementById('mToast');
    let toastTimer = null;
    let currentTool = null;
    let lastResult = null;

    function showToast(msg) {
        toastEl.textContent = msg;
        toastEl.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
    }

    function formatBytes(n) {
        if (!n) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB'];
        const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
        return `${(n / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
    }

    function escapeHtml(s) {
        return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function bytesToBase64(uint8) {
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < uint8.length; i += chunk) {
            binary += String.fromCharCode.apply(null, uint8.subarray(i, i + chunk));
        }
        return btoa(binary);
    }

    function saveOrDownload(result, share = false) {
        if (!result) return;
        const b64 = bytesToBase64(result.bytes);
        if (window.AndroidBridge) {
            const raw = share
                ? window.AndroidBridge.shareBase64File(result.filename, result.mime, b64)
                : window.AndroidBridge.saveBase64File(result.filename, result.mime, b64);
            try {
                const parsed = JSON.parse(raw);
                if (!parsed.ok) showToast(parsed.error || 'No se pudo completar');
            } catch { /* ok */ }
            return;
        }
        const blob = new Blob([result.bytes], { type: result.mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = result.filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function parsePageRange(rangeStr, totalPages) {
        const clean = (rangeStr || '').trim();
        if (!clean) return Array.from({ length: totalPages }, (_, i) => i);
        const set = new Set();
        for (const part of clean.split(',')) {
            const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
            if (!m) throw new Error('Rango inválido. Ejemplo: 1-3, 5');
            const start = Number(m[1]);
            const end = Number(m[2] || m[1]);
            if (start < 1 || end < start || end > totalPages) {
                throw new Error(`Usa páginas entre 1 y ${totalPages}.`);
            }
            for (let p = start - 1; p < end; p++) set.add(p);
        }
        return Array.from(set).sort((a, b) => a - b);
    }

    function renderResultCard(targetId, summary) {
        const box = document.getElementById(targetId);
        if (!box || !lastResult) return;
        box.innerHTML = `
            <div class="m-result-box">
                <strong>${escapeHtml(lastResult.filename)}</strong>
                <small>${escapeHtml(summary)} · ${formatBytes(lastResult.bytes.length)}</small>
                <div class="m-result-actions">
                    <button type="button" class="save" id="mResSaveBtn">Guardar en Descargas</button>
                    <button type="button" id="mResShareBtn">Compartir</button>
                </div>
            </div>
        `;
        document.getElementById('mResSaveBtn')?.addEventListener('click', () => saveOrDownload(lastResult, false));
        document.getElementById('mResShareBtn')?.addEventListener('click', () => saveOrDownload(lastResult, true));
    }

    function goHome() {
        currentTool = null;
        lastResult = null;
        workspaceEl.style.display = 'none';
        workspaceEl.innerHTML = '';
        catalogEl.style.display = 'block';
        refreshLanStatusBar();
    }

    window.handleAndroidBack = () => {
        if (currentTool) {
            goHome();
            return true;
        }
        return false;
    };

    document.getElementById('mHomeBtn')?.addEventListener('click', goHome);
    document.getElementById('mBtnTheme')?.addEventListener('click', () => {
        const root = document.documentElement;
        root.setAttribute('data-theme', root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    });

    function refreshLanStatusBar() {
        const el = document.getElementById('mLanBarStatus');
        const saved = localStorage.getItem('documorph_lan_url');
        if (el) {
            el.textContent = saved
                ? `Servidor configurado: ${saved}`
                : 'Conecta el teléfono a tu PC para descargar videos/MP3 o abrir el panel web completo.';
        }
    }
    refreshLanStatusBar();

    // Filtros de categoría
    document.querySelectorAll('#mFilters .m-filter-pill').forEach(pill => {
        pill.addEventListener('click', () => {
            document.querySelectorAll('#mFilters .m-filter-pill').forEach(p => p.classList.remove('active'));
            pill.classList.add('active');
            const filter = pill.getAttribute('data-filter');
            document.querySelectorAll('#mToolsGrid .m-card').forEach(card => {
                if (filter === 'all') {
                    card.style.display = '';
                } else {
                    const cats = (card.getAttribute('data-cat') || '').split(' ');
                    card.style.display = cats.includes(filter) ? '' : 'none';
                }
            });
        });
    });

    // Actualizaciones automáticas
    function isNewerSemver(latest, current) {
        const pa = String(latest || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        const pb = String(current || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        for (let i = 0; i < 3; i++) {
            const diff = (pa[i] || 0) - (pb[i] || 0);
            if (diff !== 0) return diff > 0;
        }
        return false;
    }

    async function checkAndroidUpdates(silent = true) {
        const banner = document.getElementById('mUpdateBanner');
        const updateBtn = document.getElementById('mBtnUpdate');
        try {
            if (!silent) showToast('Comprobando última versión en GitHub...');
            const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { cache: 'no-store' });
            if (!res.ok) throw new Error();
            const rel = await res.json();
            const tag = String(rel.tag_name || '').replace(/^v/i, '');
            const newer = Boolean(tag && isNewerSemver(tag, APP_VERSION));
            if (updateBtn) updateBtn.classList.toggle('has-update', newer);

            if (newer && banner) {
                const apkAsset = (rel.assets || []).find(a => /\.apk$/i.test(a.name || ''));
                const preview = String(rel.body || '')
                    .split('\n')
                    .map(s => s.replace(/^#+\s*/, '').trim())
                    .filter(Boolean)
                    .slice(0, 2)
                    .join(' · ') || 'Nuevas mejoras disponibles.';
                banner.innerHTML = `
                    <span class="m-update-badge">Nueva actualización · v${escapeHtml(tag)}</span>
                    <h3>DocuMorph Pro v${escapeHtml(tag)} disponible</h3>
                    <p>Instalada: v${escapeHtml(APP_VERSION)}. ${escapeHtml(preview)}</p>
                    <div class="m-update-btns">
                        <button type="button" class="primary" id="mInstallApkBtn">Actualizar APK ahora</button>
                        <button type="button" id="mDismissUpdBtn">Luego</button>
                    </div>
                `;
                banner.style.display = 'block';
                document.getElementById('mInstallApkBtn').onclick = () => {
                    if (apkAsset && window.AndroidBridge && window.AndroidBridge.downloadAndInstallApk) {
                        window.AndroidBridge.downloadAndInstallApk(apkAsset.browser_download_url, apkAsset.digest || '');
                    } else {
                        const url = (apkAsset && apkAsset.browser_download_url) || rel.html_url || `https://github.com/${REPO}/releases`;
                        if (window.AndroidBridge) window.AndroidBridge.openExternalUrl(url);
                        else window.open(url, '_blank');
                    }
                };
                document.getElementById('mDismissUpdBtn').onclick = () => {
                    banner.style.display = 'none';
                };
            } else if (!silent) {
                showToast(`Estás usando la última versión (v${APP_VERSION}).`);
            }
        } catch {
            if (!silent) showToast(`Versión instalada: v${APP_VERSION}`);
        }
    }

    document.getElementById('mBtnUpdate')?.addEventListener('click', () => checkAndroidUpdates(false));
    checkAndroidUpdates(true);
    setInterval(() => checkAndroidUpdates(true), 30 * 60 * 1000);

    catalogEl.querySelectorAll('[data-tool]').forEach(btn => {
        btn.addEventListener('click', () => openTool(btn.getAttribute('data-tool')));
    });

    function openTool(tool) {
        currentTool = tool;
        lastResult = null;
        catalogEl.style.display = 'none';
        workspaceEl.style.display = 'block';
        const header = `<button type="button" class="m-back-btn" id="mBackBtn">← Todas las herramientas</button>`;

        if (tool === 'merge') return renderMerge(header);
        if (tool === 'split') return renderSplit(header);
        if (tool === 'edit-pdf') return renderEditPdf(header);
        if (tool === 'compress') return renderCompress(header);
        if (tool === 'images-to-pdf') return renderImagesToPdf(header);
        if (tool === 'pdf-to-images') return renderPdfToImages(header);
        if (tool === 'pdf-to-word') return renderPdfToWord(header);
        if (tool === 'image-ico') return renderImageIco(header);
        if (tool === 'image-format') return renderImageFormat(header);
        if (tool === 'remove-bg') return renderRemoveBg(header);
        if (tool.startsWith('media-')) return renderMedia(header, tool.replace('media-', ''));
        if (tool === 'lan-server') return renderLanServer(header);
    }

    function bindBack() {
        document.getElementById('mBackBtn')?.addEventListener('click', goHome);
    }

    // 1. UNIR PDF
    function renderMerge(header) {
        let files = [];
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Unir PDF</h2>
                <p class="m-panel-desc">Selecciona de 2 a 20 documentos PDF y ordénalos antes de combinar.</p>
                <input type="file" id="mFileIn" accept=".pdf,application/pdf" multiple hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Seleccionar archivos PDF</button>
                <div class="m-list" id="mList"></div>
                <div class="m-field">
                    <label for="mOutName">Nombre del archivo</label>
                    <input id="mOutName" value="documentos_unidos.pdf">
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Unir archivos PDF</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = () => { files.push(...Array.from(fileIn.files || [])); fileIn.value = ''; draw(); };
        function draw() {
            const list = document.getElementById('mList');
            list.innerHTML = files.map((f, i) => `
                <div class="m-list-item">
                    <span>${i + 1}. ${escapeHtml(f.name)}</span>
                    <div class="m-mini-btns">
                        <button type="button" data-up="${i}">↑</button>
                        <button type="button" data-dn="${i}">↓</button>
                        <button type="button" data-rm="${i}">✕</button>
                    </div>
                </div>`).join('');
            list.querySelectorAll('[data-up]').forEach(b => b.onclick = () => {
                const i = Number(b.dataset.up); if (i > 0) { [files[i - 1], files[i]] = [files[i], files[i - 1]]; draw(); }
            });
            list.querySelectorAll('[data-dn]').forEach(b => b.onclick = () => {
                const i = Number(b.dataset.dn); if (i < files.length - 1) { [files[i + 1], files[i]] = [files[i], files[i + 1]]; draw(); }
            });
            list.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { files.splice(Number(b.dataset.rm), 1); draw(); });
        }
        document.getElementById('mRunBtn').onclick = async () => {
            if (files.length < 2) return showToast('Selecciona al menos 2 PDF.');
            const btn = document.getElementById('mRunBtn');
            btn.disabled = true; btn.textContent = 'Uniendo PDF...';
            try {
                const merged = await window.PDFLib.PDFDocument.create();
                for (const f of files) {
                    const doc = await window.PDFLib.PDFDocument.load(await f.arrayBuffer());
                    const copied = await merged.copyPages(doc, doc.getPageIndices());
                    copied.forEach(p => merged.addPage(p));
                }
                const bytes = await merged.save();
                let name = (document.getElementById('mOutName').value || 'unido.pdf').trim();
                if (!name.toLowerCase().endsWith('.pdf')) name += '.pdf';
                lastResult = { filename: name, mime: 'application/pdf', bytes };
                renderResultCard('mRes', `${merged.getPageCount()} páginas combinadas`);
                showToast('¡PDF unido correctamente!');
            } catch (e) { showToast(e.message || 'Error al unir los PDF'); }
            finally { btn.disabled = false; btn.textContent = 'Unir archivos PDF'; }
        };
    }

    // 2. DIVIDIR PDF
    function renderSplit(header) {
        let pdfFile = null;
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Dividir PDF</h2>
                <p class="m-panel-desc">Extrae páginas elegidas a un nuevo PDF o separa todas en un ZIP.</p>
                <input type="file" id="mFileIn" accept=".pdf,application/pdf" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Seleccionar PDF</button>
                <div id="mPickedName" class="m-panel-desc"></div>
                <div class="m-field">
                    <label for="mMode">Modo</label>
                    <select id="mMode">
                        <option value="extract">Extraer rango a un nuevo PDF</option>
                        <option value="each">Cada página en un PDF (.ZIP)</option>
                    </select>
                </div>
                <div class="m-field">
                    <label for="mRange">Páginas (ej. 1-3, 5 o vacío = todas)</label>
                    <input id="mRange" placeholder="Todas las páginas">
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Dividir PDF</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = () => {
            pdfFile = fileIn.files?.[0] || null;
            document.getElementById('mPickedName').textContent = pdfFile ? `Archivo: ${pdfFile.name}` : '';
        };
        document.getElementById('mRunBtn').onclick = async () => {
            if (!pdfFile) return showToast('Selecciona un PDF primero.');
            const btn = document.getElementById('mRunBtn');
            btn.disabled = true; btn.textContent = 'Procesando...';
            try {
                const src = await window.PDFLib.PDFDocument.load(await pdfFile.arrayBuffer());
                const indices = parsePageRange(document.getElementById('mRange').value, src.getPageCount());
                const mode = document.getElementById('mMode').value;
                const stem = pdfFile.name.replace(/\.pdf$/i, '');
                if (mode === 'extract' || indices.length === 1) {
                    const out = await window.PDFLib.PDFDocument.create();
                    const copied = await out.copyPages(src, indices);
                    copied.forEach(p => out.addPage(p));
                    lastResult = { filename: `${stem}_dividido.pdf`, mime: 'application/pdf', bytes: await out.save() };
                    renderResultCard('mRes', `${indices.length} páginas extraídas`);
                } else {
                    const zip = new window.JSZip();
                    for (const idx of indices) {
                        const single = await window.PDFLib.PDFDocument.create();
                        const [p] = await single.copyPages(src, [idx]);
                        single.addPage(p);
                        zip.file(`${stem}_pag_${idx + 1}.pdf`, await single.save());
                    }
                    lastResult = { filename: `${stem}_paginas.zip`, mime: 'application/zip', bytes: await zip.generateAsync({ type: 'uint8array' }) };
                    renderResultCard('mRes', `${indices.length} archivos PDF en ZIP`);
                }
                showToast('¡PDF dividido con éxito!');
            } catch (e) { showToast(e.message || 'No se pudo dividir el PDF'); }
            finally { btn.disabled = false; btn.textContent = 'Dividir PDF'; }
        };
    }

    // 3. EDITAR PDF (TÁCTIL OFFLINE)
    function renderEditPdf(header) {
        let rawBytes = null, pdfJsDoc = null, fileName = 'documento';
        let pageIdx = 0, totalPages = 0, editMode = 'draw', strokeColor = '#dc2626';
        const pageEdits = {}; // pageIdx -> { rotation: 0, deleted: false, items: [] }

        const getEdits = (idx) => {
            if (!pageEdits[idx]) pageEdits[idx] = { rotation: 0, deleted: false, items: [] };
            return pageEdits[idx];
        };

        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Editar PDF</h2>
                <p class="m-panel-desc">Dibuja o firma con el dedo, resalta, añade texto, gira o elimina páginas.</p>
                <input type="file" id="mFileIn" accept=".pdf,application/pdf" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Seleccionar PDF para editar</button>

                <div id="mEditorArea" style="display:none;">
                    <div class="m-page-bar">
                        <button type="button" class="m-tool-chip" id="mPrevPg">◀</button>
                        <span id="mPgLabel">Pág. 1 / 1</span>
                        <button type="button" class="m-tool-chip" id="mNextPg">▶</button>
                    </div>
                    <div class="m-editor-toolbar">
                        <button type="button" class="m-tool-chip active" data-em="draw">✎ Lápiz / Firma</button>
                        <button type="button" class="m-tool-chip" data-em="highlight">🖍 Resaltar</button>
                        <button type="button" class="m-tool-chip" data-em="text">T Texto</button>
                        <button type="button" class="m-tool-chip" id="mRotPg">↻ Girar 90°</button>
                        <button type="button" class="m-tool-chip" id="mDelPg">🗑 Borrar pág.</button>
                        <button type="button" class="m-tool-chip" id="mUndoEdit">↶ Deshacer</button>
                    </div>
                    <div class="m-field" style="display:flex;gap:10px;align-items:center;">
                        <label for="mEditColor" style="margin:0;">Color:</label>
                        <input id="mEditColor" type="color" value="#dc2626" style="width:48px;height:36px;padding:2px;">
                    </div>
                    <div class="m-editor-stage" id="mStage">
                        <canvas id="mEditPdfCanvas"></canvas>
                        <canvas id="mEditOverlayCanvas"></canvas>
                    </div>
                    <button type="button" class="m-primary-btn" id="mSaveEditBtn">Guardar PDF editado</button>
                </div>
                <div id="mRes"></div>
            </div>`;
        bindBack();

        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        document.getElementById('mEditColor').onchange = (e) => { strokeColor = e.target.value; };

        document.querySelectorAll('[data-em]').forEach(btn => {
            btn.onclick = () => {
                document.querySelectorAll('[data-em]').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                editMode = btn.getAttribute('data-em');
            };
        });

        fileIn.onchange = async () => {
            const f = fileIn.files?.[0];
            if (!f) return;
            fileName = f.name.replace(/\.pdf$/i, '');
            rawBytes = new Uint8Array(await f.arrayBuffer());
            pdfJsDoc = await window.pdfjsLib.getDocument({ data: rawBytes.slice() }).promise;
            totalPages = pdfJsDoc.numPages;
            pageIdx = 0;
            Object.keys(pageEdits).forEach(k => delete pageEdits[k]);
            document.getElementById('mEditorArea').style.display = 'block';
            await renderCurrentEditPage();
        };

        async function renderCurrentEditPage() {
            if (!pdfJsDoc) return;
            const ed = getEdits(pageIdx);
            document.getElementById('mPgLabel').textContent = `Pág. ${pageIdx + 1} / ${totalPages}${ed.deleted ? ' (eliminada)' : ''}`;
            const page = await pdfJsDoc.getPage(pageIdx + 1);
            const vp = page.getViewport({ scale: 1.4, rotation: (page.rotate + ed.rotation) % 360 });
            const pdfCanvas = document.getElementById('mEditPdfCanvas');
            const ovCanvas = document.getElementById('mEditOverlayCanvas');
            pdfCanvas.width = ovCanvas.width = Math.max(1, Math.round(vp.width));
            pdfCanvas.height = ovCanvas.height = Math.max(1, Math.round(vp.height));
            await page.render({ canvasContext: pdfCanvas.getContext('2d'), viewport: vp }).promise;
            redrawOverlay(ovCanvas, ed.items);
        }

        function redrawOverlay(canvas, items) {
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            for (const item of items) {
                if (item.type === 'stroke') {
                    ctx.save();
                    ctx.strokeStyle = item.color;
                    ctx.lineWidth = item.width * canvas.width;
                    ctx.lineCap = 'round';
                    ctx.lineJoin = 'round';
                    ctx.globalAlpha = item.alpha;
                    ctx.beginPath();
                    item.pts.forEach((pt, idx) => {
                        const x = pt[0] * canvas.width, y = pt[1] * canvas.height;
                        if (idx === 0) ctx.moveTo(x, y);
                        else ctx.lineTo(x, y);
                    });
                    ctx.stroke();
                    ctx.restore();
                } else if (item.type === 'text') {
                    ctx.save();
                    ctx.fillStyle = item.color;
                    const px = Math.max(14, Math.round(0.03 * canvas.height));
                    ctx.font = `bold ${px}px sans-serif`;
                    ctx.fillText(item.text, item.x * canvas.width, item.y * canvas.height);
                    ctx.restore();
                }
            }
        }

        const ovCanvas = document.getElementById('mEditOverlayCanvas');
        let activeStroke = null;
        const relPos = (ev) => {
            const r = ovCanvas.getBoundingClientRect();
            const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
            const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
            return [Math.max(0, Math.min(1, (clientX - r.left) / r.width)), Math.max(0, Math.min(1, (clientY - r.top) / r.height))];
        };

        const startInput = (ev) => {
            if (!pdfJsDoc) return;
            ev.preventDefault();
            const [nx, ny] = relPos(ev);
            const ed = getEdits(pageIdx);
            if (editMode === 'text') {
                const txt = window.prompt('Escribe el texto a insertar:');
                if (txt && txt.trim()) {
                    ed.items.push({ type: 'text', x: nx, y: ny, text: txt.trim(), color: strokeColor });
                    redrawOverlay(ovCanvas, ed.items);
                }
                return;
            }
            activeStroke = {
                type: 'stroke',
                color: editMode === 'highlight' ? '#facc15' : strokeColor,
                width: editMode === 'highlight' ? 0.028 : 0.005,
                alpha: editMode === 'highlight' ? 0.38 : 1.0,
                pts: [[nx, ny]],
            };
            ed.items.push(activeStroke);
            redrawOverlay(ovCanvas, ed.items);
        };

        const moveInput = (ev) => {
            if (!activeStroke) return;
            ev.preventDefault();
            activeStroke.pts.push(relPos(ev));
            redrawOverlay(ovCanvas, getEdits(pageIdx).items);
        };

        const endInput = () => { activeStroke = null; };
        ovCanvas.addEventListener('pointerdown', startInput);
        ovCanvas.addEventListener('pointermove', moveInput);
        window.addEventListener('pointerup', endInput);

        document.getElementById('mPrevPg').onclick = async () => { if (pageIdx > 0) { pageIdx--; await renderCurrentEditPage(); } };
        document.getElementById('mNextPg').onclick = async () => { if (pageIdx < totalPages - 1) { pageIdx++; await renderCurrentEditPage(); } };
        document.getElementById('mRotPg').onclick = async () => {
            const ed = getEdits(pageIdx); ed.rotation = (ed.rotation + 90) % 360; await renderCurrentEditPage();
        };
        document.getElementById('mDelPg').onclick = async () => {
            const ed = getEdits(pageIdx); ed.deleted = !ed.deleted; await renderCurrentEditPage();
        };
        document.getElementById('mUndoEdit').onclick = () => {
            const ed = getEdits(pageIdx); ed.items.pop(); redrawOverlay(ovCanvas, ed.items);
        };

        document.getElementById('mSaveEditBtn').onclick = async () => {
            if (!rawBytes) return;
            const btn = document.getElementById('mSaveEditBtn');
            btn.disabled = true; btn.textContent = 'Guardando PDF...';
            try {
                const src = await window.PDFLib.PDFDocument.load(rawBytes);
                const out = await window.PDFLib.PDFDocument.create();
                const keepIndices = [];
                for (let i = 0; i < src.getPageCount(); i++) {
                    if (!getEdits(i).deleted) keepIndices.push(i);
                }
                if (!keepIndices.length) throw new Error('No puedes eliminar todas las páginas.');

                const copied = await out.copyPages(src, keepIndices);
                for (let k = 0; k < keepIndices.length; k++) {
                    const origIdx = keepIndices[k];
                    const page = out.addPage(copied[k]);
                    const ed = getEdits(origIdx);
                    if (ed.rotation) {
                        page.setRotation(window.PDFLib.degrees((page.getRotation().angle + ed.rotation) % 360));
                    }
                    if (ed.items.length) {
                        const { width, height } = page.getSize();
                        const c = document.createElement('canvas');
                        c.width = Math.max(400, Math.round(width * 2));
                        c.height = Math.max(400, Math.round(height * 2));
                        redrawOverlay(c, ed.items);
                        const pngUrl = c.toDataURL('image/png');
                        const pngBytes = Uint8Array.from(atob(pngUrl.split(',')[1]), ch => ch.charCodeAt(0));
                        const img = await out.embedPng(pngBytes);
                        page.drawImage(img, { x: 0, y: 0, width, height });
                    }
                }
                lastResult = { filename: `${fileName}_editado.pdf`, mime: 'application/pdf', bytes: await out.save() };
                renderResultCard('mRes', `${keepIndices.length} páginas guardadas`);
                showToast('¡PDF editado guardado!');
            } catch (e) { showToast(e.message || 'Error al guardar PDF'); }
            finally { btn.disabled = false; btn.textContent = 'Guardar PDF editado'; }
        };
    }

    // 4. COMPRIMIR PDF
    function renderCompress(header) {
        let pdfFile = null;
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Comprimir PDF</h2>
                <p class="m-panel-desc">Reduce el tamaño del PDF en el teléfono para compartirlo fácilmente.</p>
                <input type="file" id="mFileIn" accept=".pdf,application/pdf" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Seleccionar PDF</button>
                <div id="mPickedName" class="m-panel-desc"></div>
                <div class="m-field">
                    <label for="mLevel">Nivel de compresión</label>
                    <select id="mLevel">
                        <option value="lossless">Suave (conserva texto seleccionable)</option>
                        <option value="medium" selected>Equilibrada (optimiza a 130 DPI)</option>
                        <option value="high">Máxima (ligera para WhatsApp, 96 DPI)</option>
                    </select>
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Comprimir PDF</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = () => {
            pdfFile = fileIn.files?.[0] || null;
            document.getElementById('mPickedName').textContent = pdfFile ? `Archivo: ${pdfFile.name} (${formatBytes(pdfFile.size)})` : '';
        };
        document.getElementById('mRunBtn').onclick = async () => {
            if (!pdfFile) return showToast('Selecciona un PDF primero.');
            const btn = document.getElementById('mRunBtn');
            btn.disabled = true; btn.textContent = 'Comprimiendo...';
            try {
                const rawBytes = new Uint8Array(await pdfFile.arrayBuffer());
                const level = document.getElementById('mLevel').value;
                const stem = pdfFile.name.replace(/\.pdf$/i, '');
                let outBytes;
                if (level === 'lossless') {
                    const doc = await window.PDFLib.PDFDocument.load(rawBytes);
                    outBytes = await doc.save({ useObjectStreams: true });
                } else {
                    const dpi = level === 'high' ? 96 : 130;
                    const q = level === 'high' ? 0.58 : 0.76;
                    const pdf = await window.pdfjsLib.getDocument({ data: rawBytes }).promise;
                    const outDoc = await window.PDFLib.PDFDocument.create();
                    for (let p = 1; p <= pdf.numPages; p++) {
                        const page = await pdf.getPage(p);
                        const vp = page.getViewport({ scale: dpi / 72 });
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.max(1, Math.round(vp.width));
                        canvas.height = Math.max(1, Math.round(vp.height));
                        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
                        const jpgDataUrl = canvas.toDataURL('image/jpeg', q);
                        const jpgBytes = Uint8Array.from(atob(jpgDataUrl.split(',')[1]), c => c.charCodeAt(0));
                        const img = await outDoc.embedJpg(jpgBytes);
                        const origVp = page.getViewport({ scale: 1 });
                        const outPage = outDoc.addPage([origVp.width, origVp.height]);
                        outPage.drawImage(img, { x: 0, y: 0, width: origVp.width, height: origVp.height });
                    }
                    outBytes = await outDoc.save({ useObjectStreams: true });
                }
                if (outBytes.length > rawBytes.length) outBytes = rawBytes;
                const savedPct = Math.max(0, Math.round((1 - outBytes.length / rawBytes.length) * 100));
                lastResult = { filename: `${stem}_comprimido.pdf`, mime: 'application/pdf', bytes: outBytes };
                renderResultCard('mRes', `Ahorro del ${savedPct}% (original ${formatBytes(rawBytes.length)})`);
                showToast('¡PDF comprimido!');
            } catch (e) { showToast(e.message || 'Error al comprimir'); }
            finally { btn.disabled = false; btn.textContent = 'Comprimir PDF'; }
        };
    }

    // 5. IMÁGENES A PDF
    function renderImagesToPdf(header) {
        let images = [];
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Imágenes a PDF</h2>
                <p class="m-panel-desc">Combina fotos JPG, PNG o WebP de tu teléfono en un PDF ordenado.</p>
                <input type="file" id="mFileIn" accept="image/*" multiple hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Elegir imágenes</button>
                <div class="m-list" id="mList"></div>
                <div class="m-field">
                    <label for="mPageSize">Tamaño de página</label>
                    <select id="mPageSize">
                        <option value="a4" selected>A4</option>
                        <option value="letter">Carta</option>
                        <option value="auto">Adaptado a cada foto</option>
                    </select>
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Crear PDF</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = () => { images.push(...Array.from(fileIn.files || [])); fileIn.value = ''; draw(); };
        function draw() {
            const list = document.getElementById('mList');
            list.innerHTML = images.map((f, i) => `
                <div class="m-list-item">
                    <span>${i + 1}. ${escapeHtml(f.name)}</span>
                    <div class="m-mini-btns">
                        <button type="button" data-up="${i}">↑</button>
                        <button type="button" data-dn="${i}">↓</button>
                        <button type="button" data-rm="${i}">✕</button>
                    </div>
                </div>`).join('');
            list.querySelectorAll('[data-up]').forEach(b => b.onclick = () => {
                const i = Number(b.dataset.up); if (i > 0) { [images[i - 1], images[i]] = [images[i], images[i - 1]]; draw(); }
            });
            list.querySelectorAll('[data-dn]').forEach(b => b.onclick = () => {
                const i = Number(b.dataset.dn); if (i < images.length - 1) { [images[i + 1], images[i]] = [images[i], images[i + 1]]; draw(); }
            });
            list.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { images.splice(Number(b.dataset.rm), 1); draw(); });
        }
        document.getElementById('mRunBtn').onclick = async () => {
            if (!images.length) return showToast('Selecciona al menos una imagen.');
            const btn = document.getElementById('mRunBtn');
            btn.disabled = true; btn.textContent = 'Creando PDF...';
            try {
                const pdf = await window.PDFLib.PDFDocument.create();
                const pageSize = document.getElementById('mPageSize').value;
                for (const file of images) {
                    const bmp = await createImageBitmap(file);
                    const canvas = document.createElement('canvas');
                    canvas.width = bmp.width; canvas.height = bmp.height;
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(bmp, 0, 0);
                    const jpgUrl = canvas.toDataURL('image/jpeg', 0.92);
                    const jpgBytes = Uint8Array.from(atob(jpgUrl.split(',')[1]), c => c.charCodeAt(0));
                    const embedded = await pdf.embedJpg(jpgBytes);
                    let pw, ph;
                    if (pageSize === 'auto') {
                        const s = Math.min(1, 842 / Math.max(bmp.width, bmp.height));
                        pw = bmp.width * s; ph = bmp.height * s;
                    } else if (pageSize === 'letter') {
                        [pw, ph] = bmp.width > bmp.height ? [792, 612] : [612, 792];
                    } else {
                        [pw, ph] = bmp.width > bmp.height ? [842, 595] : [595, 842];
                    }
                    const margin = pageSize === 'auto' ? 0 : 24;
                    const fit = Math.min((pw - 2 * margin) / bmp.width, (ph - 2 * margin) / bmp.height);
                    const dw = bmp.width * fit, dh = bmp.height * fit;
                    const page = pdf.addPage([pw, ph]);
                    page.drawImage(embedded, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
                }
                lastResult = { filename: 'imagenes_a_pdf.pdf', mime: 'application/pdf', bytes: await pdf.save() };
                renderResultCard('mRes', `${images.length} imágenes incluidas`);
                showToast('¡PDF creado!');
            } catch (e) { showToast(e.message || 'Error al crear el PDF'); }
            finally { btn.disabled = false; btn.textContent = 'Crear PDF'; }
        };
    }

    // 6. PDF A IMÁGENES
    function renderPdfToImages(header) {
        let pdfFile = null;
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>PDF a JPG / PNG</h2>
                <p class="m-panel-desc">Exporta las páginas de tu PDF como JPG o PNG.</p>
                <input type="file" id="mFileIn" accept=".pdf,application/pdf" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Seleccionar PDF</button>
                <div id="mPickedName" class="m-panel-desc"></div>
                <div class="m-field">
                    <label for="mImgFmt">Formato</label>
                    <select id="mImgFmt"><option value="jpg">JPG</option><option value="png">PNG</option></select>
                </div>
                <div class="m-field">
                    <label for="mDpi">Resolución</label>
                    <select id="mDpi"><option value="120">120 DPI</option><option value="150" selected>150 DPI</option><option value="200">200 DPI</option></select>
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Exportar páginas</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = () => {
            pdfFile = fileIn.files?.[0] || null;
            document.getElementById('mPickedName').textContent = pdfFile ? `Archivo: ${pdfFile.name}` : '';
        };
        document.getElementById('mRunBtn').onclick = async () => {
            if (!pdfFile) return showToast('Selecciona un PDF.');
            const btn = document.getElementById('mRunBtn');
            btn.disabled = true; btn.textContent = 'Renderizando...';
            try {
                const fmt = document.getElementById('mImgFmt').value;
                const dpi = Number(document.getElementById('mDpi').value);
                const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await pdfFile.arrayBuffer()) }).promise;
                const stem = pdfFile.name.replace(/\.pdf$/i, '');
                const mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
                const renderPage = async (p) => {
                    const page = await pdf.getPage(p);
                    const vp = page.getViewport({ scale: dpi / 72 });
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.max(1, Math.round(vp.width));
                    canvas.height = Math.max(1, Math.round(vp.height));
                    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
                    const dataUrl = canvas.toDataURL(mime, 0.92);
                    return Uint8Array.from(atob(dataUrl.split(',')[1]), c => c.charCodeAt(0));
                };
                if (pdf.numPages === 1) {
                    lastResult = { filename: `${stem}_pag_1.${fmt}`, mime, bytes: await renderPage(1) };
                    renderResultCard('mRes', `1 imagen ${fmt.toUpperCase()}`);
                } else {
                    const zip = new window.JSZip();
                    for (let p = 1; p <= pdf.numPages; p++) {
                        zip.file(`${stem}_pagina_${String(p).padStart(3, '0')}.${fmt}`, await renderPage(p));
                    }
                    lastResult = { filename: `${stem}_imagenes.zip`, mime: 'application/zip', bytes: await zip.generateAsync({ type: 'uint8array' }) };
                    renderResultCard('mRes', `${pdf.numPages} imágenes ${fmt.toUpperCase()} en ZIP`);
                }
                showToast('¡Imágenes exportadas!');
            } catch (e) { showToast(e.message || 'Error al exportar páginas'); }
            finally { btn.disabled = false; btn.textContent = 'Exportar páginas'; }
        };
    }

    // 7. PDF A WORD (.DOCX OFFLINE)
    function renderPdfToWord(header) {
        let pdfFile = null;
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>PDF a Word (.docx)</h2>
                <p class="m-panel-desc">Convierte texto digital o guarda cada página como imagen dentro de Word sin conexión.</p>
                <input type="file" id="mFileIn" accept=".pdf,application/pdf" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Seleccionar PDF</button>
                <div id="mPickedName" class="m-panel-desc"></div>
                <div class="m-field">
                    <label for="mWordMode">Modo de conversión</label>
                    <select id="mWordMode">
                        <option value="text" selected>Texto editable (extrae líneas por página)</option>
                        <option value="replica">Réplica visual (imágenes dentro de Word)</option>
                    </select>
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Convertir a Word (.docx)</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = () => {
            pdfFile = fileIn.files?.[0] || null;
            document.getElementById('mPickedName').textContent = pdfFile ? `Archivo: ${pdfFile.name}` : '';
        };
        document.getElementById('mRunBtn').onclick = async () => {
            if (!pdfFile) return showToast('Selecciona un PDF.');
            const btn = document.getElementById('mRunBtn');
            btn.disabled = true; btn.textContent = 'Generando .docx...';
            try {
                const mode = document.getElementById('mWordMode').value;
                const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await pdfFile.arrayBuffer()) }).promise;
                const stem = pdfFile.name.replace(/\.pdf$/i, '');
                const zip = new window.JSZip();
                const xmlEsc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                let bodyXml = '';
                const mediaRels = [];

                for (let p = 1; p <= pdf.numPages; p++) {
                    const page = await pdf.getPage(p);
                    if (mode === 'text') {
                        const tc = await page.getTextContent();
                        const lines = [];
                        let curY = null, curLine = [];
                        for (const item of tc.items) {
                            const y = Math.round(item.transform[5]);
                            if (curY !== null && Math.abs(y - curY) > 4) {
                                if (curLine.length) lines.push(curLine.join(' ').trim());
                                curLine = [];
                            }
                            curY = y;
                            if (item.str) curLine.push(item.str);
                        }
                        if (curLine.length) lines.push(curLine.join(' ').trim());
                        for (const line of lines.filter(Boolean)) {
                            bodyXml += `<w:p><w:r><w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r></w:p>`;
                        }
                        if (p < pdf.numPages) bodyXml += `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
                    } else {
                        const vp = page.getViewport({ scale: 150 / 72 });
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.max(1, Math.round(vp.width));
                        canvas.height = Math.max(1, Math.round(vp.height));
                        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
                        const jpgUrl = canvas.toDataURL('image/jpeg', 0.88);
                        const imgBytes = Uint8Array.from(atob(jpgUrl.split(',')[1]), c => c.charCodeAt(0));
                        const mediaName = `page_${p}.jpg`;
                        const rId = `rId${p}`;
                        zip.file(`word/media/${mediaName}`, imgBytes);
                        mediaRels.push({ rId, target: `media/${mediaName}` });
                        const emuW = 5486400;
                        const emuH = Math.round(emuW * (canvas.height / canvas.width));
                        bodyXml += `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="${emuW}" cy="${emuH}"/><wp:docPr id="${p}" name="${mediaName}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${p}" name="${mediaName}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emuW}" cy="${emuH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
                    }
                }
                zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
                zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
                zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${mediaRels.map(r => `<Relationship Id="${r.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${r.target}"/>`).join('')}</Relationships>`);
                zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${bodyXml || '<w:p/>'}<w:sectPr/></w:body></w:document>`);
                lastResult = { filename: `${stem}.docx`, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: await zip.generateAsync({ type: 'uint8array' }) };
                renderResultCard('mRes', `${pdf.numPages} páginas convertidas a Word`);
                showToast('¡Word (.docx) generado!');
            } catch (e) { showToast(e.message || 'Error al generar Word'); }
            finally { btn.disabled = false; btn.textContent = 'Convertir a Word (.docx)'; }
        };
    }

    // 8. IMAGEN A .ICO (MULTI-RESOLUCIÓN)
    function renderImageIco(header) {
        let imgBitmap = null, fileName = 'icono';
        const sizesList = [16, 24, 32, 48, 64, 128, 256];
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Imagen a .ICO</h2>
                <p class="m-panel-desc">Crea un archivo .ICO con los tamaños de Windows seleccionados.</p>
                <input type="file" id="mFileIn" accept="image/*" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Elegir imagen</button>
                <canvas id="mPreviewCanvas" class="m-canvas-preview" style="display:none;"></canvas>
                <div class="m-field">
                    <label>Tamaños incluidos:</label>
                    <div class="m-ico-checks">
                        ${sizesList.map(s => `<label class="m-ico-check"><input type="checkbox" class="mIcoSz" value="${s}" checked> ${s}px</label>`).join('')}
                    </div>
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Generar icono .ICO</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const fileIn = document.getElementById('mFileIn');
        const canvas = document.getElementById('mPreviewCanvas');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = async () => {
            const f = fileIn.files?.[0];
            if (!f) return;
            fileName = f.name.replace(/\.[^.]+$/, '');
            imgBitmap = await createImageBitmap(f);
            canvas.width = imgBitmap.width; canvas.height = imgBitmap.height;
            canvas.getContext('2d').drawImage(imgBitmap, 0, 0);
            canvas.style.display = 'block';
        };
        document.getElementById('mRunBtn').onclick = () => {
            if (!imgBitmap) return showToast('Elige una imagen primero.');
            const sizes = Array.from(document.querySelectorAll('.mIcoSz:checked')).map(c => Number(c.value));
            if (!sizes.length) return showToast('Marca al menos un tamaño.');

            const frames = sizes.map(sz => {
                const c = document.createElement('canvas');
                c.width = sz; c.height = sz;
                const ctx = c.getContext('2d');
                const scale = Math.min(sz / imgBitmap.width, sz / imgBitmap.height);
                const dw = imgBitmap.width * scale, dh = imgBitmap.height * scale;
                ctx.drawImage(imgBitmap, (sz - dw) / 2, (sz - dh) / 2, dw, dh);
                const pngUrl = c.toDataURL('image/png');
                const pngBytes = Uint8Array.from(atob(pngUrl.split(',')[1]), ch => ch.charCodeAt(0));
                return { sz, pngBytes };
            });

            const totalBytes = 6 + (16 * frames.length) + frames.reduce((a, b) => a + b.pngBytes.length, 0);
            const ico = new Uint8Array(totalBytes);
            const dv = new DataView(ico.buffer);
            dv.setUint16(0, 0, true); dv.setUint16(2, 1, true); dv.setUint16(4, frames.length, true);

            let dirOffset = 6;
            let dataOffset = 6 + (16 * frames.length);
            for (const fr of frames) {
                ico[dirOffset] = fr.sz >= 256 ? 0 : fr.sz;
                ico[dirOffset + 1] = fr.sz >= 256 ? 0 : fr.sz;
                ico[dirOffset + 2] = 0; ico[dirOffset + 3] = 0;
                dv.setUint16(dirOffset + 4, 1, true);
                dv.setUint16(dirOffset + 6, 32, true);
                dv.setUint32(dirOffset + 8, fr.pngBytes.length, true);
                dv.setUint32(dirOffset + 12, dataOffset, true);
                ico.set(fr.pngBytes, dataOffset);
                dirOffset += 16;
                dataOffset += fr.pngBytes.length;
            }
            lastResult = { filename: `${fileName}.ico`, mime: 'image/x-icon', bytes: ico };
            renderResultCard('mRes', `${sizes.length} tamaños (${sizes.join(', ')} px)`);
            showToast('¡Icono .ICO generado!');
        };
    }

    // 9. CONVERTIR FORMATO DE IMAGEN
    function encodeBmp24(canvas) {
        const w = canvas.width, h = canvas.height;
        const rgba = canvas.getContext('2d').getImageData(0, 0, w, h).data;
        const rowStride = Math.ceil((w * 3) / 4) * 4;
        const pixelBytes = rowStride * h;
        const bmp = new Uint8Array(54 + pixelBytes);
        const dv = new DataView(bmp.buffer);
        bmp[0] = 0x42; bmp[1] = 0x4D;
        dv.setUint32(2, 54 + pixelBytes, true);
        dv.setUint32(10, 54, true);
        dv.setUint32(14, 40, true);
        dv.setInt32(18, w, true);
        dv.setInt32(22, h, true);
        dv.setUint16(26, 1, true);
        dv.setUint16(28, 24, true);
        dv.setUint32(34, pixelBytes, true);
        for (let y = 0; y < h; y++) {
            const srcY = h - 1 - y;
            let dst = 54 + y * rowStride;
            for (let x = 0; x < w; x++) {
                const s = (srcY * w + x) * 4;
                bmp[dst++] = rgba[s + 2];
                bmp[dst++] = rgba[s + 1];
                bmp[dst++] = rgba[s];
            }
        }
        return bmp;
    }

    function renderImageFormat(header) {
        let imgBitmap = null, fileName = 'imagen';
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>JPG a PNG / WebP / BMP</h2>
                <p class="m-panel-desc">Convierte cualquier imagen manteniendo su resolución intacta.</p>
                <input type="file" id="mFileIn" accept="image/*" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Elegir imagen</button>
                <canvas id="mPreviewCanvas" class="m-canvas-preview" style="display:none;"></canvas>
                <div class="m-field">
                    <label for="mImgFmt">Formato de salida</label>
                    <select id="mImgFmt">
                        <option value="png">PNG (con transparencia)</option>
                        <option value="jpg">JPG (ligero)</option>
                        <option value="webp">WebP (moderno)</option>
                        <option value="bmp">BMP (mapa de bits)</option>
                    </select>
                </div>
                <div class="m-field">
                    <label for="mImgQual">Calidad JPG/WebP: <span id="mQualVal">92</span>%</label>
                    <input type="range" id="mImgQual" min="50" max="100" value="92">
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Convertir imagen</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const fileIn = document.getElementById('mFileIn');
        const canvas = document.getElementById('mPreviewCanvas');
        document.getElementById('mImgQual').oninput = (e) => { document.getElementById('mQualVal').textContent = e.target.value; };
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = async () => {
            const f = fileIn.files?.[0];
            if (!f) return;
            fileName = f.name.replace(/\.[^.]+$/, '');
            imgBitmap = await createImageBitmap(f);
            canvas.width = imgBitmap.width; canvas.height = imgBitmap.height;
            canvas.getContext('2d').drawImage(imgBitmap, 0, 0);
            canvas.style.display = 'block';
        };
        document.getElementById('mRunBtn').onclick = () => {
            if (!imgBitmap) return showToast('Elige una imagen primero.');
            const fmt = document.getElementById('mImgFmt').value;
            const q = Number(document.getElementById('mImgQual').value) / 100;
            const work = document.createElement('canvas');
            work.width = imgBitmap.width; work.height = imgBitmap.height;
            const ctx = work.getContext('2d');
            if (fmt === 'jpg' || fmt === 'bmp') {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, work.width, work.height);
            }
            ctx.drawImage(imgBitmap, 0, 0);
            if (fmt === 'bmp') {
                lastResult = { filename: `${fileName}.bmp`, mime: 'image/bmp', bytes: encodeBmp24(work) };
                renderResultCard('mRes', `BMP ${work.width}×${work.height}`);
                return showToast('¡Imagen BMP lista!');
            }
            const mime = fmt === 'jpg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png';
            const url = work.toDataURL(mime, q);
            const bytes = Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0));
            lastResult = { filename: `${fileName}.${fmt}`, mime, bytes };
            renderResultCard('mRes', `${fmt.toUpperCase()} ${work.width}×${work.height}`);
            showToast('¡Imagen convertida!');
        };
    }

    // 10. QUITAR FONDO (CON SELECTOR TÁCTIL DE COLOR)
    function renderRemoveBg(header) {
        let imgBitmap = null, fileName = 'recorte', pickedRgb = null;
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Quitar Fondo</h2>
                <p class="m-panel-desc">Toca cualquier zona de la imagen para elegir el color del fondo (o usa la esquina automática) y genera un PNG transparente.</p>
                <input type="file" id="mFileIn" accept="image/*" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Elegir imagen</button>
                <canvas id="mPreviewCanvas" class="m-canvas-preview" style="display:none;"></canvas>
                <div class="m-field" style="display:flex;align-items:center;gap:10px;">
                    <span style="font-size:0.82rem;color:var(--muted);">Color a eliminar:</span>
                    <span id="mColorSwatch" style="width:26px;height:26px;border-radius:6px;border:1px solid var(--border);background:#ffffff;display:inline-block;"></span>
                </div>
                <div class="m-field">
                    <label for="mTol">Tolerancia: <span id="mTolVal">30</span></label>
                    <input type="range" id="mTol" min="5" max="100" value="30">
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Quitar fondo y generar PNG</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const fileIn = document.getElementById('mFileIn');
        const canvas = document.getElementById('mPreviewCanvas');
        const swatch = document.getElementById('mColorSwatch');
        document.getElementById('mTol').oninput = (e) => { document.getElementById('mTolVal').textContent = e.target.value; };
        document.getElementById('mPickBtn').onclick = () => fileIn.click();

        fileIn.onchange = async () => {
            const f = fileIn.files?.[0];
            if (!f) return;
            fileName = f.name.replace(/\.[^.]+$/, '');
            imgBitmap = await createImageBitmap(f);
            canvas.width = imgBitmap.width; canvas.height = imgBitmap.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(imgBitmap, 0, 0);
            const p = ctx.getImageData(0, 0, 1, 1).data;
            pickedRgb = [p[0], p[1], p[2]];
            swatch.style.background = `rgb(${p[0]},${p[1]},${p[2]})`;
            canvas.style.display = 'block';
        };

        canvas.onclick = (ev) => {
            if (!imgBitmap) return;
            const rect = canvas.getBoundingClientRect();
            const x = Math.max(0, Math.min(canvas.width - 1, Math.floor(((ev.clientX - rect.left) / rect.width) * canvas.width)));
            const y = Math.max(0, Math.min(canvas.height - 1, Math.floor(((ev.clientY - rect.top) / rect.height) * canvas.height)));
            const tmp = document.createElement('canvas');
            tmp.width = imgBitmap.width; tmp.height = imgBitmap.height;
            const tctx = tmp.getContext('2d');
            tctx.drawImage(imgBitmap, 0, 0);
            const p = tctx.getImageData(x, y, 1, 1).data;
            pickedRgb = [p[0], p[1], p[2]];
            swatch.style.background = `rgb(${p[0]},${p[1]},${p[2]})`;
            showToast('Color de fondo seleccionado');
        };

        document.getElementById('mRunBtn').onclick = () => {
            if (!imgBitmap) return showToast('Elige una imagen primero.');
            const work = document.createElement('canvas');
            work.width = imgBitmap.width; work.height = imgBitmap.height;
            const ctx = work.getContext('2d');
            ctx.drawImage(imgBitmap, 0, 0);
            const imgData = ctx.getImageData(0, 0, work.width, work.height);
            const d = imgData.data;
            const [r0, g0, b0] = pickedRgb || [d[0], d[1], d[2]];
            const tol = Number(document.getElementById('mTol').value) * 2.5;
            for (let i = 0; i < d.length; i += 4) {
                const dist = Math.hypot(d[i] - r0, d[i + 1] - g0, d[i + 2] - b0);
                if (dist < tol) d[i + 3] = 0;
            }
            ctx.putImageData(imgData, 0, 0);
            canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
            canvas.getContext('2d').drawImage(work, 0, 0);
            const pngUrl = work.toDataURL('image/png');
            const bytes = Uint8Array.from(atob(pngUrl.split(',')[1]), c => c.charCodeAt(0));
            lastResult = { filename: `${fileName}_transparente.png`, mime: 'image/png', bytes };
            renderResultCard('mRes', 'PNG transparente generado');
            showToast('¡Fondo eliminado!');
        };
    }

    // 11-14. VIDEO Y MÚSICA (YOUTUBE, TIKTOK, INSTAGRAM, FACEBOOK VÍA SERVIDOR PC/LAN)
    function renderMedia(header, platform) {
        const titles = {
            youtube: 'Video y música (YouTube / Redes)',
            tiktok: 'TikTok sin marca de agua',
            instagram: 'Videos de Instagram',
            facebook: 'Videos de Facebook',
        };
        const savedUrl = localStorage.getItem('documorph_lan_url') || '';
        const sessionId = localStorage.getItem('documorph_lan_sid') || ('mob_' + Math.random().toString(16).slice(2, 18));
        localStorage.setItem('documorph_lan_sid', sessionId);

        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>${escapeHtml(titles[platform] || 'Video y música')}</h2>
                <p class="m-panel-desc">Pega el enlace HTTPS del video público. Esta función usa tu servidor DocuMorph Pro (PC en red Wi-Fi o Render) para procesar MP4 / MP3 con yt-dlp y FFmpeg.</p>

                <div class="m-field">
                    <label for="mMediaServer">Servidor DocuMorph Pro (PC LAN o Render)</label>
                    <input id="mMediaServer" type="url" value="${escapeHtml(savedUrl)}" placeholder="http://192.168.1.50:8000">
                </div>
                <div class="m-field">
                    <label for="mMediaUrl">Enlace del video</label>
                    <input id="mMediaUrl" type="url" placeholder="https://...">
                </div>
                ${platform === 'youtube' ? `
                <div class="m-field">
                    <label for="mMediaFmt">Formato</label>
                    <select id="mMediaFmt">
                        <option value="mp4" selected>Video MP4</option>
                        <option value="mp3">Audio MP3 (192 kbps + carátula)</option>
                    </select>
                </div>
                <div class="m-field" id="mMediaQualWrap">
                    <label for="mMediaQual">Calidad máxima</label>
                    <select id="mMediaQual"><option value="720" selected>HD 720p</option><option value="1080">Full HD 1080p</option></select>
                </div>` : ''}
                <button type="button" class="m-primary-btn" id="mMediaGoBtn">Preparar y descargar</button>
                <div id="mMediaStatus" class="m-panel-desc" style="margin-top:12px;"></div>
            </div>`;
        bindBack();

        const fmtEl = document.getElementById('mMediaFmt');
        if (fmtEl) {
            fmtEl.onchange = () => {
                const qw = document.getElementById('mMediaQualWrap');
                if (qw) qw.style.display = fmtEl.value === 'mp3' ? 'none' : 'block';
            };
        }

        async function serverRequest(url, method, bodyObj) {
            const bodyJson = bodyObj ? JSON.stringify(bodyObj) : '';
            if (window.AndroidBridge && window.AndroidBridge.lanJsonRequest) {
                const raw = window.AndroidBridge.lanJsonRequest(url, method, bodyJson, sessionId);
                return JSON.parse(raw);
            }
            const res = await fetch(url, {
                method,
                headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
                body: bodyJson || undefined,
            });
            return { ok: res.ok, status: res.status, body: await res.text() };
        }

        document.getElementById('mMediaGoBtn').onclick = async () => {
            const base = (document.getElementById('mMediaServer').value || '').trim().replace(/\/+$/, '');
            const videoUrl = (document.getElementById('mMediaUrl').value || '').trim();
            const statusEl = document.getElementById('mMediaStatus');
            const btn = document.getElementById('mMediaGoBtn');

            if (!/^https?:\/\/.+/.test(base)) {
                return showToast('Escribe la dirección de tu PC (abre DocuMorph Pro en tu PC con --lan).');
            }
            if (!/^https:\/\/.+/.test(videoUrl)) {
                return showToast('Pega un enlace HTTPS válido.');
            }
            localStorage.setItem('documorph_lan_url', base);
            btn.disabled = true; btn.textContent = 'Procesando en servidor...';
            statusEl.textContent = 'Enviando enlace al servidor...';

            try {
                const format = fmtEl ? fmtEl.value : 'mp4';
                const quality = Number(document.getElementById('mMediaQual')?.value || 720);
                const startRes = await serverRequest(`${base}/api/media/jobs`, 'POST', { url: videoUrl, format, quality });
                if (!startRes.ok) {
                    const err = (() => { try { return JSON.parse(startRes.body); } catch { return {}; } })();
                    throw new Error(err.detail || startRes.error || `Error ${startRes.status}`);
                }
                const job = JSON.parse(startRes.body);
                const jobId = job.id;

                while (true) {
                    await new Promise(r => setTimeout(r, 1200));
                    const poll = await serverRequest(`${base}/api/media/jobs/${jobId}`, 'GET', null);
                    if (!poll.ok) throw new Error('Se perdió la conexión con el servidor.');
                    const st = JSON.parse(poll.body);
                    statusEl.textContent = `${st.stage || 'Procesando'} (${st.progress || 0}%)`;
                    if (st.state === 'done') {
                        const dlUrl = `${base}${st.download_url}`;
                        if (window.AndroidBridge && window.AndroidBridge.downloadRemoteFile) {
                            const mime = format === 'mp3' ? 'audio/mpeg' : 'video/mp4';
                            const dlRes = JSON.parse(window.AndroidBridge.downloadRemoteFile(dlUrl, st.filename || `media.${format}`, mime, sessionId));
                            if (!dlRes.ok) throw new Error(dlRes.error || 'No se pudo descargar el archivo');
                            statusEl.textContent = `Guardado en Descargas/DocuMorphPro/${dlRes.filename}`;
                            showToast('¡Descarga completada!');
                        } else {
                            window.open(dlUrl, '_blank');
                        }
                        break;
                    }
                    if (st.state === 'error') {
                        throw new Error(st.error || 'No se pudo descargar este video.');
                    }
                }
            } catch (e) {
                statusEl.textContent = e.message || 'Error de conexión';
                showToast(e.message || 'No se pudo completar');
            } finally {
                btn.disabled = false; btn.textContent = 'Preparar y descargar';
            }
        };
    }

    // 15. CONECTAR A PC (SERVIDOR LAN)
    function renderLanServer(header) {
        const savedUrl = localStorage.getItem('documorph_lan_url') || 'http://192.168.1.10:8000';
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Conectar a tu PC (LAN)</h2>
                <p class="m-panel-desc">Si ejecutas DocuMorph Pro en tu PC (con <code>run.py --lan</code>), guarda la IP aquí para descargar videos/MP3 o abrir el panel web completo desde el teléfono.</p>
                <div class="m-field">
                    <label for="mLanUrl">Dirección del servidor</label>
                    <input id="mLanUrl" type="url" value="${escapeHtml(savedUrl)}" placeholder="http://192.168.1.10:8000">
                </div>
                <button type="button" class="m-primary-btn" id="mSaveLanBtn">Guardar servidor</button>
                <button type="button" class="m-primary-btn" style="background:#334155;margin-top:8px;" id="mConnectLanBtn">Abrir panel web completo en navegador</button>
            </div>`;
        bindBack();
        document.getElementById('mSaveLanBtn').onclick = () => {
            const url = (document.getElementById('mLanUrl').value || '').trim().replace(/\/+$/, '');
            if (!/^https?:\/\/.+/.test(url)) return showToast('Escribe una URL http:// o https:// válida');
            localStorage.setItem('documorph_lan_url', url);
            showToast('Servidor guardado para Video y música');
        };
        document.getElementById('mConnectLanBtn').onclick = () => {
            const url = (document.getElementById('mLanUrl').value || '').trim().replace(/\/+$/, '');
            if (!/^https?:\/\/.+/.test(url)) return showToast('Escribe una URL http:// o https:// válida');
            localStorage.setItem('documorph_lan_url', url);
            window.location.href = url;
        };
    }
})();
