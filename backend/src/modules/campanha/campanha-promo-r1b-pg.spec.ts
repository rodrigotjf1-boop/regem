import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { apagarEsquemaDeTeste, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { dataNoFuso } from '../../common/data';
import { inicioDoPeriodo } from '../../common/fuso-sql';
import { noGrupoDeControle } from '../../common/grupo-de-controle';
import { chaveTelefone } from '../../common/telefone-chave';
import { CampanhaService } from './campanha.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CAMPANHAS — auditoria de Promoções R1b (06/12/2026, frente E), contra o Postgres real (TEST_PG_URL):
//  • PROMO-R1-36: a campanha, o cupom, os destinatários, o controle e o total numa transação só; a chave da criação (V149);
//  • PROMO-R1-32/54: o cupom conferido antes de programar os destinatários (não existe, não vale, outros dados);
//  • PROMO-R1-52: "Campeões (3+ no mês)" = o mês civil no fuso da operação;
//  • PROMO-R1-53: a prévia e o criar com a MESMA ordem (oferta recente antes do controle);
//  • PROMO-R1-55/56: o histórico e a lista de SAIR em páginas, com o total contado no banco.
// O banco do CI é o de uma loja: as tabelas só da nuvem sobem num schema SÓ DESTE TESTE (LIC-088). A coluna nova da campanha vem
// da migration desta frente, lida pelo padrão do nome (o número é dado no fim).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('campanha-promo-r1b-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const MIGS = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');
const semFkCompartilhada = (s: string) => s.replace(/\s+references\s+(empresa|unidade|cliente|cupom)\s*\(\s*id\s*\)(\s+on\s+delete\s+cascade)?/gi, '');
const migracaoDaChave = () => {
  const arq = readdirSync(MIGS).find((f) => /_campanha_chave_da_criacao\.sql$/.test(f));
  if (!arq) throw new Error('migration da chave da criação da campanha não encontrada');
  return readFileSync(join(MIGS, arq), 'utf8');
};

/** Falha se a promessa não terminar no prazo (a transação que pede uma 3ª conexão num pool de 2 trava — V136). */
const noPrazo = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, nao) => setTimeout(() => nao(new Error(`não terminou em ${ms} ms (conexão fora da transação?)`)), ms))]);

descrever('campanhas: criação numa vez só, cupom conferido, Campeões do mês, prévia = criar e listas em páginas (PROMO-R1b)', () => {
  const SCHEMA = `teste_camp_r1b_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  let admin: Pool;
  let pool: Pool;
  let paralelo: Pool;
  // `any`: a mesma spec roda contra o código antigo (sem `historico` e `conferirCupom`) para provar que ela falha lá (V137).
  let svc: any;
  let svcParalelo: any;
  const empresas: string[] = [];
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;

  beforeAll(async () => {
    admin = new Pool({ connectionString: URL_PG });
    await admin.query(`create schema ${SCHEMA}`);
    const options = `-c search_path=${SCHEMA},public -c timezone=UTC`;
    pool = new Pool({ connectionString: URL_PG, options });
    await pool.query(`
      create table ${SCHEMA}.marketing_optout (
        id uuid primary key default gen_random_uuid(), tenant_id uuid not null, telefone text not null,
        cliente_id uuid, motivo text, criado_em timestamptz not null default now());
      create table ${SCHEMA}.campanha (
        id uuid primary key default gen_random_uuid(), tenant_id uuid not null, criado_por uuid, segmento text not null,
        mensagem text not null, intervalo_seg integer not null default 7, teto_dia integer, total integer not null default 0,
        enviados integer not null default 0, falhas integer not null default 0, status text not null default 'enviando',
        instancia_tipo text not null default 'loja', tipo text not null default 'avulsa', link text, imagem_ref text,
        dias_semana jsonb, hora_inicio time, hora_fim time, teto_semana integer, teto_mes integer, cupom_codigo text,
        agendada boolean not null default false, inicia_em timestamptz, termina_em timestamptz, template_nome text,
        template_idioma text, template_vars jsonb, mensagem_b text, cliques integer not null default 0, clube_premio_id uuid,
        criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now());
      create table ${SCHEMA}.campanha_envio (
        id uuid primary key default gen_random_uuid(), campanha_id uuid not null, tenant_id uuid not null, cliente_id uuid,
        telefone text not null, status text not null default 'pendente', erro text, enviado_em timestamptz,
        variante text, clicou boolean not null default false, clicado_em timestamptz);
      -- A falha simulada na ÚLTIMA gravação do criar (o total), para as empresas desta tabela.
      create table ${SCHEMA}.falhar_no_total (tenant_id uuid primary key);
      create function ${SCHEMA}.falha_no_total() returns trigger language plpgsql as $f$
      begin
        if exists (select 1 from ${SCHEMA}.falhar_no_total f where f.tenant_id = new.tenant_id) then
          raise exception 'falha simulada ao gravar o total da campanha';
        end if;
        return new;
      end $f$;
      create trigger falha_no_total before update of total on ${SCHEMA}.campanha
        for each row when (new.total is distinct from old.total) execute function ${SCHEMA}.falha_no_total();`);
    // A coluna da assinatura (a migration desta frente).
    const conf: any = await pool.query(migracaoDaChave());
    const linhas = (Array.isArray(conf) ? conf[conf.length - 1] : conf).rows;
    if (linhas.length !== 1 || !linhas[0].ok) throw new Error(`conferência da chave da criação: ${JSON.stringify(linhas)}`);
    // As automáticas e o grupo de controle (para a ordem oferta × controle — PROMO-R1-53).
    for (const [arq, n] of [
      ['356_relacionamento_automaticas.sql', 5],
      ['357_aniversario_do_cliente.sql', 5],
      ['358_sentimos_sua_falta.sql', 2],
    ] as [string, number][]) {
      const r: any = await repetirNaCorridaDeCatalogo(() => pool.query(semFkCompartilhada(readFileSync(join(MIGS, arq), 'utf8'))));
      const c = (Array.isArray(r) ? r[r.length - 1] : r).rows as { ok: boolean }[];
      if (c.length !== n || c.some((l) => !l.ok)) throw new Error(`conferência da ${arq}: ${JSON.stringify(c)}`);
    }
    await pool.query(readFileSync(join(MIGS, '465_campanha_grupo_de_controle.sql'), 'utf8'));
    const numeros = { resolver: async () => ({ provedor: 'evolution', instancia: 'loja-1' }) };
    const cloud = { limiteEnvio: async () => null };
    svc = new CampanhaService(drizzle(pool, { schema }) as any, {} as any, numeros as any, cloud as any);
    // Duas conexões só: o criar que usasse o pool por fora da transação travaria com duas criações ao mesmo tempo (V136).
    paralelo = new Pool({ connectionString: URL_PG, options, max: 2 });
    svcParalelo = new CampanhaService(drizzle(paralelo, { schema }) as any, {} as any, numeros as any, cloud as any);
  });

  afterAll(async () => {
    await paralelo?.end();
    await pool?.end();
    if (!admin) return;
    for (const t of empresas) {
      for (const tab of ['cupom_uso', 'pedido_externo', 'cupom', 'cliente'])
        await admin.query(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await admin.query(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await admin.query(apagarEsquemaDeTeste(SCHEMA));
    await admin.end();
  });

  async function empresa() {
    const [{ id }] = (await admin.query(`insert into empresa (nome) values ('Teste campanhas PROMO-R1b') returning id`)).rows;
    empresas.push(id);
    return id as string;
  }
  const cliente = async (t: string, nome: string, tel: string) =>
    (await admin.query(`insert into cliente (tenant_id, nome, telefone) values ($1, $2, $3) returning id`, [t, nome, tel])).rows[0].id as string;
  const contar = async (t: string) =>
    (
      await q(
        `select (select count(*)::int from campanha where tenant_id = $1) as campanhas,
                (select count(*)::int from campanha_envio where tenant_id = $1) as envios,
                (select count(*)::int from cupom where tenant_id = $1) as cupons`,
        [t],
      )
    )[0];
  const chave = () => `teste-${randomUUID()}`;
  const MSG = { tipo: 'avulsa', segmento: 'todos', mensagem: 'Promoção da semana! Responda SAIR para não receber.' };
  const cupomGravado = (t: string, codigo: string, o: { tipo?: string; valor?: number; validade?: string | null; ativo?: boolean; maxUsos?: number | null } = {}) =>
    admin.query(
      `insert into cupom (tenant_id, codigo, tipo, valor, validade, ativo, max_usos) values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [t, codigo, o.tipo ?? 'percentual', o.valor ?? 10, o.validade ?? null, o.ativo ?? true, o.maxUsos ?? null],
    );
  const umDia = 86_400_000;

  // ─── PROMO-R1-36 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  it('PROMO-R1-36: a falha ao gravar o total não deixa campanha, fila nem cupom; o reenvio com a mesma chave cria UMA vez', async () => {
    const t = await empresa();
    for (const [n, tel] of [['Ana', '21987654001'], ['Beto', '21987654002'], ['Cris', '21987654003']]) await cliente(t, n, tel);
    const k = chave();
    const codigo = `R1B${randomUUID().slice(0, 6).toUpperCase()}`;
    const pedido = { ...MSG, tipo: 'cupom', criarCupom: true, cupomCodigo: codigo, cupomValor: 10, cupomDuracaoDias: 3, chave: k };

    await q(`insert into falhar_no_total (tenant_id) values ($1)`, [t]);
    await expect(svc.criar(t, null, null, pedido as any)).rejects.toThrow('falha simulada ao gravar o total da campanha');
    // Antes: a campanha "enviando" com total 0, os 3 destinatários pendentes (o worker mandava) e o cupom ficavam gravados.
    expect(await contar(t)).toEqual({ campanhas: 0, envios: 0, cupons: 0 });

    await q(`delete from falhar_no_total where tenant_id = $1`, [t]);
    const r1: any = await svc.criar(t, null, null, pedido as any);
    expect(r1).toMatchObject({ total: 3, cupomCodigo: codigo });
    expect(r1.repetida).toBeUndefined();
    // A resposta se perdeu e a tela manda de novo: a MESMA campanha, sem a segunda fila.
    const r2: any = await svc.criar(t, null, null, pedido as any);
    expect(r2).toEqual({ id: r1.id, total: 3, cupomCodigo: codigo, repetida: true });
    expect(await contar(t)).toEqual({ campanhas: 1, envios: 3, cupons: 1 });

    // Outro pedido com a mesma chave: 409 com a campanha gravada (nada novo).
    await expect(svc.criar(t, null, null, { ...pedido, mensagem: 'Outra mensagem com outra oferta' } as any)).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'CAMPANHA_JA_CRIADA', details: { campanha: expect.objectContaining({ id: r1.id, total: 3 }) } }),
    });
    expect(await contar(t)).toEqual({ campanhas: 1, envios: 3, cupons: 1 });
  });

  it('PROMO-R1-36: duas criações AO MESMO TEMPO com a mesma chave = uma campanha; tudo pela transação (pool de 2, V136)', async () => {
    const t = await empresa();
    for (const [n, tel] of [['Davi', '21987654011'], ['Edu', '21987654012']]) await cliente(t, n, tel);
    const pedido = { ...MSG, chave: chave() };
    const rs: any[] = await noPrazo(Promise.all([svcParalelo.criar(t, null, null, pedido as any), svcParalelo.criar(t, null, null, pedido as any)]), 30_000);
    expect(rs[0].id).toBe(rs[1].id);
    expect(rs.filter((r) => r.repetida === true)).toHaveLength(1);
    expect(await contar(t)).toEqual({ campanhas: 1, envios: 2, cupons: 0 });
    // Sem chave (o Mister): cria como antes, uma a cada chamada.
    await svc.criar(t, null, null, { ...MSG } as any);
    expect((await contar(t)).campanhas).toBe(2);
    // Chave fora do formato: 400 antes de gravar.
    await expect(svc.criar(t, null, null, { ...MSG, chave: 'a b' } as any)).rejects.toMatchObject({ status: 400 });
    expect((await contar(t)).campanhas).toBe(2);
  });

  // ─── PROMO-R1-32 e PROMO-R1-54 ────────────────────────────────────────────────────────────────────────────────────────────

  it('PROMO-R1-32: "criar cupom" de 10% com o código de um cupom de FRETE GRÁTIS → 409 com o gravado; nada muda', async () => {
    const t = await empresa();
    await cliente(t, 'Fábio', '21987654021');
    const validade = dataNoFuso(new Date(Date.now() + 10 * umDia));
    await cupomGravado(t, 'BEMVINDO', { tipo: 'fretegratis', valor: 0, validade });
    const pedido = { ...MSG, tipo: 'cupom', criarCupom: true, cupomCodigo: 'bemvindo', cupomValor: 10, cupomDuracaoDias: 3, chave: chave() };
    // Antes: a campanha anunciava 10% e mandava o código do frete grátis, calada.
    await expect(svc.criar(t, null, null, pedido as any)).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'CUPOM_DIFERENTE', details: expect.objectContaining({ cupom: expect.objectContaining({ tipo: 'fretegratis' }) }) }),
    });
    expect(await contar(t)).toEqual({ campanhas: 0, envios: 0, cupons: 1 });
    // A tela confere ANTES pela MESMA decisão do criar (V74): mostra o gravado e as diferenças.
    const conferido: any = await svc.conferirCupom(t, 'cupom', pedido);
    expect(conferido).toMatchObject({ acao: 'recusar', recusa: { status: 409, code: 'CUPOM_DIFERENTE' }, cupom: { codigo: 'BEMVINDO', tipo: 'fretegratis' } });
    expect(conferido.recusa.divergencias.map((d: any) => d.campo)).toEqual(['tipo', 'validade']);
    expect(await q(`select tipo, valor::numeric::text as valor, validade::text as validade from cupom where tenant_id = $1`, [t])).toEqual([
      { tipo: 'fretegratis', valor: '0', validade },
    ]);
    // O mesmo código com os MESMOS dados (frete grátis, a mesma validade) usa o cupom como está.
    const igual = { ...MSG, tipo: 'frete_gratis', criarCupom: true, cupomCodigo: 'BEMVINDO', cupomValidade: validade, chave: chave() };
    expect(await svc.conferirCupom(t, 'frete_gratis', igual)).toMatchObject({ acao: 'usar' });
    expect(await svc.criar(t, null, null, igual as any)).toMatchObject({ total: 1, cupomCodigo: 'BEMVINDO' });
    expect(await contar(t)).toEqual({ campanhas: 1, envios: 1, cupons: 1 });
  });

  it('PROMO-R1-54: código que não existe (sem "criar"), vencido, esgotado ou desativado → 400 antes de programar alguém', async () => {
    const t = await empresa();
    await cliente(t, 'Gil', '21987654031');
    const vencido = dataNoFuso(new Date(Date.now() - 2 * umDia));
    await cupomGravado(t, 'VENCEU', { validade: vencido });
    await cupomGravado(t, 'DESLIGADO', { ativo: false });
    const [{ id: esgotado }] = (await cupomGravado(t, 'ACABOU', { maxUsos: 1 })).rows;
    await admin.query(`insert into cupom_uso (tenant_id, cupom_id, telefone) values ($1, $2, '21900000000')`, [t, esgotado]);
    await cupomGravado(t, 'VALE10', { validade: dataNoFuso(new Date(Date.now() + 10 * umDia)) });

    for (const [codigo, code] of [
      ['NAOEXISTE', 'CUPOM_NAO_EXISTE'],
      ['VENCEU', 'CUPOM_VENCIDO'],
      ['ACABOU', 'CUPOM_ESGOTADO'],
      ['DESLIGADO', 'CUPOM_INATIVO'],
    ]) {
      const pedido = { ...MSG, tipo: 'cupom', cupomCodigo: codigo, chave: chave() };
      await expect(svc.criar(t, null, null, pedido as any)).rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code }) });
      // A tela confere pela MESMA decisão do criar (V74).
      expect(await svc.conferirCupom(t, 'cupom', pedido)).toMatchObject({ acao: 'recusar', recusa: { status: 400, code } });
    }
    // Antes: as quatro campanhas eram criadas com o código que não vale, cada uma com a fila de destinatários.
    expect(await contar(t)).toMatchObject({ campanhas: 0, envios: 0 });
    // O cupom de desconto que vale passa; o de desconto numa campanha de frete grátis, não (o tipo de campanha confere).
    expect(await svc.criar(t, null, null, { ...MSG, tipo: 'cupom', cupomCodigo: 'vale10', chave: chave() } as any)).toMatchObject({ total: 1, cupomCodigo: 'VALE10' });
    await expect(svc.criar(t, null, null, { ...MSG, tipo: 'frete_gratis', cupomCodigo: 'VALE10', chave: chave() } as any)).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'CUPOM_DIFERENTE' }),
    });
    expect(await contar(t)).toMatchObject({ campanhas: 1, envios: 1 });
  });

  // ─── PROMO-R1-52 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  it('PROMO-R1-52: "Campeões (3+ no mês)" conta só os pedidos do mês civil no fuso da operação, na prévia e no criar', async () => {
    const t = await empresa();
    // O começo DESTE mês no fuso da operação, pela mesma régua da consulta (o dado ancorado no período — V46).
    const lido: any = await (drizzle(pool, { schema }) as any).execute(sql`select ${inicioDoPeriodo('month')} as inicio`);
    const inicio: Date = new Date((lido.rows ?? lido)[0].inicio);
    const pedido = (c: string, quando: string) =>
      admin.query(
        `insert into pedido_externo (tenant_id, canal, tipo, itens, total, status, cliente_nome, client_ref, cliente_id, criado_em)
         values ($1, 'cardapio', 'entrega', '[]'::jsonb, 40, 'concluido', 'X', $2, $3, $4::timestamptz)`,
        [t, randomUUID(), c, quando],
      );
    const mesPassado = new Date(inicio.getTime() - 3_600_000).toISOString(); // 1 h antes do dia 1º (o fim do mês anterior)
    const hilda = await cliente(t, 'Hilda Mês Passado', '21987654041');
    for (let i = 0; i < 3; i++) await pedido(hilda, mesPassado);
    const igor = await cliente(t, 'Igor Deste Mês', '21987654042');
    for (let i = 0; i < 3; i++) await pedido(igor, inicio.toISOString());

    expect(await svc.previa(t, 'campeoes')).toMatchObject({ total: 1 });
    const r = await svc.criar(t, null, null, { ...MSG, segmento: 'campeoes', chave: chave() } as any);
    expect(await q(`select cliente_id from campanha_envio where campanha_id = $1`, [r.id])).toEqual([{ cliente_id: igor }]);
  });

  // ─── PROMO-R1-53 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  it('PROMO-R1-53: quem está no controle e recebeu oferta recente sai pela oferta — na prévia e no criar, os mesmos números', async () => {
    const t = await empresa();
    await q(`insert into relacionamento_config (tenant_id, grupo_controle) values ($1, true)`, [t]);
    await admin.query(
      `insert into cliente (tenant_id, nome, telefone) select $1, 'Cliente ' || g, '2198811' || lpad(g::text, 4, '0') from generate_series(1, 200) g`,
      [t],
    );
    const todos = await q(`select id, telefone from cliente where tenant_id = $1`, [t]);
    const doControle = todos.filter((c: any) => noGrupoDeControle(t, c.id));
    expect(doControle.length).toBeGreaterThan(1);
    // Uma oferta automática há 2 dias para alguém do controle.
    await q(
      `insert into relacionamento_envio (tenant_id, tipo, chave_telefone, referencia, telefone, dia, oferta, status, enviado_em)
       values ($1, 'aniversario', $2, $3, $4, current_date, true, 'enviado', now() - interval '2 days')`,
      [t, chaveTelefone(doControle[0].telefone), randomUUID(), doControle[0].telefone],
    );

    const prev: any = await svc.previa(t, 'todos');
    // Antes: a prévia dizia N no controle e 0 de fora pela oferta; o criar gravava N − 1 no controle.
    expect(prev).toMatchObject({ foraPorOferta: 1, foraPorControle: doControle.length - 1, total: 200 - doControle.length });
    const r = await svc.criar(t, null, null, { ...MSG, chave: chave() } as any);
    const [conta] = await q(
      `select count(*) filter (where status = 'pendente')::int as envio, count(*) filter (where status = 'controle')::int as controle,
              count(*) filter (where cliente_id = $2)::int as a_da_oferta
         from campanha_envio where campanha_id = $1`,
      [r.id, doControle[0].id],
    );
    expect(conta).toEqual({ envio: prev.total, controle: prev.foraPorControle, a_da_oferta: 0 });
    expect(r.total).toBe(prev.total);
  });

  // ─── PROMO-R1-55 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  it('PROMO-R1-55: o histórico em páginas acha a campanha em envio atrás de 51 concluídas; páginas sem repetir; totais do banco', async () => {
    const t = await empresa();
    const [{ id: emEnvio }] = await q(
      `insert into campanha (tenant_id, segmento, mensagem, status, total, criado_em) values ($1, 'todos', 'Em envio, a mais antiga', 'enviando', 10, now() - interval '2 days') returning id`,
      [t],
    );
    // 51 concluídas DEPOIS, todas no mesmo instante (o desempate é pelo id).
    await q(
      `insert into campanha (tenant_id, segmento, mensagem, status, total, criado_em)
       select $1, 'todos', 'Concluída ' || g, 'concluida', 1, now() - interval '1 day' from generate_series(1, 51) g`,
      [t],
    );
    // Antes: a lista parava nas 50 mais novas e a campanha em envio (com o "pausar") sumia.
    const filtrada: any = await svc.historico(t, { situacao: 'enviando', apos: null, limite: 20 });
    expect(filtrada.itens.map((c: any) => c.id)).toEqual([emEnvio]);
    expect(filtrada).toMatchObject({ total: 1, proxima: null, situacoes: { todas: 52, enviando: 1, pausada: 0, concluida: 51 } });

    const vistos: string[] = [];
    let apos: any = null;
    let voltas = 0;
    do {
      const p: any = await svc.historico(t, { situacao: null, apos, limite: 20 });
      expect(p.total).toBe(52);
      vistos.push(...p.itens.map((c: any) => c.id));
      apos = p.proxima ? { criado: p.proxima.split('|')[0], id: p.proxima.split('|')[1] } : null;
      voltas++;
    } while (apos && voltas < 10);
    expect(voltas).toBe(3);
    expect(new Set(vistos).size).toBe(52);
    expect(vistos[51]).toBe(emEnvio); // a mais antiga no fim
  });

  // ─── PROMO-R1-56 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  it('PROMO-R1-56: a lista de SAIR com 501 números mostra 501, anda em páginas e busca por nome e por número', async () => {
    const t = await empresa();
    await q(
      `insert into marketing_optout (tenant_id, telefone, motivo, criado_em)
       select $1, '2197700' || lpad(g::text, 4, '0'), 'palavra_chave', now() - make_interval(mins => g) from generate_series(1, 501) g`,
      [t],
    );
    await cliente(t, 'Joana 100% Buscada', '21977000123');
    // Antes: a lista vinha com 500 linhas e a tela mostrava 500 como o total (a 501ª, a mais antiga, não aparecia).
    const p1: any = await svc.listarOptout(t);
    expect(p1).toMatchObject({ total: 501, naLista: 501 });
    expect(p1.itens).toHaveLength(20);

    const vistos = new Set<string>();
    let apos: any = null;
    let voltas = 0;
    do {
      const p: any = await svc.listarOptout(t, { busca: null, apos, limite: 100 });
      for (const l of p.itens) vistos.add(l.telefone);
      apos = p.proxima ? { criado: p.proxima.split('|')[0], id: p.proxima.split('|')[1] } : null;
      voltas++;
    } while (apos && voltas < 10);
    expect(voltas).toBe(6);
    expect(vistos.size).toBe(501);
    expect(vistos.has('21977000501')).toBe(true);

    const porNome: any = await svc.listarOptout(t, { busca: 'buscada', apos: null, limite: 20 });
    expect(porNome).toMatchObject({ total: 1, naLista: 501, itens: [expect.objectContaining({ telefone: '21977000123', nome: 'Joana 100% Buscada' })] });
    const porNumero: any = await svc.listarOptout(t, { busca: '7700050', apos: null, limite: 20 });
    expect(porNumero.total).toBe(2); // ...0500 e ...0501
    // O "%" da busca é letra, não curinga.
    expect((await svc.listarOptout(t, { busca: '%', apos: null, limite: 20 })).total).toBe(1);
  });
});
