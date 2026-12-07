// O CASHBACK QUE ENTRA NO PEDIDO — os vales e o saldo em R$ (auditoria de Promoções R1b, PROMO-R1-28, 06/12/2026).
//
// Antes, TODOS os vales disponíveis do cliente entravam no pedido: com vales de R$ 10 e R$ 20 numa compra de R$ 10, o motor
// oferecia R$ 30, o total abatia R$ 10 (a trava do subtotal) e os DOIS vales ficavam usados; com um cupom que já cobria a
// compra inteira, o vale de R$ 12 também era gasto sem abater nada. Agora a conta escolhe só os vales necessários, diz quanto
// cada um abateu, e o consumo recebe exatamente esses ids (`CashbackService.consumir`) — vale que não abate nada fica com o
// cliente.
//
// A ordem (determinística; a mesma na prévia do robô, na sugestão e no fechamento — V74, V168):
//   1. os vales que CABEM INTEIROS no que falta pagar, do maior para o menor (o vale é de uso único: inteiro, nada se perde);
//      empate pelo mais antigo e, por fim, pelo id;
//   2. o saldo em R$ cobre o que ainda falta (é divisível: usar só o necessário não perde nada);
//   3. se AINDA falta, UM vale — o menor que sobrou (todos os que sobraram são maiores que o que falta) — abate só o resto.
//      O resto desse vale se perde (uso único), por isso ele é o último recurso e o menor possível.
// Tudo em centavos (V157); vale de valor zero ou negativo (dado antigo) nunca entra — não abateria nada.

import { paraCentavos, paraReais } from '../../util/dinheiro';

export type ValeDisponivel = { id: string; descricao?: string | null; valor: unknown; criadoEm?: Date | string | null };
export type ValeDoPedido = { id: string; descricao: string | null; valor: number; abatido: number };
export type CashbackDoPedido = { saldoUsado: number; vales: ValeDoPedido[]; desconto: number };

const instante = (x: Date | string | null | undefined): number => {
  if (x == null) return Number.MAX_SAFE_INTEGER;
  const t = (x instanceof Date ? x : new Date(x)).getTime();
  return Number.isFinite(t) ? t : Number.MAX_SAFE_INTEGER;
};

type Candidato = { cent: number; t: number; id: string };
/** Empate de valor: o mais antigo primeiro; por fim, o id (chave única — ordem total, V168). */
const desempate = (a: Candidato, b: Candidato): number => (a.t !== b.t ? a.t - b.t : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** Maior valor primeiro. */
const maiorPrimeiro = (a: Candidato, b: Candidato): number => (a.cent !== b.cent ? b.cent - a.cent : desempate(a, b));
/** Menor valor primeiro. */
const menorPrimeiro = (a: Candidato, b: Candidato): number => (a.cent !== b.cent ? a.cent - b.cent : desempate(a, b));

/**
 * O cashback que entra num pedido cuja base (o que sobra depois do cupom e do prêmio) é `baseCent`: os vales necessários
 * (com o `abatido` de cada um) e o saldo em R$ usado. `desconto` = soma do abatido + saldo usado — nunca passa da base.
 */
export function cashbackDoPedido(baseCent: number, vales: ValeDisponivel[], saldoCent: number): CashbackDoPedido {
  let falta = Math.max(0, Math.round(Number(baseCent) || 0));
  const candidatos = vales
    .map((v) => ({ v, cent: paraCentavos(v.valor as any), t: instante(v.criadoEm), id: String(v.id) }))
    .filter((x) => x.cent > 0)
    .sort(maiorPrimeiro);
  const usados: { v: ValeDisponivel; cent: number; abatido: number }[] = [];
  const sobraram: typeof candidatos = [];
  // 1. Os que cabem inteiros.
  for (const x of candidatos) {
    if (falta > 0 && x.cent <= falta) {
      usados.push({ v: x.v, cent: x.cent, abatido: x.cent });
      falta -= x.cent;
    } else sobraram.push(x);
  }
  // 2. O saldo em R$.
  const saldoUsadoCent = Math.min(Math.max(0, Math.round(Number(saldoCent) || 0)), falta);
  falta -= saldoUsadoCent;
  // 3. O resto: o menor vale que sobrou (empate: o mais antigo, depois o id).
  if (falta > 0 && sobraram.length) {
    const menor = [...sobraram].sort(menorPrimeiro)[0];
    usados.push({ v: menor.v, cent: menor.cent, abatido: falta });
    falta = 0;
  }
  const abatidoCent = usados.reduce((s, u) => s + u.abatido, 0);
  return {
    saldoUsado: paraReais(saldoUsadoCent),
    vales: usados.map((u) => ({ id: String(u.v.id), descricao: u.v.descricao ?? null, valor: paraReais(u.cent), abatido: paraReais(u.abatido) })),
    desconto: paraReais(abatidoCent + saldoUsadoCent),
  };
}
