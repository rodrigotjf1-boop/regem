import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { LINHAS_NOVAS_POR_DIA, RelatoDaTelaService } from './relato-da-tela.service';
import { apagarEsquemaDeTeste, comTravaDaEmpresa } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O relato da política de segurança da tela (A33; mig 587 `@cloud-only`) contra o Postgres de verdade. A tabela é só da
// nuvem: num schema próprio, como a spec do vigia — o banco do CI é de loja e não a tem.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('relato-da-tela-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');
const relato = (pagina: string, bloqueado: string, diretiva = 'script-src-elem') => ({
  'csp-report': { 'document-uri': `https://app.dmsregem.com${pagina}`, 'effective-directive': diretiva, 'blocked-uri': bloqueado },
});

descrever('o relato da política de segurança da tela (Postgres)', () => {
  const SCHEMA = `teste_relato_da_tela_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public` });
  const svc = new RelatoDaTelaService(drizzle(pool) as any);
  const q = async (s: string, p: unknown[] = []) => (await pool.query(s, p)).rows;

  beforeAll(async () => {
    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '587_relato_da_politica_da_tela.sql'), 'utf8')));
    // A migration é idempotente: de novo, sem erro.
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '587_relato_da_politica_da_tela.sql'), 'utf8')));
  });
  afterAll(async () => {
    await pool.query(apagarEsquemaDeTeste(SCHEMA));
    await pool.end();
  });

  it('conta por dia, diretiva, origem e página; o código do link não chega à tabela', async () => {
    expect(await svc.registrar(relato('/c/CodigoSecreto1', 'https://cdn.exemplo.com/a.js?t=1'), '2026-12-18')).toBe(1);
    expect(await svc.registrar(relato('/c/OutroCodigo2', 'https://cdn.exemplo.com/b.js'), '2026-12-18')).toBe(1);
    expect(await svc.registrar(relato('/painel', 'inline', 'script-src-attr'), '2026-12-18')).toBe(1);
    const linhas = await q(`select dia::text, diretiva, bloqueado, pagina, contagem from csp_relato order by pagina`);
    expect(linhas).toEqual([
      { dia: '2026-12-18', diretiva: 'script-src-elem', bloqueado: 'https://cdn.exemplo.com', pagina: '/c', contagem: 2 },
      { dia: '2026-12-18', diretiva: 'script-src-attr', bloqueado: 'inline', pagina: '/painel', contagem: 1 },
    ]);
    const texto = JSON.stringify(await q(`select * from csp_relato`));
    expect(texto).not.toMatch(/CodigoSecreto1|OutroCodigo2|a\.js|t=1/);
  });

  it('o lote da Reporting API com o mesmo relato repetido grava uma linha com a soma (sem o erro do on conflict)', async () => {
    const item = {
      type: 'csp-violation',
      body: { documentURL: 'https://app.dmsregem.com/kds', effectiveDirective: 'connect-src', blockedURL: 'https://x.exemplo.com/y' },
    };
    expect(await svc.registrar([item, item, item], '2026-12-18')).toBe(1);
    const [l] = await q(`select contagem from csp_relato where pagina = '/kds'`);
    expect(l.contagem).toBe(3);
  });

  it('o corpo que não é relato não grava nada e não dá erro', async () => {
    const antes = (await q(`select count(*)::int n from csp_relato`))[0].n;
    expect(await svc.registrar({ qualquer: 'coisa' }, '2026-12-18')).toBe(0);
    expect(await svc.registrar(null, '2026-12-18')).toBe(0);
    expect((await q(`select count(*)::int n from csp_relato`))[0].n).toBe(antes);
  });

  it('o teto de linhas novas por dia: passou dele, chave nova fica de fora e a que existe segue contando', async () => {
    const dia = '2026-12-19';
    await q(
      `insert into csp_relato (dia, diretiva, bloqueado, pagina, contagem)
       select $1::date, 'img-src', 'https://h' || g || '.exemplo.com', '/c', 1 from generate_series(1, $2::int) g`,
      [dia, LINHAS_NOVAS_POR_DIA],
    );
    expect(await svc.registrar(relato('/c/x', 'https://nova.exemplo.com/z', 'img-src'), dia)).toBe(0);
    expect(await svc.registrar(relato('/c/x', 'https://h1.exemplo.com/z', 'img-src'), dia)).toBe(1);
    const [n] = await q(`select count(*)::int n from csp_relato where dia = $1`, [dia]);
    expect(n.n).toBe(LINHAS_NOVAS_POR_DIA);
    const [h1] = await q(`select contagem from csp_relato where dia = $1 and bloqueado = 'https://h1.exemplo.com'`, [dia]);
    expect(h1.contagem).toBe(2);
    // O dia seguinte começa do zero.
    expect(await svc.registrar(relato('/c/x', 'https://nova.exemplo.com/z', 'img-src'), '2026-12-20')).toBe(1);
  });
});
