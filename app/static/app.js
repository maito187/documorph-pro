/* ============================================================
   DocuMorph Pro - Interactive Logic & UI Management
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {
    // Respeta el tamaño y el zoom elegidos por el usuario.
    const storage = {
        get(key) { try { return localStorage.getItem(key); } catch { return null; } },
        set(key, value) { try { localStorage.setItem(key, value); } catch { /* Sesión en memoria. */ } }
    };

    // ============================================================
    // Anonymous Private Session Management (No registration required)
    // ============================================================
    function getOrCreateSessionId() {
        let sid = storage.get('documorph_session_id');
        if (!sid || !/^[a-zA-Z0-9_-]{16,64}$/.test(sid)) {
            const bytes = crypto.getRandomValues(new Uint8Array(16));
            sid = 'sess_' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
            storage.set('documorph_session_id', sid);
        }
        return sid;
    }

    const currentSessionId = getOrCreateSessionId();

    // Secure fetch wrapper: automatically sends credentials & X-Session-ID header
    function secureFetch(url, options = {}) {
        options.credentials = options.credentials || 'include';
        options.headers = options.headers || {};
        if (options.headers instanceof Headers) {
            options.headers.set('X-Session-ID', currentSessionId);
        } else {
            options.headers['X-Session-ID'] = currentSessionId;
        }
        return fetch(url, options);
    }

    // XSS Prevention: Sanitizes user-provided strings before inserting into DOM
    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // Maximum file upload limit (50 MB)
    const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024;
    const MAX_BATCH_FILES = 20;

    // State management
    let fileQueue = []; 
    let isConverting = false;
    let isUploading = false;

    // Views & Multi-Tool Navigation (iLovePDF Style)
    const mediaView = document.getElementById('mediaView');
    const navMedia = document.getElementById('navMedia');
    const catalogView = document.getElementById('catalogView');
    const converterView = document.getElementById('converterView');
    const mergePdfView = document.getElementById('mergePdfView');
    const editPdfView = document.getElementById('editPdfView');
    const pdfTextEditorView = document.getElementById('pdfTextEditorView');
    const pdfToolsView = document.getElementById('pdfToolsView');
    const imageStudioView = document.getElementById('imageStudioView');

    const navAllTools = document.getElementById('navAllTools');
    const navPdfToWord = document.getElementById('navPdfToWord');
    const navMergePdf = document.getElementById('navMergePdf');
    const navEditPdf = document.getElementById('navEditPdf');
    const navImageStudio = document.getElementById('navImageStudio');

    const cardPdfToWord = document.getElementById('cardPdfToWord');
    const cardMergePdf = document.getElementById('cardMergePdf');
    const cardEditPdf = document.getElementById('cardEditPdf');
    const cardImageToIco = document.getElementById('cardImageToIco');
    const cardRemoveBg = document.getElementById('cardRemoveBg');
    const cardConvertFormat = document.getElementById('cardConvertFormat');

    const btnBackToTools = document.getElementById('btnBackToTools');
    const btnBackToToolsFromMerge = document.getElementById('btnBackToToolsFromMerge');
    const btnBackToToolsFromEdit = document.getElementById('btnBackToToolsFromEdit');
    const btnBackToToolsFromImg = document.getElementById('btnBackToToolsFromImg');
    const brandLogoBtn = document.getElementById('brandLogoBtn');
    const categoryFilters = document.getElementById('categoryFilters');
    const toolsGrid = document.getElementById('toolsGrid');

    function switchView(viewName, subTool = 'ico') {
        if (isConverting) return;
        const allViews = [catalogView, converterView, mergePdfView, editPdfView, imageStudioView, pdfTextEditorView, pdfToolsView, mediaView];
        allViews.forEach(v => { if (v) v.style.display = 'none'; });

        const allNavs = [navAllTools, navPdfToWord, navMergePdf, navEditPdf, navImageStudio, navMedia];
        allNavs.forEach(n => { if (n) n.classList.remove('active'); });

        if (viewName === 'media') {
            mediaView.style.display = 'block';
            navMedia.classList.add('active');
        } else if (viewName === 'pdf-tools') {
            if (pdfToolsView) pdfToolsView.style.display = 'block';
        } else if (viewName === 'converter') {
            if (converterView) converterView.style.display = 'block';
            if (navPdfToWord) navPdfToWord.classList.add('active');
        } else if (viewName === 'merge') {
            if (mergePdfView) mergePdfView.style.display = 'block';
            if (navMergePdf) navMergePdf.classList.add('active');
        } else if (viewName === 'edit') {
            if (editPdfView) editPdfView.style.display = 'block';
            if (navEditPdf) navEditPdf.classList.add('active');
        } else if (viewName === 'pdf-text-editor') {
            if (pdfTextEditorView) pdfTextEditorView.style.display = 'block';
            if (navEditPdf) navEditPdf.classList.add('active');
        } else if (viewName === 'image-studio') {
            if (imageStudioView) imageStudioView.style.display = 'block';
            if (navImageStudio) navImageStudio.classList.add('active');
            setImageSubTool(subTool);
        } else {
            if (catalogView) catalogView.style.display = 'block';
            if (navAllTools) navAllTools.classList.add('active');
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    if (navAllTools) navAllTools.addEventListener('click', () => switchView('catalog'));
    if (btnBackToTools) btnBackToTools.addEventListener('click', () => switchView('catalog'));
    if (btnBackToToolsFromMerge) btnBackToToolsFromMerge.addEventListener('click', () => switchView('catalog'));
    if (btnBackToToolsFromEdit) btnBackToToolsFromEdit.addEventListener('click', () => switchView('catalog'));
    if (btnBackToToolsFromImg) btnBackToToolsFromImg.addEventListener('click', () => switchView('catalog'));
    if (brandLogoBtn) brandLogoBtn.addEventListener('click', () => switchView('catalog'));

    if (navPdfToWord) navPdfToWord.addEventListener('click', () => switchView('converter'));
    if (navMergePdf) navMergePdf.addEventListener('click', () => switchView('merge'));
    if (navEditPdf) navEditPdf.addEventListener('click', () => switchView('edit'));
    if (navImageStudio) navImageStudio.addEventListener('click', () => switchView('image-studio', 'ico'));

    if (cardPdfToWord) cardPdfToWord.addEventListener('click', () => switchView('converter'));
    if (cardMergePdf) cardMergePdf.addEventListener('click', () => switchView('merge'));
    if (cardEditPdf) cardEditPdf.addEventListener('click', () => switchView('edit'));
    if (cardImageToIco) cardImageToIco.addEventListener('click', () => switchView('image-studio', 'ico'));
    if (cardRemoveBg) cardRemoveBg.addEventListener('click', () => switchView('image-studio', 'remove-bg'));
    if (cardConvertFormat) cardConvertFormat.addEventListener('click', () => switchView('image-studio', 'format'));

    // Category Filter Pills
    if (categoryFilters) {
        const filterPills = categoryFilters.querySelectorAll('.filter-pill');
        filterPills.forEach(pill => {
            pill.addEventListener('click', () => {
                filterPills.forEach(p => p.classList.remove('active'));
                pill.classList.add('active');
                const filterValue = pill.getAttribute('data-filter');
                const cards = toolsGrid ? toolsGrid.querySelectorAll('.tool-card') : [];
                cards.forEach(card => {
                    if (filterValue === 'available') {
                        card.style.display = card.classList.contains('active-tool') ? '' : 'none';
                    } else if (filterValue === 'all') {
                        card.style.display = '';
                    } else {
                        const cats = (card.getAttribute('data-category') || '').split(' ');
                        if (cats.includes(filterValue)) {
                            card.style.display = '';
                        } else {
                            card.style.display = 'none';
                        }
                    }
                });
            });
        });
        categoryFilters.querySelector('[data-filter="available"]')?.click();
    }

    // Las tarjetas también se pueden abrir con Enter o la barra espaciadora.
    document.querySelectorAll('.active-tool, .locked-tool, #brandLogoBtn').forEach(card => {
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        card.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                card.click();
            }
        });
    });

    // Locked Tools Click Notifications (Padlocks)
    document.querySelectorAll('.locked-tool').forEach(card => {
        card.addEventListener('click', () => {
            const toolName = card.getAttribute('data-tool') || 'Esta herramienta';
            showToast(`🔒 ${toolName} estará disponible próximamente en futuras actualizaciones.`, 'info');
        });
    });

    document.querySelectorAll('.nav-btn-locked').forEach(btn => {
        btn.addEventListener('click', () => {
            const toolName = btn.getAttribute('data-tool') || 'Esta función';
            showToast(`🔒 ${toolName} estará disponible próximamente en futuras actualizaciones.`, 'info');
        });
    });

    // Converter DOM Elements
    const dropzone = document.getElementById('dropzone');
    const dropzoneCard = document.getElementById('dropzoneCard');
    const fileInput = document.getElementById('fileInput');
    const queueSection = document.getElementById('queueSection');
    const queueList = document.getElementById('queueList');
    const queueCountBadge = document.getElementById('queueCountBadge');
    const btnAddMore = document.getElementById('btnAddMore');
    const btnClearQueue = document.getElementById('btnClearQueue');
    const btnConvertAll = document.getElementById('btnConvertAll');
    const convertBtnLabel = document.getElementById('convertBtnLabel');
    const chkCreateZip = document.getElementById('chkCreateZip');
    const zipOptionContainer = document.getElementById('zipOptionContainer');
    const modeExplanation = document.getElementById('modeExplanation');

    // Image 2 Elements: Floating Add Button & Scanned Detection
    const fabAddMoreContainer = document.getElementById('fabAddMoreContainer');
    const fabBtnAddMore = document.getElementById('fabBtnAddMore');
    const fabCountBadge = document.getElementById('fabCountBadge');
    const ocrNotice = document.getElementById('ocrNotice');
    const linkSelectOcr = document.getElementById('linkSelectOcr');
    const radioModeSinOcr = document.getElementById('radioModeSinOcr');
    const radioModeOcr = document.getElementById('radioModeOcr');
    const cardModeSinOcr = document.getElementById('cardModeSinOcr');
    const cardModeOcr = document.getElementById('cardModeOcr');

    let activeConversionMode = 'no_ocr';

    function updateConversionMode(mode) {
        if (isConverting) return;
        activeConversionMode = mode;
        if (mode === 'ocr') {
            if (radioModeOcr) radioModeOcr.checked = true;
            if (radioModeSinOcr) radioModeSinOcr.checked = false;
            if (cardModeOcr) cardModeOcr.classList.add('active');
            if (cardModeSinOcr) cardModeSinOcr.classList.remove('active');
            fileQueue.forEach(item => {
                item.exact_mode = true;
            });
            if (modeExplanation) {
                modeExplanation.innerHTML = '<strong>Réplica visual:</strong> Conserva cada página como imagen dentro de Word. El texto no se puede editar.';
            }
        } else {
            if (radioModeSinOcr) radioModeSinOcr.checked = true;
            if (radioModeOcr) radioModeOcr.checked = false;
            if (cardModeSinOcr) cardModeSinOcr.classList.add('active');
            if (cardModeOcr) cardModeOcr.classList.remove('active');
            fileQueue.forEach(item => {
                item.exact_mode = item.is_scanned;
            });
            if (modeExplanation) {
                modeExplanation.innerHTML = '📝 <strong>Sin OCR activo:</strong> Convierte texto digital nativo, tablas y columnas.';
            }
        }
        renderQueue();
    }

    if (cardModeSinOcr) cardModeSinOcr.addEventListener('click', () => updateConversionMode('no_ocr'));
    if (radioModeSinOcr) radioModeSinOcr.addEventListener('change', () => updateConversionMode('no_ocr'));
    if (cardModeOcr) cardModeOcr.addEventListener('click', () => updateConversionMode('ocr'));
    if (radioModeOcr) radioModeOcr.addEventListener('change', () => updateConversionMode('ocr'));
    if (linkSelectOcr) {
        linkSelectOcr.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            updateConversionMode('ocr');
            showToast('Réplica visual activada: las páginas se guardarán como imágenes en Word', 'info');
        });
    }

    if (fabBtnAddMore) {
        fabBtnAddMore.addEventListener('click', (e) => {
            e.stopPropagation();
            fileInput.click();
        });
    }
    if (fabAddMoreContainer) {
        fabAddMoreContainer.addEventListener('click', () => fileInput.click());
    }

    // Progress Modal Elements
    const progressModal = document.getElementById('progressModal');
    const progressBarFill = document.getElementById('progressBarFill');
    const step1 = document.getElementById('step1');
    const step2 = document.getElementById('step2');
    const step3 = document.getElementById('step3');
    const step4 = document.getElementById('step4');

    // Results Elements
    const resultsSection = document.getElementById('resultsSection');
    const convertedList = document.getElementById('convertedList');
    const zipDownloadCard = document.getElementById('zipDownloadCard');
    const btnDownloadZip = document.getElementById('btnDownloadZip');
    const btnOpenFolderAfter = document.getElementById('btnOpenFolderAfter');
    const btnConvertAnother = document.getElementById('btnConvertAnother');

    // Header & History Drawer Elements
    const btnOpenFolder = document.getElementById('btnOpenFolder');
    const btnToggleHistory = document.getElementById('btnToggleHistory');
    const historyCounter = document.getElementById('historyCounter');
    const themeToggle = document.getElementById('themeToggle');
    const historyDrawerBackdrop = document.getElementById('historyDrawerBackdrop');
    const btnCloseDrawer = document.getElementById('btnCloseDrawer');
    const historyList = document.getElementById('historyList');
    const btnClearHistory = document.getElementById('btnClearHistory');
    const btnOpenFolderFromDrawer = document.getElementById('btnOpenFolderFromDrawer');
    const toastContainer = document.getElementById('toastContainer');

    // ------------------------------------------------------------
    // Theme Management - Por defecto: Modo Blanco ('light')
    // ------------------------------------------------------------
    let savedTheme = storage.get('documorph_theme_v2');
    if (!['light', 'dark'].includes(savedTheme)) {
        savedTheme = 'light';
        storage.set('documorph_theme_v2', 'light');
    }
    document.documentElement.setAttribute('data-theme', savedTheme);

    themeToggle.addEventListener('click', () => {
        const currentTheme = document.documentElement.getAttribute('data-theme');
        const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', newTheme);
        storage.set('documorph_theme_v2', newTheme);
        showToast(`Tema ${newTheme === 'dark' ? 'Oscuro' : 'Claro'} activado`, 'info');
    });

    // ------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------
    function cleanFilename(name) {
        return String(name || '').replace(/^[0-9a-fA-F-]{36}_/, '');
    }

    function formatBytes(bytes, decimals = 1) {
        if (!+bytes) return '0 Bytes';
        const k = 1024;
        const dm = decimals < 0 ? 0 : decimals;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
    }

    function showToast(message, type = 'info') {
        // Keep at most 3 toasts to prevent screen clutter and DOM bloat
        while (toastContainer.children.length >= 3) {
            toastContainer.firstElementChild.remove();
        }

        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        
        let iconSvg = '';
        if (type === 'success') {
            iconSvg = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
        } else if (type === 'error') {
            iconSvg = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>`;
        } else {
            iconSvg = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`;
        }

        toast.innerHTML = `${iconSvg}<span></span>`;
        toast.querySelector('span').textContent = message;
        toastContainer.appendChild(toast);

        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateY(8px)';
            toast.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
            setTimeout(() => toast.remove(), 220);
        }, 3200);
    }

    // ------------------------------------------------------------
    // Drag & Drop Handling - Flicker-free with drag counter
    // ------------------------------------------------------------
    let dragCounter = 0;

    dropzone.addEventListener('click', e => {
        if (e.target !== fileInput) fileInput.click();
    });
    dropzone.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInput.click();
        }
    });

    dropzone.addEventListener('dragenter', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounter++;
        dropzone.classList.add('drag-over');
    });

    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
    });

    dropzone.addEventListener('dragleave', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounter--;
        if (dragCounter <= 0) {
            dragCounter = 0;
            dropzone.classList.remove('drag-over');
        }
    });

    dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounter = 0;
        dropzone.classList.remove('drag-over');
        const files = Array.from(e.dataTransfer.files).filter(f => f.name.toLowerCase().endsWith('.pdf'));
        if (files.length > 0) {
            const oversized = files.filter(f => f.size > MAX_FILE_SIZE_BYTES);
            if (oversized.length > 0) {
                showToast(`⚠️ ${oversized.length} archivo(s) superan el límite de 50 MB y fueron omitidos`, 'warning');
            }
            const valid = files.filter(f => f.size <= MAX_FILE_SIZE_BYTES);
            if (valid.length > 0) {
                handleFileUpload(valid);
            }
        } else {
            showToast('Por favor selecciona únicamente archivos con extensión .pdf', 'error');
        }
    });

    fileInput.addEventListener('change', (e) => {
        const files = Array.from(e.target.files).filter(f => f.name.toLowerCase().endsWith('.pdf'));
        if (files.length > 0) {
            const oversized = files.filter(f => f.size > MAX_FILE_SIZE_BYTES);
            if (oversized.length > 0) {
                showToast(`⚠️ ${oversized.length} archivo(s) superan el límite de 50 MB y fueron omitidos`, 'warning');
            }
            const valid = files.filter(f => f.size <= MAX_FILE_SIZE_BYTES);
            if (valid.length > 0) {
                handleFileUpload(valid);
            }
        }
        fileInput.value = '';
    });

    btnAddMore.addEventListener('click', () => fileInput.click());

    // Global drop handler: if user drops a PDF anywhere on the window / catalog
    window.addEventListener('dragover', (e) => {
        e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
        e.preventDefault();
        if (e.target.closest('#dropzone, #imgDropzone, #mergePdfView, #editPdfView, #pdfTextEditorView,#mediaView')) return;
        const files = Array.from(e.dataTransfer?.files || []).filter(f => f.name.toLowerCase().endsWith('.pdf'));
        if (files.length > 0) {
            e.preventDefault();
            switchView('converter');
            handleFileUpload(files);
        }
    });

    // ------------------------------------------------------------
    // Upload & Inspection
    // ------------------------------------------------------------
    async function handleFileUpload(files) {
        if (isConverting || isUploading) {
            showToast('Espera a que termine la operación actual antes de añadir archivos.', 'info');
            return;
        }
        const candidates = Array.from(files).filter(file => /\.pdf$/i.test(file.name));
        const allowed = candidates.filter(file => file.size > 0 && file.size <= MAX_FILE_SIZE_BYTES);
        if (allowed.length < candidates.length) showToast('Se omitieron archivos vacíos o mayores de 50 MB.', 'warning');
        const remaining = MAX_BATCH_FILES - fileQueue.length;
        if (allowed.length > remaining) showToast('Puedes convertir hasta 20 documentos por lote. Se añadieron los que caben.', 'warning');
        files = allowed.slice(0, remaining);
        if (!files.length) return;
        isUploading = true;
        btnConvertAll.disabled = true;
        btnClearQueue.disabled = true;
        switchView('converter');
        showToast(`Cargando e inspeccionando ${files.length} archivo(s)...`, 'info');
        const formData = new FormData();
        files.forEach(f => formData.append('files', f));

        try {
            const res = await secureFetch('/api/upload', {
                method: 'POST',
                body: formData
            });

            if (!res.ok) {
                const errJson = await res.json().catch(() => ({}));
                throw new Error(errJson.detail || 'Error al subir los archivos');
            }

            const data = await res.json();
            const validFiles = data.files.filter(f => !f.error);
            data.files.filter(f => f.error).forEach(f => {
                showToast(`${f.filename || 'Archivo'}: ${f.error}`, 'error');
            });

            if (validFiles.length === 0) {
                showToast('No se pudieron procesar los archivos seleccionados', 'error');
                return;
            }

            const isOcrGlobal = (activeConversionMode === 'ocr') || (radioModeOcr && radioModeOcr.checked);
            validFiles.forEach(item => {
                const displayName = cleanFilename(item.filename || item.original_filename);
                fileQueue.push({
                    file_id: item.file_id,
                    filename: displayName,
                    file_size: item.file_size,
                    total_pages: item.total_pages,
                    thumbnail: item.thumbnail,
                    is_scanned: item.is_scanned || false,
                    exact_mode: item.is_scanned ? true : isOcrGlobal,
                    page_range: '',
                    custom_name: displayName.replace(/\.pdf$/i, '.docx')
                });
            });

            renderQueue();
            showToast(`${validFiles.length} documento(s) listos para convertir`, 'success');
        } catch (err) {
            console.error(err);
            showToast(err.message || 'Error de comunicación con el servidor', 'error');
        } finally {
            isUploading = false;
            btnConvertAll.disabled = false;
            btnClearQueue.disabled = false;
        }
    }

    // ------------------------------------------------------------
    // Queue Event Delegation (Ultra Fast & Zero Listener Bloat)
    // ------------------------------------------------------------
    queueList.addEventListener('input', (e) => {
        const target = e.target;
        const idx = target.getAttribute('data-index');
        if (idx === null || !fileQueue[idx]) return;
        if (target.classList.contains('page-range-input')) {
            fileQueue[idx].page_range = target.value.trim();
        } else if (target.classList.contains('custom-name-input')) {
            fileQueue[idx].custom_name = target.value.trim();
        }
    });

    queueList.addEventListener('click', (e) => {
        if (isConverting || isUploading) return;
        const modeBtn = e.target.closest('.btn-mode-toggle');
        if (modeBtn) {
            const idx = parseInt(modeBtn.getAttribute('data-index'), 10);
            const mode = modeBtn.getAttribute('data-mode');
            if (!isNaN(idx) && fileQueue[idx]) {
                fileQueue[idx].exact_mode = (mode === 'exact');
                renderQueue();
            }
            return;
        }

        const removeBtn = e.target.closest('.item-remove-btn');
        if (!removeBtn) return;
        const idx = parseInt(removeBtn.getAttribute('data-index'), 10);
        if (!isNaN(idx) && fileQueue[idx]) {
            const removed = fileQueue.splice(idx, 1)[0];
            renderQueue();
            if (removed && removed.file_id) {
                secureFetch(`/api/upload/${encodeURIComponent(removed.file_id)}`, { method: 'DELETE' }).catch(() => {});
            }
        }
    });

    // ------------------------------------------------------------
    // Queue Rendering (Optimized Single Paint with DocumentFragment)
    // ------------------------------------------------------------
    function renderQueue() {
        if (fileQueue.length === 0) {
            queueSection.style.display = 'none';
            dropzoneCard.style.display = 'block';
            return;
        }

        dropzoneCard.style.display = 'none';
        queueSection.style.display = 'grid';
        resultsSection.style.display = 'none';

        if (queueCountBadge) {
            queueCountBadge.textContent = fileQueue.length === 1 ? '1 archivo' : `${fileQueue.length} archivos`;
        }
        if (fabCountBadge) {
            fabCountBadge.textContent = fileQueue.length;
        }
        if (zipOptionContainer) {
            zipOptionContainer.style.display = fileQueue.length > 1 ? 'block' : 'none';
        }
        if (convertBtnLabel) {
            convertBtnLabel.textContent = fileQueue.length > 1 ? `Convertir Todo (${fileQueue.length}) a Word` : 'Convertir a Word (.docx)';
        }

        // Automatic detection of scanned PDFs (Image 2)
        const hasScannedPdf = fileQueue.some(item => item.is_scanned);
        if (ocrNotice) {
            ocrNotice.style.display = hasScannedPdf ? 'flex' : 'none';
        }

        const fragment = document.createDocumentFragment();

        fileQueue.forEach((item, index) => {
            const card = document.createElement('div');
            card.className = 'studio-doc-card';

            const previewHtml = item.thumbnail 
                ? `<img src="${escapeHtml(item.thumbnail)}" alt="Vista previa de ${escapeHtml(item.filename)}" class="doc-sheet-img" loading="lazy">`
                : `<div class="doc-sheet-empty">
                     <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>
                     <span>Documento PDF</span>
                   </div>`;

            card.innerHTML = `
                <div class="doc-sheet-paper">
                    <span class="doc-sheet-badge">PDF</span>
                    <button type="button" class="doc-card-remove-btn item-remove-btn" title="Eliminar archivo" data-index="${index}">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                    </button>
                    <div class="doc-sheet-inner">
                        ${previewHtml}
                    </div>
                    <div class="doc-sheet-meta-bar">
                        <span>${item.total_pages} ${item.total_pages === 1 ? 'pág' : 'págs'}</span>
                        <span class="meta-dot">•</span>
                        <span>${formatBytes(item.file_size)}</span>
                    </div>
                </div>
                <div class="doc-sheet-footer">
                    <svg class="file-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
                    <span class="doc-sheet-name" title="${escapeHtml(item.filename)}">${escapeHtml(item.filename)}</span>
                </div>
                <div class="document-options">
                    <label class="config-field" for="pageRange${index}">
                        <span class="config-label">Páginas</span>
                        <input id="pageRange${index}" class="config-input page-range-input" data-index="${index}" value="${escapeHtml(item.page_range)}" placeholder="Todas · ej. 1-3, 5" aria-describedby="rangeHint${index}">
                        <small id="rangeHint${index}">De 1 a ${item.total_pages}. Vacío: todas.</small>
                    </label>
                    <label class="config-field" for="customName${index}">
                        <span class="config-label">Nombre de salida</span>
                        <input id="customName${index}" class="config-input custom-name-input" data-index="${index}" value="${escapeHtml(item.custom_name)}" maxlength="180" autocomplete="off">
                    </label>
                    <span class="document-mode-note">${item.exact_mode ? 'Réplica visual · texto no editable' : 'Texto digital editable'}</span>
                </div>
            `;

            fragment.appendChild(card);
        });

        queueList.replaceChildren(fragment);
    }

    btnClearQueue.addEventListener('click', () => {
        if (isUploading || isConverting) return;
        fileQueue = [];
        renderQueue();
        secureFetch('/api/upload/clear', { method: 'POST' }).catch(() => {});
    });

    // ------------------------------------------------------------
    // Conversion Flow & Progress Modal
    // ------------------------------------------------------------
    function validatePageRange(value, totalPages) {
        if (!value) return true;
        return value.split(',').every(part => {
            const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
            if (!match) return false;
            const first = Number(match[1]);
            const last = Number(match[2] || match[1]);
            return Number.isSafeInteger(first) && first >= 1 && first <= last && last <= totalPages;
        });
    }

    btnConvertAll.addEventListener('click', async () => {
        if (fileQueue.length === 0 || isConverting || isUploading) return;
        for (let index = 0; index < fileQueue.length; index++) {
            const item = fileQueue[index];
            if (!validatePageRange(item.page_range, item.total_pages)) {
                showToast(`Revisa las páginas de ${item.filename}. Usa números entre 1 y ${item.total_pages}, por ejemplo 1-3, 5.`, 'error');
                document.getElementById(`pageRange${index}`)?.focus();
                return;
            }
        }
        isConverting = true;
        btnConvertAll.disabled = true;
        queueSection.inert = true;
        const previousFocus = document.activeElement;

        progressModal.style.display = 'flex';
        progressModal.focus();
        progressBarFill.classList.add('progress-indeterminate');
        step1.className = 'step-item active';
        step2.className = 'step-item';
        step3.className = 'step-item';
        if (step4) step4.className = 'step-item';

        const payload = {
            items: fileQueue.map(item => ({
                file_id: item.file_id,
                page_range: item.page_range,
                custom_name: cleanFilename(item.custom_name),
                force_ocr: false,
                exact_mode: item.exact_mode,
                apa_mode: false
            })),
            create_zip: fileQueue.length > 1 && chkCreateZip.checked,
            exact_mode: false,
            apa_mode: false
        };

        try {
            const res = await secureFetch('/api/convert-batch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.detail || 'Error durante la conversión');
            }

            const data = await res.json();

            step1.className = 'step-item done';
            step2.className = 'step-item done';
            step3.className = 'step-item done';
            if (step4) step4.className = 'step-item done';
            progressBarFill.style.width = '100%';

            renderResults(data);
            updateHistoryCount();

        } catch (err) {
            console.error(err);
            showToast(`Error al convertir: ${err.message}`, 'error');
        } finally {
            progressModal.style.display = 'none';
            progressBarFill.classList.remove('progress-indeterminate');
            isConverting = false;
            btnConvertAll.disabled = false;
            queueSection.inert = false;
            if (resultsSection.style.display === 'block') btnConvertAnother.focus();
            else previousFocus?.focus();
        }
    });

    // ------------------------------------------------------------
    // Results Rendering
    // ------------------------------------------------------------
    function renderResults(data) {
        queueSection.style.display = 'none';
        resultsSection.style.display = 'block';
        if (data.zip_error) showToast(`Los documentos están listos, pero no se pudo generar el ZIP: ${data.zip_error}`, 'warning');

        if (data.zip_url) {
            zipDownloadCard.style.display = 'flex';
            btnDownloadZip.href = data.zip_url;
            btnDownloadZip.setAttribute('download', data.zip_name || 'Documentos_Word.zip');
        } else {
            zipDownloadCard.style.display = 'none';
        }

        convertedList.innerHTML = '';
        data.results.forEach(item => {
            if (item.status === 'success') {
                const cleanName = cleanFilename(item.filename);
                const isExactResult = (item.stats && (item.stats.exact_mode || item.stats.used_ocr));
                const modeNotice = isExactResult
                    ? '<span class="badge-ocr" style="margin-left:8px;" title="Cada página es una imagen; el texto no es editable">Réplica visual · sin texto editable</span>'
                    : '<span class="badge-apa" style="margin-left:8px;" title="Texto digital seleccionable editable">Texto editable</span>';

                const card = document.createElement('div');
                card.className = 'converted-card-item';
                card.innerHTML = `
                    <div class="card-item-left">
                        <div class="card-item-icon">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="M9 11l1.5 6 1.5-6 1.5 6 1.5-6"></path></svg>
                        </div>
                        <div>
                            <div class="card-item-title" style="display:flex; align-items:center; flex-wrap:wrap; gap:6px;">
                                ${escapeHtml(cleanName)}
                                ${modeNotice}
                            </div>
                            <div class="card-item-sub">
                                ${formatBytes(item.stats.file_size)} • ${item.stats.pages_converted} de ${item.stats.total_pages} págs
                            </div>
                        </div>
                    </div>
                    <a href="${escapeHtml(item.download_url)}" download="${escapeHtml(cleanName)}" class="btn-primary">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                        Descargar
                    </a>
                `;
                convertedList.appendChild(card);
            } else {
                const card = document.createElement('div');
                card.className = 'converted-card-item';
                card.style.borderColor = 'rgba(239, 68, 68, 0.4)';
                card.innerHTML = `
                    <div class="card-item-left">
                        <div class="card-item-icon" style="background: rgba(239, 68, 68, 0.15); color: #ef4444;">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
                        </div>
                        <div>
                            <div class="card-item-title">Error en conversión</div>
                            <div class="card-item-sub" style="color: #ef4444;">${escapeHtml(item.error)}</div>
                        </div>
                    </div>
                `;
                convertedList.appendChild(card);
            }
        });

        const succeeded = data.results.filter(item => item.status === 'success').length;
        const failed = data.results.length - succeeded;
        const resultTitle = resultsSection.querySelector('.success-title');
        const resultDescription = resultsSection.querySelector('.success-desc');
        resultsSection.querySelector('.success-icon-wrap').style.display = succeeded ? '' : 'none';
        resultTitle.textContent = succeeded === 0 ? 'No se pudo completar la conversión' : failed ? 'Conversión completada con incidencias' : '¡Conversión completada!';
        resultDescription.textContent = succeeded ? `${succeeded} documento(s) listo(s) para descargar. Los archivos temporales se conservan durante 2 horas.` : 'Revisa los mensajes de error. Puedes volver a cargar los documentos e intentarlo otra vez.';
        if (succeeded === 0) {
            showToast('No se pudo convertir ningún documento. Revisa los errores.', 'error');
        } else if (failed > 0) {
            showToast(`${succeeded} documento(s) convertido(s); ${failed} con errores.`, 'warning');
        } else {
            showToast(`${succeeded} documento(s) convertido(s) con éxito`, 'success');
        }
    }

    btnConvertAnother.addEventListener('click', () => {
        fileQueue = [];
        resultsSection.style.display = 'none';
        dropzoneCard.style.display = 'block';
    });

    // ------------------------------------------------------------
    // Open Windows Local Folder
    // ------------------------------------------------------------
    async function triggerOpenFolder() {
        try {
            const res = await secureFetch('/api/open-folder', { method: 'POST' });
            const data = await res.json().catch(() => ({}));
            if (data.status === 'disabled') {
                showToast(data.message, 'info');
                return;
            }
            if (res.ok) {
                showToast('Carpeta abierta en el explorador de archivos', 'success');
            } else {
                throw new Error();
            }
        } catch {
            showToast('Función solo disponible en aplicación de escritorio local', 'info');
        }
    }

    btnOpenFolder.addEventListener('click', triggerOpenFolder);
    btnOpenFolderAfter.addEventListener('click', triggerOpenFolder);
    btnOpenFolderFromDrawer.addEventListener('click', triggerOpenFolder);

    // ------------------------------------------------------------
    // History Drawer
    // ------------------------------------------------------------
    btnToggleHistory.addEventListener('click', () => {
        historyDrawerBackdrop.style.display = 'flex';
        document.body.style.overflow = 'hidden';
        btnToggleHistory.setAttribute('aria-expanded', 'true');
        btnCloseDrawer.focus();
        loadHistory();
    });

    function closeHistory() {
        historyDrawerBackdrop.style.display = 'none';
        document.body.style.overflow = '';
        btnToggleHistory.setAttribute('aria-expanded', 'false');
        btnToggleHistory.focus();
    }

    btnCloseDrawer.addEventListener('click', closeHistory);

    historyDrawerBackdrop.addEventListener('click', (e) => {
        if (e.target === historyDrawerBackdrop) {
            closeHistory();
        }
    });

    async function loadHistory() {
        historyList.innerHTML = '<p style="text-align:center; color:var(--text-muted); padding:20px;">Cargando historial privado...</p>';
        try {
            const res = await secureFetch('/api/history');
            if (!res.ok) throw new Error('No se pudo cargar el historial.');
            const data = await res.json();
            renderHistoryItems(data.history || []);
        } catch (err) {
            console.error(err);
            historyList.innerHTML = '<p style="color:#ef4444; text-align:center;">Error al cargar historial</p>';
        }
    }

    function renderHistoryItems(items) {
        if (items.length === 0) {
            historyList.innerHTML = `
                <div class="empty-history">
                    <div class="empty-history-illustration">
                        <div class="empty-history-orb"></div>
                        <div class="empty-history-icon-badge">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <circle cx="12" cy="12" r="10"></circle>
                                <polyline points="12 6 12 12 16 14"></polyline>
                            </svg>
                        </div>
                    </div>
                    <h4 class="empty-history-title">Tu historial está vacío</h4>
                    <p class="empty-history-desc">Los documentos que conviertas en esta sesión aparecerán aquí organizados para que los descargues al instante.</p>
                    <button class="btn-empty-convert" id="btnEmptyStartConvert" type="button">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" width="16" height="16">
                            <line x1="12" y1="5" x2="12" y2="19"></line>
                            <line x1="5" y1="12" x2="19" y2="12"></line>
                        </svg>
                        <span>Convertir un documento</span>
                    </button>
                    <div class="empty-history-privacy">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
                            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                            <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                        </svg>
                        <span>Archivos temporales de esta sesión</span>
                    </div>
                </div>
            `;
            const btnEmpty = document.getElementById('btnEmptyStartConvert');
            if (btnEmpty) {
                btnEmpty.addEventListener('click', () => {
                    closeHistory();
                    switchView('converter');
                    const dropzone = document.getElementById('dropzone');
                    if (dropzone) {
                        dropzone.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        dropzone.classList.add('highlight-pulse');
                        setTimeout(() => dropzone.classList.remove('highlight-pulse'), 1500);
                    }
                });
            }
            return;
        }

        historyList.innerHTML = '';
        items.forEach(item => {
            const cleanName = cleanFilename(item.filename);
            const lowerName = cleanName.toLowerCase();
            const isZip = lowerName.endsWith('.zip');
            const isDocx = lowerName.endsWith('.docx') || lowerName.endsWith('.doc');
            const isPdf = lowerName.endsWith('.pdf');
            
            const badgeType = isZip ? 'ZIP' : isDocx ? 'DOCX' : isPdf ? 'PDF' : lowerName.split('.').pop().toUpperCase().slice(0, 5);
            const badgeClass = isZip ? 'badge-zip' : isDocx ? 'badge-docx' : isPdf ? 'badge-pdf' : 'badge-file';

            const div = document.createElement('div');
            div.className = 'history-item';
            div.innerHTML = `
                <div class="history-item-badge ${badgeClass}">${escapeHtml(badgeType)}</div>
                <div class="history-item-info">
                    <span class="history-item-name" title="${escapeHtml(cleanName)}">${escapeHtml(cleanName)}</span>
                    <div class="history-item-meta">
                        <span>${formatBytes(item.size)}</span>
                        <span class="meta-dot">•</span>
                        <span>${escapeHtml(item.modified || 'Reciente')}</span>
                    </div>
                </div>
                <div class="history-item-btns">
                    <a href="${escapeHtml(item.download_url)}" download="${escapeHtml(cleanName)}" class="btn-history-dl" title="Descargar archivo">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                    </a>
                    <button type="button" class="btn-history-del btn-delete-history" data-filename="${escapeHtml(item.filename)}" title="Eliminar del historial">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                    </button>
                </div>
            `;
            historyList.appendChild(div);
        });

        document.querySelectorAll('.btn-delete-history').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                const fname = e.currentTarget.getAttribute('data-filename');
                btn.disabled = true;
                try {
                    const res = await secureFetch(`/api/history/${encodeURIComponent(fname)}`, { method: 'DELETE' });
                    if (!res.ok) throw new Error('No se pudo eliminar el archivo.');
                    loadHistory();
                    updateHistoryCount();
                    showToast('Documento eliminado de tu historial', 'info');
                } catch {
                    showToast('Error al eliminar documento', 'error');
                    btn.disabled = false;
                }
            });
        });
    }

    btnClearHistory.addEventListener('click', async () => {
        if (!confirm('¿Deseas eliminar todos los archivos de tu historial privado?')) return;
        try {
            const res = await secureFetch('/api/clear-history', { method: 'POST' });
            if (!res.ok) throw new Error('No se pudo vaciar el historial.');
            loadHistory();
            updateHistoryCount();
            showToast('Historial privado vaciado correctamente', 'info');
        } catch {
            showToast('Error al vaciar historial', 'error');
        }
    });

    async function updateHistoryCount() {
        try {
            const res = await secureFetch('/api/history');
            const data = await res.json();
            const count = data.history ? data.history.length : 0;
            if (count > 0) {
                historyCounter.textContent = count;
                historyCounter.style.display = 'inline-block';
            } else {
                historyCounter.style.display = 'none';
            }
        } catch {
            // Silently ignore if offline
        }
    }

    updateHistoryCount();

    document.addEventListener('keydown', e => {
        if (isConverting && e.key === 'Tab') {
            e.preventDefault();
            progressModal.focus();
        }
        if (historyDrawerBackdrop.style.display !== 'flex') return;
        if (e.key === 'Escape') closeHistory();
        if (e.key === 'Tab') {
            const controls = [...historyDrawerBackdrop.querySelectorAll('button:not(:disabled), a[href]')];
            const first = controls[0];
            const last = controls[controls.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
        }
    });

    /* ============================================================
       DocuMorph Image Studio (ICO, Background Remover, Formats)
       ============================================================ */
    let currentImageSubTool = 'ico';
    let imageLoadVersion = 0;
    let currentImageFile = null;
    let originalImageObj = null;
    let selectedTargetColor = null; // null = auto detect from corners
    let selectedFeather = 1;
    let selectedTargetFormat = 'png';
    let isImageExporting = false;

    // AI Background Removal State
    let currentBgMethod = 'ai'; // 'ai' (Reconocer Persona Inteligente) o 'color' (Croma)
    let aiSegmentedCanvas = null;
    let aiProcessedDownloadUrl = null;
    let isShowingOriginal = false;
    let isAiProcessing = false;
    let selectedAiFeather = 1;
    let selectedAiIterations = 5;
    let aiRequestVersion = 0;
    let aiAbortController = null;

    // Image Studio DOM Elements
    const imgDropzoneCard = document.getElementById('imgDropzoneCard');
    const imgDropzone = document.getElementById('imgDropzone');
    const imgFileInput = document.getElementById('imgFileInput');
    const imgStudioWorkspace = document.getElementById('imgStudioWorkspace');
    const imgCanvasStatus = document.getElementById('imgCanvasStatus');
    const imgMetaBadge = document.getElementById('imgMetaBadge');
    const btnChangeImage = document.getElementById('btnChangeImage');
    const btnClearImage = document.getElementById('btnClearImage');

    const imageCanvas = document.getElementById('imageCanvas');
    const icoPreviewGallery = document.getElementById('icoPreviewGallery');
    const removebgInfoBanner = document.getElementById('removebgInfoBanner');
    const aiRecognitionBanner = document.getElementById('aiRecognitionBanner');

    // AI Mode DOM Elements
    const labelBgMethodAi = document.getElementById('labelBgMethodAi');
    const labelBgMethodColor = document.getElementById('labelBgMethodColor');
    const radioBgMethodAi = document.getElementById('radioBgMethodAi');
    const radioBgMethodColor = document.getElementById('radioBgMethodColor');
    const panelBgAiOptions = document.getElementById('panelBgAiOptions');
    const panelBgColorOptions = document.getElementById('panelBgColorOptions');
    const btnTriggerAiDetect = document.getElementById('btnTriggerAiDetect');
    const btnTriggerAiDetectLabel = document.getElementById('btnTriggerAiDetectLabel');
    const btnQuickDetectPerson = document.getElementById('btnQuickDetectPerson');
    const btnQuickDetectPersonLabel = document.getElementById('btnQuickDetectPersonLabel');
    const btnToggleAiOriginal = document.getElementById('btnToggleAiOriginal');
    const btnToggleAiOriginalLabel = document.getElementById('btnToggleAiOriginalLabel');
    const rangeAiIterations = document.getElementById('rangeAiIterations');
    const valAiIterations = document.getElementById('valAiIterations');
    const segmentedAiFeather = document.getElementById('segmentedAiFeather');

    // Hero elements
    const imgPillText = document.getElementById('imgPillText');
    const imgHeroTitle = document.getElementById('imgHeroTitle');
    const imgHeroDesc = document.getElementById('imgHeroDesc');
    const imgActiveToolTitle = document.getElementById('imgActiveToolTitle');
    const imgSidebarTitle = document.getElementById('imgSidebarTitle');
    const imgSidebarSubtitle = document.getElementById('imgSidebarSubtitle');

    // Controls containers
    const controlsIcoMode = document.getElementById('controlsIcoMode');
    const controlsRemoveBgMode = document.getElementById('controlsRemoveBgMode');
    const controlsFormatMode = document.getElementById('controlsFormatMode');
    const btnProcessImage = document.getElementById('btnProcessImage');
    const btnProcessImageLabel = document.getElementById('btnProcessImageLabel');

    // Sub-tool switcher tabs
    const switchIco = document.getElementById('switchIco');
    const switchRemoveBg = document.getElementById('switchRemoveBg');
    const switchFormat = document.getElementById('switchFormat');

    // ICO controls
    const chkIcoSquare = document.getElementById('chkIcoSquare');
    const labelIcoPresetFull = document.getElementById('labelIcoPresetFull');
    const labelIcoPresetMenu = document.getElementById('labelIcoPresetMenu');
    const radioIcoPresetFull = document.getElementById('radioIcoPresetFull');
    const radioIcoPresetMenu = document.getElementById('radioIcoPresetMenu');

    // Remove-BG controls
    const rangeTolerance = document.getElementById('rangeTolerance');
    const valTolerance = document.getElementById('valTolerance');
    const inputTargetBgColor = document.getElementById('inputTargetBgColor');
    const btnColorAuto = document.getElementById('btnColorAuto');
    const segmentedFeather = document.getElementById('segmentedFeather');
    const chkContiguous = document.getElementById('chkContiguous');
    const chkInvertSelection = document.getElementById('chkInvertSelection');

    // Format controls
    const formatChipsGrid = document.getElementById('formatChipsGrid');
    const rangeQuality = document.getElementById('rangeQuality');
    const valQuality = document.getElementById('valQuality');
    const groupFormatQuality = document.getElementById('groupFormatQuality');

    function setImageSubTool(toolName) {
        if (isImageExporting) return;
        currentImageSubTool = toolName;

        [switchIco, switchRemoveBg, switchFormat].forEach(btn => {
            if (btn) btn.classList.remove('active');
        });

        if (toolName === 'ico') {
            if (switchIco) switchIco.classList.add('active');
            if (imgActiveToolTitle) imgActiveToolTitle.innerHTML = 'Herramienta: <strong>Imagen a .ICO</strong>';
            if (imgPillText) imgPillText.textContent = 'Iconos multi-resolución para programas y menús';
            if (imgHeroTitle) imgHeroTitle.innerHTML = 'Convierte imágenes a formato <span class="gradient-text-blue">.ICO</span> para tus programas';
            if (imgHeroDesc) imgHeroDesc.textContent = 'Genera archivos .ICO con todos los tamaños requeridos por Windows (16x16, 24x24, 32x32, 48x48, 64x64, 128x128 y 256x256) para menús de aplicaciones, ejecutables y accesos directos.';
            if (imgSidebarTitle) imgSidebarTitle.textContent = 'Opciones de Icono (.ICO)';
            if (imgSidebarSubtitle) imgSidebarSubtitle.textContent = 'Personaliza las resoluciones y características de tu archivo';
            if (btnProcessImageLabel) btnProcessImageLabel.textContent = 'Generar y Descargar Icono .ICO';

            if (controlsIcoMode) controlsIcoMode.style.display = 'block';
            if (controlsRemoveBgMode) controlsRemoveBgMode.style.display = 'none';
            if (controlsFormatMode) controlsFormatMode.style.display = 'none';
            if (icoPreviewGallery) icoPreviewGallery.style.display = 'block';
            if (removebgInfoBanner) removebgInfoBanner.style.display = 'none';
            if (aiRecognitionBanner) aiRecognitionBanner.style.display = 'none';
        } else if (toolName === 'remove-bg') {
            if (switchRemoveBg) switchRemoveBg.classList.add('active');
            if (imgActiveToolTitle) imgActiveToolTitle.innerHTML = 'Herramienta: <strong>Quitar Fondo</strong>';
            if (imgPillText) imgPillText.textContent = 'Detección inteligente de personas y recorte transparente';
            if (imgHeroTitle) imgHeroTitle.innerHTML = 'Elimina el fondo y crea <span class="gradient-text-red">PNG Transparentes</span>';
            if (imgHeroDesc) imgHeroDesc.textContent = 'Prueba el recorte automático de sujetos o elimina fondos lisos por color. Revisa la vista previa antes de descargar; la precisión depende de la imagen y del motor instalado.';
            if (imgSidebarTitle) imgSidebarTitle.textContent = 'Ajustes de Fondo Transparente';
            if (imgSidebarSubtitle) imgSidebarSubtitle.textContent = 'Detección inteligente de personas y sensibilidad de transparencia';
            if (btnProcessImageLabel) btnProcessImageLabel.textContent = 'Descargar PNG Transparente';

            if (controlsIcoMode) controlsIcoMode.style.display = 'none';
            if (controlsRemoveBgMode) controlsRemoveBgMode.style.display = 'block';
            if (controlsFormatMode) controlsFormatMode.style.display = 'none';
            if (icoPreviewGallery) icoPreviewGallery.style.display = 'none';

            setBgMethod(currentBgMethod);
        } else if (toolName === 'format') {
            if (switchFormat) switchFormat.classList.add('active');
            if (imgActiveToolTitle) imgActiveToolTitle.innerHTML = 'Herramienta: <strong>Convertir Formato</strong>';
            if (imgPillText) imgPillText.textContent = 'Conversión rápida entre JPG, PNG, WebP y BMP';
            if (imgHeroTitle) imgHeroTitle.innerHTML = 'Conversor universal de <span class="gradient-text-blue">Formatos de Imagen</span>';
            if (imgHeroDesc) imgHeroDesc.textContent = 'Transforma tus imágenes entre PNG, JPG, WebP, BMP e ICO. JPG y WebP permiten ajustar la compresión; JPG y BMP guardan la transparencia sobre fondo blanco.';
            if (imgSidebarTitle) imgSidebarTitle.textContent = 'Formato y Calidad';
            if (imgSidebarSubtitle) imgSidebarSubtitle.textContent = 'Elige el formato de destino optimizado';
            if (btnProcessImageLabel) btnProcessImageLabel.textContent = 'Convertir y Descargar Imagen';

            if (controlsIcoMode) controlsIcoMode.style.display = 'none';
            if (controlsRemoveBgMode) controlsRemoveBgMode.style.display = 'none';
            if (controlsFormatMode) controlsFormatMode.style.display = 'block';
            if (icoPreviewGallery) icoPreviewGallery.style.display = 'none';
            if (removebgInfoBanner) removebgInfoBanner.style.display = 'none';
            if (aiRecognitionBanner) aiRecognitionBanner.style.display = 'none';
        }

        if (originalImageObj) {
            renderImageStudioCanvas();
        }
    }

    // Method Switcher: AI vs Color
    function setBgMethod(method) {
        if (isImageExporting) return;
        currentBgMethod = method;
        if (method === 'ai') {
            if (radioBgMethodAi) radioBgMethodAi.checked = true;
            if (labelBgMethodAi) labelBgMethodAi.classList.add('active');
            if (labelBgMethodColor) labelBgMethodColor.classList.remove('active');
            if (panelBgAiOptions) panelBgAiOptions.style.display = 'block';
            if (panelBgColorOptions) panelBgColorOptions.style.display = 'none';
            if (aiRecognitionBanner) aiRecognitionBanner.style.display = 'flex';
            if (removebgInfoBanner) removebgInfoBanner.style.display = 'none';

            // Auto-trigger AI if image is loaded and not yet processed
            if (originalImageObj && !aiSegmentedCanvas && !isAiProcessing) {
                executeAiPersonDetection();
            }
        } else {
            if (radioBgMethodColor) radioBgMethodColor.checked = true;
            if (labelBgMethodColor) labelBgMethodColor.classList.add('active');
            if (labelBgMethodAi) labelBgMethodAi.classList.remove('active');
            if (panelBgAiOptions) panelBgAiOptions.style.display = 'none';
            if (panelBgColorOptions) panelBgColorOptions.style.display = 'block';
            if (aiRecognitionBanner) aiRecognitionBanner.style.display = 'none';
            if (removebgInfoBanner) removebgInfoBanner.style.display = 'block';
        }
        renderImageStudioCanvas();
    }

    if (labelBgMethodAi) {
        labelBgMethodAi.addEventListener('click', () => setBgMethod('ai'));
    }
    if (radioBgMethodAi) {
        radioBgMethodAi.addEventListener('change', () => setBgMethod('ai'));
    }
    if (labelBgMethodColor) {
        labelBgMethodColor.addEventListener('click', () => setBgMethod('color'));
    }
    if (radioBgMethodColor) {
        radioBgMethodColor.addEventListener('change', () => setBgMethod('color'));
    }

    // AI Iterations Slider
    if (rangeAiIterations && valAiIterations) {
        rangeAiIterations.addEventListener('input', (e) => {
            selectedAiIterations = parseInt(e.target.value, 10);
            const iterationLabels = {
                3: 'Rápida (3 pasadas)',
                4: 'Estándar (4 pasadas)',
                5: 'Alta (5 pasadas)',
                6: 'Muy Alta (6 pasadas)',
                7: 'Ultra (7 pasadas)',
                8: 'Máxima Precisión (8 pasadas)'
            };
            valAiIterations.textContent = iterationLabels[selectedAiIterations] || `${selectedAiIterations} pasadas`;
        });
        rangeAiIterations.addEventListener('change', () => {
            if (currentImageSubTool === 'remove-bg' && originalImageObj && currentBgMethod === 'ai') executeAiPersonDetection(true);
        });
    }

    // AI Feathering segmented control
    if (segmentedAiFeather) {
        const segBtns = segmentedAiFeather.querySelectorAll('.seg-btn');
        segBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                segBtns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                selectedAiFeather = parseInt(btn.getAttribute('data-feather') || '1', 10);
                if (currentImageSubTool === 'remove-bg' && originalImageObj && currentBgMethod === 'ai') {
                    executeAiPersonDetection(true);
                }
            });
        });
    }

    // Toggle Original vs AI Cutout
    if (btnToggleAiOriginal) {
        btnToggleAiOriginal.addEventListener('click', () => {
            if (!aiSegmentedCanvas) return;
            isShowingOriginal = !isShowingOriginal;
            if (isShowingOriginal) {
                if (btnToggleAiOriginalLabel) btnToggleAiOriginalLabel.textContent = 'Ver Recorte IA';
                showToast('Mostrando imagen original completa', 'info');
            } else {
                if (btnToggleAiOriginalLabel) btnToggleAiOriginalLabel.textContent = 'Ver Original';
                showToast('Mostrando persona recortada con IA', 'info');
            }
            renderImageStudioCanvas();
        });
    }

    // Trigger AI Detection Buttons
    if (btnTriggerAiDetect) {
        btnTriggerAiDetect.addEventListener('click', () => executeAiPersonDetection(true));
    }
    if (btnQuickDetectPerson) {
        btnQuickDetectPerson.addEventListener('click', () => executeAiPersonDetection(true));
    }

    if (switchIco) switchIco.addEventListener('click', () => setImageSubTool('ico'));
    if (switchRemoveBg) switchRemoveBg.addEventListener('click', () => setImageSubTool('remove-bg'));
    if (switchFormat) switchFormat.addEventListener('click', () => setImageSubTool('format'));

    // Preset selection for ICO
    if (labelIcoPresetFull && labelIcoPresetMenu) {
        labelIcoPresetFull.addEventListener('click', () => {
            radioIcoPresetFull.checked = true;
            labelIcoPresetFull.classList.add('active');
            labelIcoPresetMenu.classList.remove('active');
            if (originalImageObj) renderImageStudioCanvas();
        });
        [radioIcoPresetFull, radioIcoPresetMenu].forEach(radio => radio?.addEventListener('change', () => {
            labelIcoPresetFull.classList.toggle('active', radioIcoPresetFull.checked);
            labelIcoPresetMenu.classList.toggle('active', radioIcoPresetMenu.checked);
            if (originalImageObj) renderImageStudioCanvas();
        }));
        labelIcoPresetMenu.addEventListener('click', () => {
            radioIcoPresetMenu.checked = true;
            labelIcoPresetMenu.classList.add('active');
            labelIcoPresetFull.classList.remove('active');
            if (originalImageObj) renderImageStudioCanvas();
        });
    }
    if (chkIcoSquare) {
        chkIcoSquare.addEventListener('change', () => {
            if (originalImageObj) renderImageStudioCanvas();
        });
    }

    // Format Chips selection
    if (formatChipsGrid) {
        const chips = formatChipsGrid.querySelectorAll('.format-chip');
        chips.forEach(chip => {
            chip.addEventListener('click', () => {
                chips.forEach(c => c.classList.remove('active'));
                chip.classList.add('active');
                selectedTargetFormat = chip.getAttribute('data-format') || 'png';
                if (groupFormatQuality) {
                    groupFormatQuality.style.display = (selectedTargetFormat === 'jpg' || selectedTargetFormat === 'webp') ? 'block' : 'none';
                }
            });
        });
    }

    // Quality slider
    if (rangeQuality && valQuality) {
        rangeQuality.addEventListener('input', (e) => {
            valQuality.textContent = `${e.target.value}%`;
        });
    }

    // Tolerance slider
    if (rangeTolerance && valTolerance) {
        rangeTolerance.addEventListener('input', (e) => {
            valTolerance.textContent = `${e.target.value}%`;
            if (currentImageSubTool === 'remove-bg' && originalImageObj) {
                renderImageStudioCanvas();
            }
        });
    }

    // Color sample buttons
    document.querySelectorAll('.btn-color-sample').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.btn-color-sample').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const col = btn.getAttribute('data-color');
            if (col === 'auto') {
                selectedTargetColor = null;
            } else {
                selectedTargetColor = col;
                if (inputTargetBgColor) inputTargetBgColor.value = col;
            }
            if (currentImageSubTool === 'remove-bg' && originalImageObj) {
                renderImageStudioCanvas();
            }
        });
    });

    if (inputTargetBgColor) {
        inputTargetBgColor.addEventListener('input', (e) => {
            selectedTargetColor = e.target.value;
            document.querySelectorAll('.btn-color-sample').forEach(b => b.classList.remove('active'));
            if (currentImageSubTool === 'remove-bg' && originalImageObj) {
                renderImageStudioCanvas();
            }
        });
    }

    // Feathering segmented control
    if (segmentedFeather) {
        const segBtns = segmentedFeather.querySelectorAll('.seg-btn');
        segBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                segBtns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                selectedFeather = parseInt(btn.getAttribute('data-feather') || '1', 10);
                if (currentImageSubTool === 'remove-bg' && originalImageObj) {
                    renderImageStudioCanvas();
                }
            });
        });
    }

    if (chkContiguous) {
        chkContiguous.addEventListener('change', () => {
            if (currentImageSubTool === 'remove-bg' && originalImageObj) {
                renderImageStudioCanvas();
            }
        });
    }
    chkInvertSelection?.addEventListener('change', renderImageStudioCanvas);

    // Eyedropper on image canvas click (Remove-BG mode)
    if (imageCanvas) {
        imageCanvas.addEventListener('click', (e) => {
            if (currentImageSubTool !== 'remove-bg' || currentBgMethod !== 'color' || !originalImageObj) return;
            const rect = imageCanvas.getBoundingClientRect();
            const scaleX = imageCanvas.width / rect.width;
            const scaleY = imageCanvas.height / rect.height;
            const x = Math.max(0, Math.min(imageCanvas.width - 1, Math.floor((e.clientX - rect.left) * scaleX)));
            const y = Math.max(0, Math.min(imageCanvas.height - 1, Math.floor((e.clientY - rect.top) * scaleY)));

            // Draw original to temporary buffer to sample pre-removal color
            const tmpCanvas = document.createElement('canvas');
            tmpCanvas.width = imageCanvas.width;
            tmpCanvas.height = imageCanvas.height;
            const tmpCtx = tmpCanvas.getContext('2d');
            tmpCtx.drawImage(originalImageObj, 0, 0, tmpCanvas.width, tmpCanvas.height);
            const p = tmpCtx.getImageData(x, y, 1, 1).data;
            const hex = '#' + ((1 << 24) + (p[0] << 16) + (p[1] << 8) + p[2]).toString(16).slice(1);

            selectedTargetColor = hex;
            if (inputTargetBgColor) inputTargetBgColor.value = hex;
            document.querySelectorAll('.btn-color-sample').forEach(b => b.classList.remove('active'));
            showToast(`🎨 Color de fondo seleccionado: ${hex.toUpperCase()}`, 'info');
            renderImageStudioCanvas();
        });
    }

    // Image Dropzone & File Input Handling
    if (imgDropzone && imgFileInput) {
        imgDropzone.addEventListener('click', e => { if (e.target !== imgFileInput) imgFileInput.click(); });
        imgDropzone.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); imgFileInput.click(); }
        });

        imgDropzone.addEventListener('dragover', (e) => {
            e.preventDefault();
            imgDropzone.classList.add('drag-over');
        });

        imgDropzone.addEventListener('dragleave', () => {
            imgDropzone.classList.remove('drag-over');
        });

        imgDropzone.addEventListener('drop', (e) => {
            e.preventDefault();
            imgDropzone.classList.remove('drag-over');
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                handleSelectedImageFile(e.dataTransfer.files[0]);
            }
        });

        imgFileInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files.length > 0) {
                handleSelectedImageFile(e.target.files[0]);
            }
            imgFileInput.value = '';
        });
    }

    if (btnChangeImage && imgFileInput) {
        btnChangeImage.addEventListener('click', () => imgFileInput.click());
    }

    if (btnClearImage) {
        btnClearImage.addEventListener('click', () => {
            if (isImageExporting) return;
            imageLoadVersion++;
            cancelAiDetection();
            currentImageFile = null;
            originalImageObj = null;
            aiSegmentedCanvas = null;
            aiProcessedDownloadUrl = null;
            isShowingOriginal = false;
            if (btnToggleAiOriginal) btnToggleAiOriginal.style.display = 'none';
            if (imgStudioWorkspace) imgStudioWorkspace.style.display = 'none';
            if (imgDropzoneCard) imgDropzoneCard.style.display = 'block';
            if (imgFileInput) imgFileInput.value = '';
        });
    }

    function cancelAiDetection() {
        aiRequestVersion++;
        aiAbortController?.abort();
        aiAbortController = null;
        isAiProcessing = false;
        if (btnQuickDetectPerson) btnQuickDetectPerson.disabled = false;
        if (btnTriggerAiDetect) btnTriggerAiDetect.disabled = false;
        if (btnQuickDetectPersonLabel) btnQuickDetectPersonLabel.textContent = 'Detectar sujeto';
        if (btnTriggerAiDetectLabel) btnTriggerAiDetectLabel.textContent = 'Detectar sujeto';
    }

    async function executeAiPersonDetection(force = false) {
        if (!currentImageFile || !originalImageObj) {
            showToast('Primero carga una imagen para analizarla', 'warning');
            return;
        }

        if (isAiProcessing && !force) return;
        cancelAiDetection();
        const requestVersion = aiRequestVersion;
        const loadVersion = imageLoadVersion;
        const sourceFile = currentImageFile;
        const controller = new AbortController();
        aiAbortController = controller;
        aiSegmentedCanvas = null;
        aiProcessedDownloadUrl = null;
        if (btnToggleAiOriginal) btnToggleAiOriginal.style.display = 'none';
        isAiProcessing = true;
        if (btnQuickDetectPersonLabel) btnQuickDetectPersonLabel.textContent = 'Detectando sujeto...';
        if (btnTriggerAiDetectLabel) btnTriggerAiDetectLabel.textContent = 'Analizando silueta con IA...';
        if (btnQuickDetectPerson) btnQuickDetectPerson.disabled = true;
        if (btnTriggerAiDetect) btnTriggerAiDetect.disabled = true;

        showToast('Analizando el sujeto con el motor local. Esto puede tardar unos momentos...', 'info');

        try {
            const formData = new FormData();
            formData.append('file', sourceFile);
            formData.append('method', 'ai');
            formData.append('feather', selectedAiFeather);
            formData.append('iterations', selectedAiIterations);

            const res = await secureFetch('/api/image/remove-bg', {
                method: 'POST',
                body: formData,
                signal: controller.signal
            });

            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.detail || 'Error en el motor de detección de personas.');
            }

            const data = await res.json();
            const previewResponse = await secureFetch(data.download_url, { signal: controller.signal });
            if (!previewResponse.ok) throw new Error('No se pudo cargar la vista previa del recorte.');
            const previewUrl = URL.createObjectURL(await previewResponse.blob());
            const loadedImg = new Image();
            try {
                await new Promise((resolve, reject) => {
                    loadedImg.onload = resolve;
                    loadedImg.onerror = () => reject(new Error('No se pudo abrir la vista previa.'));
                    loadedImg.src = previewUrl;
                });
            } finally {
                URL.revokeObjectURL(previewUrl);
            }
            if (requestVersion !== aiRequestVersion || loadVersion !== imageLoadVersion) return;
            aiProcessedDownloadUrl = data.download_url;
            aiSegmentedCanvas = loadedImg;
            isShowingOriginal = false;

            if (btnToggleAiOriginal) {
                btnToggleAiOriginal.style.display = 'inline-flex';
                if (btnToggleAiOriginalLabel) btnToggleAiOriginalLabel.textContent = 'Ver Original';
            }

            renderImageStudioCanvas();
            showToast(data.mode === 'color_threshold_fallback' ? 'Se usó eliminación por color. Revisa la vista previa antes de descargar.' : 'Recorte preparado. Revisa los bordes en la vista previa antes de descargar.', 'success');
            updateHistoryCount();
        } catch (err) {
            if (err.name === 'AbortError' || requestVersion !== aiRequestVersion) return;
            console.error('Error en reconocimiento IA:', err);
            showToast(`Aviso: ${err.message}`, 'error');
        } finally {
            if (requestVersion === aiRequestVersion) {
                isAiProcessing = false;
                if (btnQuickDetectPerson) btnQuickDetectPerson.disabled = false;
                if (btnTriggerAiDetect) btnTriggerAiDetect.disabled = false;
                if (btnQuickDetectPersonLabel) btnQuickDetectPersonLabel.textContent = 'Detectar sujeto';
                if (btnTriggerAiDetectLabel) btnTriggerAiDetectLabel.textContent = 'Volver a detectar';
            }
        }
    }

    function handleSelectedImageFile(file) {
        if (isImageExporting) { showToast('Espera a que termine la descarga antes de cambiar la imagen.', 'info'); return; }
        if (!/\.(png|jpe?g|webp|bmp|ico|gif|tiff?)$/i.test(file.name)) {
            showToast('Selecciona una imagen PNG, JPG, WebP, BMP, ICO, GIF o TIFF. SVG no es compatible.', 'warning');
            return;
        }

        if (!file.size) {
            showToast('El archivo de imagen está vacío.', 'error');
            return;
        }
        if (file.size > MAX_FILE_SIZE_BYTES) {
            showToast('⚠️ La imagen supera el límite máximo permitido de 50 MB', 'error');
            return;
        }

        const loadVersion = ++imageLoadVersion;
        cancelAiDetection();
        if (btnProcessImage) btnProcessImage.disabled = true;
        const previewUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(previewUrl);
            if (loadVersion !== imageLoadVersion) return;
            cancelAiDetection();
            currentImageFile = file;
            if (btnProcessImage) btnProcessImage.disabled = false;
            originalImageObj = img;
            aiSegmentedCanvas = null;
            aiProcessedDownloadUrl = null;
            isShowingOriginal = false;
            if (btnToggleAiOriginal) btnToggleAiOriginal.style.display = 'none';

            if (imgDropzoneCard) imgDropzoneCard.style.display = 'none';
            if (imgStudioWorkspace) imgStudioWorkspace.style.display = 'grid';

            const sizeKB = (file.size / 1024).toFixed(1);
            const sizeStr = file.size > 1024 * 1024 ? `${(file.size / (1024 * 1024)).toFixed(2)} MB` : `${sizeKB} KB`;
            const ext = file.name.split('.').pop().toUpperCase();
            if (imgMetaBadge) {
                imgMetaBadge.textContent = `${ext} • ${img.naturalWidth}x${img.naturalHeight} px • ${sizeStr}`;
            }
            if (imgCanvasStatus) {
                imgCanvasStatus.textContent = file.name;
            }

            renderImageStudioCanvas();
            showToast(`Imagen ${file.name} cargada correctamente`, 'success');

            // If currently in Remove-BG mode with AI, auto-trigger person detection!
            if (currentImageSubTool === 'remove-bg' && currentBgMethod === 'ai') {
                executeAiPersonDetection();
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(previewUrl);
            if (loadVersion !== imageLoadVersion) return;
            if (btnProcessImage) btnProcessImage.disabled = false;
            showToast('No se pudo abrir la imagen. El archivo está dañado o su formato no es compatible.', 'error');
        };
        img.src = previewUrl;
    }

    // Rendering Canvas and ICO Mini Previews
    function renderImageStudioCanvas() {
        if (!originalImageObj || !imageCanvas) return;

        const ctx = imageCanvas.getContext('2d');
        const origW = originalImageObj.naturalWidth || originalImageObj.width;
        const origH = originalImageObj.naturalHeight || originalImageObj.height;

        // Set high-res canvas size matching image (capped to 1600 for smooth browser rendering)
        const maxDisplayDim = 1600;
        let targetW = origW;
        let targetH = origH;
        if (targetW > maxDisplayDim || targetH > maxDisplayDim) {
            const ratio = Math.min(maxDisplayDim / targetW, maxDisplayDim / targetH);
            targetW = Math.round(targetW * ratio);
            targetH = Math.round(targetH * ratio);
        }

        imageCanvas.width = targetW;
        imageCanvas.height = targetH;
        ctx.clearRect(0, 0, targetW, targetH);

        // If in Remove-BG mode
        if (currentImageSubTool === 'remove-bg') {
            if (currentBgMethod === 'ai') {
                if (isShowingOriginal || !aiSegmentedCanvas) {
                    ctx.drawImage(originalImageObj, 0, 0, targetW, targetH);
                } else {
                    ctx.drawImage(aiSegmentedCanvas, 0, 0, targetW, targetH);
                }
            } else {
                ctx.drawImage(originalImageObj, 0, 0, targetW, targetH);
                applyClientSideBackgroundRemoval(ctx, targetW, targetH);
            }
        } else {
            ctx.drawImage(originalImageObj, 0, 0, targetW, targetH);
        }

        // Render ICO mini previews
        renderIcoMiniPreviews(currentImageSubTool === 'ico' ? originalImageObj : imageCanvas);
    }

    function applyClientSideBackgroundRemoval(ctx, w, h) {
        const imgData = ctx.getImageData(0, 0, w, h);
        const data = imgData.data;
        const originalAlpha = chkInvertSelection?.checked ? Uint8Array.from({ length: w * h }, (_, index) => data[index * 4 + 3]) : null;

        // Target background color
        let tr, tg, tb;
        if (selectedTargetColor) {
            tr = parseInt(selectedTargetColor.slice(1, 3), 16);
            tg = parseInt(selectedTargetColor.slice(3, 5), 16);
            tb = parseInt(selectedTargetColor.slice(5, 7), 16);
        } else {
            // Auto corner sampling
            const c1 = [data[0], data[1], data[2]];
            const c2 = [data[(w - 1) * 4], data[(w - 1) * 4 + 1], data[(w - 1) * 4 + 2]];
            const c3 = [data[((h - 1) * w) * 4], data[((h - 1) * w) * 4 + 1], data[((h - 1) * w) * 4 + 2]];
            const c4 = [data[((h - 1) * w + (w - 1)) * 4], data[((h - 1) * w + (w - 1)) * 4 + 1], data[((h - 1) * w + (w - 1)) * 4 + 2]];
            tr = Math.round((c1[0] + c2[0] + c3[0] + c4[0]) / 4);
            tg = Math.round((c1[1] + c2[1] + c3[1] + c4[1]) / 4);
            tb = Math.round((c1[2] + c2[2] + c3[2] + c4[2]) / 4);
        }

        const toleranceVal = parseInt(rangeTolerance ? rangeTolerance.value : '25', 10);
        const threshold = (toleranceVal / 100.0) * 255.0;
        const isContiguous = chkContiguous ? chkContiguous.checked : true;

        function colorDist(r, g, b) {
            return Math.sqrt((r - tr) ** 2 + (g - tg) ** 2 + (b - tb) ** 2);
        }

        if (isContiguous) {
            // Fast BFS Flood-fill from borders
            const visited = new Uint8Array(w * h);
            const queue = [];

            // Seed borders
            for (let x = 0; x < w; x++) {
                // top
                let idxTop = x * 4;
                if (colorDist(data[idxTop], data[idxTop + 1], data[idxTop + 2]) <= threshold) {
                    queue.push(x, 0);
                    visited[x] = 1;
                }
                // bottom
                let idxBot = ((h - 1) * w + x) * 4;
                if (colorDist(data[idxBot], data[idxBot + 1], data[idxBot + 2]) <= threshold) {
                    queue.push(x, h - 1);
                    visited[(h - 1) * w + x] = 1;
                }
            }

            for (let y = 0; y < h; y++) {
                // left
                let idxLeft = (y * w) * 4;
                if (!visited[y * w] && colorDist(data[idxLeft], data[idxLeft + 1], data[idxLeft + 2]) <= threshold) {
                    queue.push(0, y);
                    visited[y * w] = 1;
                }
                // right
                let idxRight = (y * w + (w - 1)) * 4;
                if (!visited[y * w + (w - 1)] && colorDist(data[idxRight], data[idxRight + 1], data[idxRight + 2]) <= threshold) {
                    queue.push(w - 1, y);
                    visited[y * w + (w - 1)] = 1;
                }
            }

            let head = 0;
            while (head < queue.length) {
                const cx = queue[head++];
                const cy = queue[head++];
                const pIdx = (cy * w + cx) * 4;
                data[pIdx + 3] = 0; // Alpha transparent

                // 4-neighbors
                const neighbors = [
                    [cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]
                ];
                for (let i = 0; i < 4; i++) {
                    const nx = neighbors[i][0];
                    const ny = neighbors[i][1];
                    if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
                        const nPos = ny * w + nx;
                        if (!visited[nPos]) {
                            visited[nPos] = 1;
                            const nDataIdx = nPos * 4;
                            if (colorDist(data[nDataIdx], data[nDataIdx + 1], data[nDataIdx + 2]) <= threshold) {
                                queue.push(nx, ny);
                            }
                        }
                    }
                }
            }
        } else {
            // Global color keying
            const len = w * h;
            for (let i = 0; i < len; i++) {
                const pIdx = i * 4;
                if (colorDist(data[pIdx], data[pIdx + 1], data[pIdx + 2]) <= threshold) {
                    data[pIdx + 3] = 0;
                }
            }
        }

        if (originalAlpha) {
            for (let index = 0; index < w * h; index++) {
                data[index * 4 + 3] = originalAlpha[index] - data[index * 4 + 3];
            }
        }
        ctx.putImageData(imgData, 0, 0);
    }

    function renderIcoMiniPreviews(sourceCanvasOrImg) {
        const sizes = [16, 24, 32, 48, 64, 128, 256];
        sizes.forEach(sz => {
            const cv = document.getElementById(`canvasIco${sz}`);
            if (!cv) return;
            const cCtx = cv.getContext('2d');
            cCtx.clearRect(0, 0, sz, sz);
            cCtx.imageSmoothingEnabled = true;
            cCtx.imageSmoothingQuality = 'high';

            // Preserve aspect ratio inside square icon cell
            const sW = sourceCanvasOrImg.width || sourceCanvasOrImg.naturalWidth;
            const sH = sourceCanvasOrImg.height || sourceCanvasOrImg.naturalHeight;
            const keepAspect = !chkIcoSquare || chkIcoSquare.checked || currentImageSubTool !== 'ico';
            const scale = Math.min(sz / sW, sz / sH);
            const dW = keepAspect ? Math.max(1, Math.round(sW * scale)) : sz;
            const dH = keepAspect ? Math.max(1, Math.round(sH * scale)) : sz;
            const dX = Math.round((sz - dW) / 2);
            const dY = Math.round((sz - dH) / 2);

            cCtx.drawImage(sourceCanvasOrImg, dX, dY, dW, dH);
        });
    }

    // Process & Download Image Button
    async function downloadImage(url, filename) {
        const response = await secureFetch(url);
        if (!response.ok) throw new Error('El archivo ya no está disponible. Vuelve a procesar la imagen.');
        const blobUrl = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
    }

    if (btnProcessImage) {
        btnProcessImage.addEventListener('click', async () => {
            if (isImageExporting) return;
            if (isAiProcessing && currentImageSubTool === 'remove-bg' && currentBgMethod === 'ai') {
                showToast('Espera a que termine el análisis y revisa la vista previa.', 'info');
                return;
            }
            if (!currentImageFile) {
                showToast('Por favor carga primero una imagen', 'warning');
                return;
            }

            isImageExporting = true;
            btnProcessImage.disabled = true;
            btnProcessImage.setAttribute('aria-busy', 'true');
            btnProcessImageLabel.textContent = 'Procesando imagen...';

            try {
                let endpoint = '';
                const formData = new FormData();
                formData.append('file', currentImageFile);

                if (currentImageSubTool === 'ico') {
                    endpoint = '/api/image/to-ico';
                    const isFull = radioIcoPresetFull ? radioIcoPresetFull.checked : true;
                    formData.append('sizes', isFull ? '16,24,32,48,64,128,256' : '16,24');
                    formData.append('keep_aspect', chkIcoSquare ? chkIcoSquare.checked : true);
                } else if (currentImageSubTool === 'remove-bg') {
                    if (currentBgMethod === 'ai') {
                        if (aiProcessedDownloadUrl) {
                            const baseName = currentImageFile.name.replace(/\.[^/.]+$/, '');
                            const outName = `${baseName}_transparente.png`;
                            await downloadImage(aiProcessedDownloadUrl, outName);
                            showToast(`Descarga iniciada: ${outName}`, 'success');
                            loadHistory();
                            updateHistoryCount();
                            return;
                        } else {
                            await executeAiPersonDetection(true);
                            if (!aiProcessedDownloadUrl) throw new Error('No se pudo preparar el recorte. Prueba el modo por color.');
                            showToast('Revisa la vista previa y pulsa de nuevo Descargar PNG Transparente.', 'info');
                            return;
                        }
                    } else {
                        endpoint = '/api/image/remove-bg';
                        formData.append('method', 'color');
                        formData.append('tolerance', rangeTolerance ? rangeTolerance.value : 25);
                        formData.append('feather', selectedFeather);
                        formData.append('contiguous', chkContiguous ? chkContiguous.checked : true);
                        formData.append('invert', chkInvertSelection ? chkInvertSelection.checked : false);
                        if (selectedTargetColor) {
                            formData.append('target_hex', selectedTargetColor);
                        }
                    }
                } else if (currentImageSubTool === 'format') {
                    endpoint = '/api/image/convert-format';
                    formData.append('target_format', selectedTargetFormat);
                    formData.append('quality', rangeQuality ? rangeQuality.value : 95);
                }

                const res = await secureFetch(endpoint, {
                    method: 'POST',
                    body: formData
                });

                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error(err.detail || 'Error en el procesamiento de la imagen');
                }

                const data = await res.json();

                await downloadImage(data.download_url, data.filename);
                showToast(`Archivo generado. Descarga iniciada: ${data.filename}`, 'success');
                loadHistory();
                updateHistoryCount();
            } catch (err) {
                showToast(`Error: ${err.message}`, 'error');
            } finally {
                isImageExporting = false;
                btnProcessImage.disabled = false;
                btnProcessImage.setAttribute('aria-busy', 'false');
                btnProcessImageLabel.textContent = currentImageSubTool === 'ico' ? 'Generar y Descargar Icono .ICO' : currentImageSubTool === 'remove-bg' ? 'Descargar PNG Transparente' : 'Convertir y Descargar Imagen';
            }
        });
    }

    // ============================================================
    // MÓDULO: UNIR PDF (DOCUMORPH PDF MERGER)
    // ============================================================
    function initMergePdfTool() {
        const mergeDropzoneCard = document.getElementById('mergeDropzoneCard');
        const mergeDropzone = document.getElementById('mergeDropzone');
        const mergeFileInput = document.getElementById('mergeFileInput');
        const mergeWorkspace = document.getElementById('mergeWorkspace');
        const mergeQueueList = document.getElementById('mergeQueueList');
        const mergeCountText = document.getElementById('mergeCountText');
        const mergePagesBadge = document.getElementById('mergePagesBadge');
        const btnMergeAddMore = document.getElementById('btnMergeAddMore');
        const btnMergeClear = document.getElementById('btnMergeClear');
        const mergeCustomName = document.getElementById('mergeCustomName');
        const btnExecuteMerge = document.getElementById('btnExecuteMerge');
        const btnExecuteMergeLabel = document.getElementById('btnExecuteMergeLabel');
        const mergeResultsSection = document.getElementById('mergeResultsSection');
        const mergeResultCard = document.getElementById('mergeResultCard');
        const btnOpenFolderAfterMerge = document.getElementById('btnOpenFolderAfterMerge');
        const btnMergeAnother = document.getElementById('btnMergeAnother');

        if (!mergeDropzone || !mergeFileInput) return;

        let mergeFilesQueue = [];
        let isMerging = false;
        let isMergeUploading = false;

        function updateMergeControls() {
            const locked = isMerging || isMergeUploading;
            [mergeFileInput, btnMergeClear, btnMergeAddMore, mergeCustomName].forEach(control => { if (control) control.disabled = locked; });
            if (btnExecuteMerge) btnExecuteMerge.disabled = locked || mergeFilesQueue.length < 2;
            if (btnMergeAddMore) btnMergeAddMore.disabled = locked || mergeFilesQueue.length >= MAX_BATCH_FILES;
            mergeDropzone.setAttribute('aria-disabled', String(locked));
            mergeQueueList?.querySelectorAll('.btn-move-up').forEach(button => { button.disabled = locked || Number(button.dataset.index) === 0; });
            mergeQueueList?.querySelectorAll('.btn-move-down').forEach(button => { button.disabled = locked || Number(button.dataset.index) === mergeFilesQueue.length - 1; });
            mergeQueueList?.querySelectorAll('.btn-merge-remove').forEach(button => { button.disabled = locked; });
        }

        // Trigger file picker
        mergeDropzone.addEventListener('click', (e) => {
            if (!isMerging && !isMergeUploading && e.target !== mergeFileInput) mergeFileInput.click();
        });

        if (btnMergeAddMore) {
            btnMergeAddMore.addEventListener('click', () => { if (!isMerging && !isMergeUploading) mergeFileInput.click(); });
        }

        mergeFileInput.addEventListener('change', () => {
            if (mergeFileInput.files && mergeFileInput.files.length) {
                handleMergeUpload(Array.from(mergeFileInput.files));
                mergeFileInput.value = '';
            }
        });

        // Drag & Drop
        let mergeDragCounter = 0;
        mergeDropzone.addEventListener('dragenter', (e) => {
            e.preventDefault();
            e.stopPropagation();
            mergeDragCounter++;
            mergeDropzone.classList.add('drag-active');
        });
        mergeDropzone.addEventListener('dragleave', (e) => {
            e.preventDefault();
            e.stopPropagation();
            mergeDragCounter--;
            if (mergeDragCounter <= 0) {
                mergeDragCounter = 0;
                mergeDropzone.classList.remove('drag-active');
            }
        });
        mergeDropzone.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.stopPropagation();
        });
        mergeDropzone.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            mergeDragCounter = 0;
            mergeDropzone.classList.remove('drag-active');
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
                handleMergeUpload(Array.from(e.dataTransfer.files));
            }
        });

        async function handleMergeUpload(files) {
            if (isMerging || isMergeUploading) return;
            const pdfFiles = files.filter(f => f.name.toLowerCase().endsWith('.pdf') && f.size > 0 && f.size <= MAX_FILE_SIZE_BYTES);
            if (pdfFiles.length !== files.length) showToast('Se omitieron archivos no PDF, vacíos o mayores de 50 MB.', 'warning');
            if (!pdfFiles.length) {
                showToast('Por favor selecciona únicamente archivos PDF válidos (.pdf)', 'error');
                return;
            }

            if (mergeFilesQueue.length + pdfFiles.length > MAX_BATCH_FILES) {
                showToast('Límite máximo de 20 documentos PDF para combinar', 'error');
                return;
            }

            const formData = new FormData();
            pdfFiles.forEach(file => {
                if (file.size > MAX_FILE_SIZE_BYTES) {
                    showToast(`El archivo ${file.name} supera el límite de 50 MB`, 'error');
                } else {
                    formData.append('files', file);
                }
            });

            showToast(`Cargando e inspeccionando ${pdfFiles.length} documento(s)...`, 'info');
            isMergeUploading = true;
            updateMergeControls();

            try {
                const res = await secureFetch('/api/upload', {
                    method: 'POST',
                    body: formData
                });
                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error(err.detail || 'Error al subir los archivos para unir');
                }
                const data = await res.json();
                (data.files || []).filter(f => f.error).forEach(f => showToast(`${f.filename || 'PDF'}: ${f.error}`, 'error'));
                const uploaded = (data.files || []).filter(f => !f.error);

                if (!uploaded.length) {
                    showToast('No se pudieron procesar los archivos PDF seleccionados', 'error');
                    return;
                }

                uploaded.forEach(item => {
                    mergeFilesQueue.push({
                        file_id: item.file_id,
                        original_name: item.original_filename || item.filename,
                        total_pages: item.total_pages || 1,
                        file_size: item.file_size || 0,
                        thumbnail: item.thumbnail || ''
                    });
                });

                renderMergeQueue();
                showToast(`${uploaded.length} archivo(s) agregado(s) a la cola de unión`, 'success');
            } catch (err) {
                showToast(`Error al cargar documentos: ${err.message}`, 'error');
            } finally {
                isMergeUploading = false;
                updateMergeControls();
            }
        }

        function renderMergeQueue() {
            document.getElementById('mergePdfView')?.classList.remove('has-merge-result');
            updateMergeControls();
            if (mergeFilesQueue.length === 0) {
                mergeDropzoneCard.style.display = 'block';
                mergeWorkspace.style.display = 'none';
                mergeResultsSection.style.display = 'none';
                return;
            }

            mergeDropzoneCard.style.display = 'none';
            mergeWorkspace.style.display = 'grid';
            mergeResultsSection.style.display = 'none';

            const totalPages = mergeFilesQueue.reduce((acc, f) => acc + (f.total_pages || 0), 0);
            if (mergeCountText) {
                mergeCountText.textContent = `${mergeFilesQueue.length} ${mergeFilesQueue.length === 1 ? 'archivo preparado' : 'archivos preparados'}`;
            }
            if (mergePagesBadge) {
                mergePagesBadge.textContent = `${totalPages} ${totalPages === 1 ? 'página' : 'páginas en total'}`;
            }

            mergeQueueList.innerHTML = '';
            mergeFilesQueue.forEach((item, index) => {
                const row = document.createElement('div');
                row.className = 'merge-queue-item';

                const thumbHtml = item.thumbnail
                    ? `<img src="${escapeHtml(item.thumbnail)}" alt="Miniatura">`
                    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`;

                row.innerHTML = `
                    <div class="merge-order-badge" title="Posición en el PDF">${index + 1}</div>
                    <div class="merge-item-thumb">${thumbHtml}</div>
                    <div class="merge-item-info">
                        <span class="merge-item-title" title="${escapeHtml(item.original_name)}">${escapeHtml(item.original_name)}</span>
                        <div class="merge-item-meta">
                            <span>📄 ${item.total_pages} ${item.total_pages === 1 ? 'página' : 'páginas'}</span>
                            <span>⚖️ ${formatBytes(item.file_size)}</span>
                        </div>
                    </div>
                    <div class="merge-item-actions">
                        <button type="button" class="btn-merge-reorder btn-move-up" title="Mover arriba" data-index="${index}" ${index === 0 ? 'disabled' : ''}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="18 15 12 9 6 15"></polyline></svg>
                        </button>
                        <button type="button" class="btn-merge-reorder btn-move-down" title="Mover abajo" data-index="${index}" ${index === mergeFilesQueue.length - 1 ? 'disabled' : ''}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
                        </button>
                        <button type="button" class="btn-merge-remove" title="Quitar archivo" data-index="${index}">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                        </button>
                    </div>
                `;

                row.querySelector('.btn-move-up')?.addEventListener('click', () => {
                    if (isMerging || isMergeUploading) return;
                    if (index > 0) {
                        const temp = mergeFilesQueue[index];
                        mergeFilesQueue[index] = mergeFilesQueue[index - 1];
                        mergeFilesQueue[index - 1] = temp;
                        renderMergeQueue();
                    }
                });

                row.querySelector('.btn-move-down')?.addEventListener('click', () => {
                    if (isMerging || isMergeUploading) return;
                    if (index < mergeFilesQueue.length - 1) {
                        const temp = mergeFilesQueue[index];
                        mergeFilesQueue[index] = mergeFilesQueue[index + 1];
                        mergeFilesQueue[index + 1] = temp;
                        renderMergeQueue();
                    }
                });

                row.querySelector('.btn-merge-remove')?.addEventListener('click', () => {
                    if (isMerging || isMergeUploading) return;
                    mergeFilesQueue.splice(index, 1);
                    renderMergeQueue();
                    showToast('Documento quitado de la lista', 'info');
                });

                mergeQueueList.appendChild(row);
            });
            updateMergeControls();
        }

        if (btnMergeClear) {
            btnMergeClear.addEventListener('click', () => {
                if (isMerging || isMergeUploading) return;
                mergeFilesQueue = [];
                renderMergeQueue();
                showToast('Lista de unión vaciada', 'info');
            });
        }

        // Execute Merge Action
        if (btnExecuteMerge) {
            btnExecuteMerge.addEventListener('click', async () => {
                if (isMerging || isMergeUploading) return;
                if (mergeFilesQueue.length < 2) {
                    showToast('Se requieren al menos 2 archivos PDF para realizar la unión', 'error');
                    return;
                }

                isMerging = true;
                updateMergeControls();
                if (btnExecuteMergeLabel) btnExecuteMergeLabel.textContent = 'Uniendo documentos...';

                // Modal de progreso
                if (progressModal) {
                    progressModal.style.display = 'flex';
                    const pTitle = document.getElementById('progressTitle');
                    const pSub = document.getElementById('progressSubtitle');
                    if (pTitle) pTitle.textContent = 'Uniendo archivos PDF...';
                    if (pSub) pSub.textContent = 'Ensamblando páginas vectoriales y manteniendo la resolución original.';
                    if (progressBarFill) progressBarFill.style.width = '35%';
                    [step1, step2, step3, step4].forEach((s, i) => {
                        if (s) s.className = i <= 1 ? 'step-item active' : 'step-item';
                    });
                }

                try {
                    const customName = mergeCustomName ? mergeCustomName.value.trim() : 'Documentos_Unidos.pdf';
                    const fileIds = mergeFilesQueue.map(f => f.file_id);

                    if (progressBarFill) progressBarFill.style.width = '70%';

                    const res = await secureFetch('/api/pdf/merge', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            file_ids: fileIds,
                            custom_name: customName
                        })
                    });

                    if (!res.ok) {
                        const err = await res.json().catch(() => ({}));
                        throw new Error(err.detail || 'Error al unir los archivos PDF');
                    }

                    const data = await res.json();

                    if (progressBarFill) progressBarFill.style.width = '100%';
                    [step1, step2, step3, step4].forEach(s => { if (s) s.className = 'step-item completed'; });

                    await new Promise(r => setTimeout(r, 450));
                    if (progressModal) progressModal.style.display = 'none';

                    // Mostrar resultado exitoso
                    if (mergeWorkspace) mergeWorkspace.style.display = 'none';
                    if (mergeResultsSection) mergeResultsSection.style.display = 'block';
                    document.getElementById('mergePdfView')?.classList.add('has-merge-result');
                    const resultSummary = document.getElementById('mergeResultSummary');
                    if (resultSummary) resultSummary.textContent = `${mergeFilesQueue.length} documentos reunidos en un archivo, listo para descargar.`;

                    if (mergeResultCard) {
                        mergeResultCard.innerHTML = `
                            <div class="merge-download-card">
                                <div class="merge-pdf-badge" aria-hidden="true">
                                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg>
                                    <span>PDF</span>
                                </div>
                                <div class="merge-file-details">
                                    <span class="merge-file-label">Tu documento unido</span>
                                    <strong class="merge-file-name" title="${escapeHtml(data.filename)}">${escapeHtml(data.filename)}</strong>
                                    <div class="merge-file-meta">
                                        <span>${data.stats.total_pages} ${data.stats.total_pages === 1 ? 'página' : 'páginas'}</span>
                                        <span>${formatBytes(data.stats.file_size)}</span>
                                        <span class="merge-ready-label"><i aria-hidden="true"></i>Listo</span>
                                    </div>
                                </div>
                                <a href="${escapeHtml(data.download_url)}" class="merge-download-button" download="${escapeHtml(data.filename)}" aria-label="Descargar ${escapeHtml(data.filename)}">
                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M12 3v12m-5-5 5 5 5-5"/></svg>
                                    Descargar PDF
                                </a>
                            </div>
                        `;
                    }
                    mergeResultsSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    mergeResultCard?.querySelector('a')?.focus({ preventScroll: true });

                    showToast(`¡Documento unificado listo! (${data.stats.total_pages} páginas)`, 'success');
                    loadHistory();
                    updateHistoryCount();
                } catch (err) {
                    if (progressModal) progressModal.style.display = 'none';
                    showToast(`Error al unir PDFs: ${err.message}`, 'error');
                } finally {
                    isMerging = false;
                    updateMergeControls();
                    if (btnExecuteMergeLabel) btnExecuteMergeLabel.textContent = 'Unir Archivos PDF';
                }
            });
        }

        if (btnOpenFolderAfterMerge) {
            btnOpenFolderAfterMerge.addEventListener('click', async () => {
                try {
                    const res = await secureFetch('/api/open-folder', { method: 'POST' });
                    const d = await res.json();
                    if (d.status === 'disabled') {
                        showToast(d.message || 'Descarga mediante tu navegador', 'info');
                    } else if (d.status === 'success') {
                        showToast('Carpeta de salida abierta en tu explorador', 'success');
                    }
                } catch {
                    showToast('Usa el botón de descarga para guardar tu archivo', 'info');
                }
            });
        }

        if (btnMergeAnother) {
            btnMergeAnother.addEventListener('click', () => {
                mergeFilesQueue = [];
                renderMergeQueue();
                switchView('merge');
            });
        }
    }

    // ============================================================
    // MÓDULO: EDITAR PDF (DOCUMORPH PDF EDITOR)
    // ============================================================
    function initEditPdfTool() {
        const editDropzoneCard = document.getElementById('editDropzoneCard');
        const editDropzone = document.getElementById('editDropzone');
        const editFileInput = document.getElementById('editFileInput');
        const editWorkspace = document.getElementById('editWorkspace');
        const editDocName = document.getElementById('editDocName');
        const btnPrevPage = document.getElementById('btnPrevPage');
        const spanPageNum = document.getElementById('spanPageNum');
        const btnNextPage = document.getElementById('btnNextPage');
        const btnZoomOut = document.getElementById('btnZoomOut');
        const spanZoomLevel = document.getElementById('spanZoomLevel');
        const btnZoomIn = document.getElementById('btnZoomIn');
        const btnRotatePage = document.getElementById('btnRotatePage');
        const btnDeletePage = document.getElementById('btnDeletePage');
        const btnUndoEdit = document.getElementById('btnUndoEdit');
        const btnChangeEditPdf = document.getElementById('btnChangeEditPdf');

        const pdfStageViewport = document.getElementById('pdfStageViewport');
        const pdfPageContainer = document.getElementById('pdfPageContainer');
        const pdfCanvas = document.getElementById('pdfCanvas');
        const annotationCanvas = document.getElementById('annotationCanvas');
        const pdfOverlayElements = document.getElementById('pdfOverlayElements');

        const editorToolBtns = document.querySelectorAll('.editor-tool-btn');
        const panelEditText = document.getElementById('panelEditText');
        const panelEditDraw = document.getElementById('panelEditDraw');
        const panelEditRect = document.getElementById('panelEditRect');
        const panelEditImage = document.getElementById('panelEditImage');

        const rangeTextSize = document.getElementById('rangeTextSize');
        const valTextSize = document.getElementById('valTextSize');
        const pickerTextColor = document.getElementById('pickerTextColor');
        const paletteTextColors = document.getElementById('paletteTextColors');

        const rangeStrokeWidth = document.getElementById('rangeStrokeWidth');
        const valStrokeWidth = document.getElementById('valStrokeWidth');
        const pickerStrokeColor = document.getElementById('pickerStrokeColor');
        const paletteStrokeColors = document.getElementById('paletteStrokeColors');
        const drawInstructionHint = document.getElementById('drawInstructionHint');

        const segmentedRectMode = document.getElementById('segmentedRectMode');
        const stampFileInput = document.getElementById('stampFileInput');
        const btnUploadStamp = document.getElementById('btnUploadStamp');

        const editCustomName = document.getElementById('editCustomName');
        const editPendingCountText = document.getElementById('editPendingCountText');
        const btnSaveEditedPdf = document.getElementById('btnSaveEditedPdf');
        const editResultsSection = document.getElementById('editResultsSection');
        const editResultCard = document.getElementById('editResultCard');
        const btnOpenFolderAfterEdit = document.getElementById('btnOpenFolderAfterEdit');
        const btnEditAnother = document.getElementById('btnEditAnother');

        if (!editDropzone || !editFileInput || !pdfCanvas || !annotationCanvas) return;

        // Estado del editor
        let currentFileId = null;
        let currentFilename = '';
        let totalPages = 0;
        let currentPageIndex = 0;
        let pageWidthPts = 595.0;
        let pageHeightPts = 842.0;
        let zoomLevel = 1.0;

        // Estructura de anotaciones por página (índice 0-based):
        // { rotation: 0, texts: [], drawings: [], rectangles: [], images: [] }
        let pageData = {};
        let deletedPages = new Set();

        document.getElementById('btnOpenTextPdfEditor')?.addEventListener('click', () => {
            switchView('pdf-text-editor');
            if (currentFileId) {
                document.dispatchEvent(new CustomEvent('documorph:open-text-pdf', { detail: {
                    file_id: currentFileId, original_filename: currentFilename, total_pages: totalPages
                } }));
            }
        });

        // Herramienta activa
        let activeTool = 'text'; // 'text' | 'draw' | 'highlight' | 'rect' | 'image'
        let currentTextColor = '#0f172a';
        let currentTextSize = 16;
        let currentStrokeColor = '#dc2626';
        let currentStrokeWidth = 3;
        let rectPreset = 'whiteout'; // 'whiteout' | 'highlight' | 'border'
        let stampImageData = null;

        // Variables de dibujo interactivo
        let isDrawing = false;
        let liveStroke = [];
        let rectStart = null;

        function getPageAnnotations(idx) {
            if (!pageData[idx]) {
                pageData[idx] = {
                    rotation: 0,
                    texts: [],
                    drawings: [],
                    rectangles: [],
                    images: []
                };
            }
            return pageData[idx];
        }

        function hexToNormalized(hex) {
            let c = hex.replace('#', '');
            if (c.length === 3) c = c.split('').map(x => x + x).join('');
            const n = parseInt(c, 16) || 0;
            return [
                Math.round(((n >> 16) & 255) / 255 * 1000) / 1000,
                Math.round(((n >> 8) & 255) / 255 * 1000) / 1000,
                Math.round((n & 255) / 255 * 1000) / 1000
            ];
        }

        // Dropzone listeners
        editDropzone.addEventListener('click', (e) => {
            if (e.target !== editFileInput) editFileInput.click();
        });

        editFileInput.addEventListener('change', () => {
            if (editFileInput.files && editFileInput.files[0]) {
                handleEditUpload(editFileInput.files[0]);
                editFileInput.value = '';
            }
        });

        // Drag & drop
        let editDragCounter = 0;
        editDropzone.addEventListener('dragenter', (e) => {
            e.preventDefault();
            e.stopPropagation();
            editDragCounter++;
            editDropzone.classList.add('drag-active');
        });
        editDropzone.addEventListener('dragleave', (e) => {
            e.preventDefault();
            e.stopPropagation();
            editDragCounter--;
            if (editDragCounter <= 0) {
                editDragCounter = 0;
                editDropzone.classList.remove('drag-active');
            }
        });
        editDropzone.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.stopPropagation();
        });
        editDropzone.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            editDragCounter = 0;
            editDropzone.classList.remove('drag-active');
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
                handleEditUpload(e.dataTransfer.files[0]);
            }
        });

        async function handleEditUpload(file) {
            if (!file.name.toLowerCase().endsWith('.pdf')) {
                showToast('Por favor selecciona un archivo PDF (.pdf)', 'error');
                return;
            }
            if (file.size > MAX_FILE_SIZE_BYTES) {
                showToast('El archivo supera el límite de 50 MB', 'error');
                return;
            }

            const formData = new FormData();
            formData.append('files', file);

            showToast('Cargando documento para edición...', 'info');

            try {
                const res = await secureFetch('/api/upload', {
                    method: 'POST',
                    body: formData
                });
                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error(err.detail || 'Error al subir el PDF');
                }
                const data = await res.json();
                const fileInfo = (data.files || [])[0];
                if (!fileInfo || fileInfo.error) {
                    throw new Error(fileInfo ? fileInfo.error : 'Documento inválido');
                }

                currentFileId = fileInfo.file_id;
                currentFilename = fileInfo.original_filename || fileInfo.filename || file.name;
                totalPages = fileInfo.total_pages || 1;
                currentPageIndex = 0;
                pageData = {};
                deletedPages = new Set();
                zoomLevel = 1.0;

                if (editDocName) editDocName.textContent = currentFilename;
                if (editCustomName) {
                    const stem = currentFilename.replace(/\.pdf$/i, '');
                    editCustomName.value = `${stem}_editado.pdf`;
                }

                editDropzoneCard.style.display = 'none';
                editWorkspace.style.display = 'grid';
                editResultsSection.style.display = 'none';

                await loadCurrentPagePreview();
                showToast(`PDF cargado: ${totalPages} ${totalPages === 1 ? 'página' : 'páginas'} listas para editar`, 'success');
            } catch (err) {
                showToast(`Error al abrir PDF: ${err.message}`, 'error');
            }
        }

        async function loadCurrentPagePreview() {
            if (!currentFileId) return;

            // Saltar páginas eliminadas si es posible
            if (deletedPages.has(currentPageIndex)) {
                let nextAvail = -1;
                for (let i = 0; i < totalPages; i++) {
                    if (!deletedPages.has(i)) {
                        nextAvail = i;
                        break;
                    }
                }
                if (nextAvail === -1) {
                    showToast('Se han marcado todas las páginas para eliminar', 'error');
                    deletedPages.delete(currentPageIndex);
                } else {
                    currentPageIndex = nextAvail;
                }
            }

            if (spanPageNum) {
                spanPageNum.textContent = `Pág. ${currentPageIndex + 1} / ${totalPages}`;
            }
            if (btnPrevPage) btnPrevPage.disabled = currentPageIndex <= 0;
            if (btnNextPage) btnNextPage.disabled = currentPageIndex >= totalPages - 1;

            try {
                const res = await secureFetch('/api/pdf/page-preview', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        file_id: currentFileId,
                        page_index: currentPageIndex,
                        dpi: 140
                    })
                });

                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error(err.detail || 'Error al obtener página');
                }

                const data = await res.json();
                pageWidthPts = data.width_pts || 595.0;
                pageHeightPts = data.height_pts || 842.0;

                const img = new Image();
                img.onload = () => {
                    pdfCanvas.width = img.width;
                    pdfCanvas.height = img.height;
                    const ctx = pdfCanvas.getContext('2d');
                    ctx.drawImage(img, 0, 0);

                    annotationCanvas.width = img.width;
                    annotationCanvas.height = img.height;

                    applyZoom();
                    renderPageAnnotations();
                };
                img.src = data.image_b64;
            } catch (err) {
                showToast(`Error de visualización: ${err.message}`, 'error');
            }
        }

        function applyZoom() {
            if (!pdfPageContainer) return;
            pdfPageContainer.style.transform = `scale(${zoomLevel})`;
            if (spanZoomLevel) {
                spanZoomLevel.textContent = `${Math.round(zoomLevel * 100)}%`;
            }
        }

        if (btnZoomIn) {
            btnZoomIn.addEventListener('click', () => {
                if (zoomLevel < 2.2) {
                    zoomLevel = Math.min(2.5, zoomLevel + 0.15);
                    applyZoom();
                }
            });
        }

        if (btnZoomOut) {
            btnZoomOut.addEventListener('click', () => {
                if (zoomLevel > 0.5) {
                    zoomLevel = Math.max(0.4, zoomLevel - 0.15);
                    applyZoom();
                }
            });
        }

        // Page navigation
        if (btnPrevPage) {
            btnPrevPage.addEventListener('click', () => {
                if (currentPageIndex > 0) {
                    currentPageIndex--;
                    loadCurrentPagePreview();
                }
            });
        }

        if (btnNextPage) {
            btnNextPage.addEventListener('click', () => {
                if (currentPageIndex < totalPages - 1) {
                    currentPageIndex++;
                    loadCurrentPagePreview();
                }
            });
        }

        // Page actions: Rotate
        if (btnRotatePage) {
            btnRotatePage.addEventListener('click', () => {
                const ann = getPageAnnotations(currentPageIndex);
                ann.rotation = (ann.rotation + 90) % 360;
                renderPageAnnotations();
                updatePendingCount();
                showToast(`Página ${currentPageIndex + 1} rotada 90°`, 'info');
            });
        }

        // Page actions: Delete
        if (btnDeletePage) {
            btnDeletePage.addEventListener('click', () => {
                if (deletedPages.size >= totalPages - 1 && !deletedPages.has(currentPageIndex)) {
                    showToast('No puedes eliminar todas las páginas del PDF', 'error');
                    return;
                }
                const confirmDel = confirm(`¿Deseas excluir la Página ${currentPageIndex + 1} del documento final?`);
                if (confirmDel) {
                    deletedPages.add(currentPageIndex);
                    updatePendingCount();
                    showToast(`Página ${currentPageIndex + 1} marcada para eliminación`, 'info');
                    loadCurrentPagePreview();
                }
            });
        }

        // Undo
        if (btnUndoEdit) {
            btnUndoEdit.addEventListener('click', () => {
                const ann = getPageAnnotations(currentPageIndex);
                if (ann.texts.length) {
                    ann.texts.pop();
                } else if (ann.drawings.length) {
                    ann.drawings.pop();
                } else if (ann.rectangles.length) {
                    ann.rectangles.pop();
                } else if (ann.images.length) {
                    ann.images.pop();
                } else if (ann.rotation !== 0) {
                    ann.rotation = (ann.rotation - 90 + 360) % 360;
                } else {
                    showToast('No hay acciones recientes para deshacer en esta página', 'info');
                    return;
                }
                renderPageAnnotations();
                updatePendingCount();
                showToast('Última anotación deshecha', 'info');
            });
        }

        if (btnChangeEditPdf) {
            btnChangeEditPdf.addEventListener('click', () => {
                editDropzoneCard.style.display = 'block';
                editWorkspace.style.display = 'none';
            });
        }

        // Tool Selector Tabs
        editorToolBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                editorToolBtns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                activeTool = btn.getAttribute('data-edit-tool');

                [panelEditText, panelEditDraw, panelEditRect, panelEditImage].forEach(p => {
                    if (p) p.style.display = 'none';
                });

                if (activeTool === 'text') {
                    if (panelEditText) panelEditText.style.display = 'block';
                    annotationCanvas.style.cursor = 'text';
                } else if (activeTool === 'draw') {
                    if (panelEditDraw) panelEditDraw.style.display = 'block';
                    if (drawInstructionHint) drawInstructionHint.textContent = '💡 Haz clic y arrastra sobre la página para dibujar libremente.';
                    annotationCanvas.style.cursor = 'crosshair';
                } else if (activeTool === 'highlight') {
                    if (panelEditDraw) panelEditDraw.style.display = 'block';
                    if (drawInstructionHint) drawInstructionHint.textContent = '💡 Resalta texto arrastrando con el rotulador translúcido.';
                    annotationCanvas.style.cursor = 'crosshair';
                } else if (activeTool === 'rect') {
                    if (panelEditRect) panelEditRect.style.display = 'block';
                    annotationCanvas.style.cursor = 'crosshair';
                } else if (activeTool === 'image') {
                    if (panelEditImage) panelEditImage.style.display = 'block';
                    annotationCanvas.style.cursor = 'pointer';
                }
            });
        });

        // Text controls
        if (rangeTextSize) {
            rangeTextSize.addEventListener('input', () => {
                currentTextSize = parseInt(rangeTextSize.value);
                if (valTextSize) valTextSize.textContent = `${currentTextSize} pt`;
            });
        }

        if (pickerTextColor) {
            pickerTextColor.addEventListener('input', () => {
                currentTextColor = pickerTextColor.value;
            });
        }

        if (paletteTextColors) {
            paletteTextColors.querySelectorAll('.btn-color-dot').forEach(dot => {
                dot.addEventListener('click', () => {
                    paletteTextColors.querySelectorAll('.btn-color-dot').forEach(d => d.classList.remove('active'));
                    dot.classList.add('active');
                    currentTextColor = dot.getAttribute('data-color');
                    if (pickerTextColor) pickerTextColor.value = currentTextColor;
                });
            });
        }

        // Draw controls
        if (rangeStrokeWidth) {
            rangeStrokeWidth.addEventListener('input', () => {
                currentStrokeWidth = parseInt(rangeStrokeWidth.value);
                if (valStrokeWidth) valStrokeWidth.textContent = `${currentStrokeWidth} px`;
            });
        }

        if (pickerStrokeColor) {
            pickerStrokeColor.addEventListener('input', () => {
                currentStrokeColor = pickerStrokeColor.value;
            });
        }

        if (paletteStrokeColors) {
            paletteStrokeColors.querySelectorAll('.btn-color-dot').forEach(dot => {
                dot.addEventListener('click', () => {
                    paletteStrokeColors.querySelectorAll('.btn-color-dot').forEach(d => d.classList.remove('active'));
                    dot.classList.add('active');
                    currentStrokeColor = dot.getAttribute('data-color');
                    if (pickerStrokeColor) pickerStrokeColor.value = currentStrokeColor;
                });
            });
        }

        // Rect controls
        if (segmentedRectMode) {
            segmentedRectMode.querySelectorAll('.seg-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    segmentedRectMode.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    rectPreset = btn.getAttribute('data-rect-preset');
                });
            });
        }

        // Image / Stamp controls
        if (btnUploadStamp && stampFileInput) {
            btnUploadStamp.addEventListener('click', () => stampFileInput.click());
            stampFileInput.addEventListener('change', () => {
                if (stampFileInput.files && stampFileInput.files[0]) {
                    const reader = new FileReader();
                    reader.onload = (e) => {
                        stampImageData = e.target.result;
                        showToast('Imagen cargada. Haz clic en el documento para estamparla.', 'success');
                    };
                    reader.readAsDataURL(stampFileInput.files[0]);
                }
            });
        }

        // Coordinate conversion helpers
        function getCanvasPos(e) {
            const rect = annotationCanvas.getBoundingClientRect();
            const clientX = e.clientX ?? (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
            const clientY = e.clientY ?? (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
            const scaleX = annotationCanvas.width / rect.width;
            const scaleY = annotationCanvas.height / rect.height;
            return {
                x: (clientX - rect.left) * scaleX,
                y: (clientY - rect.top) * scaleY
            };
        }

        function pixelToPts(x, y) {
            return {
                x: (x / annotationCanvas.width) * pageWidthPts,
                y: (y / annotationCanvas.height) * pageHeightPts
            };
        }

        function ptsToPixel(x, y) {
            return {
                x: (x / pageWidthPts) * annotationCanvas.width,
                y: (y / pageHeightPts) * annotationCanvas.height
            };
        }

        // Canvas Mouse Events
        annotationCanvas.addEventListener('mousedown', (e) => {
            const pos = getCanvasPos(e);

            if (activeTool === 'text') {
                const userText = prompt('Introduce el texto a insertar en el PDF:', '');
                if (userText && userText.trim()) {
                    const pts = pixelToPts(pos.x, pos.y);
                    const ann = getPageAnnotations(currentPageIndex);
                    ann.texts.push({
                        text: userText.trim(),
                        x: pts.x,
                        y: pts.y,
                        fontsize: currentTextSize,
                        color: hexToNormalized(currentTextColor)
                    });
                    renderPageAnnotations();
                    updatePendingCount();
                    showToast('Texto añadido. Puedes moverlo arrastrándolo.', 'success');
                }
            } else if (activeTool === 'draw' || activeTool === 'highlight') {
                isDrawing = true;
                liveStroke = [pos];
            } else if (activeTool === 'rect') {
                rectStart = pos;
            } else if (activeTool === 'image') {
                if (!stampImageData) {
                    showToast('Primero selecciona una imagen o firma usando el panel lateral.', 'info');
                    if (stampFileInput) stampFileInput.click();
                    return;
                }
                const pts = pixelToPts(pos.x, pos.y);
                const ann = getPageAnnotations(currentPageIndex);
                ann.images.push({
                    image_b64: stampImageData,
                    x: Math.max(0, pts.x - 60),
                    y: Math.max(0, pts.y - 30),
                    width: 120,
                    height: 60
                });
                renderPageAnnotations();
                updatePendingCount();
                showToast('Firma/Imagen añadida a la página.', 'success');
            }
        });

        window.addEventListener('mousemove', (e) => {
            if (isDrawing) {
                const pos = getCanvasPos(e);
                liveStroke.push(pos);
                drawLiveStroke();
            } else if (rectStart) {
                const pos = getCanvasPos(e);
                drawLiveRect(rectStart, pos);
            }
        });

        window.addEventListener('mouseup', (e) => {
            if (isDrawing) {
                isDrawing = false;
                if (liveStroke.length >= 2) {
                    const ann = getPageAnnotations(currentPageIndex);
                    const ptsArray = liveStroke.map(p => {
                        const pt = pixelToPts(p.x, p.y);
                        return [pt.x, pt.y];
                    });
                    const isHighlight = activeTool === 'highlight';
                    ann.drawings.push({
                        points: ptsArray,
                        color: hexToNormalized(currentStrokeColor),
                        width: isHighlight ? currentStrokeWidth * 3.5 : currentStrokeWidth,
                        opacity: isHighlight ? 0.35 : 1.0
                    });
                    updatePendingCount();
                }
                liveStroke = [];
                renderPageAnnotations();
            } else if (rectStart) {
                const pos = getCanvasPos(e);
                const minX = Math.min(rectStart.x, pos.x);
                const minY = Math.min(rectStart.y, pos.y);
                const rw = Math.abs(pos.x - rectStart.x);
                const rh = Math.abs(pos.y - rectStart.y);

                if (rw > 6 && rh > 6) {
                    const ptStart = pixelToPts(minX, minY);
                    const ptSize = {
                        w: (rw / annotationCanvas.width) * pageWidthPts,
                        h: (rh / annotationCanvas.height) * pageHeightPts
                    };
                    const ann = getPageAnnotations(currentPageIndex);

                    let fill = null;
                    let stroke = null;
                    let fill_opacity = 1.0;
                    let stroke_width = 1.0;

                    if (rectPreset === 'whiteout') {
                        fill = [1.0, 1.0, 1.0];
                    } else if (rectPreset === 'highlight') {
                        fill = [1.0, 0.9, 0.2];
                        fill_opacity = 0.4;
                    } else if (rectPreset === 'border') {
                        stroke = [0.85, 0.15, 0.15];
                        stroke_width = 2.0;
                    }

                    ann.rectangles.push({
                        x: ptStart.x,
                        y: ptStart.y,
                        width: ptSize.w,
                        height: ptSize.h,
                        fill: fill,
                        stroke: stroke,
                        fill_opacity: fill_opacity,
                        stroke_opacity: 1.0,
                        stroke_width: stroke_width
                    });
                    updatePendingCount();
                }
                rectStart = null;
                renderPageAnnotations();
            }
        });

        function drawLiveStroke() {
            const ctx = annotationCanvas.getContext('2d');
            ctx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);
            renderStaticDrawings(ctx);

            if (liveStroke.length < 2) return;
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(liveStroke[0].x, liveStroke[0].y);
            for (let i = 1; i < liveStroke.length; i++) {
                ctx.lineTo(liveStroke[i].x, liveStroke[i].y);
            }
            const isHighlight = activeTool === 'highlight';
            ctx.strokeStyle = currentStrokeColor;
            ctx.globalAlpha = isHighlight ? 0.35 : 1.0;
            ctx.lineWidth = (isHighlight ? currentStrokeWidth * 3.5 : currentStrokeWidth) * (annotationCanvas.width / pageWidthPts);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.stroke();
            ctx.restore();
        }

        function drawLiveRect(p1, p2) {
            const ctx = annotationCanvas.getContext('2d');
            ctx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);
            renderStaticDrawings(ctx);

            const x = Math.min(p1.x, p2.x);
            const y = Math.min(p1.y, p2.y);
            const w = Math.abs(p2.x - p1.x);
            const h = Math.abs(p2.y - p1.y);

            ctx.save();
            if (rectPreset === 'whiteout') {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(x, y, w, h);
                ctx.strokeStyle = '#94a3b8';
                ctx.lineWidth = 1;
                ctx.setLineDash([4, 4]);
                ctx.strokeRect(x, y, w, h);
            } else if (rectPreset === 'highlight') {
                ctx.fillStyle = 'rgba(253, 224, 71, 0.4)';
                ctx.fillRect(x, y, w, h);
            } else {
                ctx.strokeStyle = '#dc2626';
                ctx.lineWidth = 2 * (annotationCanvas.width / pageWidthPts);
                ctx.strokeRect(x, y, w, h);
            }
            ctx.restore();
        }

        function renderStaticDrawings(ctx) {
            const ann = getPageAnnotations(currentPageIndex);

            // 1. Rectangles
            ann.rectangles.forEach(r => {
                const pixPos = ptsToPixel(r.x, r.y);
                const pixW = (r.width / pageWidthPts) * annotationCanvas.width;
                const pixH = (r.height / pageHeightPts) * annotationCanvas.height;

                ctx.save();
                if (r.fill) {
                    const rf = Math.round(r.fill[0] * 255);
                    const gf = Math.round(r.fill[1] * 255);
                    const bf = Math.round(r.fill[2] * 255);
                    ctx.fillStyle = `rgba(${rf}, ${gf}, ${bf}, ${r.fill_opacity ?? 1.0})`;
                    ctx.fillRect(pixPos.x, pixPos.y, pixW, pixH);
                }
                if (r.stroke) {
                    const rs = Math.round(r.stroke[0] * 255);
                    const gs = Math.round(r.stroke[1] * 255);
                    const bs = Math.round(r.stroke[2] * 255);
                    ctx.strokeStyle = `rgba(${rs}, ${gs}, ${bs}, ${r.stroke_opacity ?? 1.0})`;
                    ctx.lineWidth = (r.stroke_width || 1) * (annotationCanvas.width / pageWidthPts);
                    ctx.strokeRect(pixPos.x, pixPos.y, pixW, pixH);
                }
                ctx.restore();
            });

            // 2. Freehand strokes
            ann.drawings.forEach(d => {
                if (!d.points || d.points.length < 2) return;
                ctx.save();
                ctx.beginPath();
                const p0 = ptsToPixel(d.points[0][0], d.points[0][1]);
                ctx.moveTo(p0.x, p0.y);
                for (let i = 1; i < d.points.length; i++) {
                    const pi = ptsToPixel(d.points[i][0], d.points[i][1]);
                    ctx.lineTo(pi.x, pi.y);
                }
                const rc = Math.round(d.color[0] * 255);
                const gc = Math.round(d.color[1] * 255);
                const bc = Math.round(d.color[2] * 255);
                ctx.strokeStyle = `rgb(${rc}, ${gc}, ${bc})`;
                ctx.globalAlpha = d.opacity ?? 1.0;
                ctx.lineWidth = (d.width || 2) * (annotationCanvas.width / pageWidthPts);
                ctx.lineCap = 'round';
                ctx.lineJoin = 'round';
                ctx.stroke();
                ctx.restore();
            });
        }

        function renderPageAnnotations() {
            const ctx = annotationCanvas.getContext('2d');
            ctx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);
            renderStaticDrawings(ctx);

            if (!pdfOverlayElements) return;
            pdfOverlayElements.innerHTML = '';

            const ann = getPageAnnotations(currentPageIndex);

            // Text elements (HTML overlay with drag capability)
            ann.texts.forEach((t, idx) => {
                const el = document.createElement('div');
                el.className = 'pdf-text-item';
                const pix = ptsToPixel(t.x, t.y);

                el.style.left = `${(pix.x / annotationCanvas.width) * 100}%`;
                el.style.top = `${(pix.y / annotationCanvas.height) * 100}%`;
                const rc = Math.round(t.color[0] * 255);
                const gc = Math.round(t.color[1] * 255);
                const bc = Math.round(t.color[2] * 255);
                el.style.color = `rgb(${rc}, ${gc}, ${bc})`;
                const screenFont = Math.max(10, Math.round(t.fontsize * (annotationCanvas.width / pageWidthPts) * 0.75));
                el.style.fontSize = `${screenFont}px`;
                el.textContent = t.text;
                el.title = 'Arrastra para reubicar este texto';

                // Draggable logic
                let isDragging = false;
                let startMouseX = 0;
                let startMouseY = 0;
                let startPtsX = t.x;
                let startPtsY = t.y;

                el.addEventListener('mousedown', (e) => {
                    e.stopPropagation();
                    isDragging = true;
                    startMouseX = e.clientX;
                    startMouseY = e.clientY;
                    startPtsX = t.x;
                    startPtsY = t.y;
                    el.classList.add('active');
                });

                const onMove = (e) => {
                    if (!isDragging) return;
                    const dx = e.clientX - startMouseX;
                    const dy = e.clientY - startMouseY;
                    const dPtsX = (dx / (annotationCanvas.getBoundingClientRect().width)) * pageWidthPts;
                    const dPtsY = (dy / (annotationCanvas.getBoundingClientRect().height)) * pageHeightPts;
                    t.x = Math.max(0, Math.min(pageWidthPts - 30, startPtsX + dPtsX));
                    t.y = Math.max(0, Math.min(pageHeightPts - 20, startPtsY + dPtsY));
                    const newPix = ptsToPixel(t.x, t.y);
                    el.style.left = `${(newPix.x / annotationCanvas.width) * 100}%`;
                    el.style.top = `${(newPix.y / annotationCanvas.height) * 100}%`;
                };

                const onUp = () => {
                    if (isDragging) {
                        isDragging = false;
                        el.classList.remove('active');
                        window.removeEventListener('mousemove', onMove);
                        window.removeEventListener('mouseup', onUp);
                        updatePendingCount();
                    }
                };

                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);

                pdfOverlayElements.appendChild(el);
            });

            // Images / Stamps overlay
            ann.images.forEach((imgItem, idx) => {
                const el = document.createElement('div');
                el.className = 'pdf-stamp-item';
                const pix = ptsToPixel(imgItem.x, imgItem.y);
                const pixW = (imgItem.width / pageWidthPts) * annotationCanvas.width;
                const pixH = (imgItem.height / pageHeightPts) * annotationCanvas.height;

                el.style.left = `${(pix.x / annotationCanvas.width) * 100}%`;
                el.style.top = `${(pix.y / annotationCanvas.height) * 100}%`;
                el.style.width = `${pixW}px`;
                el.style.height = `${pixH}px`;

                el.innerHTML = `<img src="${imgItem.image_b64}" alt="Firma o sello">`;

                // Draggable stamp
                let isDraggingStamp = false;
                let startX = 0, startY = 0, startPtsX = imgItem.x, startPtsY = imgItem.y;

                el.addEventListener('mousedown', (e) => {
                    e.stopPropagation();
                    isDraggingStamp = true;
                    startX = e.clientX;
                    startY = e.clientY;
                    startPtsX = imgItem.x;
                    startPtsY = imgItem.y;
                    el.classList.add('active');
                });

                const onMove = (e) => {
                    if (!isDraggingStamp) return;
                    const dx = e.clientX - startX;
                    const dy = e.clientY - startY;
                    const dPtsX = (dx / (annotationCanvas.getBoundingClientRect().width)) * pageWidthPts;
                    const dPtsY = (dy / (annotationCanvas.getBoundingClientRect().height)) * pageHeightPts;
                    imgItem.x = Math.max(0, startPtsX + dPtsX);
                    imgItem.y = Math.max(0, startPtsY + dPtsY);
                    const newPix = ptsToPixel(imgItem.x, imgItem.y);
                    el.style.left = `${(newPix.x / annotationCanvas.width) * 100}%`;
                    el.style.top = `${(newPix.y / annotationCanvas.height) * 100}%`;
                };

                const onUp = () => {
                    if (isDraggingStamp) {
                        isDraggingStamp = false;
                        el.classList.remove('active');
                        window.removeEventListener('mousemove', onMove);
                        window.removeEventListener('mouseup', onUp);
                        updatePendingCount();
                    }
                };

                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);

                pdfOverlayElements.appendChild(el);
            });
        }

        function updatePendingCount() {
            let count = deletedPages.size;
            Object.values(pageData).forEach(ann => {
                if (ann.rotation !== 0) count++;
                count += (ann.texts?.length || 0);
                count += (ann.drawings?.length || 0);
                count += (ann.rectangles?.length || 0);
                count += (ann.images?.length || 0);
            });
            if (editPendingCountText) {
                editPendingCountText.textContent = `${count} ${count === 1 ? 'cambio pendiente' : 'cambios pendientes'}`;
            }
        }

        // Save Edited PDF Action
        if (btnSaveEditedPdf) {
            btnSaveEditedPdf.addEventListener('click', async () => {
                if (!currentFileId) return;

                btnSaveEditedPdf.disabled = true;
                if (progressModal) {
                    progressModal.style.display = 'flex';
                    const pTitle = document.getElementById('progressTitle');
                    const pSub = document.getElementById('progressSubtitle');
                    if (pTitle) pTitle.textContent = 'Guardando PDF editado...';
                    if (pSub) pSub.textContent = 'Aplicando textos, dibujos, rotaciones y estampas.';
                    if (progressBarFill) progressBarFill.style.width = '40%';
                }

                try {
                    const customName = editCustomName ? editCustomName.value.trim() : 'documento_editado.pdf';

                    // Convertir annotations a formato compatible con API
                    const annotationsList = [];
                    Object.keys(pageData).forEach(key => {
                        const idx = parseInt(key, 10);
                        const ann = pageData[idx];
                        if (ann && (ann.rotation || ann.texts.length || ann.drawings.length || ann.rectangles.length || ann.images.length)) {
                            annotationsList.push({
                                page_index: idx,
                                rotation: ann.rotation || 0,
                                texts: ann.texts || [],
                                drawings: ann.drawings || [],
                                rectangles: ann.rectangles || [],
                                images: ann.images || []
                            });
                        }
                    });

                    if (progressBarFill) progressBarFill.style.width = '75%';

                    const res = await secureFetch('/api/pdf/edit', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            file_id: currentFileId,
                            custom_name: customName,
                            page_annotations: annotationsList,
                            deleted_pages: Array.from(deletedPages)
                        })
                    });

                    if (!res.ok) {
                        const err = await res.json().catch(() => ({}));
                        throw new Error(err.detail || 'Error al guardar el PDF editado');
                    }

                    const data = await res.json();

                    if (progressBarFill) progressBarFill.style.width = '100%';
                    await new Promise(r => setTimeout(r, 400));
                    if (progressModal) progressModal.style.display = 'none';

                    if (editWorkspace) editWorkspace.style.display = 'none';
                    if (editResultsSection) editResultsSection.style.display = 'block';

                    if (editResultCard) {
                        editResultCard.innerHTML = `
                            <div class="converted-item" style="border-left: 4px solid #a855f7;">
                                <div class="converted-file-info">
                                    <div class="converted-icon-box" style="background: rgba(168, 85, 247, 0.15); color: #c084fc;">
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                                    </div>
                                    <div class="converted-details">
                                        <strong class="converted-filename">${escapeHtml(data.filename)}</strong>
                                        <span class="converted-meta">📄 ${data.stats.total_pages} páginas · ⚖️ ${formatBytes(data.stats.file_size)} · Edición profesional completada</span>
                                    </div>
                                </div>
                                <a href="${escapeHtml(data.download_url)}" class="btn-primary" download="${escapeHtml(data.filename)}">
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                                    Descargar PDF Editado
                                </a>
                            </div>
                        `;
                    }

                    showToast('¡Documento PDF editado y guardado con éxito!', 'success');
                    loadHistory();
                    updateHistoryCount();
                } catch (err) {
                    if (progressModal) progressModal.style.display = 'none';
                    showToast(`Error al guardar: ${err.message}`, 'error');
                } finally {
                    btnSaveEditedPdf.disabled = false;
                }
            });
        }

        if (btnOpenFolderAfterEdit) {
            btnOpenFolderAfterEdit.addEventListener('click', async () => {
                try {
                    const res = await secureFetch('/api/open-folder', { method: 'POST' });
                    const d = await res.json();
                    if (d.status === 'disabled') {
                        showToast(d.message || 'Descarga mediante tu navegador', 'info');
                    } else if (d.status === 'success') {
                        showToast('Carpeta de salida abierta en tu explorador', 'success');
                    }
                } catch {
                    showToast('Usa el botón de descarga para guardar tu archivo', 'info');
                }
            });
        }

        if (btnEditAnother) {
            btnEditAnother.addEventListener('click', () => {
                currentFileId = null;
                pageData = {};
                deletedPages = new Set();
                editDropzoneCard.style.display = 'block';
                editWorkspace.style.display = 'none';
                editResultsSection.style.display = 'none';
                switchView('edit');
            });
        }
    }

    // Inicializar nuevas herramientas
    initMergePdfTool();
    initEditPdfTool();
    window.DocuMorph = Object.freeze({ secureFetch, showToast, escapeHtml, formatBytes, updateHistoryCount, switchView });
    document.dispatchEvent(new CustomEvent('documorph:tools-ready'));
});

