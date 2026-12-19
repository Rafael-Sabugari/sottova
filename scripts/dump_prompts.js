// Carrega os módulos de prompt do material num sandbox (vm, sem process/fs) e
// exporta textos e regex para JSON. Uso: node dump_prompts.js <pasta prompts> <saida.json>
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const [root, out] = process.argv.slice(2);

const cache = {};
function load(rel, extraExports = "") {
  const file = path.join(root, rel + ".js");
  if (cache[file]) return cache[file];
  const mod = { exports: {} };
  cache[file] = mod.exports;
  const src = fs.readFileSync(file, "utf8") + "\n" + extraExports;
  const req = (name) => {
    const map = {
      "./copilot-prompt-format": "copilot/copilot-prompt-format",
      "./copilot-prompt-engineering": "copilot/copilot-prompt-engineering",
      "./copilot-prompt-interview": "copilot/copilot-prompt-interview",
      "./copilot-prompt-meeting": "copilot/copilot-prompt-meeting",
      "../questions/question-local-extract": "questions/question-local-extract",
      "./question-small-talk": "questions/question-small-talk",
      "./question-local-extract": "questions/question-local-extract",
    };
    if (map[name]) return load(map[name]);
    if (name === "../meetings/meeting-language") return { languageNameFor: (l) => (l ? "{LANGUAGE}" : null) };
    throw new Error("módulo não permitido: " + name);
  };
  vm.runInNewContext(src, { exports: mod.exports, require: req, module: mod }, { filename: file });
  return mod.exports;
}

const re = (r) => ({ source: r.source, flags: r.flags });
const st = load("questions/question-small-talk", "exports.__p={GREETING_WITH_NAME,NAME_TAIL,SMALL_TALK,INTERJECTION};");
const lx = load("questions/question-local-extract",
  "exports.__p={LOCAL_DIRECTED_PATTERNS,LOCAL_NEGATIVE_PATTERNS,ABBREVIATION_END};");
const iv = load("copilot/copilot-prompt-interview",
  "exports.__p={ROLE_AND_INPUTS,VOICE_RULES,STRUCTURE_RULES,TECHNICAL_RULES,EXPERIENCE_RULES,GROUNDING_RULES,INTERVIEW_COMPOUND_RULES};");
const mt = load("copilot/copilot-prompt-meeting",
  "exports.__p={MEETING_INTRO,MEETING_HARD_RULES,MEETING_FORMAT,MEETING_CONTENT_RULES,COMPOUND_QUESTION_RULES};");
const fmt = load("copilot/copilot-prompt-format");
const eng = load("copilot/copilot-prompt-engineering", "exports.__p={ENGINEERING_MEETING_CONTEXT};");
const cp = load("copilot/copilot-prompt",
  "exports.__p={PINNED_NOTES_HEADER,RESPONDING_TO_HEADERS,RESPONDING_TO_GUIDANCE,INTERVIEW_GUIDANCE,ENGINEERING_GUIDANCE};exports.__mlr=meetingLanguageRule;");
const modes = load("mode-template-prompts", "exports.__keys=Object.keys(MODE_TEMPLATE_PROMPTS);");


const L = "{LANGUAGE_DIRECTIVE}";
const data = {
  _origem: "Gerado de material_tecnico/prompts (prompts do autor) por scripts/dump_prompts.js. Não editar à mão.",
  interview: { ...iv.__p, compose_order: "ROLE_AND_INPUTS,VOICE_RULES,STRUCTURE_RULES+lang,INTERVIEW_COMPOUND_RULES,FORMAT,TECHNICAL_RULES,EXPERIENCE_RULES,GROUNDING_RULES",
    system_prompt: iv.buildTechnicalInterviewSystemPrompt(L),
    question_guidance: iv.INTERVIEW_QUESTION_GUIDANCE, selection_guidance: iv.INTERVIEW_SELECTION_GUIDANCE, doc_guidance: iv.INTERVIEW_DOC_GUIDANCE,
    context_chars: iv.INTERVIEW_MAX_CONTEXT_CHARS },
  meeting: { ...mt.__p, system_prompt: mt.buildMeetingSystemPrompt(L) },
  engineering: { context: eng.__p.ENGINEERING_MEETING_CONTEXT, selection_guidance: eng.ENGINEERING_SELECTION_GUIDANCE, doc_guidance: eng.ENGINEERING_DOC_GUIDANCE },
  format: { labeled_bullet_rule: fmt.LABELED_BULLET_RULE, answer_sections_interview: fmt.answerSectionsFormat("the spoken answer, following every rule above"),
            answer_sections_meeting: fmt.answerSectionsFormat("the answer, following every rule above") },
  copilot: { ...cp.__p, off_topic_marker: cp.OFF_TOPIC_MARKER,
    language_directive: cp.buildLanguageDirective("x"), language_directive_auto: cp.buildLanguageDirective(undefined),
    meeting_language_rule: cp.__mlr("x"),
    question_system_suffix: cp.buildCopilotQuestionSystemPrompt("{BASE}", "x").replace("{BASE}\n", ""),
    max_context_chars: cp.MAX_COPILOT_CONTEXT_CHARS, temperature: cp.COPILOT_ANSWER_TEMPERATURE },
  mode_templates: Object.fromEntries(modes.__keys.map((k) => [k, modes.modeTemplatePrompt(k)])),
  regex: {
    greeting_with_name: re(st.__p.GREETING_WITH_NAME), name_tail: re(st.__p.NAME_TAIL),
    small_talk: re(st.__p.SMALL_TALK), interjection: re(st.__p.INTERJECTION),
    directed: lx.__p.LOCAL_DIRECTED_PATTERNS.map(re), negative: lx.__p.LOCAL_NEGATIVE_PATTERNS.map(re),
    answer_cue: re(lx.ANSWER_CUE), continuation_lead: re(lx.CONTINUATION_LEAD), abbreviation_end: re(lx.__p.ABBREVIATION_END),
    domain_fragment: { source: String.raw`\b(microservices?|microservi[cç]os|microservicios|kubernetes|pods?|lambda|aws|api|gateway|terraform|cloudformation|cognito|sqs)\b`, flags: "i" },
    short_question: { source: String.raw`\b(can\s+i|posso|puedo)\s+\p{L}+`, flags: "iu" },
  },
};
fs.writeFileSync(out, JSON.stringify(data, null, 1));
console.log("ok", Object.keys(data.mode_templates).join(","));

// Cabeçalhos do turno do usuário, tirados da própria buildCopilotPrompt.
function userTurn(input) {
  const full = cp.buildCopilotPrompt({ systemPrompt: "S", answerLang: "x", ...input });
  return full.split("<|im_start|>user\n")[1].split("\n<|im_end|>\n<|im_start|>assistant")[0];
}
const lineBefore = (text, token) => {
  const lines = text.split("\n");
  return lines[lines.indexOf(token) - 1];
};
const ti = userTurn({ contextBody: "@BODY@", knowledgeContext: "@K@", conversationSummary: "@E@", transcript: "@T@",
  question: "@Q@", meetingType: "technical_interview" });
const qBlock = ti.slice(ti.indexOf("[USER QUESTION")).split("\n");
const hintI = userTurn({ contextBody: "B", transcript: "T", meetingType: "technical_interview",
  hint: { kind: "question", quote: "Tell me about you. And why do you want to leave?" } });
const hintM = userTurn({ contextBody: "B", transcript: "T", meetingType: "general",
  hint: { kind: "question", quote: "Tell me about you. And why do you want to leave?" } });
const partsLine = (t) => t.split("\n").find((l) => l.startsWith("This question has"));
data.user_turn = {
  background_header: lineBefore(ti, "@BODY@"),
  empty_background: cp.buildCopilotContextBody([]),
  knowledge_header: ti.split("\n").find((l) => l.endsWith("@K@") || l.startsWith("[KNOWLEDGE")),
  earlier_header: lineBefore(ti, "@E@"),
  transcript_header: lineBefore(ti, "@T@"),
  user_question_header: qBlock[0],
  user_question_after: qBlock.slice(2, -1), // linha entre a pergunta e a regra de idioma
  responding_quote_prefix: 'Quote: "',
  parts_line_interview: partsLine(hintI).replace("2 parts", "{n} parts"),
  parts_line_meeting: partsLine(hintM).replace("2 parts", "{n} parts"),
  part_item: "  Part {i}: {part}",
  sample_interview_hint: hintI,
};
// Audiência jurídica, painel ao vivo e chat da reunião.
data.legal = {
  system_prompt: mt.buildLegalHearingSystemPrompt(L),
  case_documents_header: lineBefore(userTurn({ contextBody: "@BODY@", transcript: "T", meetingType: "legal_hearing" }), "@BODY@"),
};
const lp = load("live-panel/prompt", "exports.__p={GENERAL_SAY,OFF_SAY,PROACTIVE_SAY,AREA_SAY};");
data.live_panel = {
  ...lp.__p,
  general: lp.buildLivePanelSystemPrompt("x"),
  eng_off: lp.buildLivePanelSystemPrompt("x", { meetingType: "engineering_meeting", suggest: "off" }),
  eng_area: lp.buildLivePanelSystemPrompt("x", { meetingType: "engineering_meeting", suggest: "area" }),
  eng_proactive: lp.buildLivePanelSystemPrompt("x", { meetingType: "engineering_meeting", suggest: "proactive" }),
  role_line: "The attendee is the team's {ROLE}; speak from that role's angle.",
  user_sample: lp.buildLivePanelUserMessage("@T@", "@P@"),
};
const mc = load("meeting-chat/prompt", "exports.__p={HISTORY_MESSAGES,HISTORY_MESSAGE_CHARS};");
data.meeting_chat = {
  system_prompt: mc.buildMeetingChatSystemPrompt("x"),
  user_sample: mc.buildMeetingChatUserMessage({ summary: "@S@", documents: "@D@", transcript: "@T@" }, "@Q@"),
  history_messages: mc.__p.HISTORY_MESSAGES,
  history_message_chars: mc.__p.HISTORY_MESSAGE_CHARS,
};

// QUESTION_SIGNALS do detector (o módulo tem dependências de runtime; só o literal é avaliado).
const detSrc = fs.readFileSync(path.join(root, "questions/question-detector.js"), "utf8");
const lit = detSrc.match(/const QUESTION_SIGNALS = (\[[\s\S]*?\]);/)[1];
data.question_signals = vm.runInNewContext(lit, {});
fs.writeFileSync(out, JSON.stringify(data, null, 1));
console.log("user_turn ok", data.question_signals.length, "sinais");
