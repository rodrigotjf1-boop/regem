// VENDIDO E NÃO RECEBIDO ATÉ 31/12: de cada venda, se o dinheiro já tinha caído no último dia do mês. Funções puras, na régua da conciliação:
// o prazo combinado de cada forma (Financeiro › Formas de pagamento), o repasse que o iFood e a 99 informaram e o dia em que o banco paga.
// O valor é o da venda, sem tirar a taxa. O que não dá para saber fica fora da conta e vai dito, com o valor: nunca vale zero (V133).
import { diaCurto } from '../../common/horario-da-data';
import { PIX_TRANSFERIDO } from '../../common/pix-transferido';
import { diaDeBanco } from '../conciliacao/conciliacao.montagem';
import { combinadaEm, segundaDe, type FormaCombinada, type TaxaCombinada } from '../conciliacao/conciliacao.regras';
import type { AReceber, FatosAReceber, ForaDoAReceber, Loja } from './pacote.fatos';
import { diasEntre, mesDoDia, mesSeguinte, primeiroDiaDoMes, somarDias, ultimoDiaDoMes } from './pacote.prazos';
import { diasJuntos, mesEscrito } from './pacote.textos';

/** O que uma forma recebeu num dia, num canal. A forma é a de `formaEscrita` (`fontes/vendas.ts`). */
export type VendidoPorForma = { loja: Loja; dia: string; canal: string; forma: string; centavos: number };
/** O repasse de uma semana, como o aplicativo informou. Sem `cai`, ele ainda não disse quando paga; sem loja, não disse de qual é. */
export type RepasseInformado = { canal: 'ifood' | '99food'; lojaId: string | null; de: string; ate: string; cai: string | null };

/** O Pix que o cliente mandou direto para a conta do dono e que o presidente conferiu e não achou (Financeiro › Formas de pagamento › Pix transferido). */
export type PixQueNaoCaiu = { loja: Loja; dia: string; centavos: number };

export type RegrasDoReceber = { ultimoDia: string; taxas: readonly TaxaCombinada[]; repasses: readonly RepasseInformado[]; naoCairam?: readonly PixQueNaoCaiu[] };

const GRUPOS = {
  ifood: 'iFood', '99food': '99', credito: 'Cartão de crédito', debito: 'Cartão de débito', cartao: 'Cartão, sem dizer se é crédito ou débito',
  pix: 'Pix', pix_transferido: 'Pix transferido que não caiu', vale: 'Vale', anota: 'Anota AI', online: 'Pago online', outro: 'A combinar', sem: 'Sem a forma gravada',
} as const;
type Grupo = keyof typeof GRUPOS;

/** Em que dia cai (o que importa é ser até o último dia do mês, ou depois), ou o que falta para saber. */
type Resposta = { grupo: Grupo; prazo: number | null } & ({ cai: string } | { naoSei: ForaDoAReceber['motivo']; de?: Grupo[] });

/** A combinada que valia no dia. Antes da primeira que a loja cadastrou não havia outra: a primeira vale também para trás. */
function combinada(v: VendidoPorForma, forma: FormaCombinada, taxas: readonly TaxaCombinada[]): TaxaCombinada | null {
  const daForma = taxas.filter((t) => t.unidadeId === v.loja.id && t.forma === forma);
  return combinadaEm(daForma, v.loja.id, forma, v.dia) ?? daForma.reduce<TaxaCombinada | null>((a, t) => (!a || t.valeDesde < a.valeDesde ? t : a), null);
}

/** O vale paga a quinzena inteira junto; as outras formas, cada dia. O que vence sem banco cai no próximo dia em que ele abre. */
function noPrazo(v: VendidoPorForma, forma: FormaCombinada, taxas: readonly TaxaCombinada[]): { cai: string; prazo: number } | null {
  const t = combinada(v, forma, taxas);
  if (!t) return null;
  const doVale = forma === 'vr' || forma === 'va';
  const fecha = !doVale ? v.dia : Number(v.dia.slice(8)) <= 15 ? `${v.dia.slice(0, 8)}15` : ultimoDiaDoMes(mesDoDia(v.dia));
  return { cai: t.prazoDias || doVale ? diaDeBanco(somarDias(fecha, t.prazoDias)) : v.dia, prazo: t.prazoDias };
}

function quandoCai(v: VendidoPorForma, c: RegrasDoReceber): Resposta {
  const [segunda, depois] = [segundaDe(v.dia), somarDias(c.ultimoDia, 1)];
  const informado = (canal: RepasseInformado['canal']): RepasseInformado | undefined =>
    c.repasses.filter((x) => x.canal === canal && x.de <= v.dia && v.dia <= x.ate && (x.lojaId === v.loja.id || x.lojaId === null)).sort((a) => (a.lojaId ? -1 : 1))[0];
  const combinado = (grupo: Grupo, forma: FormaCombinada, semPrazoCaiNaHora = false): Resposta => {
    const t = noPrazo(v, forma, c.taxas);
    return t ? { grupo, ...t } : semPrazoCaiNaHora ? { grupo, prazo: 0, cai: v.dia } : { grupo, prazo: null, naoSei: 'prazo' };
  };
  switch (v.forma) {
    case 'ifood': {
      // Sem o informe do iFood vale a regra dele: a semana, de segunda a domingo, cai na quarta seguinte.
      const x = informado('ifood');
      return { grupo: 'ifood', prazo: null, cai: x ? (x.cai ?? depois) : diaDeBanco(somarDias(segunda, 9)) };
    }
    case '99food': {
      // A 99 não documenta o dia em que paga: a semana que ainda não tinha acabado não caiu, e a que tinha acabado há pouco só ela diz.
      const x = informado('99food');
      if (x) return { grupo: '99food', prazo: null, cai: x.cai ?? depois };
      const domingo = somarDias(segunda, 6);
      if (domingo >= c.ultimoDia) return { grupo: '99food', prazo: null, cai: depois };
      return diasEntre(domingo, c.ultimoDia) < 7 ? { grupo: '99food', prazo: null, naoSei: 'repasse' } : { grupo: '99food', prazo: null, cai: v.dia };
    }
    case 'credito': return combinado('credito', 'credito');
    case 'debito': return combinado('debito', 'debito');
    case 'cartao': {
      // Sem saber qual dos dois é, conta quando os dois dizem a mesma coisa.
      const [credito, debito] = [noPrazo(v, 'credito', c.taxas), noPrazo(v, 'debito', c.taxas)];
      if (!credito || !debito) return { grupo: 'cartao', prazo: null, naoSei: 'prazo', de: [...(credito ? [] : ['credito' as const]), ...(debito ? [] : ['debito' as const])] };
      return (credito.cai > c.ultimoDia) === (debito.cai > c.ultimoDia) ? { grupo: 'cartao', ...credito } : { grupo: 'cartao', prazo: null, naoSei: 'forma' };
    }
    case 'vr': return combinado('vale', 'vr');
    case 'va': return combinado('vale', 'va');
    case 'pix': return combinado('pix', v.canal === 'cardapio' ? 'pix_cardapio' : 'pix_maquininha', true);
    case 'online':
      if (v.canal === 'anotaai') return combinado('anota', 'anota');
      return v.canal === 'cardapio' ? combinado('online', 'pix_cardapio', true) : { grupo: 'online', prazo: null, naoSei: 'forma' };
    // O dinheiro, e o Pix que o cliente mandou direto para a conta do dono: entraram na hora. O que o presidente marcou "Não caiu" vem à parte.
    case 'dinheiro':
    case PIX_TRANSFERIDO: return { grupo: 'outro', prazo: 0, cai: v.dia };
    default: return { grupo: v.forma === 'sem' ? 'sem' : 'outro', prazo: null, naoSei: 'forma' };
  }
}

/** Até quantos dias a frase diz quais foram; acima disso, diz o prazo. */
const DIAS_NA_FRASE = 3;

export function aReceber(vendido: readonly VendidoPorForma[], c: RegrasDoReceber): FatosAReceber {
  const mes = mesDoDia(c.ultimoDia);
  const itens = new Map<string, { grupo: Grupo; loja: Loja; centavos: number; dias: Set<string>; prazo: number | null }>();
  const fora = new Map<string, ForaDoAReceber>();
  for (const v of vendido) {
    if (v.dia > c.ultimoDia || !v.centavos) continue;
    const q = quandoCai(v, c);
    if ('cai' in q) {
      if (q.cai <= c.ultimoDia) continue;
      const k = `${v.loja.id}|${q.grupo}`;
      const g = itens.get(k) ?? { grupo: q.grupo, loja: v.loja, centavos: 0, dias: new Set<string>(), prazo: null };
      g.centavos += v.centavos;
      g.dias.add(v.dia);
      g.prazo = Math.max(g.prazo ?? 0, q.prazo ?? 0);
      itens.set(k, g);
      continue;
    }
    // Do que não se sabe, só o mês do pacote: o de antes já não estaria a receber na maior parte dos casos, e diria um valor à toa.
    if (v.dia < primeiroDiaDoMes(mes)) continue;
    const k = `${q.naoSei}|${q.grupo}|${v.loja.id}`;
    const f = fora.get(k) ?? { motivo: q.naoSei, nome: GRUPOS[q.grupo], falta: (q.de ?? [q.grupo]).map((g) => GRUPOS[g]), loja: v.loja, centavos: 0 };
    f.centavos += v.centavos;
    fora.set(k, f);
  }
  for (const x of c.naoCairam ?? []) {
    if (x.dia > c.ultimoDia || !x.centavos) continue;
    const k = `${x.loja.id}|pix_transferido`;
    const g = itens.get(k) ?? { grupo: 'pix_transferido', loja: x.loja, centavos: 0, dias: new Set<string>(), prazo: null };
    g.centavos += x.centavos;
    g.dias.add(x.dia);
    itens.set(k, g);
  }
  const ordem = Object.keys(GRUPOS);
  const porque = (g: { grupo: Grupo; dias: ReadonlySet<string>; prazo: number | null }): string => {
    const dias = [...g.dias].sort();
    if (g.grupo === 'ifood' || g.grupo === '99food') return dias[0] >= segundaDe(c.ultimoDia) ? 'O repasse da última semana' : `As vendas desde ${diaCurto(dias[0])}`;
    if (g.grupo === 'pix_transferido') return `Conferido, e não estava na conta: ${dias.length === 1 ? 'a venda' : 'as vendas'} de ${diasJuntos(dias)}`;
    if (g.grupo === 'vale') return `As operadoras pagam em ${mesEscrito(mesSeguinte(mes))}`;
    return dias.length <= DIAS_NA_FRASE || !g.prazo ? `As vendas de ${diasJuntos(dias)}` : `O dinheiro cai em ${g.prazo} dias`;
  };
  return {
    ultimoDia: c.ultimoDia,
    itens: [...itens.values()].sort((a, b) => ordem.indexOf(a.grupo) - ordem.indexOf(b.grupo)).filter((g) => g.centavos)
      .map((g): AReceber => ({ grupo: g.grupo, nome: GRUPOS[g.grupo], lojaId: g.loja.id, loja: g.loja.nome, centavos: g.centavos, porque: porque(g) })),
    fora: [...fora.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, f]) => f).filter((f) => f.centavos),
  };
}
