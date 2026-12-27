import { arredondarEstoque } from '../../common/conversao-unidade';
import { diasEntre, somarDias } from '../perfil-cliente/calendario-regra';
import type { Agora } from './compras-prontas.comum';
import type { FornecedorQueEntrega } from './insumos-da-loja.leitura';
import {
  arred, contaDoInsumo, extrasDosEventos, jaPedidoAte, quandoPedir,
  type Base, type Conta, type Consumo, type Embalagem, type Evento, type Extra, type PedidoAberto, type Quando, type Uso,
} from './quanto-pedir';

// O QUE FAZER COM CADA RASCUNHO quando a conta da loja é refeita. Só regra, sem banco: quem lê e grava é `conta-da-loja.service.ts`.
//
//  • um rascunho aberto por fornecedor e loja, com TODOS os insumos que a loja compra dele: o que não precisa pedir fica com zero, e a
//    tela diz por quê;
//  • o rascunho nasce quando a hora de pedir está chegando (`ANTECEDENCIA`), e um por entrega: virou pedido, ou a pessoa disse que não
//    pede desta vez, o próximo só no dia da entrega;
//  • ninguém mexeu: a conta nova passa por cima, e ele se fecha sozinho quando a hora passa ou quando nada mais falta;
//  • alguém mexeu: as quantidades ficam como a pessoa deixou. A conta ao lado se atualiza, o insumo novo entra com zero, e ele só se
//    fecha depois do dia da entrega;
//  • está preso (a mensagem dele está saindo, ou não se sabe se foi): nada muda até o dia da entrega, e nada dele entra em outro;
//  • cada insumo vale em um rascunho só: o que está num rascunho mexido não entra em outro (V148).

/** Quantos dias antes do último dia de pedir o rascunho aparece: dois, para o fim de semana não esconder o de segunda cedo. */
export const ANTECEDENCIA = 2;
/** A conta do dia: antes de a loja abrir, com o dia de ontem inteiro. */
export const HORA_DA_CONTA = '07:00';

/** O preço que o fornecedor disse na cotação, no dia `em`: vale até o pedido ir, e a nota seguinte não passa por cima. */
export type Cotado = { em: string; freteCentavos: number | null };

/** A conta como a pessoa a viu, guardada na linha. Os textos saem dela na hora de mostrar. */
export type ContaGuardada = {
  conta: Conta;
  extras: Extra[];
  /** Quantos dias entraram na média. */
  dias: number;
  /** O que saiu na janela, por origem. */
  saidas: { venda: number; producao: number; perda: number };
  /** Os pedidos abertos que a conta não usou: atrasados demais, ou sem loja. */
  naoContados: PedidoAberto[];
  /** A unidade do estoque de quando a conta foi feita. */
  unidade: string;
  /** Só na linha que veio de uma cotação. */
  cotado?: Cotado;
};

export type LinhaDoRascunho = {
  itemId: string;
  embalagens: number;
  quantidade: number;
  /** O que a conta pedia. Diferente de `embalagens`: alguém mudou. */
  embalagensDaConta: number;
  /** De uma embalagem: na última nota, ou o da cotação. */
  precoCentavos: number | null;
  marca: string | null;
  conta: ContaGuardada;
  mexidoEm: string | null;
  mexidoPorNome: string | null;
};

export type RascunhoAberto = {
  id: string;
  numero: number;
  versao: number;
  fornecedorId: string;
  entregaEm: string;
  entregaAs: string | null;
  seguinteEm: string;
  limiteDia: string;
  limiteHora: string | null;
  mexido: boolean;
  /** Há um envio de pé (`DE_PE`): o fornecedor pode já ter lido este pedido. */
  preso: boolean;
  linhas: LinhaDoRascunho[];
};

/** Um insumo com tudo o que a conta pede. */
export type InsumoDaConta = {
  id: string;
  unidade: string;
  saldo: number;
  minimo: number;
  /** De quem a loja compra (`fornecedorDeCostume`); nulo = ninguém sabe, e ele não entra em rascunho nenhum. */
  fornecedorId: string | null;
  embalagem: Embalagem;
  preco: number | null;
  marca: string | null;
  consumo: Consumo;
  saidas: ContaGuardada['saidas'];
  uso: Uso | null;
  pedidos: readonly PedidoAberto[];
};

export type OQueHa = {
  agora: Agora;
  base: Base;
  eventos: readonly Evento[];
  fornecedores: readonly FornecedorQueEntrega[];
  insumos: readonly InsumoDaConta[];
  abertos: readonly RascunhoAberto[];
  /** As entregas que já têm resposta (`entregaDe`): virou pedido, ou a pessoa disse que não pede desta vez. */
  resolvidas: ReadonlySet<string>;
};
export const entregaDe = (fornecedorId: string, dia: string): string => `${fornecedorId}|${dia}`;

export type Fechar = { id: string; situacao: 'passou' | 'sem_itens' | 'descartado' };
export type Gravar = {
  /** Nulo: rascunho novo, com número novo. */
  id: string | null;
  fornecedorId: string;
  quando: Quando;
  entregaAs: string | null;
  versao: number;
  linhas: LinhaDoRascunho[];
  totalCentavos: number;
};
export type Plano = { fechar: Fechar[]; gravar: Gravar[] };

/** A hora de pedir já passou? Sem hora combinada, vale o dia inteiro. */
export const passouDaHora = (q: Pick<Quando, 'limiteDia' | 'limiteHora'>, agora: Agora): boolean =>
  agora.dia > q.limiteDia || (agora.dia === q.limiteDia && !!q.limiteHora && agora.hora >= q.limiteHora);

/** O frete que veio com o preço da cotação, na linha que vai. */
export const freteDaLinha = (l: Pick<LinhaDoRascunho, 'embalagens' | 'conta'>): number => (l.embalagens > 0 ? (l.conta.cotado?.freteCentavos ?? 0) : 0);
/** A soma das linhas com preço, e o frete da cotação: é o que conta no teto do dia. */
export const totalDasLinhas = (linhas: readonly Pick<LinhaDoRascunho, 'embalagens' | 'precoCentavos' | 'conta'>[]): number =>
  linhas.reduce((n, l) => n + Math.round(l.embalagens * (l.precoCentavos ?? 0)) + freteDaLinha(l), 0);

/** Alguém pediu por outro caminho, ou a mercadoria chegou: quem for mandar precisa ver antes. */
export const mudouPorFora = (antes: Pick<Conta, 'jaPedido' | 'falta'>, agora: Pick<Conta, 'jaPedido' | 'falta'>): boolean =>
  agora.jaPedido > antes.jaPedido || (agora.falta <= 0 && antes.falta > 0);

/**
 * O mesmo, na hora de abrir o pedido, com o estoque de agora: chegou mercadoria, alguém pediu por outro caminho, o cadastro trocou a
 * unidade ou o produto saiu dele. A venda do dia não conta: ela só baixa o saldo, e a conta seguinte a traz.
 */
export function chegouOuPediram(
  l: Pick<LinhaDoRascunho, 'conta'>, agora: { unidade: string; saldo: number } | undefined, pedidos: readonly PedidoAberto[], hoje: string, volta: string,
): boolean {
  if (!agora || agora.unidade !== l.conta.unidade) return true;
  const antes = l.conta.conta;
  const jaPedido = jaPedidoAte(pedidos, hoje, volta).quanto;
  const chegou = Math.max(0, agora.saldo) - Math.max(0, antes.saldo);
  return mudouPorFora(antes, { jaPedido, falta: arred(antes.falta - chegou - (jaPedido - antes.jaPedido)) });
}

/** O que vai no pedido, em texto: mudou isto, mudou a versão. A ordem das linhas não conta. */
function oQueVai(entregaEm: string, linhas: readonly LinhaDoRascunho[]): string {
  const itens = linhas
    .filter((l) => l.embalagens > 0)
    .map((l) => [l.itemId, l.embalagens, l.conta.conta.embalagem.unidade, l.conta.conta.embalagem.fator, l.marca, l.precoCentavos].join('|'))
    .sort();
  return [entregaEm, ...itens].join('\n');
}

/** A linha de um insumo para uma entrega, como a conta a vê agora, na embalagem pedida. */
export function contarInsumo(h: Pick<OQueHa, 'agora' | 'base' | 'eventos'>, i: InsumoDaConta, quando: Quando, embalagem: Embalagem): LinhaDoRascunho {
  const jaPedido = jaPedidoAte(i.pedidos, h.agora.dia, quando.volta);
  const extras = i.uso ? extrasDosEventos(i.consumo, i.uso, h.eventos.filter((e) => e.dia < quando.volta), h.base) : [];
  const conta = contaDoInsumo({
    hoje: h.agora.dia, quando, consumo: i.consumo, uso: i.uso, extras, fechados: h.base.fechados, saldo: i.saldo, minimo: i.minimo, jaPedido: jaPedido.quanto,
    embalagem, preco: i.preco,
  });
  return {
    itemId: i.id,
    embalagens: conta.embalagens,
    quantidade: conta.quantidade,
    embalagensDaConta: conta.embalagens,
    precoCentavos: conta.precoCentavos,
    marca: i.marca,
    conta: { conta, extras, dias: i.uso?.dias ?? 0, saidas: i.saidas, naoContados: jaPedido.naoContados, unidade: i.unidade },
    mexidoEm: null,
    mexidoPorNome: null,
  };
}

export function planejar(h: OQueHa): Plano {
  const { agora } = h;
  const fechar: Fechar[] = [];
  const gravar: Gravar[] = [];
  const entregam = new Map(h.fornecedores.map((f) => [f.id, f]));
  const parados = new Map<string, RascunhoAberto>();
  const mexidos = new Map<string, RascunhoAberto>();
  const livres = new Map<string, RascunhoAberto>();
  for (const r of h.abertos) {
    if (r.preso && agora.dia <= r.entregaEm) parados.set(r.fornecedorId, r);
    else if (r.mexido && agora.dia <= r.entregaEm) mexidos.set(r.fornecedorId, r);
    else if (r.preso || r.mexido || (entregam.has(r.fornecedorId) && passouDaHora(r, agora))) fechar.push({ id: r.id, situacao: 'passou' });
    else if (!entregam.has(r.fornecedorId)) fechar.push({ id: r.id, situacao: 'descartado' });
    else livres.set(r.fornecedorId, r);
  }

  const insumos = new Map(h.insumos.map((i) => [i.id, i]));
  /** Quem a pessoa já pôs num pedido: vale ali, e em nenhum outro. */
  const presos = new Map<string, string>();
  for (const r of mexidos.values()) for (const l of r.linhas) if (l.embalagens > 0 && insumos.has(l.itemId)) presos.set(l.itemId, r.id);
  // O parado não é regravado: a linha dele fica no banco, também a de quantidade zero, e o insumo não cabe em outro.
  for (const r of parados.values()) for (const l of r.linhas) presos.set(l.itemId, r.id);
  const doFornecedor = (id: string, rascunho: string | null) =>
    h.insumos.filter((i) => (presos.has(i.id) ? presos.get(i.id) === rascunho : i.fornecedorId === id));

  // ── Os que alguém mexeu: a pessoa manda na quantidade, e a conta ao lado continua de agora ──
  for (const r of mexidos.values()) {
    const quando: Quando = { chega: r.entregaEm, volta: r.seguinteEm, limiteDia: r.limiteDia, limiteHora: r.limiteHora };
    const antes = new Map(r.linhas.map((l) => [l.itemId, l]));
    let porFora = false;
    const linhas = doFornecedor(r.fornecedorId, r.id).map((i): LinhaDoRascunho => {
      const l = antes.get(i.id);
      // A unidade do estoque trocada no cadastro: a quantidade de antes já não diz o que dizia. A linha volta à conta.
      if (l && l.conta.unidade !== i.unidade) {
        porFora ||= l.embalagens > 0;
        return contarInsumo(h, i, quando, i.embalagem);
      }
      // Insumo novo entra com zero: a pessoa já fechou o pedido dela, e a tela mostra o que a conta pediria.
      if (!l) return { ...contarInsumo(h, i, quando, i.embalagem), embalagens: 0, quantidade: 0 };
      const nova = contarInsumo(h, i, quando, l.conta.conta.embalagem);
      porFora ||= l.embalagens > 0 && mudouPorFora(l.conta.conta, nova.conta.conta);
      const { cotado } = l.conta;
      return {
        ...nova, embalagens: l.embalagens, quantidade: l.quantidade, marca: l.marca ?? nova.marca, mexidoEm: l.mexidoEm, mexidoPorNome: l.mexidoPorNome,
        ...(cotado ? { precoCentavos: l.precoCentavos, conta: { ...nova.conta, cotado } } : {}),
      };
    });
    const versao = r.versao + (porFora || oQueVai(r.entregaEm, linhas) !== oQueVai(r.entregaEm, r.linhas) ? 1 : 0);
    gravar.push({ id: r.id, fornecedorId: r.fornecedorId, quando, entregaAs: r.entregaAs, versao, linhas, totalCentavos: totalDasLinhas(linhas) });
  }

  // ── Os outros: a conta de agora inteira ──
  for (const f of h.fornecedores) {
    if (mexidos.has(f.id) || parados.has(f.id)) continue;
    const r = livres.get(f.id) ?? null;
    const quando = quandoPedir(f, agora);
    if (!quando || diasEntre(agora.dia, quando.limiteDia) > ANTECEDENCIA || h.resolvidas.has(entregaDe(f.id, quando.chega))) {
      if (r) fechar.push({ id: r.id, situacao: 'descartado' });
      continue;
    }
    const linhas = doFornecedor(f.id, null).map((i) => contarInsumo(h, i, quando, i.embalagem));
    if (!linhas.some((l) => l.embalagens > 0)) {
      if (r) fechar.push({ id: r.id, situacao: 'sem_itens' });
      continue;
    }
    const versao = r ? r.versao + (oQueVai(quando.chega, linhas) !== oQueVai(r.entregaEm, r.linhas) ? 1 : 0) : 1;
    gravar.push({ id: r?.id ?? null, fornecedorId: f.id, quando, entregaAs: f.entregaAs, versao, linhas, totalCentavos: totalDasLinhas(linhas) });
  }
  // O número novo sai na ordem de quem precisa ser mandado primeiro.
  const prazo = (g: Gravar) => `${g.quando.limiteDia} ${g.quando.limiteHora ?? '24:00'}`;
  gravar.sort((a, b) => (prazo(a) < prazo(b) ? -1 : prazo(a) > prazo(b) ? 1 : 0));
  return { fechar, gravar };
}

/** Quando a conta se refaz sozinha: às 07:00, ou assim que passar a hora de um rascunho. Dia e hora no relógio da loja. */
export function proximaConta(agora: Agora, limites: readonly Pick<Quando, 'limiteDia' | 'limiteHora'>[]): Agora {
  const daManha: Agora = agora.hora < HORA_DA_CONTA ? { dia: agora.dia, hora: HORA_DA_CONTA } : { dia: somarDias(agora.dia, 1), hora: HORA_DA_CONTA };
  const texto = (a: Agora) => `${a.dia} ${a.hora}`;
  return limites
    .flatMap((l) => (l.limiteHora ? [{ dia: l.limiteDia, hora: l.limiteHora }] : []))
    .filter((l) => texto(l) > texto(agora))
    .reduce((a, b) => (texto(b) < texto(a) ? b : a), daManha);
}

/** A quantidade no estoque do que a pessoa digitou em embalagens. */
export const quantidadeDe = (embalagens: number, e: Pick<Embalagem, 'fator'>): number => arredondarEstoque(embalagens * e.fator);

/** Caixa e fardo só vão inteiros; o que se compra solto, em quilo ou litro, aceita a vírgula. */
export const soInteira = (e: Pick<Embalagem, 'origem' | 'unidade'>): boolean => e.origem !== 'sem' || /^(unidade|por[cç][aã]o|fatia)/i.test(e.unidade.trim());

// ─── A pessoa muda as quantidades ────────────────────────────────────────────

export type Mudanca = { itemId: string; de: number; para: number };

/**
 * As linhas com as quantidades que a pessoa escreveu. `fora` e `quebradas` são as que não dão (o insumo não é deste rascunho; meia
 * caixa): com alguma, nada se grava. Sem nenhuma mudança, `mudancas` volta vazia.
 */
export function mudarQuantidades(
  linhas: readonly LinhaDoRascunho[], pedidas: readonly { itemId: string; embalagens: number }[], quem: { em: string; nome: string | null },
): { linhas: LinhaDoRascunho[]; mudancas: Mudanca[]; fora: string[]; quebradas: string[] } {
  const novas = new Map(pedidas.map((p) => [p.itemId, p.embalagens]));
  const daqui = new Set(linhas.map((l) => l.itemId));
  const mudancas: Mudanca[] = [];
  const quebradas: string[] = [];
  const mudadas = linhas.map((l) => {
    const para = novas.get(l.itemId);
    if (para === undefined || para === l.embalagens) return l;
    const e = l.conta.conta.embalagem;
    if (soInteira(e) && !Number.isInteger(para)) quebradas.push(l.itemId);
    mudancas.push({ itemId: l.itemId, de: l.embalagens, para });
    return { ...l, embalagens: para, quantidade: quantidadeDe(para, e), mexidoEm: quem.em, mexidoPorNome: quem.nome };
  });
  return { linhas: mudadas, mudancas, fora: pedidas.filter((p) => !daqui.has(p.itemId)).map((p) => p.itemId), quebradas };
}

/** O nome do pedido que nasce do rascunho: é o que aparece na lista e na mensagem ao fornecedor. */
export const nomeDoPedido = (r: { fornecedor: string; entregaEm: string; numero: number }): string =>
  `${r.fornecedor.trim()}, ${r.entregaEm.slice(8, 10)}/${r.entregaEm.slice(5, 7)} (nº ${r.numero})`;
