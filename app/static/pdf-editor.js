/* Editor PDF: todas las coordenadas se expresan sobre la página visible, de 0 a 1. */
function initPdfTextEditor() {
    const app = window.DocuMorph;
    const root = document.getElementById('pdfTextEditorView');
    if (!app || !root || root.dataset.initialized) return;
    root.dataset.initialized = 'true';
    const { secureFetch, showToast, escapeHtml, updateHistoryCount, switchView } = app;
    const toolNames = { text: 'Añadir texto', replace_text: 'Editar texto existente', highlight: 'Resaltar', rectangle: 'Rectángulo', redact: 'Borrar contenido' };
    let file = null;
    let page = 1;
    let metadata = null;
    let operations = [];
    let tool = 'text';
    let busy = false;
    let selectedSpan = null;
    let draftRect = null;
    let drag = null;
    let previewUrl = null;
    let requestVersion = 0;
    let previewController = null;

    root.innerHTML = `
        <section class="pdf-workbench">
            <button type="button" class="btn-back-tools" data-editor-back>← Volver al editor visual</button>
            <div class="pdf-tool-heading"><span class="pdf-eyebrow">DOCUMORPH · EDITOR DE TEXTO</span><h1>Editar texto y borrar <span class="gradient-text-blue">contenido</span></h1><p>Añade texto, cambia fragmentos digitales, resalta o borra contenido. Cada editor guarda una copia independiente. Para continuar sobre el resultado del otro editor, descarga su copia y cárgala aquí.</p></div>
            <div class="pdf-panel pdf-editor-filebar">
                <div><strong id="editorFilename">Selecciona un PDF para empezar</strong><p class="pdf-muted" id="editorFileInfo">Hasta 50 MB. Los documentos escaneados admiten anotaciones, pero no edición de su texto mediante OCR.</p></div>
                <button type="button" class="btn-primary" id="editorChooseFile">Cargar PDF</button><input type="file" id="editorFileInput" accept=".pdf" hidden>
            </div>
            <p id="editorStatus" class="pdf-status" role="status" aria-live="polite"></p>
            <div class="pdf-editor-grid" id="editorWorkspace" hidden>
                <aside class="pdf-panel pdf-editor-sidebar">
                    <fieldset id="editorToolControls"><legend>Herramientas</legend>
                        <div class="pdf-editor-tools" role="group" aria-label="Herramienta activa">${Object.entries(toolNames).map(([kind, name]) => `<button type="button" class="pdf-tool-button ${kind === 'text' ? 'active' : ''}" data-editor-tool="${kind}" aria-pressed="${kind === 'text'}">${name}</button>`).join('')}</div>
                        <p class="pdf-tool-help" id="editorToolHelp"></p>
                        <div id="editorSpanGroup" hidden><label class="config-field" for="editorSpanSelect"><span class="config-label">Fragmento de texto digital</span><select id="editorSpanSelect" class="config-input"><option value="">Selecciona un fragmento</option></select></label><p class="pdf-muted">También puedes pulsar un fragmento sobre la página. Se sustituirá el fragmento completo.</p></div>
                        <label class="config-field" id="editorTextGroup" for="editorText"><span class="config-label">Texto</span><textarea id="editorText" class="config-input" rows="4" maxlength="1000" placeholder="Escribe el texto que aparecerá en el PDF"></textarea></label>
                        <div class="pdf-control-pair"><label class="config-field" id="editorFontGroup" for="editorFontSize"><span class="config-label">Tamaño (pt)</span><input id="editorFontSize" class="config-input" type="number" min="4" max="144" step="0.5" value="12"></label><label class="config-field" for="editorColor"><span class="config-label">Color</span><input type="color" id="editorColor" value="#1d4ed8"></label></div>
                        <p class="pdf-muted" id="editorFontNotice">El texto añadido o reemplazado usa Noto Serif. Puede diferir de la fuente original.</p>
                        <details class="pdf-coordinate-details"><summary>Seleccionar caja con el teclado</summary><p class="pdf-muted">Posición y tamaño en porcentaje de la página visible.</p><div class="pdf-coordinate-grid"><label>X %<input class="config-input" id="editorBoxX" type="number" min="0" max="99" step="0.1" value="10"></label><label>Y %<input class="config-input" id="editorBoxY" type="number" min="0" max="99" step="0.1" value="10"></label><label>Ancho %<input class="config-input" id="editorBoxW" type="number" min="0.1" max="100" step="0.1" value="60"></label><label>Alto %<input class="config-input" id="editorBoxH" type="number" min="0.1" max="100" step="0.1" value="20"></label></div><button type="button" id="editorUseBox" class="btn-secondary">Usar esta caja</button></details>
                        <button type="button" id="editorAddOperation" class="btn-primary pdf-full-width">Añadir cambio</button>
                    </fieldset>
                    <div class="pdf-section-row"><h2>Cambios preparados</h2><span id="editorOperationCount">0 / 200</span></div>
                    <p class="pdf-muted">Las marcas sobre la página son una vista previa aproximada. Revisa el PDF generado.</p>
                    <div class="pdf-actions"><button type="button" id="editorUndo" class="btn-secondary">Deshacer último</button><button type="button" id="editorClearOperations" class="btn-secondary">Quitar todos</button></div>
                    <ol id="editorOperations" class="pdf-operation-list"></ol>
                </aside>
                <div class="pdf-editor-main">
                    <div class="pdf-panel pdf-pagebar"><button type="button" class="btn-secondary" id="editorPrevPage" aria-label="Página anterior">←</button><label>Página <input id="editorPageNumber" type="number" min="1" value="1" aria-label="Número de página"></label><span id="editorPageTotal">de 1</span><button type="button" class="btn-secondary" id="editorNextPage" aria-label="Página siguiente">→</button><label class="pdf-zoom-control">Zoom <select id="editorZoom" class="config-input"><option value="100">Ajustar</option><option value="125">125 %</option><option value="150">150 %</option><option value="200">200 %</option></select></label></div>
                    <div class="pdf-page-viewport" id="editorViewport"><div class="pdf-page-stage" id="editorStage"><img id="editorPageImage" draggable="false" alt="Página original del PDF"><div class="pdf-text-spans" id="editorTextSpans"></div><div class="pdf-pending-overlays" id="editorOverlays"></div><div class="pdf-draft-box" id="editorDraftBox" hidden></div></div></div>
                    <div class="pdf-panel pdf-export-panel"><label class="config-field" for="editorOutputName"><span class="config-label">Nombre de la copia editada</span><input class="config-input" id="editorOutputName" maxlength="180" value="documento_editado.pdf" autocomplete="off"></label><button type="button" class="btn-primary" id="editorSave">Guardar PDF editado</button><p class="pdf-muted">El original se conserva. Los cambios preparados permanecen aquí para que puedas seguir trabajando.</p><div id="editorResult" class="pdf-download-result" hidden></div></div>
                </div>
            </div>
        </section>`;

    const el = id => document.getElementById(id);
    const stage = el('editorStage');
    const image = el('editorPageImage');
    const fileInput = el('editorFileInput');
    const result = el('editorResult');
    const textInput = el('editorText');
    const fontInput = el('editorFontSize');
    const colorInput = el('editorColor');
    const spanSelect = el('editorSpanSelect');
    root.querySelector('[data-editor-back]').addEventListener('click', () => switchView('edit'));

    function invalidateResult() { result.hidden = true; }
    function updateControls() {
        el('editorChooseFile').disabled = busy;
        fileInput.disabled = busy;
        el('editorToolControls').disabled = busy || !metadata;
        el('editorPrevPage').disabled = busy || !file || page <= 1;
        el('editorNextPage').disabled = busy || !file || page >= file.total_pages;
        el('editorPageNumber').disabled = busy || !file;
        el('editorZoom').disabled = busy || !metadata;
        el('editorSave').disabled = busy || !file || !operations.length;
        el('editorUndo').disabled = busy || !operations.length;
        el('editorClearOperations').disabled = busy || !operations.length;
        el('editorOutputName').disabled = busy;
        el('editorOperationCount').textContent = `${operations.length} / 200`;
        root.querySelectorAll('[data-editor-remove]').forEach(button => { button.disabled = busy; });
        stage.setAttribute('aria-busy', String(busy));
    }
    function setBusy(value, message = '') {
        busy = value;
        root.setAttribute('aria-busy', String(value));
        el('editorStatus').textContent = message;
        updateControls();
    }
    function percentBox(element, rect) {
        element.style.left = `${rect[0] * 100}%`;
        element.style.top = `${rect[1] * 100}%`;
        element.style.width = `${(rect[2] - rect[0]) * 100}%`;
        element.style.height = `${(rect[3] - rect[1]) * 100}%`;
    }
    function setDraft(rect) {
        draftRect = rect;
        const box = el('editorDraftBox');
        box.hidden = !rect;
        if (!rect) return;
        percentBox(box, rect);
        el('editorBoxX').value = (rect[0] * 100).toFixed(1);
        el('editorBoxY').value = (rect[1] * 100).toFixed(1);
        el('editorBoxW').value = ((rect[2] - rect[0]) * 100).toFixed(1);
        el('editorBoxH').value = ((rect[3] - rect[1]) * 100).toFixed(1);
    }
    function renderOverlays() {
        const container = el('editorOverlays');
        container.replaceChildren();
        if (!metadata) return;
        operations.filter(operation => operation.page === page).forEach(operation => {
            if (operation.kind === 'replace_text') {
                const original = metadata.text_spans.find(span => span.id === operation.span_id);
                if (original) {
                    const erased = document.createElement('div');
                    erased.className = 'pdf-operation-overlay pdf-preview-erasure';
                    percentBox(erased, original.rect);
                    container.appendChild(erased);
                }
            }
            const overlay = document.createElement('div');
            overlay.className = `pdf-operation-overlay pdf-overlay-${operation.kind}`;
            percentBox(overlay, operation.rect);
            overlay.style.setProperty('--operation-color', operation.color || '#1d4ed8');
            if (operation.kind === 'text' || operation.kind === 'replace_text') {
                overlay.style.fontSize = `${operation.font_size * stage.clientWidth / metadata.width}px`;
                const originalSpan = operation.kind === 'replace_text' ? metadata.text_spans.find(span => span.id === operation.span_id) : null;
                const rotation = originalSpan ? ((metadata.rotation || 0) - (originalSpan.text_rotation || 0) + 360) % 360 : 0;
                if (rotation) {
                    const content = document.createElement('span');
                    content.className = 'pdf-rotated-text-content';
                    content.textContent = operation.text;
                    const width = (operation.rect[2] - operation.rect[0]) * stage.clientWidth;
                    const height = (operation.rect[3] - operation.rect[1]) * stage.clientHeight;
                    content.style.width = `${rotation % 180 ? height : width}px`;
                    content.style.height = `${rotation % 180 ? width : height}px`;
                    content.style.transform = `translate(-50%, -50%) rotate(${rotation}deg)`;
                    overlay.appendChild(content);
                } else overlay.textContent = operation.text;
            }
            if (operation.kind === 'redact') overlay.textContent = 'BORRADO';
            container.appendChild(overlay);
        });
    }
    function renderOperations() {
        el('editorOperations').innerHTML = operations.map((operation, index) => `<li><span><strong>${escapeHtml(toolNames[operation.kind])}</strong> · pág. ${operation.page}${operation.text ? `<small>${escapeHtml(operation.text.slice(0, 65))}</small>` : ''}</span><button type="button" class="pdf-remove-change" data-editor-remove="${index}" aria-label="Quitar cambio ${index + 1}">×</button></li>`).join('');
        renderOverlays(); updateControls();
    }
    function renderSpans() {
        const container = el('editorTextSpans');
        container.replaceChildren();
        container.hidden = tool !== 'replace_text';
        if (!metadata || tool !== 'replace_text') return;
        metadata.text_spans.forEach(span => {
            if (operations.some(operation => operation.kind === 'replace_text' && operation.page === page && operation.span_id === span.id)) return;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `pdf-text-span${selectedSpan?.id === span.id ? ' selected' : ''}`;
            button.dataset.spanId = span.id;
            button.disabled = span.text_rotation === null;
            button.title = span.text_rotation === null ? `${span.text} (texto inclinado o escritura vertical: usa Añadir texto)` : span.text;
            button.setAttribute('aria-label', `Editar: ${span.text}`);
            percentBox(button, span.rect);
            container.appendChild(button);
        });
    }
    function setTool(kind) {
        if (busy || !toolNames[kind]) return;
        tool = kind; selectedSpan = null; setDraft(null);
        spanSelect.value = '';
        root.querySelectorAll('[data-editor-tool]').forEach(button => {
            const active = button.dataset.editorTool === tool;
            button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
        });
        const isText = kind === 'text' || kind === 'replace_text';
        el('editorSpanGroup').hidden = kind !== 'replace_text';
        el('editorTextGroup').hidden = !isText;
        el('editorFontGroup').hidden = !isText;
        el('editorFontNotice').hidden = !isText;
        const hints = {
            text: 'Dibuja una caja sobre la página, escribe el texto y pulsa Añadir cambio.',
            replace_text: 'Selecciona un fragmento digital y modifica su texto. Puedes ampliar su caja arrastrando sobre la página. Los fragmentos inclinados, la escritura vertical, las imágenes y los PDF escaneados admiten texto añadido, pero no reemplazo.',
            highlight: 'Dibuja una caja sobre el texto o la zona que quieres resaltar.',
            rectangle: 'Dibuja una caja para añadir el contorno de un rectángulo.',
            redact: 'Borra permanentemente el texto o los píxeles de imagen dentro de la caja en el PDF generado. Revisa la zona seleccionada antes de guardar.'
        };
        el('editorToolHelp').textContent = hints[kind];
        if (kind === 'highlight') colorInput.value = '#ffdf00';
        if (kind === 'redact') colorInput.value = '#ffffff';
        stage.dataset.tool = kind;
        renderSpans();
    }
    function selectSpan(id) {
        if (busy || !metadata) return;
        if (!id) { selectedSpan = null; setDraft(null); renderSpans(); return; }
        const span = metadata.text_spans.find(item => item.id === id);
        if (!span) return;
        if (span.text_rotation === null) { showToast('Este fragmento tiene texto inclinado o escritura vertical. Usa Añadir texto o selecciona otro fragmento.', 'info'); return; }
        if (operations.some(operation => operation.kind === 'replace_text' && operation.page === page && operation.span_id === id)) {
            showToast('Ese fragmento ya tiene un reemplazo preparado. Quítalo de la lista para editarlo de nuevo.', 'info'); return;
        }
        selectedSpan = span;
        spanSelect.value = id;
        textInput.value = span.text;
        fontInput.value = Math.max(4, Math.min(144, span.font_size || 12)).toFixed(1);
        if (/^#[0-9a-f]{6}$/i.test(span.color)) colorInput.value = span.color;
        setDraft(span.rect.slice());
        renderSpans();
        textInput.focus();
    }
    async function loadPage(targetPage) {
        if (!file) return;
        targetPage = Math.max(1, Math.min(file.total_pages, Math.trunc(targetPage)));
        const version = ++requestVersion;
        previewController?.abort();
        const controller = new AbortController();
        let pendingUrl = null;
        previewController = controller;
        metadata = null; selectedSpan = null; setDraft(null);
        el('editorTextSpans').replaceChildren();
        el('editorOverlays').replaceChildren();
        image.style.visibility = 'hidden';
        setBusy(true, `Cargando página ${targetPage}...`);
        try {
            const base = `/api/pdf-editor/${encodeURIComponent(file.file_id)}`;
            const [pageResponse, previewResponse] = await Promise.all([
                secureFetch(`${base}/page/${targetPage}`, { signal: controller.signal }),
                secureFetch(`${base}/preview/${targetPage}`, { signal: controller.signal })
            ]);
            if (!pageResponse.ok || !previewResponse.ok) {
                const errorResponse = !pageResponse.ok ? pageResponse : previewResponse;
                const data = await errorResponse.json().catch(() => ({}));
                throw new Error(typeof data.detail === 'string' ? data.detail : 'No se pudo cargar esta página.');
            }
            const info = await pageResponse.json();
            const nextUrl = URL.createObjectURL(await previewResponse.blob());
            pendingUrl = nextUrl;
            if (version !== requestVersion) { URL.revokeObjectURL(nextUrl); return; }
            await new Promise((resolve, reject) => {
                image.onload = resolve;
                image.onerror = () => reject(new Error('No se pudo abrir la vista previa de la página.'));
                image.src = nextUrl;
            });
            if (version !== requestVersion) { URL.revokeObjectURL(nextUrl); return; }
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            previewUrl = nextUrl;
            pendingUrl = null;
            metadata = info;
            page = targetPage;
            stage.style.aspectRatio = `${metadata.width} / ${metadata.height}`;
            image.alt = `Página ${page} de ${file.total_pages} del documento original`;
            image.style.visibility = 'visible';
            el('editorPageNumber').value = page;
            el('editorPageNumber').max = file.total_pages;
            el('editorPageTotal').textContent = `de ${file.total_pages}`;
            spanSelect.innerHTML = '<option value="">Selecciona un fragmento</option>' + metadata.text_spans.map(span => `<option value="${escapeHtml(span.id)}" ${span.text_rotation === null ? 'disabled' : ''}>${escapeHtml(span.text.slice(0, 110))}${span.text_rotation === null ? ' (orientación no compatible)' : ''}</option>`).join('');
            renderSpans(); renderOverlays();
            el('editorStatus').textContent = metadata.text_spans.length ? `Página ${page} lista. Los cambios se guardan al generar la copia editada.` : `Página ${page} sin texto digital editable. Puedes añadir texto, resaltar, dibujar y borrar zonas.`;
        } catch (error) {
            if (error.name !== 'AbortError' && version === requestVersion) {
                showToast(error.message || 'No se pudo conectar con la aplicación.', 'error');
                el('editorStatus').textContent = 'No se pudo cargar la página. Vuelve a elegir su número para reintentar.';
            }
        } finally {
            if (pendingUrl) URL.revokeObjectURL(pendingUrl);
            if (version === requestVersion) { busy = false; root.setAttribute('aria-busy', 'false'); updateControls(); }
        }
    }
    async function useDocument(loaded, askToDiscard = true) {
        if (busy || !loaded?.file_id || !Number.isInteger(loaded.total_pages) || loaded.total_pages < 1) return;
        if (file?.file_id === loaded.file_id) return;
        if (askToDiscard && operations.length && !confirm('El editor de texto contiene cambios preparados de otro documento. ¿Quitarlos y abrir este PDF?')) return;
        file = loaded; operations = []; metadata = null; page = 1;
        invalidateResult(); renderOperations();
        el('editorWorkspace').hidden = false;
        el('editorFilename').textContent = loaded.original_filename || loaded.filename || 'Documento PDF';
        el('editorFileInfo').textContent = `${loaded.total_pages} página(s). El original se conserva y cada editor guarda su propia copia.`;
        const baseName = (loaded.original_filename || loaded.filename || 'documento.pdf').replace(/\.pdf$/i, '').slice(0, 168);
        el('editorOutputName').value = baseName + '_editado.pdf';
        el('editorZoom').value = '100'; stage.style.width = '100%';
        textInput.value = ''; selectedSpan = null;
        el('editorChooseFile').textContent = 'Cambiar PDF';
        await loadPage(1);
    }
    document.addEventListener('documorph:open-text-pdf', event => { useDocument(event.detail); });
    async function upload(selectedFile) {
        if (busy || !selectedFile) return;
        if (!/\.pdf$/i.test(selectedFile.name) || !selectedFile.size || selectedFile.size > 50 * 1024 * 1024) {
            showToast('Selecciona un PDF válido, no vacío y de hasta 50 MB.', 'error'); return;
        }
        if (operations.length && !confirm('Al cargar otro documento se quitarán los cambios preparados del editor. ¿Continuar?')) return;
        setBusy(true, 'Cargando e inspeccionando el PDF...');
        let loadedFile = null;
        try {
            const body = new FormData(); body.append('files', selectedFile);
            const response = await secureFetch('/api/upload', { method: 'POST', body });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'No se pudo cargar el documento.');
            const loaded = data.files?.[0];
            if (!loaded || loaded.error) throw new Error(loaded?.error || 'El archivo no contiene un PDF válido.');
            loadedFile = loaded;
        } catch (error) { showToast(error.message || 'No se pudo conectar con la aplicación.', 'error'); }
        finally { setBusy(false); }
        if (loadedFile) await useDocument(loadedFile, false);
    }
    function pointerPosition(event) {
        const bounds = stage.getBoundingClientRect();
        return [Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)), Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height))];
    }
    function dragRect(start, end) { return [Math.min(start[0], end[0]), Math.min(start[1], end[1]), Math.max(start[0], end[0]), Math.max(start[1], end[1])]; }
    stage.addEventListener('pointerdown', event => {
        if (busy || !metadata || (event.button !== undefined && event.button !== 0) || event.target.closest('.pdf-text-span')) return;
        if (tool === 'replace_text' && !selectedSpan) { showToast('Selecciona primero el fragmento de texto que quieres editar.', 'info'); return; }
        event.preventDefault();
        drag = { start: pointerPosition(event), pointerId: event.pointerId };
        stage.setPointerCapture(event.pointerId);
        setDraft(null);
    });
    stage.addEventListener('pointermove', event => {
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.preventDefault(); setDraft(dragRect(drag.start, pointerPosition(event)));
    });
    stage.addEventListener('pointerup', event => {
        if (!drag || drag.pointerId !== event.pointerId) return;
        const rect = dragRect(drag.start, pointerPosition(event));
        drag = null;
        if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
        if (rect[2] - rect[0] < 0.005 || rect[3] - rect[1] < 0.005) { setDraft(null); return; }
        setDraft(rect);
        el('editorStatus').textContent = 'Caja seleccionada. Ajusta las opciones y pulsa Añadir cambio.';
    });
    stage.addEventListener('pointercancel', () => { drag = null; setDraft(null); });
    el('editorTextSpans').addEventListener('click', event => {
        const button = event.target.closest('[data-span-id]');
        if (button) selectSpan(button.dataset.spanId);
    });
    root.querySelectorAll('[data-editor-tool]').forEach(button => button.addEventListener('click', () => setTool(button.dataset.editorTool)));
    spanSelect.addEventListener('change', () => selectSpan(spanSelect.value));
    el('editorUseBox').addEventListener('click', () => {
        const [x, y, width, height] = ['editorBoxX', 'editorBoxY', 'editorBoxW', 'editorBoxH'].map(id => Number(el(id).value) / 100);
        if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1) { showToast('La caja debe quedar dentro de la página y tener ancho y alto mayores que cero.', 'error'); return; }
        setDraft([x, y, x + width, y + height]);
        el('editorStatus').textContent = 'Caja seleccionada con coordenadas. Pulsa Añadir cambio para prepararlo.';
    });
    el('editorAddOperation').addEventListener('click', () => {
        if (busy || !file || !metadata) return;
        if (operations.length >= 200) { showToast('El documento admite hasta 200 cambios. Quita alguno antes de añadir otro.', 'warning'); return; }
        if (!draftRect) { showToast('Dibuja una caja sobre la página o selecciónala con las coordenadas.', 'info'); return; }
        if (tool === 'replace_text' && !selectedSpan) { showToast('Selecciona un fragmento de texto digital.', 'info'); return; }
        const operation = { kind: tool, page, rect: draftRect.slice(), color: colorInput.value };
        if (tool === 'text' || tool === 'replace_text') {
            const size = Number(fontInput.value);
            if (!textInput.value.trim()) { showToast('Escribe el texto del cambio.', 'info'); textInput.focus(); return; }
            if (!Number.isFinite(size) || size < 4 || size > 144) { showToast('El tamaño de texto debe estar entre 4 y 144 puntos.', 'error'); return; }
            operation.text = textInput.value;
            operation.font_size = size;
            if (tool === 'replace_text') operation.span_id = selectedSpan.id;
        }
        operations.push(operation);
        invalidateResult(); renderOperations(); renderSpans();
        setDraft(null); selectedSpan = null; spanSelect.value = '';
        el('editorStatus').textContent = `${toolNames[tool]} preparado en la página ${page}. Guarda para generar la copia.`;
    });
    el('editorOperations').addEventListener('click', event => {
        const button = event.target.closest('[data-editor-remove]');
        if (!button || busy) return;
        operations.splice(Number(button.dataset.editorRemove), 1);
        invalidateResult(); renderOperations(); renderSpans();
    });
    el('editorUndo').addEventListener('click', () => { if (!busy && operations.length) { const removed = operations.pop(); invalidateResult(); renderOperations(); renderSpans(); showToast(`Se quitó el último cambio de la página ${removed.page}.`, 'info'); } });
    el('editorClearOperations').addEventListener('click', () => {
        if (busy || !operations.length || !confirm('¿Quitar todos los cambios preparados? El PDF original se conserva.')) return;
        operations = []; invalidateResult(); renderOperations(); renderSpans();
    });
    el('editorChooseFile').addEventListener('click', () => { if (!busy) fileInput.click(); });
    fileInput.addEventListener('change', () => { upload(fileInput.files[0]); fileInput.value = ''; });
    el('editorPrevPage').addEventListener('click', () => { if (!busy) loadPage(page - 1); });
    el('editorNextPage').addEventListener('click', () => { if (!busy) loadPage(page + 1); });
    el('editorPageNumber').addEventListener('change', () => {
        const number = Number(el('editorPageNumber').value);
        if (!Number.isInteger(number) || number < 1 || number > (file?.total_pages || 1)) { el('editorPageNumber').value = page; showToast('Elige una página válida del documento.', 'info'); return; }
        if (!busy) loadPage(number);
    });
    el('editorZoom').addEventListener('change', () => { stage.style.width = `${el('editorZoom').value}%`; renderOverlays(); });
    if (window.ResizeObserver) new ResizeObserver(renderOverlays).observe(stage);
    el('editorOutputName').addEventListener('input', invalidateResult);
    el('editorSave').addEventListener('click', async () => {
        if (busy || !file || !operations.length) return;
        setBusy(true, 'Guardando la copia editada del PDF...'); invalidateResult();
        try {
            const response = await secureFetch('/api/pdf-editor/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file_id: file.file_id, custom_name: el('editorOutputName').value.trim() || 'documento_editado.pdf', operations }) });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'No se pudo guardar el PDF editado.');
            result.innerHTML = `<strong>PDF editado preparado: ${escapeHtml(data.filename)}</strong><span>${operations.length} cambios · ${data.stats.pages_edited} página(s) editada(s)</span><div class="pdf-actions"><a class="btn-primary" href="${escapeHtml(data.download_url)}" download="${escapeHtml(data.filename)}">Descargar PDF editado</a><a class="btn-secondary" href="${escapeHtml(data.download_url)}" target="_blank" rel="noopener">Abrir resultado</a></div>`;
            result.hidden = false;
            result.querySelector('a').focus();
            updateHistoryCount();
            el('editorStatus').textContent = 'Copia editada guardada. Descárgala y comprueba el resultado; los cambios preparados se conservan sobre el original.';
            showToast('Tu PDF editado está listo para descargar.', 'success');
        } catch (error) { showToast(error.message || 'No se pudo conectar con la aplicación.', 'error'); el('editorStatus').textContent = 'No se pudo guardar. Tus cambios preparados siguen disponibles para corregirlos e intentarlo otra vez.'; }
        finally { busy = false; root.setAttribute('aria-busy', 'false'); updateControls(); }
    });
    setTool('text'); updateControls();
}
document.addEventListener('DOMContentLoaded', initPdfTextEditor);
document.addEventListener('documorph:tools-ready', initPdfTextEditor);
if (document.readyState !== 'loading') initPdfTextEditor();
