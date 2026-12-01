// O CUSTO MÉDIO É DA NUVEM (EST-R2-01, auditoria do Estoque, 29/11/2026).
//
// O custo médio é DERIVADO das entradas, e cada lado só conhecia as suas: sem internet, a loja recebia 10 a R$ 20 (custo R$ 15) e
// a nuvem 10 a R$ 40 (R$ 25); quando voltavam a conversar, o sync ficava com UM dos dois valores pela data — R$ 15 nas duas
// cópias — quando os três movimentos dão R$ 23,33. Agora a nuvem pondera cada entrada que sobe da loja (`sync.service`,
// `ponderarEntradasQueSubiram`) e não aceita o custo da cópia da loja; aqui, o custo que desce da nuvem vale SEMPRE, mesmo com a
// linha daqui "mais nova" pela data (relógios diferentes, ou a loja ponderou a própria entrada antes de ela subir — a nuvem a
// pondera quando ela chega, e o pull seguinte traz o valor com tudo). O resto da linha segue a regra de sempre (a mais nova).
//
// A conexão do daemon abre com `regem.sync=on`: o gatilho de `updated_at` não troca a data, então a linha não volta a subir.

export const TABELAS_CUSTO_DA_NUVEM = new Set(['item_estoque', 'item_estoque_unidade']);

const nomeSeguro = (t) => `"${String(t).replace(/"/g, '""')}"`;

/**
 * O UPDATE que põe o custo da nuvem nas linhas que desceram (só nas duas tabelas do custo e só nas linhas que trouxeram a
 * coluna). `null` quando não há o que fazer. Não toca na linha cujo custo já é o da nuvem.
 */
export function sqlCustoDaNuvem(tabela, rows) {
  if (!TABELAS_CUSTO_DA_NUVEM.has(tabela)) return null;
  // No cadastro a coluna não aceita vazio; na linha por loja, vazio é "use o do cadastro" e vale.
  const comCusto = (rows ?? []).filter(
    (r) => r && r.id != null && Object.prototype.hasOwnProperty.call(r, 'custo_medio') && (tabela !== 'item_estoque' || r.custo_medio != null),
  );
  if (!comCusto.length) return null;
  const values = [];
  const tuplas = comCusto.map((r) => {
    values.push(String(r.id), r.custo_medio == null ? null : String(r.custo_medio));
    return `($${values.length - 1}::uuid, $${values.length}::numeric)`;
  });
  const t = nomeSeguro(tabela);
  return {
    text: `update ${t} as t set custo_medio = v.c from (values ${tuplas.join(', ')}) as v(id, c)
            where t.id = v.id and t.custo_medio is distinct from v.c`,
    values,
  };
}

// O INSUMO QUE NASCE AQUI sobe com o custo daqui, que JÁ inclui as entradas ponderadas antes de ele subir (conferência da R2,
// 30/11/2026). A nuvem deixa essas entradas fora da conta quando elas chegam NA MESMA requisição do cadastro novo (`itensNovos`
// do `sync.service`); o envio mandava uma tabela por requisição, então elas chegavam depois e ponderavam DE NOVO — um insumo de
// R$ 10 com 10 un e uma nota de 10 a R$ 20 ficava R$ 15 aqui e R$ 17,50 na nuvem, que descia para cá.
// Agora a página do cadastro e as entradas dos insumos que ainda não subiram são lidas na MESMA fotografia do banco (o custo lido
// inclui exatamente as entradas lidas — uma entrada gravada no meio fica fora das duas) e vão juntas. O reenvio pelo cursor normal
// cai no "já existe" da nuvem e não pondera.

// ATRAVESSANDO O TETO (EST-R2-01, reteste da rodada 4): com mais de 1.000 entradas na página do cadastro o leitor devolvia ZERO
// (2 cadastros novos: 1.000 entradas subiam juntas; 1.001, nenhuma) — o cadastro subia sozinho com o custo da loja e as entradas,
// chegando depois pelo cursor, ponderavam DE NOVO na nuvem (R$ 17,50 onde a loja tinha R$ 15). Agora as entradas vão TODAS na
// mesma requisição do cadastro, em lotes de até `TETO_ENTRADAS_DOS_NOVOS` linhas (a requisição aceita até 50 lotes); acima de
// `TETO_ENTRADAS_POR_ENVIO` (o corpo da requisição tem limite de 10 MB) o daemon lê a página do cadastro de novo, com a METADE dos
// insumos, até caber. Só um insumo sozinho acima do teto (milhares de compras dele antes da 1ª subida) segue como antes.

/** Linhas de entrada por LOTE dentro da requisição do cadastro. */
export const TETO_ENTRADAS_DOS_NOVOS = 1000;
/** Entradas por REQUISIÇÃO (≈ 5 MB, abaixo do limite de 10 MB do corpo na nuvem). */
export const TETO_ENTRADAS_POR_ENVIO = 8000;

/** As entradas em lotes de até `TETO_ENTRADAS_DOS_NOVOS` linhas, na ordem — cada um vira um lote da MESMA requisição. */
export function lotesDasEntradas(linhas, porLote = TETO_ENTRADAS_DOS_NOVOS) {
  const lotes = [];
  for (let i = 0; i < (linhas ?? []).length; i += porLote) lotes.push({ tabela: 'movimento_estoque', linhas: linhas.slice(i, i + porLote) });
  return lotes;
}

/** A página do cadastro passou do teto de entradas: a próxima leitura leva a metade dos insumos (`null` = não dá para dividir). */
export function paginaMenor(insumosNaPagina) {
  const n = Number(insumosNaPagina) || 0;
  return n > 1 ? Math.floor(n / 2) : null;
}

/**
 * Abre uma fotografia do banco (repeatable read, só leitura) para ler a página do cadastro e as entradas dos insumos novos. A
 * conexão volta ao pool no fim de `entradasDosNovos` ou na falha de `query`.
 */
export async function abrirFotografia(pool) {
  const c = await pool.connect();
  let aberta = true;
  const fechar = async (ok) => {
    if (!aberta) return;
    aberta = false;
    try {
      await c.query(ok ? 'commit' : 'rollback');
    } catch {
      /* a conexão volta mesmo assim */
    } finally {
      c.release();
    }
  };
  try {
    await c.query('begin isolation level repeatable read read only');
  } catch (e) {
    await fechar(false);
    throw e;
  }
  return {
    async query(texto, params) {
      try {
        return await c.query(texto, params);
      } catch (e) {
        await fechar(false);
        throw e;
      }
    },
    /**
     * As entradas dos insumos da página que nasceram DEPOIS do cursor do cadastro (ainda não subiram), na mesma fotografia, até
     * `TETO_ENTRADAS_POR_ENVIO`; `excedeu` = há mais (o daemon divide a página). Vazio sem insumo novo ou sem cursor. Sempre
     * devolve a conexão.
     */
    async lerEntradasDosNovos(itens, desde) {
      try {
        const ids = (itens ?? []).map((i) => i?.id).filter((x) => x != null).map(String);
        if (!ids.length || !desde) return { linhas: [], excedeu: false };
        const r = await c.query(
          `select m.* from movimento_estoque m
             join item_estoque i on i.id = m.item_id
            where m.item_id = any($1::uuid[]) and i.created_at > $2::timestamptz and m.tipo = 'entrada'
            order by m.created_at, m.id
            limit ${TETO_ENTRADAS_POR_ENVIO + 1}`,
          [ids, desde],
        );
        return r.rows.length > TETO_ENTRADAS_POR_ENVIO ? { linhas: [], excedeu: true } : { linhas: r.rows, excedeu: false };
      } finally {
        await fechar(true);
      }
    },
    /** O mesmo, só as linhas (vazio acima do teto) — a forma de antes. */
    async entradasDosNovos(itens, desde) {
      return (await this.lerEntradasDosNovos(itens, desde)).linhas;
    },
    fechar: () => fechar(true),
  };
}

/** As entradas como sobem: sem as colunas que a reconciliação tira, ou nenhuma se a tabela espera (`recon.modoPush`). */
export function entradasNoModo(linhas, modo) {
  if (!linhas?.length || modo === 'esperar') return [];
  if (!Array.isArray(modo)) return linhas;
  return linhas.map((l) => {
    const c = { ...l };
    for (const k of modo) delete c[k];
    return c;
  });
}
