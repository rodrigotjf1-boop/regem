// COMPRAS PRONTAS (fase F1; protótipo `mockups/regem-compras-e-fornecedores.html`, CF-1 a CF-15; mig 623, só nuvem): os corpos que a
// porta `/compras-prontas` devolve e as regras puras das telas (Estoque › Pedidos, Estoque › Preços, Configurações › Compras e "Quando
// entrega" no cadastro do fornecedor). O envio mora em `envio-ao-fornecedor.ts`; a cotação, em `cotacoes.ts`; o que chegou diferente, em
// `diferencas-da-entrega.ts`; e o fornecedor, em `fornecedores-das-compras.ts`. As contas e as frases são do servidor (V74): aqui só se
// junta, se ordena o que a pessoa escreveu e se diz o que falta. O `npm run check:compras-prontas` compara as listas daqui com as da porta.
import { quemPediu, type DoEnvio, type EnvioNaTela } from './envio-ao-fornecedor';

// ─── Quem vê ─────────────────────────────────────────────────────────────────

/** Os perfis da porta `/compras-prontas` (o suporte entra como quem ele atende). */
export const VEEM_AS_COMPRAS: readonly string[] = ['presidente', 'gerente', 'supervisao', 'suporte'];
export const veAsCompras = (categoria: string | null): boolean => VEEM_AS_COMPRAS.includes(categoria ?? '');
/** Quem manda mensagem ao fornecedor. O teto do dia e os ajustes do presidente ainda podem segurar, e quem diz é a porta. */
export const mandaAoFornecedor = (categoria: string | null): boolean => veAsCompras(categoria) && categoria !== 'supervisao';

// ─── Os pedidos prontos ──────────────────────────────────────────────────────

export type PedidoNaLista = {
  id: string;
  numero: number;
  versao: number;
  loja: { id: string; nome: string };
  fornecedor: { id: string; nome: string };
  produtos: string[];
  entrega: { dia: string; hora: string | null };
  /** `texto`: "Mande até hoje, 15:00". */
  limite: { dia: string; hora: string | null; passou: boolean; texto: string };
  /** Nulo para quem não vê valores. */
  totalCentavos: number | null;
  semPreco: number;
  mexido: boolean;
  /** Quem manda, quem já pediu ao presidente e a mensagem que não fechou o pedido. */
  envio: DoEnvio;
};
export type OQueFalta = {
  fornecedores: { quantos: number; nomes: string[] };
  /** Nenhum fornecedor tem o dia ainda. */
  comeco: { semMinimo: number; semFicha: number } | null;
};
export type ListaDosProntos = {
  ligado: boolean;
  conta: { em: string | null; proxima: string | null; falhou: boolean } | null;
  pedidos: PedidoNaLista[];
  falta: OQueFalta | null;
  /** O último envio de cada pedido que já está em Estoque › Pedidos e ainda não chegou. Vem também com a conta desligada. */
  enviados: EnvioNaTela[];
};

export type ItemDoPedido = {
  itemId: string;
  nome: string;
  embalagens: number;
  daConta: number;
  inteira: boolean;
  embalagem: string;
  quantidade: string;
  noEstoque: string | null;
  tem: string;
  acaba: string;
  dura: string;
  conta: string;
  saidas: string | null;
  avisos: string[];
  quemMudou: string | null;
  marca: string | null;
  marcas: string[];
  precoCentavos: number | null;
  totalCentavos: number | null;
  /** O frete que veio com o preço da cotação: soma no total do pedido, e não no do produto. */
  freteCentavos: number | null;
};
export type PedidoNaGaveta = Omit<PedidoNaLista, 'fornecedor' | 'produtos'> & {
  situacao: string;
  /** O preço e a quantidade de algum produto vieram da cotação: não há conta do Regem para onde voltar. */
  daCotacao: boolean;
  fechado: string | null;
  listaId: string | null;
  fornecedor: { id: string; nome: string; contato: string | null; telefone: string | null; email: string | null };
  chega: string;
  contaEm: string;
  quemMexeu: { nome: string | null; quando: string } | null;
  eventos: string[];
  itens: ItemDoPedido[];
  /** O pedido leva plástico que a lei do lugar não deixa entregar ao cliente. */
  plastico: AvisoDoPlastico | null;
};
/** O que a lei do lugar diz do plástico que vai no pedido: uma parte para cada lei. */
export type AvisoDoPlastico = { titulo: string; partes: { itens: string; regra: string; norma: string; url: string | null }[] };
export type QuantoDoItem = { itemId: string; embalagens: number };
export type MarcaDoItem = { itemId: string; marca: string };

// ─── Os preços ───────────────────────────────────────────────────────────────

export type SituacaoDoPreco = 'subiu' | 'aos_poucos' | 'barato' | 'um_so' | 'sem_novidade';
export type PrecoNaLista = {
  itemId: string;
  nome: string;
  fornecedor: string | null;
  ultima: { preco: string; de: string };
  mudou: { texto: string; antes: string | null };
  mercado: { texto: string; de: string };
  aConfirmar: boolean;
  situacoes: SituacaoDoPreco[];
  porQue: string;
  aviso: string | null;
};
export type ListaDosPrecos = { precos: PrecoNaLista[]; semPrecoNovo: string | null; semMercado: string | null };

export type FonteDoMercado = 'semanal' | 'ceasa';
export type ProdutoProposto = { fonte: FonteDoMercado; chave: string; nome: string; preco: string };
export type PrecoNaGaveta = {
  itemId: string;
  nome: string;
  fornecedor: string | null;
  por: string;
  topo: { tom: 'critico' | 'aviso' | 'ouro' | 'ok'; titulo: string; texto: string };
  situacoes: SituacaoDoPreco[];
  notas: { dia: string; preco: string; mudou: string; parte: number; fornecedor: string | null; aCaminho: boolean }[];
  tambem: string | null;
  mercado: {
    ligado: { nome: string; quem: string } | null;
    dispensado: string | null;
    antes: { preco: string; de: string } | null;
    agora: { preco: string; de: string } | null;
    mudou: string | null;
    dica: string | null;
    propostas: ProdutoProposto[];
  };
  pratos: {
    onde: string;
    linhas: { nome: string; loja: string | null; leva: string; vende: string; custo: { antes: string; agora: string }; sobra: { antes: string; agora: string } }[];
    outros: string | null;
  } | null;
  mes: { aMais: { rotulo: string; valor: string | null; conta: string } | null; peso: { valor: string; conta: string }; quemVende: string };
  umSo: string | null;
};
export type ProcuraNoMercado = { produtos: ProdutoProposto[]; mais: boolean };

// ─── Os ajustes e a entrega do fornecedor ────────────────────────────────────

export type MandarPor = 'email' | 'whatsapp' | 'so_email';
export type ResponderEm = '2h' | '4h' | '1d';
export type AjustesDasCompras = {
  deixarPronto: boolean;
  janelaSemanas: number;
  contarEventos: boolean;
  avisarAcimaPontos: number;
  altasSeguidas: number;
  /** Zero: sem teto, e todo pedido pede o PIN. */
  tetoDiaCentavos: number;
  gerenteManda: boolean;
  mandarPor: MandarPor;
  responderEm: ResponderEm;
  cotarCom: number;
  /** Abaixo disto, a diferença fica anotada e entra na próxima cobrança. Zero: qualquer valor. */
  cobrarDeCentavos: number;
  pedirLicenca: boolean;
};
export type AjustesLidos = { valores: AjustesDasCompras; deFabrica: AjustesDasCompras };
export type EntregaDoFornecedor = {
  versao: number;
  dias: number[];
  entregaAs: string | null;
  pedeAte: string | null;
  quem: string | null;
  em: string | null;
  telefone: string | null;
  /** O dia em que ele disse que aceita receber pelo WhatsApp da loja. `vale`: o telefone do cadastro ainda é o daquele dia. */
  aceite: { em: string; quem: string | null; vale: boolean } | null;
};

// ─── Frases ──────────────────────────────────────────────────────────────────

/** "a, b e c" */
export const emLista = (l: readonly string[]): string => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);
const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
export const reaisDe = (centavos: number): string => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
export const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const NOMES_NA_LINHA = 3;
/** Os primeiros nomes, e quantos mais: um pedido de 40 produtos não vira uma parede de texto. */
export function produtosNaLinha(nomes: readonly string[]): string {
  const resto = nomes.length - NOMES_NA_LINHA;
  return resto > 0 ? `${nomes.slice(0, NOMES_NA_LINHA).join(', ')} e mais ${resto}` : emLista(nomes);
}

/** O valor de vários pedidos, dizendo o que ficou fora dele. Nulo para quem não vê valores. */
export function totalDosProntos(pedidos: readonly Pick<PedidoNaLista, 'totalCentavos' | 'semPreco'>[]): string | null {
  if (!pedidos.length || pedidos.some((p) => p.totalCentavos === null)) return null;
  const fora = pedidos.reduce((s, p) => s + p.semPreco, 0);
  return `${reaisDe(pedidos.reduce((s, p) => s + (p.totalCentavos ?? 0), 0))}${fora ? `, fora ${plural(fora, 'produto sem preço de nota', 'produtos sem preço de nota')}` : ''}`;
}

// ─── A faixa de cima de Estoque › Pedidos ────────────────────────────────────

export type LinhaDoQueFalta = { chave: 'fornecedor' | 'minimo' | 'ficha'; titulo: string; onde: string };
export type FaixaDosProntos =
  | { tipo: 'comeco'; titulo: string; texto: string; linhas: LinhaDoQueFalta[] }
  | { tipo: 'nada'; titulo: string; texto: string }
  | { tipo: 'prontos'; titulo: string; linhas: { id: string; nome: string; texto: string; passou: boolean }[] };

const QUANTAS = ['', 'uma coisa', 'duas coisas', 'três coisas'];

/** Uma faixa só, a que mais importa: o que mandar; sem nada a mandar, o que falta para começar; com tudo em dia, que não há o que pedir. */
export function faixaDosProntos(l: ListaDosProntos): FaixaDosProntos | null {
  if (!l.ligado) return null;
  if (l.pedidos.length) {
    const total = totalDosProntos(l.pedidos);
    const variasLojas = new Set(l.pedidos.map((p) => p.loja.id)).size > 1;
    return {
      tipo: 'prontos',
      titulo: `${plural(l.pedidos.length, 'pedido pronto', 'pedidos prontos')}${total ? ` · ${total}` : ''}`,
      linhas: l.pedidos.map((p) => ({
        id: p.id, nome: variasLojas ? `${p.fornecedor.nome}, ${p.loja.nome}` : p.fornecedor.nome,
        texto: [`${minuscula(p.limite.texto)}.`, quemPediu(p.envio.pediu)].filter(Boolean).join(' '), passou: p.limite.passou,
      })),
    };
  }
  const linhas = oQueFaltaPreencher(l.falta);
  if (linhas.length)
    return {
      tipo: 'comeco',
      titulo: `${linhas.length === 1 ? 'Falta' : 'Faltam'} ${QUANTAS[linhas.length]} para ele montar o pedido`,
      texto: `Sem ${linhas.length === 1 ? 'ela' : 'elas'}, os pedidos continuam como hoje: você escolhe o produto e a quantidade.`,
      linhas,
    };
  // Antes da primeira conta não há o que afirmar.
  if (!l.conta?.em) return null;
  return {
    tipo: 'nada',
    titulo: 'Nada a pedir hoje',
    texto: `Nenhum pedido precisa sair nos próximos dois dias.${l.conta.proxima ? ` Refaço a conta ${l.conta.proxima}.` : ''}`,
  };
}

export function oQueFaltaPreencher(falta: OQueFalta | null): LinhaDoQueFalta[] {
  if (!falta?.comeco) return [];
  const { fornecedores, comeco } = falta;
  // Sem fornecedor nenhum ligado a insumo, a conta também não sai: é a primeira coisa que falta.
  const linhas: LinhaDoQueFalta[] = [
    {
      chave: 'fornecedor',
      titulo: fornecedores.quantos ? `O dia de entrega de ${plural(fornecedores.quantos, 'fornecedor', 'fornecedores')}` : 'O fornecedor de cada insumo, com o dia de entrega',
      onde: 'Em Cadastros › Fornecedores',
    },
  ];
  if (comeco.semMinimo) linhas.push({ chave: 'minimo', titulo: `O mínimo de ${plural(comeco.semMinimo, 'insumo', 'insumos')}`, onde: 'Em Estoque › Produtos' });
  if (comeco.semFicha)
    linhas.push({ chave: 'ficha', titulo: `A ficha técnica de ${plural(comeco.semFicha, 'produto', 'produtos')}`, onde: 'É dela que sai o consumo por dia' });
  return linhas;
}

/** Já há fornecedor com dia de entrega, e estes ainda não têm: uma linha só, sem alarme. */
export function semDiaDeEntrega(falta: OQueFalta | null): string | null {
  if (!falta || falta.comeco || !falta.fornecedores.quantos) return null;
  const { quantos, nomes } = falta.fornecedores;
  const quem = quantos > nomes.length ? `${nomes.join(', ')} e mais ${quantos - nomes.length}` : emLista(nomes);
  return `Sem dia de entrega no cadastro: ${quem}. ${quantos === 1 ? 'Os pedidos dele seguem' : 'Os pedidos deles seguem'} como hoje.`;
}

// ─── A gaveta do pedido ──────────────────────────────────────────────────────

/** Em zero, o produto continua na gaveta, em "Ficou de fora", com o motivo. */
export const vaiNoPedido = (i: Pick<ItemDoPedido, 'embalagens'>): boolean => i.embalagens > 0;
/** A marca que vai: a que a pessoa escolheu ou a da última compra, se o cadastro ainda a tem. */
export const marcaQueVai = (i: Pick<ItemDoPedido, 'itemId' | 'marca' | 'marcas'>, escolhidas: Readonly<Record<string, string>>): string => {
  const m = escolhidas[i.itemId] || i.marca || '';
  return i.marcas.includes(m) ? m : '';
};
export const faltamMarcas = (itens: readonly ItemDoPedido[], escolhidas: Readonly<Record<string, string>>): ItemDoPedido[] =>
  itens.filter((i) => vaiNoPedido(i) && i.marcas.length > 0 && !marcaQueVai(i, escolhidas));

/** Por que o produto não vai: a pessoa tirou, e a conta pedia; ou o que tem dá até a entrega seguinte. */
export function porQueFicouDeFora(i: Pick<ItemDoPedido, 'daConta' | 'embalagem' | 'quemMudou' | 'tem' | 'dura'>): string {
  if (i.daConta > 0) return `${i.quemMudou ? `${i.quemMudou} tirou` : 'Tirado'} do pedido. A conta pede ${noCampo(i.daConta)} (${i.embalagem}).`;
  return `Tem ${i.tem}. ${i.dura}.`;
}

/** De onde saiu o total, o frete que está nele e o que ficou fora por não ter preço. */
export function deOndeSaiOTotal(p: Pick<PedidoNaGaveta, 'daCotacao' | 'semPreco' | 'itens'>): string {
  const vao = p.itens.filter(vaiNoPedido);
  const frete = vao.reduce((s, i) => s + (i.freteCentavos ?? 0), 0);
  const preco = !p.daCotacao ? 'Pelos preços da última nota' : vao.length === 1 ? 'Pelo preço da cotação' : 'Pelos preços da cotação e da última nota';
  const fora = p.semPreco ? `. ${p.semPreco === 1 ? 'Um produto ficou fora: não tem' : `${p.semPreco} produtos ficaram fora: não têm`} preço de nota` : '';
  return `${preco}${frete ? `, com ${reaisDe(frete)} de frete` : ''}${fora}`;
}

/** O botão diz por onde a mensagem abre: pelo contato que o cadastro tem. */
export function rotuloDeAbrir(f: Pick<PedidoNaGaveta['fornecedor'], 'telefone' | 'email'>): string {
  if (f.telefone) return 'Abrir no meu WhatsApp';
  return f.email ? 'Abrir no meu e-mail' : 'Fazer o pedido';
}

/** Como a quantidade aparece no campo: sem ponto de milhar, com a vírgula de casa decimal. */
export const noCampo = (n: number): string => String(n).replace('.', ',');

/** Mais que isto é dedo a mais no teclado (o teto da porta). */
export const MAX_EMBALAGENS = 100_000;
/**
 * O que a pessoa escreveu num campo de quantidade. "1.200" é mil e duzentos, e "1,5" é um e meio; vazio é não escolher, e a tela pede o
 * número em vez de supor zero.
 */
export function lerQuantidade(texto: string, inteira: boolean, ate = MAX_EMBALAGENS): { valor: number } | { erro: string } {
  const t = texto.replace(/\s/g, '');
  if (!t) return { erro: 'Escreva a quantidade. Para não pedir, use 0.' };
  const milhar = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t);
  const normal = (milhar ? t.replace(/\./g, '') : t).replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(normal)) return { erro: 'Escreva só o número.' };
  const valor = Number(normal);
  if (inteira && !Number.isInteger(valor)) return { erro: 'Aqui só vai número inteiro.' };
  if (Math.round(valor * 1000) / 1000 !== valor) return { erro: 'Até três casas depois da vírgula.' };
  if (valor > ate) return { erro: `Até ${ate.toLocaleString('pt-BR')}.` };
  return { valor };
}

export type Mudancas = { itens: QuantoDoItem[]; erros: Record<string, string>; ficaVazio: boolean };
/** O que mudou em relação ao pedido da tela: só isso vai à porta. `ficaVazio`: tudo em zero é não pedir desta vez. */
export function mudancasDoPedido(itens: readonly Pick<ItemDoPedido, 'itemId' | 'embalagens' | 'inteira'>[], escritos: Readonly<Record<string, string>>): Mudancas {
  const m: Mudancas = { itens: [], erros: {}, ficaVazio: true };
  for (const i of itens) {
    const lido = i.itemId in escritos ? lerQuantidade(escritos[i.itemId], i.inteira) : { valor: i.embalagens };
    if ('erro' in lido) m.erros[i.itemId] = lido.erro;
    else if (lido.valor !== i.embalagens) m.itens.push({ itemId: i.itemId, embalagens: lido.valor });
    if ('erro' in lido || lido.valor > 0) m.ficaVazio = false;
  }
  return m;
}

/** O pedido de agora, que a recusa por versão velha traz junto. */
export function pedidoDaRecusa(details: unknown): PedidoNaGaveta | null {
  const p = (details as { pedido?: PedidoNaGaveta } | null | undefined)?.pedido;
  return p && typeof p === 'object' && Array.isArray(p.itens) ? p : null;
}
/** Os produtos que a porta diz que estão sem marca, com as marcas que o cadastro tem agora. */
export function semMarcaDaRecusa(details: unknown): MarcasDeAgora[] {
  const itens = (details as { itens?: Partial<MarcasDeAgora>[] } | null | undefined)?.itens;
  return Array.isArray(itens) ? itens.flatMap((i) => (i?.itemId && Array.isArray(i.marcas) && i.marcas.length ? [{ itemId: i.itemId, marcas: i.marcas }] : [])) : [];
}
export type MarcasDeAgora = { itemId: string; marcas: string[] };
/** O cadastro ganhou marcas depois de a gaveta abrir: sem elas, a tela pediria uma escolha sem mostrar o campo. */
export const comAsMarcasDeAgora = (p: PedidoNaGaveta, deAgora: readonly MarcasDeAgora[]): PedidoNaGaveta => ({
  ...p,
  itens: p.itens.map((i) => ({ ...i, marcas: deAgora.find((x) => x.itemId === i.itemId)?.marcas ?? i.marcas })),
});

// ─── Estoque › Preços ────────────────────────────────────────────────────────

/** As situações, na ordem da tela, com o nome e a cor de cada uma. As do servidor são as mesmas. */
export const SITUACOES_DO_PRECO: readonly { id: SituacaoDoPreco; rotulo: string; tom: 'critico' | 'aviso' | 'info' | 'neutro' }[] = [
  { id: 'subiu', rotulo: 'Subiu demais', tom: 'aviso' },
  { id: 'aos_poucos', rotulo: 'Subindo aos poucos', tom: 'aviso' },
  { id: 'barato', rotulo: 'Barato demais', tom: 'critico' },
  { id: 'um_so', rotulo: 'Um fornecedor só', tom: 'info' },
  { id: 'sem_novidade', rotulo: 'Sem novidade', tom: 'neutro' },
];
export const situacaoDoPreco = (id: SituacaoDoPreco) => SITUACOES_DO_PRECO.find((s) => s.id === id) ?? SITUACOES_DO_PRECO[SITUACOES_DO_PRECO.length - 1];

/** "4 preços pedem um olhar", com a frase de cada um. */
export function faixaDosPrecos(precos: readonly PrecoNaLista[]): { titulo: string; linhas: { itemId: string; nome: string; texto: string }[] } | null {
  const linhas = precos.flatMap((p) => (p.aviso ? [{ itemId: p.itemId, nome: p.nome, texto: p.aviso }] : []));
  return linhas.length ? { titulo: `${plural(linhas.length, 'preço pede', 'preços pedem')} um olhar`, linhas } : null;
}

// ─── Configurações › Compras ─────────────────────────────────────────────────

export const JANELAS = [2, 4, 8] as const;
export const PONTOS = [3, 5, 10] as const;
export const ALTAS = [0, 3, 5] as const;
export const OPCOES_DA_JANELA = JANELAS.map((n) => ({ v: String(n), rotulo: `Últimas ${n} semanas` }));
export const OPCOES_DOS_PONTOS = PONTOS.map((n) => ({ v: String(n), rotulo: `${n} pontos` }));
export const OPCOES_DAS_ALTAS = ALTAS.map((n) => ({ v: String(n), rotulo: n ? `A partir da ${n}ª seguida` : 'Não avisar' }));

/** Em centavos; zero é sem teto. */
export const TETOS = [0, 100_000, 250_000, 500_000] as const;
export const COTAR_COM = [2, 3] as const;
/** Em centavos; zero é qualquer valor. */
export const COBRAR_DE = [0, 2_000, 5_000] as const;
const ROTULO_DO_CANAL: Readonly<Record<MandarPor, string>> = {
  email: 'E-mail, e WhatsApp se não houver',
  whatsapp: 'WhatsApp, e e-mail se não houver',
  so_email: 'Só e-mail',
};
const ROTULO_DO_PRAZO: Readonly<Record<ResponderEm, string>> = { '2h': '2 horas', '4h': '4 horas', '1d': '1 dia' };
const opcoesDe = (rotulos: Readonly<Record<string, string>>) => Object.entries(rotulos).map(([v, rotulo]) => ({ v, rotulo }));
export const rotuloDoTeto = (centavos: number): string => reaisDe(centavos).replace(/,00$/, '');
export const OPCOES_DO_TETO = TETOS.map((n) => ({ v: String(n), rotulo: n ? rotuloDoTeto(n) : 'Sem teto: sempre com o PIN' }));
export const OPCOES_DO_CANAL = opcoesDe(ROTULO_DO_CANAL);
export const OPCOES_DO_PRAZO = opcoesDe(ROTULO_DO_PRAZO);
export const OPCOES_DE_COTAR = COTAR_COM.map((n) => ({ v: String(n), rotulo: `Até ${n} fornecedores` }));
export const OPCOES_DE_COBRAR = COBRAR_DE.map((n) => ({ v: String(n), rotulo: n ? rotuloDoTeto(n) : 'Qualquer valor' }));

type NaTela = Record<string, string | number | boolean>;
/** O que vai à porta como número: a seleção da tela guarda texto. */
const NUMEROS: readonly string[] = ['janelaSemanas', 'avisarAcimaPontos', 'altasSeguidas', 'tetoDiaCentavos', 'cotarCom', 'cobrarDeCentavos'];
export const ajustesNaTela = (a: AjustesDasCompras): NaTela => ({
  deixarPronto: a.deixarPronto,
  janelaSemanas: String(a.janelaSemanas),
  contarEventos: a.contarEventos,
  tetoDiaCentavos: String(a.tetoDiaCentavos),
  gerenteManda: a.gerenteManda,
  avisarAcimaPontos: String(a.avisarAcimaPontos),
  altasSeguidas: String(a.altasSeguidas),
  cotarCom: String(a.cotarCom),
  cobrarDeCentavos: String(a.cobrarDeCentavos),
  pedirLicenca: a.pedirLicenca,
  mandarPor: a.mandarPor,
  responderEm: a.responderEm,
});
/** Só o que mudou vai à porta (V16): dois presidentes na tela não desfazem um o do outro. */
export function corpoDosAjustes(valores: NaTela, mudaram: readonly string[]): Partial<AjustesDasCompras> {
  const corpo: NaTela = {};
  for (const chave of mudaram) if (chave in valores) corpo[chave] = NUMEROS.includes(chave) ? Number(valores[chave]) : valores[chave];
  return corpo as Partial<AjustesDasCompras>;
}
/** Subir ou tirar o teto deixa mais dinheiro sair sem o PIN: a porta pede o PIN para mudar. */
export const mudouOTeto = (corpo: Partial<AjustesDasCompras>): boolean => corpo.tetoDiaCentavos !== undefined;

// ─── "Quando entrega", no cadastro do fornecedor ─────────────────────────────

/** Como está agora, na recusa de quem salvou por cima de outra pessoa. */
export function entregaDaRecusa(details: unknown): EntregaDoFornecedor | null {
  const e = (details as { entrega?: EntregaDoFornecedor } | null | undefined)?.entrega;
  return e && Array.isArray(e.dias) ? e : null;
}

/** De segunda a domingo, como a semana da loja; o número é o da porta (0 = domingo). */
export const DIAS_DA_SEMANA = [1, 2, 3, 4, 5, 6, 0].map((dia) => ({ dia, nome: DIAS[dia] }));

/** "Segunda, quarta e sexta, às 08:00. O pedido vai até a véspera, às 16:00." */
export function entregaPorExtenso(e: Pick<EntregaDoFornecedor, 'dias' | 'entregaAs' | 'pedeAte'>): string {
  if (!e.dias.length) return 'Sem dia de entrega: o pedido dele não sai pronto.';
  const dias = emLista(DIAS_DA_SEMANA.filter((d) => e.dias.includes(d.dia)).map((d) => d.nome));
  return `${maiuscula(dias)}${e.entregaAs ? `, às ${e.entregaAs}` : ''}. O pedido vai até a véspera${e.pedeAte ? `, às ${e.pedeAte}` : ''}.`;
}
export const mesmaEntrega = (a: Pick<EntregaDoFornecedor, 'dias' | 'entregaAs' | 'pedeAte'>, b: Pick<EntregaDoFornecedor, 'dias' | 'entregaAs' | 'pedeAte'>): boolean =>
  [...a.dias].sort().join() === [...b.dias].sort().join() && (a.entregaAs || null) === (b.entregaAs || null) && (a.pedeAte || null) === (b.pedeAte || null);
