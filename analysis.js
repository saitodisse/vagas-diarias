(() => {
  const stateEl = document.getElementById('analysis-state');
  const titleEl = document.getElementById('analysis-title');
  const metaEl = document.getElementById('analysis-meta');
  const contentEl = document.getElementById('analysis-content');
  const backLinkEl = document.getElementById('analysis-back-link');
  const fileLinkEl = document.getElementById('analysis-file-link');

  const params = new URLSearchParams(window.location.search);
  const fileParam = params.get('file') || '';

  if (window.marked && typeof window.marked.setOptions === 'function') {
    window.marked.setOptions({
      gfm: true,
      breaks: true,
    });
  }

  init().catch((error) => {
    setState(`Não foi possível renderizar a análise: ${error.message}`);
  });

  async function init() {
    const payload = readPayload(fileParam);
    if (payload?.markdown) {
      renderPayload(payload, 'cache local');
      return;
    }

    if (!fileParam && window.ANALYSIS_BOOTSTRAP?.markdown) {
      renderPayload(window.ANALYSIS_BOOTSTRAP, 'análise padrão local');
      return;
    }

    if (!fileParam) {
      setState('Nenhum arquivo informado na URL.');
      return;
    }

    try {
      const markdown = await loadMarkdown(fileParam);
      renderPayload({ markdown, file: fileParam }, 'arquivo');
    } catch (error) {
      setState(`Não consegui carregar "${fileParam}". Se você abriu via file://, abra a página a partir do índice gerado em data/analyses/YYYY-MM-DD/.`);
      throw error;
    }
  }

  function readPayload(requestedFile) {
    const cached = readHistoryPayload(requestedFile);
    if (cached) {
      return cached;
    }

    if (!window.name) {
      return null;
    }

    try {
      const parsed = JSON.parse(window.name);
      if (parsed && typeof parsed === 'object') {
        if (requestedFile && !parsed.filePath) {
          return null;
        }

        if (requestedFile && parsed.filePath && !sameFile(parsed.filePath, requestedFile)) {
          return null;
        }

        return parsed;
      }
    } catch {
      if (requestedFile) {
        return null;
      }

      return { markdown: window.name };
    }

    return null;
  }

  function readHistoryPayload(requestedFile) {
    if (!window.history.state || typeof window.history.state !== 'object') {
      return null;
    }

    if (window.history.state.markdown) {
      if (requestedFile && window.history.state.filePath && !sameFile(window.history.state.filePath, requestedFile)) {
        return null;
      }

      return window.history.state;
    }

    return null;
  }

  async function loadMarkdown(file) {
    const response = await fetch(file, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return response.text();
  }

  function renderPayload(payload, sourceLabel) {
    const markdown = String(payload.markdown || '');
    const title = payload.title || extractFirstHeading(markdown) || 'Análise renderizada';
    const fileHref = payload.filePath || payload.file || fileParam || '';
    const indexHref = payload.indexHref || guessIndexHref(fileHref);

    window.history.replaceState({
      ...payload,
      markdown,
    }, '', window.location.href);

    titleEl.textContent = title;
    document.title = `${title} · Vagas diárias`;

    const metaBits = [
      payload.source ? `Fonte: ${payload.source}` : null,
      payload.company ? `Empresa: ${payload.company}` : null,
      payload.score !== undefined ? `Score: ${payload.score}` : null,
      payload.decision ? `Decisão: ${payload.decision}` : null,
      payload.verdict ? `Veredito: ${payload.verdict}` : null,
      payload.salary ? `Faixa: ${payload.salary}` : null,
      payload.summary ? `Resumo: ${payload.summary}` : null,
      `Origem: ${sourceLabel}`,
    ].filter(Boolean);

    metaEl.innerHTML = metaBits.map((bit) => `<span class="pill">${escapeHtml(bit)}</span>`).join('');
    stateEl.textContent = `Renderizado a partir de ${sourceLabel}.`;
    backLinkEl.href = indexHref;
    fileLinkEl.href = fileHref || '#';

    const parser = getMarkedParser();
    const rawHtml = parser(markdown);
    contentEl.innerHTML = sanitizeHtml(rawHtml);
    decorateLinks();
  }

  function getMarkedParser() {
    if (window.marked && typeof window.marked.parse === 'function') {
      return window.marked.parse.bind(window.marked);
    }

    if (typeof window.marked === 'function') {
      return window.marked;
    }

    throw new Error('Biblioteca marked não carregou corretamente.');
  }

  function sanitizeHtml(html) {
    if (!window.DOMPurify || typeof window.DOMPurify.sanitize !== 'function') {
      throw new Error('Biblioteca DOMPurify não carregou corretamente.');
    }

    return window.DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
    });
  }

  function decorateLinks() {
    contentEl.querySelectorAll('a[href]').forEach((link) => {
      link.target = '_blank';
      link.rel = 'noreferrer noopener';
    });
  }

  function extractFirstHeading(markdown) {
    const lines = String(markdown || '').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('# ')) {
        return trimmed.slice(2).trim();
      }
    }

    return '';
  }

  function guessIndexHref(fileHref) {
    if (!fileHref) {
      return './index.html';
    }

    const parts = String(fileHref).split('/');
    if (parts.length < 3) {
      return './index.html';
    }

    const runDate = parts.includes('analyses') ? parts[parts.indexOf('analyses') + 1] : parts[2];
    return `./data/analyses/${runDate}/index.html`;
  }

  function setState(message) {
    stateEl.textContent = message;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sameFile(left, right) {
    return String(left || '').replace(/\\/g, '/') === String(right || '').replace(/\\/g, '/');
  }
})();
