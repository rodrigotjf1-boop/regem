import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { randomUUID } from 'crypto';
import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TelaSenhasPublicoController } from './tela-senhas.controller';
import { TelaSenhasGuard } from './tela-senhas.guard';
import { TelaSenhasService } from './tela-senhas.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { CartaoDaTela, erroDosTamanhos, montarQuadro, paginaDoQuadro, paginaPedida, tamanhosDaTela, tempoProntoValido } from './tela-senhas.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// TELA DE SENHAS (Cozinha em estações, entrega 4; mig 337). Decisões do dono (21/10/2026): TV em /senhas, pareada sem
// login; Preparando e Pronto só com números (LGPD); fundo branco com a logo e o nome da loja; tamanhos das letras de
// cada TV; tempo em Pronto (padrão 10 min, ou "até o balcão entregar") e aviso — e a senha sai antes quando o balcão
// entrega. Aqui: as regras puras, o tempo real (sala só da TV) e o serviço contra o Postgres real.

const T0 = new Date('2026-10-21T20:00:00Z');
const em = (min: number) => new Date(T0.getTime() + min * 60_000);
const c = (comandaId: string, status: string, extra: Partial<CartaoDaTela> = {}): CartaoDaTela => ({
  comandaId, senha: 7, senhaPrefixo: 'B', status, criadoEm: em(-20), prontoEm: null, ...extra,
});

describe('tela de senhas — regras', () => {
  it('pedido com alguma estação trabalhando fica em Preparando; todas prontas → Pronto, desde o pronto mais recente', () => {
    expect(montarQuadro([c('a', 'pronto', { prontoEm: em(-5) }), c('a', 'preparo')], T0, 10)).toEqual({ preparando: [{ id: 'a', senha: 7, prefixo: 'B' }], pronto: [] });
    expect(montarQuadro([c('a', 'recebido')], T0, 10).preparando).toHaveLength(1);
    const q = montarQuadro([c('a', 'pronto', { prontoEm: em(-5) }), c('a', 'pronto', { prontoEm: em(-2) })], T0, 10);
    expect(q.pronto).toEqual([{ id: 'a', senha: 7, prefixo: 'B', prontoEm: em(-2).toISOString(), saiEm: em(8).toISOString() }]);
  });

  it('a estação que marcou o cartão dela como entregue não tira a senha; todos entregues ou cancelados → sai', () => {
    expect(montarQuadro([c('a', 'entregue', { prontoEm: em(-6) }), c('a', 'pronto', { prontoEm: em(-1) })], T0, 10).pronto.map((s) => s.prontoEm)).toEqual([em(-1).toISOString()]);
    expect(montarQuadro([c('a', 'entregue'), c('a', 'entregue')], T0, 10)).toEqual({ preparando: [], pronto: [] });
    expect(montarQuadro([c('a', 'cancelado'), c('a', 'cancelado')], T0, 10)).toEqual({ preparando: [], pronto: [] });
    expect(montarQuadro([c('a', 'cancelado'), c('a', 'pronto', { prontoEm: em(-1) })], T0, 10).pronto).toHaveLength(1);
  });

  it('tempo em Pronto: passou o tempo → sai; 0 = só quando o balcão entregar', () => {
    expect(montarQuadro([c('a', 'pronto', { prontoEm: em(-11) })], T0, 10).pronto).toEqual([]);
    expect(montarQuadro([c('a', 'pronto', { prontoEm: em(-9) })], T0, 10).pronto).toHaveLength(1);
    expect(montarQuadro([c('a', 'pronto', { prontoEm: em(-300) })], T0, 0).pronto).toEqual([
      { id: 'a', senha: 7, prefixo: 'B', prontoEm: em(-300).toISOString(), saiEm: null },
    ]);
  });

  // Rodada 6 (KDS-R6-05): RE-8 na TV — a retirada que virou entrega sai da TV do balcão e volta quando vira retirada de novo.
  // Pelo TIPO VIGENTE (a origem do cartão em andamento mais antigo), nunca pela letra da senha.
  it('KDS-R6-05: a retirada convertida em entrega sai da TV (ida e volta); a sem conversão fica; séries diferentes pela origem', () => {
    const b123 = (origemViva: string) => [
      c('b123', 'cancelado', { senha: 123, origem: 'balcao', criadoEm: em(-30) }), // o cartão cancelado guarda a origem de antes
      c('b123', 'preparo', { senha: 123, origem: origemViva, criadoEm: em(-29) }),
    ];
    const b124 = c('b124', 'preparo', { senha: 124, origem: 'balcao', criadoEm: em(-20) }); // o controle, sem conversão
    // ida: virou entrega — antes as duas continuavam na TV
    expect(montarQuadro([...b123('delivery'), b124], T0, 10).preparando.map((s) => s.senha)).toEqual([124]);
    // volta: virou retirada de novo
    expect(montarQuadro([...b123('balcao'), b124], T0, 10).preparando.map((s) => s.senha)).toEqual([123, 124]);
    // pronto também: a entrega pronta espera o entregador, não o balcão
    expect(montarQuadro([c('e', 'pronto', { senha: 9, origem: 'delivery', prontoEm: em(-1) })], T0, 10).pronto).toEqual([]);
    // séries diferentes: a D-17 de RETIRADA do canal (origem balcão) é da TV; a D-18 de entrega, não; a B-200 que virou entrega, não
    const q = montarQuadro(
      [
        c('d17', 'preparo', { senha: 17, senhaPrefixo: 'D', origem: 'balcao' }),
        c('d18', 'preparo', { senha: 18, senhaPrefixo: 'D', origem: 'delivery' }),
        c('b200', 'preparo', { senha: 200, senhaPrefixo: 'B', origem: 'delivery' }),
        c('t5', 'preparo', { senha: 5, senhaPrefixo: 'B', origem: 'totem' }),
      ],
      T0,
      10,
    );
    expect(q.preparando.map((s) => `${s.prefixo}-${s.senha}`).sort()).toEqual(['B-5', 'D-17']);
    // a cozinha de uma estação só (sem conversão, origem do balcão): nada muda
    expect(montarQuadro([c('a', 'preparo', { origem: 'balcao' })], T0, 10).preparando).toHaveLength(1);
    // cartão sem a origem (o de antes desta rodada): continua na TV
    expect(montarQuadro([c('a', 'preparo')], T0, 10).preparando).toHaveLength(1);
  });

  it('pedido sem senha (mesa, comanda) não aparece; cada senha leva só o número, a origem e os horários', () => {
    expect(montarQuadro([c('m', 'preparo', { senha: null })], T0, 10)).toEqual({ preparando: [], pronto: [] });
    const q = montarQuadro([c('a', 'preparo'), c('b', 'pronto', { senha: 8, senhaPrefixo: 'D', prontoEm: em(-1) })], T0, 10);
    expect(Object.keys(q.preparando[0]).sort()).toEqual(['id', 'prefixo', 'senha']);
    expect(Object.keys(q.pronto[0]).sort()).toEqual(['id', 'prefixo', 'prontoEm', 'saiEm', 'senha']);
  });

  it('ordem: Preparando do mais antigo; Pronto do mais recente; cada coluna até o limite', () => {
    const q = montarQuadro(
      [
        c('novo', 'preparo', { senha: 3, criadoEm: em(-2) }),
        c('velho', 'preparo', { senha: 1, criadoEm: em(-30) }),
        c('p1', 'pronto', { senha: 10, prontoEm: em(-8) }),
        c('p2', 'pronto', { senha: 11, prontoEm: em(-1) }),
      ],
      T0,
      10,
    );
    expect(q.preparando.map((s) => s.senha)).toEqual([1, 3]);
    expect(q.pronto.map((s) => s.senha)).toEqual([11, 10]);
    expect(montarQuadro([c('a', 'preparo'), c('b', 'preparo'), c('d', 'preparo')], T0, 10, 2).preparando).toHaveLength(2);
  });

  // Auditoria do KDS, rodada 4, KDS-R1-13: "Até o balcão entregar", 500 senhas prontas e a 501ª entrando — o corte de 500 tirava
  // a B-1 (a mais antiga, ainda pronta) de todas as páginas da TV. Agora o servidor pagina: a B-1 vem na página seguinte.
  it('KDS-R1-13 (rodada 4): 501 prontas — a página 0 traz 500, a 1 traz a B-1; juntas, todas', () => {
    const pront = Array.from({ length: 501 }, (_, i) =>
      c(`r${i + 1}`, 'pronto', { senha: i + 1, prontoEm: em(-600 + i) }), // a B-1 ficou pronta primeiro
    );
    const p0 = paginaDoQuadro([...pront, c('x', 'preparo', { senha: 900 })], T0, 0);
    expect(p0.paginas).toBe(2);
    expect(p0.pronto).toHaveLength(500);
    expect(p0.pronto[0].senha).toBe(501); // a mais recente primeiro
    expect(p0.pronto.some((s) => s.senha === 1)).toBe(false);
    expect(p0.preparando.map((s) => s.senha)).toEqual([900]);
    const p1 = paginaDoQuadro(pront, T0, 0, 1);
    expect(p1.pronto.map((s) => s.senha)).toEqual([1]);
    expect(p1.preparando).toEqual([]);
    const todas = new Set([...p0.pronto, ...p1.pronto].map((s) => s.senha));
    expect(todas.size).toBe(501);
    // página além da última (o quadro encolheu entre as leituras): vazia, nunca a primeira de novo
    expect(paginaDoQuadro(pront, T0, 0, 5).pronto).toEqual([]);
    // 500 exatas: uma página só (a TV não lê mais nada)
    expect(paginaDoQuadro(pront.slice(1), T0, 0).paginas).toBe(1);
  });

  // Auditoria do KDS, rodada 1 do prompt único (03/12/2026), KDS-R1-42: 10.001 senhas em Preparando — o servidor anunciava 21
  // páginas, mas a rota trocava a página 20 (a 21ª) pela 0 (o teto `MAX_PAGINAS_DO_QUADRO`) e a TV montava só as 10.000 primeiras.
  it('KDS-R1-42: 10.001 em Preparando — 21 páginas; a 21ª (página 20) traz a 10.001ª, na mesma revisão, e a rota não a troca pela 0', async () => {
    const prep = Array.from({ length: 10_001 }, (_, i) => c(`p${i + 1}`, 'preparo', { senha: i + 1, criadoEm: em(-700 + i * 0.01) }));
    const p0 = paginaDoQuadro(prep, T0, 10);
    expect(p0.paginas).toBe(21);
    expect(p0.preparando).toHaveLength(500);
    const p20 = paginaDoQuadro(prep, T0, 10, 20);
    expect(p20.preparando.map((s) => s.senha)).toEqual([10_001]);
    expect(p20.revisao).toBe(p0.revisao); // a TV junta: o mesmo quadro
    // a página pedida: inteiro ≥ 0, sem teto; o resto vale a 0
    expect([paginaPedida('20'), paginaPedida('21'), paginaPedida(undefined), paginaPedida('-1'), paginaPedida('1.5'), paginaPedida('x')]).toEqual([20, 21, 0, 0, 0, 0]);
    // a rota entrega ao serviço a página que a TV pediu (antes: 20 → 0)
    const pedidas: number[] = [];
    const servico = { quadro: async (_t: unknown, p: number) => (pedidas.push(p), { pagina: p }) };
    const ctrl = new TelaSenhasPublicoController(servico as any, { ativo: async () => true } as any);
    const tela = { id: 't', tenantId: 'e', unidadeId: null, nome: 'TV', telaTamanhos: null };
    await ctrl.quadro(tela, '20');
    await ctrl.quadro(tela, '25');
    await ctrl.quadro(tela);
    expect(pedidas).toEqual([20, 25, 0]);
  });

  // Auditoria do KDS, rodada 5, KDS-R5-01: a B-501 entregue entre a página 0 e a 1 — a 1 vinha do quadro recalculado (vazia) e
  // a TV perdia a B-1. Agora cada página leva a revisão do quadro INTEIRO: a TV só junta páginas da mesma.
  it('KDS-R5-01: a revisão é a do quadro inteiro — igual nas páginas do mesmo quadro, outra quando ele muda', () => {
    const pront = Array.from({ length: 501 }, (_, i) => c(`r${i + 1}`, 'pronto', { senha: i + 1, prontoEm: em(-600 + i) }));
    const p0 = paginaDoQuadro(pront, T0, 0);
    expect(p0.revisao).toEqual(paginaDoQuadro(pront, T0, 0, 1).revisao);
    expect(p0.revisao).toEqual(paginaDoQuadro([...pront].reverse(), T0, 0).revisao); // a ordem da consulta não muda o quadro
    const entregue = pront.map((x) => (x.comandaId === 'r501' ? { ...x, status: 'entregue' } : x));
    const depois = paginaDoQuadro(entregue, T0, 0, 1);
    expect(depois.pronto).toEqual([]); // o defeito: a página 1 do recalculado não traz a B-1
    expect(depois.revisao).not.toEqual(p0.revisao); // ...mas a revisão denuncia a troca
    expect(paginaDoQuadro(entregue, T0, 0).pronto.some((s) => s.senha === 1)).toBe(true); // refeita, a B-1 está
    // o tempo em Pronto, a hora do pronto e a saída por tempo também mudam a revisão
    expect(paginaDoQuadro(pront, T0, 10).revisao).not.toEqual(paginaDoQuadro(pront, T0, 15).revisao);
    const umPronto = [c('a', 'pronto', { prontoEm: em(-5) })];
    expect(paginaDoQuadro(umPronto, T0, 10).revisao).not.toEqual(paginaDoQuadro([c('a', 'pronto', { prontoEm: em(-4) })], T0, 10).revisao);
    expect(paginaDoQuadro(umPronto, T0, 10).revisao).not.toEqual(paginaDoQuadro(umPronto, em(6), 10).revisao); // saiu por tempo
    // Preparando também
    expect(paginaDoQuadro([c('x', 'preparo')], T0, 10).revisao).not.toEqual(paginaDoQuadro([c('y', 'preparo')], T0, 10).revisao);
  });

  // Auditoria do KDS, rodada 2, KDS-R1-13: o servidor cortava cada coluna em 60 — a 61ª de Preparando (quem espera há mais
  // tempo) e a 1ª pronta nunca chegavam à TV, em página nenhuma. A TV pagina; o servidor manda todas.
  it('KDS-R1-13: sem corte em 60 — a 61ª de Preparando e a pronta mais antiga chegam à TV', () => {
    const prep = Array.from({ length: 61 }, (_, i) => c(`p${i}`, 'preparo', { senha: i + 1, criadoEm: em(-100 + i) }));
    const pront = Array.from({ length: 61 }, (_, i) => c(`r${i}`, 'pronto', { senha: 200 + i, prontoEm: em(-9 + i * 0.1) }));
    const q = montarQuadro([...prep, ...pront], T0, 10);
    expect(q.preparando).toHaveLength(61);
    expect(q.preparando[0].senha).toBe(1); // a de quem espera há mais tempo
    expect(q.pronto).toHaveLength(61);
    expect(q.pronto[q.pronto.length - 1].senha).toBe(200); // a pronta mais antiga
  });

  it('ajustes: tamanhos de 60% a 160% de 10 em 10 (o que falta vira 100%); tempo só dos que o seletor oferece', () => {
    expect(tamanhosDaTela({ pronto: 120, preparando: 55, titulos: 'x' })).toEqual({ pronto: 120, preparando: 100, titulos: 100 });
    expect(tamanhosDaTela(null)).toEqual({ pronto: 100, preparando: 100, titulos: 100 });
    expect(erroDosTamanhos({ pronto: 120, preparando: 100, titulos: 90 })).toBeNull();
    // parcial vale (a gaveta manda só o tamanho que mudou — de passagem do KDS-R1-32); o vazio também (nada muda)
    expect(erroDosTamanhos({ pronto: 120 })).toBeNull();
    expect(erroDosTamanhos({})).toBeNull();
    expect(erroDosTamanhos({ preparando: 55 })).toMatch(/de 10 em 10/);
    expect(erroDosTamanhos({ pronto: 125, preparando: 100, titulos: 100 })).toMatch(/de 10 em 10/);
    expect(erroDosTamanhos({ pronto: 100, preparando: 100, titulos: 100, cor: 1 })).toMatch(/desconhecido/);
    expect([0, 2, 10, 30].every(tempoProntoValido)).toBe(true);
    expect([7, 60, -1, '10'].some(tempoProntoValido)).toBe(false);
  });
});

describe('tela de senhas — tempo real (sala só da TV)', () => {
  const telaCerta = { id: 'tela-1', tenantId: 't1', unidadeId: 'u1', nome: 'TV', tipo: 'tela_senhas' };
  const montar = () => {
    let pings = 0;
    const g = new RealtimeGateway({ verify: () => { throw new Error('sem jwt'); } } as any, {
      validarTela: async (id: string, s: string | null) => (id === 'tela-1' && s === 'certo' ? telaCerta : null),
      registrarPing: async () => { pings++; },
    } as any);
    const emits: any[] = [];
    (g as any).server = { to: (room: string) => ({ emit: (ev: string, payload: any) => emits.push({ room, ev, payload }) }) };
    return { g, emits, pings: () => pings };
  };
  const socket = (auth: any) => {
    const salas: string[] = [];
    const s: any = { handshake: { auth, headers: {} }, data: {}, join: (r: string) => salas.push(r), emit: jest.fn(), disconnect: jest.fn(), salas };
    return s;
  };

  it('a TV com id e segredo certos entra SÓ na sala de senhas (nunca na da empresa); errado → desconecta', async () => {
    const { g } = montar();
    const boa = socket({ tela: { id: 'tela-1', segredo: 'certo' } });
    await g.handleConnection(boa);
    expect(boa.salas).toEqual(['senhas:t1']);
    expect(boa.data.ctx.role).toBe('tela');
    const ruim = socket({ tela: { id: 'tela-1', segredo: 'errado' } });
    await g.handleConnection(ruim);
    expect(ruim.salas).toEqual([]);
    expect(ruim.disconnect).toHaveBeenCalled();
  });

  it('mudança na cozinha e ajuste salvo avisam a sala de senhas SEM o conteúdo do pedido', () => {
    const { g, emits } = montar();
    g.onProducaoEvento({ tenantId: 't1', tipo: 'status', status: 'pronto', pedidoId: 'p1', destinoEquipamentoId: 'k1' });
    const aviso = emits.find((e) => e.room === 'senhas:t1');
    expect(aviso.ev).toBe('senhas:mudou');
    expect(Object.keys(aviso.payload)).toEqual(['em']);
    g.onTelaSenhasMudou({ tenantId: 't1' });
    expect(emits.filter((e) => e.room === 'senhas:t1' && e.ev === 'senhas:mudou')).toHaveLength(2);
  });

  it('a TV não grava ping (a linha dela sincroniza; o uso não pode desfazer o ajuste — ERR-235)', async () => {
    const { g, pings } = montar();
    await g.onPing({ data: { ctx: { equipamentoId: 'tela-1', role: 'tela' } } } as any);
    expect(pings()).toBe(0);
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('tela-senhas.spec: sem TEST_PG_URL — a parte com Postgres foi PULADA');

descrever('tela de senhas — serviço (Postgres real)', () => {
  jest.setTimeout(120_000);
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool) as any;
  const auditorias: any[] = [];
  const eventos: any[] = [];
  const auditoria = { registrar: async (x: any) => void auditorias.push(x) } as any;
  const equip = new EquipamentoService(db, auditoria);
  const svc = new TelaSenhasService(db, auditoria, { emit: (n: string, p: any) => eventos.push({ n, p }) } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;

  // O banco do CI é de LOJA (sem as tabelas só da nuvem): o `edgeAtivo` da nuvem lê o `edge_heartbeat` — criado aqui
  // "como nuvem", no formato das outras specs (reativar, estação de impressão).
  beforeAll(async () => {
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`);
  });

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['producao_pedido', 'comanda', 'kds_cor_config', 'cardapio_config', 'equipamento', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query(`delete from edge_heartbeat where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  }, 120_000);

  // Uma empresa com duas lojas e uma TV na "Loja Centro", pareada pelo caminho de verdade (código → segredo).
  async function cenario() {
    const t = await um(`insert into empresa (nome) values ('teste tela de senhas') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [t]);
    const outra = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja Norte') returning id`, [t]);
    const tv = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1, $2, 'tela_senhas', 'TV do balcão', $3, true) returning id`,
      [t, u, randomUUID()],
    );
    const { codigo } = await equip.gerarCodigo(t, tv, randomUUID(), 'presidente');
    const par = await equip.parearPorCodigo(codigo, undefined, 'tela_senhas');
    return { t, u, outra, tv, segredo: par.segredo };
  }
  const cartao = async (t: string, o: { comanda: string; status: string; senha?: number | null; prefixo?: string | null; unidade?: string | null; destino?: string; criadoHa?: number; prontoHa?: number | null }) => {
    // O cartão aponta para a venda (chave estrangeira no banco): a comanda existe antes.
    await q(`insert into comanda (id, tenant_id, unidade_id, status, total) values ($1, $2, $3, 'fechada', 10) on conflict (id) do nothing`, [o.comanda, t, o.unidade ?? null]);
    return q(
      `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_tipo, status, senha, senha_prefixo, criado_em, pronto_em)
       values ($1, $2, $3, $4, $5, $6, $7, now() - make_interval(mins => $8::int),
               case when $9::int is null then null else now() - make_interval(mins => $9::int) end)`,
      [t, o.unidade ?? null, o.comanda, o.destino ?? 'kds', o.status, o.senha === undefined ? 1 : o.senha, o.prefixo === undefined ? 'B' : o.prefixo, o.criadoHa ?? 5, o.prontoHa ?? null],
    );
  };
  const telaDe = async (t: string, tv: string) => {
    const [r] = await q(`select id, tenant_id as "tenantId", unidade_id as "unidadeId", nome, tela_tamanhos as "telaTamanhos" from equipamento where id = $1`, [tv]);
    return r;
  };

  it('o quadro: só a loja da TV (ou sem loja), só cartões de KDS, janela de 12 h, só números', async () => {
    const s = await cenario();
    const id = () => randomUUID();
    const [a, b, cc] = [id(), id(), id()];
    await cartao(s.t, { comanda: a, status: 'preparo', senha: 12, prefixo: 'B', unidade: s.u });
    await cartao(s.t, { comanda: b, status: 'pronto', senha: 7, prefixo: 'D', unidade: s.u, prontoHa: 3 });
    await cartao(s.t, { comanda: b, status: 'pronto', senha: 7, prefixo: 'D', unidade: s.u, prontoHa: 1 });
    await cartao(s.t, { comanda: cc, status: 'pronto', senha: 30, prefixo: 'B', unidade: null, prontoHa: 5 });
    await cartao(s.t, { comanda: id(), status: 'preparo', senha: 99, unidade: s.outra }); // outra loja
    await cartao(s.t, { comanda: id(), status: 'preparo', senha: 50, unidade: s.u, destino: 'impressora' }); // só papel
    await cartao(s.t, { comanda: id(), status: 'preparo', senha: null, unidade: s.u }); // mesa, sem senha
    await cartao(s.t, { comanda: id(), status: 'preparo', senha: 61, unidade: s.u, criadoHa: 13 * 60 }); // fora da janela
    await cartao(s.t, { comanda: id(), status: 'pronto', senha: 62, unidade: s.u, prontoHa: 11 }); // passou dos 10 min
    const ent = id();
    await cartao(s.t, { comanda: ent, status: 'entregue', senha: 63, unidade: s.u, prontoHa: 2 });
    // Pedido com KDS E papel: o cartão de papel nunca fica "pronto" (ninguém o marca numa tela) — se entrasse na conta,
    // a senha ficaria presa em Preparando para sempre.
    const mista = id();
    await cartao(s.t, { comanda: mista, status: 'pronto', senha: 44, prefixo: 'B', unidade: s.u, prontoHa: 4 });
    await cartao(s.t, { comanda: mista, status: 'recebido', senha: 44, prefixo: 'B', unidade: s.u, destino: 'impressora' });
    const r = await svc.quadro(await telaDe(s.t, s.tv));
    expect(r.preparando).toEqual([{ id: a, senha: 12, prefixo: 'B' }]);
    expect(r.pronto.map((p) => [p.senha, p.prefixo])).toEqual([[7, 'D'], [44, 'B'], [30, 'B']]);
    expect(r.ajustes).toEqual({ tamanhos: { pronto: 100, preparando: 100, titulos: 100 }, prontoMin: 10, som: true });
    expect(new Date(r.agora).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  // KDS-R6-05 no serviço, com a troca de verdade (RE-8, `trocarOrigemDaVenda`, a mesma da alteração do pedido): a TV mostrava
  // B-123 e B-124; converter a B-123 em entrega mudava a origem do cartão e avisava as telas, mas o quadro seguia com as duas.
  it('KDS-R6-05: converter a B-123 em entrega tira a senha da TV; voltar a retirada a devolve; a B-124 (sem conversão) fica', async () => {
    const s = await cenario();
    const [a, b] = [randomUUID(), randomUUID()];
    await cartao(s.t, { comanda: a, status: 'preparo', senha: 123, prefixo: 'B', unidade: s.u, criadoHa: 6 });
    await cartao(s.t, { comanda: b, status: 'preparo', senha: 124, prefixo: 'B', unidade: s.u, criadoHa: 5 });
    const producao = new ProducaoPedidoService(db, auditoria, { emit: () => true } as any);
    const senhas = async () => (await svc.quadro(await telaDe(s.t, s.tv))).preparando.map((x) => x.senha);
    expect(await senhas()).toEqual([123, 124]);
    const ida = await db.transaction((tx: any) => producao.trocarOrigemDaVenda(tx, { tenantId: s.t, comandaId: a, tipo: 'entrega', agora: new Date() }));
    expect(ida.eventos).toHaveLength(1); // o aviso às telas (e à TV, pelo "senhas:mudou")
    expect(await senhas()).toEqual([124]); // antes: [123, 124]
    await db.transaction((tx: any) => producao.trocarOrigemDaVenda(tx, { tenantId: s.t, comandaId: a, tipo: 'retirada', agora: new Date() }));
    expect(await senhas()).toEqual([123, 124]);
  });

  // KDS-R1-13 (rodada 4) no serviço: "Até o balcão entregar" (0) e 501 senhas prontas. Antes a resposta parava nas 500 mais
  // recentes e a B-1 sumia de todas as páginas; agora a TV lê a página 1 e a acha.
  it('KDS-R1-13 (rodada 4): 501 senhas prontas com "Até o balcão entregar" — a B-1 chega na página seguinte', async () => {
    const s = await cenario();
    await q(`insert into kds_cor_config (tenant_id, unidade_id, tela_pronto_min) values ($1, null, 0)`, [s.t]);
    await q(
      `with c as (
         insert into comanda (id, tenant_id, unidade_id, status, total)
         select gen_random_uuid(), $1, $2, 'fechada', 10 from generate_series(1, 501) returning id)
       insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_tipo, status, senha, senha_prefixo, criado_em, pronto_em)
       select $1, $2, x.id, 'kds', 'pronto', x.n, 'B', now() - interval '11 hours', now() - interval '10 hours' + x.n * interval '1 minute'
         from (select id, row_number() over (order by id) as n from c) x`,
      [s.t, s.u],
    );
    // a senha 1 é a que ficou pronta primeiro (a mais antiga)
    const tela = await telaDe(s.t, s.tv);
    const p0: any = await svc.quadro(tela);
    expect(p0.pronto).toHaveLength(500);
    expect(p0.pronto.some((x: any) => x.senha === 1)).toBe(false);
    expect(p0.paginas).toBe(2);
    const p1: any = await svc.quadro(tela, 1);
    expect(p1.pronto.map((x: any) => x.senha)).toEqual([1]);
    expect(new Set([...p0.pronto, ...p1.pronto].map((x: any) => x.senha)).size).toBe(501);
    expect(p1.revisao).toEqual(p0.revisao); // o mesmo quadro nas duas páginas

    // KDS-R5-01 (rodada 5): o balcão entrega a B-501 depois de a TV ler a página 0 e antes da 1
    await q(`update producao_pedido set status = 'entregue' where tenant_id = $1 and senha = 501`, [s.t]);
    const p1Depois: any = await svc.quadro(tela, 1);
    expect(p1Depois.pronto).toEqual([]); // a página 1 do quadro recalculado: a B-1 subiu para a 0
    expect(p1Depois.revisao).not.toEqual(p0.revisao); // a TV vê a troca e refaz a leitura inteira
    const refeita: any = await svc.quadro(tela);
    expect(refeita.paginas).toBe(1);
    expect(refeita.pronto).toHaveLength(500);
    expect(refeita.pronto.some((x: any) => x.senha === 1)).toBe(true);
    expect(refeita.pronto.some((x: any) => x.senha === 501)).toBe(false);
    expect(refeita.revisao).toEqual(p1Depois.revisao);
  });

  it('logo e nome: os da loja, senão os da empresa, campo a campo; sem nome público, o nome da unidade', async () => {
    const s = await cenario();
    expect(await svc.lojaDaTela(s.t, s.u)).toEqual({ nome: 'Loja Centro', logoRef: null, logoEmoji: null });
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, nome_publico, logo_ref) values ($1, null, $2, 'Burger da Esquina', 'https://exemplo/logo.png')`, [s.t, randomUUID()]);
    expect(await svc.lojaDaTela(s.t, s.u)).toEqual({ nome: 'Burger da Esquina', logoRef: 'https://exemplo/logo.png', logoEmoji: null });
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, nome_publico) values ($1, $2, $3, 'Burger Centro')`, [s.t, s.u, randomUUID()]);
    expect(await svc.lojaDaTela(s.t, s.u)).toEqual({ nome: 'Burger Centro', logoRef: 'https://exemplo/logo.png', logoEmoji: null });
  });

  it('tempo e aviso: loja → empresa → padrão, campo a campo; salvar grava na linha da EMPRESA sem mexer nas cores do KDS', async () => {
    const s = await cenario();
    await q(`insert into kds_cor_config (tenant_id, unidade_id, verde_ate_min, amarelo_ate_min) values ($1, null, 6, 12)`, [s.t]);
    expect(await svc.ajustesDaLoja(s.t, s.u)).toEqual({ prontoMin: 10, som: true });
    await svc.salvarAjustes(s.t, s.tv, { prontoMin: 5, som: false });
    const empresa = await q(`select verde_ate_min, amarelo_ate_min, tela_pronto_min, tela_som from kds_cor_config where tenant_id = $1 and unidade_id is null`, [s.t]);
    expect(empresa).toEqual([{ verde_ate_min: 6, amarelo_ate_min: 12, tela_pronto_min: 5, tela_som: false }]);
    // Uma loja com ajuste próprio do tempo (e sem o do aviso) herda o aviso da empresa.
    await q(`insert into kds_cor_config (tenant_id, unidade_id, tela_pronto_min) values ($1, $2, 20)`, [s.t, s.u]);
    expect(await svc.ajustesDaLoja(s.t, s.u)).toEqual({ prontoMin: 20, som: false });
    expect(await svc.ajustesDaLoja(s.t, s.outra)).toEqual({ prontoMin: 5, som: false });
  });

  it('sem ajuste da empresa: dois salvamentos juntos criam UMA linha (o índice único da 034), com as cores padrão', async () => {
    const s = await cenario();
    await Promise.all([svc.salvarAjustes(s.t, s.tv, { prontoMin: 15 }), svc.salvarAjustes(s.t, s.tv, { som: false })]);
    const linhas = await q(`select verde_ate_min, amarelo_ate_min, usa_preparo, usa_entregue from kds_cor_config where tenant_id = $1`, [s.t]);
    expect(linhas).toEqual([{ verde_ate_min: 5, amarelo_ate_min: 10, usa_preparo: true, usa_entregue: true }]);
  });

  // ERR-391: a tabela tem DOIS únicos (o id da chave, mig 339, e empresa+loja, mig 034). O `on conflict` de um só deixava o
  // segundo salvamento esbarrar no outro (23505) — de vez em quando. Em rodadas, para a corrida aparecer.
  it('salvamentos juntos, em 40 rodadas de 4: nunca 23505, sempre UMA linha', async () => {
    for (let i = 0; i < 40; i++) {
      const s = await cenario();
      await Promise.all([
        svc.salvarAjustes(s.t, s.tv, { prontoMin: 15 }),
        svc.salvarAjustes(s.t, s.tv, { som: false }),
        svc.salvarAjustes(s.t, s.tv, { prontoMin: 10 }),
        svc.salvarAjustes(s.t, s.tv, { prontoMin: 20 }),
      ]);
      expect((await q(`select count(*)::int as n from kds_cor_config where tenant_id = $1`, [s.t]))[0].n).toBe(1);
    }
  });

  it('salvar: ausente mantém, valor torto é recusado, e o que mudou vai para a auditoria e avisa as TVs', async () => {
    const s = await cenario();
    await svc.salvarAjustes(s.t, s.tv, { prontoMin: 2 });
    auditorias.length = 0;
    eventos.length = 0;
    const r = await svc.salvarAjustes(s.t, s.tv, { tamanhos: { pronto: 130, preparando: 100, titulos: 90 } });
    expect(r).toEqual({ tamanhos: { pronto: 130, preparando: 100, titulos: 90 }, prontoMin: 2, som: true });
    expect((await q(`select tela_tamanhos from equipamento where id = $1`, [s.tv]))[0].tela_tamanhos).toEqual({ pronto: 130, preparando: 100, titulos: 90 });
    expect(auditorias).toHaveLength(1);
    expect(auditorias[0]).toMatchObject({ acao: 'configurou_tela_senhas', entidadeId: s.tv, detalhe: { mudou: ['tamanhos'] } });
    expect(eventos).toEqual([{ n: 'tela.senhas.mudou', p: { tenantId: s.t } }]);
    // Valor torto: 400 e nada muda.
    await expect(svc.salvarAjustes(s.t, s.tv, { prontoMin: 7 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.salvarAjustes(s.t, s.tv, { som: 'sim' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.salvarAjustes(s.t, s.tv, { tamanhos: { pronto: 300, preparando: 100, titulos: 100 } })).rejects.toBeInstanceOf(BadRequestException);
    // Sem mudança: nem auditoria nem aviso.
    await svc.salvarAjustes(s.t, s.tv, { prontoMin: 2 });
    expect(auditorias).toHaveLength(1);
    expect(eventos).toHaveLength(1);
    expect(await svc.ajustesDaLoja(s.t, s.u)).toEqual({ prontoMin: 2, som: true });
  });

  it('com o servidor da loja ligado, a nuvem não salva os ajustes (403) — como o KDS', async () => {
    const s = await cenario();
    const existe = (await q(`select to_regclass('edge_heartbeat') as t`))[0].t;
    if (!existe) return console.warn('tela-senhas.spec: banco sem edge_heartbeat — caso do servidor da loja não conferido aqui');
    const ehEdge = process.env.EDGE_MODE;
    delete process.env.EDGE_MODE;
    try {
      await q(`insert into edge_heartbeat (tenant_id, recebido_em) values ($1, now())`, [s.t]);
      await expect(svc.salvarAjustes(s.t, s.tv, { prontoMin: 5 })).rejects.toBeInstanceOf(ForbiddenException);
    } finally {
      if (ehEdge !== undefined) process.env.EDGE_MODE = ehEdge;
    }
  });

  it('pareamento: o código de OUTRO equipamento não é gasto; a TV só passa com o segredo dela, ativa', async () => {
    const s = await cenario();
    const pdv = await um(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1, $2, 'pdv', 'Caixa 1', $3, true) returning id`, [s.t, s.u, randomUUID()]);
    const { codigo } = await equip.gerarCodigo(s.t, pdv, randomUUID(), 'presidente');
    await expect(equip.parearPorCodigo(codigo, undefined, 'tela_senhas')).rejects.toThrow(/não de uma tela de senhas/);
    const [depois] = await q(`select pareamento_codigo, segredo_hash from equipamento where id = $1`, [pdv]);
    expect(depois).toEqual({ pareamento_codigo: codigo, segredo_hash: null });
    expect((await equip.validarTela(s.tv, s.segredo))?.id).toBe(s.tv);
    expect(await equip.validarTela(s.tv, 'segredo-errado')).toBeNull();
    expect(await equip.validarTela('nao-e-uuid', s.segredo)).toBeNull();
    await q(`update equipamento set ativo = false, revogado_em = now() where id = $1`, [s.tv]);
    expect(await equip.validarTela(s.tv, s.segredo)).toBeNull();
  });

  it('a TV lendo o quadro não grava "último uso" nem renova a linha dela (ERR-235)', async () => {
    const s = await cenario();
    const [antes] = await q(`select updated_at, ultimo_uso_em, ultimo_ping from equipamento where id = $1`, [s.tv]);
    const tela = await equip.validarTela(s.tv, s.segredo);
    const ctrl = new TelaSenhasPublicoController(svc, { ativo: async () => true } as any);
    await ctrl.quadro(tela);
    await ctrl.quadro(tela);
    const [depois] = await q(`select updated_at, ultimo_uso_em, ultimo_ping from equipamento where id = $1`, [s.tv]);
    expect(depois).toEqual(antes);
  });

  it('KDS desligado na loja: a rota da TV responde 403 com o motivo (e não o quadro)', async () => {
    const s = await cenario();
    const tela = await equip.validarTela(s.tv, s.segredo);
    const ctrl = new TelaSenhasPublicoController(svc, { ativo: async () => false } as any);
    await expect(ctrl.quadro(tela)).rejects.toThrow(/KDS está desligado/);
  });

  // ── Auditoria do KDS, rodada 2 (29/11/2026) ──

  // KDS-R1-33: bastava QUALQUER loja da empresa ter o servidor ligado para a nuvem travar os ajustes de TODAS as TVs.
  it('KDS-R1-33: o servidor ligado na OUTRA filial não trava os ajustes da TV desta (o desta, sim)', async () => {
    const s = await cenario();
    const existe = (await q(`select to_regclass('edge_heartbeat') as t`))[0].t;
    if (!existe) return console.warn('tela-senhas.spec: banco sem edge_heartbeat — KDS-R1-33 não conferido aqui');
    const ehEdge = process.env.EDGE_MODE;
    delete process.env.EDGE_MODE;
    try {
      await q(`insert into edge_heartbeat (tenant_id, unidade_id, recebido_em) values ($1, $2, now())`, [s.t, s.outra]);
      await expect(svc.salvarAjustes(s.t, s.tv, { prontoMin: 5 })).resolves.toMatchObject({ prontoMin: 5 });
      await q(`insert into edge_heartbeat (tenant_id, unidade_id, recebido_em) values ($1, $2, now())`, [s.t, s.u]);
      await expect(svc.salvarAjustes(s.t, s.tv, { prontoMin: 15 })).rejects.toBeInstanceOf(ForbiddenException);
    } finally {
      if (ehEdge !== undefined) process.env.EDGE_MODE = ehEdge;
    }
  });

  // KDS-R1-32: o salvar gravava o tempo E o aviso juntos, com o valor lido — o campo que ninguém mudou era regravado
  // (a aba que mudou só o aviso devolvia o tempo antigo). Agora só a coluna do campo que mudou é gravada.
  it('KDS-R1-32: salvar só o aviso não grava o tempo (a coluna dele continua como estava)', async () => {
    const s = await cenario();
    await svc.salvarAjustes(s.t, s.tv, { som: false });
    const [empresa] = await q(`select tela_pronto_min, tela_som from kds_cor_config where tenant_id = $1 and unidade_id is null`, [s.t]);
    expect(empresa).toEqual({ tela_pronto_min: null, tela_som: false });
    await svc.salvarAjustes(s.t, s.tv, { prontoMin: 15 });
    await svc.salvarAjustes(s.t, s.tv, { som: true });
    expect(await svc.ajustesDaLoja(s.t, s.u)).toEqual({ prontoMin: 15, som: true });
  });

  // De passagem do KDS-R1-32: duas abas mudando tamanhos DIFERENTES da mesma TV — a 2ª mandava os três e devolvia o da 1ª.
  it('KDS-R1-32 (tamanhos): cada aba grava só o tamanho que mudou — as duas mudanças ficam, também ao mesmo tempo', async () => {
    const s = await cenario();
    expect((await svc.salvarAjustes(s.t, s.tv, { tamanhos: { pronto: 130 } })).tamanhos).toEqual({ pronto: 130, preparando: 100, titulos: 100 });
    // a 2ª aba (aberta antes) muda só "Preparando": o 130 da 1ª fica, e a resposta já traz os dois
    expect((await svc.salvarAjustes(s.t, s.tv, { tamanhos: { preparando: 80 } })).tamanhos).toEqual({ pronto: 130, preparando: 80, titulos: 100 });
    // ao mesmo tempo: uma conexão segura a TV, os dois salvares esperam atrás dela e gravam um depois do outro
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`select 1 from equipamento where id = $1 for update`, [s.tv]);
      const um = svc.salvarAjustes(s.t, s.tv, { tamanhos: { titulos: 120 } });
      const dois = svc.salvarAjustes(s.t, s.tv, { tamanhos: { pronto: 150 } });
      // os dois PRESOS atrás desta conexão (V72: pelo pid dela, não um tempo fixo)
      const pid = (await c.query('select pg_backend_pid() as pid')).rows[0].pid;
      for (let i = 0; i < 400; i++) {
        // o 1º espera esta conexão; o 2º pode esperar o 1º (fila da mesma linha)
        const [{ n }] = await q(
          `with presos as (select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid)))
           select ((select count(*) from presos)
                 + (select count(*) from pg_stat_activity a
                     where exists (select 1 from presos p where p.pid = any(pg_blocking_pids(a.pid)))))::int as n`,
          [pid],
        );
        if (n >= 2) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      await c.query('commit');
      await Promise.all([um, dois]);
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    const [tv] = await q(`select tela_tamanhos from equipamento where id = $1`, [s.tv]);
    expect(tv.tela_tamanhos).toEqual({ pronto: 150, preparando: 80, titulos: 120 });
  });

  // Decisão do dono ("Tempo e som da TV", a recomendada): separar o efetivo da loja do valor da rede. A loja com valor
  // próprio: salvar muda a LOJA (antes gravava na rede e a TV continuava igual); a gaveta mostra de onde cada um vem.
  it('decisão: o ajuste vale de onde vem — loja com valor próprio recebe o salvar; a gaveta mostra a origem e a rede', async () => {
    const s = await cenario();
    await q(`insert into kds_cor_config (tenant_id, unidade_id, tela_pronto_min) values ($1, $2, 20)`, [s.t, s.u]);
    expect(await svc.ajustesDaTela(s.t, s.tv)).toMatchObject({
      prontoMin: 20,
      som: true,
      origem: { prontoMin: 'loja', som: 'padrao' },
      daRede: { prontoMin: 10, som: true },
    });
    await svc.salvarAjustes(s.t, s.tv, { prontoMin: 5 });
    expect(await svc.ajustesDaLoja(s.t, s.u)).toEqual({ prontoMin: 5, som: true }); // a TV desta loja muda
    expect(await svc.ajustesDaLoja(s.t, s.outra)).toEqual({ prontoMin: 10, som: true }); // a rede não
    const [loja] = await q(`select tela_pronto_min from kds_cor_config where tenant_id = $1 and unidade_id = $2`, [s.t, s.u]);
    expect(loja.tela_pronto_min).toBe(5);
    // O aviso vem do padrão: salvar grava na rede (a linha da loja não ganha o aviso).
    await svc.salvarAjustes(s.t, s.tv, { som: false });
    expect((await svc.ajustesDaTela(s.t, s.tv)).origem).toEqual({ prontoMin: 'loja', som: 'rede' });
    expect(await svc.ajustesDaLoja(s.t, s.outra)).toEqual({ prontoMin: 10, som: false });
  });

  // KDS-R1-34: a TV formatava a hora no fuso do APARELHO; o quadro manda o da loja.
  it('KDS-R1-34: o quadro leva o fuso cadastrado da loja (sem fuso, o da operação)', async () => {
    const s = await cenario();
    await q(`update unidade set timezone = 'America/Manaus' where id = $1`, [s.u]);
    expect((await svc.quadro(await telaDe(s.t, s.tv))).fuso).toBe('America/Manaus');
    expect(await svc.fusoDaLoja(s.t, null)).toBe('America/Sao_Paulo');
  });

  // KDS-R1-14 (V70): toda recusa fazia a TV apagar a credencial; o motivo em `code` separa "revogada" do resto.
  it('KDS-R1-14: a recusa diz o motivo — só a TV revogada recebe TERMINAL_REVOGADO', async () => {
    const s = await cenario();
    const guard = new TelaSenhasGuard(equip);
    const ctx = (id: string, segredo: string) =>
      ({ switchToHttp: () => ({ getRequest: () => ({ headers: { 'x-tela-id': id, 'x-tela-segredo': segredo } }) }) }) as any;
    const recusa = async (id: string, segredo: string) => {
      try {
        await guard.canActivate(ctx(id, segredo));
      } catch (e: any) {
        expect(e).toBeInstanceOf(UnauthorizedException);
        return e.getResponse()?.code;
      }
      throw new Error('passou');
    };
    expect(await recusa(randomUUID(), 'qualquer')).toBe('TERMINAL_NAO_RECONHECIDO'); // não existe aqui (servidor novo)
    expect(await recusa(s.tv, 'segredo-errado')).toBe('TERMINAL_NAO_RECONHECIDO');
    await expect(guard.canActivate(ctx(s.tv, s.segredo))).resolves.toBe(true);
    await q(`update equipamento set ativo = false, revogado_em = now() where id = $1`, [s.tv]);
    expect(await recusa(s.tv, s.segredo)).toBe('TERMINAL_REVOGADO');
  });
});
