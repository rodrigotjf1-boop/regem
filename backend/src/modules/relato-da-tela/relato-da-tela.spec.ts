import {
  RELATOS_POR_CHAMADA,
  bloqueadoDoRelato,
  diretivaDoRelato,
  juntarRelatos,
  lerRelatos,
  paginaDoRelato,
} from './relato-da-tela';

// O relato da política de segurança da tela (A33; mig 587): o que o navegador manda vira só a contagem — a diretiva, a
// origem do que saiu e a primeira parte do caminho. Nada do código de um link chega à tabela.
describe('relato da política de segurança da tela', () => {
  it('report-uri: lê a diretiva efetiva, a origem do que saiu e a primeira parte do caminho', () => {
    const corpo = {
      'csp-report': {
        'document-uri': 'https://app.dmsregem.com/c/AbC123segredo?mesa=4',
        'violated-directive': "script-src-elem 'self'",
        'effective-directive': 'script-src-elem',
        'blocked-uri': 'https://cdn.exemplo.com/um/caminho.js?token=xyz',
      },
    };
    expect(lerRelatos(corpo)).toEqual([{ diretiva: 'script-src-elem', bloqueado: 'https://cdn.exemplo.com', pagina: '/c' }]);
  });

  it('Reporting API: lê o lote, só os do tipo csp-violation, no máximo o teto por chamada', () => {
    const item = (u: string) => ({
      type: 'csp-violation',
      url: 'https://app.dmsregem.com/painel',
      body: { documentURL: 'https://app.dmsregem.com/r/xyz789', effectiveDirective: 'connect-src', blockedURL: u },
    });
    const lote = [
      item('wss://outro.exemplo.com:8443/socket'),
      { type: 'deprecation', body: { id: 'x' } },
      ...Array.from({ length: RELATOS_POR_CHAMADA + 5 }, () => item('https://a.exemplo.com/x')),
    ];
    const lidos = lerRelatos(lote);
    // O teto vale sobre o lote que chegou (o item de outro tipo conta na fatia e fica de fora).
    expect(lidos).toHaveLength(RELATOS_POR_CHAMADA - 1);
    expect(lidos[0]).toEqual({ diretiva: 'connect-src', bloqueado: 'wss://outro.exemplo.com:8443', pagina: '/r' });
  });

  it('a palavra do navegador fica como veio; data:, blob: só o esquema; o resto vira "outro"', () => {
    expect(bloqueadoDoRelato('inline')).toBe('inline');
    expect(bloqueadoDoRelato('eval')).toBe('eval');
    expect(bloqueadoDoRelato('data:image/png;base64,AAAA')).toBe('data');
    expect(bloqueadoDoRelato('blob:https://app.dmsregem.com/1-2-3')).toBe('blob');
    expect(bloqueadoDoRelato('')).toBe('vazio');
    expect(bloqueadoDoRelato(undefined)).toBe('vazio');
    expect(bloqueadoDoRelato('não é endereço nem palavra')).toBe('outro');
    expect(bloqueadoDoRelato('https://user:senha@host.exemplo.com/x')).toBe('https://host.exemplo.com');
  });

  it('a página: a raiz é "/", e o que não é uma parte simples vira "/outro"', () => {
    expect(paginaDoRelato('https://app.dmsregem.com/')).toBe('/');
    expect(paginaDoRelato('https://app.dmsregem.com/Painel/vendas')).toBe('/painel');
    expect(paginaDoRelato('https://app.dmsregem.com/k/Q7kP2xZ9aB3cD4eF5gH6iJ7kL8mN9oP0?x=1')).toBe('/k'); // a do escritório do contador
    expect(paginaDoRelato('https://app.dmsregem.com/%3Cscript%3E/x')).toBe('/outro');
    expect(paginaDoRelato('sem endereço')).toBe('/outro');
    expect(paginaDoRelato(42)).toBe('/outro');
  });

  it('a diretiva: a efetiva, senão a primeira palavra da violada; o que não parece diretiva fica de fora', () => {
    expect(diretivaDoRelato(undefined, "img-src 'self' data:")).toBe('img-src');
    expect(diretivaDoRelato('Style-Src-Attr', null)).toBe('style-src-attr');
    expect(diretivaDoRelato('drop table;', null)).toBeNull();
    expect(lerRelatos({ 'csp-report': { 'blocked-uri': 'inline' } })).toEqual([]);
  });

  it('corpo que não é relato não dá erro e não conta nada', () => {
    expect(lerRelatos(null)).toEqual([]);
    expect(lerRelatos('texto')).toEqual([]);
    expect(lerRelatos({ outra: 1 })).toEqual([]);
    expect(lerRelatos([1, 'x', null])).toEqual([]);
  });

  it('junta os iguais com a quantidade (uma chave por linha na gravação)', () => {
    const r = { diretiva: 'img-src', bloqueado: 'https://x.com', pagina: '/c' };
    expect(juntarRelatos([r, { ...r }, { ...r, pagina: '/painel' }])).toEqual([
      { ...r, quantos: 2 },
      { ...r, pagina: '/painel', quantos: 1 },
    ]);
  });
});
