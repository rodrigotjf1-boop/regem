import { of } from 'rxjs';
import { LicenseInterceptor } from './license.interceptor';
import { diasDeTolerancia, recusaDaLicenca } from './mensagem-da-licenca';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-103 (auditoria do Edge, PDF 345cb252, frente K): todo 402 da licença dizia "Seu teste do Regem expirou. Assine para
// reativar." (código `expirado`) — também a conta bloqueada pela distribuição, a assinatura paga vencida, a licença do servidor
// suspensa, a máquina errada e o servidor sem renovar há 30 dias. Agora a mensagem e o código seguem o MOTIVO. O caminho inteiro
// (a nuvem recusa a renovação → o daemon grava o motivo → o 402 do servidor) está no `servidor-da-loja.spec.ts`.

const ANTIGA = 'Seu teste do Regem expirou. Assine para reativar.';

describe('a mensagem do 402 da licença pelo motivo (EDGE-R1-103)', () => {
  it('na nuvem, pelo status da conta', () => {
    expect(recusaDaLicenca({ ativa: false, tipo: 'bloqueado' }, 'nuvem', 30)).toEqual({
      licenca: 'bloqueado',
      message: 'O acesso desta empresa ao Regem está bloqueado pela distribuição. Fale com o suporte para reativar.',
    });
    expect(recusaDaLicenca({ ativa: false, tipo: 'trial_expirado' }, 'nuvem', 30)).toEqual({ licenca: 'expirado', message: ANTIGA });
    expect(recusaDaLicenca({ ativa: false, tipo: 'assinatura_vencida' }, 'nuvem', 30)).toEqual({
      licenca: 'assinatura_vencida',
      message: 'A assinatura do Regem venceu. Regularize o pagamento para reativar.',
    });
    expect(recusaDaLicenca({ ativa: false, tipo: 'sem_conta' }, 'nuvem', 30).licenca).toBe('sem_conta');
    // Um tipo que esta versão não conhece: nunca "assine".
    expect(recusaDaLicenca({ ativa: false, tipo: 'outro' }, 'nuvem', 30)).toEqual({
      licenca: 'inativa',
      message: 'A conta desta empresa no Regem não está ativa. Fale com o suporte.',
    });
  });

  it('no servidor da loja, pelo motivo que a nuvem deu na renovação (ou o fim da tolerância)', () => {
    const servidor = (motivo: string | null) => recusaDaLicenca({ ativa: false, tipo: 'edge_bloqueado', motivo }, 'servidor', 30);
    expect(servidor('revogada').licenca).toBe('bloqueado');
    expect(servidor('revogada').message).toBe('O acesso desta empresa ao Regem está bloqueado pela distribuição. Fale com o suporte para reativar.');
    expect(servidor('expirada')).toEqual({
      licenca: 'expirado',
      message: 'A licença do Regem deste servidor venceu (fim do teste ou da assinatura). Renove a assinatura para reativar as gravações.',
    });
    expect(servidor('sem_licenca_ativa').licenca).toBe('suspensa');
    expect(servidor('fingerprint_divergente').licenca).toBe('maquina_divergente');
    expect(servidor('sem_renovacao')).toEqual({
      licenca: 'sem_renovacao',
      message:
        'Este servidor está há mais de 30 dias sem renovar a licença com a nuvem. Confira a internet do servidor — as gravações voltam assim que ele renovar.',
    });
    // O daemon de antes desta versão (sem o motivo) e um motivo desconhecido: "não está ativa", nunca "assine".
    for (const m of [null, '', 'motivo_novo'])
      expect(servidor(m)).toEqual({ licenca: 'inativa', message: 'A licença do Regem deste servidor não está ativa. Fale com o suporte.' });
    // Nenhum motivo do servidor cai na frase antiga do teste.
    for (const m of ['revogada', 'sem_licenca_ativa', 'fingerprint_divergente', 'sem_renovacao', null]) expect(servidor(m).message).not.toBe(ANTIGA);
  });

  it('os dias da tolerância saem da mesma variável do daemon (LICENSE_GRACE_DAYS, padrão 30)', () => {
    expect(diasDeTolerancia({})).toBe(30);
    expect(diasDeTolerancia({ LICENSE_GRACE_DAYS: '15' })).toBe(15);
    expect(diasDeTolerancia({ LICENSE_GRACE_DAYS: 'x' })).toBe(30);
    expect(recusaDaLicenca({ ativa: false, motivo: 'sem_renovacao' }, 'servidor', 15).message).toMatch(/^Este servidor está há mais de 15 dias/);
  });
});

describe('o interceptor responde o 402 com o motivo (EDGE-R1-103)', () => {
  const anterior = process.env.EDGE_MODE;
  afterEach(() => {
    if (anterior === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = anterior;
  });
  const gravar = (i: LicenseInterceptor, user?: any) =>
    i.intercept(
      { switchToHttp: () => ({ getRequest: () => ({ method: 'POST', originalUrl: '/api/v1/comanda', user }) }) } as any,
      { handle: () => of('gravou') },
    );
  const corpo = async (p: Promise<any>) => {
    try {
      await p;
    } catch (e: any) {
      return { status: e.getStatus?.(), ...(e.getResponse?.() ?? {}) };
    }
    return null;
  };

  it('no servidor da loja bloqueado pela distribuição: 402 com a mensagem do bloqueio (antes: "Seu teste expirou")', async () => {
    process.env.EDGE_MODE = 'true';
    const svc: any = { statusEdge: async () => ({ ativa: false, tipo: 'edge_bloqueado', motivo: 'revogada' }) };
    expect(await corpo(gravar(new LicenseInterceptor(svc)))).toEqual({
      status: 402,
      licenca: 'bloqueado',
      message: 'O acesso desta empresa ao Regem está bloqueado pela distribuição. Fale com o suporte para reativar.',
    });
  });

  it('na nuvem, a assinatura paga vencida e a conta bloqueada não mandam "assinar o teste"', async () => {
    delete process.env.EDGE_MODE;
    for (const [tipo, licenca] of [
      ['assinatura_vencida', 'assinatura_vencida'],
      ['bloqueado', 'bloqueado'],
      ['trial_expirado', 'expirado'],
    ]) {
      const svc: any = { statusConta: async () => ({ ativa: false, tipo }) };
      const r = await corpo(gravar(new LicenseInterceptor(svc), { tenantId: 't1' }));
      expect([tipo, r?.status, r?.licenca]).toEqual([tipo, 402, licenca]);
      if (tipo !== 'trial_expirado') expect(r?.message).not.toBe(ANTIGA);
    }
  });

  it('a licença ativa e a leitura que falha (fail-open) deixam a gravação passar', async () => {
    process.env.EDGE_MODE = 'true';
    await expect(gravar(new LicenseInterceptor({ statusEdge: async () => ({ ativa: true, tipo: 'ativa' }) } as any))).resolves.toBeDefined();
    await expect(
      gravar(
        new LicenseInterceptor({
          statusEdge: async () => {
            throw new Error('banco fora');
          },
        } as any),
      ),
    ).resolves.toBeDefined();
  });
});
