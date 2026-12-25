import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { codigoDoDia } from '../../common/numero-do-dia.teste-spec';
import { CashbackService } from '../cashback/cashback.service';
import { ClienteService } from '../cliente/cliente.service';
import { assinarCliente } from '../cliente/cliente-token';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { CardapioService } from './cardapio.service';
import { type OpcaoDeHoje, RECUSA_DO_ITEM_SEM_PRODUTO, itensParaPedirDeNovo, opcaoDeHoje } from './pedir-de-novo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "PEÇA DE NOVO" E "PEDIR DE NOVO" (ERR-1917, a noite de 23/12/2026). O botão punha na sacola os itens do pedido antigo como
// estavam gravados: o do Anota AI, do iFood e da 99 não traz `produtoId`, e o fechamento respondia erro 500 (42601, `in ()`) — três
// clientes chegaram ao pagamento e desistiram. E as escolhas sumiam em todo pedido, também no do nosso cardápio.

const opcao = (id: string, x: Partial<OpcaoDeHoje> = {}): OpcaoDeHoje => ({
  id, produtoId: 'p', grupo: 'Adicionais', nome: id, codigo: null, origemOpcaoId: null, origemExterna: null, ...x,
});

describe('a opção de hoje de uma escolha do pedido antigo', () => {
  const bacon = opcao('bacon', { nome: 'Bacon', codigo: '12' });
  const cheddar = opcao('cheddar', { nome: 'Cheddar', codigo: '13' });

  it('liga pelo código PDV, com o nome diferente no canal', () => {
    expect(opcaoDeHoje({ nome: 'Adicional de bacon', codigo: ' 12 ', vezes: 1 }, [cheddar, bacon])).toBe(bacon);
  });

  it('sem código (ou com um que não existe mais), liga pelo nome igual, sem olhar maiúscula', () => {
    expect(opcaoDeHoje({ nome: 'BACON', vezes: 1 }, [cheddar, bacon])).toBe(bacon);
    expect(opcaoDeHoje({ nome: 'cheddar', codigo: '99', vezes: 1 }, [cheddar, bacon])).toBe(cheddar);
  });

  it('a identidade no canal e a opção do catálogo que a criou passam na frente do código', () => {
    const doCanal = opcao('do-canal', { nome: 'Outro nome', codigo: '99', origemExterna: 'cardapio_web:1:2' });
    expect(opcaoDeHoje({ nome: 'Bacon', codigo: '12', origem: 'cardapio_web:1:2', vezes: 1 }, [bacon, doCanal])).toBe(doCanal);
    const daOrigem = opcao('da-origem', { nome: 'Bacon em tiras', codigo: '77', origemOpcaoId: 'origem-1' });
    expect(opcaoDeHoje({ nome: 'Bacon', codigo: '12', origemOpcaoId: 'origem-1', vezes: 1 }, [bacon, daOrigem])).toBe(daOrigem);
  });

  it('o mesmo código em duas opções: a de mesmo nome, depois a da etapa de mesmo nome; ainda em dúvida, não liga', () => {
    const coca = opcao('coca', { nome: 'Coca', codigo: '5', grupo: 'Bebida' });
    const guarana = opcao('guarana', { nome: 'Guaraná', codigo: '5', grupo: 'Bebida' });
    expect(opcaoDeHoje({ nome: 'Guaraná', codigo: '5', vezes: 1 }, [coca, guarana])).toBe(guarana);
    const cocaExtra = opcao('coca-extra', { nome: 'Coca', codigo: '5', grupo: 'Bebida extra' });
    expect(opcaoDeHoje({ nome: 'Coca', codigo: '5', grupo: 'Bebida extra', vezes: 1 }, [coca, cocaExtra])).toBe(cocaExtra);
    expect(opcaoDeHoje({ nome: 'Coca', codigo: '5', vezes: 1 }, [coca, cocaExtra])).toBeNull();
  });

  it('nada parecido: não inventa', () => {
    expect(opcaoDeHoje({ nome: 'Guaravita', codigo: '25', vezes: 1 }, [bacon, cheddar])).toBeNull();
    expect(opcaoDeHoje({ nome: '', codigo: '', vezes: 1 }, [opcao('sem-nome', { nome: '', codigo: '' })])).toBeNull();
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pedir-de-novo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('"Peça de novo": o pedido antigo ligado ao cardápio de hoje (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const vendas = new VendasService(db, auditoria, eventos, new ProducaoPedidoService(db, auditoria, eventos), new FiscalService(db, auditoria), {} as any);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const novo = async (s: string, p: any[]) => (await q(`${s} returning id`, p))[0].id as string;
  // A entrada do pedido, reduzida ao que o teste lê (como no `pedido-publico-prova-pg.spec`): grava a linha.
  const codigoNovo = codigoDoDia();
  const delivery = {
    ingest: async (tenantId: string, unidadeId: string | null, canal: string, n: any) => {
      const displayId = codigoNovo(tenantId, n.displayId);
      const id = await novo(
        `insert into pedido_externo (tenant_id, unidade_id, canal, display_id, cliente_nome, cliente_telefone, tipo, itens, total, status)
         values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,'novo')`,
        [tenantId, unidadeId, canal, displayId, n.cliente, n.clienteTelefone, n.tipo, JSON.stringify(n.itens), n.total],
      );
      return { id, displayId, status: 'novo', unidadeId };
    },
    aceitarSeAutomatico: async (_t: string, _u: any, ped: any) => ped,
  } as any;
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, {} as any);
  const clientes = new ClienteService(db, {} as any, auditoria);
  const empresas: string[] = [];
  const edgeOriginal = process.env.EDGE_MODE;
  const segredoOriginal = process.env.CLIENTE_TOKEN_SECRET;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    if (!process.env.JWT_SECRET && !segredoOriginal) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomUUID()}`;
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(
          `create table if not exists ${t} (id uuid primary key default gen_random_uuid(),
             tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`,
        )
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterAll(async () => {
    if (edgeOriginal !== undefined) process.env.EDGE_MODE = edgeOriginal;
    if (segredoOriginal === undefined) delete process.env.CLIENTE_TOKEN_SECRET;
    else process.env.CLIENTE_TOKEN_SECRET = segredoOriginal;
    if (empresas.length) {
      for (const t of ['impressao_job', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'movimento_estoque', 'comanda',
        'cliente_endereco', 'cliente', 'cardapio_config', 'complemento_opcao', 'complemento_grupo', 'produto_variacao', 'produto',
        'categoria_produto', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  async function loja() {
    const t = await novo(`insert into empresa (nome) values ($1)`, ['teste pedir de novo']);
    empresas.push(t);
    const u = await novo(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste')`, [t]);
    const cat = await novo(`insert into categoria_produto (tenant_id, nome) values ($1,'Lanches')`, [t]);
    const token = `tk-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo) values ($1,$2,$3,true,'retirada')`, [t, u, token]);
    const produto = (nome: string, codigo: string | null, x: { preco?: number; ativo?: boolean; noCardapio?: boolean; excluido?: boolean; foto?: string } = {}) =>
      novo(
        `insert into produto (tenant_id, nome, codigo, categoria_id, preco_venda, vai_para_producao, controla_estoque, ativo, disponivel_cardapio, imagem_ref, deleted_at)
         values ($1,$2,$3,$4,$5,false,false,$6,$7,$8, case when $9 then now() end)`,
        [t, nome, codigo, cat, x.preco ?? 20, x.ativo !== false, x.noCardapio !== false, x.foto ?? null, x.excluido === true],
      );
    const variacao = (produtoId: string, nome: string, codigo: string | null, ativo = true) =>
      novo(`insert into produto_variacao (tenant_id, produto_id, nome, codigo, preco_venda, ativo) values ($1,$2,$3,$4,25,$5)`, [t, produtoId, nome, codigo, ativo]);
    const etapa = (produtoId: string, nome: string, x: { min?: number; max?: number; obrigatorio?: boolean } = {}) =>
      novo(
        `insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio) values ($1,$2,$3,'adicionar',$4,$5,$6)`,
        [t, produtoId, nome, x.min ?? 0, x.max ?? null, x.obrigatorio === true],
      );
    const opcaoNa = (grupoId: string, nome: string, codigo: string | null, x: { preco?: number; saiu?: boolean; origem?: string | null } = {}) =>
      novo(
        `insert into complemento_opcao (tenant_id, grupo_id, nome, codigo_pdv, preco_delta, origem_opcao_id, deleted_at)
         values ($1,$2,$3,$4,$5,$6, case when $7 then now() end)`,
        [t, grupoId, nome, codigo, x.preco ?? 0, x.origem ?? null, x.saiu === true],
      );
    const cliente = await novo(`insert into cliente (tenant_id, nome, telefone) values ($1,'Cliente de teste','21955550317')`, [t]);
    const pedido = (canal: string, itens: any[]) =>
      novo(
        `insert into pedido_externo (tenant_id, unidade_id, canal, display_id, cliente_nome, cliente_telefone, cliente_id, tipo, itens, total, status)
         values ($1,$2,$3,'77','Cliente de teste','21955550317',$4,'entrega',$5::jsonb,58,'concluido')`,
        [t, u, canal, cliente, JSON.stringify(itens)],
      );
    return { t, u, token, cliente, clienteToken: assinarCliente(cliente, t), produto, variacao, etapa, opcaoNa, pedido };
  }

  // O que o Anota AI grava: o código PDV e os nomes, sem `produtoId`; os complementos em lista e em texto.
  const doAnotaAi = (codigo: string, descricao: string, extras: { nome: string; codigo: string | null; quantidade?: number }[] = [], x: any = {}) => ({
    codigo, descricao, quantidade: 1, precoUnitario: 29, observacao: null,
    complementos: extras.map((e) => ((e.quantidade ?? 1) > 1 ? `${e.quantidade}x ${e.nome}` : e.nome)).join(' · '),
    complementosItens: extras.map((e) => ({ quantidade: 1, ...e })), ...x,
  });

  describe('liga cada item ao produto e às opções de hoje', () => {
    it('Anota AI: pelo código, com a bebida e o adicional; a opção que o produto não tem mais vem só com o nome', async () => {
      const l = await loja();
      const trio = await l.produto('TRIO X-Bacon', '1010', { foto: 'fotos/trio.jpg' });
      const bebida = await l.etapa(trio, 'Escolha a Bebida', { min: 1, max: 1, obrigatorio: true });
      const lata = await l.opcaoNa(bebida, 'Coca-Cola lata', '10');
      const extras = await l.etapa(trio, 'Adicionais', { max: 10 });
      const bacon = await l.opcaoNa(extras, 'Bacon', '12', { preco: 4 });

      const [i] = await itensParaPedirDeNovo(db, l.t, [
        doAnotaAi('1010', 'Trio X Bacon', [{ nome: 'Coca Cola - Lata', codigo: '10' }, { nome: 'Bacon', codigo: '12', quantidade: 2 }, { nome: 'Guaravita', codigo: '25' }],
          { quantidade: 2, observacao: ' sem maionese ' }),
      ]);

      expect(i).toEqual({
        produtoId: trio, variacaoId: null, nome: 'TRIO X-Bacon', descricao: 'Trio X Bacon', imagemRef: 'fotos/trio.jpg', quantidade: 2,
        observacao: 'sem maionese', precoUnitario: 29,
        escolhas: [
          { id: lata, nome: 'Coca-Cola lata', vezes: 1 },
          { id: bacon, nome: 'Bacon', vezes: 2 },
          { id: null, nome: 'Guaravita', vezes: 1 },
        ],
      });
    });

    it('sem código no canal, pelo nome igual; o que não existe mais no cadastro fica sem produto, com o nome do pedido', async () => {
      const l = await loja();
      const suco = await l.produto('Suco de Laranja', null);
      const r = await itensParaPedirDeNovo(db, l.t, [doAnotaAi('', ' suco de laranja '), doAnotaAi('999', 'Combo de Natal')]);
      expect(r.map((i) => [i.produtoId, i.nome])).toEqual([[suco, 'Suco de Laranja'], [null, 'Combo de Natal']]);
    });

    it('pedido de até 16/09, só com o texto dos complementos: pelo nome, com as vezes e o "Sem"', async () => {
      const l = await loja();
      const x = await l.produto('X-Tudo', '30');
      const g = await l.etapa(x, 'Do seu jeito');
      const [bacon, semCebola] = [await l.opcaoNa(g, 'Bacon', '12'), await l.opcaoNa(g, 'Sem cebola', null)];
      const [i] = await itensParaPedirDeNovo(db, l.t, [{ codigo: '30', descricao: 'X-Tudo', quantidade: 1, complementos: '2x Bacon · Sem Cebola' }]);
      expect(i.escolhas).toEqual([{ id: bacon, nome: 'Bacon', vezes: 2 }, { id: semCebola, nome: 'Sem cebola', vezes: 1 }]);
    });

    it('nosso cardápio: a variação e a opção repetida seguem; a opção recriada ao salvar o cadastro vira a de hoje', async () => {
      const l = await loja();
      const x = await l.produto('X-Bacon', '20');
      const grande = await l.variacao(x, 'Grande', null);
      const antiga = await l.etapa(x, 'Adicionais');
      const origem = randomUUID();
      const baconAntigo = await l.opcaoNa(antiga, 'Bacon', '12', { saiu: true, origem });
      await q('update complemento_grupo set deleted_at = now() where id = $1', [antiga]);
      const hoje = await l.etapa(x, 'Adicionais');
      const bacon = await l.opcaoNa(hoje, 'Bacon em tiras', '12', { origem });
      const cheddar = await l.opcaoNa(hoje, 'Cheddar', '13');

      const [i] = await itensParaPedirDeNovo(db, l.t, [
        { produtoId: x, variacaoId: grande, opcaoIds: [baconAntigo, cheddar, baconAntigo], descricao: 'X-Bacon · Grande (2x Bacon, Cheddar)', quantidade: 1, precoUnitario: 33 },
      ]);
      expect(i).toMatchObject({ produtoId: x, variacaoId: grande, nome: 'X-Bacon' });
      expect(i.escolhas).toEqual([{ id: bacon, nome: 'Bacon em tiras', vezes: 2 }, { id: cheddar, nome: 'Cheddar', vezes: 1 }]);
    });

    it('a variação desligada volta sem ela (a tela pede a escolha)', async () => {
      const l = await loja();
      const x = await l.produto('X-Salada', '21');
      const gigante = await l.variacao(x, 'Gigante', null, false);
      const [i] = await itensParaPedirDeNovo(db, l.t, [{ produtoId: x, variacaoId: gigante, descricao: 'X-Salada · Gigante', quantidade: 1 }]);
      expect(i).toMatchObject({ produtoId: x, variacaoId: null });
    });

    it('o canal que vende cada tamanho com o código dele: o produto e a variação', async () => {
      const l = await loja();
      const coca = await l.produto('Coca-Cola', '500');
      const litro = await l.variacao(coca, '1 litro', '501');
      const [i] = await itensParaPedirDeNovo(db, l.t, [doAnotaAi('501', 'Coca 1L')]);
      expect(i).toMatchObject({ produtoId: coca, variacaoId: litro, nome: 'Coca-Cola' });
    });

    it('o produto do pedido foi excluído ou desligado: vale o de mesmo código, com as opções dele', async () => {
      const l = await loja();
      const excluido = await l.produto('X-Egg', '40', { excluido: true });
      const etapaVelha = await l.etapa(excluido, 'Adicionais');
      const ovoVelho = await l.opcaoNa(etapaVelha, 'Ovo', '14');
      const copia = await l.produto('X-Egg (cópia)', null, { ativo: false });
      const atual = await l.produto('X-Egg da casa', '40');
      const ovo = await l.opcaoNa(await l.etapa(atual, 'Adicionais'), 'Ovo', '14');
      const r = await itensParaPedirDeNovo(db, l.t, [
        { produtoId: excluido, opcaoIds: [ovoVelho], descricao: 'X-Egg (Ovo)', quantidade: 1 },
        { produtoId: copia, descricao: 'X-Egg (cópia)', quantidade: 1 },
      ]);
      expect(r[0]).toMatchObject({ produtoId: atual, nome: 'X-Egg da casa', escolhas: [{ id: ovo, nome: 'Ovo', vezes: 1 }] });
      expect(r[1]).toMatchObject({ produtoId: null, nome: 'X-Egg (cópia)' });
    });

    it('nome repetido: passa na frente o que está à venda no cardápio, qualquer que seja a ordem no cadastro', async () => {
      const l = await loja();
      const foraDoCardapio = { noCardapio: false };
      const [batata] = [await l.produto('Batata', '60'), await l.produto('Batata', '61', foraDoCardapio)];
      const [, suco] = [await l.produto('Suco', '70', foraDoCardapio), await l.produto('Suco', '71')];
      const r = await itensParaPedirDeNovo(db, l.t, [doAnotaAi('', 'Batata'), doAnotaAi('', 'Suco')]);
      expect(r.map((i) => i.produtoId)).toEqual([batata, suco]);
    });

    it('o produto de outra empresa com o mesmo código nunca entra', async () => {
      const [l, vizinha] = [await loja(), await loja()];
      const deLa = await vizinha.produto('X-Bacon', '20');
      const r = await itensParaPedirDeNovo(db, l.t, [doAnotaAi('20', 'X-Bacon'), { produtoId: deLa, descricao: 'X-Bacon', quantidade: 1 }]);
      expect(r.map((i) => i.produtoId)).toEqual([null, null]);
    });

    it('pedido sem itens legíveis: lista vazia', async () => {
      expect(await itensParaPedirDeNovo(db, randomUUID(), null)).toEqual([]);
      expect(await itensParaPedirDeNovo(db, randomUUID(), [null, 'x'])).toEqual([]);
    });
  });

  it('as duas rotas (o cartão da vitrine e "Sua conta") devolvem os itens ligados', async () => {
    const l = await loja();
    const x = await l.produto('X-Bacon', '20', { foto: 'fotos/x-bacon.jpg' });
    const bacon = await l.opcaoNa(await l.etapa(x, 'Adicionais'), 'Bacon', '12');
    const pedido = await l.pedido('anotaai', [doAnotaAi('20', 'X Bacon', [{ nome: 'Bacon', codigo: '12' }])]);
    const ligado = { produtoId: x, nome: 'X-Bacon', imagemRef: 'fotos/x-bacon.jpg', escolhas: [{ id: bacon, nome: 'Bacon', vezes: 1 }] };
    expect(await cardapio.ultimoPedidoPublico(l.token, l.clienteToken)).toMatchObject({ id: pedido, displayId: '77', total: 58, itens: [ligado] });
    expect(await clientes.pedirDeNovo(l.token, l.clienteToken, pedido)).toMatchObject({ itens: [ligado] });
  });

  describe('o fechamento', () => {
    const fechar = (l: Awaited<ReturnType<typeof loja>>, itens: any[]) =>
      cardapio.receberPedido(l.token, {
        tipo: 'retirada', cliente: 'Cliente de teste', telefone: '21955550317', clienteToken: l.clienteToken, formaPagamento: 'Dinheiro', itens,
      } as any) as Promise<any>;

    it('item sem produto (a aba aberta desde antes): recusa com o que fazer, nunca erro 500, e nada fica gravado', async () => {
      const l = await loja();
      const x = await l.produto('X-Bacon', '20');
      for (const produtoId of [undefined, null, '', 'x-bacon'])
        for (const itens of [[{ produtoId, quantidade: 1 }], [{ produtoId, quantidade: 1 }, { produtoId: x, quantidade: 1 }]])
          await expect(fechar(l, itens)).rejects.toMatchObject({ status: 400, message: RECUSA_DO_ITEM_SEM_PRODUTO });
      expect(await q('select 1 from pedido_externo where tenant_id = $1', [l.t])).toHaveLength(0);
    });

    it('o pedido do Anota AI repetido fecha com o produto, a bebida e o preço de hoje', async () => {
      const l = await loja();
      const trio = await l.produto('TRIO X-Bacon', '1010', { preco: 35 });
      const lata = await l.opcaoNa(await l.etapa(trio, 'Escolha a Bebida', { min: 1, max: 1, obrigatorio: true }), 'Coca-Cola lata', '10', { preco: 2 });
      const [i] = await itensParaPedirDeNovo(db, l.t, [doAnotaAi('1010', 'Trio X Bacon', [{ nome: 'Coca lata', codigo: '10' }])]);
      const r = await fechar(l, [
        { produtoId: i.produtoId, variacaoId: i.variacaoId, complementos: i.escolhas.map((e) => e.id), quantidade: i.quantidade },
      ]);
      expect(r.total).toBe(37);
      const [gravado] = await q('select itens from pedido_externo where tenant_id = $1', [l.t]);
      expect(gravado.itens).toHaveLength(1);
      expect(gravado.itens[0]).toMatchObject({ produtoId: trio, opcaoIds: [lata] });
    });
  });
});
