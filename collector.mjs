import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'data');
const RUNS_DIR = path.join(DATA_DIR, 'runs');
const SESSIONS_DIR = path.join(DATA_DIR, 'sessions');
const CHROME_PROFILE_DIR = path.join(DATA_DIR, 'chrome-user-data');
const TIME_ZONE = 'America/Sao_Paulo';
const DEFAULT_QUERY = 'typescript react node ai senior remote';
const REPORT_LIMIT = 5;

const SOURCES = [
  {
    id: 'remoteok',
    label: 'Remote OK',
    siteUrl: 'https://remoteok.com/remote-dev-jobs',
    kind: 'public-api',
    public: true,
    collect: collectRemoteOk,
  },
  {
    id: 'wwr',
    label: 'We Work Remotely',
    siteUrl: 'https://weworkremotely.com/categories/remote-programming-jobs.html',
    kind: 'public-rss',
    public: true,
    collect: collectWwr,
  },
  {
    id: 'remotive',
    label: 'Remotive',
    siteUrl: 'https://remotive.com/remote-jobs/software-dev',
    kind: 'public-api',
    public: true,
    collect: collectRemotive,
  },
  {
    id: 'hn-whoishiring',
    label: 'Hacker News Who is Hiring',
    siteUrl: 'https://hn.algolia.com/?q=Ask%20HN%3A%20Who%20is%20hiring',
    kind: 'public-api',
    public: true,
    collect: collectHnWhoIsHiring,
  },
  {
    id: 'yc',
    label: 'Y Combinator Jobs',
    siteUrl: 'https://www.ycombinator.com/jobs/',
    kind: 'public-html',
    public: true,
    collect: collectYcJobs,
  },
  {
    id: 'jobspresso',
    label: 'Jobspresso',
    siteUrl: 'https://jobspresso.co/jobs/',
    kind: 'public-rss',
    public: true,
    collect: collectJobspresso,
  },
];

const JOB_KEYWORDS = [
  'typescript',
  'react',
  'node',
  'next',
  'next.js',
  'nestjs',
  'nodejs',
  'full stack',
  'fullstack',
  'senior',
  'staff',
  'lead',
  'architect',
  'automation',
  'ai',
  'llm',
  'openai',
  'product',
  'saas',
  'graphql',
  'postgres',
];

const NEGATIVE_KEYWORDS = [
  'easy job',
  'cheap',
  'low budget',
  'budget $',
  'fixed price',
  'microtask',
  'test task',
  'free trial',
  'unpaid',
  'junior',
  'intern',
  'internship',
  'call before',
  'before explaining',
  'competition',
  'lowest price',
  'simple task',
  'quick fix',
];

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});

async function main() {
  assertWindows();
  await ensureDirs();

  const [command = 'collect', sourceId = ''] = process.argv.slice(2);

  if (command === 'login') {
    console.log('O coletor agora usa apenas fontes públicas. O fluxo de login/sessão foi desativado.');
    return;
  }

  if (command === 'smoke') {
    const run = await collectRun({ smokeOnly: true });
    console.log(renderConsoleSummary(run));
    return;
  }

  if (command !== 'collect') {
    throw new Error(`Comando desconhecido: ${command}`);
  }

  const run = await collectRun({ smokeOnly: false });
  console.log(renderConsoleSummary(run));
}

async function collectRun({ smokeOnly }) {
  const startedAt = new Date();
  const date = formatDateISO(startedAt);
  const generatedAt = formatDateTime(startedAt);

  const sourceResults = [];
  for (const source of SOURCES) {
    sourceResults.push(await safeCollect(source, { smokeOnly }));
  }

  const allItems = sourceResults.flatMap((result) => result.items);
  const normalizedItems = dedupeItems(allItems)
    .map((item) => {
      const evaluation = scoreItem(item);
      return {
        ...item,
        score: evaluation.score,
        decision: evaluation.decision,
        reasons: evaluation.reasons,
      };
    })
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));

  const topItems = normalizedItems.slice(0, REPORT_LIMIT);
  const counts = countDecisions(normalizedItems);
  const sourceStats = sourceResults.map((result) => ({
    id: result.source.id,
    label: result.source.label,
    status: result.status,
    count: result.items.length,
    note: result.notes.join(' • '),
    href: result.sourceUrl || result.source.siteUrl || '',
  }));

  const run = {
    date,
    generatedAt,
    query: DEFAULT_QUERY,
    counts,
    topItems,
    items: normalizedItems,
    sources: sourceStats,
    notes: collectNotes(sourceResults),
    blockedSources: sourceStats.filter((item) => item.status !== 'ok'),
  };

  await fs.writeFile(path.join(RUNS_DIR, `${date}.json`), JSON.stringify(run, null, 2), 'utf8');
  await fs.writeFile(path.join(ROOT, `${date}.html`), renderDailyReport(run), 'utf8');
  await fs.writeFile(path.join(ROOT, 'index.html'), renderIndex(await listRuns(), run), 'utf8');

  return run;
}

async function safeCollect(source, { smokeOnly }) {
  try {
    const result = await source.collect({ smokeOnly, source });
    return {
      source,
      status: result.status || 'ok',
      items: Array.isArray(result.items) ? result.items : [],
      notes: Array.isArray(result.notes) ? result.notes : [],
      sourceUrl: result.sourceUrl || '',
    };
  } catch (error) {
    return {
      source,
      status: 'error',
      items: [],
      notes: [error?.message || String(error)],
      sourceUrl: source.siteUrl || '',
    };
  }
}

async function safeCollectBrowser(source, { smokeOnly }) {
  const sessionFile = sessionPath(source.id);
  const browserKit = (await fileExists(sessionFile))
    ? await launchHeadlessChrome({ storageState: sessionFile })
    : await launchHeadlessChromeFromProfile();
  try {
    const page = await browserKit.context.newPage();
    await page.goto(source.searchUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(smokeOnly ? 1200 : 2500);

    const bodyText = await safeBodyText(page);
    const blocked = detectBlock(bodyText, page.url(), source);
    if (blocked.blocked) {
      await browserKit.context.close();
      return {
        source,
        status: 'blocked',
        items: [],
        notes: [blocked.reason, 'A sessão existe, mas o site pediu login ou bloqueou a navegação.'],
      };
    }

    const anchors = await page.evaluate(() => {
      const items = [];
      for (const anchor of Array.from(document.querySelectorAll('a[href]'))) {
        const text = (anchor.innerText || anchor.textContent || '').replace(/\s+/g, ' ').trim();
        const href = anchor.href || '';
        const aria = anchor.getAttribute('aria-label') || '';
        const title = anchor.getAttribute('title') || '';
        if (!href) continue;
        items.push({ text, href, aria, title });
      }
      return items;
    });

    const extracted = anchors
      .filter((anchor) => matchesJobLink(anchor.href, source.allowedHref))
      .map((anchor) => buildCandidateFromAnchor(anchor, source, bodyText, page.url()))
      .filter((item) => item.title.length >= 8)
      .filter((item) => looksRelevant(item.title, item.snippet))
      .slice(0, smokeOnly ? 10 : 20);

    await browserKit.context.close();

    return {
      source,
      status: 'ok',
      items: extracted,
      notes: [await fileExists(sessionFile) ? 'Sessão salva reaproveitada.' : 'Perfil do Chrome do Windows usado diretamente.'],
    };
  } catch (error) {
    return {
      source,
      status: 'error',
      items: [],
      notes: [error?.message || String(error)],
    };
  } finally {
    await browser.close().catch(() => {});
  }
}

async function loginPendingSources() {
  const pending = await listPendingSources();
  if (pending.length === 0) {
    console.log('Todas as fontes autenticadas já têm sessão salva.');
    console.log(`IDs disponíveis: ${listAuthenticatedSources().map((source) => source.id).join(', ')}`);
    return;
  }

  console.log(`Fontes sem sessão (${pending.length}): ${pending.map((source) => source.label).join(', ')}`);
  console.log('Vou abrir cada uma no Chrome do Windows. Faça login e pressione ENTER para salvar.');

  for (let index = 0; index < pending.length; index += 1) {
    const source = pending[index];
    console.log(`\n─── [${index + 1}/${pending.length}] ${source.label} (${source.id}) ───`);
    await loginSource(source.id, { step: { current: index + 1, total: pending.length } });
  }

  console.log('\nLogin concluído.');
}

async function loginSource(sourceId, options = {}) {
  const source = SOURCES.find((item) => item.id === sourceId);
  if (!source) {
    throw new Error(`Fonte desconhecida: ${sourceId}`);
  }
  if (source.public) {
    throw new Error(`A fonte ${source.label} não precisa de login.`);
  }

  const prefix = options.step ? `[${options.step.current}/${options.step.total}] ` : '';
  const url = source.loginUrl || source.searchUrl;
  const browserProcess = openChromeWindow(url);
  try {
    console.log(`${prefix}Janela aberta no Chrome real para ${source.label}.`);
    console.log(`${prefix}Faça login manualmente. Quando terminar, feche a janela do Chrome e pressione ENTER.`);
    await waitForEnter();
    console.log(`${prefix}Login concluído para ${source.label}.`);
  } finally {
    browserProcess?.unref?.();
  }
}

function listAuthenticatedSources() {
  return SOURCES.filter((source) => !source.public && source.searchUrl);
}

async function listPendingSources() {
  const pending = [];
  for (const source of listAuthenticatedSources()) {
    if (!(await fileExists(sessionPath(source.id)))) {
      pending.push(source);
    }
  }
  return pending;
}

async function collectRemoteOk() {
  const response = await fetch('https://remoteok.com/api', {
    headers: {
      'user-agent': userAgent(),
      accept: 'application/json,text/plain,*/*',
    },
  });

  if (!response.ok) {
    return {
      status: 'error',
      items: [],
      notes: [`HTTP ${response.status} ao consultar Remote OK.`],
    };
  }

  const payload = await response.json();
  const items = Array.isArray(payload) ? payload.slice(1) : [];
  const mapped = items
    .map((job) => {
      const title = cleanText(job.position || job.title || '');
      const company = cleanText(job.company || '');
      const href = normalizeRemoteOkUrl(job.url || job.apply_url || job.link || 'https://remoteok.com');
      const tags = Array.isArray(job.tags) ? job.tags.map((tag) => cleanText(tag)).filter(Boolean) : [];
      const location = cleanText(job.location || job.region || 'Remote');
      const salary = cleanText(job.salary || job.min_salary || job.max_salary || '');
      const snippet = cleanText(job.description || job.amp_description || '');
      const publishedAt = cleanText(job.date || job.created_at || '');
      return {
        sourceId: 'remoteok',
        sourceLabel: 'Remote OK',
        title,
        company,
        href,
        location,
        salary,
        snippet,
        publishedAt,
        tags,
      };
    })
    .filter((item) => item.title)
    .filter((item) => looksRelevant(item.title, item.snippet, item.tags));

  return {
    status: 'ok',
    items: mapped.slice(0, 30),
    notes: [`${mapped.length} vagas candidatas encontradas via API pública.`],
  };
}

async function collectWwr() {
  const response = await fetch('https://weworkremotely.com/categories/remote-programming-jobs.rss', {
    headers: {
      'user-agent': userAgent(),
      accept: 'application/rss+xml,application/xml,text/xml,*/*',
    },
  });

  if (!response.ok) {
    return {
      status: 'error',
      items: [],
      notes: [`HTTP ${response.status} ao consultar WWR RSS.`],
    };
  }

  const xml = await response.text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((match) => match[1]);
  const mapped = items
    .map((itemXml) => {
      const titleRaw = extractTag(itemXml, 'title');
      const title = cleanText(titleRaw);
      const href = extractTag(itemXml, 'link') || '';
      const descriptionHtml = extractTag(itemXml, 'description');
      const pubDate = extractTag(itemXml, 'pubDate');
      const description = cleanText(stripHtml(descriptionHtml));
      const [company, ...rest] = title.includes(':') ? title.split(':') : ['', title];
      const jobTitle = rest.join(':').trim() || title;
      return {
        sourceId: 'wwr',
        sourceLabel: 'We Work Remotely',
        title: jobTitle,
        company: cleanText(company || 'WWR'),
        href,
        location: 'Remote',
        salary: '',
        snippet: description,
        publishedAt: cleanText(pubDate),
        tags: ['rss', 'remote'],
      };
    })
    .filter((item) => item.title)
    .filter((item) => looksRelevant(item.title, item.snippet, item.tags));

  return {
    status: 'ok',
    items: mapped.slice(0, 30),
    notes: [`${mapped.length} vagas candidatas encontradas via RSS público.`],
  };
}

async function collectJobspresso() {
  const response = await fetch('https://jobspresso.co/jobs/feed/', {
    headers: {
      'user-agent': userAgent(),
      accept: 'application/rss+xml,application/xml,text/xml,*/*',
    },
  });

  if (!response.ok) {
    return {
      status: 'error',
      items: [],
      notes: [`HTTP ${response.status} ao consultar Jobspresso RSS.`],
    };
  }

  const xml = await response.text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((match) => match[1]);
  const mapped = items
    .map((itemXml) => {
      const title = cleanText(extractTag(itemXml, 'title'));
      const href = extractTag(itemXml, 'link') || '';
      const creator = cleanText(extractTag(itemXml, 'dc:creator'));
      const pubDate = extractTag(itemXml, 'pubDate');
      const description = cleanText(stripHtml(extractTag(itemXml, 'description')));
      const company = cleanText(creator.split('⚲')[0] || creator || 'Jobspresso');
      const location = cleanText(creator.includes('⚲') ? creator.split('⚲').slice(1).join('⚲') : '');
      return {
        sourceId: 'jobspresso',
        sourceLabel: 'Jobspresso',
        title,
        company,
        href,
        location,
        salary: '',
        snippet: description,
        publishedAt: cleanText(pubDate),
        tags: ['rss', 'jobspresso', location],
      };
    })
    .filter((item) => item.title)
    .filter((item) => looksRelevant(item.title, item.snippet, item.tags));

  return {
    status: 'ok',
    items: mapped.slice(0, 30),
    notes: [`${mapped.length} vagas candidatas encontradas via RSS público.`],
  };
}

async function collectRemotive() {
  const url = new URL('https://remotive.com/api/remote-jobs');
  url.searchParams.set('search', DEFAULT_QUERY);
  url.searchParams.set('limit', '100');

  const response = await fetch(url, {
    headers: {
      'user-agent': userAgent(),
      accept: 'application/json,text/plain,*/*',
    },
  });

  if (!response.ok) {
    return {
      status: 'error',
      items: [],
      notes: [`HTTP ${response.status} ao consultar Remotive API.`],
    };
  }

  const payload = await response.json();
  const jobs = Array.isArray(payload.jobs) ? payload.jobs : [];
  const mapped = jobs
    .map((job) => {
      const title = cleanText(job.title || '');
      const company = cleanText(job.company_name || '');
      const href = job.url || 'https://remotive.com/remote-jobs';
      const location = cleanText(job.candidate_required_location || '');
      const salary = cleanText(job.salary || '');
      const description = cleanText(stripHtml(job.description || ''));
      const tags = Array.isArray(job.tags) ? job.tags.map((tag) => cleanText(tag)).filter(Boolean) : [];
      return {
        sourceId: 'remotive',
        sourceLabel: 'Remotive',
        title,
        company,
        href,
        location,
        salary,
        snippet: description,
        publishedAt: cleanText(job.publication_date || ''),
        tags: ['api', 'remotive', job.category, job.job_type, ...tags].filter(Boolean),
      };
    })
    .filter((item) => item.title)
    .filter((item) => looksRelevant(item.title, item.snippet, item.tags));

  return {
    status: 'ok',
    items: mapped.slice(0, 40),
    notes: [`${mapped.length} vagas candidatas encontradas via API pública.`],
  };
}

async function collectHnWhoIsHiring() {
  const monthYear = formatMonthYear(new Date());
  const searchQueries = [
    `Ask HN: Who is hiring? (${monthYear})`,
    'Ask HN: Who is hiring?',
  ];

  let thread = null;
  for (const query of searchQueries) {
    const url = new URL('https://hn.algolia.com/api/v1/search');
    url.searchParams.set('query', query);
    url.searchParams.set('tags', 'ask_hn');
    url.searchParams.set('hitsPerPage', '10');
    const response = await fetch(url, {
      headers: {
        'user-agent': userAgent(),
        accept: 'application/json,text/plain,*/*',
      },
    });
    if (!response.ok) continue;
    const payload = await response.json();
    thread = Array.isArray(payload.hits)
      ? payload.hits.find((hit) => /who is hiring/i.test(hit.title || ''))
      : null;
    if (thread) break;
  }

  if (!thread?.objectID) {
    return {
      status: 'error',
      items: [],
      notes: ['Não foi possível localizar a thread Who is Hiring atual via HN Search.'],
    };
  }

  const threadItem = await fetchHnItem(thread.objectID);
  if (!threadItem) {
    return {
      status: 'error',
      items: [],
      notes: ['A thread Who is Hiring foi localizada, mas o item principal não pôde ser carregado.'],
    };
  }
  const commentIds = Array.isArray(threadItem?.kids) ? threadItem.kids.slice(0, 60) : [];
  const comments = (await Promise.all(commentIds.map((id) => fetchHnItem(id)))).filter(Boolean);

  const mapped = comments
    .map((comment) => {
      const body = cleanText(comment.text || '');
      const title = cleanCommentHeadline(body);
      const company = inferCompanyFromTitle(title, cleanText(comment.by || 'Hacker News'));
      return {
        sourceId: 'hn-whoishiring',
        sourceLabel: 'Hacker News Who is Hiring',
        title,
        company,
        href: `https://news.ycombinator.com/item?id=${thread.objectID}#${comment.id}`,
        location: '',
        salary: '',
        snippet: body,
        publishedAt: cleanText(thread.created_at || comment.created_at || ''),
        tags: ['hn', 'who-is-hiring', 'ask-hn'],
      };
    })
    .filter((item) => item.title.length >= 8)
    .filter((item) => looksRelevant(item.title, item.snippet, item.tags));

    return {
      status: 'ok',
      items: mapped.slice(0, 40),
      notes: [`Thread atual localizada: ${cleanText(thread.title || monthYear)}.`],
      sourceUrl: `https://news.ycombinator.com/item?id=${thread.objectID}`,
    };
  }

async function fetchHnItem(id) {
  try {
    const response = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, {
      headers: {
        'user-agent': userAgent(),
        accept: 'application/json,text/plain,*/*',
      },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function collectYcJobs() {
  const response = await fetch('https://www.ycombinator.com/jobs', {
    headers: {
      'user-agent': userAgent(),
      accept: 'text/html,application/xhtml+xml,*/*',
    },
  });

  if (!response.ok) {
    return {
      status: 'error',
      items: [],
      notes: [`HTTP ${response.status} ao consultar YC Jobs.`],
    };
  }

  const html = decodeEntities(await response.text());
  const jobs = [];
  const pattern = /\{"id":(\d+),"title":"([^"]+)","url":"([^"]+)","applyUrl":"[^"]*","location":"([^"]*)"[\s\S]*?"salaryRange":"([^"]*)"[\s\S]*?"skills":\[(.*?)\][\s\S]*?"companyName":"([^"]+)","companyBatchName":"([^"]*)","companyOneLiner":"([^"]*)"/g;
  for (const match of html.matchAll(pattern)) {
    const skills = [...match[6].matchAll(/"([^"]+)"/g)].map((item) => cleanText(item[1])).filter(Boolean);
    const title = cleanText(match[2]);
    const company = cleanText(match[7]);
    const location = cleanText(match[4]);
    const salary = cleanText(match[5]);
    const oneLiner = cleanText(match[9]);
    jobs.push({
      sourceId: 'yc',
      sourceLabel: 'Y Combinator Jobs',
      title,
      company,
      href: normalizeUrl(match[3], 'https://www.ycombinator.com/jobs'),
      location,
      salary,
      snippet: cleanText([oneLiner, location, skills.join(', ')].filter(Boolean).join(' • ')),
      publishedAt: '',
      tags: ['yc', 'startup', ...skills],
    });
  }

  const mapped = jobs.filter((item) => item.title).filter((item) => looksRelevant(item.title, item.snippet, item.tags));
  return {
    status: 'ok',
    items: mapped.slice(0, 40),
    notes: [`${mapped.length} vagas candidatas encontradas no índice público da YC.`],
  };
}

function formatMonthYear(date) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function cleanCommentHeadline(text) {
  const compact = normalizeWhitespace(String(text || ''));
  if (!compact) return 'Hacker News job post';
  const firstSentence = compact.split(/(?<=[.!?])\s+/)[0] || compact;
  return firstSentence.slice(0, 140);
}

async function interactiveLogin({ useCdp = false, cdpAutostart = false } = {}) {
  const pending = await listUnloggedSources();
  const authenticated = listAuthenticatedSources();

  if (pending.length === 0) {
    console.log('Todas as fontes autenticadas já têm sessão salva.');
    console.log(`Fontes com sessão: ${authenticated.map((source) => source.label).join(', ')}`);
    console.log('Para refazer o login de uma fonte: npm run login <sourceId>');
    console.log(`IDs disponíveis: ${authenticated.map((source) => source.id).join(', ')}`);
    return;
  }

  console.log(`Fontes sem sessão (${pending.length}): ${pending.map((source) => source.label).join(', ')}`);
  if (useCdp && !cdpAutostart) {
    printWindowsChromeCdpInstructions();
  } else if (isWslEnvironment()) {
    printWslBlankWindowHelp();
  }
  console.log('Vou abrir cada uma no navegador. Faça login e pressione ENTER para salvar.\n');

  for (let index = 0; index < pending.length; index += 1) {
    const source = pending[index];
    console.log(`\n─── [${index + 1}/${pending.length}] ${source.label} (${source.id}) ───`);
    await manualLogin(source.id, {
      step: { current: index + 1, total: pending.length },
      useCdp,
      cdpAutostart,
    });
  }

  console.log('\nLogin interativo concluído. Todas as fontes pendentes foram processadas.');
}

async function launchHeadlessChrome({ storageState } = {}) {
  const executablePath = findChromeExecutable();
  const browser = await chromium.launch({
    executablePath,
    headless: true,
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1200 },
    ignoreHTTPSErrors: true,
    storageState,
  });
  return {
    browser,
    context,
    close: async () => browser.close(),
  };
}

async function launchHeadlessChromeFromProfile() {
  const context = await chromium.launchPersistentContext(chromeUserDataDir(), {
    executablePath: findChromeExecutable(),
    headless: true,
    viewport: { width: 1440, height: 1200 },
    ignoreHTTPSErrors: true,
    args: [`--profile-directory=${chromeProfileDirectory()}`],
  });
  try {
    return {
      context,
      close: async () => context.close(),
    };
  } catch (error) {
    await context.close().catch(() => {});
    throw error;
  }
}

function chromeUserDataDir() {
  const envDir = process.env.VAGAS_CHROME_USER_DATA_DIR;
  if (envDir) return path.resolve(envDir);
  if (process.env.LOCALAPPDATA) {
    const defaultDir = path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data');
    if (fsSync.existsSync(defaultDir)) return defaultDir;
  }
  return CHROME_PROFILE_DIR;
}

function chromeProfileDirectory() {
  return process.env.VAGAS_CHROME_PROFILE_DIRECTORY || 'Default';
}

function findChromeExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  ];
  const found = candidates.find((candidate) => candidate && fsSync.existsSync(candidate));
  if (!found) {
    throw new Error('Google Chrome não encontrado. Instale o Chrome no Windows ou ajuste o caminho do executável.');
  }
  return found;
}

function assertWindows() {
  if (process.platform === 'win32') return;
  throw new Error('Este projeto foi simplificado para rodar apenas no Windows.');
}

function buildCandidateFromAnchor(anchor, source, bodyText, currentUrl) {
  const title = cleanText(anchor.text || anchor.aria || anchor.title || source.label);
  const snippet = pickSnippet(bodyText, title);
  return {
    sourceId: source.id,
    sourceLabel: source.label,
    title,
    company: inferCompanyFromTitle(title, source.label),
    href: normalizeUrl(anchor.href, currentUrl),
    location: '',
    salary: '',
    snippet,
    publishedAt: '',
    tags: [source.id],
  };
}

function scoreItem(item) {
  const text = [item.title, item.company, item.snippet, ...(item.tags || [])].join(' ').toLowerCase();
  let score = 0;
  const reasons = [];

  for (const keyword of ['typescript', 'react', 'node', 'next.js', 'next', 'nestjs', 'graphql', 'postgres', 'openai', 'llm', 'ai', 'automation', 'senior', 'staff', 'lead', 'architect', 'full stack', 'fullstack', 'saas', 'product']) {
    if (text.includes(keyword)) {
      score += keyword === 'ai' || keyword === 'openai' || keyword === 'llm' ? 2 : 1;
      reasons.push(`match:${keyword}`);
    }
  }

  if (text.includes('remote')) {
    score += 1;
    reasons.push('remote');
  }
  if (text.includes('recurring') || text.includes('ongoing') || text.includes('retainer')) {
    score += 2;
    reasons.push('recurring');
  }
  if (/[\$€£]\s?\d{2,}/.test(item.salary || '') || /\b\d{2,3}\s?(?:usd|hour|hr|h\/)?/i.test([item.salary, item.snippet].join(' '))) {
    score += 1;
    reasons.push('budget-signal');
  }
  if (text.includes('clear scope') || text.includes('well defined') || text.includes('detailed') || text.includes('architecture')) {
    score += 2;
    reasons.push('clear-scope');
  }
  if (text.includes('easy job') || text.includes('simple task') || text.includes('quick fix')) {
    score -= 3;
    reasons.push('easy-job');
  }
  if (text.includes('junior') || text.includes('intern') || text.includes('internship')) {
    score -= 4;
    reasons.push('junior-or-intern');
  }
  if (text.includes('low budget') || text.includes('cheap') || text.includes('fixed price')) {
    score -= 3;
    reasons.push('low-budget');
  }
  if (text.includes('call before') || text.includes('before explaining') || text.includes('test task')) {
    score -= 2;
    reasons.push('bad-process');
  }

  score = Math.max(0, score);
  let decision = 'Ignore';
  if (score >= 7) decision = 'Apply';
  else if (score >= 4) decision = 'Maybe';

  if (reasons.some((reason) => ['easy-job', 'junior-or-intern', 'low-budget', 'bad-process'].includes(reason)) && decision === 'Apply') {
    decision = 'Maybe';
  }

  return { score, decision, reasons: dedupeList(reasons) };
}

function countDecisions(items) {
  return items.reduce(
    (acc, item) => {
      const key = String(item.decision || 'Ignore').toLowerCase();
      acc[key] = (acc[key] || 0) + 1;
      acc.total += 1;
      return acc;
    },
    { total: 0, apply: 0, maybe: 0, ignore: 0 },
  );
}

function dedupeItems(items) {
  const seen = new Set();
  const output = [];
  for (const item of items) {
    const key = normalizeKey([item.title, item.company, item.href].join(' '));
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(item);
  }
  return output;
}

function looksRelevant(title, snippet = '', tags = []) {
  const text = [title, snippet, ...(tags || [])].join(' ').toLowerCase();
  if (JOB_KEYWORDS.some((keyword) => text.includes(keyword))) return true;
  return !hasNegativeOnly(text) && text.length > 20;
}

function hasNegativeOnly(text) {
  return NEGATIVE_KEYWORDS.some((keyword) => text.includes(keyword));
}

function detectBlock(bodyText, currentUrl, source) {
  const text = [bodyText, currentUrl].join(' ').toLowerCase();
  if (currentUrl.includes('/login') || currentUrl.includes('/checkpoint') || currentUrl.includes('/captcha')) {
    return { blocked: true, reason: `${source.label}: redirecionou para login/verificação.` };
  }
  if (text.includes('captcha') || text.includes('security verification') || text.includes('verify you are human')) {
    return { blocked: true, reason: `${source.label}: challenge/CAPTCHA detectado.` };
  }
  if (source.id === 'linkedin' && (text.includes('sign in') || text.includes('join linkedin'))) {
    return { blocked: true, reason: 'LinkedIn pediu autenticação antes de mostrar os resultados.' };
  }
  return { blocked: false, reason: '' };
}

async function safeBodyText(page) {
  try {
    return await page.evaluate(() => document.body?.innerText || '');
  } catch {
    return '';
  }
}

function matchesJobLink(href, allowedHref) {
  if (!href) return false;
  if (allowedHref instanceof RegExp && allowedHref.test(href)) return true;
  return /\/job|\/jobs|\/position|\/career|\/opening/i.test(href);
}

function normalizeUrl(href, currentUrl) {
  try {
    return new URL(href, currentUrl).toString();
  } catch {
    return href || currentUrl;
  }
}

function normalizeRemoteOkUrl(url) {
  if (!url) return 'https://remoteok.com';
  return url.startsWith('http') ? url : `https://remoteok.com${url.startsWith('/') ? '' : '/'}${url}`;
}

function inferCompanyFromTitle(title, fallback) {
  const parts = title.split(/[—|-]/).map((part) => part.trim()).filter(Boolean);
  if (parts.length > 1 && parts[0].length <= 50) {
    return parts[0];
  }
  if (title.includes(':')) {
    return title.split(':')[0].trim();
  }
  return fallback;
}

function pickSnippet(text, title) {
  if (!text) return '';
  const compact = normalizeWhitespace(stripHtml(text));
  const lower = compact.toLowerCase();
  const idx = lower.indexOf(title.toLowerCase().slice(0, Math.min(title.length, 24)));
  if (idx >= 0) {
    return compact.slice(Math.max(0, idx - 60), Math.min(compact.length, idx + 240));
  }
  return compact.slice(0, 300);
}

function collectNotes(sourceResults) {
  return sourceResults.flatMap((result) => result.notes.map((note) => `${result.source.label}: ${note}`));
}

async function listRuns() {
  const entries = [];
  for (const file of await safeReaddir(RUNS_DIR)) {
    if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(file)) continue;
    const full = path.join(RUNS_DIR, file);
    try {
      const raw = await fs.readFile(full, 'utf8');
      const json = JSON.parse(raw);
      entries.push({
        date: json.date,
        href: `${json.date}.html`,
        label: `${json.date} — relatório do dia`,
        summary: `${json.counts.apply} Apply, ${json.counts.maybe} Maybe, ${json.counts.ignore} Ignore`,
      });
    } catch {
      // ignore malformed runs
    }
  }
  return entries.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

function renderIndex(archive, latestRun) {
  const archiveJson = JSON.stringify(archive, null, 2);
  const sourceBadges = SOURCES.map((source) => {
    const sourceRun = latestRun?.sources?.find((item) => item.id === source.id);
    const href = sourceRun?.href || source.siteUrl || '#';
    return `<li><a href="${escapeAttr(href)}" target="_blank" rel="noreferrer" aria-label="Abrir ${escapeAttr(source.label)}">${escapeHtml(source.label)}</a></li>`;
  }).join('\n');
  const latestSummary = latestRun
    ? `${latestRun.counts.apply} Apply, ${latestRun.counts.maybe} Maybe, ${latestRun.counts.ignore} Ignore`
    : 'Ainda não há relatórios gerados.';
  const latestDate = latestRun?.date || '—';
  return `<!DOCTYPE html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="Índice dos relatórios diários de vagas." />
    <title>Índice — Vagas diárias</title>
    <link rel="stylesheet" href="style.css" />
    <script defer src="app.js"></script>
  </head>
  <body>
    <header class="site-header">
      <div class="container">
        <div class="hero">
          <p class="kicker">Arquivo diário</p>
          <h1>Índice das vagas diárias</h1>
          <p class="muted">
            Página inicial com os relatórios gerados todo dia em HTML.
            Cada arquivo segue o formato <strong>YYYY-MM-DD.html</strong>.
          </p>
          <ul class="badges" aria-label="Fontes públicas com links para as listas de vagas">
            ${sourceBadges}
          </ul>
        </div>
      </div>
    </header>

    <main class="container">
      <section class="section grid two">
        <div class="card">
          <h2 class="section-title">Último relatório</h2>
          <div class="summary-cards">
            <div class="summary-card">
              <span class="label">Data</span>
              <strong>${escapeHtml(latestDate)}</strong>
            </div>
            <div class="summary-card">
              <span class="label">Resumo</span>
              <strong>${escapeHtml(latestSummary)}</strong>
            </div>
          </div>
        </div>
        <div class="card">
          <h2 class="section-title">Como usar</h2>
          <ul class="list">
            <li>Rode <code>npm run login</code> para salvar a sessão do Chrome.</li>
            <li>Rode <code>npm run collect</code> para gerar o relatório.</li>
            <li>Os arquivos ficam salvos localmente nesta pasta.</li>
          </ul>
        </div>
      </section>

      <section class="section">
        <h2 class="section-title">Arquivos diários</h2>
        <div id="daily-archive-list" class="archive"></div>
        <script id="daily-archive-data" type="application/json">${archiveJson}</script>
      </section>
    </main>

    <footer class="footer">
      <div class="container footer-inner">
        <span>Vagas diárias</span>
        <span>Atualizado automaticamente pelo coletor</span>
      </div>
    </footer>
  </body>
</html>
`;
}

function renderDailyReport(run) {
  const topItemsHtml = run.topItems.length
    ? run.topItems.map((item, index) => renderJobCard(item, index + 1)).join('\n')
    : '<div class="card empty-state">Nenhuma oportunidade forte encontrada hoje.</div>';

  const allItemsHtml = run.items.length
    ? run.items.map((item) => renderJobRow(item)).join('\n')
    : '<div class="card empty-state">Nenhuma vaga foi coletada.</div>';

  const sourceHtml = run.sources.map((source) => renderSourceStat(source)).join('\n');
  const notesHtml = run.notes.length
    ? `<ul class="list">${run.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>`
    : '<p class="muted">Nenhuma observação adicional.</p>';
  const blockerHtml = run.blockedSources.length
    ? `<ul class="list">${run.blockedSources.map((source) => `<li><strong>${escapeHtml(source.label)}:</strong> ${escapeHtml(source.note || source.status)}</li>`).join('')}</ul>`
    : '<p class="muted">Nenhum bloqueio relevante detectado.</p>';

  return `<!DOCTYPE html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="Relatório diário de vagas em ${escapeAttr(run.date)}." />
    <title>Vagas diárias — ${escapeHtml(run.date)}</title>
    <link rel="stylesheet" href="style.css" />
    <script defer src="app.js"></script>
  </head>
  <body>
    <header class="site-header">
      <div class="container">
        <div class="hero">
          <p class="kicker">Relatório do dia</p>
          <h1>${escapeHtml(run.date)}</h1>
          <p class="muted">Gerado em ${escapeHtml(run.generatedAt)} — consulta principal: <strong>${escapeHtml(run.query)}</strong></p>
          <div class="summary-cards">
            <div class="summary-card"><span class="label">Apply</span><strong>${run.counts.apply}</strong></div>
            <div class="summary-card"><span class="label">Maybe</span><strong>${run.counts.maybe}</strong></div>
            <div class="summary-card"><span class="label">Ignore</span><strong>${run.counts.ignore}</strong></div>
            <div class="summary-card"><span class="label">Total</span><strong>${run.counts.total}</strong></div>
          </div>
        </div>
      </div>
    </header>

    <main class="container">
      <section class="section">
        <h2 class="section-title">Top oportunidades</h2>
        <div class="grid report-grid">${topItemsHtml}</div>
      </section>

      <section class="section">
        <h2 class="section-title">Fontes consultadas</h2>
        <div class="source-grid">${sourceHtml}</div>
      </section>

      <section class="section grid two">
        <div class="card">
          <h2 class="section-title">Erros e observações</h2>
          ${blockerHtml}
        </div>
        <div class="card">
          <h2 class="section-title">Notas do coletor</h2>
          ${notesHtml}
        </div>
      </section>

      <section class="section">
        <h2 class="section-title">Todas as vagas classificadas</h2>
        <div class="jobs-list">${allItemsHtml}</div>
      </section>
    </main>

    <footer class="footer">
      <div class="container footer-inner">
        <span>Arquivo diário de vagas</span>
        <span>Resumo: ${escapeHtml(`${run.counts.apply} Apply · ${run.counts.maybe} Maybe · ${run.counts.ignore} Ignore`)}</span>
      </div>
    </footer>
  </body>
</html>
`;
}

function renderJobCard(item, rank) {
  return `
  <article class="card job-card rank-${rank}">
    <div class="job-head">
      <div>
        <p class="kicker">#${rank} · ${escapeHtml(item.sourceLabel)}</p>
        <h3>${escapeHtml(item.title)}</h3>
        <p class="muted">${escapeHtml(item.company || item.sourceLabel)}${item.location ? ` · ${escapeHtml(item.location)}` : ''}</p>
      </div>
      <span class="status-pill ${statusClass(item.decision)}">${escapeHtml(item.decision)}</span>
    </div>
    <p class="muted">${escapeHtml(item.snippet || 'Sem trecho adicional')}</p>
    <div class="job-meta">
      <span class="pill">Score: ${item.score}</span>
      ${item.salary ? `<span class="pill">${escapeHtml(item.salary)}</span>` : ''}
      <span class="pill">${escapeHtml(item.sourceLabel)}</span>
    </div>
    <div class="job-actions">
      <a href="${escapeAttr(item.href)}" target="_blank" rel="noreferrer">Abrir vaga</a>
    </div>
    <div class="reason-list">${renderReasons(item.reasons)}</div>
  </article>`;
}

function renderJobRow(item) {
  return `
    <article class="job-row card">
      <div class="job-row-top">
        <div>
          <h3>${escapeHtml(item.title)}</h3>
          <p class="muted">${escapeHtml(item.company || item.sourceLabel)} · ${escapeHtml(item.sourceLabel)}</p>
        </div>
        <span class="status-pill ${statusClass(item.decision)}">${escapeHtml(item.decision)}</span>
      </div>
      <p class="muted">${escapeHtml(item.snippet || 'Sem trecho adicional')}</p>
      <div class="job-meta">
        <span class="pill">Score: ${item.score}</span>
        ${item.salary ? `<span class="pill">${escapeHtml(item.salary)}</span>` : ''}
        ${item.publishedAt ? `<span class="pill">${escapeHtml(item.publishedAt)}</span>` : ''}
      </div>
      <div class="job-actions">
        <a href="${escapeAttr(item.href)}" target="_blank" rel="noreferrer">Abrir fonte</a>
      </div>
    </article>`;
}

function renderSourceStat(source) {
  return `
    <article class="card source-card">
      <div class="job-row-top">
        <div>
          <h3>${escapeHtml(source.label)}</h3>
          <p class="muted">${escapeHtml(source.status)}</p>
        </div>
        <span class="pill">${source.count}</span>
      </div>
      <p class="muted">${escapeHtml(source.note || 'Sem observações')}</p>
    </article>`;
}

function renderReasons(reasons) {
  if (!Array.isArray(reasons) || reasons.length === 0) return '';
  return `<ul class="reason-chips">${reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join('')}</ul>`;
}

function statusClass(decision) {
  const normalized = String(decision || '').toLowerCase();
  if (normalized === 'apply') return 'status-apply';
  if (normalized === 'maybe') return 'status-maybe';
  return 'status-ignore';
}

function normalizeKey(text) {
  return normalizeWhitespace(String(text || '')).toLowerCase().trim();
}

function cleanText(text) {
  return normalizeWhitespace(decodeEntities(stripHtml(String(text || '')))).trim();
}

function stripHtml(text) {
  return String(text || '')
    .replace(/<\/?(script|style)[^>]*>[\s\S]*?<\/(script|style)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
}

function decodeEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-fA-F]+);/g, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)));
}

function normalizeWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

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

function dedupeList(list) {
  return [...new Set(list.filter(Boolean))];
}

function extractTag(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)<\/${tag}>`, 'i'));
  return match ? cleanText(match[1]) : '';
}

function formatDateISO(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const lookup = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${lookup.year}-${lookup.month}-${lookup.day}`;
}

function formatDateTime(date) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TIME_ZONE,
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(date);
}

async function ensureDirs() {
  await fs.mkdir(RUNS_DIR, { recursive: true });
  await fs.mkdir(SESSIONS_DIR, { recursive: true });
}

function sessionPath(sourceId) {
  return path.join(SESSIONS_DIR, `${sourceId}.json`);
}

async function fileExists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function safeReaddir(dir) {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

function waitForEnter() {
  return new Promise((resolve) => {
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.once('data', () => resolve());
  });
}

function userAgent() {
  return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
}

function renderConsoleSummary(run) {
  const lines = [];
  lines.push(`Data: ${run.date}`);
  lines.push(`Resumo: ${run.counts.apply} Apply | ${run.counts.maybe} Maybe | ${run.counts.ignore} Ignore | Total ${run.counts.total}`);
  lines.push(`Arquivos: ${path.join(ROOT, `${run.date}.html`)}`);
  lines.push(`Índice: ${path.join(ROOT, 'index.html')}`);
  if (run.blockedSources.length) {
    lines.push('Bloqueios:');
    for (const source of run.blockedSources) {
      lines.push(`- ${source.label}: ${source.note || source.status}`);
    }
  }
  return lines.join('\n');
}
