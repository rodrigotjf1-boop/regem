import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { AtendimentoService } from './atendimento.service';
import { PedidoDoCasoService } from './pedido-do-caso.service';
import { abrirChamadoPeloRobo, clienteRespondeu, posicaoDeUmCaso, posicaoNaFila } from './abrir-chamado';
import { conferirMensagensSeguidas, sinaisConferidosPeloRegem, somarAFalaDelicada } from './sinais-do-caso';
import { impacienteNaEntrada } from './impaciente';
import { compararNaFila } from './fila';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { TRIAGEM_PADRAO, casoDaLinha, nivelAgora, nivelAgoraSql, sinal, type AjustesDaTriagem } from '../../common/triagem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A FILA DA CENTRAL DE ATENDIMENTO (Onda 1, mig 350 — protótipo aprovado pelo dono em 02/11/2026), contra o Postgres
// real: a ordem e as contagens são SQL, a chave do telefone é SQL e o "hoje" é o da operação (ERR-120).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('atendimento-fila-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

// A equipe do "Passar" lê a situação do app de atendimento (mig 353), que mora só na nuvem: o teste aplica as migrations
// (o banco do CI é o de uma loja — ERR-329).
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

descrever('fila da central de atendimento (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: AtendimentoService;
  const avisos: any[] = [];
  const auditoria: any[] = [];
  const T = randomUUID();
  let lojaA: string;
  let lojaB: string;
  let ana: string; // gerente
  let bruno: string; // execução
  let carla: string; // bloqueada
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const gerente = () => ({ tenantId: T, colaboradorId: ana, categoria: 'gerente' }) as any;
  const atendente = () => ({ tenantId: T, colaboradorId: bruno, categoria: 'execucao' }) as any;
  const emitir = (ev: string, p: any) => avisos.push({ ev, p });

  const chamado = async (extra: Record<string, unknown> = {}) => {
    const c = {
      tipo: 'humano',
      telefone: null,
      prioridade: 'normal',
      unidade_id: lojaA,
      criado_em: new Date(Date.now() - 600_000),
      prazo_em: null,
      responsavel_id: null,
      aguardando_desde: null,
      canal: 'whatsapp',
      status: 'aberto',
      ...extra,
    } as any;
    const js = (v: unknown) => (v == null ? null : JSON.stringify(v));
    const [{ id }] = await q(
      `insert into atendimento_chamado (tenant_id, unidade_id, tipo, telefone, prioridade, criado_em, prazo_em,
                                        responsavel_id, aguardando_desde, canal, status, resolvido_em,
                                        nivel, nivel_ia, sinais, nivel_desde, nivel_manual, pego_em, detalhe)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) returning id`,
      [T, c.unidade_id, c.tipo, c.telefone, c.prioridade, c.criado_em, c.prazo_em, c.responsavel_id, c.aguardando_desde,
        c.canal, c.status, c.resolvido_em ?? null, c.nivel ?? null, c.nivel_ia ?? null, js(c.sinais), c.nivel_desde ?? null,
        js(c.nivel_manual), c.pego_em ?? null, js(c.detalhe)],
    );
    return id as string;
  };

  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    // A 379 (horário da equipe): a fila lê o ajuste da equipe para a faixa (ERR-273 — a lista das migrations acompanha).
    for (const m of ['342_robo_pausa_e_config.sql', '353_app_atendimento.sql', '379_horario_da_equipe.sql']) await aplicar(m);
    svc = new AtendimentoService(db, { emit: emitir } as any, {} as any, { registrar: async (e: any) => void auditoria.push(e) } as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste fila de atendimento')`, [T]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    [{ id: ana }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Ana') returning id`, [T]);
    [{ id: bruno }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bruno') returning id`, [T]);
    [{ id: carla }] = await q(`insert into colaborador (tenant_id, nome, status) values ($1, 'Carla', 'bloqueado') returning id`, [T]);
  });
  afterAll(async () => {
    if (!pool) return;
    await q(`delete from atendimento_chamado where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from delivery_config where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from pedido_externo where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from pedido_repetido_ok where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from colaborador where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from unidade where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });
  beforeEach(async () => {
    avisos.length = 0;
    auditoria.length = 0;
    await q(`delete from atendimento_chamado where tenant_id = $1`, [T]);
    await q(`delete from delivery_config where tenant_id = $1`, [T]);
  });

  it('a ordem do banco é a da regra (triagem: o prazo e o urgente pesam no nível; dentro dele, quem espera há mais tempo) — e a posição', async () => {
    const agora = Date.now();
    const novo = await chamado({ criado_em: new Date(agora - 60_000) });
    const velho = await chamado({ criado_em: new Date(agora - 900_000) });
    const urgente = await chamado({ prioridade: 'urgente', criado_em: new Date(agora - 30_000) });
    const prazoLongo = await chamado({ canal: '99food', prazo_em: new Date(agora + 600_000) });
    const prazoCurto = await chamado({ canal: 'ifood', prazo_em: new Date(agora + 120_000) });
    const comAna = await chamado({ responsavel_id: ana, criado_em: new Date(agora - 1_200_000) });

    const { casos, eu } = await svc.fila(gerente(), null);
    expect(eu).toBe(ana); // quem pediu a fila (a tela marca "Comigo" sem ler o token)
    expect(casos.map((c: any) => c.id)).toEqual([prazoCurto, prazoLongo, urgente, comAna, velho, novo]);
    // a mesma ordem da regra pura (o app e a tela usam a regra; o banco, o SQL)
    expect([...casos].sort(compararNaFila).map((c: any) => c.id)).toEqual(casos.map((c: any) => c.id));
    const pos = Object.fromEntries(casos.map((c: any) => [c.id, c.posicao]));
    expect(pos).toEqual({ [prazoCurto]: null, [prazoLongo]: null, [urgente]: 1, [comAna]: null, [velho]: 2, [novo]: 3 });
    const doAna = casos.find((c: any) => c.id === comAna);
    expect(doAna).toMatchObject({ responsavelNome: 'Ana', situacao: 'com_alguem' });
  });

  it('a loja em uso vê os seus casos e os sem loja (o robô atende a empresa toda); o presidente na rede vê todos', async () => {
    const daA = await chamado({ unidade_id: lojaA });
    const daB = await chamado({ unidade_id: lojaB });
    const semLoja = await chamado({ unidade_id: null });
    const ids = async (u: string | null) => (await svc.fila(gerente(), u)).casos.map((c: any) => c.id).sort();
    expect(await ids(lojaA)).toEqual([daA, semLoja].sort());
    expect(await ids(lojaB)).toEqual([daB, semLoja].sort());
    expect(await ids(null)).toEqual([daA, daB, semLoja].sort());
  });

  it('as contagens vêm do banco: abertos, com prazo, na fila, comigo, aguardando e resolvidos hoje', async () => {
    await chamado({});
    await chamado({ prazo_em: new Date(Date.now() + 300_000), canal: 'ifood' });
    await chamado({ responsavel_id: ana });
    await chamado({ responsavel_id: bruno, aguardando_desde: new Date() });
    await chamado({ status: 'resolvido', resolvido_em: new Date() });
    await chamado({ status: 'resolvido', resolvido_em: new Date(Date.now() - 3 * 86_400_000) }); // de outro dia
    const { contagens } = await svc.fila(gerente(), null);
    // paraAbertura (mig 379): os recados que esperam a equipe — nenhum aqui; paraOResponsavel (mig 381): idem
    expect(contagens).toEqual({ abertos: 4, comPrazo: 1, naFila: 1, comigo: 1, aguardando: 1, resolvidosHoje: 1, paraAbertura: 0, paraOResponsavel: 0 });
  });

  it('"resolvidos hoje" é o dia da operação mesmo com a sessão do banco em outro fuso (V46)', async () => {
    const hoje = await chamado({ status: 'resolvido', resolvido_em: new Date() });
    await chamado({ status: 'resolvido', resolvido_em: new Date(Date.now() - 2 * 86_400_000) });
    // ontem às 23h no relógio da operação: é de ONTEM, mesmo que no fuso da sessão (UTC na nuvem) já seja "hoje"
    const [{ ontem23 }] = await q(
      `select (date_trunc('day', now() at time zone 'America/Sao_Paulo') - interval '1 hour') at time zone 'America/Sao_Paulo' as ontem23`,
    );
    await chamado({ status: 'resolvido', resolvido_em: ontem23 });
    const fusoTokio = new Pool({ connectionString: URL_PG, options: '-c timezone=Asia/Tokyo' });
    try {
      const outro = new AtendimentoService(drizzle(fusoTokio, { schema }) as any, { emit: () => true } as any, {} as any);
      const lista = await outro.resolvidosHoje(gerente(), null);
      expect(lista.map((c: any) => c.id)).toEqual([hoje]);
    } finally {
      await fusoTokio.end();
    }
  });

  it('pegar: só um pega; repetir não muda a hora; o outro ouve quem pegou; resolvido não se pega', async () => {
    const id = await chamado({});
    const r = await svc.pegar(gerente(), id);
    expect(r).toMatchObject({ ok: true, responsavelId: ana });
    const [{ pego_em: primeira }] = await q(`select pego_em from atendimento_chamado where id = $1`, [id]);
    await svc.pegar(gerente(), id);
    const [{ pego_em: segunda }] = await q(`select pego_em from atendimento_chamado where id = $1`, [id]);
    expect(new Date(segunda).getTime()).toBe(new Date(primeira).getTime());
    await expect(svc.pegar(atendente(), id)).rejects.toThrow('Ana já pegou este caso.');
    expect(avisos.filter((a) => a.ev === 'atendimento.mudou').length).toBe(2);

    const feito = await chamado({ status: 'resolvido', resolvido_em: new Date() });
    await expect(svc.pegar(gerente(), feito)).rejects.toThrow('Este caso já foi resolvido.');
    await expect(svc.pegar(gerente(), randomUUID())).rejects.toThrow('Caso não encontrado.');
  });

  it('pegar ao mesmo tempo: a gravação é condicional, um só fica com o caso', async () => {
    const id = await chamado({});
    const r = await Promise.allSettled([svc.pegar(gerente(), id), svc.pegar(atendente(), id)]);
    expect(r.filter((x) => x.status === 'fulfilled').length).toBe(1);
    const [{ responsavel_id }] = await q(`select responsavel_id from atendimento_chamado where id = $1`, [id]);
    expect([ana, bruno]).toContain(responsavel_id);
  });

  it('passar: para quem está ativo, ou de volta para a fila; fica na auditoria; a execução não tira o caso de outra pessoa', async () => {
    const id = await chamado({});
    await svc.passar(gerente(), id, { para: bruno });
    expect((await q(`select responsavel_id, pego_em from atendimento_chamado where id = $1`, [id]))[0]).toMatchObject({
      responsavel_id: bruno,
    });
    expect(auditoria[0]).toMatchObject({ acao: 'passou_caso', entidadeId: id, detalhe: { de: null, para: bruno } });

    await expect(svc.passar(gerente(), id, { para: carla })).rejects.toThrow('Essa pessoa não está ativa na equipe.');
    await expect(svc.passar(gerente(), id, { para: 'nao-e-id' })).rejects.toThrow('Escolha para quem passar o caso.');

    const daAna = await chamado({ responsavel_id: ana });
    await expect(svc.passar(atendente(), daAna, { para: bruno })).rejects.toThrow('Só a gestão passa o caso de outra pessoa.');

    await svc.passar(gerente(), id, { para: null });
    expect((await q(`select responsavel_id, pego_em from atendimento_chamado where id = $1`, [id]))[0]).toEqual({
      responsavel_id: null,
      pego_em: null,
    });
    expect(auditoria[1]).toMatchObject({ acao: 'devolveu_caso_para_fila', detalhe: { de: bruno, para: null } });
  });

  it('aguardar o cliente: quem marca fica com o caso; o cliente responde no WhatsApp e o caso volta para a fila', async () => {
    const id = await chamado({ telefone: '21987654321' });
    await expect(svc.aguardar(gerente(), id, {})).rejects.toThrow('Informe "aguardando" (true ou false).');
    await svc.aguardar(gerente(), id, { aguardando: true });
    let [c] = await q(`select responsavel_id, aguardando_desde from atendimento_chamado where id = $1`, [id]);
    expect(c.responsavel_id).toBe(ana);
    expect(c.aguardando_desde).not.toBeNull();
    expect((await svc.fila(gerente(), null)).casos[0]).toMatchObject({ id, situacao: 'aguardando' });

    avisos.length = 0;
    // o cliente responde com o número em outro formato (com 55): a chave do telefone acha o caso
    expect(await clienteRespondeu(db, emitir, T, '5521987654321')).toBe(1);
    [c] = await q(`select responsavel_id, aguardando_desde from atendimento_chamado where id = $1`, [id]);
    expect(c).toEqual({ responsavel_id: ana, aguardando_desde: null });
    expect(avisos).toEqual([{ ev: 'atendimento.mudou', p: { tenantId: T, id, motivo: 'cliente_respondeu' } }]);
    // de novo: não há o que voltar
    expect(await clienteRespondeu(db, emitir, T, '21987654321')).toBe(0);
  });

  it('o cliente que responde nunca derruba a entrada da mensagem', async () => {
    expect(await clienteRespondeu({} as any, emitir, T, '21987654321')).toBe(0);
    expect(await clienteRespondeu(db, emitir, T, null)).toBe(0);
  });

  it('resolver tira o "aguardando" e avisa a tela', async () => {
    const id = await chamado({ responsavel_id: ana, aguardando_desde: new Date() });
    await svc.resolver(T, id, ana);
    expect((await q(`select status, aguardando_desde from atendimento_chamado where id = $1`, [id]))[0]).toEqual({
      status: 'resolvido',
      aguardando_desde: null,
    });
    expect(avisos.some((a) => a.ev === 'atendimento.mudou' && a.p.id === id && a.p.motivo === 'resolveu')).toBe(true);
  });

  it('a equipe do "Passar": só quem está ativo, da loja em uso ou sem loja, com a marca de quem pergunta', async () => {
    const [{ id: daB }] = await q(`insert into colaborador (tenant_id, nome, unidade_id) values ($1, 'Davi da B', $2) returning id`, [T, lojaB]);
    try {
      const nomes = async (u: string | null) => (await svc.equipe(gerente(), u)).map((p: any) => p.nome);
      expect(await nomes(lojaA)).toEqual(['Ana', 'Bruno']); // Carla está bloqueada; Davi é da loja B
      expect(await nomes(null)).toEqual(['Ana', 'Bruno', 'Davi da B']);
      expect((await svc.equipe(gerente(), null)).find((p: any) => p.eu)?.nome).toBe('Ana');
      // Quem está no app agora vem com a situação ("Bruno · ocupado: caixa"); quem parou de avisar há mais de 3 min, não.
      expect((await svc.equipe(gerente(), lojaA)).every((p: any) => p.presenca === null)).toBe(true);
      await q(
        `insert into atendimento_presenca (colaborador_id, tenant_id, estado, motivo, atualizado_em)
         values ($1, $3, 'ocupado', 'caixa', now()), ($2, $3, 'disponivel', null, now() - interval '4 minutes')`,
        [bruno, ana, T],
      );
      const porNome = Object.fromEntries((await svc.equipe(gerente(), lojaA)).map((p: any) => [p.nome, p.presenca]));
      expect(porNome).toEqual({ Ana: null, Bruno: { estado: 'ocupado', motivo: 'caixa' } });
    } finally {
      await q(`delete from atendimento_presenca where tenant_id = $1`, [T]);
      await q(`delete from colaborador where id = $1`, [daB]);
    }
  });

  it('o chamado do robô nasce do canal WhatsApp; o chamado antigo (sem canal) mostra o canal do pedido', async () => {
    const r: any = await abrirChamadoPeloRobo(db, emitir, T, null, { tipo: 'humano', telefone: '21912345678' });
    expect((await q(`select canal from atendimento_chamado where id = $1`, [r.id]))[0].canal).toBe('whatsapp');

    const [{ id: ped }] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, display_id)
       values ($1, $2, 'ifood', 'delivery', '[]', 10, 'confirmado', '4521') returning id`,
      [T, lojaA],
    );
    const antigo = await chamado({ canal: null, tipo: 'cancelamento' });
    await q(`update atendimento_chamado set pedido_id = $2 where id = $1`, [antigo, ped]);
    const caso = (await svc.fila(gerente(), null)).casos.find((c: any) => c.id === antigo);
    expect(caso).toMatchObject({ canal: 'ifood', pedidoNaPlataforma: '4521', pedidoStatus: 'confirmado' });
  });

  // ── A TRIAGEM (mig 534; Q2 aprovada pelo dono em 01/12/2026) ──────────────────────────────────────────────────────────
  const comNome = (u: any, nome: string) => ({ ...u, nome });
  const supervisao = () => ({ tenantId: T, colaboradorId: bruno, categoria: 'supervisao', nome: 'Bruno' }) as any;

  it('triagem (V74): o nível de agora em SQL é o MESMO do TS em centenas de casos e cinco jeitos de ajustar', async () => {
    const agora = new Date(Math.floor(Date.now() / 60_000) * 60_000); // minuto exato: os limites caem em cima do alvo
    const em = (m: number) => new Date(agora.getTime() + m * 60_000);
    let semente = 20261201;
    const sorte = <V>(l: V[]): V => {
      semente = (semente * 1103515245 + 12345) % 2147483648;
      return l[(semente >>> 8) % l.length];
    };
    const SINAIS_GRAVADOS = [
      null,
      null,
      [{ codigo: 'cliente_irritado', nivel: 2, texto: 'Cliente irritado' }],
      [{ codigo: 'inventado', nivel: 1 }], // código que não existe: não pesa
      [{ codigo: 'problema_depois_da_entrega', nivel: 1 }], // o número gravado errado: vale o do catálogo (3)
      { x: 1 }, // não é lista
      [{ codigo: 'reacao_alergica', nivel: 1 }, { codigo: 'cliente_irritado', nivel: 2 }],
    ];
    for (let i = 0; i < 320; i++) {
      const criado = -sorte([0, 1, 5, 14, 15, 16, 29, 30, 31, 44, 45, 46, 60, 120, 121, 239, 240, 241, 600]);
      const desde = sorte<number | null>([null, null, Math.min(0, criado + 3), Math.min(0, criado + 10)]);
      const inicio = desde ?? criado;
      const estado = sorte(['fila', 'fila', 'pego', 'pego_antes', 'aguardando', 'com_alguem_sem_marca', 'aguardando_com_alguem']);
      const marca = em(Math.min(0, inicio + sorte([1, 10, 31, 50])));
      await chamado({
        tipo: sorte(['humano', 'mudanca', 'avaliacao', 'erro', 'outro', 'vaga', 'fora_da_area']),
        prioridade: sorte(['normal', 'normal', 'urgente']),
        nivel: sorte([null, null, 1, 2, 3, 4, 5]),
        sinais: sorte(SINAIS_GRAVADOS),
        criado_em: em(criado),
        nivel_desde: desde == null ? null : em(desde),
        prazo_em: sorte([null, null, null, 3, 5, 10, 15, 16, 30, -2].map((m) => (m == null ? null : em(m)))),
        responsavel_id: ['pego', 'com_alguem_sem_marca', 'aguardando_com_alguem'].includes(estado) ? ana : null,
        pego_em: estado === 'pego' ? marca : estado === 'pego_antes' ? em(inicio - 1) : null,
        aguardando_desde: estado === 'aguardando' || estado === 'aguardando_com_alguem' ? marca : null,
        nivel_manual: sorte([null, null, { sinais: ['prazo_15'] }, { sinais: ['prazo_5'] }, { sinais: 'x' }]),
        detalhe: sorte([null, null, { recado: { ate: em(criado + 20).toISOString() } }, { recado: { ate: em(30).toISOString() } }, { recado: { ate: 'ontem' } }]),
      });
    }
    const linhas = await db.select().from(schema.atendimentoChamado).where(eq(schema.atendimentoChamado.tenantId, T));
    expect(linhas).toHaveLength(320);
    const AJUSTES: AjustesDaTriagem[] = [
      TRIAGEM_PADRAO,
      { ...TRIAGEM_PADRAO, teto: 1 },
      { ...TRIAGEM_PADRAO, subir: false },
      { ...TRIAGEM_PADRAO, alvos: { 2: 3, 3: 10, 4: 20, 5: 120 } },
      { ...TRIAGEM_PADRAO, teto: 1, alvos: { 2: 15, 3: 60, 4: 180, 5: 240 } },
    ];
    for (const a of AJUSTES) {
      const r: any = await db.execute(sql`select c.id, ${nivelAgoraSql('c', agora, a)} as n from atendimento_chamado c where c.tenant_id = ${T}`);
      const doSql = Object.fromEntries((r.rows ?? r).map((x: any) => [x.id, Number(x.n)]));
      const doTs = Object.fromEntries(linhas.map((l: any) => [l.id, nivelAgora(casoDaLinha(l), agora, a).nivel]));
      expect(doSql).toEqual(doTs);
      // a amostra passa pelos cinco níveis (o teste não compara só casos parados)
      expect(new Set(Object.values(doTs)).size).toBe(5);
    }
  });

  it('triagem: a fila pelo nível de agora e, dentro dele, quem espera há mais tempo (Q-3); a posição dita ao cliente é a mesma', async () => {
    const agora = Date.now();
    const min = (m: number) => new Date(agora + m * 60_000);
    const avaliacao = await chamado({ tipo: 'avaliacao', criado_em: min(-300) }); // Não urgente "no dia": não sobe
    const mudanca = await chamado({ tipo: 'mudanca', criado_em: min(-2) }); // Urgente pelo tipo
    const esperou = await chamado({ tipo: 'humano', criado_em: min(-40) }); // Pouco urgente → Urgente depois de 30 min
    const irritado = await chamado({ prioridade: 'urgente', criado_em: min(-1) }); // Muito urgente
    const disputa = await chamado({ canal: 'ifood', prazo_em: min(3), criado_em: min(-1) }); // Imediato pelo prazo
    const novo = await chamado({ tipo: 'humano', criado_em: min(-1) }); // Pouco urgente

    const { casos } = await svc.fila(gerente(), lojaA);
    expect(casos.map((c: any) => c.id)).toEqual([disputa, irritado, esperou, mudanca, novo, avaliacao]);
    expect(casos.map((c: any) => [c.triagem.nivel, c.triagem.nome])).toEqual([
      [1, 'Imediato'],
      [2, 'Muito urgente'],
      [3, 'Urgente'],
      [3, 'Urgente'],
      [4, 'Pouco urgente'],
      [5, 'Não urgente'],
    ]);
    expect(casos.find((c: any) => c.id === esperou).triagem).toMatchObject({ base: 4, subiuPelaEspera: 1, ia: null });
    expect(casos.find((c: any) => c.id === disputa).triagem.sinais.map((s: any) => s.codigo)).toEqual(['prazo_5']);
    expect([...casos].sort(compararNaFila).map((c: any) => c.id)).toEqual(casos.map((c: any) => c.id));
    // a posição: quem espera uma pessoa (a disputa tem o relógio dela); a mesma conta na tela e no que o robô diz
    const pos = Object.fromEntries(casos.map((c: any) => [c.id, c.posicao]));
    expect(pos).toEqual({ [disputa]: null, [irritado]: 1, [esperou]: 2, [mudanca]: 3, [novo]: 4, [avaliacao]: 5 });
    for (const id of [irritado, esperou, mudanca, novo, avaliacao]) expect((await posicaoNaFila(db, T, id)).posicao).toBe(pos[id]);
  });

  it('triagem: o robô propõe o nível e o porquê; vale o maior com os sinais; a soma só sobe', async () => {
    const tel = '21955554444';
    const r: any = await abrirChamadoPeloRobo(db, emitir, T, lojaA, { tipo: 'humano', telefone: tel, nivel: 4, nivelMotivo: 'quer saber do troco' } as any);
    expect((await q(`select nivel, nivel_ia, nivel_ia_motivo, sinais from atendimento_chamado where id = $1`, [r.id]))[0]).toEqual({
      nivel: 4, nivel_ia: 4, nivel_ia_motivo: 'quer saber do troco', sinais: null,
    });
    // a IA calma não baixa o sinal: o cliente irritado pede Muito urgente
    avisos.length = 0;
    await abrirChamadoPeloRobo(db, emitir, T, lojaA, { tipo: 'humano', telefone: tel, prioridade: 'urgente', nivel: 5 } as any);
    const [depois] = await q(`select nivel, nivel_ia, sinais from atendimento_chamado where id = $1`, [r.id]);
    expect(depois.nivel).toBe(2);
    expect(depois.sinais.map((s: any) => s.codigo)).toEqual(['cliente_irritado']);
    expect(avisos.map((a) => a.ev)).toContain('atendimento.novo'); // subiu: a tela é avisada de novo
    // a soma nunca baixa
    await abrirChamadoPeloRobo(db, emitir, T, lojaA, { tipo: 'humano', telefone: tel, nivel: 5 } as any);
    expect((await q(`select nivel from atendimento_chamado where id = $1`, [r.id]))[0].nivel).toBe(2);
  });

  it('triagem — mudar o nível (TR-5): motivo sempre; sobe qualquer um; descer abaixo dos sinais só gerente e presidente; 409 se mudou no meio', async () => {
    const tel = '21966663333';
    const r: any = await abrirChamadoPeloRobo(db, emitir, T, lojaA, { tipo: 'humano', telefone: tel, prioridade: 'urgente' } as any);
    const id = r.id as string;
    await expect(svc.mudarNivel(supervisao(), id, { nivel: 4, motivo: '' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.mudarNivel(supervisao(), id, { nivel: 2, motivo: 'já está' })).rejects.toBeInstanceOf(BadRequestException);
    // a supervisão não desce abaixo do que os sinais pedem (Muito urgente): no SERVIDOR
    await expect(svc.mudarNivel(supervisao(), id, { nivel: 4, motivo: 'cliente se acalmou' })).rejects.toBeInstanceOf(ForbiddenException);
    expect((await q(`select nivel, nivel_manual from atendimento_chamado where id = $1`, [id]))[0]).toEqual({ nivel: 2, nivel_manual: null });
    // o diálogo mostrou outro nível: 409 com o de agora
    await expect(svc.mudarNivel(comNome(gerente(), 'Ana'), id, { nivel: 4, motivo: 'x', visto: 3 })).rejects.toMatchObject({
      response: { code: 'NIVEL_MUDOU', triagem: { nivel: 2 } },
    });
    // a execução SOBE
    const subiu: any = await svc.mudarNivel({ ...atendente(), nome: 'Bruno' }, id, { nivel: 1, motivo: 'falou de alergia', visto: 2 });
    expect(subiu.triagem).toMatchObject({ nivel: 1, manual: { de: 2, para: 1, motivo: 'falou de alergia', porNome: 'Bruno' } });
    expect(auditoria.at(-1)).toMatchObject({ acao: 'subiu_nivel_do_caso', entidadeId: id, detalhe: { de: 2, para: 1, letras: 'falou de alergia'.length } });
    expect(auditoria.at(-1).detalhe).not.toHaveProperty('motivo'); // o que a pessoa escreveu fica no caso (`nivel_manual`)
    // o gerente DESCE abaixo dos sinais; a marca guarda os sinais que ele viu
    const desceu: any = await svc.mudarNivel(comNome(gerente(), 'Ana'), id, { nivel: 4, motivo: 'era dúvida do cardápio', visto: 1 });
    expect(desceu.triagem.nivel).toBe(4);
    expect((await q(`select nivel, nivel_manual -> 'sinais' as s from atendimento_chamado where id = $1`, [id]))[0]).toEqual({
      nivel: 4, s: ['cliente_irritado'],
    });
    expect(auditoria.at(-1)).toMatchObject({ acao: 'desceu_nivel_do_caso', detalhe: { de: 1, para: 4, sinais: ['cliente_irritado'] } });
    // o mesmo sinal que chega de novo não sobe; a proposta da IA também não; um sinal NOVO sobe
    await abrirChamadoPeloRobo(db, emitir, T, lojaA, { tipo: 'humano', telefone: tel, prioridade: 'urgente', nivel: 1 } as any);
    expect((await q(`select nivel from atendimento_chamado where id = $1`, [id]))[0].nivel).toBe(4);
    await abrirChamadoPeloRobo(db, emitir, T, lojaA, { tipo: 'humano', telefone: tel, sinais: [sinal('reacao_alergica')] } as any);
    expect((await q(`select nivel from atendimento_chamado where id = $1`, [id]))[0].nivel).toBe(1);
    // resolvido não muda
    await svc.resolver(T, id, ana);
    await expect(svc.mudarNivel(comNome(gerente(), 'Ana'), id, { nivel: 3, motivo: 'x' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('triagem — de volta para a fila (TR-4): o nível que a espera alcançou até o "Pegar" vira a base e o relógio recomeça', async () => {
    const agora = Date.now();
    const min = (m: number) => new Date(agora + m * 60_000);
    // esperou 35 min (Pouco urgente → Urgente aos 30) e foi pego; está com a Ana há 5 min — o relógio parou no "Pegar"
    const pegoTarde = await chamado({ criado_em: min(-40), responsavel_id: ana, pego_em: min(-5) });
    const pegoCedo = await chamado({ criado_em: min(-40), responsavel_id: ana, pego_em: min(-30) }); // pego aos 10 min
    const antes = (await svc.fila(gerente(), lojaA)).casos;
    expect(antes.find((c: any) => c.id === pegoTarde).triagem).toMatchObject({ nivel: 3, alvoEm: null });
    expect(antes.find((c: any) => c.id === pegoCedo).triagem).toMatchObject({ nivel: 4, alvoEm: null });
    await svc.passar(gerente(), pegoTarde, { para: null });
    await svc.passar(gerente(), pegoCedo, { para: null });
    const lidos = await q(`select id, nivel, nivel_desde > now() - interval '1 minute' as recomecou from atendimento_chamado where id = any($1)`, [[pegoTarde, pegoCedo]]);
    expect(Object.fromEntries(lidos.map((l: any) => [l.id, [l.nivel, l.recomecou]]))).toEqual({ [pegoTarde]: [3, true], [pegoCedo]: [4, true] });
    const depois = (await svc.fila(gerente(), lojaA)).casos;
    expect(depois.find((c: any) => c.id === pegoTarde).triagem).toMatchObject({ nivel: 3, base: 3, subiuPelaEspera: 0 });
  });

  it('triagem — os ajustes moram SÓ na linha da empresa (ERR-450): a da loja vence, a loja não ganha linha própria, a fila usa os da loja', async () => {
    // a empresa já tem o Delivery ajustado (a linha sem loja)
    await q(`insert into delivery_config (id, tenant_id, unidade_id, ativo, prep_delivery_min) values (gen_random_uuid(), $1, null, true, 33)`, [T]);
    await svc.salvarTriagem(gerente(), lojaA, { alvos: { 2: 3, 3: 5, 4: 10 } });
    const linhas = async () => q(`select unidade_id, ativo, prep_delivery_min, triagem from delivery_config where tenant_id = $1`, [T]);
    let l = await linhas();
    expect(l).toHaveLength(1); // nenhuma linha da loja nasceu
    expect(l[0]).toMatchObject({ unidade_id: null, ativo: true, prep_delivery_min: 33 });
    expect(l[0].triagem.lojas[lojaA].alvos).toEqual({ 2: 3, 3: 5, 4: 10, 5: 'dia' });
    expect((await svc.ajustesDaTriagem(gerente(), lojaA)).triagem.alvos[2]).toBe(3);
    expect((await svc.ajustesDaTriagem(gerente(), lojaB)).triagem.alvos[2]).toBe(5);
    // os da empresa: valem para a loja sem os seus; a loja com os seus continua com eles
    await svc.salvarTriagem(gerente(), null, { alvos: { 2: 4 }, subir: true });
    expect((await svc.ajustesDaTriagem(gerente(), lojaB)).triagem.alvos[2]).toBe(4);
    expect((await svc.ajustesDaTriagem(gerente(), lojaA)).triagem.alvos[2]).toBe(3);
    // recusa antes de gravar: nada muda
    await expect(svc.salvarTriagem(gerente(), lojaA, { alvos: { 3: 2 } })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.salvarTriagem(gerente(), lojaA, { subir: 'sim' })).rejects.toBeInstanceOf(BadRequestException);
    expect((await svc.ajustesDaTriagem(gerente(), lojaA)).triagem.alvos).toEqual({ 2: 3, 3: 5, 4: 10, 5: 'dia' });
    expect(auditoria.filter((a) => a.acao === 'mudou_ajustes_da_triagem')).toHaveLength(2);
    // a fila de cada loja usa os tempos dela: 12 min de espera é Urgente na loja A (alvo 10) e Pouco urgente na B (alvo 30)
    const naA = await chamado({ unidade_id: lojaA, criado_em: new Date(Date.now() - 12 * 60_000) });
    const naB = await chamado({ unidade_id: lojaB, criado_em: new Date(Date.now() - 12 * 60_000) });
    expect((await svc.fila(gerente(), lojaA)).casos.find((c: any) => c.id === naA).triagem.nivel).toBe(3);
    expect((await svc.fila(gerente(), lojaB)).casos.find((c: any) => c.id === naB).triagem.nivel).toBe(4);
    // a linha da loja que o Delivery cria copia a da empresa (com a triagem junto): o leitor a ignora
    await q(`insert into delivery_config (id, tenant_id, unidade_id, triagem) values (gen_random_uuid(), $1, $2, $3)`, [
      T, lojaA, JSON.stringify({ alvos: { 2: 15, 3: 60, 4: 180 } }),
    ]);
    expect((await svc.ajustesDaTriagem(gerente(), lojaA)).triagem.alvos[2]).toBe(3);
    // sem linha nenhuma: nasce só a da empresa (neutra), nunca a da loja
    await q(`delete from delivery_config where tenant_id = $1`, [T]);
    await svc.salvarTriagem(gerente(), lojaB, { alvos: { 2: 2 } });
    l = await linhas();
    expect(l.map((x: any) => x.unidade_id)).toEqual([null]);
    expect((await svc.ajustesDaTriagem(gerente(), lojaB)).triagem.alvos[2]).toBe(2);
  });

  it('triagem T1b — o Regem confere os sinais ao abrir: a alergia citada com o pedido na cozinha sobe; o pedido que saiu, não', async () => {
    const pedido = async (status: string) =>
      (
        await q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, display_id)
           values ($1, $2, 'cardapio', 'entrega', '[]', 10, $3, '77') returning id`,
          [T, lojaA, status],
        )
      )[0].id as string;
    const naCozinha = await pedido('confirmado');
    const saiu = await pedido('despachado');
    const abrir = (telefone: string, pedidoId: string) =>
      svc.abrirPeloRobo(T, lojaA, { tipo: 'humano', telefone, pedidoId, nivel: 4, mensagem: 'Motivo: o filho tem alergia a camarão' } as any);
    const a: any = await abrir('21977771111', naCozinha);
    const b: any = await abrir('21977772222', saiu);
    const lidos = Object.fromEntries((await q(`select id, nivel, sinais from atendimento_chamado where id = any($1)`, [[a.id, b.id]])).map((x: any) => [x.id, x]));
    expect(lidos[a.id].nivel).toBe(2); // a IA propôs Pouco urgente; o sinal pede Muito urgente — vale o maior
    expect(lidos[a.id].sinais.map((s: any) => s.codigo)).toEqual(['alergia_com_pedido']);
    expect(lidos[b.id]).toMatchObject({ nivel: 4, sinais: null });
    // o endereço novo de um pedido que já saiu (o caso nasce com o endereço)
    expect((await sinaisConferidosPeloRegem(db, T, { comEndereco: true, textos: [] })).map((s) => s.codigo)).toEqual(['endereco_na_rua']);
    // pedido que não existe / de outra empresa: nada (e nunca rejeita)
    expect(await sinaisConferidosPeloRegem(db, randomUUID(), { pedidoId: naCozinha, textos: ['alergia'] })).toEqual([]);
  });

  it('AG5 — a fala delicada sobe o nível pelo que o Regem lê, sem pedido e sem a IA propor; nos outros canais, depois de aberto', async () => {
    const abrir = (telefone: string, mensagem: string) => svc.abrirPeloRobo(T, lojaA, { tipo: 'humano', telefone, nivel: 4, mensagem } as any);
    const ids = [
      ((await abrir('21966661111', 'Motivo: passou mal depois de comer o X-Tudo')) as any).id,
      ((await abrir('21966662222', 'Motivo: cliente menor de idade pediu cerveja')) as any).id,
      ((await abrir('21966663333', 'Motivo: quer apagar os dados dele da loja')) as any).id,
      ((await abrir('21966664444', 'Motivo: passou mal o endereço, quer corrigir')) as any).id,
    ];
    const ler = async (id: string) => (await q(`select nivel, sinais from atendimento_chamado where id = $1`, [id]))[0] as any;
    expect((await Promise.all(ids.map(ler))).map((x) => [x.nivel, (x.sinais ?? []).map((s: any) => s.codigo)])).toEqual([
      [1, ['passou_mal']],
      [2, ['bebida_para_menor']],
      [4, ['dados_pessoais']],
      [4, []],
    ]);
    // O cliente com o caso aberto que conta depois que passou mal: soma ao mesmo caso e sobe.
    const somado: any = await abrir('21966664444', 'Motivo: agora disse que a filha passou mal');
    expect(somado.id).toBe(ids[3]);
    expect((await ler(ids[3])).nivel).toBe(1);

    // Direct, Messenger, comentário e chat: o caso já nasceu pelo caminho deles; o sinal soma e a tela toca de novo.
    const direto = await chamado({ tipo: 'instagram', canal: 'instagram' });
    const avisos: string[] = [];
    const emitir = (ev: string) => avisos.push(ev);
    await somarAFalaDelicada(db, emitir, T, direto, ['Motivo: quer trocar a bebida']);
    expect(avisos).toEqual([]);
    await somarAFalaDelicada(db, emitir, T, direto, ['Motivo: passou mal com o lanche']);
    expect(await ler(direto)).toMatchObject({ nivel: 1, sinais: [expect.objectContaining({ codigo: 'passou_mal' })] });
    await somarAFalaDelicada(db, emitir, T, direto, ['Motivo: passou mal com o lanche']); // repetir não toca de novo
    expect(avisos).toEqual(['atendimento.novo']);
    // De outra empresa, ou sem caso: nada, e nunca rejeita.
    await somarAFalaDelicada(db, emitir, randomUUID(), direto, ['passou mal']);
    await somarAFalaDelicada(db, emitir, T, undefined, ['passou mal']);
    expect(avisos).toHaveLength(1);
  });

  it('Q7 — o impaciente pela régua da TR-12 com os ajustes DA LOJA; o áudio só na loja que ligou (salvo na linha da empresa)', async () => {
    await q(`delete from delivery_config where tenant_id = $1`, [T]);
    const agora = new Date();
    const em = (s: number) => new Date(agora.getTime() + s * 1000);
    const conversa = [
      { direcao: 'entrada' as const, texto: 'oi', em: em(-50) },
      { direcao: 'entrada' as const, texto: '??', em: em(-20) },
    ];
    // padrão (3 em 2 min, sem áudio): duas não bastam
    expect(await impacienteNaEntrada(db, T, lojaA, conversa, agora)).toBeNull();
    // a loja A pede 2 e liga o áudio; a B fica no padrão (V59: a da loja vence a da empresa)
    await svc.salvarTriagem(gerente(), lojaA, { mensagensSeguidas: 2, impacienteEmAudio: true });
    expect(await impacienteNaEntrada(db, T, lojaA, conversa, agora)).toEqual({ seguidas: 2, audio: true });
    expect(await impacienteNaEntrada(db, T, lojaB, conversa, agora)).toBeNull();
    expect((await svc.ajustesDaTriagem(gerente(), lojaA)).triagem.impacienteEmAudio).toBe(true);
    expect((await svc.ajustesDaTriagem(gerente(), lojaB)).triagem.impacienteEmAudio).toBe(false);
    // V15: só verdadeiro ou falso
    await expect(svc.salvarTriagem(gerente(), lojaA, { impacienteEmAudio: 'sim' })).rejects.toBeInstanceOf(BadRequestException);
    await q(`delete from delivery_config where tenant_id = $1`, [T]);
  });

  it('triagem T1c — cobrança em dobro: o pedido e o seu repetido, os dois pagos antes, sem "São dois pedidos" — a marca da mig 360', async () => {
    const pago = async (repetidoDe: string | null, o: { status?: string; pagoOnline?: boolean } = {}) =>
      (
        await q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, display_id, pago_online, status_pagamento, repetido_de)
           values ($1, $2, 'ifood', 'entrega', '[]', 50, $3, '88', $4, 'na_entrega', $5) returning id`,
          [T, lojaA, o.status ?? 'confirmado', o.pagoOnline ?? true, repetidoDe],
        )
      )[0].id as string;
    const codigos = async (pedidoId: string) => (await sinaisConferidosPeloRegem(db, T, { pedidoId, textos: [] })).map((s) => s.codigo);
    const primeiro = await pago(null);
    const segundo = await pago(primeiro);
    // pelos dois lados da marca
    expect(await codigos(segundo)).toEqual(['cobranca_em_dobro']);
    expect(await codigos(primeiro)).toEqual(['cobranca_em_dobro']);
    // o Pix aprovado (pagos_online falso) também é pago antes
    await q(`update pedido_externo set pago_online = false, status_pagamento = 'aprovado' where id = $1`, [primeiro]);
    expect(await codigos(segundo)).toEqual(['cobranca_em_dobro']);
    // a equipe confirmou "São dois pedidos": nada
    await q(`insert into pedido_repetido_ok (id, tenant_id, pedido_id) values (gen_random_uuid(), $1, $2)`, [T, segundo]);
    expect(await codigos(segundo)).toEqual([]);
    expect(await codigos(primeiro)).toEqual([]);
    // um cancelado, ou um que paga na entrega: nada
    const terceiro = await pago(null);
    const cancelado = await pago(terceiro, { status: 'cancelado' });
    const naEntrega = await pago(terceiro, { pagoOnline: false });
    expect(await codigos(cancelado)).toEqual([]);
    expect(await codigos(naEntrega)).toEqual([]);
    expect(await codigos(terceiro)).toEqual([]);
    // o caso aberto pelo robô com o pedido em dobro nasce Imediato
    const quarto = await pago(null);
    const quinto = await pago(quarto);
    const r: any = await svc.abrirPeloRobo(T, lojaA, { tipo: 'humano', telefone: '21977773333', pedidoId: quinto, nivel: 4, mensagem: 'Motivo: cobraram duas vezes' } as any);
    const [c] = await q(`select nivel, sinais from atendimento_chamado where id = $1`, [r.id]);
    expect(c.nivel).toBe(1);
    expect(c.sinais.map((s: any) => s.codigo)).toEqual(['cobranca_em_dobro']);
  });

  it('triagem T1b — mensagens seguidas sem resposta (TR-12) com o caso aberto sobem para Muito urgente, uma vez; sem caso, nada', async () => {
    const tel = '21988883333';
    const r: any = await abrirChamadoPeloRobo(db, emitir, T, lojaA, { tipo: 'humano', telefone: tel, nivel: 4 } as any);
    const agora = new Date();
    const em = (s: number) => new Date(agora.getTime() + s * 1000);
    const tres = [
      { direcao: 'saida' as const, texto: 'Chamei a equipe', em: em(-100) },
      { direcao: 'entrada' as const, texto: 'oi?', em: em(-60) },
      { direcao: 'entrada' as const, texto: '??', em: em(-30) },
      { direcao: 'entrada' as const, texto: 'alguém?', em: em(-1) },
    ];
    let leu = 0;
    const ler = () => (leu++, tres);
    expect(await conferirMensagensSeguidas(db, emitir, T, '5521988883333', ler, agora)).toBe(true); // a chave do telefone
    const [c] = await q(`select nivel, sinais from atendimento_chamado where id = $1`, [r.id]);
    expect(c.nivel).toBe(2);
    expect(c.sinais.map((s: any) => s.codigo)).toEqual(['mensagens_seguidas']);
    // o histórico da cor: o sinal que chegou com o caso aberto guarda a hora
    expect(Math.abs(new Date(c.sinais[0].em).getTime() - Date.now())).toBeLessThan(60_000);
    // de novo: o sinal já está no caso — não relê a conversa nem sobe outra vez
    expect(await conferirMensagensSeguidas(db, emitir, T, tel, ler, agora)).toBe(false);
    expect(leu).toBe(1);
    // duas mensagens não bastam; sem caso aberto, nem lê a conversa
    const outro: any = await abrirChamadoPeloRobo(db, emitir, T, lojaA, { tipo: 'humano', telefone: '21988884444', nivel: 4 } as any);
    expect(await conferirMensagensSeguidas(db, emitir, T, '21988884444', () => tres.slice(0, 3), agora)).toBe(false);
    expect((await q(`select nivel from atendimento_chamado where id = $1`, [outro.id]))[0].nivel).toBe(4);
    let leuSemCaso = false;
    const lerSemCaso = () => ((leuSemCaso = true), tres);
    expect(await conferirMensagensSeguidas(db, emitir, T, '21900000000', lerSemCaso, agora)).toBe(false);
    expect(leuSemCaso).toBe(false);
  });

  it('o painel "Pedido" do caso: horas, itens num formato só, total e o que falta receber — sem o código de entrega nem o CPF', async () => {
    const leitor = new PedidoDoCasoService(db);
    const itens = [
      { descricao: 'Combo da casa', quantidade: 2, precoUnitario: 20.5, complementos: 'Batata média · Guaraná' },
      { nome: 'X-Burger (2x Bacon, Sem cebola)', quantidade: 1, total: 30, opcaoIds: ['a'], observacao: ' bem passado ' },
      { descricao: 'Água' },
    ];
    const [{ id: ped }] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, display_id, forma_pagamento, troco_para, taxa_entrega, desconto,
                                   endereco_rua, endereco_numero, endereco_bairro, endereco_referencia, cliente_nome, entregador_nome, documento_cliente, despachado_em)
       values ($1, $2, 'cardapio', 'entrega', $3, 72, 'despachado', '#0162', 'dinheiro', 100, 6, 5, 'Rua Um', '10', 'Centro', 'portão azul', 'Cliente Um', 'Entregador Um', '00000000000', now())
       returning id`,
      [T, lojaA, JSON.stringify(itens)],
    );
    const caso = await chamado({ tipo: 'humano' });
    expect(await leitor.ler(atendente(), caso)).toEqual({ pedido: null }); // sem pedido ligado
    await q(`update atendimento_chamado set pedido_id = $2 where id = $1`, [caso, ped]);
    const { pedido: p }: any = await leitor.ler(atendente(), caso);
    expect(p).toMatchObject({
      numero: '0162',
      situacao: 'despachado',
      endereco: 'Rua Um, 10 · Centro',
      referencia: 'portão azul',
      entregador: 'Entregador Um',
      taxaEntrega: 6,
      descontos: [{ rotulo: 'Desconto', valor: 5 }],
      total: 72,
      pagamento: { forma: 'Dinheiro', situacao: 'na_entrega', aReceber: 72, trocoPara: 100 },
    });
    expect(p.saiuEm).toEqual(expect.any(String));
    expect(p.itens).toEqual([
      { descricao: 'Combo da casa', quantidade: 2, complementos: 'Batata média · Guaraná', observacao: null, valor: 41, temOpcoes: false },
      { descricao: 'X-Burger (2x Bacon, Sem cebola)', quantidade: 1, complementos: null, observacao: 'bem passado', valor: 30, temOpcoes: true },
      { descricao: 'Água', quantidade: 1, complementos: null, observacao: null, valor: null, temOpcoes: false }, // o que não veio não vira zero
    ]);
    expect(JSON.stringify(p)).not.toMatch(/codigo|documento|00000000000|"raw"/i);

    // já pago: nada a receber, sem troco; a forma que o canal não detalhou não sai "A combinar"
    await q(`update pedido_externo set pago = true, forma_pagamento = 'OTHER' where id = $1`, [ped]);
    expect(((await leitor.ler(gerente(), caso)) as any).pedido.pagamento).toEqual({ forma: 'Pago online', situacao: 'pago', aReceber: 0, trocoPara: null });
    // o prêmio cobriu tudo: sem custo, sem forma
    await q(`update pedido_externo set pago = false, forma_pagamento = 'pix', total = 0, desconto = 72 where id = $1`, [ped]);
    expect(((await leitor.ler(gerente(), caso)) as any).pedido.pagamento).toEqual({ forma: null, situacao: 'sem_custo', aReceber: 0, trocoPara: null });

    // outra empresa, id que não existe e texto no lugar do id: a mesma recusa, sem dizer que o caso existe
    await expect(leitor.ler({ ...gerente(), tenantId: randomUUID() }, caso)).rejects.toThrow('Caso não encontrado.');
    await expect(leitor.ler(gerente(), randomUUID())).rejects.toThrow('Caso não encontrado.');
    await expect(leitor.ler(gerente(), 'abc')).rejects.toThrow('Caso não encontrado.');
  });

  it('triagem T1b — a posição simulada do teste do atendente conta pelo nível (o mesmo da fila)', async () => {
    await chamado({ prioridade: 'urgente', criado_em: new Date(Date.now() - 60_000) }); // Muito urgente
    await chamado({ tipo: 'humano', criado_em: new Date(Date.now() - 120_000) }); // Pouco urgente
    expect((await posicaoDeUmCaso(db, T, lojaA, 3, null)).posicao).toBe(2); // Urgente: depois do Muito urgente
    expect((await posicaoDeUmCaso(db, T, lojaA, 4, null)).posicao).toBe(3); // Pouco urgente novo: depois dos dois
    expect((await posicaoDeUmCaso(db, T, lojaA, 1, null)).posicao).toBe(1);
  });
});
