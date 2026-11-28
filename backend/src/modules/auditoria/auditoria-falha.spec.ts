import { Logger } from '@nestjs/common';
import { AuditoriaService } from './auditoria.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// FIN-R1-13 (auditoria do Financeiro, 28/11/2026): a falha ao gravar a auditoria era engolida calada (`catch {}`) — a baixa, a
// sangria ou o fechamento respondia "feito" e a trilha ficava sem a linha, sem rastro em lugar nenhum. A operação continua sem
// cair (a auditoria nunca a derruba), mas a falha vai ao log com o que identifica a ação — e nunca com o `detalhe` (valores).
describe('auditoria que não grava (FIN-R1-13)', () => {
  const entrada = {
    tenantId: 't-1',
    atorId: 'a-1',
    tipo: 'financeiro',
    acao: 'sangria',
    entidadeTipo: 'caixa_sessao',
    entidadeId: 's-1',
    detalhe: { valor: 1234.56, senha: 'nunca-no-log' },
  };
  let erros: string[];
  beforeEach(() => {
    erros = [];
    jest.spyOn(Logger.prototype, 'error').mockImplementation((m: any) => void erros.push(String(m)));
  });
  afterEach(() => jest.restoreAllMocks());

  it('a falha do banco não derruba a operação e fica no log, sem o detalhe', async () => {
    const db = { transaction: async () => Promise.reject(new Error('conexão caiu')) } as any;
    await expect(new AuditoriaService(db).registrar(entrada)).resolves.toBeUndefined();
    expect(erros).toHaveLength(1);
    expect(erros[0]).toContain('auditoria NÃO gravada');
    expect(erros[0]).toContain('financeiro/sangria');
    expect(erros[0]).toContain('caixa_sessao s-1');
    expect(erros[0]).toContain('conexão caiu');
    expect(erros[0]).not.toMatch(/1234|nunca-no-log/);
  });

  it('o impasse do banco (40P01) tenta de novo e grava, sem log de erro', async () => {
    let vezes = 0;
    const db = {
      transaction: async () => {
        vezes++;
        if (vezes === 1) throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
      },
    } as any;
    await new AuditoriaService(db).registrar(entrada);
    expect(vezes).toBe(2);
    expect(erros).toEqual([]);
  });
});
