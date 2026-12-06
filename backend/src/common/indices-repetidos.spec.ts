import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

// VARREDURA: nenhuma migration cria uma CÓPIA de um índice que outra já cria (DES-R1-22 da auditoria de Desempenho, rodada 1,
// 05/12/2026). Três pares viviam no banco — a 218 repetia o (tenant_id, status) da comanda da 020, a 274 o (tenant_id,
// telefone, tipo) do extrato do cashback da 078 e a 139 o índice ÚNICO da instância do WhatsApp da 081. A cópia não ajuda
// leitura nenhuma (o planejador usa uma só) e toda gravação na tabela paga as duas árvores. As três migrations não criam mais
// a cópia (a loja reaplica todas — ERR-640) e a 556 tira as que já existem.
//
// No banco montado pelas migrations (TEST_PG_URL — no CI, o banco de LOJA com `apply-all-local`), procura dois índices da
// mesma tabela com a MESMA definição (só o nome muda). Só entram índices cujo nome aparece numa migration: o que uma spec cria
// para o próprio teste fica de fora (o banco do CI é dividido entre as suítes).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('indices-repetidos.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const PASTA = join(__dirname, '..', '..', '..', 'database', 'migrations');

function nomesDeIndiceNasMigrations(): Set<string> {
  const nomes = new Set<string>();
  const re = /create\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?("?)([a-z0-9_]+)\1/gi;
  for (const arq of readdirSync(PASTA).filter((f) => /^\d{3}_.*\.sql$/.test(f))) {
    const texto = readFileSync(join(PASTA, arq), 'utf8');
    for (const m of texto.matchAll(re)) nomes.add(m[2].toLowerCase());
  }
  return nomes;
}

descrever('nenhuma migration cria a cópia de um índice que outra já cria (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  afterAll(() => pool.end());

  it('a leitura das migrations acha os índices (guarda contra a expressão quebrar calada)', () => {
    const nomes = nomesDeIndiceNasMigrations();
    expect(nomes.size).toBeGreaterThan(300);
    expect(nomes.has('idx_comanda_tenant')).toBe(true);
    expect(nomes.has('idx_audit_producao_ficha')).toBe(true);
  });

  it('nenhum par de índices da mesma tabela com a mesma definição', async () => {
    const nomes = nomesDeIndiceNasMigrations();
    const { rows } = await pool.query(`
      with d as (
        select i.indrelid::regclass::text as tabela, c.relname as indice,
               regexp_replace(pg_get_indexdef(i.indexrelid), '^CREATE (UNIQUE )?INDEX \\S+ ON ', 'CREATE \\1INDEX ON ') as def
          from pg_index i
          join pg_class c on c.oid = i.indexrelid
          join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema()
      )
      select a.tabela, a.indice as a, b.indice as b, a.def
        from d a
        join d b on a.tabela = b.tabela and a.def = b.def and a.indice < b.indice
       order by a.tabela, a.indice`);
    const repetidos = rows
      .filter((r: any) => nomes.has(String(r.a).toLowerCase()) && nomes.has(String(r.b).toLowerCase()))
      .map((r: any) => `${r.tabela}: ${r.a} = ${r.b}  (${r.def})`);
    expect(repetidos).toEqual([]);
  });
});
