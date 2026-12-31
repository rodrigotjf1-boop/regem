import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { VencimentoRegrasService } from './vencimento-regras.service';
import { AJUDA_DA_CIDADE, FRASE_SEM_REGRA, situacaoDaRegra, somarMeses } from './vencimento-regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Vencimentos, fase V3 (mig 605, só nuvem) contra Postgres de verdade: a migration duas vezes e a carga (cada regra com a
// fonte, e a que ninguém leu sem data), o que o banco recusa, a situação do SQL igual à regra pura (V74), criar / mudar /
// conferir com a auditoria NA transação e a versão lida (409), e a loja: a cidade pela configuração fiscal ou pelo cardápio,
// a regra que vale, a folga que a loja escolheu que nunca muda, e o papel reservado fora do gerente.
//
// A tabela é da DISTRIBUIÇÃO (sem empresa): só esta spec escreve nela, no Acre (AC) e em papéis que a carga não usa — os
// outros arquivos dividem o banco (V6). A carga se confere com o "hoje" do dia dela, nunca com o do relógio (V46).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('vencimento-regras-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
const DIA_DA_CARGA = '2026-12-21';

class RegrasDeTeste extends VencimentoRegrasService {
  dia = DIA_DA_CARGA;
  protected hoje() {
    return this.dia;
  }
}

descrever('regras por cidade · V3 (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let regras: RegrasDeTeste;
  let loja: VencimentosService;
  let HOJE = '';
  const T = randomUUID(); // uma loja só
  const T2 = randomUUID(); // duas lojas
  let lojaA = '';
  let lojaB = '';
  let lojaC = '';
  const tecnico = { sub: randomUUID(), nome: 'Técnico de teste', perfil: 'tecnico' };
  const outro = { sub: randomUUID(), nome: 'Outra pessoa', perfil: 'diretoria' };
  const presidente = (t = T) => ({ tenantId: t, colaboradorId: null, categoria: 'presidente', nome: 'Presidente de teste' }) as any;
  const gerente = (t = T) => ({ tenantId: t, colaboradorId: null, categoria: 'gerente', nome: 'Gerente de teste' }) as any;

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const aplicar = (arq: string, forcar = false) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        if (forcar || !(await migrationJaCriada(c, arq))) await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  /** As regras desta spec: as do Acre e as dos papéis que a carga não usa. */
  const limparRegras = async () => {
    await q(`delete from distribuicao_auditoria where alvo in (select id::text from vencimento_regra where uf = 'AC' or tipo in ('gas', 'curso_cozinha', 'mesa_calcada', 'ecad', 'vale_limite'))`);
    await q(`delete from vencimento_regra where uf = 'AC' or tipo in ('gas', 'curso_cozinha', 'mesa_calcada', 'ecad', 'vale_limite')`);
  };
  const trilha = (id: string) => q(`select acao, usuario_id::text as quem, detalhe from distribuicao_auditoria where alvo = $1 order by criado_em, id`, [id]);
  const erroDe = (p: Promise<any>): Promise<any> => p.then(() => null, (e) => e);
  const RIO_BRANCO = { abrangencia: 'cidade', uf: 'AC', codigoMunicipio: '1200401', municipio: 'Rio Branco' };
  const NORMA = { norma: 'Norma de teste 1/2026', normaUrl: 'https://exemplo.gov.br/norma' };
  /** Cria e confere no "hoje" do teste (`dia`). */
  const conferida = async (dto: any, dia = HOJE) => {
    const r: any = await regras.criar({ ...NORMA, ...dto }, tecnico);
    const antes = regras.dia;
    regras.dia = dia;
    try {
      return (await regras.conferir(r.id, { versao: r.versao }, tecnico)) as any;
    } finally {
      regras.dia = antes;
    }
  };

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    // A auditoria do console (mig 123) é só da nuvem: o banco do CI é de loja, e ela só existe se uma spec a cria. Sem esta
    // linha, a spec passava no CI por sorte (outra spec da mesma parte a criava antes) e caía sozinha (ERR-329).
    await aplicar('123_distribuicao_auth.sql');
    await aplicar('602_vencimentos.sql');
    // Duas vezes, forçada: a migration é idempotente.
    await aplicar('605_vencimento_regra_cidade.sql', true);
    await aplicar('605_vencimento_regra_cidade.sql', true);
    regras = new RegrasDeTeste(db);
    loja = new VencimentosService(db, { registrar: async () => {} } as any, undefined, regras);
    HOJE = dataNoFusoDaLoja(new Date(), 'America/Sao_Paulo');
    await q(`insert into empresa (id, nome) values ($1, 'teste regras por cidade'), ($2, 'outra empresa das regras')`, [T, T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T2]);
    [{ id: lojaC }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja C') returning id`, [T2]);
    await limparRegras();
  });
  afterAll(async () => {
    if (!pool) return;
    await limparRegras().catch(() => {});
    for (const t of [T, T2]) {
      for (const tab of ['vencimento_evento', 'vencimento_papel', 'fiscal_config', 'cardapio_config', 'unidade']) await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(async () => {
    regras.dia = DIA_DA_CARGA;
    await limparRegras();
    for (const t of [T, T2]) for (const tab of ['vencimento_papel', 'fiscal_config', 'cardapio_config']) await q(`delete from ${tab} where tenant_id = $1`, [t]);
  });

  // ───────────────────────────── a carga e o banco ─────────────────────────────

  it('a carga: 13 regras, a conferida com a fonte https e o dia da leitura; a que ninguém leu, sem data e fora da conta', async () => {
    const p = await regras.painel({});
    expect(p.semMigration).toBe(false);
    const linha = (i: any) => `${i.papel} | ${i.onde} | ${i.prazo} | ${i.folgaDias ?? '-'} | ${i.situacao}`;
    expect(p.itens.map(linha)).toEqual([
      'Alvará de funcionamento | Rio de Janeiro, RJ | Sem validade | - | a_confirmar',
      'Licença dos bombeiros (AVCB) | RJ (estado) | 5 anos | 90 | conferida',
      'Licença dos bombeiros (AVCB) | SP (estado) | 3 anos | 90 | a_confirmar',
      'Licença sanitária | SP (estado) | 12 meses | 60 | a_confirmar',
      'Licença sanitária | Rio de Janeiro, RJ | Último dia útil de abril | 60 | conferida',
      'Licença sanitária | São Paulo, SP | Sem validade | - | a_confirmar',
      "Limpeza da caixa-d'água | Brasil | 6 meses | 15 | conferida",
      'Controle de pragas | Brasil | Sempre em dia: a norma não dá um prazo em meses | - | conferida',
      'Extintores | Brasil | 12 meses | 30 | conferida',
      'Plano do ar-condicionado (PMOC) | Brasil | Manutenção periódica com registro; o intervalo está a confirmar | - | a_confirmar',
      'Limpeza da coifa e do duto | Brasil | 6 meses | 30 | a_confirmar',
      'Taxa anual da prefeitura | Rio de Janeiro, RJ | Último dia útil de abril | 15 | conferida',
      'Taxa anual da prefeitura | São Paulo, SP | 10 de julho | 15 | a_confirmar',
    ]);
    expect(p.contagens).toEqual({ todas: 13, conferida: 6, conferir_de_novo: 0, a_confirmar: 7 });
    for (const i of p.itens as any[]) {
      if (i.situacao === 'conferida') expect(i).toMatchObject({ conferidaEm: DIA_DA_CARGA, naConta: true, normaUrl: expect.stringMatching(/^https:\/\/[^ ]+\.(br|rio)\//) });
      else expect(i).toMatchObject({ conferidaEm: null, conferidaPorNome: null, naConta: false });
    }
  });

  it('reaplicar a migration não desfaz o que a DMS mudou na carga', async () => {
    const [r]: any[] = (await regras.painel({ busca: 'extintores' })).itens;
    try {
      await regras.editar(r.id, { versao: r.versao, folgaDias: 45 }, tecnico);
      await aplicar('605_vencimento_regra_cidade.sql', true);
      expect((await regras.uma(r.id)).folgaDias).toBe(45);
      expect((await regras.painel({})).total).toBe(13);
    } finally {
      await q(`update vencimento_regra set folga_dias = 30, versao = 1, atualizado_por_nome = null where id = $1`, [r.id]);
      await q(`delete from distribuicao_auditoria where alvo = $1`, [r.id]);
    }
  });

  it('o banco recusa o lugar pela metade, o prazo sem o número e o endereço que não é https', async () => {
    const inserir = (campos: Record<string, unknown>) => {
      const base: Record<string, unknown> = { tipo: 'gas', abrangencia: 'brasil', prazo_tipo: 'meses', prazo_meses: 6, norma: 'Norma', ...campos };
      const nomes = Object.keys(base);
      return erroDe(q(`insert into vencimento_regra (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(base)));
    };
    const restricao = async (campos: Record<string, unknown>) => (await inserir(campos))?.constraint ?? null;
    expect(await restricao({ abrangencia: 'cidade', uf: 'AC', municipio: 'Rio Branco' })).toBe('ck_vencimento_regra_lugar');
    expect(await restricao({ abrangencia: 'estado' })).toBe('ck_vencimento_regra_lugar');
    expect(await restricao({ uf: 'AC' })).toBe('ck_vencimento_regra_lugar'); // "Brasil" com estado
    expect(await restricao({ prazo_meses: null })).toBe('ck_vencimento_regra_prazo');
    expect(await restricao({ prazo_tipo: 'dia_fixo', prazo_dia: 10, prazo_meses: null })).toBe('ck_vencimento_regra_prazo');
    expect(await restricao({ prazo_tipo: 'sem_validade' })).toBe('ck_vencimento_regra_prazo'); // com o mês sobrando
    expect(await restricao({ norma_url: 'http://exemplo.gov.br' })).toBe('ck_vencimento_regra_url');
    expect(await restricao({ folga_dias: 400 })).toBe('ck_vencimento_regra_folga');
    expect(await inserir({})).toBeNull();
    expect(await restricao({})).toBe('uq_vencimento_regra_lugar'); // o Brasil duas vezes, mesmo com o lugar nulo
  });

  // ───────────────────────────── o console ─────────────────────────────

  it('a situação do SQL é a da regra pura nas bordas (180, 181, 210, 211), e a desligada só aparece em "Todas"', async () => {
    const tipos = ['gas', 'curso_cozinha', 'mesa_calcada', 'ecad'];
    const dias = [180, 181, 210, 211];
    for (const [i, tipo] of tipos.entries())
      await q(
        `insert into vencimento_regra (tipo, abrangencia, uf, prazo_tipo, prazo_meses, norma, conferida_em, ativa) values ($1, 'estado', 'AC', 'meses', 6, 'Norma', $2, true)`,
        [tipo, somarDias(DIA_DA_CARGA, -dias[i])],
      );
    await q(`insert into vencimento_regra (tipo, abrangencia, uf, prazo_tipo, prazo_meses, norma, ativa) values ('avcb', 'estado', 'AC', 'meses', 6, 'Norma', false)`);
    const p = await regras.painel({ busca: 'acre' });
    expect(p.contagens).toEqual({ todas: 5, conferida: 1, conferir_de_novo: 3, a_confirmar: 0 });
    for (const i of p.itens as any[]) expect(i.situacao).toBe(situacaoDaRegra(i.conferidaEm, DIA_DA_CARGA));
    const naConta = (tipo: string) => (p.itens as any[]).find((i) => i.tipo === tipo).naConta;
    expect(tipos.map(naConta)).toEqual([true, true, true, false]);
    for (const s of ['conferida', 'conferir_de_novo', 'a_confirmar'] as const) {
      const f = await regras.painel({ busca: 'acre', situacao: s });
      expect(f.total).toBe(p.contagens[s]);
      expect(f.itens).toHaveLength(p.contagens[s]);
      expect((f.itens as any[]).every((i) => i.situacao === s && i.ativa)).toBe(true);
    }
    await expect(regras.painel({ situacao: 'vencida' })).rejects.toThrow(BadRequestException);
  });

  it('a busca acha pelo papel, pela cidade sem acento, pelo estado (sigla ou nome) e pelo Brasil', async () => {
    const onde = async (busca: string) => [...new Set((await regras.painel({ busca })).itens.map((i: any) => i.onde))].sort();
    expect(await onde('sao paulo')).toEqual(['SP (estado)', 'São Paulo, SP']);
    expect(await onde('SÃO PAULO')).toEqual(['SP (estado)', 'São Paulo, SP']);
    expect(await onde('rj')).toEqual(['RJ (estado)', 'Rio de Janeiro, RJ']);
    expect(await onde('brasil')).toEqual(['Brasil']);
    expect((await regras.painel({ busca: 'licenca sanitaria' })).itens.every((i: any) => i.tipo === 'licenca_sanitaria')).toBe(true);
    expect((await regras.painel({ busca: 'nada disso' })).itens).toEqual([]);
    // O que a pessoa digita é texto, nunca curinga nem SQL.
    expect((await regras.painel({ busca: "%' or true --" })).itens).toEqual([]);
  });

  it('criar: nasce "A confirmar", com a auditoria na mesma transação; a repetida é 409 e o lugar errado é 400', async () => {
    const r: any = await regras.criar({ tipo: 'gas', ...RIO_BRANCO, prazoTipo: 'meses', prazoMeses: 60, folgaDias: '30', ...NORMA, observacao: ' Trocar  a mangueira. ' }, tecnico);
    expect(r).toMatchObject({ papel: 'Mangueira e regulador do gás', onde: 'Rio Branco, AC', prazo: '5 anos', folgaDias: 30, situacao: 'a_confirmar', naConta: false, versao: 1, observacao: 'Trocar a mangueira.' });
    expect(r.historico).toEqual([{ frase: 'Criou a regra.', quem: 'Técnico de teste', em: expect.any(String) }]);
    expect(await trilha(r.id)).toEqual([{ acao: 'regra_vencimento_criou', quem: tecnico.sub, detalhe: expect.objectContaining({ prazo: '5 anos', onde: 'Rio Branco, AC' }) }]);

    const repetida = await erroDe(regras.criar({ tipo: 'gas', ...RIO_BRANCO, prazoTipo: 'sem_validade', ...NORMA }, tecnico));
    expect(repetida).toBeInstanceOf(ConflictException);
    expect(repetida.getResponse()).toMatchObject({ code: 'REGRA_JA_EXISTE', message: expect.stringContaining('Rio Branco, AC') });

    const recusa = async (dto: any) => {
      const e = await erroDe(regras.criar({ tipo: 'ecad', abrangencia: 'brasil', prazoTipo: 'sem_validade', ...NORMA, ...dto }, tecnico));
      expect(e).toBeInstanceOf(BadRequestException);
      return e.getResponse().code;
    };
    expect(await recusa({ tipo: 'seguro' })).toBe('REGRA_TIPO_INVALIDO');
    expect(await recusa({ abrangencia: 'bairro' })).toBe('REGRA_LUGAR_INVALIDO');
    expect(await recusa({ abrangencia: 'estado', uf: 'XX' })).toBe('REGRA_LUGAR_INVALIDO');
    expect(await recusa({ ...RIO_BRANCO, codigoMunicipio: '3304557' })).toBe('REGRA_LUGAR_INVALIDO'); // código do RJ com UF do AC
    expect(await recusa({ ...RIO_BRANCO, municipio: 'Cruzeiro do Sul' })).toBe('REGRA_LUGAR_INVALIDO'); // o código já tem outro nome
    expect(await recusa({ ...RIO_BRANCO, codigoMunicipio: '1200203' })).toBe('REGRA_LUGAR_INVALIDO'); // o nome já tem outro código
    expect(await recusa({ prazoTipo: 'meses' })).toBe('REGRA_PRAZO_INVALIDO');
    expect(await recusa({ prazoTipo: 'dia_fixo', prazoDia: 31, prazoMes: 6 })).toBe('REGRA_PRAZO_INVALIDO');
    expect(await recusa({ normaUrl: 'http://exemplo.gov.br' })).toBe('REGRA_ENDERECO_INVALIDO');
    expect(await recusa({ norma: ' ' })).toBe('REGRA_SEM_NORMA');
    expect(await recusa({ conferidaEm: '2026-12-21' })).toBe('REGRA_INVALIDA'); // a data da conferência não vem no corpo
    expect(await q(`select 1 from vencimento_regra where tipo = 'ecad'`)).toEqual([]);
  });

  it('sem a auditoria, nada acontece: a falha dela desfaz a criação', async () => {
    const e = await erroDe(regras.criar({ tipo: 'ecad', abrangencia: 'brasil', prazoTipo: 'sem_validade', ...NORMA }, { sub: 'nao-e-uuid', nome: 'X', perfil: 'tecnico' }));
    expect(e).toBeTruthy();
    expect(await q(`select 1 from vencimento_regra where tipo = 'ecad'`)).toEqual([]);
  });

  it('mudar: o ausente mantém, a versão velha é 409, e o prazo ou a norma novos tiram a conferência (a folga não)', async () => {
    const r = await conferida({ tipo: 'gas', abrangencia: 'estado', uf: 'AC', prazoTipo: 'meses', prazoMeses: 6, folgaDias: 30, observacao: 'Guardar o laudo.' }, DIA_DA_CARGA);
    expect(r).toMatchObject({ versao: 2, situacao: 'conferida' });
    const folga: any = await regras.editar(r.id, { versao: 2, folgaDias: 45 }, tecnico);
    expect(folga).toMatchObject({ versao: 3, folgaDias: 45, prazo: '6 meses', observacao: 'Guardar o laudo.', situacao: 'conferida', conferidaEm: DIA_DA_CARGA });

    const velha = await erroDe(regras.editar(r.id, { versao: 2, folgaDias: 10 }, outro));
    expect(velha).toBeInstanceOf(ConflictException);
    expect(velha.getResponse().code).toBe('REGRA_MUDOU');

    const prazo: any = await regras.editar(r.id, { versao: 3, prazoTipo: 'meses', prazoMeses: 12 }, outro);
    expect(prazo).toMatchObject({ versao: 4, prazo: '12 meses', situacao: 'a_confirmar', conferidaEm: null, conferidaPorNome: null, naConta: false, atualizadoPorNome: 'Outra pessoa' });
    expect(prazo.historico.map((h: any) => h.frase)).toEqual([
      'Mudou o prazo de 6 meses para 12 meses. A conferência antiga deixou de valer.',
      'Mudou a folga de 30 dias para 45 dias.',
      'Conferiu a norma.',
      'Criou a regra.',
    ]);
    // Nada mudou: nem versão, nem auditoria.
    const igual: any = await regras.editar(r.id, { versao: 4, prazoTipo: 'meses', prazoMeses: 12, folgaDias: 45, norma: NORMA.norma, normaUrl: NORMA.normaUrl, observacao: 'Guardar o laudo.' }, tecnico);
    expect(igual.versao).toBe(4);
    expect(await trilha(r.id)).toHaveLength(4);
    // O papel e o lugar não mudam por aqui; sem a versão lida, nada se grava.
    for (const corpo of [{ versao: 4, tipo: 'avcb' }, { versao: 4, uf: 'SP' }, { folgaDias: 1 }, { versao: '4', folgaDias: 1 }, null]) expect(await erroDe(regras.editar(r.id, corpo, tecnico))).toBeInstanceOf(BadRequestException);
    await expect(regras.editar(randomUUID(), { versao: 1, folgaDias: 1 }, tecnico)).rejects.toThrow(NotFoundException);
  });

  it('duas pessoas mudando a mesma versão ao mesmo tempo: uma grava, a outra recebe 409', async () => {
    const r: any = await regras.criar({ tipo: 'gas', abrangencia: 'estado', uf: 'AC', prazoTipo: 'meses', prazoMeses: 6, ...NORMA }, tecnico);
    const fim = await Promise.all([10, 20].map((folgaDias) => erroDe(regras.editar(r.id, { versao: 1, folgaDias }, tecnico))));
    expect(fim.filter((e) => e === null)).toHaveLength(1);
    expect(fim.find((e) => e !== null)).toBeInstanceOf(ConflictException);
    expect((await regras.uma(r.id)).versao).toBe(2);
    expect((await trilha(r.id)).filter((t) => t.acao === 'regra_vencimento_editou')).toHaveLength(1);
  });

  it('"Conferi a norma hoje": o dia de hoje com quem conferiu; o reenvio não repete; a desligada pede ligar antes', async () => {
    const r: any = await regras.criar({ tipo: 'gas', abrangencia: 'brasil', prazoTipo: 'meses', prazoMeses: 60, ...NORMA }, outro);
    regras.dia = '2027-01-10';
    const c: any = await regras.conferir(r.id, { versao: 1 }, tecnico);
    expect(c).toMatchObject({ situacao: 'conferida', conferidaEm: '2027-01-10', conferidaPorNome: 'Técnico de teste', naConta: true, valeAte: '2027-08-08', versao: 2 });
    // A mesma conferência chegando de novo (a resposta se perdeu): igual, sem segunda linha na auditoria.
    expect((await regras.conferir(r.id, { versao: 1 }, tecnico)).versao).toBe(2);
    expect((await trilha(r.id)).filter((t) => t.acao === 'regra_vencimento_conferiu')).toHaveLength(1);
    // De outra pessoa, com a versão velha: 409.
    expect(await erroDe(regras.conferir(r.id, { versao: 1 }, outro))).toBeInstanceOf(ConflictException);
    const off: any = await regras.editar(r.id, { versao: 2, ativa: false }, tecnico);
    expect(off).toMatchObject({ ativa: false, naConta: false, conferidaEm: '2027-01-10' });
    expect((await erroDe(regras.conferir(r.id, { versao: 3 }, tecnico))).getResponse().code).toBe('REGRA_DESLIGADA');
  });

  it('para as dependências: só a ligada e já conferida, a que espera conferência primeiro', async () => {
    const r = await conferida({ tipo: 'gas', abrangencia: 'estado', uf: 'AC', prazoTipo: 'meses', prazoMeses: 60 }, somarDias(DIA_DA_CARGA, -200));
    await regras.criar({ tipo: 'ecad', abrangencia: 'brasil', prazoTipo: 'sem_validade', ...NORMA }, tecnico);
    const d = (await regras.paraAsDependencias())!;
    expect(d).toHaveLength(7); // as 6 da carga e a do Acre; a "A confirmar" fica de fora
    expect(d[0]).toMatchObject({ papel: 'Mangueira e regulador do gás', onde: 'AC (estado)', situacao: 'conferir_de_novo', conferidaEm: r.conferidaEm });
    expect(d.slice(1).every((x) => x.situacao === 'conferida')).toBe(true);
  });

  it('o telefone da Vigilância por cidade: só com a segurança dos alimentos ligada, só telefone, e nunca vira papel da loja', async () => {
    const fone = { tipo: 'telefone_da_vigilancia', ...RIO_BRANCO, prazoTipo: 'texto', prazoTexto: '(00) 0000-0000', ...NORMA };
    const antes = process.env.SEGURANCA_DOS_ALIMENTOS;
    try {
      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      expect((await erroDe(regras.criar(fone, tecnico))).getResponse().code).toBe('REGRA_TIPO_INVALIDO');
      expect(((await regras.painel({})) as any).opcoes.tipos.some((t: any) => t.tipo === fone.tipo)).toBe(false);

      process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      for (const dto of [{ prazoTexto: 'ligue na prefeitura' }, { prazoTipo: 'meses', prazoTexto: undefined, prazoMeses: 12 }, { folgaDias: 10 }])
        expect((await erroDe(regras.criar({ ...fone, ...dto }, tecnico))).getResponse().code).toBe('REGRA_PRAZO_INVALIDO');
      const r: any = await conferida(fone);
      expect(r).toMatchObject({ papel: 'Telefone da Vigilância Sanitária', contato: true, onde: 'Rio Branco, AC', naConta: true });
      expect((await erroDe(regras.criar(fone, tecnico))).getResponse().message).toContain('Telefone da Vigilância Sanitária');
      expect((await erroDe(regras.editar(r.id, { versao: r.versao, prazoTexto: 'sem número' }, tecnico))).getResponse().code).toBe('REGRA_PRAZO_INVALIDO');
      const achada = (await regras.painel({ busca: 'vigilancia sanitaria' })) as any;
      expect(achada.itens.some((x: any) => x.id === r.id)).toBe(true);
      expect(achada.opcoes.tipos.at(-1)).toMatchObject({ tipo: fone.tipo, contato: true });
      expect((await regras.paraAsDependencias())!.some((x) => x.papel === 'Telefone da Vigilância Sanitária')).toBe(true);

      await fiscal(T, lojaA, 'AC', 1200401, 'Rio Branco');
      expect((await loja.precisa(gerente(), lojaA, {})).itens.some((i: any) => i.tipo === fone.tipo)).toBe(false);
    } finally {
      if (antes === undefined) delete process.env.SEGURANCA_DOS_ALIMENTOS;
      else process.env.SEGURANCA_DOS_ALIMENTOS = antes;
    }
  });

  // ───────────────────────────── a loja ─────────────────────────────

  const fiscal = (t: string, unidadeId: string | null, uf: string | null, codigo: number | null, municipio: string | null) =>
    q(`insert into fiscal_config (tenant_id, unidade_id, uf, codigo_municipio, municipio) values ($1, $2, $3, $4, $5)`, [t, unidadeId, uf, codigo, municipio]);
  const cardapio = (t: string, unidadeId: string | null, estado: string | null, cidade: string | null) =>
    q(`insert into cardapio_config (tenant_id, unidade_id, token, end_estado, end_cidade) values ($1, $2, $3, $4, $5)`, [t, unidadeId, randomUUID(), estado, cidade]);
  const itemDe = async (tipo: string, user = gerente(), unidade = lojaA) => (await loja.precisa(user, unidade, {})).itens.find((i: any) => i.tipo === tipo)!;

  it('as regras do salão: o console só as oferece com a peça ligada; a regra é uma frase, sem prazo e sem folga, e nunca vira papel da loja', async () => {
    const antes = process.env.REGRAS_DO_SALAO;
    const nova = { tipo: 'cobranca_multa', abrangencia: 'estado', uf: 'AC', prazoTipo: 'texto', prazoTexto: 'Multa por perder a comanda é abusiva.', norma: 'Lei de teste 9' };
    try {
      delete process.env.REGRAS_DO_SALAO;
      expect((await regras.painel()).opcoes.tipos.some((t: any) => /^(placa|cobranca|salao)_/.test(t.tipo))).toBe(false);
      expect(await erroDe(regras.criar(nova, tecnico))).toBeInstanceOf(BadRequestException);

      process.env.REGRAS_DO_SALAO = '1';
      const doSalao = (await regras.painel()).opcoes.tipos.filter((t: any) => /^(placa|cobranca|salao)_/.test(t.tipo));
      expect(doSalao).toHaveLength(20);
      expect(await erroDe(regras.criar({ ...nova, prazoTipo: 'meses', prazoMeses: 12, prazoTexto: undefined }, tecnico))).toMatchObject({ response: { code: 'REGRA_PRAZO_INVALIDO' } });
      expect(await erroDe(regras.criar({ ...nova, folgaDias: 10 }, tecnico))).toMatchObject({ response: { code: 'REGRA_PRAZO_INVALIDO' } });
      const r = await regras.criar(nova, tecnico);
      expect(r).toMatchObject({ papel: 'Cobrança: multa por comanda perdida', salao: true, onde: 'AC (estado)', situacao: 'a_confirmar', naConta: false });
      expect((await regras.painel({ busca: 'comanda perdida' })).itens.map((i: any) => i.id)).toContain(r.id);
      expect(await erroDe(regras.editar(r.id, { versao: r.versao, folgaDias: 5 }, tecnico))).toMatchObject({ response: { code: 'REGRA_PRAZO_INVALIDO' } });
      const certa = await regras.conferir(r.id, { versao: r.versao }, tecnico);
      expect(certa).toMatchObject({ situacao: 'conferida', naConta: true });
      // Mudar a frase tira a conferência: a loja volta a ver "a DMS está conferindo".
      expect(await regras.editar(r.id, { versao: certa.versao, prazoTipo: 'texto', prazoTexto: 'Outra frase da mesma regra.' }, tecnico)).toMatchObject({ situacao: 'a_confirmar', conferidaEm: null });
    } finally {
      if (antes === undefined) delete process.env.REGRAS_DO_SALAO;
      else process.env.REGRAS_DO_SALAO = antes;
    }
  });

  it('o limite do vale: só com a peça ligada, em palavras de forma fixa, e a leitura vale só no dia em que foi feita', async () => {
    const antes = process.env.LUCRO_DO_PRATO;
    const nova = { tipo: 'vale_limite', abrangencia: 'brasil', prazoTipo: 'texto', prazoTexto: 'Taxa de até 3,6% e repasse em até 15 dias corridos', norma: 'Decreto de teste 1' };
    try {
      delete process.env.LUCRO_DO_PRATO;
      expect((await regras.painel()).opcoes.tipos.some((t: any) => t.tipo === 'vale_limite')).toBe(false);
      expect(await erroDe(regras.criar(nova, tecnico))).toBeInstanceOf(BadRequestException);

      process.env.LUCRO_DO_PRATO = '1';
      for (const errada of [{ prazoTexto: '3,6% e 15 dias' }, { folgaDias: 3 }, { prazoTipo: 'meses', prazoMeses: 12, prazoTexto: undefined }])
        expect(await erroDe(regras.criar({ ...nova, ...errada }, tecnico))).toMatchObject({ response: { code: 'REGRA_PRAZO_INVALIDO' } });
      const r = await regras.criar(nova, tecnico);
      expect(r).toMatchObject({ papel: 'Vale: limite da taxa e prazo do repasse', doDia: true, esperam: 0, onde: 'Brasil', situacao: 'a_confirmar', naConta: false, valeAte: null });
      expect(await regras.conferir(r.id, { versao: r.versao }, tecnico)).toMatchObject({ situacao: 'conferida', naConta: true, conferidaEm: regras.dia, valeAte: regras.dia });
      expect((await regras.painel({ situacao: 'conferida' })).itens.map((i: any) => i.id)).toContain(r.id);

      // Ontem não é hoje: a lista e a gaveta dizem o mesmo, e a vigilância das dependências não a cobra todo dia.
      await q(`update vencimento_regra set conferida_em = $2::date - 1 where id = $1`, [r.id, regras.dia]);
      expect((await regras.painel({ situacao: 'conferir_de_novo' })).itens.find((i: any) => i.id === r.id)).toMatchObject({ situacao: 'conferir_de_novo', naConta: false });
      expect((await regras.painel({ situacao: 'conferida' })).itens.map((i: any) => i.id)).not.toContain(r.id);
      expect((await regras.paraAsDependencias())!.some((x) => x.papel === r.papel)).toBe(false);
    } finally {
      if (antes === undefined) delete process.env.LUCRO_DO_PRATO;
      else process.env.LUCRO_DO_PRATO = antes;
    }
  });

  it('a loja vê o prazo, a norma e a conferência da cidade dela; a mais específica vence', async () => {
    await fiscal(T, lojaA, 'AC', 1200401, 'Rio Branco');
    await conferida({ tipo: 'mesa_calcada', abrangencia: 'estado', uf: 'AC', prazoTipo: 'meses', prazoMeses: 24, folgaDias: 20 });
    expect((await itemDe('mesa_calcada')).regra).toMatchObject({ onde: 'AC (estado)', prazo: '2 anos', folga: 20 });
    const daCidade = await conferida({ tipo: 'mesa_calcada', ...RIO_BRANCO, prazoTipo: 'meses', prazoMeses: 12, folgaDias: 40 });
    const item = await itemDe('mesa_calcada');
    expect(item).toMatchObject({
      nome: 'Autorização de mesa na calçada',
      semRegra: null,
      regra: { onde: 'Rio Branco, AC', prazo: '12 meses', folga: 40, norma: NORMA.norma, normaUrl: NORMA.normaUrl, conferidaEm: HOJE, proxima: somarMeses(HOJE, 12) },
    });
    const p = await loja.precisa(gerente(), lojaA, {});
    expect(p).toMatchObject({ loja: { nome: 'Loja A', cidade: 'Rio Branco, AC' }, semCidade: null });
    // O papel sem regra aqui diz por quê; e a tabela da DMS (versão, quem conferiu) nunca vai à loja.
    expect(p.itens.find((i: any) => i.tipo === 'ecad')).toMatchObject({ regra: null, semRegra: FRASE_SEM_REGRA.sem_regra });
    expect(JSON.stringify(p)).not.toMatch(/versao|Técnico de teste|conferidaPor/);
    // A da cidade voltou a "A confirmar": a loja fica sem regra (a do estado não entra no lugar dela).
    await regras.editar(daCidade.id, { versao: daCidade.versao, prazoTipo: 'meses', prazoMeses: 6 }, tecnico);
    expect(await itemDe('mesa_calcada')).toMatchObject({ regra: null, semRegra: FRASE_SEM_REGRA.sem_conferencia });
  });

  it('a folga da regra é só sugestão: vale ao guardar sem dizer outra, e nunca muda a que a loja já tem', async () => {
    await fiscal(T, lojaA, 'AC', 1200401, 'Rio Branco');
    const r = await conferida({ tipo: 'mesa_calcada', ...RIO_BRANCO, prazoTipo: 'meses', prazoMeses: 12, folgaDias: 40 });
    const venceEm = somarDias(HOJE, 300);
    const sugerida = await loja.guardar(gerente(), lojaA, { tipo: 'mesa_calcada', venceEm });
    expect(sugerida.folgaDias).toBe(40);
    const escolhida = await loja.guardar(gerente(), lojaA, { tipo: 'mesa_calcada', venceEm, folgaDias: '7' });
    // A DMS muda a folga e o prazo: os dois papéis ficam como estavam.
    const nova: any = await regras.editar(r.id, { versao: r.versao, folgaDias: 90 }, tecnico);
    expect(nova.situacao).toBe('conferida');
    expect(await loja.detalhe(gerente(), lojaA, sugerida.id)).toMatchObject({ folgaDias: 40, folgaDaDms: 90, venceEm, regra: { prazo: '12 meses', folga: 90 }, deOndeVemOPrazo: 'A data escrita no papel.' });
    expect(await loja.detalhe(gerente(), lojaA, escolhida.id)).toMatchObject({ folgaDias: 7, folgaDaDms: 90 });
    // Editar outra coisa não toca na folga; esvaziar o campo volta à sugerida de agora.
    await loja.editar(gerente(), lojaA, escolhida.id, { numero: '123' });
    expect((await loja.detalhe(gerente(), lojaA, escolhida.id)).folgaDias).toBe(7);
    await loja.editar(gerente(), lojaA, escolhida.id, { folgaDias: '' });
    expect((await loja.detalhe(gerente(), lojaA, escolhida.id)).folgaDias).toBe(90);
    // Renovar: a regra propõe a próxima data, a folga do papel segue a mesma.
    const antes = await loja.detalhe(gerente(), lojaA, sugerida.id);
    expect(antes.regra!.proxima).toBe(somarMeses(HOJE, 12));
    const pdf = Buffer.alloc(200, 0x20);
    pdf.write('%PDF-1.7\n', 0, 'latin1');
    const novo = await loja.renovar(gerente(), lojaA, sugerida.id, { venceEm: antes.regra!.proxima }, { buffer: pdf, originalname: 'novo.pdf' });
    expect((await loja.detalhe(gerente(), lojaA, novo.id)).folgaDias).toBe(40);
    // "Preciso ter" já nasce com a sugerida.
    await conferida({ tipo: 'ecad', ...RIO_BRANCO, prazoTipo: 'dia_fixo', prazoDia: 10, prazoMes: 7, folgaDias: 21 });
    const falta = await loja.marcarPrecisa(gerente(), lojaA, { tipo: 'ecad', marca: 'faltando' });
    expect((await loja.detalhe(gerente(), lojaA, falta.id!)).folgaDias).toBe(21);
  });

  it('sem a cidade, nenhuma regra, e a tela diz onde preencher; o endereço do cardápio serve quando a fiscal não diz', async () => {
    await conferida({ tipo: 'mesa_calcada', ...RIO_BRANCO, prazoTipo: 'meses', prazoMeses: 12 });
    await conferida({ tipo: 'ecad', abrangencia: 'brasil', prazoTipo: 'sem_validade' });
    const sem = await loja.precisa(gerente(), lojaA, {});
    expect(sem).toMatchObject({ loja: { cidade: null }, semCidade: AJUDA_DA_CIDADE });
    expect(sem.itens.every((i: any) => i.regra === null && i.semRegra === FRASE_SEM_REGRA.sem_cidade)).toBe(true);
    // A UF sozinha, na configuração fiscal, não é cidade: vale a do cardápio, que casa pelo nome.
    await fiscal(T, lojaA, 'AC', null, null);
    await cardapio(T, lojaA, 'ac', 'RIO BRANCO');
    expect((await loja.precisa(gerente(), lojaA, {})).loja.cidade).toBe('Rio Branco, AC');
    expect((await itemDe('mesa_calcada')).regra?.prazo).toBe('12 meses');
    expect((await itemDe('ecad')).regra?.prazo).toBe('Sem validade');
    // Um nome que não casa: onde há regra de cidade no estado, a dúvida deixa sem regra; a do Brasil segue valendo.
    await q(`update cardapio_config set end_cidade = 'Rio Brnaco' where tenant_id = $1`, [T]);
    expect(await itemDe('mesa_calcada')).toMatchObject({ regra: null, semRegra: FRASE_SEM_REGRA.cidade_sem_codigo });
    expect((await itemDe('ecad')).regra?.prazo).toBe('Sem validade');
  });

  it('a configuração sem loja serve à empresa de uma loja só; com duas, cada loja precisa da dela', async () => {
    await conferida({ tipo: 'mesa_calcada', ...RIO_BRANCO, prazoTipo: 'meses', prazoMeses: 12 });
    await fiscal(T, null, 'AC', 1200401, 'Rio Branco');
    expect((await loja.precisa(gerente(), lojaA, {})).loja.cidade).toBe('Rio Branco, AC');
    await fiscal(T2, null, 'AC', 1200401, 'Rio Branco');
    await fiscal(T2, lojaC, 'AC', 1200401, 'Rio Branco');
    expect((await loja.precisa(gerente(T2), lojaB, {})).loja.cidade).toBeNull();
    const o = await loja.opcoes(presidente(T2), null);
    expect(o.lojas.map((l: any) => [l.nome, l.cidade, l.regras.mesa_calcada?.prazo ?? null])).toEqual([
      ['Loja B', null, null],
      ['Loja C', 'Rio Branco, AC', '12 meses'],
    ]);
  });

  it('o gerente segue sem as categorias reservadas, e o papel reservado não ganha regra nem para o presidente', async () => {
    await fiscal(T, lojaA, 'AC', 1200401, 'Rio Branco');
    await conferida({ tipo: 'gas', ...RIO_BRANCO, prazoTipo: 'meses', prazoMeses: 60 });
    const doGerente = await loja.opcoes(gerente(), lojaA);
    expect(doGerente.tipos.some((t: any) => ['seguro', 'aluguel', 'auto_infracao', 'socio'].includes(t.tipo))).toBe(false);
    expect(Object.keys(doGerente.lojas[0].regras)).toEqual(expect.arrayContaining(['gas']));
    const seguro = await loja.guardar(presidente(), lojaA, { tipo: 'seguro', venceEm: somarDias(HOJE, 200) });
    expect(await loja.detalhe(presidente(), lojaA, seguro.id)).toMatchObject({ regra: null, semRegra: null, folgaDaDms: 30 });
    await expect(loja.detalhe(gerente(), lojaA, seguro.id)).rejects.toThrow(NotFoundException);
  });

  it('sem a tabela (a nuvem antes da migration), a loja segue como na V1 e o console diz que falta', async () => {
    const semTabela = { execute: async () => Promise.reject(Object.assign(new Error('não existe'), { cause: { code: '42P01' } })) } as any;
    const s = new VencimentoRegrasService(semTabela);
    expect(await s.ligadas()).toEqual([]);
    expect(await s.paraAsDependencias()).toBeNull();
    expect(await s.painel({})).toMatchObject({ semMigration: true, itens: [], total: 0 });
  });
});
