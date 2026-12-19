# Decisões e suposições

Registro das escolhas feitas sem pedir aprovação, com o motivo. Mude à vontade.

## Prompts do copiloto
- O copiloto usa os **prompts originais do autor** (material_tecnico/prompts), sem reescrita.
  `scripts/dump_prompts.js` executa os módulos originais num sandbox e grava os textos e regex em
  `server/src/meetpilot_server/prompts/originais.json`. Para atualizar os prompts, edite os módulos
  originais e rode o script de novo.
- Os testes garantem que o prompt de sistema da entrevista e o turno do usuário saem **idênticos** ao
  que `buildTechnicalInterviewSystemPrompt` e `buildCopilotPrompt` geram.
- O que vem dos originais: os prompts de entrevista e de reunião, o contexto de engenharia, os 15
  templates de modo, os blocos `[USER BACKGROUND]`, `[RECENT TRANSCRIPT]`, `[RESPONDING TO]` e
  `[USER QUESTION]`, a regra de escopo `[OFF_TOPIC]`, o formato ANSWER / KEY POINTS / NEEDS YOUR
  INPUT, as regex de conversa fiada e de extração de perguntas, os sinais de pergunta e os tempos de
  fim de turno (0,6 s, 1,5 s, 6 s; frase cortada 5 s / 15 s).
- Adaptações necessárias:
  - Saída: os prompts pedem seções de texto, então a ferramenta JSON da especificação foi
    substituída por um leitor das seções. Os campos `resposta`, `pontos_chave` e `falta_info`
    continuam iguais para o app.
  - O bloco de voz da entrevista (VOICE_RULES) é o "arquivo de estilo" editável. Se o usuário não
    mexer, o prompt fica idêntico ao original. Nas reuniões vale o prompt de reunião original inteiro.
  - O classificador de perguntas na nuvem do app original não está no material. Por isso, uma frase
    com sinal de pergunta que a regex local não pegou vai para o modelo rápido confirmar. Em
    `live/extensoes.py` há poucos padrões em português a mais ("Fala de você.", "Me conta…",
    "consegue me ouvir bem?"), separados dos originais.
  - O bloco `[APPROVED ANSWERS]` (respostas com 👍) é acréscimo do MeetPilot, pedido pela
    especificação.
  - O teto de tokens é maior que os 480 e 360 originais, porque o raciocínio adaptativo dos modelos
    atuais conta no mesmo teto. A temperatura de 0,3 não é enviada: a documentação não garante
    compatibilidade com o raciocínio adaptativo.
- **Painel ao vivo** (`[SAY]` `[SAID]` `[CHECK]` `[ACTIONS]` `[GLOSSARY]`): prompt original. Roda
  no modelo rápido nas reuniões e audiências (não na entrevista), no máximo a cada 15 s e depois de 2
  falas novas, reescrevendo o painel anterior. A política da linha `[SAY]` segue a original: daily e
  review só respondem quando perguntados; refinamento fala só da área da pessoa; arquitetura e
  engenharia sugerem.
- **Chat da reunião** com citação `[mm:ss]`: prompt original, histórico de 6 mensagens de até 1.200
  caracteres. Funciona durante a reunião (overlay, aba "Esta reunião") e depois (Histórico). O tempo
  de cada fala passou a ser contado desde o início da reunião, para as citações baterem nos dois
  canais.
- **Audiência jurídica**: prompt original. Os "documentos do caso" colados ao iniciar entram como
  `[CASE DOCUMENTS — primary source; reference and quote them]` e devem ser citados. Nos outros
  modos, os documentos da reunião entram junto do perfil, em `[USER BACKGROUND]`.
- **Feedback pós-entrevista**: os prompts do original são montados no servidor dele e não vieram no
  material. O MeetPilot segue a orquestração original: esboço; depois, em paralelo, visão geral
  (obrigatória), competências e comunicação (opcionais) e perguntas em lotes de 2, sem que um lote
  com falha derrube os outros. Os prompts são próprios (`feedback.py`). O candidato é o canal "Você".
  As medidas de fala são simples (palavras por minuto e parcela da fala), porque o MeetPilot não tem
  os tempos por palavra.
- Os prompts de resumo e de análise de tela do original também ficam no servidor dele, então o
  resumo final usa um prompt próprio.
- **Regras da especificação acrescentadas** (`prompts/acrescimos.py`), no fim do prompt de
  entrevista: o roteiro de "fale sobre você" (seguindo a seção "minha apresentação" do perfil,
  quando existir) e "o que sabe sobre a empresa" (nunca "não pesquisei").

## Modelos
- Respostas: `claude-sonnet-5-5`, com fallback para `claude-haiku-5-5`. Tarefas rápidas:
  `claude-haiku-5-5`. Conferido na documentação da Anthropic em dez/2026.
- `effort: low` em todas as chamadas, para a resposta começar a aparecer em 1 a 3 s. O Sonnet 5.5
  não permite desligar o raciocínio (adaptativo), então o teto de tokens tem folga para ele.
- Saída estruturada pela ferramenta `responder` com `tool_choice: auto`, e não forçada: a
  documentação não garante que a escolha forçada de ferramenta funcione junto com o raciocínio
  adaptativo. Se o modelo responder em texto livre, o texto é aproveitado como resposta. O campo
  `resposta` aparece na tela enquanto o JSON chega (leitor de JSON parcial).
- Retentativas: 2 no modelo principal, depois o fallback. No streaming, só há nova tentativa se
  nenhum texto foi mostrado ainda, para nunca repetir o que o usuário já está lendo. O timeout do
  primeiro token é de 8 s.

## Transcrição
- Deepgram `nova-3`, `language=multi` (pt/en automático), `interim_results`, `endpointing=300`,
  `utterance_end_ms=1000`, `smart_format`, `vad_events`. Uma conexão por falante ("Eles" e "Você"),
  em vez de multicanal, para simplificar os rótulos.
- Alternativa local: Whisper (`faster-whisper`), com corte por pausas. Não é streaming de verdade.
- O motor de fala da Apple (macOS 26+) **não foi implementado**: precisa de macOS 26 para
  desenvolver e testar. O lugar dele é o helper Swift, emitindo texto em vez de PCM.

## Detecção de pergunta
- Tempos do original: pausa de 0,6 s depois de uma frase com "?", 1,5 s sem "?", teto de 6 s; frase
  cortada ("…") espera 5 s, com teto de 15 s.
- Fala do próprio usuário ("Você") fecha o turno pendente: ele já começou a responder.
- O que a regex local pega é emitido direto, como no original. A confirmação pelo modelo rápido só
  acontece para frases com sinal de pergunta (4 ou mais palavras) que a regex não pegou. Se a
  confirmação falhar, a fala é aceita quando termina com "?".

## Arquitetura
- O áudio vai do Rust direto ao servidor (`/ws/audio/{reunião}`). Os eventos vão para a interface
  pelo `/ws/live`. Assim o áudio não passa pelo JavaScript.
- No Windows, a captura usa WASAPI pelo `cpal`: um fluxo de entrada aberto no dispositivo de saída
  vira loopback. Não precisa de código COM próprio.
- O perfil fica em `~/Documents/Sottova/perfil.md`, um arquivo local editável. O servidor é
  local, então "salvo só no computador" vale.
- Token aleatório por execução e CORS restrito às origens do Tauri: impede que uma página aberta no
  navegador use a API local.
- O servidor vigia o PID do app e se desliga se ele morrer. Isso foi necessário porque o `uv run`
  não repassa um `kill -9` ao processo Python, e o problema apareceu no teste.
- Segundo cérebro: BM25 (FTS5) mais embeddings locais opcionais (`fastembed`, modelo multilíngue
  MiniLM), combinados por RRF (k=60). No ao vivo, uma memória só entra se cobrir 60% ou mais dos
  termos da pergunta ou tiver cosseno de 0,62 ou mais.

## Empacotamento
- O servidor vai embutido no app como executável único (PyInstaller, sidecar `meetpilot-server`).
  O app usa esse executável; só em desenvolvimento, sem ele, cai para `uv run`.
- O CI publica o `.dmg` de cada build na branch `builds` (sobrescrita a cada vez), para dar para
  baixar por git quando o download de artefatos não estiver disponível.

## Compartilhamento de tela
- A Apple confirmou que não há API pública para impedir a captura de uma janela, e no macOS 15.4 ou
  mais novo o ScreenCaptureKit ignora `sharingType = .none`. Então, no Mac, o Sottova não promete
  invisibilidade: protege as duas janelas (vale para capturas antigas e para o modo "com filtragem
  de janelas" do Zoom), sai do Dock durante a reunião, não escreve nada na barra de menus, tem o
  atalho ⌃⌘H para esconder o overlay e orienta a compartilhar uma janela, não a tela inteira.
- O updater do Tauri não foi configurado: precisa de uma chave de assinatura e de um lugar para
  publicar as versões, e essa decisão é do usuário (veja `TASKS.md`).

## Design
- Componentes do **shadcn/ui** (repositório oficial `shadcn-ui/ui`, registro `new-york-v4`, copiados
  para `app/src/components/ui`) com Tailwind CSS v4. O site do registro estava bloqueado na rede
  usada para construir, então os componentes vieram direto do repositório no GitHub.
- Identidade própria do Sottova (de *sottovoce*): azul-tinta `#1B2233`, papel frio `#F6F7F9`, névoa
  `#E3E6EC`, ameixa `#7A4E8C` como único destaque e carmim `#C8324A` só no indicador de captura.
  A fala sugerida é o único elemento com voz própria: Source Serif 4, grande, com uma linha de deixa
  à esquerda, como um roteiro. O resto usa Hanken Grotesk, pequeno e quieto. As fontes vão
  embutidas (pacotes @fontsource), sem depender de internet.
- Tema claro e escuro seguem o sistema.
