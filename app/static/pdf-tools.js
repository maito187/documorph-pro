/* ============================================================
   DocuMorph Pro 2.0 - Dividir, Comprimir, PDF<->Imágenes y Actualizador
   ============================================================ */
(() => {
    function init() {
        if (!window.DocuMorph || init.ready) return;
        init.ready = true;

        const api = window.DocuMorph;
        const container = document.getElementById('pdfToolsView');
        if (!container) return;

        const TOOL_META = {
            split: {
                title: 'Dividir PDF',
                pill: 'Extraer páginas o separar documentos',
                heading: 'Divide un <span class="gradient-text-red">PDF</span> por rangos o páginas sueltas',
                desc: 'Extrae solo las páginas que necesitas en un nuevo PDF o separa cada página en archivos individuales dentro de un ZIP.',
                accept: '.pdf',
                multiple: false,
                cta: 'Dividir PDF ahora',
            },
            compress: {
                title: 'Comprimir PDF',
                pill: 'Optimización inteligente sin perder lectura',
                heading: 'Reduce el peso de tu <span class="gradient-text-blue">PDF</span> al instante',
                desc: 'Limpia objetos redundantes y optimiza imágenes incrustadas conservando el archivo original intacto.',
                accept: '.pdf',
                multiple: false,
                cta: 'Comprimir PDF ahora',
            },
            'pdf-to-images': {
                title: 'PDF a Imágenes',
                pill: 'Exportación nítida a JPG o PNG',
                heading: 'Convierte páginas <span class="gradient-text-red">PDF</span> en imágenes <span class="gradient-text-blue">JPG / PNG</span>',
                desc: 'Exporta una página concreta o todas las páginas en alta resolución (hasta 300 DPI) en un paquete ZIP.',
                accept: '.pdf',
                multiple: false,
                cta: 'Exportar páginas a imágenes',
            },
            'images-to-pdf': {
                title: 'Imágenes a PDF',
                pill: 'JPG, PNG, WebP, BMP o TIFF en un solo PDF',
                heading: 'Une tus <span class="gradient-text-blue">imágenes</span> en un documento <span class="gradient-text-red">PDF</span>',
                desc: 'Ordena hasta 30 fotos o capturas, elige tamaño de página y márgenes y genera un PDF listo para compartir.',
                accept: '.png,.jpg,.jpeg,.webp,.bmp,.gif,.tif,.tiff',
                multiple: true,
                cta: 'Crear PDF con las imágenes',
            },
        };

        let activeTool = 'split';
        let uploadedPdf = null;
        let imageFiles = [];
        let splitMode = 'extract';
        let compressLevel = 'medium';
        let exportFmt = 'jpg';
        let isBusy = false;

        function renderShell() {
            const meta = TOOL_META[activeTool];
            container.innerHTML = `
                <div class="converter-top-bar">
                    <button class="btn-back-tools" id="ptBackBtn" type="button">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                        <span>Todas las herramientas</span>
                    </button>
                    <div class="pdf-tools-switcher" role="tablist" aria-label="Herramientas PDF">
                        <button type="button" class="pdf-tool-tab ${activeTool === 'split' ? 'active' : ''}" data-pt-tool="split">Dividir PDF</button>
                        <button type="button" class="pdf-tool-tab ${activeTool === 'compress' ? 'active' : ''}" data-pt-tool="compress">Comprimir PDF</button>
                        <button type="button" class="pdf-tool-tab ${activeTool === 'pdf-to-images' ? 'active' : ''}" data-pt-tool="pdf-to-images">PDF a JPG/PNG</button>
                        <button type="button" class="pdf-tool-tab ${activeTool === 'images-to-pdf' ? 'active' : ''}" data-pt-tool="images-to-pdf">JPG/PNG a PDF</button>
                    </div>
                    <div class="active-tool-indicator">
                        <span class="live-status-dot"></span>
                        <span>Herramienta: <strong>${api.escapeHtml(meta.title)}</strong></span>
                    </div>
                </div>

                <section class="hero-section">
                    <div class="pill-badge">
                        <span class="badge-dot"></span>
                        <span>${api.escapeHtml(meta.pill)}</span>
                    </div>
                    <h1 class="hero-title">${meta.heading}</h1>
                    <p class="hero-desc">${api.escapeHtml(meta.desc)}</p>
                </section>

                <section class="converter-card" id="ptDropzoneCard">
                    <div class="dropzone" id="ptDropzone" role="button" tabindex="0">
                        <input type="file" id="ptFileInput" accept="${meta.accept}" ${meta.multiple ? 'multiple' : ''} class="file-input-hidden" tabindex="-1">
                        <div class="dropzone-visual">
                            <div class="icon-orb orb-pdf">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                                    <polyline points="14 2 14 8 20 8"></polyline>
                                </svg>
                            </div>
                        </div>
                        <h2 class="dropzone-heading">${meta.multiple ? 'Toca o arrastra tus imágenes aquí' : 'Toca o arrastra tu archivo PDF aquí'}</h2>
                        <p class="dropzone-sub">${meta.multiple ? 'Hasta 30 imágenes · PNG, JPG, WebP, BMP, TIFF · máx. 50 MB c/u' : 'Máximo 50 MB · Archivo original intacto'}</p>
                    </div>
                </section>

                <section class="queue-section studio-workspace" id="ptWorkspace" style="display: none;">
                    <div class="workspace-canvas" id="ptCanvasArea"></div>
                    <aside class="workspace-sidebar">
                        <div class="sidebar-top" id="ptSidebarControls"></div>
                        <div class="sidebar-action-wrap">
                            <button class="btn-convert-gradient" id="ptExecuteBtn" type="button">
                                <span class="btn-convert-sparkle">✦</span>
                                <span id="ptExecuteLabel">${api.escapeHtml(meta.cta)}</span>
                                <svg class="convert-arrow-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                                    <line x1="5" y1="12" x2="19" y2="12"></line>
                                    <polyline points="12 5 19 12 12 19"></polyline>
                                </svg>
                            </button>
                        </div>
                    </aside>
                </section>

                <section class="results-section" id="ptResultsSection" style="display: none;"></section>
            `;

            bindShellEvents();
            refreshWorkspace();
        }

        function bindShellEvents() {
            const backBtn = document.getElementById('ptBackBtn');
            backBtn?.addEventListener('click', () => {
                if (!isBusy) api.switchView('catalog');
            });

            container.querySelectorAll('[data-pt-tool]').forEach(btn => {
                btn.addEventListener('click', () => {
                    if (isBusy) return;
                    const nextTool = btn.getAttribute('data-pt-tool');
                    if (nextTool && nextTool !== activeTool) {
                        openTool(nextTool);
                    }
                });
            });

            const dropzone = document.getElementById('ptDropzone');
            const input = document.getElementById('ptFileInput');
            if (dropzone && input) {
                dropzone.addEventListener('click', (e) => {
                    if (e.target !== input) input.click();
                });
                dropzone.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        input.click();
                    }
                });
                dropzone.addEventListener('dragover', (e) => {
                    e.preventDefault();
                    dropzone.classList.add('drag-active');
                });
                dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-active'));
                dropzone.addEventListener('drop', (e) => {
                    e.preventDefault();
                    dropzone.classList.remove('drag-active');
                    if (e.dataTransfer?.files?.length) {
                        handleSelectedFiles(e.dataTransfer.files);
                    }
                });
                input.addEventListener('change', () => {
                    if (input.files?.length) {
                        handleSelectedFiles(input.files);
                        input.value = '';
                    }
                });
            }

            document.getElementById('ptExecuteBtn')?.addEventListener('click', executeActiveTool);
        }

        async function handleSelectedFiles(fileList) {
            const files = Array.from(fileList);
            if (!files.length) return;

            if (activeTool === 'images-to-pdf') {
                const validImgs = files.filter(f => /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(f.name) || f.type.startsWith('image/'));
                if (!validImgs.length) {
                    api.showToast('Selecciona imágenes válidas (PNG, JPG, WebP, BMP, TIFF).', 'error');
                    return;
                }
                for (const f of validImgs) {
                    if (imageFiles.length >= 30) {
                        api.showToast('Máximo 30 imágenes por documento PDF.', 'info');
                        break;
                    }
                    if (f.size > 50 * 1024 * 1024) {
                        api.showToast(`${f.name} supera el límite de 50 MB.`, 'error');
                        continue;
                    }
                    const previewUrl = URL.createObjectURL(f);
                    imageFiles.push({ file: f, previewUrl });
                }
                refreshWorkspace();
                return;
            }

            const pdfFile = files[0];
            if (!pdfFile.name.toLowerCase().endsWith('.pdf')) {
                api.showToast('Selecciona un archivo PDF (.pdf).', 'error');
                return;
            }
            if (pdfFile.size > 50 * 1024 * 1024) {
                api.showToast('El PDF supera el límite de 50 MB.', 'error');
                return;
            }

            const formData = new FormData();
            formData.append('files', pdfFile);
            api.showToast('Analizando PDF...', 'info');

            try {
                const res = await api.secureFetch('/api/upload', { method: 'POST', body: formData });
                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error(err.detail || 'Error al subir el PDF');
                }
                const data = await res.json();
                const info = (data.files || [])[0];
                if (!info || info.error) {
                    throw new Error(info ? info.error : 'No se pudo leer el PDF');
                }
                uploadedPdf = info;
                refreshWorkspace();
                api.showToast(`PDF listo (${info.total_pages} páginas)`, 'success');
            } catch (err) {
                api.showToast(err.message, 'error');
            }
        }

        function refreshWorkspace() {
            const dropCard = document.getElementById('ptDropzoneCard');
            const workspace = document.getElementById('ptWorkspace');
            const results = document.getElementById('ptResultsSection');
            const canvasArea = document.getElementById('ptCanvasArea');
            const controls = document.getElementById('ptSidebarControls');
            if (!dropCard || !workspace || !canvasArea || !controls) return;

            const hasData = activeTool === 'images-to-pdf' ? imageFiles.length > 0 : Boolean(uploadedPdf);
            dropCard.style.display = hasData ? 'none' : 'block';
            workspace.style.display = hasData ? 'grid' : 'none';
            if (results) results.style.display = 'none';
            if (!hasData) return;

            if (activeTool === 'images-to-pdf') {
                canvasArea.innerHTML = `
                    <div class="workspace-top-bar">
                        <div class="canvas-status-chip">
                            <span class="status-pulse-dot"></span>
                            <span class="status-text">${imageFiles.length} ${imageFiles.length === 1 ? 'imagen lista' : 'imágenes listas'}</span>
                        </div>
                        <div class="workspace-top-actions">
                            <button type="button" class="btn-workspace-add" id="ptAddImagesBtn">+ Añadir más</button>
                            <button type="button" class="btn-workspace-clear" id="ptClearImagesBtn">Limpiar</button>
                        </div>
                    </div>
                    <div class="pt-images-grid">
                        ${imageFiles.map((item, idx) => `
                            <div class="pt-img-card">
                                <img src="${item.previewUrl}" alt="${api.escapeHtml(item.file.name)}">
                                <div class="pt-img-name" title="${api.escapeHtml(item.file.name)}">${idx + 1}. ${api.escapeHtml(item.file.name)}</div>
                                <div class="pt-img-actions">
                                    <button type="button" class="pt-img-btn" data-img-up="${idx}" ${idx === 0 ? 'disabled' : ''}>↑</button>
                                    <button type="button" class="pt-img-btn" data-img-down="${idx}" ${idx === imageFiles.length - 1 ? 'disabled' : ''}>↓</button>
                                    <button type="button" class="pt-img-btn danger" data-img-del="${idx}">✕</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                `;

                document.getElementById('ptAddImagesBtn')?.addEventListener('click', () => {
                    document.getElementById('ptFileInput')?.click();
                });
                document.getElementById('ptClearImagesBtn')?.addEventListener('click', () => {
                    imageFiles.forEach(x => URL.revokeObjectURL(x.previewUrl));
                    imageFiles = [];
                    refreshWorkspace();
                });
                canvasArea.querySelectorAll('[data-img-up]').forEach(btn => btn.addEventListener('click', () => {
                    const idx = Number(btn.getAttribute('data-img-up'));
                    if (idx > 0) {
                        [imageFiles[idx - 1], imageFiles[idx]] = [imageFiles[idx], imageFiles[idx - 1]];
                        refreshWorkspace();
                    }
                }));
                canvasArea.querySelectorAll('[data-img-down]').forEach(btn => btn.addEventListener('click', () => {
                    const idx = Number(btn.getAttribute('data-img-down'));
                    if (idx < imageFiles.length - 1) {
                        [imageFiles[idx + 1], imageFiles[idx]] = [imageFiles[idx], imageFiles[idx + 1]];
                        refreshWorkspace();
                    }
                }));
                canvasArea.querySelectorAll('[data-img-del]').forEach(btn => btn.addEventListener('click', () => {
                    const idx = Number(btn.getAttribute('data-img-del'));
                    const [removed] = imageFiles.splice(idx, 1);
                    if (removed) URL.revokeObjectURL(removed.previewUrl);
                    refreshWorkspace();
                }));

                controls.innerHTML = `
                    <h2 class="sidebar-main-title">Imágenes a PDF</h2>
                    <div class="pt-field-row">
                        <label for="ptImgPageSize">Tamaño de página</label>
                        <select id="ptImgPageSize" class="pt-select">
                            <option value="a4" selected>A4 (estándar)</option>
                            <option value="letter">Carta (Letter)</option>
                            <option value="auto">Adaptar al tamaño de cada foto</option>
                        </select>
                    </div>
                    <div class="pt-field-row">
                        <label for="ptImgMargin">Margen</label>
                        <select id="ptImgMargin" class="pt-select">
                            <option value="small" selected>Margen pequeño</option>
                            <option value="none">Sin margen (borde completo)</option>
                            <option value="normal">Margen amplio</option>
                        </select>
                    </div>
                    <div class="pt-field-row">
                        <label for="ptOutputName">Nombre del archivo final</label>
                        <input type="text" id="ptOutputName" class="custom-text-input" value="imagenes_unidas.pdf">
                    </div>
                `;
                return;
            }

            // Vistas para 1 PDF: split, compress, pdf-to-images
            const stem = (uploadedPdf.original_filename || uploadedPdf.filename || 'documento.pdf').replace(/\.pdf$/i, '');
            canvasArea.innerHTML = `
                <div class="workspace-top-bar">
                    <div class="canvas-status-chip">
                        <span class="status-pulse-dot"></span>
                        <span class="status-text">PDF cargado</span>
                        <span class="file-count-badge">${uploadedPdf.total_pages} ${uploadedPdf.total_pages === 1 ? 'página' : 'páginas'}</span>
                    </div>
                    <div class="workspace-top-actions">
                        <button type="button" class="btn-workspace-add" id="ptReplacePdfBtn">Cambiar PDF</button>
                    </div>
                </div>
                <div class="pt-doc-preview-card">
                    ${uploadedPdf.thumbnail ? `<img class="pt-doc-thumb" src="${uploadedPdf.thumbnail}" alt="Vista previa">` : ''}
                    <div class="pt-doc-meta">
                        <h3>${api.escapeHtml(uploadedPdf.original_filename || uploadedPdf.filename)}</h3>
                        <p>📄 ${uploadedPdf.total_pages} ${uploadedPdf.total_pages === 1 ? 'página' : 'páginas'}</p>
                        <p>⚖️ Tamaño original: ${api.formatBytes(uploadedPdf.file_size)}</p>
                    </div>
                </div>
            `;
            document.getElementById('ptReplacePdfBtn')?.addEventListener('click', () => {
                uploadedPdf = null;
                refreshWorkspace();
            });

            if (activeTool === 'split') {
                controls.innerHTML = `
                    <h2 class="sidebar-main-title">Dividir PDF</h2>
                    <div class="tool-option-cards">
                        <label class="tool-option-card ${splitMode === 'extract' ? 'active' : ''}">
                            <input type="radio" name="ptSplitMode" value="extract" ${splitMode === 'extract' ? 'checked' : ''}>
                            <div><strong>Extraer páginas a un PDF</strong><small>Elige páginas o rangos (ej. 1-3, 5) en un nuevo PDF.</small></div>
                        </label>
                        <label class="tool-option-card ${splitMode === 'each' ? 'active' : ''}">
                            <input type="radio" name="ptSplitMode" value="each" ${splitMode === 'each' ? 'checked' : ''}>
                            <div><strong>Cada página en un PDF (.ZIP)</strong><small>Genera un PDF individual por página en un paquete ZIP.</small></div>
                        </label>
                    </div>
                    <div class="pt-field-row">
                        <label for="ptPageRange">Páginas (opcional, ej. 1-3, 5 o vacío = todas)</label>
                        <input type="text" id="ptPageRange" class="custom-text-input" placeholder="Todas (1-${uploadedPdf.total_pages})">
                    </div>
                    <div class="pt-field-row">
                        <label for="ptOutputName">Nombre de salida</label>
                        <input type="text" id="ptOutputName" class="custom-text-input" value="${api.escapeHtml(stem + (splitMode === 'extract' ? '_dividido.pdf' : '_paginas.zip'))}">
                    </div>
                `;
                controls.querySelectorAll('input[name="ptSplitMode"]').forEach(radio => {
                    radio.addEventListener('change', () => {
                        splitMode = radio.value;
                        refreshWorkspace();
                    });
                });
            } else if (activeTool === 'compress') {
                controls.innerHTML = `
                    <h2 class="sidebar-main-title">Comprimir PDF</h2>
                    <div class="tool-option-cards">
                        <label class="tool-option-card ${compressLevel === 'low' ? 'active' : ''}">
                            <input type="radio" name="ptCompLevel" value="low" ${compressLevel === 'low' ? 'checked' : ''}>
                            <div><strong>Compresión suave (sin pérdida)</strong><small>Limpia metadatos y flujos internos sin tocar las imágenes.</small></div>
                        </label>
                        <label class="tool-option-card ${compressLevel === 'medium' ? 'active' : ''}">
                            <input type="radio" name="ptCompLevel" value="medium" ${compressLevel === 'medium' ? 'checked' : ''}>
                            <div><strong>Recomendada (equilibrada)</strong><small>Optimiza imágenes pesadas a 150 DPI manteniendo gran nitidez.</small></div>
                        </label>
                        <label class="tool-option-card ${compressLevel === 'high' ? 'active' : ''}">
                            <input type="radio" name="ptCompLevel" value="high" ${compressLevel === 'high' ? 'checked' : ''}>
                            <div><strong>Máxima reducción</strong><small>Ideal para enviar por WhatsApp o correo con tamaño mínimo.</small></div>
                        </label>
                    </div>
                    <div class="pt-field-row">
                        <label for="ptOutputName">Nombre de salida</label>
                        <input type="text" id="ptOutputName" class="custom-text-input" value="${api.escapeHtml(stem + '_comprimido.pdf')}">
                    </div>
                `;
                controls.querySelectorAll('input[name="ptCompLevel"]').forEach(radio => {
                    radio.addEventListener('change', () => {
                        compressLevel = radio.value;
                        controls.querySelectorAll('.tool-option-card').forEach(c => c.classList.remove('active'));
                        radio.closest('.tool-option-card')?.classList.add('active');
                    });
                });
            } else {
                controls.innerHTML = `
                    <h2 class="sidebar-main-title">PDF a Imágenes</h2>
                    <div class="tool-option-cards">
                        <label class="tool-option-card ${exportFmt === 'jpg' ? 'active' : ''}">
                            <input type="radio" name="ptExportFmt" value="jpg" ${exportFmt === 'jpg' ? 'checked' : ''}>
                            <div><strong>JPG (ligero y compatible)</strong><small>Ideal para compartir por teléfono o web.</small></div>
                        </label>
                        <label class="tool-option-card ${exportFmt === 'png' ? 'active' : ''}">
                            <input type="radio" name="ptExportFmt" value="png" ${exportFmt === 'png' ? 'checked' : ''}>
                            <div><strong>PNG (máxima nitidez)</strong><small>Recomendado para texto, planos o diagramas.</small></div>
                        </label>
                    </div>
                    <div class="pt-field-row">
                        <label for="ptExportDpi">Resolución (DPI)</label>
                        <select id="ptExportDpi" class="pt-select">
                            <option value="100">100 DPI (Rápido / ligero)</option>
                            <option value="150" selected>150 DPI (Estándar recomendado)</option>
                            <option value="200">200 DPI (Alta definición)</option>
                            <option value="300">300 DPI (Impresión)</option>
                        </select>
                    </div>
                    <div class="pt-field-row">
                        <label for="ptPageRange">Páginas (opcional, ej. 1-3 o vacío = todas)</label>
                        <input type="text" id="ptPageRange" class="custom-text-input" placeholder="Todas (1-${uploadedPdf.total_pages})">
                    </div>
                    <div class="pt-field-row">
                        <label for="ptOutputName">Nombre base</label>
                        <input type="text" id="ptOutputName" class="custom-text-input" value="${api.escapeHtml(stem + '_imagenes')}">
                    </div>
                `;
                controls.querySelectorAll('input[name="ptExportFmt"]').forEach(radio => {
                    radio.addEventListener('change', () => {
                        exportFmt = radio.value;
                        controls.querySelectorAll('.tool-option-card').forEach(c => c.classList.remove('active'));
                        radio.closest('.tool-option-card')?.classList.add('active');
                    });
                });
            }
        }

        async function executeActiveTool() {
            if (isBusy) return;
            const btn = document.getElementById('ptExecuteBtn');
            const outName = document.getElementById('ptOutputName')?.value?.trim() || '';
            isBusy = true;
            if (btn) btn.disabled = true;

            try {
                let res;
                if (activeTool === 'split') {
                    const pageRange = document.getElementById('ptPageRange')?.value?.trim() || null;
                    res = await api.secureFetch('/api/pdf/split', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            file_id: uploadedPdf.file_id,
                            mode: splitMode,
                            page_range: pageRange,
                            custom_name: outName || null,
                        }),
                    });
                } else if (activeTool === 'compress') {
                    res = await api.secureFetch('/api/pdf/compress', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            file_id: uploadedPdf.file_id,
                            level: compressLevel,
                            custom_name: outName || null,
                        }),
                    });
                } else if (activeTool === 'pdf-to-images') {
                    const dpi = Number(document.getElementById('ptExportDpi')?.value || 150);
                    const pageRange = document.getElementById('ptPageRange')?.value?.trim() || null;
                    res = await api.secureFetch('/api/pdf/to-images', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            file_id: uploadedPdf.file_id,
                            image_format: exportFmt,
                            dpi,
                            page_range: pageRange,
                            custom_name: outName || null,
                        }),
                    });
                } else {
                    const formData = new FormData();
                    imageFiles.forEach(item => formData.append('files', item.file));
                    formData.append('page_size', document.getElementById('ptImgPageSize')?.value || 'a4');
                    formData.append('margin', document.getElementById('ptImgMargin')?.value || 'small');
                    if (outName) formData.append('custom_name', outName);
                    res = await api.secureFetch('/api/pdf/from-images', {
                        method: 'POST',
                        body: formData,
                    });
                }

                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error(err.detail || 'No se pudo completar el proceso');
                }
                const data = await res.json();
                showResult(data);
                api.updateHistoryCount?.();
                api.showToast('¡Archivo generado con éxito!', 'success');
            } catch (err) {
                api.showToast(err.message, 'error');
            } finally {
                isBusy = false;
                if (btn) btn.disabled = false;
            }
        }

        function showResult(data) {
            const workspace = document.getElementById('ptWorkspace');
            const results = document.getElementById('ptResultsSection');
            if (!results) return;
            if (workspace) workspace.style.display = 'none';
            results.style.display = 'block';

            const s = data.stats || {};
            let metaLine = `⚖️ ${api.formatBytes(s.file_size || 0)}`;
            if (s.total_pages) metaLine = `📄 ${s.total_pages} ${s.total_pages === 1 ? 'página' : 'páginas'} · ${metaLine}`;
            let savingsHtml = '';
            if (typeof s.saved_percent === 'number' && s.saved_bytes > 0) {
                savingsHtml = `<div class="pt-savings-badge">↓ Ahorraste ${api.formatBytes(s.saved_bytes)} (${s.saved_percent}%) respecto a ${api.formatBytes(s.original_size)}</div>`;
            }

            results.innerHTML = `
                <div class="success-banner">
                    <div class="success-icon-wrap">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>
                    </div>
                    <div>
                        <h3 class="success-title">¡Proceso completado con éxito!</h3>
                        <p class="success-desc">Tu archivo está listo para descargar o guardar en tu carpeta.</p>
                        ${savingsHtml}
                    </div>
                </div>
                <div class="converted-list">
                    <div class="converted-item">
                        <div class="converted-file-info">
                            <div class="converted-icon-box" style="background: rgba(99, 102, 241, 0.14); color: #6366f1;">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
                            </div>
                            <div class="converted-details">
                                <strong class="converted-filename">${api.escapeHtml(data.filename)}</strong>
                                <span class="converted-meta">${metaLine}</span>
                            </div>
                        </div>
                        <a href="${api.escapeHtml(data.download_url)}" class="btn-primary" download="${api.escapeHtml(data.filename)}">Descargar resultado</a>
                    </div>
                </div>
                <div class="result-actions">
                    <button type="button" class="result-action-card card-convert-more" id="ptStartAnother">
                        <div class="action-card-icon-box">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 5v14M5 12h14"></path></svg>
                        </div>
                        <div class="action-card-text">
                            <span class="action-card-title">Procesar otro archivo</span>
                            <span class="action-card-sub">Volver a ${api.escapeHtml(TOOL_META[activeTool].title)}</span>
                        </div>
                    </button>
                </div>
            `;

            document.getElementById('ptStartAnother')?.addEventListener('click', () => {
                uploadedPdf = null;
                imageFiles.forEach(x => URL.revokeObjectURL(x.previewUrl));
                imageFiles = [];
                renderShell();
            });
        }

        function openTool(toolKey) {
            activeTool = TOOL_META[toolKey] ? toolKey : 'split';
            uploadedPdf = null;
            imageFiles.forEach(x => URL.revokeObjectURL(x.previewUrl));
            imageFiles = [];
            renderShell();
            api.switchView('pdf-tools');
        }

        // Enlazar tarjetas del catálogo
        document.getElementById('cardSplitPdf')?.addEventListener('click', () => openTool('split'));
        document.getElementById('cardCompressPdf')?.addEventListener('click', () => openTool('compress'));
        document.getElementById('cardPdfToImages')?.addEventListener('click', () => openTool('pdf-to-images'));
        document.getElementById('cardImagesToPdf')?.addEventListener('click', () => openTool('images-to-pdf'));

        // Botón único de actualización en cabecera + apartado automático cuando hay nueva versión
        initUpdaterSystem();

        function initUpdaterSystem() {
            const btn = document.getElementById('btnCheckUpdates');
            const banner = document.getElementById('updateAvailableBanner');
            if (!btn) return;

            let latestInfo = null;
            let isInstalling = false;
            const label = btn.querySelector('.update-label');

            async function fetchUpdateStatus(silent = true) {
                try {
                    const res = await fetch('/api/update/check', { cache: 'no-store' });
                    if (!res.ok) {
                        const err = await res.json().catch(() => ({}));
                        throw new Error(err.detail || 'No se pudo consultar actualizaciones.');
                    }
                    const info = await res.json();
                    latestInfo = info;
                    if (label) {
                        label.textContent = info.available
                            ? `Actualizar a v${info.latest_version}`
                            : `v${info.current_version}`;
                    }
                    btn.classList.toggle('has-update', Boolean(info.available));
                    renderUpdateBanner(info);
                    return info;
                } catch (err) {
                    if (!silent) {
                        api.showToast(err.message || 'No se pudo consultar GitHub.', 'info');
                    }
                    return null;
                }
            }

            function renderUpdateBanner(info) {
                if (!banner) return;
                if (!info || !info.available) {
                    banner.style.display = 'none';
                    banner.innerHTML = '';
                    return;
                }
                const dismissed = sessionStorage.getItem('documorph_dismissed_update') === info.latest_version;
                if (dismissed) {
                    banner.style.display = 'none';
                    return;
                }

                const previewLine = (info.notes || '')
                    .split('\n')
                    .map(l => l.replace(/^#+\s*/, '').trim())
                    .filter(Boolean)
                    .slice(0, 2)
                    .join(' · ') || 'Incluye mejoras, correcciones y nuevas funciones.';

                banner.innerHTML = `
                    <div class="update-banner-copy">
                        <span class="update-banner-pill">Actualización disponible · v${api.escapeHtml(info.latest_version)}</span>
                        <h3>Hay una nueva versión de DocuMorph Pro (v${api.escapeHtml(info.latest_version)})</h3>
                        <p>Tienes instalada <strong>v${api.escapeHtml(info.current_version)}</strong>. ${api.escapeHtml(previewLine)}</p>
                    </div>
                    <div class="update-banner-actions">
                        ${info.installable
                            ? `<button type="button" class="btn-primary" id="ptBannerInstallBtn">${isInstalling ? 'Descargando e instalando…' : 'Actualizar ahora'}</button>`
                            : (info.windows_url ? `<a class="btn-primary" href="${api.escapeHtml(info.windows_url)}" target="_blank" rel="noopener">Descargar v${api.escapeHtml(info.latest_version)}</a>` : '')}
                        ${info.apk_url ? `<a class="btn-secondary" href="${api.escapeHtml(info.apk_url)}" target="_blank" rel="noopener">APK Android</a>` : ''}
                        <button type="button" class="btn-secondary" id="ptBannerDetailsBtn">Ver cambios</button>
                        <button type="button" class="btn-secondary" id="ptBannerDismissBtn" title="Ocultar aviso">Luego</button>
                    </div>
                `;
                banner.style.display = 'flex';

                document.getElementById('ptBannerInstallBtn')?.addEventListener('click', () => triggerSelfInstall(info));
                document.getElementById('ptBannerDetailsBtn')?.addEventListener('click', () => showUpdateModal(info));
                document.getElementById('ptBannerDismissBtn')?.addEventListener('click', () => {
                    sessionStorage.setItem('documorph_dismissed_update', info.latest_version);
                    banner.style.display = 'none';
                });
            }

            async function triggerSelfInstall(info) {
                if (isInstalling || !info?.installable) return;
                isInstalling = true;
                const bannerBtn = document.getElementById('ptBannerInstallBtn');
                const modalBtn = document.getElementById('ptModalInstallBtn');
                if (bannerBtn) { bannerBtn.disabled = true; bannerBtn.textContent = 'Descargando e instalando…'; }
                if (modalBtn) { modalBtn.disabled = true; modalBtn.textContent = 'Descargando e instalando…'; }
                api.showToast(`Descargando DocuMorph Pro v${info.latest_version} y verificando SHA-256...`, 'info');

                try {
                    const res = await api.secureFetch('/api/update/install', { method: 'POST' });
                    if (!res.ok) {
                        const err = await res.json().catch(() => ({}));
                        throw new Error(err.detail || 'No se pudo descargar o iniciar el instalador.');
                    }
                    api.showToast('Actualizador iniciado. La aplicación se cerrará para actualizarse.', 'success');
                    setTimeout(() => {
                        isInstalling = false;
                        const bBtn = document.getElementById('ptBannerInstallBtn');
                        const mBtn = document.getElementById('ptModalInstallBtn');
                        if (bBtn) { bBtn.disabled = false; bBtn.textContent = 'Actualizar ahora'; }
                        if (mBtn) { mBtn.disabled = false; mBtn.textContent = 'Actualizar e instalar ahora'; }
                    }, 10000);
                } catch (err) {
                    isInstalling = false;
                    if (bannerBtn) { bannerBtn.disabled = false; bannerBtn.textContent = 'Actualizar ahora'; }
                    if (modalBtn) { modalBtn.disabled = false; modalBtn.textContent = 'Actualizar e instalar ahora'; }
                    api.showToast(`${err.message} Puedes descargarlo manualmente con el botón de Windows (.exe).`, 'error');
                }
            }

            function showUpdateModal(info) {
                let modal = document.getElementById('updateModal');
                if (!modal) {
                    modal = document.createElement('div');
                    modal.id = 'updateModal';
                    modal.className = 'modal-backdrop';
                    modal.setAttribute('role', 'dialog');
                    modal.setAttribute('aria-modal', 'true');
                    document.body.appendChild(modal);
                }
                const notesText = (info.notes || '').trim() || (
                    info.available
                        ? 'Consulta el detalle completo de cambios en GitHub Releases.'
                        : `Estás ejecutando DocuMorph Pro v${info.current_version}, la última versión publicada.`
                );
                const heading = info.available
                    ? `Actualización disponible: v${api.escapeHtml(info.latest_version)}`
                    : `DocuMorph Pro v${api.escapeHtml(info.current_version)} está al día`;
                modal.innerHTML = `
                    <div class="modal-card update-modal-card">
                        <h3>${heading}</h3>
                        <p class="modal-subtitle">${api.escapeHtml(info.release_name || 'Publicación oficial en GitHub Releases')}</p>
                        <div class="update-version-row">
                            <span>Instalada: <strong>v${api.escapeHtml(info.current_version)}</strong></span>
                            <span>Última en GitHub: <strong>v${api.escapeHtml(info.latest_version)}</strong></span>
                        </div>
                        <div class="update-notes-box">${api.escapeHtml(notesText)}</div>
                        <div class="update-modal-actions">
                            ${info.available && info.installable ? `<button type="button" class="btn-primary" id="ptModalInstallBtn">${isInstalling ? 'Descargando e instalando…' : 'Actualizar e instalar ahora'}</button>` : ''}
                            ${info.available && info.windows_url ? `<a class="btn-secondary" href="${api.escapeHtml(info.windows_url)}" target="_blank" rel="noopener">Descargar Windows (.exe)</a>` : ''}
                            ${info.available && info.apk_url ? `<a class="btn-secondary" href="${api.escapeHtml(info.apk_url)}" target="_blank" rel="noopener">Descargar APK</a>` : ''}
                            <button type="button" class="btn-secondary" id="ptRecheckUpdateBtn">Comprobar de nuevo</button>
                            <a class="btn-secondary" href="${api.escapeHtml(info.release_url)}" target="_blank" rel="noopener">Ver en GitHub</a>
                            <button type="button" class="btn-secondary" id="ptCloseUpdateModal">Cerrar</button>
                        </div>
                    </div>
                `;
                modal.style.display = 'flex';
                document.getElementById('ptModalInstallBtn')?.addEventListener('click', () => triggerSelfInstall(info));
                document.getElementById('ptRecheckUpdateBtn')?.addEventListener('click', async () => {
                    const refreshed = await fetchUpdateStatus(false);
                    if (refreshed) showUpdateModal(refreshed);
                });
                document.getElementById('ptCloseUpdateModal')?.addEventListener('click', () => {
                    modal.style.display = 'none';
                });
            }

            btn.addEventListener('click', async () => {
                api.showToast('Buscando actualizaciones en GitHub Releases...', 'info');
                const info = await fetchUpdateStatus(false);
                if (!info) {
                    if (latestInfo) showUpdateModal(latestInfo);
                    return;
                }
                if (info.available) {
                    sessionStorage.removeItem('documorph_dismissed_update');
                    renderUpdateBanner(info);
                }
                showUpdateModal(info);
            });

            // Comprobación automática al iniciar y cada 30 minutos
            fetchUpdateStatus(true);
            setInterval(() => fetchUpdateStatus(true), 30 * 60 * 1000);
        }
    }

    document.addEventListener('documorph:tools-ready', init);
    if (window.DocuMorph) init();
})();
