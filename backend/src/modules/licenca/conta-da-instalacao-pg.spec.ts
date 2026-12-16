import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { LicencaService } from './licenca.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A conta que INSTALA ou MOVE o servidor da loja (`provisionamento/instalar`, `provisionamento/verificar` e a re-autorização)
// confere a senha da conta: AG0, A21 (mig 578) — com a MESMA trava do login (o contador da entrada da conta, 10 erradas travam
// 15 minutos) e a errada na auditoria da empresa, que antes não deixava registro.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('conta-da-instalacao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a senha da conta que instala o servidor da loja, com a trava da entrada (Postgres)', () => {
  let pool: Pool;
  let svc: any;
  const T = randomUUID();
  const email = `instala-${T.slice(0, 8)}@exemplo.invalid`;
  let id = '';
  let hash = '';
  const q = async (s: string, p: unknown[] = []) => (await pool.query(s, p)).rows;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    const db = drizzle(pool, { schema });
    svc = new LicencaService(db as any, {} as any, {} as any, new AuditoriaService(db as any));
    await q(`insert into empresa (id, nome) values ($1, 'Empresa que instala')`, [T]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    hash = await bcrypt.hash('senha-da-instalacao', 4);
    [{ id }] = await q(
      `insert into colaborador (tenant_id, nome, funcao_id, email, senha_hash, status) values ($1, 'Dona', $2, $3, $4, 'ativo') returning id`,
      [T, funcao, email, hash],
    );
  });
  afterAll(async () => {
    await q(`delete from senha_tentativa where porta = 'entrada' and chave = $1`, [id]).catch(() => {});
    for (const tabela of ['colaborador', 'funcao']) await q(`delete from ${tabela} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  it('10 senhas erradas travam (a mesma conta do login); na trava a certa ouve a mesma recusa sem ser conferida; passado o prazo, entra e zera', async () => {
    for (let i = 0; i < 10; i++) await expect(svc.contaDaInstalacao(email, `errada-${i}`)).rejects.toThrow('E-mail ou senha inválidos.');
    const comparar = jest.spyOn(bcrypt, 'compare');
    try {
      await expect(svc.contaDaInstalacao(email, 'senha-da-instalacao')).rejects.toThrow('E-mail ou senha inválidos.');
      expect(comparar).toHaveBeenCalledTimes(1);
      expect(comparar.mock.calls[0][1]).not.toBe(hash);
    } finally {
      comparar.mockRestore();
    }
    // A errada agora deixa registro na auditoria da empresa (origem: o instalador), com a contagem e nunca a senha.
    const falhas = await q(`select detalhe, origem from audit_log where tenant_id = $1 and acao = 'login_falhou' order by seq`, [T]);
    expect(falhas).toHaveLength(11);
    expect(falhas.every((f: any) => f.origem === 'instalador')).toBe(true);
    expect(falhas[9].detalhe).toEqual({ erradas: 10, travou: true });
    expect(falhas[10].detalhe).toEqual({ travada: true });
    // É o MESMO contador da entrada da conta (o do login).
    expect((await q(`select erros from senha_tentativa where porta = 'entrada' and chave = $1`, [id]))[0].erros).toBe(10);
    await q(`update senha_tentativa set travada_ate = now() - interval '1 second' where porta = 'entrada' and chave = $1`, [id]);
    expect(await svc.contaDaInstalacao(email, 'senha-da-instalacao')).toMatchObject({ id, tenantId: T, categoria: 'presidente' });
    expect(await q(`select 1 from senha_tentativa where porta = 'entrada' and chave = $1`, [id])).toHaveLength(0);
  });

  it('o e-mail que não existe: a mesma recusa, com o mesmo tempo (uma conferência de mentira), sem registro', async () => {
    const comparar = jest.spyOn(bcrypt, 'compare');
    try {
      await expect(svc.contaDaInstalacao(`ninguem-${T.slice(0, 6)}@exemplo.invalid`, 'qualquer')).rejects.toThrow('E-mail ou senha inválidos.');
      expect(comparar).toHaveBeenCalledTimes(1);
    } finally {
      comparar.mockRestore();
    }
  });
});
