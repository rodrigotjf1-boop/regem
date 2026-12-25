import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { Observacao } from '../../common/chamadas-externas';
import { trechoSeguro } from '../../common/chamadas-externas';
import { ehServidorLocal } from '../../common/modo';
import { sqlRespostaQueNaoEhFalhaDoAnotaAi } from '../integracoes/anotaai/anotaai-desfecho';
import { DESTINO_DA_LOJA } from './pedido-na-loja';

/* eslint-disable @typescript-eslint/no-explicit-any */

// REGISTRO DOS ENVIOS DO PEDIDO (mig 305) — o que o Regem mandou ao canal e ao cliente a cada
// mudança de status, se deu certo e o motivo quando não deu. Decisão do dono (02/10/2026):
// REGISTRAR E MOSTRAR, sem mudar o envio. Aqui ninguém reenvia nada, ninguém barra nada.
//
// Regras deste arquivo:
//  • gravar o registro NUNCA lança e nunca atrasa o pedido — é chamado em segundo plano;
//  • o registro é DESTA máquina (a tabela não sincroniza): a loja vê o que ela tentou;
//  • não se guarda corpo, token nem telefone — só o resultado e um motivo curto.

const log = new Logger('PedidoEnvio');

export type ResultadoEnvio = 'enviado' | 'falhou' | 'nao_enviado';

/** Devolvido pelo trecho que envia quando ele decide NÃO chamar o canal. */
export class NaoEnviado {
  constructor(
    readonly motivo: string,
    /** false = nem vale registro (ex.: a entrega é do canal, não há o que mandar). */
    readonly registrar = true,
    /** true = não saiu porque ESTA máquina não tem a credencial do canal. */
    readonly semCredencial = false,
  ) {}
}
/**
 * Devolvido pelo trecho que envia quando o canal RESPONDEU, mas a resposta não é falha do envio: o pedido já estava no estado
 * pedido ("já está finalizado" ao finalizar → enviado) ou o canal não aceita mais mudança nele ("já foi cancelado", o 410 do
 * Anota Aí → não enviado). Pedido do dono (22/12/2026): o aviso vermelho do painel acendia com essas respostas.
 */
export class DesfechoNoCanal {
  constructor(
    readonly resultado: 'enviado' | 'nao_enviado',
    readonly motivo: string,
  ) {}
}
export const SEM_CREDENCIAL = () =>
  new NaoEnviado(
    ehServidorLocal()
      ? 'este servidor (loja) não tem a credencial do canal — a integração fica na nuvem'
      : 'integração do canal inativa ou sem credencial',
    true,
    true,
  );

export interface EnvioDoPedido {
  tenantId: string;
  pedidoId: string;
  destino: string;
  acao: string;
  resultado: ResultadoEnvio;
  motivo?: string | null;
  httpStatus?: number | null;
  duracaoMs?: number | null;
}

/** O resultado de uma tentativa. `semCredencial`: nada saiu por falta da credencial NESTA máquina. */
export type ResumoEnvio = Pick<EnvioDoPedido, 'resultado' | 'motivo' | 'httpStatus' | 'duracaoMs'> & { semCredencial?: boolean };

/** Transforma o que foi observado numa tentativa de envio em resultado + motivo legível. */
export function resumirEnvio(obs: Observacao<unknown>): ResumoEnvio | null {
  const duracaoMs = obs.chamadas.reduce((s, c) => s + c.ms, 0) || null;
  const ultima = obs.chamadas[obs.chamadas.length - 1];
  const httpStatus = ultima?.status ?? null;
  const doCanal = () => {
    if (!ultima) return null;
    if (ultima.erro === 'timeout') return 'o canal não respondeu a tempo';
    if (ultima.erro === 'rede') return 'falha de rede ao falar com o canal';
    const trecho = ultima.trecho ? ` — ${ultima.trecho}` : '';
    return ultima.ok ? `o canal recusou${trecho}` : `HTTP ${ultima.status}${trecho}`;
  };
  if (obs.valor instanceof NaoEnviado) {
    return obs.valor.registrar
      ? { resultado: 'nao_enviado', motivo: obs.valor.motivo, httpStatus: null, duracaoMs, ...(obs.valor.semCredencial ? { semCredencial: true } : {}) }
      : null;
  }
  // O canal respondeu e quem enviou já leu o que a resposta quer dizer: o motivo é o dele, o HTTP é o da resposta.
  if (obs.valor instanceof DesfechoNoCanal) return { resultado: obs.valor.resultado, motivo: obs.valor.motivo, httpStatus, duracaoMs };
  if (obs.lancou) {
    const e = obs.erro as { message?: string } | null;
    return { resultado: 'falhou', motivo: doCanal() ?? trechoSeguro(String(e?.message ?? 'erro ao enviar')), httpStatus, duracaoMs };
  }
  if (!obs.chamadas.length) {
    // Nada saiu desta máquina. `true` sem chamada não existe; `false`/vazio = sem credencial.
    return { resultado: 'nao_enviado', motivo: SEM_CREDENCIAL().motivo, httpStatus: null, duracaoMs: null, semCredencial: true };
  }
  // Quem envia e devolve verdadeiro/falso manda no resultado (a 99Food responde HTTP 200 com
  // o erro dentro do corpo); quem não devolve nada é julgado pela última chamada.
  const ok = typeof obs.valor === 'boolean' ? obs.valor : ultima.ok;
  return ok ? { resultado: 'enviado', motivo: null, httpStatus, duracaoMs } : { resultado: 'falhou', motivo: doCanal(), httpStatus, duracaoMs };
}

/** O que cada canal aceita ouvir — a lista que a nuvem confere quando a LOJA pede um envio. */
export const ACOES_DO_CANAL: Record<string, readonly string[]> = {
  ifood: ['confirm', 'ready', 'dispatch', 'cancel'],
  '99food': ['confirm', 'ready', 'delivered', 'cancel'],
  anotaai: ['ready', 'finalizar', 'cancel'],
  // `ready` é a etapa do Regem — sai como a operação `prepared` (INT-R1-71); `start_preparation` tira o agendado de
  // `scheduled_confirmed` antes do preparado (INT-R1-78). O nome da etapa fica: o servidor da loja de versão anterior pede `ready`.
  cardapio_web: ['confirm', 'start_preparation', 'ready', 'dispatch', 'delivered', 'finalize', 'cancel'],
};

/** Já saiu, há pouco, este mesmo aviso deste pedido? (repetição da loja depois de resposta perdida) */
export async function enviadoHaPouco(db: DrizzleDB, tenantId: string, pedidoId: string, destino: string, acao: string, minutos = 10): Promise<boolean> {
  const desde = new Date(Date.now() - minutos * 60_000);
  try {
    const r: any = await db.execute(sql`
      select 1 from pedido_envio
       where tenant_id = ${tenantId} and pedido_id = ${pedidoId} and destino = ${destino} and acao = ${acao}
         and resultado = 'enviado' and criado_em >= ${desde}
       limit 1`);
    return (r.rows ?? r).length > 0;
  } catch {
    return false; // sem a tabela não há como saber: segue e envia
  }
}

/**
 * Quais destes pedidos a loja JÁ ACEITOU: o aviso do aceite (o "confirmado" ou, no agendado, o "agendado") passou por ESTA máquina.
 * Na nuvem, com o servidor da loja ligado, ele chega pelo `aviso-da-loja` no segundo do aceite — e a situação, só pelo ciclo do
 * sync (o aceite não sobe pelo envio rápido: a venda que ele cria vai junto, no ciclo). Na noite de 23/12/2026 o nº 251 foi aceito
 * às 02:28:16, o cliente recebeu "pedido aceito" às 02:28:17 e, às 02:29, o atendente disse que ele "está chegando à loja"
 * (ERR-1909). Qualquer resultado vale: a loja pediu o aviso porque aceitou, mesmo que o WhatsApp não tenha saído. Uma consulta
 * para a lista inteira; sem a tabela, nenhum.
 */
export async function aceitesJaAvisados(db: DrizzleDB, tenantId: string, pedidoIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(pedidoIds.filter(Boolean))];
  if (!ids.length) return new Set();
  try {
    const r: any = await db.execute(sql`
      select distinct pedido_id from pedido_envio
       where tenant_id = ${tenantId} and pedido_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
         and destino in ('cliente_whatsapp', 'cliente_cardapio') and acao in ('confirmado', 'agendado')`);
    return new Set(((r.rows ?? r) as any[]).map((x) => String(x.pedido_id)));
  } catch {
    return new Set();
  }
}

/** O mesmo, de um pedido só. */
export async function aceiteJaAvisado(db: DrizzleDB, tenantId: string, pedidoId: string): Promise<boolean> {
  return (await aceitesJaAvisados(db, tenantId, [pedidoId])).has(pedidoId);
}

/**
 * Por onde ESTE aviso deste pedido já chegou ao cliente — WhatsApp e/ou cardápio online —, em qualquer tempo. Para o aviso que é
 * UM SÓ por pedido: o "entregue" (ERR-1890 — o "entregue" e o "concluído" davam o mesmo aviso, e o acerto do entregador marca os
 * dois, às vezes no mesmo segundo, às vezes minutos depois: 43 de 75 pedidos em 14 dias receberam o "Pedido entregue" duas
 * vezes). Sem a tabela não há como saber: vazio (envia).
 */
export async function destinosJaAvisados(db: DrizzleDB, tenantId: string, pedidoId: string, acao: string): Promise<Set<string>> {
  try {
    const r: any = await db.execute(sql`
      select distinct destino from pedido_envio
       where tenant_id = ${tenantId} and pedido_id = ${pedidoId} and acao = ${acao}
         and resultado = 'enviado' and destino in ('cliente_whatsapp', 'cliente_cardapio')`);
    return new Set(((r.rows ?? r) as any[]).map((x) => String(x.destino)));
  } catch {
    return new Set();
  }
}

let avisouSemTabela = false;

/** Grava UM registro. Nunca lança (V3): pode ser chamado com `void`. */
export async function gravarEnvio(db: DrizzleDB, e: EnvioDoPedido): Promise<void> {
  try {
    // a loja do registro é a do pedido — quem chama nem sempre a tem à mão
    await db.execute(sql`
      insert into pedido_envio (tenant_id, unidade_id, pedido_id, destino, acao, resultado, motivo, http_status, duracao_ms, servidor)
      select ${e.tenantId}, p.unidade_id, p.id, ${e.destino}, ${e.acao}, ${e.resultado},
             ${e.motivo ? String(e.motivo).slice(0, 400) : null}, ${e.httpStatus ?? null}, ${e.duracaoMs ?? null},
             ${ehServidorLocal() ? 'loja' : 'nuvem'}
        from pedido_externo p
       where p.id = ${e.pedidoId} and p.tenant_id = ${e.tenantId}`);
  } catch (err: any) {
    // Sem a tabela (migration 305 ainda não aplicada) o envio ao canal segue igual; avisa UMA vez.
    if (err?.code === '42P01') {
      if (!avisouSemTabela) {
        avisouSemTabela = true;
        log.warn('tabela pedido_envio ausente (migration 305): os envios não estão sendo registrados');
      }
      return;
    }
    log.warn(`registro do envio ${e.destino}/${e.acao} do pedido ${e.pedidoId} não gravado: ${err?.message ?? err}`);
  }
}

const rows = async (db: DrizzleDB, q: any): Promise<any[]> => {
  const r: any = await db.execute(q);
  return r.rows ?? r;
};

/** Sem a tabela (migration 305 ainda não aplicada) a leitura devolve vazio em vez de derrubar a tela. */
async function semTabela<T>(vazio: T, ler: () => Promise<T>): Promise<T> {
  try {
    return await ler();
  } catch (e: any) {
    if (e?.code === '42P01') return vazio;
    throw e;
  }
}

/** A linha do tempo dos envios de UM pedido (o mais antigo primeiro). */
export function enviosDoPedido(db: DrizzleDB, tenantId: string, pedidoId: string) {
  return semTabela([] as any[], () =>
    rows(
      db,
      sql`select id, destino, acao, resultado, motivo, http_status as "httpStatus", duracao_ms as "duracaoMs",
                 servidor, criado_em as "criadoEm"
            from pedido_envio
           where tenant_id = ${tenantId} and pedido_id = ${pedidoId}
           order by criado_em asc, id asc
           limit 200`,
    ),
  );
}

/** O que FALHOU nas últimas horas, da loja ou sem loja — para o aviso do painel. */
export function falhasDeEnvio(db: DrizzleDB, tenantId: string, unidadeId: string | null, horas = 24, limite = 30) {
  return semTabela({ horas, total: 0, pedidos: 0, itens: [] as any[] }, () => lerFalhas(db, tenantId, unidadeId, horas, limite));
}

async function lerFalhas(db: DrizzleDB, tenantId: string, unidadeId: string | null, horas: number, limite: number) {
  const desde = new Date(Date.now() - horas * 3_600_000);
  const daLoja = unidadeId ? sql`and (e.unidade_id = ${unidadeId} or e.unidade_id is null)` : sql``;
  // As linhas gravadas como "falhou" antes da correção de 22/12/2026, que pela regra de agora não são falha (o pedido já
  // estava finalizado/cancelado no Anota Aí, o 410): a MESMA regra da gravação (`anotaai-desfecho.ts`), na contagem e na lista.
  const naoEhFalha = sql`and not ${sqlRespostaQueNaoEhFalhaDoAnotaAi('e')}`;
  const [conta] = await rows(
    db,
    sql`select count(*)::int as total, count(distinct e.pedido_id)::int as pedidos
          from pedido_envio e
         where e.tenant_id = ${tenantId} and e.resultado = 'falhou' and e.criado_em >= ${desde} ${daLoja} ${naoEhFalha}`,
  );
  const itens = await rows(
    db,
    sql`select e.id, e.pedido_id as "pedidoId", e.destino, e.acao, e.motivo, e.http_status as "httpStatus",
               e.criado_em as "criadoEm", p.numero, p.display_id as "displayId", p.canal, p.status
          from pedido_envio e
          join pedido_externo p on p.id = e.pedido_id
         where e.tenant_id = ${tenantId} and e.resultado = 'falhou' and e.criado_em >= ${desde} ${daLoja} ${naoEhFalha}
         order by e.criado_em desc
         limit ${Math.min(Math.max(Math.trunc(limite) || 30, 1), 100)}`,
  );
  return { horas, total: conta?.total ?? 0, pedidos: conta?.pedidos ?? 0, itens };
}

/**
 * Apaga, em lote, os registros com mais de `dias` (o job diário chama). Devolve quantos saíram. A marca do pedido que está no servidor
 * da loja (ERR-1921) fica enquanto ele for "novo": sem ela, a nuvem aceitaria sozinha um pedido de três meses atrás.
 */
export async function expurgarEnvios(db: DrizzleDB, dias = 90): Promise<number> {
  const corte = new Date(Date.now() - dias * 86_400_000);
  const r: any = await db.execute(sql`
    delete from pedido_envio e
     where e.criado_em < ${corte}
       and not (e.destino = ${DESTINO_DA_LOJA}
                and exists (select 1 from pedido_externo p where p.id = e.pedido_id and p.status = 'novo'))`);
  return Number(r.rowCount ?? 0);
}
