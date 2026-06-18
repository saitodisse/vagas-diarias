document.addEventListener('DOMContentLoaded', () => {
  const year = document.querySelector('[data-year]');
  if (year) {
    year.textContent = new Date().getFullYear();
  }

  const archiveDataEl = document.getElementById('daily-archive-data');
  const archiveListEl = document.getElementById('daily-archive-list');

  if (!archiveDataEl || !archiveListEl) return;

  let archive = [];
  try {
    archive = JSON.parse(archiveDataEl.textContent || '[]');
  } catch {
    archive = [];
  }

  if (!Array.isArray(archive) || archive.length === 0) {
    archiveListEl.innerHTML = '<p class="muted">Ainda não há páginas diárias salvas.</p>';
    return;
  }

  archiveListEl.innerHTML = archive
    .slice()
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .map((item) => {
      const label = item.label || item.date;
      const href = item.href || `${item.date}.html`;
      const summary = item.summary ? `<span class="muted small">${escapeHtml(item.summary)}</span>` : '';
      return `
        <a class="archive-item" href="${escapeAttr(href)}">
          <div>
            <strong>${escapeHtml(label)}</strong>
            ${summary}
          </div>
          <time datetime="${escapeAttr(item.date)}">${escapeHtml(item.date)}</time>
        </a>
      `;
    })
    .join('');
});

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapeAttr(text) {
  return escapeHtml(text);
}
