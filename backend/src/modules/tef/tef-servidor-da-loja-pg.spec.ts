import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { uuidDeChave } from '../../common/id-deterministico';
import { TefService } from './tef.service';
import { TefController } from './tef.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// M-L1 — AUDITORIA DO EDGE (PDF "Regem_Edge_R1_345cb252", frente M, 08/12/2026 — V53, V86, V130, V169). Numa loja COM o servidor ligado,
// a tela Financeiro › TEF / maquininha aberta pela NUVEM oferecia "Marcar cancelada" e a nuvem gravava na CÓPIA que subiu do servidor da
// loja (`pagamento_tef` só sobe): a loja nunca ficava sabendo e a mudança seguinte dela passava por cima (a mais nova vence — C-L2). O
// agente apontado para a nuvem por engano reservava a cópia e mandava o resultado para ela. Agora, na nuvem, toda escrita do TEF da loja
// com o servidor ligado é 409 `TEF_PELO_SERVIDOR_DA_LOJA` ANTES de gravar; as leituras e a configuração seguem; a loja sem servidor e o
// próprio servidor da loja seguem como antes. Postgres real "como nuvem" (V44: o banco do CI é de loja — `edge_heartbeat` nasce aqui).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('tef-servidor-da-loja-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const CODIGO = 'TEF_PELO_SERVIDOR_DA_LOJA';
const FRASE = 'Esta loja tem servidor local: o TEF é feito pelo servidor da loja (abra o Regem pela rede da loja).';
const RECUSADO = { status: 409, code: CODIGO, message: FRASE };

descrever('M-L1 — a nuvem não escreve no TEF da loja com o servidor ligado (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const svc = new TefService(db, { registrar: async () => undefined } as any);
  const ctrl = new TefController(svc) as any; // `as any`: a spec também roda contra o código antigo (a prova de que falhava)
  const caixa = { tenantId: T, colaboradorId: randomUUID(), categoria: 'execucao' } as any;
  const gerente = { tenantId: T, colaboradorId: randomUUID(), categoria: 'gerente' } as any;
  const SERVIDOR_A = randomUUID(); // o servidor da loja A: batida de agora
  const SERVIDOR_B = randomUUID(); // o servidor da loja B: a última batida foi há 10 min (desligado)
  const modoAntes = process.env.EDGE_MODE;
  const comoNuvem = () => delete process.env.EDGE_MODE;
  let lojaA: string;
  let lojaB: string;
  let caixaA: string; // o terminal de PDV da loja A
  let caixaB: string;
  let agenteA: any; // o agente TEF da loja A (token do servidor da loja)
  let agenteB: any;
  const chave = (venda: string = randomUUID()) => `${venda}:p0:${randomUUID().slice(0, 8)}`;
  /** A cobrança direto no banco — como a cópia que SUBIU do servidor da loja. */
  const linha = async (o: { loja: string | null; status?: string; semVenda?: boolean; id?: string; lote?: string; venda?: string }) =>
    (await q(
      `insert into pagamento_tef (id, tenant_id, unidade_id, valor, forma, status, provedor, chave_venda, parcela, reserva_lote, reservado_em)
       values (coalesce($1::uuid, gen_random_uuid()), $2, $3, 45.90, 'debito', $4, 'mock', $5, $6, $7, $8) returning id`,
      [
        o.id ?? null,
        T,
        o.loja,
        o.status ?? 'pendente',
        o.semVenda ? null : o.venda ?? randomUUID(),
        o.semVenda ? null : 0,
        o.lote ?? null,
        o.lote ? new Date() : null,
      ],
    ))[0].id as string;
  /** Todas as cobranças da empresa como estão no banco — a linha inteira, com o `atualizado_em` que o gatilho carimba a cada gravação. */
  const foto = () => q(`select to_jsonb(p) as linha from pagamento_tef p where tenant_id = $1 order by id`, [T]);
  /** A resposta de uma chamada: a situação HTTP, o código e a frase (ou "passou"). */
  const recusa = async (chamar: () => any) => {
    const e: any = await Promise.resolve()
      .then(chamar)
      .then(
        () => null,
        (x: any) => x,
      );
    if (!e) return { status: 'passou' };
    const r = e.getResponse?.();
    return {
      status: e.getStatus?.() ?? `sem status: ${e?.message ?? e}`,
      code: typeof r === 'object' ? r?.code : undefined,
      message: typeof r === 'object' ? r?.message : r,
    };
  };
  /** Larga as cobranças do teste direto no banco (a rota recusaria): não param os outros testes da loja. */
  const largar = (ids: string[]) => q(`update pagamento_tef set status = 'cancelado' where id = any($1::uuid[])`, [ids]);
  const comanda = async (loja: string, venda: string) =>
    (await q(`insert into comanda (tenant_id, unidade_id, idempotency_key) values ($1, $2, $3) returning id`, [T, loja, venda]))[0].id as string;

  beforeAll(async () => {
    comoNuvem(); // a nuvem: é lá que a recusa vale (o jest roda sem EDGE_MODE, como o CI — V44)
    const criar = (s: string) =>
      pool.query(s).catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
    // `edge_status` é do servidor e da nuvem (mig 264); `edge_heartbeat` é só da nuvem — o banco do CI é de loja (V44).
    await criar(`create table if not exists edge_status (equipamento_id uuid primary key, tenant_id uuid not null, unidade_id uuid,
                 versao text, estado text, ultimo_sync timestamptz, disco_livre_mb integer, clientes integer, fingerprint text,
                 saude jsonb, erro text, recebido_em timestamptz not null default now())`);
    await criar(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
                 ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
                 disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
                 recebido_em timestamptz not null default now())`);
    await q(`insert into empresa (id, nome) values ($1, 'teste M-L1 TEF com servidor da loja')`, [T]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A (com servidor)') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B (sem servidor ligado)') returning id`, [T]);
    const terminal = async (loja: string, nome: string) =>
      (await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1, $2, 'pdv', $3, $4, true) returning id`, [
        T,
        loja,
        nome,
        randomUUID(),
      ]))[0].id as string;
    caixaA = await terminal(lojaA, 'Caixa A');
    caixaB = await terminal(lojaB, 'Caixa B');
    agenteA = { tenantId: T, unidadeId: lojaA, equipamentoId: SERVIDOR_A, token: 'x' };
    agenteB = { tenantId: T, unidadeId: lojaB, equipamentoId: SERVIDOR_B, token: 'x' };
    await q(`insert into tef_config (tenant_id, unidade_id, ativo, provedor) values ($1, null, true, 'mock')`, [T]);
    // A batida: o servidor da loja A ligado agora; o da B parou há 10 min (fora da janela de 3 min do `edgeAtivo`).
    await q(
      `insert into edge_status (equipamento_id, tenant_id, unidade_id, versao, estado, recebido_em)
       values ($1, $3, $4, '1.30.18', 'ok', now()), ($2, $3, $5, '1.30.18', 'ok', now() - interval '10 minutes')`,
      [SERVIDOR_A, SERVIDOR_B, T, lojaA, lojaB],
    );
  });
  afterAll(async () => {
    if (modoAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = modoAntes;
    for (const t of ['pagamento_tef', 'comanda', 'tef_config', 'equipamento', 'edge_status', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('o cenário do auditor: na nuvem, com o servidor da loja A ligado, "Marcar cancelada" é 409 com a frase e a cópia fica como estava', async () => {
    const semVenda = await linha({ loja: lojaA, semVenda: true }); // a do cartão "sem venda ligada" da tela, com o botão
    const moderna = await linha({ loja: lojaA });
    try {
      const antes = await foto();
      const r: any[] = [];
      for (const id of [semVenda, moderna]) r.push(await recusa(() => ctrl.cancelar(gerente, id, {})));
      expect(r).toEqual([RECUSADO, RECUSADO]);
      expect(await foto()).toEqual(antes); // nada gravado: a situação, o `cancelado_em` e o `atualizado_em` como estavam
      // A tela segue lendo: a lista traz as duas e a consulta por id também.
      const lista: any[] = await ctrl.listar(gerente);
      expect(lista.map((p) => p.id)).toEqual(expect.arrayContaining([semVenda, moderna]));
      await expect(ctrl.get(gerente, moderna)).resolves.toMatchObject({ id: moderna, status: 'pendente' });
    } finally {
      await largar([semVenda, moderna]);
    }
  });

  it('cada rota de ESCRITA do TEF da loja com o servidor ligado é 409 e NADA grava (a linha inteira igual); as leituras e a configuração seguem', async () => {
    const vendaRepetida = randomUUID();
    const chaveExistente = chave(vendaRepetida);
    const repetida = await linha({ loja: lojaA, id: uuidDeChave('pagamento-tef', T, chaveExistente), venda: vendaRepetida });
    const pendente = await linha({ loja: lojaA });
    const lote = `lote-${randomUUID()}`;
    const reservada = await linha({ loja: lojaA, status: 'processando', lote });
    const vendaAprovada = randomUUID();
    const aprovada = await linha({ loja: lojaA, status: 'aprovado', venda: vendaAprovada });
    const comandaDaVenda = await comanda(lojaA, vendaAprovada);
    const semLoja = await linha({ loja: null }); // sem loja: vale a empresa inteira (V4) — e a empresa tem o servidor da A ligado
    try {
      const antes = await foto();
      const casos: [string, () => any][] = [
        ['criar: o PDV do caixa da loja A pela nuvem', () => ctrl.criar(caixa, caixaA, { valor: 45.9, forma: 'debito', chave: chave() })],
        ['criar: a repetição de uma chave que já existe', () => ctrl.criar(caixa, caixaA, { valor: 45.9, forma: 'debito', chave: chaveExistente })],
        ['vincular', () => ctrl.vincular(caixa, aprovada, { comandaId: comandaDaVenda })],
        ['cancelar: o tempo esgotado do PDV', () => ctrl.cancelar(caixa, pendente, { soPendente: true })],
        ['cancelar: o operador', () => ctrl.cancelar(caixa, pendente, {})],
        ['cancelar: o gestor (Marcar cancelada) na reservada', () => ctrl.cancelar(gerente, reservada, {})],
        ['cancelar: a cobrança sem loja (a empresa inteira)', () => ctrl.cancelar(gerente, semLoja, {})],
        ['simular', () => ctrl.simular(gerente, pendente, { status: 'aprovado' })],
        ['agente: pendentes sem lote (o agente antigo)', () => ctrl.pendentes(agenteA)],
        ['agente: pendentes com um lote novo', () => ctrl.pendentes(agenteA, `lote-${randomUUID()}`)],
        ['agente: a repetição do lote', () => ctrl.pendentes(agenteA, lote)],
        ['agente: recebido', () => ctrl.recebido(agenteA, lote, { ids: [reservada] })],
        ['agente: resultado', () => ctrl.resultado(agenteA, reservada, { status: 'aprovado', nsu: '170801' })],
        ['agente da loja B: resultado de uma cobrança da A (vale a loja da LINHA)', () => ctrl.resultado(agenteB, reservada, { status: 'negado' })],
      ];
      const r: [string, any][] = [];
      for (const [nome, chamar] of casos) r.push([nome, await recusa(chamar)]);
      expect(r).toEqual(casos.map(([nome]) => [nome, RECUSADO]));
      expect(await foto()).toEqual(antes); // nenhuma linha nova, nenhuma linha mudada
      // As leituras seguem: o PDV confere pela chave, o painel lista, a configuração se lê.
      await expect(ctrl.porChave(caixa, chaveExistente)).resolves.toMatchObject({ cobranca: { id: repetida } });
      expect(((await ctrl.listar(gerente)) as any[]).map((p) => p.id)).toEqual(expect.arrayContaining([pendente, reservada, aprovada, semLoja]));
      await expect(ctrl.configDoPdv(caixa, caixaA, null)).resolves.toMatchObject({ ativo: true, unidadeId: lojaA });
      await expect(ctrl.config(gerente)).resolves.toMatchObject({ ativo: true });
      // E a configuração a nuvem grava: `tef_config` DESCE ('ambos' no `sync-config.ts`) — o servidor da loja recebe.
      await expect(ctrl.setConfig(gerente, { ativo: true, unidadeId: lojaA })).resolves.toMatchObject({ ativo: true });
    } finally {
      await largar([repetida, pendente, reservada, aprovada, semLoja]);
    }
  });

  it('a loja SEM servidor ligado (a B: a última batida há 10 min) segue como antes — o PDV, o painel e o agente dela', async () => {
    const venda = randomUUID();
    const pag: any = await ctrl.criar(caixa, caixaB, { valor: 45.9, forma: 'debito', chave: chave(venda) });
    expect(pag).toMatchObject({ status: 'pendente', unidadeId: lojaB });
    const lote = `lote-${randomUUID()}`;
    expect(((await ctrl.pendentes(agenteB, lote)) as any[]).map((p) => p.id)).toEqual([pag.id]);
    expect(await ctrl.recebido(agenteB, lote, { ids: [pag.id] })).toEqual({ confirmadas: [pag.id] });
    await expect(ctrl.resultado(agenteB, pag.id, { status: 'aprovado', nsu: '170802' })).resolves.toMatchObject({ status: 'aprovado' });
    await expect(ctrl.vincular(caixa, pag.id, { comandaId: await comanda(lojaB, venda) })).resolves.toEqual({ ok: true });
    const simulada: any = await ctrl.criar(caixa, caixaB, { valor: 10, forma: 'credito', chave: chave() });
    await expect(ctrl.simular(gerente, simulada.id, { status: 'negado' })).resolves.toMatchObject({ status: 'negado' });
    const esgotada: any = await ctrl.criar(caixa, caixaB, { valor: 12, forma: 'pix', chave: chave() });
    await expect(ctrl.cancelar(caixa, esgotada.id, { soPendente: true })).resolves.toMatchObject({ cancelado: true });
    await expect(ctrl.cancelar(gerente, pag.id, {})).resolves.toMatchObject({ status: 'cancelado' });
  });

  it('no servidor da loja (EDGE_MODE=true) nada muda: com a batida da A, o PDV, o painel e o agente da A seguem', async () => {
    process.env.EDGE_MODE = 'true';
    try {
      const venda = randomUUID();
      const pag: any = await ctrl.criar(caixa, caixaA, { valor: 45.9, forma: 'debito', chave: chave(venda) });
      expect(pag).toMatchObject({ status: 'pendente', unidadeId: lojaA });
      const lote = `lote-${randomUUID()}`;
      expect(((await ctrl.pendentes(agenteA, lote)) as any[]).map((p) => p.id)).toEqual([pag.id]);
      expect(await ctrl.recebido(agenteA, lote, { ids: [pag.id] })).toEqual({ confirmadas: [pag.id] });
      await expect(ctrl.resultado(agenteA, pag.id, { status: 'aprovado', nsu: '170803' })).resolves.toMatchObject({ status: 'aprovado' });
      await expect(ctrl.vincular(caixa, pag.id, { comandaId: await comanda(lojaA, venda) })).resolves.toEqual({ ok: true });
      const simulada: any = await ctrl.criar(caixa, caixaA, { valor: 10, forma: 'credito', chave: chave() });
      await expect(ctrl.simular(gerente, simulada.id, { status: 'negado' })).resolves.toMatchObject({ status: 'negado' });
      const esgotada: any = await ctrl.criar(caixa, caixaA, { valor: 12, forma: 'pix', chave: chave() });
      await expect(ctrl.cancelar(caixa, esgotada.id, { soPendente: true })).resolves.toMatchObject({ cancelado: true });
      await expect(ctrl.cancelar(gerente, pag.id, {})).resolves.toMatchObject({ status: 'cancelado' });
    } finally {
      comoNuvem();
    }
  });
});
