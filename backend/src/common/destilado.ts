import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { FUSO_OPERACAO, dataNoFusoDaLoja } from './data';
import type { ProvaDoDestiladoDto } from './dto/prova-do-destilado.dto';
import { ehFotoDaEmpresa } from './foto-da-empresa';
import { lerChaveDaNfe } from './nota-por-foto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DESTILADO SÓ ENTRA COM A NOTA (CF-12 de "Compras e fornecedores"; mig 635). Cachaça, gin, vodca, uísque, rum e licor entram no estoque com
// a chave de 44 números da nota, a foto do lacre, a do rótulo, o lote e as duas pessoas que abriram a caixa. A nota diz de onde a bebida veio.
// Não diz que ela é boa, e nenhum texto daqui diz.
//
// Vale só para o produto que alguém marcou em Estoque › Produtos (`item_estoque.destilado = 'sim'`). Sem a marca, cada função faz uma leitura e
// volta: tudo entra como sempre. O servidor da loja roda o mesmo código sem internet, porque o dígito da chave se confere sozinho.
//
// TODA porta por onde o saldo sobe chama este arquivo, com o produto já travado e ANTES da primeira gravação (V86):
//  • o recebimento do pedido e a nota avulsa, também a que o Mister lança: `provasDaEntrada`, e `gravarProvas` na mesma transação. O que voltou ao
//    vendedor não pede nada: no pedido, é o item sem marcar; na nota avulsa, `devolverAoVendedor`;
//  • o lançamento à mão e a produção: `recusarSemNota`;
//  • o que acerta o saldo sem mercadoria chegando (o ajuste, a contagem e a correção): `quantoPodeSubir` e `exigirQueCaiba`.
// A planilha só cria produto novo, que nasce sem a marca; a venda cancelada devolve o que já tinha entrado. `destilado.spec.ts` lê o código e
// reprova a porta nova que não estiver na lista dela.

type Executor = { execute: (q: any) => Promise<any> };
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const lista = (ids: readonly string[]): SQL => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
const EPS = 1e-6;
const numero = (n: number): string => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const aspas = (nomes: readonly string[]): string => [...new Set(nomes)].map((n) => `"${n}"`).join(', ');

export interface Destilado {
  id: string;
  nome: string;
  unidade: string;
}

/** Os que alguém marcou, entre estes produtos. */
export async function destiladosEntre(ex: Executor, tenantId: string, itemIds: readonly (string | null | undefined)[]): Promise<Map<string, Destilado>> {
  const ids = [...new Set(itemIds.filter((x): x is string => !!x))].sort();
  if (!ids.length) return new Map();
  const r = linhas(
    await ex.execute(sql`
      select id::text as id, coalesce(nullif(btrim(nome_comercial), ''), nome) as nome, coalesce(unidade_medida, '') as unidade
        from item_estoque
       where tenant_id = ${tenantId} and destilado = 'sim' and id in (${lista(ids)})`),
  );
  return new Map(r.map((x) => [String(x.id), { id: String(x.id), nome: String(x.nome), unidade: String(x.unidade) }]));
}

const semNota = (motivo: 'sem_chave' | 'sem_prova' | 'acima_do_que_saiu', message: string, details: Record<string, unknown>) =>
  new ConflictException({ statusCode: 409, code: 'DESTILADO_SEM_NOTA', message, details: { motivo, ...details } });

// ─── O recebimento: a entrada com a prova ────────────────────────────────────

/** De onde a mercadoria entrou: a lista do pedido ou a nota avulsa. */
export interface DocumentoDaEntrada {
  origem: 'compra' | 'recebimento';
  id: string;
}
export interface LinhaQueEntra {
  linhaId: string;
  itemId: string;
  prova?: ProvaDoDestiladoDto | null;
}
/** A prova conferida, pronta para gravar. */
export interface Prova {
  chave: string;
  lote: string;
  fotoLacre: string;
  fotoRotulo: string;
  pessoas: readonly [string, string];
}

const CHAVE_ERRADA = {
  tamanho: 'a chave da nota tem 44 números. Se o CNPJ de quem vendeu tem letras, elas entram também. Confira se faltou ou sobrou algum.',
  digito: 'a chave da nota não confere. Leia de novo os 44 números embaixo do código de barras.',
  modelo: 'esta chave não é de uma nota de compra. Use a da nota que veio com a bebida.',
} as const;

const FALTA = {
  lacre: 'a foto do lacre',
  rotulo: 'a foto do rótulo com o lote',
  lote: 'o número do lote',
  pessoas: 'as duas pessoas que abriram a caixa',
} as const;
export type FaltaNaProva = keyof typeof FALTA;

const juntar = (partes: readonly string[]): string => (partes.length < 2 ? partes.join('') : `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`);

/** O que ainda falta mostrar, na ordem em que a tela pede. A mesma foto não serve para o lacre e para o rótulo. */
export function faltaNaProva(p: ProvaDoDestiladoDto): FaltaNaProva[] {
  const pessoas = new Set((p.pessoas ?? []).filter(Boolean));
  return [
    ...(p.fotoLacre ? [] : (['lacre'] as const)),
    ...(p.fotoRotulo && p.fotoRotulo !== p.fotoLacre ? [] : (['rotulo'] as const)),
    ...(p.lote?.trim() ? [] : (['lote'] as const)),
    ...(pessoas.size === 2 ? [] : (['pessoas'] as const)),
  ];
}

/**
 * Confere a entrada de um documento inteiro e devolve a prova de cada linha de destilado. Sem produto marcado, volta vazio. `entram`: só as linhas
 * que vão somar no estoque; a que não veio não pede nada.
 */
export async function provasDaEntrada(
  tx: Executor, tenantId: string, doc: DocumentoDaEntrada, entram: readonly LinhaQueEntra[],
): Promise<Map<string, Prova>> {
  const provas = new Map<string, Prova>();
  const destilados = await destiladosEntre(tx, tenantId, entram.map((l) => l.itemId));
  if (!destilados.size) return provas;
  const delas = entram.filter((l) => destilados.has(l.itemId));
  const nomeDe = (l: LinhaQueEntra) => (destilados.get(l.itemId) as Destilado).nome;

  const semChave = delas.filter((l) => !/\d/.test(l.prova?.chave ?? ''));
  if (semChave.length)
    throw semNota(
      'sem_chave',
      `Destilado sem a chave de 44 números da nota não entra no estoque: ${aspas(semChave.map(nomeDe))}. Digite a chave que fica embaixo do código de barras. ` +
        `Se a nota não veio, ${doc.origem === 'compra' ? 'deixe este item sem marcar' : 'toque em "Devolver" neste item'} e receba o resto.`,
      { itemIds: [...new Set(semChave.map((l) => l.itemId))], linhas: semChave.map((l) => l.linhaId) },
    );

  for (const l of delas) {
    const p = l.prova as ProvaDoDestiladoDto;
    const daLinha = { linhaId: l.linhaId, itemId: l.itemId };
    const chave = lerChaveDaNfe(p.chave, ['55', '65']);
    if (!chave.ok)
      throw new BadRequestException({ statusCode: 400, code: 'CHAVE_NAO_CONFERE', message: `"${nomeDe(l)}": ${CHAVE_ERRADA[chave.motivo]}`, details: { ...daLinha, motivo: chave.motivo } });
    const falta = faltaNaProva(p);
    if (falta.length)
      throw new ConflictException({
        statusCode: 409,
        code: 'DESTILADO_FALTA_PROVA',
        message: `"${nomeDe(l)}": falta ${juntar(falta.map((f) => FALTA[f]))}.`,
        details: { ...daLinha, falta },
      });
    const fora = [p.fotoLacre, p.fotoRotulo].some((f) => !ehFotoDaEmpresa(f, tenantId));
    if (fora)
      throw new BadRequestException({ statusCode: 400, code: 'FOTO_INVALIDA', message: `"${nomeDe(l)}": a foto não veio pelo Regem. Tire de novo.`, details: daLinha });
    provas.set(l.linhaId, {
      chave: chave.chave,
      lote: (p.lote as string).trim(),
      fotoLacre: p.fotoLacre as string,
      fotoRotulo: p.fotoRotulo as string,
      pessoas: p.pessoas as [string, string],
    });
  }
  await conferirAsPessoas(tx, tenantId, [...provas.values()]);
  await recusarNotaJaUsada(tx, tenantId, doc, delas, provas, destilados);
  return provas;
}

async function conferirAsPessoas(tx: Executor, tenantId: string, provas: readonly Prova[]): Promise<void> {
  const ids = [...new Set(provas.flatMap((p) => p.pessoas))];
  const r = linhas(
    await tx.execute(sql`
      select count(*)::int as n from colaborador
       where tenant_id = ${tenantId} and deleted_at is null and status = 'ativo' and id in (${lista(ids)})`),
  );
  if (Number(r[0]?.n) !== ids.length)
    throw new BadRequestException({ statusCode: 400, code: 'PESSOA_INVALIDA', message: 'Escolha de novo as duas pessoas que abriram a caixa: uma delas não está mais na equipe.' });
}

/** A mesma nota já deu entrada no mesmo produto, por outro recebimento. Com o produto travado, a segunda ao mesmo tempo espera a primeira. */
async function recusarNotaJaUsada(
  tx: Executor, tenantId: string, doc: DocumentoDaEntrada, delas: readonly LinhaQueEntra[], provas: ReadonlyMap<string, Prova>, destilados: ReadonlyMap<string, Destilado>,
): Promise<void> {
  const pares = delas.map((l) => sql`(${l.itemId}::uuid, ${(provas.get(l.linhaId) as Prova).chave}::text)`);
  const [ja] = linhas(
    await tx.execute(sql`
      select d.item_id::text as item, d.conferida_em::text as em, d.origem, d.origem_id::text as documento,
             (select c.nome from colaborador c where c.id = d.conferida_por and c.tenant_id = d.tenant_id) as quem,
             (select sum(case m.tipo when 'saida' then -m.quantidade else m.quantidade end)::float8 from movimento_estoque m
               where m.tenant_id = d.tenant_id and (m.id = d.movimento_id or m.corrige_id = d.movimento_id)) as quanto
        from destilado_entrada d
       where d.tenant_id = ${tenantId} and d.desfeita_em is null and (d.item_id, d.chave) in (${sql.join(pares, sql`, `)})
         and not (d.origem = ${doc.origem} and d.origem_id = ${doc.id}::uuid)
       order by d.conferida_em, d.id limit 1`),
  );
  if (!ja) return;
  const d = destilados.get(String(ja.item)) as Destilado;
  const dia = dataNoFusoDaLoja(new Date(String(ja.em)), FUSO_OPERACAO);
  throw new ConflictException({
    statusCode: 409,
    code: 'NOTA_JA_USADA',
    message:
      `Esta nota já deu entrada em ${numero(Number(ja.quanto ?? 0))} ${d.unidade} de "${d.nome}", em ${dia.slice(8, 10)}/${dia.slice(5, 7)}${ja.quem ? `, por ${String(ja.quem).split(' ')[0]}` : ''}. ` +
      'Se chegou o resto da mesma nota, corrija a quantidade daquela entrada em "Movimentações do produto".',
    details: { itemId: String(ja.item), origem: String(ja.origem), documentoId: String(ja.documento) },
  });
}

/** Uma linha da nota avulsa que a loja não aceitou, com o que a pessoa já tinha dito dela. */
export interface LinhaQueVolta {
  linhaId: string;
  itemId: string;
  quantidade: number;
  /** A chave que a pessoa digitou antes de devolver, se digitou. */
  chave?: string;
}
/**
 * A bebida que a loja não aceitou volta ao vendedor (sem a nota, com o lacre torto): a linha fica com zero, guarda quanto voltou, e as outras da nota
 * não esperam por ela. Só destilado volta por aqui. Havendo uma nota (`numeroDaNota` ou a chave), ela cobrou a bebida, e a linha fica como a de todo
 * item que não entrou: a diferença nasce dela. Sem nota nenhuma, não há o que cobrar de ninguém.
 */
export async function devolverAoVendedor(
  tx: Executor, tenantId: string, notaId: string, numeroDaNota: string | null | undefined, voltam: readonly LinhaQueVolta[],
): Promise<void> {
  if (!voltam.length) return;
  const destilados = await destiladosEntre(tx, tenantId, voltam.map((l) => l.itemId));
  if (voltam.some((l) => !destilados.has(l.itemId)))
    throw new BadRequestException({
      statusCode: 400, code: 'LINHA_INVALIDA', message: 'Só o produto marcado como destilado volta ao vendedor por aqui. Feche e abra a nota de novo.',
    });
  await tx.execute(sql`
    update recebimento_item ri
       set qtd_esperada = case when v.cobrou then greatest(ri.qtd_esperada, ri.qtd_recebida) else 0 end, qtd_recebida = 0,
           divergencia = case when v.cobrou then 'nao_veio' else 'ok' end, obs = concat_ws(' · ', nullif(btrim(ri.obs), ''), v.recado)
      from (values ${sql.join(
        voltam.map((l) => {
          const cobrou = !!numeroDaNota?.trim() || lerChaveDaNfe(l.chave, ['55', '65']).ok;
          return sql`(${l.linhaId}::uuid, ${cobrou}::boolean, ${`Voltou ao vendedor, sem entrar no estoque: ${numero(l.quantidade)} ${(destilados.get(l.itemId) as Destilado).unidade}.`}::text)`;
        }),
        sql`, `,
      )}) as v(id, cobrou, recado)
     where ri.id = v.id and ri.tenant_id = ${tenantId} and ri.recebimento_id = ${notaId}::uuid`);
}

export interface ProvaParaGravar extends LinhaQueEntra {
  /** A entrada no razão: a primeira linha da cadeia, também quando o recebimento foi desfeito e feito de novo. */
  movimentoId: string;
}
/** Guarda a prova de cada linha, na transação que deu a entrada. */
export async function gravarProvas(
  tx: Executor, tenantId: string, doc: DocumentoDaEntrada & { unidadeId: string | null }, autorId: string | null, provas: ReadonlyMap<string, Prova>, entraram: readonly ProvaParaGravar[],
): Promise<void> {
  const delas = entraram.filter((l) => provas.has(l.linhaId));
  if (!delas.length) return;
  await tx.execute(sql`
    insert into destilado_entrada (id, tenant_id, unidade_id, item_id, movimento_id, origem, origem_id, linha_id, chave, lote, foto_lacre_ref, foto_rotulo_ref,
                                   pessoa1_id, pessoa2_id, conferida_por)
    values ${sql.join(
      delas.map((l) => {
        const p = provas.get(l.linhaId) as Prova;
        return sql`(${randomUUID()}::uuid, ${tenantId}::uuid, ${doc.unidadeId}::uuid, ${l.itemId}::uuid, ${l.movimentoId}::uuid, ${doc.origem}, ${doc.id}::uuid,
                    ${l.linhaId}::uuid, ${p.chave}, ${p.lote}, ${p.fotoLacre}, ${p.fotoRotulo}, ${p.pessoas[0]}::uuid, ${p.pessoas[1]}::uuid, ${autorId}::uuid)`;
      }),
      sql`, `,
    )}`);
}

/** A entrada foi desfeita: a prova fica no histórico, e a mesma nota pode entrar de novo. */
export async function desfazerProvas(tx: Executor, tenantId: string, movimentoIds: readonly string[]): Promise<void> {
  if (!movimentoIds.length) return;
  await tx.execute(sql`
    update destilado_entrada set desfeita_em = clock_timestamp()
     where tenant_id = ${tenantId} and desfeita_em is null and movimento_id in (${lista(movimentoIds)})`);
}

/** Aumentar a quantidade de uma entrada: só na que tem a nota guardada. */
export async function exigirProvaDaEntrada(tx: Executor, tenantId: string, itemId: string, movimentoId: string): Promise<void> {
  const d = (await destiladosEntre(tx, tenantId, [itemId])).get(itemId);
  if (!d) return;
  const [viva] = linhas(
    await tx.execute(sql`select 1 as sim from destilado_entrada where tenant_id = ${tenantId} and movimento_id = ${movimentoId}::uuid and desfeita_em is null limit 1`),
  );
  if (viva) return;
  throw semNota(
    'sem_prova',
    `Esta entrada de "${d.nome}" não tem a chave da nota guardada, e destilado só entra no estoque com ela: a quantidade não sobe por aqui. ` +
      'Desfaça a entrada e receba de novo, com a chave.',
    { itemIds: [itemId] },
  );
}

// ─── As portas que não têm nota ──────────────────────────────────────────────

/** O lançamento à mão e a produção: mercadoria entrando sem documento nenhum. */
export async function recusarSemNota(tx: Executor, tenantId: string, itemId: string | null | undefined, porta: 'lancamento' | 'producao'): Promise<void> {
  const d = (await destiladosEntre(tx, tenantId, [itemId])).values().next().value;
  if (!d) return;
  throw semNota(
    'sem_chave',
    porta === 'producao'
      ? `"${d.nome}" está marcado como destilado, e destilado só entra no estoque com a chave da nota, em Estoque › Recebimento. Nada foi gravado. ` +
          'Se a casa faz este produto, tire a marca em Estoque › Produtos.'
      : `"${d.nome}" é destilado e só entra no estoque com a chave da nota. Nada foi gravado: dê entrada em Estoque › Recebimento.`,
    { itemIds: [d.id] },
  );
}

/** Por que a leitura da contagem ficou sem ajustar o estoque (`contagem_item.recontar_motivo`). */
export const CONTOU_MAIS_DO_QUE_A_NOTA = 'destilado_sem_nota' as const;

export interface Acerto {
  itemId: string;
  /** O instante da leitura: a saída de depois não explica o que se contou antes. Sem ele, vale tudo até agora. */
  ate?: Date | string | null;
}
/**
 * Quanto o saldo de cada destilado pode subir sem mercadoria chegando: o que saiu desde a última contagem, porque uma saída pode ter sido lançada
 * a mais, e o que ela mesma tirou, porque pode ter faltado contar uma garrafa. `cabe` nulo: ninguém contou desde que o produto foi marcado, e essa
 * contagem diz o que já estava na casa. Quem não é destilado não aparece no mapa. `sem`: o lançamento que está sendo corrigido (e a linha da
 * contagem dele), que não conta como a última contagem.
 */
export async function quantoPodeSubir(
  ex: Executor, tenantId: string, loja: string | null, acertos: readonly Acerto[], sem: readonly (string | null | undefined)[] = [],
): Promise<Map<string, Destilado & { cabe: number | null }>> {
  const destilados = await destiladosEntre(ex, tenantId, acertos.map((a) => a.itemId));
  const delas = acertos.filter((a) => destilados.has(a.itemId));
  if (!delas.length) return new Map();
  const fora = sem.filter((x): x is string => !!x);
  const naLoja = loja
    ? sql`and m.unidade_id = ${loja}::uuid`
    : sql`and (m.unidade_id is null or m.unidade_id in (select u.id from unidade u where u.tenant_id = ${tenantId} and u.deleted_at is null))`;
  const ate = (a: Acerto) => (a.ate == null ? null : a.ate instanceof Date ? a.ate.toISOString() : a.ate);
  const r = linhas(
    await ex.execute(sql`
      with acerto as (
        select i.id as item_id, coalesce(i.destilado_em, '-infinity'::timestamptz) as desde, v.ate
          from (values ${sql.join(delas.map((a) => sql`(${a.itemId}::uuid, ${ate(a)}::timestamptz)`), sql`, `)}) as v(item_id, ate)
          join item_estoque i on i.id = v.item_id and i.tenant_id = ${tenantId}
      ), contagem as (
        select a.item_id, a.ate, (
          select max(x.em) from (
            select m.created_at as em from movimento_estoque m
             where m.tenant_id = ${tenantId} and m.item_id = a.item_id and m.tipo = 'ajuste' and m.corrige_id is null ${naLoja}
               and m.created_at > a.desde and (a.ate is null or m.created_at <= a.ate) ${fora.length ? sql`and m.id not in (${lista(fora)})` : sql``}
            union all
            -- A que bateu não deixa ajuste: o contado era o saldo.
            select ci.contado_em from contagem_item ci
              join contagem_execucao ce on ce.id = ci.execucao_id and ce.tenant_id = ci.tenant_id
              join contagem_lista cl on cl.id = ce.lista_id and cl.tenant_id = ci.tenant_id
             where ci.tenant_id = ${tenantId} and ci.item_id = a.item_id and ci.contado = ci.saldo_esperado and ci.recontar_motivo is null
               ${loja ? sql`and (cl.unidade_id = ${loja}::uuid or cl.unidade_id is null)` : sql``}
               and ci.contado_em > a.desde and (a.ate is null or ci.contado_em <= a.ate) ${fora.length ? sql`and ci.id not in (${lista(fora)})` : sql``}
          ) x
        ) as em
          from acerto a
      )
      select c.item_id::text as item, c.em is not null as contou, (
        -- Cada saída pelo que sobrou dela: a corrigida, pelo certo; a venda cancelada, sem o que voltou. Da última contagem, o que ela tirou.
        select coalesce(sum(greatest(s.q, 0)), 0)::float8 from (
          select sum(case m.tipo when 'saida' then m.quantidade else -m.quantidade end) as q
            from movimento_estoque m
            left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
           where m.tenant_id = ${tenantId} and m.item_id = c.item_id ${naLoja} and (m.tipo in ('saida', 'ajuste') or m.ref_tipo = 'estorno')
             and coalesce(r.created_at, m.created_at) >= c.em and (m.tipo = 'ajuste' or coalesce(r.created_at, m.created_at) > c.em)
             and (c.ate is null or coalesce(r.created_at, m.created_at) <= c.ate)
             ${fora.length ? sql`and coalesce(m.corrige_id, m.id) not in (${lista(fora)})` : sql``}
           group by coalesce(m.corrige_id, case when m.ref_tipo in ('venda', 'estorno') then m.ref_id end, m.id)
          having bool_or(m.tipo in ('saida', 'ajuste'))
        ) s
      ) as saiu
        from contagem c`),
  );
  return new Map(r.map((x) => [String(x.item), { ...(destilados.get(String(x.item)) as Destilado), cabe: x.contou === true ? Number(x.saiu) : null }]));
}

/** `sobe`: quanto o saldo aumentaria. A recusa diz quanto cabe e por onde a mercadoria entra. */
export async function exigirQueCaiba(
  tx: Executor, tenantId: string, loja: string | null, o: Acerto & { sobe: number; sem?: readonly (string | null | undefined)[] },
): Promise<void> {
  if (!(o.sobe > EPS)) return;
  const d = (await quantoPodeSubir(tx, tenantId, loja, [o], o.sem)).get(o.itemId);
  if (!d || cabeNoQueSaiu(d.cabe, o.sobe)) return;
  throw semNota('acima_do_que_saiu', textoDoAcerto(d, o.sobe), { itemIds: [o.itemId], cabe: d.cabe });
}
export const cabeNoQueSaiu = (cabe: number | null, sobe: number): boolean => cabe === null || sobe <= cabe + EPS;

const textoDoAcerto = (d: Destilado & { cabe: number | null }, sobe: number): string =>
  `"${d.nome}" é destilado, e o saldo dele só sobe até o que saiu desde a última contagem: ${d.cabe ? `${numero(d.cabe)} ${d.unidade}` : 'nada saiu'}. ` +
  `Este acerto subiria ${numero(sobe)} ${d.unidade}. Se chegaram garrafas, dê entrada com a chave da nota em Estoque › Recebimento.`;
