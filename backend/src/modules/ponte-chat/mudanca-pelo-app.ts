import { sql, type SQL } from 'drizzle-orm';
import { CHAVE_NAO_CALA } from '../../common/caso-que-nao-cala';
import { horaNoFuso } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { recadoACozinhaLimpo } from '../../common/recado-a-cozinha';
import { modoEntrega } from '../entregador/modo-entrega';
import type { Emitir } from './atendente-no-chat';
import { type MensagemDoCliente, chaveDaConversa } from './casos-do-chat';
import { type LevarACozinha, levarRecado } from './recado-da-cozinha';
import { destinoDaCozinha } from './robo-do-chat';
import { TEXTO_MAX, primeiroNome } from './texto-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO DE MUDANÇA QUE O CLIENTE FAZ PELO APP DO iFOOD (CH-12 e CH-13 do `mockups/regem-chat-ponte-como-whatsapp.html`). Depois do
// aceite, o cliente pede pelo app para pôr uma observação ou mudar os itens; o iFood entrega o pedido no CHAT, como texto comum,
// e dá 5 MINUTOS à loja: aceitou no Gestor, o pedido muda; recusou ou não respondeu, segue como estava
// (blog-parceiros.ifood.com.br/como-evitar-cancelamentos). O Regem tratava como conversa: o caso ficava na fila sem prazo e sem
// ninguém olhar, e a observação não chegava à cozinha (ERR-1961).
//
//  • Reconhecer: o iFood não marca a mensagem (os campos de tipo vêm vazios) — o começo do texto é o único sinal. Só os DOIS começos
//    já vistos; o de endereço nunca foi visto e não se inventa.
//  • Caso próprio, do tipo "mudança", com o prazo — nasce na MESMA transação da mensagem (um não existe sem o outro).
//  • Observação: vai também à cozinha na hora (a mesma porta do recado do atendente), porque 5 minutos de espera é a cozinha pondo o
//    picles. Troca de itens mexe em preço e em estoque: a cozinha só muda se a loja aceitar.
//  • Quem aceita ou recusa é a loja, no Gestor: a API do iFood não tem essa operação.
//  • Enquanto ninguém o pega, a conversa segue com o robô; quem pega ou responde por ele fica com ela (`estaComAConversaSql`).
//  • O caso se fecha sozinho quando não há mais o que fazer; aberto para sempre, ensina a equipe a ignorar a fila.

export type TipoDaMudanca = 'observacao' | 'itens';

/** Quanto tempo o iFood dá à loja para aceitar ou recusar. */
export const PRAZO_DA_MUDANCA_MIN = 5;
/** O pedido ainda está na loja: depois que sai, não há mais o que aceitar, e a mensagem segue a conversa comum. */
export const SITUACOES_NA_LOJA = ['novo', 'confirmado', 'pronto'] as const;
/** Com a cozinha avisada e o prazo do iFood vencido, não resta o que fazer: o caso se fecha. */
const FECHA_COM_A_COZINHA_AVISADA_MIN = 10;
/** O que ninguém fechou e cujo pedido não andou: fora da fila depois disto. */
const FECHA_DE_QUALQUER_JEITO_H = 3;
const PREFIXO_DO_ID = 'chat-mudanca:';

const COMECOS: [TipoDaMudanca, RegExp][] = [
  ['observacao', /^quero adicionar observa[çc][ãa]o do pedido\s*:\s*/i],
  ['itens', /^quero alterar itens do pedido\s*:\s*/i],
];

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

/** A mensagem é o pedido oficial do app? O tipo e o que o cliente escreveu; vazio ou outro começo → null (conversa comum). */
export function mudancaPeloApp(texto: unknown): { tipo: TipoDaMudanca; pedido: string } | null {
  const t = String(texto ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [tipo, comeco] of COMECOS) {
    const m = comeco.exec(t);
    if (!m) continue;
    const pedido = t.slice(m[0].length).trim();
    return pedido ? { tipo, pedido: pedido.length > 300 ? `${pedido.slice(0, 299).trimEnd()}…` : pedido } : null;
  }
  return null;
}

/** SQL (boolean): a fala `msg` do chat do iFood tem o caso dela aberto — a conversa não precisa abrir outro. */
export const temCasoDaMudancaSql = (tenantId: string, canal: SQL, msg: SQL): SQL =>
  sql`exists (select 1 from atendimento_chamado mu
               where mu.tenant_id = ${tenantId}::uuid and mu.canal = ${canal} and mu.canal = 'ifood' and mu.status = 'aberto'
                 and mu.externo_id = ${PREFIXO_DO_ID} || (${msg})::text)`;

/** O que houve com a observação na cozinha: está lá, ficou só na tela da loja, não foi, ou ainda não se tentou (null). */
export type NaCozinha = 'cozinha' | 'loja' | 'nao' | null;

/** O que fica gravado no caso (`detalhe.mudancaPeloApp`). */
export type DetalheDaMudanca = { tipo: TipoDaMudanca; pedido: string; em: string; ate: string; cozinha: NaCozinha };

const horaDe = (iso: string) => horaNoFuso(new Date(iso));

/** O texto do caso na Central: o que o cliente pediu, o que a loja tem de fazer e até quando, e o que já foi feito. */
export function textoDoCaso(m: DetalheDaMudanca, passou = false): string {
  const l = [
    m.tipo === 'observacao' ? 'O cliente pediu no app do iFood para pôr uma observação no pedido:' : 'O cliente pediu no app do iFood para mudar os itens do pedido:',
    `"${m.pedido}"`,
    passou
      ? `O prazo do iFood para responder era até ${horaDe(m.ate)}: sem a resposta da loja, o pedido segue como estava. Combine com o cliente pelo chat.`
      : `Aceite ou recuse no Gestor de Pedidos do iFood até ${horaDe(m.ate)}. Sem resposta, o iFood mantém o pedido como estava.`,
  ];
  if (m.tipo === 'itens') l.push('A cozinha não foi avisada: ela só muda o pedido se a loja aceitar.');
  else if (m.cozinha === 'cozinha') l.push('A cozinha já foi avisada: o recado está no cartão do pedido.');
  else if (m.cozinha === 'loja') l.push('O recado está no Painel do Delivery, e não na cozinha: veja com ela se ainda dá.');
  else if (m.cozinha === 'nao') l.push('A cozinha NÃO foi avisada: passe o recado a ela.');
  return l.join('\n');
}

/** O que o robô por regras diz: que a loja recebeu. Quem aceita é ela, pelo app — ele nunca diz "anotado" nem "aceito". */
export function respostaDaMudanca(tipo: TipoDaMudanca, cliente: string | null | undefined): string {
  const nome = primeiroNome(cliente ?? null);
  return `${nome ? `Oi, ${nome}! ` : ''}Recebemos ${tipo === 'observacao' ? 'a sua observação' : 'o seu pedido de mudança'} e já avisamos a loja. A resposta chega pelo app do iFood em alguns minutos.`.slice(
    0,
    TEXTO_MAX,
  );
}

/** O que o atendente lê no campo `mudancaPedidaNoApp`: o que o cliente pediu, o que já foi feito e quem responde. */
export function mudancaParaOAtendente(m: DetalheDaMudanca, agora: Date = new Date()): string {
  const passou = new Date(m.ate).getTime() <= agora.getTime();
  const resposta = passou
    ? `o prazo da loja no app acabou às ${horaDe(m.ate)} (sem resposta da loja, o pedido segue como estava)`
    : `a loja responde pelo app do iFood até ${horaDe(m.ate)}`;
  if (m.tipo === 'itens') return `Às ${horaDe(m.em)} o cliente pediu pelo app do iFood para mudar os itens: "${m.pedido}". A loja foi avisada; ${resposta}. A cozinha só muda se a loja aceitar.`;
  const cozinha =
    m.cozinha === 'cozinha'
      ? 'O recado já está com a cozinha'
      : m.cozinha === 'loja'
        ? // G9 de 01/01/2027: sem o "ainda não foi avisada", a IA disse "a cozinha já foi avisada" e desdisse em seguida.
          'O recado está na tela da loja, e a cozinha ainda não foi avisada: a loja vai ver com ela se ainda dá'
        : 'A loja foi avisada; a cozinha ainda não';
  return `Às ${horaDe(m.em)} o cliente pediu pelo app do iFood a observação: "${m.pedido}". ${cozinha}; ${resposta}.`;
}

/**
 * Abre os casos das mensagens NOVAS que são o pedido oficial do app, na transação de quem grava as mensagens. Só com o pedido
 * ligado e ainda na loja. Um por mensagem: a mesma mensagem reenviada não abre outro. Devolve as linhas dos casos e as
 * mensagens tratadas — a tela é avisada depois do commit (`levarAsMudancasACozinha` e `avisarCasosNovos`).
 */
export async function abrirMudancasPeloApp(tx: any, tenantId: string, msgs: MensagemDoCliente[]): Promise<{ novos: any[]; tratadas: Set<string> }> {
  const pedidos = msgs.flatMap((m) => {
    const lido = m.canal === 'ifood' && m.id && m.pedidoId ? mudancaPeloApp(m.texto) : null;
    if (!lido) return [];
    const em = new Date(m.criadoEm);
    const detalhe: DetalheDaMudanca = {
      ...lido,
      em: em.toISOString(),
      ate: new Date(em.getTime() + PRAZO_DA_MUDANCA_MIN * 60_000).toISOString(),
      cozinha: null,
    };
    return [
      {
        externo_id: `${PREFIXO_DO_ID}${m.id}`,
        pedido_id: m.pedidoId,
        unidade_id: m.unidadeId ?? null,
        cliente: m.cliente ?? null,
        pedido_numero: m.pedidoNumero ?? null,
        mensagem: textoDoCaso(detalhe),
        prazo_em: detalhe.ate,
        detalhe: {
          plataforma: 'ifood',
          [CHAVE_NAO_CALA]: true,
          chat: { chave: chaveDaConversa(m), pedidoExterno: m.pedidoExterno ?? null, pedidoNumero: m.pedidoNumero ?? null, ultimaEm: em.toISOString() },
          mudancaPeloApp: detalhe,
        },
      },
    ];
  });
  if (!pedidos.length) return { novos: [], tratadas: new Set() };
  // Prioridade normal: "urgente" na triagem quer dizer cliente irritado. O nível alto vem do prazo.
  const novos = linhas(
    await tx.execute(sql`
      insert into atendimento_chamado (tenant_id, unidade_id, tipo, canal, cliente, pedido_id, pedido_numero, mensagem, prioridade,
                                       externo_id, prazo_em, detalhe, status)
      select ${tenantId}::uuid, coalesce(g.unidade_id, pe.unidade_id), 'mudanca', 'ifood', g.cliente, pe.id,
             coalesce(g.pedido_numero, pe.display_id), g.mensagem, 'normal', g.externo_id, g.prazo_em, g.detalhe, 'aberto'
        from jsonb_to_recordset(${JSON.stringify(pedidos)}::jsonb)
             as g(externo_id text, pedido_id uuid, unidade_id uuid, cliente text, pedido_numero text, mensagem text,
                  prazo_em timestamptz, detalhe jsonb)
        join pedido_externo pe on pe.tenant_id = ${tenantId}::uuid and pe.id = g.pedido_id
             and pe.status in (${sql.join(
               SITUACOES_NA_LOJA.map((s) => sql`${s}`),
               sql`, `,
             )})
      on conflict (tenant_id, canal, externo_id) where externo_id is not null do nothing
      returning *`),
  );
  return { novos, tratadas: new Set(novos.map((n) => String(n.externo_id).slice(PREFIXO_DO_ID.length))) };
}

/**
 * Leva à cozinha a observação dos casos que acabaram de abrir e escreve neles o que aconteceu. Depois do commit da mensagem e
 * ANTES do aviso à tela: o caso já toca com o texto certo. Nunca rejeita (V3): a que falhar diz "a cozinha NÃO foi avisada".
 * Devolve as linhas dos casos como ficaram.
 */
export async function levarAsMudancasACozinha(
  db: any,
  emitir: Emitir | undefined,
  cozinha: LevarACozinha | undefined,
  tenantId: string,
  casos: any[],
  avisarFalha: (motivo: string) => void,
): Promise<any[]> {
  const prontos: any[] = [];
  for (const caso of casos) {
    const m: DetalheDaMudanca | undefined = caso?.detalhe?.mudancaPeloApp;
    if (m?.tipo !== 'observacao') {
      prontos.push(caso);
      continue;
    }
    let foi: NaCozinha = 'nao';
    try {
      const [p] = linhas(
        await db.execute(sql`
          select pe.id, pe.status, pe.tipo, pe.canal, pe.raw, pe.unidade_id as "unidadeId", pe.comanda_id as "comandaId",
                 (select rc.muda_pedido from robo_config rc where rc.tenant_id = pe.tenant_id limit 1) as "mudaPedido"
            from pedido_externo pe where pe.tenant_id = ${tenantId}::uuid and pe.id = ${caso.pedido_id}::uuid`),
      );
      const destino = p
        ? destinoDaCozinha({ status: String(p.status ?? ''), modo: modoEntrega({ tipo: p.tipo, canal: p.canal, raw: p.raw }), mudaPedido: p.mudaPedido })
        : null;
      if (destino?.vaiPara) {
        const r = await levarRecado(
          db,
          emitir,
          cozinha,
          { tenantId, unidadeId: p.unidadeId ?? null, pedidoId: String(p.id), canal: 'ifood', comandaId: p.comandaId ?? null },
          { vaiPara: destino.vaiPara, texto: recadoACozinhaLimpo(m.pedido), peloAppDoIfood: true, agora: new Date() },
        );
        foi = r.onde;
      }
    } catch (e: any) {
      avisarFalha(`a observação pedida pelo app do iFood não chegou à cozinha (caso ${caso.id}): ${e?.message ?? e}`);
    }
    const depois = { ...m, cozinha: foi };
    try {
      const [linha] = linhas(
        await db.execute(sql`
          update atendimento_chamado c
             set mensagem = ${textoDoCaso(depois)},
                 detalhe = jsonb_set(c.detalhe, '{mudancaPeloApp,cozinha}', to_jsonb(${foi}::text))
           where c.id = ${caso.id}::uuid and c.tenant_id = ${tenantId}::uuid
          returning *`),
      );
      prontos.push(linha ?? caso);
    } catch (e: any) {
      avisarFalha(`o caso ${caso.id} ficou sem dizer se a cozinha foi avisada: ${e?.message ?? e}`);
      prontos.push(caso);
    }
  }
  return prontos;
}

/** O que o cliente de cada pedido pediu pelo app do iFood nas últimas 3 horas, em texto para o atendente. */
export async function mudancasPedidasNoApp(db: any, tenantId: string, pedidoIds: string[]): Promise<Map<string, string>> {
  if (!pedidoIds.length) return new Map();
  const r = linhas(
    await db.execute(sql`
      select c.pedido_id::text as "pedidoId", c.detalhe -> 'mudancaPeloApp' as m
        from atendimento_chamado c
       where c.tenant_id = ${tenantId}::uuid and c.canal = 'ifood' and c.tipo = 'mudanca' and c.externo_id like ${`${PREFIXO_DO_ID}%`}
         and c.pedido_id = any(${sql`array[${sql.join(
           pedidoIds.map((id) => sql`${id}::uuid`),
           sql`, `,
         )}]`})
         and c.criado_em > now() - make_interval(hours => ${FECHA_DE_QUALQUER_JEITO_H}::int)
       order by c.criado_em, c.id`),
  );
  const por = new Map<string, string[]>();
  for (const l of r) if (l.m?.pedido) por.set(l.pedidoId, [...(por.get(l.pedidoId) ?? []), mudancaParaOAtendente(l.m)]);
  return new Map([...por].map(([id, textos]) => [id, textos.join(' ')]));
}

/**
 * A rotina de cada minuto (`atendente-no-chat.processor.ts`), só na nuvem e só nos casos que ninguém pegou:
 *  • fecha o que não tem mais o que fazer: o pedido saiu ou acabou; a cozinha já foi avisada e o prazo do iFood venceu; ou
 *    passaram 3 horas;
 *  • no que fica aberto, tira o prazo vencido (o caso não é "Imediato" para sempre) e diz que ele passou.
 * `soDaEmpresa`: só para teste — o banco do CI é dividido entre as specs (V32).
 */
export async function cuidarDasMudancasPeloApp(
  db: any,
  emitir: Emitir | undefined,
  log: { warn: (t: string) => void },
  soDaEmpresa?: string,
): Promise<number> {
  if (ehServidorLocal()) return 0;
  const daRotina = sql`c.tipo = 'mudanca' and c.canal = 'ifood' and c.status = 'aberto' and c.responsavel_id is null
                       and c.externo_id like ${`${PREFIXO_DO_ID}%`} ${soDaEmpresa ? sql`and c.tenant_id = ${soDaEmpresa}::uuid` : sql``}`;
  try {
    const fechados = linhas(
      await db.execute(sql`
        update atendimento_chamado c
           set status = 'resolvido', resolvido_em = now(), prazo_em = null, aguardando_desde = null,
               detalhe = c.detalhe || jsonb_build_object('fechouSozinho', case
                 when pe.status not in (${sql.join(
                   SITUACOES_NA_LOJA.map((s) => sql`${s}`),
                   sql`, `,
                 )}) then 'o pedido saiu da loja'
                 when c.detalhe #>> '{mudancaPeloApp,cozinha}' = 'cozinha' then 'a cozinha foi avisada e o prazo do iFood passou'
                 else 'passaram 3 horas' end)
          from pedido_externo pe
         where ${daRotina} and pe.tenant_id = c.tenant_id and pe.id = c.pedido_id
           and (pe.status not in (${sql.join(
             SITUACOES_NA_LOJA.map((s) => sql`${s}`),
             sql`, `,
           )})
             or (c.detalhe #>> '{mudancaPeloApp,cozinha}' = 'cozinha'
                 and c.criado_em < now() - make_interval(mins => ${FECHA_COM_A_COZINHA_AVISADA_MIN}::int))
             or c.criado_em < now() - make_interval(hours => ${FECHA_DE_QUALQUER_JEITO_H}::int))
        returning c.id, c.tenant_id as "tenantId"`),
    );
    const vencidos = linhas(
      await db.execute(sql`
        select c.id, c.tenant_id as "tenantId", c.detalhe -> 'mudancaPeloApp' as m
          from atendimento_chamado c where ${daRotina} and c.prazo_em < now() order by c.prazo_em limit 50`),
    );
    const semPrazo: any[] = [];
    for (const v of vencidos) {
      const [ok] = linhas(
        await db.execute(sql`
          update atendimento_chamado c set prazo_em = null, mensagem = ${textoDoCaso(v.m, true)}
           where c.id = ${v.id}::uuid and ${daRotina} and c.prazo_em is not null returning c.id`),
      );
      if (ok) semPrazo.push(v);
    }
    for (const c of [...fechados, ...semPrazo]) emitir?.('atendimento.mudou', { tenantId: c.tenantId, id: c.id, motivo: 'mudanca_pelo_app' });
    return fechados.length + semPrazo.length;
  } catch (e: any) {
    // Banco sem as tabelas da nuvem: nada a fazer — não enche o log a cada minuto.
    const code = e?.code ?? e?.cause?.code;
    if (code !== '42703' && code !== '42P01') log.warn(`chat do iFood: a rotina dos pedidos de mudança falhou — ${e?.message ?? e}`);
    return 0;
  }
}
