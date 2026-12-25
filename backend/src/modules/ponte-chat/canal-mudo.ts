import { type SQL, sql } from 'drizzle-orm';
import { chaveSql } from './casos-do-chat';
import { ERRO_CHAT_FORA_30_MIN, ERRO_PASSOU_DA_HORA } from './chat-indisponivel';
import { type CanalDaPonte, VIVA_POR_MS, ehCanalDaPonte } from './lideranca';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CANAL QUE PAROU DE ENVIAR (24/12/2026, ERR-1942).
//
// Em 09/12, às 19:30, o iFood trocou a tela do pedido no Gestor. A ponte seguiu ligada, logada e LENDO o chat — e nenhuma
// mensagem saiu mais: 15 noites, 552 mensagens perdidas (os avisos de "saiu" e "obrigado" e 32 respostas do robô). Na 99, uma
// caixa aberta na frente do botão do chat calou noites inteiras. Ninguém soube: a falha ficava só na linha da mensagem, e toda
// regra que existia perguntava "há um PC logado?" (`quemResponde`, `chat-sem-resposta.ts`) — nunca "as mensagens saem?".
//
// A REGRA é uma só, e perguntam por ela o robô (não responde pelo canal que não envia: a conversa vai para a equipe), o aviso
// ao gerente e à DMS (`mister-avisos.service.ts`) e a faixa da tela Atendimento (`ajustes-da-ponte.service.ts`) — V74:
//   depois da ÚLTIMA mensagem que saiu, 3 ou mais mensagens de 2 ou mais conversas não saíram nas últimas 2 horas.
// Uma mensagem que sai zera a conta: o canal voltou. Conferida contra as 50 noites gravadas (17 episódios, todos de verdade).
//
// O que conta como "não saiu":
//   • falhou — salvo quando a culpa é da MENSAGEM (o texto que a plataforma proíbe, o envio sem confirmação, que pode ter
//     chegado) ou do pedido que já tinha acabado (a busca da 99 só acha os pedidos em andamento);
//   • ficou na fila (mais de 5 min, ou venceu os 30) com um PC respondendo pelo canal DESDE ANTES dela: a ponte está ligada e
//     logada e não pega a fila (em 08/11, a tela do Gestor "ocupada" das 19:15 às 20:45). Com o PC desligado a fila também
//     espera, mas isso é outra coisa — "sem ninguém respondendo", que tem o aviso dela.

/** Tantas mensagens que não saíram, depois da última que saiu… */
export const FALHAS_PARA_MUDO = 3;
/** … de pelo menos tantas conversas: uma resposta do robô vai em até 3 mensagens, e uma conversa só não é o canal. */
export const CONVERSAS_PARA_MUDO = 2;
/** … nas últimas duas horas. */
export const JANELA_DO_MUDO_MIN = 120;
/** Uma mensagem sai em segundos (a mais lenta que já saiu levou 3 min 14 s): passou disto na fila, não está saindo. */
export const SEM_SAIR_MIN = 5;
/**
 * O aviso já ABERTO segue até uma mensagem sair, e não até as falhas saírem da janela de 2 h (a loja fechou, ninguém escreveu
 * e o canal continua mudo): com ele aberto, a leitura olha estes dias.
 */
export const JANELA_DO_MUDO_ABERTO_MIN = 7 * 24 * 60;

/** A culpa é da mensagem: o texto, o número que faltou, ou o envio que não se confirmou (pode ter saído). */
const DA_MENSAGEM = ['envio incerto%', 'o texto não pode sair%', 'a mensagem veio sem o número%'];
/** O pedido não está na tela da plataforma: normal quando ele já acabou — com ele em andamento, é o canal. */
const PEDIDO_FORA_DA_TELA = ['a busca da 99 não achou%', 'o pedido não está no quadro%', 'a 99 encerrou a conversa%'];
/** Os começos de frase acima, para a spec conferir contra o programa da ponte (`ponte-chat/src`). */
export const MOTIVOS_QUE_NAO_SAO_DO_CANAL = [...DA_MENSAGEM, ...PEDIDO_FORA_DA_TELA].map((x) => x.slice(0, -1));

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
const minutos = (n: number): SQL => sql`make_interval(mins => ${n}::int)`;
const umaDe = (col: SQL, frases: readonly string[]): SQL =>
  sql`(${sql.join(
    frases.map((f) => sql`coalesce(${col}, '') like ${f}`),
    sql` or `,
  )})`;

/** SQL: a mensagem de saída `a` ficou na fila sem sair (esperando há mais de 5 min, ou venceu os 30). */
export const ficouNaFilaSql = (a: string): SQL => {
  const m = sql.raw(a);
  return sql`((${m}.estado in ('pendente', 'enviando') and ${m}.criado_em < now() - ${minutos(SEM_SAIR_MIN)})
    or (${m}.estado = 'cancelada' and ${m}.erro in (${ERRO_PASSOU_DA_HORA}, ${ERRO_CHAT_FORA_30_MIN})))`;
};

/** SQL: a mensagem de saída `a` não chegou ao cliente — falhou, ou ficou na fila. A mesma para o canal e para a resposta perdida. */
export const naoSaiuSql = (a: string): SQL => sql`(${sql.raw(a)}.estado = 'falhou' or ${ficouNaFilaSql(a)})`;

/** SQL: a falha da mensagem `a` não diz nada do canal (ver `DA_MENSAGEM` e `PEDIDO_FORA_DA_TELA`). */
const falhaQueNaoEhDoCanalSql = (a: string): SQL => {
  const m = sql.raw(a);
  return sql`(${umaDe(sql`${m}.erro`, DA_MENSAGEM)}
    or (${umaDe(sql`${m}.erro`, PEDIDO_FORA_DA_TELA)}
        and not exists (select 1 from pedido_externo pe
                         where pe.id = ${m}.pedido_id and pe.tenant_id = ${m}.tenant_id
                           and (pe.status in ('novo', 'confirmado', 'pronto', 'despachado')
                                or least(pe.entregue_em, pe.concluido_em, pe.cancelado_em) > ${m}.criado_em + interval '3 minutes'))))`;
};

export interface CanalMudo {
  tenantId: string;
  /** A loja do pedido das mensagens (null = pedido sem loja). */
  unidadeId: string | null;
  canal: CanalDaPonte;
  /** Quantas mensagens não saíram desde a última que saiu (na janela). */
  falhas: number;
  /** Quando a primeira delas foi escrita. */
  desde: Date;
  /** O último motivo que a ponte deu (null = ela nem pegou a fila). */
  erro: string | null;
}

/**
 * Os canais que NÃO ESTÃO ENVIANDO agora (ver o topo do arquivo), em todas as empresas com a ponte ligada ou só em `empresas`
 * — uma consulta, sobre as mensagens da janela (o índice da empresa e da hora). Tabelas só da nuvem (mig 366): no banco sem
 * elas, falha com 42P01 e quem chama trata.
 */
export async function canaisMudos(db: any, o: { empresas?: readonly string[]; janelaMin?: number } = {}): Promise<CanalMudo[]> {
  const so = o.empresas ? sql`and rc.tenant_id in (${o.empresas.length ? sql.join(o.empresas.map((t) => sql`${t}::uuid`), sql`, `) : sql`null::uuid`})` : sql``;
  const r = linhas(
    await db.execute(sql`
      with msgs as (
        select m.tenant_id, m.unidade_id, m.canal, m.estado, m.erro, m.criado_em, m.enviado_em, m.pedido_id, ${chaveSql('m')} as conversa
          from robo_config rc
          join empresa emp on emp.id = rc.tenant_id and emp.deleted_at is null
          join chat_plataforma_msg m on m.tenant_id = rc.tenant_id and m.direcao = 'saida'
               and m.criado_em > now() - ${minutos(o.janelaMin ?? JANELA_DO_MUDO_MIN)}
         where rc.chat_ponte_ligada ${so}
      ), saiu as (
        select tenant_id, unidade_id, canal, max(enviado_em) as em from msgs where estado = 'enviada' group by tenant_id, unidade_id, canal
      ), respondendo as (
        -- desde quando um PC responde pelo canal sem parar (o sinal de vida grava: PonteChatService.estado)
        select cp.tenant_id, cp.unidade_id, c.canal, min((cp.plataformas -> c.canal ->> 'desde')::timestamptz) as desde
          from chat_ponte cp
          join equipamento e on e.id = cp.equipamento_id and e.tipo = 'ponte_chat' and e.ativo and e.revogado_em is null
          cross join (values ('ifood'), ('99food')) as c(canal)
         where cp.pausada_em is null and cp.visto_em > now() - make_interval(secs => ${VIVA_POR_MS / 1000})
           and coalesce((cp.plataformas -> c.canal ->> 'logado')::boolean, false)
         group by cp.tenant_id, cp.unidade_id, c.canal
      ), perdidas as (
        select m.* from msgs m
          left join saiu s on s.tenant_id = m.tenant_id and s.canal = m.canal and s.unidade_id is not distinct from m.unidade_id
         where (s.em is null or m.criado_em > s.em)
           and ((m.estado = 'falhou' and not ${falhaQueNaoEhDoCanalSql('m')})
             or (${ficouNaFilaSql('m')}
                 and exists (select 1 from respondendo q
                              where q.tenant_id = m.tenant_id and q.canal = m.canal and q.desde <= m.criado_em
                                and (q.unidade_id is null or m.unidade_id is null or q.unidade_id = m.unidade_id))))
      )
      select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", canal, count(*)::int as falhas, min(criado_em) as desde,
             (array_agg(erro order by criado_em desc) filter (where erro is not null))[1] as erro
        from perdidas
       group by tenant_id, unidade_id, canal
      having count(*) >= ${FALHAS_PARA_MUDO} and count(distinct conversa) >= ${CONVERSAS_PARA_MUDO}
       order by tenant_id, unidade_id, canal`),
  );
  return r
    .filter((x) => ehCanalDaPonte(x.canal))
    .map((x) => ({
      tenantId: String(x.tenantId),
      unidadeId: x.unidadeId ? String(x.unidadeId) : null,
      canal: x.canal as CanalDaPonte,
      falhas: Number(x.falhas) || 0,
      desde: new Date(x.desde),
      erro: x.erro ? String(x.erro) : null,
    }));
}

/** O canal desta loja parou de enviar? (O robô pergunta antes de responder.) */
export async function canalMudo(db: any, tenantId: string, unidadeId: string | null, canal: CanalDaPonte): Promise<boolean> {
  return (await canaisMudos(db, { empresas: [tenantId] })).some((c) => c.canal === canal && c.unidadeId === unidadeId);
}

/**
 * Alguma mensagem SAIU pelo canal depois de `desde`? É a prova de que ele voltou: sem ela, o aviso que some da lista (a ponte
 * foi desligada nos ajustes, ou passaram os dias da janela) fecha calado, sem dizer "resolvido" (V153).
 */
export async function saiuPeloCanalDesde(db: any, a: { tenantId: string; unidadeId: string | null; canal: string; desde: Date | string }): Promise<boolean> {
  const desde = new Date(a.desde).toISOString();
  const r = linhas(
    await db.execute(sql`
      select 1 as ok from chat_plataforma_msg m
       where m.tenant_id = ${a.tenantId}::uuid and m.canal = ${a.canal} and m.direcao = 'saida' and m.estado = 'enviada'
         and m.unidade_id is not distinct from ${a.unidadeId}::uuid
         and m.criado_em > ${desde}::timestamptz - interval '1 hour' and m.enviado_em > ${desde}::timestamptz
       limit 1`),
  );
  return r.length > 0;
}

// ───────────────────────────── para o aviso à loja e à DMS ─────────────────────────────

/** A chave do aviso de um canal mudo (`mister_aviso.chave`): o canal e a loja. */
export const chaveDoMudo = (c: { canal: string; unidadeId: string | null }): string => `chat-mudo:${c.canal}:${c.unidadeId ?? 'empresa'}`;

/** O canal de um aviso de canal mudo, pela chave dele (null = é outro aviso). */
export function canalDaChaveDoMudo(chave: unknown): CanalDaPonte | null {
  const m = /^chat-mudo:([a-z0-9]+):/.exec(String(chave ?? ''));
  return m && ehCanalDaPonte(m[1]) ? m[1] : null;
}

/**
 * A caixa que a 99 deixou aberta na frente do botão do chat, pelo motivo que a ponte deu: o título dela (a 0.8.1 diz) ou ''
 * (a ponte só disse que há algo na frente). null = o motivo é outro. É o caso que a loja resolve sozinha: fechar a caixa.
 */
export function caixaNaFrente(erro: string | null | undefined): string | null {
  const texto = String(erro ?? '');
  const comTitulo = /há uma caixa da 99 aberta na frente do botão do chat: "([^"]*)"/.exec(texto);
  if (comTitulo) return comTitulo[1].trim();
  return texto.startsWith('há algo na frente do botão do chat') ? '' : null;
}

/**
 * Os avisos de canal mudo abertos agora (`mister_aviso`), pela empresa e a chave — a mesma no aviso à loja (`daLoja`) e no
 * aviso à DMS. Banco sem os avisos do Mister = nenhum.
 */
async function mudosAbertos(db: any, empresas?: readonly string[]): Promise<Map<string, { tenantId: string; daLoja: boolean }>> {
  const so = empresas ? sql`and a.tenant_id in (${empresas.length ? sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `) : sql`null::uuid`})` : sql``;
  try {
    const r = linhas(
      await db.execute(sql`
        select a.tenant_id::text as "tenantId", a.chave, bool_or(a.tipo = 'canal_desconectado') as "daLoja"
          from mister_aviso a
         where a.situacao = 'aberto' and a.chave like 'chat-mudo:%' ${so}
         group by a.tenant_id, a.chave`),
    );
    return new Map(r.map((a) => [`${a.tenantId}|${a.chave}`, { tenantId: String(a.tenantId), daLoja: a.daLoja === true }]));
  } catch (e: any) {
    if ((e?.code ?? e?.cause?.code) === '42P01') return new Map();
    throw e;
  }
}

/** Um canal mudo com o que o aviso diz: a loja e o PC da ponte que responde por ele. */
export interface ChatMudo extends CanalMudo {
  empresa: string;
  /** O nome da loja (da empresa, quando os pedidos não têm loja). */
  loja: string;
  /** O nome do PC da ponte (Configurações › Equipamentos), o nome dele no Windows e a versão do programa. */
  ponte: string;
  maquina: string | null;
  versao: string | null;
  /** O aviso à loja sobre este canal já está aberto. */
  lojaAvisada: boolean;
}

/**
 * Os canais mudos para os avisos e para a faixa da tela Atendimento: os de agora e, onde o aviso já está aberto, os que seguem
 * sem enviar desde então — essa leitura olha os dias para trás (`JANELA_DO_MUDO_ABERTO_MIN`).
 */
export async function chatsMudos(db: any, o: { empresas?: readonly string[] } = {}): Promise<ChatMudo[]> {
  const chaveDe = (c: CanalMudo) => `${c.tenantId}|${chaveDoMudo(c)}`;
  const abertos = await mudosAbertos(db, o.empresas);
  const achados = new Map((await canaisMudos(db, { empresas: o.empresas })).map((c) => [chaveDe(c), c]));
  if (abertos.size) {
    const empresas = [...new Set([...abertos.values()].map((a) => a.tenantId))];
    for (const c of await canaisMudos(db, { empresas, janelaMin: JANELA_DO_MUDO_ABERTO_MIN })) if (abertos.has(chaveDe(c))) achados.set(chaveDe(c), c);
  }
  if (!achados.size) return [];
  const lista = [...achados.values()];
  const quem = linhas(
    await db.execute(sql`
      select x.i, emp.nome as empresa, coalesce(u.nome, emp.nome) as loja, p.nome as ponte, p.maquina, p.versao
        from jsonb_to_recordset(${JSON.stringify(lista.map((c, i) => ({ i, t: c.tenantId, u: c.unidadeId, canal: c.canal })))}::jsonb)
             as x(i int, t uuid, u uuid, canal text)
        join empresa emp on emp.id = x.t
        left join unidade u on u.id = x.u and u.tenant_id = x.t
        left join lateral (
          -- quem responde pelo canal: a mesma ordem da quemResponde (lideranca.ts)
          select e.nome, cp.maquina, cp.versao from chat_ponte cp
            join equipamento e on e.id = cp.equipamento_id and e.tipo = 'ponte_chat' and e.ativo and e.revogado_em is null
           where cp.tenant_id = x.t and (x.u is null or cp.unidade_id is null or cp.unidade_id = x.u)
           order by coalesce(cp.pausada_em is null and cp.visto_em > now() - make_interval(secs => ${VIVA_POR_MS / 1000})
                             and (cp.plataformas -> x.canal ->> 'logado')::boolean, false) desc,
                    case cp.papel when 'principal' then 0 when 'reserva' then 2 else 1 end, e.created_at, e.id
           limit 1) p on true`),
  );
  const porIndice = new Map(quem.map((x) => [Number(x.i), x]));
  return lista.map((c, i) => {
    const q = porIndice.get(i);
    return {
      ...c,
      empresa: String(q?.empresa ?? ''),
      loja: String(q?.loja ?? ''),
      ponte: String(q?.ponte ?? ''),
      maquina: q?.maquina ? String(q.maquina) : null,
      versao: q?.versao ? String(q.versao) : null,
      lojaAvisada: abertos.get(chaveDe(c))?.daLoja === true,
    };
  });
}
