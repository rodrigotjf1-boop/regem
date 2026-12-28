// O QUE SÓ A NUVEM TEM, do lado da manutenção, contra Postgres de verdade: as regras de lugar que a mig 627 traz (num esquema próprio — a
// tabela é da distribuição, sem empresa, e outra spec conta as linhas dela) e os papéis de Vencimentos, para onde a agenda aponta.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';
import * as schema from '../../db/schema';
import { regraDoLugar } from '../vencimento-regras/vencimento-regras';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { ManutencaoPrazosService } from './manutencao-prazos.service';
import { abrirAManutencao, type ManutencaoDeTeste, type PessoaDaManutencao, recusa } from './manutencao.teste-spec';
import { SERVICOS } from './prazos-sugeridos';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('manutencao-nuvem-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const migration = (arquivo: string) => readFileSync(join(__dirname, '../../../../database/migrations', arquivo), 'utf8').replace(/\r\n/g, '\n');
const HOJE = '2027-01-19';

descrever('a regra de cada lugar, na mig 627 (Postgres)', () => {
  const ESQUEMA = 'manutencao_regras_teste';
  const DA_627 = ['d2961da0-4f6a-4951-95a2-4b411bc54980', 'fd28fbe6-c711-49ea-8008-948e1626038c', '4efb01fc-11b6-468e-b326-e17ecfb049b9'];
  /** Só o bloco das regras: o resto do arquivo cria as tabelas das duas pontas. */
  const bloco = migration('627_manutencao_preventiva.sql').match(/do \$\$ begin\n {2}if to_regclass\(current_schema\(\) \|\| '\.vencimento_regra'\)[\s\S]*?\nend \$\$;/)?.[0] ?? '';
  let pool: Pool;
  const q = async (texto: string, valores?: unknown[]) => (await pool.query(texto, valores)).rows as any[];

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    pool = new Pool({ connectionString: URL_PG, max: 2, options: `-c search_path=${ESQUEMA},public` });
    await q(apagarEsquemaDeTeste(ESQUEMA));
    await q(`create schema ${ESQUEMA}`);
  });
  afterAll(async () => {
    await q(apagarEsquemaDeTeste(ESQUEMA)).catch(() => undefined);
    await pool.end();
  });

  it('entram uma vez, com a fonte e o dia da leitura; a que a distribuição já escreveu fica; sem a tabela, nada acontece', async () => {
    expect(bloco).toContain('insert into vencimento_regra');
    // No servidor da loja a tabela não existe: o bloco passa sem erro e sem criá-la.
    await q(bloco);
    expect(await q(`select to_regclass('${ESQUEMA}.vencimento_regra') as tabela`)).toEqual([{ tabela: null }]);

    await q(migration('605_vencimento_regra_cidade.sql'));
    const quantas = async () => (await q('select count(*)::int as n from vencimento_regra'))[0].n;
    const daCarga = await quantas();
    // A distribuição já tinha a do Rio Grande do Sul, escrita no console.
    const [{ id: dela }] = await q(
      `insert into vencimento_regra (tipo, abrangencia, uf, prazo_tipo, prazo_meses, norma, conferida_em) values ('termometro', 'estado', 'RS', 'meses', 6, 'Escrita no console', date '2026-12-28') returning id`,
    );
    await q(bloco);
    await q(bloco);
    expect(await quantas()).toBe(daCarga + 3);
    expect(await q(`select id, prazo_meses from vencimento_regra where tipo = 'termometro' and uf = 'RS'`)).toEqual([{ id: dela, prazo_meses: 6 }]);

    await q(`delete from vencimento_regra where id = $1`, [dela]);
    await q(bloco);
    const nossas = await q(`select id, tipo, abrangencia, uf, municipio, prazo_meses, norma, norma_url, conferida_em::text as lida from vencimento_regra where id = any($1::uuid[]) order by tipo, uf`, [DA_627]);
    expect(nossas.map((r) => [r.tipo, r.abrangencia, r.uf, r.municipio, r.prazo_meses, r.lida])).toEqual([
      ['pmoc', 'estado', 'RJ', null, 12, '2026-12-27'],
      ['termometro', 'estado', 'RS', null, 12, '2026-12-27'],
      ['termometro', 'cidade', 'SP', 'São Paulo', 12, '2026-12-27'],
    ]);
    for (const r of nossas) expect(r.norma_url).toMatch(/^https:\/\//);
  });

  it('a loja recebe a do lugar dela, pela tabela de verdade: a cidade sai da configuração fiscal', async () => {
    await q(migration('605_vencimento_regra_cidade.sql'));
    await q(bloco);
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'Rede de teste das regras')`, [t]);
    try {
      const loja = async (nome: string, uf: string, codigo: number, municipio: string) => {
        const [{ id }] = await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, nome]);
        await q(`insert into fiscal_config (tenant_id, unidade_id, uf, codigo_municipio, municipio) values ($1, $2, $3, $4, $5)`, [t, id, uf, codigo, municipio]);
        return id as string;
      };
      const saoPaulo = await loja('São Paulo', 'SP', 3550308, 'São Paulo');
      const campinas = await loja('Campinas', 'SP', 3509502, 'Campinas');
      const rio = await loja('Rio', 'RJ', 3304557, 'Rio de Janeiro');
      const portoAlegre = await loja('Porto Alegre', 'RS', 4314902, 'Porto Alegre');
      const [{ id: semCidade }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Sem endereço') returning id`, [t]);

      const regras = new VencimentoRegrasService(drizzle(pool, { schema }) as any);
      const prazos = new ManutencaoPrazosService(regras);
      const daLoja = async (id: string, tipo: string) => {
        const { prazo, porque } = (await prazos.daLoja(t, id, HOJE))(tipo);
        return prazo ? `${prazo.prazo.n} ${prazo.prazo.u}: ${prazo.texto}` : porque;
      };
      const naoAchei = 'Não achei regra da cidade nem do estado que diga o prazo.';
      expect(await daLoja(saoPaulo, 'termometro')).toBe('12 mes: Regra da cidade de São Paulo: Portaria SMS 2.619/2011, item 3.4');
      expect(await daLoja(campinas, 'termometro')).toBe(naoAchei);
      expect(await daLoja(portoAlegre, 'termometro')).toBe('12 mes: Regra do estado do Rio Grande do Sul: Portaria SES 799/2023, item 3.18');
      expect(await daLoja(rio, 'pmoc')).toBe('12 mes: Regra do estado do Rio de Janeiro: Lei estadual 4.192/2003, art. 1º');
      expect(await daLoja(saoPaulo, 'pmoc')).toBe(naoAchei);
      // A dos bombeiros, na carga da 605, está escrita como referência: mesmo conferida, não vira regra aqui.
      await q(`update vencimento_regra set conferida_em = date '2027-01-02' where tipo = 'coifa'`);
      expect(await daLoja(rio, 'coifa')).toBe(naoAchei);
      expect(await daLoja(semCidade, 'termometro')).toMatch(/^O Regem não sabe a cidade desta loja/);

      // O que muda em Vencimentos: o plano do ar-condicionado, no estado do Rio, passa a ter o prazo de 12 meses.
      const lugar = (await regras.lugaresDasLojas(t, [rio], await regras.ligadas())).get(rio)!.lugar;
      expect(regraDoLugar(await regras.ligadas(), 'pmoc', lugar, HOJE).regra).toMatchObject({ prazoTipo: 'meses', prazoMeses: 12 });
    } finally {
      for (const tabela of ['fiscal_config', 'unidade']) await q(`delete from ${tabela} where tenant_id = $1`, [t]);
      await q(`delete from empresa where id = $1`, [t]);
    }
  });
});

descrever('o papel que o serviço deixa, em Vencimentos (Postgres)', () => {
  let m: ManutencaoDeTeste;
  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    m = await abrirAManutencao(URL_PG!);
    await m.comOsPapeis();
  });
  afterAll(() => m?.fechar());
  beforeEach(() => {
    m.noServidorDa(null);
    m.agora('2027-01-19 10:40');
  });

  const papel = (t: string, loja: string, p: { tipo?: string; nome: string; vence?: string | null; categoria?: string; quemAbre?: string; situacao?: string; substitui?: string }) =>
    m.id(
      `insert into vencimento_papel (tenant_id, unidade_id, tipo, categoria, nome, vence_em, quem_abre, situacao, substitui_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [t, loja, p.tipo ?? 'coifa', p.categoria ?? 'seguranca', p.nome, p.vence === undefined ? '2027-05-02' : p.vence, p.quemAbre ?? 'loja', p.situacao ?? 'guardado', p.substitui ?? null],
    );
  const renovado = (id: string) => m.q(`update vencimento_papel set substituido_em = now() where id = $1`, [id]);
  const comDuto = async (p: PessoaDaManutencao) => m.novoServico(p, { chave: 'duto', empresa: true, ultimaEm: '2026-11-02' });

  it('cada papel que a agenda procura é um tipo de Vencimentos', async () => {
    const { TIPOS_DE_PAPEL } = await import('../vencimentos/vencimentos.regras');
    const daAgenda = SERVICOS.flatMap((s) => (s.papel ? [s.papel] : []));
    expect(daAgenda).toEqual(['coifa', 'termometro', 'pmoc']);
    expect(daAgenda.filter((tipo) => !TIPOS_DE_PAPEL.some((p) => p.tipo === tipo))).toEqual([]);
  });

  it('diz se está em Vencimentos e abre o papel certo; o de outra loja, o tirado e o "não se aplica" não contam', async () => {
    const { t, centro, norte, marina, rafael } = await m.rede();
    const id = await comDuto(marina);
    const doPapel = async (p: PessoaDaManutencao = marina) => (await p.servico(id)).papel;
    const falta = { texto: 'Ainda não está em Vencimentos', detalhe: 'Sem ele, o fiscal não tem o que ver', abrir: '/vencimentos', botao: 'Guardar em Vencimentos' };
    expect(await doPapel()).toEqual(falta);
    await papel(t, norte, { nome: 'Laudo da outra loja' });
    await papel(t, centro, { tipo: 'pmoc', nome: 'Plano do ar', categoria: 'higiene' });
    await papel(t, centro, { nome: 'Não se aplica', situacao: 'nao_se_aplica', vence: null });
    const tirado = await papel(t, centro, { nome: 'Guardado por engano' });
    await m.q(`update vencimento_papel set apagado_em = now() where id = $1`, [tirado]);
    expect(await doPapel()).toEqual(falta);
    const laudo = await papel(t, centro, { nome: 'Laudo do duto' });
    expect(await doPapel()).toEqual({ texto: 'Está em Vencimentos', detalhe: 'Vale até 02/05/2027', abrir: `/vencimentos?papel=${laudo}`, botao: 'Abrir o papel' });
    // Vencimentos é de quem gerencia: a equipe não recebe o caminho.
    expect(await doPapel(rafael)).toBeNull();
    // No servidor da loja a tabela não existe: ele diz onde o papel está, sem procurar.
    m.noServidorDa(centro);
    expect(await doPapel()).toEqual({ texto: 'O papel fica em Vencimentos, na nuvem', detalhe: null, abrir: null, botao: null });
  });

  it('com dois papéis, a pessoa escolhe; a renovação segue o escolhido; o que só o presidente abre não aparece ao gerente', async () => {
    const { t, centro, norte, ana, marina, paulo } = await m.rede();
    const id = await comDuto(marina);
    const daFrente = await papel(t, centro, { nome: 'Laudo da frente', vence: '2027-03-01' });
    const dosFundos = await papel(t, centro, { nome: 'Laudo dos fundos', vence: '2027-09-01' });
    const aberta = async (p: PessoaDaManutencao = marina) => p.servico(id);
    const abre = async (p?: PessoaDaManutencao) => (await aberta(p)).papel.abrir;
    expect(await abre()).toBe(`/vencimentos?papel=${dosFundos}`);
    expect((await aberta()).edicao).toMatchObject({
      papelId: null,
      papeis: [
        { id: dosFundos, nome: 'Laudo dos fundos, até 01/09/2027' },
        { id: daFrente, nome: 'Laudo da frente, até 01/03/2027' },
      ],
    });
    const escolher = async (p: PessoaDaManutencao, papelId: string | null) => p.mudar(id, { versao: await m.versaoDoServico(p, id), papelId });
    await escolher(marina, daFrente);
    expect(await abre()).toBe(`/vencimentos?papel=${daFrente}`);
    // Renovado duas vezes: a agenda abre o que vale agora.
    const segundo = await papel(t, centro, { nome: 'Laudo da frente', vence: '2027-08-01', substitui: daFrente });
    await renovado(daFrente);
    const terceiro = await papel(t, centro, { nome: 'Laudo da frente', vence: '2027-08-20', substitui: segundo });
    await renovado(segundo);
    expect(await abre()).toBe(`/vencimentos?papel=${terceiro}`);
    expect((await aberta()).edicao.papelId).toBe(terceiro);

    const reservado = await papel(t, centro, { nome: 'Laudo com o contrato', vence: '2028-01-01', quemAbre: 'presidente' });
    expect((await aberta()).edicao.papeis.map((p: any) => p.id)).toEqual([dosFundos, terceiro]);
    expect((await aberta(ana)).edicao.papeis.map((p: any) => p.id)).toEqual([reservado, dosFundos, terceiro]);
    const daOutraLoja = await papel(t, norte, { nome: 'Laudo da outra loja' });
    const doAr = await papel(t, centro, { tipo: 'pmoc', nome: 'Plano do ar', categoria: 'higiene' });
    for (const naoServe of [reservado, daOutraLoja, doAr, segundo, randomUUID()]) expect({ naoServe, ...(await recusa(escolher(marina, naoServe))) }).toMatchObject({ naoServe, status: 400, code: 'PAPEL_INVALIDO' });
    await escolher(ana, reservado);
    expect(await abre(ana)).toBe(`/vencimentos?papel=${reservado}`);
    // A gerente vê o que ela pode abrir, sem o id do outro, e a gravação dela não desfaz a escolha do presidente.
    expect(await abre()).toBe(`/vencimentos?papel=${dosFundos}`);
    expect(JSON.stringify(await aberta())).not.toContain(reservado);
    await marina.mudar(id, { versao: await m.versaoDoServico(marina, id), folga: 25 });
    expect(await abre(ana)).toBe(`/vencimentos?papel=${reservado}`);
    await escolher(ana, null);
    expect(await abre(ana)).toBe(`/vencimentos?papel=${reservado}`); // sem escolha, o que vence por último
    // Só o reservado existe: ao gerente não se diz que falta.
    for (const p of [dosFundos, terceiro]) await m.q(`update vencimento_papel set apagado_em = now() where id = $1`, [p]);
    expect((await aberta()).papel).toBeNull();
    // Um serviço sem papel não aceita nenhum.
    const gordura = await m.novoServico(paulo, { chave: 'gordura', empresa: true });
    expect(await recusa(paulo.mudar(gordura, { versao: await m.versaoDoServico(paulo, gordura), papelId: daOutraLoja }))).toMatchObject({ status: 400, code: 'PAPEL_INVALIDO' });
  });
});
