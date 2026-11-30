import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { hojeISO, somarDias } from '../../common/data';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { EtiquetaValidadeService } from './etiqueta-validade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ETIQUETAS DE VALIDADE — auditoria do Estoque, RODADA 3 (30/11/2026), contra Postgres (TEST_PG_URL):
//  • EST-R2-09 — a perda dos 3 kg gravada ENTRE a leitura do saldo e a transação da etiqueta deixava nascer a etiqueta fechada
//    de um lote zerado. Agora o saldo é lido dentro da transação, com o lote travado (a perda trava os lotes do insumo).
//  • EST-R2-11 — o reenvio IDÊNTICO de um lote que se esgotou depois do 1º sucesso recebia 409 em vez do que foi gravado.
//  • EST-R1-09 — às 23h15 de 27/11 em Manaus a etiqueta saía fabricada em 28/11 (o "hoje" era o de São Paulo).
//  • EST-R3-04 — repetir a MESMA leitura (resposta perdida) baixava o pote que a 1ª tinha aberto.
//  • EST-R3-05 — duas emissões no mesmo milissegundo com o mesmo sufixo davam o MESMO código a lotes diferentes; e o código já
//    repetido (de antes) não é mais resolvido por palpite na leitura.
//  • EST-R2-18 — a impressora INATIVA: a substituta do "abrir" não nasce "impressa".

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('etiquetas-r3-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('etiquetas de validade, rodada 3: saldo na transação, fuso da loja, leitura repetida e código único (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const aud = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const novoServico = () => new EtiquetaValidadeService(db, aud, eventos, new DesperdicioService(db));
  const etiquetas = novoServico();
  const perdas = new DesperdicioService(db);
  let loja: string;
  const sfx = T.replace(/-/g, '').slice(0, 12);
  const gatilhos: { tabela: string; nome: string }[] = [];

  async function gatilho(tabela: string, corpo: string) {
    const nome = `teste_etq3_${tabela}_${sfx}_${gatilhos.length}`.slice(0, 63);
    await q(`create or replace function ${nome}() returns trigger language plpgsql as $f$
      begin if new.tenant_id = '${T}'::uuid then ${corpo} end if; return new; end $f$`);
    await q(`create trigger ${nome} before insert on ${tabela} for each row execute function ${nome}()`);
    gatilhos.push({ tabela, nome });
  }
  async function semGatilhos() {
    for (const g of gatilhos.splice(0)) {
      await q(`drop trigger if exists ${g.nome} on ${g.tabela}`).catch(() => undefined);
      await q(`drop function if exists ${g.nome}()`).catch(() => undefined);
    }
  }

  async function insumoComLote(qtd: number) {
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, $2, $3, 'kg') returning id`, [
      T, loja, `Molho ${randomUUID().slice(0, 6)}`,
    ]);
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'entrada', $4, 'teste', $5)`, [
      T, loja, item, qtd, hojeISO(),
    ]);
    const [{ id: lote }] = await q(
      `insert into lote (tenant_id, item_id, unidade_id, validade, quantidade, entrada) values ($1, $2, $3, $4, $5, $6) returning id`,
      [T, item, loja, somarDias(hojeISO(), 10), qtd, hojeISO()],
    );
    return { item, lote };
  }
  const vivas = async () => Number((await q(`select count(*)::int as n from etiqueta_validade where tenant_id = $1`, [T]))[0].n);
  const comImpressora = (ativo = true) =>
    q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, faz_etiqueta) values ($1, $2, 'impressora', 'Etiquetas', $3, $4, true)`, [
      T, loja, randomUUID(), ativo,
    ]);

  beforeAll(async () => {
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    await q(`insert into empresa (id, nome) values ($1, 'teste etiquetas r3')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]);
  });
  afterEach(async () => {
    jest.useRealTimers();
    await semGatilhos();
    for (const t of ['impressao_job', 'etiqueta_validade', 'equipamento'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`update unidade set timezone = 'America/Sao_Paulo' where tenant_id = $1`, [T]);
  });
  afterAll(async () => {
    await semGatilhos();
    for (const t of ['movimento_lote', 'desperdicio', 'lote', 'movimento_estoque', 'item_estoque', 'produto', 'categoria_produto', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('EST-R2-09: a perda que zera o lote gravando AO MESMO TEMPO — a etiqueta espera e é recusada (não nasce de lote zerado)', async () => {
    const { item, lote } = await insumoComLote(3);
    // A perda trava o lote e demora a confirmar (o consumo do lote dorme 1,5 s): a etiqueta chega no meio.
    await gatilho('movimento_lote', 'perform pg_sleep(1.5);');
    const perda = perdas.create(T, { descricao: 'Perdeu tudo', itemId: item, quantidade: 3, loteId: lote } as any, loja);
    await new Promise((r) => setTimeout(r, 500));
    const etiqueta = etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 1 }, loja);
    const [p, e] = await Promise.allSettled([perda, etiqueta]);
    expect(p.status).toBe('fulfilled');
    expect(e.status).toBe('rejected'); // antes: a etiqueta nascia fechada com o lote em zero
    expect((e as any).reason?.status).toBe(409);
    expect(await vivas()).toBe(0);
  });

  it('EST-R2-11: o reenvio IDÊNTICO depois de o lote acabar devolve o que foi gravado (não 409)', async () => {
    const { item, lote } = await insumoComLote(3);
    const chave = randomUUID();
    const r: any = await etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 2, chave } as any, loja);
    expect(r.criadas).toBe(2);
    await perdas.create(T, { descricao: 'Acabou', itemId: item, quantidade: 3, loteId: lote } as any, loja);
    const de_novo: any = await etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 2, chave } as any, loja);
    expect([de_novo.repetida, de_novo.criadas]).toEqual([true, 2]); // antes: 409 "Este lote já acabou"
    expect(de_novo.etiquetas.map((x: any) => x.id).sort()).toEqual(r.etiquetas.map((x: any) => x.id).sort());
    // Sem a chave (outra gaveta), o lote que acabou continua recusado.
    await expect(etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 1 }, loja)).rejects.toMatchObject({ status: 409 });
  });

  it('EST-R1-09: às 23h15 de 27/11 em Manaus (03h15 UTC de 28/11) a etiqueta de 2 dias sai fabricada em 27/11 e vence em 29/11', async () => {
    await q(`update unidade set timezone = 'America/Manaus' where id = $1`, [loja]);
    const [{ id: cat }] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, 'Preparos') returning id`, [T]);
    const [{ id: prod }] = await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, controla_validade, validade_fechado_dias, validade_aberto_dias)
       values ($1, 'Molho da casa', $2, 10, true, 2, 1) returning id`,
      [T, cat],
    );
    jest.useFakeTimers({
      now: new Date('2026-11-28T03:15:00Z'),
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'],
    });
    const r: any = await etiquetas.criar(T, null, { produtoId: prod, tipoUso: 'novo', quantidade: 1 }, loja);
    const usada: any = await etiquetas.criar(T, null, { produtoId: prod, tipoUso: 'usado', quantidade: 1 }, loja);
    jest.useRealTimers();
    expect([r.etiquetas[0].fabricacao, r.etiquetas[0].validade]).toEqual(['2026-11-27', '2026-11-29']); // antes: 28/11 e 30/11
    expect(usada.etiquetas[0].validade).toBe('2026-11-28'); // aberta hoje (27/11) + 1 dia — antes, 29/11
  });

  it('EST-R3-04: a MESMA leitura repetida devolve o "aberto" da 1ª (não baixa); uma leitura nova baixa', async () => {
    const { lote } = await insumoComLote(5);
    const g: any = await etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 1 }, loja);
    const codigo = g.etiquetas[0].codigo;
    const k1 = randomUUID();
    const a: any = await etiquetas.lerCodigo(T, null, codigo, k1);
    expect(a.acao).toBe('aberto');
    const repetida: any = await etiquetas.lerCodigo(T, null, codigo, k1); // a resposta da 1ª se perdeu
    expect([repetida.acao, repetida.repetida]).toEqual(['aberto', true]); // antes: 'baixado'
    const [{ status }] = await q(`select status from etiqueta_validade where codigo = $1 and tenant_id = $2`, [codigo, T]);
    expect(status).toBe('em_uso');
    const nova: any = await etiquetas.lerCodigo(T, null, codigo, randomUUID()); // leitura deliberada, outra chave
    expect(nova.acao).toBe('baixado');
    const ultima: any = await etiquetas.lerCodigo(T, null, codigo, k1); // a 1ª, chegando bem atrasada: nada muda
    expect(ultima.acao).toBe('informativo');
  });

  it('EST-R3-05: duas emissões com o MESMO código sorteado saem com códigos diferentes', async () => {
    const a = await insumoComLote(5);
    const b = await insumoComLote(5);
    const sorteio = () => {
      const seq = ['111111111111', '222222222222', '333333333333', '444444444444'];
      let i = 0;
      return () => seq[Math.min(i++, seq.length - 1)];
    };
    const s1 = novoServico();
    const s2 = novoServico();
    (s1 as any).gerarCodigo = sorteio();
    (s2 as any).gerarCodigo = sorteio();
    const [r1, r2]: any[] = await Promise.all([
      s1.criar(T, null, { loteId: a.lote, tipoUso: 'novo', quantidade: 1 }, loja),
      s2.criar(T, null, { loteId: b.lote, tipoUso: 'novo', quantidade: 1 }, loja),
    ]);
    expect(r1.etiquetas[0].codigo).not.toBe(r2.etiquetas[0].codigo); // antes: os dois '111111111111'
    const rep = await q(`select codigo, count(*)::int n from etiqueta_validade where tenant_id = $1 group by codigo having count(*) > 1`, [T]);
    expect(rep).toEqual([]);
  });

  it('EST-R3-05: o código que JÁ estava repetido (de antes) não é resolvido por palpite — 409 e nada muda', async () => {
    const a = await insumoComLote(5);
    const b = await insumoComLote(5);
    const r1: any = await etiquetas.criar(T, null, { loteId: a.lote, tipoUso: 'novo', quantidade: 1 }, loja);
    const r2: any = await etiquetas.criar(T, null, { loteId: b.lote, tipoUso: 'novo', quantidade: 1 }, loja);
    await q(`update etiqueta_validade set codigo = $1 where id = $2`, [r1.etiquetas[0].codigo, r2.etiquetas[0].id]); // o repetido antigo
    await expect(etiquetas.lerCodigo(T, null, r1.etiquetas[0].codigo, randomUUID())).rejects.toMatchObject({ status: 409 });
    await expect(etiquetas.buscarPorCodigo(T, r1.etiquetas[0].codigo)).rejects.toMatchObject({ status: 409 });
    const st = await q(`select status from etiqueta_validade where tenant_id = $1`, [T]);
    expect(st.map((x: any) => x.status)).toEqual(['fechado', 'fechado']);
  });

  it('EST-R2-18: com a impressora INATIVA, a substituta do "abrir" nasce sem "impressa em" e a resposta diz que não imprimiu', async () => {
    const { item, lote } = await insumoComLote(3);
    await q(`update item_estoque set validade_aberto_dias = 2 where id = $1`, [item]);
    await comImpressora(false);
    const g: any = await etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 1 }, loja);
    const r: any = await etiquetas.abrir(T, null, g.etiquetas[0].id);
    expect(r).toMatchObject({ reimpresso: true, impressa: false });
    const [{ impressa_em }] = await q(`select impressa_em from etiqueta_validade where id = $1`, [r.etiqueta.id]);
    expect(impressa_em).toBeNull();
  });
});
