import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { idEscalaAlocacao } from '../../common/id-deterministico';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { perfilPadrao } from '../../auth/permissoes';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { EscalaController } from './escala.controller';
import { EscalaService } from './escala.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ROTA DAS MARCAS (`GET /escala/regras-das-pessoas`, frente 2 da contratação): quem vê a Escala vê "Menor de 18" e "Em
// admissão" — também a supervisão, que no perfil padrão não tem `escalas.criar` (antes a rota pedia o criar e a supervisão
// levava 403). O `domingoQuinzenal` diz o sexo da pessoa: só vai a quem gera a escala. Sem banco.
describe('GET /escala/regras-das-pessoas: as marcas para quem vê a Escala; o domingo só para quem gera', () => {
  const guarda = new PermissoesGuard(new Reflector());
  const naRota = (user: any) =>
    ({
      getHandler: () => EscalaController.prototype.regrasDasPessoas,
      getClass: () => EscalaController,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    }) as any;
  const quem = (nivel: string, permissoes: any = perfilPadrao(nivel).permissoes) =>
    ({ tenantId: 'empresa-de-teste', categoria: nivel, permissoes }) as any;

  it('a supervisão e a execução (escalas.ver) passam pela porta; sem o ver, 403', () => {
    expect(Reflect.getMetadata(REQUIRE_PERM, EscalaController.prototype.regrasDasPessoas)).toEqual({ modulo: 'escalas', acao: undefined });
    expect(guarda.canActivate(naRota(quem('supervisao')))).toBe(true);
    expect(guarda.canActivate(naRota(quem('execucao')))).toBe(true);
    const semVer = { ...perfilPadrao('execucao').permissoes, escalas: { ver: false, criar: false, editar: false, excluir: false } };
    expect(() => guarda.canActivate(naRota(quem('execucao', semVer)))).toThrow(ForbiddenException);
  });

  it('o domingo a cada 2 semanas só para o presidente e quem tem escalas.criar', async () => {
    const chamadas: unknown[] = [];
    const servico = { regrasDasPessoas: async (...a: unknown[]) => (chamadas.push(a), []) };
    const rota = new EscalaController(servico as any, {} as any);
    await rota.regrasDasPessoas(quem('supervisao'), 'loja-a');
    await rota.regrasDasPessoas(quem('execucao'), 'loja-a');
    await rota.regrasDasPessoas(quem('gerente'), 'loja-a');
    await rota.regrasDasPessoas(quem('presidente', undefined), null);
    expect(chamadas).toEqual([
      ['empresa-de-teste', 'loja-a', { comDomingo: false }],
      ['empresa-de-teste', 'loja-a', { comDomingo: false }],
      ['empresa-de-teste', 'loja-a', { comDomingo: true }],
      ['empresa-de-teste', null, { comDomingo: true }],
    ]);
  });
});

// A ESCALA COM AS 42 HORAS E AS 2 FOLGAS (Emenda Constitucional 141/2026, a partir de 16/12/2026), contra o
// Postgres de verdade: a leitura dos dias da pessoa é SQL escrito à mão (o horário EFETIVO do dia, com a troca
// do dia vencendo o turno) e as recusas têm de sair antes de gravar.
//  - a 6x1 não se gera para dias a partir de 16/12/2026; antes, sim;
//  - a pessoa de OUTRA empresa não entra na escala (nem pelo gerar, nem pela alocação avulsa) e não aparece na lista;
//  - os avisos contam o que a pessoa JÁ tem na escala (outra regra, outro turno, a troca de horário do dia);
//  - a alocação avulsa barra o descanso menor que 11 horas pelo horário trocado do dia, e avisa os 7 dias seguidos;
//  - o sinal do domingo a cada 2 semanas das empregadas (mig 577), que desce da nuvem, muda o aviso dos domingos na loja.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('escala-regras-pg.spec: sem TEST_PG_URL — PULADO');

const T9 = { horaInicio: '08:00', horaFim: '18:00', pausaInicio: '12:00', pausaFim: '13:00' };

descrever('a escala com a jornada de 42 horas (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const service = new EscalaService(drizzle(pool) as any);
  let tenant = '';
  let outraEmpresa = '';
  let loja = '';
  let etiqueta = '';
  let maria = '';
  let joana = '';
  let bia = '';
  let deFora = '';
  let turnoDia = '';
  let turnoNoite = '';
  let turnoCedo = '';

  const um = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0].id as string;
  const pessoa = (empresa: string, unidade: string, nome: string) =>
    um(`insert into colaborador (tenant_id, unidade_id, nome) values ($1, $2, $3) returning id`, [empresa, unidade, nome]);
  const turno = (nome: string, ini: string, fim: string, pi: string | null, pf: string | null) =>
    um(
      `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim, pausa_inicio, pausa_fim)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [tenant, loja, nome, ini, fim, pi, pf],
    );
  // Uma alocação gravada direto (o que a pessoa já tem na escala), com a troca de horário do dia opcional.
  const alocar = async (colab: string, data: string, turnoId: string, horaFimOverride: string | null = null) => {
    await pool.query(
      `insert into escala_alocacao (id, tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id, hora_fim_override)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [idEscalaAlocacao(loja, data, turnoId, colab), tenant, loja, data, turnoId, etiqueta, colab, horaFimOverride],
    );
  };
  const gerar = (dto: Record<string, unknown>) =>
    service.gerarEscala(tenant, {
      colaboradorId: maria,
      etiquetaId: etiqueta,
      jornadaTipo: '5x2',
      ...T9,
      folgasSemana: [0, 6],
      dataInicio: '2027-01-04',
      dataFim: '2027-01-10',
      feriadosFechar: false,
      ...dto,
    } as any);
  const erroDe = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e;
    }
    throw new Error('era para recusar');
  };

  beforeAll(async () => {
    tenant = await um(`insert into empresa (nome) values ('Teste escala 42 horas') returning id`);
    outraEmpresa = await um(`insert into empresa (nome) values ('Teste escala 42 horas (outra)') returning id`);
    loja = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [tenant]);
    const lojaDeFora = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja de fora') returning id`, [outraEmpresa]);
    const setor = await um(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Cozinha') returning id`, [tenant, loja]);
    const funcao = await um(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Cozinheiro 42h', 'execucao') returning id`, [tenant]);
    etiqueta = await um(
      `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'CZ', 1) returning id`,
      [tenant, loja, setor, funcao],
    );
    maria = await pessoa(tenant, loja, 'Maria da escala');
    joana = await pessoa(tenant, loja, 'Joana da escala');
    bia = await pessoa(tenant, loja, 'Bia da escala');
    deFora = await pessoa(outraEmpresa, lojaDeFora, 'Pessoa de outra empresa');
    turnoNoite = await turno('Noite', '18:00', '23:00', null, null);
    turnoDia = await turno('Dia', '08:00', '17:00', '12:00', '13:00');
    turnoCedo = await turno('Cedo', '06:00', '14:00', '10:00', '11:00');
  }, 60000);

  afterAll(async () => {
    // A empresa da escala primeiro: a alocação que aponta a pessoa de fora sai antes dela.
    if (tenant) await pool.query('delete from empresa where id = $1', [tenant]);
    if (outraEmpresa) await pool.query('delete from empresa where id = $1', [outraEmpresa]);
    await pool.end();
    // Apagar a empresa passa por todas as tabelas dela: com outra spec limpando junto, 5 s (o padrão) não bastam.
  }, 60000);

  it('a 6x1 não se gera para dias a partir de 16/12/2026, com o motivo, e nada é gravado', async () => {
    const e: any = await erroDe(gerar({ jornadaTipo: '6x1', folgasSemana: [0], dataInicio: '2026-12-14', dataFim: '2026-12-20' }));
    expect(e).toBeInstanceOf(BadRequestException);
    expect(String(e.message)).toContain('A escala 6x1 não vale a partir de 16/12/2026');
    const { rows } = await pool.query(
      `select count(*)::int as n from escala_regra where tenant_id = $1 and jornada_tipo = '6x1' and data_inicio = '2026-12-14'`,
      [tenant],
    );
    expect(rows[0].n).toBe(0);
  }, 60000);

  it('antes de 16/12/2026 a 6x1 ainda se gera', async () => {
    const r: any = await gerar({ colaboradorId: joana, jornadaTipo: '6x1', folgasSemana: [0], dataInicio: '2026-12-07', dataFim: '2026-12-13' });
    expect(r.criadas).toBe(6);
  }, 60000);

  it('a pessoa de outra empresa não entra pelo gerar nem pela alocação avulsa', async () => {
    const e1: any = await erroDe(gerar({ colaboradorId: deFora }));
    expect(String(e1.message)).toContain('Colaborador inválido para esta empresa');
    const e2: any = await erroDe(
      service.create(tenant, { data: '2027-02-01', turnoId: turnoDia, etiquetaId: etiqueta, colaboradorId: deFora } as any),
    );
    expect(String(e2.message)).toContain('Colaborador inválido para esta empresa');
    const { rows } = await pool.query(
      `select count(*)::int as n from escala_alocacao where colaborador_id = $1 and (data between '2027-01-04' and '2027-01-10' or data = '2027-02-01')`,
      [deFora],
    );
    expect(rows[0].n).toBe(0);
  }, 60000);

  it('a troca de pessoa (PATCH) também recusa quem é de outra empresa, e a linha não muda', async () => {
    await alocar(joana, '2027-02-02', turnoDia);
    const id = idEscalaAlocacao(loja, '2027-02-02', turnoDia, joana);
    const e: any = await erroDe(service.alterar(tenant, id, { colaboradorId: deFora }));
    expect(String(e.message)).toContain('Colaborador inválido para esta empresa');
    const { rows } = await pool.query('select colaborador_id::text as c from escala_alocacao where id = $1', [id]);
    expect(rows[0].c).toBe(joana);
  }, 60000);

  it('a lista da escala não mostra o nome de quem é de outra empresa', async () => {
    // Uma linha antiga que já apontava alguém de fora (antes da conferência): a junção confere a empresa.
    await pool.query(
      `insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id)
       values ($1, $2, '2027-03-01', $3, $4, $5)`,
      [tenant, loja, turnoDia, etiqueta, deFora],
    );
    const linhas: any[] = await service.periodo(tenant, '2027-03-01', '2027-03-01', null);
    expect(linhas).toHaveLength(1);
    expect(linhas[0].colaboradorNome).toBeNull();
  }, 60000);

  it('os avisos contam o que a pessoa já tem, com o horário trocado do dia', async () => {
    // Sábado em outro turno (noite), com a saída trocada para 23:30 só naquele dia: 5h30.
    await alocar(maria, '2027-01-09', turnoNoite, '23:30');
    const r: any = await gerar({});
    expect(r.criadas).toBe(5);
    const msgs = r.avisos.map((a: any) => a.msg).join('\n');
    // 5 dias de 9h (45h) + o sábado com a troca (5h30) = 50h30 — com o turno sem a troca seriam 50h.
    expect(msgs).toContain('Semana de 04/01: 50h30 de trabalho. O limite é 42 horas por semana desde 16/12/2026');
    expect(msgs).toContain('Semana de 04/01: 1 folga.');
    expect(r.avisos.every((a: any) => a.nivel === 'aviso')).toBe(true);
  }, 60000);

  it('a alocação avulsa barra o descanso menor que 11 horas pelo horário trocado do dia', async () => {
    // Joana sai às 23:30 no dia 18 (o turno do dia termina às 17:00, mas o dia foi trocado); entrar às 06:00 do dia 19
    // deixa 6h30 de descanso. Pelo turno sem a troca seriam 13 horas.
    await alocar(joana, '2027-01-18', turnoDia, '23:30');
    const e: any = await erroDe(
      service.create(tenant, { data: '2027-01-19', turnoId: turnoCedo, etiquetaId: etiqueta, colaboradorId: joana } as any),
    );
    expect(e).toBeInstanceOf(BadRequestException);
    expect(String(e.message)).toContain('Descanso de 6h30 entre turnos (dia 18/01) — mínimo 11h.');
  }, 60000);

  it('a alocação avulsa avisa os 7 dias seguidos e a semana sem folga', async () => {
    for (const d of ['2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28', '2027-01-29', '2027-01-30']) await alocar(joana, d, turnoDia);
    const r: any = await service.create(tenant, { data: '2027-01-31', turnoId: turnoDia, etiquetaId: etiqueta, colaboradorId: joana } as any);
    const regras = r.avisos.map((a: any) => a.regra);
    expect(regras).toEqual(expect.arrayContaining(['dias_seguidos', 'folgas']));
    expect(r.avisos.find((a: any) => a.regra === 'folgas').msg).toContain('Semana de 25/01: nenhuma folga.');
  }, 60000);

  it('o dia removido VOLTA ao gerar de novo (o id é a chave), e os avisos contam só o que ficou gravado', async () => {
    // Maria tem 04 a 08/01/2027 do teste dos avisos. Remove-se a terça 05/01 e gera-se a mesma semana de novo.
    const { rows: [dia5] } = await pool.query(
      `select id from escala_alocacao where tenant_id = $1 and colaborador_id = $2 and data = '2027-01-05' and deleted_at is null`,
      [tenant, maria],
    );
    await service.remover(tenant, dia5.id);
    const r: any = await gerar({});
    expect(r.criadas).toBe(1);
    expect(r.puladas).toBe(4);
    const { rows: [volta] } = await pool.query(`select deleted_at, regra_id::text as regra from escala_alocacao where id = $1`, [dia5.id]);
    expect(volta.deleted_at).toBeNull();
    expect(volta.regra).toBe(r.regraId);
  }, 60000);

  it('a alocação avulsa põe de volta a pessoa removida do mesmo dia e turno (antes: o 409 da etiqueta, que não era)', async () => {
    await alocar(joana, '2027-02-03', turnoDia);
    const id = idEscalaAlocacao(loja, '2027-02-03', turnoDia, joana);
    await service.remover(tenant, id);
    const r: any = await service.create(tenant, { data: '2027-02-03', turnoId: turnoDia, etiquetaId: etiqueta, colaboradorId: joana } as any);
    expect(r.id).toBe(id);
    expect(r.deletedAt).toBeNull();
    expect(Array.isArray(r.avisos)).toBe(true);
  }, 60000);

  it('a linha que volta traz a pessoa PEDIDA, mesmo que uma troca de pessoa tenha passado por ela antes de ser removida', async () => {
    // O id é a chave da Joana; a troca põe a Bia na linha sem mudar o id; depois o dia é removido.
    await alocar(joana, '2027-02-22', turnoDia);
    const id = idEscalaAlocacao(loja, '2027-02-22', turnoDia, joana);
    await service.alterar(tenant, id, { colaboradorId: bia });
    await service.remover(tenant, id);
    const r: any = await service.create(tenant, { data: '2027-02-22', turnoId: turnoDia, etiquetaId: etiqueta, colaboradorId: joana } as any);
    expect(r.id).toBe(id);
    expect(r.colaboradorId).toBe(joana);
  }, 60000);

  it('a troca de pessoa confere o dia com o horário TROCADO (a lista mostra 08:00–23:30, não o turno de 17:00)', async () => {
    // O dia 08/02 da Joana termina às 23:30 só naquele dia; a Bia já abre às 06:00 do dia 09.
    await alocar(joana, '2027-02-08', turnoDia, '23:30');
    await alocar(bia, '2027-02-09', turnoCedo);
    const id = idEscalaAlocacao(loja, '2027-02-08', turnoDia, joana);
    const e: any = await erroDe(service.alterar(tenant, id, { colaboradorId: bia }));
    expect(e).toBeInstanceOf(BadRequestException);
    expect(String(e.message)).toContain('Descanso de 6h30 entre turnos (dia 09/02) — mínimo 11h.');
  }, 60000);

  it('o sinal que desceu da nuvem (colaborador_regra_trabalho, mig 577) liga o aviso do 2º domingo; sem a linha, a regra do comércio', async () => {
    // O servidor da loja não tem os dados pessoais (só nuvem): a escala lê só o SINAL, que o pull grava nesta tabela.
    await pool.query(`insert into colaborador_regra_trabalho (id, tenant_id, domingo_quinzenal) values ($1, $2, true)`, [bia, tenant]);
    const domingos = (r: any) => r.avisos.filter((a: any) => a.regra === 'domingo').map((a: any) => a.msg);
    // 03/05/2027 é uma segunda-feira: com a folga na segunda e na terça, os domingos 09/05 e 16/05 são trabalhados.
    const comSinal: any = await gerar({ colaboradorId: bia, folgasSemana: [1, 2], dataInicio: '2027-05-03', dataFim: '2027-05-16' });
    expect(domingos(comSinal)).toEqual([
      '2 domingos seguidos sem folga (09/05 e 16/05). Para as empregadas, a folga cai num domingo pelo menos 1 vez a cada 2 semanas (CLT, art. 386; Portaria 2.041/2026, art. 5º, § 3º).',
    ]);
    // Joana não tem a linha (não informado): os mesmos dois domingos, em outras semanas, não avisam.
    const semSinal: any = await gerar({ colaboradorId: joana, folgasSemana: [1, 2], dataInicio: '2027-06-07', dataFim: '2027-06-20' });
    expect(domingos(semSinal)).toEqual([]);
    // A rota que a tela lê (`escala/regras-das-pessoas`), na loja: o sinal de cada pessoa, sem linha = falso.
    const sinais = new Map((await service.regrasDasPessoas(tenant, loja)).map((r) => [r.colaboradorId, r.domingoQuinzenal]));
    expect([sinais.get(bia), sinais.get(joana), sinais.has(deFora)]).toEqual([true, false, false]);
    // Quem só vê a Escala (sem `escalas.criar`): as marcas da admissão, sem o domingo — o campo nem sai.
    const semDomingo = await service.regrasDasPessoas(tenant, loja, { comDomingo: false });
    expect(semDomingo.find((r) => r.colaboradorId === bia)).toEqual({ colaboradorId: bia, menor18: false, admissaoPendente: false });
    expect(semDomingo.some((r) => 'domingoQuinzenal' in r)).toBe(false);
    expect(semDomingo.map((r) => r.colaboradorId)).toEqual((await service.regrasDasPessoas(tenant, loja)).map((r) => r.colaboradorId));
  }, 60000);

  it('a troca de horário de um dia confere as 11 horas com o dia seguinte (antes, passava sem conferir)', async () => {
    await alocar(joana, '2027-02-15', turnoDia);
    await alocar(joana, '2027-02-16', turnoCedo);
    const id = idEscalaAlocacao(loja, '2027-02-15', turnoDia, joana);
    const e: any = await erroDe(service.editarHorario(tenant, id, { escopo: 'dia', horaFim: '23:30' }));
    expect(e).toBeInstanceOf(BadRequestException);
    expect(String(e.message)).toContain('Descanso de 6h30 entre turnos (dia 16/02) — mínimo 11h.');
    const { rows } = await pool.query('select hora_fim_override from escala_alocacao where id = $1', [id]);
    expect(rows[0].hora_fim_override).toBeNull();
    // Uma troca que cabe passa e devolve os avisos.
    const ok: any = await service.editarHorario(tenant, id, { escopo: 'dia', horaFim: '18:00' });
    expect(ok.atualizadas).toBe(1);
    expect(Array.isArray(ok.avisos)).toBe(true);
  }, 60000);
});
