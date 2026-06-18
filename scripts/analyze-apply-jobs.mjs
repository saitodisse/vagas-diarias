import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(new URL('../collector.mjs', import.meta.url)));
const RUNS_DIR = path.join(ROOT, 'data', 'runs');
const ANALYSES_DIR = path.join(ROOT, 'data', 'analyses');
const CODEx_BIN = process.env.CODEX_BIN || 'codex';
const CODEx_MODEL = process.env.CODEX_MODEL || 'gpt-5.4-mini';
const ANALYSIS_LIMIT = Number.parseInt(process.env.ANALYSIS_LIMIT || '5', 10) || 5;
const REDO = process.argv.includes('--redo') || process.env.REDO === '1';
const VERBOSE = process.env.VERBOSE === '1';

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});

async function main() {
  const run = await loadLatestRun();
  const applyItems = run.items
    .filter((item) => String(item.decision || '').toLowerCase() === 'apply')
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, ANALYSIS_LIMIT);

  if (applyItems.length === 0) {
    console.log(`Nenhuma vaga Apply encontrada em ${run.date}.`);
    return;
  }

  const outDir = path.join(ANALYSES_DIR, run.date);
  await fs.mkdir(outDir, { recursive: true });

  const manifest = [];
  const analysisPages = [];
  let processedThisRun = 0;
  for (let index = 0; index < applyItems.length; index += 1) {
    const item = applyItems[index];
    const fileBase = `${String(index + 1).padStart(2, '0')}-${slugify(item.sourceLabel || item.sourceId)}-${slugify(item.company || 'sem-empresa')}-${slugify(item.title)}`;
    const responsePath = path.join(outDir, `${fileBase}.response.md`);
    const finalPath = path.join(outDir, `${fileBase}.md`);

    if (!REDO && await fileExists(finalPath)) {
      manifest.push({
        file: path.basename(finalPath),
        responseFile: path.basename(responsePath),
        title: item.title,
        company: item.company || '',
        source: item.sourceLabel || item.sourceId,
        href: item.href,
        score: item.score,
        decision: item.decision,
        exitCode: 0,
        skipped: true,
      });
      const existingText = await readFileSafe(finalPath);
      analysisPages.push({
        file: path.basename(finalPath),
        filePath: path.posix.join('data', 'analyses', run.date, path.basename(finalPath)),
        title: item.title,
        company: item.company || '',
        source: item.sourceLabel || item.sourceId,
        href: item.href,
        score: item.score,
        decision: item.decision,
        verdict: extractFinalVerdict(existingText) || item.decision || '',
        salary: extractSalarySuggestion(existingText) || 'não informado',
        summary: extractQuickSummary(existingText) || 'não informado',
        reasons: Array.isArray(item.reasons) ? item.reasons : [],
        markdown: existingText,
        viewerHref: buildViewerHref(run.date, path.basename(finalPath)),
      });
      continue;
    }

    const prompt = buildPrompt(run, item, index + 1, applyItems.length);
    console.log(`[${index + 1}/${applyItems.length}] Analisando: ${item.title}`);
    const result = await runCodex(prompt, responsePath);
    const responseText = await readFileSafe(responsePath);
    processedThisRun += 1;

    const summaryMeta = parseResponseSummary(responseText, item);
    const summaryBlock = [
      '## Resumo da análise',
      '',
      `- Vaga: ${item.title}`,
      `- Empresa: ${item.company || 'não informado'}`,
      `- Fonte: ${item.sourceLabel || item.sourceId}`,
      `- Posição no batch: ${index + 1}/${applyItems.length}`,
      `- Score heurístico: ${item.score}`,
      `- Decisão heurística: ${item.decision}`,
      `- Veredito final: ${summaryMeta.verdict || item.decision || 'não informado'}`,
      `- Faixa sugerida: ${summaryMeta.salary || 'não informado'}`,
      `- Resumo rápido: ${summaryMeta.summary || 'não informado'}`,
      `- Motivos do score: ${formatReasons(item.reasons)}`,
      `- Vaga original: ${item.href}`,
      '',
      '---',
      '',
    ].join('\n');
    const content = [
      summaryBlock,
      `# ${item.title}`,
      '',
      `- Run: ${run.date}`,
      `- Posição: ${index + 1}/${applyItems.length}`,
      `- Fonte: ${item.sourceLabel || item.sourceId}`,
      `- Empresa: ${item.company || 'não informado'}`,
      `- Score atual: ${item.score}`,
      `- Decision atual: ${item.decision}`,
      `- URL: ${item.href}`,
      `- Arquivo do prompt: ${path.basename(responsePath)}`,
      `- Status do Codex: ${result.exitCode === 0 ? 'ok' : `erro (${result.exitCode})`}`,
      '',
      '## Prompt usado',
      '',
      '```text',
      prompt.trimEnd(),
      '```',
      '',
      '## Resposta do Codex',
      '',
      responseText.trimEnd() || '_Sem resposta gerada._',
    ].join('\n');

    await fs.writeFile(finalPath, content + '\n', 'utf8');
    analysisPages.push({
      file: path.basename(finalPath),
      filePath: path.posix.join('data', 'analyses', run.date, path.basename(finalPath)),
      title: item.title,
      company: item.company || '',
      source: item.sourceLabel || item.sourceId,
      href: item.href,
      score: item.score,
      decision: item.decision,
      verdict: summaryMeta.verdict || item.decision || '',
      salary: summaryMeta.salary || 'não informado',
      summary: summaryMeta.summary || 'não informado',
      reasons: Array.isArray(item.reasons) ? item.reasons : [],
      markdown: content,
      viewerHref: buildViewerHref(run.date, path.basename(finalPath)),
    });
    manifest.push({
      file: path.basename(finalPath),
      responseFile: path.basename(responsePath),
      title: item.title,
      company: item.company || '',
      source: item.sourceLabel || item.sourceId,
      href: item.href,
      score: item.score,
      decision: item.decision,
      verdict: summaryMeta.verdict || item.decision || '',
      salary: summaryMeta.salary || 'não informado',
      summary: summaryMeta.summary || 'não informado',
      exitCode: result.exitCode,
    });
  }

  await writeAnalysisIndex(outDir, run, analysisPages);
  await writeAnalysisBootstrap(analysisPages[0] || null, run);
  await fs.writeFile(path.join(outDir, 'manifest.json'), JSON.stringify({
    run: run.date,
    generatedAt: new Date().toISOString(),
    total: applyItems.length,
    processedThisRun,
    complete: processedThisRun + manifest.filter((entry) => entry.skipped).length >= applyItems.length,
    limit: ANALYSIS_LIMIT,
    model: CODEx_MODEL,
    redo: REDO,
    analyses: manifest,
  }, null, 2) + '\n', 'utf8');

  console.log(`Concluído. Arquivos em ${outDir}`);
}

async function loadLatestRun() {
  const entries = await fs.readdir(RUNS_DIR);
  const files = entries.filter((file) => /^\d{4}-\d{2}-\d{2}\.json$/.test(file)).sort().reverse();
  if (files.length === 0) {
    throw new Error('Nenhum arquivo de run encontrado em data/runs/.');
  }

  const latestPath = path.join(RUNS_DIR, files[0]);
  const raw = await fs.readFile(latestPath, 'utf8');
  return JSON.parse(raw);
}

function buildPrompt(run, item, index, total) {
  const profile = [
    'Você vai analisar uma vaga de emprego comparando com o meu perfil.',
    '',
    'Meu perfil:',
    '- Nome: Julio Saito',
    '- Perfil: engenheiro de software sênior/full-stack',
    '- Stack forte: TypeScript, React, Next.js, Node.js, PostgreSQL',
    '- Forças adicionais: arquitetura, cloud/DevOps, uso avançado de LLMs e agentes no desenvolvimento',
    '- Preferências: vagas remotas, de preferência internacionais, em dólar, PJ/freelance ou full-time remoto',
    '',
    'Tarefa:',
    'Analise a vaga abaixo e gere uma avaliação objetiva, sem inventar dados. Se algo não estiver explícito na vaga, marque como "não informado" e faça a melhor inferência possível, deixando claro que é inferência.',
    '',
    `Contexto do batch: ${index}/${total} para a execução ${run.date}.`,
    '',
    'Vaga:',
    `- Fonte: ${item.sourceLabel || item.sourceId}`,
    `- Empresa: ${item.company || 'não informado'}`,
    `- Título: ${item.title}`,
    `- Localização: ${item.location || 'não informado'}`,
    `- Salário: ${item.salary || 'não informado'}`,
    `- Score heurístico atual: ${item.score}`,
    `- Decision heurística atual: ${item.decision}`,
    `- URL: ${item.href}`,
    `- Trecho coletado: ${item.snippet || 'não informado'}`,
    '',
    'Quero a resposta com esta estrutura:',
    '',
    '1. Resumo da vaga',
    '2. Tipo de empresa e contrato',
    '3. Match com minha stack e experiência',
    '4. Pontos fortes para mim',
    '5. Riscos e desafios',
    '6. Possíveis gaps',
    '7. Como eu deveria me vender',
    '8. Perguntas para o recrutador',
    '9. Notas de 0 a 10 para cada critério:',
    '   - Stack técnica',
    '   - Senioridade',
    '   - Remoto',
    '   - Remuneração',
    '   - Fit geral',
    '10. Veredito final:',
    '   - Aplicar',
    '   - Priorizar',
    '   - Ignorar',
    '11. Faixa de remuneração sugerida, se possível, indicando quando for estimativa',
    '',
    'Regras de qualidade:',
    '- Seja direto e pragmático.',
    '- Destaque sinais de boa aderência ao meu perfil.',
    '- Aponte red flags com clareza.',
    '- Se a vaga for boa, diga exatamente por que vale priorizar.',
    '- Se a vaga não fizer sentido, diga exatamente por que ignorar.',
    '- Não responda com generalidades vagas.',
  ];

  return profile.join('\n');
}

async function runCodex(prompt, outputPath) {
  const args = [
    '--dangerously-bypass-approvals-and-sandbox',
    'exec',
    '-m',
    CODEx_MODEL,
    '--cd',
    ROOT,
    '--output-last-message',
    outputPath,
    '-',
  ];

  const child = spawn(CODEx_BIN, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  child.stdout.on('data', (chunk) => {
    if (VERBOSE) {
      process.stdout.write(chunk);
    }
  });

  child.stdin.end(prompt);

  const exitCode = await new Promise((resolve) => {
    child.on('close', resolve);
  });

  if (exitCode !== 0) {
    const errorLog = stderr.trim() ? `\n\nSTDERR:\n${stderr.trim()}` : '';
    await fs.writeFile(outputPath, `Codex retornou erro com exit code ${exitCode}.${errorLog}\n`, 'utf8');
  }

  return { exitCode, stderr };
}

async function readFileSafe(file) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return '';
  }
}

async function fileExists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

function slugify(text) {
  return String(text || 'item')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 80) || 'item';
}

function buildViewerHref(runDate, fileName) {
  const filePath = path.posix.join('data', 'analyses', runDate, fileName);
  return `../../../analysis.html?file=${encodeURIComponent(filePath)}`;
}

async function writeAnalysisIndex(outDir, run, analyses) {
  const cards = analyses.map((analysis) => {
    const reasons = (analysis.reasons || []).slice(0, 8);
    const reasonsHtml = reasons.length > 0
      ? reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join('')
      : '<li>Sem sinais classificados</li>';

    return `
      <article class="analysis-card card">
        <div class="analysis-card-top">
          <div>
            <p class="kicker">${escapeHtml(analysis.source || 'Fonte não informada')}</p>
            <h2>${escapeHtml(analysis.title || 'Análise sem título')}</h2>
            <p class="muted">${escapeHtml(analysis.company || 'Empresa não informada')}</p>
          </div>
          <span class="status-pill ${decisionToClass(analysis.verdict || analysis.decision)}">${escapeHtml(analysis.verdict || analysis.decision || 'Indefinido')}</span>
        </div>
        <p class="analysis-card-summary">${escapeHtml(analysis.summary || 'Sem resumo disponível.')}</p>
        <div class="analysis-card-meta">
          <span class="pill">Score ${escapeHtml(String(analysis.score ?? 'n/d'))}</span>
          <span class="pill">Decisão heurística ${escapeHtml(analysis.decision || 'n/d')}</span>
          <span class="pill">Faixa ${escapeHtml(analysis.salary || 'não informado')}</span>
        </div>
        <div class="analysis-card-actions">
          <a class="pill" href="${escapeAttr(analysis.viewerHref)}" data-analysis-file="${escapeAttr(analysis.file)}">Ver renderizado</a>
        </div>
        <ul class="reason-chips analysis-reasons">
          ${reasonsHtml}
        </ul>
      </article>`;
  }).join('\n');

  const payload = analyses.map((analysis) => ({
    file: analysis.file,
    filePath: analysis.filePath,
    markdown: analysis.markdown,
    title: analysis.title,
    company: analysis.company,
    source: analysis.source,
    href: analysis.href,
    score: analysis.score,
    decision: analysis.decision,
    verdict: analysis.verdict,
    salary: analysis.salary,
    summary: analysis.summary,
    viewerHref: analysis.viewerHref,
  }));

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Análises Apply · ${escapeHtml(run.date)}</title>
  <link rel="stylesheet" href="../../style.css">
</head>
<body class="analysis-index-page">
  <main class="container analysis-index-shell">
    <header class="hero analysis-index-hero">
      <p class="kicker">data/analyses/${escapeHtml(run.date)}</p>
      <h1>Resumo das 5 análises Apply</h1>
      <p class="muted">Clique em <strong>Ver renderizado</strong> para abrir a leitura em Markdown renderizado. O índice mantém o resumo no topo e também preserva o Markdown bruto do arquivo.</p>
      <div class="analysis-index-meta">
        <span class="pill">Run ${escapeHtml(run.date)}</span>
        <span class="pill">${escapeHtml(String(analyses.length))} análises</span>
        <span class="pill">Modelo ${escapeHtml(CODEx_MODEL)}</span>
      </div>
    </header>

    <section class="analysis-grid">
      ${cards}
    </section>

    <script id="analysis-data" type="application/json">${escapeJson(payload)}</script>
    <script>
      (function () {
        const dataEl = document.getElementById('analysis-data');
        const items = JSON.parse(dataEl.textContent);
        const byFile = new Map(items.map((item) => [item.file, item]));

        document.addEventListener('click', function (event) {
          const link = event.target.closest('a[data-analysis-file]');
          if (!link) {
            return;
          }

          const item = byFile.get(link.dataset.analysisFile);
          if (!item) {
            return;
          }

          window.name = JSON.stringify({
            file: item.file,
            filePath: item.filePath,
            markdown: item.markdown,
            title: item.title,
            company: item.company,
            source: item.source,
            href: item.href,
            score: item.score,
            decision: item.decision,
            verdict: item.verdict,
            salary: item.salary,
            summary: item.summary,
            viewerHref: item.viewerHref,
            indexHref: location.href,
          });
        }, true);
      }());
    </script>
  </main>
</body>
</html>`;

  await fs.writeFile(path.join(outDir, 'index.html'), html + '\n', 'utf8');
}

async function writeAnalysisBootstrap(primaryAnalysis, run) {
  const bootstrapPath = path.join(ROOT, 'analysis-bootstrap.js');
  if (!primaryAnalysis) {
    const fallback = {
      markdown: '# Análise renderizada\n\nNenhuma análise Apply disponível para carregar automaticamente.',
      title: 'Análise renderizada',
      source: 'Vagas diárias',
      company: '',
      href: './index.html',
      score: 0,
      decision: 'Indefinido',
      verdict: 'Indefinido',
      salary: 'não informado',
      summary: 'Nenhuma análise Apply disponível para carregar automaticamente.',
      filePath: '',
      viewerHref: './analysis.html',
      indexHref: './index.html',
      runDate: run.date,
      generatedAt: new Date().toISOString(),
    };

    await fs.writeFile(bootstrapPath, `window.ANALYSIS_BOOTSTRAP = ${JSON.stringify(fallback, null, 2)};\n`, 'utf8');
    return;
  }

  const payload = {
    markdown: primaryAnalysis.markdown,
    title: primaryAnalysis.title,
    source: primaryAnalysis.source,
    company: primaryAnalysis.company,
    href: primaryAnalysis.href,
    score: primaryAnalysis.score,
    decision: primaryAnalysis.decision,
    verdict: primaryAnalysis.verdict,
    salary: primaryAnalysis.salary,
    summary: primaryAnalysis.summary,
    filePath: primaryAnalysis.filePath,
    viewerHref: primaryAnalysis.viewerHref,
    indexHref: `./data/analyses/${run.date}/index.html`,
    runDate: run.date,
    generatedAt: new Date().toISOString(),
  };

  await fs.writeFile(bootstrapPath, `window.ANALYSIS_BOOTSTRAP = ${JSON.stringify(payload, null, 2)};\n`, 'utf8');
}

function parseResponseSummary(responseText, item) {
  return {
    summary: extractQuickSummary(responseText) || itemSummaryFallback(item),
    verdict: extractFinalVerdict(responseText) || item.decision || '',
    salary: extractSalarySuggestion(responseText) || 'não informado',
  };
}

function itemSummaryFallback(item) {
  const title = item?.title ? `Vaga ${item.title}` : 'Vaga analisada';
  const company = item?.company ? `na ${item.company}` : 'sem empresa informada';
  return `${title} ${company}`.trim();
}

function formatReasons(reasons) {
  if (!Array.isArray(reasons) || reasons.length === 0) {
    return 'não informado';
  }

  return reasons.slice(0, 10).map((reason) => `\`${reason}\``).join(', ');
}

function extractQuickSummary(text) {
  return truncateText(firstBulletFromSection(text, '1. Resumo da vaga'), 200);
}

function extractFinalVerdict(text) {
  return firstBulletFromSection(text, '10. Veredito final');
}

function extractSalarySuggestion(text) {
  return firstBulletFromSection(text, '11. Faixa de remuneração sugerida');
}

function firstBulletFromSection(text, sectionHeading) {
  const bullets = bulletsFromSection(text, sectionHeading);
  return bullets[0] || '';
}

function bulletsFromSection(text, sectionHeading) {
  const lines = String(text || '').split(/\r?\n/);
  const target = normalizeHeading(sectionHeading);
  const bullets = [];
  let inSection = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!inSection) {
      if (normalizeHeading(line) === target) {
        inSection = true;
      }
      continue;
    }

    if (!line) {
      continue;
    }

    if (/^\d+\.\s+/.test(line) && normalizeHeading(line) !== target) {
      break;
    }

    if (line.startsWith('# ')) {
      break;
    }

    if (line.startsWith('- ')) {
      bullets.push(line.slice(2).trim());
    }
  }

  return bullets;
}

function normalizeHeading(text) {
  return String(text || '').replace(/:\s*$/, '').trim();
}

function truncateText(text, maxLength) {
  const value = String(text || '').trim();
  if (!value) {
    return '';
  }

  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function decisionToClass(value) {
  const normalized = String(value || '').toLowerCase();
  if (normalized.includes('apply') || normalized.includes('priorizar')) {
    return 'status-apply';
  }

  if (normalized.includes('maybe')) {
    return 'status-maybe';
  }

  if (normalized.includes('ignore') || normalized.includes('ignorar')) {
    return 'status-ignore';
  }

  return 'status-maybe';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

function escapeJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
