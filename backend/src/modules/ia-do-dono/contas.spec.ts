import {
  canalDoPedido, diaPorExtenso, emNumero, emReais, FORA, MOTIVOS, NAO, RECUSA_PARA_A_IA, situacaoDaConsulta, somarCentavos, TITULO_DA_RECUSA, tituloDasContas, tituloDasVendas,
  tituloDoEstoque, tituloDosPedidos,
} from './consulta.contas';
import { ateDepoisDeRenovar, ASSUNTOS, AJUSTE_PADRAO, deQuem, diasAte, fimDaLigacao, naOrdem, NUNCA, PODE, porOrdem, situacaoDaLigacao, veOnde } from './ligacao.contas';

// As contas do desenho (`mockups/regem-ia-do-dono.html`), com os casos dele: "hoje" é terça, 17/08/2027. As mesmas entradas dão as mesmas
// situações, os mesmos vencimentos, o mesmo total e o mesmo "ficou de fora".

const HOJE = '2027-08-17';
const VALE = AJUSTE_PADRAO.valeDias;

describe('a ligação', () => {
  const casos = [
    { id: 'l1', desde: '2027-07-02', parou: false },
    { id: 'l2', desde: '2027-05-26', parou: false },
    { id: 'l3', desde: '2027-08-03', parou: true },
    { id: 'l4', desde: '2027-02-10', parou: false },
  ].map((l) => ({ ...l, ate: fimDaLigacao(l.desde, VALE) }));

  it('os vencimentos e as situações do desenho', () => {
    expect(casos.map((l) => [l.id, situacaoDaLigacao(l, HOJE), l.ate])).toEqual([
      ['l1', 'ligada', '2027-09-30'],
      ['l2', 'vencendo', '2027-08-24'],
      ['l3', 'parada', '2027-11-01'],
      ['l4', 'vencida', '2027-05-11'],
    ]);
    expect(porOrdem(casos.map((l) => ({ ...l, situacao: situacaoDaLigacao(l, HOJE) }))).map((l) => l.id)).toEqual(['l3', 'l2', 'l1', 'l4']);
    // As do mesmo dia ficam na ordem em que vieram (a da hora), e nunca na do id, que é sorteado.
    const noDia = ['m', 'a', 'z'].map((id) => ({ id, desde: HOJE, situacao: 'ligada' as const }));
    expect(porOrdem(noDia).map((l) => l.id)).toEqual(['m', 'a', 'z']);
  });

  it('vence logo com 7 dias, vale no último dia e vence no seguinte', () => {
    const em = (n: number) => situacaoDaLigacao({ parou: false, ate: fimDaLigacao(HOJE, n) }, HOJE);
    expect([8, 7, 1, 0, -1].map(em)).toEqual(['ligada', 'vencendo', 'vencendo', 'vencendo', 'vencida']);
    expect(diasAte('2027-08-24', HOJE)).toBe(7);
    expect(diasAte('2028-03-01', '2028-02-28')).toBe(2);
  });

  it('sem acesso vence qualquer outra situação', () => {
    expect(situacaoDaLigacao({ parou: true, ate: '2027-01-01', temAcesso: false }, HOJE)).toBe('sem_acesso');
  });

  it('renovar soma ao fim de antes, e a vencida conta de hoje', () => {
    expect(ateDepoisDeRenovar('2027-08-24', VALE, HOJE)).toBe('2027-11-22');
    expect(ateDepoisDeRenovar('2027-05-11', VALE, HOJE)).toBe('2027-11-15');
    expect(ateDepoisDeRenovar(HOJE, VALE, HOJE)).toBe('2027-11-15');
  });

  it('de quem é e o que ela vê', () => {
    expect([deQuem('claude', null), deQuem('claude', 'Marina Teste'), deQuem('chatgpt', 'Marina Teste')]).toEqual(['Seu Claude', 'Claude de Marina', 'ChatGPT de Marina']);
    expect([veOnde('Loja Norte', ['Loja Centro', 'Loja Norte']), veOnde(null, ['Loja Centro', 'Loja Norte']), veOnde(null, ['Loja Centro']), veOnde(null, ['A', 'B', 'C'])]).toEqual([
      'Só a Loja Norte', 'As duas lojas', 'A Loja Centro', 'As 3 lojas',
    ]);
    expect(naOrdem(['contas', 'vendas', 'vendas', 'x'])).toEqual(['vendas', 'contas']);
    expect(Object.keys(PODE)).toEqual([...ASSUNTOS]);
    expect(NUNCA).toHaveLength(6);
  });
});

describe('a consulta', () => {
  it('a situação de cada caso do desenho', () => {
    const fora = [FORA.ifood, FORA.food99];
    expect([
      situacaoDaConsulta({ desfecho: 'parte', fora }),
      situacaoDaConsulta({ desfecho: 'ok', fora: [] }),
      situacaoDaConsulta({ desfecho: 'nao', fora: [] }),
      situacaoDaConsulta({ desfecho: 'parada', fora: [] }),
      situacaoDaConsulta({ desfecho: 'ok', fora: [FORA.quem] }),
      situacaoDaConsulta({ desfecho: 'lendo', fora: [] }),
    ]).toEqual(['parte', 'ok', 'nao', 'parada', 'parte', 'falhou']);
  });

  it('o total dos seus canais, nos dois dias do desenho', () => {
    expect(emReais(somarCentavos([139000, 126450, 314050, 68800]))).toBe('R$\u00a06.483,00');
    expect(emReais(somarCentavos([121500, 98300, 287600, 51200]))).toBe('R$\u00a05.586,00');
    expect([emReais(0), emReais(482000), emReais(-5), emReais(123456789)]).toEqual(['R$\u00a00,00', 'R$\u00a04.820,00', '-R$\u00a00,05', 'R$\u00a01.234.567,89']);
    expect([emNumero(1.2), emNumero(38), emNumero(6.5), emNumero(0.1 + 0.2)]).toEqual(['1,2', '38', '6,5', '0,3']);
  });

  it('só os canais da lista são da loja; o desconhecido fica de fora', () => {
    expect(['cardapio', 'n8n', 'manual', 'totem', 'gogem', 'CARDAPIO'].map(canalDoPedido)).toEqual(['digital', 'digital', 'lancado', 'totem', 'totem', 'digital']);
    expect(['ifood', 'iFood', '99food', 'food99', 'keeta', 'anotaai', 'cardapio_web', 'rappi', '', null, 'novo', 'constructor'].map(canalDoPedido)).toEqual([
      'ifood', 'ifood', 'food99', 'food99', 'outros', 'outros', 'outros', 'outros', 'outros', 'outros', 'outros', 'outros',
    ]);
  });

  it('os títulos dizem o que o Regem buscou', () => {
    const o = { hoje: HOJE, loja: null };
    expect(tituloDasVendas({ ...o, de: '2027-08-16', ate: '2027-08-16', por: 'canal' })).toBe('Vendas de segunda, 16/08, por canal');
    expect(tituloDasVendas({ ...o, de: '2026-12-29', ate: '2027-01-02', por: 'dia', loja: 'Loja Norte' })).toBe('Vendas de 29/12/2026 a 02/01, por dia, na Loja Norte');
    expect(tituloDosPedidos({ ...o, de: '2027-08-12', ate: '2027-08-12', ver: 'mais_vendidos', loja: 'Loja Norte' })).toBe('O que mais saiu na quinta, 12/08, na Loja Norte');
    expect(tituloDosPedidos({ ...o, de: '2027-08-14', ate: '2027-08-14', ver: 'mais_vendidos' })).toBe('O que mais saiu no sábado, 14/08');
    expect(tituloDosPedidos({ ...o, de: '2027-08-10', ate: '2027-08-16', ver: 'mais_vendidos' })).toBe('O que mais saiu de 10/08 a 16/08');
    expect(tituloDosPedidos({ ...o, de: '2027-08-16', ate: '2027-08-16', ver: 'por_hora' })).toBe('Pedidos por hora de segunda, 16/08');
    expect(tituloDoEstoque({ ver: 'abaixo_do_minimo', item: null, quantos: 3, loja: 'Loja Norte' })).toBe('O que está abaixo do mínimo na Loja Norte');
    expect(tituloDoEstoque({ ver: 'saldo', item: 'Muçarela', quantos: 1, loja: 'Loja Norte' })).toBe('Saldo de Muçarela na Loja Norte');
    expect(tituloDoEstoque({ ver: 'saldo', item: null, quantos: 4, loja: null })).toBe('Saldo de 4 produtos');
    expect(tituloDasContas({ ver: 'proximos_7_dias', loja: null })).toBe('O que vence em 7 dias');
    expect(diaPorExtenso('2027-08-15', HOJE)).toBe('domingo, 15/08');
  });

  it('todo motivo tem a frase da tela, a da IA e o título, e nenhuma da IA tem endereço', () => {
    for (const m of MOTIVOS) {
      expect(NAO[m]).toHaveLength(2);
      expect(TITULO_DA_RECUSA[m].length).toBeGreaterThan(5);
      expect(RECUSA_PARA_A_IA[m]).not.toMatch(/https?:|www\.|\/api\//);
    }
  });
});
