import { readFileSync } from 'fs';
import { join } from 'path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { AtendenteRespostasService, conversaDoRegistro } from './atendente-respostas.service';
import { respostasDoAtendente } from '../atendimento/desempenho-do-atendente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS EM ANDAMENTO DO ATENDENTE (A3, mig 522, só nuvem) contra o Postgres real (TEST_PG_URL): a entrega repetida não
// vira outra resposta, só o dono da pega fecha a linha, a rotina retoma a que parou (a mais nova de cada conversa; as mais
// velhas viram "superada" e o texto delas vai junto), duas rotinas ao mesmo tempo nunca pegam a mesma, e a limpeza.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('atendente-respostas-pg.spec: sem TEST_PG_URL — PULADO');

const MIGRATION_522 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '522_atendente_resposta.sql');

descrever('as respostas em andamento do atendente no Postgres (mig 522)', () => {
  jest.setTimeout(60_000);
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const respostas = new AtendenteRespostasService(db);
  const empresas: string[] = [];
  const envAntes = process.env.EDGE_MODE;

  const novaEmpresa = async (nome: string) => {
    const cnpj = String(Math.floor(Math.random() * 1e14)).padStart(14, '6');
    const id = (await pool.query(`insert into empresa (nome, cnpj) values ($1, $2) returning id`, [nome, cnpj])).rows[0].id as string;
    empresas.push(id);
    return id;
  };
  const msgDe = (tenantId: string, de: string, texto: string, mensagemId: string) => ({ provedor: 'cloud', tenantId, de, tipo: 'text', texto, mensagemId, conversa: 'ficha' });
  /** Faz a pega da linha "vencer" (a API morreu há 5 min). */
  const envelhecer = (id: string, minutos = 5) =>
    pool.query(`update atendente_resposta set pega_em = clock_timestamp() - make_interval(mins => $2), criado_em = criado_em - make_interval(mins => $2) where id = $1`, [id, minutos]);

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    // Só nuvem: o banco do CI é de loja (a 522 é pulada lá). Trava `empresa` primeiro (ERR-377).
    const aplicar = () => repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_522, 'utf8'))));
    const r = (await aplicar()) as unknown as any[];
    const conferencia = (Array.isArray(r) ? r[r.length - 1] : r).rows as any[];
    expect(conferencia.find((l) => l.o_que === 'tabela')).toMatchObject({ nome: 'atendente_resposta', detalhe: 'true' });
    expect(conferencia.find((l) => l.o_que === 'colunas')?.detalhe).toBe('10');
    expect(conferencia.filter((l) => l.o_que === 'indice')).toHaveLength(5);
    expect(conferencia.find((l) => l.o_que === 'restricao')?.nome).toBe('ck_atendente_resposta_situacao');
    await aplicar(); // reaplicar não quebra (idempotente)
  });

  afterAll(async () => {
    if (envAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = envAntes;
    if (empresas.length) {
      await pool.query('delete from atendente_resposta where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  it('registra; a mesma mensagem de novo é "repetida"; só quem tem o carimbo da pega fecha', async () => {
    const t = await novaEmpresa('Respostas A');
    const m = msgDe(t, '5521911110000', 'tem coca?', 'w1');
    const reg = await respostas.comecar(m);
    expect(reg).toMatchObject({ id: expect.any(String), pegaEm: expect.any(String) });
    expect(await respostas.comecar(m)).toBe('repetida');
    const r = reg as any;
    expect(await respostas.terminar({ id: r.id, pegaEm: '2000-01-01 00:00:00+00' }, 'respondida')).toBe(false);
    expect(await respostas.terminar(r, 'respondida')).toBe(true);
    expect(await respostas.terminar(r, 'respondida')).toBe(false); // já fechada
    const [l] = (await pool.query('select situacao, msg from atendente_resposta where id = $1', [r.id])).rows;
    expect(l.situacao).toBe('respondida');
    expect(l.msg.texto).toBe('tem coca?');
  });

  it('a rotina retoma a que parou (a mais nova da conversa); a mais velha vira "superada" e o texto dela vai junto', async () => {
    const t = await novaEmpresa('Respostas B');
    const de = '5521922220000';
    const velha = (await respostas.comecar(msgDe(t, de, 'quero um x-bacon', 'v1'))) as any;
    const nova = (await respostas.comecar(msgDe(t, de, 'e uma coca', 'v2'))) as any;
    await envelhecer(velha.id, 6);
    await envelhecer(nova.id, 5);
    const viva = (await respostas.comecar(msgDe(t, '5521933330000', 'oi', 'v3'))) as any; // outra conversa, viva
    const paradas = (await respostas.pegarAsParadas()).filter((p) => p.msg.tenantId === t);
    expect(paradas).toHaveLength(1);
    expect(paradas[0]).toMatchObject({ id: nova.id, tentativas: 2, antes: ['quero um x-bacon'] });
    expect(paradas[0].pegaEm).not.toBe(nova.pegaEm);
    const situacoes = (await pool.query('select id, situacao from atendente_resposta where tenant_id = $1 order by criado_em', [t])).rows;
    expect(situacoes).toEqual([
      { id: velha.id, situacao: 'superada' },
      { id: nova.id, situacao: 'respondendo' },
      { id: viva.id, situacao: 'respondendo' },
    ]);
    // A pega nova é recente: a rotina seguinte não pega de novo; o dono novo fecha, o antigo não.
    expect((await respostas.pegarAsParadas()).filter((p) => p.msg.tenantId === t)).toHaveLength(0);
    expect(await respostas.terminar(nova, 'respondida')).toBe(false);
    expect(await respostas.terminar(paradas[0], 'respondida')).toBe(true);
  });

  it('a mensagem nova leva o texto da resposta que morreu na mesma conversa (e só da que morreu)', async () => {
    const t = await novaEmpresa('Respostas C');
    const de = '5521944440000';
    const morta = (await respostas.comecar(msgDe(t, de, 'cadê meu pedido?', 'c1'))) as any;
    await envelhecer(morta.id, 4);
    expect(await respostas.juntarAsQueMorreram(t, conversaDoRegistro({ tenantId: t, de }))).toEqual(['cadê meu pedido?']);
    await respostas.comecar(msgDe(t, de, 'oi de novo', 'c2'));
    expect(await respostas.juntarAsQueMorreram(t, conversaDoRegistro({ tenantId: t, de }))).toEqual([]); // a viva fica
  });

  it('duas rotinas ao mesmo tempo nunca pegam a mesma resposta parada', async () => {
    const t = await novaEmpresa('Respostas D');
    for (let i = 0; i < 6; i++) {
      const r = (await respostas.comecar(msgDe(t, `55219555500${i}0`, `msg ${i}`, `d${i}`))) as any;
      await envelhecer(r.id, 5);
    }
    const [a, b] = await Promise.all([respostas.pegarAsParadas(4), respostas.pegarAsParadas(4)]);
    const ids = [...a, ...b].filter((p) => p.msg.tenantId === t).map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(6);
  });

  // O DESEMPENHO DO ATENDENTE (D1, `regem-desempenho-atendente.html`): respondidas, falhas, o tempo até responder e os áudios.
  it('desempenho do atendente: respondidas, falhas, o tempo (mediana e 90%) e os áudios — da empresa, só o período', async () => {
    const t = await novaEmpresa('Respostas F');
    const outra = await novaEmpresa('Respostas G');
    const um = (await respostas.comecar(msgDe(t, '5521977770000', 'oi', 'f1'))) as any;
    const dois = (await respostas.comecar({ ...msgDe(t, '5521977770001', '', 'f2'), tipo: 'audio' })) as any;
    const tres = (await respostas.comecar(msgDe(t, '5521977770002', 'cadê?', 'f3'))) as any;
    await respostas.terminar(um, 'respondida');
    await respostas.terminar(dois, 'respondida');
    await respostas.terminar(tres, 'falhou');
    // os tempos medidos: 4 s e 10 s (a mediana de [4, 10] = 7; os 90% = 9,4 → 9)
    await pool.query(`update atendente_resposta set respondida_em = criado_em + interval '4 seconds' where id = $1`, [um.id]);
    await pool.query(`update atendente_resposta set respondida_em = criado_em + interval '10 seconds' where id = $1`, [dois.id]);
    await respostas.comecar(msgDe(outra, '5521977770003', 'de outra empresa', 'g1'));
    const j = { de: new Date(Date.now() - 3600_000).toISOString(), ate: new Date(Date.now() + 60_000).toISOString() };
    expect(await respostasDoAtendente(db, t, j)).toEqual({ respondidas: 2, falhas: 1, segMediana: 7, seg90: 9, audiosRecebidos: 1 });
    // o período antes delas: nada (e o tempo fica "sem medida", nunca zero)
    const antes = { de: new Date(Date.now() - 7200_000).toISOString(), ate: new Date(Date.now() - 3600_000).toISOString() };
    expect(await respostasDoAtendente(db, t, antes)).toEqual({ respondidas: 0, falhas: 0, segMediana: null, seg90: null, audiosRecebidos: 0 });
  });

  it('a limpeza diária tira o que passou de 30 dias', async () => {
    const t = await novaEmpresa('Respostas E');
    const r = (await respostas.comecar(msgDe(t, '5521966660000', 'antiga', 'e1'))) as any;
    await pool.query(`update atendente_resposta set criado_em = clock_timestamp() - interval '31 days', situacao = 'respondida' where id = $1`, [r.id]);
    await respostas.comecar(msgDe(t, '5521966660000', 'nova', 'e2'));
    await respostas.limpar();
    const ficou = (await pool.query('select msg ->> $2 as texto from atendente_resposta where tenant_id = $1', [t, 'texto'])).rows.map((l) => l.texto);
    expect(ficou).toEqual(['nova']);
  });
});
