// SÓ PARA SPECS — o cardápio de verdade num Postgres de teste, com os serviços como a API os monta: os insumos entram pelo Estoque (com o
// retrato do rótulo), as fichas ligam, o prato responde. O relógio fica parado onde o teste quer. O nome do arquivo (`.teste-spec.ts`)
// fica fora do build e não roda sozinho.
import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../../db/schema';
import { CashbackService } from '../cashback/cashback.service';
import { EstoqueService } from '../estoque/estoque.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { ProdutoService } from '../produto/produto.service';
import { CardapioService } from './cardapio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A marcação dos alérgenos conferida no rótulo. */
export const conferido = (contem: string[] = [], extra: Record<string, unknown> = {}) => ({ conferido: true, contem, podeConter: [], gluten: null, lactose: null, ...extra });

/** O que a recusa disse: `{ status, code, message }`. Se não recusou, o teste para aqui. */
export async function recusa(pedido: Promise<unknown>): Promise<{ status: number; code?: string; message: string }> {
  let respondeu: unknown;
  try {
    respondeu = await pedido;
  } catch (e) {
    if (e instanceof HttpException) {
      const r = e.getResponse() as any;
      return { status: e.getStatus(), ...(typeof r === 'string' ? { message: r } : r) };
    }
    throw e;
  }
  throw new Error(`era para recusar, e respondeu ${JSON.stringify(respondeu)?.slice(0, 200)}`);
}

export function abrirOCardapio(url: string) {
  // Duas conexões: quem abrir uma transação e pedir outra por fora trava aqui (V136).
  const pool = new Pool({ connectionString: url, max: 2 });
  const db = drizzle(pool, { schema }) as any;
  const trilha: any[] = [];
  const auditoria: any = {
    registrar: async (e: any) => void trilha.push(e),
    registrarNaTransacao: async (_tx: any, e: any) => void trilha.push({ ...e, naTransacao: true }),
  };
  const flash: any = { flashProdutos: async () => undefined, flashPausas: async () => undefined };
  const estoque = new EstoqueService(db, auditoria);
  const produtos = new ProdutoService(db, auditoria, flash, {} as any);
  const cardapio = new CardapioService(
    db, {} as any, {} as any, {} as any, new FidelidadeService(db), new CashbackService(db), { emit: () => true } as any, flash, auditoria,
  );

  const q = async (texto: string, params: unknown[] = []): Promise<any[]> => (await pool.query(texto, params)).rows;
  const id = async (texto: string, params: unknown[] = []): Promise<string> => (await q(texto, params))[0].id;

  const relogio = jest.spyOn(Date, 'now');
  /** Que horas são, no relógio de Brasília: "2027-01-19 10:40". */
  const agora = (quando: string): number => {
    const ms = Date.parse(`${quando.replace(' ', 'T')}:00-03:00`);
    relogio.mockReturnValue(ms);
    return ms;
  };

  const empresas: string[] = [];
  /** Uma empresa nova, com as lojas (e o estado de cada uma) e a gerente que confere os rótulos. */
  async function empresa(lojas: { nome: string; uf?: string | null }[]) {
    const t = await id(`insert into empresa (nome) values ('Rede de teste do cardápio') returning id`);
    empresas.push(t);
    const ids: string[] = [];
    for (const l of lojas) {
      const loja = await id(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, 'America/Sao_Paulo') returning id`, [t, l.nome]);
      if (l.uf) await q(`insert into fiscal_config (tenant_id, unidade_id, uf) values ($1, $2, $3)`, [t, loja, l.uf]);
      ids.push(loja);
    }
    const pessoa = async (nome: string, categoria: string, loja: string | null) => ({
      tenantId: t,
      nome,
      categoria,
      unidadeId: loja,
      colaboradorId: await id(`insert into colaborador (tenant_id, unidade_id, nome, status) values ($1, $2, $3, 'ativo') returning id`, [t, loja, nome]),
    });
    const marina = await pessoa('Marina Lopes', 'gerente', ids[0] ?? null);
    const categoria = await id(`insert into categoria_produto (tenant_id, nome) values ($1, 'Cardápio') returning id`, [t]);

    /** O insumo entra pelo Estoque, com a marcação do rótulo, as marcas e os fornecedores. */
    const insumo = async (nome: string, dto: Record<string, unknown> = {}, quem: any = marina): Promise<string> =>
      ((await estoque.createItem(t, { nome, unidadeMedida: 'unidade', ...dto } as any, null, quem)) as any).id;
    const mudarInsumo = (qual: string, dto: Record<string, unknown>, quem: any = marina) => estoque.updateItem(t, qual, dto as any, null, quem) as Promise<any>;
    const fornecedor = (nome: string) => id(`insert into fornecedor (tenant_id, nome) values ($1, $2) returning id`, [t, nome]);
    /** Uma linha da ficha: o id do insumo, uma sub-receita ou a embalagem (só no delivery). */
    type Linha = string | { sub: string } | { embalagem: string };
    const ficha = async (nome: string, linhas: Linha[]): Promise<string> => {
      const f = await id(`insert into ficha_tecnica (tenant_id, nome) values ($1, $2) returning id`, [t, nome]);
      for (const l of linhas)
        await q(
          `insert into ficha_ingrediente (tenant_id, ficha_id, item_id, sub_ficha_id, insumo_nome, somente_delivery) values ($1, $2, $3, $4, 'linha', $5)`,
          [t, f, typeof l === 'string' ? l : 'embalagem' in l ? l.embalagem : null, typeof l === 'object' && 'sub' in l ? l.sub : null, typeof l === 'object' && 'embalagem' in l],
        );
      return f;
    };
    /** O insumo feito na loja: aponta para a ficha que o produz. */
    const feitoNaLoja = async (qual: string, fichaId: string) => void (await q(`update item_estoque set ficha_id = $2 where id = $1`, [qual, fichaId]));
    const prato = async (nome: string, o: { ficha?: string; item?: string; leva?: string[]; preco?: number; alcool?: string; cru?: boolean; ajuste?: unknown; ncm?: string } = {}): Promise<string> => {
      const p = await id(
        `insert into produto (tenant_id, nome, categoria_id, ficha_id, item_id, tipo, preco_venda, alcool, cru, alergenos_ajuste, ncm)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11) returning id`,
        [t, nome, categoria, o.ficha ?? null, o.item ?? null, o.leva ? 'combo' : 'simples', o.preco ?? 20, o.alcool ?? null, o.cru ?? null, o.ajuste ? JSON.stringify(o.ajuste) : null, o.ncm ?? null],
      );
      for (const c of o.leva ?? []) await q(`insert into produto_combo_item (tenant_id, combo_produto_id, componente_produto_id) values ($1, $2, $3)`, [t, p, c]);
      return p;
    };
    /** A linha da tela "Avisos ao cliente" de cada prato, pelo nome, com a loja do seletor. */
    const conferencia = async (loja: string | null = null) => {
      const tela: any = await produtos.alergenosDoCardapio(t, loja);
      return { ...tela, de: (nome: string) => tela.produtos.find((p: any) => p.nome === nome) };
    };
    const mudarPrato = (qual: string, dto: Record<string, unknown>, quem: any = marina) => produtos.atualizar(t, qual, dto as any, { id: quem.colaboradorId, perfil: quem.categoria } as any);
    /** O link do cardápio digital desta empresa. */
    const publicar = async (): Promise<string> => {
      const token = `tk-${randomUUID()}`;
      await q(`insert into cardapio_config (tenant_id, token, ativo, modo) values ($1, $2, true, 'ambos')`, [t, token]);
      return token;
    };
    return { t, lojas: ids, marina, pessoa, categoria, insumo, mudarInsumo, fornecedor, ficha, feitoNaLoja, prato, mudarPrato, conferencia, publicar };
  }

  /**
   * As duas lojas do protótipo (`regem-seguranca-dos-alimentos.html`), com os dez pratos dele: a Loja Centro, no Rio, e a Loja Norte, em
   * São Paulo. É 19/01/2027, e o pão do X-salada e o cheddar trocaram de marca na semana do dia 7.
   */
  async function redeDoPrototipo() {
    agora('2026-12-10 09:00');
    const e = await empresa([
      { nome: 'Loja Centro', uf: 'RJ' },
      { nome: 'Loja Norte', uf: 'SP' },
    ]);
    const carne = await e.insumo('Hambúrguer 150 g', { alergenos: conferido() });
    const soja = await e.insumo('Maionese pronta', { alergenos: conferido(['Soja']) });
    const paoGergelim = await e.insumo('Pão com gergelim', { alergenos: conferido(['Trigo', 'Leite', 'Ovos']), marcas: ['Vale do Trigo'] });
    const brioche = await e.insumo('Pão brioche', { alergenos: conferido(['Trigo', 'Leite', 'Ovos']), marcas: ['Casa do Pão'] });
    const australiano = await e.insumo('Pão australiano', { alergenos: conferido(['Trigo', 'Leite']) });
    const cheddar = await e.insumo('Cheddar', { alergenos: conferido(['Leite']), marcas: ['Serra Clara'] });
    const batata = await e.insumo('Batata palito', { alergenos: conferido() });
    const costela = await e.insumo('Costela suína', { alergenos: conferido() });
    const bourbon = await e.insumo('Molho bourbon', { alcool: 'sim' });
    const brownie = await e.insumo('Brownie pronto');
    const anchova = await e.insumo('Molho Caesar', { alergenos: conferido(['Leite', 'Ovos', 'Peixes']) });
    const crouton = await e.insumo('Crouton', { alergenos: conferido(['Trigo']) });
    const doceDeLeite = await e.insumo('Doce de leite', { alergenos: conferido(['Leite']) });
    const laranja = await e.insumo('Laranja', { alergenos: conferido() });
    const pratos: Record<string, string> = {
      costela: await e.prato('Costelinha ao bourbon', { ficha: await e.ficha('Costelinha ao bourbon', [costela, bourbon]) }),
      picante: await e.prato('Molho picante'),
      brownie: await e.prato('Brownie de nozes', { item: brownie }),
      xsalada: await e.prato('X-salada', { ficha: await e.ficha('X-salada', [paoGergelim, carne, soja]) }),
      batata: await e.prato('Batata com queijo', { ficha: await e.ficha('Batata com queijo', [batata, cheddar]) }),
      aoponto: await e.prato('Hambúrguer ao ponto', { ficha: await e.ficha('Hambúrguer ao ponto', [australiano, carne, soja]), cru: true }),
      xbacon: await e.prato('X-bacon especial', { ficha: await e.ficha('X-bacon especial', [brioche, carne, soja]) }),
      caesar: await e.prato('Salada Caesar', { ficha: await e.ficha('Salada Caesar', [anchova, crouton]) }),
      shake: await e.prato('Milk-shake de doce de leite', { ficha: await e.ficha('Milk-shake de doce de leite', [doceDeLeite]) }),
      suco: await e.prato('Suco de laranja', { ficha: await e.ficha('Suco de laranja', [laranja]) }),
    };
    agora('2027-01-07 15:00');
    await e.mudarInsumo(cheddar, { marcas: ['Serra Clara', 'Campo Belo'] });
    agora('2027-01-08 11:00');
    await e.mudarInsumo(paoGergelim, { marcas: ['Pão da Vila'] });
    agora('2027-01-19 10:40');
    const [centro, norte] = e.lojas;
    return { ...e, centro, norte, pratos, insumos: { carne, soja, paoGergelim, brioche, australiano, cheddar, batata, costela, bourbon, brownie, anchova, crouton, doceDeLeite, laranja } };
  }

  return {
    pool, db, q, id, trilha, auditoria, estoque, produtos, cardapio, agora, empresa, redeDoPrototipo,
    fechar: async () => {
      relogio.mockRestore();
      for (const t of empresas) await pool.query('delete from empresa where id = $1', [t]).catch(() => undefined);
      await pool.end();
    },
  };
}
