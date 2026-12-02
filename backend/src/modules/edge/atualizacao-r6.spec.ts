/* eslint-disable @typescript-eslint/no-explicit-any */

// A ATUALIZAÇÃO PELO SERVIDOR DA LOJA — auditoria do edge, rodada 6 (02/12/2026), contra um Postgres de verdade (V6), com os
// cenários do auditor:
//  • EDGE-R6-03 (alto): o daemon encerrado entre GRAVAR a tentativa da agenda e CRIAR o arquivo do pedido deixava a tentativa no
//    banco; ao voltar, a ausência do pedido e do progresso valia como "partiu": o horário saía e o Agendador recebia zero
//    chamadas. Agora as etapas do despacho ficam gravadas com o mesmo id (registrada → pedido → disparada); a tentativa que
//    não passou de "registrada" não foi pedida (o disparo se refaz); sem o pedido e sem progresso, nas outras etapas, é
//    INCONCLUSIVA — o Agendador decide e o horário fica até haver evidência de partida.
//
//  • EDGE-R6-02 (alto): o daemon/a tela autorizavam a 1.30.17 e gravavam um pedido com id, hora e tipo — SEM a versão; o
//    atualizar.ps1 consultava o canal ao começar e, com a 1.30.18 promovida no meio, instalava a 1.30.18. Agora o pedido
//    imediato e o agendado levam a versão autorizada (o script confere antes de baixar — scripts-do-edge-r6.spec.ts); sem o
//    pedido gravado, a tela não dispara (como o agendamento).
//
// O `sync_state` é o estado do servidor da loja, SEM empresa: no banco DIVIDIDO do CI outro spec mexeria na mesma linha. Este
// arquivo cria um banco SÓ DELE (ERR-329/ERR-451/ERR-990). O daemon roda em processo à parte (`atualizacao-r5.cenarios.mjs`)
// com o `schtasks`/`powershell` falsos: o teste NUNCA dispara nem consulta tarefa de verdade no Windows desta máquina.
const mockExec = { chamadas: [] as string[][] };
jest.mock('child_process', () => {
  const real = jest.requireActual('child_process');
  return {
    ...real,
    execFile: jest.fn((cmd: string, args: string[], a: any, b?: any) => {
      const cb = typeof a === 'function' ? a : b;
      mockExec.chamadas.push([cmd, ...args]);
      setTimeout(() => cb(null, cmd === 'powershell' ? 'RegemEdgeUpdate=Ready\r\nRegemEdgeRollback=Ready' : '', ''), 5);
    }),
  };
});

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { InternalServerErrorException } from '@nestjs/common';
import { EdgeService } from './edge.service';

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('atualizacao-r6.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(90_000);

const NOME = `regem_atualizacao_r6_${process.pid}_${Date.now()}`;
const URL_LOJA = URL_PG
  ? (() => {
      const u = new URL(URL_PG);
      u.pathname = `/${NOME}`;
      return u.toString();
    })()
  : '';
const CENARIOS = join(__dirname, 'atualizacao-r5.cenarios.mjs');

async function noBancoGeral(texto: string) {
  const c = new Client({ connectionString: URL_PG });
  await c.connect();
  try {
    await c.query(texto);
  } finally {
    await c.end();
  }
}

// Um ciclo do daemon num processo à parte (o código de saída fica: 70 = o processo morreu no gancho, como o daemon encerrado).
function cicloQueMorre(cfg: unknown): { codigo: number | null; saida: string } {
  const p = spawnSync(process.execPath, [CENARIOS, URL_LOJA, 'agenda', JSON.stringify(cfg)], { encoding: 'utf8', timeout: 60_000 });
  return { codigo: p.status, saida: `${p.stdout}\n${p.stderr}` };
}

function ciclo(cfg: unknown): Promise<any> {
  return new Promise((ok, falha) => {
    const p = spawn(process.execPath, [CENARIOS, URL_LOJA, 'agenda', JSON.stringify(cfg)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (b) => (out += b));
    p.stderr.on('data', (b) => (err += b));
    p.on('error', falha);
    p.on('close', (codigo) => {
      if (codigo !== 0) return falha(new Error(`ciclo falhou (${codigo}): ${err}`));
      try {
        ok(JSON.parse(out.trim().split('\n').pop()!));
      } catch (e) {
        falha(e);
      }
    });
  });
}

descrever('a atualização pelo servidor da loja (EDGE-R6-03)', () => {
  let pool: Pool;

  beforeAll(async () => {
    await noBancoGeral(`create database "${NOME}"`);
    pool = new Pool({ connectionString: URL_LOJA, max: 6 });
    // A tabela como o sync-daemon a cria; caixa e produção só com as colunas que a medida da operação lê.
    await pool.query(`create table if not exists sync_state (chave text primary key, valor text)`);
    await pool.query(`create table if not exists caixa_sessao (id serial primary key, unidade_id uuid, status text, aberta_em timestamptz default now())`);
    await pool.query(`create table if not exists producao_pedido (id serial primary key, unidade_id uuid, status text, created_at timestamptz default now())`);
  });

  afterAll(async () => {
    await pool?.end();
    if (URL_PG) await noBancoGeral(`drop database if exists "${NOME}" with (force)`);
  });

  beforeEach(async () => {
    await pool.query(`delete from sync_state`);
    await pool.query(`insert into sync_state (chave, valor) values ('update_disponivel', '9.9.9')`);
  });

  const estado = async (k: string) => (await pool.query(`select valor from sync_state where chave = $1`, [k])).rows[0]?.valor ?? null;
  async function gravar(linhas: Record<string, string>) {
    for (const [k, v] of Object.entries(linhas))
      await pool.query(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [k, v]);
  }
  const vencida = () => new Date(Date.now() - 60_000).toISOString();
  async function prepararAgenda(para: string, extra: Record<string, string> = {}) {
    await gravar({ update_agendado_para: para, update_agendado_versao: '9.9.9', update_agendado_revisao: 'r1', ...extra });
  }
  const pastas: string[] = [];
  afterAll(() => {
    for (const p of pastas) rmSync(p, { recursive: true, force: true });
  });
  function pastaDaLoja(): string {
    const p = mkdtempSync(join(tmpdir(), 'r6-agenda-'));
    pastas.push(p);
    mkdirSync(join(p, 'logs'), { recursive: true });
    return p;
  }
  const PARADA = 'RegemEdgeUpdate=Ready\r\nRegemEdgeRollback=Ready';
  const RODANDO = 'RegemEdgeUpdate=Running\r\nRegemEdgeRollback=Ready';

  describe('EDGE-R6-03: a agenda não some antes de a tarefa partir', () => {
    it('o cenário do auditor — o daemon encerrado entre registrar a tentativa e criar o pedido: o horário FICA e o ciclo seguinte pede a tarefa', async () => {
      const para = vencida();
      await prepararAgenda(para);
      const pasta = pastaDaLoja();
      // 1) O ciclo que morre logo depois de gravar a tentativa (antes do arquivo do pedido e do Agendador).
      const morreu = cicloQueMorre({ pasta, tarefas: PARADA, encerrarDepoisDoSet: { chave: 'update_agendado_tentativa', valor: 'json' } });
      expect(morreu.codigo).toBe(70);
      const presa = JSON.parse((await estado('update_agendado_tentativa')) ?? 'null');
      expect(presa).toMatchObject({ para }); // o armazenamento preservou a tentativa depois da interrupção
      expect(existsSync(join(pasta, 'logs', 'update-pedido.json'))).toBe(false);
      // 2) O ciclo seguinte. Antes: { passo: 'partiu', disparos: 0 } e o horário vazio — a agenda sumia sem a tarefa partir.
      const volta = await ciclo({ pasta, tarefas: PARADA });
      expect(volta).toMatchObject({ passo: 'disparado', disparos: 1 });
      expect(await estado('update_agendado_para')).toBe(para);
      const nova = JSON.parse((await estado('update_agendado_tentativa')) ?? 'null');
      expect(nova.tentativa).not.toBe(presa.tentativa);
      expect(nova).toMatchObject({ para, revisao: 'r1', etapa: 'disparada', agendador: 'ok' }); // as etapas, com o mesmo id
      expect(volta.pedido).toMatchObject({ tentativa: nova.tentativa, tipo: 'instalar' });
      expect(JSON.parse(volta.reserva).tentativa).toBe(nova.tentativa);
      expect(await estado('update_agendado_falha')).toMatch(/parou entre registrar a tentativa e pedir a tarefa/);
      // 3) Controle (o do auditor, sem interrupção): sem o sinal do script, espera — não pede de novo, o horário fica.
      const espera = await ciclo({ pasta, tarefas: PARADA });
      expect(espera).toMatchObject({ passo: 'aguardando_partida', disparos: 0 });
      expect(await estado('update_agendado_para')).toBe(para);
      // 4) O script lê o pedido (apaga) e grava o progresso com o id: só então a agenda sai.
      rmSync(join(pasta, 'logs', 'update-pedido.json'), { force: true });
      writeFileSync(
        join(pasta, 'logs', 'update-status.json'),
        '﻿' + JSON.stringify({ fase: 'baixando', estagio: 'iniciando', pct: 0, ts: new Date().toISOString(), tentativa: nova.tentativa }),
      );
      const partiu = await ciclo({ pasta, tarefas: PARADA });
      expect(partiu).toMatchObject({ passo: 'partiu', disparos: 0 });
      expect(await estado('update_agendado_para')).toBe('');
    });

    it('a etapa "registrada" com o arquivo do pedido já gravado também não foi pedida ao Agendador: refaz na hora, sem esperar 15 min', async () => {
      const para = vencida();
      const T = randomUUID();
      const em = new Date(Date.now() - 60_000).toISOString();
      await prepararAgenda(para, {
        update_agendado_tentativa: JSON.stringify({ tentativa: T, em, para, revisao: 'r1', etapa: 'registrada' }),
        update_reserva: JSON.stringify({ tentativa: T, em, tipo: 'instalar', origem: 'agendada' }),
      });
      const pasta = pastaDaLoja();
      writeFileSync(join(pasta, 'logs', 'update-pedido.json'), JSON.stringify({ tentativa: T, em, tipo: 'instalar' }));
      const r = await ciclo({ pasta, tarefas: PARADA });
      expect(r).toMatchObject({ passo: 'disparado', disparos: 1 });
      expect(r.pedido.tentativa).not.toBe(T);
      expect(await estado('update_agendado_para')).toBe(para);
    });

    it('sem o pedido e sem progresso, já pedida (ou registro antigo sem a etapa): INCONCLUSIVA — o Agendador decide, o horário fica', async () => {
      const para = new Date(Date.now() - 30 * 60_000).toISOString();
      const casos = [
        // 2 min depois do pedido, tarefa parada: espera (o script pode estar começando). Antes: 'partiu' e o horário saía.
        { etapa: 'disparada', min: 2, tarefas: PARADA, esperado: { passo: 'aguardando_partida', disparos: 0 } },
        { etapa: 'pedido', min: 2, tarefas: PARADA, esperado: { passo: 'aguardando_partida', disparos: 0 } },
        { etapa: undefined, min: 2, tarefas: PARADA, esperado: { passo: 'aguardando_partida', disparos: 0 } }, // registro do daemon antigo
        // passado o prazo da partida: o Agendador diz que a tarefa roda → espera; parada ou sem resposta → pede de novo.
        { etapa: 'disparada', min: 16, tarefas: RODANDO, esperado: { passo: 'aguardando_partida', disparos: 0 } },
        { etapa: 'disparada', min: 16, tarefas: PARADA, esperado: { passo: 'disparado', disparos: 1 } },
        { etapa: undefined, min: 16, tarefas: 'Get-ScheduledTask : Acesso negado.', esperado: { passo: 'disparado', disparos: 1 } },
      ];
      for (const c of casos) {
        await pool.query(`delete from sync_state where chave like 'update_%'`);
        await gravar({ update_disponivel: '9.9.9' });
        const T = randomUUID();
        const em = new Date(Date.now() - c.min * 60_000).toISOString();
        await prepararAgenda(para, {
          update_agendado_tentativa: JSON.stringify({ tentativa: T, em, para, revisao: 'r1', ...(c.etapa ? { etapa: c.etapa } : {}) }),
          update_reserva: JSON.stringify({ tentativa: T, em, tipo: 'instalar', origem: 'agendada' }),
        });
        const r = await ciclo({ pasta: pastaDaLoja(), tarefas: c.tarefas });
        expect({ caso: c, ...r }).toMatchObject({ caso: c, ...c.esperado });
        expect(await estado('update_agendado_para')).toBe(para); // o horário só sai com a evidência de partida
      }
    });
  });

  describe('EDGE-R6-02: o pedido leva a versão autorizada (imediato e agendado)', () => {
    // O serviço de verdade com o banco de verdade; o progresso do script e a loja (livre) falsos.
    function servico(gravar?: (...a: any[]) => boolean): EdgeService {
      const svc = new EdgeService(drizzle(pool) as any);
      const s = svc as any;
      s.garanteEdge = () => undefined;
      s.versaoRevertida = () => null;
      s.fusoDaLoja = async () => 'America/Sao_Paulo';
      s.lerProgresso = () => null;
      s.operacaoEmAndamento = async () => ({ caixasAbertos: 0, pedidosEmProducao: 0, situacao: 'livre' });
      s.logger = { warn: () => undefined, log: () => undefined, error: () => undefined };
      if (gravar) s.gravarPedidoDaTentativa = gravar;
      return svc;
    }
    const disparos = () => mockExec.chamadas.filter((c) => c[0] === 'schtasks' && c[1] === '/run');
    beforeEach(() => {
      mockExec.chamadas.length = 0;
    });

    it('"Instalar agora": o pedido gravado traz a versão autorizada (antes: só id, hora e tipo)', async () => {
      const pasta = pastaDaLoja();
      const cwd = jest.spyOn(process, 'cwd').mockReturnValue(pasta);
      try {
        const r: any = await servico().aplicarAtualizacao({});
        expect(r).toMatchObject({ iniciada: true, versao: '9.9.9' });
        const pedido = JSON.parse(readFileSync(join(pasta, 'logs', 'update-pedido.json'), 'utf8'));
        expect(pedido).toEqual({ tentativa: r.tentativa, em: r.pedidoEm, tipo: 'instalar', versao: '9.9.9' });
        expect(disparos().length).toBe(1);
      } finally {
        cwd.mockRestore();
      }
    });

    it('sem conseguir gravar o pedido (a versão não viaja), nada é disparado e a vez volta', async () => {
      const e = await servico(() => false).aplicarAtualizacao({}).catch((x) => x);
      expect(e).toBeInstanceOf(InternalServerErrorException);
      expect(String(e.message)).toMatch(/não consegui anotar o pedido com a versão 9\.9\.9/);
      expect(disparos()).toEqual([]); // antes: a tarefa partia e o script escolhia a versão do canal
      expect(await estado('update_reserva')).toBe('');
    });

    it('a agenda: o pedido do disparo traz a versão agendada', async () => {
      await prepararAgenda(vencida());
      const r = await ciclo({ pasta: pastaDaLoja(), tarefas: PARADA });
      expect(r).toMatchObject({ passo: 'disparado', disparos: 1 });
      expect(r.pedido).toMatchObject({ tipo: 'instalar', versao: '9.9.9' }); // antes: sem a versão
    });

    it('os três lados combinam o campo (V74): a API e o daemon gravam `versao`, o atualizador lê e confere antes de baixar', () => {
      const edge = join(__dirname, '..', '..', '..', 'edge');
      const comum = readFileSync(join(edge, 'atualizacao-comum.ps1'), 'utf8');
      const atualizar = readFileSync(join(edge, 'atualizar.ps1'), 'utf8');
      expect(comum).toMatch(/\$script:versaoPedida = "\$\(\$p\.versao\)"/);
      const confere = atualizar.indexOf('if ($script:versaoPedida) {');
      expect(confere).toBeGreaterThan(-1);
      expect(atualizar.indexOf('Baixar-Pacote $info.url')).toBeGreaterThan(confere);
      expect(readFileSync(join(edge, 'reserva-atualizacao.mjs'), 'utf8')).toMatch(/gravarPedido\(d\.pastaLogs, \{ tentativa, em, tipo: 'instalar', versao: disp \}\)/);
    });
  });
});
