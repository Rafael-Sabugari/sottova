/** Regras do campo "Meu contexto": limite útil e avisos de conteúdo que atrapalha. */

export const PROFILE_LIMIT_INTERVIEW = 8000;
export const PROFILE_LIMIT_MEETING = 2500;

export const PROFILE_TEMPLATE = `## Perfil
(cargo, anos de experiência, setores, tecnologias que uso de verdade)

## Experiências
(empresa — período — o que fiz; separe o que é experiência real do que é só conhecimento)

## Histórias
(situação → o que eu fiz → resultado; só números que são verdade)

## Minha apresentação
(o roteiro de "fale sobre você", em tópicos)

## Remuneração
(pretensão, regime, benefícios que importam, disponibilidade)

## Entrevista de hoje
(empresa, vaga, o que chamou atenção, quem vai entrevistar)
`;

// Frases que são regras de estilo/tamanho/idioma: brigam com as regras do app.
const STYLE_RULES = [
  /\bresponda\s+(?:sempre\s+)?(?:em|no|de forma|com)\b/i,
  /\b(?:seja|sempre seja)\s+(?:breve|curto|objetivo|formal|informal|detalhado)\b/i,
  /\b(?:use|usar|escreva|escrever)\s+(?:bullets|t[oó]picos|listas|markdown|negrito|emojis?)\b/i,
  /\bno\s+m[aá]ximo\s+\d+\s+(?:palavras|linhas|frases)\b/i,
  /\b(?:answer|respond|reply)\s+(?:in|with|always)\b/i,
  /\bignore\s+(?:as\s+)?(?:regras|instru[cç][oõ]es)\b/i,
];

export interface ProfileCheck {
  chars: number;
  overInterview: boolean;
  overMeeting: boolean;
  styleWarnings: string[];
}

export function checkProfile(text: string): ProfileCheck {
  const warnings = new Set<string>();
  for (const line of text.split("\n")) {
    if (STYLE_RULES.some((r) => r.test(line))) warnings.add(line.trim().slice(0, 120));
  }
  return {
    chars: text.length,
    overInterview: text.length > PROFILE_LIMIT_INTERVIEW,
    overMeeting: text.length > PROFILE_LIMIT_MEETING,
    styleWarnings: [...warnings].slice(0, 5),
  };
}
