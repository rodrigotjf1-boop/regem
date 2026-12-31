import { sql, type SQL } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { delicadaNaAvaliacao } from './assunto-delicado';
import { diaDe, emMs, horaDe, linhas, listaPg, type Executor, type Loja } from './avaliacoes.comum';
import type { Envio, NoLugar } from './avaliacoes-de-fora';
import { DIAS_DA_TELA, DIAS_DE_GUARDA_DO_GOOGLE, falta, prazoDe, situacaoDe, type Avaliacao, type Lugar, type Situacao } from './avaliacoes.regras';
import { esperaPronta, motivoDa, type PassosDoPedido } from './motivo-da-nota';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LER AS TRÊS FONTES NUMA LISTA SÓ (RC1). A do cardápio vem de `pedido_avaliacao` (mig 453), e a do iFood e a do Google, de
// `avaliacao_externa` (mig 647). Cada uma continua sendo de quem já cuidava dela: aqui só se lê. A resposta dada pela Central de Atendimento
// aparece pelo caso, sem esperar a leitura seguinte do iFood.

export type DispensadaPor = 'falei' | 'xingamento' | 'deixar';

/** Uma avaliação com o que a lista, a gaveta e quem publica precisam. */
export interface Lida extends Avaliacao {
  fuso: string | null;
  emMs: number;
  sit: Situacao;
  por: string | null;
  prazo: string;
  /** O que o cliente marcou em "O que pesou?", no formulário do cardápio. */
  pesou: string[];
  passos: PassosDoPedido | null;
  versao: number;
  externoId: string | null;
  resposta: string | null;
  respondidaEm: number | null;
  respondidaPor: string | null;
  envio: Envio | null;
  envioPedido: string | null;
  envioTexto: string | null;
  envioMotivo: string | null;
  envioEm: number | null;
  dispensadaPor: DispensadaPor | null;
  dispensadaEm: number | null;
  proposta: string | null;
  /** Quantas vezes já se tentou escrever a proposta. */
  tentativas: number;
  casoId: string | null;
  /** Quando a Central fechou o caso dela. */
  casoFechadoEm: number | null;
  cliente: string | null;
}

export interface OQueLer {
  tenantId: string;
  lojas: readonly Loja[];
  /** A avaliação que o lugar não disse de que loja é. */
  semLoja: boolean;
  agora: number;
  /** Uma só. */
  id?: string;
}

const horaDoPasso = (coluna: string): SQL => emMs(sql.raw(coluna));
const PASSOS = sql`
  ${horaDoPasso('p.criado_em')} as "criadoEm", ${horaDoPasso('p.pronto_em')} as "prontoEm", ${horaDoPasso('p.despachado_em')} as "saiuEm",
  ${horaDoPasso('coalesce(p.entregue_em, z.fim_em)')} as "entregueEm", ${horaDoPasso('z.prometido_ate')} as "prometidoAte",
  (p.tipo <> 'entrega') as retirada, p.cliente_nome as cliente`;
const O_PEDIDO = sql`left join pedido_externo p on p.id = a.pedido_id and p.tenant_id = a.tenant_id left join pedido_prazo z on z.pedido_id = p.id and z.tenant_id = p.tenant_id`;

/** As do período inteiro (ou uma só, pelo id), já com a situação. A ordem é de quem mostra. */
export async function lerAvaliacoes(ex: Executor, o: OQueLer): Promise<Lida[]> {
  const { tenantId, lojas, agora } = o;
  const hoje = diaDe(agora, null);
  const desde = (dias: number): SQL => instanteDe(somarDias(hoje, -(dias - 1)));
  const ids = listaPg(lojas.map((l) => l.id));
  const daLoja = o.semLoja ? sql`(a.unidade_id = any(${ids}::uuid[]) or a.unidade_id is null)` : sql`a.unidade_id = any(${ids}::uuid[])`;
  const doId = o.id ? sql`and a.id = ${o.id}::uuid` : sql``;

  const deFora = linhas(await ex.execute(sql`
    select a.id::text as id, a.lugar, a.unidade_id::text as loja, a.nota::float8 as nota, a.texto, ${horaDoPasso('a.avaliada_em')} as em, a.pedido_id::text as "pedidoId",
           a.pedido_numero as pedido, a.externo_id as "externoId", a.no_lugar as "noLugar", a.resposta, ${horaDoPasso('a.respondida_em')} as "respondidaEm",
           a.respondida_por_nome as "respondidaPor", a.envio_situacao as envio, a.envio_pedido::text as "envioPedido", a.envio_texto as "envioTexto", a.envio_motivo as "envioMotivo",
           ${horaDoPasso('a.envio_em')} as "envioEm", a.dispensada_motivo as "dispensadaPor", ${horaDoPasso('a.dispensada_em')} as "dispensadaEm", a.proposta, a.proposta_tentativas as tentativas, a.versao,
           c.id::text as "casoId", c.status as "casoStatus", ${horaDoPasso('c.resolvido_em')} as "casoFechadoEm", c.decisao as "casoDecisao", c.detalhe -> 'resposta' as "daCentral", ${PASSOS}
      from avaliacao_externa a ${O_PEDIDO}
      left join atendimento_chamado c on c.tenant_id = a.tenant_id and a.lugar = 'ifood' and c.canal = 'ifood' and c.externo_id = 'avaliacao:' || a.externo_id
     where a.tenant_id = ${tenantId}::uuid and a.avaliada_em >= ${desde(DIAS_DA_TELA)} and ${daLoja} ${doId}
       and (a.lugar <> 'google' or a.avaliada_em >= ${desde(DIAS_DE_GUARDA_DO_GOOGLE)})`));
  const doCardapio = o.id && deFora.length ? [] : linhas(await ex.execute(sql`
    select a.id::text as id, 'regem' as lugar, a.unidade_id::text as loja, a.nota::float8 as nota, a.comentario as texto, a.pesou, ${horaDoPasso('a.criado_em')} as em,
           a.pedido_id::text as "pedidoId", coalesce(p.display_id, p.numero::text) as pedido, c.id::text as "casoId", c.status as "casoStatus", ${horaDoPasso('c.resolvido_em')} as "casoFechadoEm", ${PASSOS}
      from pedido_avaliacao a ${O_PEDIDO}
      left join atendimento_chamado c on c.id = a.chamado_id and c.tenant_id = a.tenant_id
     where a.tenant_id = ${tenantId}::uuid and a.criado_em >= ${desde(DIAS_DA_TELA)} and ${daLoja} ${doId}`));

  const porId = new Map(lojas.map((l) => [l.id, l]));
  return [...deFora, ...doCardapio].map((x) => montar(x, porId.get(x.loja) ?? null, agora));
}

function montar(x: any, loja: Loja | null, agora: number): Lida {
  const fuso = loja?.fuso ?? null;
  const lugar = x.lugar as Lugar;
  const texto = x.texto?.trim() || null;
  const pesou: string[] = Array.isArray(x.pesou) ? x.pesou.map(String) : [];
  const passos: PassosDoPedido | null = x.pedidoId && x.criadoEm != null
    ? { criadoEm: x.criadoEm, prontoEm: x.prontoEm, saiuEm: x.saiuEm, entregueEm: x.entregueEm, prometidoAte: x.prometidoAte, retirada: !!x.retirada }
    : null;
  const noLugar = x.noLugar as NoLugar | undefined;
  const casoFechado = x.casoStatus === 'resolvido';
  const daCentral = x.daCentral && typeof x.daCentral === 'object' ? x.daCentral : null;
  const a: Avaliacao = {
    id: x.id, lugar, lojaId: x.loja ?? null, loja: loja?.nome ?? null, nota: x.nota ?? null, texto, dia: diaDe(x.em, fuso), hora: horaDe(x.em, fuso), pedidoId: x.pedidoId ?? null,
    pedido: x.pedido ?? null, motivo: motivoDa({ nota: x.nota ?? null, texto, pesou }), espera: passos ? esperaPronta(passos) : null,
    aberta: noLugar === 'aberta', respondida: noLugar === 'respondida' || !!daCentral || x.casoDecisao === 'respondida_no_ifood',
    conferindo: x.envio === 'mandando' || x.envio === 'conferindo',
    // O caso que alguém fechou na Central sem responder também é uma escolha da loja.
    dispensada: !!x.dispensadaPor || (lugar === 'ifood' && casoFechado && !daCentral && !/_ifood$/.test(x.casoDecisao ?? '')),
    casoAberto: lugar === 'regem' && !!x.casoId && !casoFechado,
    delicada: delicadaNaAvaliacao(texto),
  };
  const { sit, por } = situacaoDe(a, diaDe(agora, fuso));
  const naCentral = daCentral ? Date.parse(String(daCentral.em ?? '')) : NaN;
  return {
    ...a, fuso, emMs: x.em, sit, por, prazo: sit === 'responder' ? prazoDe(a) : '', pesou, passos, versao: Number(x.versao ?? 0), externoId: x.externoId ?? null,
    resposta: x.resposta ?? daCentral?.texto ?? null, respondidaEm: x.respondidaEm ?? (Number.isFinite(naCentral) ? naCentral : null), respondidaPor: x.respondidaPor ?? daCentral?.por ?? null,
    envio: x.envio ?? null, envioPedido: x.envioPedido ?? null, envioTexto: x.envioTexto ?? null, envioMotivo: x.envioMotivo ?? null, envioEm: x.envioEm ?? null,
    dispensadaPor: x.dispensadaPor ?? null, dispensadaEm: x.dispensadaEm ?? null, proposta: x.proposta ?? null, tentativas: Number(x.tentativas ?? 0), casoId: x.casoId ?? null,
    casoFechadoEm: casoFechado ? (x.casoFechadoEm ?? null) : null, cliente: x.cliente ?? null,
  };
}

/** Quando vence, como a tela diz ("vence em 2 dias"). Vazio: não tem prazo. */
export const venceEm = (a: Lida, agora: number): string => (a.prazo ? falta(a.prazo, diaDe(agora, a.fuso)) : '');
