// O AVISO NA HORA DE LANÇAR (regras do salão, ST2; protótipo `mockups/regem-salao-e-treino.html`): o que a comanda, a mesa, o garçom e o Balcão
// sabem da regra do lugar, lido de `GET /aviso-da-conta` (a nuvem ou o servidor da loja). O aviso NUNCA trava a venda e nunca tira nada da conta:
// a pessoa segue com o motivo. Desligado, sem resposta ou fora do formato, nada muda na tela.

export const COBRANCAS_COM_AVISO = ['couvert', 'minima', 'multa', 'balcao'] as const;
export type CobrancaComAviso = (typeof COBRANCAS_COM_AVISO)[number];

export interface AvisoDaConta {
  regras: Partial<Record<CobrancaComAviso, { titulo: string; texto: string }>>;
  produtos: Record<string, CobrancaComAviso>;
  /** A noite de agora tem show marcado. */
  show: boolean;
  /** O dia do turno: "Tem show hoje" vale até ele virar. */
  noite: string;
}
/** O que vai junto da venda ou do item (`avisosDaConta`). */
export interface AvisoQueSeguiu {
  cobranca: CobrancaComAviso;
  motivo: string;
}

export const TEM_SHOW = 'Tem show hoje';
/** O que se ouve no balcão, para quem está com fila. O texto livre serve ao resto. */
export const MOTIVOS: Record<Exclude<CobrancaComAviso, 'couvert'>, readonly string[]> = {
  minima: ['O gerente pediu', 'O cliente aceitou', 'O item é outra coisa'],
  multa: ['O gerente pediu', 'O cliente aceitou', 'O item é outra coisa'],
  balcao: ['O cliente quis pagar', 'Foi atendido na mesa'],
};
/** De quanto em quanto tempo a tela lê de novo; desligado, bem mais devagar. */
export const LER_A_CADA_MS = 5 * 60_000;
export const DESLIGADO_A_CADA_MS = 30 * 60_000;
/** Sem conseguir ler de novo, a última leitura serve por este tempo. Depois, a tela volta ao que era. */
export const LEITURA_VALE_MS = 30 * 60_000;

const ehObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const ehCobranca = (v: unknown): v is CobrancaComAviso => (COBRANCAS_COM_AVISO as readonly unknown[]).includes(v);

/** A resposta do servidor, conferida. `null`: desligado, ou fora do formato. */
export function lerAviso(v: unknown): AvisoDaConta | null {
  if (!ehObjeto(v) || v.ligado !== true || typeof v.noite !== 'string' || !ehObjeto(v.regras)) return null;
  const regras: AvisoDaConta['regras'] = {};
  for (const c of COBRANCAS_COM_AVISO) {
    const r = v.regras[c];
    if (ehObjeto(r) && typeof r.titulo === 'string' && typeof r.texto === 'string') regras[c] = { titulo: r.titulo, texto: r.texto };
  }
  if (!Object.keys(regras).length) return null;
  const produtos = Object.fromEntries(Object.entries(ehObjeto(v.produtos) ? v.produtos : {}).filter(([, c]) => ehCobranca(c) && !!regras[c]));
  return { regras, produtos: produtos as AvisoDaConta['produtos'], show: v.show === true, noite: v.noite };
}

/** De qual cobrança avisar ao lançar este produto. O couvert, só na noite sem show marcado. */
export function avisoDoProduto(a: AvisoDaConta | null, produtoId: string): CobrancaComAviso | null {
  const c = a && Object.prototype.hasOwnProperty.call(a.produtos, produtoId) ? a.produtos[produtoId] : null;
  return c === 'couvert' && a?.show ? null : c;
}

/** O que mandar junto da venda: um motivo por cobrança. `undefined` quando não houve aviso, e o corpo fica o de sempre. */
export function avisosParaMandar(ditos: readonly (AvisoQueSeguiu | null | undefined)[]): AvisoQueSeguiu[] | undefined {
  const porCobranca = new Map(ditos.filter((d): d is AvisoQueSeguiu => !!d).map((d) => [d.cobranca, d]));
  return porCobranca.size ? [...porCobranca.values()] : undefined;
}
