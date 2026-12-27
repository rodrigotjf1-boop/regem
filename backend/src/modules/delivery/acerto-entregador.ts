/* eslint-disable @typescript-eslint/no-explicit-any */
import { calcularCobranca } from '../entregador/cobranca';
import { modoEntrega, nomeDoCanal } from '../entregador/modo-entrega';
import { normalizarFormaPagamento } from '../../common/formas-pagamento-normaliza';
import { centavosDevidosNaPorta, pedidoSemCusto } from './valor-na-porta';
import { pedeCodigoNaEntrega } from './codigo-na-conclusao';

// O ACERTO DO ENTREGADOR COM A LOJA (frente 2, protótipo `mockups/regem-acerto-entregador.html`, aprovado em 07/12/2026).
//
// Cada pedido que saiu com o entregador e ainda não foi recebido (em rota ou entregue, de qualquer dia) é uma COMANDA do acerto.
// O que ele apresenta é o que cobrou na porta, forma por forma — a MESMA conta do app do entregador (`entregador/cobranca.ts`) —,
// mais o troco que a loja deu para levar (AE-1, AE-2): o pedido de R$ 55,00 com troco para R$ 100,00 apresenta R$ 100,00 em notas.
// No caixa de entregas entra só a venda (R$ 55,00); o troco volta para a gaveta de onde saiu, sem lançamento.
//
// Tudo aqui é conta pura (sem banco): a tela, o recebimento e o app do entregador leem a mesma linha. Dinheiro em CENTAVOS
// inteiros dentro das somas; reais (2 casas) só na saída.

/** Os grupos da soma por forma (AE-3). O "a combinar" fica fora do lote: "Conferir esta" abre a conferência de hoje. */
export type GrupoDaForma = 'dinheiro' | 'credito' | 'debito' | 'cartao' | 'vr' | 'va' | 'pix' | 'outro';

export const ORDEM_DOS_GRUPOS: GrupoDaForma[] = ['dinheiro', 'credito', 'debito', 'cartao', 'vr', 'va', 'pix', 'outro'];

export const ROTULO_DO_GRUPO: Record<GrupoDaForma, string> = {
  dinheiro: 'Dinheiro',
  credito: 'Crédito',
  debito: 'Débito',
  cartao: 'Cartão',
  vr: 'Vale-refeição',
  va: 'Vale-alimentação',
  pix: 'Pix na maquininha',
  outro: 'A combinar',
};

/**
 * A forma que o recebimento grava no pedido e no caixa de entregas. O fechamento do caixa lê pela chave de conferência
 * (`formaDoCaixa`): crédito e débito contam como "cartao", o vale-alimentação como ele mesmo.
 */
export const FORMA_DO_RECEBIMENTO: Record<Exclude<GrupoDaForma, 'outro'>, string> = {
  dinheiro: 'dinheiro',
  credito: 'cartão de crédito',
  debito: 'cartão de débito',
  cartao: 'cartao',
  vr: 'vale-refeição',
  va: 'vale-alimentação',
  pix: 'pix',
};

const VALE_ALIMENTACAO = /(vale.?alimenta|alimenta[cç][aã]o|food.?voucher|\bva\b)/;

/**
 * O grupo de uma forma de pagamento, pelo nome que veio do canal ou do cadastro ("Dinheiro", "CREDIT", "Cartão de débito",
 * "MEAL_VOUCHER", "Vale-alimentação", "pix"). O cartão sem crédito × débito no nome nem no detalhe do canal fica "Cartão" — o
 * Regem não adivinha (`normalizarFormaPagamento` dá crédito por padrão, e a soma do acerto mentiria).
 */
export function grupoDaForma(texto: unknown, raw?: any): GrupoDaForma {
  const s = String(texto ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!s) return 'outro';
  if (VALE_ALIMENTACAO.test(s)) return 'va';
  const { tipo } = normalizarFormaPagamento(s, raw);
  if (tipo === 'credito' || tipo === 'debito') {
    if (/(d[eé]bito|\bdebit\b)/.test(s)) return 'debito';
    if (/(cr[eé]dito|\bcredit\b)/.test(s)) return 'credito';
    const pay = Array.isArray(raw?.payments) ? raw.payments[0] : null;
    const det = String(pay?.cardSelected ?? pay?.externalId ?? '').toLowerCase();
    if (/d[eé]b/.test(det)) return 'debito';
    if (/cr[eé]d/.test(det)) return 'credito';
    return 'cartao';
  }
  if (tipo === 'dinheiro' || tipo === 'pix' || tipo === 'vr') return tipo;
  return 'outro'; // "online" na porta não existe; o resto é "a combinar"
}

const cent = (v: unknown) => Math.round((Number(v) || 0) * 100);
const reais = (c: number) => Number((c / 100).toFixed(2));

/** Uma forma dentro da comanda: a venda nela e, no dinheiro, o troco que a loja deu (o que ele apresenta = venda + troco). */
export interface ParteDaComanda {
  grupo: GrupoDaForma;
  rotulo: string;
  valor: number;
  troco: number;
  trocoPara: number | null;
  apresentar: number;
  bandeira: string | null;
}

/** Por que a comanda não entra no lote: a forma "a combinar" ou a conta da porta diferente da do caixa (V74). */
export type MotivoDeConferir = 'a_combinar' | 'valor_diferente';

export interface ComandaDoAcerto {
  pedidoId: string;
  numero: number | null;
  displayId: string | null;
  cliente: string | null;
  bairro: string | null;
  canal: string | null;
  status: string;
  despachadoEm: string | null;
  entregueEm: string | null;
  entregadorId: string | null;
  entregadorNome: string | null;
  partes: ParteDaComanda[];
  /** A venda na porta (o que entra no caixa de entregas). */
  aReceber: number;
  /** O troco que a loja deu para levar (volta para a gaveta, sem lançamento). */
  troco: number;
  /** O que o entregador apresenta: a venda mais o troco. */
  apresentar: number;
  /** Em rota e o cliente tem um código de entrega (o do Regem ou o do iFood/99): sem ele, a senha de um gerente (AE-7). */
  pedeCodigo: boolean;
  /** O código é do canal ("iFood", "99"), não o do Regem. */
  codigoDoCanal: string | null;
  aConferir: MotivoDeConferir | null;
  /** A impressão digital do que a tela mostra: o entregador, cada forma e o troco. O recebimento confere contra ela (V141). */
  versao: string;
}

const iso = (d: unknown): string | null => {
  if (!d) return null;
  const t = d instanceof Date ? d : new Date(String(d));
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};

/** As parcelas do canal como vieram (jsonb): lista, texto JSON ou nada. */
export function parcelasDo(p: any): any[] {
  const v = p?.pagamentos;
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try {
      const l = JSON.parse(v);
      return Array.isArray(l) ? l : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** O grupo de uma parcela do canal: o nome dela e, sem nome que diga, o meio gravado pela mudança do atendente (C14). */
function grupoDaParcela(x: any, raw: any): GrupoDaForma {
  const g = grupoDaForma(x?.rotulo ?? x?.forma, raw);
  return g === 'outro' && x?.meio ? grupoDaForma(x.meio, raw) : g;
}

/**
 * A comanda do acerto de UM pedido (a receber, que saiu). As formas na porta vêm das parcelas do canal (`pagamentos`, mig 241);
 * o pedido sem o detalhe tem uma forma só, a do pedido. O troco é do dinheiro (C14, FP-7): com o dinheiro entre outras formas,
 * ele vai na parte em dinheiro; sem parte em dinheiro, não há troco a devolver.
 */
export function comandaDoAcerto(p: any): ComandaDoAcerto {
  const c = calcularCobranca({ ...p, pagamentos: parcelasDo(p) });
  const naEntrega = parcelasDo(p).filter((x) => x && !(x.prepago === true || x.prepago === 'true'));
  const raw = p?.raw ?? null;
  let partes: ParteDaComanda[] = [];
  if (naEntrega.length) {
    partes = naEntrega
      .map((x) => {
        const grupo = grupoDaParcela(x, raw);
        return {
          grupo,
          rotulo: ROTULO_DO_GRUPO[grupo],
          valor: reais(cent(x?.valor)),
          troco: 0,
          trocoPara: null,
          apresentar: reais(cent(x?.valor)),
          bandeira: String(x?.bandeira ?? (naEntrega.length === 1 ? p?.bandeira ?? '' : '')).trim() || null,
        } as ParteDaComanda;
      })
      .filter((x) => x.valor > 0);
  } else if (c.aReceber > 0) {
    const grupo = grupoDaForma(p?.formaPagamento ?? p?.forma_pagamento, raw);
    partes = [
      {
        grupo,
        rotulo: ROTULO_DO_GRUPO[grupo],
        valor: reais(cent(c.aReceber)),
        troco: 0,
        trocoPara: null,
        apresentar: reais(cent(c.aReceber)),
        bandeira: String(p?.bandeira ?? '').trim() || null,
      },
    ];
  }
  // O troco que a loja deu: só na parte em dinheiro (a única, quando há outras formas — a mesma escolha do `calcularCobranca`).
  const emDinheiro = partes.filter((x) => x.grupo === 'dinheiro');
  if (c.troco != null && c.troco > 0 && emDinheiro.length === 1) {
    const d = emDinheiro[0];
    d.troco = reais(cent(c.troco));
    d.trocoPara = c.trocoPara != null ? reais(cent(c.trocoPara)) : null;
    d.apresentar = reais(cent(d.valor) + cent(d.troco));
  }
  const aReceberCent = partes.reduce((s, x) => s + cent(x.valor), 0);
  const trocoCent = partes.reduce((s, x) => s + cent(x.troco), 0);
  const status = String(p?.status ?? '');
  const modo = modoEntrega(p ?? {});
  const devidoCent = centavosDevidosNaPorta(p?.total, parcelasDo(p), p);
  const aConferir: MotivoDeConferir | null = partes.some((x) => x.grupo === 'outro')
    ? 'a_combinar'
    : aReceberCent !== devidoCent || !partes.length
      ? 'valor_diferente'
      : null;
  const entregadorId = p?.entregadorId ?? p?.entregador_id ?? null;
  return {
    pedidoId: String(p?.id ?? ''),
    numero: p?.numero != null ? Number(p.numero) : null,
    displayId: p?.displayId ?? p?.display_id ?? null,
    cliente: p?.clienteNome ?? p?.cliente_nome ?? null,
    bairro: p?.enderecoBairro ?? p?.endereco_bairro ?? null,
    canal: p?.canal ?? null,
    status,
    despachadoEm: iso(p?.despachadoEm ?? p?.despachado_em),
    entregueEm: iso(p?.entregueEm ?? p?.entregue_em),
    entregadorId: entregadorId ? String(entregadorId) : null,
    entregadorNome: p?.entregadorNome ?? p?.entregador_nome ?? null,
    partes,
    aReceber: reais(aReceberCent),
    troco: reais(trocoCent),
    apresentar: reais(aReceberCent + trocoCent),
    pedeCodigo: status === 'despachado' && pedeCodigoNaEntrega({ ...p, codigoEntrega: p?.codigoEntrega ?? p?.codigo_entrega }),
    codigoDoCanal: modo === 'propria_canal' ? nomeDoCanal(p?.canal) : null,
    aConferir,
    versao: versaoDaComanda(entregadorId ? String(entregadorId) : null, partes),
  };
}

/**
 * AE-8 ("Quem leva?"): o pedido só sai com um entregador escolhido? A régua é UMA — a do "Despachar" no servidor
 * (`exigirQuemLeva`) e a do que o KDS de despacho mostra (V74): a entrega é da loja (nem retirada, nem a plataforma levando), o
 * pedido não está pago e há algo a receber na porta. A loja sem nenhum entregador cadastrado despacha como sempre: isso o servidor
 * confere à parte (e a tela sabe pela lista de entregadores vazia).
 */
export function pedeQuemLeva(p: any): boolean {
  const modo = modoEntrega(p ?? {});
  if (modo === 'retirada' || modo === 'logistica_canal') return false;
  return p?.pago !== true && centavosDevidosNaPorta(p?.total, p?.pagamentos, p) > 0;
}

/**
 * A escolha do "Quem leva?" que trocaria quem já leu o QR do pedido (a reserva da fila, AE-8 — "Se o entregador ler o QR antes do
 * despacho, ele leva sem o diálogo"): quem leu está com o pedido na mão, e o débito iria para quem não levou. A recusa diz quem:
 * "Carlos leu o QR deste pedido e vai levá-lo." — sem o nome, "Alguém leu…".
 */
export function fraseJaTemQuemLeva(nome: string | null | undefined): string {
  const n = String(nome ?? '').trim();
  return `${n || 'Alguém'} leu o QR deste pedido e vai levá-lo.`;
}

/**
 * O pedido que saiu de graça vai marcado: sem a marca, "nada a receber" lia-se "Pago online" no KDS e no "Quem leva?" (pedido do
 * dono, 25/12/2026: "não tem custo, não tem forma de pagamento"). Só nele — a resposta dos outros segue como era.
 */
const marcaSemCusto = (p: any): { semCusto?: true } => (pedidoSemCusto(p) ? { semCusto: true } : {});

/** O cartão do pedido no KDS de despacho (AE-8): a MESMA comanda do acerto ("A receber: R$ 55,00 · Dinheiro · levar troco R$ 45,00"). */
export function aReceberNoDespacho(p: any): { pedeQuemLeva: boolean; aReceber: number; troco: number; formas: string[]; semCusto?: true } {
  const pede = pedeQuemLeva(p);
  // O pago não tem nada a receber, mesmo com a parcela "na entrega" gravada antes do pagamento.
  if (p?.pago === true) return { pedeQuemLeva: pede, aReceber: 0, troco: 0, formas: [], ...marcaSemCusto(p) };
  const c = comandaDoAcerto(p);
  return { pedeQuemLeva: pede, aReceber: c.aReceber, troco: c.troco, formas: c.partes.map((x) => x.rotulo), ...marcaSemCusto(p) };
}

/** Uma forma do pedido no "Quem leva?" do Painel: a venda nela e, no dinheiro, a nota do cliente e o troco a levar. */
export interface ParteNoDespacho {
  grupo: GrupoDaForma;
  rotulo: string;
  valor: number;
  troco: number;
  trocoPara: number | null;
}

/**
 * O "Quem leva?" do PAINEL (AE-8): o mesmo a receber do cartão do KDS de despacho (`aReceberNoDespacho`, V74), com cada forma, a
 * nota do cliente e o troco a levar ("A receber na porta: R$ 55,00 em dinheiro · troco para R$ 100,00 · levar troco R$ 45,00").
 * O pago não tem nada a receber.
 */
export function aReceberNoPainel(p: any): { pedeQuemLeva: boolean; aReceber: number; troco: number; partes: ParteNoDespacho[]; semCusto?: true } {
  const base = aReceberNoDespacho(p);
  if (p?.pago === true) return { pedeQuemLeva: base.pedeQuemLeva, aReceber: 0, troco: 0, partes: [], ...marcaSemCusto(p) };
  const partes = comandaDoAcerto(p).partes.map((x) => ({ grupo: x.grupo, rotulo: x.rotulo, valor: x.valor, troco: x.troco, trocoPara: x.trocoPara }));
  return { pedeQuemLeva: base.pedeQuemLeva, aReceber: base.aReceber, troco: base.troco, partes, ...marcaSemCusto(p) };
}

/** Uma forma do pedido na porta, para a janela "Conferência do recebimento" e a cobrança da retirada abrirem nela. */
export interface FormaNaPorta {
  grupo: GrupoDaForma;
  rotulo: string;
  valor: number;
  trocoPara: number | null;
  bandeira: string | null;
}

/**
 * Com que forma o pedido vai ser pago na porta (FT-1): a janela de receber abria sempre em Dinheiro, e o cartão, o Pix e o vale
 * entravam na gaveta como dinheiro. É a MESMA leitura do acerto e do KDS de despacho (V74). Nada a receber: `null`.
 */
export function formasNaPorta(p: any): FormaNaPorta[] | null {
  if (p?.pago === true || pedidoSemCusto(p)) return null;
  const partes = comandaDoAcerto(p).partes;
  return partes.length ? partes.map((x) => ({ grupo: x.grupo, rotulo: x.rotulo, valor: x.valor, trocoPara: x.trocoPara, bandeira: x.bandeira })) : null;
}

/** `e=<entregador>;dinheiro=5500+4500,credito=7400` — o entregador, cada forma (venda + troco, em centavos), na ordem. */
export function versaoDaComanda(entregadorId: string | null, partes: Pick<ParteDaComanda, 'grupo' | 'valor' | 'troco'>[]): string {
  const formas = partes.map((x) => `${x.grupo}=${cent(x.valor)}${cent(x.troco) ? `+${cent(x.troco)}` : ''}`).join(',');
  return `e=${entregadorId ?? '-'};${formas}`;
}

// O espaço do "R$" que o `toLocaleString` põe é o que não quebra a linha (U+00A0, que o `\s` pega): a frase sai com o espaço comum.
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');

/** A versão lida de volta: o entregador e cada forma (para dizer o que mudou). `null` = não é uma versão desta conta. */
function lerVersao(v: string): { entregador: string | null; formas: { grupo: GrupoDaForma; valor: number; troco: number }[] } | null {
  const m = /^e=([^;]*);(.*)$/.exec(String(v ?? ''));
  if (!m) return null;
  const formas: { grupo: GrupoDaForma; valor: number; troco: number }[] = [];
  for (const t of m[2] ? m[2].split(',') : []) {
    const f = /^([a-z]+)=(\d+)(?:\+(\d+))?$/.exec(t);
    if (!f || !(ORDEM_DOS_GRUPOS as string[]).includes(f[1])) return null;
    formas.push({ grupo: f[1] as GrupoDaForma, valor: Number(f[2]), troco: Number(f[3] ?? 0) });
  }
  return { entregador: m[1] === '-' ? null : m[1], formas };
}

const descreverFormas = (fs: { grupo: GrupoDaForma; valor: number; troco: number }[]) =>
  fs.length ? fs.map((f) => `${ROTULO_DO_GRUPO[f.grupo].toLowerCase()} ${brl(f.valor)}`).join(' + ') : 'nada a receber';

/**
 * O que mudou entre a comanda que a tela mostrou e a de agora, numa frase ("a forma de pagamento mudou (de vale-refeição
 * para crédito)"). Só para o motivo da comanda que não foi recebida — a decisão é a comparação das versões.
 */
export function oQueMudou(vista: string, agora: string): string {
  const a = lerVersao(vista);
  const b = lerVersao(agora);
  if (!a || !b) return 'a comanda mudou depois que a tela abriu';
  if (a.entregador !== b.entregador) return 'o pedido passou para outro entregador';
  const grupos = (fs: { grupo: GrupoDaForma }[]) => fs.map((f) => f.grupo).join(',');
  if (grupos(a.formas) !== grupos(b.formas))
    return `a forma de pagamento mudou (de ${descreverFormas(a.formas)} para ${descreverFormas(b.formas)})`;
  const venda = (fs: { valor: number }[]) => fs.reduce((s, f) => s + f.valor, 0);
  if (venda(a.formas) !== venda(b.formas)) return `o valor mudou (de ${brl(venda(a.formas))} para ${brl(venda(b.formas))})`;
  return 'o troco mudou';
}

/** O que a conferência de hoje (`DeliveryService.finalizar`) recebe para a comanda: a forma (ou as formas) e, no dinheiro, as notas. */
export function recebimentoDaComanda(
  c: ComandaDoAcerto,
): { forma?: string; pagamentos?: { forma: string; valor: number }[]; valorRecebido?: number } | null {
  if (c.aConferir || !c.partes.length || c.partes.some((x) => x.grupo === 'outro')) return null;
  if (c.partes.length === 1) {
    const x = c.partes[0];
    const forma = FORMA_DO_RECEBIMENTO[x.grupo as Exclude<GrupoDaForma, 'outro'>];
    return x.grupo === 'dinheiro' ? { forma, valorRecebido: x.apresentar } : { forma };
  }
  return { pagamentos: c.partes.map((x) => ({ forma: FORMA_DO_RECEBIMENTO[x.grupo as Exclude<GrupoDaForma, 'outro'>], valor: x.valor })) };
}

export interface SomaDaForma {
  grupo: GrupoDaForma;
  rotulo: string;
  /** Quantas comandas têm esta forma (a dividida conta nas duas). */
  comandas: number;
  /** A venda nesta forma. */
  vendas: number;
  /** O troco que a loja deu (só no dinheiro). */
  troco: number;
  /** O que ele apresenta nesta forma: a venda mais o troco. */
  apresentar: number;
  /** Somadas dentro da forma, quando o pedido diz qual é. */
  bandeiras: { bandeira: string; apresentar: number }[];
}

export interface SomaDoAcerto {
  formas: SomaDaForma[];
  total: { comandas: number; vendas: number; troco: number; apresentar: number };
}

/**
 * A soma por forma, na ordem dos grupos (AE-3), com as bandeiras somadas dentro de cada uma. Em centavos até a saída. Serve à
 * comanda lida agora e à recebida que a auditoria guardou (a impressão do acerto): só as formas, o pedido e as duas somas.
 */
export function somarComandas(comandas: Pick<ComandaDoAcerto, 'pedidoId' | 'partes' | 'aReceber' | 'troco'>[]): SomaDoAcerto {
  const por = new Map<GrupoDaForma, { comandas: Set<string>; vendas: number; troco: number; bandeiras: Map<string, number> }>();
  for (const c of comandas) {
    for (const x of c.partes) {
      let g = por.get(x.grupo);
      if (!g) por.set(x.grupo, (g = { comandas: new Set(), vendas: 0, troco: 0, bandeiras: new Map() }));
      g.comandas.add(c.pedidoId);
      g.vendas += cent(x.valor);
      g.troco += cent(x.troco);
      if (x.bandeira) g.bandeiras.set(x.bandeira, (g.bandeiras.get(x.bandeira) ?? 0) + cent(x.apresentar));
    }
  }
  const formas: SomaDaForma[] = ORDEM_DOS_GRUPOS.filter((g) => por.has(g)).map((grupo) => {
    const g = por.get(grupo)!;
    return {
      grupo,
      rotulo: ROTULO_DO_GRUPO[grupo],
      comandas: g.comandas.size,
      vendas: reais(g.vendas),
      troco: reais(g.troco),
      apresentar: reais(g.vendas + g.troco),
      bandeiras: [...g.bandeiras.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([bandeira, v]) => ({ bandeira, apresentar: reais(v) })),
    };
  });
  const vendas = comandas.reduce((s, c) => s + cent(c.aReceber), 0);
  const troco = comandas.reduce((s, c) => s + cent(c.troco), 0);
  return { formas, total: { comandas: comandas.length, vendas: reais(vendas), troco: reais(troco), apresentar: reais(vendas + troco) } };
}

/** Os minutos depois de "entregue" em que o pedido pago finaliza sozinho (AE-14). */
export const MINUTOS_PARA_FINALIZAR_O_PAGO = 30;

/** Quando o pedido pago finaliza sozinho: 30 minutos depois de entregue (`null` = ainda em rota, não finaliza sozinho). */
export function finalizaSozinhoEm(entregueEm: unknown): string | null {
  const e = iso(entregueEm);
  return e ? new Date(new Date(e).getTime() + MINUTOS_PARA_FINALIZAR_O_PAGO * 60_000).toISOString() : null;
}
