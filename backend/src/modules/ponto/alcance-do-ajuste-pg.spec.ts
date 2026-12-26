import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import * as schema from '../../db/schema';
import { PontoService } from './ponto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DE QUEM É O AJUSTE DO PONTO, contra o Postgres de verdade. O ajuste confere a pessoa na empresa e no alcance de quem ajusta, e a
// marcação na pessoa; e continua valendo o que a tela já oferecia: quem é de outra filial e cobriu um turno aqui, quem saiu da
// empresa e o presidente em "Todas as lojas". A marcação esquecida que a gestão inclui segue a mesma régua; bater o ponto por outra
// pessoa pede só que ela trabalhe na empresa.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('alcance-do-ajuste-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('o alcance do ajuste do ponto (Postgres real)', () => {
  let pool: Pool;
  let ponto: PontoService;
  let centro: string;
  let bairro: string;
  let deOutraEmpresa: string;
  let lojaDeFora: string;
  let quemAjusta: string;
  let n = 0;
  const T = randomUUID();
  const OUTRA = randomUUID();
  const DIA = '2026-12-16';
  const auditoria: any[] = [];
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;

  const pessoa = async (nome: string, loja: string | null, excluida = false, empresa = T): Promise<string> =>
    (await q(`insert into colaborador (tenant_id, nome, unidade_id, deleted_at) values ($1, $2, $3, case when $4 then now() end) returning id::text as id`, [empresa, nome, loja, excluida]))[0].id;
  const marcar = async (quem: string, loja: string, quando: string): Promise<string> =>
    (
      await q(`insert into ponto_marcacao (tenant_id, unidade_id, colaborador_id, nsr, tipo, marcado_em) values ($1, $2, $3, $4, 'saida', $5) returning id::text as id`, [T, loja, quem, ++n, `${quando}:00-03:00`])
    )[0].id;
  async function escalar(quem: string, loja: string, dia: string): Promise<void> {
    const [{ id: setor }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Salão') returning id`, [T, loja]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, 'execucao') returning id`, [T, `Atendente AJ ${++n}`]);
    const [{ id: turno }] = await q(`insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, $3, '08:00', '17:00') returning id`, [T, loja, `Dia AJ ${n}`]);
    const [{ id: etiqueta }] = await q(`insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'AJ', $5) returning id`, [T, loja, setor, funcao, n]);
    await q(`insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, $3, $4, $5, $6)`, [T, loja, dia, turno, etiqueta, quem]);
  }
  const ajustar = (quem: string, atual: string | null, mais: any = {}, autor: string | null = quemAjusta) =>
    ponto.criarAjuste(T, autor, 'gerente', { colaboradorId: quem, data: DIA, tipo: 'abono', minutos: 60, justificativa: 'teste do alcance', ...mais }, atual);
  const recusa = async (p: Promise<any>) => {
    const e: any = await p.then(
      () => null,
      (x) => x,
    );
    return e ? { status: e.getStatus?.(), code: e.getResponse?.().code } : 'passou';
  };
  const gravados = async (quem: string) => Number((await q(`select count(*)::int as n from ponto_ajuste where colaborador_id = $1`, [quem]))[0].n);
  const marcadas = async (quem: string) => Number((await q(`select count(*)::int as n from ponto_marcacao where colaborador_id = $1`, [quem]))[0].n);

  const SEM_PESSOA = { status: 404, code: 'PONTO_SEM_PESSOA' };
  const DE_OUTRA_LOJA = { status: 403, code: 'PONTO_DE_OUTRA_LOJA' };
  const SEM_MARCACAO = { status: 404, code: 'PONTO_SEM_MARCACAO' };
  const SEM_LOJA = { status: 404, code: 'PONTO_SEM_LOJA' };

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 4 });
    const equipamento = randomUUID();
    ponto = new PontoService(
      drizzle(pool, { schema }) as any, { registrar: async (e: any) => void auditoria.push(e) } as any, { resolverPadrao: async () => ({ id: equipamento }) } as any,
      { emit: () => true } as any, null as any, null as any,
    );
    await q(`insert into empresa (id, nome) values ($1, 'teste do alcance do ajuste'), ($2, 'outra empresa do teste do ajuste')`, [T, OUTRA]);
    [{ id: centro }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id::text as id`, [T]);
    [{ id: bairro }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Bairro') returning id::text as id`, [T]);
    [{ id: lojaDeFora }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja de fora') returning id::text as id`, [OUTRA]);
    deOutraEmpresa = await pessoa('Gente de Fora', null, false, OUTRA);
    quemAjusta = await pessoa('Rui Gerente', centro);
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, tipo, token) values ($1, $2, $3, 'REP do teste', 'ponto', $4)`, [equipamento, T, centro, `teste-${randomUUID()}`]);
  });
  afterAll(async () => {
    for (const tabela of ['ponto_ajuste', 'ponto_marcacao']) await pool?.query(`delete from ${tabela} where tenant_id = $1`, [T]).catch(() => undefined);
    await pool?.end();
  });
  beforeEach(() => {
    auditoria.length = 0;
  });

  it('a pessoa da loja em uso e a sem loja no cadastro: passa, com quem fez na linha e na trilha', async () => {
    for (const quem of [await pessoa('Ana Centro', centro), await pessoa('Bia Sem Loja', null)]) {
      const linha: any = await ajustar(quem, centro);
      expect(linha).toMatchObject({ colaboradorId: quem, tipo: 'abono', minutos: 60, autorId: quemAjusta });
    }
    expect(auditoria.map((a) => [a.acao, a.atorId])).toEqual([['criou_ajuste_ponto', quemAjusta], ['criou_ajuste_ponto', quemAjusta]]);
  });

  it('a pessoa de outra empresa e o id que não existe: 404, e nada é gravado', async () => {
    for (const quem of [deOutraEmpresa, randomUUID()]) for (const atual of [centro, null]) expect(await recusa(ajustar(quem, atual))).toEqual(SEM_PESSOA);
    expect(await gravados(deOutraEmpresa)).toBe(0);
    expect(auditoria).toEqual([]);
  });

  it('a pessoa de outra loja: 403 sem o nome dela; com marcação ou escala aqui perto do dia, passa', async () => {
    const caio = await pessoa('Caio Bairro', bairro);
    const e: any = await ajustar(caio, centro).catch((x) => x);
    expect([e.getStatus(), e.getResponse().code]).toEqual([403, 'PONTO_DE_OUTRA_LOJA']);
    expect(e.getResponse().message).not.toContain('Caio');
    expect(await gravados(caio)).toBe(0);

    // cobriu um turno aqui: a saída da madrugada é do dia seguinte ao da jornada
    await marcar(caio, centro, '2026-12-17T02:40');
    expect(await recusa(ajustar(caio, centro))).toBe('passou');
    // duas semanas antes ele não esteve aqui, e a marcação na loja dele não conta
    await marcar(caio, bairro, '2026-12-02T08:00');
    expect(await recusa(ajustar(caio, centro, { data: '2026-12-02' }))).toEqual(DE_OUTRA_LOJA);

    const davi = await pessoa('Davi Bairro', bairro);
    await escalar(davi, centro, DIA);
    expect(await recusa(ajustar(davi, centro))).toBe('passou');
    expect(await recusa(ajustar(davi, centro, { data: '2026-12-19' }))).toEqual(DE_OUTRA_LOJA);
  });

  it('a escala apagada não abre o alcance', async () => {
    const edu = await pessoa('Edu Bairro', bairro);
    await escalar(edu, centro, DIA);
    await q(`update escala_alocacao set deleted_at = now() where colaborador_id = $1`, [edu]);
    expect(await recusa(ajustar(edu, centro))).toEqual(DE_OUTRA_LOJA);
  });

  it('quem saiu da empresa: só no dia em que esteve nesta loja; o presidente em "Todas", sempre', async () => {
    const fabi = await pessoa('Fabi Saiu', centro, true);
    expect(await recusa(ajustar(fabi, centro))).toEqual(DE_OUTRA_LOJA);
    await marcar(fabi, centro, `${DIA}T17:00`);
    expect(await recusa(ajustar(fabi, centro))).toBe('passou');
    expect(await recusa(ajustar(fabi, null, { data: '2026-11-02' }))).toBe('passou');
  });

  it('o presidente em "Todas as lojas" alcança qualquer pessoa da empresa; o perfil sem loja nenhuma, ninguém', async () => {
    const gil = await pessoa('Gil Bairro', bairro);
    expect(await recusa(ajustar(gil, null))).toBe('passou');
    const hugo = await pessoa('Hugo Sem Loja', null);
    for (const quem of [gil, hugo]) expect(await recusa(ajustar(quem, NIL_UUID))).toEqual(DE_OUTRA_LOJA);
    expect(await gravados(hugo)).toBe(0);
  });

  it('a marcação a desconsiderar é da própria pessoa: a de outra pessoa e a que não existe dão 404', async () => {
    const iris = await pessoa('Íris Centro', centro);
    const joao = await pessoa('João Centro', centro);
    const dela = await marcar(iris, centro, `${DIA}T17:00`);
    const desconsiderar = (quem: string, marcacaoId: string) => ajustar(quem, centro, { tipo: 'desconsideracao', minutos: undefined, marcacaoId });
    expect(await recusa(desconsiderar(joao, dela))).toEqual(SEM_MARCACAO);
    expect(await recusa(desconsiderar(iris, randomUUID()))).toEqual(SEM_MARCACAO);
    expect([await gravados(iris), await gravados(joao)]).toEqual([0, 0]);
    expect(await desconsiderar(iris, dela)).toMatchObject({ tipo: 'desconsideracao', marcacaoId: dela });
  });

  it('o dia que não existe no calendário: 400, sem chegar ao banco', async () => {
    const kaua = await pessoa('Kauã Centro', centro);
    expect(await recusa(ajustar(kaua, centro, { data: '2026-02-30' }))).toEqual({ status: 400, code: 'PONTO_DIA_INVALIDO' });
  });

  it('a sessão de suporte da DMS grava sem o id de colaborador, e a trilha também', async () => {
    const lia = await pessoa('Lia Centro', centro);
    expect(await ajustar(lia, centro, {}, null)).toMatchObject({ autorId: null });
    expect(auditoria).toMatchObject([{ acao: 'criou_ajuste_ponto', atorId: null }]);
  });

  describe('a marcação esquecida que a gestão inclui', () => {
    const incluir = (quem: string, atual: string | null, mais: any = {}, autor: string | null = quemAjusta) =>
      ponto.incluirMarcacao(T, autor, 'gerente', { colaboradorId: quem, tipo: 'saida', marcadoEm: '2026-12-17T02:40:00-03:00', justificativa: 'esqueceu de bater', ...mais }, atual);

    it('segue a régua do ajuste, no dia da marcação: a pessoa da loja e quem foi escalado aqui passam; a de fora, não', async () => {
      const malu = await pessoa('Malu Centro', centro);
      expect(await incluir(malu, centro)).toMatchObject({ colaboradorId: malu, unidadeId: centro, tipo: 'saida' });
      for (const atual of [centro, null]) expect(await recusa(incluir(deOutraEmpresa, atual))).toEqual(SEM_PESSOA);
      const nilo = await pessoa('Nilo Bairro', bairro);
      expect(await recusa(incluir(nilo, centro))).toEqual(DE_OUTRA_LOJA);
      // o turno foi no dia 16, e a saída que faltou é da madrugada do 17
      await escalar(nilo, centro, DIA);
      expect(await recusa(incluir(nilo, centro))).toBe('passou');
      expect(await recusa(incluir(nilo, centro, { marcadoEm: '2026-12-21T17:00:00-03:00' }))).toEqual(DE_OUTRA_LOJA);
      expect([await marcadas(deOutraEmpresa), await marcadas(nilo)]).toEqual([0, 1]);
      expect(auditoria.map((a) => a.acao)).toEqual(['incluiu_marcacao', 'incluiu_marcacao']);
    });

    it('a loja que vem no corpo é da empresa, e o dia existe no calendário', async () => {
      const olga = await pessoa('Olga Sem Loja', null);
      expect(await recusa(incluir(olga, null, { unidadeId: lojaDeFora }))).toEqual(SEM_LOJA);
      expect(await recusa(incluir(olga, null, { marcadoEm: '2026-02-30T08:00:00-03:00' }))).toEqual({ status: 400, code: 'PONTO_DIA_INVALIDO' });
      expect(await marcadas(olga)).toBe(0);
      expect(await incluir(olga, null, { unidadeId: bairro })).toMatchObject({ unidadeId: bairro });
    });

    it('a sessão de suporte da DMS grava sem o id de colaborador, e a trilha também', async () => {
      const pia = await pessoa('Pia Centro', centro);
      await incluir(pia, centro, {}, null);
      expect(await q(`select registrado_por_id, origem from ponto_marcacao where colaborador_id = $1`, [pia])).toEqual([{ registrado_por_id: null, origem: 'ajuste' }]);
      expect(auditoria).toMatchObject([{ acao: 'incluiu_marcacao', atorId: null }]);
    });
  });

  it('bater o ponto por outra pessoa: só de quem trabalha nesta empresa, também em outra filial; o próprio ponto segue como sempre', async () => {
    const bater = (mais: any, atual: string | null = centro) => ponto.marcar(T, quemAjusta, 'gerente', { tipo: 'entrada', ...mais }, 'web', undefined, atual);
    const saiu = await pessoa('Rita Saiu', centro, true);
    for (const colaboradorId of [deOutraEmpresa, saiu, randomUUID()]) expect(await recusa(bater({ colaboradorId }))).toEqual(SEM_PESSOA);
    expect(await recusa(bater({ unidadeId: lojaDeFora }, null))).toEqual(SEM_LOJA);
    expect([await marcadas(deOutraEmpresa), await marcadas(saiu), await marcadas(quemAjusta)]).toEqual([0, 0, 0]);
    const saulo = await pessoa('Saulo Bairro', bairro);
    expect(await bater({ colaboradorId: saulo })).toMatchObject({ colaboradorId: saulo, unidadeId: centro });
    expect(await bater({})).toMatchObject({ colaboradorId: quemAjusta, unidadeId: centro });
  });
});
