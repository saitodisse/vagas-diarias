# AGENTS.md — Vagas diárias

Instruções para agentes de IA que editam, estendem ou operam este projeto em `/home/saito/.hermes/_dados/vagas-diarias`.

## Contexto do projeto

Ferramenta pessoal de coleta diária de vagas/freela. O núcleo é um script Node (`collector.mjs`) que:

1. consulta fontes públicas;
2. deduplica e classifica vagas com score heurístico;
3. grava JSON em `data/runs/`;
4. gera HTML estático (`YYYY-MM-DD.html` + `index.html`).

Interface: HTML/CSS/JS estático, tema **dark** em `style.css`. Sem framework frontend, sem bundler, sem servidor.

## Escopo de edição

### Pode alterar livremente

- `collector.mjs` — lógica de coleta, score, templates HTML
- `style.css` — visual e layout
- `app.js` — comportamento do índice
- `package.json` — scripts e dependências
- `README.md` e este `AGENTS.md`

### Gerado automaticamente — evite editar manualmente

- `index.html`
- `YYYY-MM-DD.html` (ex.: `2026-06-06.html`)
- `data/runs/*.json`

Se o usuário pedir mudança visual ou estrutural nas páginas, altere os templates em `renderIndex()` / `renderDailyReport()` dentro de `collector.mjs` (e `style.css` / `app.js` quando couber). Depois rode `npm run collect` para regenerar.

### Não versionar / não expor

- `node_modules/`

## Convenções de código

### Estilo

- ES modules (`"type": "module"`).
- Node nativo (`fs/promises`, `path`, `process`) — sem frameworks extras.
- Funções pequenas e nomes descritivos em inglês no código; textos de UI e logs em português.
- Escape obrigatório em HTML gerado: `escapeHtml()` / `escapeAttr()` já existem — reutilize.

### Caminhos

`ROOT` é calculado em `collector.mjs` a partir do caminho do próprio arquivo:

```js
const ROOT = path.dirname(fileURLToPath(import.meta.url));
```

O projeto normalmente vive em `/home/saito/.hermes/_dados/vagas-diarias`, mas o coletor não deve depender de string absoluta hardcoded para `ROOT`.

### Constantes centrais

| Constante       | Valor atual                              | Uso                          |
| --------------- | ---------------------------------------- | ---------------------------- |
| `DEFAULT_QUERY` | `typescript react node ai senior remote` | Busca em todas as fontes     |
| `REPORT_LIMIT`  | `5`                                      | Top oportunidades no HTML    |
| `TIME_ZONE`     | `America/Sao_Paulo`                      | Data do arquivo e timestamps |

Alterações nessas constantes devem ser refletidas no README quando relevantes.

## Arquitetura

```
collector.mjs
├── SOURCES[]           # definição de fontes
├── collectRun()        # orquestração
├── collectRemoteOk()   # API pública
├── collectWwr()        # RSS público
├── collectRemotive()   # API pública
├── collectHnWhoIsHiring() # API pública
├── collectYcJobs()     # HTML público
├── collectJobspresso() # RSS público
├── scoreItem()         # classificação
├── renderIndex()       # template index.html
└── renderDailyReport() # template YYYY-MM-DD.html

app.js                  # monta lista de arquivos no índice (client-side)
style.css               # tema dark compartilhado
```

### Tipos de fonte

1. **`public-api`** / **`public-rss`** / **`public-html`** — `fetch` direto, sem sessão.
2. Mantenha os coletores simples e focados no HTML/JSON/RSS público disponível.

## Classificação (score)

Lógica em `scoreItem()`. Ao modificar:

- mantenha coerência entre `JOB_KEYWORDS`, `NEGATIVE_KEYWORDS` e os matches dentro de `scoreItem()`;
- preserve os thresholds: Apply ≥ 7, Maybe ≥ 4;
- preserve o rebaixamento Apply → Maybe quando há `easy-job`, `junior-or-intern`, `low-budget`, `bad-process`;
- documente mudanças de regra no README se forem significativas.

## HTML e CSS

### Princípios de UI

- Tema **dark** (`color-scheme: dark` em `:root`).
- Variáveis CSS em `:root` — prefira ajustar tokens (`--bg`, `--panel`, `--text`, etc.) em vez de cores soltas.
- `.summary-cards` usa **coluna única** (`flex-direction: column`) — não reverter para grid multi-coluna sem pedido.
- HTML gerado referencia `style.css` e `app.js` com caminhos relativos na raiz do projeto.

### Classes principais

| Classe                                        | Uso                           |
| --------------------------------------------- | ----------------------------- |
| `.hero`                                       | Cabeçalho do relatório/índice |
| `.summary-cards` / `.summary-card`            | Métricas resumidas            |
| `.job-card`                                   | Top oportunidades             |
| `.job-row`                                    | Lista completa                |
| `.status-pill` + `.status-apply/maybe/ignore` | Decisão                       |
| `.reason-chips`                               | Motivos do score              |
| `.archive-item`                               | Links no índice               |

Evite inline styles nos templates, exceto casos já existentes e mínimos.

## Comandos para validar mudanças

Sempre que alterar coleta, score ou templates:

```bash
cd /home/saito/.hermes/_dados/vagas-diarias
npm run smoke    # validação rápida
npm run collect  # geração completa (se apropriado)
```

Confirme que foram criados/atualizados:

- `data/runs/YYYY-MM-DD.json`
- `YYYY-MM-DD.html`
- `index.html`

Para mudanças só de CSS/JS estático, basta recarregar `index.html` no navegador.

## O que não fazer

- Não mover o projeto para `_git/` sem pedido — vive em `_dados/` por convenção do usuário.
- Não adicionar dependências pesadas (React, Next, banco de dados) — o projeto é deliberadamente simples.
- Não editar HTML diário gerado para “corrigir” layout — corrija o gerador.
- Não criar commits ou PRs a menos que o usuário peça explicitamente.
- Não trocar o tema para light sem pedido explícito.

## Checklist antes de concluir uma tarefa

1. Mudança no lugar certo (gerador vs arquivo gerado)?
2. Textos de UI em português?
3. Escape HTML nos templates novos?
4. `npm run smoke` ou `collect` executado quando mexeu em `collector.mjs`?
5. README/AGENTS atualizados se mudou comportamento, fontes ou comandos?
6. Caminhos absolutos confirmados na resposta ao usuário?

## Relação com `_dados/AGENTS.md`

O AGENTS.md pai em `/home/saito/.hermes/_dados/AGENTS.md` define convenções gerais da pasta `_dados`. Este arquivo é específico do subprojeto **vagas-diarias** e prevalece sobre o pai em caso de conflito local.

## Perguntas frequentes para agentes

**O usuário pediu mudança visual.**  
→ Edite `style.css`. Se envolver estrutura HTML, edite `renderIndex()` / `renderDailyReport()` e regenere.

**O usuário pediu nova fonte.**  
→ Adicione em `SOURCES`, implemente coletor, atualize badges no índice, documente no README.

**O usuário pediu mudar critérios de vaga.**  
→ `JOB_KEYWORDS`, `NEGATIVE_KEYWORDS`, `scoreItem()`, possivelmente URLs de busca em `SOURCES`.

**O usuário abriu um HTML antigo e não vê mudanças de CSS.**  
→ Os HTMLs linkam `style.css` compartilhado; não é preciso regenerar só por CSS. Sugira hard refresh.
