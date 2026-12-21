// OS CÓDIGOS DO TECLADO DO KDS, no lado da tela (pedido do dono, 20/12/2026; mig 599): digitar o código no campo da senha e
// apertar Enter LIGA a configuração; digitar de novo DESLIGA. O presidente troca os números em Configurações › Produção & KDS ›
// Ajustes do KDS › "Códigos do teclado". A regra do servidor é `backend/src/common/codigos-do-kds.ts`; o check:kds compara as
// duas nos mesmos casos.

export const CODIGOS_DO_KDS = ['dividir', 'porItem', 'somar', 'resumo', 'som', 'escuro'] as const;
export type CodigoDoKds = (typeof CODIGOS_DO_KDS)[number];
export type CodigosDoKds = Record<CodigoDoKds, string>;

/** O padrão de fábrica: só o de dividir a tela tem código. */
export const CODIGOS_PADRAO: CodigosDoKds = { dividir: '5555', porItem: '', somar: '', resumo: '', som: '', escuro: '' };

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

/** O que veio do servidor → os códigos que valem: chave ausente ou torta = o padrão; vazio = desligado. */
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
 * A configuração do código digitado, ou `null` quando o número é só uma senha. Igual por inteiro: "55" e "D-5555" continuam
 * sendo senha (é por "D-5555" que se chega ao pedido de mesmo número do código).
 */
export function configDoCodigo(codigos: CodigosDoKds, digitado: string): CodigoDoKds | null {
  const s = String(digitado ?? '').trim();
  return s ? CODIGOS_DO_KDS.find((c) => codigos[c] === s) ?? null : null;
}

/** O que está errado em cada campo do formulário (o mesmo que o servidor recusa): fora de 4 a 6 números, ou repetido. */
export function errosDosCodigos(codigos: CodigosDoKds): Partial<Record<CodigoDoKds, string>> {
  const erros: Partial<Record<CodigoDoKds, string>> = {};
  const dono = new Map<string, CodigoDoKds>();
  for (const c of CODIGOS_DO_KDS) {
    const v = codigos[c];
    if (!v) continue;
    if (!VALIDO.test(v)) {
      erros[c] = `Use de ${CODIGO_MIN} a ${CODIGO_MAX} números, ou deixe vazio para desligar.`;
      continue;
    }
    const outro = dono.get(v);
    if (outro) erros[c] = `Este código já está em "${ROTULO_DO_CODIGO[outro]}".`;
    else dono.set(v, c);
  }
  return erros;
}
