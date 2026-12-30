import { diaEscrito, mesDoDia, mesEscrito, mesSeguinte } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { comMaiuscula, deFora, emReais } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { no } from './caixa.textos';
import { EXPLICA_A_RETIRADA, LUCRO_SEM_IMPOSTO_NO_MES, NOME_DA_RETIRADA, O_QUE_E_A_RETIRADA, retiradasDoMes, type OQueEARetirada, type Reserva, type Retirada } from './socios';

// AS PALAVRAS das retiradas dos sócios (CX-9) e da reserva de dezembro — funções puras. O Regem pergunta o que é cada retirada e soma; quanto
// dá para tirar, e se paga imposto, é com o contador.

// ─── As retiradas ──────────────────────────────────────────────────────────────────────

/** `versao` 0: ninguém disse ainda o que ela é. */
export type RetiradaGuardada = Retirada & { versao: number };
export type RetiradaNaTela = {
  id: string; titulo: string; texto: string; anotada: boolean; centavos: number; quando: string; quemId: string | null; quem: string | null; oQueE: OQueEARetirada | null; versao: number;
};
export type SociosNaTela = {
  retiradas: RetiradaNaTela[];
  /** "Em janeiro: você, R$ 16.000,00; Renato, R$ 7.500,00." Nulo: nenhuma tem dono ainda. */
  resumo: string | null;
  /** Quem passou do valor que é pergunta ao contador. */
  passaram: string | null;
  dica: string;
  pessoas: { id: string; nome: string }[];
  opcoes: { valor: OQueEARetirada; nome: string; explica: string }[];
};
/** O primeiro dia do que se mostra: o começo do mês passado. */
export const retiradasDesde = (hoje: string): string => `${mesSeguinte(mesDoDia(hoje), -1)}-01`;

/**
 * As do mês, da mais nova para a mais velha, e as do mês passado que ainda são uma pergunta. No começo do mês, sem nenhuma, mostra-se o mês
 * passado inteiro.
 */
export function sociosNaTela(o: { hoje: string; eu: string; retiradas: readonly RetiradaGuardada[]; pessoas: readonly { id: string; nome: string }[] }): SociosNaTela {
  const desteMes = mesDoDia(o.hoje);
  const mes = o.retiradas.some((r) => mesDoDia(r.dia) === desteMes) ? desteMes : mesSeguinte(desteMes, -1);
  const mostra = o.retiradas.filter((r) => mesDoDia(r.dia) === mes || !r.oQueE).sort((a, b) => (a.dia > b.dia ? -1 : a.dia < b.dia ? 1 : b.centavos - a.centavos));
  const dele = (r: { quemId: string | null; quem: string | null }): string | null => (r.quemId === o.eu ? 'você' : r.quem ? deFora(r.quem, 40) : null);
  const totais = retiradasDoMes(o.retiradas, mes);
  const maiuscula = (t: string): string => (t === 'você' ? 'Você' : t);
  const passaram = totais.filter((p) => p.passou).map((p) => maiuscula(dele(p)!));
  return {
    retiradas: mostra.map((r) => ({
      id: r.id, centavos: r.centavos, quemId: r.quemId, quem: r.quem, oQueE: r.oQueE, versao: r.versao, anotada: !!r.oQueE, quando: diaEscrito(r.dia),
      titulo: r.oQueE && dele(r) ? `${maiuscula(dele(r)!)}, ${emReais(r.centavos)}` : emReais(r.centavos),
      texto: `${comMaiuscula(no(r.dia))}. ${r.oQueE ? NOME_DA_RETIRADA[r.oQueE] : 'Falta dizer de quem é e o que é'}`,
    })),
    resumo: totais.length ? `Em ${mesEscrito(mes)}: ${totais.map((p) => `${dele(p)}, ${emReais(p.totalCentavos)}`).join('; ')}.` : null,
    passaram: passaram.length ? `${passaram.join(' e ')} ${passaram.length > 1 ? 'passaram' : 'passou'} de ${emReais(LUCRO_SEM_IMPOSTO_NO_MES)} de lucro em ${mesEscrito(mes)}: pergunte ao contador sobre o imposto na hora.` : null,
    dica: `Lucro acima de ${emReais(LUCRO_SEM_IMPOSTO_NO_MES)} no mês, para a mesma pessoa, pode pagar imposto na hora. Quem diz é o contador.`,
    pessoas: o.pessoas.map((p) => ({ ...p })),
    opcoes: O_QUE_E_A_RETIRADA.map((valor) => ({ valor, nome: NOME_DA_RETIRADA[valor], explica: EXPLICA_A_RETIRADA[valor] })),
  };
}

// ─── A reserva de dezembro ───────────────────────────────────────────────────────────────

export type ReservaNaTela = {
  linhas: { titulo: string; centavos: number | null; falta: string | null }[];
  /** "Guardando de março a novembro", por mês. Nulo: nenhuma das partes se sabe. */
  porMes: { titulo: string; centavos: number } | null;
  dica: string;
};
const asLojas = (n: number): string => (n === 1 ? 'da loja' : n === 2 ? 'das duas lojas' : `das ${n} lojas`);
/** `semDecimo`: por que o 13º não se sabe, quando não se sabe. */
export function reservaNaTela(r: Reserva, o: { lojas: number; semDecimo: string | null }): ReservaNaTela {
  const [decimo, estoque, janeiro] = (['decimo', 'estoque', 'janeiro'] as const).map((q) => r.linhas.find((l) => l.oQue === q)?.centavos ?? null);
  const linhas = [
    { titulo: `O 13º ${asLojas(o.lojas)}`, centavos: decimo, falta: decimo === null ? (o.semDecimo ?? 'Falta a folha') : null },
    { titulo: 'Estoque maior em dezembro', centavos: estoque, falta: estoque === null ? `Falta um ano de compras no Regem, com dezembro de ${r.deQueAno}` : null },
    { titulo: 'Janeiro mais fraco', centavos: janeiro, falta: janeiro === null ? `Falta um ano de venda e de compra no Regem, com janeiro de ${r.deQueAno}` : null },
  ];
  const falta = linhas.some((l) => l.centavos === null);
  const meses = r.de === r.ate ? `Guardando em ${mesEscrito(r.de)}` : `Guardando de ${mesEscrito(r.de)} a ${mesEscrito(r.ate)}`;
  return {
    linhas,
    porMes: r.porMesCentavos === null ? null : { titulo: meses, centavos: r.porMesCentavos },
    dica: [
      r.totalCentavos === null ? 'Ainda não dá para fazer esta conta.' : `Feita com os números de ${r.deQueAno}.`,
      ...(r.totalCentavos !== null && falta ? ['Sem o que falta, a reserva é maior do que esta.'] : []),
      ...(decimo !== null && mesDoDia(`${r.de}-01`) < `${r.paraOAno}-09` ? ['Em setembro, o 13º é refeito com a folha de agosto.'] : []),
    ].join(' '),
  };
}
