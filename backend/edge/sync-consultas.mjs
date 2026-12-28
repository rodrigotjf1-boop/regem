// Consultas do sync-daemon conferidas PELO PLANO no Postgres (auditoria de DESEMPENHO, rodada 1, 05/12/2026 — frente C).
// ESM puro, SEM import (constantes e funções): o daemon importa daqui e os specs avaliam o MESMO texto (o jest é CommonJS —
// `desempenho-r1-daemon.spec.ts`), então o SQL que o teste explica é exatamente o que roda no servidor da loja.

// DES-R1-20: a batida de saúde conta os trabalhos de impressão com erro e os que esperam (pendente/enviando). O `count(*)
// filter (...)` sem `where` percorria o histórico INTEIRO de impressos (120 mil trabalhos: o agregado recebia todos para contar
// 52). Agora o `where` restringe às situações que entram nos contadores ANTES de agregar — o índice `idx_impressao_claim`
// (status, claim_ate; mig 221) leva só elas. Mesmo resultado: as outras situações (e o nulo) não contavam em nenhum dos dois.
export const SQL_CONTAGEM_DA_IMPRESSAO = `
  select count(*) filter (where status = 'erro')::int as erros,
         count(*) filter (where status in ('pendente', 'enviando'))::int as pend
    from impressao_job
   where status in ('erro', 'pendente', 'enviando')`;

// QUANDO ESTE BANCO DA LOJA NASCEU (ERR-2060, 27/12/2026): a instalação com banco novo recebe as vendas da nuvem, mas não a memória
// do que já foi impresso (`impressao_job` e `impressao_edge_feito` são só desta máquina) — e a rotina da impressão mandava ao papel
// as vendas das últimas 12 h de novo (335 cupons). Gravada uma vez, ANTES de qualquer dado chegar (no começo do serviço e da
// restauração); quem lê é o `EdgeImpressaoProcessor` (`common/banco-da-loja.ts`). O banco que já existia (já tem a época da batida,
// que nasce uma vez por banco) fica sem ela: a memória dele está inteira, e a rotina segue como sempre.
export const SQL_BANCO_DESDE = `
  insert into sync_state (chave, valor)
  select 'banco_desde', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
   where not exists (select 1 from sync_state where chave = 'batida_epoca')
  on conflict (chave) do nothing`;

// DES-R1-04: as linhas de uma tabela pelos ids (o reenvio das que esperam o pai e o reenvio do que falta na nuvem). Antes era
// sempre `"id"::text = any($1::text[])` — a coluna convertida em texto não usa a chave primária: a tabela inteira era lida a
// cada lote (120 mil pedidos para achar 200). Com o id `uuid`, a comparação é nativa (`= any($1::uuid[])`, a chave primária);
// outro tipo segue pelo texto, como antes.
// Equivalência exata com o texto: `uuid::text` é sempre a forma canônica (minúscula, com hífens) — só o id nessa forma casava
// pelo texto. O que não está nela (maiúscula, sem hífen, lixo) fica de fora da lista: pelo uuid casaria (ou derrubaria a
// consulta com 22P02), pelo texto não casava.
const UUID_CANONICO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// O tipo da coluna `id` (o `udt_name`: 'uuid', 'text', 'int8'…); sem a tabela ou sem a coluna, nenhuma linha.
export const SQL_TIPO_DO_ID = `
  select udt_name from information_schema.columns
   where table_schema = 'public' and table_name = $1 and column_name = 'id'`;

// `tabela` vem das listas do próprio daemon (PUSH_TABLES, a `sync_fila`) — não é entrada de usuário; aspas como o `q()` dele.
export function consultaDasLinhasPorId(tabela, tipoDoId, ids) {
  const nome = '"' + String(tabela).replace(/"/g, '') + '"';
  const lista = (ids ?? []).map(String);
  if (tipoDoId === 'uuid') {
    return { texto: `select * from ${nome} where "id" = any($1::uuid[])`, valores: [lista.filter((id) => UUID_CANONICO.test(id))] };
  }
  return { texto: `select * from ${nome} where "id"::text = any($1::text[])`, valores: [lista] };
}
