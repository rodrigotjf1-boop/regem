import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import {
  devolverTentativa,
  REGUA_DA_CONFIRMACAO,
  REGUA_DA_ENTRADA,
  REGUA_DO_CONSOLE,
  reservarTentativa,
  travadaAteNaPorta,
  zerarTentativas,
  type VezDaSenha,
} from './trava-da-senha';
import { juntarNaGravacao } from './juntar-na-gravacao';
import { comTravaDaEmpresa } from './corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A trava por conta das senhas (AG0, A21 e A22; mig 578) contra o Postgres de verdade: a reserva numa instrução só (V98), o prazo
// que passa sozinho, a janela da confirmação, a devolução da senha certa num passo intermediário e o cruzamento forçado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('trava-da-senha-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG = join(__dirname, '..', '..', '..', 'database', 'migrations');
const INSERT_DA_TRAVA = /^\s*insert\s+into\s+senha_tentativa/i;

descrever('a trava por conta das senhas (Postgres)', () => {
  let pool: Pool;
  let db: any;
  const chaves: string[] = [];
  const novaChave = () => {
    const c = `teste-trava:${randomUUID()}`;
    chaves.push(c);
    return c;
  };
  const linha = async (porta: string, chave: string) =>
    (await pool.query(`select erros, travada_ate, ultimo_erro_em from senha_tentativa where porta = $1 and chave = $2`, [porta, chave])).rows[0];
  const reservadas = (vs: VezDaSenha[]) => vs.filter((v) => v.reservou).length;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 25 });
    db = drizzle(pool);
  });
  afterAll(async () => {
    await pool.query(`delete from senha_tentativa where chave = any($1)`, [chaves]).catch(() => {});
    await pool.end();
  });

  it('a migration é idempotente e a tabela não tem tenant_id: cada lado conta o seu (fora do sincronismo, como a sessao_encerrada)', async () => {
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '578_senha_tentativa.sql'), 'utf8')));
    const cols = (
      await pool.query(
        `select column_name from information_schema.columns where table_schema = current_schema() and table_name = 'senha_tentativa' order by column_name`,
      )
    ).rows.map((r: any) => r.column_name);
    expect(cols).toEqual(['chave', 'erros', 'porta', 'travada_ate', 'ultimo_erro_em']);
    await expect(pool.query(`insert into senha_tentativa (porta, chave) values ('outra', $1)`, [novaChave()])).rejects.toMatchObject({ code: '23514' });
  });

  it('entrada: 10 erradas travam 15 minutos; travada, nada é reservado; o prazo passa sozinho; sem acerto, a próxima errada trava de novo; o acerto zera', async () => {
    const c = novaChave();
    const vezes: VezDaSenha[] = [];
    for (let i = 0; i < 10; i++) vezes.push(await reservarTentativa(db, 'entrada', c, REGUA_DA_ENTRADA));
    expect(vezes.map((v: any) => v.erros)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(vezes.map((v: any) => v.travou)).toEqual([false, false, false, false, false, false, false, false, false, true]);
    // Travada: nada é reservado e o contador não anda.
    const travada = await reservarTentativa(db, 'entrada', c, REGUA_DA_ENTRADA);
    expect(travada.reservou).toBe(false);
    const ate = (travada as any).travadaAte as Date;
    const falta = ate.getTime() - Date.now();
    expect(falta).toBeGreaterThan(14 * 60_000);
    expect(falta).toBeLessThanOrEqual(15 * 60_000 + 5_000);
    expect(Number((await linha('entrada', c)).erros)).toBe(10);
    // O prazo passou: a vez volta — e, sem acerto no meio, a errada seguinte trava outros 15 minutos (a régua da entrada não recomeça sozinha).
    await pool.query(`update senha_tentativa set travada_ate = now() - interval '1 second' where porta = 'entrada' and chave = $1`, [c]);
    const depois = await reservarTentativa(db, 'entrada', c, REGUA_DA_ENTRADA);
    expect(depois).toEqual({ reservou: true, erros: 11, travou: true });
    expect((await reservarTentativa(db, 'entrada', c, REGUA_DA_ENTRADA)).reservou).toBe(false);
    // O acerto (a senha certa da vez reservada) zera tudo.
    await zerarTentativas(db, 'entrada', c);
    expect(await linha('entrada', c)).toBeUndefined();
    expect(await reservarTentativa(db, 'entrada', c, REGUA_DA_ENTRADA)).toEqual({ reservou: true, erros: 1, travou: false });
  });

  it('as portas e as chaves não se misturam: a trava do console não trava a entrada da mesma conta', async () => {
    const c = novaChave();
    for (let i = 0; i < 5; i++) await reservarTentativa(db, 'console', c, REGUA_DO_CONSOLE);
    expect((await reservarTentativa(db, 'console', c, REGUA_DO_CONSOLE)).reservou).toBe(false);
    expect(await reservarTentativa(db, 'entrada', c, REGUA_DA_ENTRADA)).toEqual({ reservou: true, erros: 1, travou: false });
    expect(await reservarTentativa(db, 'console', novaChave(), REGUA_DO_CONSOLE)).toEqual({ reservou: true, erros: 1, travou: false });
  });

  it('confirmação: 5 erradas em 15 minutos travam 15; a errada que vem depois da janela recomeça a conta', async () => {
    const c = novaChave();
    for (let i = 0; i < 4; i++) await reservarTentativa(db, 'confirmacao', c, REGUA_DA_CONFIRMACAO);
    // A última errada foi há 16 minutos: a conta recomeça.
    await pool.query(`update senha_tentativa set ultimo_erro_em = now() - interval '16 minutes' where porta = 'confirmacao' and chave = $1`, [c]);
    expect(await reservarTentativa(db, 'confirmacao', c, REGUA_DA_CONFIRMACAO)).toEqual({ reservou: true, erros: 1, travou: false });
    for (let i = 0; i < 3; i++) await reservarTentativa(db, 'confirmacao', c, REGUA_DA_CONFIRMACAO);
    expect(await reservarTentativa(db, 'confirmacao', c, REGUA_DA_CONFIRMACAO)).toEqual({ reservou: true, erros: 5, travou: true });
    expect((await reservarTentativa(db, 'confirmacao', c, REGUA_DA_CONFIRMACAO)).reservou).toBe(false);
    // O prazo que a TELA mostra (a página da autorização por clique) sai da mesma linha e da mesma hora do banco.
    const ate = await travadaAteNaPorta(db, 'confirmacao', c);
    expect(ate).toBeInstanceOf(Date);
    expect((ate as Date).getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(await travadaAteNaPorta(db, 'entrada', c)).toBeNull();
    expect(await travadaAteNaPorta(db, 'confirmacao', novaChave())).toBeNull();
    await pool.query(`update senha_tentativa set travada_ate = now() - interval '1 second' where porta = 'confirmacao' and chave = $1`, [c]);
    expect(await travadaAteNaPorta(db, 'confirmacao', c)).toBeNull();
  });

  it('devolver: a senha certa num passo intermediário não conta (e tira a trava que a própria vez armou); com outra vez reservada no meio, nada muda', async () => {
    const c = novaChave();
    for (let i = 0; i < 4; i++) await reservarTentativa(db, 'console', c, REGUA_DO_CONSOLE);
    const quinta = await reservarTentativa(db, 'console', c, REGUA_DO_CONSOLE);
    expect(quinta).toEqual({ reservou: true, erros: 5, travou: true });
    await devolverTentativa(db, 'console', c, quinta);
    const l = await linha('console', c);
    expect(Number(l.erros)).toBe(4);
    expect(l.travada_ate).toBeNull();
    // Outra vez reservada depois desta: a devolução atrasada não mexe em nada (a conta recomeça do zero para as duas caberem
    // antes do teto).
    await zerarTentativas(db, 'console', c);
    const a = await reservarTentativa(db, 'console', c, REGUA_DO_CONSOLE);
    expect(await reservarTentativa(db, 'console', c, REGUA_DO_CONSOLE)).toEqual({ reservou: true, erros: 2, travou: false });
    await devolverTentativa(db, 'console', c, a);
    expect(Number((await linha('console', c)).erros)).toBe(2);
  });

  it('V98: vinte pedidos ao MESMO tempo numa conta com 9 erradas — uma vez só é reservada (o contador ingênuo, no mesmo cruzamento, deixa passar todas)', async () => {
    // O controle: ler, decidir e só depois gravar. As vinte leituras acontecem antes de a primeira gravação sair (a barreira
    // segura os inserts até os vinte chegarem): todas veem 9 e destravada — o cruzamento está forçado de verdade.
    const ingenua = async (chave: string): Promise<boolean> => {
      const t = ((await db.execute(sql`select erros, travada_ate from senha_tentativa where porta = 'entrada' and chave = ${chave}`)) as any).rows[0];
      if (t?.travada_ate && new Date(t.travada_ate).getTime() > Date.now()) return false;
      await db.execute(sql`
        insert into senha_tentativa as t (porta, chave, erros, ultimo_erro_em) values ('entrada', ${chave}, 1, now())
        on conflict (porta, chave) do update
           set erros = t.erros + 1, ultimo_erro_em = now(),
               travada_ate = case when t.erros + 1 >= 10 then now() + interval '15 minutes' end`);
      return true;
    };
    const comNove = async () => {
      const c = novaChave();
      await pool.query(`insert into senha_tentativa (porta, chave, erros, ultimo_erro_em) values ('entrada', $1, 9, now())`, [c]);
      return c;
    };

    const cIngenua = await comNove();
    let desfazer = juntarNaGravacao(pool, 'senha_tentativa', 20, 3000, INSERT_DA_TRAVA);
    let rIngenua: boolean[];
    try {
      rIngenua = await Promise.all(Array.from({ length: 20 }, () => ingenua(cIngenua)));
    } finally {
      desfazer();
    }
    expect(rIngenua.filter(Boolean).length).toBeGreaterThan(1);

    const c = await comNove();
    desfazer = juntarNaGravacao(pool, 'senha_tentativa', 20, 3000, INSERT_DA_TRAVA);
    let r: VezDaSenha[];
    try {
      r = await Promise.all(Array.from({ length: 20 }, () => reservarTentativa(db, 'entrada', c, REGUA_DA_ENTRADA)));
    } finally {
      desfazer();
    }
    expect(reservadas(r)).toBe(1);
    expect(r.find((v) => v.reservou)).toEqual({ reservou: true, erros: 10, travou: true });
    for (const v of r.filter((x) => !x.reservou) as any[]) expect(v.travadaAte).toBeInstanceOf(Date);
    expect(Number((await linha('entrada', c)).erros)).toBe(10);
  });
});
