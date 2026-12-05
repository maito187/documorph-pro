/* ============================================================
   Kiroku Mobile (Android autónomo) v2.2.0
   ============================================================ */
(() => {
    const H = window.KirokuHelpers || {};
    const REPO = 'maito187/kiroku';
    const APP_VERSION = (window.AndroidBridge && window.AndroidBridge.getAppVersion?.()) || '2.2.3';
    const CHUNK_THRESHOLD = 1.5 * 1024 * 1024;
    const CHUNK_SLICE_BYTES = 524286; // múltiplo de 3 para chunks Base64 limpios

    const formatBytes = H.formatBytes || ((n) => `${n || 0} B`);
    const escapeHtml = H.escapeHtml || ((s) => String(s ?? ''));
    const validatePickedFile = H.validatePickedFile || (() => {});
    const friendlyPdfError = H.friendlyPdfError || ((e) => e?.message || 'Error al procesar PDF');
    const parsePageRange = H.parsePageRange || ((_r, t) => Array.from({ length: t }, (_, i) => i));
    const encodeBmp24 = H.encodeBmp24;
    const extractMediaUrl = H.extractMediaUrl || ((r) => String(r || '').trim());
    const isAllowedMediaUrl = H.isAllowedMediaUrl || (() => false);
    const MAX_IMAGE_DIM = H.MAX_IMAGE_DIM || 4096;

    if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    }

    const catalogEl = document.getElementById('mCatalog');
    const workspaceEl = document.getElementById('mWorkspace');
    const filesViewEl = document.getElementById('mFilesView');
    const settingsViewEl = document.getElementById('mSettingsView');
    const heroBoxEl = document.getElementById('mHeroBox');
    const toastEl = document.getElementById('mToast');

    let toastTimer = null;
    let currentTool = null;
    let currentTab = 'home';
    let lastResult = null;
    let activeJobToken = 0;
    let activeJobState = null;
    let activePdfJsDoc = null;
    let editorUnsavedCheck = null; // () => boolean
    let editorSaveHandler = null;  // async () => boolean
    let activeOcrRequest = null;   // { id, resolve, reject, onProgress }
    let mediaRequest = null;

    const DEFAULT_PROFILE = { name: '', avatarDataUrl: '', mediaFmt: 'mp4', mediaQual: '720' };
    function loadProfilePrefs() {
        try {
            const raw = window.localStorage?.getItem('documorph_profile');
            if (!raw) return { ...DEFAULT_PROFILE };
            return { ...DEFAULT_PROFILE, ...JSON.parse(raw) };
        } catch {
            return { ...DEFAULT_PROFILE };
        }
    }
    function saveProfilePrefs(next) {
        try { window.localStorage?.setItem('documorph_profile', JSON.stringify(next)); } catch {}
        applyProfileToHeader();
    }
    function applyProfileToHeader() {
        const prefs = loadProfilePrefs();
        const headerImg = document.getElementById('mHeaderAvatar');
        if (headerImg) headerImg.src = prefs.avatarDataUrl || 'logo.png';
        const greeting = document.getElementById('mHeroGreeting');
        if (greeting) {
            if (prefs.name.trim()) {
                greeting.textContent = `Hola, ${prefs.name.trim()}`;
                greeting.style.display = 'inline-block';
            } else {
                greeting.style.display = 'none';
            }
        }
    }
    applyProfileToHeader();

    function showToast(msg) {
        if (!toastEl) return;
        toastEl.textContent = msg;
        toastEl.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3400);
    }

    function beginJob() {
        if (activeJobState) activeJobState.canceled = true;
        const job = { id: ++activeJobToken, canceled: false };
        activeJobState = job;
        clearToolError();
        return job;
    }
    function cancelActiveJob() {
        if (activeJobState) activeJobState.canceled = true;
        if (activeOcrRequest) {
            window.AndroidBridge?.cancelOcr?.();
        }
    }
    function isJobCanceled(job) {
        return !job || job.canceled || job.id !== activeJobToken;
    }
    async function releaseActivePdfDoc() {
        const doc = activePdfJsDoc;
        activePdfJsDoc = null;
        if (doc?.destroy) {
            try { await doc.destroy(); } catch {}
        }
    }
    function releaseWorkspaceResources() {
        cancelActiveJob();
        releaseActivePdfDoc();
        editorUnsavedCheck = null;
        editorSaveHandler = null;
        workspaceEl?.querySelectorAll('canvas').forEach((c) => {
            c.width = 0;
            c.height = 0;
        });
    }

    function clearToolError() {
        const box = document.getElementById('mErr');
        if (box) { box.style.display = 'none'; box.textContent = ''; }
    }
    function showToolError(msg) {
        const text = String(msg || 'Ocurrió un error inesperado.');
        const box = document.getElementById('mErr');
        if (box) {
            box.textContent = text;
            box.style.display = 'block';
        }
        showToast(text);
    }

    function helpBannerHtml(text) {
        return `
            <details class="m-help-box">
                <summary>Ayuda y límites de esta herramienta <span>▾</span></summary>
                <p>${escapeHtml(text)}</p>
            </details>`;
    }

    function bytesToBase64(uint8) {
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < uint8.length; i += chunk) {
            binary += String.fromCharCode.apply(null, uint8.subarray(i, i + chunk));
        }
        return btoa(binary);
    }

    function canvasToBytes(canvas, mime = 'image/png', quality = 0.92) {
        const dataUrl = canvas.toDataURL(mime, quality);
        return Uint8Array.from(atob(dataUrl.split(',')[1]), ch => ch.charCodeAt(0));
    }

    async function loadBitmapBounded(file, maxDim = MAX_IMAGE_DIM) {
        validatePickedFile(file, 'image');
        const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
        if (!bmp || bmp.width <= 0 || bmp.height <= 0) {
            bmp?.close?.();
            throw new Error('La imagen está dañada o vacía.');
        }
        if (bmp.width <= maxDim && bmp.height <= maxDim) {
            return { bitmap: bmp, scaled: false, origW: bmp.width, origH: bmp.height };
        }
        const scale = Math.min(maxDim / bmp.width, maxDim / bmp.height);
        const tw = Math.max(1, Math.round(bmp.width * scale));
        const th = Math.max(1, Math.round(bmp.height * scale));
        const c = document.createElement('canvas');
        c.width = tw; c.height = th;
        c.getContext('2d').drawImage(bmp, 0, 0, tw, th);
        const origW = bmp.width, origH = bmp.height;
        bmp.close?.();
        const scaledBmp = await createImageBitmap(c);
        c.width = c.height = 0;
        return { bitmap: scaledBmp, scaled: true, origW, origH };
    }

    async function openPdfJs(data) {
        const doc = await window.pdfjsLib.getDocument({
            isEvalSupported: false,
            standardFontDataUrl: 'vendor/standard_fonts/',
            cMapUrl: 'vendor/cmaps/',
            cMapPacked: true,
            data,
        }).promise;
        return doc;
    }

    async function verifyPdfOutput(bytes) {
        if (!bytes || bytes.length < 32) {
            throw new Error('El PDF generado quedó vacío.');
        }
        const check = await window.PDFLib.PDFDocument.load(bytes);
        if (check.getPageCount() < 1) {
            throw new Error('El PDF generado no contiene páginas válidas.');
        }
        return check.getPageCount();
    }

    function bindSinglePdfPicker(onPicked) {
        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = () => {
            clearToolError();
            const file = fileIn.files?.[0] || null;
            const label = document.getElementById('mPickedName');
            if (!file) return;
            try {
                validatePickedFile(file, 'pdf');
                if (label) label.textContent = `Archivo: ${file.name} (${formatBytes(file.size)})`;
                onPicked(file);
            } catch (e) {
                if (label) label.textContent = '';
                fileIn.value = '';
                onPicked(null);
                showToolError(e.message);
            }
        };
    }

    function bindReorderablePicker(items, kind = 'pdf') {
        const fileIn = document.getElementById('mFileIn');
        const list = document.getElementById('mList');
        const draw = () => {
            list.innerHTML = items.map((f, i) => `
                <div class="m-list-item">
                    <span>${i + 1}. ${escapeHtml(f.name)} (${formatBytes(f.size)})</span>
                    <div class="m-mini-btns">
                        <button type="button" data-up="${i}" aria-label="Subir">↑</button>
                        <button type="button" data-dn="${i}" aria-label="Bajar">↓</button>
                        <button type="button" data-rm="${i}" aria-label="Quitar">✕</button>
                    </div>
                </div>`).join('');
            list.querySelectorAll('[data-up]').forEach(b => {
                b.onclick = () => {
                    const i = Number(b.dataset.up);
                    if (i > 0) { [items[i - 1], items[i]] = [items[i], items[i - 1]]; draw(); }
                };
            });
            list.querySelectorAll('[data-dn]').forEach(b => {
                b.onclick = () => {
                    const i = Number(b.dataset.dn);
                    if (i < items.length - 1) { [items[i + 1], items[i]] = [items[i], items[i + 1]]; draw(); }
                };
            });
            list.querySelectorAll('[data-rm]').forEach(b => {
                b.onclick = () => { items.splice(Number(b.dataset.rm), 1); draw(); };
            });
        };
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = () => {
            clearToolError();
            for (const f of Array.from(fileIn.files || [])) {
                try {
                    validatePickedFile(f, kind);
                    items.push(f);
                } catch (e) {
                    showToolError(e.message);
                }
            }
            fileIn.value = '';
            draw();
        };
        return draw;
    }

    function bindImagePreviewPicker(canvas, onLoaded) {
        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = async () => {
            clearToolError();
            const f = fileIn.files?.[0];
            if (!f) return;
            try {
                const stem = f.name.replace(/\.[^.]+$/, '');
                const { bitmap, scaled, origW, origH } = await loadBitmapBounded(f, MAX_IMAGE_DIM);
                canvas.width = bitmap.width;
                canvas.height = bitmap.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(bitmap, 0, 0);
                canvas.style.display = 'block';
                if (scaled) {
                    showToast(`Imagen ajustada de ${origW}×${origH} a ${bitmap.width}×${bitmap.height} para cuidar la memoria.`);
                }
                onLoaded(bitmap, stem, ctx);
            } catch (e) {
                showToolError(e.message || 'No se pudo cargar la imagen.');
            } finally {
                fileIn.value = '';
            }
        };
    }

    function ensureDiskSpaceForBytes(byteLen) {
        if (!window.AndroidBridge?.getAvailableStorageMb) return;
        try {
            const availMb = Number(window.AndroidBridge.getAvailableStorageMb());
            const needMb = Math.ceil(byteLen / (1024 * 1024)) + 15;
            if (Number.isFinite(availMb) && availMb >= 0 && availMb < needMb) {
                throw new Error(`Espacio insuficiente en el teléfono (${availMb} MB libres; se recomiendan al menos ${needMb} MB).`);
            }
        } catch (e) {
            if (e?.message?.includes('Espacio insuficiente')) throw e;
        }
    }

    function saveBytesToAndroid(filename, mime, bytes, toolLabel = '') {
        if (!bytes || bytes.length <= 0) {
            return { ok: false, error: 'El archivo generado está vacío (0 bytes).' };
        }
        ensureDiskSpaceForBytes(bytes.length);
        if (!window.AndroidBridge) {
            const blob = new Blob([bytes], { type: mime });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            return { ok: true, name: filename, mime, location: 'Descargas' };
        }
        if (bytes.length > CHUNK_THRESHOLD && window.AndroidBridge.beginChunkedSave) {
            let transferId = '';
            try {
                const start = JSON.parse(window.AndroidBridge.beginChunkedSave(filename, mime, toolLabel || currentTool || ''));
                if (!start.ok || !start.id) return { ok: false, error: start.error || 'No se pudo iniciar guardado.' };
                transferId = start.id;
                for (let offset = 0; offset < bytes.length; offset += CHUNK_SLICE_BYTES) {
                    const part = bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK_SLICE_BYTES));
                    const app = JSON.parse(window.AndroidBridge.appendSaveChunk(transferId, bytesToBase64(part)));
                    if (!app.ok) {
                        window.AndroidBridge.abortChunkedSave?.(transferId);
                        return { ok: false, error: app.error || 'Error al escribir fragmento.' };
                    }
                }
                const committed = JSON.parse(window.AndroidBridge.commitChunkedSave(transferId));
                if (!committed.ok) {
                    window.AndroidBridge.abortChunkedSave?.(transferId);
                    return { ok: false, error: committed.error || 'No se pudo finalizar el guardado.' };
                }
                return committed;
            } catch (e) {
                if (transferId) window.AndroidBridge.abortChunkedSave?.(transferId);
                return { ok: false, error: e?.message || 'Fallo al guardar archivo grande.' };
            }
        }
        const raw = window.AndroidBridge.saveBase64File(filename, mime, bytesToBase64(bytes));
        try {
            return JSON.parse(raw);
        } catch {
            return { ok: false, error: 'Respuesta inválida del almacenamiento.' };
        }
    }

    function saveOrDownload(result, share = false, saveBtnId = 'mResSaveBtn', openBtnId = 'mResOpenBtn') {
        if (!result) return false;
        try {
            if (share && result.savedUri && window.AndroidBridge?.shareContentUri) {
                window.AndroidBridge.shareContentUri(result.savedUri, result.savedMime || result.mime, result.savedName || result.filename);
                return true;
            }
            if (share && result.bytes.length > CHUNK_THRESHOLD && window.AndroidBridge?.beginChunkedSave) {
                const savedFirst = saveBytesToAndroid(result.filename, result.mime, result.bytes, currentTool || '');
                if (!savedFirst.ok) {
                    showToolError(savedFirst.error || 'No se pudo preparar archivo para compartir.');
                    return false;
                }
                result.savedUri = savedFirst.uri;
                result.savedMime = savedFirst.mime || result.mime;
                result.savedName = savedFirst.name || result.filename;
                window.AndroidBridge.shareContentUri?.(result.savedUri, result.savedMime, result.savedName);
                return true;
            }
            if (share && window.AndroidBridge?.shareBase64File) {
                const parsed = JSON.parse(window.AndroidBridge.shareBase64File(result.filename, result.mime, bytesToBase64(result.bytes)));
                if (!parsed.ok) {
                    showToolError(parsed.error || 'No se pudo compartir el archivo.');
                    return false;
                }
                return true;
            }
            const parsed = saveBytesToAndroid(result.filename, result.mime, result.bytes, currentTool || '');
            if (!parsed.ok) {
                showToolError(parsed.error || 'No se pudo guardar.');
                return false;
            }
            if (parsed.uri) {
                result.savedUri = parsed.uri;
                result.savedMime = parsed.mime || result.mime;
                result.savedName = parsed.name || result.filename;
                const saveBtn = document.getElementById(saveBtnId);
                if (saveBtn) saveBtn.textContent = 'Guardado ✓';
                const openBtn = document.getElementById(openBtnId);
                if (openBtn) openBtn.style.display = 'inline-block';
            }
            return true;
        } catch (e) {
            showToolError(e?.message || 'Error al guardar archivo.');
            return false;
        }
    }

    function renderResultCard(targetId, summary) {
        const box = document.getElementById(targetId);
        if (!box || !lastResult) return;
        const ext = (lastResult.filename.split('.').pop() || 'ARCHIVO').toUpperCase();
        box.innerHTML = `
            <div class="m-result-box">
                <div class="m-res-top">
                    <span class="m-res-badge">✓ Archivo listo</span>
                    <span class="m-res-ext">${escapeHtml(ext)}</span>
                </div>
                <strong>${escapeHtml(lastResult.filename)}</strong>
                <small>${escapeHtml(summary)} · ${formatBytes(lastResult.bytes.length)}</small>
                <div class="m-result-actions">
                    <button type="button" class="save" id="mResSaveBtn">Guardar en Descargas</button>
                    <button type="button" class="open" id="mResOpenBtn" style="display:none;">Abrir</button>
                    <button type="button" id="mResShareBtn">Compartir</button>
                </div>
            </div>
        `;
        document.getElementById('mResSaveBtn')?.addEventListener('click', () => saveOrDownload(lastResult, false));
        document.getElementById('mResOpenBtn')?.addEventListener('click', () => {
            if (lastResult?.savedUri && window.AndroidBridge?.openContentUri) {
                window.AndroidBridge.openContentUri(lastResult.savedUri, lastResult.savedMime || lastResult.mime);
            }
        });
        document.getElementById('mResShareBtn')?.addEventListener('click', () => saveOrDownload(lastResult, true));
    }

    function showConfirmModal({ title, message, actions }) {
        const backdrop = document.createElement('div');
        backdrop.className = 'm-modal-backdrop';
        backdrop.innerHTML = `
            <div class="m-modal" role="dialog" aria-modal="true">
                <h3>${escapeHtml(title)}</h3>
                <p>${escapeHtml(message)}</p>
                <div class="m-modal-actions">
                    ${actions.map((a, i) => `<button type="button" class="${a.cls || ''}" data-mid="${i}">${escapeHtml(a.label)}</button>`).join('')}
                </div>
            </div>
        `;
        document.body.appendChild(backdrop);
        backdrop.querySelectorAll('[data-mid]').forEach(btn => {
            btn.onclick = () => {
                const idx = Number(btn.getAttribute('data-mid'));
                backdrop.remove();
                actions[idx]?.onClick?.();
            };
        });
    }

    function guardLeaveWorkspace(proceed) {
        if (workspaceEl?.querySelector?.('.m-primary-btn:disabled:not(#mMediaGoBtn)')) {
            showToast('Hay una tarea en curso. Cancélala antes de salir.');
            return;
        }
        if (editorUnsavedCheck?.()) {
            showConfirmModal({
                title: 'Cambios sin guardar',
                message: 'Tienes anotaciones o cambios de página pendientes en el editor PDF.',
                actions: [
                    {
                        label: 'Guardar y salir',
                        cls: 'primary',
                        onClick: async () => {
                            const ok = await editorSaveHandler?.();
                            if (ok) {
                                saveOrDownload(lastResult, false);
                                proceed();
                            }
                        },
                    },
                    { label: 'Descartar cambios', cls: 'danger', onClick: () => proceed() },
                    { label: 'Seguir editando', cls: '', onClick: () => {} },
                ],
            });
            return;
        }
        proceed();
    }

    function updateBottomNav(tab) {
        currentTab = tab;
        document.querySelectorAll('#mBottomNav .m-nav-item').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
        });
    }

    function switchTab(tab) {
        guardLeaveWorkspace(() => {
            releaseWorkspaceResources();
            currentTool = null;
            lastResult = null;
            workspaceEl.style.display = 'none';
            workspaceEl.innerHTML = '';
            if (filesViewEl) filesViewEl.style.display = 'none';
            if (settingsViewEl) settingsViewEl.style.display = 'none';
            catalogEl.style.display = 'none';
            updateBottomNav(tab);

            if (tab === 'home' || tab === 'tools') {
                catalogEl.style.display = 'block';
                if (heroBoxEl) heroBoxEl.style.display = tab === 'home' ? 'block' : 'none';
            } else if (tab === 'files' && filesViewEl) {
                filesViewEl.style.display = 'block';
                renderFilesView();
            } else if (tab === 'settings' && settingsViewEl) {
                settingsViewEl.style.display = 'block';
                renderSettingsView();
            }
        });
    }

    function goHome() {
        switchTab('home');
    }

    window.handleAndroidBack = () => {
        if (document.querySelector('.m-modal-backdrop')) {
            document.querySelector('.m-modal-backdrop')?.remove();
            return true;
        }
        if (currentTool) {
            goHome();
            return true;
        }
        if (currentTab !== 'home') {
            switchTab('home');
            return true;
        }
        return false;
    };

    document.getElementById('mHomeBtn')?.addEventListener('click', goHome);
    document.getElementById('mProfileBtn')?.addEventListener('click', () => switchTab('settings'));
    document.querySelectorAll('#mBottomNav .m-nav-item').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab') || 'home'));
    });

    try {
        const savedTheme = window.localStorage?.getItem('documorph_theme');
        if (savedTheme === 'light' || savedTheme === 'dark') {
            document.documentElement.setAttribute('data-theme', savedTheme);
        }
    } catch {}
    document.getElementById('mBtnTheme')?.addEventListener('click', () => {
        const root = document.documentElement;
        const nextTheme = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-theme', nextTheme);
        try { window.localStorage?.setItem('documorph_theme', nextTheme); } catch {}
        if (currentTab === 'settings') renderSettingsView();
    });

    function fileKindLabel(mime, name) {
        const lower = `${mime} ${name}`.toLowerCase();
        if (lower.includes('video') || lower.endsWith('.mp4') || lower.endsWith('.mkv') || lower.endsWith('.webm')) return 'video';
        if (lower.includes('audio') || lower.endsWith('.mp3') || lower.endsWith('.m4a')) return 'audio';
        if (lower.includes('pdf') || lower.includes('word') || lower.endsWith('.docx') || lower.endsWith('.txt') || lower.endsWith('.zip')) return 'doc';
        return 'img';
    }

    let filesFilter = 'all';
    function renderFilesView() {
        if (!filesViewEl) return;
        let files = [];
        try {
            if (window.AndroidBridge?.listSavedFiles) {
                files = JSON.parse(window.AndroidBridge.listSavedFiles()) || [];
            }
        } catch { files = []; }

        const filtered = files.filter(f => {
            const k = fileKindLabel(f.mime || '', f.name || '');
            if (filesFilter === 'all') return true;
            if (filesFilter === 'docs') return k === 'doc';
            if (filesFilter === 'media') return k === 'video' || k === 'audio';
            if (filesFilter === 'imgs') return k === 'img';
            return true;
        });

        const fmtDate = (ms) => {
            if (!ms) return '';
            try {
                return new Date(ms).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
            } catch { return ''; }
        };

        filesViewEl.innerHTML = `
            <div class="m-section-head">
                <div>
                    <h2>Tus archivos</h2>
                    <div class="m-sub">Historial local y Descargas/Kiroku</div>
                </div>
                <div style="display:flex;gap:6px;">
                    ${files.length ? `<button type="button" class="m-icon-btn" id="mClearHistBtn" title="Limpiar historial" style="padding:0 10px;width:auto;font-size:0.74rem;font-weight:700;">Limpiar lista</button>` : ''}
                    <button type="button" class="m-icon-btn" id="mRefreshFilesBtn" title="Actualizar lista" style="padding:0 12px;width:auto;font-size:0.85rem;font-weight:700;">↻</button>
                </div>
            </div>
            <div class="m-filters" id="mFilesFilterBar">
                <button type="button" class="m-filter-pill ${filesFilter === 'all' ? 'active' : ''}" data-ff="all">Todos (${files.length})</button>
                <button type="button" class="m-filter-pill ${filesFilter === 'docs' ? 'active' : ''}" data-ff="docs">PDF / Word</button>
                <button type="button" class="m-filter-pill ${filesFilter === 'media' ? 'active' : ''}" data-ff="media">Video / Audio</button>
                <button type="button" class="m-filter-pill ${filesFilter === 'imgs' ? 'active' : ''}" data-ff="imgs">Imágenes</button>
            </div>
            ${filtered.length === 0
                ? `<div class="m-empty-search">No hay archivos aquí todavía. Genera un PDF, Word o descarga un video para abrirlo y compartirlo desde aquí.</div>`
                : filtered.map((f, idx) => {
                    const missing = f.exists === false;
                    return `
                    <div class="m-file-card ${missing ? 'm-file-missing' : ''}">
                        <div class="m-file-info">
                            <strong>${escapeHtml(f.name)}</strong>
                            <small>${formatBytes(f.size)} · ${escapeHtml(f.mime || '')}${f.dateMs ? ` · ${escapeHtml(fmtDate(f.dateMs))}` : ''}</small>
                            ${missing ? `<span class="m-missing-badge">Movido o eliminado del teléfono</span>` : ''}
                        </div>
                        <div class="m-file-btns">
                            ${!missing ? `<button type="button" class="open" data-fopen="${idx}">Abrir</button>` : ''}
                            ${!missing ? `<button type="button" class="share" data-fshare="${idx}">Compartir</button>` : ''}
                            <button type="button" data-fdel="${idx}" title="${missing ? 'Quitar del historial' : 'Opciones de eliminación'}">✕</button>
                        </div>
                    </div>`;
                }).join('')}
        `;

        document.getElementById('mRefreshFilesBtn')?.addEventListener('click', renderFilesView);
        document.getElementById('mClearHistBtn')?.addEventListener('click', () => {
            window.AndroidBridge?.clearHistoryOnly?.();
            showToast('Historial limpiado');
            renderFilesView();
        });
        filesViewEl.querySelectorAll('[data-ff]').forEach(p => {
            p.onclick = () => { filesFilter = p.getAttribute('data-ff') || 'all'; renderFilesView(); };
        });
        filesViewEl.querySelectorAll('[data-fopen]').forEach(b => {
            b.onclick = () => {
                const f = filtered[Number(b.dataset.fopen)];
                if (!f?.uri) return;
                const ok = window.AndroidBridge?.openContentUri?.(f.uri, f.mime);
                if (ok === false) {
                    showToast('El archivo ya no existe en su ruta original.');
                    renderFilesView();
                }
            };
        });
        filesViewEl.querySelectorAll('[data-fshare]').forEach(b => {
            b.onclick = () => {
                const f = filtered[Number(b.dataset.fshare)];
                if (!f?.uri) return;
                window.AndroidBridge?.shareContentUri?.(f.uri, f.mime, f.name);
            };
        });
        filesViewEl.querySelectorAll('[data-fdel]').forEach(b => {
            b.onclick = () => {
                const f = filtered[Number(b.dataset.fdel)];
                if (!f?.uri) return;
                if (f.exists === false) {
                    window.AndroidBridge?.removeFromHistory?.(f.uri);
                    showToast('Quitado del historial');
                    renderFilesView();
                    return;
                }
                showConfirmModal({
                    title: '¿Qué deseas hacer?',
                    message: `"${f.name}"`,
                    actions: [
                        {
                            label: 'Quitar solo del historial',
                            cls: '',
                            onClick: () => {
                                window.AndroidBridge?.removeFromHistory?.(f.uri);
                                renderFilesView();
                            },
                        },
                        {
                            label: 'Eliminar archivo del teléfono',
                            cls: 'danger',
                            onClick: () => {
                                window.AndroidBridge?.deleteContentUri?.(f.uri);
                                showToast('Archivo eliminado');
                                renderFilesView();
                            },
                        },
                        { label: 'Cancelar', cls: '', onClick: () => {} },
                    ],
                });
            };
        });
    }

    function renderSettingsView() {
        if (!settingsViewEl) return;
        const prefs = loadProfilePrefs();
        const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
        const availMb = window.AndroidBridge?.getAvailableStorageMb?.();
        settingsViewEl.innerHTML = `
            <div class="m-profile-hero">
                <span class="m-avatar-ring large">
                    <img id="mSettingsAvatar" src="${escapeHtml(prefs.avatarDataUrl || 'logo.png')}" alt="Tu foto">
                </span>
                <h2>${escapeHtml(prefs.name.trim() || 'Tu perfil')}</h2>
                <p>Kiroku · ${Number.isFinite(Number(availMb)) && availMb >= 0 ? `${availMb} MB libres` : 'Modo autónomo'}</p>
                <div class="m-profile-photo-actions">
                    <button type="button" class="primary" id="mPickAvatarBtn">Cambiar foto</button>
                    ${prefs.avatarDataUrl ? `<button type="button" id="mClearAvatarBtn">Usar logo</button>` : ''}
                </div>
                <input type="file" id="mAvatarFileIn" accept="image/*" hidden>
            </div>
            <div class="m-panel">
                <h2>Configuración del usuario</h2>
                <p class="m-panel-desc">Personaliza tu avatar, nombre y preferencias predeterminadas de descarga. Procesamiento 100% local en tu teléfono.</p>
                <div class="m-field">
                    <label for="mPrefName">Nombre para mostrar</label>
                    <input id="mPrefName" type="text" maxlength="40" placeholder="Ej. Mauro" value="${escapeHtml(prefs.name)}">
                </div>
                <div class="m-field">
                    <label for="mPrefMediaFmt">Formato predeterminado de video/música</label>
                    <select id="mPrefMediaFmt">
                        <option value="mp4" ${prefs.mediaFmt === 'mp4' ? 'selected' : ''}>Video MP4</option>
                        <option value="mp3" ${prefs.mediaFmt === 'mp3' ? 'selected' : ''}>Audio MP3 (192 kbps)</option>
                    </select>
                </div>
                <div class="m-field">
                    <label for="mPrefMediaQual">Calidad predeterminada de video</label>
                    <select id="mPrefMediaQual">
                        <option value="720" ${prefs.mediaQual === '720' ? 'selected' : ''}>HD 720p</option>
                        <option value="1080" ${prefs.mediaQual === '1080' ? 'selected' : ''}>Full HD 1080p</option>
                        <option value="480" ${prefs.mediaQual === '480' ? 'selected' : ''}>480p (menos espacio)</option>
                    </select>
                </div>
                <div class="m-toggle-row" style="margin-top:12px;">
                    <div>
                        <strong>Tema de la interfaz</strong>
                        <small>Actual: ${isDark ? 'Oscuro cósmico' : 'Claro'}</small>
                    </div>
                    <button type="button" class="m-icon-btn" id="mSettingsThemeBtn" style="padding:0 12px;width:auto;font-size:0.8rem;font-weight:700;">Cambiar</button>
                </div>
                <button type="button" class="m-primary-btn" id="mSavePrefsBtn">Guardar configuración</button>
                <button type="button" class="m-secondary-btn" id="mSettingsUpdateBtn">Buscar actualizaciones en GitHub</button>
            </div>
        `;
        const avatarIn = document.getElementById('mAvatarFileIn');
        document.getElementById('mPickAvatarBtn').onclick = () => avatarIn.click();
        avatarIn.onchange = async () => {
            const file = avatarIn.files?.[0];
            if (!file) return;
            try {
                const { bitmap } = await loadBitmapBounded(file, 1024);
                const side = Math.min(bitmap.width, bitmap.height);
                const sx = Math.floor((bitmap.width - side) / 2);
                const sy = Math.floor((bitmap.height - side) / 2);
                const c = document.createElement('canvas');
                c.width = 256; c.height = 256;
                c.getContext('2d').drawImage(bitmap, sx, sy, side, side, 0, 0, 256, 256);
                bitmap.close?.();
                const updated = { ...loadProfilePrefs(), avatarDataUrl: c.toDataURL('image/jpeg', 0.88) };
                c.width = c.height = 0;
                saveProfilePrefs(updated);
                renderSettingsView();
                showToast('Foto de perfil actualizada');
            } catch {
                showToast('No se pudo cargar esa imagen');
            }
        };
        document.getElementById('mClearAvatarBtn')?.addEventListener('click', () => {
            saveProfilePrefs({ ...loadProfilePrefs(), avatarDataUrl: '' });
            renderSettingsView();
            showToast('Foto restaurada');
        });
        document.getElementById('mSettingsThemeBtn').onclick = () => document.getElementById('mBtnTheme')?.click();
        document.getElementById('mSavePrefsBtn').onclick = () => {
            saveProfilePrefs({
                ...loadProfilePrefs(),
                name: document.getElementById('mPrefName').value.trim(),
                mediaFmt: document.getElementById('mPrefMediaFmt').value,
                mediaQual: document.getElementById('mPrefMediaQual').value,
            });
            renderSettingsView();
            showToast('Configuración guardada');
        };
        document.getElementById('mSettingsUpdateBtn').onclick = () => checkAndroidUpdates(false);
    }

    // Filtros de categoría y búsqueda rápida
    let activeFilter = 'all';
    function applyCatalogFilters() {
        const query = (document.getElementById('mToolSearch')?.value || '').trim().toLowerCase();
        let visibleCount = 0;
        document.querySelectorAll('#mToolsGrid .m-card').forEach(card => {
            const cats = (card.getAttribute('data-cat') || '').split(' ');
            const matchesCat = activeFilter === 'all' || cats.includes(activeFilter);
            const haystack = `${card.textContent || ''} ${card.getAttribute('data-tool') || ''}`.toLowerCase();
            const matchesSearch = !query || haystack.includes(query);
            const show = matchesCat && matchesSearch;
            card.style.display = show ? '' : 'none';
            if (show) visibleCount++;
        });
        const emptyEl = document.getElementById('mToolsEmpty');
        if (emptyEl) emptyEl.style.display = visibleCount === 0 ? 'block' : 'none';
    }

    document.querySelectorAll('#mFilters .m-filter-pill').forEach(pill => {
        pill.addEventListener('click', () => {
            document.querySelectorAll('#mFilters .m-filter-pill').forEach(p => {
                p.classList.remove('active');
                p.setAttribute('aria-selected', 'false');
            });
            pill.classList.add('active');
            pill.setAttribute('aria-selected', 'true');
            activeFilter = pill.getAttribute('data-filter') || 'all';
            applyCatalogFilters();
        });
    });
    document.getElementById('mToolSearch')?.addEventListener('input', applyCatalogFilters);

    // Actualizaciones manuales desde GitHub Releases
    function isNewerSemver(latest, current) {
        const pa = String(latest || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        const pb = String(current || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        for (let i = 0; i < 3; i++) {
            const diff = (pa[i] || 0) - (pb[i] || 0);
            if (diff !== 0) return diff > 0;
        }
        return false;
    }

    window.__androidUpdateResolve = (raw) => {
        let payload;
        try { payload = JSON.parse(raw); } catch { return; }
        const btn = document.getElementById('mInstallApkBtn');
        const msg = document.getElementById('mUpdateStatusText');
        if ('progress' in payload) {
            if (btn) { btn.disabled = true; btn.textContent = payload.stage || 'Descargando APK...'; }
            if (msg) msg.textContent = payload.stage || 'Descargando APK...';
            return;
        }
        if (btn) {
            btn.disabled = false;
            btn.textContent = payload.ok ? 'Actualizar APK ahora' : 'Reintentar descarga APK';
        }
        if (!payload.ok) {
            if (msg) msg.textContent = payload.error || 'No se pudo descargar la actualización.';
            showToast(payload.error || 'Error al actualizar APK');
            const extra = document.getElementById('mBrowserApkFallbackBtn');
            if (extra) extra.style.display = 'inline-block';
        } else {
            if (msg) msg.textContent = 'Instalador abierto. Confirma la actualización en tu teléfono.';
            showToast('Instalador listo');
        }
    };

    async function resolveLatestAndroidRelease() {
        try {
            const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { cache: 'no-store' });
            if (res.ok) {
                const rel = await res.json();
                const apkAsset = (rel.assets || []).find(a => /\.apk$/i.test(a.name || ''));
                return {
                    tag: String(rel.tag_name || '').replace(/^v/i, ''),
                    apkUrl: (apkAsset && apkAsset.browser_download_url) || '',
                    apkDigest: (apkAsset && apkAsset.digest) || '',
                    releaseUrl: rel.html_url || `https://github.com/${REPO}/releases`,
                    body: String(rel.body || ''),
                };
            }
        } catch {}
        if (window.AndroidBridge?.checkLatestRelease) {
            try {
                const fallback = JSON.parse(window.AndroidBridge.checkLatestRelease());
                if (fallback.ok && fallback.tag_name) {
                    return {
                        tag: String(fallback.tag_name).replace(/^v/i, ''),
                        apkUrl: fallback.apkUrl || '',
                        apkDigest: '',
                        releaseUrl: fallback.releaseUrl || `https://github.com/${REPO}/releases`,
                        body: '',
                    };
                }
            } catch {}
        }
        throw new Error('No se pudo consultar GitHub Releases.');
    }

    async function checkAndroidUpdates(silent = true) {
        const banner = document.getElementById('mUpdateBanner');
        const updateBtn = document.getElementById('mBtnUpdate');
        try {
            if (!silent) showToast('Comprobando última versión en GitHub...');
            const rel = await resolveLatestAndroidRelease();
            const tag = rel.tag;
            const newer = Boolean(tag && isNewerSemver(tag, APP_VERSION));
            if (updateBtn) updateBtn.classList.toggle('has-update', newer);

            if (newer && banner) {
                const preview = rel.body.split('\n').map(s => s.replace(/^#+\s*/, '').trim()).filter(Boolean).slice(0, 2).join(' · ')
                    || 'Nueva actualización disponible en GitHub Releases.';
                banner.innerHTML = `
                    <span class="m-update-badge">Nueva actualización</span>
                    <h3>Kiroku v${escapeHtml(tag)} disponible</h3>
                    <p id="mUpdateStatusText">Instalada: v${escapeHtml(APP_VERSION)}. ${escapeHtml(preview)}</p>
                    <div class="m-update-btns">
                        <button type="button" class="primary" id="mInstallApkBtn">Actualizar APK ahora</button>
                        <button type="button" id="mDismissUpdBtn">Luego</button>
                    </div>
                    <button type="button" class="m-secondary-btn" id="mBrowserApkFallbackBtn" style="display:none;margin-top:8px;">Descargar APK desde el navegador</button>
                `;
                banner.style.display = 'block';
                const openInBrowser = () => {
                    const url = rel.apkUrl || rel.releaseUrl;
                    if (window.AndroidBridge?.openExternalUrl) window.AndroidBridge.openExternalUrl(url);
                    else window.open(url, '_blank');
                };
                document.getElementById('mBrowserApkFallbackBtn').onclick = openInBrowser;
                document.getElementById('mInstallApkBtn').onclick = () => {
                    if (rel.apkUrl && window.AndroidBridge?.downloadAndInstallApk) {
                        const msg = document.getElementById('mUpdateStatusText');
                        if (msg) msg.textContent = 'Iniciando descarga del APK...';
                        window.AndroidBridge.downloadAndInstallApk(rel.apkUrl, rel.apkDigest || '');
                    } else {
                        openInBrowser();
                    }
                };
                document.getElementById('mDismissUpdBtn').onclick = () => { banner.style.display = 'none'; };
            } else if (!silent) {
                if (banner) {
                    banner.innerHTML = `
                        <span class="m-update-badge">Actualizado · v${escapeHtml(APP_VERSION)}</span>
                        <h3>Ya tienes la última versión</h3>
                        <p>Estás ejecutando Kiroku v${escapeHtml(APP_VERSION)}.</p>
                        <div class="m-update-btns">
                            <button type="button" id="mOpenReleasesBtn">Ver publicaciones</button>
                            <button type="button" id="mDismissUpdBtn">Cerrar</button>
                        </div>
                    `;
                    banner.style.display = 'block';
                    document.getElementById('mOpenReleasesBtn').onclick = () => {
                        const url = rel.releaseUrl || `https://github.com/${REPO}/releases`;
                        if (window.AndroidBridge) window.AndroidBridge.openExternalUrl(url);
                        else window.open(url, '_blank');
                    };
                    document.getElementById('mDismissUpdBtn').onclick = () => { banner.style.display = 'none'; };
                }
                showToast(`Estás usando la última versión (v${APP_VERSION}).`);
            }
        } catch {
            if (!silent && banner) {
                banner.innerHTML = `
                    <span class="m-update-badge">Actualizaciones · v${escapeHtml(APP_VERSION)}</span>
                    <h3>No se pudo comprobar en este momento</h3>
                    <p>Comprueba tu conexión o abre GitHub Releases para descargar la última versión.</p>
                    <div class="m-update-btns">
                        <button type="button" class="primary" id="mOpenReleasesErrBtn">Abrir GitHub Releases</button>
                        <button type="button" id="mDismissUpdBtn">Cerrar</button>
                    </div>
                `;
                banner.style.display = 'block';
                document.getElementById('mOpenReleasesErrBtn').onclick = () => {
                    const url = `https://github.com/${REPO}/releases/latest`;
                    if (window.AndroidBridge?.openExternalUrl) window.AndroidBridge.openExternalUrl(url);
                    else window.open(url, '_blank');
                };
                document.getElementById('mDismissUpdBtn').onclick = () => { banner.style.display = 'none'; };
            }
        }
    }

    document.getElementById('mBtnUpdate')?.addEventListener('click', () => checkAndroidUpdates(false));

    catalogEl?.querySelectorAll('[data-tool]').forEach(btn => {
        btn.addEventListener('click', () => openTool(btn.getAttribute('data-tool')));
    });

    function openTool(tool) {
        releaseWorkspaceResources();
        currentTool = tool;
        lastResult = null;
        catalogEl.style.display = 'none';
        if (filesViewEl) filesViewEl.style.display = 'none';
        if (settingsViewEl) settingsViewEl.style.display = 'none';
        workspaceEl.style.display = 'block';
        const header = `<button type="button" class="m-back-btn" id="mBackBtn">← Todas las herramientas</button>`;

        if (tool === 'merge') return renderMerge(header);
        if (tool === 'split') return renderSplit(header);
        if (tool === 'edit-pdf') return renderEditPdf(header);
        if (tool === 'compress') return renderCompress(header);
        if (tool === 'images-to-pdf') return renderImagesToPdf(header);
        if (tool === 'pdf-to-images') return renderPdfToImages(header);
        if (tool === 'pdf-to-word') return renderPdfToWord(header);
        if (tool === 'ocr') return renderOcrTool(header);
        if (tool === 'image-resize') return renderImageResize(header);
        if (tool === 'image-ico') return renderImageIco(header);
        if (tool === 'image-format') return renderImageFormat(header);
        if (tool === 'remove-bg') return renderRemoveBg(header);
        if (tool?.startsWith('media-')) return renderMedia(header, tool.replace('media-', ''));
    }

    function bindBack() {
        document.getElementById('mBackBtn')?.addEventListener('click', goHome);
    }

    // Bridge nativo para Tesseract OCR offline
    window.__androidOcrResolve = (id, raw) => {
        if (!activeOcrRequest || activeOcrRequest.id !== id) return;
        let payload;
        try { payload = JSON.parse(raw); } catch { return; }
        if ('progress' in payload) {
            activeOcrRequest.onProgress?.(Number(payload.progress) || 0);
            return;
        }
        const cur = activeOcrRequest;
        activeOcrRequest = null;
        if (payload.ok) cur.resolve(payload);
        else cur.reject(new Error(payload.error || 'Error al ejecutar OCR local.'));
    };

    function runNativeOcrImage(imageBase64, lang, onProgress) {
        return new Promise((resolve, reject) => {
            if (!window.AndroidBridge?.recognizeOcrImage) {
                reject(new Error('El motor OCR local está disponible en el APK Android.'));
                return;
            }
            const id = `ocr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            activeOcrRequest = { id, resolve, reject, onProgress };
            try {
                window.AndroidBridge.recognizeOcrImage(id, lang || 'spa+eng', imageBase64);
            } catch (e) {
                activeOcrRequest = null;
                reject(e);
            }
        });
    }

    // 1. UNIR PDF
    function renderMerge(header) {
        let files = [];
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Unir PDF</h2>
                <p class="m-panel-desc">Combina de 2 a 20 PDF en tu teléfono sin conexión. Los archivos originales no se alteran.</p>
                ${helpBannerHtml('Añade varios PDF (hasta 80 MB por archivo), ajusta su orden con ↑ y ↓, y pulsa Unir. Funciona 100% sin Internet.')}
                <input type="file" id="mFileIn" accept=".pdf,application/pdf" multiple hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Seleccionar archivos PDF</button>
                <div class="m-list" id="mList"></div>
                <div class="m-field">
                    <label for="mOutName">Nombre del archivo</label>
                    <input id="mOutName" value="documentos_unidos.pdf">
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Unir archivos PDF</button>
                <button type="button" class="m-secondary-btn" id="mCancelBtn" style="display:none;">Cancelar</button>
                <div class="m-progress-bar" id="mProgWrap" style="display:none;"><div id="mProgFill"></div></div>
                <div id="mErr" class="m-error-box" style="display:none;"></div>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        bindReorderablePicker(files, 'pdf');
        const btn = document.getElementById('mRunBtn');
        const cancelBtn = document.getElementById('mCancelBtn');
        const progWrap = document.getElementById('mProgWrap');
        const progFill = document.getElementById('mProgFill');
        cancelBtn.onclick = () => cancelActiveJob();

        btn.onclick = async () => {
            if (files.length < 2 || files.length > 20) return showToolError('Selecciona entre 2 y 20 archivos PDF.');
            const job = beginJob();
            btn.disabled = true; btn.textContent = 'Uniendo PDF...';
            cancelBtn.style.display = 'block'; progWrap.style.display = 'block';
            progFill.style.width = '5%';
            try {
                const merged = await window.PDFLib.PDFDocument.create();
                for (let i = 0; i < files.length; i++) {
                    if (isJobCanceled(job)) throw new Error('Operación cancelada.');
                    btn.textContent = `Leyendo ${i + 1} / ${files.length}...`;
                    progFill.style.width = `${Math.round(((i + 0.5) / files.length) * 90)}%`;
                    const doc = await window.PDFLib.PDFDocument.load(await files[i].arrayBuffer());
                    const copied = await merged.copyPages(doc, doc.getPageIndices());
                    copied.forEach(p => merged.addPage(p));
                }
                if (isJobCanceled(job)) throw new Error('Operación cancelada.');
                const bytes = await merged.save();
                const pageCount = await verifyPdfOutput(bytes);
                let name = (document.getElementById('mOutName').value || 'unido.pdf').trim();
                if (!name.toLowerCase().endsWith('.pdf')) name += '.pdf';
                progFill.style.width = '100%';
                lastResult = { filename: name, mime: 'application/pdf', bytes };
                renderResultCard('mRes', `${pageCount} páginas combinadas`);
                showToast('¡PDF unido correctamente!');
            } catch (e) {
                showToolError(friendlyPdfError(e));
            } finally {
                btn.disabled = false; btn.textContent = 'Unir archivos PDF';
                cancelBtn.style.display = 'none';
            }
        };
    }

    // 2. DIVIDIR PDF
    function renderSplit(header) {
        let pdfFile = null;
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Dividir PDF</h2>
                <p class="m-panel-desc">Extrae rangos a un nuevo PDF o separa cada página en un ZIP sin conexión.</p>
                ${helpBannerHtml('Escribe rangos como "1-3, 5" o deja vacío para exportar todas las páginas (límite 80 MB). Tu PDF original permanece intacto.')}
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
                <button type="button" class="m-secondary-btn" id="mCancelBtn" style="display:none;">Cancelar</button>
                <div class="m-progress-bar" id="mProgWrap" style="display:none;"><div id="mProgFill"></div></div>
                <div id="mErr" class="m-error-box" style="display:none;"></div>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        bindSinglePdfPicker((file) => { pdfFile = file; });
        const btn = document.getElementById('mRunBtn');
        const cancelBtn = document.getElementById('mCancelBtn');
        const progWrap = document.getElementById('mProgWrap');
        const progFill = document.getElementById('mProgFill');
        cancelBtn.onclick = () => cancelActiveJob();

        btn.onclick = async () => {
            if (!pdfFile) return showToolError('Selecciona un PDF válido primero.');
            const job = beginJob();
            btn.disabled = true; btn.textContent = 'Procesando...';
            cancelBtn.style.display = 'block'; progWrap.style.display = 'block'; progFill.style.width = '10%';
            try {
                const src = await window.PDFLib.PDFDocument.load(await pdfFile.arrayBuffer());
                const indices = parsePageRange(document.getElementById('mRange').value, src.getPageCount());
                const mode = document.getElementById('mMode').value;
                const stem = pdfFile.name.replace(/\.pdf$/i, '');
                if (mode === 'extract' || indices.length === 1) {
                    const out = await window.PDFLib.PDFDocument.create();
                    const copied = await out.copyPages(src, indices);
                    copied.forEach(p => out.addPage(p));
                    const bytes = await out.save();
                    const count = await verifyPdfOutput(bytes);
                    progFill.style.width = '100%';
                    lastResult = { filename: `${stem}_dividido.pdf`, mime: 'application/pdf', bytes };
                    renderResultCard('mRes', `${count} páginas extraídas`);
                } else {
                    const zip = new window.JSZip();
                    for (let k = 0; k < indices.length; k++) {
                        if (isJobCanceled(job)) throw new Error('Operación cancelada.');
                        const idx = indices[k];
                        progFill.style.width = `${Math.round(((k + 1) / indices.length) * 90)}%`;
                        btn.textContent = `Página ${k + 1} / ${indices.length}...`;
                        const single = await window.PDFLib.PDFDocument.create();
                        const [p] = await single.copyPages(src, [idx]);
                        single.addPage(p);
                        zip.file(`${stem}_pag_${idx + 1}.pdf`, await single.save());
                    }
                    lastResult = { filename: `${stem}_paginas.zip`, mime: 'application/zip', bytes: await zip.generateAsync({ type: 'uint8array' }) };
                    progFill.style.width = '100%';
                    renderResultCard('mRes', `${indices.length} archivos PDF en ZIP`);
                }
                showToast('¡PDF dividido con éxito!');
            } catch (e) {
                showToolError(friendlyPdfError(e));
            } finally {
                btn.disabled = false; btn.textContent = 'Dividir PDF';
                cancelBtn.style.display = 'none';
            }
        };
    }

    // 3. EDITAR PDF (ZOOM, REORDEN, UNDO/REDO Y GUARDADO EXACTO)
    function renderEditPdf(header) {
        let rawBytes = null, pdfJsDoc = null, fileName = 'documento';
        let pos = 0, pageOrder = [], editMode = 'draw', strokeColor = '#dc2626', zoom = 1;
        let dirty = false, renderSeq = 0;
        const pageEdits = {}; // origIdx -> { rotation: 0, deleted: false, items: [], redo: [] }

        const getEdits = (origIdx) => {
            if (!pageEdits[origIdx]) pageEdits[origIdx] = { rotation: 0, deleted: false, items: [], redo: [] };
            return pageEdits[origIdx];
        };

        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Editar PDF</h2>
                <p class="m-panel-desc">Dibuja, firma, resalta, añade texto nuevo o reorganiza páginas sin conexión.</p>
                ${helpBannerHtml('Usa "Mover / Zoom" para desplazarte sin pintar por error. "Añadir texto" agrega texto encima del documento: no modifica ni borra texto subyacente como redacción de seguridad.')}
                <input type="file" id="mFileIn" accept=".pdf,application/pdf" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Seleccionar PDF para editar</button>
                <div id="mErr" class="m-error-box" style="display:none;"></div>

                <div id="mEditorArea" style="display:none;">
                    <div class="m-page-bar">
                        <button type="button" class="m-tool-chip" id="mPrevPg">◀</button>
                        <span id="mPgLabel">Pág. 1 / 1</span>
                        <button type="button" class="m-tool-chip" id="mNextPg">▶</button>
                    </div>
                    <div class="m-zoom-bar">
                        <div class="m-zoom-controls">
                            <button type="button" id="mZoomOut" aria-label="Alejar">−</button>
                            <button type="button" id="mZoomReset">100%</button>
                            <button type="button" id="mZoomIn" aria-label="Acercar">+</button>
                        </div>
                        <div class="m-zoom-controls">
                            <button type="button" id="mUndoEdit" title="Deshacer">↶ Deshacer</button>
                            <button type="button" id="mRedoEdit" title="Rehacer">↷ Rehacer</button>
                        </div>
                    </div>
                    <div class="m-editor-toolbar">
                        <button type="button" class="m-tool-chip active" data-em="draw">✎ Lápiz / Firma</button>
                        <button type="button" class="m-tool-chip" data-em="highlight">🖍 Resaltar</button>
                        <button type="button" class="m-tool-chip" data-em="text">T Añadir texto</button>
                        <button type="button" class="m-tool-chip" data-em="pan">🖐 Mover / Zoom</button>
                    </div>
                    <div class="m-organizer-bar">
                        <button type="button" class="m-tool-chip" id="mMovePgLeft">← Mover pág.</button>
                        <button type="button" class="m-tool-chip" id="mMovePgRight">Mover pág. →</button>
                        <button type="button" class="m-tool-chip" id="mRotPg">↻ Girar 90°</button>
                        <button type="button" class="m-tool-chip" id="mDelPg">🗑 Borrar pág.</button>
                    </div>
                    <div class="m-field" style="display:flex;gap:10px;align-items:center;">
                        <label for="mEditColor" style="margin:0;">Color de trazo/texto:</label>
                        <input id="mEditColor" type="color" value="#dc2626" style="width:48px;height:36px;padding:2px;">
                    </div>
                    <div class="m-editor-stage" id="mStage">
                        <div class="m-editor-canvas-wrap" id="mCanvasWrap">
                            <canvas id="mEditPdfCanvas"></canvas>
                            <canvas id="mEditOverlayCanvas"></canvas>
                        </div>
                    </div>
                    <button type="button" class="m-primary-btn" id="mSaveEditBtn">Guardar PDF editado</button>
                </div>
                <div id="mRes"></div>
            </div>`;
        bindBack();

        const stageEl = document.getElementById('mStage');
        const wrapEl = document.getElementById('mCanvasWrap');
        const ovCanvas = document.getElementById('mEditOverlayCanvas');

        const applyZoomStyle = () => {
            wrapEl.style.width = `${Math.round(zoom * 100)}%`;
            document.getElementById('mZoomReset').textContent = `${Math.round(zoom * 100)}%`;
        };

        editorUnsavedCheck = () => dirty && Boolean(rawBytes);

        document.getElementById('mEditColor').onchange = (e) => { strokeColor = e.target.value; };
        document.querySelectorAll('[data-em]').forEach(btn => {
            btn.onclick = () => {
                document.querySelectorAll('[data-em]').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                editMode = btn.getAttribute('data-em');
                stageEl.classList.toggle('pan-mode', editMode === 'pan');
                ovCanvas.style.pointerEvents = editMode === 'pan' ? 'none' : 'auto';
            };
        });

        document.getElementById('mZoomOut').onclick = () => { zoom = Math.max(0.75, +(zoom - 0.25).toFixed(2)); applyZoomStyle(); };
        document.getElementById('mZoomIn').onclick = () => { zoom = Math.min(2.5, +(zoom + 0.25).toFixed(2)); applyZoomStyle(); };
        document.getElementById('mZoomReset').onclick = () => { zoom = 1; applyZoomStyle(); };

        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = async () => {
            clearToolError();
            const f = fileIn.files?.[0];
            if (!f) return;
            try {
                validatePickedFile(f, 'pdf');
                await releaseActivePdfDoc();
                fileName = f.name.replace(/\.pdf$/i, '');
                rawBytes = new Uint8Array(await f.arrayBuffer());
                pdfJsDoc = await openPdfJs(rawBytes.slice());
                activePdfJsDoc = pdfJsDoc;
                pageOrder = Array.from({ length: pdfJsDoc.numPages }, (_, i) => i);
                pos = 0; zoom = 1; dirty = false;
                Object.keys(pageEdits).forEach(k => delete pageEdits[k]);
                applyZoomStyle();
                document.getElementById('mEditorArea').style.display = 'block';
                await renderCurrentEditPage();
            } catch (e) {
                rawBytes = null;
                showToolError(friendlyPdfError(e));
            } finally {
                fileIn.value = '';
            }
        };

        async function renderCurrentEditPage() {
            if (!pdfJsDoc || !pageOrder.length) return;
            const mySeq = ++renderSeq;
            const origIdx = pageOrder[pos];
            const ed = getEdits(origIdx);
            document.getElementById('mPgLabel').textContent = `Pág. ${pos + 1} / ${pageOrder.length}${ed.deleted ? ' (eliminada)' : ''}`;
            const page = await pdfJsDoc.getPage(origIdx + 1);
            if (mySeq !== renderSeq) return;
            const vp = page.getViewport({ scale: 1.5, rotation: (page.rotate + ed.rotation) % 360 });
            const pdfCanvas = document.getElementById('mEditPdfCanvas');
            pdfCanvas.width = ovCanvas.width = Math.max(1, Math.round(vp.width));
            pdfCanvas.height = ovCanvas.height = Math.max(1, Math.round(vp.height));
            await page.render({ canvasContext: pdfCanvas.getContext('2d'), viewport: vp }).promise;
            if (mySeq !== renderSeq) return;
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

        let activeStroke = null;
        const relPos = (ev) => {
            const r = ovCanvas.getBoundingClientRect();
            const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
            const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
            return [
                Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width))),
                Math.max(0, Math.min(1, (clientY - r.top) / Math.max(1, r.height))),
            ];
        };

        ovCanvas.addEventListener('pointerdown', (ev) => {
            if (!pdfJsDoc || editMode === 'pan') return;
            ev.preventDefault();
            ovCanvas.setPointerCapture(ev.pointerId);
            const [nx, ny] = relPos(ev);
            const ed = getEdits(pageOrder[pos]);
            if (editMode === 'text') {
                const txt = window.prompt('Escribe el texto nuevo a añadir:');
                if (txt && txt.trim()) {
                    ed.items.push({ type: 'text', x: nx, y: ny, text: txt.trim(), color: strokeColor });
                    ed.redo = [];
                    dirty = true;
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
            ed.redo = [];
            dirty = true;
            redrawOverlay(ovCanvas, ed.items);
        });
        ovCanvas.addEventListener('pointermove', (ev) => {
            if (!activeStroke) return;
            ev.preventDefault();
            activeStroke.pts.push(relPos(ev));
            redrawOverlay(ovCanvas, getEdits(pageOrder[pos]).items);
        });
        const endInput = () => { activeStroke = null; };
        ovCanvas.addEventListener('pointerup', endInput);
        ovCanvas.addEventListener('pointercancel', endInput);
        ovCanvas.addEventListener('lostpointercapture', endInput);

        document.getElementById('mPrevPg').onclick = async () => { if (pos > 0) { pos--; await renderCurrentEditPage(); } };
        document.getElementById('mNextPg').onclick = async () => { if (pos < pageOrder.length - 1) { pos++; await renderCurrentEditPage(); } };
        document.getElementById('mMovePgLeft').onclick = async () => {
            if (pos <= 0) return;
            [pageOrder[pos - 1], pageOrder[pos]] = [pageOrder[pos], pageOrder[pos - 1]];
            pos--; dirty = true;
            await renderCurrentEditPage();
        };
        document.getElementById('mMovePgRight').onclick = async () => {
            if (pos >= pageOrder.length - 1) return;
            [pageOrder[pos + 1], pageOrder[pos]] = [pageOrder[pos], pageOrder[pos + 1]];
            pos++; dirty = true;
            await renderCurrentEditPage();
        };
        document.getElementById('mRotPg').onclick = async () => {
            const ed = getEdits(pageOrder[pos]);
            if (ed.items.length) return showToast('Gira la página antes de añadir trazos, o pulsa Deshacer primero.');
            ed.rotation = (ed.rotation + 90) % 360;
            dirty = true;
            await renderCurrentEditPage();
        };
        document.getElementById('mDelPg').onclick = async () => {
            const ed = getEdits(pageOrder[pos]);
            ed.deleted = !ed.deleted;
            dirty = true;
            await renderCurrentEditPage();
        };
        document.getElementById('mUndoEdit').onclick = () => {
            const ed = getEdits(pageOrder[pos]);
            if (!ed.items.length) return;
            ed.redo.push(ed.items.pop());
            dirty = true;
            redrawOverlay(ovCanvas, ed.items);
        };
        document.getElementById('mRedoEdit').onclick = () => {
            const ed = getEdits(pageOrder[pos]);
            if (!ed.redo.length) return;
            ed.items.push(ed.redo.pop());
            dirty = true;
            redrawOverlay(ovCanvas, ed.items);
        };

        const performSave = async () => {
            if (!rawBytes) return false;
            const btn = document.getElementById('mSaveEditBtn');
            btn.disabled = true; btn.textContent = 'Guardando PDF...';
            clearToolError();
            try {
                const src = await window.PDFLib.PDFDocument.load(rawBytes);
                const out = await window.PDFLib.PDFDocument.create();
                const keepIndices = pageOrder.filter(origIdx => !getEdits(origIdx).deleted);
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
                        const crop = page.getCropBox?.() || { x: 0, y: 0, ...page.getSize() };
                        const placement = H.computeRotatedOverlayPlacement(crop, page.getRotation().angle);
                        const c = document.createElement('canvas');
                        c.width = placement.canvasWidth;
                        c.height = placement.canvasHeight;
                        redrawOverlay(c, ed.items);
                        const img = await out.embedPng(canvasToBytes(c, 'image/png'));
                        c.width = c.height = 0;
                        page.drawImage(img, {
                            x: placement.x,
                            y: placement.y,
                            width: placement.drawWidth,
                            height: placement.drawHeight,
                            rotate: window.PDFLib.degrees(placement.rotation),
                        });
                    }
                }
                const bytes = await out.save();
                const savedPages = await verifyPdfOutput(bytes);
                dirty = false;
                lastResult = { filename: `${fileName}_editado.pdf`, mime: 'application/pdf', bytes };
                renderResultCard('mRes', `${savedPages} páginas guardadas`);
                showToast('¡PDF editado guardado!');
                return true;
            } catch (e) {
                showToolError(friendlyPdfError(e));
                return false;
            } finally {
                btn.disabled = false; btn.textContent = 'Guardar PDF editado';
            }
        };

        editorSaveHandler = performSave;
        document.getElementById('mSaveEditBtn').onclick = performSave;
    }

    // 4. COMPRIMIR PDF
    function renderCompress(header) {
        let pdfFile = null;
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Comprimir PDF</h2>
                <p class="m-panel-desc">Reduce el tamaño del PDF en el teléfono sin conexión.</p>
                ${helpBannerHtml('"Suave" mantiene texto seleccionable. "Equilibrada" y "Máxima" convierten cada página a imagen comprimida para ahorrar más espacio, pero el texto deja de ser seleccionable.')}
                <input type="file" id="mFileIn" accept=".pdf,application/pdf" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Seleccionar PDF</button>
                <div id="mPickedName" class="m-panel-desc"></div>
                <div class="m-field">
                    <label for="mLevel">Nivel de compresión</label>
                    <select id="mLevel">
                        <option value="lossless">Suave (conserva texto seleccionable)</option>
                        <option value="medium" selected>Equilibrada (convierte páginas a imágenes, 130 DPI)</option>
                        <option value="high">Máxima (convierte páginas a imágenes, 96 DPI)</option>
                    </select>
                </div>
                <div class="m-warn-note" id="mCompressNote">Nota: los modos Equilibrada y Máxima rasterizan páginas como imágenes JPG (no conservan texto seleccionable).</div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Comprimir PDF</button>
                <button type="button" class="m-secondary-btn" id="mCancelBtn" style="display:none;">Cancelar</button>
                <div class="m-progress-bar" id="mProgWrap" style="display:none;"><div id="mProgFill"></div></div>
                <div id="mErr" class="m-error-box" style="display:none;"></div>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        bindSinglePdfPicker((file) => { pdfFile = file; });
        const levelEl = document.getElementById('mLevel');
        const noteEl = document.getElementById('mCompressNote');
        levelEl.onchange = () => {
            noteEl.style.display = levelEl.value === 'lossless' ? 'none' : 'block';
        };
        const btn = document.getElementById('mRunBtn');
        const cancelBtn = document.getElementById('mCancelBtn');
        const progWrap = document.getElementById('mProgWrap');
        const progFill = document.getElementById('mProgFill');
        cancelBtn.onclick = () => cancelActiveJob();

        btn.onclick = async () => {
            if (!pdfFile) return showToolError('Selecciona un PDF válido primero.');
            const job = beginJob();
            btn.disabled = true; btn.textContent = 'Comprimiendo...';
            cancelBtn.style.display = 'block'; progWrap.style.display = 'block'; progFill.style.width = '5%';
            let pdf = null;
            try {
                const rawBytes = new Uint8Array(await pdfFile.arrayBuffer());
                const level = levelEl.value;
                const stem = pdfFile.name.replace(/\.pdf$/i, '');
                let outBytes;
                if (level === 'lossless') {
                    const doc = await window.PDFLib.PDFDocument.load(rawBytes);
                    outBytes = await doc.save({ useObjectStreams: true });
                } else {
                    const dpi = level === 'high' ? 96 : 130;
                    const q = level === 'high' ? 0.58 : 0.76;
                    pdf = await openPdfJs(rawBytes.slice());
                    activePdfJsDoc = pdf;
                    const outDoc = await window.PDFLib.PDFDocument.create();
                    for (let p = 1; p <= pdf.numPages; p++) {
                        if (isJobCanceled(job)) throw new Error('Compresión cancelada.');
                        btn.textContent = `Página ${p} / ${pdf.numPages}...`;
                        progFill.style.width = `${Math.round((p / pdf.numPages) * 90)}%`;
                        const page = await pdf.getPage(p);
                        const vp = page.getViewport({ scale: dpi / 72 });
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.max(1, Math.round(vp.width));
                        canvas.height = Math.max(1, Math.round(vp.height));
                        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
                        const img = await outDoc.embedJpg(canvasToBytes(canvas, 'image/jpeg', q));
                        canvas.width = canvas.height = 0;
                        const origVp = page.getViewport({ scale: 1 });
                        const outPage = outDoc.addPage([origVp.width, origVp.height]);
                        outPage.drawImage(img, { x: 0, y: 0, width: origVp.width, height: origVp.height });
                    }
                    outBytes = await outDoc.save({ useObjectStreams: true });
                }
                if (outBytes.length > rawBytes.length) outBytes = rawBytes;
                await verifyPdfOutput(outBytes);
                progFill.style.width = '100%';
                const savedPct = Math.max(0, Math.round((1 - outBytes.length / rawBytes.length) * 100));
                lastResult = { filename: `${stem}_comprimido.pdf`, mime: 'application/pdf', bytes: outBytes };
                renderResultCard('mRes', `Ahorro del ${savedPct}% (original ${formatBytes(rawBytes.length)})`);
                showToast('¡PDF comprimido!');
            } catch (e) {
                showToolError(friendlyPdfError(e));
            } finally {
                if (pdf) await releaseActivePdfDoc();
                btn.disabled = false; btn.textContent = 'Comprimir PDF';
                cancelBtn.style.display = 'none';
            }
        };
    }

    // 5. IMÁGENES A PDF
    function renderImagesToPdf(header) {
        let images = [];
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Imágenes a PDF</h2>
                <p class="m-panel-desc">Combina fotos JPG, PNG o WebP en un PDF ordenado sin conexión.</p>
                ${helpBannerHtml('Puedes añadir hasta 30 imágenes (máx. 25 MB c/u). Las fotos gigantes se ajustan automáticamente a 4096 px para evitar cierres por memoria.')}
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
                <button type="button" class="m-secondary-btn" id="mCancelBtn" style="display:none;">Cancelar</button>
                <div class="m-progress-bar" id="mProgWrap" style="display:none;"><div id="mProgFill"></div></div>
                <div id="mErr" class="m-error-box" style="display:none;"></div>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        bindReorderablePicker(images, 'image');
        const btn = document.getElementById('mRunBtn');
        const cancelBtn = document.getElementById('mCancelBtn');
        const progWrap = document.getElementById('mProgWrap');
        const progFill = document.getElementById('mProgFill');
        cancelBtn.onclick = () => cancelActiveJob();

        btn.onclick = async () => {
            if (!images.length || images.length > 30) return showToolError('Selecciona entre 1 y 30 imágenes.');
            const job = beginJob();
            btn.disabled = true; btn.textContent = 'Creando PDF...';
            cancelBtn.style.display = 'block'; progWrap.style.display = 'block';
            try {
                const pdf = await window.PDFLib.PDFDocument.create();
                const pageSize = document.getElementById('mPageSize').value;
                for (let i = 0; i < images.length; i++) {
                    if (isJobCanceled(job)) throw new Error('Operación cancelada.');
                    btn.textContent = `Imagen ${i + 1} / ${images.length}...`;
                    progFill.style.width = `${Math.round(((i + 1) / images.length) * 90)}%`;
                    const { bitmap } = await loadBitmapBounded(images[i], 2600);
                    const canvas = document.createElement('canvas');
                    canvas.width = bitmap.width; canvas.height = bitmap.height;
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(bitmap, 0, 0);
                    const embedded = await pdf.embedJpg(canvasToBytes(canvas, 'image/jpeg', 0.90));
                    let pw, ph;
                    if (pageSize === 'auto') {
                        const s = Math.min(1, 842 / Math.max(bitmap.width, bitmap.height));
                        pw = bitmap.width * s; ph = bitmap.height * s;
                    } else if (pageSize === 'letter') {
                        [pw, ph] = bitmap.width > bitmap.height ? [792, 612] : [612, 792];
                    } else {
                        [pw, ph] = bitmap.width > bitmap.height ? [842, 595] : [595, 842];
                    }
                    const margin = pageSize === 'auto' ? 0 : 24;
                    const fit = Math.min((pw - 2 * margin) / bitmap.width, (ph - 2 * margin) / bitmap.height);
                    const dw = bitmap.width * fit, dh = bitmap.height * fit;
                    const page = pdf.addPage([pw, ph]);
                    page.drawImage(embedded, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
                    bitmap.close?.();
                    canvas.width = canvas.height = 0;
                }
                const bytes = await pdf.save();
                const count = await verifyPdfOutput(bytes);
                progFill.style.width = '100%';
                lastResult = { filename: 'imagenes_a_pdf.pdf', mime: 'application/pdf', bytes };
                renderResultCard('mRes', `${count} páginas creadas`);
                showToast('¡PDF creado!');
            } catch (e) {
                showToolError(e.message || 'Error al crear el PDF');
            } finally {
                btn.disabled = false; btn.textContent = 'Crear PDF';
                cancelBtn.style.display = 'none';
            }
        };
    }

    // 6. PDF A IMÁGENES
    function renderPdfToImages(header) {
        let pdfFile = null;
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>PDF a JPG / PNG</h2>
                <p class="m-panel-desc">Exporta cada página de tu PDF como JPG o PNG sin conexión.</p>
                ${helpBannerHtml('Para documentos largos usa 120 o 150 DPI para cuidar memoria y batería. Puedes cancelar en cualquier momento.')}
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
                <button type="button" class="m-secondary-btn" id="mCancelBtn" style="display:none;">Cancelar</button>
                <div class="m-progress-bar" id="mProgWrap" style="display:none;"><div id="mProgFill"></div></div>
                <div id="mErr" class="m-error-box" style="display:none;"></div>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        bindSinglePdfPicker((file) => { pdfFile = file; });
        const btn = document.getElementById('mRunBtn');
        const cancelBtn = document.getElementById('mCancelBtn');
        const progWrap = document.getElementById('mProgWrap');
        const progFill = document.getElementById('mProgFill');
        cancelBtn.onclick = () => cancelActiveJob();

        btn.onclick = async () => {
            if (!pdfFile) return showToolError('Selecciona un PDF válido.');
            const job = beginJob();
            btn.disabled = true; btn.textContent = 'Renderizando...';
            cancelBtn.style.display = 'block'; progWrap.style.display = 'block';
            let pdf = null;
            try {
                const fmt = document.getElementById('mImgFmt').value;
                const dpi = Number(document.getElementById('mDpi').value);
                pdf = await openPdfJs(new Uint8Array(await pdfFile.arrayBuffer()));
                activePdfJsDoc = pdf;
                const stem = pdfFile.name.replace(/\.pdf$/i, '');
                const mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
                const renderPage = async (p) => {
                    const page = await pdf.getPage(p);
                    const vp = page.getViewport({ scale: dpi / 72 });
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.max(1, Math.round(vp.width));
                    canvas.height = Math.max(1, Math.round(vp.height));
                    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
                    const out = canvasToBytes(canvas, mime, 0.92);
                    canvas.width = canvas.height = 0;
                    return out;
                };
                if (pdf.numPages === 1) {
                    progFill.style.width = '75%';
                    lastResult = { filename: `${stem}_pag_1.${fmt}`, mime, bytes: await renderPage(1) };
                    renderResultCard('mRes', `1 imagen ${fmt.toUpperCase()}`);
                } else {
                    const zip = new window.JSZip();
                    for (let p = 1; p <= pdf.numPages; p++) {
                        if (isJobCanceled(job)) throw new Error('Exportación cancelada.');
                        btn.textContent = `Página ${p} / ${pdf.numPages}...`;
                        progFill.style.width = `${Math.round((p / pdf.numPages) * 90)}%`;
                        zip.file(`${stem}_pagina_${String(p).padStart(3, '0')}.${fmt}`, await renderPage(p));
                    }
                    lastResult = { filename: `${stem}_imagenes.zip`, mime: 'application/zip', bytes: await zip.generateAsync({ type: 'uint8array' }) };
                    renderResultCard('mRes', `${pdf.numPages} imágenes ${fmt.toUpperCase()} en ZIP`);
                }
                progFill.style.width = '100%';
                showToast('¡Imágenes exportadas!');
            } catch (e) {
                showToolError(friendlyPdfError(e));
            } finally {
                if (pdf) await releaseActivePdfDoc();
                btn.disabled = false; btn.textContent = 'Exportar páginas';
                cancelBtn.style.display = 'none';
            }
        };
    }

    function extractStructuredPageLines(textItems) {
        const rows = [];
        let lastY = null;
        let curRow = [];
        for (const item of textItems || []) {
            if (!item.str) continue;
            const y = Math.round(item.transform?.[5] || 0);
            if (lastY !== null && Math.abs(y - lastY) > 5) {
                if (curRow.length) rows.push({ y: lastY, text: curRow.join(' ').replace(/\s+/g, ' ').trim() });
                curRow = [];
            }
            lastY = y;
            curRow.push(item.str);
        }
        if (curRow.length) rows.push({ y: lastY, text: curRow.join(' ').replace(/\s+/g, ' ').trim() });
        const paras = [];
        let buf = '';
        for (let i = 0; i < rows.length; i++) {
            const line = rows[i].text;
            if (!line) continue;
            const prevY = i > 0 ? rows[i - 1].y : null;
            const bigGap = prevY !== null && Math.abs(prevY - rows[i].y) > 18;
            if (bigGap && buf) {
                paras.push(buf);
                buf = line;
            } else {
                buf = buf ? `${buf} ${line}` : line;
            }
        }
        if (buf) paras.push(buf);
        return paras.join('\n');
    }

    // 7. PDF A WORD (.DOCX OFFLINE CON OCR LOCAL INTEGRADO)
    function renderPdfToWord(header) {
        let pdfFile = null;
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>PDF a Word (.docx)</h2>
                <p class="m-panel-desc">Extrae texto editable, conserva diseño como réplica visual o aplica OCR local sin Internet.</p>
                ${helpBannerHtml('Usa "Texto editable" para PDFs digitales. Si tu PDF es un escaneo, usa "OCR local" (incluye español e inglés integrados en la app, sin descargar modelos). No garantiza reconstruir tablas complejas ni escritura a mano.')}
                <input type="file" id="mFileIn" accept=".pdf,application/pdf" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Seleccionar PDF</button>
                <div id="mPickedName" class="m-panel-desc"></div>
                <div class="m-field">
                    <label for="mWordMode">Modo de conversión</label>
                    <select id="mWordMode">
                        <option value="text" selected>Texto editable (PDF digital)</option>
                        <option value="replica">Réplica visual (páginas como imagen)</option>
                        <option value="ocr">OCR local offline (PDF escaneado · ES/EN)</option>
                    </select>
                </div>
                <div id="mWordOcrOpts" style="display:none;">
                    <div class="m-field">
                        <label for="mOcrLang">Idioma de OCR</label>
                        <select id="mOcrLang">
                            <option value="spa+eng" selected>Español + Inglés</option>
                            <option value="spa">Solo Español</option>
                            <option value="eng">Solo Inglés</option>
                        </select>
                    </div>
                    <div class="m-field">
                        <label for="mOcrRange">Páginas para OCR (ej. 1-5 o vacío = todas)</label>
                        <input id="mOcrRange" placeholder="Todas las páginas">
                    </div>
                </div>
                <div id="mWordNote" class="m-warn-note" style="display:none;"></div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Convertir a Word (.docx)</button>
                <button type="button" class="m-secondary-btn" id="mCancelBtn" style="display:none;">Cancelar</button>
                <div class="m-progress-bar" id="mProgWrap" style="display:none;"><div id="mProgFill"></div></div>
                <div id="mErr" class="m-error-box" style="display:none;"></div>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        bindSinglePdfPicker((file) => { pdfFile = file; });

        const modeEl = document.getElementById('mWordMode');
        const ocrOpts = document.getElementById('mWordOcrOpts');
        const wordNote = document.getElementById('mWordNote');
        const syncModeUi = () => {
            ocrOpts.style.display = modeEl.value === 'ocr' ? 'block' : 'none';
            if (modeEl.value === 'replica') {
                wordNote.textContent = 'Aviso: la réplica visual inserta imágenes de alta fidelidad (mantiene orientaciones), por lo que el texto dentro de las páginas no es editable.';
                wordNote.style.display = 'block';
            } else if (modeEl.value === 'ocr') {
                wordNote.textContent = 'OCR local Tesseract (español e inglés sin red). Funciona mejor con texto impreso nítido; tablas complejas o letra manuscrita pueden requerir revisión manual.';
                wordNote.style.display = 'block';
            } else {
                wordNote.style.display = 'none';
            }
        };
        modeEl.onchange = syncModeUi;

        const btn = document.getElementById('mRunBtn');
        const cancelBtn = document.getElementById('mCancelBtn');
        const progWrap = document.getElementById('mProgWrap');
        const progFill = document.getElementById('mProgFill');
        cancelBtn.onclick = () => cancelActiveJob();

        btn.onclick = async () => {
            if (!pdfFile) return showToolError('Selecciona un PDF válido.');
            const job = beginJob();
            btn.disabled = true; btn.textContent = 'Generando .docx...';
            cancelBtn.style.display = 'block'; progWrap.style.display = 'block'; progFill.style.width = '5%';
            let pdf = null;
            try {
                const mode = modeEl.value;
                pdf = await openPdfJs(new Uint8Array(await pdfFile.arrayBuffer()));
                activePdfJsDoc = pdf;
                const stem = pdfFile.name.replace(/\.pdf$/i, '');
                const pageIndices = mode === 'ocr'
                    ? parsePageRange(document.getElementById('mOcrRange').value, pdf.numPages)
                    : Array.from({ length: pdf.numPages }, (_, i) => i);

                const pagesData = [];
                let totalChars = 0;

                for (let idxPos = 0; idxPos < pageIndices.length; idxPos++) {
                    if (isJobCanceled(job)) throw new Error('Conversión cancelada.');
                    const p = pageIndices[idxPos] + 1;
                    const page = await pdf.getPage(p);
                    if (mode === 'text') {
                        btn.textContent = `Leyendo texto ${idxPos + 1} / ${pageIndices.length}...`;
                        progFill.style.width = `${Math.round(((idxPos + 1) / pageIndices.length) * 90)}%`;
                        const tc = await page.getTextContent();
                        const pageText = extractStructuredPageLines(tc.items);
                        totalChars += pageText.trim().length;
                        pagesData.push({ kind: 'text', text: pageText });
                    } else if (mode === 'replica') {
                        btn.textContent = `Renderizando ${idxPos + 1} / ${pageIndices.length}...`;
                        progFill.style.width = `${Math.round(((idxPos + 1) / pageIndices.length) * 90)}%`;
                        const vp = page.getViewport({ scale: 150 / 72 });
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.max(1, Math.round(vp.width));
                        canvas.height = Math.max(1, Math.round(vp.height));
                        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
                        const imgBytes = canvasToBytes(canvas, 'image/jpeg', 0.88);
                        const wPx = canvas.width, hPx = canvas.height;
                        canvas.width = canvas.height = 0;
                        pagesData.push({ kind: 'image', imgBytes, widthPx: wPx, heightPx: hPx });
                    } else {
                        btn.textContent = `OCR pág. ${p} (${idxPos + 1} / ${pageIndices.length})...`;
                        const vp = page.getViewport({ scale: 200 / 72 });
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.max(1, Math.round(vp.width));
                        canvas.height = Math.max(1, Math.round(vp.height));
                        const ctx = canvas.getContext('2d');
                        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
                        await page.render({ canvasContext: ctx, viewport: vp }).promise;
                        const b64 = bytesToBase64(canvasToBytes(canvas, 'image/jpeg', 0.90));
                        canvas.width = canvas.height = 0;
                        const ocrRes = await runNativeOcrImage(b64, document.getElementById('mOcrLang').value, (subPct) => {
                            const overall = Math.round(((idxPos + (subPct / 100)) / pageIndices.length) * 90);
                            progFill.style.width = `${Math.min(95, Math.max(5, overall))}%`;
                        });
                        const txt = String(ocrRes.text || '').trim();
                        totalChars += txt.length;
                        pagesData.push({ kind: 'text', text: txt || `[Sin texto detectado en página ${p}]` });
                    }
                }

                if ((mode === 'text' || mode === 'ocr') && !totalChars) {
                    throw new Error(mode === 'text'
                        ? 'Este PDF parece escaneado y no contiene texto digital. Cambia el modo a "OCR local" o "Réplica visual".'
                        : 'No se reconoció texto legible en las páginas elegidas.');
                }

                const docxBytes = await H.buildDocxFromPages(pagesData);
                progFill.style.width = '100%';
                lastResult = { filename: `${stem}.docx`, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: docxBytes };
                renderResultCard('mRes', `${pageIndices.length} páginas convertidas (${mode === 'ocr' ? 'OCR local' : mode === 'replica' ? 'réplica visual' : 'texto editable'})`);
                showToast('¡Word (.docx) generado!');
            } catch (e) {
                showToolError(friendlyPdfError(e));
            } finally {
                if (pdf) await releaseActivePdfDoc();
                btn.disabled = false; btn.textContent = 'Convertir a Word (.docx)';
                cancelBtn.style.display = 'none';
            }
        };
    }

    // 7B. OCR LOCAL INDEPENDIENTE (PDF ESCANEADO O FOTO -> .DOCX / .TXT)
    function renderOcrTool(header) {
        let pickedFile = null;
        let isPdf = false;
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>OCR a Texto / Word</h2>
                <p class="m-panel-desc">Reconoce texto de fotos o PDFs escaneados directo en tu teléfono sin conexión ni servidores.</p>
                ${helpBannerHtml('Modelos incluidos en la app (Español e Inglés). Úsalo en documentos impresos nítidos; no garantiza reconstruir tablas exactas ni escritura manuscrita.')}
                <input type="file" id="mFileIn" accept=".pdf,application/pdf,image/*" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Elegir imagen o PDF escaneado</button>
                <div id="mPickedName" class="m-panel-desc"></div>
                <div class="m-field">
                    <label for="mOcrLang">Idioma del documento</label>
                    <select id="mOcrLang">
                        <option value="spa+eng" selected>Español + Inglés</option>
                        <option value="spa">Español</option>
                        <option value="eng">Inglés</option>
                    </select>
                </div>
                <div class="m-field" id="mOcrRangeWrap" style="display:none;">
                    <label for="mOcrRange">Páginas a procesar (ej. 1-3, 5 o vacío = todas)</label>
                    <input id="mOcrRange" placeholder="Todas las páginas">
                </div>
                <div class="m-field">
                    <label for="mOcrOutFmt">Formato de salida</label>
                    <select id="mOcrOutFmt">
                        <option value="docx" selected>Documento Word (.docx)</option>
                        <option value="txt">Texto plano (.txt)</option>
                    </select>
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Extraer texto con OCR</button>
                <button type="button" class="m-secondary-btn" id="mCancelBtn" style="display:none;">Cancelar OCR</button>
                <div class="m-progress-bar" id="mProgWrap" style="display:none;"><div id="mProgFill"></div></div>
                <textarea id="mOcrTextPreview" class="m-ocr-preview" style="display:none;" readonly aria-label="Vista previa del texto reconocido"></textarea>
                <div id="mErr" class="m-error-box" style="display:none;"></div>
                <div id="mRes"></div>
            </div>`;
        bindBack();

        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = () => {
            clearToolError();
            const f = fileIn.files?.[0] || null;
            if (!f) return;
            const lowerName = (f.name || '').toLowerCase();
            isPdf = lowerName.endsWith('.pdf') || f.type === 'application/pdf';
            try {
                validatePickedFile(f, isPdf ? 'pdf' : 'image');
                pickedFile = f;
                document.getElementById('mPickedName').textContent = `Archivo: ${f.name} (${formatBytes(f.size)})`;
                document.getElementById('mOcrRangeWrap').style.display = isPdf ? 'block' : 'none';
            } catch (e) {
                pickedFile = null;
                document.getElementById('mPickedName').textContent = '';
                showToolError(e.message);
            }
        };

        const btn = document.getElementById('mRunBtn');
        const cancelBtn = document.getElementById('mCancelBtn');
        const progWrap = document.getElementById('mProgWrap');
        const progFill = document.getElementById('mProgFill');
        const previewEl = document.getElementById('mOcrTextPreview');
        cancelBtn.onclick = () => cancelActiveJob();

        btn.onclick = async () => {
            if (!pickedFile) return showToolError('Elige primero una foto o PDF escaneado.');
            const job = beginJob();
            btn.disabled = true; btn.textContent = 'Analizando con OCR local...';
            cancelBtn.style.display = 'block'; progWrap.style.display = 'block'; progFill.style.width = '5%';
            let pdf = null;
            try {
                const lang = document.getElementById('mOcrLang').value;
                const outFmt = document.getElementById('mOcrOutFmt').value;
                const stem = pickedFile.name.replace(/\.[^.]+$/, '');
                const pagesData = [];

                if (isPdf) {
                    pdf = await openPdfJs(new Uint8Array(await pickedFile.arrayBuffer()));
                    activePdfJsDoc = pdf;
                    const indices = parsePageRange(document.getElementById('mOcrRange').value, pdf.numPages);
                    for (let idxPos = 0; idxPos < indices.length; idxPos++) {
                        if (isJobCanceled(job)) throw new Error('OCR cancelado.');
                        const p = indices[idxPos] + 1;
                        btn.textContent = `OCR página ${p} (${idxPos + 1} / ${indices.length})...`;
                        const page = await pdf.getPage(p);
                        const vp = page.getViewport({ scale: 200 / 72 });
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.max(1, Math.round(vp.width));
                        canvas.height = Math.max(1, Math.round(vp.height));
                        const ctx = canvas.getContext('2d');
                        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
                        await page.render({ canvasContext: ctx, viewport: vp }).promise;
                        const b64 = bytesToBase64(canvasToBytes(canvas, 'image/jpeg', 0.90));
                        canvas.width = canvas.height = 0;
                        const res = await runNativeOcrImage(b64, lang, (subPct) => {
                            progFill.style.width = `${Math.min(95, Math.round(((idxPos + subPct / 100) / indices.length) * 90))}%`;
                        });
                        pagesData.push({ kind: 'text', text: String(res.text || '').trim() });
                    }
                } else {
                    const { bitmap } = await loadBitmapBounded(pickedFile, 2400);
                    const c = document.createElement('canvas');
                    c.width = bitmap.width; c.height = bitmap.height;
                    const ctx = c.getContext('2d');
                    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
                    ctx.drawImage(bitmap, 0, 0);
                    bitmap.close?.();
                    const b64 = bytesToBase64(canvasToBytes(c, 'image/jpeg', 0.92));
                    c.width = c.height = 0;
                    const res = await runNativeOcrImage(b64, lang, (pct) => {
                        progFill.style.width = `${Math.max(5, Math.min(95, pct))}%`;
                    });
                    pagesData.push({ kind: 'text', text: String(res.text || '').trim() });
                }

                const combinedText = pagesData.map(p => p.text).filter(Boolean).join('\n\n');
                if (!combinedText) throw new Error('No se detectó texto legible en el archivo.');
                previewEl.value = combinedText;
                previewEl.style.display = 'block';
                progFill.style.width = '100%';

                if (outFmt === 'txt') {
                    const bytes = new TextEncoder().encode(combinedText);
                    lastResult = { filename: `${stem}_ocr.txt`, mime: 'text/plain', bytes };
                    renderResultCard('mRes', `${combinedText.length} caracteres extraídos`);
                } else {
                    const bytes = await H.buildDocxFromPages(pagesData);
                    lastResult = { filename: `${stem}_ocr.docx`, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes };
                    renderResultCard('mRes', `${pagesData.length} páginas reconocidas a Word`);
                }
                showToast('¡OCR completado!');
            } catch (e) {
                showToolError(friendlyPdfError(e));
            } finally {
                if (pdf) await releaseActivePdfDoc();
                btn.disabled = false; btn.textContent = 'Extraer texto con OCR';
                cancelBtn.style.display = 'none';
            }
        };
    }

    // 8. REDIMENSIONAR, RECORTAR Y COMPRIMIR IMAGEN
    function renderImageResize(header) {
        let imgBitmap = null, fileName = 'imagen';
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Redimensionar y Recortar</h2>
                <p class="m-panel-desc">Ajusta resolución, aplica recorte centrado y reduce peso con vista previa antes de guardar.</p>
                ${helpBannerHtml('Límite máximo: 4096 px por lado para cuidar la memoria del teléfono. La imagen original permanece intacta.')}
                <input type="file" id="mFileIn" accept="image/*" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Elegir imagen</button>
                <canvas id="mPreviewCanvas" class="m-canvas-preview" style="display:none;"></canvas>
                <div class="m-field">
                    <label for="mCropRatio">Recorte</label>
                    <select id="mCropRatio">
                        <option value="orig" selected>Sin recortar (proporción original)</option>
                        <option value="1:1">Cuadrado 1:1</option>
                        <option value="16:9">Panorámico 16:9</option>
                        <option value="4:3">Clásico 4:3</option>
                    </select>
                </div>
                <div class="m-field" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                    <div><label for="mImgW">Ancho (px)</label><input id="mImgW" type="number" min="16" max="4096"></div>
                    <div><label for="mImgH">Alto (px)</label><input id="mImgH" type="number" min="16" max="4096"></div>
                </div>
                <label class="m-ico-check" style="margin-top:10px;"><input type="checkbox" id="mLockAspect" checked> Mantener proporción</label>
                <div class="m-field">
                    <label for="mImgFmt">Formato de salida</label>
                    <select id="mImgFmt">
                        <option value="jpg" selected>JPG (ligero)</option>
                        <option value="webp">WebP (moderno)</option>
                        <option value="png">PNG (sin pérdida)</option>
                    </select>
                </div>
                <div class="m-field">
                    <label for="mImgQual">Calidad JPG/WebP: <span id="mQualVal">85</span>%</label>
                    <input type="range" id="mImgQual" min="40" max="100" value="85">
                </div>
                <div id="mErr" class="m-error-box" style="display:none;"></div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Aplicar y generar imagen</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();

        const preview = document.getElementById('mPreviewCanvas');
        const wIn = document.getElementById('mImgW');
        const hIn = document.getElementById('mImgH');
        const ratioEl = document.getElementById('mCropRatio');
        const lockEl = document.getElementById('mLockAspect');
        document.getElementById('mImgQual').oninput = (e) => { document.getElementById('mQualVal').textContent = e.target.value; };

        const getCropRect = () => {
            if (!imgBitmap) return { sx: 0, sy: 0, sw: 0, sh: 0 };
            const iw = imgBitmap.width, ih = imgBitmap.height;
            const r = ratioEl.value;
            if (r === 'orig') return { sx: 0, sy: 0, sw: iw, sh: ih };
            const [rw, rh] = r.split(':').map(Number);
            const target = rw / rh;
            const cur = iw / ih;
            if (cur > target) {
                const sw = Math.round(ih * target);
                return { sx: Math.floor((iw - sw) / 2), sy: 0, sw, sh: ih };
            }
            const sh = Math.round(iw / target);
            return { sx: 0, sy: Math.floor((ih - sh) / 2), sw: iw, sh };
        };

        const renderPreview = () => {
            if (!imgBitmap) return;
            const { sx, sy, sw, sh } = getCropRect();
            preview.width = sw; preview.height = sh;
            preview.getContext('2d').drawImage(imgBitmap, sx, sy, sw, sh, 0, 0, sw, sh);
        };

        bindImagePreviewPicker(preview, (bmp, stem) => {
            imgBitmap?.close?.();
            imgBitmap = bmp;
            fileName = stem;
            wIn.value = bmp.width;
            hIn.value = bmp.height;
            renderPreview();
        });

        ratioEl.onchange = () => {
            if (!imgBitmap) return;
            const { sw, sh } = getCropRect();
            wIn.value = sw; hIn.value = sh;
            renderPreview();
        };
        wIn.oninput = () => {
            if (!imgBitmap || !lockEl.checked) return;
            const { sw, sh } = getCropRect();
            const nw = Math.max(16, Math.min(MAX_IMAGE_DIM, Number(wIn.value) || sw));
            hIn.value = Math.max(16, Math.round(nw * sh / Math.max(1, sw)));
        };
        hIn.oninput = () => {
            if (!imgBitmap || !lockEl.checked) return;
            const { sw, sh } = getCropRect();
            const nh = Math.max(16, Math.min(MAX_IMAGE_DIM, Number(hIn.value) || sh));
            wIn.value = Math.max(16, Math.round(nh * sw / Math.max(1, sh)));
        };

        document.getElementById('mRunBtn').onclick = () => {
            if (!imgBitmap) return showToolError('Elige una imagen primero.');
            const tw = Math.max(16, Math.min(MAX_IMAGE_DIM, Number(wIn.value) || imgBitmap.width));
            const th = Math.max(16, Math.min(MAX_IMAGE_DIM, Number(hIn.value) || imgBitmap.height));
            const fmt = document.getElementById('mImgFmt').value;
            const q = Number(document.getElementById('mImgQual').value) / 100;
            const { sx, sy, sw, sh } = getCropRect();
            const work = document.createElement('canvas');
            work.width = tw; work.height = th;
            const ctx = work.getContext('2d');
            if (fmt === 'jpg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, tw, th); }
            ctx.drawImage(imgBitmap, sx, sy, sw, sh, 0, 0, tw, th);
            const mime = fmt === 'png' ? 'image/png' : fmt === 'webp' ? 'image/webp' : 'image/jpeg';
            lastResult = { filename: `${fileName}_${tw}x${th}.${fmt}`, mime, bytes: canvasToBytes(work, mime, q) };
            work.width = work.height = 0;
            renderResultCard('mRes', `${fmt.toUpperCase()} · ${tw}×${th} px`);
            showToast('¡Imagen redimensionada!');
        };
    }

    // 9. IMAGEN A .ICO
    function renderImageIco(header) {
        let imgBitmap = null, fileName = 'icono';
        const sizesList = [16, 24, 32, 48, 64, 128, 256];
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Imagen a .ICO</h2>
                <p class="m-panel-desc">Crea un archivo .ICO con las resoluciones de Windows que marques sin conexión.</p>
                ${helpBannerHtml('Para mejor nitidez usa PNG con transparencia o logotipo cuadrado. No sobrescribe la imagen original.')}
                <input type="file" id="mFileIn" accept="image/*" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Elegir imagen</button>
                <canvas id="mPreviewCanvas" class="m-canvas-preview" style="display:none;"></canvas>
                <div class="m-field">
                    <label>Tamaños incluidos:</label>
                    <div class="m-ico-checks">
                        ${sizesList.map(s => `<label class="m-ico-check"><input type="checkbox" class="mIcoSz" value="${s}" checked> ${s}px</label>`).join('')}
                    </div>
                </div>
                <div id="mErr" class="m-error-box" style="display:none;"></div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Generar icono .ICO</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const canvas = document.getElementById('mPreviewCanvas');
        bindImagePreviewPicker(canvas, (bmp, stem) => { imgBitmap?.close?.(); imgBitmap = bmp; fileName = stem; });
        document.getElementById('mRunBtn').onclick = () => {
            if (!imgBitmap) return showToolError('Elige una imagen primero.');
            const sizes = Array.from(document.querySelectorAll('.mIcoSz:checked')).map(c => Number(c.value));
            if (!sizes.length) return showToolError('Marca al menos un tamaño.');

            const frames = sizes.map(sz => {
                const c = document.createElement('canvas');
                c.width = sz; c.height = sz;
                const ctx = c.getContext('2d');
                const scale = Math.min(sz / imgBitmap.width, sz / imgBitmap.height);
                const dw = imgBitmap.width * scale, dh = imgBitmap.height * scale;
                ctx.drawImage(imgBitmap, (sz - dw) / 2, (sz - dh) / 2, dw, dh);
                const pngBytes = canvasToBytes(c, 'image/png');
                c.width = c.height = 0;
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

    // 10. CONVERTIR FORMATO DE IMAGEN
    function renderImageFormat(header) {
        let imgBitmap = null, fileName = 'imagen';
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>JPG a PNG / WebP / BMP</h2>
                <p class="m-panel-desc">Convierte formato de imagen localmente respetando orientación.</p>
                ${helpBannerHtml('PNG conserva transparencia; JPG y BMP rellenan fondos transparentes en blanco. Máximo 25 MB / 4096 px.')}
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
                <div id="mErr" class="m-error-box" style="display:none;"></div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Convertir imagen</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const canvas = document.getElementById('mPreviewCanvas');
        document.getElementById('mImgQual').oninput = (e) => { document.getElementById('mQualVal').textContent = e.target.value; };
        bindImagePreviewPicker(canvas, (bmp, stem) => { imgBitmap?.close?.(); imgBitmap = bmp; fileName = stem; });
        document.getElementById('mRunBtn').onclick = () => {
            if (!imgBitmap) return showToolError('Elige una imagen primero.');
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
                const bmpBytes = encodeBmp24(work);
                work.width = work.height = 0;
                lastResult = { filename: `${fileName}.bmp`, mime: 'image/bmp', bytes: bmpBytes };
                renderResultCard('mRes', `BMP ${imgBitmap.width}×${imgBitmap.height}`);
                return showToast('¡Imagen BMP lista!');
            }
            const mime = fmt === 'jpg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png';
            const outBytes = canvasToBytes(work, mime, q);
            work.width = work.height = 0;
            lastResult = { filename: `${fileName}.${fmt}`, mime, bytes: outBytes };
            renderResultCard('mRes', `${fmt.toUpperCase()} ${imgBitmap.width}×${imgBitmap.height}`);
            showToast('¡Imagen convertida!');
        };
    }

    // 11. QUITAR FONDO POR COLOR
    function renderRemoveBg(header) {
        let imgBitmap = null, fileName = 'recorte', pickedRgb = null;
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>Quitar Fondo por Color</h2>
                <p class="m-panel-desc">Toca el color de fondo que quieras volver transparente y exporta en PNG sin conexión.</p>
                ${helpBannerHtml('Funciona mediante tolerancia de color uniforme: es ideal para logotipos, firmas y fondos lisos. En fotografías con sombras o fondos complejos puede borrar píxeles similares del sujeto.')}
                <input type="file" id="mFileIn" accept="image/*" hidden>
                <button type="button" class="m-pick-btn" id="mPickBtn">+ Elegir imagen</button>
                <canvas id="mPreviewCanvas" class="m-canvas-preview" style="display:none;"></canvas>
                <div class="m-field" style="display:flex;align-items:center;gap:10px;">
                    <span style="font-size:0.82rem;color:var(--muted);">Color a eliminar:</span>
                    <span id="mColorSwatch" style="width:26px;height:26px;border-radius:6px;border:1px solid var(--border);background:#ffffff;display:inline-block;"></span>
                </div>
                <div class="m-field">
                    <label for="mTol">Tolerancia de color: <span id="mTolVal">30</span></label>
                    <input type="range" id="mTol" min="5" max="100" value="30">
                </div>
                <div id="mErr" class="m-error-box" style="display:none;"></div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Quitar fondo y generar PNG</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        const canvas = document.getElementById('mPreviewCanvas');
        const swatch = document.getElementById('mColorSwatch');
        document.getElementById('mTol').oninput = (e) => { document.getElementById('mTolVal').textContent = e.target.value; };
        bindImagePreviewPicker(canvas, (bmp, stem, ctx) => {
            imgBitmap?.close?.();
            imgBitmap = bmp;
            fileName = stem;
            const p = ctx.getImageData(0, 0, 1, 1).data;
            pickedRgb = [p[0], p[1], p[2]];
            swatch.style.background = `rgb(${p[0]},${p[1]},${p[2]})`;
        });

        canvas.onclick = (ev) => {
            if (!imgBitmap) return;
            const rect = canvas.getBoundingClientRect();
            const x = Math.max(0, Math.min(canvas.width - 1, Math.floor(((ev.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width)));
            const y = Math.max(0, Math.min(canvas.height - 1, Math.floor(((ev.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height)));
            const tmp = document.createElement('canvas');
            tmp.width = imgBitmap.width; tmp.height = imgBitmap.height;
            const tctx = tmp.getContext('2d');
            tctx.drawImage(imgBitmap, 0, 0);
            const p = tctx.getImageData(x, y, 1, 1).data;
            tmp.width = tmp.height = 0;
            pickedRgb = [p[0], p[1], p[2]];
            swatch.style.background = `rgb(${p[0]},${p[1]},${p[2]})`;
            showToast('Color de fondo seleccionado');
        };

        document.getElementById('mRunBtn').onclick = () => {
            if (!imgBitmap) return showToolError('Elige una imagen primero.');
            const work = document.createElement('canvas');
            work.width = imgBitmap.width; work.height = imgBitmap.height;
            const ctx = work.getContext('2d');
            ctx.drawImage(imgBitmap, 0, 0);
            const imgData = ctx.getImageData(0, 0, work.width, work.height);
            const d = imgData.data;
            const [r0, g0, b0] = pickedRgb || [d[0], d[1], d[2]];
            const tol = Number(document.getElementById('mTol').value) * 2.5;
            for (let i = 0; i < d.length; i += 4) {
                if (Math.hypot(d[i] - r0, d[i + 1] - g0, d[i + 2] - b0) < tol) d[i + 3] = 0;
            }
            ctx.putImageData(imgData, 0, 0);
            canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
            canvas.getContext('2d').drawImage(work, 0, 0);
            const bytes = canvasToBytes(work, 'image/png');
            work.width = work.height = 0;
            lastResult = { filename: `${fileName}_transparente.png`, mime: 'image/png', bytes };
            renderResultCard('mRes', 'PNG transparente generado');
            showToast('¡Fondo eliminado!');
        };
    }

    // 12-15. VIDEO Y MÚSICA (DESCARGA EN SEGUNDO PLANO EN ANDROID)
    function setMediaUiBusy(busy, stageText = '') {
        const button = document.getElementById('mMediaGoBtn');
        const cancelBtn = document.getElementById('mMediaCancelBtn');
        const progressWrap = document.getElementById('mMediaProgressWrap');
        const status = document.getElementById('mMediaStatus');
        if (button) {
            button.disabled = busy;
            button.textContent = busy ? 'Descargando en segundo plano...' : 'Descargar en este teléfono';
        }
        if (cancelBtn) cancelBtn.style.display = busy ? 'block' : 'none';
        if (progressWrap && busy) progressWrap.style.display = 'block';
        if (status && stageText) {
            status.style.display = 'block';
            status.textContent = stageText;
        }
    }

    function applyMediaPayload(payload) {
        if (!payload) return;
        const status = document.getElementById('mMediaStatus');
        const fill = document.getElementById('mMediaProgressFill');
        const progressWrap = document.getElementById('mMediaProgressWrap');
        if ('progress' in payload) {
            const pct = Number(payload.progress);
            const clamped = Number.isFinite(pct) && pct >= 0 ? Math.max(0, Math.min(100, Math.round(pct))) : null;
            if (progressWrap) progressWrap.style.display = 'block';
            if (fill && clamped !== null) fill.style.width = `${clamped}%`;
            if (status) {
                status.style.display = 'block';
                status.textContent = clamped !== null ? `${payload.stage} (${clamped}%)` : String(payload.stage || 'Procesando...');
            }
            return;
        }
        if (progressWrap) progressWrap.style.display = 'none';
        if (fill && payload.ok) fill.style.width = '100%';
        const resultBox = document.getElementById('mMediaResult');
        if (payload.ok) {
            if (status) { status.textContent = ''; status.style.display = 'none'; }
            if (resultBox) {
                const fileName = payload.name || (payload.location || '').split('/').pop() || 'Archivo descargado';
                const ext = (fileName.split('.').pop() || (payload.mime || '').split('/').pop() || 'MEDIA').toUpperCase();
                const folderOnly = (payload.location && payload.location.includes('/'))
                    ? payload.location.slice(0, payload.location.lastIndexOf('/'))
                    : (payload.location || 'Descargas/Kiroku');
                const sizePart = Number(payload.size) > 0 ? ` · ${formatBytes(Number(payload.size))}` : '';
                resultBox.innerHTML = `
                    <div class="m-result-box">
                        <div class="m-res-top">
                            <span class="m-res-badge">✓ Descarga lista</span>
                            <span class="m-res-ext">${escapeHtml(ext)}</span>
                        </div>
                        <strong>${escapeHtml(fileName)}</strong>
                        <small>${escapeHtml(folderOnly)}${escapeHtml(sizePart)}</small>
                        <div class="m-result-actions">
                            ${payload.uri ? `<button type="button" class="open" id="mMediaOpenBtn">Abrir</button>` : ''}
                            ${payload.uri ? `<button type="button" class="save" id="mMediaShareBtn">Compartir</button>` : ''}
                            <button type="button" class="subtle" id="mMediaFilesBtn">Ver en Archivos</button>
                        </div>
                    </div>
                `;
                document.getElementById('mMediaOpenBtn')?.addEventListener('click', () => {
                    window.AndroidBridge?.openContentUri?.(payload.uri, payload.mime || '');
                });
                document.getElementById('mMediaShareBtn')?.addEventListener('click', () => {
                    window.AndroidBridge?.shareContentUri?.(payload.uri, payload.mime || '', fileName);
                });
                document.getElementById('mMediaFilesBtn')?.addEventListener('click', () => switchTab('files'));
            }
        } else {
            if (status) {
                status.style.display = 'block';
                status.textContent = payload.error || 'No se pudo completar la descarga.';
            }
            if (resultBox) resultBox.innerHTML = '';
        }
        showToast(payload.ok ? 'Archivo preparado en el teléfono' : (payload.error || 'Error al descargar'));
        mediaRequest = null;
        setMediaUiBusy(false);
    }

    window.__androidBridgeResolve = (id, raw) => {
        if (mediaRequest && mediaRequest.id !== id) return;
        let payload;
        try { payload = JSON.parse(raw); } catch { return; }
        if (!mediaRequest) mediaRequest = { id };
        applyMediaPayload(payload);
    };

    function syncMediaStateFromNative() {
        if (!currentTool?.startsWith('media-') || !window.AndroidBridge?.getMediaDownloadState) return;
        try {
            const state = JSON.parse(window.AndroidBridge.getMediaDownloadState());
            if (state.busy && state.requestId) {
                mediaRequest = { id: state.requestId };
                setMediaUiBusy(true, state.event?.stage || 'Descarga activa en segundo plano...');
                if (state.event) applyMediaPayload(state.event);
            } else if (!state.busy && mediaRequest && state.requestId === mediaRequest.id && state.event && !('progress' in state.event)) {
                applyMediaPayload(state.event);
            }
        } catch {}
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') syncMediaStateFromNative();
    });

    function renderMedia(header, platform) {
        const meta = {
            youtube: { title: 'YouTube Video / MP3', placeholder: 'https://www.youtube.com/watch?v=... o Shorts' },
            tiktok: { title: 'Videos de TikTok', placeholder: 'https://www.tiktok.com/@.../video/... o vm.tiktok.com/...' },
            instagram: { title: 'Videos de Instagram', placeholder: 'https://www.instagram.com/reel/...' },
            facebook: { title: 'Videos de Facebook', placeholder: 'https://www.facebook.com/... o fb.watch/...' },
        }[platform] || { title: 'Video y música', placeholder: 'https://...' };

        const prefs = loadProfilePrefs();
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>${escapeHtml(meta.title)}</h2>
                <p class="m-panel-desc">Descarga y conversión local con motor integrado (requiere Internet). Continúa en segundo plano con notificación y cancelación.</p>
                ${helpBannerHtml('Solo funciona con enlaces públicos HTTPS. No admite contenido privado, con inicio de sesión o DRM, ni garantiza eliminar marcas de agua en todos los casos. Requiere al menos 150 MB libres.')}
                <div class="m-field">
                    <label for="mMediaUrl">Enlace HTTPS del video</label>
                    <div class="m-url-row">
                        <input id="mMediaUrl" type="url" placeholder="${escapeHtml(meta.placeholder)}" autocapitalize="off">
                        <button type="button" class="m-url-action" id="mMediaPasteBtn">Pegar</button>
                    </div>
                </div>
                <div class="m-media-opts">
                    <div class="m-field"><label for="mMediaFmt">Formato</label><select id="mMediaFmt"><option value="mp4" ${prefs.mediaFmt === 'mp4' ? 'selected' : ''}>Video MP4</option><option value="mp3" ${prefs.mediaFmt === 'mp3' ? 'selected' : ''}>Audio MP3</option></select></div>
                    <div class="m-field" id="mMediaQualWrap"><label for="mMediaQual">Calidad máxima</label><select id="mMediaQual"><option value="720" ${prefs.mediaQual === '720' ? 'selected' : ''}>HD 720p</option><option value="1080" ${prefs.mediaQual === '1080' ? 'selected' : ''}>Full HD 1080p</option><option value="480" ${prefs.mediaQual === '480' ? 'selected' : ''}>480p</option></select></div>
                </div>
                <button type="button" class="m-primary-btn" id="mMediaGoBtn">Descargar en este teléfono</button>
                <button type="button" class="m-secondary-btn" id="mMediaCancelBtn" style="display:none;width:100%;margin-top:8px;">Cancelar descarga</button>
                <div class="m-progress-bar" id="mMediaProgressWrap" style="display:none;margin-top:12px;"><div id="mMediaProgressFill"></div></div>
                <div id="mMediaStatus" class="m-status-line" style="display:none;" role="status" aria-live="polite"></div>
                <div id="mMediaResult"></div>
            </div>`;
        bindBack();

        const urlEl = document.getElementById('mMediaUrl');
        const pasteBtn = document.getElementById('mMediaPasteBtn');
        const syncPasteBtn = () => {
            if (!pasteBtn || !urlEl) return;
            pasteBtn.textContent = urlEl.value.trim() ? 'Limpiar' : 'Pegar';
        };
        if (urlEl && pasteBtn) {
            urlEl.addEventListener('input', syncPasteBtn);
            pasteBtn.onclick = async () => {
                if (urlEl.value.trim()) {
                    urlEl.value = '';
                    syncPasteBtn();
                    urlEl.focus();
                    return;
                }
                try {
                    const clip = await window.navigator?.clipboard?.readText?.();
                    if (clip) {
                        urlEl.value = extractMediaUrl(clip) || clip.trim();
                        syncPasteBtn();
                        return;
                    }
                } catch {}
                urlEl.focus();
                showToast('Mantén pulsado el campo para pegar el enlace');
            };
        }

        const fmtEl = document.getElementById('mMediaFmt');
        const qualEl = document.getElementById('mMediaQual');
        if (fmtEl && !fmtEl.value) fmtEl.value = prefs.mediaFmt || 'mp4';
        if (qualEl && !qualEl.value) qualEl.value = String(prefs.mediaQual || '720');
        const qualWrap = document.getElementById('mMediaQualWrap');
        const optsWrap = qualWrap?.parentElement;
        const syncQualityVisibility = () => {
            const isMp3 = fmtEl?.value === 'mp3';
            if (qualWrap) qualWrap.style.display = isMp3 ? 'none' : 'block';
            optsWrap?.classList?.toggle('single', isMp3);
        };
        if (fmtEl) fmtEl.addEventListener('change', syncQualityVisibility);
        syncQualityVisibility();

        const button = document.getElementById('mMediaGoBtn');
        const cancelBtn = document.getElementById('mMediaCancelBtn');
        if (cancelBtn) {
            cancelBtn.onclick = () => {
                if (!mediaRequest) return;
                const status = document.getElementById('mMediaStatus');
                if (status) status.textContent = 'Cancelando descarga...';
                window.AndroidBridge?.cancelMediaDownload?.();
            };
        }

        syncMediaStateFromNative();

        button.onclick = () => {
            const url = extractMediaUrl(document.getElementById('mMediaUrl').value);
            if (!isAllowedMediaUrl(url)) {
                return showToast('Pega un enlace HTTPS válido de YouTube, TikTok, Instagram o Facebook.');
            }
            if (!window.AndroidBridge?.downloadMedia) return showToast('Esta función necesita el APK Android actualizado.');
            const id = 'media_' + Date.now();
            mediaRequest = { id };
            const fill = document.getElementById('mMediaProgressFill');
            if (fill) fill.style.width = '0%';
            const resultBox = document.getElementById('mMediaResult');
            if (resultBox) resultBox.innerHTML = '';
            setMediaUiBusy(true, 'Preparando servicio en segundo plano...');
            try {
                window.AndroidBridge.downloadMedia(id, url, fmtEl.value, Number(qualEl.value));
            } catch (e) {
                window.__androidBridgeResolve(id, JSON.stringify({ ok: false, error: e.message }));
            }
        };
    }
})();
