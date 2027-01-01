import { readFileSync } from 'fs';
import { join } from 'path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { AtendenteMemoriaService } from './atendente-memoria.service';
import { papoForaDoAssunto, respostasEmAudio } from '../atendimento/desempenho-do-atendente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MEMÓRIA DO ATENDENTE (mig 519, só nuvem) contra o Postgres real (TEST_PG_URL): a migration aplica e reaplica, a
// conversa guarda e lê as últimas vezes (com as consultas, na ordem, só das últimas horas e só daquela conversa e empresa),
// e a limpeza tira o que passou de 30 dias.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('atendente-memoria-pg.spec: sem TEST_PG_URL — PULADO');

const MIGRATION_519 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '519_atendente_turno.sql');

descrever('a memória do atendente no Postgres (mig 519)', () => {
  jest.setTimeout(60_000);
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const memoria = new AtendenteMemoriaService(db);
  const empresas: string[] = [];
  const envAntes = process.env.EDGE_MODE;

  const novaEmpresa = async (nome: string) => {
    const cnpj = String(Math.floor(Math.random() * 1e14)).padStart(14, '7');
    const id = (await pool.query(`insert into empresa (nome, cnpj) values ($1, $2) returning id`, [nome, cnpj])).rows[0].id as string;
    empresas.push(id);
    return id;
  };

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    // Só nuvem: o banco do CI é de loja (a 519 é pulada lá). Trava `empresa` primeiro (ERR-377).
    const aplicar = () => repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_519, 'utf8'))));
    const r = (await aplicar()) as unknown as any[];
    const conferencia = (Array.isArray(r) ? r[r.length - 1] : r).rows as any[];
    expect(conferencia.find((l) => l.o_que === 'tabela')).toMatchObject({ nome: 'atendente_turno', detalhe: 'true' });
    expect(conferencia.find((l) => l.o_que === 'colunas')?.detalhe).toBe('8');
    expect(conferencia.filter((l) => l.o_que === 'indice').map((l) => l.nome).sort()).toEqual(['atendente_turno_pkey', 'ix_atendente_turno_conversa', 'ix_atendente_turno_criado']);
    await aplicar(); // reaplicar não quebra (idempotente)
  });

  afterAll(async () => {
    if (envAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = envAntes;
    if (empresas.length) {
      await pool.query('delete from atendente_turno where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  it('guarda e lê as últimas vezes da conversa, da mais velha para a mais nova, com as consultas', async () => {
    const t = await novaEmpresa('Casa do Hambúrguer (memória)');
    const conversa = `${t}:5521999990000`;
    for (let i = 1; i <= 12; i++) {
      await memoria.guardar(t, conversa, { pergunta: `pergunta ${i}`, resposta: `resposta ${i}`, consultas: i % 2 ? ['buscar_no_cardapio'] : [] }, { ms: i * 100 });
    }
    const vezes = await memoria.ler(t, conversa);
    expect(vezes).toHaveLength(10);
    expect(vezes[0]).toMatchObject({ pergunta: 'pergunta 3', resposta: 'resposta 3', consultas: ['buscar_no_cardapio'] });
    expect(vezes[9]).toMatchObject({ pergunta: 'pergunta 12', consultas: [] });
    expect(vezes[9].hora).toMatch(/^\d{2}:\d{2}$/);
    // A trilha fica gravada (sem texto) para medir.
    const trilha = (await pool.query(`select trilha from atendente_turno where tenant_id = $1 order by criado_em desc limit 1`, [t])).rows[0].trilha;
    expect(trilha).toEqual({ ms: 1200 });
  });

  it('não mistura conversas nem empresas e deixa de fora o que passou das 6 horas', async () => {
    const a = await novaEmpresa('Loja A (memória)');
    const b = await novaEmpresa('Loja B (memória)');
    await memoria.guardar(a, `${a}:5521911111111`, { pergunta: 'da A', resposta: 'ok', consultas: [] }, null);
    await memoria.guardar(b, `${a}:5521911111111`, { pergunta: 'da B com a chave da A', resposta: 'ok', consultas: [] }, null);
    await memoria.guardar(a, `${a}:5521922222222`, { pergunta: 'outro cliente', resposta: 'ok', consultas: [] }, null);
    await pool.query(
      `insert into atendente_turno (tenant_id, conversa, pergunta, resposta, criado_em) values ($1, $2, 'velha', 'ok', clock_timestamp() - interval '7 hours')`,
      [a, `${a}:5521911111111`],
    );
    const vezes = await memoria.ler(a, `${a}:5521911111111`);
    expect(vezes.map((v) => v.pergunta)).toEqual(['da A']);
  });

  it('os avisos do pedido consultado voltam com a vez (ERR-2175); a vez sem consulta volta sem eles', async () => {
    const t = await novaEmpresa('Loja dos avisos (memória)');
    const avisos = { semAviso: true, semAvisoDoPronto: false, avisaDaSaida: true, avisaNaVez: false, deOutroTelefone: false };
    await memoria.guardar(t, `${t}:5521955555555`, { pergunta: 'cadê?', resposta: 'em produção', consultas: ['pedidos_do_cliente'] }, { avisos });
    await memoria.guardar(t, `${t}:5521955555555`, { pergunta: 'ok', resposta: 'combinado', consultas: [] }, { avisos: null });
    const vezes = await memoria.ler(t, `${t}:5521955555555`);
    expect(vezes.map((v) => v.avisos)).toEqual([avisos, undefined]);
  });

  it('a memória do pedido é outra conversa (o pedido novo começa limpo)', async () => {
    const t = await novaEmpresa('Loja C (memória)');
    await memoria.guardar(t, `${t}:5521933333333`, { pergunta: 'antes do pedido', resposta: 'ok', consultas: [] }, null);
    expect(await memoria.ler(t, `${t}:5521933333333:p77`)).toEqual([]);
  });

  it('pergunta ou resposta vazia não é guardada', async () => {
    const t = await novaEmpresa('Loja D (memória)');
    await memoria.guardar(t, `${t}:5521944444444`, { pergunta: '  ', resposta: 'x', consultas: [] }, null);
    await memoria.guardar(t, `${t}:5521944444444`, { pergunta: 'x', resposta: '', consultas: [] }, null);
    expect(await memoria.ler(t, `${t}:5521944444444`)).toEqual([]);
  });

  // O DESEMPENHO DO ATENDENTE (D1): as respostas que saíram em ÁUDIO são as vezes com `trilha.falou` (o que o motor grava).
  it('desempenho do atendente: as respostas em áudio pela trilha — da empresa e do período', async () => {
    const t = await novaEmpresa('Áudio A');
    const outra = await novaEmpresa('Áudio B');
    await memoria.guardar(t, `${t}:1`, { pergunta: 'oi', resposta: 'olá', consultas: [] }, { ms: 100, audio: true, falou: true });
    await memoria.guardar(t, `${t}:2`, { pergunta: 'cardápio?', resposta: 'aqui', consultas: [] }, { ms: 100, audio: false, falou: false });
    await memoria.guardar(t, `${t}:3`, { pergunta: 'e a coca?', resposta: 'tem', consultas: [] }, { ms: 100, audio: true, falou: true });
    await memoria.guardar(outra, `${outra}:1`, { pergunta: 'oi', resposta: 'olá', consultas: [] }, { ms: 100, falou: true });
    const j = { de: new Date(Date.now() - 3600_000).toISOString(), ate: new Date(Date.now() + 60_000).toISOString() };
    expect(await respostasEmAudio(db, t, j)).toBe(2);
    expect(await respostasEmAudio(db, t, { de: new Date(Date.now() - 7200_000).toISOString(), ate: new Date(Date.now() - 3600_000).toISOString() })).toBe(0);
  });

  // O PAPO FORA DO ASSUNTO (mig 575 — a marca mora na trilha, sem coluna nova): a vez calada não volta no `ler` (não ocupa o
  // lugar das respondidas nem vira par na memória da IA), mas entra nas últimas falas (o contexto da conferência leve); a marca
  // das outras volta; e o Desempenho conta as despedidas, as caladas e as conversas — só da empresa e do período.
  it('o papo fora do assunto: a calada fica fora do ler, entra nas últimas falas, a marca volta e o desempenho conta', async () => {
    const t = await novaEmpresa('Papo A (memória)');
    const outra = await novaEmpresa('Papo B (memória)');
    const conversa = `${t}:5521955550000`;
    await memoria.guardar(t, conversa, { pergunta: 'quero um x-bacon', resposta: 'Anotado!', consultas: ['buscar_no_cardapio'] }, { ms: 100 });
    await memoria.guardar(t, conversa, { pergunta: 'kkkk', resposta: 'Haha 😄', consultas: [] }, { ms: 100, assunto: 'fora' });
    await memoria.guardar(t, conversa, { pergunta: 'e o futebol?', resposta: 'Por aqui eu cuido dos pedidos!', consultas: [] }, { ms: 100, assunto: 'encerrou' });
    await memoria.guardarCalado(t, conversa, 'e o vôlei?', { assunto: 'calado' });
    await memoria.guardarCalado(t, conversa, 'e o basquete?', { assunto: 'calado' });
    await memoria.guardarCalado(t, conversa, '   ', { assunto: 'calado' }); // vazia não é guardada
    await memoria.guardarCalado(outra, `${outra}:1`, 'kkk', { assunto: 'calado' });

    const vezes = await memoria.ler(t, conversa);
    expect(vezes.map((v) => [v.pergunta, v.assunto ?? null])).toEqual([
      ['quero um x-bacon', null],
      ['kkkk', 'fora'],
      ['e o futebol?', 'encerrou'],
    ]);
    expect(await memoria.ultimasFalas(t, conversa, 3)).toEqual(['e o futebol?', 'e o vôlei?', 'e o basquete?']);
    expect(await memoria.ultimasFalas(t, `${t}:5521900000000`)).toEqual([]);

    const j = { de: new Date(Date.now() - 3600_000).toISOString(), ate: new Date(Date.now() + 60_000).toISOString() };
    expect(await papoForaDoAssunto(db, t, j)).toEqual({ despedidas: 1, caladas: 2, conversas: 1 });
    expect(await papoForaDoAssunto(db, t, { de: new Date(Date.now() - 7200_000).toISOString(), ate: new Date(Date.now() - 3600_000).toISOString() })).toEqual({ despedidas: 0, caladas: 0, conversas: 0 });
  });

  it('a limpeza diária tira o que passou de 30 dias e deixa o resto', async () => {
    const t = await novaEmpresa('Loja E (memória)');
    await pool.query(
      `insert into atendente_turno (tenant_id, conversa, pergunta, resposta, criado_em) values ($1, 'c', 'velha', 'ok', clock_timestamp() - interval '31 days'), ($1, 'c', 'nova', 'ok', clock_timestamp() - interval '29 days')`,
      [t],
    );
    await memoria.limpar();
    const ficou = (await pool.query(`select pergunta from atendente_turno where tenant_id = $1 and conversa = 'c'`, [t])).rows.map((l) => l.pergunta);
    expect(ficou).toEqual(['nova']);
  });
});
