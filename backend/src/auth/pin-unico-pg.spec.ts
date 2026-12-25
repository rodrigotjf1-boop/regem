import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { AuditoriaService } from '../modules/auditoria/auditoria.service';
import { ColaboradorService } from '../modules/colaborador/colaborador.service';
import { OrdemProducaoService } from '../modules/ordem-producao/ordem-producao.service';
import { ProducaoService } from '../modules/producao/producao.service';
import { semSorteio } from '../common/sem-sorteio.teste-spec';
import { AuthService } from './auth.service';
import { PIN_DE_OUTRA_PESSOA, PIN_IGUAL_AO_DE_OUTRA } from './pin-da-empresa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PIN É ÚNICO POR PESSOA NA EMPRESA (A17 do plano de agentes, D-AG-60 A — a variante P1, sem migration), contra o
// Postgres real. O terminal de ponto, o app de atendimento e a assinatura da ordem de produção acham a pessoa pelo PIN; com
// dois iguais na empresa, o PIN não diz de quem é — agora a regra é um PIN por pessoa. Prova-se:
//   • gravar (cadastro novo ou edição) o PIN de outra pessoa da empresa → 409, nada gravado; a excluída não conta;
//   • com dois iguais já gravados (de antes da regra), os três caminhos recusam; trocado o de um, cada um entra com o seu;
//   • dois salvamentos do mesmo PIN ao mesmo tempo → só um passa (a trava da empresa na transação que grava).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pin-unico-pg.spec: sem TEST_PG_URL — PULADO');
// O PIN gravado pelo serviço usa o bcrypt de custo 12 (uns 0,3 s por comparação); a limpeza apaga em cascata.
jest.setTimeout(120_000);

descrever('o PIN é único por pessoa na empresa (Postgres real)', () => {
  let pool: Pool;
  let db: any;
  let auth: AuthService;
  let colaboradores: ColaboradorService;
  let ordens: OrdemProducaoService;
  const jwt = new JwtService({ secret: 'segredo-de-teste', signOptions: { expiresIn: '12h' } });
  const T = randomUUID();
  let loja: string;
  let funcaoGerente: string;
  let funcaoExecucao: string;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const presidente = { categoria: 'presidente' };
  const erro = (p: Promise<unknown>) => p.then(() => null, (e: any) => e);

  /** Uma pessoa gravada DIRETO no banco (como os PINs repetidos de antes da regra), com o bcrypt rápido de teste. */
  async function pessoaDireto(nome: string, pin: string, o: { excluida?: boolean } = {}): Promise<string> {
    const [{ id }] = await q(
      `insert into colaborador (tenant_id, nome, funcao_id, unidade_id, pin_hash, deleted_at) values ($1, $2, $3, $4, $5, $6) returning id`,
      [T, nome, funcaoGerente, loja, await bcrypt.hash(pin, 4), o.excluida ? new Date() : null],
    );
    return id;
  }
  /** Quem (não excluído) tem este PIN no banco, pelo nome. */
  async function comOPin(pin: string): Promise<string[]> {
    const linhas = await q(`select nome, pin_hash from colaborador where tenant_id = $1 and pin_hash is not null and deleted_at is null`, [T]);
    const achadas: string[] = [];
    for (const l of linhas) if (await bcrypt.compare(pin, l.pin_hash)) achadas.push(l.nome);
    return achadas.sort();
  }
  const novo = (nome: string, pin: string) => ({ nome, funcaoId: funcaoExecucao, pin }) as any;
  const aparelho = () => ({ id: randomUUID(), tenantId: T, unidadeId: loja });
  const auditadas = async (acao: string) => q(`select detalhe from audit_log where tenant_id = $1 and acao = $2`, [T, acao]);

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como a NUVEM (o mesmo código roda no servidor da loja)
    pool = new Pool({ connectionString: URL_PG, max: 8 });
    db = drizzle(pool, { schema });
    const auditoria = new AuditoriaService(db);
    auth = new (AuthService as any)(db, jwt, auditoria) as AuthService;
    colaboradores = new ColaboradorService(db, { registrar: async () => undefined } as any);
    ordens = new OrdemProducaoService(db, new ProducaoService(db, { registrar: async () => undefined } as any), { registrar: async () => undefined } as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste do PIN único')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja de teste') returning id`, [T]);
    [{ id: funcaoGerente }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Gerente de teste', 'gerente') returning id`, [T]);
    [{ id: funcaoExecucao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Atendente de teste', 'execucao') returning id`, [T]);
  });

  afterAll(async () => {
    // o registro de auditoria é só de acréscimo: o que o teste gravou nele fica, como nas outras specs
    for (const tabela of ['colaborador_funcao', 'colaborador', 'perfil_acesso', 'funcao', 'unidade'])
      await q(`delete from ${tabela} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  it('cadastro novo com o PIN de outra pessoa: 409 e nada gravado; com outro PIN, cria e entra com ele', async () => {
    await pessoaDireto('Ana', '1111');
    const e = await erro(colaboradores.create(T, novo('Bia', '1111'), 'presidente', loja, presidente));
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.message).toBe(PIN_DE_OUTRA_PESSOA);
    expect(await q(`select 1 from colaborador where tenant_id = $1 and nome = 'Bia'`, [T])).toHaveLength(0);

    const bia: any = await colaboradores.create(T, novo('Bia', '2222'), 'presidente', loja, presidente);
    expect(bia.nome).toBe('Bia');
    const r: any = await auth.pinLogin({ unidadeId: loja, pin: '2222' } as any);
    expect(r.nome).toBe('Bia');
  });

  it('edição com o PIN de outra pessoa: 409 e nada muda (nem o nome mandado junto); o próprio PIN de novo passa', async () => {
    const [{ id: bia, pin_hash: antes }] = await q(`select id, pin_hash from colaborador where tenant_id = $1 and nome = 'Bia'`, [T]);
    const e = await erro(colaboradores.update(T, bia, { nome: 'Bia Nova', pin: '1111' } as any, presidente));
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.message).toBe(PIN_DE_OUTRA_PESSOA);
    const [depois] = await q(`select nome, pin_hash from colaborador where id = $1`, [bia]);
    expect(depois).toEqual({ nome: 'Bia', pin_hash: antes });

    // o PIN que já é dela mesma não é "de outra pessoa"
    await expect(colaboradores.update(T, bia, { pin: '2222' } as any, presidente)).resolves.toMatchObject({ nome: 'Bia' });
  });

  it('a pessoa excluída não conta: o PIN dela fica livre', async () => {
    await pessoaDireto('Saiu', '3333', { excluida: true });
    await expect(colaboradores.create(T, novo('Caio', '3333'), 'presidente', loja, presidente)).resolves.toMatchObject({ nome: 'Caio' });
    expect(await comOPin('3333')).toEqual(['Caio']);
  });

  it('dois PINs iguais já gravados: o ponto, o app de atendimento e a assinatura recusam; trocado o de um, cada um entra com o seu', async () => {
    const duda = await pessoaDireto('Duda', '4444');
    const edu = await pessoaDireto('Edu', '4444');
    const falhasAntes = (await auditadas('pin_falhou')).length;

    const ponto = await erro(auth.pinLogin({ unidadeId: loja, pin: '4444' } as any));
    expect(ponto).toBeInstanceOf(ForbiddenException);
    expect(ponto.message).toBe(PIN_IGUAL_AO_DE_OUTRA);
    const app = await erro(auth.pinLoginNoAparelho(aparelho(), '4444'));
    expect(app).toBeInstanceOf(ForbiddenException);
    expect(app.message).toBe(PIN_IGUAL_AO_DE_OUTRA);
    const assinatura = await erro((ordens as any).validarPin(T, '4444'));
    expect(assinatura).toBeInstanceOf(ForbiddenException);
    expect(assinatura.message).toBe(PIN_IGUAL_AO_DE_OUTRA);

    // a trilha diz QUEM tem o PIN repetido (nunca o PIN) e não conta como falha na trava de tentativas
    const repetidos = await auditadas('pin_repetido');
    expect(repetidos).toHaveLength(2);
    for (const r of repetidos) {
      expect(r.detalhe.pessoas.map((p: any) => p.id).sort()).toEqual([duda, edu].sort());
      expect(semSorteio(r.detalhe)).not.toContain('4444');
    }
    expect(await auditadas('pin_falhou')).toHaveLength(falhasAntes);

    // o gerente troca o PIN de um dos dois: cada um passa a entrar com o seu
    await colaboradores.update(T, edu, { pin: '5555' } as any, presidente);
    expect(((await auth.pinLogin({ unidadeId: loja, pin: '4444' } as any)) as any).nome).toBe('Duda');
    expect(((await auth.pinLogin({ unidadeId: loja, pin: '5555' } as any)) as any).nome).toBe('Edu');
    expect(((await auth.pinLoginNoAparelho(aparelho(), '4444')) as any).nome).toBe('Duda');
    expect(await (ordens as any).validarPin(T, '5555')).toBe(edu);
    // e o PIN errado segue sendo "PIN inválido" (a trava de tentativas de sempre)
    await expect(auth.pinLogin({ unidadeId: loja, pin: '9876' } as any)).rejects.toThrow('PIN inválido');
    expect(await auditadas('pin_falhou')).toHaveLength(falhasAntes + 1);
  });

  it('um cadastro e uma edição com o mesmo PIN ao mesmo tempo: só um passa, e a empresa fica com uma pessoa com ele', async () => {
    const fabi = await pessoaDireto('Fabi', '6161');
    // V72/V98: o teste segura a trava da empresa, as duas gravações ficam presas ATRÁS dela (já passaram da 1ª conferência,
    // que não tem trava) e só então ela se solta — o cruzamento acontece sempre, não por sorte.
    const trava = await pool.connect();
    let presas = false;
    let r: PromiseSettledResult<unknown>[];
    try {
      await trava.query('begin');
      const [{ pid }] = (await trava.query(`select pg_backend_pid() as pid`)).rows;
      await trava.query(`select pg_advisory_xact_lock(hashtext($1), 0)`, [`pin-unico:${T}`]);
      const corrida = Promise.allSettled([
        colaboradores.create(T, novo('Gil', '7777'), 'presidente', loja, presidente),
        colaboradores.update(T, fabi, { pin: '7777' } as any, presidente),
      ]);
      // as duas sessões presas atrás DESTA conexão (`pg_blocking_pids`), nunca "qualquer espera de trava" — o banco do CI
      // é dividido entre as specs (ERR-298). No código sem a trava ninguém fica preso: segue no prazo e as contas abaixo falham.
      const ate = Date.now() + 30_000;
      while (Date.now() < ate) {
        const [{ n }] = await q(`select count(*)::int as n from pg_stat_activity where $1::int = any(pg_blocking_pids(pid))`, [pid]);
        if (n >= 2) {
          presas = true;
          break;
        }
        await new Promise((ok) => setTimeout(ok, 50));
      }
      await trava.query('commit');
      r = await corrida;
    } finally {
      trava.release();
    }
    const recusas = r.filter((x) => x.status === 'rejected').map((x: any) => x.reason);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(recusas).toHaveLength(1);
    expect(recusas[0]).toBeInstanceOf(ConflictException);
    expect(recusas[0].message).toBe(PIN_DE_OUTRA_PESSOA);
    expect(await comOPin('7777')).toHaveLength(1);
    expect(presas).toBe(true);
  });
});
