import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { LicencaService } from '../licenca/licenca.service';
import { CHAVE_SAUDE_DO_PAINEL, saudeDoLojista } from '../licenca/saude-do-servidor';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { saudeDoServidorLocal } from './saude-local';
import { SaudeLocalController } from './saude-local.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAINEL DO SERVIDOR — a cópia (backup) e a saúde (auditoria do edge, R1 do prompt único, 04/12/2026):
//  • EDGE-R1-58: a cópia que a execução gravou e sumiu/esvaziou não é "ok"; a loja vê a última cópia CONFIRMADA, com a data;
//  • EDGE-R1-59: a idade da cópia pela DATA dela, agora (a da batida congelava), e a medição com a data e "desatualizada";
//  • EDGE-R1-60: no servidor da loja, a saúde pela API LOCAL (`edge/saude`), lida do `sync_state` que o sync-daemon grava.
// O `sync_state` não tem empresa: no banco DIVIDIDO do CI outro spec mexeria nele — este arquivo cria um banco SÓ DELE, com a
// tabela como o sync-daemon a cria (ERR-329/ERR-451/ERR-990).

const EDGE = join(__dirname, '..', '..', '..', 'edge');

describe('EDGE-R1-59: a idade da cópia pela data, agora, e a medição com a data (nuvem: minha-loja/servidor)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('backup em 1º/12, batida 1 h depois, painel aberto em 4/12 sem batida nova: 72 h e medição desatualizada (era "1 h")', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-04T06:00:00.000Z'));
    const linha = {
      ativacaoId: 'a1', status: 'ativado', travaAtiva: false, metodo: null, temTotp: false, instalado: true,
      versao: '1.30.17', ultimoSync: '2026-12-01T07:00:00.000Z', discoLivreMb: 40960, online: false,
      recebidoEm: new Date('2026-12-01T07:00:00.000Z'), unidadeId: '00000000-0000-0000-0000-0000000000a1',
      saude: { backup: { ok: true, em: '2026-12-01T06:00:00.000Z', horas: 1, mb: 2, erro: null }, fimDeCicloEm: '2026-12-01T07:00:00.000Z' },
    };
    const execute = jest.fn().mockResolvedValueOnce({ rows: [linha] }).mockResolvedValueOnce({ rows: [{ timezone: 'America/Manaus' }] });
    const svc: any = Object.create(LicencaService.prototype);
    svc.db = { execute };
    const r = await svc.minhaLojaServidor('t1');
    expect(r.backup).toMatchObject({ ok: true, em: '2026-12-01T06:00:00.000Z', horas: 72, mb: 2, problema: null });
    expect(r.medicao).toEqual({ em: '2026-12-01T07:00:00.000Z', desatualizada: true });
    expect(r.fuso).toBe('America/Manaus'); // EDGE-R1-73: o fuso da LOJA do servidor vai junto
    expect(r.fonte).toBe('nuvem');
    expect(r).not.toHaveProperty('saude');
  });

  it('com a batida recente a medição está em dia; sem o fimDeCicloEm (servidor antigo), vale a hora da batida', () => {
    const agora = Date.parse('2026-12-04T07:00:00.000Z');
    const s = saudeDoLojista({ backup: { ok: true, em: '2026-12-04T06:00:00.000Z', horas: 0, mb: 2 }, fimDeCicloEm: '2026-12-04T06:59:00.000Z' }, 1, { agoraMs: agora });
    expect(s.medicao).toEqual({ em: '2026-12-04T06:59:00.000Z', desatualizada: false });
    expect(s.backup?.horas).toBe(1);
    // Sem medição nenhuma: desatualizada ("não medido" não é "em dia", V153).
    expect(saudeDoLojista({}, null, { agoraMs: agora }).medicao).toEqual({ em: null, desatualizada: true });
  });
});

describe('EDGE-R1-58: a nuvem passa adiante a cópia confirmada e o motivo (e não o texto do erro, que é da distribuição)', () => {
  const agora = Date.parse('2026-12-04T06:00:00.000Z');

  it('a cópia da última execução sumiu: não está ok, o motivo, e a última cópia confirmada com a data dela', () => {
    const backup = {
      ok: false, em: '2026-12-04T06:00:00.000Z', horas: 72, mb: 3, problema: 'ausente',
      erro: 'a cópia db-20261204-030000.dump.enc não está mais na pasta de backups',
      copia: { em: '2026-12-01T06:00:00.000Z', arquivo: 'db-20261201-030000.dump.enc', mb: 3 }, medidoEm: '2026-12-04T06:00:00.000Z',
    };
    const s = saudeDoLojista({ backup }, 1, { agoraMs: agora });
    expect(s.backup).toEqual({ ok: false, em: '2026-12-01T06:00:00.000Z', horas: 72, mb: 3, problema: 'ausente', tentativaEm: '2026-12-04T06:00:00.000Z' });
    expect(JSON.stringify(s)).not.toMatch(/dump\.enc/);
  });

  it('a cópia vazia sem outra na pasta: nenhuma cópia confirmada; a execução que falhou também não é "ok"', () => {
    const vazia = saudeDoLojista({ backup: { ok: false, em: '2026-12-04T06:00:00.000Z', problema: 'vazio', copia: null } }, 1, { agoraMs: agora });
    expect(vazia.backup).toMatchObject({ ok: false, em: null, horas: null, mb: null, problema: 'vazio' });
    // O daemon ANTIGO (sem `copia`/`problema`): a falha continua falha; o sucesso vale pela data da execução.
    expect(saudeDoLojista({ backup: { ok: false, em: '2026-12-04T06:00:00.000Z', erro: 'pg_dump falhou' } }, 1, { agoraMs: agora }).backup)
      .toMatchObject({ ok: false, problema: 'falhou', em: null });
    expect(saudeDoLojista({ backup: { ok: true, em: '2026-12-02T06:00:00.000Z', horas: 0, mb: 5, erro: null } }, 1, { agoraMs: agora }).backup)
      .toMatchObject({ ok: true, em: '2026-12-02T06:00:00.000Z', horas: 48, mb: 5, problema: null });
  });
});

describe('EDGE-R1-60: a rota LOCAL da saúde (edge/saude)', () => {
  const ambiente = process.env.EDGE_MODE;
  afterEach(() => {
    if (ambiente === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = ambiente;
  });

  it('não é só da nuvem; só o presidente; na nuvem responde 404 (lá a fonte é a batida)', async () => {
    const proto = SaudeLocalController.prototype as any;
    expect(Reflect.getMetadata(CLOUD_ONLY, SaudeLocalController)).toBeFalsy();
    expect(Reflect.getMetadata(CLOUD_ONLY, proto.saude)).toBeFalsy();
    expect(Reflect.getMetadata('roles', proto.saude)).toEqual(['presidente']);
    delete process.env.EDGE_MODE;
    const ctl = new SaudeLocalController({ fusoDaLoja: async () => 'America/Sao_Paulo' } as any, { execute: jest.fn() } as any);
    await expect(ctl.saude()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a leitura que falha é "não li" (503), nunca "sem medição" (V37)', async () => {
    process.env.EDGE_MODE = 'true';
    const ctl = new SaudeLocalController(
      { fusoDaLoja: async () => 'America/Sao_Paulo' } as any,
      { execute: jest.fn().mockRejectedValue(Object.assign(new Error('conexão recusada'), { code: 'ECONNREFUSED' })) } as any,
    );
    (ctl as any).logger = { error: jest.fn() };
    await expect(ctl.saude()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('o sync-daemon grava a medição na MESMA chave que a rota lê, junto da medida do backup da batida', () => {
    const daemon = readFileSync(join(EDGE, 'sync-daemon.mjs'), 'utf8');
    const i = daemon.indexOf("saude.backup = lerStatusDoBackup(join(dirname(process.cwd()), 'backups'));");
    expect(i).toBeGreaterThan(0);
    const trecho = daemon.slice(i, i + 1200);
    expect(trecho).toContain(`await setState('${CHAVE_SAUDE_DO_PAINEL}', JSON.stringify({`);
    for (const campo of ['medidoEm:', 'backup: saude.backup', 'discoLivreMb: sd.discoLivreMb', 'bancoMb:', 'bancoFalhasChecksum:', 'bancoPctTransacoes:'])
      expect(trecho).toContain(campo);
  });
});

const URL_PG = process.env.TEST_PG_URL;
const comBanco = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('saude-do-painel-r1.spec: sem TEST_PG_URL — a parte com o Postgres foi PULADA');

comBanco('EDGE-R1-60: a medição lida do sync_state de verdade (banco só deste arquivo)', () => {
  jest.setTimeout(60_000);
  const NOME = `regem_saude_painel_${process.pid}_${Date.now()}`;
  const urlLoja = () => {
    const u = new URL(URL_PG!);
    u.pathname = `/${NOME}`;
    return u.toString();
  };
  const noBancoGeral = async (texto: string) => {
    const c = new Client({ connectionString: URL_PG });
    await c.connect();
    try {
      await c.query(texto);
    } finally {
      await c.end();
    }
  };
  let pool: Pool;
  beforeAll(async () => {
    await noBancoGeral(`create database "${NOME}"`);
    pool = new Pool({ connectionString: urlLoja(), max: 2 });
    // A tabela como o sync-daemon a cria.
    await pool.query(`create table if not exists sync_state (chave text primary key, valor text)`);
  });
  afterAll(async () => {
    await pool?.end();
    await noBancoGeral(`drop database if exists "${NOME}" with (force)`);
  });
  beforeEach(async () => {
    await pool.query('delete from sync_state');
  });

  it('presidente no painel do servidor da loja, sem internet: a cópia, o disco e a data da medição (antes: 404)', async () => {
    const agora = Date.parse('2026-12-04T06:05:00.000Z');
    const medida = {
      medidoEm: '2026-12-04T06:04:00.000Z', discoLivreMb: 51200, bancoMb: 380, bancoFalhasChecksum: 0, bancoPctTransacoes: 3,
      backup: { ok: true, em: '2026-12-04T06:00:00.000Z', horas: 0, mb: 2, erro: null, problema: null, copia: { em: '2026-12-04T06:00:00.000Z', arquivo: 'db-20261204-030000.dump.enc', mb: 2 }, medidoEm: '2026-12-04T06:04:00.000Z' },
    };
    await pool.query(`insert into sync_state (chave, valor) values ($1, $2)`, [CHAVE_SAUDE_DO_PAINEL, JSON.stringify(medida)]);
    const r: any = await saudeDoServidorLocal(drizzle(pool), 'America/Sao_Paulo', agora);
    expect(r).toMatchObject({
      instalado: true, online: true, fonte: 'servidor_local', fuso: 'America/Sao_Paulo',
      discoLivreMb: 51200, bancoMb: 380, precisaManutencao: false,
      backup: { ok: true, em: '2026-12-04T06:00:00.000Z', horas: 0, mb: 2, problema: null },
      medicao: { em: '2026-12-04T06:04:00.000Z', desatualizada: false },
    });
    // O sync parado há 3 dias: a mesma medição, agora velha (atenção na tela), e a cópia com a idade de agora.
    const depois: any = await saudeDoServidorLocal(drizzle(pool), 'America/Sao_Paulo', Date.parse('2026-12-07T06:05:00.000Z'));
    expect(depois.medicao.desatualizada).toBe(true);
    expect(depois.backup.horas).toBe(72);
  });

  it('sem medição guardada (o sync ainda não rodou): nada inventado — sem backup, sem disco, medição desatualizada', async () => {
    const r: any = await saudeDoServidorLocal(drizzle(pool), 'America/Sao_Paulo', Date.parse('2026-12-04T06:05:00.000Z'));
    expect(r).toMatchObject({ instalado: true, backup: null, discoLivreMb: null, bancoMb: null, medicao: { em: null, desatualizada: true } });
  });
});
