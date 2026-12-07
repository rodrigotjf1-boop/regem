import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import * as relogio from '../../common/data';
import { DashboardService } from './dashboard.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A linha do tempo do Painel (`DashboardService.timeline`) só mostra o marcador "agora" no dia de hoje. O "hoje" era o relógio
// do BANCO convertido na consulta — `(now() at time zone 'America/Sao_Paulo')::date = dia` —; agora é a regra única do
// `hojeISO()` (V46; achado novo da auditoria de Desempenho, rodada 2, 05/12/2026). A hora do marcador segue a do banco.
//
// GUARDA: o serviço não decide o "hoje" pelo relógio do banco.
// DECISÃO: o marcador segue o `hojeISO()` — com ele parado num dia que não é o de hoje, o marcador aparece nesse dia e não
// no anterior (no código antigo, que olhava o relógio do banco, não aparecia).
// EQUIVALÊNCIA: no relógio de verdade, o marcador de hoje, de ontem e de amanhã é o da cópia literal da consulta antiga, com
// a sessão do banco em três fusos.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('dashboard-timeline-hoje.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

/** A consulta ANTIGA do marcador, copiada literalmente da `timeline` (o "hoje" pelo relógio do banco). */
const AGORA_ANTIGO = `
      select case when (now() at time zone 'America/Sao_Paulo')::date = $1::date
        then extract(hour from now() at time zone 'America/Sao_Paulo')
           + extract(minute from now() at time zone 'America/Sao_Paulo') / 60.0
        else null end as agora`;

describe('linha do tempo do Painel: o "hoje" do marcador pela regra única (texto)', () => {
  it('GUARDA: o serviço não compara o dia com o relógio do banco convertido na consulta (V46)', () => {
    const fonte = readFileSync(join(__dirname, 'dashboard.service.ts'), 'utf8');
    expect(fonte.match(/\(\s*now\(\)\s+at time zone\s+'[^']+'\s*\)\s*::\s*date/gi) ?? []).toEqual([]);
    expect(fonte).toMatch(/\$\{hojeISO\(\)\}::date = \$\{data\}::date/);
  });
});

descrever('linha do tempo do Painel: o marcador "agora" segue o hojeISO() (Postgres)', () => {
  const opcoes = (fuso: string) => `-c timezone=${fuso}`;
  const t = randomUUID(); // empresa sem escala, tarefa nem pico: só o marcador importa aqui

  afterEach(() => jest.restoreAllMocks());

  it('DECISÃO: com o hojeISO() parado em 02/01/2031, o marcador aparece nesse dia e não no anterior', async () => {
    const pool = new Pool({ connectionString: URL_PG, options: opcoes('UTC') });
    try {
      const painel = new DashboardService(drizzle(pool, { schema }) as any);
      jest.spyOn(relogio, 'hojeISO').mockReturnValue('2031-01-02');
      const hoje: any = await painel.timeline(t, '2031-01-02', null);
      expect(typeof hoje.agora).toBe('number');
      expect(hoje.agora).toBeGreaterThanOrEqual(0);
      expect(hoje.agora).toBeLessThan(24);
      expect((await painel.timeline(t, '2031-01-01', null)).agora).toBeNull();
      jest.restoreAllMocks();
      // De volta ao relógio de verdade, 02/01/2031 não é hoje.
      expect((await painel.timeline(t, '2031-01-02', null)).agora).toBeNull();
    } finally {
      await pool.end();
    }
  });

  it.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo'])(
    'EQUIVALÊNCIA: no relógio de verdade, o marcador de hoje, ontem e amanhã é o da consulta antiga (sessão do banco em %s)',
    async (fuso) => {
      const pool = new Pool({ connectionString: URL_PG, options: opcoes(fuso) });
      try {
        const painel = new DashboardService(drizzle(pool, { schema }) as any);
        // Duas tentativas: se a meia-noite de Brasília passar no meio da rodada, o "hoje" muda entre as leituras.
        for (let tentativa = 0; tentativa < 2; tentativa += 1) {
          const hoje = relogio.hojeISO();
          const dias = [hoje, relogio.somarDias(hoje, -1), relogio.somarDias(hoje, 1)];
          const pares: [any, any][] = [];
          for (const dia of dias) {
            const novo = (await painel.timeline(t, dia, null)).agora;
            const antigo = (await pool.query(AGORA_ANTIGO, [dia])).rows[0].agora;
            pares.push([novo, antigo == null ? null : Number(antigo)]);
          }
          if (relogio.hojeISO() !== hoje) continue;
          // Hoje: os dois têm o marcador, na mesma hora (até um minuto de diferença, se o minuto virar entre as leituras).
          const [novoHoje, antigoHoje] = pares[0];
          expect(typeof novoHoje).toBe('number');
          expect(typeof antigoHoje).toBe('number');
          expect(Math.abs(novoHoje - antigoHoje) <= 1 / 60 + 1e-9 || Math.abs(novoHoje - antigoHoje) >= 24 - 1 / 60 - 1e-9).toBe(true);
          // Ontem e amanhã: nenhum dos dois tem o marcador.
          expect(pares.slice(1)).toEqual([[null, null], [null, null]]);
          return;
        }
        throw new Error('a meia-noite de Brasília passou nas duas tentativas');
      } finally {
        await pool.end();
      }
    },
  );
});
