import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';

// SÓ PARA AS SPECS com Postgres (não roda sozinho: o jest pega só `.spec.ts`). A 644 tem duas partes: a do papel avulso, com o arquivo e o advogado, que toda bancada com o
// pacote precisa ter, e a da pasta do fiscal, que pede as tabelas da fiscalização. Aqui sai só a primeira, do próprio arquivo da migration, depois da 642.

const migration = (nome: string): string => readFileSync(join(__dirname, '../../../../database/migrations', `${nome}.sql`), 'utf8').replace(/\r\n/g, '\n');
/** O contato do advogado, como a 621 o escreve. */
const DO_ADVOGADO = /create table if not exists advogado \([\s\S]*?\n\);/.exec(migration('621_certidoes_e_caixas'))![0];
const inteira = migration('644_pasta_da_fiscalizacao');
const partes = inteira.split(/^-- ===== .+ =====$/m);
if (partes.length !== 4 || !partes[1].includes('pacote_recado_de_fora') || partes[1].includes('fiscalizacao_')) throw new Error('a 644 mudou de forma: confira os títulos das partes');

export const SO_O_PAPEL_COM_ARQUIVO = `set local lock_timeout = '5s';\n${partes[1]}`;

export async function aplicarOPapelComArquivo(pool: Pool): Promise<void> {
  await repetirNaCorridaDeCatalogo(async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(comTravaDaEmpresa(`${SO_O_PAPEL_COM_ARQUIVO}\n${DO_ADVOGADO}`));
      await c.query('commit');
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  });
}
