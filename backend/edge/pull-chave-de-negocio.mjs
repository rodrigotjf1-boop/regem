// O PULL E A CHAVE DE NEGÓCIO (ERR-616, 1.30.16). ESM puro, sem import: o teste avalia este arquivo como texto.
//
// O pull grava a linha da nuvem pelo `id` (upsert `on conflict (id)`). Uma tabela com índice único de NEGÓCIO recusa
// (23505) quando o mesmo fato já existe aqui com outro id — o vínculo produto × fornecedor criado na loja e na nuvem, ou
// recriado depois de excluir. Antes isso caía como "erro duro": a linha era pulada, o cursor andava e o vínculo nunca
// chegava à loja (4 linhas em 25/11/2026). Agora, nessas tabelas, a loja ADOTA o id da nuvem: tira a sua cópia de mesma
// chave e grava a da nuvem. Nada aponta para o id dessas tabelas, e a sessão do daemon é de sync (não gera exclusão).

/** Tabela → as colunas do índice único de negócio (além do `id`). Só entra tabela que ninguém referencia pelo id. */
export const CHAVES_DE_NEGOCIO = {
  item_fornecedor: ['item_id', 'fornecedor_id'],
  // ERR-1316 (04/12/2026): o destino de produção do produto e do setor — tirar e pôr o mesmo KDS na nuvem manda a linha de
  // id novo antes da exclusão da antiga; sem adotar, a loja pulava a nova e a exclusão depois apagava a antiga. O mesmo
  // par na subida: `PAR_UNICO_NO_ENVIO` (sync-config.ts).
  produto_destino_producao: ['produto_id', 'equipamento_id'],
  setor_destino_producao: ['setor_id', 'equipamento_id'],
  // ERR-2034 (20 a 22/12/2026): a função de cada pessoa e o setor de cada função — salvar o cadastro na nuvem apagava os
  // vínculos e criava os mesmos com id novo; a loja recebia o novo antes da exclusão do antigo, pulava o novo (23505) e a
  // exclusão depois apagava o antigo: a pessoa ficava sem a função no servidor da loja.
  colaborador_funcao: ['colaborador_id', 'funcao_id'],
  funcao_setor: ['funcao_id', 'setor_id'],
  // O "Peça também" do produto: a mesma forma, com a ordem na linha — quem muda a ordem recria a linha, e vale a que chega.
  produto_sugestao: ['produto_id', 'sugerido_id'],
};

/**
 * O comando que tira a cópia local de MESMA chave e outro id, para a linha da nuvem entrar — ou null se a tabela não
 * tem chave de negócio aqui ou a linha não traz a chave inteira. Valores por parâmetro ($1 = id da nuvem).
 */
export function sqlAdotarIdDaNuvem(tabela, row) {
  const chave = CHAVES_DE_NEGOCIO[tabela];
  if (!chave || !row || !row.id || chave.some((c) => row[c] === undefined || row[c] === null)) return null;
  const condicao = chave.map((c, i) => `${c} = $${i + 2}`).join(' and ');
  return { text: `delete from ${tabela} where ${condicao} and id <> $1`, values: [row.id, ...chave.map((c) => row[c])] };
}
