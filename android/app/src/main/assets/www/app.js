/* ============================================================
   DocuMorph Pro Mobile (Android autónomo) v2.0.4
   ============================================================ */
(() => {
    const REPO = 'maito187/documorph-pro';
    const APP_VERSION = (window.AndroidBridge && window.AndroidBridge.getAppVersion()) || '2.0.4';
    const subVerEl = document.getElementById('mSubVersion');
    if (subVerEl) subVerEl.textContent = `Android · v${APP_VERSION}`;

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

    function canvasToBytes(canvas, mime = 'image/png', quality = 0.92) {
        const dataUrl = canvas.toDataURL(mime, quality);
        return Uint8Array.from(atob(dataUrl.split(',')[1]), ch => ch.charCodeAt(0));
    }

    function openPdfJs(data) {
        return window.pdfjsLib.getDocument({
            isEvalSupported: false,
            standardFontDataUrl: 'vendor/standard_fonts/',
            cMapUrl: 'vendor/cmaps/',
            cMapPacked: true,
            data,
        }).promise;
    }

    function bindSinglePdfPicker(onPicked) {
        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = () => {
            const file = fileIn.files?.[0] || null;
            const label = document.getElementById('mPickedName');
            if (label) {
                label.textContent = file ? `Archivo: ${file.name} (${formatBytes(file.size)})` : '';
            }
            onPicked(file);
        };
    }

    function bindReorderablePicker(items) {
        const fileIn = document.getElementById('mFileIn');
        const list = document.getElementById('mList');
        const draw = () => {
            list.innerHTML = items.map((f, i) => `
                <div class="m-list-item">
                    <span>${i + 1}. ${escapeHtml(f.name)}</span>
                    <div class="m-mini-btns">
                        <button type="button" data-up="${i}">↑</button>
                        <button type="button" data-dn="${i}">↓</button>
                        <button type="button" data-rm="${i}">✕</button>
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
            items.push(...Array.from(fileIn.files || []));
            fileIn.value = '';
            draw();
        };
    }

    function bindImagePreviewPicker(canvas, onLoaded) {
        const fileIn = document.getElementById('mFileIn');
        document.getElementById('mPickBtn').onclick = () => fileIn.click();
        fileIn.onchange = async () => {
            const f = fileIn.files?.[0];
            if (!f) return;
            const stem = f.name.replace(/\.[^.]+$/, '');
            const bmp = await createImageBitmap(f);
            canvas.width = bmp.width;
            canvas.height = bmp.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(bmp, 0, 0);
            canvas.style.display = 'block';
            onLoaded(bmp, stem, ctx);
        };
    }

    function saveOrDownload(result, share = false) {
        if (!result) return;
        if (share && result.savedUri && window.AndroidBridge?.shareContentUri) {
            window.AndroidBridge.shareContentUri(result.savedUri, result.savedMime || result.mime, result.savedName || result.filename);
            return;
        }
        const b64 = bytesToBase64(result.bytes);
        if (window.AndroidBridge) {
            const raw = share
                ? window.AndroidBridge.shareBase64File(result.filename, result.mime, b64)
                : window.AndroidBridge.saveBase64File(result.filename, result.mime, b64);
            try {
                const parsed = JSON.parse(raw);
                if (!parsed.ok) {
                    showToast(parsed.error || 'No se pudo completar');
                    return;
                }
                if (!share && parsed.uri) {
                    result.savedUri = parsed.uri;
                    result.savedMime = parsed.mime || result.mime;
                    result.savedName = parsed.name || result.filename;
                    const saveBtn = document.getElementById('mResSaveBtn');
                    if (saveBtn) saveBtn.textContent = 'Guardado ✓';
                    const openBtn = document.getElementById('mResOpenBtn');
                    if (openBtn) openBtn.style.display = 'inline-block';
                }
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

    function updateBottomNav(tab) {
        currentTab = tab;
        document.querySelectorAll('#mBottomNav .m-nav-item').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
        });
    }

    function switchTab(tab) {
        if (workspaceEl.querySelector?.('.m-primary-btn:disabled:not(#mMediaGoBtn)')) {
            showToast('Espera a que termine el procesamiento.');
            return;
        }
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
    }

    function goHome() {
        switchTab('home');
    }

    window.handleAndroidBack = () => {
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
        if (lower.includes('pdf') || lower.includes('word') || lower.endsWith('.docx') || lower.endsWith('.zip')) return 'doc';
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

        filesViewEl.innerHTML = `
            <div class="m-section-head">
                <div>
                    <h2>Tus archivos</h2>
                    <div class="m-sub">Guardados en Descargas/DocuMorphPro</div>
                </div>
                <button type="button" class="m-icon-btn" id="mRefreshFilesBtn" title="Actualizar lista" style="padding:0 10px;width:auto;font-size:0.78rem;font-weight:700;">↻</button>
            </div>
            <div class="m-filters" id="mFilesFilterBar">
                <button type="button" class="m-filter-pill ${filesFilter === 'all' ? 'active' : ''}" data-ff="all">Todos (${files.length})</button>
                <button type="button" class="m-filter-pill ${filesFilter === 'docs' ? 'active' : ''}" data-ff="docs">PDF / Word</button>
                <button type="button" class="m-filter-pill ${filesFilter === 'media' ? 'active' : ''}" data-ff="media">Video / Audio</button>
                <button type="button" class="m-filter-pill ${filesFilter === 'imgs' ? 'active' : ''}" data-ff="imgs">Imágenes</button>
            </div>
            ${filtered.length === 0
                ? `<div class="m-empty-search">No hay archivos aquí todavía. Genera un PDF, Word o descarga un video para abrirlo y compartirlo desde aquí.</div>`
                : filtered.map((f, idx) => `
                    <div class="m-file-card">
                        <div class="m-file-info">
                            <strong>${escapeHtml(f.name)}</strong>
                            <small>${formatBytes(f.size)} · ${escapeHtml(f.mime || '')}</small>
                        </div>
                        <div class="m-file-btns">
                            <button type="button" class="open" data-fopen="${idx}">Abrir</button>
                            <button type="button" class="share" data-fshare="${idx}">Compartir</button>
                            <button type="button" data-fdel="${idx}" title="Eliminar">✕</button>
                        </div>
                    </div>
                `).join('')}
        `;
        document.getElementById('mRefreshFilesBtn')?.addEventListener('click', renderFilesView);
        filesViewEl.querySelectorAll('[data-ff]').forEach(p => {
            p.onclick = () => { filesFilter = p.getAttribute('data-ff') || 'all'; renderFilesView(); };
        });
        filesViewEl.querySelectorAll('[data-fopen]').forEach(b => {
            b.onclick = () => {
                const f = filtered[Number(b.dataset.fopen)];
                if (f?.uri && window.AndroidBridge?.openContentUri) window.AndroidBridge.openContentUri(f.uri, f.mime);
            };
        });
        filesViewEl.querySelectorAll('[data-fshare]').forEach(b => {
            b.onclick = () => {
                const f = filtered[Number(b.dataset.fshare)];
                if (f?.uri && window.AndroidBridge?.shareContentUri) window.AndroidBridge.shareContentUri(f.uri, f.mime, f.name);
            };
        });
        filesViewEl.querySelectorAll('[data-fdel]').forEach(b => {
            b.onclick = () => {
                const f = filtered[Number(b.dataset.fdel)];
                if (f?.uri && window.AndroidBridge?.deleteContentUri?.(f.uri)) {
                    showToast('Archivo eliminado');
                    renderFilesView();
                }
            };
        });
    }

    function renderSettingsView() {
        if (!settingsViewEl) return;
        const prefs = loadProfilePrefs();
        const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
        settingsViewEl.innerHTML = `
            <div class="m-profile-hero">
                <span class="m-avatar-ring large">
                    <img id="mSettingsAvatar" src="${escapeHtml(prefs.avatarDataUrl || 'logo.png')}" alt="Tu foto">
                </span>
                <h2>${escapeHtml(prefs.name.trim() || 'Tu perfil')}</h2>
                <p>DocuMorph Pro · v${escapeHtml(APP_VERSION)}</p>
                <div class="m-profile-photo-actions">
                    <button type="button" class="primary" id="mPickAvatarBtn">Cambiar foto</button>
                    ${prefs.avatarDataUrl ? `<button type="button" id="mClearAvatarBtn">Usar logo</button>` : ''}
                </div>
                <input type="file" id="mAvatarFileIn" accept="image/*" hidden>
            </div>
            <div class="m-panel">
                <h2>Configuración del usuario</h2>
                <p class="m-panel-desc">Personaliza tu avatar, nombre y preferencias predeterminadas de descarga.</p>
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
                const bmp = await createImageBitmap(file);
                const side = Math.min(bmp.width, bmp.height);
                const sx = Math.floor((bmp.width - side) / 2);
                const sy = Math.floor((bmp.height - side) / 2);
                const c = document.createElement('canvas');
                c.width = 256; c.height = 256;
                c.getContext('2d').drawImage(bmp, sx, sy, side, side, 0, 0, 256, 256);
                bmp.close?.();
                const updated = { ...loadProfilePrefs(), avatarDataUrl: c.toDataURL('image/jpeg', 0.88) };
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
        document.getElementById('mSettingsThemeBtn').onclick = () => {
            document.getElementById('mBtnTheme')?.click();
        };
        document.getElementById('mSavePrefsBtn').onclick = () => {
            const next = {
                ...loadProfilePrefs(),
                name: document.getElementById('mPrefName').value.trim(),
                mediaFmt: document.getElementById('mPrefMediaFmt').value,
                mediaQual: document.getElementById('mPrefMediaQual').value,
            };
            saveProfilePrefs(next);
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
            document.querySelectorAll('#mFilters .m-filter-pill').forEach(p => p.classList.remove('active'));
            pill.classList.add('active');
            activeFilter = pill.getAttribute('data-filter') || 'all';
            applyCatalogFilters();
        });
    });
    document.getElementById('mToolSearch')?.addEventListener('input', applyCatalogFilters);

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

    let activeApkUpdate = null;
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
                const preview = rel.body
                    .split('\n')
                    .map(s => s.replace(/^#+\s*/, '').trim())
                    .filter(Boolean)
                    .slice(0, 2)
                    .join(' · ') || 'Nueva actualización disponible en GitHub Releases.';
                banner.innerHTML = `
                    <span class="m-update-badge">Nueva actualización · v${escapeHtml(tag)}</span>
                    <h3>DocuMorph Pro v${escapeHtml(tag)} disponible</h3>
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
                    if (rel.apkUrl && window.AndroidBridge && window.AndroidBridge.downloadAndInstallApk) {
                        const msg = document.getElementById('mUpdateStatusText');
                        if (msg) msg.textContent = 'Iniciando descarga del APK...';
                        window.AndroidBridge.downloadAndInstallApk(rel.apkUrl, rel.apkDigest || '');
                    } else {
                        openInBrowser();
                    }
                };
                document.getElementById('mDismissUpdBtn').onclick = () => {
                    banner.style.display = 'none';
                };
            } else if (!silent) {
                if (banner) {
                    banner.innerHTML = `
                        <span class="m-update-badge">Actualizado · v${escapeHtml(APP_VERSION)}</span>
                        <h3>Ya tienes la última versión</h3>
                        <p>Estás ejecutando DocuMorph Pro v${escapeHtml(APP_VERSION)}.</p>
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
            if (!silent) {
                if (banner) {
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
                showToast(`No se pudo consultar GitHub (v${APP_VERSION}).`);
            }
        }
    }

    document.getElementById('mBtnUpdate')?.addEventListener('click', () => checkAndroidUpdates(false));
    // La red se usa únicamente cuando el usuario lo solicita.

    catalogEl.querySelectorAll('[data-tool]').forEach(btn => {
        btn.addEventListener('click', () => openTool(btn.getAttribute('data-tool')));
    });

    function openTool(tool) {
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
        if (tool === 'image-ico') return renderImageIco(header);
        if (tool === 'image-format') return renderImageFormat(header);
        if (tool === 'remove-bg') return renderRemoveBg(header);
        if (tool.startsWith('media-')) return renderMedia(header, tool.replace('media-', ''));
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
        bindReorderablePicker(files);
        document.getElementById('mRunBtn').onclick = async () => {
            if (files.length < 2 || files.length > 20) return showToast('Selecciona entre 2 y 20 PDF.');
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
        bindSinglePdfPicker((file) => { pdfFile = file; });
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
            pdfJsDoc = await openPdfJs(rawBytes.slice());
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
            ovCanvas.setPointerCapture(ev.pointerId);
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
        ovCanvas.addEventListener('pointerup', endInput);
        ovCanvas.addEventListener('pointercancel', endInput);
        ovCanvas.addEventListener('lostpointercapture', endInput);

        document.getElementById('mPrevPg').onclick = async () => { if (pageIdx > 0) { pageIdx--; await renderCurrentEditPage(); } };
        document.getElementById('mNextPg').onclick = async () => { if (pageIdx < totalPages - 1) { pageIdx++; await renderCurrentEditPage(); } };
        document.getElementById('mRotPg').onclick = async () => {
            const ed = getEdits(pageIdx);
            if (ed.items.length) return showToast('Gira la página antes de añadir anotaciones, o deshaz las anotaciones primero.');
            ed.rotation = (ed.rotation + 90) % 360; await renderCurrentEditPage();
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
                        const rotation = ((page.getRotation().angle % 360) + 360) % 360;
                        const rotated = rotation === 90 || rotation === 270;
                        const c = document.createElement('canvas');
                        c.width = Math.max(1, Math.round((rotated ? height : width) * 2));
                        c.height = Math.max(1, Math.round((rotated ? width : height) * 2));
                        redrawOverlay(c, ed.items);
                        const img = await out.embedPng(canvasToBytes(c, 'image/png'));
                        page.drawImage(img, {
                            x: rotation === 90 || rotation === 180 ? width : 0,
                            y: rotation === 180 || rotation === 270 ? height : 0,
                            width: rotated ? height : width, height: rotated ? width : height,
                            rotate: window.PDFLib.degrees(rotation),
                        });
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
                        <option value="medium" selected>Equilibrada (convierte páginas a imágenes, 130 DPI)</option>
                        <option value="high">Máxima (convierte páginas a imágenes, 96 DPI)</option>
                    </select>
                </div>
                <button type="button" class="m-primary-btn" id="mRunBtn">Comprimir PDF</button>
                <div id="mRes"></div>
            </div>`;
        bindBack();
        bindSinglePdfPicker((file) => { pdfFile = file; });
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
                    const pdf = await openPdfJs(rawBytes.slice());
                    const outDoc = await window.PDFLib.PDFDocument.create();
                    for (let p = 1; p <= pdf.numPages; p++) {
                        const page = await pdf.getPage(p);
                        const vp = page.getViewport({ scale: dpi / 72 });
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.max(1, Math.round(vp.width));
                        canvas.height = Math.max(1, Math.round(vp.height));
                        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
                        const img = await outDoc.embedJpg(canvasToBytes(canvas, 'image/jpeg', q));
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
        bindReorderablePicker(images);
        document.getElementById('mRunBtn').onclick = async () => {
            if (!images.length || images.length > 30) return showToast('Selecciona entre 1 y 30 imágenes.');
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
                    const embedded = await pdf.embedJpg(canvasToBytes(canvas, 'image/jpeg', 0.92));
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
                    bmp.close();
                    canvas.width = canvas.height = 0;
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
        bindSinglePdfPicker((file) => { pdfFile = file; });
        document.getElementById('mRunBtn').onclick = async () => {
            if (!pdfFile) return showToast('Selecciona un PDF.');
            const btn = document.getElementById('mRunBtn');
            btn.disabled = true; btn.textContent = 'Renderizando...';
            try {
                const fmt = document.getElementById('mImgFmt').value;
                const dpi = Number(document.getElementById('mDpi').value);
                const pdf = await openPdfJs(new Uint8Array(await pdfFile.arrayBuffer()));
                const stem = pdfFile.name.replace(/\.pdf$/i, '');
                const mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
                const renderPage = async (p) => {
                    const page = await pdf.getPage(p);
                    const vp = page.getViewport({ scale: dpi / 72 });
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.max(1, Math.round(vp.width));
                    canvas.height = Math.max(1, Math.round(vp.height));
                    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
                    return canvasToBytes(canvas, mime, 0.92);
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
        bindSinglePdfPicker((file) => { pdfFile = file; });
        document.getElementById('mRunBtn').onclick = async () => {
            if (!pdfFile) return showToast('Selecciona un PDF.');
            const btn = document.getElementById('mRunBtn');
            btn.disabled = true; btn.textContent = 'Generando .docx...';
            try {
                const mode = document.getElementById('mWordMode').value;
                const pdf = await openPdfJs(new Uint8Array(await pdfFile.arrayBuffer()));
                const stem = pdfFile.name.replace(/\.pdf$/i, '');
                const zip = new window.JSZip();
                const xmlEsc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                let bodyXml = '';
                let extractedText = 0;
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
                            extractedText += line.length;
                            bodyXml += `<w:p><w:r><w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r></w:p>`;
                        }
                        if (p < pdf.numPages) bodyXml += `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
                    } else {
                        const vp = page.getViewport({ scale: 150 / 72 });
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.max(1, Math.round(vp.width));
                        canvas.height = Math.max(1, Math.round(vp.height));
                        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
                        const imgBytes = canvasToBytes(canvas, 'image/jpeg', 0.88);
                        const mediaName = `page_${p}.jpg`;
                        const rId = `rId${p}`;
                        zip.file(`word/media/${mediaName}`, imgBytes);
                        mediaRels.push({ rId, target: `media/${mediaName}` });
                        const emuW = Math.round(Math.min(5486400, 8229600 * canvas.width / canvas.height));
                        const emuH = Math.round(emuW * canvas.height / canvas.width);
                        bodyXml += `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="${emuW}" cy="${emuH}"/><wp:docPr id="${p}" name="${mediaName}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${p}" name="${mediaName}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emuW}" cy="${emuH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
                        if (p < pdf.numPages) bodyXml += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
                        canvas.width = canvas.height = 0;
                    }
                }
                if (mode === 'text' && !extractedText) throw new Error('Este PDF no tiene texto digital. Usa Réplica visual; el reconocimiento OCR no está incluido.');
                zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
                zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
                zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${mediaRels.map(r => `<Relationship Id="${r.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${r.target}"/>`).join('')}</Relationships>`);
                zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${bodyXml || '<w:p/>'}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr></w:body></w:document>`);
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
        const canvas = document.getElementById('mPreviewCanvas');
        bindImagePreviewPicker(canvas, (bmp, stem) => { imgBitmap = bmp; fileName = stem; });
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
                return { sz, pngBytes: canvasToBytes(c, 'image/png') };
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
        const canvas = document.getElementById('mPreviewCanvas');
        document.getElementById('mImgQual').oninput = (e) => { document.getElementById('mQualVal').textContent = e.target.value; };
        bindImagePreviewPicker(canvas, (bmp, stem) => { imgBitmap = bmp; fileName = stem; });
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
            lastResult = { filename: `${fileName}.${fmt}`, mime, bytes: canvasToBytes(work, mime, q) };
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
        const canvas = document.getElementById('mPreviewCanvas');
        const swatch = document.getElementById('mColorSwatch');
        document.getElementById('mTol').oninput = (e) => { document.getElementById('mTolVal').textContent = e.target.value; };
        bindImagePreviewPicker(canvas, (bmp, stem, ctx) => {
            imgBitmap = bmp;
            fileName = stem;
            const p = ctx.getImageData(0, 0, 1, 1).data;
            pickedRgb = [p[0], p[1], p[2]];
            swatch.style.background = `rgb(${p[0]},${p[1]},${p[2]})`;
        });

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
            lastResult = { filename: `${fileName}_transparente.png`, mime: 'image/png', bytes: canvasToBytes(work, 'image/png') };
            renderResultCard('mRes', 'PNG transparente generado');
            showToast('¡Fondo eliminado!');
        };
    }

    // 11-14. VIDEO Y MÚSICA (YOUTUBE, TIKTOK, INSTAGRAM, FACEBOOK DIRECTO EN EL TELÉFONO)
    const MEDIA_ALLOWED_HOSTS = ['youtube.com', 'youtu.be', 'tiktok.com', 'instagram.com', 'facebook.com', 'fb.watch'];
    let mediaRequest = null;

    function extractMediaUrl(raw) {
        const match = String(raw || '').match(/https?:\/\/[^\s"'<>]+/i);
        const candidate = (match ? match[0] : String(raw || '').trim()).replace(/[.,;:!?)\]"']+$/, '');
        if (!candidate) return '';
        return candidate.replace(/^http:\/\//i, 'https://');
    }

    function isAllowedMediaUrl(url) {
        if (!/^https:\/\//i.test(url)) return false;
        const hostMatch = url.match(/^https:\/\/([^/?#:]+)/i);
        const host = (hostMatch ? hostMatch[1] : '').toLowerCase();
        return MEDIA_ALLOWED_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
    }

    function setMediaUiBusy(busy, stageText = '') {
        const button = document.getElementById('mMediaGoBtn');
        const cancelBtn = document.getElementById('mMediaCancelBtn');
        const progressWrap = document.getElementById('mMediaProgressWrap');
        const status = document.getElementById('mMediaStatus');
        if (button) {
            button.disabled = busy;
            button.textContent = busy ? 'Procesando en el teléfono...' : 'Descargar en este teléfono';
        }
        if (cancelBtn) cancelBtn.style.display = busy ? 'block' : 'none';
        if (progressWrap && busy) progressWrap.style.display = 'block';
        if (status && stageText) status.textContent = stageText;
    }

    window.__androidBridgeResolve = (id, raw) => {
        if (!mediaRequest || mediaRequest.id !== id) return;
        let payload;
        try { payload = JSON.parse(raw); } catch { return; }
        const status = document.getElementById('mMediaStatus');
        const fill = document.getElementById('mMediaProgressFill');
        if ('progress' in payload) {
            const pct = Number(payload.progress);
            const clamped = Number.isFinite(pct) && pct >= 0 ? Math.max(0, Math.min(100, Math.round(pct))) : null;
            if (fill && clamped !== null) fill.style.width = `${clamped}%`;
            if (status) {
                status.textContent = clamped !== null ? `${payload.stage} (${clamped}%)` : String(payload.stage || 'Procesando...');
            }
            return;
        }
        if (fill && payload.ok) fill.style.width = '100%';
        const progressWrap = document.getElementById('mMediaProgressWrap');
        if (progressWrap && !payload.ok) progressWrap.style.display = 'none';
        if (status) status.textContent = payload.ok ? payload.location : payload.error;
        const resultBox = document.getElementById('mMediaResult');
        if (resultBox) {
            if (payload.ok) {
                const fileName = payload.name || (payload.location || '').split('/').pop() || 'Archivo descargado';
                resultBox.innerHTML = `
                    <div class="m-result-box">
                        <strong>${escapeHtml(fileName)}</strong>
                        <small>${escapeHtml(payload.location || 'Guardado en Descargas/DocuMorphPro')}</small>
                        <div class="m-result-actions">
                            ${payload.uri ? `<button type="button" class="open" id="mMediaOpenBtn">Abrir</button>` : ''}
                            ${payload.uri ? `<button type="button" class="save" id="mMediaShareBtn">Compartir</button>` : ''}
                            <button type="button" id="mMediaFilesBtn">Ver archivos</button>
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
            } else {
                resultBox.innerHTML = '';
            }
        }
        showToast(payload.ok ? 'Archivo preparado en el teléfono' : (payload.error || 'Error al descargar'));
        mediaRequest = null;
        setMediaUiBusy(false);
    };

    function renderMedia(header, platform) {
        const meta = {
            youtube: {
                title: 'YouTube Video / MP3',
                placeholder: 'https://www.youtube.com/watch?v=... o Shorts',
            },
            tiktok: {
                title: 'Videos de TikTok',
                placeholder: 'https://www.tiktok.com/@.../video/... o vm.tiktok.com/...',
            },
            instagram: {
                title: 'Videos de Instagram',
                placeholder: 'https://www.instagram.com/reel/...',
            },
            facebook: {
                title: 'Videos de Facebook',
                placeholder: 'https://www.facebook.com/... o fb.watch/...',
            },
        }[platform] || { title: 'Video y música', placeholder: 'https://...' };

        const prefs = loadProfilePrefs();
        workspaceEl.innerHTML = `${header}
            <div class="m-panel">
                <h2>${escapeHtml(meta.title)}</h2>
                <p class="m-panel-desc">Descarga directa en tu teléfono (requiere Internet). Al terminar podrás abrir o compartir el video o audio al instante.</p>
                <div class="m-field"><label for="mMediaUrl">Enlace HTTPS del video</label><input id="mMediaUrl" type="url" placeholder="${escapeHtml(meta.placeholder)}" autocapitalize="off"></div>
                <div class="m-field"><label for="mMediaFmt">Formato</label><select id="mMediaFmt"><option value="mp4" ${prefs.mediaFmt === 'mp4' ? 'selected' : ''}>Video MP4</option><option value="mp3" ${prefs.mediaFmt === 'mp3' ? 'selected' : ''}>Audio MP3 (192 kbps)</option></select></div>
                <div class="m-field" id="mMediaQualWrap"><label for="mMediaQual">Calidad máxima de video</label><select id="mMediaQual"><option value="720" ${prefs.mediaQual === '720' ? 'selected' : ''}>HD 720p</option><option value="1080" ${prefs.mediaQual === '1080' ? 'selected' : ''}>Full HD 1080p</option><option value="480" ${prefs.mediaQual === '480' ? 'selected' : ''}>480p (menos espacio)</option></select></div>
                <button type="button" class="m-primary-btn" id="mMediaGoBtn">Descargar en este teléfono</button>
                <button type="button" class="m-secondary-btn" id="mMediaCancelBtn" style="display:none;width:100%;margin-top:8px;">Cancelar descarga</button>
                <div class="m-progress-bar" id="mMediaProgressWrap" style="display:none;margin-top:12px;"><div id="mMediaProgressFill"></div></div>
                <div id="mMediaStatus" class="m-panel-desc" role="status" aria-live="polite"></div>
                <div id="mMediaResult"></div>
            </div>`;
        bindBack();

        const fmtEl = document.getElementById('mMediaFmt');
        const qualEl = document.getElementById('mMediaQual');
        if (fmtEl && !fmtEl.value) fmtEl.value = prefs.mediaFmt || 'mp4';
        if (qualEl && !qualEl.value) qualEl.value = String(prefs.mediaQual || '720');
        const qualWrap = document.getElementById('mMediaQualWrap');
        const syncQualityVisibility = () => {
            if (qualWrap && fmtEl) qualWrap.style.display = fmtEl.value === 'mp3' ? 'none' : 'block';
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

        if (mediaRequest) {
            setMediaUiBusy(true, 'Hay una descarga en curso en el teléfono...');
        }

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
            setMediaUiBusy(true, 'Preparando motor local...');
            try {
                window.AndroidBridge.downloadMedia(
                    id,
                    url,
                    fmtEl.value,
                    Number(qualEl.value)
                );
            } catch (e) {
                window.__androidBridgeResolve(id, JSON.stringify({ ok: false, error: e.message }));
            }
        };
    }
})();
