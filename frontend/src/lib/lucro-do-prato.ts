// O LUCRO DE CADA PRATO (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-1 a LP-8 e LP-14; mig 645, só nuvem): o que a porta
// `/lucro-do-prato` devolve, e as frases de Delivery › Gestão do catálogo › "Lucro de cada prato". Dinheiro em centavos inteiros. As contas, o
// preço sugerido e as recusas são do servidor (V74): aqui só se lê, se junta e se diz. O `npm run check:lucro-do-prato` compara os dois lados.
import { comMaiuscula, diaBr, diaInteiro, emLista, emReais } from './conciliacao';

// ─── O que a porta devolve ───────────────────────────────────────────────────

/** Quem recebe a aba: o servidor recusa os outros, e responde ao gerente só o que ele tem para fazer (LP-14). */
export const VEEM_O_LUCRO: readonly string[] = ['presidente', 'gerente', 'suporte'];

export const LUGARES = ['balcao', 'cardapio', 'ifood', '99food'] as const;
export type Lugar = (typeof LUGARES)[number];
export const TIPOS = ['preju', 'vs', 'sp', 'pp', 'custo', 'vb', 'sem_tipo'] as const;
export type Tipo = (typeof TIPOS)[number];
export type Aplicativo = 'ifood' | '99food';
/** Os nomes e as frases de cada tipo e de cada lugar, que são os do servidor. */
export type Textos = { tipos: Record<Tipo, { nome: string; fazer: string }>; lugares: Record<Lugar, { nome: string; onde: string }> };

export type Conta = { preco: number; custo: number; taxa: number; imposto: number; entrega: number; sobra: number };
export type Falta = { motivo: 'sem_ficha' | 'ficha_vazia' | 'insumo' | 'combo' | 'zerado'; nomes: string[]; fichaId: string | null; ficha: string | null };
export type FonteDoCusto = 'manual' | 'combo' | 'ficha' | 'estoque';
export type Causa = { itemId: string; nome: string; dia: string; pct: number; contra?: 'custo'; certo?: boolean };
export type CustoQueMudou = { dia: string; de: number; para: number; causas: Causa[]; perdeEm: Lugar[] };
export type PrecoNoTempo = { subiu: string | null; desde: string; meses: number; aoMenos: boolean };
export type QueVolta = { mudanca: string; ate: string };
export type Sugestao =
  | { lugar: Lugar; de: number; para: number; deixa: number; volta: number; tambem: Lugar[] }
  | { lugar: Lugar; porque: 'demais' | 'promocao' };

export type LugarNaTela = { lugar: Lugar; preco: number; vendeu: number; conta: Omit<Conta, 'preco'> | null; sobrou: number | null };
export type PratoNaTela = {
  id: string;
  produtoId: string;
  variacao: boolean;
  nome: string;
  grupoId: string | null;
  grupo: string | null;
  tipo: Tipo;
  semCorte: 'poucos' | 'sem_venda' | null;
  vendeu: number;
  lugares: LugarNaTela[];
  semPreco: Lugar[];
  resumo: { sobrou: number; media: number; pior: Lugar; melhor: Lugar } | null;
  fonte: FonteDoCusto | null;
  falta: Falta | null;
  promocao: boolean;
  sugestao: Sugestao | null;
  mudou: (CustoQueMudou & { aperta: boolean }) | null;
  preco: PrecoNoTempo;
  adiadoAte: string | null;
  volta: QueVolta | null;
  noCardapio: boolean;
  destaque: boolean;
};

export type Pedido =
  | { como: 'prejuizo' | 'apertou' | 'pouco' | 'parado'; prato: string }
  | { como: 'reajuste'; quantos: number; nomes: string[] };
export type TotalNaTela = { lugar: Lugar; vendeu: number; vendas: number; sobrou: number; deCadaCem: number | null };
export type TaxaNaTela = { pct: number; de: 'vendas' | 'pix_cardapio' | 'maquininha'; semTaxa: string[] };
export type ForaDaConta = {
  vendas: { aplicativo: number; variacao: number; semLoja: number; foraDoCardapio: number };
  semPreco: string[];
  parados: string[];
};
export type Tarefa =
  | { tipo: 'ficha'; prato: string; produtoId: string; nome: string; falta: Falta }
  | { tipo: 'nota'; itemId: string; insumo: string; dia: string; subiuPct: number | null };

export type TelaDoLucro = {
  vista: 'lucro';
  hoje: string;
  de: string;
  ate: string;
  lojas: { id: string; nome: string }[];
  precoDeTodas: boolean;
  textos: Textos;
  mostrarTipos: boolean;
  pode: { mudar: boolean };
  totais: { lugares: TotalNaTela[]; vendas: number; sobrou: number };
  perde: { prato: string; nome: string; lugar: Lugar; cada: number; vendeu: number; outros: number } | null;
  pedem: Pedido[];
  pedemMais: number;
  pratos: PratoNaTela[];
  semCusto: number;
  fora: ForaDaConta;
  taxas: { loja: string; salvas: boolean; balcao: TaxaNaTela; cardapio: TaxaNaTela }[];
  tarefas: Tarefa[] | null;
};
export type TelaDoGerente = { vista: 'gerente'; hoje: string; loja: string; tarefas: Tarefa[] };

/** O preço GRAVADO de um lugar. Nulo só existe no cardápio digital: em branco, ele segue o do balcão. */
export type Gravacao = { prato: string; lugar: Lugar; de: number | null; para: number | null };
export type Pedida = Omit<Gravacao, 'de'>;
export type Efeito = { lugar: Lugar; de: number; para: number; antes: Conta | null; depois: Conta | null; volta: number | null };
export type PlanoDoPrato = {
  prato: string;
  nome: string;
  efeitos: Efeito[];
  volta: number | null;
  naPromocao: boolean;
  soNoRegem: Lugar[];
  gravar: Gravacao[];
};
export type Previa = { pratos: PlanoDoPrato[]; quantos: number; volta: number | null; frase: string; voltaAte: string };
export type NaoVolta = 'voltou' | 'mudou_depois' | 'saiu' | 'sem_o_aplicativo' | 'promocao' | 'prazo' | 'e_volta';
export type PrecoDaMudanca = Gravacao & { nome: string; volta: 'da' | NaoVolta; porque: string | null };
export type Mudanca = {
  id: string;
  em: string;
  quem: string | null;
  voltaDe: string | null;
  voltaAte: string;
  podemVoltar: number;
  precos: PrecoDaMudanca[];
};
export type PreviaDaVolta = Previa & { em: string; quem: string | null; ficam: PrecoDaMudanca[] };
export type ComoFoi = 'indo' | 'foi' | 'nao_foi';
export type NaLoja = { loja: string | null; como: ComoFoi; frase: string | null };
export type NoAplicativo = { como: ComoFoi | 'so_no_regem' | 'mudou_depois'; frase: string | null; lojas: NaLoja[] };
export type PrecoVisto = PrecoDaMudanca & { aplicativo: NoAplicativo | null };
export type MudancaVista = Omit<Mudanca, 'precos'> & { precos: PrecoVisto[] };

export type Inflacao = { lugar: string; mes: string; centesimos: number; nome: string; onde: string; porque: 'sem_cidade' | 'sem_indice' | 'lojas_diferentes' | null };
export type DoReajuste = PlanoDoPrato & { preco: PrecoNoTempo };
export type Reajuste = { inflacao: Inflacao | null; pratos: DoReajuste[]; voltaAte: string };

export const LIMITES_DO_CUSTO = [5, 10, 15] as const;
/** Em centavos: abaixo disso, o Regem mostra o que a operadora cobrou e não põe a reclamação na lista. */
export const RECLAMAR_DESDE = [0, 2_000, 5_000] as const;
export const CONSUMO_ACIMA = [10, 20, 30] as const;
/** `inflacao`: 'cidade', 'pais' ou o código de uma região. */
export type AjustesDoLucro = {
  avisarPrejuizo: boolean;
  limiteCusto: (typeof LIMITES_DO_CUSTO)[number];
  mostrarTipos: boolean;
  inflacao: string;
  gerenteVe: boolean;
  conferirVales: boolean;
  reclamarDesde: (typeof RECLAMAR_DESDE)[number];
  avisarAntecipacao: boolean;
  consumoAcima: (typeof CONSUMO_ACIMA)[number];
  aguaSemanal: boolean;
  somarQuedas: boolean;
};
export type AjustesLidos = { valores: AjustesDoLucro; deFabrica: AjustesDoLucro; regioes: { codigo: string; nome: string }[] };
/** O que a peça de ajustes guarda: a escolha de uma lista é texto na tela. */
export const ajustesNaTela = (a: AjustesDoLucro): Record<string, string | boolean> => ({ ...a, limiteCusto: String(a.limiteCusto), reclamarDesde: String(a.reclamarDesde), consumoAcima: String(a.consumoAcima) });
const SAO_NUMEROS: readonly string[] = ['limiteCusto', 'reclamarDesde', 'consumoAcima'] satisfies (keyof AjustesDoLucro)[];
/** Só o que mudou vai à porta (V16): dois presidentes na tela não desfazem um o do outro. */
export const corpoDosAjustes = (valores: Record<string, unknown>, mudaram: readonly string[]): Partial<AjustesDoLucro> =>
  Object.fromEntries(mudaram.map((chave) => [chave, SAO_NUMEROS.includes(chave) ? Number(valores[chave]) : valores[chave]]));

// ─── Os números ──────────────────────────────────────────────────────────────

const CASAS = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
/** O que vende por peso sai em fração: "12,35". */
export const emUnidades = (n: number): string => CASAS.format(n);
export const plural = (n: number, um: string, varios: string): string => `${emUnidades(n)} ${n === 1 ? um : varios}`;
/** "A", "A e B", "A, B, C e mais 2". */
export const ate3 = (nomes: readonly string[]): string => (nomes.length > 3 ? `${nomes.slice(0, 3).join(', ')} e mais ${nomes.length - 3}` : emLista(nomes));
/** O preço gravado: em branco no cardápio digital, ele é o do balcão. */
export const precoGravado = (centavos: number | null): string => (centavos === null ? 'igual ao balcão' : emReais(centavos));

const QUANDO = { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' } as const;
/** O instante de uma mudança, na hora da loja: "05/01, 14:32". */
export const quando = (em: string): string => new Date(em).toLocaleString('pt-BR', QUANDO);

// ─── O alto da tela ──────────────────────────────────────────────────────────

export const deQuando = (t: Pick<TelaDoLucro, 'de' | 'ate' | 'hoje' | 'lojas'>): string =>
  `Últimos 30 dias, de ${diaBr(t.de, t.hoje)} a ${diaBr(t.ate, t.hoje)} · ${t.lojas.length > 1 ? 'todas as lojas' : (t.lojas[0]?.nome ?? 'a loja')}`;

const vendeuEm30 = (n: number): string => (n > 0 ? `${n === 1 ? 'Foi 1' : `Foram ${emUnidades(n)}`} em 30 dias.` : 'Ninguém pediu em 30 dias.');

export function faixaDoPrejuizo(p: NonNullable<TelaDoLucro['perde']>, textos: Textos): { titulo: string; texto: string } {
  const outros = p.outros > 0 ? ` ${p.outros === 1 ? 'Mais 1 prato dá' : `Mais ${p.outros} pratos dão`} prejuízo: a lista mostra todos.` : '';
  return { titulo: `${p.nome} dá prejuízo ${textos.lugares[p.lugar].onde}`, texto: `A loja perde ${emReais(p.cada)} em cada um. ${vendeuEm30(p.vendeu)}${outros}` };
}

/** O preço que o servidor sugere: "De R$ 28,90 para R$ 35,90: volta R$ 352,64 por mês, se vender igual". */
export function textoDaSugestao(s: Sugestao): string {
  if ('porque' in s) return s.porque === 'demais' ? 'O preço teria de subir demais de uma vez: comece pela ficha técnica.' : 'É a promoção que tira a sobra: reveja o preço dela em Cadastros › Cardápio.';
  return `De ${emReais(s.de)} para ${emReais(s.para)}: ${s.volta > 0 ? `volta ${emReais(s.volta)} por mês, se vender igual` : `passa a deixar ${emReais(s.deixa)} em cada um`}.`;
}

const contaNo = (p: PratoNaTela, lugar: Lugar): LugarNaTela['conta'] => p.lugares.find((l) => l.lugar === lugar)?.conta ?? null;
/** Quanto a loja perde em cada um, no pior lugar. */
const perdeEmCada = (p: PratoNaTela): string => emReais(-(p.resumo ? (contaNo(p, p.resumo.pior)?.sobra ?? 0) : 0));

export type LinhaDoQuadro = { chave: string; titulo: string; texto: string; prato: string | null };
/** Uma linha de "O que pede você". Nula quando o prato saiu da lista entre uma leitura e outra. */
export function linhaDoPedido(pedido: Pedido, t: Pick<TelaDoLucro, 'pratos' | 'textos' | 'hoje'>): LinhaDoQuadro | null {
  if (pedido.como === 'reajuste')
    return { chave: 'reajuste', titulo: `${plural(pedido.quantos, 'produto não sobe', 'produtos não sobem')} há um ano`, texto: `${ate3(pedido.nomes)}.`, prato: null };
  const p = t.pratos.find((x) => x.id === pedido.prato);
  if (!p?.resumo) return null;
  const linha = (titulo: string, texto: string): LinhaDoQuadro => ({ chave: `${pedido.como} ${p.id}`, titulo, texto, prato: p.id });
  if (pedido.como === 'parado') return linha(p.nome, `Deixa ${emReais(p.resumo.media)} em cada um, e quase ninguém pede.`);
  const onde = `${p.nome} ${t.textos.lugares[p.sugestao?.lugar ?? p.resumo.pior].onde}`;
  const sugestao = p.sugestao ? textoDaSugestao(p.sugestao) : 'Abra a conta dele.';
  // Com o preço novo na frase, o prejuízo já está dito na faixa; sem ele, a frase tem de dizer por que o prato está aqui.
  if (pedido.como === 'prejuizo' && !(p.sugestao && 'para' in p.sugestao)) return linha(onde, `A loja perde ${perdeEmCada(p)} em cada um. ${sugestao}`);
  return linha(onde, pedido.como === 'apertou' && p.mudou ? `${causaCurta(p.mudou, t.hoje)} ${sugestao}` : sugestao);
}

export const textoDoTotal = (t: Pick<TotalNaTela, 'deCadaCem'>): string =>
  t.deCadaCem === null ? 'Nada vendido em 30 dias' : `De cada ${emReais(10_000)} vendidos, ${t.deCadaCem < 0 ? 'faltam' : 'sobram'} ${emReais(Math.abs(t.deCadaCem))}`;

/** As lojas em que a taxa ainda é a de referência: ninguém salvou Taxas e margem. */
export const semTaxasSalvas = (t: Pick<TelaDoLucro, 'taxas'>): string[] => t.taxas.filter((x) => !x.salvas).map((x) => x.loja);
/** As formas de pagamento que foram pela taxa da maquininha, porque a loja não disse a delas. */
export const formasSemTaxa = (t: Pick<TelaDoLucro, 'taxas'>): string[] => [...new Set(t.taxas.flatMap((x) => [...x.balcao.semTaxa, ...x.cardapio.semTaxa]))];

/** O que não entrou na conta, uma linha para cada motivo; vazia quando entrou tudo. */
export function oQueFicouDeFora(f: ForaDaConta): string[] {
  const { aplicativo, variacao, semLoja, foraDoCardapio } = f.vendas;
  const vendidas = (n: number) => plural(n, 'unidade vendida', 'unidades vendidas');
  return [
    f.semPreco.length ? `Sem preço no Regem: ${ate3(f.semPreco)}. Preencha em "Produtos e preços".` : '',
    f.parados.length ? `Não estão à venda em nenhum lugar: ${ate3(f.parados)}.` : '',
    aplicativo > 0 ? `${vendidas(aplicativo)} num aplicativo de que o Regem não tem o preço.` : '',
    variacao > 0 ? `${vendidas(variacao)} com variação num aplicativo: lá o Regem tem um preço só para o produto.` : '',
    foraDoCardapio > 0 ? `${vendidas(foraDoCardapio)} de produto que saiu do cardápio.` : '',
    semLoja > 0 ? `${vendidas(semLoja)} em venda que não diz a loja.` : '',
  ].filter(Boolean);
}

// ─── A lista ─────────────────────────────────────────────────────────────────

export type TomDoTipo = 'critico' | 'aviso' | 'info' | 'neutro' | 'ok';
export const TOM_DO_TIPO: Record<Tipo, TomDoTipo> = { preju: 'critico', vs: 'aviso', sp: 'info', pp: 'neutro', custo: 'aviso', vb: 'ok', sem_tipo: 'neutro' };

/** Quanto sobra em cada um, do pior lugar ao melhor; um valor só quando todo lugar deixa o mesmo, e nenhum sem o custo. */
export function faixaDaSobra(p: PratoNaTela): string[] {
  if (!p.resumo) return [];
  const [pior, melhor] = [p.resumo.pior, p.resumo.melhor].map((l) => contaNo(p, l)?.sobra ?? 0);
  return pior === melhor ? [emReais(pior)] : [emReais(pior), emReais(melhor)];
}
/** "Menos no iFood"; nula quando todo lugar deixa o mesmo. */
export const menosOnde = (p: PratoNaTela, textos: Textos): string | null =>
  p.resumo && contaNo(p, p.resumo.pior)?.sobra !== contaNo(p, p.resumo.melhor)?.sobra ? `Menos ${textos.lugares[p.resumo.pior].onde}` : null;

/** As situações que filtram. Sem os quatro tipos (o ajuste do presidente), só o que se vê sem comparar. */
export const situacoesDaLista = (mostrarTipos: boolean): Tipo[] => (mostrarTipos ? ['preju', 'vs', 'sp', 'pp', 'custo', 'vb', 'sem_tipo'] : ['preju', 'custo']);

// ─── O custo que falta ───────────────────────────────────────────────────────

export function oQueFalta(f: Falta): string {
  if (f.motivo === 'sem_ficha') return 'Falta a ficha técnica';
  if (f.motivo === 'ficha_vazia') return 'A ficha técnica está vazia';
  if (f.motivo === 'zerado') return 'O custo está em zero';
  return `Falta o custo de ${ate3(f.nomes)}${f.motivo === 'combo' ? ', que vai no combo' : ''}`;
}
/** Onde se preenche: a ficha pelo nome dela, o insumo no estoque, ou o produto no cardápio. */
export function ondePreencher(f: Falta): { rotulo: string; href: string; dica: string } {
  if (f.ficha) return { rotulo: 'Abrir a ficha', href: `/fichas?busca=${encodeURIComponent(f.ficha)}`, dica: 'Em Estoque › Fichas técnicas.' };
  if (f.motivo === 'insumo') return { rotulo: 'Abrir o estoque', href: '/operacao?aba=produtos', dica: 'O custo entra pela nota de compra, ou pelo ajuste em Estoque › Produtos.' };
  if (f.motivo === 'combo') return { rotulo: 'Abrir o cardápio', href: '/produtos', dica: 'Complete cada parte do combo em Cadastros › Cardápio.' };
  if (f.motivo === 'zerado') return { rotulo: 'Abrir o cardápio', href: '/produtos', dica: 'O custo se corrige no produto, em Cadastros › Cardápio.' };
  return { rotulo: 'Abrir o cardápio', href: '/produtos', dica: 'Escolha a ficha técnica do produto em Cadastros › Cardápio. A ficha nova se cria em Estoque › Fichas técnicas.' };
}

/** As tarefas do gerente: o que falta fazer para a conta ficar certa, sem dizer quanto custa. */
export function textoDaTarefa(t: Tarefa, hoje: string): { chave: string; titulo: string; texto: string } {
  if (t.tipo === 'ficha') return { chave: `ficha ${t.prato}`, titulo: `Completar ${t.falta.ficha ? 'a ficha' : 'o cadastro'}: ${t.nome}`, texto: `${oQueFalta(t.falta)}.` };
  return {
    chave: `nota ${t.itemId} ${t.dia}`, titulo: `Conferir ${t.insumo} na nota de ${diaBr(t.dia, hoje)}`,
    texto: t.subiuPct ? `O preço subiu ${emUnidades(t.subiuPct)}% de uma nota para a outra.` : 'Confira o preço e a quantidade dessa nota.',
  };
}

// ─── A gaveta do prato ───────────────────────────────────────────────────────

const PORQUE_SEM_CORTE = {
  poucos: 'O grupo dele tem menos de 3 pratos com o custo: não dá para comparar.',
  sem_venda: 'Nada do grupo dele vendeu em 30 dias: não dá para comparar.',
} as const;

export function topoDoPrato(p: PratoNaTela, textos: Textos): { tom: TomDoTipo; titulo: string; texto: string } {
  if (!p.resumo) return { tom: 'aviso', titulo: textos.tipos.custo.nome, texto: `${p.falta ? `${oQueFalta(p.falta)}. ` : ''}Sem o custo, não dá para dizer quanto sobra.` };
  if (p.tipo === 'preju') return { tom: 'critico', titulo: `Dá prejuízo ${textos.lugares[p.resumo.pior].onde}`, texto: `A loja perde ${perdeEmCada(p)} em cada um.` };
  const sobrou = p.vendeu > 0 ? `Sobraram ${emReais(p.resumo.sobrou)} em 30 dias.` : 'Ninguém pediu em 30 dias.';
  if (p.tipo === 'sem_tipo') return { tom: 'neutro', titulo: sobrou, texto: p.semCorte ? PORQUE_SEM_CORTE[p.semCorte] : '' };
  return { tom: p.tipo === 'pp' ? 'info' : TOM_DO_TIPO[p.tipo], titulo: textos.tipos[p.tipo].nome, texto: sobrou };
}

const DE_ONDE_VEM_O_CUSTO: Record<FonteDoCusto, string> = {
  ficha: 'Custo da ficha hoje', manual: 'Custo digitado no cadastro', combo: 'Soma das partes do combo hoje', estoque: 'Custo do produto no estoque hoje',
};
/** O custo de cada lugar pode mudar com a loja que mais vende lá: aí são dois números. */
export function textoDoCusto(p: Pick<PratoNaTela, 'fonte' | 'lugares'>): string | null {
  const custos = p.lugares.flatMap((l) => (l.conta ? [l.conta.custo] : []));
  if (!p.fonte || !custos.length) return null;
  const [menor, maior] = [Math.min(...custos), Math.max(...custos)];
  return `${DE_ONDE_VEM_O_CUSTO[p.fonte]}: ${menor === maior ? emReais(menor) : `de ${emReais(menor)} a ${emReais(maior)}`}.`;
}

/** "Carne subiu 14% na nota de 29/12". Quando nenhuma nota subiu contra a anterior, o que se sabe é que o custo do insumo subiu com ela. */
export function textoDaCausa(c: Causa, hoje: string): string {
  const subiu = `subiu${c.pct > 0 ? ` ${emUnidades(c.pct)}%` : ''}`;
  const texto = c.contra === 'custo' ? `O custo de ${c.nome} no estoque ${subiu} com a nota de ${diaBr(c.dia, hoje)}` : `${c.nome} ${subiu} na nota de ${diaBr(c.dia, hoje)}`;
  return `${texto}${c.certo ? ' (já conferida)' : ''}`;
}
const causaCurta = (m: Pick<CustoQueMudou, 'causas' | 'dia'>, hoje: string): string => {
  const [c] = m.causas;
  return c ? `${c.nome} subiu na nota de ${diaBr(c.dia, hoje)}.` : `O custo subiu em ${diaBr(m.dia, hoje)}.`;
};

/** "Subiu pela última vez em 06/04/2026" ou, quando a trilha não alcança, "Não sobe desde, pelo menos, 11/11/2026". */
export const quandoSubiu = (p: PrecoNoTempo): { rotulo: string; valor: string } =>
  p.subiu ? { rotulo: 'Subiu pela última vez em', valor: diaInteiro(p.subiu) } : { rotulo: 'Não sobe desde', valor: `${p.aoMenos ? 'pelo menos ' : ''}${diaInteiro(p.desde)}` };
export const haQuanto = (p: PrecoNoTempo): string => (p.meses < 1 ? 'Menos de 1 mês' : `${plural(p.meses, 'mês', 'meses')}${p.aoMenos ? ' ou mais' : ''}`);

/** O endereço com que um aviso do Mister abre a aba e, com o prato, a gaveta dele. */
export function lerOEndereco(busca: string): { aba: boolean; prato: string | null } {
  const p = new URLSearchParams(busca);
  const aba = p.get('aba') === 'lucro';
  return { aba, prato: aba ? p.get('prato') || null : null };
}

// ─── Mudar o preço ───────────────────────────────────────────────────────────

const sobraOuPerde = (c: Conta | null): string => (c ? `, e ${c.sobra < 0 ? 'perde' : 'sobra'} ${emReais(Math.abs(c.sobra))}` : '');
const naConta = (e: Efeito): string => `de ${emReais(e.de)} para ${emReais(e.para)}`;

/** O que o preço novo faz, linha a linha: hoje, como fica, quanto volta e o que muda nos outros lugares. */
export function linhasDaPrevia(plano: PlanoDoPrato, lugar: Lugar, textos: Textos): { rotulo: string; valor: string }[] {
  const e = plano.efeitos.find((x) => x.lugar === lugar);
  const outros = plano.efeitos.filter((x) => x.lugar !== lugar);
  const linhas: { rotulo: string; valor: string }[] = [];
  if (e) {
    linhas.push({ rotulo: 'Hoje', valor: `${emReais(e.de)}${sobraOuPerde(e.antes)}` });
    if (e.depois) linhas.push({ rotulo: e.depois.sobra < 0 ? 'Continua perdendo' : 'Passa a deixar', valor: `${emReais(Math.abs(e.depois.sobra))} em cada um` });
  }
  if (plano.volta !== null) linhas.push({ rotulo: 'Se vender igual', valor: textoDaVolta(plano.volta) });
  linhas.push({ rotulo: 'Nos outros lugares', valor: outros.length ? outros.map((x) => `${comMaiuscula(textos.lugares[x.lugar].onde)}, ${naConta(x)}`).join('. ') : 'Não muda' });
  return linhas;
}
export const textoDaVolta = (volta: number): string =>
  volta === 0 ? 'Não muda nada no mês: ninguém pediu em 30 dias' : `${volta > 0 ? 'Volta' : 'Perde'} ${emReais(Math.abs(volta))} por mês`;

/** O que a prévia avisa antes: a promoção que continua valendo, o aplicativo aonde o preço não chega, e o que segue o preço do balcão. */
export function avisosDaPrevia(planos: readonly PlanoDoPrato[], textos: Textos, seguemOBalcao: readonly string[]): string[] {
  const nomes = (p: readonly PlanoDoPrato[]) => ate3(p.map((x) => x.nome));
  const naPromocao = planos.filter((p) => p.naPromocao);
  const so = (['ifood', '99food'] as const).map((lugar) => ({ lugar, deles: planos.filter((p) => p.soNoRegem.includes(lugar)) })).filter((x) => x.deles.length);
  return [
    naPromocao.length ? `${nomes(naPromocao)}: está em promoção no cardápio digital, e o cliente continua pagando o preço dela.` : '',
    ...so.map((x) => `${nomes(x.deles)}: o preço ${textos.lugares[x.lugar].onde} fica só no Regem, porque falta o código PDV ou a marca do aplicativo no cadastro.`),
    seguemOBalcao.length && planos.some((p) => p.gravar.some((g) => g.lugar === 'balcao')) ? `${comMaiuscula(emLista(seguemOBalcao))} ${seguemOBalcao.length > 1 ? 'mostram' : 'mostra'} o preço do balcão, e ${seguemOBalcao.length > 1 ? 'mudam' : 'muda'} junto.` : '',
  ].filter(Boolean);
}

/** De quanto para quanto, em cada lugar: junta os lugares em que é igual. "No salão e no cardápio digital: de R$ 22,00 para R$ 23,50". */
export function deParaPorLugar(precos: readonly Gravacao[], textos: Textos): string[] {
  const iguais = new Map<string, Lugar[]>();
  for (const lugar of LUGARES)
    for (const g of precos.filter((x) => x.lugar === lugar)) {
      const texto = `de ${precoGravado(g.de)} para ${precoGravado(g.para)}`;
      iguais.set(texto, [...(iguais.get(texto) ?? []), lugar]);
    }
  return [...iguais].map(([texto, lugares]) => `${comMaiuscula(emLista(lugares.map((l) => textos.lugares[l].onde)))}: ${texto}`);
}

export const quantosPratos = (gs: readonly Pick<Gravacao, 'prato'>[]): number => new Set(gs.map((g) => g.prato)).size;
/** O que a pessoa escreve quando são vários: "mudar 6". A mesma régua da porta: maiúscula e espaço a mais não contam. */
export const fraseDe = (verbo: 'mudar' | 'voltar', quantos: number): string => `${verbo} ${quantos}`;
export const escreveu = (dita: string, certa: string): boolean => dita.trim().toLowerCase().replace(/\s+/g, ' ') === certa;

export type CorpoDaMudanca = { chave: string; mudancas: Gravacao[]; frase?: string; pin?: string };
/** A lista exata da prévia, com o preço que a pessoa viu. A frase só vai quando são vários. */
export const corpoDaMudanca = (gravar: readonly Gravacao[], chave: string, frase: string, pin: string): CorpoDaMudanca => ({
  chave, mudancas: gravar.map(({ prato, lugar, de, para }) => ({ prato, lugar, de, para })), ...(quantosPratos(gravar) > 1 ? { frase: frase.trim() } : {}), ...(pin ? { pin } : {}),
});

export type ChaveDaLista = { lista: string; chave: string };
/** A chave deste toque. A mesma lista repete a de antes: a resposta que se perdeu não muda duas vezes. Outra lista ganha uma nova. */
export function chaveDaLista(antes: ChaveDaLista | null, gravar: readonly Gravacao[], nova: () => string): ChaveDaLista {
  const lista = JSON.stringify(gravar.map((g) => [g.prato, g.lugar, g.de, g.para]).sort());
  return antes?.lista === lista ? antes : { lista, chave: nova() };
}

/** As recusas que querem dizer "a tela ficou velha": lê de novo e mostra a conta de agora. */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'PRECO_MUDOU', 'VOLTA_MUDOU', 'PRATO_NAO_ENCONTRADO', 'MUDANCA_NAO_ENCONTRADA', 'LUGAR_SEM_PRECO', 'PRECO_DA_VARIACAO', 'CHAVE_USADA',
]);

export type PrecoDeAgora = { prato: string; nome: string; lugar: Lugar; agora: number | null; porque?: string | null };
/** O que veio com a recusa: cada preço como está agora. Fora do formato, nada. */
export function precosDaRecusa(details: unknown): PrecoDeAgora[] {
  if (!Array.isArray(details)) return [];
  return details.filter((d): d is PrecoDeAgora => !!d && typeof d.nome === 'string' && LUGARES.includes(d.lugar) && (d.agora === null || typeof d.agora === 'number'));
}
export const comoEstaAgora = (p: PrecoDeAgora, textos: Textos): string => `${p.nome} ${textos.lugares[p.lugar].onde}: agora ${precoGravado(p.agora)}`;

// ─── Depois de mudar ─────────────────────────────────────────────────────────

/** Ainda há preço a caminho de um aplicativo: a tela relê. */
export const temIndo = (m: Pick<MudancaVista, 'precos'>): boolean => m.precos.some((p) => p.aplicativo?.como === 'indo');

/** O que já vale no Regem, sem esperar ninguém. */
export function noRegem(precos: readonly Gravacao[], textos: Textos): string {
  const la = LUGARES.filter((l) => (l === 'balcao' || l === 'cardapio') && precos.some((p) => p.lugar === l));
  return la.length ? `${comMaiuscula(emLista(la.map((l) => textos.lugares[l].onde)))}, já vale.` : 'No Regem, já está guardado.';
}

const O_APP: Record<Aplicativo, { o: string; ao: string }> = { ifood: { o: 'O iFood', ao: 'ao iFood' }, '99food': { o: 'A 99', ao: 'à 99' } };
export type LinhaDoAplicativo = { tom: 'ok' | 'info' | 'aviso' | 'critico'; texto: string };
export type ResultadoNoAplicativo = { app: Aplicativo; nome: string; linhas: LinhaDoAplicativo[] };

/** Por que não entrou. O preço vai a cada loja que tem o aplicativo: com mais de uma, a frase diz em qual foi. */
function porqueNaoEntrou({ como, frase, lojas }: NoAplicativo, naFalta: string): string[] {
  const delas = lojas.length > 1 ? lojas.filter((l) => l.como === como) : [];
  return delas.length ? delas.map((l) => `${l.loja ? `${l.loja}: ` : ''}${l.frase ?? naFalta}`) : [frase ?? naFalta];
}

/** O que cada aplicativo fez com os preços: quantos já estão lá, quantos estão a caminho, e cada um que não entrou, com o motivo. */
export function nosAplicativos(precos: readonly PrecoVisto[], textos: Textos): ResultadoNoAplicativo[] {
  return (['ifood', '99food'] as const).flatMap((app): ResultadoNoAplicativo[] => {
    const la = precos.filter((p) => p.lugar === app && p.aplicativo);
    if (!la.length) return [];
    const { o, ao } = O_APP[app];
    const um = la.length === 1;
    const com = (como: NoAplicativo['como']) => la.filter((p) => p.aplicativo!.como === como);
    const [foi, indo] = [com('foi').length, com('indo').length];
    const linhas: LinhaDoAplicativo[] = [];
    if (foi) linhas.push({ tom: 'ok', texto: um ? `${o} já tem o preço novo.` : `${plural(foi, 'preço novo já está lá', 'preços novos já estão lá')}.` });
    if (indo) linhas.push({ tom: 'info', texto: um ? `O preço novo está indo ${ao}.` : `${plural(indo, 'preço está', 'preços estão')} a caminho.` });
    for (const [como, tom] of [['nao_foi', 'critico'], ['so_no_regem', 'aviso'], ['mudou_depois', 'info']] as const)
      for (const p of com(como)) for (const porque of porqueNaoEntrou(p.aplicativo!, `${o} não aceitou o preço.`)) linhas.push({ tom, texto: `${um ? '' : `${p.nome}. `}${porque}` });
    return [{ app, nome: textos.lugares[app].nome, linhas }];
  });
}

/** "Escondidinho", ou "3 produtos". */
export const nomeDaMudanca = (precos: readonly Pick<PrecoDaMudanca, 'prato' | 'nome'>[]): string => {
  const quantos = new Set(precos.map((p) => p.prato)).size;
  return quantos === 1 ? precos[0].nome : plural(quantos, 'produto', 'produtos');
};
/** Os preços de uma mudança, prato a prato. */
export function porPrato<T extends Gravacao & { nome: string }>(precos: readonly T[]): { prato: string; nome: string; precos: T[] }[] {
  const pratos = new Map<string, { prato: string; nome: string; precos: T[] }>();
  for (const p of precos) {
    if (!pratos.has(p.prato)) pratos.set(p.prato, { prato: p.prato, nome: p.nome, precos: [] });
    pratos.get(p.prato)!.precos.push(p);
  }
  return [...pratos.values()];
}

// ─── O reajuste do ano ───────────────────────────────────────────────────────

/** "2026-11" vira "novembro de 2026". */
const mesPorExtenso = (mes: string): string => new Date(`${mes}-01T12:00:00Z`).toLocaleDateString('pt-BR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const PORQUE_DO_PAIS = {
  sem_cidade: 'Ainda não sei em que cidade a loja fica. Usei a média do país.',
  sem_indice: 'O IBGE não calcula a inflação da sua cidade. Usei a média do país.',
  lojas_diferentes: 'As lojas ficam em regiões diferentes, e o preço é um só. Usei a média do país.',
} as const;
/** "Comer fora subiu 6,79% em São Paulo em 12 meses, até novembro de 2026." e, quando ficou a do país sem ninguém pedir, por quê. */
export function textoDaInflacao(i: Inflacao): string {
  const pct = (i.centesimos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `Comer fora subiu ${pct}% ${i.onde} em 12 meses, até ${mesPorExtenso(i.mes)}.${i.porque ? ` ${PORQUE_DO_PAIS[i.porque]}` : ''}`;
}
/** Os marcados: a lista que vai, quantos são e quanto volta. */
export function marcados(pratos: readonly DoReajuste[], quais: ReadonlySet<string>): { gravar: Gravacao[]; quantos: number; volta: number } {
  const deles = pratos.filter((p) => quais.has(p.prato));
  return { gravar: deles.flatMap((p) => p.gravar), quantos: deles.length, volta: deles.reduce((n, p) => n + (p.volta ?? 0), 0) };
}
