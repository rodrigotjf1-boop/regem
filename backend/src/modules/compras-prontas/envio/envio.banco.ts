import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { linhas, listaPg, sqlInstante, type Executor } from '../compras-prontas.comum';
import type { Quem } from '../rascunhos.banco';
import type { Canal, ContatoDeAntes, SituacaoGravada } from './envio';
import type { TipoDaMensagem } from './mensagens';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS ENVIOS NO BANCO (`compra_envio`): só ler e gravar. Quem reserva e quem conclui já está na vez da loja (`naVezDaLoja`); a exceção é o
// que se anota sem mexer no pedido (a resposta que chegou).

/** O que o fornecedor escreveu: dado, nunca ordem. `quem`: quem colou ou marcou à mão; nulo, chegou pelo WhatsApp da loja. */
export type Resposta = { id: string | null; em: string; texto: string; quem: string | null };

export type EnvioLido = {
  id: string;
  rascunhoId: string;
  lojaId: string;
  tipo: TipoDaMensagem;
  numero: number;
  /** O rascunho ainda não se fechou por esta mensagem. O pedido que a hora fechou também conta: o fornecedor o leu, e ele tem de nascer. */
  porFechar: boolean;
  listaId: string | null;
  /** Alguém marcou o pedido como enviado depois de o Regem o ter marcado por este envio. */
  mandadoPorFora: boolean;
  cotacaoId: string | null;
  fornecedor: { id: string; nome: string; telefone: string | null };
  tentativa: string;
  versao: number;
  canal: Canal;
  para: string;
  contato: string | null;
  assunto: string;
  texto: string;
  valorCentavos: number | null;
  situacao: SituacaoGravada;
  motivo: string | null;
  reservadoEm: string;
  terminouEm: string | null;
  responderAte: string | null;
  respondidoEm: string | null;
  respostas: Resposta[];
  quem: Quem;
};

const montar = (e: any): EnvioLido => ({
  id: e.id,
  rascunhoId: e.rascunho,
  lojaId: e.loja,
  tipo: e.tipo,
  numero: Number(e.numero),
  porFechar: !!e.por_fechar,
  listaId: e.lista ?? null,
  mandadoPorFora: !!e.por_fora,
  cotacaoId: e.cotacao ?? null,
  fornecedor: { id: e.fornecedor_id, nome: String(e.fornecedor ?? ''), telefone: e.telefone_de_agora ?? null },
  tentativa: e.tentativa,
  versao: Number(e.versao),
  canal: e.canal,
  para: e.para,
  contato: e.contato ?? null,
  assunto: e.assunto,
  texto: e.texto,
  valorCentavos: e.valor_centavos === null ? null : Number(e.valor_centavos),
  situacao: e.situacao,
  motivo: e.motivo ?? null,
  reservadoEm: e.reservado_em,
  terminouEm: e.terminou_em ?? null,
  responderAte: e.responder_ate ?? null,
  respondidoEm: e.respondido_em ?? null,
  respostas: (e.respostas ?? []) as Resposta[],
  quem: { id: e.quem_id ?? null, nome: e.quem_nome ?? null },
});

const sqlDosEnvios = (tenantId: string, onde: SQL): SQL => sql`
  select e.id::text as id, e.rascunho_id::text as rascunho, e.unidade_id::text as loja, r.tipo, r.numero, r.situacao in ('aberto', 'passou') as por_fechar,
         r.compra_lista_id::text as lista, r.cotacao_id::text as cotacao, e.fornecedor_id::text as fornecedor_id, f.nome as fornecedor,
         (select l.enviado_em > e.fechou_em from compra_lista l where l.id = r.compra_lista_id and l.tenant_id = r.tenant_id) as por_fora,
         f.telefone as telefone_de_agora, e.tentativa::text as tentativa, e.versao, e.canal, e.para, e.contato, e.assunto, e.texto, e.valor_centavos,
         e.situacao, e.motivo, ${sqlInstante(sql`e.reservado_em`)} as reservado_em, ${sqlInstante(sql`e.terminou_em`)} as terminou_em,
         ${sqlInstante(sql`e.responder_ate`)} as responder_ate, ${sqlInstante(sql`e.respondido_em`)} as respondido_em, e.respostas,
         e.quem_id::text as quem_id, e.quem_nome
    from compra_envio e
    join compra_rascunho r on r.id = e.rascunho_id and r.tenant_id = e.tenant_id
    join fornecedor f on f.id = e.fornecedor_id and f.tenant_id = e.tenant_id
   where e.tenant_id = ${tenantId}::uuid and ${onde}`;

/** Um envio, travado até o fim da transação quando `travar`. */
export async function lerEnvio(ex: Executor, tenantId: string, id: string, travar = false): Promise<EnvioLido | null> {
  const [e] = linhas(await ex.execute(sql`${sqlDosEnvios(tenantId, sql`e.id = ${id}::uuid`)} ${travar ? sql`for update of e` : sql``}`));
  return e ? montar(e) : null;
}

/** Os envios que nasceram do mesmo toque, na ordem dos números que a pessoa digitou. */
export const lerTentativa = async (ex: Executor, tenantId: string, tentativa: string): Promise<EnvioLido[]> =>
  linhas(await ex.execute(sql`${sqlDosEnvios(tenantId, sql`e.tentativa = ${tentativa}::uuid`)} order by r.numero`)).map(montar);

/** O último envio de cada rascunho, pelo id dele. */
export async function lerUltimos(ex: Executor, tenantId: string, rascunhos: readonly string[]): Promise<Map<string, EnvioLido>> {
  if (!rascunhos.length) return new Map();
  const lidos = linhas(
    await ex.execute(sql`
      select distinct on (x.rascunho) x.* from (${sqlDosEnvios(tenantId, sql`e.rascunho_id = any(${listaPg(rascunhos)}::uuid[])`)}) x
       order by x.rascunho, x.reservado_em desc, x.id`),
  ).map(montar);
  return new Map(lidos.map((e) => [e.rascunhoId, e]));
}

/** O último envio de cada pedido que está em Estoque › Pedidos e ainda não foi recebido. */
export async function lerDosPedidosAbertos(ex: Executor, tenantId: string, lojas: readonly string[]): Promise<EnvioLido[]> {
  if (!lojas.length) return [];
  return linhas(
    await ex.execute(sql`
      select distinct on (x.rascunho) x.* from (${sqlDosEnvios(
        tenantId,
        sql`e.unidade_id = any(${listaPg(lojas)}::uuid[])
            and exists (select 1 from compra_lista l where l.id = r.compra_lista_id and l.tenant_id = r.tenant_id and l.status = 'aberta' and l.deleted_at is null)`,
      )}) x
       order by x.rascunho, x.reservado_em desc, x.id`),
  ).map(montar);
}

/** Um rascunho pelo número, de qualquer tipo e em qualquer situação: o que dá para fazer com ele, quem diz é a prévia. */
export type RascunhoAchado = { id: string; numero: number; lojaId: string };

/**
 * Os rascunhos destes números, nestas lojas. O número é um só na empresa inteira, e serve a pedido, cotação, cobrança e recado. O pedido de orçamento da
 * manutenção (`MARCA_DO_ORCAMENTO`), a pergunta à operadora do vale (`MARCA_DA_PERGUNTA`) e o recado dos contratos (`MARCA_DO_RECADO`) também o usam, e não são
 * das compras: aqui, são como o que não existe.
 */
export async function lerPelosNumeros(ex: Executor, tenantId: string, lojas: readonly string[], numeros: readonly number[]): Promise<RascunhoAchado[]> {
  if (!lojas.length || !numeros.length) return [];
  return linhas(
    await ex.execute(sql`
      select id::text as id, numero, unidade_id::text as loja from compra_rascunho
       where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(lojas)}::uuid[]) and numero = any(${listaPg(numeros.map(String))}::int[])
         and dados ->> 'orcamentoDaManutencao' is null and dados ->> 'contratoDaLoja' is null and dados ->> 'perguntaDoVale' is null
       order by numero`),
  ).map((r): RascunhoAchado => ({ id: r.id, numero: Number(r.numero), lojaId: r.loja }));
}

/** O que o Regem já mandou hoje nesta loja, contando o que está saindo e o que não se sabe se foi: é o que gasta o teto do dia. */
export async function lerMandadoNoDia(ex: Executor, tenantId: string, lojaId: string, dia: string): Promise<number> {
  const [r] = linhas(
    await ex.execute(sql`
      select coalesce(sum(valor_centavos), 0)::bigint as soma from compra_envio
       where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and dia = ${dia}::date and situacao in ('mandando', 'mandado', 'nao_sei')`),
  );
  return Number(r?.soma ?? 0);
}

// ─── Quem recebe ─────────────────────────────────────────────────────────────

export type QuemRecebe = {
  id: string;
  nome: string;
  contato: string | null;
  email: string | null;
  telefone: string | null;
  aceiteEm: string | null;
  aceiteChave: string | null;
  /** Quantas vezes ele já entregou alguma coisa a esta empresa. Zero: fornecedor novo. */
  vendeu: number;
  antes: ContatoDeAntes | null;
};

/** O cadastro de agora, o histórico com a empresa e o contato do último envio. O fornecedor excluído não vem. */
export async function lerQuemRecebe(ex: Executor, tenantId: string, fornecedores: readonly string[]): Promise<Map<string, QuemRecebe>> {
  if (!fornecedores.length) return new Map();
  const lidos = linhas(
    await ex.execute(sql`
      select f.id::text as id, f.nome, f.contato, f.email, f.telefone, to_char(c.aceite_em, 'YYYY-MM-DD') as aceite_em, c.aceite_chave,
             greatest(
               (select count(*) from recebimento x where x.tenant_id = f.tenant_id and x.fornecedor_id = f.id and x.status = 'conferido' and x.deleted_at is null),
               (select count(*) from compra_lista l where l.tenant_id = f.tenant_id and l.fornecedor_id = f.id and l.status = 'recebida' and l.deleted_at is null)
             )::int as vendeu,
             u.id is not null as ja_mandou, u.email as antes_email, u.telefone as antes_telefone
        from fornecedor f
        left join compra_fornecedor c on c.fornecedor_id = f.id and c.tenant_id = f.tenant_id
        left join lateral (
          select e.id, e.email, e.telefone from compra_envio e
           where e.fornecedor_id = f.id and e.tenant_id = f.tenant_id and e.situacao <> 'nao_saiu'
           order by e.reservado_em desc, e.id limit 1
        ) u on true
       where f.tenant_id = ${tenantId}::uuid and f.id = any(${listaPg(fornecedores)}::uuid[]) and f.deleted_at is null`),
  );
  return new Map(
    lidos.map((f): [string, QuemRecebe] => [
      f.id,
      {
        id: f.id, nome: String(f.nome ?? ''), contato: f.contato ?? null, email: f.email ?? null, telefone: f.telefone ?? null,
        aceiteEm: f.aceite_em ?? null, aceiteChave: f.aceite_chave ?? null, vendeu: Number(f.vendeu ?? 0),
        antes: f.ja_mandou ? { email: f.antes_email ?? null, telefone: f.antes_telefone ?? null } : null,
      },
    ]),
  );
}

// ─── Gravar ──────────────────────────────────────────────────────────────────

export type Reserva = {
  rascunhoId: string;
  fornecedor: Pick<QuemRecebe, 'id' | 'contato' | 'email' | 'telefone'>;
  versao: number;
  canal: Canal;
  para: string;
  paraChave: string | null;
  assunto: string;
  texto: string;
  valorCentavos: number | null;
};

/** A linha nasce antes do envio, na transação que conferiu o teto. O id dela é a chave que o provedor do e-mail recebe. */
export async function reservar(tx: Executor, tenantId: string, lojaId: string, tentativa: string, dia: string, r: Reserva, agora: Date, quem: Quem): Promise<string> {
  const id = randomUUID();
  await tx.execute(sql`
    insert into compra_envio (id, tenant_id, unidade_id, rascunho_id, fornecedor_id, tentativa, versao, canal, para, para_chave, email, telefone, contato, assunto,
                              texto, valor_centavos, dia, situacao, reservado_em, quem_id, quem_nome)
    values (${id}::uuid, ${tenantId}::uuid, ${lojaId}::uuid, ${r.rascunhoId}::uuid, ${r.fornecedor.id}::uuid, ${tentativa}::uuid, ${r.versao}::int, ${r.canal},
            ${r.para}, ${r.paraChave}, ${r.fornecedor.email}, ${r.fornecedor.telefone}, ${r.fornecedor.contato}, ${r.assunto}, ${r.texto},
            ${r.valorCentavos}::bigint, ${dia}::date, 'mandando', ${agora.toISOString()}::timestamptz, ${quem.id}::uuid, ${quem.nome}::text)`);
  return id;
}

export type Desfecho =
  | { situacao: 'mandado'; provedorId: string | null; responderAte: Date }
  | { situacao: 'nao_saiu' | 'nao_sei'; motivo: string };

/** No que deu. Só anda quem ainda está `de` (uma destas situações): o desfecho que chegou por outro caminho não é desfeito. */
export async function terminar(ex: Executor, tenantId: string, id: string, d: Desfecho, de: readonly SituacaoGravada[], agora: Date): Promise<boolean> {
  const mandado = d.situacao === 'mandado' ? d : null;
  const [r] = linhas(
    await ex.execute(sql`
      update compra_envio
         set situacao = ${d.situacao}, motivo = ${d.situacao === 'mandado' ? null : d.motivo}::text, terminou_em = ${agora.toISOString()}::timestamptz,
             provedor_id = coalesce(${mandado?.provedorId ?? null}::text, provedor_id), responder_ate = ${mandado?.responderAte.toISOString() ?? null}::timestamptz
       where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and situacao = any(${`{${de.join(',')}}`}::text[])
      returning id`),
  );
  return !!r;
}

/** A mensagem foi e o pedido está em Estoque › Pedidos como enviado: a rotina não tem mais o que completar. Depois da marca, no mesmo relógio. */
export async function concluir(ex: Executor, tenantId: string, id: string): Promise<void> {
  await ex.execute(sql`
    update compra_envio set fechou_em = ${new Date().toISOString()}::timestamptz where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and fechou_em is null`);
}

/** Até onde a conversa de um envio cresce: passou disso, ela continua em Delivery › WhatsApp. */
export const MAXIMO_DE_RESPOSTAS = 30;
/** A resposta que a pessoa colou ou marcou. Sem texto: ela só disse que ele respondeu. O mesmo texto da mesma pessoa não entra duas vezes. */
export async function anotarResposta(tx: Executor, tenantId: string, id: string, r: Resposta | null, agora: Date): Promise<void> {
  const cabe = r
    ? sql`jsonb_array_length(respostas) < ${MAXIMO_DE_RESPOSTAS}::int and not respostas @> ${JSON.stringify([{ texto: r.texto, quem: r.quem }])}::jsonb`
    : null;
  await tx.execute(sql`
    update compra_envio
       set respondido_em = coalesce(respondido_em, ${agora.toISOString()}::timestamptz)
           ${cabe ? sql`, respostas = case when ${cabe} then respostas || ${JSON.stringify([r])}::jsonb else respostas end` : sql``}
     where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
}
