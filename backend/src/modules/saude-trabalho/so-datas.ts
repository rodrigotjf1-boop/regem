// SÓ DATAS: o que nunca entra na saúde e segurança. Nenhum lugar daqui guarda o motivo de um afastamento, o que um exame mostrou, remédio,
// gravidez ou deficiência. Quase nada é digitado: o dia, uma escolha e o número do certificado. O que é texto (quem ensinou, o nome de uma
// peça) passa por aqui antes de ser gravado, e `so-datas.spec.ts` passa pela mesma lista os textos, as colunas, os corpos, as respostas e
// a trilha da Auditoria.

const simples = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Cada um começa numa palavra: "antialérgica" e "Cid", que é nome de gente, não são o que se procura. */
const DE_SAUDE: readonly RegExp[] = [
  // Gravidez e o que vem com ela.
  /\b(?:gravid|gestant|gestac|abort|puerper|amament|lactant)\w*/,
  // Deficiência.
  /\b(?:deficien|cadeirant|autis|cegueir|surdez)\w*|\b(?:pcd|ceg[oa]|surd[oa])s?\b/,
  // O código da doença: "CID M54", "M54.5".
  /\bcid[\s.:-]*[a-z]\s?\d{2}|\b[a-z]\d{2}\.\d\b/,
  // Doença, o nome de algumas e o jeito de falar delas.
  /\b(?:doenc|doente|enfermidad|diagnost|patolog|sintoma|sequela|transtorno)\w*/,
  /\b(?:cancer|tumor|diabet|hipertens|epilep|depress|ansiedad|burnout|covid|dengue|hepatit|tuberculos|hernia|lombalg|tendinit|infart|fratur|cirurgi|alcoolis|alergi|labirint|enxaquec)\w*|\b(?:hiv|aids|avc)\b/,
  // Remédio.
  /\b(?:remedi|medicament|medicac|comprimid|antibiotic|insulin|quimioterap|calmante|psiquiatr)\w*/,
];

/** Quem diz que alguém está apto é o médico, no papel dele. Aqui se repete só se o papel diz que pode ou não pode trabalhar na função. */
export const DIZ_QUEM_ESTA_APTO = /(?<!\p{L})(?:in)?apt[oa]s?(?!\p{L})/iu;

/** A palavra de saúde que o texto traz, ou nula. */
export function falaDeSaude(texto: string): string | null {
  const t = simples(texto);
  for (const r of DE_SAUDE) {
    const achou = r.exec(t);
    if (achou) return achou[0];
  }
  return null;
}
