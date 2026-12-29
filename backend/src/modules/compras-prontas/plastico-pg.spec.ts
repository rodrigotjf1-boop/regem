import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';
import * as schema from '../../db/schema';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { abrirABancada, depois, inserir, inserirVarias, recusa, type Bancada } from './compras-prontas.semente.teste-spec';
import { AGORA } from './compras-prontas.teste-spec';
import { montarOsServicos, RedeDeMentira, type Servicos } from './envio/envio.bancada.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LEI DO PLÁSTICO NO LUGAR DA LOJA, contra Postgres de verdade: as duas regras que a mig 635 traz (num esquema próprio: a tabela é da distribuição,
// sem empresa, e outra spec conta as linhas dela), e o aviso no pedido pronto e no "Mandar" de cada loja, pela cidade dela. Tudo inventado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('plastico-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const ESQUEMA = 'compras_plastico_teste';
const DA_635 = ['0a7f5e0c-3d1b-4c7e-9a52-6f0b7d1c2e35', '5c2d9b14-8e6a-4f3d-b0c7-1a94e5d7f682'];
const migration = (arquivo: string) => readFileSync(join(__dirname, '../../../../database/migrations', arquivo), 'utf8').replace(/\r\n/g, '\n');
/** Só o bloco das regras: o resto do arquivo é das outras tabelas. */
const BLOCO = migration('635_entrega_do_fornecedor.sql').match(/do \$\$ begin\n {2}if to_regclass\(current_schema\(\) \|\| '\.vencimento_regra'\) is not null[\s\S]*?\nend \$\$;/)?.[0] ?? '';

descrever('a lei do plástico no pedido (Postgres)', () => {
  const T = randomUUID();
  let bancada: Bancada;
  let pool: Pool;
  let db: any;
  let s: Servicos;
  let regras: VencimentoRegrasService;
  let renata: AuthUser;
  const loja = {} as Record<'paulo' | 'interior' | 'fora' | 'semCidade', string>;
  const q = async (texto: string, valores: unknown[] = []) => (await pool.query(texto, valores)).rows as any[];

  beforeAll(async () => {
    bancada = await abrirABancada('plastico-pg', { envio: true });
    pool = new Pool({ connectionString: URL_PG, application_name: 'plastico-pg-regras', max: 6, options: `-c search_path=${ESQUEMA},public` });
    await q(apagarEsquemaDeTeste(ESQUEMA));
    await q(`create schema ${ESQUEMA}`);
    db = drizzle(pool, { schema });
    regras = new VencimentoRegrasService(db);
    s = montarOsServicos(db, new RedeDeMentira(), undefined, { regras });

    await q(`insert into empresa (id, nome) values ($1, 'Rede de teste do plástico')`, [T]);
    renata = await bancada.pessoa(T, 'Renata', 'presidente', null);
    const novaLoja = async (nome: string, cidade?: [uf: string, codigo: number, municipio: string]) => {
      const id = await inserir(q, 'unidade', { tenant_id: T, nome });
      if (cidade) await q('insert into fiscal_config (tenant_id, unidade_id, uf, codigo_municipio, municipio) values ($1, $2, $3, $4, $5)', [T, id, ...cidade]);
      return id;
    };
    loja.paulo = await novaLoja('Paulista', ['SP', 3550308, 'São Paulo']);
    loja.interior = await novaLoja('Interior', ['SP', 3509502, 'Campinas']);
    loja.fora = await novaLoja('Fora', ['PE', 2611606, 'Recife']);
    loja.semCidade = await novaLoja('Sem endereço');

    // O mesmo fornecedor para todas, com entrega amanhã; cada loja com os três produtos abaixo do mínimo.
    const fornecedor = await inserir(q, 'fornecedor', { tenant_id: T, nome: 'Descartáveis de Teste', contato: 'Olga', email: 'olga@exemplo.test' });
    await q(`insert into compra_fornecedor (tenant_id, fornecedor_id, dias, entrega_as, pede_ate) values ($1, $2, '{3}', '09:00', '15:00')`, [T, fornecedor]);
    await inserirVarias(q, 'item_estoque', Object.values(loja).flatMap((unidade_id) =>
      [['Copo 300 ml', 'Copo plástico transparente 300 ml'], ['Canudo 6 mm', null], ['Guardanapo', null]].map(([nome, nome_comercial]) => ({
        id: randomUUID(), tenant_id: T, unidade_id, nome, nome_comercial, unidade_medida: 'unidade', estoque_minimo: 100, fornecedor_id: fornecedor,
      })),
    ));
  });
  afterAll(async () => {
    await q(apagarEsquemaDeTeste(ESQUEMA)).catch(() => undefined);
    await pool?.end();
    await bancada?.fechar([T]);
  });

  it('as duas entram uma vez, com a fonte e o dia da leitura; a que a DMS já escreveu fica; sem a tabela, nada acontece', async () => {
    expect(BLOCO).toContain('insert into vencimento_regra');
    await q(BLOCO);
    expect(await q(`select to_regclass('${ESQUEMA}.vencimento_regra') as tabela`)).toEqual([{ tabela: null }]);

    await q(migration('605_vencimento_regra_cidade.sql'));
    const quantas = async () => (await q('select count(*)::int as n from vencimento_regra'))[0].n;
    const daCarga = await quantas();
    const [{ id: dela }] = await q(
      `insert into vencimento_regra (tipo, abrangencia, uf, prazo_tipo, prazo_texto, norma) values ('canudo_plastico', 'estado', 'SP', 'texto', 'Escrita no console', 'Norma do console') returning id`,
    );
    await q(BLOCO);
    await q(BLOCO);
    expect(await quantas()).toBe(daCarga + 2);
    expect(await q(`select id, prazo_texto from vencimento_regra where tipo = 'canudo_plastico'`)).toEqual([{ id: dela, prazo_texto: 'Escrita no console' }]);

    await q('delete from vencimento_regra where id = $1', [dela]);
    await q(BLOCO);
    const nossas = await q('select tipo, abrangencia, uf, municipio, prazo_tipo, norma_url, conferida_em::text as lida from vencimento_regra where id = any($1::uuid[]) order by tipo', [DA_635]);
    expect(nossas).toEqual([
      { tipo: 'canudo_plastico', abrangencia: 'estado', uf: 'SP', municipio: null, prazo_tipo: 'texto', norma_url: expect.stringMatching(/^https:\/\//), lida: '2026-12-27' },
      { tipo: 'plastico_descartavel', abrangencia: 'cidade', uf: 'SP', municipio: 'São Paulo', prazo_tipo: 'texto', norma_url: expect.stringMatching(/^https:\/\//), lida: '2026-12-27' },
    ]);
  });

  /** O pedido pronto da loja e o que o "Mandar" mostra dele. */
  const doPedido = async (id: string) => {
    const [linha] = (await s.pedidos.listar(renata, id, AGORA)).pedidos;
    const aberto = await s.pedidos.ver(renata, id, linha.id, AGORA);
    const previa = await s.envios.previa(renata, id, { itens: [{ id: linha.id }] }, AGORA);
    return { aberto, previa };
  };

  it('cada loja recebe a lei do lugar dela, na gaveta do pedido e no "Mandar"', async () => {
    const paulo = await doPedido(loja.paulo);
    expect(paulo.aberto.itens.map((i) => i.nome)).toEqual(['Canudo 6 mm', 'Copo plástico transparente 300 ml', 'Guardanapo']);
    expect(paulo.aberto.plastico).toEqual({
      titulo: 'Há plástico aqui que não pode ir ao cliente',
      partes: [
        {
          itens: 'Copo plástico transparente 300 ml.',
          regra: 'Na cidade de São Paulo, copo, prato, talher e agitador de bebida de plástico não podem ser entregues ao cliente. Pode o biodegradável, o compostável ou o reutilizável.',
          norma: 'Lei municipal 17.261/2020, art. 1º', url: expect.stringMatching(/^https:\/\/legislacao\.prefeitura\.sp\.gov\.br\//),
        },
        {
          itens: 'Se for de plástico: Canudo 6 mm.',
          regra: 'No estado de São Paulo, canudo de plástico não pode ser entregue ao cliente. Pode o de papel, o comestível ou o biodegradável.',
          norma: 'Lei estadual 17.110/2019, art. 1º', url: expect.stringMatching(/^https:\/\/www\.al\.sp\.gov\.br\//),
        },
      ],
    });
    expect(paulo.previa.plastico).toEqual(paulo.aberto.plastico);

    // No interior, só a do estado; fora dele e na loja sem cidade no cadastro, nada: o Regem não adivinha a lei.
    const interior = await doPedido(loja.interior);
    expect(interior.aberto.plastico?.titulo).toBe('Confira o material antes de pedir');
    expect(interior.aberto.plastico?.partes.map((p) => p.norma)).toEqual(['Lei estadual 17.110/2019, art. 1º']);
    for (const id of [loja.fora, loja.semCidade]) {
      const { aberto, previa } = await doPedido(id);
      expect(aberto.plastico).toBeNull();
      expect(previa).not.toHaveProperty('plastico');
    }
  });

  it('o que sai do pedido sai do aviso, e a regra que a DMS deixou vencer não vale', async () => {
    const [linha] = (await s.pedidos.listar(renata, loja.paulo, AGORA)).pedidos;
    const antes = await s.pedidos.ver(renata, loja.paulo, linha.id, AGORA);
    const copo = antes.itens.find((i) => i.nome.startsWith('Copo')) as (typeof antes.itens)[number];
    const comCopos = (versao: number, embalagens: number) =>
      s.pedidos.mudarQuantidades(renata, loja.paulo, linha.id, { versao, itens: [{ itemId: copo.itemId, embalagens }] }, AGORA);
    const semCopo = await comCopos(antes.versao, 0);
    expect(semCopo.plastico?.partes.map((p) => p.itens)).toEqual(['Se for de plástico: Canudo 6 mm.']);
    // A versão velha é recusada com o pedido de agora, já com o aviso certo: a leitura dentro da transação não pede outra conexão.
    await recusa(comCopos(antes.versao, 1), 'RASCUNHO_MUDOU', { pedido: expect.objectContaining({ plastico: semCopo.plastico }) });

    // Conferida há mais de 210 dias: ninguém garante que ainda é a lei.
    const soOCopo = (em: Date) =>
      s.pedidos.avisoDoPlastico(
        db, T, { id: loja.paulo, nome: 'Paulista', fuso: null, sozinha: false }, { linhas: [{ itemId: copo.itemId, nome: copo.nome, embalagens: 1 }] } as any, em,
      );
    expect((await soOCopo(AGORA))?.partes).toHaveLength(1);
    expect(await soOCopo(depois(230 * 24 * 60))).toBeNull();
  });

  it('a leitura da lei que falha não segura o pedido', async () => {
    const [linha] = (await s.pedidos.listar(renata, loja.paulo, AGORA)).pedidos;
    const falha = jest.spyOn(regras, 'ligadas').mockRejectedValue(new Error('a tabela não respondeu'));
    const quieto = jest.spyOn((s.pedidos as any).log, 'warn').mockImplementation(() => undefined);
    try {
      const aberto = await s.pedidos.ver(renata, loja.paulo, linha.id, AGORA);
      expect(aberto.plastico).toBeNull();
      expect(aberto.itens.length).toBeGreaterThan(0);
      expect(quieto).toHaveBeenCalledTimes(1);
      expect(String(quieto.mock.calls[0][0])).not.toMatch(/Copo|Canudo/);
    } finally {
      falha.mockRestore();
      quieto.mockRestore();
    }
  });
});
