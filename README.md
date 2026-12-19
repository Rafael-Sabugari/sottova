# Sottova (código: MeetPilot)

Copiloto de reuniões, entrevistas e audiências que roda no seu computador. Ele ouve o áudio da
chamada e mostra, só para você, num overlay flutuante: a transcrição, a pergunta detectada e uma
resposta pronta para falar. Nas reuniões, também mostra um painel ao vivo (o que dizer, ações,
glossário, correções). Você pode perguntar sobre a reunião (com citação do minuto) e, depois de uma
entrevista, gerar um feedback.

- **Nenhum bot entra na reunião.** O MeetPilot ouve o áudio do seu computador (o que os outros falam)
  e o seu microfone. Não usa link, convite nem API do Zoom, Meet ou Teams.
- **A captura só começa quando você clica em "Iniciar e ouvir"**, com indicador visível e botões de
  pausar e parar.
- **O áudio bruto não é guardado** (a não ser que você ative isso).
- **Ele não inventa fatos sobre você.** O que não está em "Meu contexto" não é afirmado.

## Como funciona

```
 App desktop (Tauri 2: Rust + React)                    Servidor local (Python, 127.0.0.1)
 ┌──────────────────────────────┐   áudio PCM 16 kHz    ┌──────────────────────────────────────┐
 │ captura nativa               │ ───────────────────▶  │ /ws/audio  → Deepgram nova-3 (stream) │
 │  macOS: ScreenCaptureKit +   │   (Eles / Você)       │ limpeza → conversa fiada → fim de     │
 │         AVAudioEngine        │                       │ turno → pergunta composta → (Haiku    │
 │  Windows: WASAPI loopback    │                       │ confirma se houver dúvida)            │
 │ janela principal + overlay   │ ◀───────────────────  │ resposta em streaming (Sonnet)        │
 │ atalho ⌘⇧Espaço (assistente) │   /ws/live (eventos)  │ resumo contínuo, tradução, resumo     │
 │ supervisiona o servidor      │                       │ final, segundo cérebro (SQLite+FTS5)  │
 └──────────────────────────────┘                       └──────────────────────────────────────┘
```

| Pasta | O que tem |
|---|---|
| `server/` | FastAPI, SQLite com migrações, pipeline ao vivo, provedores (`LLMProvider`, `STTProvider`, `Translator`), prompts |
| `server/src/meetpilot_server/prompts/originais.json` | Os prompts e regex originais do copiloto, gerados por `scripts/dump_prompts.js` a partir dos módulos de `material_tecnico/prompts` |
| `scripts/dump_prompts.js` | Regenera `originais.json`: `node scripts/dump_prompts.js <pasta prompts> server/src/meetpilot_server/prompts/originais.json` |
| `app/` | Tauri 2 + React + TypeScript + Vite, com [shadcn/ui](https://github.com/shadcn-ui/ui) + Tailwind v4 (componentes em `app/src/components/ui`, tema em `app/src/styles/globals.css`) |
| `app/src-tauri/` | Rust: supervisor do servidor, captura, overlay protegido, atalho global, bandeja |
| `app/native/macos/` | Helper de áudio em Swift |
| `evals/` | Avaliação das respostas: persona fictícia, checagens automáticas, juiz, comparação às cegas, WER |
| `docs/` | `DECISOES.md` (suposições e escolhas), `INSTALACAO.md` |

## Rodar em desenvolvimento

Pré-requisitos para desenvolver: [uv](https://docs.astral.sh/uv/), Node 22+, Rust estável e, no
macOS, Xcode (para o helper Swift). O app instalado não precisa de nada disso: o servidor vai
embutido (PyInstaller, `server/build_sidecar.sh`).

```bash
# 1. chaves (fora do repositório)
mkdir -p ~/Documents/Sottova
cp chaves.env.exemplo ~/Documents/Sottova/chaves.env   # e preencha

# 2. servidor
cd server && uv sync && cd ..

# 3. macOS: helper de áudio
./app/native/macos/build.sh

# 4. app (inicia o servidor sozinho)
cd app && npm install && npx tauri dev
```

Sem `DEEPGRAM_API_KEY`, o app abre em **modo demonstração**: o overlay mostra uma caixa para você
digitar o que o outro lado disse, e o resto do fluxo (detecção, resposta, resumo) funciona igual.

Só o servidor, para testar pela API:

```bash
cd server && MEETPILOT_TOKEN=teste uv run meetpilot-server   # http://127.0.0.1:8765
```

## Testes

```bash
cd server && uv run ruff check src tests ../evals && uv run mypy src && uv run pytest && uv run pytest ../evals/tests
cd app && npm run lint && npm run typecheck && npm test
cd app/src-tauri && cargo clippy --all-targets -- -D warnings && cargo test
```

## Avaliar e ajustar as respostas

O bloco de voz da entrevista pode ser editado na tela Configuração (fica em
`~/Documents/Sottova/estilo.txt`). Antes de trocar o estilo ou um prompt, gere as respostas das duas versões e compare às cegas.
O script também compara a versão atual com ela mesma, para medir o ruído do juiz, e só recomenda a
troca quando a nova ganha acima desse ruído. Detalhes em `evals/run.py`.

```bash
uv run --project server python evals/run.py gerar --nome atual
uv run --project server python evals/run.py gerar --nome novo --estilo meu_estilo.txt
uv run --project server python evals/run.py comparar --a atual --b novo
```

Casos e perfil reais vão em `evals/private/` (ignorada pelo git).

## Privacidade e limites

- As chaves ficam em `chaves.env`, lido só pelo servidor local. Não vão para o código, o bundle, os
  logs nem o git.
- O servidor escuta só em `127.0.0.1` e exige um token aleatório gerado a cada execução.
- Transcrições, respostas, perfil e memórias ficam em `~/Documents/Sottova/`. O texto da conversa e
  do seu perfil vai para a Anthropic (respostas) e o áudio para a Deepgram (transcrição) enquanto a
  reunião está ativa.
- **Compartilhamento de tela.** As janelas pedem ao sistema para ficar fora de capturas. No Windows
  isso esconde o Sottova no Zoom, Teams, Meet e OBS. No macOS 15.4 ou mais novo, a Apple não oferece
  um jeito garantido: o Zoom, o Teams e o Chrome podem mostrar o overlay quando você compartilha a
  **tela inteira**. O que funciona sempre é compartilhar **uma janela**. Durante a reunião o Sottova
  também sai do Dock, não escreve nada na barra de menus, e ⌃⌘H esconde ou mostra o overlay.
