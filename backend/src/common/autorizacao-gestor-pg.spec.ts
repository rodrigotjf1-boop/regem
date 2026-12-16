import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, HttpException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { autorizarPorSenhaDeGestor, conferirSenhaDeGestor, NIVEIS_DA_PLATAFORMA } from './autorizacao-gestor';
import { juntarNaGravacao } from './juntar-na-gravacao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A SENHA DO GESTOR com a trava de quem pede (AG0, A21; mig 578): cancelar, reabrir, despachar sem estações, a sangria, a
// disputa do iFood… — toda porta passa pela `autorizarPorSenhaDeGestor`, que conta as erradas em QUEM PEDE (a pessoa logada ou
// o aparelho): 5 em 15 minutos travam a liberação por senha dele por 15 minutos (423 com o prazo; a senha nem é conferida).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('autorizacao-gestor-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a senha do gestor com a trava de quem pede (Postgres)', () => {
  let pool: Pool;
  let db: any;
  const T = randomUUID();
  const chaves: string[] = [];
  let hashDoGerente = '';
  const q = async (s: string, p: unknown[] = []) => (await pool.query(s, p)).rows;
  const quem = () => {
    const c = randomUUID();
    chaves.push(c);
    return c;
  };

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 25 });
    db = drizzle(pool, { schema });
    await q(`insert into empresa (id, nome) values ($1, 'Empresa da trava do gestor')`, [T]);
    const [{ id: fGerente }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Gerente', 'gerente') returning id`, [T]);
    hashDoGerente = await bcrypt.hash('senha-do-gerente', 4);
    await q(`insert into colaborador (tenant_id, nome, funcao_id, senha_hash, status) values ($1, 'Gil', $2, $3, 'ativo')`, [T, fGerente, hashDoGerente]);
  });
  afterAll(async () => {
    await q(`delete from senha_tentativa where porta = 'confirmacao' and chave = any($1)`, [[...chaves, `empresa:${T}`]]).catch(() => {});
    for (const tabela of ['colaborador', 'funcao']) await q(`delete from ${tabela} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  it('5 senhas erradas de quem pede travam a liberação dele (423, a certa nem é conferida); outra pessoa segue; passado o prazo, a certa libera e zera', async () => {
    const atendente = quem();
    for (let i = 0; i < 5; i++) {
      await expect(autorizarPorSenhaDeGestor(db, T, `errada-${i}`, atendente)).rejects.toThrow(ForbiddenException);
    }
    const comparar = jest.spyOn(bcrypt, 'compare');
    let travada: any;
    try {
      travada = await autorizarPorSenhaDeGestor(db, T, 'senha-do-gerente', atendente).catch((e) => e);
      expect(comparar).not.toHaveBeenCalled();
    } finally {
      comparar.mockRestore();
    }
    expect(travada).toBeInstanceOf(HttpException);
    expect(travada.getStatus()).toBe(423);
    expect(travada.getResponse()).toMatchObject({ code: 'SENHA_TRAVADA' });
    // Outra pessoa da mesma loja não fica travada pelo erro do atendente.
    expect(await autorizarPorSenhaDeGestor(db, T, 'senha-do-gerente', quem())).toMatchObject({ nome: 'Gil' });
    // O prazo passou: a certa libera e a conta de quem pediu zera.
    await q(`update senha_tentativa set travada_ate = now() - interval '1 second' where porta = 'confirmacao' and chave = $1`, [atendente]);
    expect(await autorizarPorSenhaDeGestor(db, T, 'senha-do-gerente', atendente)).toMatchObject({ nome: 'Gil' });
    expect(await q(`select 1 from senha_tentativa where porta = 'confirmacao' and chave = $1`, [atendente])).toHaveLength(0);
  });

  it('a senha em branco é 400 sem contar; o nível que não libera aqui conta como errada; sem quem pede, conta na empresa (nunca em ninguém)', async () => {
    const atendente = quem();
    await expect(autorizarPorSenhaDeGestor(db, T, '', atendente)).rejects.toThrow(BadRequestException);
    expect(await q(`select 1 from senha_tentativa where porta = 'confirmacao' and chave = $1`, [atendente])).toHaveLength(0);
    // A disputa do iFood só aceita presidente e gerente — o gerente passa; a errada conta.
    expect(await autorizarPorSenhaDeGestor(db, T, 'senha-do-gerente', atendente, NIVEIS_DA_PLATAFORMA)).toMatchObject({ nome: 'Gil' });
    await expect(autorizarPorSenhaDeGestor(db, T, 'senha-do-gerente', atendente, ['presidente'])).rejects.toThrow(ForbiddenException);
    expect((await q(`select erros from senha_tentativa where porta = 'confirmacao' and chave = $1`, [atendente]))[0].erros).toBe(1);
    await expect(autorizarPorSenhaDeGestor(db, T, 'errada', null)).rejects.toThrow(ForbiddenException);
    expect((await q(`select erros from senha_tentativa where porta = 'confirmacao' and chave = $1`, [`empresa:${T}`]))[0].erros).toBe(1);
  });

  it('a conferência SEM a trava (a correção do estoque, que tem a régua própria) não conta nada', async () => {
    await expect(conferirSenhaDeGestor(db, T, 'errada')).rejects.toThrow(ForbiddenException);
    expect(await conferirSenhaDeGestor(db, T, 'senha-do-gerente')).toMatchObject({ nome: 'Gil' });
  });

  it('V98: vinte senhas erradas AO MESMO TEMPO de quem já errou 4 — uma só é conferida, as outras ouvem a trava', async () => {
    const kds = `equipamento:${quem()}`;
    chaves.push(kds);
    await q(`insert into senha_tentativa (porta, chave, erros, ultimo_erro_em) values ('confirmacao', $1, 4, now())`, [kds]);
    const desfazer = juntarNaGravacao(pool, 'senha_tentativa', 20, 3000, /^\s*insert\s+into\s+senha_tentativa/i);
    const comparar = jest.spyOn(bcrypt, 'compare');
    let r: PromiseSettledResult<unknown>[];
    try {
      r = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => autorizarPorSenhaDeGestor(db, T, `errada-${i}`, kds)));
      expect(comparar.mock.calls.filter((k) => k[1] === hashDoGerente)).toHaveLength(1);
    } finally {
      comparar.mockRestore();
      desfazer();
    }
    const status = r.map((x) => (x.status === 'rejected' ? (x.reason as HttpException).getStatus() : 200));
    expect(status.filter((s) => s === 403)).toHaveLength(1);
    expect(status.filter((s) => s === 423)).toHaveLength(19);
    expect((await q(`select erros from senha_tentativa where porta = 'confirmacao' and chave = $1`, [kds]))[0].erros).toBe(5);
  });
});
