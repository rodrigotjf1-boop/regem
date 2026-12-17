import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { uuidDeChave } from '../../common/id-deterministico';
import { AlertaKdsService } from './alerta-kds.service';
import { FarolAlertasService } from './farol-alertas.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Os avisos do KDS GUARDADOS e o Farol na cozinha (auditoria do KDS de 11/11/2026, onda 3 — mig 412), contra o Postgres:
//  • todo aviso vira linha e vai às telas com o id dela; o "Ciente" grava quem e quando, uma vez, e avisa as outras telas;
//  • a tela recarregada recupera o urgente sem "Ciente" (12 h, a loja dela, o LADO dela); o histórico; a limpeza de 90 dias;
//  • no servidor da loja, o aviso da nuvem marcado para a loja vai às telas uma vez, quando desce;
//  • o transporte do Farol: só a loja viva e ligada ao Farol (a régua da porta — V75), o reenvio não repete, e o
//    resultado que volta ao Farol, com a busca e a recusa da credencial.
// O banco do CI é de LOJA: as duas tabelas da nuvem que a régua lê (`integracao_token_loja`, `integracao_ligacao`) sobem
// num schema SÓ deste teste, na frente do `public`, com as colunas que a régua usa (conferidas na nuvem).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('alerta-kds-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(90_000);

const envios: any[] = JSON.parse(readFileSync(join(__dirname, 'transporte-dos-alertas.farol.json'), 'utf8')).envios;

descrever('avisos do KDS guardados e o Farol (Postgres)', () => {
  const ESQ = 'spec_alerta_kds_' + randomUUID().replace(/-/g, '').slice(0, 10);
  let pool: Pool;
  let db: any;
  let svc: AlertaKdsService;
  let farol: FarolAlertasService;
  const emitidos: { nome: string; dado: any }[] = [];
  const emissor = { emit: (nome: string, dado: any) => emitidos.push({ nome, dado }) } as any;
  const [T, T2] = [randomUUID(), randomUUID()];
  const [U1, U2, U3, U_APAGADA] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const mostrados = () => emitidos.filter((e) => e.nome === 'kds.alerta.mostrar');
  const limpar = () => {
    emitidos.length = 0;
  };
  const edge = (ligado: boolean) => {
    if (ligado) process.env.EDGE_MODE = 'true';
    else delete process.env.EDGE_MODE;
  };
  const envioPara = (base: any, loja: string, id = randomUUID()) => ({
    ...base,
    id,
    alerta: { ...base.alerta, loja: { ...base.alerta.loja, regem_loja_id: loja } },
  });

  beforeAll(async () => {
    edge(false);
    const admin = new Pool({ connectionString: URL_PG });
    await admin.query(`create schema ${ESQ}`);
    await admin.query(`create table ${ESQ}.integracao_token_loja (id uuid primary key, tenant_id uuid not null, unidade_id uuid,
                         cliente text not null, revogado_em timestamptz, expira_em timestamptz)`);
    await admin.query(`create table ${ESQ}.integracao_ligacao (id uuid primary key, tenant_id uuid, revogado_em timestamptz)`);
    await admin.end();
    pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${ESQ},public` });
    db = drizzle(pool, { schema }) as any;
    svc = new AlertaKdsService(db, emissor);
    farol = new FarolAlertasService(db, svc);
    await q(`insert into empresa (id, nome) values ($1,'teste avisos'), ($2,'outra empresa')`, [T, T2]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$3,'Loja 1'), ($2,$3,'Loja 2'), ($4,$5,'Da outra')`, [U1, U2, T, U3, T2]);
    await q(`insert into unidade (id, tenant_id, nome, deleted_at) values ($1,$2,'Fechada', now())`, [U_APAGADA, T]);
  });

  afterAll(async () => {
    edge(false);
    if (!pool) return;
    await q(`delete from alerta_kds where tenant_id = any($1::uuid[])`, [[T, T2]]).catch(() => undefined);
    await q(`delete from unidade where tenant_id = any($1::uuid[])`, [[T, T2]]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [[T, T2]]).catch(() => undefined);
    await q(apagarEsquemaDeTeste(ESQ)).catch(() => undefined);
    await pool.end();
  });

  beforeEach(() => {
    limpar();
    edge(false);
  });

  it('todo aviso vira linha e vai às telas com o id dela; o repetido do Farol não aparece de novo', async () => {
    await svc.aoAvisoDoSistema({ tenantId: T, unidadeId: U1, titulo: 'Ponto de pedido: Pão', detalhe: 'Abaixo do mínimo', prioridade: 'media', tipo: 'estoque' });
    const [m] = mostrados();
    expect(m.dado).toMatchObject({ tenantId: T, unidadeId: U1, titulo: 'Ponto de pedido: Pão', prioridade: 'alta', tipo: 'estoque', origem: 'Estoque', fica: false });
    const [linha] = await q(`select * from alerta_kds where id = $1`, [m.dado.id]);
    expect(linha).toMatchObject({ tenant_id: T, unidade_id: U1, tipo: 'estoque', lado: 'nuvem', entregar_na_loja: false, ciente_em: null });

    limpar();
    const id = randomUUID();
    const a = await svc.guardarEMostrar({ tenantId: T, unidadeId: U1, id, titulo: 'X', naLoja: true }, { soNovo: true });
    const b = await svc.guardarEMostrar({ tenantId: T, unidadeId: U1, id, titulo: 'X', naLoja: true }, { soNovo: true });
    expect([a.situacao, b.situacao]).toEqual(['novo', 'repetido']);
    expect(mostrados()).toHaveLength(1);
    expect((await q(`select entregar_na_loja from alerta_kds where id = $1`, [id]))[0].entregar_na_loja).toBe(true);
  });

  it('"Ciente": grava quem e quando uma vez, avisa as outras telas; o segundo toque responde quem deu primeiro', async () => {
    const { aviso } = await svc.guardarEMostrar({ tenantId: T, unidadeId: U1, titulo: 'Trocar o óleo', fica: true, prioridade: 'danger' });
    limpar();
    const KDS = randomUUID();
    const r1 = await svc.ciente(T, aviso.id, { id: randomUUID(), nome: 'Ana Souza' }, KDS);
    expect(r1).toMatchObject({ ok: true, por: 'Ana Souza', jaEstava: false });
    expect(emitidos).toEqual([{ nome: 'kds.alerta.ciente', dado: { tenantId: T, unidadeId: U1, id: aviso.id, por: 'Ana Souza' } }]);
    const r2 = await svc.ciente(T, aviso.id, { id: randomUUID(), nome: 'Bruno Lima' });
    expect(r2).toMatchObject({ ok: true, por: 'Ana Souza', jaEstava: true });
    expect(emitidos).toHaveLength(1);
    const [l] = await q(`select ciente_por_nome, ciente_kds_id from alerta_kds where id = $1`, [aviso.id]);
    expect(l).toEqual({ ciente_por_nome: 'Ana Souza', ciente_kds_id: KDS });
    await expect(svc.ciente(T2, aviso.id, { nome: 'Outra empresa' })).rejects.toThrow('Aviso não encontrado.');
    await expect(svc.ciente(T, 'nao-e-id', { nome: 'X' })).rejects.toThrow('Aviso não encontrado.');
  });

  it('ERR-661 · MIS-I-14: a tela de uma loja não dá "Ciente" no aviso de outra loja; o da empresa inteira, sim', async () => {
    const { aviso } = await svc.guardarEMostrar({ tenantId: T, unidadeId: U1, titulo: 'Só da loja 1', fica: true, prioridade: 'danger' });
    limpar();
    await expect(svc.ciente(T, aviso.id, { nome: 'Da loja 2' }, null, U2)).rejects.toThrow('Aviso não encontrado.');
    expect(emitidos).toEqual([]);
    expect((await q(`select ciente_em from alerta_kds where id = $1`, [aviso.id]))[0].ciente_em).toBeNull();
    expect(await svc.ciente(T, aviso.id, { nome: 'Da loja 1' }, null, U1)).toMatchObject({ ok: true, por: 'Da loja 1', jaEstava: false });
    const { aviso: daEmpresa } = await svc.guardarEMostrar({ tenantId: T, unidadeId: null, titulo: 'Da empresa', fica: true, prioridade: 'danger' });
    expect(await svc.ciente(T, daEmpresa.id, { nome: 'Da loja 2' }, null, U2)).toMatchObject({ ok: true, jaEstava: false });
  });

  // KDS-R1-47 (auditoria do KDS, rodada 1 de 03/12/2026): o aviso "até o Ciente" foi a duas telas com a gravação INICIAL
  // falhando; o banco voltou e a tela A deu o Ciente. Antes: 404, a tela A dizia "Ciente" e tirava o aviso, a B seguia com ele
  // e nenhuma confirmação ficava gravada. Agora o Ciente grava o aviso, registra a confirmação e avisa as outras telas.
  // `insert` que falha nas primeiras `n` vezes (a conexão caiu), o resto do banco de verdade.
  const comInsertFalhando = (n: number) => {
    let falhar = n;
    return new Proxy(db, {
      get(alvo: any, prop: string | symbol) {
        if (prop === 'insert' && falhar > 0) {
          falhar--;
          return () => {
            throw new Error('conexão com o banco perdida (simulada)');
          };
        }
        const v = Reflect.get(alvo, prop);
        return typeof v === 'function' ? v.bind(alvo) : v;
      },
    });
  };

  it('KDS-R1-47: o aviso que foi às telas sem ficar guardado — o Ciente grava o aviso e a confirmação, e avisa as outras telas', async () => {
    const s = new AlertaKdsService(comInsertFalhando(1), emissor);
    const r = await s.guardarEMostrar({ tenantId: T, unidadeId: U1, titulo: 'Fogo na chapa', fica: true, prioridade: 'danger', tipo: 'farol' });
    expect(r.situacao).toBe('sem_gravar');
    expect(mostrados()).toHaveLength(1); // foi às telas mesmo sem o banco (as duas telas o receberam)
    expect(await q(`select 1 from alerta_kds where id = $1`, [r.aviso.id])).toHaveLength(0);
    limpar();
    // outra empresa não grava nem confirma o aviso de quem não é dela
    await expect(s.ciente(T2, r.aviso.id, { nome: 'Outra empresa' })).rejects.toThrow('Aviso não encontrado.');
    expect(await q(`select 1 from alerta_kds where id = $1`, [r.aviso.id])).toHaveLength(0);
    // a tela A dá o Ciente com o banco de volta: a confirmação fica GRAVADA e vai às outras telas (a B tira o aviso)
    const KDS_A = randomUUID();
    expect(await s.ciente(T, r.aviso.id, { id: null, nome: 'Tela A' }, KDS_A, U1)).toMatchObject({ ok: true, por: 'Tela A', jaEstava: false });
    expect(emitidos).toEqual([{ nome: 'kds.alerta.ciente', dado: { tenantId: T, unidadeId: U1, id: r.aviso.id, por: 'Tela A' } }]);
    const [l] = await q(`select ciente_por_nome, ciente_kds_id, fica, tipo, titulo, criado_em from alerta_kds where id = $1`, [r.aviso.id]);
    expect(l).toMatchObject({ ciente_por_nome: 'Tela A', ciente_kds_id: KDS_A, fica: true, tipo: 'farol', titulo: 'Fogo na chapa' });
    expect(new Date(l.criado_em).toISOString()).toBe(r.aviso.em); // a hora em que ele foi às telas
    // a tela B (o segundo toque) recebe quem deu primeiro, sem gravar por cima nem avisar de novo
    expect(await s.ciente(T, r.aviso.id, { nome: 'Tela B' }, null, U1)).toMatchObject({ ok: true, por: 'Tela A', jaEstava: true });
    expect(emitidos).toHaveLength(1);
  });

  it('KDS-R1-47: com o banco ainda fora o Ciente responde 503 e não avisa ninguém; a volta de tempo em tempo grava o aviso', async () => {
    const s = new AlertaKdsService(comInsertFalhando(2), emissor); // a gravação inicial e a do Ciente falham
    const r = await s.guardarEMostrar({ tenantId: T, unidadeId: U1, titulo: 'Gás vazando', fica: true, prioridade: 'danger' });
    expect(r.situacao).toBe('sem_gravar');
    limpar();
    await expect(s.ciente(T, r.aviso.id, { nome: 'Tela A' }, null, U1)).rejects.toMatchObject({ status: 503 });
    expect(emitidos).toEqual([]); // nada foi registrado: nenhuma tela tira o aviso
    expect(await q(`select 1 from alerta_kds where id = $1`, [r.aviso.id])).toHaveLength(0);
    // o banco voltou: a volta de tempo em tempo grava o aviso (com a hora em que foi às telas) — volta à tela recarregada
    await s.regravarNaoGuardados();
    const [l] = await q(`select criado_em, ciente_em from alerta_kds where id = $1`, [r.aviso.id]);
    expect(new Date(l.criado_em).toISOString()).toBe(r.aviso.em);
    expect(l.ciente_em).toBeNull();
    expect((await s.pendentes(T, U1)).map((a) => a.id)).toContain(r.aviso.id);
    expect(await s.ciente(T, r.aviso.id, { nome: 'Tela A' }, null, U1)).toMatchObject({ ok: true, por: 'Tela A', jaEstava: false });
    expect(emitidos.map((e) => e.nome)).toEqual(['kds.alerta.ciente']);
    // a volta seguinte não tem mais nada a gravar; o aviso que este servidor nunca mostrou continua "não encontrado"
    await s.regravarNaoGuardados();
    await expect(s.ciente(T, randomUUID(), { nome: 'X' }, null, U1)).rejects.toThrow('Aviso não encontrado.');
  });

  it('a tela recarregada recupera o urgente sem "Ciente": 12 h, a loja dela (e a empresa inteira), o lado dela', async () => {
    const id = async (o: any) => (await svc.guardarEMostrar({ tenantId: T, titulo: 'p', ...o })).aviso.id;
    const fica = await id({ unidadeId: U1, fica: true, titulo: 'fica U1' });
    const daEmpresa = await id({ unidadeId: null, fica: true, titulo: 'fica empresa' });
    await id({ unidadeId: U1, fica: false, titulo: 'corre' });
    await id({ unidadeId: U2, fica: true, titulo: 'fica U2' });
    const velho = await id({ unidadeId: U1, fica: true, titulo: 'velho' });
    await q(`update alerta_kds set criado_em = now() - interval '13 hours' where id = $1`, [velho]);
    const visto = await id({ unidadeId: U1, fica: true, titulo: 'visto' });
    await svc.ciente(T, visto, { nome: 'Ana' });
    const titulos = (await svc.pendentes(T, U1)).map((a) => a.titulo);
    expect(titulos).toEqual(expect.arrayContaining(['fica U1', 'fica empresa']));
    expect(titulos).not.toEqual(expect.arrayContaining(['corre']));
    expect(titulos.filter((t) => ['fica U2', 'velho', 'visto', 'corre'].includes(t))).toEqual([]);
    expect((await svc.pendentes(T, U1)).find((a) => a.id === fica)).toMatchObject({ fica: true, tipo: 'loja' });
    expect(daEmpresa).toBeTruthy();

    // No servidor da loja: o que nasceu na nuvem não é desta tela, menos o marcado para a loja.
    const doLado = await id({ unidadeId: U1, fica: true, titulo: 'da nuvem, para a loja', naLoja: true });
    edge(true);
    const naLoja = await id({ unidadeId: U1, fica: true, titulo: 'nasceu na loja' });
    const naLojaTitulos = (await svc.pendentes(T, U1)).map((a) => a.titulo);
    expect(naLojaTitulos).toEqual(expect.arrayContaining(['da nuvem, para a loja', 'nasceu na loja']));
    expect(naLojaTitulos).not.toContain('fica U1');
    edge(false);
    // e na nuvem, o que nasceu na loja não é desta tela
    expect((await svc.pendentes(T, U1)).map((a) => a.id)).not.toContain(naLoja);
    expect(doLado).toBeTruthy();
  });

  it('o histórico: o que foi às telas, com o "Ciente"; as horas ficam entre 1 e os 90 dias', async () => {
    const { aviso } = await svc.guardarEMostrar({ tenantId: T, unidadeId: U2, titulo: 'Contagem: câmara fria', tipo: 'gestao', fica: true });
    await svc.ciente(T, aviso.id, { nome: 'Bruno Lima' });
    const h = await svc.historico(T, U2);
    expect(h.horas).toBe(24);
    expect(h.avisos.find((a: any) => a.id === aviso.id)).toMatchObject({ tipo: 'gestao', origem: 'Gestão', ciente: { por: 'Bruno Lima' } });
    expect((await svc.historico(T, U2, '0')).horas).toBe(24);
    expect((await svc.historico(T, U2, 99999)).horas).toBe(90 * 24);
  });

  it('servidor da loja: o aviso da nuvem marcado para a loja vai às telas UMA vez, quando desce (até 3 min)', async () => {
    const novo = randomUUID();
    const velho = randomUUID();
    const semMarca = randomUUID();
    const visto = randomUUID();
    const linha = (id: string, extra = '') =>
      q(`insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, lado, entregar_na_loja ${extra ? ', ' + extra.split('=')[0] : ''})
         values ($1, $2, $3, 'farol', 'Farol — teste', 'nuvem', $4 ${extra ? ', ' + extra.split('=')[1] : ''})`, [id, T, U1, id !== semMarca]);
    await linha(novo);
    await linha(velho, `criado_em=now() - interval '5 minutes'`);
    await linha(semMarca);
    await linha(visto, `ciente_em=now()`);
    await svc.mostrarOsQueDesceram(); // na nuvem não roda
    expect(mostrados()).toHaveLength(0);
    edge(true);
    await svc.mostrarOsQueDesceram();
    const primeira = mostrados().map((m) => m.dado.id);
    expect(primeira).toContain(novo);
    expect(primeira.filter((id) => [velho, semMarca, visto].includes(id))).toEqual([]);
    expect(mostrados().find((m) => m.dado.id === novo)!.dado).toMatchObject({ tenantId: T, unidadeId: U1, tipo: 'farol' });
    await svc.mostrarOsQueDesceram(); // a segunda volta não repete nada
    expect(mostrados()).toHaveLength(primeira.length);
  });

  // KDS-R1-12 (auditoria do KDS, rodadas 1 e 2): a volta lia os 50 MAIS ANTIGOS da janela e pulava os já mostrados — com
  // 51 descidos, as voltas seguintes liam os mesmos 50 e o 51º nunca ia às telas (só ao histórico).
  it('KDS-R1-12: o 51º aviso que desce da nuvem também vai às telas (a volta não fica presa nos 50 já mostrados)', async () => {
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    const lote = (
      await q(
        `insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, lado, entregar_na_loja, criado_em)
         select gen_random_uuid(), $1, $2, 'farol', 'lote ' || g, 'nuvem', true, now() - interval '2 minutes' + g * interval '1 second'
           from generate_series(1, 51) g
         returning id`,
        [T, U1],
      )
    ).map((r: any) => r.id as string);
    edge(true);
    for (let i = 0; i < 3; i++) await svc.mostrarOsQueDesceram();
    const ids = new Set(mostrados().map((m) => m.dado.id));
    expect(lote.filter((id) => !ids.has(id))).toEqual([]);
    expect(mostrados().filter((m) => lote.includes(m.dado.id))).toHaveLength(51); // cada um uma vez
  });

  // KDS-R2-10: o "já mostrei" morava só na memória — reiniciar o servidor da loja mandava de novo, com som, o aviso da
  // nuvem que ainda estava na janela de 3 min.
  it('KDS-R2-10: reiniciar o servidor da loja não manda de novo o aviso da nuvem já mostrado', async () => {
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    const id = randomUUID();
    await q(`insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, lado, entregar_na_loja) values ($1,$2,$3,'farol','antes do reinício','nuvem',true)`, [id, T, U1]);
    edge(true);
    await svc.mostrarOsQueDesceram();
    expect(mostrados().map((m) => m.dado.id)).toContain(id);
    limpar();
    const depoisDoReinicio = new AlertaKdsService(db, emissor);
    await depoisDoReinicio.mostrarOsQueDesceram();
    expect(mostrados().map((m) => m.dado.id)).not.toContain(id);
    // e o que desce depois do reinício vai às telas normalmente
    const novo = randomUUID();
    await q(`insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, lado, entregar_na_loja) values ($1,$2,$3,'farol','depois do reinício','nuvem',true)`, [novo, T, U1]);
    await depoisDoReinicio.mostrarOsQueDesceram();
    expect(mostrados().map((m) => m.dado.id)).toContain(novo);
  });

  // KDS-R2-07: a tela que volta pede os pendentes; o servidor devolvia os 50 mais novos da LOJA, e a tela descartava os
  // de outros KDS DEPOIS — 50 avisos da Fritadeira escondiam o urgente da Chapa. Agora quem pede diz o KDS e os tipos, e o
  // filtro vem antes do limite.
  it('KDS-R2-07: 50 avisos de outra estação não escondem o urgente da Chapa na tela recarregada', async () => {
    const U4 = randomUUID();
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja 4')`, [U4, T]);
    const [FRITA, CHAPA] = [randomUUID(), randomUUID()];
    const daChapa = (await svc.guardarEMostrar({ tenantId: T, unidadeId: U4, titulo: 'Chapa: trocar a grelha', fica: true, prioridade: 'danger', kds: [CHAPA] })).aviso.id;
    await q(`update alerta_kds set criado_em = now() - interval '1 hour' where id = $1`, [daChapa]);
    await q(
      `insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, fica, kds_ids, lado)
       select gen_random_uuid(), $1, $2, 'loja', 'Fritadeira ' || g, true, array[$3::uuid], 'nuvem' from generate_series(1, 50) g`,
      [T, U4, FRITA],
    );
    const naChapa = await (svc as any).pendentes(T, U4, { kdsId: CHAPA });
    expect(naChapa.map((a) => a.id)).toContain(daChapa);
    expect(naChapa.filter((a) => a.titulo.startsWith('Fritadeira'))).toEqual([]);
    // a tela que não recebe "Alertas da loja" não traz o da Chapa (os tipos também filtram antes do limite)
    expect((await (svc as any).pendentes(T, U4, { kdsId: CHAPA, tipos: ['farol'] })).map((a) => a.id)).not.toContain(daChapa);
    // a Fritadeira vê os dela; quem não diz o KDS segue como antes (todos da loja, até 50)
    expect((await (svc as any).pendentes(T, U4, { kdsId: FRITA })).some((a) => a.titulo.startsWith('Fritadeira'))).toBe(true);
    expect((await svc.pendentes(T, U4)).length).toBeLessThanOrEqual(50);
  });

  it('KDS-R2-07: o controle de 49, o limite pelos TIPOS e a ordem estável na mesma hora', async () => {
    // Uma empresa só deste caso: os avisos "da empresa inteira" dos outros casos entrariam na conta dos 50.
    const T = randomUUID();
    const [U5, U6, U7] = [randomUUID(), randomUUID(), randomUUID()];
    await q(`insert into empresa (id, nome) values ($1,'teste avisos r2-07')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$4,'Loja 5'), ($2,$4,'Loja 6'), ($3,$4,'Loja 7')`, [U5, U6, U7, T]);
    const [FRITA, CHAPA] = [randomUUID(), randomUUID()];
    const daChapa = async (loja: string) => {
      const id = (await svc.guardarEMostrar({ tenantId: T, unidadeId: loja, titulo: 'Chapa: trocar a grelha', fica: true, prioridade: 'danger', kds: [CHAPA] })).aviso.id;
      await q(`update alerta_kds set criado_em = now() - interval '1 hour' where id = $1`, [id]);
      return id;
    };
    try {
    // (a) controle: 49 da Fritadeira + o da Chapa = 50 — cabem; a leitura SEM o KDS (tela antiga) também traz o da Chapa
    const c5 = await daChapa(U5);
    await q(
      `insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, fica, kds_ids, lado)
       select gen_random_uuid(), $1, $2, 'loja', 'Fritadeira ' || g, true, array[$3::uuid], 'nuvem' from generate_series(1, 49) g`,
      [T, U5, FRITA],
    );
    expect((await (svc as any).pendentes(T, U5, { kdsId: CHAPA })).map((a: any) => a.id)).toContain(c5);
    expect((await svc.pendentes(T, U5)).map((a: any) => a.id)).toContain(c5);
    // (b) o limite pelos TIPOS: 50 do Farol (para todos os KDS) mais novos que o da Chapa ("Alertas da loja")
    const c6 = await daChapa(U6);
    await q(
      `insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, fica, lado)
       select gen_random_uuid(), $1, $2, 'farol', 'Farol ' || g, true, 'nuvem' from generate_series(1, 50) g`,
      [T, U6],
    );
    expect((await (svc as any).pendentes(T, U6, { kdsId: CHAPA, tipos: ['loja'] })).map((a: any) => a.id)).toEqual([c6]);
    // (c) 51 elegíveis com a MESMA hora: a ordem é a do id (desempate) — duas leituras, os mesmos 50 na mesma ordem
    await q(
      `insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, fica, lado, criado_em)
       select gen_random_uuid(), $1, $2, 'loja', 'Mesma hora ' || g, true, 'nuvem', date_trunc('second', now()) + interval '1 minute'
         from generate_series(1, 51) g`,
      [T, U7],
    );
    const todos = (await q(`select id from alerta_kds where unidade_id = $1`, [U7])).map((r: any) => String(r.id)).sort().reverse();
    const um = (await svc.pendentes(T, U7)).map((a: any) => a.id);
    const dois = (await svc.pendentes(T, U7)).map((a: any) => a.id);
    expect(um).toEqual(todos.slice(0, 50));
    expect(dois).toEqual(um);
    } finally {
      await q(`delete from alerta_kds where tenant_id = $1`, [T]).catch(() => undefined);
      await q(`delete from unidade where tenant_id = $1`, [T]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    }
  });

  // De passagem R2-10-a: a 1ª leitura do "já mostrei" falhava com o banco ainda subindo, o mapa ficava vazio para sempre e a
  // volta seguinte mostrava de novo, com som, o aviso dos últimos 3 min.
  it('R2-10-a: o "já mostrei" que não pôde ser lido no reinício (banco subindo) é lido de novo — o aviso não repete', async () => {
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    const id = randomUUID();
    await q(`insert into alerta_kds (id, tenant_id, unidade_id, tipo, titulo, lado, entregar_na_loja) values ($1,$2,$3,'farol','antes do reinício (banco subindo)','nuvem',true)`, [id, T, U1]);
    edge(true);
    await svc.mostrarOsQueDesceram();
    expect(mostrados().map((m) => m.dado.id)).toContain(id);
    limpar();
    // o reinício: a 1ª ida ao banco falha (conexão recusada); as seguintes vão ao banco de verdade
    let falhas = 1;
    const dbSubindo = new Proxy(db, {
      get(alvo: any, p: string | symbol) {
        if (p !== 'execute') return alvo[p];
        return (...a: any[]) => (falhas-- > 0 ? Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })) : alvo.execute(...a));
      },
    });
    const depoisDoReinicio = new AlertaKdsService(dbSubindo, emissor);
    await depoisDoReinicio.mostrarOsQueDesceram(); // a leitura falhou: esta volta não mostra nada
    await depoisDoReinicio.mostrarOsQueDesceram(); // relê o "já mostrei" e não repete
    expect(mostrados().map((m) => m.dado.id)).not.toContain(id);
  });

  it('guardados por 90 dias', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    await q(`insert into alerta_kds (id, tenant_id, titulo, criado_em) values ($1,$3,'velho', now() - interval '91 days'), ($2,$3,'fica', now() - interval '89 days')`, [a, b, T]);
    await svc.limpar();
    expect((await q(`select id from alerta_kds where id = any($1::uuid[])`, [[a, b]])).map((r) => r.id)).toEqual([b]);
  });

  describe('o transporte do Farol', () => {
    const base = envios.find((e) => e.motivo === 'evento');
    const TOKEN = randomUUID();

    it('só a loja VIVA e LIGADA ao Farol recebe (a régua da porta); o reenvio não repete na tela', async () => {
      const e1 = envioPara(base, U1);
      expect(await farol.entregar(e1)).toEqual({ entregue: false, erro: 'esta loja do Regem não existe mais ou não está ligada ao Farol' });
      // a ligação do Farol com a loja 1 (como a autorização da loja grava)
      await q(`insert into integracao_token_loja (id, tenant_id, unidade_id, cliente) values ($1,$2,$3,'farol')`, [TOKEN, T, U1]);
      limpar();
      expect(await farol.entregar(e1)).toEqual({ entregue: true });
      const id = uuidDeChave('farol-envio:', e1.id);
      const [l] = await q(`select * from alerta_kds where id = $1`, [id]);
      expect(l).toMatchObject({ tenant_id: T, unidade_id: U1, tipo: 'farol', prioridade: 'danger', fica: true, lado: 'nuvem', entregar_na_loja: true, ref: `farol:${e1.id}` });
      expect(l.titulo).toBe('Farol — Touca na cozinha (Chapa › Bancada)');
      expect(mostrados()).toHaveLength(1);
      // o Farol manda de novo (o resultado se perdeu): entregue, sem aparecer outra vez
      expect(await farol.entregar(e1)).toEqual({ entregue: true });
      expect(mostrados()).toHaveLength(1);
      // a loja 2 da mesma empresa não está ligada (a ligação é da loja 1); a loja de outra empresa, nem a fechada
      for (const loja of [U2, U3, U_APAGADA]) expect(await farol.entregar(envioPara(base, loja))).toMatchObject({ entregue: false });
      // a ligação da EMPRESA (sem loja) vale para todas as lojas vivas dela
      const daEmpresa = randomUUID();
      await q(`insert into integracao_token_loja (id, tenant_id, unidade_id, cliente) values ($1,$2,null,'farol')`, [daEmpresa, T]);
      expect(await farol.entregar(envioPara(base, U2))).toEqual({ entregue: true });
      expect(await farol.entregar(envioPara(base, U_APAGADA))).toMatchObject({ entregue: false });
      await q(`delete from integracao_token_loja where id = $1`, [daEmpresa]);
      // revogada, vencida, de outro cliente, ou a ligação (Hub DMS) revogada: não entra
      await q(`update integracao_token_loja set revogado_em = now() where id = $1`, [TOKEN]);
      expect(await farol.entregar(envioPara(base, U1))).toMatchObject({ entregue: false });
      await q(`update integracao_token_loja set revogado_em = null, expira_em = now() - interval '1 minute' where id = $1`, [TOKEN]);
      expect(await farol.entregar(envioPara(base, U1))).toMatchObject({ entregue: false });
      await q(`update integracao_token_loja set expira_em = null, cliente = 'liame' where id = $1`, [TOKEN]);
      expect(await farol.entregar(envioPara(base, U1))).toMatchObject({ entregue: false });
      await q(`update integracao_token_loja set cliente = 'farol' where id = $1`, [TOKEN]);
      await q(`insert into integracao_ligacao (id, tenant_id, revogado_em) values ($1,$2, now())`, [TOKEN, T]);
      expect(await farol.entregar(envioPara(base, U1))).toMatchObject({ entregue: false });
      await q(`delete from integracao_ligacao where id = $1`, [TOKEN]);
      expect(await farol.entregar(envioPara(base, U1))).toEqual({ entregue: true });
      // sem o alerta montado (Farol antigo): o motivo volta ao Farol
      expect(await farol.entregar({ ...envioPara(base, U1), alerta: undefined })).toMatchObject({ entregue: false, erro: expect.stringMatching(/sem o alerta/) });
    });

    it('uma volta: busca os envios de KDS, guarda e devolve o resultado de cada um; a credencial recusada espera', async () => {
      const antes = { url: process.env.FAROL_ALERTAS_URL, token: process.env.FAROL_ALERTAS_TOKEN };
      const chamadas: { url: string; corpo: any; auth: string | null }[] = [];
      const lote = [envioPara(base, U1), envioPara(envios[0], U1), envioPara(base, U3)];
      let status = 200;
      const espiao = jest.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
        chamadas.push({ url: String(url), corpo: JSON.parse(init?.body ?? '{}'), auth: init?.headers?.Authorization ?? null });
        if (status !== 200) return new Response('{}', { status });
        if (String(url).endsWith('/reivindicar')) return new Response(JSON.stringify({ envios: lote }), { status: 200 });
        return new Response('{"ok":true}', { status: 200 });
      });
      try {
        delete process.env.FAROL_ALERTAS_URL;
        expect(await farol.umaVolta()).toBeNull(); // desligado: nem chama
        expect(chamadas).toHaveLength(0);
        process.env.FAROL_ALERTAS_URL = 'https://farol.teste/';
        process.env.FAROL_ALERTAS_TOKEN = 'fart_teste';
        expect(await farol.umaVolta()).toEqual({ levados: 3, entregues: 2, recusados: 1 });
        expect(chamadas[0]).toEqual({ url: 'https://farol.teste/v1/envios/reivindicar', corpo: { limite: 20, tipos: ['kds'] }, auth: 'Bearer fart_teste' });
        expect(chamadas.slice(1).map((c) => [c.url.replace('https://farol.teste/v1/envios/', ''), c.corpo])).toEqual([
          [`${lote[0].id}/resultado`, { entregue: true }],
          [`${lote[1].id}/resultado`, { entregue: true }],
          [`${lote[2].id}/resultado`, { entregue: false, erro: 'esta loja do Regem não existe mais ou não está ligada ao Farol' }],
        ]);
        // a credencial recusada: nada é levado, e o tick espera antes de tentar de novo
        status = 401;
        chamadas.length = 0;
        expect(await farol.umaVolta()).toBeNull();
        await farol.tick();
        expect(chamadas).toHaveLength(1);
      } finally {
        espiao.mockRestore();
        if (antes.url === undefined) delete process.env.FAROL_ALERTAS_URL;
        else process.env.FAROL_ALERTAS_URL = antes.url;
        if (antes.token === undefined) delete process.env.FAROL_ALERTAS_TOKEN;
        else process.env.FAROL_ALERTAS_TOKEN = antes.token;
      }
    });

    // KDS-R1-26: a espera valia só para a recusa da BUSCA. A recusa do RESULTADO (credencial que o Farol não aceita mais)
    // seguia mandando o resultado de cada envio do lote e buscava de novo 10 s depois, sem espera (contrato: 5 min).
    it('KDS-R1-26: a credencial recusada ao devolver o resultado também espera 5 min (e não manda os outros)', async () => {
      const antes = { url: process.env.FAROL_ALERTAS_URL, token: process.env.FAROL_ALERTAS_TOKEN };
      const chamadas: string[] = [];
      const lote = [envioPara(base, U1), envioPara(envios[0], U1)];
      const espiao = jest.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
        chamadas.push(String(url));
        if (String(url).endsWith('/reivindicar')) return new Response(JSON.stringify({ envios: lote }), { status: 200 });
        return new Response('{}', { status: 401 });
      });
      try {
        process.env.FAROL_ALERTAS_URL = 'https://farol.teste';
        process.env.FAROL_ALERTAS_TOKEN = 'fart_teste';
        (farol as any).esperarAte = 0; // a espera do teste anterior não vale aqui
        await farol.umaVolta();
        expect(chamadas.filter((u) => u.endsWith('/resultado'))).toHaveLength(1); // parou no primeiro recusado
        const antesDoTick = chamadas.length;
        await farol.tick(); // dentro da espera: nem busca
        expect(chamadas).toHaveLength(antesDoTick);
        expect((farol as any).esperarAte - Date.now()).toBeGreaterThan(4 * 60_000);
      } finally {
        espiao.mockRestore();
        (farol as any).esperarAte = 0;
        if (antes.url === undefined) delete process.env.FAROL_ALERTAS_URL;
        else process.env.FAROL_ALERTAS_URL = antes.url;
        if (antes.token === undefined) delete process.env.FAROL_ALERTAS_TOKEN;
        else process.env.FAROL_ALERTAS_TOKEN = antes.token;
      }
    });
  });
});
