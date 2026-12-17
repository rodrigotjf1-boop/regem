import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { WhatsappGastoService } from './whatsapp-gasto.service';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O GASTO DO WHATSAPP OFICIAL (G1, mig 445) contra o Postgres real, com a Meta simulada (a resposta de cada consulta sai
// do intervalo pedido, como a Meta faz): quem é lido (as contas oficiais de empresa viva, uma vez a cada 30 min), a
// primeira leitura (o mês de meia em meia hora, a carga dos meses anteriores por dia, dentro de um ano, e o gasto por
// modelo), a releitura (só desde ontem, o dia que a Meta corrigiu é TROCADO e não somado), duas leituras juntas sem
// duplicar, a falha da Meta virando o motivo, e o resumo da tela (totais, tipos, filtro de número, franquia, meses, "De
// onde veio" com a campanha) sem misturar empresas. As tabelas do gasto e as duas da nuvem que o resumo lê (números e
// campanha, em versão mínima) sobem num schema SÓ DESTE TESTE (LIC-088: nada de reaplicar a cadeia só-nuvem — ERR-451).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('whatsapp-gasto-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const MIG = join(__dirname, '../../../../database/migrations/445_whatsapp_gasto.sql');
// G3: de onde vem o custo (a conta cobrada por meio de um parceiro — a Meta não mostra o custo).
const MIG_FONTE = join(__dirname, '../../../../database/migrations/448_whatsapp_gasto_fonte.sql');
// G3b: o motivo de não ler o gasto por modelo (mig 451).
const MIG_MODELOS = join(__dirname, '../../../../database/migrations/451_whatsapp_gasto_modelos_erro.sql');
const s = (iso: string) => Date.parse(iso) / 1000;
const AGORA = new Date('2026-11-19T00:30:00Z'); // 18/11, 21:30 em São Paulo
const DEPOIS = new Date('2026-11-19T01:05:00Z'); // 35 minutos depois
const NUM_P = '552199992210';
const NUM_M = '552199997731';

type Ponto = { waba: string; ini: string; gran: 'HALF_HOUR' | 'DAILY'; numero: string; cat: string; tipo: string; n: number; c: number };

descrever('gasto do WhatsApp oficial (Postgres)', () => {
  const SCHEMA = `teste_gasto_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const admin = new Pool({ connectionString: URL_PG });
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public` });
  const db = drizzle(pool, { schema }) as any;
  const q = async (t: string, p: any[] = []) => (await pool.query(t, p)).rows;
  const empresas: string[] = [];
  let A = '';
  let B = '';
  let C = '';
  let D = '';
  const WABA_P = `waba-p-${randomUUID().slice(0, 8)}`;
  const WABA_M = `waba-m-${randomUUID().slice(0, 8)}`;
  const WABA_C = `waba-c-${randomUUID().slice(0, 8)}`;
  const WABA_D = `waba-d-${randomUUID().slice(0, 8)}`;
  const WABA_X = `waba-x-${randomUUID().slice(0, 8)}`;
  const WABA_E = `waba-e-${randomUUID().slice(0, 8)}`;
  const WABA_F = `waba-f-${randomUUID().slice(0, 8)}`;

  // A Meta simulada: os pontos de cada conta; a consulta devolve os do intervalo pedido, na granularidade pedida.
  let pontos: Ponto[] = [];
  const falhas = new Set<string>();
  // As contas cobradas por meio de um parceiro: a Meta recusa o CUSTO (a resposta real de 18/11/2026) e devolve o resto.
  const custoOculto = new Set<string>();
  // G3b: o gasto por modelo recusado — 'tudo' (a leitura dos modelos falha de vez) ou 'custo' (só o pedido com COST, por
  // um motivo que não é o do parceiro).
  const modelosQuebrados = new Map<string, 'tudo' | 'custo'>();
  const RECUSA_DO_CUSTO = {
    error: {
      message: 'O CUSTO não é mostrado para empresas que fazem cobranças por meio de um parceiro. Para entender suas cobranças, fale com o parceiro.',
      type: 'OAuthException',
      code: 10,
      error_subcode: 2388184,
      fbtrace_id: 'Yy8',
    },
  };
  class GastoDeTeste extends WhatsappGastoService {
    chamadas: string[] = [];
    protected async getMeta(caminho: string): Promise<{ status: number; json: any }> {
      this.chamadas.push(caminho);
      const waba = caminho.split(/[/?]/)[0];
      if (falhas.has(waba)) return { status: 400, json: { error: { message: 'Unsupported get request', code: 100, fbtrace_id: 'Zz9' } } };
      const dec = decodeURIComponent(caminho);
      const pedeCusto = dec.includes('metric_types(COST') || dec.includes('"COST"');
      if (custoOculto.has(waba) && pedeCusto) return { status: 400, json: RECUSA_DO_CUSTO };
      const m = /pricing_analytics\.start\((\d+)\)\.end\((\d+)\)\.granularity\((\w+)\)/.exec(dec);
      if (m) {
        const [ini, fim, gran] = [Number(m[1]), Number(m[2]), m[3]];
        const data_points = pontos
          .filter((p) => p.waba === waba && p.gran === gran && s(p.ini) >= ini && s(p.ini) < fim)
          .map((p) => ({
            start: s(p.ini),
            end: s(p.ini) + (p.gran === 'DAILY' ? 86400 : 1800),
            phone_number: p.numero,
            pricing_category: p.cat,
            pricing_type: p.tipo,
            volume: p.n,
            ...(pedeCusto ? { cost: p.c } : {}),
          }));
        return { status: 200, json: { currency: 'BRL', pricing_analytics: { data: [{ data_points }] }, id: waba } };
      }
      if (caminho.includes('/template_analytics?') && modelosQuebrados.has(waba)) {
        if (modelosQuebrados.get(waba) === 'tudo') return { status: 400, json: { error: { message: 'Template analytics is not enabled for this business', code: 100, fbtrace_id: 'Xx1' } } };
        if (pedeCusto) return { status: 400, json: { error: { message: '(#100) Param metric_types[1] must be one of {SENT, DELIVERED, READ, CLICKED}', code: 100, fbtrace_id: 'Xx2' } } };
      }
      if (caminho.includes('/message_templates?')) {
        const data =
          waba === WABA_M || waba === WABA_E || waba === WABA_F
            ? [{ id: '111', name: 'sexta_do_burger', category: 'MARKETING' }]
            : waba === WABA_P
              ? [{ id: '222', name: 'pedido_saiu_para_entrega', category: 'UTILITY' }]
              : [];
        return { status: 200, json: { data } };
      }
      if (caminho.includes('/template_analytics?')) {
        const qs = new URLSearchParams(caminho.split('?')[1]);
        const ids: string[] = JSON.parse(qs.get('template_ids') ?? '[]');
        const todos = [
          { template_id: '111', start: s('2026-11-14T00:00:00Z'), end: s('2026-11-15T00:00:00Z'), delivered: 412, cost: [{ type: 'amount_spent', value: 132.54 }] },
          { template_id: '222', start: s('2026-11-17T00:00:00Z'), end: s('2026-11-18T00:00:00Z'), delivered: 10, cost: [{ type: 'amount_spent', value: 0.35 }] },
        ];
        const ini = Number(qs.get('start'));
        const pontosDoModelo = todos.filter((t) => ids.includes(t.template_id) && t.start >= ini).map((t) => (pedeCusto ? t : { ...t, cost: undefined }));
        return { status: 200, json: { data: [{ data_points: pontosDoModelo }] } };
      }
      return { status: 404, json: { error: { message: 'caminho desconhecido no teste' } } };
    }
    protected async ligarMetricas(): Promise<void> {}
  }
  const gasto = new GastoDeTeste(db);

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    await admin.query(`create schema ${SCHEMA}`);
    // As duas tabelas da nuvem que o resumo lê, mínimas e sem FK para tabela compartilhada (LIC-088).
    await q(`create table whatsapp_numero (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, unidade_id uuid,
               papel text not null, provedor text not null default 'evolution', numero text, phone_id text, waba_id text,
               status text not null default 'desconectado')`);
    await q(`create table campanha (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, template_nome text,
               criado_em timestamptz not null default now())`);
    // G3: as duas do Mister que a estimativa e o cartão dos alertas leem (mínimas, só neste schema — LIC-088).
    await q(`create table mister_aviso_regra (tenant_id uuid not null, tipo text not null, ligado boolean not null, destinos text[] not null default '{}',
               escala_min integer, escala_para text[] not null default '{}', parametro integer, valores numeric(12,2)[], primary key (tenant_id, tipo))`);
    await q(`create table mister_aviso (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, tipo text not null, chave text not null,
               situacao text not null default 'aberto', aberto_em timestamptz not null default now())`);
    // A migration, com a trava da empresa na frente (ERR-377), no schema do teste (o primeiro do caminho).
    const conf: any = await repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(comTravaDaEmpresa(readFileSync(MIG, 'utf8')));
        const r = await c.query(readFileSync(MIG_FONTE, 'utf8'));
        const r2 = await c.query(readFileSync(MIG_MODELOS, 'utf8'));
        await c.query('commit');
        return [r, r2];
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
    const conferencia = (x: any) => (Array.isArray(x) ? x[x.length - 1] : x).rows as { objeto: string; ok: boolean }[];
    const linhas = [...conferencia(conf[0]), ...conferencia(conf[1])];
    expect(linhas.map((l) => l.objeto)).toEqual(['whatsapp_gasto_leitura.fonte_do_custo', 'whatsapp_gasto_leitura.modelos_erro']);
    expect(linhas.filter((l) => !l.ok)).toEqual([]);

    const nova = async (nome: string) => {
      const id = (await q(`insert into empresa (nome) values ($1) returning id`, [nome]))[0].id as string;
      empresas.push(id);
      return id;
    };
    A = await nova('teste gasto — dois números oficiais');
    B = await nova('teste gasto — conexão por QR Code');
    C = await nova('teste gasto — empresa apagada');
    D = await nova('teste gasto — outra empresa');
    await q(`update empresa set deleted_at = now() where id = $1`, [C]);
    await q(`insert into whatsapp_numero (tenant_id, papel, provedor, numero, phone_id, waba_id, status) values
               ($1, 'principal', 'cloud', '+55 21 99999-2210', 'ph-p', $2, 'conectado'),
               ($1, 'marketing', 'cloud', '+55 21 99999-7731', 'ph-m', $3, 'conectado'),
               ($4, 'principal', 'evolution', '+55 21 98888-0000', null, null, 'conectado'),
               ($5, 'principal', 'cloud', '+55 21 97777-0000', 'ph-c', $6, 'conectado'),
               ($7, 'principal', 'cloud', '+55 21 96666-1111', 'ph-d', $8, 'conectado')`, [A, WABA_P, WABA_M, B, C, WABA_C, D, WABA_D]);
    // A configuração do cardápio da empresa A aponta a mesma conta do principal: a lista não repete a conta.
    await q(`insert into cardapio_config (tenant_id, token, ativo, provedor, wa_cloud_waba_id) values ($1, $2, true, 'cloud', $3)`, [A, `tk-${randomUUID().slice(0, 10)}`, WABA_P]);
    await q(`insert into campanha (tenant_id, template_nome, criado_em) values ($1, 'sexta_do_burger', '2026-11-14T21:00:00Z')`, [A]);

    pontos = [
      { waba: WABA_P, ini: '2026-11-10T15:00:00Z', gran: 'HALF_HOUR', numero: NUM_P, cat: 'UTILITY', tipo: 'REGULAR', n: 60, c: 2.1 },
      { waba: WABA_P, ini: '2026-11-17T12:00:00Z', gran: 'HALF_HOUR', numero: NUM_P, cat: 'UTILITY', tipo: 'REGULAR', n: 10, c: 0.35 },
      { waba: WABA_P, ini: '2026-11-18T13:00:00Z', gran: 'HALF_HOUR', numero: NUM_P, cat: 'AUTHENTICATION', tipo: 'REGULAR', n: 1, c: 0.035 }, // some na releitura
      { waba: WABA_P, ini: '2026-11-18T14:00:00Z', gran: 'HALF_HOUR', numero: NUM_P, cat: 'SERVICE', tipo: 'FREE_CUSTOMER_SERVICE', n: 900, c: 0 },
      { waba: WABA_P, ini: '2026-11-18T23:00:00Z', gran: 'HALF_HOUR', numero: NUM_P, cat: 'SERVICE', tipo: 'REGULAR', n: 100, c: 3.5 },
      { waba: WABA_P, ini: '2026-11-19T00:00:00Z', gran: 'HALF_HOUR', numero: NUM_P, cat: 'UTILITY', tipo: 'REGULAR', n: 2, c: 0.07 }, // 21:00 de 18/11
      { waba: WABA_M, ini: '2026-11-14T21:00:00Z', gran: 'HALF_HOUR', numero: NUM_M, cat: 'MARKETING', tipo: 'REGULAR', n: 412, c: 132.54 },
      { waba: WABA_P, ini: '2026-10-15T00:00:00Z', gran: 'DAILY', numero: NUM_P, cat: 'UTILITY', tipo: 'REGULAR', n: 100, c: 3.5 },
      { waba: WABA_P, ini: '2026-09-03T00:00:00Z', gran: 'DAILY', numero: NUM_P, cat: 'UTILITY', tipo: 'REGULAR', n: 50, c: 1.75 },
      { waba: WABA_P, ini: '2025-11-05T00:00:00Z', gran: 'DAILY', numero: NUM_P, cat: 'UTILITY', tipo: 'REGULAR', n: 7, c: 9 }, // mais de um ano: a Meta não guarda
      { waba: WABA_D, ini: '2026-11-18T15:00:00Z', gran: 'HALF_HOUR', numero: '552196666111', cat: 'MARKETING', tipo: 'REGULAR', n: 1000, c: 321.7 },
    ];
  });

  afterAll(async () => {
    await admin.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
    if (empresas.length) {
      await admin.query(`delete from cardapio_config where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await admin.query(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => {});
    }
    await pool.end();
    await admin.end();
  });

  const gastoDe = async (t: string, waba: string) =>
    q(`select numero, dia::text as dia, categoria, tipo, mensagens, custo::float8 as custo from whatsapp_gasto
        where tenant_id = $1 and waba_id = $2 order by dia, categoria, tipo`, [t, waba]);

  it('quem é lido: as contas oficiais de empresa viva, sem repetir a conta, nem a conexão por QR Code', async () => {
    const contas = (await gasto.contasParaLer(AGORA)).filter((c) => empresas.includes(c.tenantId));
    expect(contas.map((c) => `${c.tenantId === A ? 'A' : c.tenantId === D ? 'D' : '?'}:${c.wabaId}`).sort()).toEqual([`A:${WABA_M}`, `A:${WABA_P}`, `D:${WABA_D}`].sort());
  });

  it('a primeira leitura: o mês de meia em meia hora, os meses anteriores por dia (dentro de um ano) e o gasto por modelo', async () => {
    for (const w of [WABA_P, WABA_M]) expect(await gasto.lerConta(A, w, AGORA)).toEqual({ ok: true });
    expect(await gasto.lerConta(D, WABA_D, AGORA)).toEqual({ ok: true });
    expect(await gastoDe(A, WABA_P)).toEqual([
      { numero: NUM_P, dia: '2026-09-03', categoria: 'UTILITY', tipo: 'REGULAR', mensagens: 50, custo: 1.75 },
      { numero: NUM_P, dia: '2026-10-15', categoria: 'UTILITY', tipo: 'REGULAR', mensagens: 100, custo: 3.5 },
      { numero: NUM_P, dia: '2026-11-10', categoria: 'UTILITY', tipo: 'REGULAR', mensagens: 60, custo: 2.1 },
      { numero: NUM_P, dia: '2026-11-17', categoria: 'UTILITY', tipo: 'REGULAR', mensagens: 10, custo: 0.35 },
      { numero: NUM_P, dia: '2026-11-18', categoria: 'AUTHENTICATION', tipo: 'REGULAR', mensagens: 1, custo: 0.035 },
      { numero: NUM_P, dia: '2026-11-18', categoria: 'SERVICE', tipo: 'FREE_CUSTOMER_SERVICE', mensagens: 900, custo: 0 },
      { numero: NUM_P, dia: '2026-11-18', categoria: 'SERVICE', tipo: 'REGULAR', mensagens: 100, custo: 3.5 },
      { numero: NUM_P, dia: '2026-11-18', categoria: 'UTILITY', tipo: 'REGULAR', mensagens: 2, custo: 0.07 },
    ]);
    // A carga pediu à Meta só o último ano (desde 19/11/2025), por dia.
    const diaria = gasto.chamadas.map((c) => decodeURIComponent(c)).find((c) => c.startsWith(WABA_P) && c.includes('granularity(DAILY)'))!;
    expect(diaria).toContain(`start(${s('2025-11-19T00:00:00Z')})`);
    expect(diaria).toContain(`end(${s('2026-11-01T00:00:00Z')})`);
    // A de meia em meia hora começou à meia-noite do dia 1º em São Paulo.
    const meia = gasto.chamadas.map((c) => decodeURIComponent(c)).filter((c) => c.startsWith(WABA_P) && c.includes('granularity(HALF_HOUR)'));
    expect(meia[0]).toContain(`start(${s('2026-11-01T03:00:00Z')})`);
    expect(meia[meia.length - 1]).toContain(`end(${s('2026-11-19T00:30:00Z')})`);
    const [lei] = await q(`select lido_em, erro, moeda, historico_ate::text as h, modelos_lidos_em from whatsapp_gasto_leitura where tenant_id = $1 and waba_id = $2`, [A, WABA_P]);
    expect(lei).toMatchObject({ erro: null, moeda: 'BRL', h: '2026-11-18' });
    expect(new Date(lei.lido_em).toISOString()).toBe(AGORA.toISOString());
    expect(lei.modelos_lidos_em).not.toBeNull();
    expect(await q(`select modelo_nome, dia::text as dia, mensagens, custo::float8 as custo from whatsapp_gasto_modelo where tenant_id = $1 order by modelo_nome`, [A])).toEqual([
      { modelo_nome: 'pedido_saiu_para_entrega', dia: '2026-11-17', mensagens: 10, custo: 0.35 },
      { modelo_nome: 'sexta_do_burger', dia: '2026-11-14', mensagens: 412, custo: 132.54 },
    ]);
    // Lida agora: a próxima volta (em menos de 25 minutos) não lê de novo.
    expect((await gasto.contasParaLer(AGORA)).filter((c) => c.tenantId === A)).toEqual([]);
  });

  it('a releitura: só desde ontem; o dia que a Meta corrigiu é trocado (não somado), o que ela tirou some, e o dia antigo fica', async () => {
    const p = pontos.find((x) => x.waba === WABA_P && x.cat === 'SERVICE' && x.tipo === 'REGULAR')!;
    p.n = 110;
    p.c = 3.85;
    pontos.find((x) => x.ini === '2026-11-10T15:00:00Z')!.n = 999; // fora do que se relê
    pontos = pontos.filter((x) => x.cat !== 'AUTHENTICATION'); // a Meta não devolve mais
    gasto.chamadas = [];
    expect(await gasto.lerConta(A, WABA_P, DEPOIS)).toEqual({ ok: true });
    const meia = gasto.chamadas.map((c) => decodeURIComponent(c)).filter((c) => c.includes('granularity('));
    expect(meia).toHaveLength(1);
    expect(meia[0]).toContain(`start(${s('2026-11-17T03:00:00Z')})`);
    expect(meia[0]).toContain('granularity(HALF_HOUR)');
    const linhas = await gastoDe(A, WABA_P);
    expect(linhas.find((l) => l.dia === '2026-11-18' && l.tipo === 'REGULAR' && l.categoria === 'SERVICE')).toMatchObject({ mensagens: 110, custo: 3.85 });
    expect(linhas.find((l) => l.dia === '2026-11-10')).toMatchObject({ mensagens: 60 });
    expect(linhas.find((l) => l.categoria === 'AUTHENTICATION')).toBeUndefined();
    expect(linhas).toHaveLength(7);
    // O gasto por modelo não foi relido (3 em 3 horas).
    expect(gasto.chamadas.some((c) => c.includes('template_analytics'))).toBe(false);
  });

  it('duas réplicas gravando o mesmo intervalo juntas: nada duplica nem quebra', async () => {
    const linhas = [{ numero: NUM_P, dia: '2026-11-18', categoria: 'UTILITY', tipo: 'REGULAR', mensagens: 2, custo: 0.07 }];
    const r = await Promise.allSettled(Array.from({ length: 4 }, () => gasto.gravarDias(D, WABA_D, '2026-11-18', '2026-11-18', linhas)));
    expect(r.filter((x) => x.status === 'rejected')).toEqual([]);
    expect(await gastoDe(D, WABA_D)).toEqual([{ numero: NUM_P, dia: '2026-11-18', categoria: 'UTILITY', tipo: 'REGULAR', mensagens: 2, custo: 0.07 }]);
    // volta o dado da empresa D como a Meta o deu
    expect(await gasto.lerConta(D, WABA_D, DEPOIS)).toEqual({ ok: true });
  });

  it('a Meta recusou: vira o motivo da leitura, a última leitura boa fica e nada é lançado', async () => {
    falhas.add(WABA_X);
    const r = await gasto.lerConta(A, WABA_X, AGORA);
    expect(r.ok).toBe(false);
    expect(r.erro).toBe('A Meta respondeu 400: Unsupported get request (código 100)');
    const [lei] = await q(`select lido_em, tentou_em, erro from whatsapp_gasto_leitura where tenant_id = $1 and waba_id = $2`, [A, WABA_X]);
    expect(lei.lido_em).toBeNull();
    expect(lei.erro).toContain('Unsupported get request');
    expect(lei.erro).not.toContain('Zz9');
    await q(`delete from whatsapp_gasto_leitura where waba_id = $1`, [WABA_X]);
  });

  it('o resumo da tela: totais, tipos, franquia, meses, "De onde veio" com a campanha — sem a outra empresa', async () => {
    const r: any = await gasto.resumo(A, {}, DEPOIS);
    expect(r.oficial).toBe(true);
    expect(r.periodo).toEqual({ tipo: 'mes', de: '2026-11-01', ate: '2026-11-18', mesCorrente: true });
    expect(r.total).toEqual({ custo: 138.91, mensagens: 1494, cobradas: 594 });
    expect(r.tipos.map((t: any) => [t.grupo, t.custo, t.cobradas, t.gratis])).toEqual([
      ['marketing', 132.54, 412, 0],
      ['utilidade', 2.52, 72, 0],
      ['atendimento', 3.85, 110, 900],
      ['autenticacao', 0, 0, 0],
    ]);
    expect(r.dias).toHaveLength(18);
    expect(r.dias.find((d: any) => d.dia === '2026-11-14')).toEqual({ dia: '2026-11-14', custo: 132.54, marketing: 132.54 });
    expect(r.projecao).toBeGreaterThan(138.91);
    expect(r.franquia).toEqual([{ numero: NUM_P, usadas: 1010, limite: 1000, papel: 'principal', final: '2210' }]);
    expect(r.meses).toEqual([
      { mes: '2026-10', custo: 3.5, cobradas: 100, mensagens: 100 },
      { mes: '2026-09', custo: 1.75, cobradas: 50, mensagens: 50 },
    ]);
    expect(r.deOndeVeio).toEqual([
      { nome: 'Sexta do burger', apoio: 'campanha de 14/11', grupo: 'marketing', mensagens: 412, custo: 132.54 },
      { nome: 'Pedido saiu para entrega', apoio: 'aviso do pedido', grupo: 'utilidade', mensagens: 10, custo: 0.35 },
      { nome: 'Respostas do robô e da equipe', apoio: '900 grátis · 110 cobradas', grupo: 'atendimento', mensagens: 1010, custo: 3.85 },
    ]);
    expect(r.numeros.map((n: any) => `${n.papel}:${n.final}`)).toEqual(['marketing:7731', 'principal:2210']);
    expect(r.leitura).toMatchObject({ erro: null, moeda: 'BRL', algumaLida: true, minutos: 30 });
    expect(r.leitura.lidoEm).toBe(AGORA.toISOString()); // a conta de marketing foi lida às 00:30Z: a mais antiga manda
    // Nada da empresa D (R$ 321,70) entrou.
    expect(JSON.stringify(r)).not.toContain('321.7');
  });

  it('o filtro de número: só o de marketing (pelo final, com ou sem o nono dígito) e o "De onde veio" da conta dele', async () => {
    const r: any = await gasto.resumo(A, { numero: '5521999997731' }, DEPOIS);
    expect(r.filtroNumero).toBe('5521999997731');
    expect(r.total.custo).toBe(132.54);
    expect(r.deOndeVeio.map((x: any) => x.nome)).toEqual(['Sexta do burger']);
    const outro: any = await gasto.resumo(A, { numero: '551133334444' }, DEPOIS); // não é da empresa: todos
    expect(outro.filtroNumero).toBeNull();
    expect(outro.total.custo).toBe(138.91);
  });

  it('o mês passado e o período inválido; a loja na conexão por QR Code não tem gasto', async () => {
    const r: any = await gasto.resumo(A, { periodo: 'passado' }, DEPOIS);
    expect(r.total.custo).toBe(3.5);
    expect(r.projecao).toBeNull();
    await expect(gasto.resumo(A, { periodo: 'outro', de: '2026-11-10', ate: '2026-11-03' }, DEPOIS)).rejects.toThrow('A data inicial vem depois da final.');
    expect(await gasto.resumo(B, {}, DEPOIS)).toEqual({ oficial: false });
  });

  it('"Tentar de novo" logo depois de uma leitura: espera 2 minutos', async () => {
    await expect(gasto.lerAgora(A, {}, new Date(DEPOIS.getTime() + 60_000))).rejects.toThrow('O Regem acabou de ler o gasto na Meta. Tente de novo em 2 minutos.');
  });

  it('G3: a estimativa da campanha — o preço que a conta pagou; o gasto do mês e os alertas só ao presidente; as recusas', async () => {
    const presidente = { tenantId: A, categoria: 'presidente' };
    const r: any = await gasto.estimativa(presidente, { mensagens: '412', categoria: 'MARKETING' }, DEPOIS);
    expect(r).toMatchObject({ oficial: true, grupo: 'marketing', mensagens: 412, preco: 0.3217, fonte: 'conta', estimativa: 132.54 });
    // Sem as tabelas do Mister neste banco, o mês vem sem alertas — mas vem (o presidente vê o gasto do mês).
    expect(r.mes).toMatchObject({ alertasLigados: false, passaDe: null });
    const gerente: any = await gasto.estimativa({ tenantId: A, categoria: 'gerente' }, { mensagens: 412, categoria: 'MARKETING' }, DEPOIS);
    expect(gerente.estimativa).toBe(132.54);
    expect('mes' in gerente).toBe(false);
    // A utilidade: 72 cobradas nos 60 dias — o preço da conta; a autenticação, sem histórico: o publicado.
    expect(await gasto.estimativa(presidente, { mensagens: 100, categoria: 'UTILITY' }, DEPOIS)).toMatchObject({ preco: 0.035, fonte: 'conta', estimativa: 3.5 });
    expect(await gasto.estimativa(presidente, { mensagens: 100, categoria: 'AUTHENTICATION' }, DEPOIS)).toMatchObject({ preco: 0.035, fonte: 'tabela', estimativa: 3.5 });
    await expect(gasto.estimativa(presidente, { mensagens: -1 }, DEPOIS)).rejects.toThrow('Quantas mensagens a campanha vai mandar?');
    await expect(gasto.estimativa(presidente, { mensagens: 10, categoria: 'SERVICE' }, DEPOIS)).rejects.toThrow('A estimativa é das campanhas');
    expect(await gasto.estimativa({ tenantId: B, categoria: 'presidente' }, { mensagens: 10 }, DEPOIS)).toEqual({ oficial: false });
  });

  it('G3: a estimativa para o presidente contra os alertas do mês — o maior valor que a campanha faz passar e o próximo', async () => {
    await q(`insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos, valores) values ($1, 'gasto_whatsapp', true, '{presidente}', '{100,200,400}')`, [A]);
    try {
      // O mês de A até 18/11 (no relógio do teste): R$ 138,91. Uma campanha de 1.000 de marketing (R$ 0,3217 pagos pela conta).
      const r: any = await gasto.estimativa({ tenantId: A, categoria: 'presidente' }, { mensagens: 1000, categoria: 'MARKETING' }, DEPOIS);
      expect(r).toMatchObject({ preco: 0.3217, fonte: 'conta', estimativa: 321.7, mes: { custoDoMes: 138.91, depois: 460.61, alertasLigados: true, passaDe: 400, proximo: null } });
      const pequena: any = await gasto.estimativa({ tenantId: A, categoria: 'presidente' }, { mensagens: 100, categoria: 'MARKETING' }, DEPOIS);
      expect(pequena.mes).toMatchObject({ depois: 171.08, passaDe: null, proximo: 200 });
      // O cartão da tela também vê a regra.
      expect((await gasto.resumo(A, {}, DEPOIS) as any).alertas).toMatchObject({ custoDoMes: 138.91, gasto: { ligado: true, valores: [{ valor: 100 }, { valor: 200 }, { valor: 400 }] } });
    } finally {
      await q(`delete from mister_aviso_regra where tenant_id = $1`, [A]);
    }
  });

  it('a conta cobrada por meio de um parceiro (mig 448): pede só a quantidade, estima o custo pelo preço publicado e diz que é estimativa', async () => {
    const E = (await q(`insert into empresa (nome) values ('teste gasto — cobrada por parceiro') returning id`))[0].id as string;
    empresas.push(E);
    await q(`insert into whatsapp_numero (tenant_id, papel, provedor, numero, phone_id, waba_id, status) values ($1, 'principal', 'cloud', '+55 21 95555-3030', 'ph-e', $2, 'conectado')`, [E, WABA_E]);
    custoOculto.add(WABA_E);
    pontos.push(
      { waba: WABA_E, ini: '2026-11-14T21:00:00Z', gran: 'HALF_HOUR', numero: '552195553030', cat: 'MARKETING', tipo: 'REGULAR', n: 412, c: 999 },
      { waba: WABA_E, ini: '2026-11-18T14:00:00Z', gran: 'HALF_HOUR', numero: '552195553030', cat: 'SERVICE', tipo: 'FREE_CUSTOMER_SERVICE', n: 900, c: 999 },
      { waba: WABA_E, ini: '2026-11-18T15:00:00Z', gran: 'HALF_HOUR', numero: '552195553030', cat: 'SERVICE', tipo: 'REGULAR', n: 100, c: 999 },
    );
    expect(await gasto.lerConta(E, WABA_E, AGORA)).toEqual({ ok: true });
    const linhas = await gastoDe(E, WABA_E);
    expect(linhas.map((l) => [l.categoria, l.tipo, l.mensagens, l.custo])).toEqual([
      ['MARKETING', 'REGULAR', 412, 132.5404],
      ['SERVICE', 'FREE_CUSTOMER_SERVICE', 900, 0],
      ['SERVICE', 'REGULAR', 100, 3.5],
    ]);
    const [lei] = await q(`select lido_em, erro, moeda, fonte_do_custo from whatsapp_gasto_leitura where tenant_id = $1`, [E]);
    expect(lei).toMatchObject({ erro: null, moeda: 'BRL', fonte_do_custo: 'tabela' });
    // O gasto por modelo também veio, com o custo estimado pela categoria do modelo.
    expect(await q(`select modelo_nome, mensagens, custo::float8 as custo from whatsapp_gasto_modelo where tenant_id = $1`, [E])).toEqual([
      { modelo_nome: 'sexta_do_burger', mensagens: 412, custo: 132.5404 },
    ]);
    const r: any = await gasto.resumo(E, {}, DEPOIS);
    expect(r.leitura).toMatchObject({ fonteDoCusto: 'tabela', erro: null });
    expect(r.total.custo).toBe(136.04);
    // A estimativa usa o preço publicado (o "pago" desta conta é a própria tabela).
    expect(await gasto.estimativa({ tenantId: E, categoria: 'presidente' }, { mensagens: 100 }, DEPOIS)).toMatchObject({ preco: 0.3217, fonte: 'tabela' });
    // E a conta da Meta direta segue com o custo dela.
    expect((await q(`select fonte_do_custo from whatsapp_gasto_leitura where tenant_id = $1 and waba_id = $2`, [A, WABA_P]))[0].fonte_do_custo).toBe('meta');
  });

  it('G3b (mig 451): o gasto por modelo que a Meta recusa fica com o motivo e a tela diz "não li"; a recusa só do custo cai nas entregues', async () => {
    const F = (await q(`insert into empresa (nome) values ('teste gasto — modelos recusados') returning id`))[0].id as string;
    empresas.push(F);
    await q(`insert into whatsapp_numero (tenant_id, papel, provedor, numero, phone_id, waba_id, status) values ($1, 'principal', 'cloud', '+55 21 95555-4040', 'ph-f', $2, 'conectado')`, [F, WABA_F]);
    pontos.push({ waba: WABA_F, ini: '2026-11-18T15:00:00Z', gran: 'HALF_HOUR', numero: '552195554040', cat: 'SERVICE', tipo: 'FREE_CUSTOMER_SERVICE', n: 50, c: 0 });
    const leitura = async () => (await q(`select lido_em, erro, modelos_lidos_em, modelos_erro from whatsapp_gasto_leitura where tenant_id = $1`, [F]))[0];

    // 1) A leitura dos modelos falha de vez: o preço é lido, o motivo dos modelos fica gravado e a tela recebe "não li".
    modelosQuebrados.set(WABA_F, 'tudo');
    expect(await gasto.lerConta(F, WABA_F, AGORA)).toEqual({ ok: true });
    const l1 = await leitura();
    expect(l1.lido_em).not.toBeNull();
    expect(l1.erro).toBeNull();
    expect(l1.modelos_lidos_em).toBeNull();
    expect(l1.modelos_erro).toContain('Template analytics is not enabled');
    const r1: any = await gasto.resumo(F, {}, DEPOIS);
    expect(r1.leitura.modelosErro).toEqual({ motivo: expect.stringContaining('Template analytics is not enabled'), conta: { papel: 'principal', final: '4040' } });
    expect(r1.leitura.erro).toBeNull();

    // 2) Só o pedido com COST é recusado (outro motivo que não o do parceiro): lê as entregues e estima o custo.
    modelosQuebrados.set(WABA_F, 'custo');
    expect(await gasto.lerConta(F, WABA_F, DEPOIS)).toEqual({ ok: true });
    const l2 = await leitura();
    expect(l2.modelos_erro).toBeNull();
    expect(l2.modelos_lidos_em).not.toBeNull();
    expect(await q(`select modelo_nome, mensagens, custo::float8 as custo from whatsapp_gasto_modelo where tenant_id = $1`, [F])).toEqual([
      { modelo_nome: 'sexta_do_burger', mensagens: 412, custo: 132.5404 },
    ]);
    expect(((await gasto.resumo(F, {}, DEPOIS)) as any).leitura.modelosErro).toBeNull();
    modelosQuebrados.delete(WABA_F);
  });
});
