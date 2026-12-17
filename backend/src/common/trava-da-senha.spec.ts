import { PgDialect } from 'drizzle-orm/pg-core';
import {
  chaveDeQuemPede,
  devolverTentativa,
  minutosQueFaltam,
  recusaDaConfirmacaoTravada,
  recusaDoConsoleTravado,
  REGUA_DA_CONFIRMACAO,
  REGUA_DA_ENTRADA,
  REGUA_DO_CONSOLE,
  reservarTentativa,
  travadaAteNaPorta,
  zerarTentativas,
} from './trava-da-senha';
import { MAX_ERROS_SENHA_AUTORIZACAO, MINUTOS_TRAVA_AUTORIZACAO } from '../modules/integracao-api/autorizacao-clique.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A trava por conta das senhas (AG0, A21 e A22; mig 578) — as regras sem banco. A reserva contra o Postgres de verdade (e o
// cruzamento de V98) está em `trava-da-senha-pg.spec.ts`.
describe('a trava por conta das senhas (sem banco)', () => {
  it('as réguas são as do RegemCast (uma régua só na DMS), e a da confirmação é a que o Regem já usa no clique', () => {
    // RegemCast: auth.service.ts (MAX_ERROS_SENHA = 10) + segunda-etapa.service.ts (MINUTOS_TRAVA = 15).
    expect(REGUA_DA_ENTRADA).toEqual({ erros: 10, minutos: 15, janelaMin: null });
    // RegemCast: distribuicao/distribuicao-auth.service.ts (MAX_TENTATIVAS = 5, MINUTOS_BLOQUEIO = 15).
    expect(REGUA_DO_CONSOLE).toEqual({ erros: 5, minutos: 15, janelaMin: null });
    // RegemCast: integracao/autorizacao.regras.ts (5 erradas em 15 minutos travam 15) — a mesma do clique do Regem.
    expect(REGUA_DA_CONFIRMACAO).toEqual({ erros: 5, minutos: 15, janelaMin: 15 });
    expect(REGUA_DA_CONFIRMACAO.erros).toBe(MAX_ERROS_SENHA_AUTORIZACAO);
    expect(REGUA_DA_CONFIRMACAO.minutos).toBe(MINUTOS_TRAVA_AUTORIZACAO);
    expect(Object.isFrozen(REGUA_DA_ENTRADA) && Object.isFrozen(REGUA_DO_CONSOLE) && Object.isFrozen(REGUA_DA_CONFIRMACAO)).toBe(true);
  });

  it('os minutos que faltam: arredondados para cima, nunca menos de 1; sem o instante, o prazo inteiro', () => {
    const agora = Date.parse('2026-12-16T12:00:00Z');
    expect(minutosQueFaltam(new Date(agora + 14 * 60_000 + 1), agora)).toBe(15);
    expect(minutosQueFaltam(new Date(agora + 60_000), agora)).toBe(1);
    expect(minutosQueFaltam(new Date(agora + 5_000), agora)).toBe(1);
    expect(minutosQueFaltam(new Date(agora - 5_000), agora)).toBe(1);
    expect(minutosQueFaltam(null, agora)).toBe(15);
  });

  it('a recusa dentro da sessão é 423 com o prazo (nem 429, que a tela troca, nem 401, que a tela lê como sessão vencida)', () => {
    const ate = new Date(Date.now() + 3 * 60_000);
    const e = recusaDaConfirmacaoTravada(ate);
    expect(e.getStatus()).toBe(423);
    expect(e.getResponse()).toMatchObject({ code: 'SENHA_TRAVADA', details: { ate: ate.toISOString() } });
    expect((e.getResponse() as any).message).toBe('Muitas senhas erradas: a confirmação com senha fica travada para você por 3 minutos. Nada foi feito.');
    const c = recusaDoConsoleTravado(new Date(Date.now() + 30_000));
    expect(c.getStatus()).toBe(423);
    expect((c.getResponse() as any).message).toBe('Muitas tentativas erradas: a entrada no console fica travada por 1 minuto.');
  });

  it('quem conta na confirmação: a pessoa, o suporte ou o aparelho; sem ninguém, a empresa — nunca a chave vazia', () => {
    expect(chaveDeQuemPede('t1', 'c1')).toBe('c1');
    expect(chaveDeQuemPede('t1', 'sup:tec')).toBe('sup:tec');
    expect(chaveDeQuemPede('t1', 'equipamento:e1')).toBe('equipamento:e1');
    expect(chaveDeQuemPede('t1', '  ')).toBe('empresa:t1');
    expect(chaveDeQuemPede('t1', null)).toBe('empresa:t1');
    expect(chaveDeQuemPede('t1', undefined)).toBe('empresa:t1');
  });

  describe('banco antes da migration (o servidor da loja que recebeu o código antes da 578)', () => {
    const semTabela = () => {
      const e: any = new Error('relation "senha_tentativa" does not exist');
      e.code = '42P01';
      return e;
    };
    it('sem a tabela, a porta segue como antes (reserva) e zerar/devolver não quebram', async () => {
      const db = { execute: async () => Promise.reject(semTabela()) };
      expect(await reservarTentativa(db, 'entrada', 'c1', REGUA_DA_ENTRADA)).toEqual({ reservou: true, erros: 0, travou: false });
      await expect(zerarTentativas(db, 'entrada', 'c1')).resolves.toBeUndefined();
      await expect(devolverTentativa(db, 'console', 'c1', { reservou: true, erros: 2, travou: false })).resolves.toBeUndefined();
      expect(await travadaAteNaPorta(db, 'confirmacao', 'c1')).toBeNull();
    });
    it('outro erro do banco não vira "segue sem trava": sobe (500 com log)', async () => {
      const db = { execute: async () => Promise.reject(Object.assign(new Error('conexão caiu'), { code: '08006' })) };
      await expect(reservarTentativa(db, 'entrada', 'c1', REGUA_DA_ENTRADA)).rejects.toThrow('conexão caiu');
      await expect(travadaAteNaPorta(db, 'confirmacao', 'c1')).rejects.toThrow('conexão caiu');
    });
  });

  it('o prazo para a tela: uma leitura só, pela hora do BANCO (V144), que não reserva nem muda nada', async () => {
    const dialeto = new PgDialect();
    const enviados: string[] = [];
    const ate = new Date(Date.now() + 7 * 60_000);
    const db = {
      execute: async (q: any) => {
        enviados.push(dialeto.sqlToQuery(q).sql);
        return { rows: [{ travada_ate: ate.toISOString() }] };
      },
    };
    expect(await travadaAteNaPorta(db, 'confirmacao', 'c1')).toEqual(ate);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toMatch(/^select\s+travada_ate\s+from\s+senha_tentativa\s+where\s+porta\s*=\s*\$1\s+and\s+chave\s*=\s*\$2\s+and\s+travada_ate\s*>\s*now\(\)$/);
    expect(await travadaAteNaPorta({ execute: async () => ({ rows: [] }) }, 'confirmacao', 'c1')).toBeNull();
  });

  it('a reserva é UMA instrução que soma, confere o teto e trava só a conta destravada (o texto que vai ao banco)', async () => {
    const dialeto = new PgDialect();
    const enviados: string[] = [];
    const db = {
      execute: async (q: any) => {
        enviados.push(dialeto.sqlToQuery(q).sql);
        return { rows: [{ erros: 3 }] };
      },
    };
    expect(await reservarTentativa(db, 'confirmacao', 'c1', REGUA_DA_CONFIRMACAO)).toEqual({ reservou: true, erros: 3, travou: false });
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toMatch(/insert into senha_tentativa as t[\s\S]*on conflict \(porta, chave\) do update[\s\S]*where t\.travada_ate is null or t\.travada_ate <= now\(\)[\s\S]*returning erros/);
  });

  it('devolver só a vez reservada (nada a devolver na recusada)', async () => {
    const enviados: any[] = [];
    const db = { execute: async (q: any) => (enviados.push(q), { rows: [] }) };
    await devolverTentativa(db, 'console', 'c1', { reservou: false, travadaAte: null });
    await devolverTentativa(db, 'console', 'c1', { reservou: true, erros: 0, travou: false });
    expect(enviados).toHaveLength(0);
  });
});
