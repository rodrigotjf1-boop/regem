import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { TefService } from './tef.service';
import { TefController } from './tef.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A COBRANÇA DA MAQUININHA VAI UMA VEZ E O RESULTADO NÃO SE PERDE — auditoria do Financeiro, rodada 2 (29/11/2026):
//  • FIN-R2-27: dois ciclos do agente liam a mesma pendente e a mandavam duas vezes ao pinpad. Agora a lista vem reservada.
//  • FIN-R2-26: o "aprovado" que não chegou à API virava "negado" no agente, e a API recusava a mesma resposta repetida.
//  • FIN-R2-25: o PDV, sem conseguir ler o pagamento por 4 min, marcava "cancelado" uma cobrança JÁ aprovada.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('tef-maquininha-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a cobrança da maquininha vai uma vez e o resultado não se perde (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const svc = new TefService(db, { registrar: async () => undefined } as any);
  const ctrl = new TefController(svc) as any; // `as any`: a spec também roda contra o código antigo (a prova de que falhava)
  const ctx = { tenantId: T, unidadeId: null, equipamentoId: randomUUID(), token: 'x' } as any;
  const caixa = { tenantId: T, colaboradorId: randomUUID(), categoria: 'execucao' } as any;
  const gerente = { tenantId: T, colaboradorId: randomUUID(), categoria: 'gerente' } as any;
  // A cobrança de agora nasce com a venda e a parcela (mig 535; a sem venda para a loja — rodada 12): a da fila do agente também.
  const nova = async (status = 'pendente') =>
    (await q(
      `insert into pagamento_tef (tenant_id, valor, forma, status, chave_venda, parcela) values ($1, 45.90, 'debito', $2, gen_random_uuid()::text, 0) returning id`,
      [T, status],
    ))[0].id as string;
  const situacao = async (id: string) => (await q(`select status, nsu from pagamento_tef where id = $1`, [id]))[0];

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste maquininha uma vez')`, [T]);
  });
  afterAll(async () => {
    await q(`delete from pagamento_tef where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from tef_config where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('FIN-R2-30: ligar o TEF pela tela não troca o provedor (configuração da distribuição) e "false" em texto não liga', async () => {
    await q(`insert into tef_config (tenant_id, unidade_id, ativo, provedor) values ($1, null, false, 'sitef')`, [T]);
    // O corpo que a tela mandava com a leitura falhando: desde a rodada 13 é 400 (o provedor é da distribuição) e nada muda.
    const erro: any = await ctrl.setConfig(gerente, { ativo: true, provedor: 'mock' }).catch((e: any) => e);
    expect(erro?.getResponse?.()).toMatchObject({ code: 'TEF_CONFIG_DA_DISTRIBUICAO' });
    expect((await q(`select ativo, provedor from tef_config where tenant_id = $1`, [T]))[0]).toEqual({ ativo: false, provedor: 'sitef' });
    await ctrl.setConfig(gerente, { ativo: true }); // o corpo que o painel manda
    expect((await q(`select ativo, provedor from tef_config where tenant_id = $1`, [T]))[0]).toEqual({ ativo: true, provedor: 'sitef' });
    await ctrl.setConfig(gerente, { ativo: 'false' });
    expect((await q(`select ativo from tef_config where tenant_id = $1`, [T]))[0].ativo).toBe(false);
    // (o TEF volta a ligado: a cobrança nova só nasce com a maquininha ligada — FIN-R5-03, rodada 6)
    await q(`update tef_config set ativo = true where tenant_id = $1`, [T]);
  });

  it('FIN-R2-27: dois ciclos do agente pedem as pendentes juntos — a cobrança sai UMA vez, já reservada', async () => {
    const id = await nova();
    const [a, b] = await Promise.all([ctrl.pendentes(ctx), ctrl.pendentes(ctx)]);
    const vezes = [...(a as any[]), ...(b as any[])].filter((p) => p.id === id).length;
    expect(vezes).toBe(1);
    expect((await situacao(id)).status).toBe('processando');
    // O resultado da maquininha vale para a reservada.
    await ctrl.resultado(ctx, id, { status: 'aprovado', nsu: '901' });
    expect(await situacao(id)).toEqual({ status: 'aprovado', nsu: '901' });
  });

  it('FIN-R2-26: a MESMA resposta repetida (a primeira se perdeu na rede) é aceita; outra resposta continua recusada', async () => {
    const id = await nova();
    await svc.resultado(T, id, { status: 'aprovado', nsu: '902' });
    await expect((svc as any).resultado(T, id, { status: 'aprovado', nsu: '902' })).resolves.toMatchObject({ status: 'aprovado', nsu: '902' });
    await expect(svc.resultado(T, id, { status: 'negado', nsu: '902' })).rejects.toThrow('não está pendente');
    expect(await situacao(id)).toEqual({ status: 'aprovado', nsu: '902' });
  });

  it('FIN-R2-25: o PDV que desiste da espera NÃO cancela a cobrança já aprovada — recebe a situação de verdade', async () => {
    const id = await nova();
    await svc.resultado(T, id, { status: 'aprovado', nsu: '903' });
    const r: any = await ctrl.cancelar(caixa, id, { soPendente: true });
    expect(r).toMatchObject({ cancelado: false, status: 'aprovado', nsu: '903' });
    expect(await situacao(id)).toEqual({ status: 'aprovado', nsu: '903' });
  });

  it('FIN-R2-25: a cobrança que a maquininha já pegou (processando) também não é cancelada pela espera do PDV', async () => {
    const id = await nova('processando');
    expect(await ctrl.cancelar(caixa, id, { soPendente: true })).toMatchObject({ cancelado: false, status: 'processando' });
  });

  it('FIN-R2-25 (controle): a que a maquininha ainda não pegou é cancelada pela espera do PDV', async () => {
    const id = await nova();
    expect(await ctrl.cancelar(caixa, id, { soPendente: true })).toMatchObject({ cancelado: true, status: 'cancelado' });
  });

  it('FIN-R3-01: a criação repetida com a MESMA chave (a 1ª resposta se perdeu) devolve a mesma cobrança — uma só vai ao pinpad', async () => {
    const chave = `${randomUUID()}:p0:a1b2c3d4`;
    const corpo = { valor: 45.9, forma: 'debito', chave };
    const a: any = await ctrl.criar(caixa, null, corpo);
    const b: any = await ctrl.criar(caixa, null, corpo); // a resposta da primeira não chegou ao PDV
    expect(b.id).toBe(a.id);
    // Duas repetições juntas também não criam a segunda.
    const chave2 = `${randomUUID()}:p1:e5f6a7b8`;
    const [c, d]: any[] = await Promise.all([ctrl.criar(caixa, null, { ...corpo, chave: chave2 }), ctrl.criar(caixa, null, { ...corpo, chave: chave2 })]);
    expect(c.id).toBe(d.id);
    const n = await q(`select count(*)::int as n from pagamento_tef where tenant_id = $1 and id = any($2::uuid[])`, [T, [a.id, c.id]]);
    expect(n[0].n).toBe(2);
    // O agente recebe cada uma UMA vez.
    const pend: any[] = await ctrl.pendentes(ctx);
    expect(pend.filter((p) => p.id === a.id || p.id === c.id).length).toBe(2);
    // A repetição depois de aprovar devolve a aprovada (o PDV reusa, não cobra de novo).
    await ctrl.resultado(ctx, a.id, { status: 'aprovado', nsu: '905' });
    expect(await ctrl.criar(caixa, null, corpo)).toMatchObject({ id: a.id, status: 'aprovado', nsu: '905' });
  });

  it('FIN-R3-01: a mesma chave com outro valor é recusada (409) com a cobrança que existe; o PDV confere pela chave sem criar', async () => {
    const chave = `${randomUUID()}:p0:c0ffee00`;
    const a: any = await ctrl.criar(caixa, null, { valor: 45.9, forma: 'debito', chave });
    const erro: any = await ctrl.criar(caixa, null, { valor: 50, forma: 'debito', chave }).catch((e: any) => e);
    expect(erro?.getStatus?.()).toBe(409);
    expect(erro.getResponse()).toMatchObject({ code: 'TEF_CHAVE_DIVERGENTE', details: { cobranca: { id: a.id, valor: 45.9 } } });
    expect(await ctrl.porChave(caixa, chave)).toMatchObject({ cobranca: { id: a.id, status: 'pendente' } });
    const outra = `${randomUUID()}:p0:deadbeef`;
    expect(await ctrl.porChave(caixa, outra)).toEqual({ cobranca: null }); // a criação não chegou: nada criado
    expect((await q(`select count(*)::int as n from pagamento_tef where tenant_id = $1 and valor = 50`, [T]))[0].n).toBe(0);
  });

  it('FIN-R3-02: a repetição da leitura com o MESMO lote devolve a cobrança já reservada (a resposta da 1ª se perdeu)', async () => {
    const id = await nova();
    const lote = `lote-${randomUUID()}`;
    const a: any[] = await ctrl.pendentes(ctx, lote);
    expect(a.some((p) => p.id === id)).toBe(true);
    const b: any[] = await ctrl.pendentes(ctx, lote); // a resposta da primeira não chegou ao agente
    expect(b.filter((p) => p.id === id).length).toBe(1);
    // Outro lote não leva a cobrança deste (ela está reservada e ainda dentro do prazo).
    expect((await ctrl.pendentes(ctx, `lote-${randomUUID()}`)).some((p: any) => p.id === id)).toBe(false);
    // A confirmação vale só para o lote dono da reserva.
    expect(await ctrl.recebido(ctx, `lote-${randomUUID()}`, { ids: [id] })).toEqual({ confirmadas: [] });
    expect(await ctrl.recebido(ctx, lote, { ids: [id] })).toEqual({ confirmadas: [id] });
    await ctrl.resultado(ctx, id, { status: 'aprovado', nsu: '906' });
  });

  it('FIN-R3-02 (rodada 6): 120 cobranças e as 5 primeiras respostas de reserva perdidas — o lote não cresce e todas são entregues', async () => {
    const T2 = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste lote de 120')`, [T2]);
    try {
      await q(
        `insert into pagamento_tef (tenant_id, valor, forma, status, criado_em, chave_venda, parcela)
         select $1, 10, 'debito', 'pendente', now() - (n || ' seconds')::interval, gen_random_uuid()::text, 0 from generate_series(1, 120) n`,
        [T2],
      );
      const ctx2 = { tenantId: T2, unidadeId: null, equipamentoId: randomUUID(), token: 'x' } as any;
      const lote = `lote-${randomUUID()}`;
      for (let i = 0; i < 5; i++) await ctrl.pendentes(ctx2, lote); // as respostas que se perderam
      const sexta: any[] = await ctrl.pendentes(ctx2, lote);
      expect(sexta.length).toBe(20); // o lote ORIGINAL, do mesmo tamanho
      expect(Number((await q(`select count(*)::int as n from pagamento_tef where tenant_id = $1 and reserva_lote = $2`, [T2, lote]))[0].n)).toBe(20);
      expect((await ctrl.recebido(ctx2, lote, { ids: sexta.map((p) => p.id) })).confirmadas.length).toBe(20);
      // Lote a lote até esgotar: todas recebem resultado e nenhuma fica "processando" esperando vencer.
      let ps = sexta;
      let feitas = 0;
      for (let volta = 0; volta < 10 && ps.length; volta++) {
        for (const p of ps) {
          await svc.resultado(T2, p.id, { status: 'aprovado', nsu: `9${volta}${feitas}` });
          feitas++;
        }
        const novo = `lote-${randomUUID()}`;
        ps = await ctrl.pendentes(ctx2, novo);
        if (ps.length) await ctrl.recebido(ctx2, novo, { ids: ps.map((p: any) => p.id) });
      }
      expect(feitas).toBe(120);
      expect(Number((await q(`select count(*)::int as n from pagamento_tef where tenant_id = $1 and status <> 'aprovado'`, [T2]))[0].n)).toBe(0);
    } finally {
      await q(`delete from pagamento_tef where tenant_id = $1`, [T2]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [T2]).catch(() => undefined);
    }
  });

  // RODADA 7 — FIN-R3-02 (reteste): as duas PRIMEIRAS leituras do mesmo lote juntas (a do agente e a repetição dela) viam o lote
  // vazio e cada uma reservava 20 — o `skip locked` dava conjuntos diferentes e a repetição devolvia 40. A barreira fica DEPOIS da
  // leitura vazia: a gravação da reserva (`update "pagamento_tef"`, venha do pool ou da conexão de uma transação) espera até as duas
  // chegarem a ela — ou até a segunda ficar PRESA no banco atrás da conexão da primeira (V72: pela `pg_blocking_pids` dela).
  it('FIN-R3-02 (rodada 7): as duas PRIMEIRAS leituras do mesmo lote ao mesmo tempo — o MESMO conjunto de 20; o próximo lote leva o resto', async () => {
    const T3 = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste lote simultaneo')`, [T3]);
    const ctx3 = { tenantId: T3, unidadeId: null, equipamentoId: randomUUID(), token: 'x' } as any;
    const original = (Client.prototype as any).query;
    try {
      await q(
        `insert into pagamento_tef (tenant_id, valor, forma, status, criado_em, chave_venda, parcela)
         select $1, 10, 'debito', 'pendente', now() - (n || ' seconds')::interval, gen_random_uuid()::text, 0 from generate_series(1, 30) n`,
        [T3],
      );
      const lote = `lote-${randomUUID()}`;
      const naBarreira: number[] = []; // o pid da conexão de cada gravação de reserva que chegou
      let soltar!: () => void;
      const solta = new Promise<void>((r) => (soltar = r));
      (Client.prototype as any).query = function (this: any, ...args: any[]) {
        const texto = typeof args[0] === 'string' ? args[0] : String(args[0]?.text ?? '');
        if (!/^\s*update\s+"pagamento_tef"/i.test(texto)) return original.apply(this, args);
        naBarreira.push(this.processID);
        const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
        const p = solta.then(() => original.apply(this, args));
        if (!cb) return p;
        p.then((r: any) => cb(null, r), (e: any) => cb(e));
        return undefined;
      };
      let respostas: Promise<any[]>[] = [];
      let atras = 0;
      try {
        respostas = [ctrl.pendentes(ctx3, lote), ctrl.pendentes(ctx3, lote)];
        respostas.forEach((r) => r.catch(() => undefined));
        for (let i = 0; i < 400 && naBarreira.length < 2 && atras < 1; i++) {
          await new Promise((r) => setTimeout(r, 25));
          if (naBarreira.length === 1)
            atras = (await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [naBarreira[0]]))[0].n;
        }
        // Ou as duas leram o lote vazio e chegaram à gravação (o defeito), ou a segunda ficou presa atrás da primeira (a correção).
        expect(naBarreira.length === 2 || atras >= 1).toBe(true);
      } finally {
        soltar();
        (Client.prototype as any).query = original;
      }
      const [a, b] = await Promise.all(respostas);
      const ids = (l: any[]) => l.map((p) => p.id).sort();
      expect(a.length).toBe(20);
      expect(ids(b)).toEqual(ids(a)); // o MESMO conjunto nas duas
      expect(Number((await q(`select count(*)::int as n from pagamento_tef where tenant_id = $1 and reserva_lote = $2`, [T3, lote]))[0].n)).toBe(20);
      expect(ids(await ctrl.pendentes(ctx3, lote))).toEqual(ids(a)); // a repetição seguinte também
      const resto: any[] = await ctrl.pendentes(ctx3, `lote-${randomUUID()}`);
      expect(resto.length).toBe(10);
      expect(resto.some((p) => a.some((x: any) => x.id === p.id))).toBe(false);
    } finally {
      (Client.prototype as any).query = original;
      await q(`delete from pagamento_tef where tenant_id = $1`, [T3]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [T3]).catch(() => undefined);
    }
  });

  it('FIN-R3-02: a reserva que ninguém confirmou em 2 min volta para a fila; a confirmada não', async () => {
    const solta = await nova();
    const confirmada = await nova();
    const loteA = `lote-${randomUUID()}`;
    await ctrl.pendentes(ctx, loteA);
    await ctrl.recebido(ctx, loteA, { ids: [confirmada] });
    await q(`update pagamento_tef set reservado_em = now() - interval '3 minutes' where id = any($1::uuid[])`, [[solta, confirmada]]);
    const loteB = `lote-${randomUUID()}`;
    const b: any[] = await ctrl.pendentes(ctx, loteB); // o agente perdeu a resposta E o disco: veio com outro lote
    expect(b.some((p) => p.id === solta)).toBe(true);
    expect(b.some((p) => p.id === confirmada)).toBe(false); // essa já pode estar no pinpad: não volta
    expect((await q(`select reserva_lote from pagamento_tef where id = $1`, [solta]))[0].reserva_lote).toBe(loteB);
    expect((await q(`select status, reserva_lote from pagamento_tef where id = $1`, [confirmada]))[0]).toEqual({ status: 'processando', reserva_lote: loteA });
  });

  it('cancelar à mão uma cobrança já aprovada: o caixa não pode; o gestor pode (depois de conferir na maquininha)', async () => {
    const id = await nova();
    await svc.resultado(T, id, { status: 'aprovado', nsu: '904' });
    await expect(ctrl.cancelar(caixa, id, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect((await situacao(id)).status).toBe('aprovado');
    await expect(ctrl.cancelar(gerente, id, {})).resolves.toMatchObject({ status: 'cancelado' });
  });
});

// O agente da loja (scripts/tef-worker.mjs é ESM — roda num node à parte, com a API e o pinpad de mentira).
describe('o agente TEF da loja (FIN-R2-26 e FIN-R2-27)', () => {
  const rodar = (roteiro: string) => {
    const mod = join(__dirname, '..', '..', '..', 'scripts', 'tef-worker.mjs').replace(/\\/g, '/');
    const code = `import { criarAgenteTef, ErroDaApi } from 'file:///${mod.replace(/^\//, '')}';
      const chamadas = []; const cobradas = []; const guardados = {}; const conflitos = {};
      const resultados = {
        lista: () => Object.entries(guardados).map(([id, r]) => ({ id, r })),
        tem: (id) => id in guardados, guardar: (id, r) => { guardados[id] = r; }, tirar: (id) => { delete guardados[id]; },
        conflito: (id, r, motivo) => { conflitos[id] = { ...r, motivo }; delete guardados[id]; }, emConflito: (id) => id in conflitos,
      };
      let falharEntrega = 0; let statusDaEntrega = 0; let pendentes = [{ id: 'p1', forma: 'debito', valor: '45.90' }];
      const api = async (caminho, op = {}) => {
        chamadas.push((op.method ?? 'GET') + ' ' + caminho + (op.body ? ' ' + op.body.status + ' ' + (op.body.nsu ?? '') : ''));
        if (caminho === '/tef/pendentes') return pendentes;
        if (falharEntrega > 0) { falharEntrega--; if (statusDaEntrega) throw new ErroDaApi(caminho, statusDaEntrega); throw new TypeError('fetch failed'); }
        return {};
      };
      const cobrar = async (pag) => { cobradas.push(pag.id); await new Promise((r) => setTimeout(r, 30)); return { status: 'aprovado', nsu: '777' }; };
      const silencio = { log() {}, error() {} };
      const agente = criarAgenteTef({ api, cobrar, resultados, log: silencio });
      ${roteiro}
      process.stdout.write(JSON.stringify({ chamadas, cobradas, guardados, conflitos }));`;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code]).toString()) as {
      chamadas: string[];
      cobradas: string[];
      guardados: Record<string, any>;
      conflitos: Record<string, any>;
    };
  };

  // FIN-R3-02: o agente com o estado inteiro (lote e "em cobrança") contra uma API simulada que reserva POR LOTE, como a nova.
  const rodarComLote = (roteiro: string, inicial: Record<string, any> = {}) => {
    const mod = join(__dirname, '..', '..', '..', 'scripts', 'tef-worker.mjs').replace(/\\/g, '/');
    const code = `import { criarAgenteTef, ErroDaApi } from 'file:///${mod.replace(/^\//, '')}';
      const chamadas = []; const cobradas = []; const estado = Object.assign({ guardados: {}, conflitos: {}, emCobranca: {}, lote: null }, ${JSON.stringify(inicial)});
      const resultados = {
        lista: () => Object.entries(estado.guardados).map(([id, r]) => ({ id, r })),
        tem: (id) => id in estado.guardados,
        guardar: (id, r) => { estado.guardados[id] = r; delete estado.emCobranca[id]; },
        tirar: (id) => { delete estado.guardados[id]; },
        conflito: (id, r, motivo) => { estado.conflitos[id] = { ...r, motivo }; delete estado.guardados[id]; delete estado.emCobranca[id]; },
        emConflito: (id) => id in estado.conflitos,
        lote: () => estado.lote, novoLote: (l) => (estado.lote = l), fecharLote: () => { estado.lote = null; },
        marcarEmCobranca: (id) => { estado.emCobranca[id] = 1; }, emCobranca: (id) => id in estado.emCobranca,
      };
      // A API: a fila e as reservas por lote (a reserva sem lote — a do agente antigo — não volta numa repetição).
      const fila = [{ id: 'p1', forma: 'debito', valor: '45.90' }]; const reservas = Object.assign({}, ${JSON.stringify(inicial.reservas ?? {})});
      let perderReserva = 0; let confirmacao = 'ok'; let lotesNoGet = [];
      const api = async (caminho, op = {}) => {
        chamadas.push((op.method ?? 'GET') + ' ' + caminho);
        const u = new URL('http://x' + caminho);
        if (u.pathname === '/tef/pendentes') {
          const lote = u.searchParams.get('lote'); lotesNoGet.push(lote);
          const ja = Object.entries(reservas).filter(([, l]) => lote && l === lote).map(([id]) => ({ id, forma: 'debito', valor: '45.90' }));
          const novas = fila.splice(0); for (const p of novas) reservas[p.id] = lote ?? '(sem lote)';
          if (perderReserva > 0) { perderReserva--; throw new TypeError('fetch failed'); }
          return [...ja, ...novas];
        }
        if (u.pathname.endsWith('/recebido')) {
          if (confirmacao === '404') throw new ErroDaApi(caminho, 404);
          const lote = decodeURIComponent(u.pathname.split('/')[3]);
          const doLote = op.body.ids.filter((id) => reservas[id] === lote);
          return { confirmadas: confirmacao === 'nenhuma' ? [] : confirmacao === 'primeira' ? doLote.slice(0, 1) : doLote };
        }
        if (u.pathname.endsWith('/resultado')) { delete reservas[u.pathname.split('/')[2]]; return {}; }
        return {};
      };
      const cobrar = async (pag) => { cobradas.push(pag.id); return { status: 'aprovado', nsu: '888' }; };
      let n = 0;
      const agente = criarAgenteTef({ api, cobrar, resultados, log: { log() {}, error() {} }, gerarLote: () => 'lote-' + String(++n).padStart(8, '0') });
      ${roteiro}
      process.stdout.write(JSON.stringify({ chamadas, cobradas, estado, lotesNoGet, reservas }));`;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code]).toString());
  };

  it('FIN-R3-02: a resposta da RESERVA se perde — o ciclo seguinte pede o MESMO lote, recebe a cobrança e ela vai UMA vez', () => {
    const r = rodarComLote(`perderReserva = 1; await agente.tick(); await agente.tick(); await agente.tick();`);
    expect(r.lotesNoGet.slice(0, 2)).toEqual(['lote-00000001', 'lote-00000001']); // o mesmo lote na repetição
    expect(r.cobradas).toEqual(['p1']);
    expect(r.chamadas.filter((c: string) => c.endsWith('/resultado'))).toEqual(['POST /tef/p1/resultado']);
    expect(r.reservas).toEqual({}); // nada ficou preso em "processando"
    expect(r.estado.lote).toBe('lote-00000002'); // o lote resolvido fechou; o seguinte é outro
  });

  it('FIN-R3-02: o agente caiu NO MEIO da cobrança — na volta ela NÃO vai de novo ao pinpad, fica para conciliar', () => {
    const r = rodarComLote(`await agente.tick();`, { lote: 'lote-00000009', emCobranca: { p9: 1 }, reservas: { p9: 'lote-00000009' } });
    expect(r.cobradas).toEqual(['p1']); // a nova da fila vai; a interrompida não
    expect(r.estado.conflitos.p9).toMatchObject({ status: 'desconhecido', motivo: expect.stringContaining('meio da cobrança') });
  });

  it('FIN-R3-02 (rodada 6): a cobrança que a API ainda não confirmou mantém o lote ABERTO — a próxima volta, com o mesmo lote, a cobra', () => {
    const r = rodarComLote(
      `fila.push({ id: 'p2', forma: 'debito', valor: '45.90' }); confirmacao = 'primeira'; await agente.tick(); confirmacao = 'ok'; await agente.tick();`,
    );
    expect(r.cobradas).toEqual(['p1', 'p2']);
    expect(r.lotesNoGet[1]).toBe(r.lotesNoGet[0]); // o lote não fechou com a p2 ainda reservada para ele
    expect(r.reservas).toEqual({});
  });

  it('FIN-R3-02: só vai ao pinpad o que a API confirmou para o lote; a API antiga (404 na confirmação) segue como antes', () => {
    expect(rodarComLote(`confirmacao = 'nenhuma'; await agente.tick();`).cobradas).toEqual([]);
    expect(rodarComLote(`confirmacao = '404'; await agente.tick();`).cobradas).toEqual(['p1']);
  });

  it('FIN-R2-26 (rodada 3): a API recusa o TOKEN (401) na entrega — o comprovante da aprovação fica e vai de novo', () => {
    const r = rodar(`falharEntrega = 1; statusDaEntrega = 401; await agente.tick(); pendentes = []; await agente.tick();`);
    expect(r.cobradas).toEqual(['p1']);
    expect(r.chamadas.filter((c) => c.startsWith('POST'))).toEqual(['POST /tef/p1/resultado aprovado 777', 'POST /tef/p1/resultado aprovado 777']);
    expect(r.guardados).toEqual({});
    expect(r.conflitos).toEqual({});
  });

  it('FIN-R2-26 (rodada 3): a recusa definitiva (400) guarda o comprovante para conciliar — nunca descarta, nunca cobra de novo', () => {
    const r = rodar(`falharEntrega = 5; statusDaEntrega = 400; await agente.tick(); await agente.tick();`);
    expect(r.cobradas).toEqual(['p1']); // listada de novo pela API antiga: não vai outra vez à maquininha
    expect(r.conflitos).toEqual({ p1: { status: 'aprovado', nsu: '777', motivo: expect.stringContaining('400') } });
    expect(r.guardados).toEqual({});
  });

  it('o "aprovado" que não chegou à API NÃO vira "negado": fica guardado e vai de novo, com o mesmo NSU', () => {
    // A API reservou a cobrança (ela não volta na lista); a entrega do resultado cai uma vez na rede.
    const r = rodar(`falharEntrega = 1; await agente.tick(); pendentes = []; await agente.tick();`);
    expect(r.cobradas).toEqual(['p1']); // a maquininha foi chamada uma vez só
    expect(r.chamadas.filter((c) => c.startsWith('POST'))).toEqual(['POST /tef/p1/resultado aprovado 777', 'POST /tef/p1/resultado aprovado 777']);
    expect(r.chamadas.some((c) => c.includes('negado'))).toBe(false);
    expect(r.guardados).toEqual({});
  });

  it('com a API antiga (sem reserva) listando a mesma pendente e a entrega caindo de novo, a maquininha não é chamada outra vez', () => {
    const r = rodar(`falharEntrega = 2; await agente.tick(); await agente.tick();`);
    expect(r.cobradas).toEqual(['p1']);
    expect(r.guardados).toEqual({ p1: { status: 'aprovado', nsu: '777' } }); // segue guardado para a próxima volta
  });

  it('FIN-R2-26 (rodada 3): o arquivo do agente lê o formato antigo e guarda os conflitos de uma volta para a outra', () => {
    const pasta = mkdtempSync(join(tmpdir(), 'tef-agente-'));
    try {
      const arq = join(pasta, 'resultados.json');
      writeFileSync(arq, JSON.stringify({ p9: { status: 'aprovado', nsu: '555' } })); // o arquivo da versão anterior
      const mod = join(__dirname, '..', '..', '..', 'scripts', 'tef-worker.mjs').replace(/\\/g, '/');
      const code = `import { resultadosEmArquivo } from 'file:///${mod.replace(/^\//, '')}';
        const arq = process.argv[1];
        const a = resultadosEmArquivo(arq);
        const antes = a.lista();
        a.conflito('p9', { status: 'aprovado', nsu: '555' }, '400 não está pendente');
        const b = resultadosEmArquivo(arq); // o agente reiniciou
        process.stdout.write(JSON.stringify({ antes, depois: b.lista(), emConflito: b.emConflito('p9'), conflitos: b.conflitos() }));`;
      const r = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code, arq]).toString());
      expect(r.antes).toEqual([{ id: 'p9', r: { status: 'aprovado', nsu: '555' } }]);
      expect(r.depois).toEqual([]);
      expect(r.emConflito).toBe(true);
      expect(r.conflitos).toEqual([{ id: 'p9', r: expect.objectContaining({ nsu: '555', motivo: '400 não está pendente' }) }]);
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
  });

  it('dois ciclos ao mesmo tempo: a cobrança vai UMA vez à maquininha', () => {
    const r = rodar(`await Promise.all([agente.tick(), agente.tick()]);`);
    expect(r.cobradas).toEqual(['p1']);
  });
});
