import { createHash } from 'crypto';
import { fusoValido, instanteDoRelogio } from '../../common/relogio-no-fuso';
import { dataValida, instanteNormalizado, linkDoLiame } from './marketing-resumo.regras';
import { textoCanonico } from './venda-integracao';

// O PEDIDO DE PLANO pelo Mister (P55 do plano de conteúdo do Liame, aprovado pelo dono em 21/12/2026 com as recomendadas,
// D-PC-97 a D-PC-102; mig 603) — as regras sem banco. O caminho:
//   1. o presidente toca em "Pedir um igual" (no WhatsApp ou em "Para você") no aviso do plano acabando;
//   2. o Regem guarda o pedido (`marketing_pedido_plano`) e manda ao Liame um aviso assinado: "há um pedido para buscar";
//   3. o Liame busca o pedido na porta do Regem, com a permissão `marketing.plano.atender`, e cria o plano — cada pedido tem um
//      número único (o `id`): chegar duas vezes dá o mesmo plano;
//   4. o Liame responde: ficou pronto, não deu (com o motivo, de uma lista fechada) ou já havia um plano;
//   5. o Mister confere de novo (a régua de agora) e conta SÓ a quem pediu (D-PC-102).
// O pedido leva só campos (D-PC-98): o período, quantas postagens de cada formato, o objetivo, o produto em destaque e o nome
// de quem pediu. Nunca a conversa.

/** A permissão das rotas (opcional e desligada no clique; só pela ligação). */
export const ESCOPO_DO_PEDIDO_DE_PLANO = 'marketing.plano.atender' as const;
/** O aplicativo que atende os pedidos de plano. */
export const CLIENTE_DO_PEDIDO_DE_PLANO = 'liame';
/** O tipo do aviso assinado ("há um pedido para buscar"). */
export const TIPO_DO_AVISO_DO_PEDIDO = 'marketing.plano.pedido';
/** O evento que o Mister emite ao criar um pedido (o aviso ao Liame sai na hora, sem esperar a rotina da porta). */
export const EVENTO_PEDIDO_CRIADO = 'mister.pedido_plano.criado';
/** O evento que a porta emite quando o Liame responde ou o pedido vence (o Mister conta na hora, sem esperar a rotina). */
export const EVENTO_PEDIDO_RESPONDIDO = 'marketing.pedido_plano.respondido';

/** A hora da loja em que saem os lembretes do pedido de plano (o do dia de decidir e o "Lembrar amanhã"). */
export const HORA_DOS_LEMBRETES = 9;

/**
 * D-PC-101: o instante do lembrete do plano pronto — o dia de decidir que o Liame mandou, às 9h no fuso da loja. Gravado com a
 * resposta (`decidir_em`), para a rotina achar pelo índice só o que já chegou (V84). Sem o dia, ou o dia torto: null (sem lembrete).
 */
export function instanteDoDiaDeDecidir(decidirAte: unknown, fuso: unknown): Date | null {
  if (!dataValida(decidirAte)) return null;
  const hora = String(HORA_DOS_LEMBRETES).padStart(2, '0');
  return instanteDoRelogio(`${String(decidirAte)}T${hora}:00`, fusoValido(fuso) ? fuso : 'America/Sao_Paulo');
}

/** O corpo do aviso: só o gatilho (Padrão §9) — o tipo, o número do pedido e a loja. O pedido se lê pela porta. */
export function corpoDoAvisoDoPedido(id: string, lojaId: string): { tipo: string; id: string; loja_id: string } {
  return { tipo: TIPO_DO_AVISO_DO_PEDIDO, id, loja_id: lojaId };
}

/** D-PC-100: o Liame tem 1 hora para buscar; buscado, mais 1 hora para responder. Vencido, o pedido não é feito depois. */
export const MINUTOS_PARA_BUSCAR = 60;
export const MINUTOS_PARA_RESPONDER = 60;
/** Guarda: 13 meses pela hora do pedido (o mesmo do resumo do marketing). */
export const MESES_GUARDADOS_DO_PEDIDO = 13;
/** O período pedido: até 92 dias (um trimestre). */
export const DIAS_MAX_DO_PERIODO = 92;
/** Postagens de um formato num pedido: até 100. */
export const MAX_POR_FORMATO = 100;

export const SITUACOES_DO_PEDIDO = ['aguardando', 'buscado', 'pronto', 'nao_deu', 'ja_havia', 'vencido'] as const;
export type SituacaoDoPedido = (typeof SITUACOES_DO_PEDIDO)[number];
/** As situações em que o pedido ainda espera o Liame (um só por loja: o índice único parcial da 603). */
export const SITUACOES_ABERTAS: readonly SituacaoDoPedido[] = ['aguardando', 'buscado'];
/** O que o Liame responde. */
export const RESPOSTAS_DO_LIAME = ['pronto', 'nao_deu', 'ja_havia'] as const;
export type RespostaDoLiame = (typeof RESPOSTAS_DO_LIAME)[number];

/** Os formatos de postagem (os mesmos do resumo do marketing). */
export const FORMATOS_DO_PEDIDO = ['foto', 'carrossel', 'reels', 'stories', 'video'] as const;

/**
 * O "não deu" vem de uma LISTA FECHADA: o Regem escreve a frase (nenhum texto livre de outro sistema chega ao presidente). O
 * motivo desconhecido é recusado na porta (422), nunca vira "outro" calado.
 */
export const MOTIVOS_DO_NAO_DEU: Readonly<Record<string, string>> = {
  montagem_falhou: 'a montagem falhou no Liame',
  limite_do_mes: 'o limite de pedidos do mês no Liame acabou',
  limite_de_custo: 'o plano passaria do limite de custo de IA do Liame',
  formato_desligado: 'um dos formatos pedidos está desligado no Liame',
  conta_desconectada: 'a conta do Instagram ou da Meta está desconectada do Liame',
  funcao_desligada: 'o pedido pelo Mister está desligado no Liame',
  outro: 'o Liame não conseguiu montar o plano',
};
export const MOTIVOS: readonly string[] = Object.keys(MOTIVOS_DO_NAO_DEU);

export interface FormatoPedido {
  formato: string;
  quantidade: number;
}

/** O pedido como a porta o entrega ao Liame (o mesmo na lista e na busca por número). */
export interface PedidoDePlanoNaPorta {
  id: string;
  loja_id: string;
  situacao: SituacaoDoPedido;
  pedido_em: string;
  vence_em: string;
  buscado_em: string | null;
  pedido_por: { nome: string };
  periodo: { inicio: string; fim: string };
  formatos: FormatoPedido[];
  objetivo: string | null;
  produto_destaque: string | null;
}

const iso = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const dia = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

/** A linha do banco → o que a porta entrega (sem o colaborador, sem o aviso, sem a resposta). */
export function pedidoParaOLiame(l: Record<string, any>): PedidoDePlanoNaPorta {
  return {
    id: String(l.id),
    loja_id: String(l.unidade_id ?? l.unidadeId),
    situacao: String(l.situacao) as SituacaoDoPedido,
    pedido_em: iso(l.criado_em ?? l.criadoEm) as string,
    vence_em: iso(l.vence_em ?? l.venceEm) as string,
    buscado_em: iso(l.buscado_em ?? l.buscadoEm),
    pedido_por: { nome: String(l.nome_de_quem_pediu ?? l.nome ?? '') },
    periodo: { inicio: dia(l.periodo_de ?? l.periodoDe), fim: dia(l.periodo_ate ?? l.periodoAte) },
    formatos: formatosValidos(l.formatos) ?? [],
    objetivo: (l.objetivo as string | null) ?? null,
    produto_destaque: (l.produto_destaque ?? l.produto ?? null) as string | null,
  };
}

const MS_DIA = 86_400_000;
const paraData = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
const deData = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * "Pedir um igual": o período SEGUINTE ao plano atual, do mesmo tamanho (o plano de 11/01 a 10/02 → de 11/02 a 13/03, 31 dias).
 * Datas que não existem, fim antes do início ou mais de 92 dias → null (não há o que copiar).
 */
export function periodoSeguinte(inicio: unknown, fim: unknown): { de: string; ate: string } | null {
  if (!dataValida(inicio) || !dataValida(fim)) return null;
  const a = paraData(String(inicio));
  const b = paraData(String(fim));
  const dias = Math.round((b - a) / MS_DIA) + 1;
  if (dias < 1 || dias > DIAS_MAX_DO_PERIODO) return null;
  const de = b + MS_DIA;
  return { de: deData(de), ate: deData(de + (dias - 1) * MS_DIA) };
}

/** A lista de formatos conferida (formato conhecido, sem repetir, quantidade de 1 a 100); torta → null. */
export function formatosValidos(v: unknown): FormatoPedido[] | null {
  if (!Array.isArray(v) || !v.length || v.length > FORMATOS_DO_PEDIDO.length) return null;
  const vistos = new Set<string>();
  const fora: FormatoPedido[] = [];
  for (const f of v) {
    const formato = (f as any)?.formato;
    const quantidade = (f as any)?.quantidade;
    if (!(FORMATOS_DO_PEDIDO as readonly string[]).includes(formato) || vistos.has(formato)) return null;
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAX_POR_FORMATO) return null;
    vistos.add(formato);
    fora.push({ formato, quantidade });
  }
  return fora;
}

/** O que o pedido "igual" leva, montado do resumo mais novo (o bloco A, o plano, e o produto destacado do bloco C). */
export interface PedidoIgual {
  periodoDe: string;
  periodoAte: string;
  formatos: FormatoPedido[];
  objetivo: string | null;
  produto: string | null;
}

const OBJETIVO = /^[a-z][a-z0-9_]{0,39}$/;

/**
 * O pedido "igual" ao plano atual: o período seguinte do mesmo tamanho, os mesmos `planejados` de cada formato, o mesmo objetivo
 * e o mesmo produto em destaque (quando há). Sem o bloco do plano, ou sem nada planejado: `{ falta }` com o motivo (o Mister diz
 * e aponta o Liame — nunca inventa um plano).
 */
export function pedidoIgual(blocos: unknown): PedidoIgual | { falta: 'sem_plano' | 'sem_periodo' | 'sem_formatos' } {
  const plano = (blocos as any)?.plano;
  if (!plano || typeof plano !== 'object') return { falta: 'sem_plano' };
  const periodo = periodoSeguinte(plano.inicio, plano.fim);
  if (!periodo) return { falta: 'sem_periodo' };
  const formatos = (Array.isArray(plano.formatos) ? plano.formatos : [])
    .filter((f: any) => (FORMATOS_DO_PEDIDO as readonly string[]).includes(f?.formato) && Number.isInteger(f?.planejados) && f.planejados > 0)
    .map((f: any) => ({ formato: String(f.formato), quantidade: Math.min(Number(f.planejados), MAX_POR_FORMATO) }));
  const semRepetir = formatos.filter((f: FormatoPedido, i: number) => formatos.findIndex((g: FormatoPedido) => g.formato === f.formato) === i);
  if (!semRepetir.length) return { falta: 'sem_formatos' };
  const produto = (blocos as any)?.vendas?.produto_destacado?.nome;
  return {
    periodoDe: periodo.de,
    periodoAte: periodo.ate,
    formatos: semRepetir,
    objetivo: typeof plano.objetivo === 'string' && OBJETIVO.test(plano.objetivo) ? plano.objetivo : null,
    produto: typeof produto === 'string' && produto.trim() ? produto.trim().slice(0, 80) : null,
  };
}

/** O resumo do corpo da resposta (a repetição igual devolve o que a primeira fez; outra resposta → 409). */
export function hashDaResposta(corpo: unknown): string {
  return createHash('sha256').update(textoCanonico(corpo), 'utf8').digest('hex');
}

/** As conferências que cruzam campos (o formato de cada um é do DTO). Devolve os problemas, em pt-BR. */
export function problemasDaResposta(c: { situacao?: unknown; motivo?: unknown; plano?: any; quem_pediu?: unknown; pedido_em?: unknown }): string[] {
  const fora: string[] = [];
  if (c.situacao === 'nao_deu' && !c.motivo) fora.push('motivo: obrigatório quando a situação é "nao_deu"');
  if (c.situacao !== 'nao_deu' && c.motivo !== undefined && c.motivo !== null) fora.push('motivo: só quando a situação é "nao_deu"');
  if (c.situacao === 'pronto' && !c.plano) fora.push('plano: obrigatório quando a situação é "pronto"');
  if (c.situacao === 'nao_deu' && c.plano) fora.push('plano: não vai quando a situação é "nao_deu"');
  if (c.situacao !== 'ja_havia' && (c.quem_pediu !== undefined || c.pedido_em !== undefined)) {
    fora.push('quem_pediu e pedido_em: só quando a situação é "ja_havia"');
  }
  if (c.plano && dataValida(c.plano.inicio) && dataValida(c.plano.fim) && String(c.plano.inicio) > String(c.plano.fim)) {
    fora.push('plano.fim: não pode ser antes de plano.inicio');
  }
  return fora;
}

/** A resposta guardada (o que o Mister usa) — só campos conferidos. */
export interface RespostaGuardada {
  situacao: RespostaDoLiame;
  motivo: string | null;
  plano: {
    inicio: string | null;
    fim: string | null;
    postagens: number | null;
    custo_usd: number | null;
    fotos_faltando: number | null;
    decidir_ate: string | null;
    link: string | null;
  } | null;
  quem_pediu: string | null;
  pedido_em: string | null;
}

/** A resposta conferida → o que se guarda (o link só do Liame; datas e instantes normalizados). */
export function respostaGuardada(c: Record<string, any>): RespostaGuardada {
  const p = c.plano && typeof c.plano === 'object' ? c.plano : null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    situacao: c.situacao as RespostaDoLiame,
    motivo: c.situacao === 'nao_deu' ? String(c.motivo) : null,
    plano: p
      ? {
          inicio: dataValida(p.inicio) ? String(p.inicio) : null,
          fim: dataValida(p.fim) ? String(p.fim) : null,
          postagens: n(p.postagens),
          custo_usd: n(p.custo_usd),
          fotos_faltando: n(p.fotos_faltando),
          decidir_ate: dataValida(p.decidir_ate) ? String(p.decidir_ate) : null,
          link: typeof p.link === 'string' && linkDoLiame(p.link) ? p.link : null,
        }
      : null,
    quem_pediu: c.situacao === 'ja_havia' && typeof c.quem_pediu === 'string' ? c.quem_pediu : null,
    pedido_em: c.situacao === 'ja_havia' ? instanteNormalizado(c.pedido_em) : null,
  };
}
