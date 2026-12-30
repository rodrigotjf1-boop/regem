import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { Avaliacao as DoIfood } from '../integracoes/ifood/ifood-avaliacao';
import { linhas, listaPg, type Executor } from './avaliacoes.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// GUARDAR AS AVALIAÇÕES DE FORA (RC1; mig 647). Sem o Nest: a rotina do iFood, que já lia as avaliações para a Central, e a do Google
// entregam aqui o que o lugar disse, e uma avaliação lida duas vezes é uma linha só.
//
// `mudanca` é a regra inteira, pura: o que muda numa avaliação guardada depois de uma leitura nova. Só o que o LUGAR diz faz a resposta
// valer; uma leitura que falhou não chega aqui, então nada vira "respondida" por engano.

export type NoLugar = 'aberta' | 'respondida' | 'fechada';
export type Envio = 'mandando' | 'conferindo' | 'recusada';
export type MotivoDoEnvio = 'nao_confirmada' | 'politica' | 'fechada' | 'fora' | 'acesso' | 'texto';

/** Uma avaliação como o lugar a mostrou agora. O nome de quem avaliou não entra. */
export interface DeFora {
  externoId: string;
  nota: number | null;
  texto: string | null;
  avaliadaEm: string | null;
  mudouEm?: string | null;
  noLugar: NoLugar;
  resposta?: string | null;
  respondidaEm?: string | null;
  /** O que o lugar diz da resposta que recebeu e ainda não publicou, ou que recusou. */
  daResposta?: 'conferindo' | 'recusada' | null;
  pedidoExterno?: string | null;
  pedidoNumero?: string | null;
}

/** O que muda de uma leitura para a outra. O resto da linha é de quem publica, de quem dispensa e da proposta. */
export interface Guardada {
  lugar: string;
  nota: number | null;
  texto: string | null;
  textoTirado: boolean;
  lojaId: string | null;
  pedidoId: string | null;
  pedidoNumero: string | null;
  mudouEm: string | null;
  noLugar: NoLugar;
  resposta: string | null;
  respondidaEm: string | null;
  respondidaPor: string | null;
  respondidaPorNome: string | null;
  envio: Envio | null;
  envioTexto: string | null;
  envioMotivo: string | null;
  envioEm: string | null;
  envioPor: string | null;
  envioPorNome: string | null;
}

/** A resposta mandada há menos que isto ainda pode não ter aparecido na leitura do lugar. */
export const ESPERA_DA_CONFIRMACAO_MS = 10 * 60_000;
const emMsDe = (v: string | null | undefined): number | null => {
  const t = v ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};
const igual = (a: string | null | undefined, b: string | null | undefined): boolean => (a ?? '').replace(/\s+/g, ' ').trim() === (b ?? '').replace(/\s+/g, ' ').trim();

/**
 * Como a avaliação guardada fica depois desta leitura, ou nulo quando nada que a pessoa vê mudou. `leuEm`: quando a leitura COMEÇOU (o que
 * foi mandado depois disso ela não tinha como ver).
 */
export function mudanca(a: Guardada, l: DeFora & { lojaId?: string | null; pedidoId?: string | null }, leuEm: number): Guardada | null {
  const n: Guardada = {
    ...a,
    nota: l.nota ?? a.nota,
    // A pessoa pediu para apagar o que escreveu: a leitura seguinte não traz de volta.
    texto: a.textoTirado ? null : l.texto,
    lojaId: a.lojaId ?? l.lojaId ?? null,
    pedidoId: a.pedidoId ?? l.pedidoId ?? null,
    pedidoNumero: a.pedidoNumero ?? l.pedidoNumero ?? null,
    mudouEm: l.mudouEm ?? a.mudouEm,
  };
  const passouDaEspera = (desde: string | null) => leuEm - (emMsDe(desde) ?? 0) > ESPERA_DA_CONFIRMACAO_MS;
  const semEnvio = () => Object.assign(n, { envio: null, envioMotivo: null });
  const recusada = (motivo: MotivoDoEnvio) => Object.assign(n, { envio: 'recusada', envioMotivo: motivo });

  if (l.noLugar === 'respondida') {
    // A que saiu daqui guarda quem publicou; a escrita direto no lugar, não.
    const nossa = !!a.envio && (!l.resposta || igual(l.resposta, a.envioTexto));
    n.noLugar = 'respondida';
    n.resposta = l.resposta ?? a.resposta ?? (nossa ? a.envioTexto : null);
    n.respondidaEm = a.noLugar === 'respondida' ? a.respondidaEm : (l.respondidaEm ?? (nossa ? a.envioEm : new Date(leuEm).toISOString()));
    if (a.noLugar !== 'respondida') Object.assign(n, { respondidaPor: nossa ? a.envioPor : null, respondidaPorNome: nossa ? a.envioPorNome : null });
    else if (l.resposta && !igual(l.resposta, a.resposta)) Object.assign(n, { respondidaPor: null, respondidaPorNome: null, respondidaEm: l.respondidaEm ?? a.respondidaEm });
    semEnvio();
  } else if (l.noLugar === 'fechada') {
    if (a.noLugar !== 'respondida') n.noLugar = 'fechada';
    if (a.envio && a.envio !== 'recusada') recusada('fechada');
  } else {
    // No iFood a resposta é uma só e não se apaga. No Google dá para apagar por lá, e aí a avaliação volta a esperar.
    if (a.noLugar === 'respondida' && a.lugar === 'google' && passouDaEspera(a.respondidaEm))
      Object.assign(n, { noLugar: 'aberta', resposta: null, respondidaEm: null, respondidaPor: null, respondidaPorNome: null });
    else if (a.noLugar !== 'respondida') n.noLugar = 'aberta';
    if (a.envio) {
      if (l.daResposta === 'recusada') recusada('politica');
      else if (l.daResposta === 'conferindo') Object.assign(n, { envio: 'conferindo', envioMotivo: null });
      else if (a.envio !== 'recusada' && passouDaEspera(a.envioEm)) recusada('nao_confirmada');
    }
  }
  // A hora em que o cliente mexeu não aparece na tela: sozinha, ela não é mudança.
  return (Object.keys(n) as (keyof Guardada)[]).some((k) => k !== 'mudouEm' && (n[k] ?? null) !== (a[k] ?? null)) ? n : null;
}

/** O que o banco não guarda (o caractere nulo e a metade solta de um emoji) sai: uma avaliação assim prenderia todas as do lote. */
const limpo = (v: string | null | undefined, max: number): string | null => (v == null ? null : Array.from(v.replace(/[\u0000\p{Cs}]/gu, '')).slice(0, max).join('').trim() || null);
const instanteOuNulo = (v: string | null | undefined): string | null => {
  const t = emMsDe(v);
  return t === null ? null : new Date(t).toISOString();
};
const comoSeGuarda = (l: DeFora): DeFora => ({
  ...l, externoId: limpo(l.externoId, 300) ?? '', texto: limpo(l.texto, 5000), resposta: limpo(l.resposta, 5000), pedidoExterno: limpo(l.pedidoExterno, 120),
  pedidoNumero: limpo(l.pedidoNumero, 40), avaliadaEm: instanteOuNulo(l.avaliadaEm), mudouEm: instanteOuNulo(l.mudouEm), respondidaEm: instanteOuNulo(l.respondidaEm),
});

/** A do iFood, da forma como a rotina dele já a lê. "Publicada" sem resposta da loja é avaliação fechada, e não respondida. */
export function doIfood(a: DoIfood, bruto: any): DeFora {
  const respostas: any[] = Array.isArray(bruto?.replies) ? bruto.replies : [];
  const daLoja = respostas.filter((x) => String(x?.from ?? '').toUpperCase() === 'MERCHANT').pop() ?? (typeof bruto?.reply === 'string' ? { text: bruto.reply } : bruto?.reply);
  const texto = String(daLoja?.text ?? '').trim() || null;
  const respondida = !!daLoja || a.status === 'REPLIED';
  return {
    externoId: a.id, nota: a.nota, texto: a.comentario, avaliadaEm: a.criadaEm,
    noLugar: respondida ? 'respondida' : ['', 'CREATED', 'NOT_REPLIED'].includes(a.status) ? 'aberta' : 'fechada',
    resposta: texto, respondidaEm: daLoja?.createdAt ?? daLoja?.created_at ?? null,
    pedidoExterno: a.pedidoExterno, pedidoNumero: a.pedidoNumero,
  };
}

const DE_CADA_VEZ = 200;
const iso = (coluna: string) => sql.raw(`to_char(${coluna} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);

/** Põe na tabela o que o lugar mostrou. Devolve quantas são novas e quantas mudaram. */
export async function guardarDeFora(
  db: DrizzleDB, de: { tenantId: string; lugar: 'ifood' | 'google'; lojaId: string | null }, itens: readonly DeFora[], leuEm: number,
): Promise<{ novas: number; mudaram: number }> {
  // A mesma avaliação duas vezes na página vale uma: a última (V135).
  const unicas = [...new Map(itens.map(comoSeGuarda).filter((i) => i.externoId).map((i) => [i.externoId, i])).values()].sort((a, b) => (a.externoId < b.externoId ? -1 : 1));
  const total = { novas: 0, mudaram: 0 };
  for (let i = 0; i < unicas.length; i += DE_CADA_VEZ) {
    const lote = unicas.slice(i, i + DE_CADA_VEZ);
    const r = await repetirNoImpasse(() => db.transaction((tx) => guardarLote(tx, de, lote, leuEm)));
    total.novas += r.novas;
    total.mudaram += r.mudaram;
  }
  return total;
}

async function guardarLote(tx: Executor, { tenantId, lugar, lojaId }: { tenantId: string; lugar: 'ifood' | 'google'; lojaId: string | null }, lote: readonly DeFora[], leuEm: number) {
  const pedidos = new Map<string, any>();
  const doPedido = lugar === 'ifood' ? [...new Set(lote.map((i) => i.pedidoExterno).filter(Boolean))] : [];
  if (doPedido.length)
    for (const p of linhas(await tx.execute(sql`
      select id::text as id, external_id as de, unidade_id::text as loja, coalesce(display_id, numero::text) as numero from pedido_externo
       where tenant_id = ${tenantId}::uuid and canal = 'ifood' and external_id in (${sql.join(doPedido.map((x) => sql`${x}`), sql`, `)})`))) pedidos.set(p.de, p);
  // Sem o pedido e sem a loja da integração, a loja só é certa quando a empresa tem uma.
  const lojas = lojaId ? [] : linhas(await tx.execute(sql`select id::text as id from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null limit 2`));
  const daIntegracao = lojaId ?? (lojas.length === 1 ? lojas[0].id : null);
  const lidas = lote.map((l) => {
    const p = l.pedidoExterno ? pedidos.get(l.pedidoExterno) : undefined;
    return { ...l, lojaId: (p?.loja ?? daIntegracao) as string | null, pedidoId: (p?.id ?? null) as string | null, pedidoNumero: (p?.numero ?? l.pedidoNumero ?? null) as string | null };
  });

  const guardadas = new Map<string, Guardada & { id: string }>();
  for (const g of linhas(await tx.execute(sql`
    select id::text as id, externo_id as "externoId", lugar, nota::float8 as nota, texto, texto_tirado as "textoTirado", unidade_id::text as "lojaId", pedido_id::text as "pedidoId",
           pedido_numero as "pedidoNumero", ${iso('mudou_em')} as "mudouEm", no_lugar as "noLugar", resposta, ${iso('respondida_em')} as "respondidaEm",
           respondida_por::text as "respondidaPor", respondida_por_nome as "respondidaPorNome", envio_situacao as envio, envio_texto as "envioTexto", envio_motivo as "envioMotivo",
           ${iso('envio_em')} as "envioEm", envio_por::text as "envioPor", envio_por_nome as "envioPorNome"
      from avaliacao_externa
     where tenant_id = ${tenantId}::uuid and lugar = ${lugar} and externo_id in (${sql.join(lote.map((l) => sql`${l.externoId}`), sql`, `)})
     order by externo_id for update`))) {
    const { externoId, ...resto } = g;
    guardadas.set(externoId, resto);
  }

  const novas = lidas.filter((l) => !guardadas.has(l.externoId));
  const mudaram: (Guardada & { id: string })[] = [];
  const iguais: string[] = [];
  for (const l of lidas) {
    const g = guardadas.get(l.externoId);
    if (!g) continue;
    const { id, ...antes } = g;
    const depois = mudanca(antes, l, leuEm);
    if (depois) mudaram.push({ ...depois, id });
    else iguais.push(id);
  }
  if (iguais.length) await tx.execute(sql`update avaliacao_externa set lida_em = clock_timestamp() where id = any(${listaPg(iguais)}::uuid[])`);
  if (mudaram.length)
    await tx.execute(sql`
      update avaliacao_externa a
         set nota = m.nota, texto = m.texto, unidade_id = m."lojaId", pedido_id = m."pedidoId", pedido_numero = m."pedidoNumero", mudou_em = m."mudouEm", no_lugar = m."noLugar",
             resposta = m.resposta, respondida_em = m."respondidaEm", respondida_por = m."respondidaPor", respondida_por_nome = m."respondidaPorNome", envio_situacao = m.envio,
             envio_motivo = m."envioMotivo", lida_em = clock_timestamp(), versao = a.versao + 1,
             -- O cliente mudou o que escreveu: o texto que estava pronto respondia ao anterior.
             proposta = case when m.texto is distinct from a.texto or m.nota is distinct from a.nota then null else a.proposta end,
             proposta_tentativas = case when m.texto is distinct from a.texto or m.nota is distinct from a.nota then 0 else a.proposta_tentativas end
        from jsonb_to_recordset(${JSON.stringify(mudaram)}::jsonb) as m(id uuid, nota numeric, texto text, "lojaId" uuid, "pedidoId" uuid, "pedidoNumero" text, "mudouEm" timestamptz,
             "noLugar" text, resposta text, "respondidaEm" timestamptz, "respondidaPor" uuid, "respondidaPorNome" text, envio text, "envioMotivo" text)
       where a.id = m.id`);
  const agora = new Date(leuEm).toISOString();
  const postas = novas.length
    ? linhas(await tx.execute(sql`
        insert into avaliacao_externa (tenant_id, unidade_id, lugar, externo_id, nota, texto, pedido_id, pedido_numero, avaliada_em, mudou_em, no_lugar, resposta, respondida_em)
        select ${tenantId}::uuid, x."lojaId", ${lugar}, x."externoId", x.nota, x.texto, x."pedidoId", x."pedidoNumero", x."avaliadaEm", x."mudouEm", x."noLugar", x.resposta, x."respondidaEm"
          from jsonb_to_recordset(${JSON.stringify(novas.map((l) => ({
            ...l, avaliadaEm: l.avaliadaEm ?? agora, respondidaEm: l.noLugar === 'respondida' ? (l.respondidaEm ?? agora) : null, resposta: l.noLugar === 'respondida' ? l.resposta : null,
          })))}::jsonb) as x("lojaId" uuid, "externoId" text, nota numeric, texto text, "pedidoId" uuid, "pedidoNumero" text, "avaliadaEm" timestamptz, "mudouEm" timestamptz,
               "noLugar" text, resposta text, "respondidaEm" timestamptz)
         order by x."externoId"
        on conflict (tenant_id, lugar, externo_id) do nothing
        returning id`)).length
    : 0;
  return { novas: postas, mudaram: mudaram.length };
}
