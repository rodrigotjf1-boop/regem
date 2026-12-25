import { ConflictException, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { dataNoFuso, hojeISO, horaNoFuso } from '../../common/data';
import { edgeAtivo } from '../../common/edge-ativo';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { deveMaterializar } from './deve-materializar';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO QUE JÁ ESTÁ NO SERVIDOR DA LOJA (ERR-1921, 24/12/2026).
//
// O QUE ACONTECIA. A loja com servidor recebe o pedido "novo", o servidor dela aceita em até 15 s, e o aceite (com a venda) sobe
// no ciclo do sync. Quando o sinal caía nesse meio, a nuvem via o pedido ainda "novo" e a loja sem batida há 3 min — e aceitava de
// novo: o resgate (`CloudFallbackProcessor`, aos 5 min) ou a consulta do canal (`materializarSeNovoExterno`, a cada ~30 s). Duas
// vendas do mesmo pedido, e a que perdia o vínculo ficava solta, contada como balcão: cinco vezes entre 24/11 e 24/12/2026.
//
// A REGRA: quem recebeu o pedido é quem aceita. No instante em que a nuvem ENTREGA o pedido ao servidor da loja (o recebimento, a
// conferência rápida, a restauração) — ou o recebe de lá ainda "novo" —, ela grava a marca `na_loja`. Com a marca, a nuvem nunca
// aceita sozinha, com o sinal de pé ou caído: sem internet ninguém na loja vê a nuvem, e quando o sinal volta o aceite da loja sobe
// e vale. O servidor que não volta mais é caso de gente: o pedido segue "novo" no painel, e aceitar por ali pede a confirmação
// ("Aceitar assim mesmo"), que fica na auditoria. O pedido que a loja NÃO recebeu segue como sempre: a nuvem o aceita.
//
// ONDE FICA: em `pedido_envio` (mig 305), que já é o diário do pedido — destino `servidor_da_loja` —, sem tabela nova. O id sai do
// pedido (uma marca só, por mais vezes que ele desça).
//
// A CORRIDA (a nuvem aceitando no mesmo instante em que entrega): a marca trava a LINHA do pedido (`for share`), a mesma que o
// aceite reserva; e o aceite confere a marca DEPOIS da reserva, na mesma transação. Quem chega primeiro vale: a marca antes → o
// aceite recusa; o aceite antes → a marca não entra e quem entrega relê o pedido (a loja recebe o já aceito).

const log = new Logger('PedidoNaLoja');

/** O destino das duas marcas em `pedido_envio` (não é canal nem cliente). */
export const DESTINO_DA_LOJA = 'servidor_da_loja';
/** O servidor da loja está com o pedido "novo": quem aceita é ele. */
export const ACAO_NA_LOJA = 'na_loja';
/** A loja ficou sem sinal e a nuvem já avisou, por ela, o canal e o cliente — uma vez. */
export const ACAO_AVISADO_PELA_LOJA = 'avisado_pela_loja';
/** Passou disto desde que o pedido entrou, a nuvem não avisa mais em nome da loja: "pedido aceito" uma hora depois só confunde. */
export const MINUTOS_PARA_AVISAR_PELA_LOJA = 60;
/** Com sinal, o servidor da loja aceita em até 15 s. Passou disto sem aceitar, algo o impede lá: a frase não promete "em segundos". */
const MINUTOS_PARA_A_LOJA_ACEITAR = 2;
/** O código da recusa do aceite: a tela abre "Esperar a loja | Aceitar assim mesmo". */
export const CODIGO_PEDIDO_NA_LOJA = 'PEDIDO_NA_LOJA';

const MOTIVO_RECEBEU = 'o servidor da loja recebeu o pedido: quem aceita é ele';
const MOTIVO_NASCEU = 'o pedido foi feito no servidor da loja: quem aceita é ele';
/** Pedidos por gravação (a restauração de uma loja pode trazer muitos). */
const POR_VEZ = 200;

type Executor = Pick<DrizzleDB, 'execute'>;
const linhasDe = (r: any): any[] => r?.rows ?? r ?? [];

/** Só nome fixo do código entra no texto da consulta — nunca dado de fora. */
const tabelaOuApelido = (nome: string): SQL => {
  if (!/^[a-z_][a-z0-9_]*$/.test(nome)) throw new Error(`apelido de tabela inválido: ${nome}`);
  return sql.raw(nome);
};

/**
 * A loja do pedido tem um servidor de LOJA ativo: não a credencial do GoGeM (também é um `servidor_local`, mig 290) nem sobra de
 * instalação que nunca sincronizou (ERR-108). O servidor sem loja definida é o da empresa inteira. Desativado em Equipamentos, a
 * marca `na_loja` deixa de valer e a nuvem volta a aceitar.
 */
export function sqlTemServidorDeLoja(tabela = 'pedido_externo'): SQL {
  const t = tabelaOuApelido(tabela);
  return sql`exists (select 1 from equipamento e
                      where e.tenant_id = ${t}.tenant_id and e.tipo = 'servidor_local'
                        and e.ativo = true
                        and e.integrador is null
                        and (e.last_push_ts is not null or e.last_push_seq is not null)
                        and (e.unidade_id = ${t}.unidade_id or e.unidade_id is null))`;
}

const sqlTemMarca = (tabela: string, acao: string): SQL =>
  sql`exists (select 1 from pedido_envio m where m.pedido_id = ${tabelaOuApelido(tabela)}.id and m.destino = ${DESTINO_DA_LOJA} and m.acao = ${acao})`;

/** O pedido está no servidor da loja (a marca). Quem usa confere junto o `sqlTemServidorDeLoja`. */
export const sqlEstaNaLoja = (tabela = 'pedido_externo'): SQL => sqlTemMarca(tabela, ACAO_NA_LOJA);

/**
 * O pedido que está na loja E já não tem o que a nuvem fazer por ela: avisou, ou passou da hora de avisar. Fica FORA da leitura do
 * resgate (V84): 50 pedidos esperando a loja voltar não tomam o lote das outras empresas.
 */
export const sqlNaLojaSemAvisoAFazer = (tabela = 'pedido_externo'): SQL =>
  sql`(${sqlEstaNaLoja(tabela)} and (${sqlTemMarca(tabela, ACAO_AVISADO_PELA_LOJA)}
        or ${tabelaOuApelido(tabela)}.criado_em < now() - make_interval(mins => ${MINUTOS_PARA_AVISAR_PELA_LOJA})))`;

/**
 * O servidor desta loja vai aceitar este pedido sozinho? A MESMA conta do `EdgePedidosProcessor`, sobre a linha como ela viaja no
 * sync (snake_case): "novo", sem venda, de canal, da loja do servidor, e que já pode ir à cozinha (`deveMaterializar` — o Pix que
 * espera e o totem a pagar não). Pedido sem loja não marca: o servidor de uma loja não o aceita.
 */
function aLojaVaiAceitar(p: any, unidadeDoServidor: string | null, totemAposPagamento: boolean): boolean {
  if (!p?.id || p.status !== 'novo' || p.comanda_id || p.deleted_at) return false;
  if (!p.canal || p.canal === 'balcao' || !p.unidade_id) return false;
  if (unidadeDoServidor && String(p.unidade_id) !== unidadeDoServidor) return false;
  return deveMaterializar(
    { canal: p.canal, pago: p.pago, formaPagamento: p.forma_pagamento, statusPagamento: p.status_pagamento, sinalStatus: p.sinal_status },
    totemAposPagamento,
  );
}

/** A empresa produz o totem em dinheiro só depois de pagar? O mesmo ajuste do `DeliveryService.totemAposPagamento`. */
async function totemSoDepoisDePagar(db: Executor, tenantId: string): Promise<boolean> {
  const [c] = linhasDe(
    await db.execute(sql`select totem_producao_apos_pagamento as v from delivery_config where tenant_id = ${tenantId}::uuid and unidade_id is null limit 1`),
  );
  return c?.v ?? true;
}

/**
 * Marca os pedidos que a nuvem está entregando agora ao servidor da loja (ou que subiram de lá ainda "novos"). `linhas` = as linhas
 * de `pedido_externo` que vão na resposta; o que a loja não vai aceitar é ignorado aqui. Chamada ANTES de a resposta sair.
 *
 * Devolve os ids que MUDARAM entre a leitura e a marca (aceitos ou cancelados aqui no meio): a linha lida está velha e quem entrega
 * relê — com ela, a loja aceitaria de novo o que a nuvem acabou de aceitar. Nunca lança: sem a marca, vale o comportamento de antes
 * (a nuvem aceita se a loja sumir), e isso não pode parar o sync.
 */
export async function registrarNaLoja(
  db: DrizzleDB,
  tenantId: string,
  linhas: readonly any[] | null | undefined,
  opcoes: { unidadeDoServidor?: string | null; nasceuLa?: boolean } = {},
): Promise<string[]> {
  if (ehServidorLocal() || !linhas?.length) return [];
  const daLoja = opcoes.unidadeDoServidor ? String(opcoes.unidadeDoServidor) : null;
  try {
    // O totem em dinheiro da loja que "produz ao aceitar" é o único caso que pede o ajuste: lê só quando ele aparece.
    const certos = linhas.filter((p) => aLojaVaiAceitar(p, daLoja, true));
    const doTotem = linhas.filter((p) => !aLojaVaiAceitar(p, daLoja, true) && aLojaVaiAceitar(p, daLoja, false));
    if (doTotem.length && !(await totemSoDepoisDePagar(db, tenantId))) certos.push(...doTotem);
    const ids = [...new Set(certos.map((p) => String(p.id)))].sort();
    const mudaram: string[] = [];
    for (let i = 0; i < ids.length; i += POR_VEZ) {
      const lote = ids.slice(i, i + POR_VEZ);
      // Uma instrução só (a trava e a marca juntas, soltas no fim dela). Na ordem do id, e o impasse com um envio da loja que
      // mexe nos mesmos pedidos se repete: a gravação é idempotente (o id sai do pedido).
      const r = await repetirNoImpasse(() =>
        db.execute(sql`
          with p as (
            select id, tenant_id, unidade_id from pedido_externo
             where tenant_id = ${tenantId}::uuid and id in (${sql.join(lote.map((id) => sql`${id}::uuid`), sql`, `)})
               and status = 'novo' and comanda_id is null
             order by id
               for share
          ), marca as (
            insert into pedido_envio (id, tenant_id, unidade_id, pedido_id, destino, acao, resultado, motivo, servidor)
            select md5(${`${DESTINO_DA_LOJA}|${ACAO_NA_LOJA}|`} || p.id::text)::uuid, p.tenant_id, p.unidade_id, p.id,
                   ${DESTINO_DA_LOJA}, ${ACAO_NA_LOJA}, 'enviado', ${opcoes.nasceuLa ? MOTIVO_NASCEU : MOTIVO_RECEBEU}, 'nuvem'
              from p
            on conflict (id) do nothing
          )
          select id from p`),
      );
      const seguem = new Set(linhasDe(r).map((x) => String(x.id)));
      for (const id of lote) if (!seguem.has(id)) mudaram.push(id);
    }
    return mudaram;
  } catch (e: any) {
    log.warn(`empresa ${tenantId}: não marquei os pedidos entregues ao servidor da loja — ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
    return [];
  }
}

/**
 * Desde quando o servidor da loja está com este pedido — null: a loja não o tem (ou não tem mais servidor ativo). Só na nuvem.
 * A falha da leitura SOBE: "não li" nunca vira "a loja não tem" (V37, V53).
 */
export async function pedidoNaLojaDesde(db: Executor, tenantId: string, pedidoId: string): Promise<Date | null> {
  if (ehServidorLocal()) return null;
  const [r] = linhasDe(
    await db.execute(sql`
      select m.criado_em as desde
        from pedido_externo p
        join pedido_envio m on m.pedido_id = p.id and m.destino = ${DESTINO_DA_LOJA} and m.acao = ${ACAO_NA_LOJA}
       where p.id = ${pedidoId}::uuid and p.tenant_id = ${tenantId}::uuid and ${sqlTemServidorDeLoja('p')}
       order by m.criado_em
       limit 1`),
  );
  return r?.desde ? new Date(r.desde) : null;
}

/** "00:03" de hoje, ou "23/12 às 23:58". */
function quando(d: Date): string {
  const dia = dataNoFuso(d);
  return dia === hojeISO() ? horaNoFuso(d) : `${dia.slice(8, 10)}/${dia.slice(5, 7)} às ${horaNoFuso(d)}`;
}

/** O motivo da recusa, para quem está na tela (e para o Mister repetir). */
export function mensagemDoPedidoNaLoja(desde: Date, comSinal: boolean, agora = Date.now()): string {
  const haPouco = agora - desde.getTime() < MINUTOS_PARA_A_LOJA_ACEITAR * 60_000;
  const meio = !comSinal
    ? 'A loja está sem sinal com a nuvem: lá o pedido segue normal, e aparece aceito aqui quando o sinal voltar.'
    : haPouco
      ? 'Ele aceita sozinho em alguns segundos.'
      : 'A loja está com sinal e ainda não aceitou: confira antes o pedido em Delivery › Painel, no computador da loja.';
  return `Este pedido já está no servidor da loja (desde ${quando(desde)}). ${meio} Se você aceitar por aqui, o mesmo pedido pode virar duas vendas.`;
}

/**
 * A trava do aceite na NUVEM, dentro da transação da venda e DEPOIS da reserva do pedido (ver A CORRIDA, no alto): o pedido que
 * está na loja não vira uma segunda venda. Lança 409 `PEDIDO_NA_LOJA`; a transação volta e o pedido segue "novo".
 */
export async function recusarSeEstaNaLoja(tx: Executor, tenantId: string, pedidoId: string, unidadeId: string | null): Promise<void> {
  const desde = await pedidoNaLojaDesde(tx, tenantId, pedidoId);
  if (!desde) return;
  const comSinal = await edgeAtivo(tx, tenantId, unidadeId);
  throw new ConflictException({
    statusCode: 409,
    code: CODIGO_PEDIDO_NA_LOJA,
    message: mensagemDoPedidoNaLoja(desde, comSinal),
    desde: desde.toISOString(),
    comSinal,
  });
}

/** A recusa acima, vista por quem chamou o aceite. */
export const recusouPorEstarNaLoja = (e: unknown): boolean =>
  e instanceof ConflictException && (e.getResponse() as any)?.code === CODIGO_PEDIDO_NA_LOJA;
