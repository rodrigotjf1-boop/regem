import { perfilEfetivo } from '../delivery/cupom-perfis';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAPEL DO FECHAMENTO POR FORMA (frente do caixa, 22/12/2026). Na loja-piloto o papel das 03:24 trazia só o total: a diferença
// de −R$ 199,00 não dizia que eram +R$ 1.007 no cartão, −R$ 632 no dinheiro e o Pix sem contar. Agora cada forma sai com o
// esperado, o contado e a diferença, e a forma em branco sai "NAO CONFERIDO" (nunca contado R$ 0,00).

describe('o papel do fechamento do caixa', () => {
  const servico = new ProducaoPedidoService({} as any, {} as any, {} as any);
  // A marca de estilo do começo da linha (`@CB`, `@B`…) e o espaço fino do Real ficam de fora da comparação.
  const linhas = (conteudo: string) =>
    conteudo
      .split('\n')
      .map((l) => l.replace(/^@[A-Z0-9]*\s/, '').replace(/\u00a0/g, ' '))
      .filter(Boolean);
  const dados = {
    tipoMovimento: 'FECHAMENTO DE CAIXA',
    operador: 'Operador',
    terminal: 'PDV 1',
    turno: 3,
    aberturaValor: 363,
    porForma: [
      { chave: 'cartao', rotulo: 'Cartão', esperado: 72.5, contado: 1079.5, diferenca: 1007 },
      { chave: 'dinheiro', rotulo: 'Dinheiro', esperado: 1405.5, contado: 773.5, diferenca: -632 },
      { chave: 'pix', rotulo: 'Pix', esperado: 574, contado: null, diferenca: null },
    ],
    sangriasTotal: 0,
    suprimentosTotal: 0,
    esperado: 1478,
    informado: 1853,
    diferenca: 375,
    naoConferidoValor: 574,
    recebidosOutroDia: { pedidos: 105, valor: 4765.49 },
  };

  it('cada forma com o esperado, o contado e a diferença; o Pix em branco "NAO CONFERIDO"; o total das contadas e o não conferido', () => {
    const l = linhas(servico.renderCupomPerfil(perfilEfetivo('fechamento', null), dados));
    const i = l.indexOf('Cartão:');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(l.slice(i, i + 11)).toEqual([
      'Cartão:',
      '  Esperado: R$ 72,50',
      '  Contado: R$ 1.079,50',
      '  Diferenca: +R$ 1.007,00',
      'Dinheiro:',
      '  Esperado: R$ 1.405,50',
      '  Contado: R$ 773,50',
      '  Diferenca: -R$ 632,00',
      'Pix:',
      '  Esperado: R$ 574,00',
      '  NAO CONFERIDO',
    ]);
    expect(l).toEqual(
      expect.arrayContaining([
        'Pedidos de dias anteriores:',
        '105 recebidos - R$ 4.765,49',
        'Esperado contado: R$ 1.478,00',
        'Contado: R$ 1.853,00',
        'Diferenca: +R$ 375,00',
        'Nao conferido: R$ 574,00',
      ]),
    );
    // Nada de "Contado: R$ 0,00" para o Pix, nem a falta de −R$ 574.
    expect(l.join('\n')).not.toMatch(/-R\$ 574/);
  });

  it('sem pedido de outro dia, a linha não sai; o perfil gravado pela loja antes do campo novo ganha o campo logo depois do "por forma"', () => {
    const semOutroDia = linhas(servico.renderCupomPerfil(perfilEfetivo('fechamento', null), { ...dados, recebidosOutroDia: null }));
    expect(semOutroDia.join('\n')).not.toContain('dias anteriores');
    const gravado = { campos: [{ key: 'totalPorForma', visivel: true }, { key: 'diferenca', visivel: true }] };
    const perfil = perfilEfetivo('fechamento', gravado as any);
    const chaves = perfil.campos.map((c) => c.key);
    expect(chaves.indexOf('recebidosOutroDia')).toBe(chaves.indexOf('totalPorForma') + 1);
    expect(linhas(servico.renderCupomPerfil(perfil, dados))).toContain('105 recebidos - R$ 4.765,49');
  });

  it('o servidor de antes (só as linhas prontas de "totalPorForma") continua saindo como era', () => {
    const antigo = { totalPorForma: ['Dinheiro: R$ 500,00', 'Pix: R$ 300,00'], esperado: 800, informado: 790, diferenca: -10 };
    const l = linhas(servico.renderCupomPerfil(perfilEfetivo('fechamento', null), antigo));
    expect(l).toEqual(expect.arrayContaining(['Dinheiro: R$ 500,00', 'Pix: R$ 300,00', 'Esperado: R$ 800,00', 'Informado: R$ 790,00', 'Diferenca: -R$ 10,00']));
    expect(l.join('\n')).not.toContain('Nao conferido');
  });
});
