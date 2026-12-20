import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { AuditoriaService } from '../modules/auditoria/auditoria.service';
import { ColaboradorService } from '../modules/colaborador/colaborador.service';
import { autorizarPorSenhaDeGestor } from '../common/autorizacao-gestor';
import { conferirSenhaDoColaborador } from '../common/senha-do-colaborador';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../common/corrida-de-catalogo';
import { AuthService } from './auth.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A SENHA PROVISÓRIA (mig 593; decisão do dono, 20/12/2026), com os serviços e o Postgres de verdade:
//   • a senha que OUTRA pessoa define (cadastro, edição, "Acesso & senha") não abre sessão: o login responde
//     403 `SENHA_PROVISORIA` e só entra com a senha nova na mesma chamada;
//   • enquanto provisória, ela não libera cancelamento nem autoriza nada;
//   • 123456 só para quem é de execução e entra pelo servidor da loja — na hora de definir e, de novo, na hora de usar;
//   • a senha trocada por um servidor de versão anterior (que não conhece a coluna) deixa de ser provisória sozinha;
//   • a edição de quem não tem usuário salva, e a senha sem usuário nem e-mail é recusada (ERR-1835).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
jest.setTimeout(60_000);
if (!URL_PG) console.warn('senha-provisoria-pg.spec: sem TEST_PG_URL — PULADO');

descrever('a senha provisória com troca no primeiro acesso (Postgres real)', () => {
  let pool: Pool;
  let db: any;
  let auth: AuthService;
  let colab: ColaboradorService;
  const T = randomUUID();
  const funcoes: Record<string, string> = {};
  const perfis: Record<string, string> = {};
  let gestor: any;
  const contas: string[] = [];
  const modoDeAntes = process.env.EDGE_MODE;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const linha = async (id: string) => (await q(`select senha_hash, senha_provisoria_hash from colaborador where id = $1`, [id]))[0];
  const provisoria = async (id: string) => {
    const l = await linha(id);
    return !!l.senha_hash && l.senha_hash === l.senha_provisoria_hash;
  };
  const codigo = (e: any) => (e instanceof HttpException ? (e.getResponse() as any)?.code : undefined);
  const recusa = (p: Promise<unknown>) => p.then(() => { throw new Error('devia recusar'); }, (e) => e);
  const entrar = (usuario: string, senha: string, novaSenha?: string) =>
    auth.login({ identificador: usuario, senha, tenantId: T, ...(novaSenha === undefined ? {} : { novaSenha }) } as any) as Promise<any>;

  async function pessoa(nivel: string, senha?: string) {
    const usuario = `u${randomUUID().slice(0, 8)}`;
    const r = await colab.create(T, { nome: `Pessoa ${usuario}`, usuario, senha, funcaoIds: [funcoes[nivel]] } as any, 'presidente', null, gestor);
    contas.push(r.id);
    return { id: r.id as string, usuario };
  }

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true'; // a loja: quem é de execução entra por aqui
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
    await repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(comTravaDaEmpresa(readFileSync(join(__dirname, '../../../database/migrations/593_senha_provisoria.sql'), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
    auth = new (AuthService as any)(db, new JwtService({ secret: 'segredo-de-teste', signOptions: { expiresIn: '12h' } }), new AuditoriaService(db));
    colab = new ColaboradorService(db, new AuditoriaService(db) as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste da senha provisória')`, [T]);
    await q(`insert into unidade (tenant_id, nome, tipo) values ($1, 'Loja', 'matriz')`, [T]);
    for (const n of ['presidente', 'gerente', 'supervisao', 'execucao']) {
      [{ id: funcoes[n] }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [T, `Função ${n}`, n]);
      [{ id: perfis[n] }] = await q(
        `insert into perfil_acesso (tenant_id, nome, nivel, login_web, permissoes) values ($1, $2, $3, true, '{}'::jsonb) returning id`,
        [T, `Perfil ${n}`, n],
      );
    }
    const [{ id }] = await q(
      `insert into colaborador (tenant_id, nome, funcao_id, perfil_acesso_id, usuario) values ($1, 'Dona da loja', $2, $3, 'dona') returning id`,
      [T, funcoes.presidente, perfis.presidente],
    );
    contas.push(id);
    gestor = { colaboradorId: id, tenantId: T, categoria: 'presidente' };
  });

  afterAll(async () => {
    if (modoDeAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = modoDeAntes;
    await q(`delete from senha_tentativa where chave = any($1)`, [[...contas, `empresa:${T}`]]).catch(() => {});
    for (const tabela of ['colaborador_funcao', 'colaborador', 'perfil_acesso', 'funcao', 'unidade']) {
      await q(`delete from ${tabela} where tenant_id = $1`, [T]).catch(() => {});
    }
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  it('o cadastro com 123456: não abre sessão; com a senha nova, entra; depois só a nova vale', async () => {
    const p = await pessoa('execucao', '123456');
    expect(await provisoria(p.id)).toBe(true);
    const e = await recusa(entrar(p.usuario, '123456'));
    expect(e).toBeInstanceOf(ForbiddenException);
    expect(codigo(e)).toBe('SENHA_PROVISORIA');
    expect(e.message).toMatch(/provisória/);
    // a errada continua sendo só "credenciais inválidas": não conta que a senha é provisória
    expect(await recusa(entrar(p.usuario, '654321', 'minha-senha-9'))).toBeInstanceOf(UnauthorizedException);

    const r = await entrar(p.usuario, '123456', 'minha-senha-9');
    expect(r.access_token).toBeTruthy();
    expect(await linha(p.id)).toMatchObject({ senha_provisoria_hash: null });
    expect((await entrar(p.usuario, 'minha-senha-9')).access_token).toBeTruthy();
    expect(await recusa(entrar(p.usuario, '123456'))).toBeInstanceOf(UnauthorizedException);
    const [a] = await q(`select count(*)::int as n from audit_log where tenant_id = $1 and entidade_id = $2 and acao = 'senha_criada_no_primeiro_acesso'`, [T, p.id]);
    expect(a.n).toBe(1);
  });

  it('a senha nova é conferida antes de gravar: curta, fácil, igual ao usuário ou igual à provisória é recusada e nada muda', async () => {
    const p = await pessoa('execucao', 'primeiro-dia');
    const antes = await linha(p.id);
    for (const ruim of ['abc', '123456', '000000', '987654', p.usuario, 'primeiro-dia']) {
      expect(await recusa(entrar(p.usuario, 'primeiro-dia', ruim))).toBeInstanceOf(BadRequestException);
    }
    expect(await linha(p.id)).toEqual(antes);
    // vazia = não mandou: o pedido da senha nova, não uma recusa dela
    expect(codigo(await recusa(entrar(p.usuario, 'primeiro-dia', '   ')))).toBe('SENHA_PROVISORIA');
  });

  it('dois envios da senha nova ao mesmo tempo: um cria, o outro recebe 409 ou senha inválida — nunca as duas', async () => {
    const p = await pessoa('execucao', '123456');
    const rs = await Promise.allSettled([entrar(p.usuario, '123456', 'senha-da-ana-1'), entrar(p.usuario, '123456', 'senha-da-ana-2')]);
    const ok = rs.filter((r) => r.status === 'fulfilled');
    expect(ok).toHaveLength(1);
    const [ruim] = rs.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ruim.reason instanceof ConflictException || ruim.reason instanceof UnauthorizedException).toBe(true);
    const vale = rs[0].status === 'fulfilled' ? 'senha-da-ana-1' : 'senha-da-ana-2';
    expect(await bcrypt.compare(vale, (await linha(p.id)).senha_hash)).toBe(true);
  });

  it('a senha nova mandada com uma senha que já não é provisória: 409, e a senha não muda', async () => {
    const p = await pessoa('execucao', '123456');
    await entrar(p.usuario, '123456', 'minha-senha-9');
    const e = await recusa(entrar(p.usuario, 'minha-senha-9', 'outra-senha-9'));
    expect(e).toBeInstanceOf(ConflictException);
    expect(codigo(e)).toBe('SENHA_JA_CRIADA');
    expect((await entrar(p.usuario, 'minha-senha-9')).access_token).toBeTruthy();
  });

  it('gestão não recebe senha fácil; o código gerado aparece uma vez e só vale no primeiro acesso', async () => {
    for (const nivel of ['gerente', 'supervisao']) {
      await expect(pessoa(nivel, '123456')).rejects.toThrow(/fácil de adivinhar/);
    }
    const g = await pessoa('gerente');
    await expect(colab.definirSenha(gestor, g.id, { senha: '123456' })).rejects.toThrow(/fácil de adivinhar/);
    await expect(colab.definirSenha(gestor, g.id, { senha: 'qualquer-1', gerar: true })).rejects.toBeInstanceOf(BadRequestException);
    expect((await linha(g.id)).senha_hash).toBeNull();

    const r: any = await colab.definirSenha(gestor, g.id, { gerar: true });
    expect(r.codigo).toMatch(/^\d{8}$/);
    expect(JSON.stringify(r)).not.toMatch(/senhaHash|\$2[aby]\$/);
    expect(await provisoria(g.id)).toBe(true);
    expect(codigo(await recusa(entrar(g.usuario, r.codigo)))).toBe('SENHA_PROVISORIA');
    expect((await entrar(g.usuario, r.codigo, 'senha-da-gerente')).access_token).toBeTruthy();
  });

  it('promovida depois de receber 123456: a provisória fácil não serve mais nem para criar a senha', async () => {
    const p = await pessoa('execucao', '123456');
    await q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [p.id, perfis.gerente]);
    const e = await recusa(entrar(p.usuario, '123456', 'senha-de-quem'));
    expect(e).toBeInstanceOf(ForbiddenException);
    expect(e.message).toMatch(/código novo/);
    expect(await provisoria(p.id)).toBe(true);
  });

  it('a provisória do gerente não libera cancelamento nem autoriza; criada a dele, libera', async () => {
    const g = await pessoa('gerente', 'chegou-hoje');
    contas.push(gestor.colaboradorId);
    const e = await recusa(autorizarPorSenhaDeGestor(db, T, 'chegou-hoje', gestor.colaboradorId));
    expect(codigo(e)).toBe('SENHA_PROVISORIA');
    expect(await conferirSenhaDoColaborador(db, T, g.id, 'chegou-hoje')).toBe(false);
    await entrar(g.usuario, 'chegou-hoje', 'senha-da-gerente-2');
    expect(await autorizarPorSenhaDeGestor(db, T, 'senha-da-gerente-2', gestor.colaboradorId)).toMatchObject({ id: g.id });
    expect(await conferirSenhaDoColaborador(db, T, g.id, 'senha-da-gerente-2')).toBe(true);
  });

  it('a senha trocada por uma versão anterior (só senha_hash) deixa de ser provisória; as de antes da 593 nunca foram', async () => {
    const p = await pessoa('execucao', '123456');
    await q(`update colaborador set senha_hash = $2 where id = $1`, [p.id, await bcrypt.hash('trocada-na-loja', 4)]);
    expect((await entrar(p.usuario, 'trocada-na-loja')).access_token).toBeTruthy();
    const antiga = await pessoa('gerente');
    await q(`update colaborador set senha_hash = $2 where id = $1`, [antiga.id, await bcrypt.hash('senha-antiga', 4)]);
    expect((await entrar(antiga.usuario, 'senha-antiga')).access_token).toBeTruthy();
  });

  it('a própria senha (edição do próprio cadastro) não fica provisória; a de outra pessoa, sim', async () => {
    await colab.update(T, gestor.colaboradorId, { senha: 'senha-da-dona' } as any, gestor);
    expect(await provisoria(gestor.colaboradorId)).toBe(false);
    const p = await pessoa('execucao');
    await colab.update(T, p.id, { senha: '123456' } as any, gestor);
    expect(await provisoria(p.id)).toBe(true);
  });

  it('ERR-1835: quem não tem usuário salva os outros campos; senha sem usuário nem e-mail é recusada', async () => {
    const [{ id }] = await q(
      `insert into colaborador (tenant_id, nome, funcao_id, perfil_acesso_id) values ($1, 'Veio do Contratar', $2, $3) returning id`,
      [T, funcoes.execucao, perfis.execucao],
    );
    contas.push(id);
    const r: any = await colab.update(T, id, { nome: 'Veio do Contratar', usuario: '', email: '', telefone: '21990001234' } as any, gestor);
    expect(r.telefone).toBe('21990001234');
    await expect(colab.update(T, id, { usuario: '', senha: '123456' } as any, gestor)).rejects.toThrow(/usuário \(apelido\) ou e-mail/);
    await expect(colab.definirSenha(gestor, id, { senha: '123456' })).rejects.toThrow(/por onde entrar/);
    expect((await linha(id)).senha_hash).toBeNull();
    // tirar o usuário de quem já tem senha deixaria a pessoa sem por onde entrar
    const p = await pessoa('execucao', '123456');
    await expect(colab.update(T, p.id, { usuario: '' } as any, gestor)).rejects.toThrow(/usuário \(apelido\) ou e-mail/);
  });

  it('a situação da senha vai só para presidente e gerente, e os resumos nunca saem', async () => {
    const p = await pessoa('execucao', '123456');
    const deQuem = async (nivel: string) => (await colab.findAll(T, null, nivel)).find((c: any) => c.id === p.id) as any;
    expect(await deQuem('presidente')).toMatchObject({ temSenha: true, senhaProvisoria: true });
    expect(await deQuem('gerente')).toMatchObject({ temSenha: true, senhaProvisoria: true });
    expect(await deQuem('supervisao')).not.toHaveProperty('senhaProvisoria');
    expect(JSON.stringify(await colab.findAll(T, null, 'presidente'))).not.toMatch(/senhaHash|senhaProvisoriaHash|\$2[aby]\$/);
  });
});
