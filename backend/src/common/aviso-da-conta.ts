// O AVISO NA HORA DE LANÇAR (regras do salão, fase ST2; mig 658) visto de fora do módulo das regras, que só sobe na nuvem: a comanda, a mesa, o
// garçom e o PDV avisam também no servidor da loja. O aviso NUNCA trava a venda e nunca tira nada da conta: a pessoa segue, e o motivo que ela
// deu fica na trilha, ligado à conta.

/** As cobranças de que a tela de lançar avisa. As outras ("dois preços", "chega sem pedir") só se veem depois da conta. */
export const COBRANCAS_COM_AVISO = ['couvert', 'minima', 'multa', 'balcao'] as const;
export type CobrancaComAviso = (typeof COBRANCAS_COM_AVISO)[number];
export const ehCobrancaComAviso = (v: unknown): v is CobrancaComAviso => (COBRANCAS_COM_AVISO as readonly unknown[]).includes(v);

/** A ação na trilha. A linha é da conta: `entidade_id` é o id da comanda, e o detalhe leva a cobrança e o motivo. */
export const MOTIVO_NA_TRILHA = 'seguiu_com_o_aviso';

export interface AvisoQueSeguiu {
  cobranca: CobrancaComAviso;
  motivo: string;
}
const LETRAS_DO_MOTIVO = 200;

/**
 * O que a tela disse que a pessoa viu e seguiu. Vem junto da venda, e a venda vale mais: o que não tem a forma sai calado, e nada aqui recusa nem
 * lança. Um motivo por cobrança.
 */
export function avisosQueSeguiram(v: unknown): AvisoQueSeguiu[] {
  if (!Array.isArray(v)) return [];
  const saida = new Map<CobrancaComAviso, string>();
  for (const x of v.slice(0, 20)) {
    const cobranca = (x as { cobranca?: unknown } | null)?.cobranca;
    const motivo = (x as { motivo?: unknown } | null)?.motivo;
    if (!ehCobrancaComAviso(cobranca) || typeof motivo !== 'string') continue;
    // Uma linha, sem os caracteres de controle: o texto é de quem digitou.
    // eslint-disable-next-line no-control-regex
    const limpo = motivo.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LETRAS_DO_MOTIVO);
    if (limpo) saida.set(cobranca, limpo);
  }
  return [...saida].map(([cobranca, motivo]) => ({ cobranca, motivo }));
}
