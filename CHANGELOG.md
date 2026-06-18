# Changelog

Todas as mudanças notáveis deste projeto serão documentadas neste arquivo.

## 1.0.1 - 2026-06-17

### Alterado

- Versão do coletor diário atualizada para `1.0.1` para marcar o estado publicado no repositório Hermes Home.

## 2026-06-06

### Refatorado

- O projeto foi simplificado para rodar apenas no Windows.
- Removidos os scripts e a documentação de WSL/CDP/bridge.
- `collector.mjs` passou a abrir o Chrome real do Windows diretamente para login manual e coleta.
- `package.json` ficou com apenas os comandos essenciais: `collect`, `login` e `smoke`.

### Adicionado

- `README.md` completo em pt-BR com instalação, uso, fontes, score, estrutura, troubleshooting e fluxo WSL/Windows.
- `AGENTS.md` completo em pt-BR com convenções para agentes, escopo de edição, validação e cuidados com sessões.
- Comandos de login auxiliares:
  - `npm run login:win` para abrir Chrome nativo do Windows via Node.js do Windows a partir do WSL.
  - `npm run login:cdp` para fluxo CDP legado.
  - `npm run login:check` para diagnóstico do ambiente de login.
- Script `scripts/login-on-windows-host.sh` para executar o login com Playwright/Chromium nativo do Windows.
- Pacote isolado `scripts/windows-login-bridge/package.json` para dependências do fluxo Windows, quando necessário.

### Alterado

- `login:win` agora inicia Chrome real do Windows com CDP e conecta o Playwright a esse browser, evitando o `chromium.launch()` com perfil `playwright_chromiumdev_profile-*`.
- Perfil CDP movido para `%LOCALAPPDATA%\VagasDiarias\chrome-cdp` no Windows, evitando caminho UNC do WSL como diretório de usuário do Chrome.
- `login:win` passou a usar o perfil padrão real do Chrome (`%LOCALAPPDATA%\Google\Chrome\User Data`, `Default`) para preservar cookies e reduzir detecção de automação em logins Google.
- Validado que Chrome 136+ bloqueia CDP no diretório padrão do perfil; documentação e erro do coletor agora explicam essa limitação.
- `npm run login` agora percorre interativamente, uma por vez, as fontes autenticadas sem sessão salva.
- `npm run login <sourceId>` continua disponível para refazer uma fonte específica.
- `collector.mjs` passou a calcular `ROOT` a partir do caminho do próprio arquivo, evitando caminho absoluto hardcoded.
- O login interativo agora:
  - mostra progresso por fonte;
  - salva `storageState` em `data/sessions/<sourceId>.json`;
  - traz a página para frente;
  - inclui orientação específica quando está rodando em WSL.
- `login:win` foi ajustado para:
  - procurar Node.js do Windows em instalações comuns, incluindo `C:\nvm4w\nodejs`;
  - validar/instalar o Chromium do Playwright no cache do Windows;
  - abrir Chrome nativo do Windows;
  - manter o Enter de confirmação no terminal do WSL.
- `login:check` passou a reportar WSL, plataforma, display, hosts CDP candidatos e Node.js do Windows encontrado.
- Tema visual alterado para dark em `style.css`.
- `.summary-cards` passou a usar coluna única em vez de grid multi-coluna.

### Documentado

- Fallback para login Google bloqueado: abrir Chrome real com CDP no PowerShell do Windows e rodar `VAGAS_LOGIN_CDP=127.0.0.1:9222 node collector.mjs login --cdp <sourceId>`.
- Diferença entre `npm run login`, `npm run login:win` e `npm run login:cdp`.
- Uso de `npm run login:win -- <sourceId>` para login de uma fonte específica via Chrome nativo do Windows.
- Limitação do CDP em setups WSL com `networkingMode=mirrored`.
- Cuidados para não versionar ou expor `data/sessions/*.json`.

### Validado

- `login:win` foi testado com LinkedIn até abrir o Chrome nativo do Windows e aguardar Enter no terminal WSL.
- `smoke` foi executado com Node.js do Windows e gerou relatório/índice atualizados.
