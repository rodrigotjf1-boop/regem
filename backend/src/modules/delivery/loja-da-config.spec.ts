import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { lojaDaConfig } from './delivery.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LOJA DA CONFIGURAÇÃO DO DELIVERY (IMP-R1-10, auditoria da Impressão, rodada 3, 30/11/2026). A rota lia SEMPRE a rede e
// gravava na loja do corpo (que a tela não manda): o escopo que a tela pede ("Onde cada documento sai", "Novo PC com impressora",
// pelo `X-Unidade-Id`) não chegava, e salvar para uma loja que herda mudava a REDE.
describe('lojaDaConfig — a loja da leitura e da gravação da configuração do delivery', () => {
  const LOJA_A = '11111111-1111-4111-8111-111111111111';
  const LOJA_B = '22222222-2222-4222-8222-222222222222';
  const gerenteDaA = { unidadeId: LOJA_A, categoria: 'gerente' } as any;
  const presidente = { unidadeId: null, categoria: 'presidente' } as any;

  it('quem tem loja fixa: a dela (o corpo não a troca); na empresa de uma loja só, a rede', () => {
    expect(lojaDaConfig(gerenteDaA, LOJA_A, undefined)).toBe(LOJA_A);
    expect(lojaDaConfig(gerenteDaA, LOJA_A, LOJA_B)).toBe(LOJA_A); // o corpo não leva a outra loja
    expect(lojaDaConfig(gerenteDaA, null, undefined)).toBeNull(); // loja única: a linha da rede, como antes
  });

  it('o presidente: a do corpo; senão a do seletor; "todas" (null) = a rede', () => {
    expect(lojaDaConfig(presidente, LOJA_B, undefined)).toBe(LOJA_B); // o seletor (X-Unidade-Id)
    expect(lojaDaConfig(presidente, LOJA_B, LOJA_A)).toBe(LOJA_A); // o corpo explícito
    expect(lojaDaConfig(presidente, LOJA_B, null)).toBeNull(); // o corpo pede a rede
    expect(lojaDaConfig(presidente, null, undefined)).toBeNull();
  });

  it('a pessoa sem loja e sem ser presidente segue na rede (nunca o id nulo)', () => {
    expect(lojaDaConfig({ unidadeId: null, categoria: 'gerente' } as any, NIL_UUID, undefined)).toBeNull();
  });
});
