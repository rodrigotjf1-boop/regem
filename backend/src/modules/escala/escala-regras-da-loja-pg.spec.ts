import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { EscalaRegrasDaLojaController } from './escala-regras-da-loja.controller';
import { EscalaRegrasDaLojaService } from './escala-regras-da-loja.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As regras da escala da loja e a conferência do período (fase E1; mig 604, só nuvem) contra Postgres de verdade: a loja certa
// (a rede sem loja escolhida, a loja de outra empresa), criar, mudar com a versão vista (409 com a de agora), pausar, excluir
// (fica no histórico), o teto por loja, e a conferência — o caso de 21/12 com nomes de mentira (Marta e Rosa nunca folgam
// juntas; a semana 5x2; o dia especial "fechada"; os dias da pessoa em OUTRA loja contam na lei; quem está sem o sexo).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('escala-regras-da-loja-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

const dia = (n: number) => `2027-02-${String(n).padStart(2, '0')}`;

describe('rotas das regras da escala da loja', () => {
  it('só na nuvem e só para o presidente e o gerente', () => {
    expect(Reflect.getMetadata(CLOUD_ONLY, EscalaRegrasDaLojaController)).toBe(true);
    expect(Reflect.getMetadata(ROLES_KEY, EscalaRegrasDaLojaController)).toEqual(['presidente', 'gerente']);
  });
});

descrever('regras da escala da loja · Postgres', () => {
  let pool: Pool;
  let db: any;
  let svc: EscalaRegrasDaLojaService;
  const auditoria: any[] = [];
  const registrar = {
    registrar: async (e: any) => void auditoria.push(e),
    registrarNaTransacao: async (_tx: any, e: any) => void auditoria.push(e),
  } as any;
  const T = randomUUID();
  const T2 = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let lojaFora = '';
  let atendente = '';
  let auxiliar = '';
  const gente: Record<string, string> = {};
  let noiteA = '';
  let noiteB = '';
  const etiquetas: Record<string, string> = {};
  const antes = process.env.EDGE_MODE;

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const existe = async (tabela: string) =>
    (await q(`select to_regclass(current_schema() || '.' || $1) is not null as ok`, [tabela]))[0].ok === true;
  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        if (!(await migrationJaCriada(c, arq))) await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  const presidente = () => ({ tenantId: T, colaboradorId: gente.paulo, categoria: 'presidente', nome: 'Paulo Presidente' }) as any;

  // Um turno da noite de uma pessoa numa loja, num dia de fevereiro. A etiqueta é o posto (AT1, AU1, AU2): só recebe uma pessoa
  // por dia (`uq_escala_etiqueta_dia`), então a Lia, que divide os dias com a Rosa, fica no segundo posto da função dela.
  const alocar = async (pessoa: string, n: number, funcao: 'atendente' | 'auxiliar', loja: 'A' | 'B' = 'A') =>
    q(
      `insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, $3, $4, $5, $6)`,
      [T, loja === 'A' ? lojaA : lojaB, dia(n), loja === 'A' ? noiteA : noiteB, etiquetas[`${funcao}${loja}${pessoa === 'lia' ? 2 : 1}`], gente[pessoa]],
    );

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como nuvem (V44)
    pool = new Pool({ connectionString: URL_PG, application_name: `escala-regras-pg-${process.pid}` });
    db = drizzle(pool, { schema });
    if (!(await existe('colaborador_dados_pessoais'))) await aplicar('576_colaborador_dados_pessoais.sql');
    await aplicar('604_escala_regra_loja.sql');
    svc = new EscalaRegrasDaLojaService(db, registrar);

    await q(`insert into empresa (id, nome) values ($1, 'teste regras da escala'), ($2, 'outra empresa das regras')`, [T, T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id::text as id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Praia') returning id::text as id`, [T]);
    [{ id: lojaFora }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Fora') returning id::text as id`, [T2]);
    [{ id: atendente }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Atendente', 'execucao') returning id::text as id`, [T]);
    [{ id: auxiliar }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Auxiliar', 'execucao') returning id::text as id`, [T]);
    for (const [l, loja] of [['A', lojaA], ['B', lojaB]] as const) {
      const [{ id: setor }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Salão') returning id::text as id`, [T, loja]);
      const [{ id: turno }] = await q(
        `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim, pausa_inicio, pausa_fim)
         values ($1, $2, 'Noite', '19:00', '03:40', '23:00', '00:00') returning id::text as id`,
        [T, loja],
      );
      if (l === 'A') noiteA = turno;
      else noiteB = turno;
      for (const [f, id] of [['atendente', atendente], ['auxiliar', auxiliar]] as const)
        for (const posto of [1, 2])
          [{ id: etiquetas[`${f}${l}${posto}`] }] = await q(
            `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, $5, $6) returning id::text as id`,
            [T, loja, setor, id, f.slice(0, 2).toUpperCase(), posto],
          );
    }
    for (const [k, nome, jornada, sexo] of [
      ['paulo', 'Paulo Presidente', 'outro', null],
      ['marta', 'Marta', '5x2', 'F'],
      ['rosa', 'Rosa', '5x2', 'F'],
      ['lia', 'Lia', '5x2', null],
      ['saiu', 'Bia', '5x2', 'F'],
    ] as const) {
      [{ id: gente[k] }] = await q(
        `insert into colaborador (tenant_id, nome, unidade_id, vinculo, jornada_tipo) values ($1, $2, $3, 'clt', $4) returning id::text as id`,
        [T, nome, lojaA, jornada],
      );
      if (sexo) await q(`insert into colaborador_dados_pessoais (colaborador_id, tenant_id, sexo) values ($1, $2, $3)`, [gente[k], T, sexo]);
    }
    // Semana de 08 a 14/02 (segunda a domingo): Marta folga terça e quinta; Rosa, terça e sexta (folgam juntas na terça 09);
    // Lia trabalha 6 dias (só o domingo de folga) e ainda um turno na loja B na quarta 10 (dois turnos no dia).
    for (const n of [8, 10, 12, 13, 14]) await alocar('marta', n, 'atendente');
    for (const n of [8, 10, 11, 13, 14]) await alocar('rosa', n, 'auxiliar');
    for (const n of [8, 9, 10, 11, 12, 13]) await alocar('lia', n, 'auxiliar');
    await alocar('lia', 10, 'auxiliar', 'B');
    // Antes e depois da semana, todas de 5x2 folgando sábado e domingo (o contexto da conferência).
    for (const p of ['marta', 'rosa', 'lia']) for (const n of [1, 2, 3, 4, 5, 15, 16, 17, 18, 19]) await alocar(p, n, p === 'marta' ? 'atendente' : 'auxiliar');
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    for (const t of [T, T2])
      for (const tab of ['escala_regra_loja', 'escala_alocacao', 'dia_especial', 'horario_especial', 'etiqueta', 'turno', 'setor', 'colaborador_dados_pessoais', 'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
    await pool.query(`delete from empresa where id = any($1::uuid[])`, [[T, T2]]).catch(() => {});
    await pool.end();
  });

  it('a loja das regras: na rede sem loja escolhida pede a loja; a loja de outra empresa não existe', async () => {
    await expect(svc.listar(T, null)).rejects.toMatchObject({ response: { code: 'ESCOLHA_A_LOJA' } });
    await expect(svc.listar(T, lojaFora)).rejects.toBeInstanceOf(NotFoundException);
    const v = await svc.listar(T, lojaA);
    expect(v.loja).toEqual({ id: lojaA, nome: 'Centro' });
    expect(v.regras).toEqual([]);
    expect(v.lei.length).toBeGreaterThan(4);
    expect(v.opcoes.pessoas.map((p) => p.nome)).toEqual(['Bia', 'Lia', 'Marta', 'Paulo Presidente', 'Rosa']);
    expect(v.opcoes.turnos).toEqual([{ id: noiteA, nome: 'Noite', horaInicio: '19:00', horaFim: '03:40' }]);
  });

  it('criar: a regra entra com o resumo e a auditoria; campo a mais e pessoa de fora são recusados', async () => {
    const r = await svc.criar(presidente(), lojaA, {
      tipo: 'nunca_juntas',
      params: { pessoas: [gente.marta, gente.rosa] },
      frase: 'a Marta e a Rosa nunca podem folgar no mesmo dia',
      origem: 'conversa',
    });
    expect(r).toMatchObject({
      tipo: 'nunca_juntas',
      nomeDoTipo: 'Nunca juntas',
      resumo: 'Marta e Rosa · nenhum dia de folga em comum',
      forca: 'obrigatoria',
      situacao: 'valendo',
      frase: 'a Marta e a Rosa nunca podem folgar no mesmo dia',
      origem: 'conversa',
      criadoPorNome: 'Paulo Presidente',
    });
    expect(r.versao).toMatch(/^\d{16}$/);
    expect(auditoria.at(-1)).toMatchObject({ tipo: 'escala', acao: 'criou_regra_da_loja', entidadeId: r.id, unidadeId: lojaA });
    await expect(svc.criar(presidente(), lojaA, { tipo: 'nunca_juntas', params: { pessoas: [gente.marta, gente.rosa] }, cor: 'azul' } as any)).rejects.toMatchObject({
      response: { message: 'Campo que esta rota não tem: cor.' },
    });
    await expect(
      svc.criar(presidente(), lojaA, { tipo: 'nunca_juntas', params: { pessoas: [gente.marta, randomUUID()] } }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // A tela mostrava a loja A e o seletor passou para a B em outra aba (ERR-1018): nada gravado na B.
    await expect(
      svc.criar(presidente(), lojaB, { lojaId: lojaA, tipo: 'dia_fechado', params: { de: dia(24) } }),
    ).rejects.toMatchObject({ response: { code: 'LOJA_MUDOU' } });
    // Só as da loja: a loja B não vê a regra da A.
    expect((await svc.listar(T, lojaB)).regras).toEqual([]);
  });

  it('mudar: só com a versão que a tela mostrou; outra pessoa mudou no meio → 409 com a regra de agora', async () => {
    const [r] = (await svc.listar(T, lojaA)).regras;
    const mudada = await svc.mudar(presidente(), lojaA, r.id, { versao: r.versao, situacao: 'pausada' });
    expect(mudada.situacao).toBe('pausada');
    expect(mudada.versao).not.toBe(r.versao);
    expect(auditoria.at(-1)).toMatchObject({ acao: 'pausou_regra_da_loja', entidadeId: r.id });
    await expect(svc.mudar(presidente(), lojaA, r.id, { versao: r.versao, situacao: 'valendo' })).rejects.toMatchObject({
      response: { code: 'REGRA_MUDOU', atual: { situacao: 'pausada', versao: mudada.versao } },
    });
    await expect(svc.mudar(presidente(), lojaA, r.id, { versao: mudada.versao, tipo: 'dia_fechado' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.mudar(presidente(), lojaB, r.id, { versao: mudada.versao, situacao: 'valendo' })).rejects.toBeInstanceOf(NotFoundException);
    const volta = await svc.mudar(presidente(), lojaA, r.id, { versao: mudada.versao, situacao: 'valendo' });
    expect(volta.situacao).toBe('valendo');
  });

  it('conferir: a semana de 08 a 14/02 — a lei (os dias da pessoa em outra loja contam), as regras e quem está sem o sexo', async () => {
    await svc.criar(presidente(), lojaA, { tipo: 'tipo_escala', params: { pessoas: 'todas', tipo: '5x2' } });
    const r = await svc.conferir(T, lojaA, dia(8), dia(14));
    const juntas = r.regras.find((x) => x.tipo === 'nunca_juntas')!;
    expect(juntas.ocorrencias).toEqual([
      { data: dia(9), pessoas: expect.arrayContaining([gente.marta, gente.rosa]), msg: 'terça 09/02: folgam juntas Marta e Rosa.' },
    ]);
    const tipo = r.regras.find((x) => x.tipo === 'tipo_escala')!;
    expect(tipo.ocorrencias.map((o) => o.msg)).toEqual(['Lia: na semana de 08/02, 6 dias de trabalho; a 5x2 pede 5.']);
    // A lei: a Lia com dois turnos no mesmo dia (a loja B entrou na conta) e os dias que passam do contrato.
    const lia = r.lei.find((p) => p.nome === 'Lia');
    expect(lia).toBeDefined();
    expect(r.semSexo.map((p) => p.nome)).toEqual(['Lia']);
    expect(r.pessoas[gente.marta]).toBe('Marta');
    expect(r.resumo).toMatchObject({ pessoas: 3, regrasNaoCumpridas: 2, tudoCerto: false });
  });

  it('conferir: o dia especial "fechada" não conta como folga em comum', async () => {
    await q(
      `insert into horario_especial (id, tenant_id, unidade_id, data, nome, funcionamento, conjunto) values ($1, $2, $3, $4, 'Reforma', 'fechada', 'todos')`,
      [randomUUID(), T, lojaA, dia(9)],
    );
    const r = await svc.conferir(T, lojaA, dia(8), dia(14));
    expect(r.fechados).toEqual([dia(9)]);
    expect(r.regras.find((x) => x.tipo === 'nunca_juntas')).toMatchObject({ cumprida: true, total: 0 });
    await q(`delete from horario_especial where tenant_id = $1`, [T]);
  });

  it('conferir: as férias do calendário da Escala não contam como folga, e o turno dentro delas aparece', async () => {
    await q(`insert into dia_especial (tenant_id, colaborador_id, data, data_fim, tipo, nome) values ($1, $2, $3, $4, 'ferias', 'Férias')`, [T, gente.rosa, dia(8), dia(14)]);
    const r = await svc.conferir(T, lojaA, dia(8), dia(14));
    const ferias = r.regras.find((x) => x.nomeDoTipo === 'Férias')!;
    expect(ferias).toMatchObject({ cumprida: false, total: 5 });
    expect(ferias.ocorrencias[0]).toMatchObject({ data: dia(8), pessoas: [gente.rosa] });
    // De férias a semana toda, ela não "folga junto" com ninguém nem deve os 5 dias da 5x2.
    expect(r.regras.find((x) => x.tipo === 'nunca_juntas')).toMatchObject({ cumprida: true });
    expect(r.regras.find((x) => x.tipo === 'tipo_escala')!.ocorrencias.map((o) => o.msg)).toEqual(['Lia: na semana de 08/02, 6 dias de trabalho; a 5x2 pede 5.']);
    // Sem turno dentro das férias, elas não viram linha na lista.
    await q(`update dia_especial set data = $2, data_fim = $3 where tenant_id = $1`, [T, dia(12), dia(12)]);
    expect((await svc.conferir(T, lojaA, dia(8), dia(14))).regras.map((x) => x.nomeDoTipo)).not.toContain('Férias');
    await q(`delete from dia_especial where tenant_id = $1`, [T]);
  });

  it('quem saiu da loja: a regra que cita a pessoa continua na lista com o nome, pausa sem recusa e não aceita pôr de novo', async () => {
    const r = await svc.criar(presidente(), lojaA, { tipo: 'preferencia', params: { colaboradorId: gente.saiu, oQue: 'folgar_em', dias: [3] } });
    expect(r.forca).toBe('preferencia');
    await q(`update colaborador set desligado_em = now() where id = $1`, [gente.saiu]);
    const naLista = (await svc.listar(T, lojaA)).regras.find((x) => x.id === r.id)!;
    expect(naLista.resumo).toBe('Bia (saiu) · folga de preferência na quarta');
    expect((await svc.listar(T, lojaA)).opcoes.pessoas.map((p) => p.nome)).not.toContain('Bia (saiu)');
    const pausada = await svc.mudar(presidente(), lojaA, r.id, { versao: r.versao, situacao: 'pausada' });
    expect(pausada).toMatchObject({ situacao: 'pausada', params: { colaboradorId: gente.saiu, dias: [3] } });
    await expect(
      svc.mudar(presidente(), lojaA, r.id, { versao: pausada.versao, params: { colaboradorId: gente.saiu, oQue: 'folgar_em', dias: [4] } }),
    ).rejects.toMatchObject({ response: { message: 'A pessoa não é desta loja.' } });
    await svc.excluir(presidente(), lojaA, r.id, pausada.versao);
  });

  it('conferir: o período errado e o longo demais são recusados', async () => {
    await expect(svc.conferir(T, lojaA, '2027-02-30', dia(14))).rejects.toMatchObject({ response: { code: 'PERIODO_INVALIDO' } });
    await expect(svc.conferir(T, lojaA, dia(14), dia(8))).rejects.toMatchObject({ response: { code: 'PERIODO_INVALIDO' } });
    await expect(svc.conferir(T, lojaA, '2027-01-01', '2027-06-30')).rejects.toMatchObject({ response: { code: 'PERIODO_LONGO' } });
  });

  it('excluir: pede a versão vista e tira a regra da lista e da conferência', async () => {
    const [r] = (await svc.listar(T, lojaA)).regras;
    await expect(svc.excluir(presidente(), lojaA, r.id, undefined)).rejects.toMatchObject({ response: { code: 'SEM_VERSAO' } });
    await expect(svc.excluir(presidente(), lojaA, r.id, '1')).rejects.toBeInstanceOf(ConflictException);
    await svc.excluir(presidente(), lojaA, r.id, r.versao);
    expect((await svc.listar(T, lojaA)).regras.map((x) => x.id)).not.toContain(r.id);
    expect((await q(`select deleted_at is not null as ok from escala_regra_loja where id = $1`, [r.id]))[0].ok).toBe(true);
    expect((await svc.conferir(T, lojaA, dia(8), dia(14))).regras.map((x) => x.tipo)).toEqual(['tipo_escala']);
  });

  it('o teto de regras por loja', async () => {
    await q(
      `insert into escala_regra_loja (tenant_id, unidade_id, tipo, params)
       select $1, $2, 'dia_fechado', '{"de":"2027-03-01","ate":null}'::jsonb from generate_series(1, 200)`,
      [T, lojaB],
    );
    await expect(svc.criar(presidente(), lojaB, { tipo: 'dia_fechado', params: { de: '2027-03-02' } })).rejects.toMatchObject({
      response: { code: 'LIMITE_DE_REGRAS' },
    });
  });
});
