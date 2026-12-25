import { type SQL, sql } from 'drizzle-orm';
import { ID_DA_EMPRESA_DE_AVALIACAO } from '../../common/avaliacao-do-atendente';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { situacoesPorLoja } from '../atendimento/horario-da-equipe';
import type { ResumoDoRobo } from '../atendimento/resumo-do-robo';
import { type ConversaDaChave, type Emitir, casoDaConversa, iaDizer, textoNormal } from './atendente-no-chat';
import { ficouNaFilaSql, naoSaiuSql } from './canal-mudo';
import { chaveSql, ehSoAgradecimento } from './casos-do-chat';
import { avisarCasosNovos } from './casos-novos-do-chat';
import { ehCanalDaPonte } from './lideranca';
import { TELA_DA_PLATAFORMA, doChat, ehChateado } from './robo-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A RESPOSTA QUE NÃO SAIU VIRA CASO (24/12/2026, ERR-1944). O robô do chat "respondia" quando a mensagem entrava na fila de
// saída — e ninguém olhava se ela chegava ao cliente. De 09 a 24/12, 32 respostas no iFood e 27 na 99 não saíram: 24
// conversas do iFood perderam a resposta do robô, e 12 ficaram sem resposta E sem caso (a loja não soube). A rotina "o
// atendente não respondeu" (V88) não via nada: para ela, resposta na fila já era resposta.
//
// A cada minuto, só na nuvem: a última mensagem do robô ou da equipe numa conversa, da última hora, que NÃO SAIU (falhou, ou
// está na fila há mais de 5 min — a mesma régua do canal mudo) e que ninguém respondeu por outro caminho vira caso, com o que
// ia ser dito. Não é caso quando:
//   • outra mensagem do Regem saiu depois dela, ou está saindo agora (espera por ela);
//   • a loja escreveu ao cliente pela plataforma depois (o eco de OUTRA mensagem do Regem não conta; o eco DESTA diz que ela
//     saiu, mesmo com a ponte sem conseguir confirmar);
//   • a conversa está com a equipe, ou foi para ela depois (o "já chamei" que não saiu já tem o caso dele);
//   • a última fala do cliente é só um agradecimento.
// A mensagem do ENTREGADOR pelo app fica de fora: o app mostra a ele que não saiu. Os avisos ("saiu para entrega") também: não
// respondem a ninguém.

/** Depois disto a conversa já é outra: a resposta que não saiu não vira mais caso. */
export const JANELA_DA_RESPOSTA_MIN = 60;
/** Quantas por leitura — a rotina lê até acabar (V84: as que não viram caso não seguram as outras). */
const POR_PAGINA = 100;

type Log = { log?: (m: string) => void; warn: (m: string) => void };
const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

/** SQL: a mensagem de saída `a` é do entregador pelo app (grava 'equipe', com o id dele). */
const doEntregadorSql = (a: string): SQL => {
  const m = sql.raw(a);
  return sql`(${m}.autor = 'equipe' and exists (
    select 1 from pedido_externo ent where ent.tenant_id = ${m}.tenant_id and ent.id = ${m}.pedido_id and ent.entregador_id = ${m}.autor_id))`;
};

/** SQL: a mensagem `a` é uma resposta que não saiu e ninguém respondeu no lugar (ver o topo do arquivo). */
const respostaPerdidaSql = (a: string): SQL => {
  const m = sql.raw(a);
  return sql`(${m}.direcao = 'saida' and ${m}.autor in ('robo', 'equipe')
    and ${m}.criado_em > now() - make_interval(mins => ${JANELA_DA_RESPOSTA_MIN}::int)
    and ${naoSaiuSql(a)} and ${chaveSql(a)} is not null and not ${doEntregadorSql(a)}
    and exists (select 1 from robo_config rc where rc.tenant_id = ${m}.tenant_id and rc.chat_ponte_ligada)
    and not exists (
      select 1 from chat_plataforma_msg nova
       where nova.tenant_id = ${m}.tenant_id and nova.canal = ${m}.canal and nova.direcao = 'saida' and nova.autor in ('robo', 'equipe')
         and (nova.criado_em, nova.id) > (${m}.criado_em, ${m}.id) and ${chaveSql('nova')} = ${chaveSql(a)}
         and (nova.estado = 'enviada'
              or (not ${doEntregadorSql('nova')} and (nova.estado in ('pendente', 'enviando', 'falhou') or ${ficouNaFilaSql('nova')}))))
    and not exists (
      select 1 from chat_plataforma_msg loja
       where loja.tenant_id = ${m}.tenant_id and loja.canal = ${m}.canal and loja.direcao = 'entrada' and loja.autor = 'loja'
         and loja.criado_em > ${m}.criado_em and ${chaveSql('loja')} = ${chaveSql(a)}
         and not exists (
           select 1 from chat_plataforma_msg eco
            where eco.tenant_id = loja.tenant_id and eco.canal = loja.canal and eco.direcao = 'saida' and eco.id <> ${m}.id
              and eco.criado_em > loja.criado_em - interval '30 minutes' and ${chaveSql('eco')} = ${chaveSql('loja')}
              and ${textoNormal('eco.texto')} = ${textoNormal('loja.texto')}))
    and not exists (
      select 1 from atendimento_chamado c
       where c.tenant_id = ${m}.tenant_id
         and ((c.tipo = 'chat' and c.canal = ${m}.canal and c.detalhe #>> '{chat,chave}' = ${chaveSql(a)}
               and (c.status = 'aberto' or c.criado_em > ${m}.criado_em - interval '1 minute'))
           or (c.status = 'aberto' and c.pedido_id = ${m}.pedido_id))))`;
};

/** O resumo do caso: o que não saiu, o que o cliente quer e o que ia ser dito (quem responder aproveita). */
export function resumoDaRespostaPerdida(l: {
  canal: 'ifood' | '99food';
  autor: string;
  texto: string;
  erro: string | null;
  fala: string | null;
}): { urgente: boolean; resumo: ResumoDoRobo } {
  const chateado = ehChateado(l.fala);
  // "Envio incerto": a ponte digitou e a plataforma não confirmou. Pode ter chegado — não dizer que não chegou.
  const incerto = /^envio incerto/i.test(l.erro ?? '');
  const tela = TELA_DA_PLATAFORMA[l.canal];
  return {
    urgente: chateado,
    resumo: {
      motivo: `A resposta ${l.autor === 'equipe' ? 'da loja' : 'do robô'} não saiu pelo chat ${doChat(l.canal)}`,
      quer: String(l.fala ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || null,
      jaFez: [
        incerto ? 'Escreveu a resposta, mas não deu para confirmar se ela chegou ao cliente' : 'Não respondeu: a mensagem não chegou ao cliente',
        iaDizer(l.texto),
        `${incerto ? 'Confira e responda' : 'Responda'} pelo ${tela}.`,
      ]
        .filter(Boolean)
        .join('. '),
      humor: chateado ? 'chateado' : null,
    },
  };
}

/**
 * A rotina (ver o topo do arquivo). Cada caso na trava da empresa, com a condição conferida de novo; o id do caso vem da
 * mensagem (duas rodadas ou duas réplicas = um caso, V42). Nunca rejeita (V3): a falha de uma não derruba as outras.
 * `soDaEmpresa`: só para teste — o banco do CI é dividido entre as specs (V32).
 */
export async function respostasQueNaoSairam(db: any, emitir: Emitir | undefined, log: Log, soDaEmpresa?: string): Promise<number> {
  if (ehServidorLocal()) return 0;
  const so = soDaEmpresa ? sql`and rc.tenant_id = ${soDaEmpresa}::uuid` : sql``;
  let abertos = 0;
  let depoisDe: { em: string; id: string } | null = null;
  for (;;) {
    let pagina: any[];
    try {
      pagina = linhas(
        await db.execute(sql`
          select m.id::text as id, m.tenant_id::text as "tenantId", m.unidade_id::text as "unidadeId", m.canal, m.autor, m.texto, m.erro,
                 m.pedido_id::text as "pedidoId", m.pedido_externo as "pedidoExterno", m.pedido_numero as "pedidoNumero",
                 coalesce(m.cliente_nome, fala.cliente_nome) as cliente, ${chaveSql('m')} as chave, m.criado_em::text as em,
                 fala.id::text as "falaId", fala.texto as fala, fala.criado_em as "falaEm"
            from robo_config rc
            join empresa emp on emp.id = rc.tenant_id and emp.deleted_at is null
            join chat_plataforma_msg m on m.tenant_id = rc.tenant_id and m.criado_em > now() - make_interval(mins => ${JANELA_DA_RESPOSTA_MIN}::int)
            left join lateral (
              select f.id, f.texto, f.criado_em, f.cliente_nome from chat_plataforma_msg f
               where f.tenant_id = m.tenant_id and f.canal = m.canal and f.direcao = 'entrada' and f.autor = 'cliente'
                 and f.criado_em > now() - interval '2 days' and ${chaveSql('f')} = ${chaveSql('m')}
               order by f.criado_em desc, f.id desc limit 1) fala on true
           -- a empresa de avaliação do atendente nunca envia de verdade: a fila dela não é resposta perdida
           where rc.chat_ponte_ligada and rc.tenant_id <> ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid ${so}
             and ${respostaPerdidaSql('m')}
             ${depoisDe ? sql`and (m.criado_em, m.id) > (${depoisDe.em}::timestamptz, ${depoisDe.id}::uuid)` : sql``}
           order by m.criado_em, m.id
           limit ${POR_PAGINA}`),
      );
    } catch (e: any) {
      // Banco sem as tabelas da ponte (só da nuvem): nada a fazer — não enche o log a cada minuto.
      const code = e?.code ?? e?.cause?.code;
      if (code !== '42703' && code !== '42P01') log.warn(`chat das plataformas: a rotina da resposta que não saiu falhou — ${e?.message ?? e}`);
      return abertos;
    }
    for (const l of pagina) {
      if (!ehCanalDaPonte(l.canal) || ehSoAgradecimento(l.fala)) continue;
      try {
        if (await abrirOCaso(db, emitir, log, l)) abertos++;
      } catch (e: any) {
        log.warn(`chat das plataformas: a resposta que não saiu (mensagem ${l.id}) não virou caso — ${e?.message ?? e}`);
      }
    }
    if (pagina.length < POR_PAGINA) return abertos;
    const ultima = pagina[pagina.length - 1];
    depoisDe = { em: String(ultima.em), id: String(ultima.id) };
  }
}

async function abrirOCaso(db: any, emitir: Emitir | undefined, log: Log, l: any): Promise<boolean> {
  const conversa: ConversaDaChave = {
    msgId: String(l.falaId ?? l.id),
    tenantId: l.tenantId,
    unidadeId: l.unidadeId ?? null,
    canal: l.canal,
    pedidoId: l.pedidoId ?? null,
    pedidoExterno: l.pedidoExterno ?? null,
    pedidoNumero: l.pedidoNumero ?? null,
    cliente: l.cliente ?? null,
    chave: String(l.chave),
    texto: String(l.fala ?? ''),
    criadoEm: new Date(l.falaEm ?? l.em).toISOString(),
  };
  const { resumo, urgente } = resumoDaRespostaPerdida({ canal: l.canal, autor: l.autor, texto: l.texto, erro: l.erro ?? null, fala: l.fala ?? null });
  // Lida fora da transação: uma leitura que falhe não a derruba.
  const equipe = await situacoesPorLoja(db, l.tenantId, [conversa.unidadeId]);
  const casos: { novos: any[] } = await repetirNoImpasse(
    () =>
      db.transaction(async (tx: any) => {
        await tx.execute(sql`select 1 from robo_config where tenant_id = ${l.tenantId}::uuid for update`);
        const [ainda] = linhas(await tx.execute(sql`select 1 as ok from chat_plataforma_msg m where m.id = ${l.id}::uuid and ${respostaPerdidaSql('m')}`));
        if (!ainda) return { novos: [] };
        return casoDaConversa(
          tx,
          conversa,
          { id: uuidDeChave('chat-resposta-que-nao-saiu', l.tenantId, l.id), urgente, resumo },
          equipe,
          conversa.texto || 'A loja escreveu pelo Regem e a mensagem não chegou ao cliente.',
        );
      }),
    { aoRepetir: (n: number) => log.warn(`chat das plataformas: impasse no banco na rotina da resposta que não saiu; repetindo (${n})`) },
  );
  if (!casos.novos.length) return false;
  log.log?.(`chat ${doChat(l.canal)}: a resposta que não saiu virou caso (empresa ${l.tenantId}).`);
  await avisarCasosNovos(db, emitir, l.tenantId, casos.novos);
  return true;
}
