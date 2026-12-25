import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { segredoDoRoboOk } from '../../common/segredo-robo';
import { appDoEntregadorLigadoSql } from '../../common/app-do-entregador';
import { avisarEntregador } from '../../common/aviso-ao-entregador';
import { textoDoRecadoDoCliente } from '../../common/cancelamento-pelo-cliente';
import { modoEntrega } from '../entregador/modo-entrega';
import { type Emitir, conversaDaChave } from './atendente-no-chat';
import { STATUS_EM_ANDAMENTO, destinoDoRecado } from './robo-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RECADO DO CLIENTE À ENTREGA PELO CHAT DO iFOOD E DA 99 (F2a/F2b da Q9 — `mockups/regem-chat-ponte-como-whatsapp.html`,
// CH-2, CH-3 e CH-8; aprovado pelo dono em 09/12/2026 com as recomendadas). O atendente passa o recado ("moro nos fundos",
// "o cliente quer falar com o entregador") pela ferramenta `recado_para_a_entrega`: ao app do entregador da LOJA quando ele
// está marcado no pedido que saiu e com o app LIGADO (ERR-1943); senão, à tela da loja (a tabela `entrega_recado`, mig 571, só
// na nuvem — o atendente roda na nuvem). CH-4 (o dono): hoje o iFood e a 99 saem pela Eclética, sem entregador marcado — o recado vai à tela da loja.
// O atendente só diz "avisei" com `ok: true`, que só sai DEPOIS de gravar; toda recusa devolve o motivo exato e a frase que a
// IA usa, sem acrescentar outro (V131). O telefone nunca vai ao chat (a plataforma proíbe) — o recado vai à loja, não ao chat.

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

/** O recado guardado tem no máximo tantas letras (o aviso do entregador corta em 500 com o começo "Recado do cliente…"). */
export const RECADO_MAX = 400;

/** O recado de quem só quer falar com o entregador (CH-3). */
export const QUER_FALAR = 'O cliente quer falar com o entregador.';

/** O mesmo recado repetido ao entregador dentro deste tempo não vai de novo (a IA chamou duas vezes, a fala repetiu). */
export const MIN_DO_RECADO_REPETIDO = 30;

/** O texto da lista de situações em andamento no SQL — a mesma do `destinoDoRecado` (V74). */
const EM_ANDAMENTO_SQL = sql.join(
  STATUS_EM_ANDAMENTO.map((s) => sql`${s}`),
  sql`, `,
);

/**
 * SQL: o pedido `o` é do MESMO cliente da 99 que o pedido do apelido `pe` (o `uid` do `receive_address`), em andamento e nos
 * mesmos 2 dias em que a ponte liga a conversa pelo cliente (o `receber`). A CH-8 e a escolha do pedido usam este trecho.
 */
const mesmoClienteDa99Sql = (pe: string): SQL =>
  sql.join(
    [
      sql.raw(`o.tenant_id = ${pe}.tenant_id and o.canal = ${pe}.canal and o.canal = '99food'`),
      sql`o.criado_em > now() - interval '2 days'`,
      sql`o.status in (${EM_ANDAMENTO_SQL})`,
      sql.raw(`coalesce(${pe}.raw -> 'receive_address' ->> 'uid', '') <> ''`),
      sql.raw(`o.raw -> 'receive_address' ->> 'uid' = ${pe}.raw -> 'receive_address' ->> 'uid'`),
    ],
    sql` and `,
  );

/**
 * SQL (boolean): CH-8 — na 99 a conversa é do CLIENTE (o uid), não do pedido; outro pedido dele em andamento nos mesmos 2
 * dias = dois pedidos (o atendente pergunta qual antes de passar recado). A MESMA conta no pedido que a IA lê (`roboNoLote`)
 * e na ferramenta do recado (V74).
 */
export const doisPedidosSql = (pe: string): SQL =>
  sql`(exists (select 1 from pedido_externo o where ${mesmoClienteDa99Sql(pe)} and o.id <> ${sql.raw(`${pe}.id`)}))`;

/**
 * SQL (uuid ou null): o entregador da LOJA marcado no pedido `pe`, só com o app dele ligado agora (ERR-1943) — num app fechado o
 * recado ficaria onde ninguém lê: vai à tela da loja, que passa a ele. A MESMA conta no pedido que a IA lê (`roboNoLote`) e na
 * ferramenta do recado (V74).
 */
export const entregadorDoRecadoSql = (tenantId: string, pe: string): SQL =>
  sql`(case when ${appDoEntregadorLigadoSql(tenantId, sql.raw(`${pe}.entregador_id`))} then ${sql.raw(`${pe}.entregador_id`)} end)`;

/** Só os dígitos do número do pedido (o cliente diz "o 1234", "#1234", "pedido 1234"). */
const digitos = (v: unknown): string => String(v ?? '').replace(/\D/g, '');

/**
 * O pedido que o cliente disse entre os dele em andamento (CH-8): o número igual; senão, o ÚNICO cujo número termina com o
 * que ele disse (3 dígitos ou mais — "o final 34" não escolhe). Nenhum ou mais de um → null.
 */
export function pedidoQueOClienteDisse<T extends { numero: unknown }>(candidatos: T[], disse: unknown): T | null {
  const d = digitos(disse);
  if (!d) return null;
  const igual = candidatos.filter((c) => digitos(c.numero) === d);
  if (igual.length === 1) return igual[0];
  if (igual.length > 1 || d.length < 3) return null;
  const final = candidatos.filter((c) => digitos(c.numero).endsWith(d));
  return final.length === 1 ? final[0] : null;
}

/** O recado limpo: uma linha, sem espaço sobrando, até `RECADO_MAX` letras. */
export function recadoLimpo(v: unknown): string {
  const t = (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim();
  return t.length > RECADO_MAX ? `${t.slice(0, RECADO_MAX - 1).trimEnd()}…` : t;
}

/** O corpo da rota do recado: só os campos que a ferramenta manda (V158). */
export type CorpoDoRecado = { recado: string; querFalar: boolean; pedido: string };

const CAMPOS_DO_CORPO = new Set(['recado', 'querFalar', 'pedido', 'instancia']);

/**
 * Confere o corpo da rota ANTES de ler qualquer coisa (V158): só `recado` (texto), `querFalar` (sim/não), `pedido` (o número
 * que o cliente disse, texto ou número) e `instancia` (a chave, que a rota também aceita na URL). Campo a mais ou de outro
 * tipo → 400 com o nome — nunca "consertado" calado.
 */
export function conferirCorpoDoRecado(dto: unknown): CorpoDoRecado {
  const b: Record<string, unknown> = dto && typeof dto === 'object' && !Array.isArray(dto) ? (dto as any) : {};
  if (dto != null && (typeof dto !== 'object' || Array.isArray(dto))) throw new BadRequestException('Corpo do recado inválido.');
  const demais = Object.keys(b).filter((k) => !CAMPOS_DO_CORPO.has(k));
  if (demais.length) throw new BadRequestException(`Campos que o recado não aceita: ${demais.join(', ')}.`);
  if (b.recado != null && typeof b.recado !== 'string') throw new BadRequestException('recado: tem de ser texto.');
  if (b.querFalar != null && typeof b.querFalar !== 'boolean') throw new BadRequestException('querFalar: tem de ser sim ou não (true/false).');
  if (b.pedido != null && typeof b.pedido !== 'string' && typeof b.pedido !== 'number')
    throw new BadRequestException('pedido: tem de ser o número do pedido.');
  if (b.instancia != null && typeof b.instancia !== 'string') throw new BadRequestException('instancia: tem de ser texto.');
  return { recado: (b.recado as string) ?? '', querFalar: b.querFalar === true, pedido: b.pedido == null ? '' : String(b.pedido) };
}

/** O texto que vai ao entregador e à tela da loja: o recado, e o "quer falar" junto quando o cliente pediu (CH-3). */
export function textoDoRecado(recado: string, querFalar: boolean): string {
  if (!recado) return QUER_FALAR;
  return querFalar ? `${QUER_FALAR} ${recado}` : recado;
}

/** Por que o recado não foi — o motivo que volta à IA. */
export type MotivoDoRecado =
  | 'sem_recado'
  | 'sem_pedido'
  | 'dois_pedidos'
  | 'pedido_nao_achado'
  | 'pedido_encerrado'
  | 'retirada'
  | 'entregador_da_plataforma';

export type RespostaDoRecado =
  | { ok: true; foiPara: 'entregador' | 'loja'; jaEstava: boolean; numero: string | null; mensagem: string }
  | { ok: false; motivo: MotivoDoRecado; numero?: string | null; pedidos?: string[]; mensagem: string };

export const SITUACAO_ENCERRADA: Record<string, string> = {
  entregue: 'já foi entregue',
  concluido: 'já foi concluído',
  cancelado: 'foi cancelado',
};

/**
 * A frase de cada resposta à IA (V131: o motivo exato e o que dizer, "sem acrescentar outro"). Pura — o teste confere cada
 * uma; `n` é o número do pedido ("#1234") ou vazio.
 */
export function mensagemDoRecado(
  r: { ok: true; foiPara: 'entregador' | 'loja'; jaEstava: boolean } | { ok: false; motivo: MotivoDoRecado },
  o: { numero?: string | null; canal?: string | null; status?: string | null; pedidos?: string[] } = {},
): string {
  const n = o.numero ? ` #${String(o.numero).replace(/^#/, '')}` : '';
  const app = o.canal === 'ifood' ? 'do iFood' : o.canal === '99food' ? 'da 99' : 'da plataforma';
  if (r.ok) {
    if (r.foiPara === 'entregador')
      return r.jaEstava
        ? `Esse recado já tinha ido ao app do entregador do pedido${n}. Diga ao cliente que o entregador já está avisado — não prometa resposta nem horário.`
        : `Recado gravado e enviado ao app do entregador do pedido${n}. Diga ao cliente que você avisou o entregador — não prometa resposta nem horário.`;
    return r.jaEstava
      ? `Esse recado já estava na tela da loja, no pedido${n}. Diga ao cliente que a loja já tem o recado — não prometa resposta nem horário.`
      : `Recado gravado na tela da loja, no pedido${n}; a loja passa a quem for levar. Diga ao cliente que você avisou a loja — não prometa resposta nem horário.`;
  }
  switch (r.motivo) {
    case 'sem_recado':
      return 'Faltou o recado: mande o que o cliente pediu para avisar, com as palavras dele, ou querFalar = true se ele só quer falar com o entregador.';
    case 'sem_pedido':
      return 'Esta conversa não está ligada a nenhum pedido: o recado não tem para onde ir. Chame a equipe com o recado (chamar_atendente) — não diga que avisou.';
    case 'dois_pedidos':
      return `O cliente tem dois pedidos em andamento${o.pedidos?.length ? ` (${o.pedidos.map((p) => `#${p}`).join(' e ')})` : ''}. Pergunte de qual pedido é o recado e chame esta ferramenta de novo com o número que ele disser no campo pedido — não diga que avisou.`;
    case 'pedido_nao_achado':
      return `Nenhum pedido do cliente em andamento tem esse número${o.pedidos?.length ? ` (os dele: ${o.pedidos.map((p) => `#${p}`).join(' e ')})` : ''}. Pergunte de novo qual é o pedido — não diga que avisou.`;
    case 'pedido_encerrado':
      return `O pedido${n} ${SITUACAO_ENCERRADA[String(o.status)] ?? 'não está mais em andamento'}: não há entrega para levar o recado. Diga isso ao cliente, sem acrescentar outro motivo; se ele tiver um problema com o pedido, chame a equipe.`;
    case 'retirada':
      return `O pedido${n} é para retirar na loja: não há entregador para receber recado. Diga isso ao cliente, sem acrescentar outro motivo; se ele quiser mudar para entrega ou avisar a loja de algo da retirada, chame a equipe.`;
    case 'entregador_da_plataforma':
      return `Quem leva o pedido${n} é o entregador ${app}: o Regem não fala com ele. Diga ao cliente para acompanhar e falar com o entregador pelo app ${app} — sem acrescentar outro motivo e sem prometer que avisou.`;
  }
}

/** O pedido da conversa e os do mesmo cliente em andamento (só na 99, para a CH-8). */
async function lerPedido(db: any, tenantId: string, pedidoId: string) {
  const [p] = linhas(
    await db.execute(sql`
      select pe.id, pe.tenant_id as "tenantId", pe.unidade_id as "unidadeId", pe.status, pe.tipo, pe.canal, pe.raw,
             pe.display_id as numero, ${entregadorDoRecadoSql(tenantId, 'pe')} as "entregadorId",
             ${doisPedidosSql('pe')} as "doisPedidos", pe.comanda_id as "comandaId",
             (select rc.muda_pedido from robo_config rc where rc.tenant_id = pe.tenant_id limit 1) as "mudaPedido",
             case when pe.canal = '99food' then (
               select coalesce(json_agg(json_build_object('id', o.id, 'numero', o.display_id) order by o.criado_em, o.id), '[]'::json)
                 from pedido_externo o where ${mesmoClienteDa99Sql('pe')}
             ) end as "doCliente"
        from pedido_externo pe
       where pe.tenant_id = ${tenantId}::uuid and pe.id = ${pedidoId}::uuid`),
  );
  return p ?? null;
}

/**
 * O pedido de que o recado fala, a mesma escolha para a entrega e para a cozinha: o da conversa; com dois pedidos do cliente em
 * andamento (CH-8, só na 99), o do número que ELE disse. Sem número, ou com um que não é dele, volta o motivo e os números.
 */
export async function pedidoDoRecado(
  db: any,
  tenantId: string,
  pedidoId: string | null,
  disse: unknown,
): Promise<{ pedido: any } | { motivo: 'sem_pedido' | 'dois_pedidos' | 'pedido_nao_achado'; pedidos?: string[] }> {
  const p = pedidoId ? await lerPedido(db, tenantId, pedidoId) : null;
  if (!p) return { motivo: 'sem_pedido' };
  if (p.doisPedidos !== true) return { pedido: p };
  const doCliente: { id: string; numero: string }[] = Array.isArray(p.doCliente) ? p.doCliente : [];
  const pedidos = doCliente.map((d) => String(d.numero ?? '')).filter(Boolean);
  if (!digitos(disse)) return { motivo: 'dois_pedidos', pedidos };
  const escolhido = pedidoQueOClienteDisse(doCliente, disse);
  if (!escolhido) return { motivo: 'pedido_nao_achado', pedidos };
  const dele = await lerPedido(db, tenantId, String(escolhido.id));
  return dele ? { pedido: dele } : { motivo: 'sem_pedido' };
}

/**
 * A ferramenta `recado_para_a_entrega` (rota `POST publico/bot/pedido/recado-da-entrega`, só na nuvem): a senha do robô e a
 * chave `chat:` da conversa (a empresa, a loja e o pedido saem dela — nunca do que a IA escreveu, V79). O número que o cliente
 * disse (`pedido`) só ESCOLHE entre os pedidos dele em andamento (CH-8). Decide pelo `destinoDoRecado` (a mesma regra do campo
 * `recadoVaiPara` que a IA lê) e grava: o aviso ao entregador (o que já existe, mig 391) ou o recado na tela da loja (mig 571,
 * um por texto aberto — o repetido não grava de novo). Avisa a tela pelo tempo real depois de gravar.
 */
export async function recadoDaEntregaNoChat(
  db: any,
  emitir: Emitir | undefined,
  segredo: string,
  instancia: string,
  dto: CorpoDoRecado,
): Promise<RespostaDoRecado> {
  if (!segredoDoRoboOk(segredo)) throw new UnauthorizedException('Não autorizado.');
  const c = await conversaDaChave(db, instancia);
  if (!c) throw new NotFoundException('Conversa do chat não encontrada.');
  const querFalar = dto?.querFalar === true;
  const recado = recadoLimpo(dto?.recado);
  if (!recado && !querFalar) return { ok: false, motivo: 'sem_recado', mensagem: mensagemDoRecado({ ok: false, motivo: 'sem_recado' }) };
  const achado = await pedidoDoRecado(db, c.tenantId, c.pedidoId, dto?.pedido);
  if ('motivo' in achado) {
    const { motivo, pedidos } = achado;
    return { ok: false, motivo, ...(pedidos ? { pedidos } : { numero: null }), mensagem: mensagemDoRecado({ ok: false, motivo }, { pedidos }) };
  }
  const p = achado.pedido;

  const numero: string | null = p.numero ? String(p.numero) : null;
  const ctx = { numero, canal: p.canal, status: p.status };
  // A escolha do cliente já resolveu a CH-8: o pedido escolhido segue a regra de sempre.
  const destino = destinoDoRecado({
    status: String(p.status ?? ''),
    modo: modoEntrega({ tipo: p.tipo, canal: p.canal, raw: p.raw }),
    entregadorId: p.entregadorId,
    doisPedidos: false,
  });
  if (destino.naoDa) {
    return { ok: false, motivo: destino.naoDa, numero, mensagem: mensagemDoRecado({ ok: false, motivo: destino.naoDa }, ctx) };
  }

  const texto = textoDoRecado(recado, querFalar);
  if (destino.vaiPara === 'entregador') {
    const paraOApp = textoDoRecadoDoCliente(numero, texto);
    // O mesmo recado já foi ao app há pouco (a IA chamou de novo, a fala repetiu): não manda outro.
    const [ja] = linhas(
      await db.execute(sql`
        select id from entregador_aviso
         where tenant_id = ${c.tenantId}::uuid and pedido_id = ${p.id}::uuid and origem = 'atendimento'
           and texto = ${paraOApp.slice(0, 500)} and respondido_em is null
           and criado_em > now() - make_interval(mins => ${MIN_DO_RECADO_REPETIDO})
         limit 1`),
    );
    if (ja) {
      const r = { ok: true as const, foiPara: 'entregador' as const, jaEstava: true };
      return { ...r, numero, mensagem: mensagemDoRecado(r, ctx) };
    }
    const aviso = await avisarEntregador(db, {
      tenantId: c.tenantId,
      pedidoId: String(p.id),
      origem: 'atendimento',
      motivo: 'outro',
      texto: paraOApp,
    });
    if (aviso.estado === 'avisado') {
      // O app do entregador lê os avisos abertos de tempo em tempo (como o aviso do WhatsApp): sem sinal à parte.
      const r = { ok: true as const, foiPara: 'entregador' as const, jaEstava: false };
      return { ...r, numero, mensagem: mensagemDoRecado(r, ctx) };
    }
    // Mudou entre a leitura e o aviso (o entregador saiu do pedido, fechou o app): vale a tela da loja.
  }

  const [novo] = linhas(
    await db.execute(sql`
      insert into entrega_recado (tenant_id, unidade_id, pedido_id, canal, origem, texto, quer_falar)
      values (${c.tenantId}::uuid, ${p.unidadeId ?? null}::uuid, ${p.id}::uuid, ${p.canal}, 'chat', ${texto}, ${querFalar})
      on conflict (pedido_id, md5(texto)) where visto_em is null do nothing
      returning id`),
  );
  if (novo) emitir?.('entrega.recado', { tenantId: c.tenantId, unidadeId: p.unidadeId ?? null, pedidoId: String(p.id), id: String(novo.id) });
  const r = { ok: true as const, foiPara: 'loja' as const, jaEstava: !novo };
  return { ...r, numero, mensagem: mensagemDoRecado(r, ctx) };
}
