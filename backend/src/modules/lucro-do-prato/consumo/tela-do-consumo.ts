import { dma, mesEscrito, quantos, reais } from '../../conciliacao/conciliacao.textos';
import { NOME_DO_CONSUMO, VALE_OLHAR, vendaFalada } from '../../vencimentos/leitor/consumo';
import { mesEmTexto, quantidadeEmTexto } from '../../vencimentos/leitor/ficha';
import type { TipoDeConsumo } from '../../vencimentos/leitor/leitor.regras';
import { contaParaComparar, energiaDe, HORARIOS_DA_TARIFA_BRANCA, mudancaPorDia, porQueMudou, tarifaBranca, type ChaveDaParte, type ContaDeConsumo, type FaltaParaSeparar, type ParteDaDiferenca } from '../partes-da-conta';
import { avisarDaFidelidade, descontoDaInternet, fidelidadeAcabando, horasEscritas, minutosDasQuedas, minutosDe } from '../quedas-da-internet';
import { aguaDaNoite, HORAS_ENTRE_AS_FOTOS, numeroDoRelogio, type AguaDaNoite } from '../relogio-da-agua';

// "LUZ, ÁGUA, GÁS E INTERNET" COMO A PESSOA VÊ (LP4): só contas e textos, sem banco. A tela, "O que pede você" e o aviso do Mister saem daqui.
//
// O consumo é o que o leitor de documentos leu de cada conta (mig 617). Conta que não foi lida não existe aqui: ela não vale zero, e o mês dela não
// entra na comparação. Reais só para o presidente: o gerente recebe o consumo, o relógio da água e o que olhar na loja, e a resposta dele já sai
// sem nenhum valor.

/** Uma conta como o leitor guardou, com a bandeira que ele leu e a iluminação da rua que a pessoa disse. */
export interface ContaLida extends ContaDeConsumo {
  unidadeId: string;
  tipo: TipoDeConsumo;
  medida: string;
  de: string | null;
  ate: string | null;
  papelId: string | null;
}
export type SituacaoDaConta = 'subiu' | 'desceu' | 'normal' | 'sem_comparar';

export interface MedidaDaConta {
  /** "2026-12". */
  mes: string;
  /** "Dezembro de 2026". */
  nome: string;
  dias: number;
  consumo: string;
  porDia: string;
  centavos: number | null;
}
/** O que a conta de luz cobra, separado. Nulo: a conta não trouxe, ou ninguém disse. */
export interface PedacosDaLuz {
  energiaCentavos: number | null;
  bandeiraCentavos: number | null;
  bandeiraCor: string | null;
  iluminacaoCentavos: number | null;
}
export interface ContaNaTela {
  chave: string;
  unidadeId: string;
  loja: string;
  tipo: TipoDeConsumo;
  nome: string;
  agora: MedidaDaConta;
  antes: MedidaDaConta | null;
  /** Quanto o consumo por dia mudou, em décimos de %. Nulo: não há com o que comparar. */
  mudouDecimos: number | null;
  situacao: SituacaoDaConta;
  /** A última conta lida já tem mais de dois meses. */
  antiga: boolean;
  /** Uma frase com o que mudou. */
  texto: string;
  /** Quanto a venda por dia mudou no mesmo tempo, em %. Só na conta que subiu, e só para o presidente. */
  vendaPct: number | null;
  papelId: string | null;
  /** Só para o presidente: as partes da diferença, em reais. */
  porQue: { diferencaCentavos: number; partes: ParteDaDiferenca[]; falta: FaltaParaSeparar[] } | null;
  luz: { agora: PedacosDaLuz; antes: PedacosDaLuz | null } | null;
  /** A tarifa branca com a energia desta conta. Nulo: falta separar a energia. */
  branca: { hojeCentavos: number; brancaCentavos: number; diferencaCentavos: number } | null;
}
export const chaveDaConta = (unidadeId: string, tipo: TipoDeConsumo): string => `${unidadeId}:${tipo}`;

export const NOME_DA_PARTE: Readonly<Record<ChaveDaParte, string>> = {
  reajuste: 'o reajuste da distribuidora', consumo: 'o consumo', bandeira: 'a bandeira', iluminacao: 'a iluminação da rua', separar: 'uma parte que não deu para separar',
};

const mesesAte = (mes: string, hoje: string): number => (Number(hoje.slice(0, 4)) - Number(mes.slice(0, 4))) * 12 + Number(hoje.slice(5, 7)) - Number(mes.slice(5, 7));
/** Mais que isto, a última conta lida já não é a de agora. */
const MESES_PARA_SER_ANTIGA = 2;

function medida(c: ContaLida, presidente: boolean): MedidaDaConta {
  return {
    mes: c.mes.slice(0, 7), nome: mesEmTexto(c.mes), dias: c.dias, consumo: quantidadeEmTexto(c.consumo, c.medida),
    porDia: quantidadeEmTexto(Math.round((c.consumo / c.dias) * 10) / 10, c.medida), centavos: presidente ? c.centavos : null,
  };
}
const pedacos = (c: ContaLida): PedacosDaLuz => ({ energiaCentavos: energiaDe(c), bandeiraCentavos: c.bandeiraCentavos, bandeiraCor: c.bandeiraCor, iluminacaoCentavos: c.iluminacaoCentavos });
/** 74 → "7,4%". */
export const decimosEmTexto = (d: number): string => `${(Math.abs(d) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

function fraseDaConta(c: Pick<ContaNaTela, 'agora' | 'antes' | 'mudouDecimos' | 'porQue' | 'antiga'>): string {
  const antiga = c.antiga ? `A última que eu li é a de ${c.agora.nome.toLowerCase()}. ` : '';
  if (!c.antes || c.mudouDecimos === null) return `${antiga}Ainda não há outra conta para comparar.`;
  const com = c.antes.nome.toLowerCase();
  const p = c.porQue;
  if (p && p.diferencaCentavos !== 0) {
    const subiu = p.diferencaCentavos > 0;
    const quanto = `${subiu ? 'Subiu' : 'Caiu'} ${reais(Math.abs(p.diferencaCentavos))} desde ${com}`;
    if (p.falta.includes('iluminacao')) return `${antiga}${quanto}. Falta a iluminação da rua para eu dizer o que pesou.`;
    // O que pesou é o que foi para o mesmo lado da diferença.
    const maior = p.partes.filter((x) => (x.centavos > 0) === subiu).sort((a, b) => Math.abs(b.centavos) - Math.abs(a.centavos))[0];
    return `${antiga}${quanto}. O que mais pesou foi ${NOME_DA_PARTE[maior.chave]}.`;
  }
  if (c.mudouDecimos === 0) return `${antiga}Por dia, o mesmo consumo de ${com}.`;
  return `${antiga}Por dia, ${decimosEmTexto(c.mudouDecimos)} a ${c.mudouDecimos > 0 ? 'mais' : 'menos'} que em ${com}.`;
}

/** A última conta de um tipo numa loja, contra a de comparar. `contas`: as que foram lidas, de qualquer mês. Nulo: nenhuma. */
export function contaNaTela(
  contas: readonly ContaLida[],
  x: { loja: string; presidente: boolean; consumoAcima: number; hoje: string },
): { conta: ContaNaTela; agora: ContaLida; antes: ContaLida | null } | null {
  const agora = [...contas].sort((a, b) => (a.mes < b.mes ? 1 : -1))[0];
  if (!agora) return null;
  // Só se compara o que foi medido na mesma medida.
  const antes = contaParaComparar(contas.filter((c) => c.medida === agora.medida), agora.mes) as ContaLida | null;
  const pct = antes ? mudancaPorDia(antes, agora) : null;
  const mudouDecimos = pct === null ? null : Math.round(pct * 10) || 0;
  const porQue = antes && x.presidente ? porQueMudou(agora.tipo, antes, agora) : null;
  const energia = agora.tipo === 'luz' && x.presidente ? energiaDe(agora) : null;
  const base = {
    agora: medida(agora, x.presidente), antes: antes && medida(antes, x.presidente), mudouDecimos, antiga: mesesAte(agora.mes, x.hoje) > MESES_PARA_SER_ANTIGA,
    porQue: porQue && { diferencaCentavos: porQue.diferencaCentavos, partes: porQue.partes, falta: porQue.falta },
  };
  return {
    agora, antes,
    conta: {
      chave: chaveDaConta(agora.unidadeId, agora.tipo), unidadeId: agora.unidadeId, loja: x.loja, tipo: agora.tipo, nome: NOME_DO_CONSUMO[agora.tipo], ...base,
      situacao: mudouDecimos === null ? 'sem_comparar' : passou(mudouDecimos, x.consumoAcima) ? 'subiu' : passou(-mudouDecimos, x.consumoAcima) ? 'desceu' : 'normal',
      texto: fraseDaConta(base), vendaPct: null, papelId: agora.papelId,
      luz: agora.tipo === 'luz' && x.presidente ? { agora: pedacos(agora), antes: antes && pedacos(antes) } : null,
      branca: energia !== null && energia > 0 ? tarifaBranca(energia) : null,
    },
  };
}
/** O consumo por dia passou do ajuste "avisar quando subir mais de"? A mesma régua da tela, do pedido das fotos e do aviso. */
export const passou = (mudouDecimos: number, acimaDe: number): boolean => mudouDecimos > acimaDe * 10;
/** Quantos por cento por dia a mais, para quem não monta a tela. Nulo: não há com o que comparar. */
export function mudouPorDia(contas: readonly ContaLida[]): { agora: ContaLida; mudouDecimos: number } | null {
  const c = contaNaTela(contas, { loja: '', presidente: false, consumoAcima: 0, hoje: contas[0]?.mes ?? '' });
  return c && c.conta.mudouDecimos !== null ? { agora: c.agora, mudouDecimos: c.conta.mudouDecimos } : null;
}

// ─── O relógio da água ───────────────────────────────────────────────────────

export type MotivoDoRelogio = 'conta' | 'semana' | 'pessoa';
export interface RelogioLido {
  id: string;
  versao: number;
  unidadeId: string;
  motivo: MotivoDoRelogio;
  mes: string | null;
  situacao: 'aberto' | 'feito' | 'cancelado';
  pedidoEm: string;
  pedidoPor: string | null;
  fechouCentesimos: number | null;
  fechouEm: string | null;
  fechouPor: string | null;
  abriuCentesimos: number | null;
  abriuEm: string | null;
  abriuPor: string | null;
  resolvidoEm: string | null;
  resolvidoPor: string | null;
}
export interface LeituraNaTela {
  numero: string;
  em: string;
  por: string | null;
}
export interface RelogioNaTela {
  id: string;
  versao: number;
  unidadeId: string;
  loja: string;
  motivo: MotivoDoRelogio;
  porQue: string;
  /** Que foto vem agora. `fechar` de novo quando a primeira passou da noite dela. */
  passo: 'fechar' | 'abrir' | 'feito';
  /** A primeira foto é de uma noite que já passou. */
  refazer: boolean;
  pedidoEm: string;
  fechou: LeituraNaTela | null;
  abriu: LeituraNaTela | null;
  agua: AguaDaNoite | null;
  resolvidoEm: string | null;
  resolvidoPor: string | null;
}
const POR_QUE: Readonly<Record<MotivoDoRelogio, (r: RelogioLido) => string>> = {
  conta: (r) => `A conta de água de ${mesEscrito(r.mes!)} subiu`,
  semana: () => 'A foto de toda semana',
  pessoa: (r) => (r.pedidoPor ? `${r.pedidoPor} pediu` : 'O presidente pediu'),
};
export function relogioNaTela(r: RelogioLido, loja: string, agora: Date): RelogioNaTela {
  const leitura = (c: number | null, em: string | null, por: string | null): LeituraNaTela | null => (c === null || !em ? null : { numero: numeroDoRelogio(c), em, por });
  const refazer = r.situacao === 'aberto' && !!r.fechouEm && agora.getTime() - Date.parse(r.fechouEm) > HORAS_ENTRE_AS_FOTOS.mais * 3_600_000;
  return {
    id: r.id, versao: r.versao, unidadeId: r.unidadeId, loja, motivo: r.motivo, porQue: POR_QUE[r.motivo](r),
    passo: r.situacao !== 'aberto' ? 'feito' : r.fechouEm && !refazer ? 'abrir' : 'fechar', refazer, pedidoEm: r.pedidoEm,
    fechou: leitura(r.fechouCentesimos, r.fechouEm, r.fechouPor), abriu: leitura(r.abriuCentesimos, r.abriuEm, r.abriuPor),
    agua: r.fechouCentesimos !== null && r.abriuCentesimos !== null ? aguaDaNoite(r.fechouCentesimos, r.abriuCentesimos) : null, resolvidoEm: r.resolvidoEm, resolvidoPor: r.resolvidoPor,
  };
}
const LITROS = new Intl.NumberFormat('pt-BR');
/** 820 → "820 litros". */
export const litrosEmTexto = (l: number): string => `${LITROS.format(l)} ${l === 1 ? 'litro' : 'litros'}`;
/** Correu água com a loja fechada, e ninguém disse ainda que resolveu. */
export const correuEEspera = (r: RelogioNaTela): boolean => r.agua?.oQue === 'correu' && !r.resolvidoEm;

// ─── A internet ──────────────────────────────────────────────────────────────

export interface QuedaLida {
  id: string;
  unidadeId: string;
  caiuEm: string;
  voltouEm: string | null;
  conclusao: 'internet' | 'computador' | 'sem_saber' | null;
}
export interface ContratoLido {
  unidadeId: string;
  mensalCentavos: number | null;
  fidelidadeAte: string | null;
  versao: number;
  quem: string | null;
}
export interface QuedasDoMes {
  mes: string;
  nome: string;
  quedas: { id: string; caiuEm: string; voltouEm: string; duracao: string }[];
  minutos: number;
  total: string;
  /** O desconto que deve vir na conta. Nulo: sem quedas, ou ninguém disse quanto custa a internet (ou quem lê é o gerente). */
  descontoCentavos: number | null;
  /** O que não entra na soma: o computador desligou ou reiniciou, ou não deu para saber. */
  foraDaConta: number;
}
export interface InternetNaTela {
  unidadeId: string;
  loja: string;
  /** O Regem só vê a queda pela falta do sinal do servidor da loja. */
  temServidor: boolean;
  /** Sem falar com o Regem agora, desde quando. Ainda não se sabe se é a internet. */
  semSinalDesde: string | null;
  contrato: { mensalCentavos: number | null; fidelidadeAte: string | null; avisarEm: string | null; acabando: boolean; acabou: boolean; versao: number; quem: string | null } | null;
  meses: QuedasDoMes[];
  /** O pedido de proposta, pronto para copiar. */
  proposta: string | null;
}

export function internetNaTela(x: {
  unidadeId: string;
  loja: string;
  temServidor: boolean;
  quedas: readonly (QuedaLida & { mes: string })[];
  contrato: ContratoLido | null;
  meses: readonly string[];
  presidente: boolean;
  somar: boolean;
  hoje: string;
}): InternetNaTela {
  const c = x.presidente ? x.contrato : null;
  const meses = x.somar ? x.meses.map((mes): QuedasDoMes => {
    const doMes = x.quedas.filter((q) => q.mes === mes && q.voltouEm);
    const daInternet = doMes.filter((q) => q.conclusao === 'internet').map((q) => ({ id: q.id, caiuEm: new Date(q.caiuEm), voltouEm: new Date(q.voltouEm!) }));
    const minutos = minutosDasQuedas(daInternet);
    return {
      mes, nome: mesEmTexto(mes), minutos, total: horasEscritas(minutos), foraDaConta: doMes.length - daInternet.length,
      quedas: daInternet.map((q) => ({ id: q.id, caiuEm: q.caiuEm.toISOString(), voltouEm: q.voltouEm.toISOString(), duracao: horasEscritas(minutosDe(q)) })),
      descontoCentavos: c?.mensalCentavos && minutos ? descontoDaInternet(c.mensalCentavos, minutos, mes) : null,
    };
  }) : [];
  const aberta = x.quedas.find((q) => !q.voltouEm);
  const ate = c?.fidelidadeAte ?? null;
  return {
    unidadeId: x.unidadeId, loja: x.loja, temServidor: x.temServidor, semSinalDesde: x.somar ? (aberta?.caiuEm ?? null) : null, meses,
    contrato: x.presidente
      ? { mensalCentavos: c?.mensalCentavos ?? null, fidelidadeAte: ate, avisarEm: ate && avisarDaFidelidade(ate), acabando: !!ate && fidelidadeAcabando(ate, x.hoje), acabou: !!ate && ate < x.hoje, versao: c?.versao ?? 0, quem: c?.quem ?? null }
      : null,
    proposta: x.presidente ? textoDaPropostaDeInternet(x.loja, c?.mensalCentavos ?? null, meses.find((m) => m.quedas.length) ?? null) : null,
  };
}
export const textoDaPropostaDeInternet = (loja: string, mensalCentavos: number | null, m: QuedasDoMes | null): string =>
  [
    `Olá. Quero uma proposta de internet para um restaurante, na ${loja}, com e sem fidelidade.`,
    ...(mensalCentavos || m ? [''] : []),
    ...(mensalCentavos ? [`Hoje pago ${reais(mensalCentavos)} por mês.`] : []),
    ...(m ? [`Em ${m.nome.toLowerCase()}, a internet caiu ${quantos(m.quedas.length, 'vez', 'vezes')}, ${m.total} no total.`] : []),
    '',
    'Obrigado.',
  ].join('\n');

// ─── A tela inteira ──────────────────────────────────────────────────────────

/** A conta de todo mês que já devia ter chegado, segundo Contas a pagar. */
export interface ContaQueNaoChegou {
  unidadeId: string;
  loja: string;
  nome: string;
  /** O dia em que ela era esperada. */
  esperada: string;
}
export interface AparelhoQueimado {
  casoId: string;
  unidadeId: string;
  loja: string;
  aparelho: string;
}
export interface FaixaDoConsumo {
  tom: 'crit' | 'warn' | 'info' | 'ok';
  titulo: string;
  texto: string;
}
export interface PedeNoConsumo {
  tipo: 'agua_correu' | 'fotos' | 'olhar' | 'nao_chegou' | 'aparelho' | 'fidelidade';
  /** O pedido das fotos, a conta, a loja da internet, o caso do aparelho ou a loja da conta que falta. */
  alvo: string;
  titulo: string;
  texto: string;
}
export interface TelaDoConsumo {
  vista: 'presidente' | 'gerente';
  hoje: string;
  /** Sem ele, nenhuma conta foi lida: a tela diz o que falta ligar. */
  leitorLigado: boolean;
  lojas: { id: string; nome: string }[];
  contas: ContaNaTela[];
  naoChegaram: ContaQueNaoChegou[];
  relogios: RelogioNaTela[];
  internet: InternetNaTela[];
  aparelhos: AparelhoQueimado[];
  faixa: FaixaDoConsumo;
  pede: PedeNoConsumo[];
  /** As hipóteses da conta da tarifa branca, para a tela mostrar de onde ela veio. */
  horariosDaBranca: { nome: string; parte: number; preco: number }[];
  /** Só do presidente. */
  ajuste: { consumoAcima: number; aguaSemanal: boolean; somarQuedas: boolean } | null;
}

const daLoja = (loja: string, varias: boolean): string => (varias ? `, ${loja}` : '');
const A_CONTA: Readonly<Record<TipoDeConsumo, string>> = { luz: 'A luz', agua: 'A água', gas: 'O gás' };

export function faixaDoConsumo(x: Pick<TelaDoConsumo, 'leitorLigado' | 'contas' | 'relogios'>, varias: boolean): FaixaDoConsumo {
  const correu = x.relogios.filter(correuEEspera);
  if (correu.length)
    return {
      tom: 'warn',
      titulo: correu.length === 1 ? `A água correu com a loja fechada${daLoja(correu[0].loja, varias)}` : `A água correu com a loja fechada em ${correu.length} lojas`,
      texto: correu.length === 1 ? `Foram ${litrosEmTexto(correu[0].agua!.litros)} numa noite, pelas duas fotos do relógio.` : `${correu.map((r) => `${r.loja}: ${litrosEmTexto(r.agua!.litros)}`).join('. ')}.`,
    };
  const subiram = x.contas.filter((c) => c.situacao === 'subiu' && !c.antiga);
  if (subiram.length)
    return {
      tom: 'warn',
      titulo: subiram.length === 1 ? `${A_CONTA[subiram[0].tipo]} gastou ${decimosEmTexto(subiram[0].mudouDecimos!)} a mais por dia${daLoja(subiram[0].loja, varias)}` : `${subiram.length} contas gastaram mais por dia`,
      texto: subiram.length === 1 ? VALE_OLHAR[subiram[0].tipo] : `${subiram.map((c) => `${c.nome}${daLoja(c.loja, varias)}: ${decimosEmTexto(c.mudouDecimos!)}`).join('. ')}.`,
    };
  if (!x.contas.length)
    return x.leitorLigado
      ? { tom: 'info', titulo: 'Nenhuma conta lida ainda', texto: 'Guarde a conta de luz, de água ou de gás em Vencimentos. Eu leio o consumo dela.' }
      : { tom: 'info', titulo: 'Falta ligar o leitor de documentos', texto: 'É ele que lê o consumo de cada conta. Sem ele, não há o que comparar.' };
  return { tom: 'ok', titulo: 'Nenhuma conta fora do normal', texto: 'O consumo por dia está perto do de sempre.' };
}

export function pedeNoConsumo(x: Pick<TelaDoConsumo, 'vista' | 'contas' | 'naoChegaram' | 'relogios' | 'internet' | 'aparelhos'>, varias: boolean): PedeNoConsumo[] {
  const presidente = x.vista === 'presidente';
  const pede: PedeNoConsumo[] = [];
  for (const r of x.relogios) {
    if (correuEEspera(r) && presidente)
      pede.push({ tipo: 'agua_correu', alvo: r.id, titulo: `Chamar o encanador${daLoja(r.loja, varias)}`, texto: `Correram ${litrosEmTexto(r.agua!.litros)} com a loja fechada. Quem confirma o que é, é ele.` });
    if (r.passo !== 'feito' && !presidente)
      pede.push({
        tipo: 'fotos', alvo: r.id, titulo: 'As duas fotos do relógio da água',
        texto: r.passo === 'abrir' ? 'Falta a de amanhã cedo, ao abrir, antes de usar a água.' : r.refazer ? 'A primeira foto já passou da noite dela. Tire outra hoje, ao fechar.' : 'Uma hoje, ao fechar. A outra amanhã, ao abrir, antes de usar a água.',
      });
  }
  for (const c of x.contas)
    if (c.situacao === 'subiu' && !c.antiga && !presidente) pede.push({ tipo: 'olhar', alvo: c.chave, titulo: `${A_CONTA[c.tipo]} gastou ${decimosEmTexto(c.mudouDecimos!)} a mais por dia`, texto: VALE_OLHAR[c.tipo] });
  for (const a of x.aparelhos) pede.push({ tipo: 'aparelho', alvo: a.casoId, titulo: `Seguir o pedido à distribuidora${daLoja(a.loja, varias)}`, texto: `${a.aparelho}: parou depois da falta de luz. Os prazos estão em Manutenção.` });
  for (const n of x.naoChegaram)
    pede.push({ tipo: 'nao_chegou', alvo: n.unidadeId, titulo: `A conta de ${n.nome.toLowerCase()} não chegou${daLoja(n.loja, varias)}`, texto: `Costuma chegar até ${dma(n.esperada)}. ${presidente ? 'Peça a segunda via: quem demora paga multa.' : 'Procure na caixa do correio da loja.'}` });
  for (const i of x.internet)
    if (i.contrato?.acabando) pede.push({ tipo: 'fidelidade', alvo: i.unidadeId, titulo: `Decidir sobre a internet${daLoja(i.loja, varias)}`, texto: `A fidelidade acaba em ${dma(i.contrato.fidelidadeAte!)}. Agora dá para pedir proposta com calma.` });
  return pede;
}

export const horariosDaBranca = (): TelaDoConsumo['horariosDaBranca'] => HORARIOS_DA_TARIFA_BRANCA.map((h) => ({ ...h }));
/** "A venda subiu 4% no mesmo período." */
export const fraseDaVenda = (pct: number): string => `A venda ${vendaFalada(pct)} no mesmo período.`;
