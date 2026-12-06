import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoService } from '../producao/producao.service';
import { CreateFichaDto } from './dto/create-ficha.dto';
import { CreateIngredienteDto } from './dto/create-ingrediente.dto';
import { UpdateFichaDto } from './dto/update-ficha.dto';
import { FichasService } from './fichas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE R1b (2º PDF) — EST-R1-53. A ficha aceitava a quantidade NEGATIVA de um ingrediente: 2 kg de carne a R$ 10 e
// −1 kg de molho a R$ 5 davam custo previsto de R$ 15, e a produção (que pula a linha com `baixa <= 0`) consumia só a carne e
// custava R$ 20 — o CMV mostrado não era o que a cozinha fazia. Agora a porta (DTO, também na criação, que não conferia as linhas) e o
// serviço (os três caminhos que gravam linha: criar, editar, acrescentar) recusam o negativo; a leitura (`custoTotalFicha`) pula a
// linha que a produção pula, para o que já está gravado.

describe('EST-R1-53 — a porta da API recusa o número negativo da linha (o mesmo ValidationPipe do main.ts)', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const pelaPorta = (metatype: any, value: any) => pipe.transform(value, { type: 'body', metatype });
  const linha = (extra: Record<string, unknown> = {}) => ({ insumoNome: 'Molho', quantidade: 1, fatorCorrecao: 1, custoUnitario: 5, ...extra });
  const RUINS = [{ quantidade: -1 }, { fatorCorrecao: -1 }, { fatorCorrecao: 0 }, { custoUnitario: -5 }];

  it('criar (antes as linhas nem eram conferidas), editar e acrescentar recusam com 400', async () => {
    for (const ruim of RUINS) {
      await expect(pelaPorta(CreateFichaDto, { nome: 'Carne', ingredientes: [linha(), linha(ruim)] })).rejects.toBeInstanceOf(BadRequestException);
      await expect(pelaPorta(UpdateFichaDto, { ingredientes: [linha(ruim)] })).rejects.toBeInstanceOf(BadRequestException);
      await expect(pelaPorta(CreateIngredienteDto, linha(ruim))).rejects.toBeInstanceOf(BadRequestException);
    }
    const erro: any = await pelaPorta(CreateFichaDto, { nome: 'Carne', ingredientes: [linha({ quantidade: -1 })] }).catch((e) => e);
    expect(JSON.stringify(erro.getResponse())).toMatch(/quantidade do ingrediente não pode ser negativa/);
  });

  it('o corpo que a tela das fichas manda passa inteiro na criação (zero vale; nenhum campo descartado pelo whitelist)', async () => {
    // A linha como `fichas/page.tsx › salvar()` monta (V100: a criação passou a validar cada linha — nada do que a tela manda pode sumir).
    const daTela = {
      insumoNome: 'Caixa', quantidade: 0, unidade: 'unidade', fatorCorrecao: 1, custoUnitario: 0,
      itemId: '7f1c1e2a-1111-4222-8333-944455556666', somenteDelivery: true, somenteBalcao: undefined,
    };
    const sub = { insumoNome: 'Molho', quantidade: 0.2, unidade: 'kg', fatorCorrecao: 1.1, custoUnitario: 0, subFichaId: '7f1c1e2a-1111-4222-8333-944455556667', somenteDelivery: false };
    const r: any = await pelaPorta(CreateFichaDto, { nome: 'Lanche', rendimento: 1, ingredientes: [daTela, sub] });
    expect(r.ingredientes[0]).toMatchObject({ insumoNome: 'Caixa', quantidade: 0, unidade: 'unidade', fatorCorrecao: 1, custoUnitario: 0, itemId: daTela.itemId, somenteDelivery: true });
    expect(r.ingredientes[1]).toMatchObject({ insumoNome: 'Molho', quantidade: 0.2, unidade: 'kg', fatorCorrecao: 1.1, subFichaId: sub.subFichaId, somenteDelivery: false });
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ficha-numeros-da-linha-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('EST-R1-53 — a ficha não grava número negativo na linha e a leitura ignora o já gravado (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const fichas = new FichasService(db, auditoria);
  const producao = new ProducaoService(db, auditoria);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  }, 120_000);

  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste est1b-53 ${nome}`]))[0].id as string;
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]))[0].id as string;
    const linhasDa = async (fichaId: string) =>
      (await q(
        `select insumo_nome as nome, quantidade::float8 as q from ficha_ingrediente where ficha_id = $1 and deleted_at is null order by ordem, insumo_nome`,
        [fichaId],
      )) as { nome: string; q: number }[];
    const nFichas = async () => Number((await q(`select count(*)::int as n from ficha_tecnica where tenant_id = $1`, [t]))[0].n);
    return { t, loja, linhasDa, nFichas };
  }
  // Insumos escritos à mão (sem estoque): o custo da linha é o informado — o cenário do auditor sem depender do custo médio.
  const carne = { insumoNome: 'Carne', quantidade: 2, unidade: 'kg', fatorCorrecao: 1, custoUnitario: 10 };
  const molho = (extra: Record<string, unknown> = {}) => ({ insumoNome: 'Molho', quantidade: -1, unidade: 'kg', fatorCorrecao: 1, custoUnitario: 5, ...extra });

  it('o cenário do auditor: criar com −1 kg de molho é recusado com o motivo e nenhuma ficha nasce', async () => {
    const c = await empresa('criar');
    const erro: any = await fichas.create(c.t, { nome: 'Carne ao molho', rendimento: 1, rendimentoUnidade: 'porção', ingredientes: [carne, molho()] } as any).catch((e) => e);
    expect(erro).toBeInstanceOf(BadRequestException); // antes: gravava, com custo previsto de R$ 15
    expect(erro.message).toBe('Quantidade de "Molho": informe um número igual ou maior que zero.');
    expect(await c.nFichas()).toBe(0);
    // O fator ≤ 0 e o custo negativo também (o serviço confere sem depender do ValidationPipe).
    await expect(fichas.create(c.t, { nome: 'F', ingredientes: [carne, molho({ quantidade: 1, fatorCorrecao: -1 })] } as any)).rejects.toThrow(/Fator de correção de "Molho"/);
    await expect(fichas.create(c.t, { nome: 'F', ingredientes: [carne, molho({ quantidade: 1, fatorCorrecao: 0 })] } as any)).rejects.toThrow(/Fator de correção de "Molho"/);
    await expect(fichas.create(c.t, { nome: 'F', ingredientes: [carne, molho({ quantidade: 1, custoUnitario: -5 })] } as any)).rejects.toThrow(/Custo de "Molho"/);
    expect(await c.nFichas()).toBe(0);
  });

  it('editar as linhas e acrescentar uma linha também recusam, e a ficha fica como estava', async () => {
    const c = await empresa('editar');
    const f: any = await fichas.create(c.t, { nome: 'Carne', rendimento: 1, rendimentoUnidade: 'porção', ingredientes: [carne] } as any);
    await expect(fichas.update(c.t, f.id, { ingredientes: [carne, molho()] } as any)).rejects.toThrow('Quantidade de "Molho": informe um número igual ou maior que zero.');
    await expect(fichas.addIngrediente(c.t, f.id, molho() as any)).rejects.toThrow('Quantidade de "Molho": informe um número igual ou maior que zero.');
    await expect(fichas.addIngrediente(c.t, f.id, molho({ quantidade: 1, custoUnitario: -5 }) as any)).rejects.toThrow(/Custo de "Molho"/);
    expect(await c.linhasDa(f.id)).toEqual([{ nome: 'Carne', q: 2 }]);
    // Zero continua valendo (linha sem quantidade não consome nada), nos três caminhos.
    await fichas.addIngrediente(c.t, f.id, molho({ quantidade: 0 }) as any);
    await fichas.update(c.t, f.id, { ingredientes: [carne, molho({ quantidade: 0 })] } as any);
    expect((await fichas.getOne(c.t, f.id)).custoTotal).toBe(20);
  });

  it('a linha negativa gravada ANTES da correção: o custo previsto ignora a linha, como a produção — R$ 20 nos dois', async () => {
    const c = await empresa('legado');
    const f: any = await fichas.create(c.t, { nome: 'Carne ao molho', rendimento: 1, rendimentoUnidade: 'porção', ingredientes: [carne] } as any);
    // Como estava gravado no banco antes da recusa.
    await q(
      `insert into ficha_ingrediente (tenant_id, ficha_id, insumo_nome, quantidade, unidade, fator_correcao, custo_unitario, ordem)
       values ($1, $2, 'Molho', -1, 'kg', 1, 5, 1)`,
      [c.t, f.id],
    );
    const lida: any = await fichas.getOne(c.t, f.id);
    expect(lida.custoTotal).toBe(20); // antes: 15 (2 × 10 − 1 × 5)
    expect((await fichas.list(c.t)).find((x: any) => x.id === f.id)?.custoTotal).toBe(20);
    // A produção de 1 porção: consome só a carne e custa R$ 20 — a mesma conta.
    const produzida = await producao.produzir(c.t, null as any, 'gerente', { fichaId: f.id, quantidade: 1 } as any, undefined, c.loja);
    expect(produzida.custoTotal).toBe(20);
    expect(lida.custoTotal).toBe(produzida.custoTotal);
  });
});
