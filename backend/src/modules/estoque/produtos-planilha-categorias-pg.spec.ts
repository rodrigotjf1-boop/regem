import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { escreverXlsx } from '../../common/escrever-planilha';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { EstoqueService } from './estoque.service';
import { ProdutosPlanilhaService } from './produtos-planilha.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CATEGORIAS NA IMPORTAÇÃO DE PRODUTOS DO ESTOQUE — contra Postgres (TEST_PG_URL), com os serviços de verdade: exportar,
// ler a prévia e importar o que a tela mandaria (as linhas marcadas, com a categoria da prévia).
//
// EST-R1-28 (auditoria do Estoque, 04/12/2026): importar a PRÓPRIA exportação do Regem cortava a categoria na vírgula —
//   "Frios, queijos e laticínios" voltava como "Frios", no CSV e no Excel, na prévia e na importação.
// EST-R1-30: a prévia anunciava a categoria da linha que NÃO entra (o produto que já existe) — "Tempero" e "Frutas" anunciadas,
//   só "Frutas" criada.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
jest.setTimeout(60_000);

descrever('categorias na importação de produtos do estoque (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const q = (s: string, p: any[] = []) => repetirNoImpasse(async () => (await pool.query(s, p)).rows);
  const estoque = () => new (EstoqueService as any)(db, auditoria) as EstoqueService;
  const planilha = () => new (ProdutosPlanilhaService as any)(db, estoque(), auditoria) as ProdutosPlanilhaService;
  const ator = { colaboradorId: undefined, categoria: 'gerente' };

  async function empresa() {
    const id = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [id, `Planilha categorias ${id.slice(0, 6)}`]);
    empresas.push(id);
    return id;
  }
  const categoriasDe = async (t: string) =>
    (await q(`select nome from categoria_item where tenant_id = $1 and deleted_at is null order by nome`, [t])).map((x: any) => x.nome);
  const produtosDe = async (t: string) =>
    q(
      `select i.nome, c.nome as categoria from item_estoque i left join categoria_item c on c.id = i.categoria_item_id
        where i.tenant_id = $1 and i.deleted_at is null order by i.nome`,
      [t],
    );
  // O que a tela manda: as linhas novas (marcadas ao chegar), com a unidade sugerida e a categoria da prévia.
  const envioDaTela = (previa: any) => ({
    arquivo: previa.arquivo,
    itens: previa.linhas
      .filter((l: any) => l.situacao === 'novo')
      .map((l: any) => ({ nome: l.nomeFormatado, unidadeMedida: l.unidade, categoria: l.categoria || undefined })),
  });

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    for (const id of empresas) {
      for (const tabela of ['movimento_estoque', 'item_conversao', 'item_fornecedor', 'item_estoque_unidade', 'item_estoque', 'categoria_item', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = $1`, [id]);
      await q(`delete from empresa where id = $1`, [id]);
    }
    await pool.end();
  });

  it('exportar do Regem e importar num cadastro vazio, em CSV e em Excel: "Frios, queijos e laticínios" volta inteira (EST-R1-28)', async () => {
    const origem = await empresa();
    const s = estoque();
    const frios = await s.createCategoria(origem, { nome: 'Frios, queijos e laticínios' });
    const bebidas = await s.createCategoria(origem, { nome: 'Bebidas' });
    await s.createItem(origem, { nome: 'Queijo prato de teste', unidadeMedida: 'kg', categoriaItemId: (frios as any).id } as any);
    await s.createItem(origem, { nome: 'Refri de teste', unidadeMedida: 'fardo', categoriaItemId: (bebidas as any).id } as any);

    for (const formato of ['csv', 'xlsx'] as const) {
      const x = await planilha().exportar(origem, false, null, formato);
      const destino = await empresa(); // cadastro vazio
      const previa = await planilha().previa(destino, Buffer.from(x.base64, 'base64'), x.filename, null);
      expect([formato, previa.formato]).toEqual([formato, 'regem']);
      expect([formato, previa.linhas.map((l) => [l.nome, l.categoria])]).toEqual([
        formato,
        [['Queijo prato de teste', 'Frios, queijos e laticínios'], ['Refri de teste', 'Bebidas']],
      ]); // visto pelo auditor: "Frios"
      expect([formato, previa.categoriasNovas]).toEqual([formato, ['Bebidas', 'Frios, queijos e laticínios']]);

      const r = await planilha().importar(destino, envioDaTela(previa), null, ator);
      expect([formato, r.criados, [...r.categoriasCriadas].sort()]).toEqual([formato, 2, ['Bebidas', 'Frios, queijos e laticínios']]);
      expect([formato, await produtosDe(destino)]).toEqual([
        formato,
        [
          { nome: 'Queijo prato de teste', categoria: 'Frios, queijos e laticínios' },
          { nome: 'Refri de teste', categoria: 'Bebidas' },
        ],
      ]);
    }
  });

  it('o relatório do Alô Chefia ("Categorias", uma LISTA) continua usando a primeira da célula (EST-R1-28)', async () => {
    const t = await empresa();
    const arquivo = escreverXlsx([
      ['ID', 'Produto', 'Quantidade', 'Unidade', 'Último preço', 'Preço médio', 'Estoque mínimo', 'Categorias'],
      [1, 'queijo de teste peça', 2, 'kg', 9, 9, 0, 'INSUMO PRODUÇÃO DIURNA, RESFRIADOS'],
    ]);
    const previa = await planilha().previa(t, arquivo, 'estoque_completo.xlsx', null);
    expect(previa).toMatchObject({ formato: 'alochefia', categoriaEmLista: true, categoriasNovas: ['Insumo produção diurna'] });
    expect(previa.linhas[0].categoria).toBe('Insumo produção diurna');
  });

  it('a prévia só anuncia a categoria das linhas que entram: o produto que já existe não cria "Tempero" (EST-R1-30)', async () => {
    const t = await empresa();
    await estoque().createItem(t, { nome: 'Alho de teste', unidadeMedida: 'kg' } as any);
    const arquivo = escreverXlsx([
      ['Produto', 'Unidade', 'Categoria'],
      ['Alho de teste', 'kg', 'Tempero'], // já cadastrado: não entra
      ['Banana de teste', 'kg', 'Frutas'], // novo
    ]);
    const previa = await planilha().previa(t, arquivo, 'categorias.xlsx', null);
    expect(previa.linhas.map((l) => [l.nome, l.situacao])).toEqual([['Alho de teste', 'igual'], ['Banana de teste', 'novo']]);
    expect(previa.categoriasNovas).toEqual(['Frutas']); // visto pelo auditor: ["Frutas", "Tempero"]

    const r = await planilha().importar(t, envioDaTela(previa), null, ator);
    expect(r.categoriasCriadas).toEqual(previa.categoriasNovas); // o que a prévia anuncia é o que a importação cria
    expect(await categoriasDe(t)).toEqual(['Frutas']);
  });

  // AUDITORIA DO ESTOQUE ("Rodada 1" do PDF de 06/12/2026) — pelo SERVIÇO: a prévia recebe a leitura inteira do arquivo.
  it('EST-R1-89 e EST-R1-105 pelo serviço: o Excel com o custo em célula de TEXTO "R$ 1.234,50" lê 1234,5 e avisa o "dez" do saldo; o CSV com a linha 2 vazia diz linha 3', async () => {
    const t = await empresa();
    const p = planilha();
    const xlsx = escreverXlsx([
      ['Produto', 'Unidade', 'Custo médio', 'Saldo'],
      ['Farinha R1-89', 'kg', 'R$ 1.234,50', 'dez'],
    ]);
    const a: any = await p.previa(t, xlsx, 'texto.xlsx', null);
    expect(a.linhas[0]).toMatchObject({ custo: 1234.5, quantidade: null, naoLidos: [{ campo: 'quantidade', coluna: 'Saldo', valor: 'dez' }] }); // antes: custo null, sem aviso
    const b: any = await p.previa(t, Buffer.from('Produto;Unidade\r\n\r\nFarinha R1-105;kg\r\n', 'utf8'), 'vazia.csv', null);
    expect(b.linhas.map((l: any) => [l.nome, l.linha])).toEqual([['Farinha R1-105', 3]]); // antes: 2
  });

  // EST-R1-88: a ida e volta da planilha com a precisão GUARDADA — o cenário do auditor e, além dele, a casa abaixo de 0,000001 e o
  // custo com 8 casas (a importação cortava em 6). O mínimo, o custo e a quantidade são `numeric` sem limite no banco.
  it('EST-R1-88: exportar e reimportar (CSV e Excel) o produto em kg com mínimo e saldo 0,00004 e custo médio 22,123456 → os mesmos números gravados (antes: mínimo 0, saldo 0, custo 22,1235)', async () => {
    const origem = await empresa();
    const lo = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja origem', 'America/Sao_Paulo') returning id`, [origem]))[0].id;
    const produto = async (nome: string, unidade: string, minimo: string, custo: string, saldo: string) => {
      const [i] = await q(
        `insert into item_estoque (tenant_id, nome, unidade_medida, estoque_minimo, custo_medio) values ($1, $2, $3, $4::numeric, $5::numeric) returning id`,
        [origem, nome, unidade, minimo, custo],
      );
      await q(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, data) values ($1, $2, $3, 'ajuste', $4::numeric, '2026-12-06')`,
        [origem, lo, i.id, saldo],
      );
    };
    await produto('Farinha R1-88', 'kg', '0.00004', '22.123456', '0.00004');
    await produto('Açafrão R1-88', 'grama', '0.0000004', '1.23456789', '0.0000004');
    const p = planilha();
    for (const formato of ['csv', 'xlsx'] as const) {
      const x: any = await p.exportar(origem, true, null, formato);
      const destino = await empresa();
      const ld = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja destino', 'America/Sao_Paulo') returning id`, [destino]))[0].id;
      const previa: any = await p.previa(destino, Buffer.from(x.base64, 'base64'), x.filename, ld);
      const porNome = new Map(previa.linhas.map((l: any) => [l.nome, l]));
      expect([formato, porNome.get('Farinha R1-88')]).toEqual([
        formato,
        expect.objectContaining({ estoqueMinimo: 0.00004, quantidade: 0.00004, custo: 22.123456 }),
      ]); // visto pelo auditor: 0, 0 e 22,1235
      expect([formato, porNome.get('Açafrão R1-88')]).toEqual([
        formato,
        expect.objectContaining({ estoqueMinimo: 0.0000004, quantidade: 0.0000004, custo: 1.23456789 }),
      ]);
      // O que a tela manda (`importar-produtos.tsx`) com o mínimo, o custo e o saldo marcados: o número que a prévia leu.
      await p.importar(
        destino,
        {
          arquivo: previa.arquivo,
          itens: previa.linhas.map((l: any) => ({
            nome: l.nomeFormatado,
            unidadeMedida: l.unidade,
            estoqueMinimo: l.estoqueMinimo ?? undefined,
            custo: l.custo ?? undefined,
            quantidade: l.quantidade ?? undefined,
          })),
        },
        ld,
        ator,
      );
      const gravados = await q(
        `select i.nome, trim_scale(i.estoque_minimo)::text as minimo, trim_scale(i.custo_medio)::text as custo,
                (select trim_scale(sum(m.quantidade))::text from movimento_estoque m where m.item_id = i.id) as saldo
           from item_estoque i where i.tenant_id = $1 and i.deleted_at is null order by i.nome collate "C"`,
        [destino],
      );
      expect([formato, gravados]).toEqual([
        formato,
        [
          { nome: 'Açafrão R1-88', minimo: '0.0000004', custo: '1.23456789', saldo: '0.0000004' },
          { nome: 'Farinha R1-88', minimo: '0.00004', custo: '22.123456', saldo: '0.00004' },
        ],
      ]);
    }
  });
});
