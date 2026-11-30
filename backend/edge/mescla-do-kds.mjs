// O "VISTO" DO CARTÃO E O "CIENTE" DO AVISO SE MESCLAM, COLUNA A COLUNA (auditoria do KDS, rodada 2 — KDS-R1-18 e R1-28).
//
// São marcas que alguém deu numa tela de UM lado; o sync é última-escrita-vence pela linha e os relógios são diferentes:
//  • o Visto do cancelamento dado aqui às 10h01 sumia quando a cópia da nuvem (o mesmo cancelamento, sem Visto, 10h02) descia
//    pela data — o cartão cancelado reaparecia na janela da cozinha. O VISTO MAIS NOVO vence; o vazio nunca apaga um Visto;
//  • dois "Ciente" do mesmo aviso (Ana aqui, Bia na nuvem) convergiam para o da linha mais nova. O PRIMEIRO "Ciente" vence nos
//    dois lados, e o vazio nunca apaga um "Ciente".
//  • NA MESMA HORA (rodada 3 — KDS-R1-18 e R1-28): Ana e Bia confirmando no mesmo milissegundo, cada ponta ficava com o seu
//    nome para sempre. O desempate é uma CHAVE estável de quem confirmou, comparada byte a byte (`collate "C"`, igual em
//    qualquer instalação): no Ciente vence a MENOR (quem/nome/KDS), no Visto a MAIOR (o nome). A hora conta até o
//    milissegundo — o que viaja pelo sync (JSON) não leva os microssegundos.
//  • A ALTERAÇÃO DO PEDIDO (rodada 3 — KDS-R3-02): sem internet a Chapa terminou a parte dela às 10h01 e o cartão passou à
//    Montagem; na nuvem, a alteração do pedido marcou o mesmo cartão às 10h02 (`obs = 'ALTERADO'`, `alterado_em`). A cópia
//    com a passagem vencia a linha inteira e levava o aviso embora nos dois lados — a cozinha não via mais a mudança. A
//    alteração MAIS NOVA fica (o vazio nunca apaga), com a etiqueta "ALTERADO", seja qual for a cópia que venceu a linha.
//  • A DATA DA LINHA (rodada 3, V66): a cópia que vence pela regra (passagem, cancelado) mesmo MAIS VELHA não leva a data
//    daqui para trás — fica a MAIOR. Senão o que esta ponta mudou e ainda não subiu podia ficar atrás do cursor do envio.
// No upsert, cada coluna dessas escolhe o lado (`valorMescladoDoKds` — as expressões leem a linha ANTES da gravação); quando a
// linha inteira não é gravada (a cópia da nuvem perdeu), `sqlMesclaDoKds` grava só essas colunas. A mesma regra na nuvem
// (sync.service, `valorMescladoDoKds` e `mesclarMarcasDoKds`).
//
// A conexão do daemon abre com `regem.sync=on`: o gatilho de `updated_at` não troca a data, então a linha não volta a subir.

// Os grupos de colunas que andam juntos: a 1ª é a marca que decide.
const GRUPOS = {
  alerta_kds: [['ciente_em', 'ciente_por_id', 'ciente_por_nome', 'ciente_kds_id']],
  producao_pedido: [
    ['visto_em', 'visto_por'],
    ['alterado_em', 'obs'],
  ],
};
const TIPO = { ciente_em: 'timestamptz', ciente_por_id: 'uuid', ciente_kds_id: 'uuid', visto_em: 'timestamptz', alterado_em: 'timestamptz' };
const nomeSeguro = (t) => `"${String(t).replace(/"/g, '""')}"`;

// A hora até o milissegundo e a chave do desempate de cada marca (as duas pontas usam o MESMO texto — sync.service).
const ms = (expr) => `date_trunc('milliseconds', ${expr})`;
const chaveDoCiente = (t) => `(concat_ws('|', ${t}.ciente_por_id::text, ${t}.ciente_por_nome, ${t}.ciente_kds_id::text) collate "C")`;
const chaveDoVisto = (t) => `(coalesce(${t}.visto_por, '') collate "C")`;

/** `a` (com a marca) fica no lugar de `b`? O primeiro Ciente; na mesma hora, a menor chave. */
const cienteDeAVence = (a, b) =>
  `(${a}.ciente_em is not null and (${b}.ciente_em is null or ${ms(`${a}.ciente_em`)} < ${ms(`${b}.ciente_em`)}` +
  ` or (${ms(`${a}.ciente_em`)} = ${ms(`${b}.ciente_em`)} and ${chaveDoCiente(a)} < ${chaveDoCiente(b)})))`;
/** O Visto mais novo; na mesma hora, a maior chave. */
const vistoDeAVence = (a, b) =>
  `(${a}.visto_em is not null and (${b}.visto_em is null or ${ms(`${a}.visto_em`)} > ${ms(`${b}.visto_em`)}` +
  ` or (${ms(`${a}.visto_em`)} = ${ms(`${b}.visto_em`)} and ${chaveDoVisto(a)} > ${chaveDoVisto(b)})))`;
/** A alteração mais nova (a mesma hora é a mesma alteração). */
const alteracaoDeAVence = (a, b) => `(${a}.alterado_em is not null and (${b}.alterado_em is null or ${a}.alterado_em > ${b}.alterado_em))`;

/** A expressão do SET para a coluna `k` (null = a regra de sempre, o valor da nuvem). */
export function valorMescladoDoKds(tabela, k) {
  const t = nomeSeguro(tabela);
  const c = nomeSeguro(k);
  if (tabela === 'producao_pedido' && k === 'updated_at') return `greatest(${t}.${c}, excluded.${c})`;
  const grupo = (GRUPOS[tabela] ?? []).find((g) => g.includes(k));
  if (!grupo) return null;
  if (tabela === 'alerta_kds') return `case when not ${cienteDeAVence('excluded', t)} and ${t}.ciente_em is not null then ${t}.${c} else excluded.${c} end`;
  if (grupo[0] === 'visto_em') return `case when not ${vistoDeAVence('excluded', t)} and ${t}.visto_em is not null then ${t}.${c} else excluded.${c} end`;
  // A alteração: a hora mais nova; a etiqueta "ALTERADO" daqui não some pela cópia sem etiqueta (o motivo do cancelamento,
  // que também mora em `obs`, vem na cópia que venceu e fica).
  if (k === 'alterado_em') return `case when ${alteracaoDeAVence(t, 'excluded')} then ${t}.${c} else excluded.${c} end`;
  return `case when excluded.${c} is null and ${t}.${c} = 'ALTERADO' then ${t}.${c} else excluded.${c} end`;
}

/**
 * O UPDATE que grava só as marcas que vencem nas linhas que desceram e que o upsert não regravou (null = nada a fazer). Só os
 * grupos que TODAS as linhas trouxeram por inteiro, e só as linhas com alguma marca preenchida.
 */
export function sqlMesclaDoKds(tabela, rows) {
  const tem = (r, c) => Object.prototype.hasOwnProperty.call(r, c);
  const linhas = (rows ?? []).filter((r) => r && r.id != null);
  const grupos = (GRUPOS[tabela] ?? []).filter((g) => linhas.length && linhas.every((r) => g.every((c) => tem(r, c))));
  if (!grupos.length) return null;
  const com = linhas.filter((r) => grupos.some((g) => r[g[0]] != null));
  if (!com.length) return null;
  const cols = grupos.flat();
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
  // Cada grupo com a sua condição (a da nuvem vence a daqui); a linha entra se algum grupo vence.
  const vence = (g) =>
    g[0] === 'ciente_em' ? cienteDeAVence('v', 'x') : g[0] === 'visto_em' ? vistoDeAVence('v', 'x') : alteracaoDeAVence('v', 'x');
  const sets = grupos.flatMap((g) =>
    g.map((c) =>
      c === 'obs'
        ? `"obs" = case when ${vence(g)} and x.obs is null and v.obs = 'ALTERADO' then v.obs else x.obs end`
        : `${nomeSeguro(c)} = case when ${vence(g)} then v.${nomeSeguro(c)} else x.${nomeSeguro(c)} end`,
    ),
  );
  return {
    text: `update ${t} as x set ${sets.join(', ')}
             from (values ${tuplas.join(', ')}) as v(id, ${cols.map(nomeSeguro).join(', ')})
            where x.id = v.id and (${grupos.map(vence).join(' or ')})`,
    values,
  };
}
