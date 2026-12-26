import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { hojeISO, somarDias } from '../../common/data';
import { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { DesligamentoRotinaService } from './desligamento-rotina.service';
import { DesligamentoService } from './desligamento.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DESLIGAMENTO (mig 135), contra o Postgres de verdade:
//  - quem registra: a mesma régua do editar e do excluir de Cadastros (V96) — acima do nível que vale da pessoa, da loja em uso, e
//    nunca sobre si mesmo; nada gravado em nenhuma recusa, nem na escala;
//  - o acesso vai até o último dia: no aviso e na saída com data por vir a pessoa segue ativa, e a rotina encerra depois; a justa
//    causa e a saída de hoje encerram na hora;
//  - o mesmo registro duas vezes (o toque repetido) não reduz a escala duas vezes nem escreve a trilha de novo;
//  - a resposta leva só o que a tela mostra.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('desligamento-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('o desligamento e o fim do acesso (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = new AuditoriaService(db);
  const svc = new DesligamentoService(db, auditoria);
  const rotina = new DesligamentoRotinaService(db, auditoria);
  const q = async (s: string, p: unknown[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const OUTRA = randomUUID();
  const HOJE = hojeISO();
  const pessoas: Record<string, string> = {};
  let lojaA = '';
  let lojaB = '';
  let turno = '';
  let setor = '';
  let funcao = '';
  let vagas = 0;

  const ator = (quem: string, categoria: string, unidadeId: string | null = null): AuthUser =>
    ({ colaboradorId: pessoas[quem], tenantId: T, categoria, unidadeId }) as AuthUser;
  const presidente = () => ator('presidente', 'presidente');
  const gerenteA = () => ator('gerenteA', 'gerente', lojaA);
  const linhaDe = async (quem: string) =>
    (
      await q(
        `select status, desligamento_tipo as tipo, desligamento_data::text as ultimo_dia, aviso_inicio::text as inicio, aviso_fim::text as fim,
                aviso_opcao as opcao, desligamento_motivo as motivo, desligado_em as encerrado
           from colaborador where id = $1`,
        [pessoas[quem]],
      )
    )[0];
  const escalaDe = async (quem: string) =>
    (
      await q(
        `select data::text as dia, coalesce(hora_fim_override::text, '') as fim, deleted_at is not null as fora
           from escala_alocacao where colaborador_id = $1 order by data`,
        [pessoas[quem]],
      )
    ).map((x) => `${x.dia}${x.fora ? ' fora' : ''}${x.fim ? ` ${x.fim}` : ''}`);
  const trilha = async (quem: string, acao = 'desligou_colaborador') =>
    q(`select detalhe, actor_tipo as "quemTipo" from audit_log where tenant_id = $1 and acao = $2 and entidade_id = $3 order by seq`, [T, acao, pessoas[quem]]);
  const pessoa = async (chave: string, perfil: string | null, loja: string | null, tenant = T) => {
    [{ id: pessoas[chave] }] = await q(
      `insert into colaborador (tenant_id, nome, perfil_acesso_id, unidade_id, senha_hash, pin_hash) values ($1, $2, $3, $4, 'resumo-da-senha', 'resumo-do-pin') returning id`,
      [tenant, `Pessoa ${chave}`, perfil, loja],
    );
  };
  // Três dias de escala, numa vaga só da pessoa: hoje, daqui a 10 dias e daqui a 28 (dentro dos últimos 7 de um aviso de 30 que
  // começa hoje).
  const escalar = async (quem: string, dias: number[] = [0, 10, 28]) => {
    const [{ id: etiqueta }] = await q(
      `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'DS', $5) returning id`,
      [T, lojaA, setor, funcao, ++vagas],
    );
    for (const d of dias)
      await q(
        `insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, $3, $4, $5, $6)`,
        [T, lojaA, somarDias(HOJE, d), turno, etiqueta, pessoas[quem]],
      );
  };
  const aoMeioDiaSeguinteDe = (dia: string, minutos = 1) => new Date(new Date(`${somarDias(dia, 1)}T12:00:00-03:00`).getTime() + (30 + minutos) * 60_000);

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'Teste desligamento'), ($2, 'Teste desligamento (outra)')`, [T, OUTRA]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome, tipo) values ($1, 'Loja A', 'matriz') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    const perfil: Record<string, string> = {};
    for (const nivel of ['presidente', 'gerente', 'execucao'])
      [{ id: perfil[nivel] }] = await q(
        `insert into perfil_acesso (tenant_id, nome, nivel, login_web, permissoes) values ($1, $2, $3, true, '{}'::jsonb) returning id`,
        [T, `Perfil ${nivel}`, nivel],
      );
    await pessoa('presidente', perfil.presidente, null);
    await pessoa('socio', perfil.presidente, null);
    await pessoa('presidenteNaLojaA', perfil.presidente, lojaA);
    await pessoa('gerenteA', perfil.gerente, lojaA);
    await pessoa('outroGerenteA', perfil.gerente, lojaA);
    for (const p of ['aviso', 'reduz', 'pediu', 'justa', 'hoje', 'semContador', 'volta', 'fica', 'cai']) await pessoa(p, perfil.execucao, lojaA);
    await pessoa('daLojaB', perfil.execucao, lojaB);
    await pessoa('deFora', null, null, OUTRA);

    [{ id: setor }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Salão') returning id`, [T, lojaA]);
    [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Atendente', 'execucao') returning id`, [T]);
    [{ id: turno }] = await q(
      `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, 'Dia', '08:00', '17:00') returning id`,
      [T, lojaA],
    );
  });

  afterAll(async () => {
    // A trilha da auditoria é só de acréscimo (mig 023): a empresa com trilha fica, como nas outras specs que auditam.
    for (const t of [T, OUTRA]) {
      for (const tabela of ['escala_alocacao', 'etiqueta', 'turno', 'setor', 'contador', 'colaborador', 'perfil_acesso', 'funcao', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });

  it('a régua dos Cadastros: acima do nível da pessoa, da loja em uso e nunca sobre si mesmo; nada gravado na recusa', async () => {
    const JUSTA = { tipo: 'justa_causa' };
    for (const alvo of ['presidenteNaLojaA', 'outroGerenteA'])
      await expect(svc.desligar(gerenteA(), lojaA, pessoas[alvo], JUSTA)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.desligar(gerenteA(), lojaA, pessoas.gerenteA, JUSTA)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.desligar(presidente(), null, pessoas.presidente, JUSTA)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.desligar(gerenteA(), lojaA, pessoas.daLojaB, JUSTA)).rejects.toBeInstanceOf(NotFoundException);
    for (const id of [pessoas.deFora, randomUUID(), 'x', ''])
      await expect(svc.desligar(presidente(), null, id, JUSTA)).rejects.toBeInstanceOf(NotFoundException);
    for (const p of ['presidenteNaLojaA', 'outroGerenteA', 'gerenteA', 'presidente', 'daLojaB', 'deFora'])
      expect(await linhaDe(p)).toMatchObject({ status: 'ativo', tipo: null, encerrado: null });

    // O sócio sai pela mão do outro (sociedade), e a pessoa da loja B, pelo presidente.
    expect((await svc.desligar(presidente(), null, pessoas.socio, JUSTA)).acesso).toBe('encerrado');
    expect((await svc.desligar(presidente(), null, pessoas.daLojaB, JUSTA)).acesso).toBe('encerrado');
  });

  it('no aviso, a escala muda e a pessoa segue ativa até o último dia; a resposta não leva senha nem PIN', async () => {
    await escalar('aviso');
    const r = await svc.desligar(gerenteA(), lojaA, pessoas.aviso, { tipo: 'sem_justa_causa', avisoInicio: HOJE, avisoOpcao: '7dias', avisoDias: 30, motivo: 'quadro menor' });
    const fim = somarDias(HOJE, 29);
    expect(r).toMatchObject({ ok: true, ultimoDia: fim, acesso: 'ate_o_ultimo_dia', jaRegistrado: false, avisoContador: null });
    expect(await linhaDe('aviso')).toMatchObject({ status: 'ativo', ultimo_dia: fim, inicio: HOJE, fim, opcao: '7dias', motivo: 'quadro menor', encerrado: null });
    expect(await escalaDe('aviso')).toEqual([HOJE, somarDias(HOJE, 10), `${somarDias(HOJE, 28)} fora`]);
    expect(JSON.stringify(r)).not.toMatch(/resumo-da|Hash|perfilAcesso/);
    expect(Object.keys(r.colaborador).sort()).toEqual(
      ['avisoFim', 'avisoInicio', 'avisoOpcao', 'desligadoEm', 'desligamentoData', 'desligamentoMotivo', 'desligamentoTipo', 'id', 'nome', 'pontoEnviadoEm', 'status', 'unidadeId'],
    );
    expect(await trilha('aviso')).toMatchObject([{ detalhe: { tipo: 'sem_justa_causa', acesso: 'ate_o_ultimo_dia', desligamentoData: fim } }]);
  });

  it('o mesmo registro duas vezes, até ao mesmo tempo, tira as 2 horas uma vez só', async () => {
    await escalar('reduz', [3]);
    const corpo = { tipo: 'sem_justa_causa', avisoInicio: HOJE, avisoOpcao: '2h', avisoDias: 33 };
    const juntos = await Promise.all([1, 2].map(() => svc.desligar(gerenteA(), lojaA, pessoas.reduz, corpo)));
    expect(juntos.map((x) => x.jaRegistrado).sort()).toEqual([false, true]);
    expect((await svc.desligar(gerenteA(), lojaA, pessoas.reduz, corpo)).jaRegistrado).toBe(true);
    expect(await escalaDe('reduz')).toEqual([`${somarDias(HOJE, 3)} 15:00:00`]);
    expect(await trilha('reduz')).toHaveLength(1);
    // Só o motivo mudou: grava o motivo, e a escala não é reduzida de novo.
    expect((await svc.desligar(gerenteA(), lojaA, pessoas.reduz, { ...corpo, motivo: 'fechou o turno' })).jaRegistrado).toBe(false);
    expect((await linhaDe('reduz')).motivo).toBe('fechou o turno');
    expect(await escalaDe('reduz')).toEqual([`${somarDias(HOJE, 3)} 15:00:00`]);
  });

  it('pediu demissão para daqui a 10 dias: trabalha até lá, e a rotina encerra ao meio-dia seguinte, uma vez', async () => {
    const dia = somarDias(HOJE, 10);
    expect(await svc.desligar(gerenteA(), lojaA, pessoas.pediu, { tipo: 'pedido_demissao', desligamentoData: dia })).toMatchObject({ acesso: 'ate_o_ultimo_dia', ultimoDia: dia });
    expect(await linhaDe('pediu')).toMatchObject({ status: 'ativo', encerrado: null, ultimo_dia: dia });

    // No último dia e na madrugada seguinte (o turno da noite), nada.
    expect(await rotina.umaVolta(new Date(`${dia}T23:50:00-03:00`), T)).toBe(0);
    expect(await rotina.umaVolta(new Date(`${somarDias(dia, 1)}T04:00:00-03:00`), T)).toBe(0);
    expect((await linhaDe('pediu')).status).toBe('ativo');

    expect(await rotina.umaVolta(aoMeioDiaSeguinteDe(dia), T)).toBe(1);
    const depois = await linhaDe('pediu');
    expect(depois.status).toBe('bloqueado');
    expect(depois.encerrado).not.toBeNull();
    expect(await trilha('pediu', 'acesso_encerrado_no_fim_do_contrato')).toMatchObject([
      { quemTipo: 'sistema', detalhe: { tipo: 'pedido_demissao', ultimoDia: dia } },
    ]);
    expect(await rotina.umaVolta(aoMeioDiaSeguinteDe(dia), T)).toBe(0);

    // Voltou a trabalhar e foi liberada em Cadastros: a rotina não bloqueia de novo.
    await q(`update colaborador set status = 'ativo' where id = $1`, [pessoas.pediu]);
    expect(await rotina.umaVolta(aoMeioDiaSeguinteDe(dia), T)).toBe(0);
    expect((await linhaDe('pediu')).status).toBe('ativo');
  });

  it('quem voltou e sai de novo: o encerramento antigo não esconde o novo', async () => {
    await svc.desligar(presidente(), null, pessoas.volta, { tipo: 'acordo', desligamentoData: somarDias(HOJE, -200) });
    expect((await linhaDe('volta')).status).toBe('bloqueado');
    await q(`update colaborador set status = 'ativo' where id = $1`, [pessoas.volta]);
    const dia = somarDias(HOJE, 2);
    await svc.desligar(presidente(), null, pessoas.volta, { tipo: 'pedido_demissao', desligamentoData: dia });
    expect(await linhaDe('volta')).toMatchObject({ status: 'ativo', encerrado: null, ultimo_dia: dia });
    expect(await rotina.umaVolta(aoMeioDiaSeguinteDe(dia), T)).toBe(1);
    expect((await linhaDe('volta')).status).toBe('bloqueado');
  });

  it('a justa causa e a saída de hoje encerram no registro', async () => {
    await escalar('hoje', [0, 5]);
    expect((await svc.desligar(gerenteA(), lojaA, pessoas.justa, { tipo: 'justa_causa', desligamentoData: somarDias(HOJE, 3) })).acesso).toBe('encerrado');
    expect((await svc.desligar(gerenteA(), lojaA, pessoas.hoje, { tipo: 'experiencia' })).acesso).toBe('encerrado');
    for (const p of ['justa', 'hoje']) {
      const g = await linhaDe(p);
      expect(g.status).toBe('bloqueado');
      expect(g.encerrado).not.toBeNull();
    }
    expect(await escalaDe('hoje')).toEqual([`${HOJE} fora`, `${somarDias(HOJE, 5)} fora`]);
  });

  it('a recusa vem antes de tudo, e a trilha que falha desfaz a escala e a pessoa', async () => {
    await escalar('semContador');
    const corpo = { tipo: 'sem_justa_causa', avisoInicio: HOJE, avisoOpcao: '7dias', avisoDias: 30 };
    await expect(svc.desligar(gerenteA(), lojaA, pessoas.semContador, { ...corpo, enviarPonto: true, contadorId: randomUUID() })).rejects.toBeInstanceOf(NotFoundException);
    const semTrilha = new DesligamentoService(db, { registrarNaTransacao: async () => Promise.reject(new Error('a trilha caiu')) } as any);
    await expect(semTrilha.desligar(gerenteA(), lojaA, pessoas.semContador, corpo)).rejects.toThrow('a trilha caiu');
    expect(await linhaDe('semContador')).toMatchObject({ status: 'ativo', tipo: null, ultimo_dia: null });
    expect(await escalaDe('semContador')).toEqual([0, 10, 28].map((d) => somarDias(HOJE, d)));
  });

  it('sem o robô, o ponto não fica como enviado; quem não está saindo a rotina nunca toca', async () => {
    const [{ id: contadorId }] = await q(`insert into contador (tenant_id, nome, whatsapp) values ($1, 'Contador', '2155550100') returning id`, [T]);
    const r = await svc.desligar(gerenteA(), lojaA, pessoas.cai, { tipo: 'acordo', desligamentoData: HOJE, enviarPonto: true, contadorId });
    expect(r.avisoContador).toContain('Sem robô');
    const [g] = await q(`select ponto_enviado_em as em from colaborador where id = $1`, [pessoas.cai]);
    expect(g.em).toBeNull();

    await rotina.umaVolta(new Date(Date.now() + 400 * 86_400_000), T);
    expect(await linhaDe('fica')).toMatchObject({ status: 'ativo', tipo: null, encerrado: null });
    expect((await linhaDe('gerenteA')).status).toBe('ativo');
    expect((await linhaDe('aviso')).status).toBe('bloqueado');
  });

  // AO-4: é o contato que recebe os números da loja. Desligada, tudo como sempre foi.
  it('com a agenda de impostos ligada, o contato do contador não se cadastra nem muda aqui; o nome e o "remover", sim', async () => {
    const era = process.env.AGENDA_OBRIGACOES;
    const salvar = (dto: object) => svc.salvarContador(T, pessoas.presidente, dto);
    const noCadastro = async () => (await q(`select nome, whatsapp, email, ativo from contador where tenant_id = $1 and nome like 'Contábil%' order by created_at`, [T])).map((c) => [c.nome, c.whatsapp, c.email, c.ativo].join(' | '));
    try {
      delete process.env.AGENDA_OBRIGACOES;
      const { id } = await salvar({ nome: 'Contábil', whatsapp: '(21) 5555-0101' });
      const dele = { id, nome: 'Contábil', whatsapp: '(21) 5555-0102', email: 'fiscal@contabil.exemplo' };
      await salvar(dele);
      expect(await noCadastro()).toEqual(['Contábil | (21) 5555-0102 | fiscal@contabil.exemplo | true']);

      process.env.AGENDA_OBRIGACOES = '1';
      for (const muda of [{ nome: 'Contábil B', whatsapp: '(21) 5555-0103' }, { ...dele, whatsapp: '(21) 5555-0103' }, { ...dele, email: 'outro@contabil.exemplo' }, { ...dele, email: undefined }])
        await expect(salvar(muda)).rejects.toMatchObject({ status: 409, response: { code: 'CONTADOR_PEDE_PIN' } });
      expect(await noCadastro()).toEqual(['Contábil | (21) 5555-0102 | fiscal@contabil.exemplo | true']);
      await salvar({ ...dele, nome: 'Contábil da Vila', whatsapp: '+55 21 5555-0102' });
      await svc.removerContador(T, id);
      // Tirado, ele não volta a valer por aqui; e o de outra empresa segue sem ser achado.
      await expect(salvar({ ...dele, nome: 'Contábil da Vila' })).rejects.toMatchObject({ response: { code: 'CONTADOR_PEDE_PIN' } });
      expect(await svc.salvarContador(OUTRA, null, { ...dele, whatsapp: '(21) 5555-0199' })).toBeUndefined();
      expect(await noCadastro()).toEqual(['Contábil da Vila | +55 21 5555-0102 | fiscal@contabil.exemplo | false']);
    } finally {
      if (era === undefined) delete process.env.AGENDA_OBRIGACOES;
      else process.env.AGENDA_OBRIGACOES = era;
    }
  });
});
