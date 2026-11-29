// O "VISTO" DO CARTÃO E O "CIENTE" DO AVISO SE MESCLAM, COLUNA A COLUNA (auditoria do KDS, rodada 2 — KDS-R1-18 e R1-28).
//
// São marcas que alguém deu numa tela de UM lado; o sync é última-escrita-vence pela linha e os relógios são diferentes:
//  • o Visto do cancelamento dado aqui às 10h01 sumia quando a cópia da nuvem (o mesmo cancelamento, sem Visto, 10h02) descia
//    pela data — o cartão cancelado reaparecia na janela da cozinha. O VISTO MAIS NOVO vence; o vazio nunca apaga um Visto;
//  • dois "Ciente" do mesmo aviso (Ana aqui, Bia na nuvem) convergiam para o da linha mais nova. O PRIMEIRO "Ciente" vence nos
//    dois lados, e o vazio nunca apaga um "Ciente".
// No upsert, cada coluna dessas escolhe o lado (`valorMescladoDoKds` — as expressões leem a linha ANTES da gravação); quando a
// linha inteira não é gravada (a cópia da nuvem é mais velha), `sqlMesclaDoKds` grava só essas colunas. A mesma regra na nuvem
// (sync.service, `valorMescladoDoKds` e `mesclarMarcasDoKds`).
//
// A conexão do daemon abre com `regem.sync=on`: o gatilho de `updated_at` não troca a data, então a linha não volta a subir.

const COLUNAS = { alerta_kds: ['ciente_em', 'ciente_por_id', 'ciente_por_nome', 'ciente_kds_id'], producao_pedido: ['visto_em', 'visto_por'] };
const TIPO = { ciente_em: 'timestamptz', ciente_por_id: 'uuid', ciente_kds_id: 'uuid', visto_em: 'timestamptz' };
const nomeSeguro = (t) => `"${String(t).replace(/"/g, '""')}"`;

/** A expressão do SET para a coluna `k` (null = a regra de sempre, o valor da nuvem). */
export function valorMescladoDoKds(tabela, k) {
  const cols = COLUNAS[tabela];
  if (!cols || !cols.includes(k)) return null;
  const t = nomeSeguro(tabela);
  const c = nomeSeguro(k);
  if (tabela === 'alerta_kds')
    return `case when ${t}.ciente_em is not null and (excluded.ciente_em is null or ${t}.ciente_em <= excluded.ciente_em) then ${t}.${c} else excluded.${c} end`;
  return `case when ${t}.visto_em is not null and (excluded.visto_em is null or ${t}.visto_em >= excluded.visto_em) then ${t}.${c} else excluded.${c} end`;
}

/**
 * O UPDATE que grava só as marcas que vencem nas linhas que desceram e que o upsert não regravou (null = nada a fazer). Só as
 * linhas que trouxeram TODAS as colunas da marca e a marca preenchida.
 */
export function sqlMesclaDoKds(tabela, rows) {
  const cols = COLUNAS[tabela];
  if (!cols) return null;
  const tem = (r, c) => Object.prototype.hasOwnProperty.call(r, c);
  const com = (rows ?? []).filter((r) => r && r.id != null && r[cols[0]] != null && cols.every((c) => tem(r, c)));
  if (!com.length) return null;
  const values = [];
  const tuplas = com.map((r) => {
    values.push(String(r.id));
    const partes = [`$${values.length}::uuid`];
    for (const c of cols) {
      values.push(r[c] == null ? null : String(r[c] instanceof Date ? r[c].toISOString() : r[c]));
      partes.push(`$${values.length}::${TIPO[c] ?? 'text'}`);
    }
    return `(${partes.join(', ')})`;
  });
  const t = nomeSeguro(tabela);
  const vence = tabela === 'alerta_kds' ? '(x.ciente_em is null or v.ciente_em < x.ciente_em)' : '(x.visto_em is null or v.visto_em > x.visto_em)';
  return {
    text: `update ${t} as x set ${cols.map((c) => `${nomeSeguro(c)} = v.${nomeSeguro(c)}`).join(', ')}
             from (values ${tuplas.join(', ')}) as v(id, ${cols.map(nomeSeguro).join(', ')})
            where x.id = v.id and ${vence}`,
    values,
  };
}
