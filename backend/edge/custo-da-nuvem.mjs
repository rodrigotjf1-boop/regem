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
