import { sql, type SQL } from 'drizzle-orm';
import { cadeiasDoDocumento, estadoDaCadeia } from '../../../common/cadeia-da-correcao';
import { lerDivergencia } from '../../../common/divergencia';
import { centavosDaLinha } from '../../../common/total-da-venda';
import { notasSefazDisponivel } from '../../notas-compra/notas-compra.regras';
import { somarDias } from '../../perfil-cliente/calendario-regra';
import { agoraNaLoja, instanteNaLoja, linhas, listaPg, sqlInstante, type Agora, type Executor, type Loja } from '../compras-prontas.comum';
import { exato } from './diferenca';
import { TEM_O_QUE_COBRAR, type LinhaRecebida, type Origem } from './diferencas.plano';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE FOI RECEBIDO, pelas duas portas: o pedido (Estoque › Pedidos) e a nota avulsa (Estoque › Recebimento). Só leitura, e sempre com o
// lançamento de AGORA: a entrada corrigida em Movimentações vale pela correção, e a desfeita não vale.

type Onde = Pick<Loja, 'id' | 'sozinha' | 'fuso'>;
/** Na empresa de uma loja só, o que ficou sem loja é dela. */
const daLoja = (tabela: SQL, loja: Pick<Loja, 'id' | 'sozinha'>): SQL =>
  loja.sozinha ? sql`(${tabela}.unidade_id = ${loja.id}::uuid or ${tabela}.unidade_id is null)` : sql`${tabela}.unidade_id = ${loja.id}::uuid`;

/** Quantos dias para trás uma diferença ainda nasce: depois disso, ninguém cobra mais. */
export const DIAS_PARA_NASCER = 45;
const numero = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
/** Zero no lugar do preço é "ninguém disse": a nota não cobra zero. */
const preco = (v: unknown): number | null => (Number(v) > 0 ? Number(v) : null);

/**
 * As linhas recebidas com problema desde `desde`, e também estas (`so`), em qualquer motivo e de qualquer data: são as das diferenças que já
 * existem, e a tela precisa saber no que elas deram. `desde` nulo: só estas.
 */
export async function lerLinhasRecebidas(ex: Executor, tenantId: string, loja: Onde, o: { desde: string | null; so: readonly string[] }): Promise<LinhaRecebida[]> {
  const desde = o.desde === null ? null : instanteNaLoja(o.desde, '00:00', loja.fuso).toISOString();
  const motivos = `{${TEM_O_QUE_COBRAR.join(',')}}`;
  const recente = (em: SQL, motivo: SQL): SQL => (desde === null ? sql`false` : sql`(${em} >= ${desde}::timestamptz and ${motivo} = any(${motivos}::text[]))`);
  const so = listaPg(o.so);
  const lidas = linhas(
    await ex.execute(sql`
      select 'compra' as origem, ci.id::text as linha, l.id::text as documento, ci.item_id::text as item, coalesce(ci.fornecedor_id, l.fornecedor_id)::text as fornecedor,
             ${sqlInstante(sql`l.recebida_em`)} as conferida_em, null as dia, nullif(btrim(l.nota_ref), '') as nota_ref, ci.divergencia as motivo,
             ci.quantidade::float8 as pedido, null::float8 as nota, ci.qtd_recebida::float8 as recebida, ci.custo_unitario::float8 as custo,
             to_char(ci.validade, 'YYYY-MM-DD') as validade, ci.foto_ref
        from compra_lista l join compra_item ci on ci.lista_id = l.id and ci.tenant_id = l.tenant_id
       where l.tenant_id = ${tenantId}::uuid and l.deleted_at is null and l.status = 'recebida' and l.recebida_em is not null and ${daLoja(sql`l`, loja)}
         and (${recente(sql`l.recebida_em`, sql`ci.divergencia`)} or ci.id = any(${so}::uuid[]))
      union all
      select 'recebimento', ri.id::text, r.id::text, ri.item_id::text, r.fornecedor_id::text, ${sqlInstante(sql`r.conferido_em`)}, to_char(r.data, 'YYYY-MM-DD'),
             nullif(btrim(r.nota_ref), ''), ri.divergencia, null, ri.qtd_esperada::float8, ri.qtd_recebida::float8, ri.custo_unitario::float8,
             to_char(ri.validade, 'YYYY-MM-DD'), ri.foto_ref
        from recebimento r join recebimento_item ri on ri.recebimento_id = r.id and ri.tenant_id = r.tenant_id
       where r.tenant_id = ${tenantId}::uuid and r.deleted_at is null and r.status = 'conferido' and r.conferido_em is not null and ${daLoja(sql`r`, loja)}
         and (${recente(sql`r.conferido_em`, sql`ri.divergencia`)} or ri.id = any(${so}::uuid[]))`),
  );
  const ids = (origem: Origem): string[] => lidas.filter((l) => l.origem === origem).map((l) => l.linha);
  const cadeias = new Map([
    ...(await cadeiasDoDocumento(ex, tenantId, 'compra_item', ids('compra'))),
    ...(await cadeiasDoDocumento(ex, tenantId, 'recebimento_item', ids('recebimento'))),
  ]);
  // A cobrança antiga pode ser de um recebimento de antes de `desde`: a nota dela se procura a partir dele.
  const primeira = lidas.map((l) => String(l.conferida_em)).sort()[0];
  const daSefaz = primeira ? await lerOQueASefazCobrou(ex, tenantId, ids('compra'), primeira) : new Map<string, number>();

  return lidas.map((l): LinhaRecebida => {
    const cadeia = cadeias.get(l.linha);
    const viva = cadeia ? estadoDaCadeia(cadeia.raiz.id, cadeia.linhas).viva : null;
    const nota = l.origem === 'compra' ? (daSefaz.get(l.linha) ?? null) : Number(l.nota) > 0 ? Number(l.nota) : null;
    return {
      linhaId: l.linha,
      origem: l.origem,
      documentoId: l.documento,
      itemId: l.item,
      fornecedorId: l.fornecedor ?? null,
      dia: l.dia ?? agoraNaLoja(loja.fuso, new Date(l.conferida_em)).dia,
      conferidaEm: l.conferida_em,
      notaRef: l.nota_ref ?? null,
      motivo: lerDivergencia(l.motivo),
      pedido: numero(l.pedido),
      nota,
      notaDe: nota === null ? null : l.origem === 'compra' ? 'sefaz' : 'recebimento',
      // Sem nenhum lançamento, só o que não veio: o pedido marcado como recebido sem mexer no estoque não diz quanto chegou.
      chegou: cadeia ? (viva ? exato(viva.quantidade) : null) : Number(l.recebida) === 0 && l.recebida !== null ? 0 : null,
      custo: preco(viva?.custo) ?? preco(l.custo),
      validade: l.validade ?? null,
      fotoRef: l.foto_ref ?? null,
    };
  });
}

/**
 * Quanto vale, em centavos, o que chegou deste fornecedor neste documento, com as correções de agora: é por isso que a conta a pagar dele nasce, e
 * é o que a loja deve. O que está sem preço não soma.
 */
export async function lerQuantoChegou(
  ex: Executor, tenantId: string, loja: Onde, d: { origem: Origem; documentoId: string; fornecedorId: string },
): Promise<number> {
  const delas = linhas(
    await ex.execute(
      d.origem === 'compra'
        ? sql`select ci.id::text as id from compra_item ci join compra_lista l on l.id = ci.lista_id and l.tenant_id = ci.tenant_id
               where ci.tenant_id = ${tenantId}::uuid and l.id = ${d.documentoId}::uuid and coalesce(ci.fornecedor_id, l.fornecedor_id) = ${d.fornecedorId}::uuid`
        : sql`select ri.id::text as id from recebimento_item ri where ri.tenant_id = ${tenantId}::uuid and ri.recebimento_id = ${d.documentoId}::uuid`,
    ),
  ).map((l) => String(l.id));
  if (!delas.length) return 0;
  const recebidas = await lerLinhasRecebidas(ex, tenantId, loja, { desde: null, so: delas });
  return recebidas.reduce((s, l) => s + (l.origem === d.origem && l.chegou && l.custo ? centavosDaLinha(l.custo, l.chegou) : 0), 0);
}

/** Quanto a nota confirmada na SEFAZ cobrou de cada linha do pedido (`nota_compra.cobrado`, mig 612), na unidade do estoque. Desligada a busca, nada. */
async function lerOQueASefazCobrou(ex: Executor, tenantId: string, linhasDoPedido: readonly string[], desde: string): Promise<Map<string, number>> {
  if (!linhasDoPedido.length || !notasSefazDisponivel()) return new Map();
  // A nota pode ter sido confirmada antes de a mercadoria chegar: dois meses de folga, pelo índice `ix_nota_compra_cobrado`.
  const lidas = linhas(
    await ex.execute(sql`
      select c.linha, sum(c.q)::float8 as q
        from nota_compra n
        cross join lateral jsonb_to_recordset(case when jsonb_typeof(n.cobrado) = 'array' then n.cobrado else '[]'::jsonb end) as c(linha text, q float8)
       where n.tenant_id = ${tenantId}::uuid and n.resposta = 'confirmacao' and n.cobrado is not null and n.updated_at >= ${desde}::timestamptz - interval '60 days'
         and n.cancelada_em is null and coalesce(n.situacao_sefaz, '1') = '1' and c.linha = any(${listaPg(linhasDoPedido)}::text[]) and c.q > 0
       group by c.linha`),
  );
  return new Map(lidas.map((l) => [String(l.linha), exato(Number(l.q))]));
}

/** Quem conferiu cada documento. O pedido não guarda quem recebeu: quem diz é a auditoria do recebimento, na mesma hora. */
export async function lerQuemConferiu(ex: Executor, tenantId: string, docs: readonly Pick<LinhaRecebida, 'origem' | 'documentoId' | 'conferidaEm'>[]): Promise<Map<string, string>> {
  if (!docs.length) return new Map();
  const de = (origem: Origem): string => listaPg([...new Set(docs.filter((d) => d.origem === origem).map((d) => d.documentoId))]);
  const horas = docs.map((d) => d.conferidaEm).sort();
  const lidos = linhas(
    await ex.execute(sql`
      select r.id::text as documento, r.conferido_por_id::text as quem, r.conferido_em as em from recebimento r
       where r.tenant_id = ${tenantId}::uuid and r.id = any(${de('recebimento')}::uuid[]) and r.conferido_por_id is not null
      union all
      select a.entidade_id::text, a.actor_id::text, a.created_at from audit_log a
       where a.tenant_id = ${tenantId}::uuid and a.acao = 'recebeu_compra' and a.entidade_id = any(${de('compra')}::uuid[]) and a.actor_id is not null
         and a.created_at between ${horas[0]}::timestamptz - interval '5 minutes' and ${horas[horas.length - 1]}::timestamptz + interval '10 minutes'
       order by 3`),
  );
  return new Map(lidos.map((l) => [String(l.documento), String(l.quem)]));
}

// ─── As entregas de cada fornecedor ──────────────────────────────────────────

export type EntregaLida = {
  fornecedorId: string;
  lojaId: string;
  origem: Origem;
  documentoId: string;
  /** Quando foi lançada: o instante em ISO, e o dia e a hora no relógio da loja. */
  em: string;
  lancada: Agora;
  /** O dia em que a mercadoria chegou, quando o recebimento diz. No pedido, é o dia combinado. */
  dia: string | null;
};

/** O que cada fornecedor entregou desde `desde`, da mais antiga para a mais nova. O que não veio não é entrega. */
export async function lerEntregas(
  ex: Executor, tenantId: string, lojas: readonly Onde[], o: { desde: string; fornecedores?: readonly string[] },
): Promise<EntregaLida[]> {
  if (!lojas.length || (o.fornecedores && !o.fornecedores.length)) return [];
  // Um dia de folga: cada loja tem o fuso dela, e o dia certo sai do relógio de cada uma.
  const desde = `${somarDias(o.desde, -1)}T00:00:00Z`;
  const ids = listaPg(lojas.map((l) => l.id));
  const sozinha = lojas.length === 1 && lojas[0].sozinha;
  const nasLojas = (tabela: SQL): SQL => (sozinha ? sql`(${tabela}.unidade_id = any(${ids}::uuid[]) or ${tabela}.unidade_id is null)` : sql`${tabela}.unidade_id = any(${ids}::uuid[])`);
  const dele = (coluna: SQL): SQL => (o.fornecedores ? sql`and ${coluna} = any(${listaPg(o.fornecedores)}::uuid[])` : sql``);
  const lidas = linhas(
    await ex.execute(sql`
      select x.fornecedor::text as fornecedor, x.loja::text as loja, x.origem, x.documento::text as documento, ${sqlInstante(sql`x.em`)} as em, to_char(x.dia, 'YYYY-MM-DD') as dia
        from (
          select distinct coalesce(ci.fornecedor_id, l.fornecedor_id) as fornecedor, l.unidade_id as loja, 'compra' as origem, l.id as documento, l.recebida_em as em,
                 l.data_recebimento as dia
            from compra_lista l join compra_item ci on ci.lista_id = l.id and ci.tenant_id = l.tenant_id
           where l.tenant_id = ${tenantId}::uuid and l.deleted_at is null and l.status = 'recebida' and l.recebida_em >= ${desde}::timestamptz and ${nasLojas(sql`l`)}
             and ci.qtd_recebida > 0 ${dele(sql`coalesce(ci.fornecedor_id, l.fornecedor_id)`)}
          union all
          select r.fornecedor_id, r.unidade_id, 'recebimento', r.id, r.conferido_em, r.data
            from recebimento r
           where r.tenant_id = ${tenantId}::uuid and r.deleted_at is null and r.status = 'conferido' and r.conferido_em >= ${desde}::timestamptz and ${nasLojas(sql`r`)}
             ${dele(sql`r.fornecedor_id`)}
        ) x
        join fornecedor f on f.id = x.fornecedor and f.tenant_id = ${tenantId}::uuid
       order by x.em, x.documento`),
  );
  const daVez = new Map(lojas.map((l) => [l.id, l]));
  return lidas.map((e) => {
    const loja = daVez.get(e.loja) ?? lojas[0];
    return { fornecedorId: e.fornecedor, lojaId: loja.id, origem: e.origem, documentoId: e.documento, em: e.em, lancada: agoraNaLoja(loja.fuso, new Date(e.em)), dia: e.dia ?? null };
  });
}
