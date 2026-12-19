import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { hojeISO, somarDias } from '../../common/data';
import { segundaDaSemana } from '../../common/regras-escala';
import { ModuloService } from '../modulo/modulo.service';
import { VagaCltService } from './vaga-clt.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A vaga CLT que nasce da Escala (frente 1 da contratação, mig 581) contra Postgres de verdade: a detecção do turno sem
// pessoa que se repete (4 semanas sim, 3 não, buraco no meio não, a semana corrente e a anterior, duas lojas, duas
// empresas, o que deixou de repetir fecha), a prova de desempenho por contagem (V166), a conferência repetida no servidor
// ao publicar (V74), o duplo toque (V149), outra loja e outra empresa (404) e a 12x36 sem o acordo (400). As tabelas são
// @cloud-only (o banco do CI é de loja): a spec aplica a cadeia com a trava da empresa (ERR-329, ERR-377). A 438 (a fila
// do aviso) fica de fora: nada aqui a lê.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('vaga-clt-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

/** Conta as instruções que o serviço manda ao banco (dentro e fora da transação) — a prova do V166, sem relógio. */
function contarInstrucoes(db: any) {
  let n = 0;
  const embrulhar = (alvo: any): any =>
    new Proxy(alvo, {
      get(o, k) {
        const v = o[k];
        if (k === 'execute') return (...a: any[]) => ((n += 1), v.apply(o, a));
        if (k === 'transaction') return (fn: any, ...r: any[]) => v.call(o, (tx: any) => fn(embrulhar(tx)), ...r);
        return typeof v === 'function' ? v.bind(o) : v;
      },
    });
  return { db: embrulhar(db), quantas: () => n, zerar: () => void (n = 0) };
}

descrever('vaga CLT · detecção, conferência e publicação (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: VagaCltService;
  const auditoria: any[] = [];
  const T = randomUUID();
  const T2 = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let lojaC = '';
  let funcaoA = '';
  const turnoDa: Record<string, string> = {};
  const setorDa: Record<string, string> = {};
  const HOJE = hojeISO();
  const SEG = segundaDaSemana(HOJE);
  const gerente = (tenantId = T) => ({ tenantId, colaboradorId: randomUUID(), categoria: 'gerente', nome: 'Ana Gerente' }) as any;

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const aplicar = (arq: string, forcar = false) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        // A 580 e a 581 só rodam se faltar a tabela delas (ERR-451): outra spec da cadeia pode já tê-las aplicado.
        const r: any =
          !forcar && (await migrationJaCriada(c, arq)) ? { pulada: true } : await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });

  /** As datas das semanas pedidas (0 = esta, −1 = a anterior…) nos dias da semana pedidos (1 = segunda … 7 = domingo). */
  const datas = (semanas: number[], dows: number[]) => semanas.flatMap((w) => dows.map((d) => somarDias(SEG, 7 * w + d - 1)));
  /** Um posto novo (etiqueta) da função na loja. */
  const posto = async (tenant: string, loja: string, funcao: string, sigla: string) =>
    (
      await q(`insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla) values ($1, $2, $3, $4, $5) returning id`, [
        tenant,
        loja,
        setorDa[loja],
        funcao,
        sigla,
      ])
    )[0].id as string;
  /** O posto sem pessoa nas datas (o "vaga aberta" da Escala). */
  const semPessoa = async (tenant: string, loja: string, etiqueta: string, dias: string[]) =>
    q(
      `insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id)
       select $1, $2, d, $3, $4 from unnest($5::date[]) d`,
      [tenant, loja, turnoDa[loja], etiqueta, dias],
    );
  const abertosDo = async (etiqueta: string) =>
    q(`select situacao, dias, semanas, aberto_desde::text as aberto_desde from turno_em_aberto where etiqueta_id = $1 order by criado_em`, [
      etiqueta,
    ]);

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    for (const arq of [
      '389_vagas_e_candidatos.sql',
      '397_candidato_distancia.sql',
      '427_candidato_confirmacao.sql',
      '430_vaga_abertura.sql',
      '580_pre_entrevista.sql',
      '581_vaga_clt.sql',
    ])
      await aplicar(arq);
    const registrar = { registrar: async (e: any) => void auditoria.push(e) } as any;
    svc = new VagaCltService(db, registrar, new ModuloService(db, registrar));
    await q(`insert into empresa (id, nome) values ($1, 'teste vaga clt'), ($2, 'outra empresa da vaga clt')`, [T, T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Burger da Praça') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Burger da Praça · Centro') returning id`, [T]);
    [{ id: lojaC }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Burger da Praça') returning id`, [T2]);
    for (const [t, loja] of [
      [T, lojaA],
      [T, lojaB],
      [T2, lojaC],
    ]) {
      setorDa[loja] = (await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Cozinha') returning id`, [t, loja]))[0].id;
      turnoDa[loja] = (
        await q(
          `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim, pausa_inicio, pausa_fim)
           values ($1, $2, 'Dia', '10:00', '19:00', '14:00', '15:00') returning id`,
          [t, loja],
        )
      )[0].id;
    }
    [{ id: funcaoA }] = await q(`insert into funcao (tenant_id, nome) values ($1, 'Auxiliar de cozinha') returning id`, [T]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of [T, T2]) {
      for (const tab of [
        'turno_em_aberto',
        'vaga',
        'funcao_piso',
        'acordo_coletivo',
        'vaga_pagina',
        'escala_alocacao',
        'colaborador',
        'etiqueta',
        'turno',
        'setor',
        'funcao',
        'modulo_ativacao',
        'unidade',
      ])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(() => {
    auditoria.length = 0;
  });

  it('a 581 é idempotente (a conferência do fim passa de novo)', async () => {
    await expect(aplicar('581_vaga_clt.sql', true)).resolves.toBeDefined(); // forçada: a reaplicação de verdade
  });

  // Os postos de cada caso (um por caso: a detecção roda a loja inteira e cada um confere o seu).
  const E: Record<string, string> = {};
  it('detecta: 4 semanas seguidas (esta incluída) sim; 3 não; buraco no meio não; terminando na anterior sim, há duas não', async () => {
    E.quatro = await posto(T, lojaA, funcaoA, 'AUX1');
    await semPessoa(T, lojaA, E.quatro, datas([-3, -2, -1, 0], [2, 3, 4, 5, 6])); // ter. a sáb.
    E.tres = await posto(T, lojaA, funcaoA, 'AUX2');
    await semPessoa(T, lojaA, E.tres, datas([-2, -1, 0], [2, 3, 4, 5, 6]));
    E.buraco = await posto(T, lojaA, funcaoA, 'AUX3');
    await semPessoa(T, lojaA, E.buraco, datas([-5, -4, -2, -1, 0], [3])); // falta a semana −3
    E.anterior = await posto(T, lojaA, funcaoA, 'AUX4');
    await semPessoa(T, lojaA, E.anterior, datas([-4, -3, -2, -1], [1, 2, 3, 4, 5]));
    E.velho = await posto(T, lojaA, funcaoA, 'AUX5');
    await semPessoa(T, lojaA, E.velho, datas([-6, -5, -4, -3, -2], [1]));
    // O posto COM pessoa não conta (só o sem pessoa vira a faixa).
    E.comPessoa = await posto(T, lojaA, funcaoA, 'AUX6');
    const [{ id: pessoa }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Pessoa de teste') returning id`, [T]);
    await q(
      `insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id)
       select $1, $2, d, $3, $4, $5 from unnest($6::date[]) d`,
      [T, lojaA, turnoDa[lojaA], E.comPessoa, pessoa, datas([-3, -2, -1, 0], [2])],
    );

    const r = await svc.detectar(T, [lojaA]);
    expect(r).toEqual({ abertos: 2, resolvidos: 0 });
    expect(await abertosDo(E.quatro)).toEqual([
      { situacao: 'aberto', dias: ['ter', 'qua', 'qui', 'sex', 'sab'], semanas: 4, aberto_desde: somarDias(SEG, -21) },
    ]);
    expect(await abertosDo(E.anterior)).toEqual([
      { situacao: 'aberto', dias: ['seg', 'ter', 'qua', 'qui', 'sex'], semanas: 4, aberto_desde: somarDias(SEG, -28) },
    ]);
    for (const e of [E.tres, E.buraco, E.velho, E.comPessoa]) expect(await abertosDo(e)).toEqual([]);

    // De novo: nada duplica (o índice parcial segura um aberto por posto e turno — V24).
    expect(await svc.detectar(T, [lojaA])).toEqual({ abertos: 2, resolvidos: 0 });
    expect(Number((await q(`select count(*)::int as n from turno_em_aberto where tenant_id = $1`, [T]))[0].n)).toBe(2);
  });

  it('duas lojas e duas empresas: cada uma só no seu escopo', async () => {
    E.lojaB = await posto(T, lojaB, funcaoA, 'AUXB');
    await semPessoa(T, lojaB, E.lojaB, datas([-3, -2, -1, 0], [6, 7]));
    const [{ id: funcaoC }] = await q(`insert into funcao (tenant_id, nome) values ($1, 'Auxiliar de cozinha') returning id`, [T2]);
    E.lojaC = await posto(T2, lojaC, funcaoC, 'AUXC');
    await semPessoa(T2, lojaC, E.lojaC, datas([-3, -2, -1, 0], [6, 7]));

    // A loja A não mexe na B; a loja de OUTRA empresa passada por engano não entra (o `tenant_id` filtra).
    expect(await svc.detectar(T, [lojaA, lojaC])).toEqual({ abertos: 2, resolvidos: 0 });
    expect(await abertosDo(E.lojaB)).toEqual([]);
    expect(await abertosDo(E.lojaC)).toEqual([]);
    // A empresa inteira: as duas lojas dela (a C é de outra).
    expect(await svc.detectarNaEmpresa(T)).toEqual({ abertos: 3, resolvidos: 0 });
    expect((await abertosDo(E.lojaB)).map((l) => l.dias)).toEqual([['sab', 'dom']]);
    expect(await abertosDo(E.lojaC)).toEqual([]);
    expect(await svc.detectarNaEmpresa(T2)).toEqual({ abertos: 1, resolvidos: 0 });
    expect((await abertosDo(E.lojaC)).map((l) => l.situacao)).toEqual(['aberto']);

    // A tela de uma loja só vê a dela; outra empresa e id inválido não veem nada.
    const a = await svc.turnosEmAberto(T, lojaA);
    expect(a.turnos.map((x: any) => x.unidadeId)).toEqual([lojaA, lojaA]);
    expect(a.turnos[0]).toMatchObject({
      funcao: 'Auxiliar de cozinha',
      semanas: 4,
      entrada: '10:00',
      saida: '19:00',
      pausaInicio: '14:00',
      pausaFim: '15:00',
    });
    const quatro = a.turnos.find((x: any) => x.dias.join() === 'ter,qua,qui,sex,sab');
    expect(quatro).toMatchObject({
      abertoDesde: somarDias(SEG, -21),
      ate: somarDias(SEG, 6),
      diasTexto: 'ter. a sáb.',
      horarioTexto: 'das 10h às 19h',
    });
    expect((await svc.turnosEmAberto(T, lojaC)).turnos).toEqual([]);
    expect((await svc.turnosEmAberto(T, 'nao-e-um-id')).turnos).toEqual([]);
    expect((await svc.turnosEmAberto(T, null)).turnos.length).toBe(3); // presidente na rede: as duas lojas
  });

  it('o módulo de vagas desligado na loja: a faixa some e a detecção não passa por ela', async () => {
    await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, $2, 'vagas', false)`, [T, lojaB]);
    try {
      expect((await svc.turnosEmAberto(T, lojaB)).turnos).toEqual([]);
      expect((await svc.lojasNoEscopo(T, null)).map((l) => l.id)).toEqual([lojaA]);
    } finally {
      await q(`delete from modulo_ativacao where tenant_id = $1 and modulo = 'vagas'`, [T]);
    }
  });

  it('o que deixou de repetir fecha como resolvido (e volta como um aberto NOVO se repetir de novo)', async () => {
    // Alguém foi escalado nas duas últimas semanas do posto da semana anterior: a sequência acabou.
    await q(`update escala_alocacao set deleted_at = now() where etiqueta_id = $1 and data >= $2::date`, [E.anterior, somarDias(SEG, -14)]);
    expect(await svc.detectar(T, [lojaA])).toEqual({ abertos: 1, resolvidos: 1 });
    expect((await abertosDo(E.anterior)).map((l) => l.situacao)).toEqual(['resolvido']);
    await q(`update escala_alocacao set deleted_at = null where etiqueta_id = $1`, [E.anterior]);
    expect(await svc.detectar(T, [lojaA])).toEqual({ abertos: 2, resolvidos: 0 });
    expect((await abertosDo(E.anterior)).map((l) => l.situacao)).toEqual(['resolvido', 'aberto']);
  });

  it('desempenho (V166): o mesmo número de instruções com 1 posto ou com muitos postos em várias lojas', async () => {
    const contado = contarInstrucoes(db);
    const s = new VagaCltService(contado.db, { registrar: async () => {} } as any, new ModuloService(contado.db, {} as any));
    contado.zerar();
    await s.detectarNaEmpresa(T2); // 1 loja, 1 posto
    const poucos = contado.quantas();
    // + 12 postos sem pessoa na loja B (e a loja A com os seus): a contagem não cresce com o tamanho.
    for (let i = 0; i < 12; i++) {
      const e = await posto(T, lojaB, funcaoA, `M${i}`);
      await semPessoa(T, lojaB, e, datas([-3, -2, -1, 0], [1, 2, 3, 4, 5]));
    }
    contado.zerar();
    const r = await s.detectarNaEmpresa(T);
    expect(r.abertos).toBe(15); // loja A: 2; loja B: 1 + 12
    expect(contado.quantas()).toBe(poucos);
    expect(poucos).toBe(4); // as lojas, o módulo, a trava da empresa e a instrução da detecção
  });

  // ── a conferência e a publicação ───────────────────────────────────────────────────────────────────────────────
  const idDoAberto = async (etiqueta: string) =>
    (await q(`select id::text as id from turno_em_aberto where etiqueta_id = $1 and situacao = 'aberto'`, [etiqueta]))[0]?.id as string;
  const vaga5x2 = (turnoEmAbertoId: string, salarioMes: unknown = '2100.00') => ({
    turnoEmAbertoId,
    escala: '5x2',
    dias: ['ter', 'qua', 'qui', 'sex', 'sab'],
    entrada: '10:00',
    saida: '19:00',
    intervaloMin: 60,
    intervaloPago: false,
    salarioMes,
  });

  it('publicar confere DE NOVO no servidor: o piso cadastrado depois da prévia barra a vaga (V74)', async () => {
    const id = await idDoAberto(E.quatro);
    const previa = await svc.conferir(T, lojaA, vaga5x2(id));
    expect(previa.publicavel).toBe(true);
    // Entre a prévia e o "Publicar a vaga", alguém cadastra o piso de R$ 2.300,00 da função.
    const [{ id: piso }] = await q(
      `insert into funcao_piso (tenant_id, unidade_id, funcao_id, valor_mes, vigencia_inicio) values ($1, $2, $3, 2300, $4::date) returning id`,
      [T, lojaA, funcaoA, somarDias(HOJE, -30)],
    );
    const erro: any = await svc.publicar(gerente(), lojaA, vaga5x2(id)).catch((e) => e);
    expect(erro).toBeInstanceOf(BadRequestException);
    expect(erro.getResponse().code).toBe('VAGA_NAO_PASSA');
    expect(erro.getResponse().details.itens.find((i: any) => i.codigo === 'piso')).toMatchObject({ ok: false });
    expect(Number((await q(`select count(*)::int as n from vaga where tenant_id = $1`, [T]))[0].n)).toBe(0);
    expect(auditoria).toEqual([]);
    // O piso que vale é o MAIOR vigente: o de outra loja e o que ainda não começou não contam.
    await q(`update funcao_piso set excluido_em = now() where id = $1`, [piso]);
    await q(
      `insert into funcao_piso (tenant_id, unidade_id, funcao_id, valor_mes, vigencia_inicio) values
         ($1, $2, $3, 9000, $4::date), ($1, $5, $3, 9000, $6::date), ($1, null, $3, 1900, $4::date)`,
      [T, lojaB, funcaoA, somarDias(HOJE, -30), lojaA, somarDias(HOJE, 10)],
    );
    const ok = await svc.conferir(T, lojaA, vaga5x2(id));
    expect(ok.publicavel).toBe(true);
    expect(ok.pisoCentavos).toBe(190_000);
  });

  it('publica: grava a vaga e o turno vira vaga; o duplo toque devolve a mesma (V149); outro corpo, 409', async () => {
    const id = await idDoAberto(E.quatro);
    const r1 = await svc.publicar(gerente(), lojaA, vaga5x2(id));
    expect(r1.repetido).toBe(false);
    expect(r1.vaga).toMatchObject({
      unidadeId: lojaA,
      funcaoNome: 'Auxiliar de cozinha',
      escala: '5x2',
      dias: ['ter', 'qua', 'qui', 'sex', 'sab'],
      entrada: '10:00',
      saida: '19:00',
      salarioMes: 2100,
      pisoMes: 1900,
      origem: 'escala',
      situacao: 'aberta',
      publicadaHoje: true,
      diasTexto: 'ter. a sáb.',
      horarioTexto: 'das 10h às 19h',
    });
    expect(auditoria.map((a) => a.acao)).toEqual(['vaga_clt.publicar']);
    const [t] = await q(`select situacao, vaga_id::text as vaga_id from turno_em_aberto where id = $1`, [id]);
    expect(t).toEqual({ situacao: 'virou_vaga', vaga_id: r1.vaga.id });

    // O duplo toque (o mesmo corpo, o salário como número): a mesma vaga, sem linha a mais nem auditoria.
    auditoria.length = 0;
    const r2 = await svc.publicar(gerente(), lojaA, vaga5x2(id, 2100));
    expect(r2).toEqual({ vaga: r1.vaga, repetido: true });
    expect(auditoria).toEqual([]);
    // Os dois ao mesmo tempo: um grava, o outro devolve a mesma (a linha do turno travada).
    const [a, b] = await Promise.all([svc.publicar(gerente(), lojaA, vaga5x2(id)), svc.publicar(gerente(), lojaA, vaga5x2(id))]);
    expect([a.vaga.id, b.vaga.id]).toEqual([r1.vaga.id, r1.vaga.id]);
    expect(Number((await q(`select count(*)::int as n from vaga where tenant_id = $1`, [T]))[0].n)).toBe(1);

    const outro: any = await svc.publicar(gerente(), lojaA, vaga5x2(id, '2200.00')).catch((e) => e);
    expect(outro).toBeInstanceOf(ConflictException);
    expect(outro.getResponse().code).toBe('TURNO_JA_VIROU_VAGA');

    // A vaga aberta segura a detecção: o posto não volta como turno em aberto.
    await svc.detectar(T, [lojaA]);
    expect((await abertosDo(E.quatro)).map((l) => l.situacao)).toEqual(['virou_vaga']);
    const tela = await svc.turnosEmAberto(T, lojaA);
    expect(tela.turnos.some((x: any) => x.id === id)).toBe(false);
    expect(tela.publicadas.map((v: any) => v.id)).toEqual([r1.vaga.id]);
  });

  it('a vaga PREENCHIDA (o "Contratar" CLT por ela) segura a mesma sequência; a que começa depois volta como turno em aberto', async () => {
    const [{ vaga_id: vagaId }] = await q(`select vaga_id::text as vaga_id from turno_em_aberto where etiqueta_id = $1 and situacao = 'virou_vaga'`, [
      E.quatro,
    ]);
    try {
      // Preenchida hoje: a sequência sem pessoa começou antes (a pessoa nova ainda não entrou na Escala) — nada volta.
      await q(`update vaga set situacao = 'preenchida', fechada_em = clock_timestamp() where id = $1`, [vagaId]);
      await svc.detectar(T, [lojaA]);
      expect((await abertosDo(E.quatro)).map((l) => l.situacao)).toEqual(['virou_vaga']);
      expect((await svc.turnosEmAberto(T, lojaA)).publicadas.map((v: any) => v.id)).not.toContain(vagaId);
      // Preenchida ANTES de a sequência começar (a pessoa saiu e o turno ficou 4 semanas sem gente): volta como aberto novo.
      await q(`update vaga set fechada_em = $2::date - interval '10 days' where id = $1`, [vagaId, somarDias(SEG, -21)]);
      await svc.detectar(T, [lojaA]);
      expect((await abertosDo(E.quatro)).map((l) => l.situacao)).toEqual(['virou_vaga', 'aberto']);
    } finally {
      // Os casos seguintes contam com a vaga aberta e o posto só com a linha que virou vaga.
      await q(`delete from turno_em_aberto where etiqueta_id = $1 and situacao = 'aberto'`, [E.quatro]);
      await q(`update vaga set situacao = 'aberta', fechada_em = null where id = $1`, [vagaId]);
    }
  });

  it('o turno de outra loja ou de outra empresa: 404; campo que a gaveta não manda: 400', async () => {
    const id = await idDoAberto(E.anterior);
    await expect(svc.conferir(T, lojaB, vaga5x2(id))).rejects.toThrow(NotFoundException);
    await expect(svc.publicar(gerente(), lojaB, vaga5x2(id))).rejects.toThrow(NotFoundException);
    await expect(svc.publicar(gerente(T2), null, vaga5x2(id))).rejects.toThrow(NotFoundException);
    await expect(svc.conferir(T, lojaA, { ...vaga5x2(id), situacao: 'preenchida' })).rejects.toThrow(BadRequestException);
    await expect(svc.conferir(T, lojaA, vaga5x2(id, 'dois mil'))).rejects.toThrow(BadRequestException);
    const diaQueNaoExiste = { turnoEmAbertoId: id, escala: '12x36', primeiroDia: '2027-02-30', entrada: '11:00', saida: '23:00', intervaloMin: 60, salarioMes: 2400 };
    await expect(svc.publicar(gerente(), lojaA, diaQueNaoExiste)).rejects.toThrow(BadRequestException); // nunca o 500 do `::date`
    expect(Number((await q(`select count(*)::int as n from vaga where turno_em_aberto_id = $1`, [id]))[0].n)).toBe(0);
  });

  it('a 12x36 sem a convenção ou o acordo coletivo: 400 com a lista; com o acordo vigente, publica', async () => {
    const id = await idDoAberto(E.anterior);
    const v12 = {
      turnoEmAbertoId: id,
      escala: '12x36',
      primeiroDia: somarDias(HOJE, 3),
      entrada: '11:00',
      saida: '23:00',
      intervaloMin: 60,
      intervaloPago: false,
      salarioMes: '2400.00',
    };
    const erro: any = await svc.publicar(gerente(), lojaA, v12).catch((e) => e);
    expect(erro).toBeInstanceOf(BadRequestException);
    expect(erro.getResponse().code).toBe('VAGA_NAO_PASSA');
    expect(erro.getResponse().details.itens.find((i: any) => i.codigo === 'acordo_12x36')).toMatchObject({ ok: false });
    // O acordo de OUTRA empresa e o que não permite a 12x36 não valem.
    const pdf = Buffer.from('%PDF-1.4 teste');
    const inserir = (t: string, loja: string | null, permite: boolean) =>
      q(
        `insert into acordo_coletivo (tenant_id, unidade_id, tipo, permite_12x36, vigencia_inicio, arquivo, arquivo_nome, arquivo_bytes, arquivo_sha256)
         values ($1, $2, 'acordo', $3, $4::date, $5, 'acordo.pdf', $6, repeat('a', 64))`,
        [t, loja, permite, somarDias(HOJE, -60), pdf, pdf.length],
      );
    await inserir(T2, lojaC, true);
    await inserir(T, lojaA, false);
    await expect(svc.publicar(gerente(), lojaA, v12)).rejects.toThrow(BadRequestException);
    await inserir(T, null, true); // o da empresa toda vale na loja
    const r = await svc.publicar(gerente(), lojaA, v12);
    expect(r.vaga).toMatchObject({ escala: '12x36', dias: [], primeiroDia: somarDias(HOJE, 3), diasTexto: 'dia sim, dia não' });
  });

  it('a lista de Candidatos: as vagas abertas da loja, com a função da página de vagas quando ela existe', async () => {
    const l1 = await svc.lista(T, lojaA, undefined);
    expect(l1.vagas.map((v: any) => [v.escala, v.funcaoDaPagina])).toEqual([
      ['12x36', null],
      ['5x2', null],
    ]);
    await q(`insert into vaga_pagina (tenant_id, unidade_id, codigo, funcoes) values ($1, $2, $3, $4::jsonb)`, [
      T,
      lojaA,
      `vaga-clt-${randomUUID().slice(0, 8)}`,
      JSON.stringify([{ codigo: 'auxiliar', nome: 'Auxiliar de Cozinha ', aberta: true }]),
    ]);
    expect((await svc.lista(T, lojaA, 'aberta')).vagas.map((v: any) => v.funcaoDaPagina)).toEqual(['auxiliar', 'auxiliar']);
    expect((await svc.lista(T, lojaB, 'aberta')).vagas).toEqual([]);
    expect((await svc.lista(T2, null, 'aberta')).vagas).toEqual([]);
    expect((await svc.lista(T, lojaA, 'fechada')).vagas).toEqual([]);
    await expect(svc.lista(T, lojaA, 'todas')).rejects.toThrow(BadRequestException);
  });
});
