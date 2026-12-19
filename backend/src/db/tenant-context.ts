// QUAL CAMINHO DE CONEXÃO O PEDIDO USA (AG0, A18, etapa E1). Ver docs/rls-multitenant.md.
//
// O de sempre (o papel da API) ou o caminho com a separação por empresa dentro do banco (o papel sem bypass, pelo
// `PoolComEmpresa`). Desligado por padrão: só vale com as DUAS variáveis —
//  • `DATABASE_URL_RLS`: a conexão do papel sem bypass (sem ela, o caminho nem existe);
//  • `RLS_EMPRESAS`: as empresas que passam por ele, ids separados por vírgula, ou `*` para todas.
// Voltar uma empresa é tirá-la da lista (muda a variável, não o código). As rotinas, o console da distribuição, o sync
// do servidor da loja, os webhooks e as portas de aparelho não passam por aqui: seguem no caminho de sempre (etapa E5).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** As empresas da variável `RLS_EMPRESAS` (`*` = todas). Id torto não entra (e não liga nada). */
export function empresasDoCaminhoComEmpresa(valor: string | undefined): '*' | Set<string> {
  const v = String(valor ?? '').trim();
  if (v === '*') return '*';
  return new Set(
    v
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter((x) => UUID.test(x)),
  );
}

/** O pedido desta empresa passa pelo caminho com a separação no banco? */
export function caminhoComEmpresaPara(tenantId: string | undefined | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!tenantId || !UUID.test(String(tenantId))) return false;
  if (!String(env.DATABASE_URL_RLS ?? '').trim()) return false;
  const lista = empresasDoCaminhoComEmpresa(env.RLS_EMPRESAS);
  return lista === '*' || lista.has(String(tenantId).toLowerCase());
}
