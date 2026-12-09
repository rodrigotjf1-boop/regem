import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DISPUTAS DO iFOOD NA CENTRAL DE ATENDIMENTO (Onda 1, PR 2 — decisão do dono de 01/11/2026: "vamos usar a disputa do
// iFood, antes descartada"). Fonte: iFood · Plataforma de negociação (developer.ifood.com.br › order › handshake-platform,
// conferida em 02/11/2026). O evento HSD (HANDSHAKE_DISPUTE) traz a negociação: o que o cliente quer (cancelamento total,
// parcial, reembolso ou mais tempo), a fala dele, as fotos, os itens, o PRAZO (`expiresAt`), o que o iFood faz sozinho sem
// resposta (`timeoutAction`) e as propostas que a loja pode fazer. O HSS (HANDSHAKE_SETTLEMENT) diz como terminou. A loja
// responde UMA vez por disputa. Antes de hoje o leitor de eventos confirmava e jogava fora os dois (ifood.poller.ts).

export type AlternativaDaDisputa = {
  id: string;
  tipo: 'REFUND' | 'BENEFIT' | 'ADDITIONAL_TIME' | string;
  /** Valor máximo em CENTAVOS (o iFood manda "value" sem decimais: R$ 1,00 = "100"). */
  maxCentavos: number | null;
  minutos: number[];
  motivos: string[];
};

export type DisputaIfood = {
  id: string;
  pedidoExterno: string | null;
  acao: string; // CANCELLATION | PARTIAL_CANCELLATION | PROPOSED_AMOUNT_REFUND | PROPOSED_ADDITIONAL_TIME | VOID
  tipo: string; // AFTER_DELIVERY | DELAY | PREPARATION_TIME | AFTER_DELIVERY_PARTIALLY
  mensagem: string | null;
  expiraEm: string | null;
  acaoAutomatica: string | null; // ACCEPT_CANCELLATION | REJECT_CANCELLATION | VOID
  alternativas: AlternativaDaDisputa[];
  motivosParaAceitar: string[];
  fotos: Array<{ url: string; tipo: string | null }>;
  itens: Array<{ nome: string | null; codigo: string | null; quantidade: number; centavos: number | null; motivo: string | null }>;
  criadaEm: string | null;
};

const lista = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const texto = (v: unknown): string | null => (v == null || v === '' ? null : String(v));
const centavos = (amount: any): number | null => {
  const n = Number(amount?.value);
  return Number.isFinite(n) ? Math.round(n) : null;
};

/** O evento HSD como a central usa. Lê os campos onde a documentação os põe (e o `metadata` aninhado, por segurança). */
export function lerDisputa(ev: any): DisputaIfood | null {
  const m = ev?.metadata ?? {};
  const id = texto(m.id ?? m.disputeId);
  if (!id) return null;
  const dentro = m.metadata ?? {};
  return {
    id,
    pedidoExterno: texto(ev?.orderId ?? m.orderId),
    acao: String(m.action ?? ''),
    tipo: String(m.handshakeType ?? ''),
    mensagem: texto(m.message),
    expiraEm: texto(m.expiresAt),
    acaoAutomatica: texto(m.timeoutAction),
    alternativas: lista(m.alternatives).map((a) => ({
      id: String(a?.id ?? ''),
      tipo: String(a?.type ?? ''),
      maxCentavos: centavos(a?.metadata?.maxAmount),
      minutos: lista(a?.metadata?.allowedsAdditionalTimeInMinutes).map(Number).filter((n) => Number.isFinite(n) && n > 0),
      motivos: lista(a?.metadata?.allowedsAdditionalTimeReasons).map(String),
    })),
    motivosParaAceitar: lista(m.acceptCancellationReasons ?? dentro.acceptCancellationReasons).map(String),
    fotos: lista(m.evidences ?? dentro.evidences)
      .filter((f) => typeof f?.url === 'string')
      .map((f) => ({ url: String(f.url), tipo: texto(f.contentType) })),
    itens: [...lista(m.item ?? dentro.item), ...lista(m.garnishItems ?? dentro.garnishItems)].map((i) => ({
      nome: texto(i?.name ?? i?.description),
      codigo: texto(i?.externalCode),
      quantidade: Number(i?.quantity) || 1,
      centavos: centavos(i?.amount),
      motivo: texto(i?.reason),
    })),
    criadaEm: texto(m.createdAt ?? ev?.createdAt),
  };
}

/** O resultado do HSS: ACCEPTED | REJECTED | EXPIRED | ALTERNATIVE_REPLIED → a decisão gravada no caso. */
export const DECISAO_DO_ENCERRAMENTO: Record<string, string> = {
  ACCEPTED: 'aceito',
  REJECTED: 'recusado',
  EXPIRED: 'expirou',
  ALTERNATIVE_REPLIED: 'proposta_aceita',
};

type Emitir = (evento: string, dados: any) => unknown;

/** O pedido do Regem a que a disputa se liga (o número, o nome do cliente e a loja vêm dele). */
async function pedidoDaDisputa(db: any, tenantId: string, pedidoExterno: string | null): Promise<any> {
  if (!pedidoExterno) return null;
  return ((
    await db.execute(sql`
      select id, unidade_id, numero, display_id, cliente_nome from pedido_externo
       where tenant_id = ${tenantId} and canal = 'ifood' and external_id = ${pedidoExterno}
       limit 1`)
  ).rows ?? [])[0];
}

/**
 * Abre o CASO da disputa (canal ifood, tipo 'disputa', com o prazo do iFood). Idempotente: o mesmo evento repetido (o iFood
 * reenvia até a confirmação de leitura) não abre outro — índice único por empresa, canal e id da disputa (mig 351). Liga ao
 * pedido do Regem quando ele existe (o número, o nome do cliente e a loja vêm dele). Devolve se abriu agora.
 *
 * A ABERTURA QUE CHEGA DEPOIS DO ENCERRAMENTO (INT-R2-05, auditoria de Integrações, 30/11/2026): a gravação da abertura
 * falhou, o encerramento (HSS) chegou antes da repetição dela. Agora o encerramento grava o caso JÁ resolvido
 * (`registrarEncerramentoDaDisputa`), e a abertura tardia só junta o que o iFood mandou (a fala do cliente, os itens, as
 * fotos) — o caso continua resolvido, sem prazo, e nada "abre" (antes abria um caso de uma disputa já encerrada).
 */
export async function registrarDisputa(
  db: any,
  emitir: Emitir,
  ig: { tenantId: string; unidadeId: string | null },
  ev: any,
): Promise<{ aberto: boolean; id: string | null }> {
  const d = lerDisputa(ev);
  if (!d) return { aberto: false, id: null };
  const p: any = await pedidoDaDisputa(db, ig.tenantId, d.pedidoExterno);
  const r: any = await db.execute(sql`
    insert into atendimento_chamado (tenant_id, unidade_id, tipo, canal, cliente, pedido_id, pedido_numero, mensagem,
                                     prioridade, prazo_em, externo_id, detalhe)
    values (${ig.tenantId}, ${p?.unidade_id ?? ig.unidadeId ?? null}, 'disputa', 'ifood', ${p?.cliente_nome ?? null},
            ${p?.id ?? null}, ${p?.numero != null ? String(p.numero) : null}, ${d.mensagem},
            'normal', ${d.expiraEm}, ${d.id}, ${JSON.stringify({ plataforma: 'ifood', disputa: d })}::jsonb)
    on conflict (tenant_id, canal, externo_id) where externo_id is not null do update
       set detalhe = coalesce(atendimento_chamado.detalhe, '{}'::jsonb) || jsonb_build_object('disputa', excluded.detalhe -> 'disputa'),
           mensagem = coalesce(excluded.mensagem, atendimento_chamado.mensagem),
           cliente = coalesce(atendimento_chamado.cliente, excluded.cliente),
           pedido_id = coalesce(atendimento_chamado.pedido_id, excluded.pedido_id),
           pedido_numero = coalesce(atendimento_chamado.pedido_numero, excluded.pedido_numero),
           unidade_id = coalesce(atendimento_chamado.unidade_id, excluded.unidade_id)
     where atendimento_chamado.status = 'resolvido'
       and jsonb_exists(coalesce(atendimento_chamado.detalhe, '{}'::jsonb), 'encerramento')
       and not jsonb_exists(coalesce(atendimento_chamado.detalhe, '{}'::jsonb), 'disputa')
    returning *, (xmax = 0) as inserido`);
  const row = (r.rows ?? r)[0];
  if (row && !row.inserido) {
    // A abertura tardia completou o caso que o encerramento gravou: nada abre, a tela atualiza.
    emitir('atendimento.mudou', { tenantId: ig.tenantId, id: row.id, motivo: 'ifood_abertura_depois_do_encerramento' });
    return { aberto: false, id: row.id };
  }
  if (row) {
    delete row.inserido;
    emitir('atendimento.novo', { tenantId: ig.tenantId, chamado: row });
  }
  return { aberto: !!row, id: row?.id ?? null };
}

export type EncerramentoDaDisputa = {
  status: string;
  motivo: string | null;
  proposta: { tipo: string; centavos: number | null; minutos: number | null } | null;
  em: string;
};

/**
 * Os minutos da proposta de MAIS TEMPO no encerramento (INT-R1-83, auditoria de Integrações d8e23ffe, 09/12/2026).
 * O HSS da doc oficial (iFood · Eventos de pedido e Guia de negociação, exemplo HANDSHAKE_SETTLEMENT com ADDITIONAL_TIME) traz
 * `selectedDisputeAlternative.metadata.additionalTimeMinutes`; o Regem lia `additionalTimeInMinutes` — a grafia do CORPO que a
 * loja manda no `POST /disputes/{id}/alternative` e da lista do HSD (`allowedsAdditionalTimeInMinutes`) — e o caso gravava
 * os minutos nulos. A grafia antiga fica como reserva (os testes e algum evento antigo a usam). Ausente/zero = null.
 */
export function minutosDoEncerramento(meta: any): number | null {
  const n = Number(meta?.additionalTimeMinutes ?? meta?.additionalTimeInMinutes);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * O encerramento do HSS como o caso guarda — UMA leitura para os dois caminhos (o que resolve o caso aberto e o que grava o
 * caso já resolvido sem a abertura, INT-R2-05). `null` = o evento não traz o id da disputa.
 */
export function lerEncerramento(ev: any): { disputa: string; encerramento: EncerramentoDaDisputa } | null {
  const m = ev?.metadata ?? {};
  const disputa = texto(m.disputeId);
  if (!disputa) return null;
  const alt = m.selectedDisputeAlternative;
  return {
    disputa,
    encerramento: {
      status: String(m.status ?? ''),
      motivo: texto(m.reason),
      proposta: alt
        ? {
            tipo: String(alt.type ?? ''),
            centavos: centavos(alt.metadata?.amount),
            minutos: minutosDoEncerramento(alt.metadata),
          }
        : null,
      em: texto(ev?.createdAt) ?? new Date().toISOString(),
    },
  };
}

/**
 * O iFood ENCERROU a disputa (HSS): grava como terminou e resolve o caso que ainda estava aberto (o prazo venceu, ou a
 * loja respondeu pelo app do iFood). Caso já resolvido (a loja respondeu pela central) só ganha o resultado. Disputa que a
 * central nunca viu: nada a fazer AQUI — o poller usa `registrarEncerramentoDaDisputa`, que também grava o encerramento
 * que chega sem a abertura (INT-R2-05).
 */
export async function registrarEncerramento(db: any, emitir: Emitir, tenantId: string, ev: any): Promise<boolean> {
  const lido = lerEncerramento(ev);
  if (!lido) return false;
  const { disputa, encerramento } = lido;
  const status = encerramento.status;
  const r: any = await db.execute(sql`
    update atendimento_chamado
       set detalhe = coalesce(detalhe, '{}'::jsonb) || jsonb_build_object('encerramento', ${JSON.stringify(encerramento)}::jsonb),
           decisao = case when status = 'aberto' then ${DECISAO_DO_ENCERRAMENTO[status] ?? null} else decisao end,
           resolvido_em = case when status = 'aberto' then now() else resolvido_em end,
           prazo_em = null,
           aguardando_desde = null,
           status = 'resolvido'
     where tenant_id = ${tenantId} and canal = 'ifood' and externo_id = ${disputa}
     returning id`);
  const row = (r.rows ?? r)[0];
  if (row) emitir('atendimento.mudou', { tenantId, id: row.id, motivo: 'ifood_encerrou' });
  return !!row;
}

const RESULTADO_EM_TEXTO: Record<string, string> = {
  aceito: 'aceita',
  recusado: 'recusada',
  expirou: 'o prazo venceu',
  proposta_aceita: 'a proposta foi aceita',
};

/**
 * O ENCERRAMENTO da disputa (HSS) como o poller grava (INT-R2-05, auditoria de Integrações, 30/11/2026). Antes, sem o caso
 * da abertura (a gravação do HSD tinha falhado e ele ainda ia voltar), `registrarEncerramento` não achava nada, devolvia
 * falso e o HSS era confirmado mesmo assim — e a abertura repetida depois abria um caso de uma disputa já encerrada.
 * Agora a MESMA gravação resolve o caso que existe ou cria o caso JÁ resolvido, correlacionado pelo id da disputa (o mesmo
 * índice único da abertura), ligado ao pedido; a abertura tardia só o completa (`registrarDisputa`). Uma instrução só
 * (insert … on conflict): o encerramento e a abertura chegando juntos não abrem nem perdem nada. `false` = o evento não
 * traz o id da disputa (nada a correlacionar): quem chama grava a forma na telemetria antes de confirmar.
 */
export async function registrarEncerramentoDaDisputa(
  db: any,
  emitir: Emitir,
  ig: { tenantId: string; unidadeId: string | null },
  ev: any,
): Promise<boolean> {
  const m = ev?.metadata ?? {};
  const lido = lerEncerramento(ev);
  if (!lido) return false;
  const { disputa, encerramento } = lido;
  const status = encerramento.status;
  const decisao = DECISAO_DO_ENCERRAMENTO[status] ?? null;
  const p: any = await pedidoDaDisputa(db, ig.tenantId, texto(ev?.orderId ?? m.orderId));
  const resultado = decisao ? RESULTADO_EM_TEXTO[decisao] : null;
  const mensagem = `O iFood encerrou uma disputa deste pedido${resultado ? ` (${resultado})` : ''} antes de o Regem receber a abertura dela.`;
  const r: any = await db.execute(sql`
    insert into atendimento_chamado (tenant_id, unidade_id, tipo, canal, cliente, pedido_id, pedido_numero, mensagem,
                                     prioridade, externo_id, detalhe, status, decisao, resolvido_em)
    values (${ig.tenantId}, ${p?.unidade_id ?? ig.unidadeId ?? null}, 'disputa', 'ifood', ${p?.cliente_nome ?? null},
            ${p?.id ?? null}, ${p?.numero != null ? String(p.numero) : null}, ${mensagem}, 'normal', ${disputa},
            jsonb_build_object('plataforma', 'ifood', 'encerramento', ${JSON.stringify(encerramento)}::jsonb),
            'resolvido', ${decisao}, now())
    on conflict (tenant_id, canal, externo_id) where externo_id is not null do update
       set detalhe = coalesce(atendimento_chamado.detalhe, '{}'::jsonb) || jsonb_build_object('encerramento', ${JSON.stringify(encerramento)}::jsonb),
           decisao = case when atendimento_chamado.status = 'aberto' then ${decisao} else atendimento_chamado.decisao end,
           resolvido_em = case when atendimento_chamado.status = 'aberto' then now() else atendimento_chamado.resolvido_em end,
           prazo_em = null,
           aguardando_desde = null,
           status = 'resolvido'
    returning id, (xmax = 0) as inserido`);
  const row = (r.rows ?? r)[0];
  if (!row) throw new Error(`o encerramento da disputa ${disputa.slice(0, 12)} não foi gravado`);
  emitir('atendimento.mudou', { tenantId: ig.tenantId, id: row.id, motivo: row.inserido ? 'ifood_encerrou_sem_abertura' : 'ifood_encerrou' });
  return true;
}
