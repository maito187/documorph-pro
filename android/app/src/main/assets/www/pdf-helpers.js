/* Pure offline helpers shared by Kiroku Mobile tools and unit tests. */
(function (globalScope) {
    const MAX_PDF_BYTES = 80 * 1024 * 1024;
    const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
    const MAX_IMAGE_DIM = 4096;
    const MEDIA_ALLOWED_HOSTS = [
        'youtube.com', 'youtu.be', 'tiktok.com', 'instagram.com', 'facebook.com', 'fb.watch',
    ];

    function formatBytes(n) {
        if (!n) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB'];
        const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
        return `${(n / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
    }

    function escapeHtml(s) {
        return String(s ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function xmlEsc(t) {
        return String(t ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function validatePickedFile(file, kind) {
        if (!file) throw new Error('Selecciona un archivo primero.');
        if (typeof file.size === 'number' && file.size <= 0) {
            throw new Error(`El archivo "${file.name || 'elegido'}" está vacío (0 bytes).`);
        }
        const name = String(file.name || '').toLowerCase();
        const type = String(file.type || '').toLowerCase();
        if (kind === 'pdf') {
            if (file.size > MAX_PDF_BYTES) {
                throw new Error(`"${file.name}" supera el límite de 80 MB para el teléfono.`);
            }
            if (name && !name.endsWith('.pdf') && type && !type.includes('pdf')) {
                throw new Error(`"${file.name}" no es un documento PDF compatible.`);
            }
        } else if (kind === 'image') {
            if (file.size > MAX_IMAGE_BYTES) {
                throw new Error(`"${file.name}" supera el límite de 25 MB para imágenes.`);
            }
            const okExt = ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif'].some(e => name.endsWith(e));
            if (type && !type.startsWith('image/') && !okExt) {
                throw new Error(`"${file.name}" no es una imagen compatible.`);
            }
        }
    }

    function friendlyPdfError(err) {
        const msg = String(err?.message || err || '');
        const name = String(err?.name || '');
        const lower = msg.toLowerCase();
        if (name.includes('Password') || lower.includes('password') || lower.includes('encrypted') || lower.includes('contraseña')) {
            return 'Este PDF está protegido con contraseña o cifrado. Desbloquéalo antes de procesarlo.';
        }
        if (lower.includes('invalid pdf') || lower.includes('header') || lower.includes('no pdf header') || lower.includes('corrupt')) {
            return 'El archivo está dañado o no es un PDF válido.';
        }
        return msg || 'No se pudo procesar el PDF.';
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

    function computeRotatedOverlayPlacement(box, rawRotation) {
        const rot = ((Number(rawRotation) % 360) + 360) % 360;
        const bx = Number(box?.x || 0);
        const by = Number(box?.y || 0);
        const w = Number(box?.width || 0);
        const h = Number(box?.height || 0);
        const swapped = rot === 90 || rot === 270;
        return {
            rotation: rot,
            canvasWidth: Math.max(1, Math.round((swapped ? h : w) * 2)),
            canvasHeight: Math.max(1, Math.round((swapped ? w : h) * 2)),
            x: bx + (rot === 90 || rot === 180 ? w : 0),
            y: by + (rot === 180 || rot === 270 ? h : 0),
            drawWidth: swapped ? h : w,
            drawHeight: swapped ? w : h,
        };
    }

    async function buildDocxFromPages(pagesData) {
        const zip = new globalScope.JSZip();
        const mediaRels = [];
        let bodyXml = '';
        let firstSectionSize = null;

        for (let idx = 0; idx < pagesData.length; idx++) {
            const p = pagesData[idx];
            if (p.kind === 'text') {
                const paras = String(p.text || '')
                    .split(/\r?\n/)
                    .map(line => line.trim())
                    .filter(Boolean);
                for (const line of paras) {
                    bodyXml += `<w:p><w:r><w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r></w:p>`;
                }
            } else if (p.kind === 'image') {
                const mediaName = `page_${idx + 1}.jpg`;
                const rId = `rId${idx + 1}`;
                zip.file(`word/media/${mediaName}`, p.imgBytes);
                mediaRels.push({ rId, target: `media/${mediaName}` });

                const aspect = (p.widthPx || 1) / Math.max(1, p.heightPx || 1);
                const maxW = aspect >= 1 ? 12960 : 10800; // twips landscape vs portrait printable width
                const emuMaxW = aspect >= 1 ? 8229600 : 6858000;
                const emuMaxH = aspect >= 1 ? 6858000 : 9144000;
                let emuW = emuMaxW;
                let emuH = Math.round(emuW / aspect);
                if (emuH > emuMaxH) {
                    emuH = emuMaxH;
                    emuW = Math.round(emuH * aspect);
                }
                if (!firstSectionSize) {
                    firstSectionSize = aspect >= 1
                        ? `<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>`
                        : `<w:pgSz w:w="12240" w:h="15840"/>`;
                }
                bodyXml += `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="${emuW}" cy="${emuH}"/><wp:docPr id="${idx + 1}" name="${mediaName}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${idx + 1}" name="${mediaName}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emuW}" cy="${emuH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
            }
            if (idx < pagesData.length - 1) {
                bodyXml += `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
            }
        }

        const pgSz = firstSectionSize || '<w:pgSz w:w="12240" w:h="15840"/>';
        zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
        zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
        zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${mediaRels.map(r => `<Relationship Id="${r.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${r.target}"/>`).join('')}</Relationships>`);
        zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${bodyXml || '<w:p/>'}<w:sectPr>${pgSz}<w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr></w:body></w:document>`);
        return zip.generateAsync({ type: 'uint8array' });
    }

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

    globalScope.KirokuHelpers = {
        MAX_PDF_BYTES,
        MAX_IMAGE_BYTES,
        MAX_IMAGE_DIM,
        formatBytes,
        escapeHtml,
        xmlEsc,
        validatePickedFile,
        friendlyPdfError,
        parsePageRange,
        computeRotatedOverlayPlacement,
        buildDocxFromPages,
        encodeBmp24,
        extractMediaUrl,
        isAllowedMediaUrl,
    };
})(typeof window !== 'undefined' ? window : globalThis);
