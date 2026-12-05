(() => {
    function init() {
        if (!window.DocuMorph || init.ready) return;
        init.ready = true;
        const api = window.DocuMorph;
        const el = id => document.getElementById(id);
        let jobId = null, timer = null, platform = 'youtube', autoDownloaded = null;
        const form = el('mediaForm'), start = el('mediaStart');
        const names = {youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook'};
        function syncFormatUI() {
            const simple = platform !== 'youtube';
            const mp3 = !simple && form.elements.mediaFormat.value === 'mp3';
            form.querySelector('.media-formats').hidden = simple;
            form.querySelector('.media-quality').hidden = simple || mp3;
            el('mediaQuality').disabled = simple || mp3 || Boolean(jobId);
            el('mediaMp3Details').hidden = !mp3;
            if (simple) return;
            el('mediaSubtitle').textContent = mp3 ? 'Crea un MP3 con carátula y datos de la canción.' : 'Guarda un video en MP4 o escucha su audio en MP3.';
            start.textContent = mp3 ? '↓ Preparar MP3 con carátula' : '↓ Preparar descarga';
            el('mediaFootnote').textContent = mp3 ? 'La carátula, el título y el artista se añadirán cuando estén disponibles.' : 'Hasta 2 horas y 512 MB por archivo. La calidad depende del video original.';
            el('mediaNote').textContent = mp3 ? 'La portada se obtiene de la miniatura del video y queda guardada dentro del archivo MP3.' : 'Descarga videos públicos. TikTok utiliza la versión sin marca cuando está disponible.';
        }
        function selectPlatform(value) {
            if (value !== platform && !jobId) {
                el('mediaProgress').hidden = true;
                el('mediaResult').hidden = true;
            }
            platform = value;
            const simple = value !== 'youtube';
            const title = value === 'tiktok' ? 'TikTok sin marca de agua' : 'Descargar videos de ' + names[value];
            const examples = {youtube: 'https://www.youtube.com/watch?v=…', tiktok: 'https://www.tiktok.com/@usuario/video/…', instagram: 'https://www.instagram.com/reel/…', facebook: 'https://www.facebook.com/reel/…'};
            for (const [key, id] of Object.entries({youtube:'mediaYoutube', tiktok:'mediaTikTok', instagram:'mediaInstagram', facebook:'mediaFacebook'})) {
                el(id).setAttribute('aria-pressed', String(value === key));
            }
            el('mediaHeading').textContent = simple ? title : 'Tus videos. Tu música.';
            el('mediaSubtitle').textContent = simple ? 'Pega el enlace, pulsa descargar y guarda tu video en MP4.' : 'Guarda un video en MP4 o escucha su audio en MP3.';
            el('mediaUrl').placeholder = examples[value];
            const hints = {youtube:'Admite videos públicos de YouTube, TikTok, Instagram y Facebook.', tiktok:'También admite los enlaces cortos vm.tiktok.com y vt.tiktok.com.', instagram:'Admite reels y publicaciones con un solo video público. Copia el enlace desde Compartir.', facebook:'Admite videos, reels, enlaces compartidos de video y enlaces fb.watch.'};
            el('mediaHint').textContent = hints[value];
            start.textContent = value === 'tiktok' ? '↓ Descargar TikTok sin marca' : simple ? '↓ Descargar video de ' + names[value] : '↓ Preparar descarga';
            el('mediaFootnote').textContent = simple ? 'Al terminar se abrirá la descarga para guardar el MP4. Hasta 2 horas y 512 MB.' : 'Hasta 2 horas y 512 MB por archivo. La calidad depende del video original.';
            el('mediaNote').textContent = value === 'tiktok' ? 'Se utiliza la versión limpia cuando TikTok la ofrece. Si no está disponible, te avisaremos.' : value === 'youtube' ? 'Descarga videos públicos. TikTok utiliza la versión sin marca cuando está disponible.' : 'Solo videos públicos accesibles sin iniciar sesión. Si la plataforma bloquea la descarga, te avisaremos.';
            syncFormatUI();
        }
        const open = () => { if (!jobId) selectPlatform('youtube'); api.switchView('media'); };
        el('navMedia').addEventListener('click', open);
        el('cardMedia').addEventListener('click', open);
        for (const [value, card, button] of [['tiktok','cardTikTok','mediaTikTok'], ['instagram','cardInstagram','mediaInstagram'], ['facebook','cardFacebook','mediaFacebook']]) {
            el(card).addEventListener('click', () => {
                if (!jobId) selectPlatform(value);
                api.switchView('media');
                el('mediaUrl').focus();
            });
            el(button).addEventListener('click', () => { if (!jobId) selectPlatform(value); });
        }
        el('mediaYoutube').addEventListener('click', () => { if (!jobId) selectPlatform('youtube'); });
        el('mediaUrl').addEventListener('input', () => {
            if (jobId) return;
            try {
                const host = new URL(el('mediaUrl').value.trim()).hostname;
                if (/(^|\.)tiktok\.com$/.test(host)) selectPlatform('tiktok');
                else if (/(^|\.)instagram\.com$/.test(host)) selectPlatform('instagram');
                else if (/(^|\.)facebook\.com$/.test(host) || /(^|\.)fb\.watch$/.test(host)) selectPlatform('facebook');
                else if (/(^|\.)youtube\.com$/.test(host) || host === 'youtu.be') selectPlatform('youtube');
            } catch { /* Sigue escribiendo el enlace. */ }
        });
        el('mediaBack').addEventListener('click', () => api.switchView('catalog'));
        form.addEventListener('change', event => {
            if (event.target.name === 'mediaFormat') syncFormatUI();
        });
        function render(job) {
            if (job.platform && job.platform !== platform) selectPlatform(job.platform);
            if (job.format && platform === 'youtube') {
                for (const input of form.elements.mediaFormat) input.checked = input.value === job.format;
                syncFormatUI();
            }
            el('mediaProgress').hidden = false;
            el('mediaTitle').textContent = job.title || 'Preparando tu archivo';
            el('mediaStage').textContent = job.stage;
            if (job.progress) el('mediaBar').value = job.progress;
            else el('mediaBar').removeAttribute('value');
            const active = ['working', 'cancelling'].includes(job.state);
            el('mediaCancel').hidden = !active;
            el('mediaCancel').disabled = job.state === 'cancelling';
            start.disabled = active;
            el('mediaUrl').disabled = active;
            for (const input of form.elements.mediaFormat) input.disabled = active;
            for (const button of document.querySelectorAll('.media-platforms button')) button.disabled = active;
            if (active) el('mediaQuality').disabled = true;
            el('mediaResult').hidden = job.state !== 'done';
            el('mediaBar').hidden = !active && job.state !== 'done';
            if (job.state === 'done') {
                const isMp3 = String(job.filename || '').toLowerCase().endsWith('.mp3');
                if (isMp3) {
                    el('mediaTitle').textContent = 'Tu MP3 con carátula está listo';
                    el('mediaStage').textContent = job.cover_embedded === false ? 'El MP3 está listo, pero este video no ofreció una carátula compatible.' : 'La carátula, el título y el artista disponibles quedaron guardados dentro del MP3.';
                    el('mediaResultNote').textContent = 'Tu música se verá identificada en los reproductores compatibles. También la encontrarás en tu historial.';
                } else {
                    el('mediaResultNote').textContent = 'También lo encontrarás en tu historial.';
                }
                el('mediaDownload').href = job.download_url;
                el('mediaDownload').download = job.filename;
                el('mediaDownload').textContent = '↓ Guardar ' + job.filename.split('.').pop().toUpperCase() + ' · ' + api.formatBytes(job.size);
                api.updateHistoryCount();
                if (['tiktok', 'instagram', 'facebook'].includes(job.platform) && autoDownloaded !== job.id) {
                    autoDownloaded = job.id;
                    try { sessionStorage.setItem('documorph_media_saved', job.id); } catch {}
                    el('mediaDownload').click();
                }
            }
            if (!active) {
                jobId = null;
                try {
                    sessionStorage.removeItem('documorph_media_job');
                    sessionStorage.removeItem('documorph_media_format');
                } catch {}
                syncFormatUI();
            }
            return active;
        }
        async function poll() {
            if (!jobId) return;
            try {
                const response = await api.secureFetch('/api/media/jobs/' + jobId);
                const job = await response.json();
                if (response.status === 404) {
                    render({state: 'error', stage: 'La descarga ya no está disponible. Puedes iniciarla de nuevo.', progress: 0});
                    return;
                }
                if (!response.ok) throw new Error(job.detail || 'No se pudo consultar la descarga.');
                if (render(job)) timer = setTimeout(poll, 1000);
            } catch (error) {
                el('mediaStage').textContent = error.message + ' Reintentando…';
                timer = setTimeout(poll, 5000);
            }
        }
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (jobId) return;
            start.disabled = true;
            el('mediaResult').hidden = true;
            try {
                const requestedFormat = platform !== 'youtube' ? 'mp4' : form.elements.mediaFormat.value;
                const response = await api.secureFetch('/api/media/jobs', {
                    method: 'POST', headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({url: el('mediaUrl').value.trim(), format: requestedFormat,
                        quality: platform !== 'youtube' ? 1080 : Number(el('mediaQuality').value)})
                });
                const job = await response.json();
                if (!response.ok) throw new Error(typeof job.detail === 'string' ? job.detail : 'Revisa el enlace del video.');
                jobId = job.id;
                try {
                    sessionStorage.setItem('documorph_media_job', jobId);
                    sessionStorage.setItem('documorph_media_format', requestedFormat);
                } catch {}
                render(job);
                clearTimeout(timer);
                timer = setTimeout(poll, 500);
            } catch (error) {
                start.disabled = false;
                syncFormatUI();
                api.showToast(error.message, 'error');
            }
        });
        el('mediaCancel').addEventListener('click', async () => {
            if (!jobId) return;
            try {
                const response = await api.secureFetch('/api/media/jobs/' + jobId, {method: 'DELETE'});
                const job = await response.json();
                if (!response.ok) throw new Error('No se pudo cancelar. Inténtalo de nuevo.');
                render(job);
            } catch (error) { api.showToast(error.message, 'error'); }
        });
        try {
            jobId = sessionStorage.getItem('documorph_media_job');
            autoDownloaded = sessionStorage.getItem('documorph_media_saved');
            const storedFormat = sessionStorage.getItem('documorph_media_format');
            if (jobId && ['mp4', 'mp3'].includes(storedFormat)) {
                for (const input of form.elements.mediaFormat) input.checked = input.value === storedFormat;
            }
        } catch {}
        syncFormatUI();
        if (jobId) poll();
    }
    document.addEventListener('DOMContentLoaded', init);
    document.addEventListener('documorph:tools-ready', init);
    init();
})();
