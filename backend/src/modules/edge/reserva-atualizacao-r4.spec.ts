/* eslint-disable @typescript-eslint/no-explicit-any */

// A VEZ DA ATUALIZAÇÃO/REVERSÃO E O AGENDAMENTO — auditoria do edge, rodada 4 (30/11/2026), contra um Postgres de verdade (V6):
//  • EDGE-R4-03 (alto): "Instalar agora" e "Reverter" pedidos juntos, antes do primeiro sinal do script, consultavam o progresso,
//    aceitavam os dois pedidos com ids diferentes e pediam as DUAS tarefas ao Agendador do Windows. Agora a vez é reservada numa
//    gravação condicional no `sync_state` (a mesma linha do sync-daemon) ANTES de tocar no Agendador; o segundo recebe 409 com
//    a tentativa aceita.
//  • EDGE-R4-07: "Cancelar agendamento" respondia "não há atualização disponível" depois de a distribuição retirar a versão — o
//    horário ficava e a versão seguinte era instalada por ele. O cancelamento vem antes; o agendamento guarda a versão.
//  • EDGE-R4-08: o sync-daemon tirava o horário ANTES de chamar o Agendador; a recusa passageira dele perdia a instalação.
//
// O `sync_state` é o estado do servidor da loja, SEM empresa: no banco DIVIDIDO do CI outro spec mexeria na mesma linha. Este
// arquivo cria um banco SÓ DELE (ERR-329/ERR-451/ERR-990) com a tabela como o sync-daemon a cria.
// O `schtasks` é trocado por um falso (com atraso, para os dois pedidos se cruzarem): o teste NUNCA dispara a tarefa de verdade.
const mockExec = { chamadas: [] as string[][], falharRun: false, atrasoMs: 40 };
jest.mock('child_process', () => {
  const real = jest.requireActual('child_process');
  return {
    ...real,
    execFile: jest.fn((cmd: string, args: string[], cb: (e: any, out: string, err: string) => void) => {
      mockExec.chamadas.push([cmd, ...args]);
      const erro =
        mockExec.falharRun && args[0] === '/run'
          ? Object.assign(new Error('ERRO: o serviço Agendador de Tarefas não está disponível.'), { code: 1 })
          : null;
      setTimeout(() => cb(erro, '', ''), mockExec.atrasoMs);
    }),
  };
});

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ConflictException, InternalServerErrorException } from '@nestjs/common';
import { EdgeService } from './edge.service';
import { PRAZO_DA_PARTIDA_MS, ReservaAtualizacao, reservaVale } from './reserva-atualizacao';

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('reserva-atualizacao-r4.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const NOME = `regem_reserva_r4_${process.pid}_${Date.now()}`;
const URL_LOJA = URL_PG
  ? (() => {
      const u = new URL(URL_PG);
      u.pathname = `/${NOME}`;
      return u.toString();
    })()
  : '';
const CENARIOS = join(__dirname, 'reserva-atualizacao.cenarios.mjs');

async function noBancoGeral(texto: string) {
  const c = new Client({ connectionString: URL_PG });
  await c.connect();
  try {
    await c.query(texto);
  } finally {
    await c.end();
  }
}

function cenario(acao: string, args: string[] = [], entrada?: unknown): any {
  const p = spawnSync(process.execPath, [CENARIOS, URL_LOJA, acao, ...args], {
    encoding: 'utf8',
    timeout: 45_000,
    input: entrada === undefined ? undefined : JSON.stringify(entrada),
  });
  if (p.status !== 0) throw new Error(`cenário ${acao} falhou: ${p.stderr || p.error}`);
  return JSON.parse(p.stdout.trim().split('\n').pop()!);
}

descrever('a vez da atualização e o agendamento (EDGE-R4-03, R4-07, R4-08)', () => {
  let pool: Pool;
  let progresso: any = null;
  let pedidos: any[] = [];

  beforeAll(async () => {
    await noBancoGeral(`create database "${NOME}"`);
    pool = new Pool({ connectionString: URL_LOJA, max: 6 });
    // A tabela como o sync-daemon a cria (`create table if not exists sync_state (chave text primary key, valor text)`).
    await pool.query(`create table if not exists sync_state (chave text primary key, valor text)`);
  });

  afterAll(async () => {
    await pool?.end();
    if (URL_PG) await noBancoGeral(`drop database if exists "${NOME}" with (force)`);
  });

  beforeEach(async () => {
    mockExec.chamadas.length = 0;
    mockExec.falharRun = false;
    progresso = null;
    pedidos = [];
    await pool.query(`delete from sync_state`);
    await pool.query(`insert into sync_state (chave, valor) values ('update_disponivel', '9.9.9')`);
  });

  // O serviço de verdade com o banco de verdade; o resto da máquina (o progresso do script, o arquivo do pedido) falso.
  function servico(): EdgeService {
    const svc = new EdgeService(drizzle(pool) as any);
    const s = svc as any;
    s.garanteEdge = () => undefined;
    s.operacaoEmAndamento = async () => ({ caixasAbertos: 0, pedidosEmProducao: 0 });
    s.versaoRevertida = () => null;
    s.fusoDaLoja = async () => 'America/Sao_Paulo';
    s.lerProgresso = () => progresso;
    s.gravarPedidoDaTentativa = (tentativa: string, pedidoEm: string, tipo: string) => {
      pedidos.push({ tentativa, pedidoEm, tipo });
      return true;
    };
    return svc;
  }
  const disparos = () => mockExec.chamadas.filter((c) => c[0] === 'schtasks' && c[1] === '/run').map((c) => c[3]);
  const estado = async (k: string) => (await pool.query(`select valor from sync_state where chave = $1`, [k])).rows[0]?.valor ?? null;
  const reservaGravada = async (): Promise<ReservaAtualizacao | null> => {
    const v = await estado('update_reserva');
    return v ? JSON.parse(v) : null;
  };

  describe('EDGE-R4-03: um pedido por vez, reservado antes do Agendador', () => {
    it('instalar e reverter juntos, antes do 1º sinal do script: só um dispara; o outro recebe 409 com a tentativa aceita', async () => {
      const [a, b] = await Promise.allSettled([servico().aplicarAtualizacao({ forcar: true }), servico().reverterAtualizacao()]);
      const aceitos = [a, b].filter((x) => x.status === 'fulfilled') as PromiseFulfilledResult<any>[];
      const recusados = [a, b].filter((x) => x.status === 'rejected') as PromiseRejectedResult[];
      expect(aceitos).toHaveLength(1); // antes: os dois
      expect(recusados).toHaveLength(1);
      expect(recusados[0].reason).toBeInstanceOf(ConflictException);
      const aceito = aceitos[0].value;
      const detalhe = (recusados[0].reason as ConflictException).getResponse() as any;
      expect(detalhe.details).toMatchObject({ emCurso: true, tentativa: aceito.tentativa, pedidoEm: aceito.pedidoEm });
      expect(disparos()).toHaveLength(1); // antes: RegemEdgeUpdate E RegemEdgeRollback
      // O único pedido anotado é o da tentativa aceita (antes o arquivo ficava com o id de uma e a outra também rodava).
      expect(pedidos).toEqual([{ tentativa: aceito.tentativa, pedidoEm: aceito.pedidoEm, tipo: expect.any(String) }]);
      expect((await reservaGravada())?.tentativa).toBe(aceito.tentativa);
    });

    it('dois "Instalar agora" juntos (duas telas): uma tarefa só', async () => {
      const r = await Promise.allSettled([servico().aplicarAtualizacao({ forcar: true }), servico().aplicarAtualizacao({ forcar: true })]);
      expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      expect(disparos()).toEqual(['RegemEdgeUpdate']);
    });

    it('o primeiro sinal do script com o id passa a vez ao progresso; terminado, o próximo pedido dispara', async () => {
      const inst: any = await servico().aplicarAtualizacao({ forcar: true });
      progresso = { fase: 'instalando', estagio: 'trocando', pct: 50, ts: new Date().toISOString(), tentativa: inst.tentativa };
      await expect(servico().reverterAtualizacao()).rejects.toBeInstanceOf(ConflictException);
      progresso = { ...progresso, fase: 'ok', estagio: 'ok', pct: 100, ts: new Date().toISOString() };
      const rev: any = await servico().reverterAtualizacao();
      expect(rev.iniciada).toBe(true);
      expect(disparos()).toEqual(['RegemEdgeUpdate', 'RegemEdgeRollback']);
    });

    it('sem nenhum sinal do script, a reserva vale 15 min; vencida, o próximo pedido dispara', async () => {
      const recente = { tentativa: 'aaaaaaaa-0000-4000-8000-000000000001', em: new Date(Date.now() - 5 * 60_000).toISOString(), tipo: 'instalar', origem: 'agendada' };
      await pool.query(`insert into sync_state (chave, valor) values ('update_reserva', $1)`, [JSON.stringify(recente)]);
      const e = await servico().reverterAtualizacao().catch((x) => x);
      expect(e).toBeInstanceOf(ConflictException);
      expect((e.getResponse() as any).details.tentativa).toBe(recente.tentativa);
      expect(e.message).toMatch(/instalação agendada/);
      const vencida = { ...recente, em: new Date(Date.now() - PRAZO_DA_PARTIDA_MS - 60_000).toISOString() };
      await pool.query(`update sync_state set valor = $1 where chave = 'update_reserva'`, [JSON.stringify(vencida)]);
      const r: any = await servico().reverterAtualizacao();
      expect(r.iniciada).toBe(true);
      expect((await reservaGravada())?.tentativa).toBe(r.tentativa);
    });

    it('o Agendador recusou o disparo: a vez volta e o próximo pedido dispara', async () => {
      mockExec.falharRun = true;
      await expect(servico().aplicarAtualizacao({ forcar: true })).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(await estado('update_reserva')).toBe('');
      mockExec.falharRun = false;
      const r: any = await servico().aplicarAtualizacao({ forcar: true });
      expect(r.iniciada).toBe(true);
    });

    it('a vez do sync-daemon (o .mjs) e a da tela (a API) são a mesma: uma segura a outra', async () => {
      const doDaemon = cenario('reservar', ['instalar', 'agendada']);
      expect(doDaemon.ok).toBe(true);
      const e = await servico().reverterAtualizacao().catch((x) => x);
      expect(e).toBeInstanceOf(ConflictException);
      expect((e.getResponse() as any).details.tentativa).toBe(doDaemon.reserva.tentativa);
      await pool.query(`delete from sync_state where chave = 'update_reserva'`);
      const daTela: any = await servico().reverterAtualizacao();
      const depois = cenario('reservar', ['reverter', 'comando']);
      expect(depois.ok).toBe(false);
      expect(depois.reserva.tentativa).toBe(daTela.tentativa);
      expect(disparos()).toEqual(['RegemEdgeRollback']);
    });

    it('a regra da reserva é a MESMA na API e no sync-daemon (V74)', () => {
      const T = 'bbbbbbbb-0000-4000-8000-000000000002';
      const agora = Date.parse('2026-11-30T12:00:00Z');
      const r = { tentativa: T, em: '2026-11-30T11:59:00.000Z', tipo: 'instalar', origem: 'tela' };
      const casos = [
        { r: null, p: null, agora },
        { r, p: null, agora }, // 1 min sem sinal: vale
        { r: { ...r, em: '2026-11-30T11:44:00.000Z' }, p: null, agora }, // 16 min sem sinal: venceu
        { r: { ...r, em: '2026-11-30T14:00:00.000Z' }, p: null, agora }, // relógio que voltou 2 h: venceu
        { r, p: { fase: 'instalando', ts: '2026-11-30T11:59:30Z', tentativa: T }, agora }, // o script dela andando
        { r, p: { fase: 'ok', ts: '2026-11-30T11:59:50Z', tentativa: T }, agora }, // o script dela terminou
        { r, p: { fase: 'ok', ts: '2026-11-30T11:58:00Z', tentativa: 'outra' }, agora }, // o resultado da anterior: vale
        { r, p: { fase: 'erro', ts: '2026-11-30T11:59:40Z' }, agora }, // script antigo, sem id, depois do pedido: terminou
        { r, p: { fase: 'instalando', ts: '2026-11-30T11:59:40Z' }, agora }, // script antigo andando
        { r, p: { fase: 'instalando', ts: '2026-11-30T11:30:00Z' }, agora }, // sem id, de antes do pedido: vale pelo prazo
        { r: { ...r, em: 'lixo' }, p: null, agora },
      ];
      const ts = casos.map((c) => reservaVale(c.r as any, c.p as any, c.agora));
      expect(ts).toEqual([false, true, false, false, true, false, true, false, true, true, false]);
      expect(cenario('regra', [], casos)).toEqual(ts);
    });
  });

  describe('EDGE-R4-07: cancelar e a versão agendada', () => {
    it('cancelar depois de a distribuição retirar a versão: o horário sai (antes: 400 "não há atualização disponível")', async () => {
      await pool.query(
        `insert into sync_state (chave, valor) values ('update_agendado_para', '2026-12-01T08:00:00.000Z'), ('update_agendado_versao', '1.0.1')`,
      );
      await pool.query(`update sync_state set valor = '' where chave = 'update_disponivel'`); // a versão saiu do canal
      const r: any = await servico().aplicarAtualizacao({ agendarPara: null });
      expect(r).toEqual({ agendadaPara: null });
      expect(await estado('update_agendado_para')).toBe('');
      expect(await estado('update_agendado_versao')).toBe('');
    });

    it('agendar guarda a versão (e o status a devolve para a tela)', async () => {
      const amanha = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
      const r: any = await servico().aplicarAtualizacao({ agendarPara: `${amanha}T04:00` });
      expect(r.versao).toBe('9.9.9');
      expect(await estado('update_agendado_versao')).toBe('9.9.9');
      const st: any = await servico().statusAtualizacao();
      expect(st).toMatchObject({ agendadaPara: r.agendadaPara, agendadaVersao: '9.9.9' });
    });
  });

  describe('o agendamento no sync-daemon (edge/reserva-atualizacao.mjs › passoDoAgendamento)', () => {
    let r: any;
    beforeAll(() => {
      r = cenario('agenda');
    });

    it('EDGE-R4-08: a recusa do Agendador PRESERVA o horário (antes: o horário saía antes da chamada e a instalação se perdia)', () => {
      expect(r.recusa).toEqual({
        passo: 'recusado',
        horarioFica: true,
        versaoFica: true,
        semTentativa: true,
        falhaAnotada: true,
        vezDevolvida: true,
        pedidoSaiu: true,
        disparos: 1,
        prazoDoAgendador: 30_000,
      });
      expect(r.segunda).toEqual({ passo: 'disparado', disparos: 2, horarioFica: true, tentativaRegistrada: true, pedidoDaTentativa: true, vezDaTentativa: true });
    });

    it('EDGE-R4-08: o horário só sai com a PARTIDA confirmada pelo progresso; antes disso, não dispara de novo', () => {
      expect(r.terceira).toEqual({ passo: 'aguardando_partida', disparos: 2, horarioFica: true });
      expect(r.partiu).toEqual({ passo: 'partiu', disparos: 2, horarioSaiu: true, versaoSaiu: true, tentativaSaiu: true });
    });

    it('EDGE-R4-08: Agendador sem resposta = incerto — espera o prazo da partida e só então tenta de novo, com outra tentativa', () => {
      expect(r.incerto).toEqual({
        passos: ['incerto', 'aguardando_partida', 'disparado'],
        disparosNoPrazo: 1,
        disparosDepois: 2,
        horarioFica: true,
        outraTentativa: true,
        pedidoDaNova: true,
      });
      expect(r.expirada.passo).toBe('expirada');
      expect(r.expirada.disparos).toBe(0);
      expect(r.expirada.telemetria).toEqual([['agenda_expirada', expect.stringMatching(/disparo falhou: .*Agendador de Tarefas/)]]);
    });

    it('EDGE-R4-07: outra versão no canal não é instalada pelo horário antigo; agendamento antigo, sem a versão, segue como antes', () => {
      expect(r.versaoTrocada).toEqual({ passo: 'versao_trocada', disparos: 0, horarioSaiu: true, telemetria: ['agenda_versao_trocada'] });
      expect(r.semVersao).toEqual({ passo: 'disparado', disparos: 1 });
    });

    it('EDGE-R4-03: com a vez da tela reservada o agendamento não dispara; cancelado no meio, devolve a vez', () => {
      expect(r.outraOperacao).toEqual({ reservouATela: true, passo: 'outra_operacao', disparos: 0, horarioFica: true, vezDaTela: true });
      expect(r.cancelado).toEqual({ passo: 'cancelado', disparos: 0, vezDevolvida: true });
    });

    it('o sync-daemon usa o passo (e o comando remoto de reversão reserva a mesma vez)', () => {
      const fonte = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8');
      const funcao = /async function atualizacaoAgendada\(\) \{[\s\S]*?\n\}\r?\n/.exec(fonte)?.[0] ?? '';
      expect(funcao).toMatch(/await passoDoAgendamento\(\{/);
      expect(funcao).not.toMatch(/setState\('update_agendado_para', ''\)/); // o horário só sai pelo passo
      const comando = /async function reverterPeloComando\(\) \{[\s\S]*?\n\}\r?\n/.exec(fonte)?.[0] ?? '';
      expect(comando).toMatch(/reservarVez\(consulta, 'reverter', 'comando'/);
      expect(fonte).toMatch(/if \(c\.comando === 'rollback'\) \{\s*resultado = await reverterPeloComando\(\);/);
      expect(fonte).not.toMatch(/pExecFile\('schtasks', \['\/run', '\/tn', 'RegemEdge(Update|Rollback)'\]\)/);
    });
  });
});
