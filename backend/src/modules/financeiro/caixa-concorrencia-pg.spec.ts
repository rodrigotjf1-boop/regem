import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool, type PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { DeliveryService } from '../delivery/delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CAIXA NÃO MUDA ENQUANTO FECHA — contra Postgres (TEST_PG_URL). Achados da revisão do PDV de 24/11/2026 (C-01 a C-06):
// o fechamento somava os lançamentos e gravava sem travar o caixa, então um lançamento que chegava no meio ficava fora do
// esperado ou entrava num caixa já fechado; dois fechamentos juntos gravavam duas vezes; dois "abrir" juntos abriam dois caixas
// no mesmo terminal; o fechamento do delivery (um caixa para a empresa) só olhava as entregas da loja selecionada; e a
// sangria acima do dinheiro esperado passava sem rastro. Os testes que seguram uma trava esperam pela sessão presa ATRÁS da
// conexão do teste (`pg_blocking_pids`, V72), nunca por tempo.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('caixa-concorrencia-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('o caixa não muda enquanto fecha (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 14 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const auditados: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditados.push(e) } as any;
  const producaoFalsa = { imprimirCupomCaixa: async () => ({ enfileirados: 0, aviso: null }) } as any;
  const financeiro = new FinanceiroService(db, auditoria, producaoFalsa);
  const eventos = new EventEmitter2();
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  let presidente: string;
  let gerente: string;
  let operador: string;
  let lojaA: string;
  let lojaB: string;
  let produto: string;
  const varias = <R>(n: number, f: () => Promise<R>) => Promise.allSettled(Array.from({ length: n }, f));
  const novoTerminal = async (nome: string) =>
    (await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token) values ($1, $2, 'pdv', $3, $4) returning id`, [T, lojaA, nome, randomUUID()]))[0].id as string;
  const abrir = async (terminalId: string, valorAbertura = 100) => (await financeiro.abrirSessao(T, operador, { terminalId, valorAbertura })) as any;
  const lancamentosDa = (sessao: string) => q(`select tipo, valor::text as valor, categoria from lancamento_caixa where sessao_id = $1 order by created_at`, [sessao]);
  /** Uma conexão do teste com a transação aberta (para segurar a trava) e o número dela no banco. */
  const conexaoComTransacao = async (): Promise<{ c: PoolClient; pid: number }> => {
    const c = await pool.connect();
    await c.query('begin');
    const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
    return { c, pid };
  };
  /** Espera alguma sessão ficar presa atrás da conexão `pid` do teste. `false` se ninguém prendeu em ~3 s (o código antigo). */
  const esperarPresoAtras = async (pid: number) => {
    for (let i = 0; i < 60; i++) {
      const [{ n }] = await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]);
      if (n > 0) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  };

  beforeAll(async () => {
    // Tabelas só da nuvem que a venda consulta (servidor da loja ligado?) e que o banco do CI, montado como loja, não tem.
    const criar = (s: string) => pool.query(s).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e;
    });
    await criar(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid,
                   unidade_id uuid, recebido_em timestamptz not null default now())`);
    await criar(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
                   ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
                   disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
                   recebido_em timestamptz not null default now())`);
    await q(`insert into empresa (id, nome) values ($1, 'teste caixa concorrente')`, [T]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    const funcao = async (nome: string, categoria: string) =>
      (await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [T, nome, categoria]))[0].id;
    const pessoa = async (nome: string, f: string) => (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, $2, $3) returning id`, [T, nome, f]))[0].id;
    presidente = await pessoa('Ana', await funcao('Presidente', 'presidente'));
    gerente = await pessoa('Bruno', await funcao('Gerente', 'gerente'));
    operador = await pessoa('Caio', await funcao('Caixa', 'execucao'));
    [{ id: produto }] = await q(`insert into produto (tenant_id, nome, preco_venda) values ($1, 'X-burguer', 25) returning id`, [T]);
    await financeiro.setCaixaLivre(T, true); // o operador sangra e supre sem pedir o gerente
    // O pool já com as conexões abertas: senão os pedidos "ao mesmo tempo" saem um por vez e a corrida passa por sorte (V98).
    await Promise.all(Array.from({ length: 12 }, () => pool.query('select pg_sleep(0.05)')));
  });
  afterAll(async () => {
    for (const t of ['producao_pedido', 'comanda_item', 'lancamento_caixa', 'comanda', 'pedido_externo', 'caixa_sessao', 'equipamento', 'entitlement', 'produto', 'colaborador', 'funcao', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('C-02: dois fechamentos juntos do mesmo caixa — um fecha, o outro é recusado, e a auditoria e a contagem são as do primeiro', async () => {
    const terminal = await novoTerminal('Caixa C-02');
    const s = await abrir(terminal);
    const antes = auditados.filter((a) => a.acao === 'fechou_caixa').length;
    const contagens = [100, 95, 90, 85];
    const r = await Promise.allSettled(contagens.map((v) => financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: v }, terminalId: terminal })));
    const ok = r.filter((x) => x.status === 'fulfilled') as PromiseFulfilledResult<any>[];
    expect(ok).toHaveLength(1);
    expect(auditados.filter((a) => a.acao === 'fechou_caixa').length - antes).toBe(1);
    const [gravada] = await q(`select status, valor_informado::numeric::float8 as informado from caixa_sessao where id = $1`, [s.id]);
    expect(gravada).toEqual({ status: 'fechada', informado: ok[0].value.informado });
  });

  it('C-01: o fechamento espera o lançamento que está sendo gravado e o conta no esperado', async () => {
    const terminal = await novoTerminal('Caixa C-01a');
    const s = await abrir(terminal);
    const { c, pid } = await conexaoComTransacao();
    try {
      await c.query(
        `insert into lancamento_caixa (tenant_id, unidade_id, sessao_id, tipo, valor, data, categoria, forma) values ($1, $2, $3, 'entrada', 30, current_date, 'suprimento', 'dinheiro')`,
        [T, lojaA, s.id],
      );
      const fechando = financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 130 }, terminalId: terminal });
      fechando.catch(() => undefined);
      await esperarPresoAtras(pid);
      await c.query('commit');
      const r: any = await fechando;
      expect(r.esperado).toBe(130);
      expect(r.diferenca).toBe(0);
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
  });

  it('C-01: o suprimento que chega enquanto outro fechamento segura o caixa espera e é recusado — nada entra no caixa fechado', async () => {
    const terminal = await novoTerminal('Caixa C-01b');
    const s = await abrir(terminal);
    const { c, pid } = await conexaoComTransacao();
    try {
      await c.query(`select id from caixa_sessao where id = $1 for update`, [s.id]);
      await c.query(`update caixa_sessao set status = 'fechada', fechada_em = now() where id = $1`, [s.id]);
      const supre = financeiro.movimentarCaixa(T, operador, 'execucao', { tipo: 'suprimento', valor: 30, terminalId: terminal });
      supre.catch(() => undefined);
      await esperarPresoAtras(pid);
      await c.query('commit');
      await expect(supre).rejects.toThrow(/Nenhum caixa aberto/);
      expect(await lancamentosDa(s.id)).toEqual([]);
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
  });

  it('C-01: a venda do balcão que chega enquanto o caixa fecha espera e é recusada — nenhuma venda no caixa fechado', async () => {
    const terminal = await novoTerminal('Caixa C-01c');
    const s = await abrir(terminal);
    const { c, pid } = await conexaoComTransacao();
    try {
      await c.query(`select id from caixa_sessao where id = $1 for update`, [s.id]);
      await c.query(`update caixa_sessao set status = 'fechada', fechada_em = now() where id = $1`, [s.id]);
      const venda = vendas.vendaBalcao(T, operador, 'execucao', { itens: [{ produtoId: produto, quantidade: 1 }], forma: 'dinheiro' } as any, terminal);
      venda.catch(() => undefined);
      await esperarPresoAtras(pid);
      await c.query('commit');
      await expect(venda).rejects.toThrow(/Abra o caixa/);
      expect(await lancamentosDa(s.id)).toEqual([]);
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
  });

  it('C-06: quatro "abrir" juntos no mesmo terminal abrem um caixa só; dois terminais juntos ganham turnos diferentes', async () => {
    const terminal = await novoTerminal('Caixa C-06a');
    const r = await varias(4, () => abrir(terminal, 0));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await q(`select id from caixa_sessao where terminal_id = $1 and status = 'aberta'`, [terminal])).toHaveLength(1);
    const [t1, t2, t3] = await Promise.all([novoTerminal('Caixa C-06b'), novoTerminal('Caixa C-06c'), novoTerminal('Caixa C-06d')]);
    await Promise.all([abrir(t1, 0), abrir(t2, 0), abrir(t3, 0)]);
    const repetidos = await q(
      `select turno_numero from caixa_sessao where tenant_id = $1 and origem = 'pdv' and (aberta_em at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date group by turno_numero having count(*) > 1`,
      [T],
    );
    expect(repetidos).toEqual([]);
  });

  it('C-04: sangria acima do dinheiro esperado na gaveta fica marcada na auditoria (a contagem continua cega: a tela não mostra o esperado)', async () => {
    const terminal = await novoTerminal('Caixa C-04');
    const s = await abrir(terminal, 100);
    await financeiro.movimentarCaixa(T, operador, 'execucao', { tipo: 'sangria', valor: 60, terminalId: terminal });
    await financeiro.movimentarCaixa(T, operador, 'execucao', { tipo: 'sangria', valor: 40, terminalId: terminal }); // o valor exato
    await financeiro.movimentarCaixa(T, operador, 'execucao', { tipo: 'sangria', valor: 120, terminalId: terminal });
    const sangrias = auditados.filter((a) => a.acao === 'sangria' && a.entidadeId === s.id).map((a) => a.detalhe);
    expect(sangrias.map((d) => [d.valor, d.acimaDoEsperado === true])).toEqual([
      [60, false],
      [40, false],
      [120, true],
    ]);
    expect(sangrias[2].esperadoNaGaveta).toBe(0);
  });

  it('C-04: duas sangrias juntas que somadas passam do esperado — a segunda já enxerga a primeira', async () => {
    const terminal = await novoTerminal('Caixa C-04b');
    const s = await abrir(terminal, 100);
    await Promise.all([70, 70].map((valor) => financeiro.movimentarCaixa(T, operador, 'execucao', { tipo: 'sangria', valor, terminalId: terminal })));
    const marcadas = auditados.filter((a) => a.acao === 'sangria' && a.entidadeId === s.id).map((a) => a.detalhe.acimaDoEsperado === true);
    expect(marcadas.sort()).toEqual([false, true]);
  });

  it('C-03: o caixa do delivery é da empresa — a entrega pendente de OUTRA loja também barra o fechamento', async () => {
    const s: any = await financeiro.abrirSessao(T, operador, { origem: 'delivery' });
    await q(
      `insert into pedido_externo (tenant_id, canal, tipo, status, total, criado_em, unidade_id, cliente_nome) values ($1, 'anotaai', 'entrega', 'confirmado', 30, now() - interval '1 hour', $2, 'Cliente teste')`,
      [T, lojaB],
    );
    await expect(
      financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: {}, origem: 'delivery', unidadeAtual: lojaA }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ codigo: 'PENDENCIAS_DO_TURNO', total: 1 }) });
    // O gerente fecha justificando, e a auditoria conta a entrega da outra loja.
    await financeiro.fecharSessao(T, gerente, 'gerente', {
      valoresInformados: {},
      origem: 'delivery',
      unidadeAtual: lojaA,
      justificativaPendencias: 'Entrega da outra loja presa no canal, conferida por telefone',
    });
    const just = auditados.find((a) => a.acao === 'fechou_turno_com_pendencias' && a.entidadeId === s.id);
    expect(just?.detalhe.total).toBe(1);
    void presidente;
  });

  // ── Revisão de 25/11/2026 (segunda volta) ─────────────────────────────────────────────────────────────────────────────

  const lancar = (sessao: string, forma: string | null, valor: number, tipo = 'entrada', categoria = 'venda') =>
    q(`insert into lancamento_caixa (tenant_id, unidade_id, sessao_id, tipo, valor, data, categoria, forma) values ($1, $2, $3, $4, $5, current_date, $6, $7)`, [
      T, lojaA, sessao, tipo, valor, categoria, forma,
    ]);

  it('PDV-C-01: a venda gravada como "Dinheiro", "Pix" e "Cartão de crédito" confere com o contado "dinheiro", "pix" e "cartao"', async () => {
    const terminal = await novoTerminal('Caixa C-01 forma');
    const s = await abrir(terminal, 100);
    await lancar(s.id, 'Dinheiro', 50);
    await lancar(s.id, 'Pix', 30);
    await lancar(s.id, 'Cartão de crédito', 20);
    await lancar(s.id, 'Cartão de débito', 10);
    await lancar(s.id, 'dinheiro', 5, 'entrada', 'suprimento');
    // A sangria enxerga o dinheiro com as duas grafias: 100 + 50 + 5 = 155 na gaveta; 155 é o valor exato, não "acima".
    await financeiro.movimentarCaixa(T, operador, 'execucao', { tipo: 'sangria', valor: 155, terminalId: terminal });
    expect(auditados.filter((a) => a.acao === 'sangria' && a.entidadeId === s.id).map((a) => a.detalhe.acimaDoEsperado)).toEqual([false]);
    const r: any = await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 0, pix: 30, cartao: 30 }, terminalId: terminal });
    expect(r.diferencaPorForma).toEqual({ cartao: 0, dinheiro: 0, pix: 0 });
    expect(r.alertou).toBe(false);
    expect((await financeiro.reconciliarSessao(T, s.id, presidente)).ok).toBe(true);
  });

  it('PDV-C-01: o fechamento antigo, gravado com "Dinheiro" e "dinheiro" separados, reconcilia sem acusar diferença', async () => {
    const terminal = await novoTerminal('Caixa C-01 antigo');
    const s = await abrir(terminal, 100);
    await lancar(s.id, 'Dinheiro', 40);
    await q(
      `update caixa_sessao set status = 'fechada', fechada_em = now(), esperado_por_forma = '{"Dinheiro": 40, "dinheiro": 100}'::jsonb where id = $1`,
      [s.id],
    );
    const r: any = await financeiro.reconciliarSessao(T, s.id, presidente);
    expect(r.ok).toBe(true);
  });

  it('PDV-C-03: a confirmação atrasada do turno A não fecha o turno B que abriu depois no mesmo terminal', async () => {
    const terminal = await novoTerminal('Caixa C-03');
    const a = await abrir(terminal, 0);
    await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 0 }, terminalId: terminal, sessaoId: a.id } as any);
    const b = await abrir(terminal, 0);
    await expect(
      financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 80 }, terminalId: terminal, sessaoId: a.id } as any),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CAIXA_JA_FECHADO' }) });
    expect((await q(`select status from caixa_sessao where id = $1`, [b.id]))[0].status).toBe('aberta');
  });

  // FIN-R1-07 (auditoria do Financeiro, 28/11/2026): a mesma regra do PDV-C-03 para o suprimento e a sangria — a confirmação
  // que chega depois de o turno A fechar e o B abrir no mesmo terminal lançava no B (V112).
  it('FIN-R1-07: o suprimento e a sangria confirmados depois que o turno A fechou não caem no turno B do mesmo terminal', async () => {
    const terminal = await novoTerminal('Caixa FIN-R1-07');
    const a = await abrir(terminal, 0);
    await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 0 }, terminalId: terminal, sessaoId: a.id } as any);
    const b = await abrir(terminal, 0);
    for (const tipo of ['suprimento', 'sangria'] as const)
      await expect(
        financeiro.movimentarCaixa(T, operador, 'execucao', { tipo, valor: 50, terminalId: terminal, sessaoId: a.id } as any),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CAIXA_JA_FECHADO' }) });
    expect(await lancamentosDa(b.id)).toEqual([]);
    // O do turno que a tela mostrou entra.
    await financeiro.movimentarCaixa(T, operador, 'execucao', { tipo: 'suprimento', valor: 50, terminalId: terminal, sessaoId: b.id } as any);
    expect(await lancamentosDa(b.id)).toEqual([{ tipo: 'entrada', valor: '50', categoria: 'suprimento' }]);
  });

  // FIN-R1-08: a tela contava só dinheiro, cartão e Pix — a venda em vale-refeição entrava no esperado e o contado dela era 0.
  it('FIN-R1-08: o turno aberto traz as formas a contar (as ativas do cadastro, pela chave do fechamento); com o vale contado, bate', async () => {
    const terminal = await novoTerminal('Caixa FIN-R1-08');
    await financeiro.listarFormasPagamento(T); // semeia o cadastro padrão (com Vale refeição, Vale alimentação e Transferência)
    const s = await abrir(terminal, 0);
    const atual: any = await financeiro.caixaAtual(T, 'pdv', terminal);
    const chaves: string[] = atual.formasParaContar.map((f: any) => f.chave);
    expect(chaves.slice(0, 3)).toEqual(['dinheiro', 'cartao', 'pix']);
    expect(chaves).toContain('vr');
    expect(new Set(chaves).size).toBe(chaves.length); // crédito e débito são um campo só ("cartao")
    expect(JSON.stringify(atual.formasParaContar)).not.toMatch(/esperado|valor/i); // só nomes: a contagem segue cega
    await lancar(s.id, 'Vale refeição', 42);
    const r: any = await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { vr: 42 }, terminalId: terminal, sessaoId: s.id } as any);
    expect(r.diferencaPorForma.vr).toBe(0);
  });

  it('PDV-C-02: o dinheiro da entrega que chega enquanto o caixa do delivery fecha não entra no caixa fechado', async () => {
    const s: any = await financeiro.abrirSessao(T, operador, { origem: 'delivery' });
    const [{ id: venda }] = await q(`insert into comanda (tenant_id, unidade_id, status, total, forma, fechada_em) values ($1, $2, 'fechada', 40, 'dinheiro', now()) returning id`, [T, lojaA]);
    await q(`insert into lancamento_caixa (tenant_id, unidade_id, comanda_id, tipo, valor, data, categoria, forma) values ($1, $2, $3, 'entrada', 40, current_date, 'venda', 'dinheiro')`, [T, lojaA, venda]);
    // Só o `db` do DeliveryService é usado pela conciliação: monta-se o serviço sem as outras dependências.
    const delivery: any = Object.create(DeliveryService.prototype);
    delivery.db = db;
    const { c, pid } = await conexaoComTransacao();
    try {
      await c.query(`select id from caixa_sessao where id = $1 for update`, [s.id]);
      await c.query(`update caixa_sessao set status = 'fechada', fechada_em = now() where id = $1`, [s.id]);
      const conciliando = delivery.reconciliarDinheiro(T, { comandaId: venda, pago: false, formaPagamento: 'dinheiro' });
      conciliando.catch(() => undefined);
      await esperarPresoAtras(pid);
      await c.query('commit');
      await conciliando;
      expect((await q(`select sessao_id from lancamento_caixa where comanda_id = $1`, [venda]))[0].sessao_id).toBeNull();
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
  });

  it('C-03 (2ª volta): com 101 agendados, manter só os 100 que a tela mostra não fecha o turno — o 101º também pede resposta', async () => {
    await financeiro.abrirSessao(T, operador, { origem: 'delivery' });
    const ids = (
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, retirada_tipo, agendamento, cliente_nome)
         select $1, $2, 'cardapio', 'entrega', 'confirmado', 25, 'agendado', now() + interval '1 day' + (g || ' minutes')::interval, 'Agendado ' || g
           from generate_series(1, 101) g
         returning id::text as id`,
        [T, lojaA],
      )
    ).map((r: any) => r.id as string);
    try {
      const tela: any = await financeiro.pendenciasDoTurno(T, lojaA, 'delivery', 'gerente');
      expect(tela.agendados).toHaveLength(100);
      const fechar = (agendadosMantidos: string[]) =>
        financeiro.fecharSessao(T, gerente, 'gerente', {
          valoresInformados: {},
          origem: 'delivery',
          unidadeAtual: lojaA,
          justificativaPendencias: 'Entrega da outra loja presa no canal, conferida por telefone',
          agendadosMantidos,
        } as any);
      await expect(fechar(tela.agendados.map((a: any) => a.id))).rejects.toMatchObject({
        response: expect.objectContaining({ codigo: 'AGENDADOS_DO_TURNO', agendados: [expect.objectContaining({ id: ids[100] })] }),
      });
      // Respondidos todos, fecha.
      await fechar(ids);
      expect((await q(`select count(*)::int as n from caixa_sessao where tenant_id = $1 and origem = 'delivery' and status = 'aberta'`, [T]))[0].n).toBe(0);
    } finally {
      await q(`delete from pedido_externo where id = any($1::uuid[])`, [ids]);
    }
  });
});
