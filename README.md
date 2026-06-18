# Hermes Home

Este é o repositório pessoal de Júlio Saito para manter o estado durável do Hermes nesta máquina.

São versionados aqui:

- `SOUL.md` para persona e tom
- `config.yaml` para configurações do agente e de runtime
- `channel_directory.json` para mapeamentos ativos de canais
- `cron/jobs.json` para tarefas agendadas
- `memories/` para memória de longo prazo curada
- `skills/` para skills personalizadas reutilizáveis
- `sessions/sessions.json` e `sessions/saved/` para histórico selecionado de conversas

São ignorados de propósito:

- segredos e credenciais, como `auth.json` e `.env`
- estado vivo de runtime, como bancos SQLite, arquivos WAL e arquivos PID/lock
- caches, logs, mídia gerada e pastas de dependências
- o checkout upstream aninhado em `hermes-agent/`

O objetivo é versionar as partes do Hermes que valem a pena manter e restaurar, sem commitar estado vivo da máquina.
