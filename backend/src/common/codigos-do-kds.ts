// OS CÓDIGOS DO TECLADO DO KDS (pedido do dono, 20/12/2026; mig 599): na tela do KDS, digitar o código no teclado numérico e
// apertar Enter LIGA a configuração; digitar de novo DESLIGA. O primeiro é "Dividir a tela em pares e ímpares" (5555 de
// fábrica), para duas pessoas montarem na mesma tela. Os outros ligam escolhas que o ⚙ já tinha e nascem sem código.
//
// • Um conjunto por EMPRESA, na linha da empresa de `kds_cor_config.codigos` (nunca numa linha da loja — ERR-450). Vale para
//   todos os KDS dela, inclusive o que tem as opções fixadas pelo presidente: quem define o código é ele.
// • Só números, de 4 a 6 (o campo da senha aceita 6), sem repetir entre as configurações. Vazio = código desligado.
// • O código vence a senha igual: digitar 5555 nunca avança o pedido 5555 (ele avança com a série — "D-5555" — ou no toque).
// A tela (`frontend/src/lib/codigos-do-kds.ts`) tem os MESMOS códigos e padrões; o check:kds compara as duas.

export const CODIGOS_DO_KDS = ['dividir', 'porItem', 'somar', 'resumo', 'som', 'escuro'] as const;
export type CodigoDoKds = (typeof CODIGOS_DO_KDS)[number];
export type CodigosDoKds = Record<CodigoDoKds, string>;

/** O padrão de fábrica: só o de dividir a tela tem código. */
export const CODIGOS_PADRAO: CodigosDoKds = { dividir: '5555', porItem: '', somar: '', resumo: '', som: '', escuro: '' };

/** O que cada código liga e desliga, com as palavras da tela do KDS (nas recusas e na auditoria). */
export const ROTULO_DO_CODIGO: Record<CodigoDoKds, string> = {
  dividir: 'Dividir a tela em pares e ímpares',
  porItem: 'Mostrar por item',
  somar: 'Somar os itens iguais',
  resumo: 'Resumo de itens',
  som: 'Som dos avisos',
  escuro: 'Tema escuro',
};

export const CODIGO_MIN = 4;
export const CODIGO_MAX = 6;
const VALIDO = new RegExp(`^[0-9]{${CODIGO_MIN},${CODIGO_MAX}}$`);

/** O gravado (ou o que a outra ponta mandou) → os códigos que valem: chave ausente ou torta = o padrão; vazio = desligado. */
export function codigosDoKds(salvo: unknown): CodigosDoKds {
  const r = { ...CODIGOS_PADRAO };
  if (!salvo || typeof salvo !== 'object' || Array.isArray(salvo)) return r;
  for (const c of CODIGOS_DO_KDS) {
    const v = (salvo as Record<string, unknown>)[c];
    if (typeof v === 'string' && (v === '' || VALIDO.test(v))) r[c] = v;
  }
  return r;
}

/**
 * O que veio da tela para salvar (V158: só os códigos conhecidos, cada um vazio ou de 4 a 6 números; o resto recusa com o
 * motivo, antes de gravar). O que não veio fica como está — quem grava junta com o de antes e confere os repetidos.
 */
export function lerCodigosDoKds(dto: unknown): { ok: true; codigos: Partial<CodigosDoKds> } | { ok: false; erro: string } {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto) || !('codigos' in dto)) return { ok: false, erro: 'Mande os códigos do teclado.' };
  const extras = Object.keys(dto).filter((k) => k !== 'codigos');
  if (extras.length) return { ok: false, erro: `Campo desconhecido: ${extras.join(', ')}.` };
  const corpo = (dto as { codigos: unknown }).codigos;
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return { ok: false, erro: 'Mande os códigos do teclado.' };
  const codigos: Partial<CodigosDoKds> = {};
  for (const [k, v] of Object.entries(corpo)) {
    if (!(CODIGOS_DO_KDS as readonly string[]).includes(k)) return { ok: false, erro: `Código desconhecido: ${k}.` };
    const c = k as CodigoDoKds;
    if (typeof v !== 'string' || (v !== '' && !VALIDO.test(v)))
      return { ok: false, erro: `"${ROTULO_DO_CODIGO[c]}": use de ${CODIGO_MIN} a ${CODIGO_MAX} números, ou deixe vazio para desligar.` };
    codigos[c] = v;
  }
  return { ok: true, codigos };
}

/** Dois com o mesmo código: digitar ligaria os dois (ou só um, ao acaso) — devolve o motivo, ou `null`. */
export function codigoRepetido(codigos: CodigosDoKds): string | null {
  const dono = new Map<string, CodigoDoKds>();
  for (const c of CODIGOS_DO_KDS) {
    const v = codigos[c];
    if (!v) continue;
    const outro = dono.get(v);
    if (outro) return `O código ${v} está em "${ROTULO_DO_CODIGO[outro]}" e em "${ROTULO_DO_CODIGO[c]}". Cada configuração precisa do seu.`;
    dono.set(v, c);
  }
  return null;
}

/** O que mudou entre dois conjuntos (para a auditoria): a configuração, de e para. */
export function mudancasDosCodigos(antes: CodigosDoKds, depois: CodigosDoKds): { codigo: CodigoDoKds; de: string; para: string }[] {
  return CODIGOS_DO_KDS.filter((c) => antes[c] !== depois[c]).map((c) => ({ codigo: c, de: antes[c], para: depois[c] }));
}
