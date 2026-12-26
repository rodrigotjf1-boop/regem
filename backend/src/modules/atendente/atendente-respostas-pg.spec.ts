// O executor das ferramentas importa os controladores das rotas do robô (todo o cardápio): fora desta spec.
jest.mock('./atendente-ferramentas.service', () => ({ AtendenteFerramentasService: class {} }));

import { readFileSync } from 'fs';
import { join } from 'path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { AtendenteRespostasService, conversaDoRegistro } from './atendente-respostas.service';
import { respostasDoAtendente, usoDoAtendentePorEmpresa } from '../atendimento/desempenho-do-atendente';
import { ContadorDoAtendenteService, apagarContadorVelho, primeiroDiaRecalculado, recalcularContador } from '../atendimento/contador-do-atendente';
import { dataNoFuso } from '../../common/data';
import { AtendenteService } from './atendente.service';
import { AgentesService } from '../agentes/agentes.service';
import { abrirChamadoPeloRobo } from '../atendimento/abrir-chamado';
import { estadoDaPausa } from '../whatsapp/robo-pausa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS EM ANDAMENTO DO ATENDENTE (A3, mig 522, só nuvem) contra o Postgres real (TEST_PG_URL): a entrega repetida não
// vira outra resposta, só o dono da pega fecha a linha, a rotina retoma a que parou (a mais nova de cada conversa; as mais
// velhas viram "superada" e o texto delas vai junto), duas rotinas ao mesmo tempo nunca pegam a mesma, e a limpeza.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('atendente-respostas-pg.spec: sem TEST_PG_URL — PULADO');

const MIGRATION_522 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '522_atendente_resposta.sql');
// O contador diário (mig 544, D2, só nuvem): as respostas do desempenho leem dele a parte de antes do corte (ERR-273: a migration
// nova entra em toda spec que lê a tabela).
const MIGRATION_544 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '544_atendente_dia.sql');
// O medidor de IA (mig 415, só nuvem): o custo do uso por empresa (D3) sai dele.
const MIGRATION_415 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '415_ia_por_empresa.sql');
// H1 do Mister (mig 574, só nuvem): o medidor ganha a parte de 1 hora da gravação no cache — quem grava o uso escreve nela.
const MIGRATION_574 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '574_mister_cache_e_citacao.sql');
// O papo fora do assunto (mig 575, só nuvem): a situação 'calada' — a mensagem que ficou sem resposta de propósito (ERR-273).
const MIGRATION_575 = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '575_atendente_fora_do_assunto.sql');
// O caso que o robô abre (o atendente parado): a pausa e a configuração do robô, o horário da equipe e os assuntos, só nuvem.
const MIGRATIONS_DO_CASO = ['342_robo_pausa_e_config.sql', '379_horario_da_equipe.sql', '381_assuntos_do_atendente.sql'].map((m) => join(__dirname, '..', '..', '..', '..', 'database', 'migrations', m));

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
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_544, 'utf8'))));
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_415, 'utf8'))));
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_574, 'utf8'))));
    const aplicar575 = () => repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_575, 'utf8'))));
    const r575 = (await aplicar575()) as unknown as any[];
    const regra = ((Array.isArray(r575) ? r575[r575.length - 1] : r575).rows as any[]).find((l) => l.nome === 'ck_atendente_resposta_situacao');
    expect(regra?.detalhe).toContain("'calada'");
    await aplicar575(); // reaplicar não quebra (idempotente) e não troca a regra de novo
    for (const m of MIGRATIONS_DO_CASO) await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(m, 'utf8'))));
  });

  afterAll(async () => {
    if (envAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = envAntes;
    if (empresas.length) {
      await pool.query('delete from atendente_resposta where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      for (const t of ['atendente_dia', 'ia_uso_dia', 'atendimento_chamado', 'cardapio_config', 'unidade']) await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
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
    expect(await respostasDoAtendente(db, t, null, j)).toEqual({ respondidas: 2, falhas: 1, segMediana: 7, seg90: 9, audiosRecebidos: 1 });
    // o período antes delas: nada (e o tempo fica "sem medida", nunca zero)
    const antes = { de: new Date(Date.now() - 7200_000).toISOString(), ate: new Date(Date.now() - 3600_000).toISOString() };
    expect(await respostasDoAtendente(db, t, null, antes)).toEqual({ respondidas: 0, falhas: 0, segMediana: null, seg90: null, audiosRecebidos: 0 });
  });

  // O PAPO FORA DO ASSUNTO (mig 575): a mensagem que ficou sem resposta de propósito fecha como 'calada' — fora das respondidas e
  // do tempo até responder (senão o "resolveu" e a mediana do Desempenho mentem); a conversa continua contada; e a rotina das
  // paradas nunca a retoma.
  it("o papo fora do assunto: a calada fecha como 'calada', fica fora das respondidas e do tempo, e a rotina não a retoma", async () => {
    const t = await novaEmpresa('Respostas calada');
    const de = '5521966660000';
    const respondida = (await respostas.comecar(msgDe(t, de, 'você gosta de futebol?', 'k1'))) as any;
    const calada = (await respostas.comecar(msgDe(t, de, 'e de vôlei?', 'k2'))) as any;
    expect(await respostas.terminar(respondida, 'respondida')).toBe(true);
    expect(await respostas.terminar(calada, 'calada')).toBe(true);
    await pool.query(`update atendente_resposta set respondida_em = criado_em + interval '6 seconds' where id = $1`, [respondida.id]);
    await pool.query(`update atendente_resposta set respondida_em = criado_em + interval '1 second' where id = $1`, [calada.id]);
    expect((await pool.query('select situacao from atendente_resposta where id = $1', [calada.id])).rows[0].situacao).toBe('calada');
    const j = { de: new Date(Date.now() - 3600_000).toISOString(), ate: new Date(Date.now() + 60_000).toISOString() };
    expect(await respostasDoAtendente(db, t, null, j)).toEqual({ respondidas: 1, falhas: 0, segMediana: 6, seg90: 6, audiosRecebidos: 0 });
    // O contador diário: a conversa conta; a calada não é respondida nem falha (antes de envelhecer: as duas no mesmo dia).
    await recalcularContador(db, dataNoFuso(new Date(Date.now() - 86_400_000)), { soDaEmpresa: t });
    const dia = (await pool.query('select conversas, respondidas, falhas from atendente_dia where tenant_id = $1', [t])).rows;
    expect(dia).toEqual([{ conversas: 1, respondidas: 1, falhas: 0 }]);
    // Velha, ela não é "parada": a rotina só retoma a que ficou 'respondendo'.
    await envelhecer(calada.id, 6);
    expect((await respostas.pegarAsParadas()).filter((p) => p.msg.tenantId === t)).toHaveLength(0);
  });

  // O CONTADOR DIÁRIO (D2, mig 544 — DS-4): a loja pelo cardápio da conversa, o canal, a volta que recalcula sem somar em cima, as
  // respostas de antes do corte pelo contador (qualquer período) e os 13 meses.
  it('o contador diário: por loja e canal, recalculado sem somar em cima; as respostas por loja e de antes do corte', async () => {
    const t = await novaEmpresa('Respostas H');
    const loja = async (nome: string) => (await pool.query(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, nome])).rows[0].id as string;
    const lojaA = await loja('Loja A');
    const lojaB = await loja('Loja B');
    const tok = (l: string) => `tk-contador-${l}-${t.slice(0, 8)}`;
    await pool.query(`insert into cardapio_config (tenant_id, unidade_id, token) values ($1, $2, $3), ($1, $4, $5)`, [t, lojaA, tok('a'), lojaB, tok('b')]);
    const resp = async (tel: string, id: string, extra: Record<string, unknown>, fim: 'respondida' | 'falhou', seg?: number) => {
      const r = (await respostas.comecar({ ...msgDe(t, tel, 'oi', id), ...extra })) as any;
      await respostas.terminar(r, fim);
      if (seg != null) await pool.query(`update atendente_resposta set respondida_em = criado_em + make_interval(secs => $2) where id = $1`, [r.id, seg]);
    };
    await resp('5521933330001', 'h1', { cardapioToken: tok('a') }, 'respondida', 3);
    await resp('5521933330002', 'h2', { cardapioToken: tok('a') }, 'respondida', 5);
    await resp('5521933330003', 'h3', { cardapioToken: tok('a'), plataforma: 'ifood' }, 'respondida', 8);
    await resp('5521933330004', 'h4', { cardapioToken: tok('b') }, 'falhou');

    const agora = new Date();
    const linhasDoContador = async () =>
      (
        await pool.query(
          `select coalesce(u.nome, 'sem loja') as loja, d.canal, d.conversas, d.respondidas, d.falhas, d.segundos
             from atendente_dia d left join unidade u on u.id = d.unidade_id where d.tenant_id = $1 order by 1, 2`,
          [t],
        )
      ).rows;
    expect(await recalcularContador(db, primeiroDiaRecalculado(agora), { soDaEmpresa: t })).toBe(3);
    const esperado = [
      { loja: 'Loja A', canal: 'ifood', conversas: 1, respondidas: 1, falhas: 0, segundos: [8] },
      { loja: 'Loja A', canal: 'whatsapp', conversas: 2, respondidas: 2, falhas: 0, segundos: [3, 5] },
      { loja: 'Loja B', canal: 'whatsapp', conversas: 1, respondidas: 0, falhas: 1, segundos: [] },
    ];
    expect(await linhasDoContador()).toEqual(esperado);
    // A volta seguinte regrava a mesma linha — nunca soma em cima.
    await recalcularContador(db, primeiroDiaRecalculado(agora), { soDaEmpresa: t });
    expect(await linhasDoContador()).toEqual(esperado);

    // As respostas por loja (a parte recente, pela resposta): "a da loja OU sem loja" (V4).
    const j = { de: new Date(Date.now() - 3600_000).toISOString(), ate: new Date(Date.now() + 60_000).toISOString() };
    // tempos [3, 5, 8]: a mediana 5; os 90% = 7,4 → 7
    expect(await respostasDoAtendente(db, t, lojaA, j)).toEqual({ respondidas: 3, falhas: 0, segMediana: 5, seg90: 7, audiosRecebidos: 0 });
    expect(await respostasDoAtendente(db, t, lojaB, j)).toEqual({ respondidas: 0, falhas: 1, segMediana: null, seg90: null, audiosRecebidos: 0 });

    // Antes do corte (40 dias atrás), só o contador sabe: o período longo soma as duas fontes e os tempos saem da lista inteira.
    const dia40 = dataNoFuso(new Date(Date.now() - 40 * 86_400_000));
    await pool.query(
      `insert into atendente_dia (tenant_id, unidade_id, canal, dia, conversas, respondidas, falhas, audios_recebidos, segundos)
       values ($1, $2, 'whatsapp', $3::date, 9, 10, 2, 1, '{2,4,6}')`,
      [t, lojaA, dia40],
    );
    const longo = { de: new Date(Date.now() - 45 * 86_400_000).toISOString(), ate: j.ate };
    // tempos [2, 3, 4, 5, 6, 8]: a mediana 4,5 → 5 (arredonda); os 90% = 7
    expect(await respostasDoAtendente(db, t, lojaA, longo)).toEqual({ respondidas: 13, falhas: 2, segMediana: 5, seg90: 7, audiosRecebidos: 1 });
    expect(await respostasDoAtendente(db, t, lojaB, longo)).toMatchObject({ respondidas: 0, falhas: 1 });

    // 13 meses: o que passou sai.
    const dia14m = dataNoFuso(new Date(Date.now() - 425 * 86_400_000));
    await pool.query(`insert into atendente_dia (tenant_id, unidade_id, canal, dia, conversas) values ($1, $2, 'whatsapp', $3::date, 1)`, [t, lojaA, dia14m]);
    await apagarContadorVelho(db, dataNoFuso(agora));
    expect((await pool.query(`select count(*)::int as n from atendente_dia where tenant_id = $1 and dia = $2::date`, [t, dia14m])).rows[0].n).toBe(0);
    expect((await pool.query(`select count(*)::int as n from atendente_dia where tenant_id = $1 and dia = $2::date`, [t, dia40])).rows[0].n).toBe(1);
  });

  // O USO POR EMPRESA (D3, DS-5): só números, os últimos N dias, "resolveu sozinho" pelos casos do mesmo cliente no mesmo dia, o
  // custo pelo medidor e a empresa que fica de fora (a de avaliação).
  it('o uso do atendente por empresa (Console): conversas, resolveu sozinho, falhas, tempo, custo — e quem fica de fora', async () => {
    const t = await novaEmpresa('Uso I');
    const fora = await novaEmpresa('Uso J (fica de fora)');
    const hoje = dataNoFuso(new Date());
    const dia10 = dataNoFuso(new Date(Date.now() - 10 * 86_400_000));
    await pool.query(
      `insert into atendente_dia (tenant_id, unidade_id, canal, dia, conversas, respondidas, falhas, segundos)
       values ($1, null, 'whatsapp', $2::date, 4, 6, 1, '{2,4,6}'), ($1, null, 'whatsapp', $3::date, 5, 5, 3, '{20}'),
              ($4, null, 'whatsapp', $2::date, 7, 7, 0, '{1}')`,
      [t, hoje, dia10, fora],
    );
    // Um cliente passou à equipe hoje (dois casos do mesmo cliente no mesmo dia contam uma conversa); um caso sem o robô não conta.
    await pool.query(
      `insert into atendimento_chamado (tenant_id, tipo, telefone, detalhe) values
         ($1, 'humano', '5521944440001', '{"robo": {"resumo": "x"}}'::jsonb),
         ($1, 'humano', '5521944440001', '{"robo": {"resumo": "y"}}'::jsonb),
         ($1, 'humano', '5521944440002', '{}'::jsonb)`,
      [t],
    );
    await pool.query(
      `insert into ia_uso_dia (tenant_id, dia, recurso, provedor, modelo, origem, chamadas, tokens_entrada, tokens_saida)
       values ($1, $2::date, 'atendente', 'anthropic', 'claude-haiku-5-5', 'distribuicao', 3, 1000000, 100000),
              ($1, $2::date, 'copiloto', 'anthropic', 'claude-haiku-5-5', 'distribuicao', 9, 9000000, 0)`,
      [t, hoje],
    );
    const sete = (await usoDoAtendentePorEmpresa(db, 7, [fora])).filter((u) => u.tenantId === t || u.tenantId === fora);
    // Haiku: 1M de entrada × US$ 0,10 + 100 mil de saída × US$ 0,50 = US$ 0,15 (o copiloto não entra).
    expect(sete).toEqual([
      { tenantId: t, empresa: 'Uso I', conversas: 4, passaram: 1, resolveuSozinhoPct: 75, falhas: 1, segMediana: 4, custoUsd: 0.15 },
    ]);
    const trinta = (await usoDoAtendentePorEmpresa(db, 30, [])).filter((u) => u.tenantId === t || u.tenantId === fora);
    expect(trinta.map((u) => [u.empresa, u.conversas, u.falhas, u.segMediana])).toEqual([
      ['Uso I', 9, 4, 5],
      ['Uso J (fica de fora)', 7, 0, 1],
    ]);

    // ERR-1211: o caso de um dia SEM conversas no contador (3 dias atrás) não conta — antes somava contra as conversas de hoje.
    await pool.query(
      `insert into atendimento_chamado (tenant_id, tipo, telefone, detalhe, criado_em)
       values ($1, 'humano', '5521944440003', '{"robo": {"resumo": "z"}}'::jsonb, now() - interval '3 days')`,
      [t],
    );
    expect((await usoDoAtendentePorEmpresa(db, 7, [fora])).find((u) => u.tenantId === t)).toMatchObject({ conversas: 4, passaram: 1, resolveuSozinhoPct: 75 });
  });

  // ERR-1211: o contador nasceu sem os dias de antes — a PRIMEIRA volta do processo reconta os 30 dias das respostas; as seguintes,
  // só hoje e ontem.
  it('a primeira volta do contador reconta os 30 dias das respostas; as seguintes, só hoje e ontem', async () => {
    const t = await novaEmpresa('Respostas K');
    const r1 = (await respostas.comecar(msgDe(t, '5521955550001', 'oi', 'k1'))) as any;
    await respostas.terminar(r1, 'respondida');
    await pool.query(`update atendente_resposta set criado_em = now() - interval '20 days' where id = $1`, [r1.id]);
    const linhasVelhas = async () =>
      (await pool.query(`select coalesce(sum(conversas), 0)::int as n from atendente_dia where tenant_id = $1 and dia < (now() - interval '10 days')::date`, [t])).rows[0].n;

    const contador = new ContadorDoAtendenteService(db as any);
    await contador.volta(new Date(), { soDaEmpresa: t });
    expect(await linhasVelhas()).toBe(1);

    // Outra conversa 20 dias atrás: a segunda volta (hoje e ontem) não a vê — a linha velha fica como estava.
    const r2 = (await respostas.comecar(msgDe(t, '5521955550002', 'oi', 'k2'))) as any;
    await respostas.terminar(r2, 'respondida');
    await pool.query(`update atendente_resposta set criado_em = now() - interval '20 days' where id = $1`, [r2.id]);
    await contador.volta(new Date(), { soDaEmpresa: t });
    expect(await linhasVelhas()).toBe(1);
    // Um processo novo (o deploy) reconta de novo e a vê.
    await new ContadorDoAtendenteService(db as any).volta(new Date(), { soDaEmpresa: t });
    expect(await linhasVelhas()).toBe(2);
  });

  // OS AGENTES DO HUB (fase 3): com o atendente parado numa loja, a conversa entra na fila da equipe — UM caso por conversa, não um
  // por mensagem —, o cliente não lê nada, e a outra loja da mesma empresa segue atendida.
  it('o atendente parado numa loja: a conversa vira UM caso da equipe, sem mensagem ao cliente; a outra loja segue', async () => {
    const t = await novaEmpresa('Respostas L');
    const loja = async (nome: string) => (await pool.query(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, nome])).rows[0].id as string;
    const lojaA = await loja('Loja A');
    const lojaB = await loja('Loja B');
    const tok = (l: string) => `tk-parado-${l}-${t.slice(0, 8)}`;
    await pool.query(`insert into cardapio_config (tenant_id, unidade_id, token) values ($1, $2, $3), ($1, $4, $5)`, [t, lojaA, tok('a'), lojaB, tok('b')]);

    const contas = new AgentesService(db);
    contas.doHub()!.aoLerLista({ versao: 1, itens: [{ nivel: 'agente', produto: 'regem', alvo: 'atendente', loja: lojaA }] } as any);
    const aoCliente: any[] = [];
    const daIa: string[] = [];
    const ia: any = {
      pedir: async (_t: string, p: any) => {
        daIa.push(p.unidadeId);
        return { texto: 'Temos sim!', recusou: false, origem: 'lojista', uso: { entrada: 1, cacheEscrita: 0, cacheLeitura: 0, saida: 1 }, conteudo: [{ type: 'text', text: 'Temos sim!' }], parou: 'end_turn' };
      },
    };
    const ferramentas: any = {
      estaPronto: true,
      instrucoes: async () => 'INSTRUCOES',
      contexto: async () => ({}),
      responder: async (dto: any) => (aoCliente.push(dto), { ok: true }),
      encerrarSemTexto: async () => undefined,
      // A porta de verdade do "chamar atendente", na loja do cardápio da conversa.
      chamarAEquipe: (c: any, corpo: any) => abrirChamadoPeloRobo(db, () => undefined, t, c.cardapioToken === tok('a') ? lojaA : lojaB, corpo),
    };
    const memoria: any = { ler: async () => [], oQueAconteceuDepois: async () => '', guardar: async () => undefined, limiteDoPapo: async () => 0, ultimasFalas: async () => [], guardarCalado: async () => undefined };
    const atendente = new AtendenteService(ia, ferramentas, memoria, respostas, contas);
    const casos = async () => (await pool.query(`select unidade_id, telefone, mensagem, status, responsavel_id, prioridade from atendimento_chamado where tenant_id = $1 order by criado_em`, [t])).rows;

    const ana = '5521955550001';
    // Quatro mensagens da mesma pessoa, uma delas ao mesmo tempo que outra conversa.
    await atendente.atenderComRegistro({ ...msgDe(t, ana, 'tem coca?', 'p1'), nome: 'Ana', cardapioToken: tok('a') });
    await Promise.all([
      atendente.atenderComRegistro({ ...msgDe(t, ana, 'quero duas', 'p2'), nome: 'Ana', cardapioToken: tok('a') }),
      atendente.atenderComRegistro({ ...msgDe(t, '5521955550002', 'cadê meu pedido?', 'p3'), nome: 'Bia', cardapioToken: tok('a') }),
    ]);
    await atendente.atenderComRegistro({ ...msgDe(t, ana, 'alguém aí?', 'p4'), nome: 'Ana', cardapioToken: tok('a') });

    const abertos = await casos();
    expect(abertos.map((c) => c.telefone).sort()).toEqual([ana, '5521955550002']);
    const daAna = abertos.find((c) => c.telefone === ana)!;
    expect(daAna).toMatchObject({ unidade_id: lojaA, status: 'aberto', responsavel_id: null, prioridade: 'normal' });
    for (const fala of ['tem coca?', 'quero duas', 'alguém aí?']) expect(daAna.mensagem).toContain(fala);
    // Com o caso aberto, o robô fica calado nesta conversa: quem responde é a equipe.
    expect(await estadoDaPausa(db, t, ana)).toMatchObject({ pausado: true, motivo: 'chamado' });
    expect(aoCliente).toEqual([]);
    expect(daIa).toEqual([]);
    expect((await pool.query(`select distinct situacao from atendente_resposta where tenant_id = $1`, [t])).rows).toEqual([{ situacao: 'calada' }]);

    // A outra loja da mesma empresa responde como sempre (e o gasto dela vai com a loja).
    await atendente.atenderComRegistro({ ...msgDe(t, '5521955550003', 'tem coca?', 'p5'), nome: 'Caio', cardapioToken: tok('b') });
    expect(aoCliente.map((r) => r.texto)).toEqual(['Temos sim!']);
    expect(daIa).toEqual([lojaB]);
    expect(await casos()).toHaveLength(2);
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
