// O PRODUTO QUE NÃO SAI NA NOTA: as funções que a emissão e a conferência fiscal dividem. As frases são as que o caixa lê na recusa.
import { codigosNaNota, problemaDoNcm, problemasDosCodigos, problemasDosItens, recusaPorNcm } from './regras-uf';

const motivos = (uf: string | null, csosn: string | null, cfop: string | null, crt = 1) =>
  problemasDosCodigos(uf, crt, { csosn, cfop }).map((p) => p.motivo);

describe('CSOSN e CFOP', () => {
  it('sem código no cadastro, a nota leva 102 e 5102', () => {
    expect(codigosNaNota({ csosn: null, cfop: null })).toEqual({ csosn: '102', cfop: '5102' });
    expect(codigosNaNota({ csosn: '', cfop: 'x' })).toEqual({ csosn: '102', cfop: '5102' });
    expect(codigosNaNota({ csosn: '500', cfop: '5.405' })).toEqual({ csosn: '500', cfop: '5405' });
    expect(motivos('RJ', null, null)).toEqual([]);
  });

  it.each([
    ['RJ', '102', '5102', []], ['RJ', '500', '5405', []], ['RJ', '900', '5102', ['csosn_nacional']], ['RJ', '400', '5102', ['csosn_uf']],
    ['RJ', '500', '5102', ['cfop_do_500']], ['RJ', '102', '5949', ['cfop_uf']], ['RJ', '900', '5949', ['csosn_nacional', 'cfop_uf']],
    // O estado sem lista conferida segue só as regras nacionais.
    ['SP', '400', '5949', []], ['SP', '900', '5102', ['csosn_nacional']], ['SP', '500', '5102', ['cfop_do_500']], [null, '103', '5102', []],
    ['rj', '400', '5102', ['csosn_uf']],
  ] as [string | null, string, string, string[]][])('%s com CSOSN %s e CFOP %s: %j', (uf, csosn, cfop, esperado) => {
    expect(motivos(uf, csosn, cfop)).toEqual(esperado);
  });

  it('fora do Simples quem manda é o CST: nada a dizer', () => expect(motivos('RJ', '900', '5949', 3)).toEqual([]));

  it('os códigos que valeriam no lugar passam na mesma conta', () => {
    for (const [uf, csosn, cfop] of [['RJ', '900', '5102'], ['RJ', '400', '5102'], ['RJ', '500', '5102'], ['RJ', '102', '5949'], ['SP', '900', '5102'], ['SP', '500', '5102']] as const) {
      const [p] = problemasDosCodigos(uf, 1, { csosn, cfop });
      expect(p.aceitos.length).toBeGreaterThan(0);
      for (const c of p.aceitos) expect(motivos(uf, p.campo === 'csosn' ? c : csosn, p.campo === 'cfop' ? c : cfop)).not.toContain(p.motivo);
    }
  });

  it('a recusa diz o produto e o que está errado', () => {
    expect(
      problemasDosItens('RJ', 1, [
        { descricao: 'Pastel', csosn: '102', cfop: '5102' }, { descricao: 'Café', csosn: '900', cfop: '5102' }, { descricao: 'Água', csosn: '400', cfop: '5949' },
        { descricao: 'Cerveja', csosn: '500', cfop: '5102' },
      ]),
    ).toEqual([
      'Café: CSOSN 900 não é aceito na NFC-e (rejeição 383)',
      'Água: CSOSN 400 fora da lista da UF (102, 300, 500)',
      'Água: CFOP 5949 fora da lista da UF (5101, 5102, 5103, 5104, 5115, 5405, 5656, 5667)',
      'Cerveja: com CSOSN 500 o CFOP tem de ser 5405 (rejeição 386) — está 5102',
    ]);
  });
});

describe('NCM', () => {
  it('são os 8 números, com ou sem pontos', () => {
    expect(['21069090', '2106.90.90', ' 22030000 '].map(problemaDoNcm)).toEqual([null, null, null]);
    expect([null, undefined, '', ' . '].map(problemaDoNcm)).toEqual(['sem_ncm', 'sem_ncm', 'sem_ncm', 'sem_ncm']);
    expect(['21', '2106', '210690', '210690900'].map(problemaDoNcm)).toEqual(Array(4).fill('ncm_incompleto'));
  });

  it('a recusa cita até três produtos, e o que está sem NCM vem antes do incompleto', () => {
    const item = (descricao: string, ncm: string | null) => ({ descricao, ncm });
    expect(recusaPorNcm([item('Pastel', '21069090')])).toBeNull();
    expect(recusaPorNcm([])).toBeNull();
    expect(recusaPorNcm([item('A', '21'), item('B', null), item('C', ''), item('D', null), item('E', null)])).toBe('Produto(s) sem NCM (obrigatório p/ NFC-e): B, C, D');
    expect(recusaPorNcm([item('Pastel', '21069090'), item('Suco', '2009')])).toBe('Produto(s) com o NCM incompleto (são 8 números): Suco');
  });
});
