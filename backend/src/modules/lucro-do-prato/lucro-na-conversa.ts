import { ehDia } from '../../common/regras-escala';
import { diaBr } from '../compras-prontas/quanto-pedir.textos';
import { dma, mesEscrito, taxaEmTexto } from '../conciliacao/conciliacao.textos';
import { acharPeloNome } from '../manutencao-nuvem/mister/na-conversa';
import { NOME_DO_CONSUMO } from '../vencimentos/leitor/consumo';
import { mesEmTexto } from '../vencimentos/leitor/ficha';
import type { TipoDeConsumo } from '../vencimentos/leitor/leitor.regras';
import { decimosEmTexto, fraseDaVenda, NOME_DA_PARTE, type ContaNaTela, type InternetNaTela, type RelogioNaTela, type TelaDoConsumo } from './consumo/tela-do-consumo';
import { TEXTO_DO_LUGAR, TEXTO_DO_TIPO, type Lugar } from './conta-do-prato';
import type { TaxaDaForma, TaxasDoDesconto } from './desconto-no-pix.leitura';
import { descontoNoPix } from './maquininha-e-mercado';
import type { FaltaParaSeparar } from './partes-da-conta';
import { nomeCurto } from './taxas/norma-do-vale';
import type { TelaDasTaxas, ValeNaTela } from './taxas/tela-das-taxas';
import type { Causa, Pedido, PratoNaTela, TelaDoGerente, TelaDoLucro } from './tela-do-lucro';

// O LUCRO DE CADA PRATO, AS TAXAS E AS CONTAS DE CONSUMO NA CONVERSA COM O MISTER (LP5): o que cada pergunta recebe. Funções puras, sobre a mesma
// resposta que a tela recebe; quem lê é `lucro-pelo-mister.service.ts`.
//
//  • O dinheiro vai em reais e em NÚMERO: é assim que a resposta confere de onde cada valor veio (ERR-523). Taxa e consumo vão escritos, com a medida.
//  • Ao gerente, só o que a tela mostra a ele: a resposta dele já nasce sem custo, sem sobra, sem taxa e sem o valor das contas.
//  • Conta que não foi lida não vale zero: ela não aparece, e o que falta vem dito.
//  • Nada aqui diz que a operadora do vale errou: mostra o número dela ao lado do limite.

export type NaConversa = { ok: boolean; dados: Record<string, unknown>; link?: { rotulo: string; rota: string } };
export const ASSUNTOS_DO_LUCRO = ['pratos', 'taxas', 'consumo', 'desconto_no_pix'] as const;
export const CONTAS_DITAS = ['luz', 'agua', 'gas', 'internet'] as const;
type ContaDita = (typeof CONTAS_DITAS)[number];

export type PerguntaDoLucro =
  | { assunto: 'pratos'; prato: string }
  | { assunto: 'taxas'; mes: string | null }
  | { assunto: 'consumo'; conta: ContaDita | null }
  | { assunto: 'desconto_no_pix'; descontoCentesimos: number | null; valorCentavos: number };

/** Sem dizer de quanto é a venda, a conta sai para uma destas. */
export const VENDA_DE_EXEMPLO = 4_000;

const texto = (v: unknown, ate = 120): string => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, ate) : '');
/** "5", "5%", "1,5". Nulo: não é número. O vazio é "não disse" (V134). */
function numero(v: unknown): number | null | 'nao_disse' {
  const t = texto(v, 20).replace(/^R\$\s*/i, '').replace(/\s*%$/, '');
  if (!t) return 'nao_disse';
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) ? n : null;
}

/** O que a IA preencheu. O que não se entende vira o motivo, e não o padrão calado (V133). */
export function lerPerguntaDoLucro(en: Readonly<Record<string, unknown>>): PerguntaDoLucro | { erro: string } {
  const assunto = ASSUNTOS_DO_LUCRO.find((a) => a === texto(en.assuntoDoLucro));
  if (!assunto) return { erro: `O assunto é um destes: ${ASSUNTOS_DO_LUCRO.join(', ')}.` };
  if (assunto === 'pratos') return { assunto, prato: texto(en.prato) };
  if (assunto === 'taxas') {
    const mes = texto(en.mesDasTaxas);
    return mes && !(/^\d{4}-\d{2}$/.test(mes) && ehDia(`${mes}-01`)) ? { erro: 'O mês vai como AAAA-MM, e vazio é o último que fechou.' } : { assunto, mes: mes || null };
  }
  if (assunto === 'consumo') {
    const dita = texto(en.contaDeConsumo);
    const conta = CONTAS_DITAS.find((c) => c === dita) ?? null;
    return dita && !conta ? { erro: `A conta é uma destas: ${CONTAS_DITAS.join(', ')}; vazio traz todas.` } : { assunto, conta };
  }
  const [desconto, valor] = [numero(en.descontoEmPct), numero(en.valorDaVenda)];
  if (desconto === null || (desconto !== 'nao_disse' && (desconto <= 0 || desconto > 100))) return { erro: 'O desconto vai em por cento, de 0,1 a 100. Pergunte de quanto seria.' };
  if (valor === null || (valor !== 'nao_disse' && (valor <= 0 || valor > 100_000))) return { erro: 'O valor da venda vai em reais, maior que zero.' };
  return {
    assunto, descontoCentesimos: desconto === 'nao_disse' ? null : Math.round(desconto * 100), valorCentavos: valor === 'nao_disse' ? VENDA_DE_EXEMPLO : Math.round(valor * 100),
  };
}

type Dados = Record<string, unknown>;
const reais = (centavos: number): number => centavos / 100;
/** Sem o que está vazio: a IA não lê "nada" nem inventa por causa dele. */
const limpo = (o: Dados): Dados => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));
const nome = (l: Lugar): string => TEXTO_DO_LUGAR[l].nome;
/** Uma lista comprida não cabe na conversa: os primeiros, e quantos ficaram na tela. */
const NA_LISTA = 6;
const primeiros = <T>(l: readonly T[], x: (v: T) => unknown): Dados => ({ lista: l.slice(0, NA_LISTA).map(x), ...(l.length > NA_LISTA ? { maisNaTela: l.length - NA_LISTA } : {}) });

// ─── Os pratos ───────────────────────────────────────────────────────────────

export const NO_LUCRO = 'Delivery › Gestão do catálogo › Lucro de cada prato';
export const rotaDoLucro = (prato?: string): string => `/catalogo?aba=lucro${prato ? `&prato=${encodeURIComponent(prato)}` : ''}`;
const naTela = (rotulo: string, prato?: string): NaConversa['link'] => ({ rotulo, rota: rotaDoLucro(prato) });

const PEDE: Readonly<Record<Exclude<Pedido['como'], 'reajuste'>, string>> = {
  prejuizo: 'dá prejuízo', apertou: 'o custo subiu numa nota', pouco: 'vende muito e sobra pouco', parado: 'sobra bem e vende pouco: pôr em destaque no cardápio',
};
const causa = (c: Causa): string => `${c.nome}, ${c.pct}% a mais${c.contra ? ' no custo do estoque' : ''}, na nota de ${diaBr(c.dia)}`;
const sugerido = (p: PratoNaTela): Dados => {
  const s = p.sugestao;
  if (!s) return {};
  if (!('para' in s)) return { semPrecoSugerido: s.porque === 'promocao' ? `${nome(s.lugar)}: a promoção de hoje é que tira a sobra` : `${nome(s.lugar)}: o preço teria de subir demais de uma vez; vale rever a ficha` };
  return {
    precoQueEuPoria: limpo({ onde: nome(s.lugar), de: reais(s.de), para: reais(s.para), deixaEmCadaUm: reais(s.deixa), voltaPorMesSeVenderIgual: reais(s.volta), mudaTambemEm: s.tambem.map(nome) }),
  };
};
const oPior = (p: PratoNaTela): Dados => {
  const l = p.resumo && p.lugares.find((x) => x.lugar === p.resumo!.pior);
  return l?.conta ? { onde: nome(l.lugar), preco: reais(l.preco), sobraEmCadaUm: reais(l.conta.sobra) } : {};
};

/** Um prato, com a conta de cada lugar, como a gaveta da tela mostra. */
function oPrato(p: PratoNaTela, t: TelaDoLucro): NaConversa {
  const mudou = p.mudou;
  return {
    ok: true, link: naTela('Ver a conta', p.id),
    dados: limpo({
      prato: p.nome, grupo: p.grupo, situacao: `${TEXTO_DO_TIPO[p.tipo].nome}. ${TEXTO_DO_TIPO[p.tipo].fazer}`, periodo: `${diaBr(t.de)} a ${diaBr(t.ate)}`, vendeu: p.vendeu,
      contaDeCadaLugar: p.lugares.map((l) =>
        l.conta
          ? {
              onde: nome(l.lugar), preco: reais(l.preco), custoDaFicha: reais(l.conta.custo), taxas: reais(l.conta.taxa), imposto: reais(l.conta.imposto), entrega: reais(l.conta.entrega),
              sobraEmCadaUm: reais(l.conta.sobra), vendeu: l.vendeu, ...(l.sobrou === null ? {} : { sobrouNoPeriodo: reais(l.sobrou) }),
            }
          : { onde: nome(l.lugar), preco: reais(l.preco), vendeu: l.vendeu, conta: 'falta o custo' },
      ),
      semPrecoEm: p.semPreco.map(nome),
      ...(p.falta ? { falta: 'o custo: a ficha técnica está incompleta. Sem ela, não há conta. Quem cuida da ficha é o gerente.' } : {}),
      ...(p.promocao ? { promocao: 'está em promoção no cardápio digital agora' } : {}),
      ...sugerido(p),
      ...(mudou
        ? { custoMudou: limpo({ em: diaBr(mudou.dia), de: reais(mudou.de), para: reais(mudou.para), oQuePuxou: mudou.causas.slice(0, 3).map(causa), passouAPerderEm: mudou.perdeEm.map(nome), aindaPesa: mudou.aperta ? 'sim' : 'não' }) }
        : {}),
      precoSemSubirHaMeses: p.preco.meses,
      ...(p.adiadoAte ? { deixadoAssimAte: diaBr(p.adiadoAte) } : {}),
      ...(p.volta ? { daParaVoltarAoPrecoDeAntesAte: diaBr(p.volta.ate) } : {}),
      ...(p.variacao ? { comoMudarOPreco: 'é uma variação: o preço dela se muda em Cadastros › Cardápio' } : {}),
    }),
  };
}

/** "Qual prato me dá mais lucro?": os que mais deixaram no período, em todos os lugares. */
const NO_ALTO = 3;
const osQueMaisSobraram = (pratos: readonly PratoNaTela[]): Dados[] =>
  pratos
    .flatMap((p) => (p.resumo && p.resumo.sobrou > 0 ? [{ p, r: p.resumo }] : []))
    .sort((a, b) => b.r.sobrou - a.r.sobrou || (a.p.id < b.p.id ? -1 : 1))
    .slice(0, NO_ALTO)
    .map(({ p, r }) => ({ prato: p.nome, vendeu: p.vendeu, sobrouEmReais: reais(r.sobrou), sobraEmMediaEmCadaUm: reais(r.media) }));

function osPratos(t: TelaDoLucro): NaConversa {
  const de = new Map(t.pratos.map((p) => [p.id, p]));
  return {
    ok: true, link: naTela('Abrir o lucro de cada prato'),
    dados: limpo({
      periodo: `${diaBr(t.de)} a ${diaBr(t.ate)}`, lojas: t.lojas.map((l) => l.nome),
      vendeuEmReais: reais(t.totais.vendas), sobrouEmReais: reais(t.totais.sobrou),
      sobrouOQue: 'do preço, sem a ficha, as taxas, o imposto, a embalagem e a entrega. Ainda não é o lucro da loja: faltam o aluguel, a equipe e as outras contas.',
      cadaLugar: t.totais.lugares.filter((l) => l.vendas > 0).map((l) => limpo({ onde: nome(l.lugar), vendeuEmReais: reais(l.vendas), sobrouEmReais: reais(l.sobrou), ficaDeCadaCemReais: l.deCadaCem === null ? null : reais(l.deCadaCem) })),
      pedeUmaDecisao: t.pedem.map((p) =>
        p.como === 'reajuste' ? { oQue: `${p.quantos} ${p.quantos === 1 ? 'preço parado' : 'preços parados'} há mais de um ano: ver o reajuste, na tela` } : { prato: de.get(p.prato)!.nome, oQue: PEDE[p.como], ...oPior(de.get(p.prato)!), ...sugerido(de.get(p.prato)!) },
      ),
      ...(t.pedemMais ? { maisNaTela: t.pedemMais } : {}),
      osQueMaisSobraram: osQueMaisSobraram(t.pratos),
      ...(t.semCusto ? { pratosSemOCusto: `${t.semCusto}: ficam fora da conta até a ficha ser completada` } : {}),
    }),
  };
}

/** Os pratos de quem vê o lucro. Com o nome dito, um só: dois parecidos voltam com os nomes, para a pessoa dizer qual. */
export function pratosNaConversa(t: TelaDoLucro, dito: string): NaConversa {
  if (!dito) return osPratos(t);
  const achados = acharPeloNome(t.pratos, dito, (p) => [p.nome]);
  if (achados.length === 1) return oPrato(achados[0], t);
  if (!achados.length) return { ok: false, dados: { erro: `Não achei "${dito}" entre os pratos à venda. Peça o nome como está no cardápio.` } };
  return { ok: false, dados: { erro: 'Há mais de um com este nome. Pergunte qual deles.', quais: achados.slice(0, NA_LISTA * 2).map((p) => p.nome) } };
}

/** O gerente que não vê o lucro: só o que falta fazer na loja dele. */
export function tarefasNaConversa(t: TelaDoGerente): NaConversa {
  const fichas = t.tarefas.flatMap((x) => (x.tipo === 'ficha' ? [x.nome] : []));
  const notas = t.tarefas.flatMap((x) => (x.tipo === 'nota' ? [`${x.insumo}, na nota de ${diaBr(x.dia)}${x.subiuPct === null ? '' : `: subiu ${x.subiuPct}%`}`] : []));
  return {
    ok: true, link: naTela('Ver o que falta'),
    dados: limpo({
      loja: t.loja,
      fichasSemOCusto: fichas.length ? primeiros(fichas, (x) => x) : null,
      notasAConferir: notas.length ? primeiros(notas, (x) => x) : null,
      ...(t.tarefas.length ? {} : { nada: 'As fichas estão completas, e não há nota para conferir.' }),
      oQueEDaGerencia: 'Só estas tarefas. O custo, a sobra, as taxas e o preço são com o presidente: não diga nada deles, e não diga que há um número escondido.',
    }),
  };
}

// ─── As taxas ────────────────────────────────────────────────────────────────

export const NAS_TAXAS = 'Financeiro › Formas de pagamento › Taxas do mês';
export const rotaDasTaxas = (mes?: string): string => `/formas-pagamento?aba=taxas${mes ? `&mes=${mes}` : ''}`;
export const SEM_CONCILIACAO = `Falta ligar a conciliação: é ela que lê o relatório da operadora e da maquininha. Sem ela não há taxa nenhuma para mostrar, e você não diz um número.`;
const oLimiteDe = (n: NonNullable<TelaDasTaxas['norma']>): Dados | null =>
  n.limite && { taxaAte: taxaEmTexto(n.limite.tetoCentesimos), pagarEmAteDias: n.limite.prazoDias, norma: nomeCurto(n.norma), lidoEm: n.lidaEm && dma(n.lidaEm), lidoHoje: n.situacao === 'hoje' ? 'sim' : 'não' };

const oVale = (v: ValeNaTela, varias: boolean): Dados =>
  limpo({
    operadora: v.operadora, loja: varias ? v.loja : null, vendeuEmReais: reais(v.vendeuCentavos), vendas: v.vendas, taxa: v.taxaCentesimos === null ? null : taxaEmTexto(v.taxaCentesimos),
    cobrouEmReais: reais(v.cobrouCentavos), outrasCobrancas: v.outras.map((o) => ({ oQue: o.rotulo, reais: reais(o.centavos) })),
    oLimiteDaEmReais: v.podiaCentavos === null ? null : reais(v.podiaCentavos), aMaisEmReais: v.aMaisCentavos ? reais(v.aMaisCentavos) : null,
    ...(v.demora ? { repasseMaisDemorado: `${v.demora.dias} dias, da venda de ${diaBr(v.demora.vendaEm)} ao pagamento em ${diaBr(v.demora.pagoEm)}${v.passouDoPrazo ? ': passou do prazo' : ''}` } : {}),
    situacao: { taxa: 'cobrou acima do limite', prazo: 'pagou depois do prazo', certo: 'dentro do limite', sem_norma: 'sem o limite para comparar' }[v.situacao],
    ...(v.naoPede === null && v.situacao !== 'sem_norma' ? { pergunta: v.pergunta.frase ?? 'dá para perguntar à operadora: use pergunta_a_operadora' } : {}),
  });

export function taxasNaConversa(t: TelaDasTaxas): NaConversa {
  const link = { rotulo: 'Ver as taxas', rota: rotaDasTaxas(t.mes) };
  if (t.falta) return { ok: true, link, dados: { falta: SEM_CONCILIACAO } };
  const varias = new Set([...t.vales, ...t.antecipacoes, ...t.maquininha].map((x) => x.unidadeId)).size > 1;
  return {
    ok: true, link,
    dados: limpo({
      mes: mesEmTexto(t.mes),
      ...(t.faixa ? { resumo: `${t.faixa.titulo}. ${t.faixa.texto}` } : {}),
      limiteDoVale: t.norma && oLimiteDe(t.norma),
      vales: t.vales.map((v) => oVale(v, varias)),
      ...(t.semVales === 'desligado' ? { semVales: 'a conferência dos vales está desligada nos ajustes' } : t.semVales ? { semVales: `nenhum relatório de operadora do vale neste mês${t.ultimoMes ? `; o último é de ${mesEmTexto(t.ultimoMes).toLowerCase()}` : ''}` } : {}),
      antecipacaoLigada: t.antecipacoes.map((a) =>
        limpo({ loja: varias ? a.loja : null, adiantouEmReais: reais(a.valorCentavos), custouEmReais: reais(a.custoCentavos), taxa: a.taxaCentesimos === null ? null : taxaEmTexto(a.taxaCentesimos), seDesligarHoje: `para em até 4 dias úteis, até ${diaBr(a.desligaAte)}. O pedido está pronto para copiar na tela` })),
      maquininha: t.maquininha.map((m) =>
        limpo({
          loja: varias ? m.loja : null, forma: m.forma === 'credito' ? 'crédito à vista' : 'débito', taxa: taxaEmTexto(m.taxaCentesimos), deOnde: m.deOnde === 'cobrada' ? 'cobrada no relatório' : 'a combinada com a loja',
          mediaDoMercado: taxaEmTexto(m.mediaCentesimos), ...(m.situacao === 'na_media' ? { comparacao: 'na média' } : { comparacao: m.situacao === 'acima' ? 'acima da média' : 'abaixo da média', diferencaNoMesEmReais: reais(Math.abs(m.diferencaCentavos)) }),
        })),
      ...(t.maquininha.length && t.mercado ? { deOndeEAMedia: `${t.mercado.media.nome}, ${t.mercado.media.periodo}. É a média das redes, e não um limite` } : {}),
    }),
  };
}

// ─── Luz, água, gás e internet ───────────────────────────────────────────────

export const NO_CONSUMO = 'Financeiro › Contas de consumo';
export const rotaDoConsumo = (conta?: ContaDita | 'relogio', loja?: string): string => `/financeiro?consumo=${conta ?? 'contas'}${conta && loja ? `&loja=${encodeURIComponent(loja)}` : ''}`;
const FALTA_SEPARAR: Readonly<Partial<Record<FaltaParaSeparar, string>>> = { iluminacao: 'a iluminação da rua: a pessoa copia da conta, na tela' };
/** Até 5% por dia, o consumo é o mesmo de antes. */
const QUASE_O_MESMO = 50;

/** O que a conta diz do consumo por dia, e só isso: abaixo do ajuste da loja não há aviso, mas uma alta de 19% também não é "quase não mudou". */
function foraDoNormal(c: Pick<ContaNaTela, 'situacao' | 'mudouDecimos'>): string | null {
  if (c.mudouDecimos === null) return null;
  if (c.situacao === 'subiu') return 'sim, o consumo por dia subiu';
  if (Math.abs(c.mudouDecimos) <= QUASE_O_MESMO) return 'não: o consumo por dia quase não mudou. Não parece aparelho ligado à toa nem vazamento';
  if (c.mudouDecimos < 0) return 'não: o consumo por dia caiu';
  return 'subiu, mas menos do que a loja pede para avisar. A conta não diz o motivo: nem que é aparelho ou vazamento, nem que não é';
}

function aConta(c: ContaNaTela, varias: boolean): Dados {
  const p = c.porQue;
  return limpo({
    conta: c.nome, loja: varias ? c.loja : null, mes: c.agora.nome, dias: c.agora.dias, consumo: c.agora.consumo, porDia: c.agora.porDia, valorEmReais: c.agora.centavos === null ? null : reais(c.agora.centavos),
    comparadaCom: c.antes && limpo({ mes: c.antes.nome, dias: c.antes.dias, consumo: c.antes.consumo, porDia: c.antes.porDia, valorEmReais: c.antes.centavos === null ? null : reais(c.antes.centavos) }),
    consumoPorDia: c.mudouDecimos === null ? null : c.mudouDecimos === 0 ? 'igual' : `${decimosEmTexto(c.mudouDecimos)} a ${c.mudouDecimos > 0 ? 'mais' : 'menos'}`,
    foraDoNormal: foraDoNormal(c),
    resumo: c.texto,
    ...(p && p.diferencaCentavos !== 0
      ? {
          porQueMudou: {
            diferencaEmReais: reais(p.diferencaCentavos),
            partes: p.partes.filter((x) => x.centavos !== 0).map((x) => ({ oQue: NOME_DA_PARTE[x.chave], reais: reais(x.centavos) })),
            ...(p.falta.length ? { faltaParaSepararTudo: p.falta.map((f) => FALTA_SEPARAR[f] ?? 'uma parte da conta que não veio lida') } : {}),
          },
        }
      : {}),
    aVenda: c.vendaPct === null ? null : fraseDaVenda(c.vendaPct),
    ...(c.antiga ? { atencao: 'é a última conta lida, e já tem mais de dois meses' } : {}),
  });
}
const oRelogio = (r: RelogioNaTela, varias: boolean): Dados =>
  limpo({
    loja: varias ? r.loja : null, porQue: r.porQue, aoFechar: r.fechou?.numero, aoAbrir: r.abriu?.numero,
    aNoite: !r.agua ? null : r.agua.oQue === 'correu' ? `correram ${r.agua.litros} litros com a loja fechada. Quem confirma o que é, é o encanador` : 'a água não correu com a loja fechada',
    falta: r.passo === 'feito' ? null : r.passo === 'abrir' ? 'a foto de amanhã cedo, ao abrir, antes de usar a água' : 'a foto de hoje, ao fechar',
    ...(r.resolvidoEm ? { resolvido: 'sim' } : {}),
  });
const aInternet = (i: InternetNaTela, varias: boolean): Dados =>
  limpo({
    loja: varias ? i.loja : null,
    ...(i.temServidor ? {} : { semComoVer: 'esta loja não tem o servidor do Regem, e é por ele que se vê a queda' }),
    ...(i.semSinalDesde ? { agora: 'o servidor da loja está sem falar com o Regem. Ainda não dá para dizer se é a internet' } : {}),
    meses: i.meses.map((m) => limpo({ mes: m.nome, quedas: m.quedas.length, tempoFora: m.quedas.length ? m.total : null, descontoAPedirEmReais: m.descontoCentavos === null ? null : reais(m.descontoCentavos), foraDaSoma: m.foraDaConta || null })),
    ...(i.contrato
      ? limpo({ pagaPorMesEmReais: i.contrato.mensalCentavos === null ? null : reais(i.contrato.mensalCentavos), fidelidadeAte: i.contrato.fidelidadeAte && dma(i.contrato.fidelidadeAte), ...(i.contrato.mensalCentavos === null ? { faltaDizer: 'quanto custa a internet por mês, na tela: sem isso não há a conta do desconto' } : {}) })
      : {}),
  });

export function consumoNaConversa(t: TelaDoConsumo, conta: ContaDita | null): NaConversa {
  const varias = t.lojas.length > 1;
  const quer = (c: ContaDita): boolean => !conta || conta === c;
  const contas = t.contas.filter((c) => quer(c.tipo));
  const [so] = contas;
  const internet = quer('internet') ? t.internet : [];
  const dados = limpo({
    ...(t.contas.length ? {} : { resumo: `${t.faixa.titulo}. ${t.faixa.texto}` }),
    contas: contas.map((c) => aConta(c, varias)),
    ...(conta && conta !== 'internet' && !contas.length && t.contas.length ? { semEstaConta: `nenhuma conta de ${NOME_DO_CONSUMO[conta as TipoDeConsumo].toLowerCase()} foi lida ainda. Ela se guarda em Vencimentos` } : {}),
    relogioDaAgua: quer('agua') ? t.relogios.slice(0, 3).map((r) => oRelogio(r, varias)) : [],
    internet: internet.map((i) => aInternet(i, varias)),
    naoChegaram: conta ? [] : t.naoChegaram.map((n) => `${n.nome}${varias ? `, ${n.loja}` : ''}: costuma chegar até ${diaBr(n.esperada)}`),
    aparelhosQueQueimaram: quer('luz') ? t.aparelhos.map((a) => `${a.aparelho}${varias ? `, ${a.loja}` : ''}: o pedido à distribuidora corre em Manutenção`) : [],
    ...(t.vista === 'gerente' ? { oQueEDaGerencia: 'O consumo, o relógio da água e o que olhar na loja. O valor das contas é com o presidente: não diga nenhum.' } : {}),
  });
  const alvo = conta === 'internet' ? internet[0]?.unidadeId : so?.unidadeId;
  return { ok: true, dados, link: { rotulo: conta && alvo && !varias ? 'Ver a conta' : 'Abrir as contas de consumo', rota: conta && alvo && !varias ? rotaDoConsumo(conta, alvo) : rotaDoConsumo() } };
}

// ─── "Vale dar desconto no Pix?" ─────────────────────────────────────────────

const deOnde = (t: TaxaDaForma): string => `${taxaEmTexto(t.centesimos)}, ${t.deOnde === 'cobrada' ? `cobrada em ${mesEscrito(t.mes!)}` : 'a combinada'}`;
export const ONDE_DIZER_A_TAXA = 'Financeiro › Formas de pagamento, em Taxas do mês';

/** Só pela taxa que o Pix economiza. Lojas com as mesmas taxas viram uma linha só. Sem uma das duas, nenhuma conta: o que falta dizer, e onde. */
export function descontoNaConversa(lojas: readonly TaxasDoDesconto[], q: { descontoCentesimos: number | null; valorCentavos: number }): NaConversa {
  const link = { rotulo: 'Ver as taxas', rota: rotaDasTaxas() };
  const [varias, comConta] = [lojas.length > 1, lojas.filter((l) => l.credito && l.pix)];
  const falta = lojas
    .filter((l) => !l.credito || !l.pix)
    .map((l) => `${varias ? `${l.loja}: ` : ''}a taxa ${[!l.credito && 'do crédito à vista', !l.pix && 'do Pix'].filter(Boolean).join(' e a ')}`);
  if (!comConta.length) return { ok: true, link, dados: { falta, onde: ONDE_DIZER_A_TAXA, semConta: 'Sem as duas taxas não há conta: diga o que falta e onde, e não dê número nenhum.' } };

  const iguais = new Map<string, TaxasDoDesconto[]>();
  for (const l of comConta) iguais.set(`${l.credito!.centesimos}|${l.pix!.centesimos}`, [...(iguais.get(`${l.credito!.centesimos}|${l.pix!.centesimos}`) ?? []), l]);
  return {
    ok: true, link,
    dados: limpo({
      contas: [...iguais.values()].map((ls) => {
        const [l] = ls;
        const c = descontoNoPix(l.credito!.centesimos, l.pix!.centesimos, q.descontoCentesimos ?? 0, q.valorCentavos);
        const sobra = c.aindaSobraCentesimos;
        return limpo({
          lojas: varias && iguais.size > 1 ? ls.map((x) => x.loja) : null, credito: deOnde(l.credito!), pix: `${deOnde(l.pix!)} (${l.pix!.nome.toLowerCase()})`, trocarUmPeloOutroEconomiza: taxaEmTexto(c.economizaCentesimos),
          ...(q.descontoCentesimos === null
            ? { faltaDizer: 'de quanto seria o desconto' }
            : {
                desconto: taxaEmTexto(q.descontoCentesimos), pelaTaxaValeAPena: c.valeAPena ? 'sim' : 'não',
                numaVendaDe: { reais: reais(q.valorCentavos), economizaEmReais: reais(c.economizaCentavos), daDeDescontoEmReais: reais(c.daCentavos) },
              }),
          maiorDescontoQueAindaSobra: sobra === null ? 'nenhum: pela taxa, desconto nenhum deixa sobra' : taxaEmTexto(sobra),
        });
      }),
      falta,
      ...(falta.length ? { onde: ONDE_DIZER_A_TAXA } : {}),
      aVista: 'Com desconto no Pix, a informação precisa estar à vista de quem compra, no cardápio e no caixa.',
      outraConta: 'Receber na hora é outra vantagem, e só a pessoa sabe quanto vale para ela.',
    }),
  };
}
