import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ContagemService } from './contagem.service';
import { SalvarContagemDto } from './dto/create-contagem-lista.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 2 (29/11/2026) — a contagem:
//  EST-R2-12: a leitura atrasada de uma contagem desfazia o ajuste de uma conferência MAIS NOVA do mesmo insumo.
//  EST-R2-13: no produto contado marca a marca, a venda entre a 1ª e a última marca voltava ao saldo.
//  EST-R2-20: a lista diária concluída hoje seguia "para hoje" e nunca entrava em "Em dia".

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contagem-r2-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

descrever('contagem: leitura mais nova vale, marcas com venda no meio pedem recontagem, "para hoje" (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };
  const contagem = () => new (ContagemService as any)(db, eventos, auditoria) as ContagemService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    for (const id of empresas) {
      for (const tabela of ['movimento_estoque', 'contagem_item', 'contagem_execucao', 'contagem_lista_item', 'contagem_lista', 'item_estoque', 'colaborador'])
        await q(`delete from ${tabela} where tenant_id = $1`, [id]).catch(() => {});
      await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    }
    await pool.end();
  });

  async function empresa() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem R2 teste ${t.slice(0, 6)}`]);
    empresas.push(t);
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [t]))[0].id as string;
    return { t, quem, s: contagem() };
  }
  const produto = async (t: string, nome: string, marcas: string[] = []) =>
    (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, marcas) values ($1, $2, 'unidade', $3::jsonb) returning id`, [t, nome, JSON.stringify(marcas)]))[0].id as string;
  const movimento = (t: string, itemId: string, tipo: string, qtd: number, quando: string) =>
    q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade, motivo, created_at) values ($1, $2, $3, $4, 'teste', $5::timestamptz)`, [t, itemId, tipo, qtd, quando]);
  const saldo = async (itemId: string) =>
    Number((await q(`select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s from movimento_estoque where item_id = $1`, [itemId]))[0].s);
  const ajustesDaContagem = async (itemId: string) =>
    (await q(`select count(*)::int as n from movimento_estoque where item_id = $1 and motivo = 'contagem'`, [itemId]))[0].n as number;
  // Abre a contagem da lista e a "recua" uma hora: as leituras do teste caem dentro de [abertura, agora].
  async function abrir(s: ContagemService, t: string, listaId: string, quem: string) {
    const exec: any = await s.iniciarExecucao(t, listaId, quem);
    await q(`update contagem_execucao set created_at = $2::timestamptz where id = $1`, [exec.id, minutosAtras(60)]);
    return exec.id as string;
  }

  it('EST-R2-12: a leitura de 10h salva DEPOIS da de 10h15 não desfaz o ajuste mais novo — fica no histórico e pede recontagem', async () => {
    const { t, quem, s } = await empresa();
    const queijo = await produto(t, 'Queijo de teste R2-12');
    await movimento(t, queijo, 'entrada', 10, minutosAtras(120));
    const l1: any = await s.createLista(t, { nome: 'Avulsa 1', recorrencia: 'avulsa', itemIds: [queijo] } as any);
    const l2: any = await s.createLista(t, { nome: 'Avulsa 2', recorrencia: 'avulsa', itemIds: [queijo] } as any);
    const e1 = await abrir(s, t, l1.id, quem);
    const e2 = await abrir(s, t, l2.id, quem);
    // o 1º colaborador conta 9 há 40 min; uma perda física sem lançamento; o 2º conta 7 há 20 min e salva ANTES
    const r2: any = await s.salvarContagem(t, e2, quem, { aplicarAjuste: true, itens: [{ itemId: queijo, contado: 7, contadoEm: minutosAtras(20) }] } as any);
    expect(r2.ajustados).toBe(1);
    expect(await saldo(queijo)).toBe(7);
    // a leitura atrasada chega agora — antes: 7 → 9
    const r1: any = await s.salvarContagem(t, e1, quem, { aplicarAjuste: true, itens: [{ itemId: queijo, contado: 9, contadoEm: minutosAtras(40) }] } as any);
    expect(await saldo(queijo)).toBe(7);
    expect(r1.ajustados).toBe(0);
    expect(r1.recontar).toEqual([{ itemId: queijo, motivo: 'leitura_mais_nova' }]);
    expect(await ajustesDaContagem(queijo)).toBe(1);
    // a leitura mais antiga fica no histórico, com o que foi contado
    expect(await q(`select contado::float8 as c from contagem_item where execucao_id = $1`, [e1])).toEqual([{ c: 9 }]);
    expect((await q(`select status from contagem_execucao where id = $1`, [e1]))[0].status).toBe('concluida');
  });

  it('EST-R2-12 (controle): as duas leituras batem (saída de 2 registrada entre elas) — nada a ajustar nem a reconferir, termina em 7', async () => {
    const { t, quem, s } = await empresa();
    const queijo = await produto(t, 'Queijo de teste R2-12 controle');
    await movimento(t, queijo, 'entrada', 10, minutosAtras(120));
    const l1: any = await s.createLista(t, { nome: 'Avulsa 1', recorrencia: 'avulsa', itemIds: [queijo] } as any);
    const l2: any = await s.createLista(t, { nome: 'Avulsa 2', recorrencia: 'avulsa', itemIds: [queijo] } as any);
    const e1 = await abrir(s, t, l1.id, quem);
    const e2 = await abrir(s, t, l2.id, quem);
    await movimento(t, queijo, 'saida', 2, minutosAtras(30));
    await s.salvarContagem(t, e2, quem, { aplicarAjuste: true, itens: [{ itemId: queijo, contado: 7, contadoEm: minutosAtras(20) }] } as any);
    expect(await saldo(queijo)).toBe(7);
    const r1: any = await s.salvarContagem(t, e1, quem, { aplicarAjuste: true, itens: [{ itemId: queijo, contado: 9, contadoEm: minutosAtras(40) }] } as any);
    expect(await saldo(queijo)).toBe(7);
    expect(r1.recontar).toEqual([]);
  });

  it('EST-R2-12 (controle): a leitura MAIS NOVA salva depois da antiga continua ajustando (a ordem de salvar não decide)', async () => {
    const { t, quem, s } = await empresa();
    const queijo = await produto(t, 'Queijo de teste R2-12 ordem');
    await movimento(t, queijo, 'entrada', 10, minutosAtras(120));
    const l1: any = await s.createLista(t, { nome: 'Avulsa 1', recorrencia: 'avulsa', itemIds: [queijo] } as any);
    const l2: any = await s.createLista(t, { nome: 'Avulsa 2', recorrencia: 'avulsa', itemIds: [queijo] } as any);
    const e1 = await abrir(s, t, l1.id, quem);
    const e2 = await abrir(s, t, l2.id, quem);
    await s.salvarContagem(t, e1, quem, { aplicarAjuste: true, itens: [{ itemId: queijo, contado: 9, contadoEm: minutosAtras(40) }] } as any);
    expect(await saldo(queijo)).toBe(9);
    const r2: any = await s.salvarContagem(t, e2, quem, { aplicarAjuste: true, itens: [{ itemId: queijo, contado: 7, contadoEm: minutosAtras(20) }] } as any);
    expect(await saldo(queijo)).toBe(7);
    expect(r2.recontar).toEqual([]);
  });

  it('EST-R2-13: venda entre a 1ª e a última marca — o produto não ajusta e pede recontagem (antes a venda voltava ao saldo)', async () => {
    const { t, quem, s } = await empresa();
    const pacote = await produto(t, 'Pacote de teste R2-13', ['Marca A', 'Marca B']);
    await movimento(t, pacote, 'entrada', 10, minutosAtras(120));
    const l: any = await s.createLista(t, { nome: 'Avulsa marcas', recorrencia: 'avulsa', itemIds: [pacote] } as any);
    const e = await abrir(s, t, l.id, quem);
    // conta A (5) há 40 min; vendem 2 de A há 30 min; conta B (5) há 20 min
    await movimento(t, pacote, 'saida', 2, minutosAtras(30));
    const r: any = await s.salvarContagem(t, e, quem, {
      aplicarAjuste: true,
      itens: [{ itemId: pacote, contado: 10, contadoDesde: minutosAtras(40), contadoEm: minutosAtras(20), porMarca: [{ marca: 'Marca A', quantidade: 5 }, { marca: 'Marca B', quantidade: 5 }] }],
    } as any);
    expect(await saldo(pacote)).toBe(8);
    expect(r.ajustados).toBe(0);
    expect(r.recontar).toEqual([{ itemId: pacote, motivo: 'movimento_entre_marcas' }]);
    expect(await q(`select contado::float8 as c, por_marca as m from contagem_item where execucao_id = $1`, [e])).toEqual([{ c: 10, m: { 'Marca A': 5, 'Marca B': 5 } }]);
  });

  it('EST-R2-13 (controle): a venda ANTES da 1ª marca é base comum — ajusta normalmente', async () => {
    const { t, quem, s } = await empresa();
    const pacote = await produto(t, 'Pacote de teste R2-13 controle', ['Marca A', 'Marca B']);
    await movimento(t, pacote, 'entrada', 10, minutosAtras(120));
    const l: any = await s.createLista(t, { nome: 'Avulsa marcas', recorrencia: 'avulsa', itemIds: [pacote] } as any);
    const e = await abrir(s, t, l.id, quem);
    await movimento(t, pacote, 'saida', 2, minutosAtras(50));
    const r: any = await s.salvarContagem(t, e, quem, {
      aplicarAjuste: true,
      itens: [{ itemId: pacote, contado: 7, contadoDesde: minutosAtras(40), contadoEm: minutosAtras(20), porMarca: [{ marca: 'Marca A', quantidade: 3 }, { marca: 'Marca B', quantidade: 4 }] }],
    } as any);
    expect(await saldo(pacote)).toBe(7);
    expect(r.recontar).toEqual([]);
    expect(r.ajustados).toBe(1);
  });

  it('EST-R2-13: o "contadoDesde" passa pelo ValidationPipe da API (whitelist) — senão chegaria vazio', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const id = randomUUID();
    const dto: any = await pipe.transform(
      { aplicarAjuste: true, itens: [{ itemId: id, contado: 2, contadoDesde: minutosAtras(5), contadoEm: minutosAtras(1), porMarca: [{ marca: 'X', quantidade: 2 }] }] },
      { type: 'body', metatype: SalvarContagemDto },
    );
    expect(typeof dto.itens[0].contadoDesde).toBe('string');
    await expect(
      pipe.transform({ aplicarAjuste: true, itens: [{ itemId: id, contado: 2, contadoDesde: 'ontem' }] }, { type: 'body', metatype: SalvarContagemDto }),
    ).rejects.toBeDefined();
  });

  it('EST-R2-20: a lista diária concluída hoje sai de "para hoje" (e entra em "Em dia"); aberta e não concluída, segue "para hoje"', async () => {
    const { t, quem, s } = await empresa();
    const sal = await produto(t, 'Sal de teste R2-20');
    const diaria: any = await s.createLista(t, { nome: 'Diária de teste', recorrencia: 'diaria', itemIds: [sal] } as any);
    const outra: any = await s.createLista(t, { nome: 'Diária aberta', recorrencia: 'diaria', itemIds: [sal] } as any);
    const de = async (id: string) => ((await s.listListas(t)) as any[]).find((l) => l.id === id);
    expect(await de(diaria.id)).toMatchObject({ pendenteHoje: true, previstaHoje: true, ultimaContagem: null });

    const e: any = await s.iniciarExecucao(t, diaria.id, quem);
    await s.salvarContagem(t, e.id, quem, { aplicarAjuste: false, itens: [{ itemId: sal, contado: 3 }] } as any);
    const feita = await de(diaria.id);
    expect(feita).toMatchObject({ pendenteHoje: false, previstaHoje: true });
    expect(feita.ultimaContagem).toBeTruthy();

    await s.iniciarExecucao(t, outra.id, quem); // aberta, sem salvar
    expect(await de(outra.id)).toMatchObject({ pendenteHoje: true });
  });
});
