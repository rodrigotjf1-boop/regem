import { sql } from 'drizzle-orm';
import { cnpjLimpo } from '../../common/cnpj';
import { sqlCnpjLimpo } from '../../common/cnpj-sql';
import { somarDias } from '../../common/data';
import { noPeriodoDeDias } from '../../common/fuso-sql';
import { normalizarUnidade } from '../estoque/unidades';
import {
  casarNotas,
  numeroDaChave,
  type Casamento,
  type JaCobrado,
  type LinhaDoPedido,
  type MemoriaDoFornecedor,
  type NotaParaCasar,
  type PedidoParaCasar,
  type ProdutoDoEstoque,
} from './casamento';
import { itensDaNota, itensGuardados, type ItemDaNota } from './conferencia-da-nota';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LEITURA DO CASAMENTO (fase N2): o que o banco tem de uma EMPRESA inteira para a função pura `casarNotas` (`casamento.ts`).
//
// O universo é sempre o da empresa inteira, nunca o de quem pergunta: as notas SEM RESPOSTA (destinatária, não cancelada) dos
// últimos 120 dias de TODAS as lojas e os pedidos dos fornecedores delas. Assim o presidente e o gerente veem o mesmo casamento (um
// pedido casa com uma nota só, e a escolha não pode depender de quem abriu a tela). Quem chama devolve só as notas das lojas que a
// pessoa vê (o RBAC fica no serviço).
//
// O pedido é a lista de Estoque › Pedidos POR FORNECEDOR: a linha com "de onde veio" (`compra_item.fornecedor_id`, mig 505) conta
// para o fornecedor dela; sem ele, para o do pedido. Um pedido com dois fornecedores vira dois pedidos para casar.
// O recebimento avulso (Estoque › Recebimento sem pedido) não entra nesta fase: a nota sem pedido fica "Sem pedido".
//
// Os itens de cada nota vêm da coluna `nota_compra.itens` (mig 612), gravada junto com a nota inteira e conferida — NUNCA do XML a
// cada leitura: ler o XML de até 1.500 notas abertas a cada abertura da lista prendia a API de todas as lojas (300 notas de 20
// itens = 4,2 s de leitura síncrona). O XML só é lido de novo para a nota inteira que ainda não tem a coluna, uma vez, e grava.
//
// O que as notas CONFIRMADAS no Regem já cobraram de cada linha dos pedidos lidos (`nota_compra.cobrado`, mig 612) vem numa consulta
// só, limitada às linhas lidas e aos emitentes do recorte: a nota confirmada segura a QUANTIDADE que cobrou (a mesma compra cobrada
// de novo não casa "pronta"). A nota aberta sozinha (`extra`, já confirmada) não conta o que ela mesma cobrou.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const listaPg = (ids: string[]) => `{${ids.join(',')}}`;

/** A janela das notas que ainda pedem resposta (o prazo da lei é de 90 dias; a folga cobre a nota que chega atrasada). */
export const DIAS_DAS_NOTAS_ABERTAS = 120;
/** O pedido criado até 45 dias antes da nota (a mesma janela de `casamento.ts`), com 1 dia a mais pelo fuso. */
const DIAS_ANTES_DO_PEDIDO = 46;
/** Tetos da leitura (a empresa grande): as notas mais recentes primeiro; as linhas de pedido mais recentes primeiro. */
const MAX_NOTAS = 1500;
const MAX_LINHAS_DE_PEDIDO = 20000;

export interface PedidoLido {
  /** O id da lista de Estoque › Pedidos (o pedido para casar é a lista + o fornecedor). */
  listaId: string;
  fornecedorId: string;
}

export interface FornecedorLido {
  id: string;
  nome: string;
  desde: string | null;
}

export interface CasamentoDaEmpresa {
  casamentos: Map<string, Casamento>;
  /** O pedido para casar (`lista:fornecedor`) → a lista. */
  pedidos: Map<string, PedidoLido>;
  /** O CNPJ limpo do emitente → os fornecedores do cadastro com ele. */
  fornecedores: Map<string, FornecedorLido[]>;
  /** As notas que a leitura alcançou (as sem resposta da janela, e a pedida). */
  notas: Set<string>;
  /** Os itens de cada nota inteira e conferida que a leitura alcançou (os da coluna `itens`). */
  itens: Map<string, ItemDaNota[]>;
}

type NotaDoBanco = { id: string; unidadeId: string; chave: string; emitente: string; valor: number | null; emitidaEm: string | null; completa: boolean; itens: unknown };

const comoIso = (v: unknown): string | null => {
  if (v == null) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const numero = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** A coluna ainda sem os itens (nula, ou o que não é lista): a nota inteira que a tem assim lê o XML uma vez e grava. */
const SEM_OS_ITENS = sql`jsonb_typeof(itens) is distinct from 'array'`;

/**
 * Os itens de cada nota inteira e conferida, pela coluna `itens`. `notas` traz o valor da coluna como a leitura de quem chama o
 * achou; a que vem sem ele é relida no banco (outra leitura pode ter acabado de gravar) e, ainda sem, tem o XML lido UMA vez
 * (`itensDaNota`, a mesma da gravação) e grava numa instrução só. A gravação não mexe no `updated_at`: é a mesma nota, e a versão
 * que a lista mostrou continua valendo para o lote (o "mudou" é só de mudança de verdade).
 */
export async function itensDasNotas(db: any, tenantId: string, notas: { id: string; itens: unknown }[]): Promise<Map<string, ItemDaNota[]>> {
  const mapa = new Map<string, ItemDaNota[]>();
  const faltam: string[] = [];
  for (const n of notas) {
    const guardados = itensGuardados(n.itens);
    if (guardados) mapa.set(n.id, guardados);
    else faltam.push(n.id);
  }
  if (!faltam.length) return mapa;
  const lidas = linhas(
    await db.execute(sql`
      select id::text as id, itens, case when ${SEM_OS_ITENS} then xml_completo end as xml
        from nota_compra
       where tenant_id = ${tenantId}::uuid and id = any(${listaPg(faltam)}::uuid[]) and forma = 'completa' and conferencia = 'ok'`),
  );
  const gravar: { id: string; itens: ItemDaNota[] }[] = [];
  for (const l of lidas) {
    const id = String(l.id);
    const guardados = itensGuardados(l.itens);
    if (guardados) mapa.set(id, guardados);
    else if (l.xml) {
      const itens = itensDaNota(String(l.xml));
      mapa.set(id, itens);
      gravar.push({ id, itens });
    }
  }
  if (gravar.length)
    await db.execute(sql`
      update nota_compra n set itens = v.itens
        from jsonb_to_recordset(${JSON.stringify(gravar)}::jsonb) as v(id uuid, itens jsonb)
       where n.tenant_id = ${tenantId}::uuid and n.id = v.id and n.forma = 'completa' and n.conferencia = 'ok'
         and jsonb_typeof(n.itens) is distinct from 'array'`);
  return mapa;
}

type Cobranca = { nota: string; numero: string | null; q: number };

/**
 * O que as notas CONFIRMADAS no Regem cobraram das linhas destes pedidos (`cobrado`, mig 612), pela linha. Uma consulta: só as
 * linhas lidas, só os emitentes do recorte, só as notas mexidas depois que o pedido mais antigo foi criado — o índice parcial
 * `ix_nota_compra_cobrado`. O limite é o `updated_at` (o relógio do Regem): o `cobrado` só cita linha de pedido que já existia quando
 * a pessoa confirmou, e a gravação dele põe o `updated_at` de agora, que depois só cresce. O `respondida_em` NÃO serve: vem da SEFAZ
 * (`dhRegEvento`) ou do outro programa e pode ser de antes do pedido (o 573 traz a hora do primeiro registro). 1 dia de folga pelo
 * relógio do servidor da loja, que cria o pedido. A cancelada (ou denegada) não cobra nada, e a confirmada fora do Regem não tem
 * `cobrado` (não se sabe o que cobrou).
 */
async function cobrancasDasLinhas(db: any, tenantId: string, emitentes: string[], pedidos: PedidoParaCasar[]): Promise<Map<string, Cobranca[]>> {
  const r = new Map<string, Cobranca[]>();
  const idsDeLinha = [...new Set(pedidos.flatMap((p) => p.linhas.map((l) => l.id)))];
  if (!idsDeLinha.length || !emitentes.length) return r;
  const maisAntigo = pedidos.reduce((m, p) => Math.min(m, Date.parse(p.criadoEm)), Number.POSITIVE_INFINITY);
  const desde = new Date((Number.isFinite(maisAntigo) ? maisAntigo : 0) - 86_400_000).toISOString();
  for (const c of linhas(
    await db.execute(sql`
      select n.id::text as nota, n.chave, c.linha, c.q
        from nota_compra n
        cross join lateral jsonb_to_recordset(case when jsonb_typeof(n.cobrado) = 'array' then n.cobrado else '[]'::jsonb end) as c(linha text, q float8)
       where n.tenant_id = ${tenantId}::uuid and n.resposta = 'confirmacao' and n.cobrado is not null
         and n.updated_at >= ${desde}::timestamptz
         and n.cancelada_em is null and coalesce(n.situacao_sefaz, '1') = '1'
         and ${sqlCnpjLimpo(sql`n.emitente_documento`)} = any(${listaPg(emitentes)}::text[])
         and c.linha = any(${listaPg(idsDeLinha)}::text[])
       order by n.respondida_em, n.id`),
  )) {
    const q = numero(c.q);
    if (q == null || !(q > 0)) continue;
    const lista = r.get(String(c.linha)) ?? [];
    lista.push({ nota: String(c.nota), numero: numeroDaChave(String(c.chave ?? '')), q });
    r.set(String(c.linha), lista);
  }
  return r;
}

/** O já cobrado de uma linha: a soma das notas confirmadas que a cobraram (menos a `excluir`) e os números delas, na ordem. */
function jaCobradoDaLinha(cobrancas: Cobranca[] | undefined, excluir: string | null): JaCobrado | null {
  const cs = (cobrancas ?? []).filter((c) => c.nota !== excluir);
  if (!cs.length) return null;
  const quantidade = Number(cs.reduce((s, c) => s + c.q, 0).toPrecision(12));
  return { quantidade, notas: [...new Set(cs.map((c) => c.numero).filter((n): n is string => !!n))] };
}

/**
 * O casamento de todas as notas sem resposta da empresa. `extra` = uma nota que precisa do casamento mesmo fora do universo (a
 * nota respondida, ou mais antiga, aberta na gaveta): ela casa sozinha, sem disputar pedido com as outras.
 */
export async function casarDaEmpresa(db: any, tenantId: string, hoje: string, extra?: string | null): Promise<CasamentoDaEmpresa> {
  const desde = somarDias(hoje, -DIAS_DAS_NOTAS_ABERTAS);
  const lidas = linhas(
    await db.execute(sql`
      select n.id::text as id, n.unidade_id::text as "unidadeId", n.chave, n.emitente_documento as emitente, n.valor::float8 as valor,
             n.emitida_em as "emitidaEm", (n.forma = 'completa' and n.conferencia = 'ok') as completa,
             case when n.forma = 'completa' and n.conferencia = 'ok' then n.itens end as itens,
             (n.resposta is null and n.cancelada_em is null and n.somos_destinatario and coalesce(n.situacao_sefaz, '1') = '1'
              and ${noPeriodoDeDias(sql`n.emitida_em`, desde, null)}) as aberta
        from nota_compra n join unidade u on u.id = n.unidade_id and u.deleted_at is null
       where n.tenant_id = ${tenantId}::uuid
         and ((n.resposta is null and n.cancelada_em is null and n.somos_destinatario and coalesce(n.situacao_sefaz, '1') = '1'
               and ${noPeriodoDeDias(sql`n.emitida_em`, desde, null)})
              ${extra ? sql`or n.id = ${extra}::uuid` : sql``})
       order by n.emitida_em desc nulls last, n.id
       limit ${MAX_NOTAS}`),
  );
  const paraNota = (l: any): NotaDoBanco => ({
    id: String(l.id),
    unidadeId: String(l.unidadeId),
    chave: String(l.chave ?? ''),
    emitente: cnpjLimpo(String(l.emitente ?? '')),
    valor: numero(l.valor),
    emitidaEm: comoIso(l.emitidaEm),
    completa: l.completa === true,
    itens: l.itens ?? null,
  });
  const abertas = lidas.filter((l) => l.aberta === true).map(paraNota);
  const sozinha = extra ? lidas.filter((l) => l.aberta !== true && String(l.id) === extra).map(paraNota) : [];
  const todas = [...abertas, ...sozinha];
  const vazio: CasamentoDaEmpresa = { casamentos: new Map(), pedidos: new Map(), fornecedores: new Map(), notas: new Set(), itens: new Map() };
  if (!todas.length) return vazio;
  const itensDe = await itensDasNotas(
    db,
    tenantId,
    todas.filter((n) => n.completa).map((n) => ({ id: n.id, itens: n.itens })),
  );

  // Os fornecedores do cadastro pelo CNPJ do emitente (sem pontuação, também o de letras).
  const emitentes = [...new Set(todas.map((n) => n.emitente).filter(Boolean))];
  const fornecedores = new Map<string, FornecedorLido[]>();
  if (emitentes.length)
    for (const f of linhas(
      await db.execute(sql`
        select f.id::text as id, f.nome, f.created_at as desde, ${sqlCnpjLimpo(sql`f.cnpj`)} as cnpj
          from fornecedor f
         where f.tenant_id = ${tenantId}::uuid and f.deleted_at is null and ${sqlCnpjLimpo(sql`f.cnpj`)} = any(${listaPg(emitentes)}::text[])
         order by f.created_at, f.id`),
    )) {
      const lista = fornecedores.get(String(f.cnpj)) ?? [];
      lista.push({ id: String(f.id), nome: String(f.nome ?? ''), desde: comoIso(f.desde) });
      fornecedores.set(String(f.cnpj), lista);
    }
  // Conhecido também pela nota dele que a empresa já confirmou.
  const confirmados = new Set<string>(
    emitentes.length
      ? linhas(
          await db.execute(sql`
            select distinct emitente_documento as d from nota_compra
             where tenant_id = ${tenantId}::uuid and resposta = 'confirmacao'
               and ${sqlCnpjLimpo(sql`emitente_documento`)} = any(${listaPg(emitentes)}::text[])`),
        ).map((l) => cnpjLimpo(String(l.d ?? '')))
      : [],
  );

  // Os pedidos: dos fornecedores achados, da janela (45 dias antes da nota mais antiga) ou com o número/chave de uma nota.
  const idsDeFornecedor = [...new Set([...fornecedores.values()].flat().map((f) => f.id))];
  const pedidos = new Map<string, PedidoParaCasar & { listaId: string }>();
  if (idsDeFornecedor.length) {
    const maisAntiga = todas.reduce<string | null>((m, n) => (n.emitidaEm && (!m || n.emitidaEm < m) ? n.emitidaEm : m), null);
    const inicio = somarDias((maisAntiga ?? new Date().toISOString()).slice(0, 10), -DIAS_ANTES_DO_PEDIDO);
    const referencias = [...new Set(todas.flatMap((n) => [n.chave, numeroDaChave(n.chave) ?? '']).filter(Boolean))];
    const refDoPedido = sql`ltrim(regexp_replace(coalesce(cl.nota_ref, ''), '[^0-9]', '', 'g'), '0')`;
    const lidosPedidos = linhas(
      await db.execute(sql`
        select cl.id::text as "listaId", cl.nome, cl.unidade_id::text as "unidadeId", cl.created_at as "criadoEm", cl.status,
               cl.recebida_em as "recebidoEm", cl.nota_ref as "notaRef",
               coalesce(ci.fornecedor_id, cl.fornecedor_id)::text as "fornecedorId",
               ci.id::text as "linhaId", ci.item_id::text as "itemId", ci.quantidade::float8 as quantidade,
               ci.custo_unitario::float8 as "custoUnitario", ci.custo_pedido::float8 as "custoPedido", ci.qtd_recebida::float8 as "qtdRecebida",
               ie.nome as "produtoNome", ie.nome_comercial as "produtoComercial", ie.unidade_medida as "produtoUnidade"
          from compra_lista cl
          join compra_item ci on ci.lista_id = cl.id and ci.tenant_id = cl.tenant_id
          join item_estoque ie on ie.id = ci.item_id and ie.tenant_id = cl.tenant_id
         where cl.tenant_id = ${tenantId}::uuid and cl.deleted_at is null and cl.status <> 'cancelada'
           and coalesce(ci.fornecedor_id, cl.fornecedor_id) = any(${listaPg(idsDeFornecedor)}::uuid[])
           and (${noPeriodoDeDias(sql`cl.created_at`, inicio, null)}
                or ${refDoPedido} = any(${listaPg(referencias.map((r) => r.replace(/^0+/, '')))}::text[]))
         order by cl.created_at desc, cl.id, ci.created_at, ci.id
         limit ${MAX_LINHAS_DE_PEDIDO}`),
    );
    const itemIds = [...new Set(lidosPedidos.map((l) => String(l.itemId)))];
    const conversoes = new Map<string, ProdutoDoEstoque['conversoes']>();
    if (itemIds.length)
      for (const c of linhas(
        await db.execute(sql`
          select c.item_id::text as "itemId", c.unidade_de as de, c.fator::float8 as fator, c.unidade_para as para
            from item_conversao c where c.tenant_id = ${tenantId}::uuid and c.item_id = any(${listaPg(itemIds)}::uuid[])
           order by c.created_at, c.id`),
      )) {
        const l = conversoes.get(String(c.itemId)) ?? [];
        l.push({ unidadeDe: normalizarUnidade(c.de) ?? String(c.de), fator: Number(c.fator), unidadePara: normalizarUnidade(c.para) ?? String(c.para) });
        conversoes.set(String(c.itemId), l);
      }
    for (const l of lidosPedidos) {
      const id = `${l.listaId}:${l.fornecedorId}`;
      let p = pedidos.get(id);
      if (!p) {
        p = {
          id,
          listaId: String(l.listaId),
          nome: String(l.nome ?? ''),
          unidadeId: l.unidadeId ? String(l.unidadeId) : null,
          fornecedorId: String(l.fornecedorId),
          criadoEm: comoIso(l.criadoEm) ?? new Date(0).toISOString(),
          recebido: l.status === 'recebida',
          recebidoEm: comoIso(l.recebidoEm),
          notaRef: l.notaRef ? String(l.notaRef) : null,
          linhas: [],
        };
        pedidos.set(id, p);
      }
      const produto: ProdutoDoEstoque = {
        id: String(l.itemId),
        nome: String(l.produtoNome ?? ''),
        nomeComercial: l.produtoComercial ? String(l.produtoComercial) : null,
        unidade: normalizarUnidade(l.produtoUnidade) ?? String(l.produtoUnidade ?? 'unidade'),
        conversoes: conversoes.get(String(l.itemId)) ?? [],
      };
      const linha: LinhaDoPedido = {
        id: String(l.linhaId),
        produto,
        pedida: numero(l.quantidade) ?? 0,
        // O preço do PEDIDO: o `custo_pedido` guarda o de antes quando a conferência trocou pelo da nota.
        precoPedido: numero(l.custoPedido) ?? numero(l.custoUnitario),
        precoConferido: numero(l.custoUnitario),
        chegou: numero(l.qtdRecebida),
      };
      p.linhas.push(linha);
    }
  }

  // A memória do fornecedor (o de-para do Mister, mig 441, só nuvem). O banco da loja e o do teste podem não ter a tabela.
  const memorias = new Map<string, MemoriaDoFornecedor>();
  if (emitentes.length)
    try {
      for (const m of linhas(
        await db.execute(sql`
          select fornecedor_cnpj as cnpj, chave, item_id::text as "itemId", fator::float8 as fator, unidade_nota as "unidadeNota"
            from mister_de_para where tenant_id = ${tenantId}::uuid and fornecedor_cnpj = any(${listaPg(emitentes)}::text[])`),
      )) {
        const cnpj = cnpjLimpo(String(m.cnpj ?? ''));
        const mapa = (memorias.get(cnpj) as Map<string, any> | undefined) ?? new Map();
        mapa.set(String(m.chave), { itemId: m.itemId ?? null, fator: numero(m.fator), unidadeNota: m.unidadeNota ?? null });
        memorias.set(cnpj, mapa);
      }
    } catch (e: any) {
      if ((e?.code ?? e?.cause?.code) !== '42P01') throw e;
    }

  const paraCasar = (n: NotaDoBanco): NotaParaCasar => {
    const doCadastro = fornecedores.get(n.emitente) ?? [];
    return {
      id: n.id,
      unidadeId: n.unidadeId,
      chave: n.chave,
      emitente: n.emitente,
      valor: n.valor,
      emitidaEm: n.emitidaEm,
      fornecedores: doCadastro.map((f) => f.id),
      conhecido: doCadastro.length > 0 || confirmados.has(n.emitente),
      completa: n.completa,
      itens: n.completa ? (itensDe.get(n.id) ?? []) : [],
    };
  };
  const listaDePedidos = [...pedidos.values()];
  const cobrancas = await cobrancasDasLinhas(db, tenantId, emitentes, listaDePedidos);
  /** Os pedidos com o já cobrado de cada linha, sem o que a nota `excluir` mesma cobrou. */
  const vistosPor = (excluir: string | null): PedidoParaCasar[] =>
    cobrancas.size
      ? listaDePedidos.map((p) => ({ ...p, linhas: p.linhas.map((l) => ({ ...l, jaCobrado: jaCobradoDaLinha(cobrancas.get(l.id), excluir) })) }))
      : listaDePedidos;
  const casamentos = casarNotas(abertas.map(paraCasar), vistosPor(null), memorias);
  // A nota de fora do universo casa sozinha (sem tirar pedido de nenhuma outra, e sem contar o que ela mesma cobrou).
  for (const n of sozinha) for (const [id, c] of casarNotas([paraCasar(n)], vistosPor(n.id), memorias)) casamentos.set(id, c);

  return {
    casamentos,
    pedidos: new Map(listaDePedidos.map((p) => [p.id, { listaId: p.listaId, fornecedorId: p.fornecedorId }])),
    fornecedores,
    notas: new Set(todas.map((n) => n.id)),
    itens: itensDe,
  };
}
