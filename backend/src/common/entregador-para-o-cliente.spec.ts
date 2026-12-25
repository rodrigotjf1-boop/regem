import {
  comNomeDoEntregadorParaOCliente,
  entregadoresQueCompartilham,
  entregadorParaOAcompanhar,
  nomeDoEntregadorParaOCliente,
  telefoneParaOCliente,
  telefonesDosQueCompartilham,
} from './entregador-para-o-cliente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O nome do entregador que o cliente pode ver (ERR-623): a regra do rastreio em toda rota pública e do robô.
const LOJA_A = '11111111-1111-4111-8111-111111111111';
const LOJA_B = '22222222-2222-4222-8222-222222222222';
const T = '33333333-3333-4333-8333-333333333333';

describe('o nome do entregador para o cliente', () => {
  it('o da loja só com a permissão; o da plataforma (sem id) como veio; sem nome, null', () => {
    const compartilham = new Set([LOJA_B]);
    expect(nomeDoEntregadorParaOCliente({ entregadorId: LOJA_A, entregadorNome: 'Carlos' }, compartilham)).toBeNull();
    expect(nomeDoEntregadorParaOCliente({ entregadorId: LOJA_B, entregadorNome: 'Bruna' }, compartilham)).toBe('Bruna');
    expect(nomeDoEntregadorParaOCliente({ entregadorId: null, entregadorNome: 'Entregador iFood' }, compartilham)).toBe('Entregador iFood');
    expect(nomeDoEntregadorParaOCliente({ entregadorId: LOJA_B, entregadorNome: null }, compartilham)).toBeNull();
  });

  it('UMA consulta para a lista toda; sem id da loja, nenhuma consulta', async () => {
    const execute = jest.fn(async () => ({ rows: [{ id: LOJA_B }] }));
    const db = { execute } as any;
    const linhas = [
      { numero: 1, entregadorId: LOJA_A, entregadorNome: 'Carlos' },
      { numero: 2, entregadorId: LOJA_B, entregadorNome: 'Bruna' },
      { numero: 3, entregadorId: LOJA_B, entregadorNome: 'Bruna' },
      { numero: 4, entregadorId: null, entregadorNome: 'Entregador iFood' },
    ];
    const r = await comNomeDoEntregadorParaOCliente(db, T, linhas);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(r.map((x) => [x.numero, x.entregadorNome])).toEqual([
      [1, null],
      [2, 'Bruna'],
      [3, 'Bruna'],
      [4, 'Entregador iFood'],
    ]);
    expect(r.every((x: any) => !('entregadorId' in x))).toBe(true); // o id não sai
    execute.mockClear();
    await comNomeDoEntregadorParaOCliente(db, T, [{ entregadorId: null, entregadorNome: 'X' }]);
    expect(execute).not.toHaveBeenCalled();
  });

  it('sem a tabela (servidor da loja: ela é só da nuvem), ninguém compartilhou; outro erro sobe', async () => {
    const semTabela = { execute: async () => Promise.reject(Object.assign(new Error('relação não existe'), { code: '42P01' })) } as any;
    expect([...(await entregadoresQueCompartilham(semTabela, T, [LOJA_A]))]).toEqual([]);
    const fora = { execute: async () => Promise.reject(Object.assign(new Error('caiu'), { code: '57P01' })) } as any;
    await expect(entregadoresQueCompartilham(fora, T, [LOJA_A])).rejects.toThrow('caiu');
    // id que não é uuid não vai à consulta
    const execute = jest.fn(async () => ({ rows: [] }));
    await entregadoresQueCompartilham({ execute } as any, T, ["x'; drop table colaborador; --", '', null]);
    expect(execute).not.toHaveBeenCalled();
  });
});

// Q6 (30/11/2026): o TELEFONE do entregador da loja, com a mesma permissão do nome, para o atendente passar a quem pedir.
describe('o contato do entregador para o cliente (Q6)', () => {
  it('o telefone como o cliente lê: com DDD formatado, o 55 sai; sem DDD como está; pela metade, nada', () => {
    expect(telefoneParaOCliente('21988887777')).toBe('(21) 98888-7777');
    expect(telefoneParaOCliente('+55 (21) 98888-7777')).toBe('(21) 98888-7777');
    expect(telefoneParaOCliente('552133334444')).toBe('(21) 3333-4444');
    expect(telefoneParaOCliente('988887777')).toBe('988887777');
    for (const v of ['1234567', '', null, undefined, 'sem número']) expect([v, telefoneParaOCliente(v)]).toEqual([v, null]);
  });

  it('o telefone só de quem compartilha, numa consulta; sem a tabela, ninguém; o telefone pela metade não vai', async () => {
    const execute = jest.fn(async () => ({ rows: [{ id: LOJA_B, telefone: '21988887777' }, { id: LOJA_A, telefone: '123' }] }));
    const m = await telefonesDosQueCompartilham({ execute } as any, T, [LOJA_A, LOJA_B, LOJA_B, 'lixo']);
    expect([...m]).toEqual([[LOJA_B, '(21) 98888-7777']]);
    expect(execute).toHaveBeenCalledTimes(1);
    const semTabela = { execute: async () => Promise.reject(Object.assign(new Error('relação não existe'), { code: '42P01' })) } as any;
    expect([...(await telefonesDosQueCompartilham(semTabela, T, [LOJA_A]))]).toEqual([]);
  });

  it('para o acompanhar: só o pedido que saiu com o entregador da loja; contato e "avisado" de cada um; nunca rejeita', async () => {
    const P1 = '44444444-4444-4444-8444-444444444444';
    const P2 = '55555555-5555-4555-8555-555555555555';
    const chamadas: string[] = [];
    const db = {
      execute: async (q: any) => {
        // o texto da consulta: os pedaços fixos do `sql` do drizzle (os valores ficam de fora)
        const texto = (q?.queryChunks ?? []).map((c: any) => (Array.isArray(c?.value) ? c.value.join('') : '')).join('');
        chamadas.push(texto.includes('entregador_aviso') ? 'aviso' : 'telefone');
        if (texto.includes('entregador_aviso')) return { rows: [{ id: P1, app: true, avisado: false }, { id: P2, app: false, avisado: true }] };
        return { rows: [{ id: LOJA_B, telefone: '21988887777' }] };
      },
    } as any;
    const m = await entregadorParaOAcompanhar(db, T, [
      { id: P1, status: 'despachado', entregadorId: LOJA_B, entregadorNome: 'Bruna' },
      { id: P2, status: 'despachado', entregadorId: LOJA_A, entregadorNome: 'Carlos' },
      { id: '66666666-6666-4666-8666-666666666666', status: 'confirmado', entregadorId: LOJA_B, entregadorNome: 'Bruna' },
      { id: '77777777-7777-4777-8777-777777777777', status: 'despachado', entregadorId: null, entregadorNome: 'Entregador iFood' },
    ]);
    expect(Object.fromEntries(m)).toEqual({
      [P1]: { contatoDoEntregador: { nome: 'Bruna', telefone: '(21) 98888-7777' }, entregadorAvisado: false, appLigado: true },
      [P2]: { contatoDoEntregador: null, entregadorAvisado: true, appLigado: false },
    });
    expect(chamadas.sort()).toEqual(['aviso', 'telefone']); // duas consultas para a lista toda
    // nenhum pedido que saiu com o entregador da loja: nenhuma consulta
    chamadas.length = 0;
    expect((await entregadorParaOAcompanhar(db, T, [{ id: P1, status: 'pronto', entregadorId: LOJA_B }])).size).toBe(0);
    expect(chamadas).toEqual([]);
    // o banco caiu: nada, sem rejeitar (o acompanhar segue sem — o atendente não promete)
    const caiu = { execute: async () => Promise.reject(Object.assign(new Error('caiu'), { code: '57P01' })) } as any;
    const sem = await entregadorParaOAcompanhar(caiu, T, [{ id: P1, status: 'despachado', entregadorId: LOJA_B, entregadorNome: 'Bruna' }]);
    expect(sem.get(P1)).toEqual({ contatoDoEntregador: null, entregadorAvisado: false, appLigado: false });
  });
});
