// A CARGA DO SNAPSHOT no servidor da loja (`restaurarSnapshot` do sync-daemon.mjs): a leitura do NDJSON descompactado e os
// cursores que ficam depois dela. ESM puro, sem import: o teste (src/modules/sync/snapshot-carga.spec.ts) avalia este arquivo
// como texto, e o sync-daemon.mjs o usa.

/**
 * EDGE-R1-33 (auditoria do Edge, 02/12/2026): as linhas do NDJSON, decodificando o UTF-8 AOS POUCOS. Antes cada bloco do gunzip
 * virava texto sozinho (`chunk.toString('utf8')`): o "ã" (2 bytes) partido entre dois blocos virava dois U+FFFD e a restauração
 * gravava o nome trocado, dando-se por concluída. Agora o decodificador guarda o pedaço do caractere até o bloco seguinte; byte
 * que não é UTF-8 de verdade lança (`fatal`) e a carga inteira volta — nunca um texto trocado calado.
 */
export function criarLeitorDeLinhas() {
  const decodificador = new TextDecoder('utf-8', { fatal: true });
  let resto = '';
  const separar = (texto) => {
    resto += texto;
    const linhas = [];
    let inicio = 0;
    let nl;
    while ((nl = resto.indexOf('\n', inicio)) >= 0) {
      const linha = resto.slice(inicio, nl).trim();
      if (linha) linhas.push(linha);
      inicio = nl + 1;
    }
    resto = resto.slice(inicio);
    return linhas;
  };
  return {
    /** As linhas completas que este bloco (Buffer/Uint8Array) fechou. */
    empurrar: (bloco) => separar(decodificador.decode(bloco, { stream: true })),
    /** No fim do arquivo: o que faltava decodificar e a última linha sem quebra. */
    fim: () => {
      const linhas = separar(decodificador.decode());
      const ultima = resto.trim();
      resto = '';
      if (ultima) linhas.push(ultima);
      return linhas;
    },
  };
}

/*
 * EDGE-R1-32: OS CURSORES DEPOIS DA CARGA. Antes, eles vinham da marca-d'água do banco LOCAL (a maior linha de cada tabela),
 * e a base contava como "vazia" só sem comanda e sem pedido externo:
 *  • o cursor de ENVIO caía na própria linha que só existia na loja (um movimento de estoque sem venda, feito antes ou durante a
 *    restauração) e o envio, que pega só o que vem DEPOIS do cursor, nunca a mandava;
 *  • o cursor de RECEBIMENTO podia passar de uma mudança da nuvem posterior ao snapshot, pela hora de uma linha local mais nova.
 * Agora a carga marca numa tabela temporária QUAIS linhas vieram do snapshot (e o cursor delas, como a nuvem mandou):
 *  • recebimento = a maior linha DO SNAPSHOT (o ponto que a nuvem confirmou);
 *  • envio (só nas tabelas que estavam VAZIAS antes da carga — nas outras o cursor de envio fica como estava) = a maior linha do
 *    snapshot ANTES da primeira linha que não veio dele. Tudo até o cursor está na nuvem; a primeira linha só da loja, e tudo depois
 *    dela, segue para o envio — qualquer que seja a hora do relógio da loja.
 */

/** A tabela temporária das linhas que vieram do snapshot (dura a sessão da conexão da carga; limpa a cada carga). */
export const SQL_MARCAS_DO_SNAPSHOT = `
  create temp table if not exists _snapshot_linhas (tb text not null, id text not null, kc timestamptz, primary key (tb, id));
  truncate _snapshot_linhas`;

/** Ao fim da carga (dê certo ou não): a conexão volta ao pool sem a tabela das marcas. */
export const SQL_SEM_MARCAS = 'drop table if exists _snapshot_linhas';

/** Marca as linhas de um lote do snapshot (sem repetir o id no mesmo comando — V135). */
export const SQL_MARCAR_LOTE = `
  insert into _snapshot_linhas (tb, id, kc)
  select distinct on (x.id) $1, x.id, x.kc from unnest($2::text[], $3::timestamptz[]) as x(id, kc)
   where x.id is not null
   order by x.id, x.kc desc nulls last
  on conflict (tb, id) do update set kc = greatest(_snapshot_linhas.kc, excluded.kc)`;

/** Os parâmetros do lote: o id e o valor do cursor de recebimento de cada linha, como a nuvem mandou. */
export function paramsDoLote(tabela, linhas, colunaDoCursor) {
  const ids = [];
  const kcs = [];
  for (const l of linhas) {
    if (l == null || l.id == null) continue;
    ids.push(String(l.id));
    const v = colunaDoCursor ? l[colunaDoCursor] : null;
    kcs.push(v == null || v === '' ? null : String(v));
  }
  return [tabela, ids, kcs];
}

/** O cursor de RECEBIMENTO: a maior linha do snapshot (pelo valor que a nuvem mandou), no formato "<cursor>|<id>". */
export function sqlCursorDoRecebimento(tabelaCitada) {
  return `
    select s.kc::text as kc, t.id::text as id
      from _snapshot_linhas s join ${tabelaCitada} t on t.id::text = s.id
     where s.tb = $1 and s.kc is not null
     order by s.kc desc, t.id desc limit 1`;
}

/** O cursor de ENVIO: a maior linha do snapshot antes da primeira linha que não veio dele (pela coluna do envio). */
export function sqlCursorDoEnvio(tabelaCitada, colunaCitada) {
  return `
    with so_da_loja as (
      select t.${colunaCitada} as c, t.id
        from ${tabelaCitada} t
       where t.${colunaCitada} is not null
         and not exists (select 1 from _snapshot_linhas s where s.tb = $1 and s.id = t.id::text)
       order by t.${colunaCitada}, t.id limit 1
    )
    select t.${colunaCitada}::text as kc, t.id::text as id
      from ${tabelaCitada} t
      join _snapshot_linhas s on s.tb = $1 and s.id = t.id::text
     where t.${colunaCitada} is not null
       and not exists (select 1 from so_da_loja l where (t.${colunaCitada}, t.id) >= (l.c, l.id))
     order by t.${colunaCitada} desc, t.id desc limit 1`;
}
