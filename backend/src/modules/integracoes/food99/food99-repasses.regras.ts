import { createHash } from 'node:crypto';
import { somarDias } from '../../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS REPASSES DA 99 PELA FINANCIAL API (R4a da versão 8 do Mister, mig 549) — as regras sem banco e sem rede, para o teste de
// unidade. Os campos e as unidades pela doc oficial da 99 (Financial API › Get Shop Bill Detail e Get Shop Bill Week, lidas no
// portal em 03/12/2026, V20): valores em CENTAVOS, com o sinal da contribuição ao repasse (negativo = cobrado da loja); taxas
// em porcentagem × 100; datas do período em YYYYMMDD; `withdrawDate` em ISO-8601.

/** A 99 só informa 3 meses para trás (errno 110004); 89 dias deixa folga para o fuso. */
export const DIAS_PARA_TRAS = 89;
/** Cada consulta cobre no máximo 31 dias (errno 110005): início e fim contados, 30 dias de diferença. */
export const DIAS_POR_CONSULTA = 31;
/** A fatura de um pedido muda depois (estorno, ajuste): cada leitura relê os 10 dias antes do que já foi lido. */
export const DIAS_RELIDOS = 10;
/** Os repasses semanais dos últimos 62 dias (duas consultas): cobre o repasse "a caminho" e o que acabou de cair. */
export const DIAS_DAS_SEMANAS = 62;
/** A página maior que a 99 aceita. */
export const POR_PAGINA = 200;
/** Teto de páginas por consulta: 200 × 100 = 20 mil linhas em 31 dias. Passou disso, a leitura para com erro (não grava pela metade calado). */
export const TETO_DE_PAGINAS = 100;
/** A leitura que deu certo volta em 6 h. */
export const HORAS_ENTRE_LEITURAS = 6;

/** Número inteiro de centavos, ou nulo. Aceita o número em texto (V158: exato no significado, tolerante na forma). */
export function centavos(v: unknown): number | null {
  if (typeof v === 'number') return Number.isSafeInteger(v) ? v : null;
  if (typeof v === 'string' && /^-?\d{1,15}$/.test(v.trim())) return Number(v.trim());
  return null;
}

/** O dia `YYYY-MM-DD` de um `YYYYMMDD` ou de um ISO-8601 (`2026-06-03`, `2026-06-03T00:00:00-03:00`); inválido = nulo. */
export function diaDe(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(s) ?? /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(s);
  if (!m) return null;
  const dia = `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(`${dia}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dia ? dia : null;
}

/** O instante de um carimbo da 99 (segundos ou milissegundos desde 1970); zero, vazio ou inválido = nulo. */
export function instanteDe(v: unknown): string | null {
  const n = typeof v === 'string' && /^\d{1,16}$/.test(v.trim()) ? Number(v.trim()) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n > 1e12 ? n : n * 1000;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Texto curto ou nulo (o id da 99 chega como texto; o número grande perderia dígitos — por isso o leitor guarda a fonte). */
function texto(v: unknown, max = 120): string | null {
  if (typeof v === 'string') return v.trim().slice(0, max) || null;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

/** `YYYYMMDD` de um dia `YYYY-MM-DD` (o formato do corpo das consultas). */
export const paraDaApi = (dia: string) => dia.replace(/-/g, '');

/**
 * As janelas de no máximo 31 dias de `de` a `ate` (os dois contados), em ordem. Vazio se `de` vem depois de `ate`.
 */
export function janelas(de: string, ate: string): Array<{ de: string; ate: string }> {
  const out: Array<{ de: string; ate: string }> = [];
  let ini = de;
  while (ini <= ate) {
    const fimDaJanela = somarDias(ini, DIAS_POR_CONSULTA - 1);
    const fim = fimDaJanela < ate ? fimDaJanela : ate;
    out.push({ de: ini, ate: fim });
    ini = somarDias(fim, 1);
  }
  return out;
}

/** O primeiro dia da leitura das faturas: 89 dias para trás na primeira vez; depois, os 10 dias antes do que já foi lido. */
export function primeiroDiaDasFaturas(faturasAte: string | null, hoje: string): string {
  const limite = somarDias(hoje, -DIAS_PARA_TRAS);
  if (!faturasAte) return limite;
  const relido = somarDias(faturasAte, -DIAS_RELIDOS);
  return relido > limite ? relido : limite;
}

/** A espera depois de N falhas seguidas: 5 min, 10, 20, 40… até 6 h. */
export function esperaDepoisDaFalha(falhas: number): number {
  const n = Math.max(1, Math.min(falhas, 10));
  return Math.min(5 * 60_000 * 2 ** (n - 1), HORAS_ENTRE_LEITURAS * 3_600_000);
}

/**
 * O JSON da 99 com o número inteiro grande guardado como texto (`shopId` e outros ids passam de 2^53 e o `JSON.parse` comum
 * troca os últimos dígitos). Usa a fonte do número que o Node entrega ao leitor; sem ela, fica o número como veio.
 */
export function lerJsonDa99(txt: string): any {
  return JSON.parse(txt, function (this: any, _k: string, v: unknown, ctx?: { source?: string }) {
    if (typeof v === 'number' && Number.isInteger(v) && !Number.isSafeInteger(v) && ctx?.source) return ctx.source;
    return v;
  } as any);
}

/**
 * A FORMA de uma resposta da 99 para o diagnóstico do erro de formato (ERR-1246): as chaves e o tipo de cada uma, dois
 * níveis, sem nenhum valor — só o `errmsg`, que é texto da 99. Ex.: `{errno:number, errmsg:"success", data:{data:null,
 * total_num:number}}`. A doc se contradiz sobre o envelope (a tabela põe a lista no corpo; o exemplo, dentro de `data`).
 */
export function formaDaResposta(j: unknown, nivel = 0): string {
  const tipo = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? `array(${v.length})` : typeof v);
  if (j === null || typeof j !== 'object' || Array.isArray(j)) return tipo(j);
  const partes = Object.entries(j as Record<string, unknown>)
    .slice(0, 12)
    .map(([k, v]) => {
      if (nivel === 0 && k === 'errmsg' && typeof v === 'string') return `errmsg:${JSON.stringify(v.slice(0, 60))}`;
      if (v && typeof v === 'object' && !Array.isArray(v) && nivel < 1) return `${k}:${formaDaResposta(v, nivel + 1)}`;
      return `${k}:${tipo(v)}`;
    });
  return `{${partes.join(', ')}}`;
}

/**
 * O erro que a 99 escreve no CORPO (com HTTP 200), nos dois envelopes já vistos: `{errno, errmsg}` (o da doc) e
 * `{error_code, error_description, Details, request_id}` — o que a fatura devolveu na nuvem em 03/12 (08:56Z), que a doc não
 * mostra (ERR-1246). Código zero ou ausente = não é erro. O texto é da 99, cortado; o `request_id` vai junto (é o que o suporte
 * da 99 pede num chamado).
 */
export function erroDaResposta(j: any): { codigo: string; texto: string } | null {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const preenchido = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== '';
  const naoZero = (v: unknown) => preenchido(v) && !(Number.isFinite(Number(v)) && Number(v) === 0);
  if (naoZero(j.errno)) return { codigo: String(j.errno).slice(0, 40), texto: String(j.errmsg ?? j.message ?? '').slice(0, 200) };
  if (naoZero(j.error_code)) {
    const pedido = preenchido(j.request_id) ? ` (request_id ${String(j.request_id).slice(0, 64)})` : '';
    return { codigo: String(j.error_code).slice(0, 40), texto: `${String(j.error_description ?? '').slice(0, 200)}${pedido}` };
  }
  return null;
}

/**
 * A lista de uma página da 99, nas duas formas que a doc mostra (dentro de `data` ou no corpo). Sem a lista, só vale VAZIA
 * quando o total vem ESCRITO zero (`total_num: 0`): campo ausente nunca vale zero (V20, ERR-748). O resto é `null` — erro de
 * formato, com a forma da resposta no motivo.
 */
export function listaDaPagina(j: any): { lista: unknown[]; paginas: number } | null {
  const d = j?.data && typeof j.data === 'object' && !Array.isArray(j.data) ? j.data : j;
  const paginas = Number(d?.total_page);
  const total = d?.total_num;
  if (Array.isArray(d?.data)) return { lista: d.data, paginas: Number.isFinite(paginas) && paginas >= 0 ? paginas : 0 };
  const totalEscritoZero = (typeof total === 'number' || (typeof total === 'string' && total.trim() !== '')) && Number(total) === 0;
  if ((d?.data === null || d?.data === undefined) && totalEscritoZero) return { lista: [], paginas: 0 };
  return null;
}

export interface LinhaDaFatura {
  chave: string;
  pedido99: string | null;
  tipo: number;
  entrega: number | null;
  ocorridoEm: string | null;
  canceladoEm: string | null;
  refeicao: number | null;
  promocaoLoja: number | null;
  promocao99: number | null;
  entregaLoja: number | null;
  gorjeta: number | null;
  entregaGratisLoja: number | null;
  entregaGratis99: number | null;
  comissaoBase: number | null;
  comissaoTaxa: number | null;
  comissao: number | null;
  comissaoSubsidio: number | null;
  logistica: number | null;
  taxaPagamento: number | null;
  pedidoMinimo: number | null;
  pedido: number | null;
  repasse: number;
  repassePrevistoEm: string | null;
  diaPagamentoId: string | null;
  bruto: Record<string, unknown>;
}

const identidade = (r: any) => `${texto(r?.orderId) ?? ''}|${centavos(r?.orderType) ?? ''}|${texto(r?.businessTs) ?? ''}|${centavos(r?.settlementAmount) ?? ''}`;

/**
 * As linhas da fatura de UMA janela (todas as páginas juntas), prontas para gravar. A chave é o resumo da própria linha (V113):
 * pedido + tipo + instante + repasse + a ordem entre linhas iguais — a mesma janela relida dá as mesmas chaves. Linha sem tipo
 * ou sem repasse (o que a soma precisa) fica de fora e entra na contagem `recusadas`.
 */
export function linhasDaFatura(lista: unknown[]): { linhas: LinhaDaFatura[]; recusadas: number } {
  const vistas = new Map<string, number>();
  const porChave = new Map<string, LinhaDaFatura>();
  let recusadas = 0;
  for (const r of lista as any[]) {
    const tipo = centavos(r?.orderType);
    const repasse = centavos(r?.settlementAmount);
    if (!r || typeof r !== 'object' || tipo === null || repasse === null) {
      recusadas++;
      continue;
    }
    const id = identidade(r);
    const ordem = vistas.get(id) ?? 0;
    vistas.set(id, ordem + 1);
    const chave = createHash('sha256').update(`${id}|${ordem}`).digest('hex');
    porChave.set(chave, {
      chave,
      pedido99: texto(r.orderId, 64),
      tipo,
      entrega: centavos(r.deliveryType),
      ocorridoEm: instanteDe(r.businessTs),
      canceladoEm: instanteDe(r.cancelTs),
      refeicao: centavos(r.mealOriginalAmount),
      promocaoLoja: centavos(r.shopActivityOutcome),
      promocao99: centavos(r.shopActivitySubsidy),
      entregaLoja: centavos(r.shopDeliveryAmount),
      gorjeta: centavos(r.shopPreTips),
      entregaGratisLoja: centavos(r.freeDeliveryOutcome),
      entregaGratis99: centavos(r.freeDeliverySubsidy),
      comissaoBase: centavos(r.commissionBaseAmount),
      comissaoTaxa: centavos(r.commissionRate),
      comissao: centavos(r.commissionAmount),
      comissaoSubsidio: centavos(r.commissionSubsidyAmount),
      logistica: centavos(r.b2pDeliveryAmount),
      taxaPagamento: centavos(r.payCommissionAmount),
      pedidoMinimo: centavos(r.minValueDifferenceAmount),
      pedido: centavos(r.orderAmount),
      repasse,
      repassePrevistoEm: diaDe(r.expectSettleDate),
      diaPagamentoId: texto(r.dayPaymentId, 64),
      bruto: r,
    });
  }
  return { linhas: [...porChave.values()], recusadas };
}

export interface SemanaDoRepasse {
  weekPaymentId: string;
  saqueEm: string | null;
  valor: number;
  valorCnpj: number | null;
  cerc: number | null;
  periodoDe: string | null;
  periodoAte: string | null;
  moeda: string | null;
  responsavel: string | null;
  dias: Array<{ id: string; valor: number | null }>;
}

/** Os repasses semanais prontos para gravar, sem repetidos (V135). Sem id ou sem valor = fica de fora (`recusadas`). */
export function semanasDoRepasse(lista: unknown[]): { semanas: SemanaDoRepasse[]; recusadas: number } {
  const porId = new Map<string, SemanaDoRepasse>();
  let recusadas = 0;
  for (const r of lista as any[]) {
    const id = texto(r?.weekPaymentId, 64);
    const valor = centavos(r?.withdrawAmount);
    if (!id || valor === null) {
      recusadas++;
      continue;
    }
    const ids: unknown[] = Array.isArray(r.dayPaymentIDList) ? r.dayPaymentIDList : [];
    const valores: unknown[] = Array.isArray(r.dayPaymentAmountList) ? r.dayPaymentAmountList : [];
    porId.set(id, {
      weekPaymentId: id,
      saqueEm: diaDe(r.withdrawDate),
      valor,
      valorCnpj: centavos(r.cnpjWithdrawAmount),
      cerc: centavos(r.cercAmount),
      periodoDe: diaDe(r.settleStartDate),
      periodoAte: diaDe(r.settleEndDate),
      moeda: texto(r.currency, 8),
      responsavel: texto(r.liability, 80),
      dias: ids.map((d, i) => ({ id: texto(d, 64) ?? '', valor: centavos(valores[i]) })).filter((d) => d.id),
    });
  }
  return { semanas: [...porId.values()], recusadas };
}

/** As partes do repasse, na ordem da gaveta. A chave é a da soma no SQL do detalhe. */
export const PARTES_DO_REPASSE = [
  { chave: 'vendas', rotulo: 'Vendas (itens)' },
  { chave: 'entrega_cliente', rotulo: 'Taxa de entrega paga pelo cliente' },
  { chave: 'gorjeta', rotulo: 'Gorjeta' },
  { chave: 'promocao_loja', rotulo: 'Promoções pagas pela loja' },
  { chave: 'promocao_99', rotulo: 'Promoções pagas pela 99' },
  { chave: 'entrega_gratis_loja', rotulo: 'Campanha de entrega grátis, paga pela loja' },
  { chave: 'entrega_gratis_99', rotulo: 'Campanha de entrega grátis, devolvida pela 99' },
  { chave: 'comissao', rotulo: 'Comissão da 99' },
  { chave: 'logistica', rotulo: 'Entrega feita pela 99' },
  { chave: 'taxa_pagamento', rotulo: 'Taxa do pagamento online' },
  { chave: 'pedido_minimo', rotulo: 'Complemento do pedido mínimo' },
] as const;

export type ChaveDaParte = (typeof PARTES_DO_REPASSE)[number]['chave'];

/**
 * As partes com valor (zero sai) e "Outros ajustes" = o repasse informado menos as partes. O Regem não calcula comissão nem
 * taxa: soma o que a 99 informou em cada linha da fatura; a diferença para o repasse aparece com o nome do que ela é.
 */
export function partesDoRepasse(somas: Partial<Record<ChaveDaParte, number>>, repasse: number): Array<{ chave: string; rotulo: string; valor: number }> {
  const partes = PARTES_DO_REPASSE.map((p) => ({ chave: p.chave as string, rotulo: p.rotulo as string, valor: Number(somas[p.chave] ?? 0) })).filter((p) => p.valor !== 0);
  const outros = repasse - partes.reduce((s, p) => s + p.valor, 0);
  if (outros !== 0) partes.push({ chave: 'outros', rotulo: 'Outros ajustes da 99 (o repasse menos as partes acima)', valor: outros });
  return partes;
}
