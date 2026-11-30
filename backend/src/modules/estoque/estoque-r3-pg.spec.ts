import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { EstoqueService } from './estoque.service';
import { FornecedorService } from '../fornecedor/fornecedor.service';
import { RecebimentoService } from '../recebimento/recebimento.service';
import { CreateRecebimentoDto } from '../recebimento/dto/create-recebimento.dto';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { gravarEstoqueMinimoDaLoja } from '../../common/custo-loja';
import { hojeISO, somarDias } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 3 (30/11/2026), contra Postgres (TEST_PG_URL):
//  EST-R3-01: a nota avulsa confirmava o produto de "Validade obrigatória no recebimento" sem data, lote nem pendência.
//  EST-R3-08: a troca de unidade recusada já tinha gravado o mínimo da filial (1 → 50).
//  EST-R3-09: a ficha do produto não apagava a validade, o prazo após aberto e a categoria (o servidor aceita o null).
//  EST-R3-12: dois cliques em "Criar categoria" criavam duas categorias.
//  EST-R3-13: a lista de fornecedores ia inteira — agora busca, página e os escolhidos pelo id, com a rota antiga igual.
//  EST-R2-10 (reteste): a mesma gaveta da perda com OUTRA loja ou outro lote devolvia a perda anterior como sucesso.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estoque-r3-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(90_000);

descrever('estoque, rodada 3: nota avulsa, mínimo da filial, campos opcionais, categoria, fornecedores e perda (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const empresas: string[] = [];
  const auditoria = { registrar: async () => undefined } as any;
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;

  async function empresa(nome: string) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, nome]);
    empresas.push(t);
    return t;
  }
  afterAll(async () => {
    for (const t of empresas) {
      for (const tab of ['movimento_lote', 'lote', 'desperdicio', 'movimento_estoque', 'recebimento_item', 'recebimento', 'item_estoque_unidade', 'item_estoque', 'categoria_item', 'fornecedor', 'colaborador', 'unidade'])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from auditoria where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [t]).catch(() => undefined);
    }
    await pool.end();
  });
  const estoque = () => new (EstoqueService as any)(db, auditoria, new EventEmitter2()) as EstoqueService;

  it('EST-R3-08: a troca kg → grama recusada (produto com histórico) não grava o mínimo da filial — fica 1, não 50', async () => {
    const t = await empresa('teste minimo r3');
    const a = (await q(`insert into unidade (tenant_id, nome) values ($1, 'A') returning id`, [t]))[0].id;
    await q(`insert into unidade (tenant_id, nome) values ($1, 'B')`, [t]);
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, $2, 'Farinha da A', 'kg') returning id`, [t, a]);
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'entrada', 5, 'teste', $4)`, [t, a, item, hojeISO()]);
    await gravarEstoqueMinimoDaLoja(db, t, item, a, 1);
    await expect(estoque().updateItem(t, item, { unidadeMedida: 'grama', estoqueMinimo: 50 } as any, a, ator)).rejects.toMatchObject({ status: 409 });
    const [{ m }] = await q(`select estoque_minimo::float8 m from item_estoque_unidade where item_id = $1 and unidade_id = $2`, [item, a]);
    expect(m).toBe(1); // antes: 50 — gravado antes da transação que recusou
    // A edição boa grava os dois juntos.
    await estoque().updateItem(t, item, { estoqueMinimo: 3 } as any, a, ator);
    expect((await q(`select estoque_minimo::float8 m from item_estoque_unidade where item_id = $1 and unidade_id = $2`, [item, a]))[0].m).toBe(3);
  });

  it('EST-R3-09: a edição com null APAGA a validade, o prazo após aberto e a categoria; ausente mantém', async () => {
    const t = await empresa('teste campos r3');
    const s = estoque();
    const [{ id: cat }] = await q(`insert into categoria_item (tenant_id, nome) values ($1, 'Secos') returning id`, [t]);
    const [{ id: item }] = await q(
      `insert into item_estoque (tenant_id, nome, unidade_medida, validade, validade_aberto_dias, categoria_item_id) values ($1, 'Arroz', 'kg', $2, 3, $3) returning id`,
      [t, somarDias(hojeISO(), 30), cat],
    );
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const { CreateItemDto } = await import('./dto/create-item.dto');
    const dto: any = await pipe.transform({ nome: 'Arroz', validade: null, validadeAbertoDias: null, categoriaItemId: null }, { type: 'body', metatype: CreateItemDto });
    await s.updateItem(t, item, dto, null, ator);
    const [lido] = await q(`select validade, validade_aberto_dias, categoria_item_id from item_estoque where id = $1`, [item]);
    expect(lido).toEqual({ validade: null, validade_aberto_dias: null, categoria_item_id: null });
    // Ausente (o vazio que já era vazio) não mexe.
    await q(`update item_estoque set validade_aberto_dias = 2 where id = $1`, [item]);
    await s.updateItem(t, item, { nome: 'Arroz' } as any, null, ator);
    expect((await q(`select validade_aberto_dias from item_estoque where id = $1`, [item]))[0].validade_aberto_dias).toBe(2);
  });

  it('EST-R3-12: dois envios de "Criar categoria" com a mesma chave criam UMA categoria (e sem chave, como antes)', async () => {
    const t = await empresa('teste categoria r3');
    const s = estoque();
    const chave = randomUUID();
    const [c1, c2] = await Promise.all([
      s.createCategoria(t, { nome: 'Laticínios', chave }),
      s.createCategoria(t, { nome: 'Laticínios', chave }),
    ]);
    expect(c1.id).toBe(c2.id);
    expect((await q(`select count(*)::int n from categoria_item where tenant_id = $1`, [t]))[0].n).toBe(1); // antes: 2
    const outra = await s.createCategoria(t, { nome: 'Bebidas' });
    expect(outra.id).toBeTruthy();
  });

  it('EST-R3-13: fornecedores — sem parâmetro, a lista inteira; com busca, página estável e os escolhidos pelo id, só da empresa', async () => {
    const t = await empresa('teste fornecedores r3');
    const outra = await empresa('outra empresa fornecedores r3');
    const s = new FornecedorService(db);
    const nomes = ['Atacadão', 'Bebidas Sul', 'Casa do Pão', 'Distribuidora Leite', 'Embalagens Bom', 'Frigorífico Sul'];
    for (const nome of nomes) await s.create(t, { nome } as any);
    await s.create(outra, { nome: 'Bebidas Sul' } as any);
    const todos: any[] = await s.findAll(t);
    expect(todos.map((f) => f.nome)).toEqual(nomes);
    const busca: any[] = await s.findAll(t, { busca: 'sul' });
    expect(busca.map((f) => f.nome)).toEqual(['Bebidas Sul', 'Frigorífico Sul']); // a da outra empresa fica de fora
    const p1: any[] = await s.findAll(t, { limite: '4' });
    const ultimo = p1[p1.length - 1];
    const p2: any[] = await s.findAll(t, { limite: '4', apos: `${ultimo.nome}|${ultimo.id}` });
    expect([...p1, ...p2].map((f) => f.nome)).toEqual(nomes);
    const escolhidos: any[] = await s.findAll(t, { ids: `${todos[2].id},${todos[5].id}` });
    expect(escolhidos.map((f) => f.nome)).toEqual(['Casa do Pão', 'Frigorífico Sul']);
    expect(await s.findAll(t, { ids: 'nada' })).toEqual([]);
  });

  describe('EST-R3-01 — a nota avulsa e a validade obrigatória', () => {
    async function nota() {
      const t = await empresa('teste nota avulsa r3');
      const loja = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]))[0].id;
      const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, validade_obrigatoria) values ($1, 'Iogurte', 'unidade', true) returning id`, [t]);
      const [{ id: livre }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Guardanapo', 'unidade') returning id`, [t]);
      const s = new RecebimentoService(db, auditoria, { emit: () => true } as any);
      // Quem confere (o `conferido_por_id` tem chave estrangeira para o colaborador).
      const [{ id: quem }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Conferente de teste') returning id`, [t]);
      return { t, loja, item, livre, s, quem };
    }
    it('validade em branco no produto obrigatório: o rascunho é recusado (antes: entrava sem lote nem pendência)', async () => {
      const { t, loja, item, s } = await nota();
      await expect(s.create(t, { itens: [{ itemId: item, qtdRecebida: 4 }] } as any, loja)).rejects.toMatchObject({ status: 400 });
      // O rascunho antigo (gravado antes da regra) também não confirma.
      const [{ id: rec }] = await q(`insert into recebimento (tenant_id, unidade_id, data, status) values ($1, $2, $3, 'aberto') returning id`, [t, loja, hojeISO()]);
      await q(`insert into recebimento_item (tenant_id, recebimento_id, item_id, qtd_recebida) values ($1, $2, $3, 4)`, [t, rec, item]);
      await expect(s.confirmar(t, randomUUID(), 'gerente', rec, loja)).rejects.toMatchObject({ status: 400 });
      expect((await q(`select count(*)::int n from movimento_estoque where tenant_id = $1`, [t]))[0].n).toBe(0);
    });
    it('"não sei": entra no estoque e o lote nasce com a validade PENDENTE; "sem validade": entra sem lote', async () => {
      const { t, loja, item, s, quem } = await nota();
      const r1: any = await s.create(t, { itens: [{ itemId: item, qtdRecebida: 4, validadePendente: true }] } as any, loja);
      const c1: any = await s.confirmar(t, quem, 'gerente', r1.id, loja);
      expect(c1.entradas).toBe(1);
      const lotes = await q(`select validade, validade_pendente, quantidade::float8 q from lote where tenant_id = $1`, [t]);
      expect(lotes).toEqual([{ validade: null, validade_pendente: true, q: 4 }]);
      const r2: any = await s.create(t, { itens: [{ itemId: item, qtdRecebida: 2, validadeIndefinida: true }] } as any, loja);
      await s.confirmar(t, quem, 'gerente', r2.id, loja);
      expect((await q(`select count(*)::int n from lote where tenant_id = $1`, [t]))[0].n).toBe(1);
      expect((await q(`select validade_indefinida from recebimento_item where recebimento_id = $1`, [r2.id]))[0].validade_indefinida).toBe(true);
      // Duas escolhas na mesma linha: recusado.
      await expect(s.create(t, { itens: [{ itemId: item, qtdRecebida: 1, validade: somarDias(hojeISO(), 5), validadePendente: true }] } as any, loja)).rejects.toMatchObject({ status: 400 });
    });
    it('o produto SEM a marca segue livre (data opcional; "não sei" não cria pendência) e os campos passam pelo pipe (V100)', async () => {
      const { t, loja, livre, s, quem } = await nota();
      const r: any = await s.create(t, { itens: [{ itemId: livre, qtdRecebida: 3, validadePendente: true }] } as any, loja);
      await s.confirmar(t, quem, 'gerente', r.id, loja);
      expect((await q(`select count(*)::int n from lote where tenant_id = $1`, [t]))[0].n).toBe(0);
      const pipe = new ValidationPipe({ whitelist: true, transform: true });
      const dto: any = await pipe.transform(
        { itens: [{ itemId: livre, qtdRecebida: 1, validadePendente: true }, { itemId: livre, qtdRecebida: 1, validadeIndefinida: true }] },
        { type: 'body', metatype: CreateRecebimentoDto },
      );
      expect([dto.itens[0].validadePendente, dto.itens[1].validadeIndefinida]).toEqual([true, true]);
    });
  });

  it('EST-R2-10 (R3): a mesma gaveta da perda com OUTRA loja ou outro lote é recusada (409); igual, devolve a primeira', async () => {
    const t = await empresa('teste perda r3');
    const a = (await q(`insert into unidade (tenant_id, nome) values ($1, 'A') returning id`, [t]))[0].id;
    const b = (await q(`insert into unidade (tenant_id, nome) values ($1, 'B') returning id`, [t]))[0].id;
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Queijo', 'kg') returning id`, [t]);
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'entrada', 10, 'teste', $4)`, [t, a, item, hojeISO()]);
    const lote = async () =>
      (await q(`insert into lote (tenant_id, item_id, unidade_id, validade, quantidade, entrada) values ($1, $2, $3, $4, 5, $5) returning id`, [t, item, a, somarDias(hojeISO(), 9), hojeISO()]))[0].id;
    const loteA = await lote();
    const loteB = await lote();
    const s = new DesperdicioService(db);
    const chave = randomUUID();
    const base = { chave, descricao: 'Perda', itemId: item, quantidade: 2, loteId: loteB } as any;
    const p1: any = await s.create(t, base, a);
    await expect(s.create(t, { ...base, loteId: loteA }, a)).rejects.toMatchObject({ status: 409 }); // antes: devolvia a de B
    await expect(s.create(t, base, b)).rejects.toMatchObject({ status: 409 }); // outra loja no topo
    const igual: any = await s.create(t, base, a);
    expect(igual.id).toBe(p1.id);
    expect((await q(`select count(*)::int n from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio'`, [t]))[0].n).toBe(1);
  });
});
