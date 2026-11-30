import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ContagemService } from './contagem.service';
import { CreateContagemListaDto, SalvarContagemDto } from './dto/create-contagem-lista.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 3 (30/11/2026) — a contagem, contra Postgres (TEST_PG_URL):
//  EST-R2-12 (reteste): o app ANTIGO não manda a hora da leitura — a leitura antiga virava "agora" e desfazia a mais nova (7 → 9).
//  EST-R2-13 (reteste): contagem por marca no formato antigo (sem a hora da 1ª marca) — a venda entre as marcas voltava ao saldo.
//  EST-R2-20 / EST-R3-11: o "Hora de contar" com a mesma regra da tela, por hora E minuto, uma vez por lista, dia e hora.
//  EST-R3-06: contado negativo levava o saldo de 10 a −2.
//  EST-R3-07: o relógio do aparelho 35 s atrasado descontava a venda duas vezes (10 → 6 em vez de 8).
//  EST-R3-10: a lista e os produtos numa transação; o reenvio da mesma gaveta devolve a mesma lista.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contagem-r3-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const segundosAtras = (s: number) => new Date(Date.now() - s * 1000).toISOString();

descrever('contagem, rodada 3: leitura antiga, relógio, negativo, lista inteira e o aviso da hora (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };
  const contagem = () => new (ContagemService as any)(db, eventos, auditoria) as ContagemService;
  const gatilhos: { tabela: string; nome: string }[] = [];

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    for (const g of gatilhos) {
      await q(`drop trigger if exists ${g.nome} on ${g.tabela}`).catch(() => {});
      await q(`drop function if exists ${g.nome}()`).catch(() => {});
    }
    for (const id of empresas) {
      for (const tabela of ['movimento_estoque', 'contagem_item', 'contagem_execucao', 'contagem_lista_item', 'contagem_lista', 'item_estoque', 'colaborador'])
        await q(`delete from ${tabela} where tenant_id = $1`, [id]).catch(() => {});
      await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    }
    await pool.end();
  });

  async function empresa() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem R3 teste ${t.slice(0, 6)}`]);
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
  async function abrir(s: ContagemService, t: string, listaId: string, quem: string, minutos = 60) {
    const exec: any = await s.iniciarExecucao(t, listaId, quem);
    await q(`update contagem_execucao set created_at = $2::timestamptz where id = $1`, [exec.id, minutosAtras(minutos)]);
    return exec.id as string;
  }

  it('EST-R2-12: o app ANTIGO (sem a hora da leitura) — a leitura de 10h salva depois da de 10h15 fica no histórico, sem desfazer 7 → 9', async () => {
    const { t, quem, s } = await empresa();
    const queijo = await produto(t, 'Queijo R3 sem hora');
    await movimento(t, queijo, 'entrada', 10, minutosAtras(120));
    const l1: any = await s.createLista(t, { nome: 'Avulsa 1', recorrencia: 'avulsa', itemIds: [queijo] } as any);
    const l2: any = await s.createLista(t, { nome: 'Avulsa 2', recorrencia: 'avulsa', itemIds: [queijo] } as any);
    const e1 = await abrir(s, t, l1.id, quem);
    const e2 = await abrir(s, t, l2.id, quem);
    await s.salvarContagem(t, e2, quem, { aplicarAjuste: true, itens: [{ itemId: queijo, contado: 7, contadoEm: minutosAtras(20) }] } as any);
    expect(await saldo(queijo)).toBe(7);
    // A 1ª lista (aberta antes, lida antes) chega agora SEM a hora — antes valia como "agora", a mais nova: 7 → 9.
    const r1: any = await s.salvarContagem(t, e1, quem, { aplicarAjuste: true, itens: [{ itemId: queijo, contado: 9 }] } as any);
    expect(await saldo(queijo)).toBe(7);
    expect(r1.recontar).toEqual([{ itemId: queijo, motivo: 'leitura_mais_nova' }]);
  });

  it('EST-R2-12 (controle): sem a hora e sem outra conferência desde a abertura, o app antigo ajusta como sempre', async () => {
    const { t, quem, s } = await empresa();
    const queijo = await produto(t, 'Queijo R3 sem hora controle');
    await movimento(t, queijo, 'entrada', 10, minutosAtras(120));
    const l: any = await s.createLista(t, { nome: 'Avulsa', recorrencia: 'avulsa', itemIds: [queijo] } as any);
    const e = await abrir(s, t, l.id, quem);
    const r: any = await s.salvarContagem(t, e, quem, { aplicarAjuste: true, itens: [{ itemId: queijo, contado: 8 }] } as any);
    expect([await saldo(queijo), r.ajustados, r.recontar]).toEqual([8, 1, []]);
  });

  it('EST-R2-13: por marca no formato ANTIGO (só a hora final): a venda depois da abertura pede recontagem — não deixa 10', async () => {
    const { t, quem, s } = await empresa();
    const pacote = await produto(t, 'Pacote R3 formato antigo', ['Marca A', 'Marca B']);
    await movimento(t, pacote, 'entrada', 10, minutosAtras(120));
    const l: any = await s.createLista(t, { nome: 'Avulsa marcas', recorrencia: 'avulsa', itemIds: [pacote] } as any);
    const e = await abrir(s, t, l.id, quem);
    await movimento(t, pacote, 'saida', 2, minutosAtras(30)); // vendem 2 de A depois de A contada
    const r: any = await s.salvarContagem(t, e, quem, {
      aplicarAjuste: true,
      itens: [{ itemId: pacote, contado: 10, contadoEm: minutosAtras(20), porMarca: [{ marca: 'Marca A', quantidade: 5 }, { marca: 'Marca B', quantidade: 5 }] }],
    } as any);
    expect(await saldo(pacote)).toBe(8); // antes: o ajuste somava 2 e deixava 10
    expect(r.recontar).toEqual([{ itemId: pacote, motivo: 'movimento_entre_marcas' }]);
  });

  it('EST-R3-06: contado −2 é recusado (pipe da API e serviço) e o saldo fica em 10; zero continua valendo', async () => {
    const { t, quem, s } = await empresa();
    const sal = await produto(t, 'Sal R3 negativo');
    await movimento(t, sal, 'entrada', 10, minutosAtras(120));
    const l: any = await s.createLista(t, { nome: 'Avulsa', recorrencia: 'avulsa', itemIds: [sal] } as any);
    const e = await abrir(s, t, l.id, quem);
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    await expect(
      pipe.transform({ aplicarAjuste: true, itens: [{ itemId: sal, contado: -2 }] }, { type: 'body', metatype: SalvarContagemDto }),
    ).rejects.toBeTruthy();
    await expect(s.salvarContagem(t, e, quem, { aplicarAjuste: true, itens: [{ itemId: sal, contado: -2 }] } as any)).rejects.toMatchObject({ status: 400 });
    expect(await saldo(sal)).toBe(10); // antes: −2
    const r: any = await s.salvarContagem(t, e, quem, { aplicarAjuste: true, itens: [{ itemId: sal, contado: 0, contadoEm: minutosAtras(1) }] } as any);
    expect([r.ajustados, await saldo(sal)]).toEqual([1, 0]);
  });

  it('EST-R3-07: o aparelho 35 s atrasado (tela antiga, sem margem): a venda 15 s antes da leitura pede recontagem — 8, não 6', async () => {
    const { t, quem, s } = await empresa();
    const lata = await produto(t, 'Lata R3 relógio');
    await movimento(t, lata, 'entrada', 10, minutosAtras(120));
    const l: any = await s.createLista(t, { nome: 'Avulsa', recorrencia: 'avulsa', itemIds: [lata] } as any);
    const e = await abrir(s, t, l.id, quem);
    await movimento(t, lata, 'saida', 2, segundosAtras(20)); // a venda de 2
    // A contagem de 8 foi feita 15 s depois da venda (5 s atrás), mas o aparelho marca 35 s antes: 40 s atrás (antes da venda).
    const r: any = await s.salvarContagem(t, e, quem, { aplicarAjuste: true, itens: [{ itemId: lata, contado: 8, contadoEm: segundosAtras(40) }] } as any);
    expect(await saldo(lata)).toBe(8); // antes: 6 — a venda descontada duas vezes
    expect(r.recontar).toEqual([{ itemId: lata, motivo: 'movimento_na_hora' }]);
  });

  it('EST-R3-07: a tela nova (hora corrigida pelo servidor e margem de 2,5 s) ajusta sem pedir recontagem: 8', async () => {
    const { t, quem, s } = await empresa();
    const lata = await produto(t, 'Lata R3 relógio certo');
    await movimento(t, lata, 'entrada', 10, minutosAtras(120));
    const l: any = await s.createLista(t, { nome: 'Avulsa', recorrencia: 'avulsa', itemIds: [lata] } as any);
    const e = await abrir(s, t, l.id, quem);
    await movimento(t, lata, 'saida', 2, segundosAtras(20));
    const r: any = await s.salvarContagem(t, e, quem, {
      aplicarAjuste: true, margemRelogioMs: 2500, itens: [{ itemId: lata, contado: 8, contadoEm: segundosAtras(5) }],
    } as any);
    expect([await saldo(lata), r.recontar]).toEqual([8, []]);
    // A margem passa pelo pipe da API (V100).
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const dto: any = await pipe.transform({ margemRelogioMs: 2500, itens: [{ itemId: lata, contado: 1 }] }, { type: 'body', metatype: SalvarContagemDto });
    expect(dto.margemRelogioMs).toBe(2500);
  });

  it('EST-R3-07: a contagem aberta devolve a hora do servidor (`agora`) para a tela corrigir o relógio', async () => {
    const { t, quem, s } = await empresa();
    const sal = await produto(t, 'Sal R3 agora');
    const l: any = await s.createLista(t, { nome: 'Avulsa', recorrencia: 'avulsa', itemIds: [sal] } as any);
    const exec: any = await s.iniciarExecucao(t, l.id, quem);
    expect(Math.abs(Date.parse(exec.agora) - Date.now())).toBeLessThan(5_000);
  });

  it('EST-R3-10: a falha nos produtos não deixa a lista vazia; o reenvio com a mesma chave devolve a MESMA lista', async () => {
    const { t, s } = await empresa();
    const sal = await produto(t, 'Sal R3 lista');
    const nome = `teste_cont3_${t.replace(/-/g, '').slice(0, 10)}`;
    await q(`create or replace function ${nome}() returns trigger language plpgsql as $f$
      begin if new.tenant_id = '${t}'::uuid then raise exception 'falha de teste nos produtos da lista'; end if; return new; end $f$`);
    await q(`create trigger ${nome} before insert on contagem_lista_item for each row execute function ${nome}()`);
    gatilhos.push({ tabela: 'contagem_lista_item', nome });
    const chave = randomUUID();
    const dto = { nome: 'Contagem de segunda', recorrencia: 'avulsa', itemIds: [sal], chave } as any;
    await expect(s.createLista(t, dto)).rejects.toThrow(/falha de teste/);
    expect((await q(`select count(*)::int n from contagem_lista where tenant_id = $1`, [t]))[0].n).toBe(0); // antes: a lista vazia
    await q(`drop trigger ${nome} on contagem_lista_item`);
    const a: any = await s.createLista(t, dto);
    const b: any = await s.createLista(t, dto); // a resposta se perdeu: a gaveta manda de novo
    expect(b.id).toBe(a.id);
    expect((await q(`select count(*)::int n from contagem_lista where tenant_id = $1`, [t]))[0].n).toBe(1);
    await expect(s.createLista(t, { ...dto, nome: 'Outro nome' })).rejects.toMatchObject({ status: 409 });
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const lido: any = await pipe.transform({ nome: 'X1', itemIds: [sal], chave }, { type: 'body', metatype: CreateContagemListaDto });
    expect(lido.chave).toBe(chave); // V100: a chave passa pelo pipe
  });

  it('EST-R3-11: a lista das 15h45 não avisa às 15h; avisa entre 15h45 e 16h15, uma vez só; a concluída hoje não avisa (EST-R2-20)', async () => {
    const { t, quem, s } = await empresa();
    const sal = await produto(t, 'Sal R3 hora');
    const lista: any = await s.createLista(t, { nome: 'Diária 15h45', recorrencia: 'diaria', itemIds: [sal] } as any);
    const feita: any = await s.createLista(t, { nome: 'Diária feita', recorrencia: 'diaria', itemIds: [sal] } as any);
    await q(`update contagem_lista set hora = '15:45:00', enviar_kds = true where id = any($1::uuid[])`, [[lista.id, feita.id]]);
    const e: any = await s.iniciarExecucao(t, feita.id, quem);
    await s.salvarContagem(t, e.id, quem, { aplicarAjuste: false, itens: [{ itemId: sal, contado: 3 }] } as any);
    const hojeSP = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const as = (hhmm: string) => new Date(`${hojeSP}T${hhmm}:00-03:00`);
    const avisos = async (quando: Date) => {
      eventos.emit.mockClear();
      await s.alertasContagem(quando);
      return eventos.emit.mock.calls.filter(([n, p]: any[]) => n === 'kds.alerta.sistema' && p?.tenantId === t).map(([, p]: any[]) => p);
    };
    expect(await avisos(as('15:00'))).toEqual([]); // antes: avisava 45 min antes
    const a1 = await avisos(as('15:45'));
    expect(a1.map((p) => p.titulo)).toEqual(['Contagem: Diária 15h45']); // a concluída hoje fica de fora
    const a2 = await avisos(as('15:50'));
    expect(a2.map((p) => p.id)).toEqual(a1.map((p) => p.id)); // o mesmo id: o aviso guardado não repete (soNovo)
    expect(a2.every((p) => p.soNovo === true)).toBe(true);
    expect(await avisos(as('16:20'))).toEqual([]);
  });
});
