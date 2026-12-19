# Tarefas

Legenda: ✅ feito e testado aqui · 🧪 feito, mas não testado neste ambiente (Linux, sem macOS/Windows,
sem chaves) · ⏳ pendente · ⛔ bloqueado

## 1. Esqueleto
- ✅ Servidor FastAPI + SQLite com migrações + FTS5 (`uv`, Python 3.13)
- ✅ App Tauri 2 + React + TS + Vite; compila e abre no Linux (testado com tela virtual)
- ✅ O app inicia, monitora e reinicia o servidor; token aleatório; o servidor morre junto com o app
  (testado com `kill -9`)
- ✅ CI no GitHub Actions (servidor, app, Rust, build macOS e Windows). 🧪 Os jobs de macOS e
  Windows não rodaram (precisam do GitHub).

## 2. Captura de áudio
- ✅ Interface única no Rust, reamostragem para 16 kHz mono, protocolo do helper e envio ao servidor
  (testes unitários)
- 🧪 macOS: helper Swift (ScreenCaptureKit + AVAudioEngine). Não compilado aqui (sem Swift/macOS)
- 🧪 Windows: WASAPI loopback + microfone via cpal. Não compilado aqui
- ✅ Indicador visível (overlay + bandeja), pausar, parar, aviso de "sem áudio" quando a captura falha

## 3. Transcrição
- ✅ Cliente Deepgram nova-3 em streaming (parâmetros e leitura das mensagens testados).
  🧪 Sem chave aqui, a conexão real não foi feita
- ✅ Limpeza da transcrição (repetição, fragmentos, mistura de alfabetos/línguas) sem perder
  `Trigger.new` / `Account.Name`
- 🧪 Whisper local (código pronto, sem `faster-whisper` instalado aqui)
- ⛔ Motor de fala da Apple (precisa de macOS 26)

## 4. Pergunta + resposta (prompts originais do autor)
- ✅ Prompts originais via `originais.json`; prompt de sistema e turno do usuário idênticos aos
  originais (testado)
- ✅ Regex originais de conversa fiada e perguntas, tempos originais de fim de turno, pergunta
  composta, confirmação por IA só para frases com sinal de pergunta que a regex não pegou
- ✅ Contexto em blocos (`<perfil>` `<memorias>` `<antes>` `<transcricao_recente>` `<pergunta>`),
  limites por modo, dados tratados como dados
- ✅ Streaming da seção ANSWER; KEY POINTS e NEEDS YOUR INPUT viram campos; `[OFF_TOPIC]` tratado;
  aproveita texto livre
- ✅ Retentativas, timeout e fallback
- 🧪 Qualidade real das respostas: não medida (sem chave da Anthropic aqui). Primeiro passo:
  `evals/run.py gerar`

## 5. Perfil, modos, tradução, resumo
- ✅ "Meu contexto" com contador, limites e aviso de regras de estilo; modelo de seções
- ✅ Modos entrevista (geral, comportamental, técnica, system design, recrutador) e reunião
  (daily, refinamento, arquitetura, cliente)
- ✅ Tradução opcional da transcrição e da resposta; pergunta direta pelo overlay
- ✅ Resumo final (decisões, próximos passos, perguntas) e salvar no segundo cérebro

## 6. Segundo cérebro e assistente
- ✅ Memórias locais, busca BM25 + embeddings opcionais por RRF, correspondência forte no ao vivo
- ✅ Assistente pelo atalho ⌘⇧Espaço / Ctrl+Shift+Espaço, Markdown renderizado com segurança,
  cita a reunião de origem
- ✅ 👍/👎 guardados e usados como exemplos
- 🧪 Embeddings: `fastembed` não está instalado por padrão (`uv sync --extra embeddings`)

## Prompts extras do material
- ✅ Painel ao vivo (prompt original), aba "Painel" no overlay
- ✅ Chat da reunião com citação [mm:ss] (prompt original), no overlay e no Histórico
- ✅ Audiência jurídica (prompt original) com documentos do caso
- ✅ Feedback pós-entrevista (orquestração original, prompts próprios: os originais não vieram)
- ✅ Regras de "fale sobre você" e "empresa" acrescentadas ao prompt de entrevista

## 7. Avaliação
- ✅ Persona fictícia, 11 casos públicos, checagens automáticas, juiz, comparação às cegas com A×A,
  WER
- ⏳ Rodar com chaves e ajustar o estilo pela comparação às cegas

## 8. Empacotamento
- 🧪 Configuração de bundle (servidor como recurso, sidecar do helper no macOS, permissões no
  Info.plist)
- ⏳ Assinatura e notarização no macOS (precisa da conta de desenvolvedor Apple)
- ⏳ Atualização automática (tauri-plugin-updater): decidir onde publicar as versões e gerar a
  chave com `npx tauri signer generate`
- ⏳ Embutir o `uv` (ou um executável do servidor) para não exigir instalação separada
