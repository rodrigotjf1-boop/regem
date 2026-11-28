import { NIL_UUID, lojaEscolhida, unidadeAtualDaRequisicao } from './unidade-atual.decorator';
import { UnidadeUnicaInterceptor } from './unidade-unica.interceptor';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Rodada 7, MIS-B-06 e MIS-B-07 (ERR-661): a loja da requisição — a escolhida (guarda dos módulos) e a do `@UnidadeAtual()`
// com a marca de "loja única" do interceptor.

const LOJA_A = '11111111-1111-4111-8111-111111111111';
const LOJA_B = '22222222-2222-4222-8222-222222222222';
const gerente = (unidadeId: string | null) => ({ tenantId: 't1', categoria: 'gerente', unidadeId });
const presidente = (unidadeId: string | null = null) => ({ tenantId: 't1', categoria: 'presidente', unidadeId });

describe('a loja da requisição', () => {
  it('lojaEscolhida: a fixa vence o cabeçalho; o presidente sem loja fixa usa o seletor; "todas" = a rede', () => {
    expect(lojaEscolhida({ user: gerente(LOJA_A), headers: { 'x-unidade-id': LOJA_B } })).toBe(LOJA_A);
    expect(lojaEscolhida({ user: presidente(), headers: { 'x-unidade-id': LOJA_B } })).toBe(LOJA_B);
    expect(lojaEscolhida({ user: presidente(), headers: { 'x-unidade-id': 'todas' } })).toBeNull();
    expect(lojaEscolhida({ user: gerente(null), headers: { 'x-unidade-id': LOJA_B } })).toBeNull();
  });

  it('o @UnidadeAtual: a loja única dispensa o filtro; sem loja e sem ser presidente = nenhuma', () => {
    expect(unidadeAtualDaRequisicao({ user: gerente(LOJA_A), headers: {}, unidadeUnica: true, unidadeUnicaId: LOJA_A })).toBeNull();
    expect(unidadeAtualDaRequisicao({ user: gerente(LOJA_A), headers: {}, unidadeUnica: false })).toBe(LOJA_A);
    expect(unidadeAtualDaRequisicao({ user: gerente(null), headers: {}, unidadeUnica: false })).toBe(NIL_UUID);
    expect(unidadeAtualDaRequisicao({ user: presidente(), headers: { 'x-unidade-id': LOJA_B }, unidadeUnica: false })).toBe(LOJA_B);
  });

  it('ERR-661 · MIS-B-07: o cache diz "loja única" mas a loja fixa é OUTRA (nasceu a segunda loja) — a loja fixa vence', () => {
    expect(unidadeAtualDaRequisicao({ user: gerente(LOJA_B), headers: {}, unidadeUnica: true, unidadeUnicaId: LOJA_A })).toBe(LOJA_B);
  });

  it('ERR-661 · MIS-B-07: criar a segunda loja tira o "loja única" do cache na hora (esquecer)', async () => {
    let lojas = 1;
    const db = { execute: async () => ({ rows: [{ n: lojas, id: lojas === 1 ? LOJA_A : null }] }) } as any;
    const intercept = new UnidadeUnicaInterceptor(db);
    const marcar = async () => {
      const req: any = { user: gerente(LOJA_A) };
      await intercept.intercept({ switchToHttp: () => ({ getRequest: () => req }) } as any, { handle: () => ({}) as any });
      return req;
    };
    UnidadeUnicaInterceptor.esquecer('t1');
    expect(await marcar()).toMatchObject({ unidadeUnica: true, unidadeUnicaId: LOJA_A });
    lojas = 2;
    // Sem esquecer, o cache de 1 min ainda diria "única"…
    expect((await marcar()).unidadeUnica).toBe(true);
    // …o cadastro da loja nova esquece, e a próxima requisição já filtra pela loja.
    UnidadeUnicaInterceptor.esquecer('t1');
    const depois = await marcar();
    expect(depois).toMatchObject({ unidadeUnica: false, unidadeUnicaId: null });
    expect(unidadeAtualDaRequisicao({ ...depois, headers: {} })).toBe(LOJA_A);
    UnidadeUnicaInterceptor.esquecer('t1');
  });
});
