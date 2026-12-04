import { bandeirasDoTipo, formasComBandeirasDoTipo, type LinhaDaForma } from './robo-bandeiras';

// O que o consultar_loja traz das bandeiras em cada tipo de pedido (protótipo `mockups/regem-bandeiras-pagamento.html`, aprovado
// pelo dono em 03/12/2026): as formas com bandeira que o atendente oferece ali, com as que a loja marcou.
const forma = (nome: string, tipo: string, bandeiras: unknown = [], extra: Partial<LinhaDaForma> = {}): LinhaDaForma => ({
  nome,
  tipo,
  ativo: true,
  tiposPedido: ['delivery', 'retirada', 'balcao'],
  bandeiras,
  ...extra,
});

describe('bandeiras para o atendente (consultar_loja)', () => {
  const credito = forma('Crédito', 'credito', ['Visa', 'Elo']);
  const debito = forma('Débito', 'debito');
  const refeicao = forma('Vale refeição', 'vr', ['Alelo']);
  const alimentacao = forma('Vale alimentação', 'vr', ['Ticket']);
  const pix = forma('Pix', 'pix');
  const dinheiro = forma('Dinheiro', 'dinheiro');

  it('cardápio pelos códigos de antes: "entrega" traz os cartões e "vr" traz os dois vales (refeição e alimentação)', () => {
    const f = formasComBandeirasDoTipo([dinheiro, pix, credito, debito, refeicao, alimentacao], ['entrega', 'vr', 'pix'], 'entrega');
    expect(f).toEqual([
      { forma: 'Crédito', grupo: 'cartao', aceitas: ['Visa', 'Elo'] },
      { forma: 'Débito', grupo: 'cartao', aceitas: [] },
      { forma: 'Vale refeição', grupo: 'vale', aceitas: ['Alelo'] },
      { forma: 'Vale alimentação', grupo: 'vale', aceitas: ['Ticket'] },
    ]);
  });

  it('códigos de antes sem o "vr" no cardápio: o vale não entra (o atendente não oferece)', () => {
    const f = formasComBandeirasDoTipo([credito, refeicao], ['entrega', 'pix'], 'entrega');
    expect(f.map((x) => x.forma)).toEqual(['Crédito']);
  });

  it('oferecido sem forma do cadastro: a linha do que o atendente oferece, sem lista', () => {
    expect(formasComBandeirasDoTipo([pix], ['entrega', 'vr'], 'retirada')).toEqual([
      { forma: 'Cartão na retirada', grupo: 'cartao', aceitas: [] },
      { forma: 'Vale-refeição', grupo: 'vale', aceitas: [] },
    ]);
    expect(formasComBandeirasDoTipo([], ['entrega'], 'entrega')).toEqual([{ forma: 'Cartão na entrega', grupo: 'cartao', aceitas: [] }]);
  });

  it('cardápio pelas formas marcadas para ele (os nomes do cadastro): só as de cartão e vale entre elas', () => {
    const f = formasComBandeirasDoTipo([credito, debito, refeicao, alimentacao, pix], ['Crédito', 'Vale alimentação', 'Pix'], 'entrega');
    expect(f.map((x) => x.forma)).toEqual(['Crédito', 'Vale alimentação']);
  });

  it('a forma chamada "Pix" não faz o cardápio dos códigos de antes virar o do cadastro', () => {
    const f = formasComBandeirasDoTipo([pix, credito], ['entrega', 'pix'], 'entrega');
    expect(f.map((x) => x.forma)).toEqual(['Crédito']);
  });

  it('só as ativas e as que aceitam o tipo do pedido (Delivery na entrega, Retirada na retirada)', () => {
    const soBalcao = forma('Crédito balcão', 'credito', ['Amex'], { tiposPedido: ['balcao', 'retirada'] });
    const inativa = forma('Débito velho', 'debito', ['Visa'], { ativo: false });
    const linhas = [soBalcao, inativa, refeicao];
    expect(formasComBandeirasDoTipo(linhas, ['entrega', 'vr'], 'entrega').map((x) => x.forma)).toEqual(['Cartão na entrega', 'Vale refeição']);
    expect(formasComBandeirasDoTipo(linhas, ['entrega', 'vr'], 'retirada').map((x) => x.forma)).toEqual(['Crédito balcão', 'Vale refeição']);
  });

  it('bandeiras gravadas fora do formato (texto, número, vazio) não entram na lista', () => {
    const torta = forma('Crédito', 'credito', ['Visa', '', 3, '  Elo ']);
    expect(formasComBandeirasDoTipo([torta], ['entrega'], 'entrega')[0].aceitas).toEqual(['Visa', 'Elo']);
    const texto = forma('Crédito', 'credito', 'Visa');
    expect(formasComBandeirasDoTipo([texto], ['entrega'], 'entrega')[0].aceitas).toEqual([]);
  });

  describe('o que entra em atende.entrega / atende.retirada', () => {
    it('sem a leitura do cadastro: nada (o atendente responde como antes)', () => {
      expect(bandeirasDoTipo(null, ['entrega'], 'entrega', 'Visa')).toEqual({});
    });

    it('a lista por forma, com "não informado" na forma sem bandeira; sem pergunta, sem o campo bandeira', () => {
      expect(bandeirasDoTipo([credito, debito], ['entrega'], 'entrega', '')).toEqual({
        bandeiras: [
          { forma: 'Crédito', aceitas: ['Visa', 'Elo'] },
          { forma: 'Débito', aceitas: 'não informado' },
        ],
      });
    });

    it('com a bandeira perguntada: a resposta conferida junto da lista', () => {
      const r = bandeirasDoTipo([credito, refeicao, alimentacao], ['entrega', 'vr'], 'entrega', 'Sodexo');
      expect(r.bandeira).toEqual({
        perguntada: 'Sodexo',
        resultado: 'naoPassa',
        formas: [
          { forma: 'Vale refeição', resultado: 'naoPassa', aceitas: ['Alelo'] },
          { forma: 'Vale alimentação', resultado: 'naoPassa', aceitas: ['Ticket'] },
        ],
      });
      expect(bandeirasDoTipo([credito, refeicao, alimentacao], ['entrega', 'vr'], 'entrega', 'ticket')!.bandeira!.resultado).toBe('passa');
    });

    it('sem forma com bandeira oferecida: sem a lista; a bandeira perguntada não passa', () => {
      const r = bandeirasDoTipo([pix, dinheiro], ['pix', 'dinheiro'], 'entrega', 'Alelo');
      expect(r.bandeiras).toBeUndefined();
      expect(r.bandeira).toEqual({ perguntada: 'Alelo', resultado: 'naoPassa', formas: [] });
    });

    it('pergunta que não é bandeira ("vale"): só a lista', () => {
      const r = bandeirasDoTipo([refeicao], ['vr'], 'entrega', 'vale');
      expect(r).toEqual({ bandeiras: [{ forma: 'Vale refeição', aceitas: ['Alelo'] }] });
    });
  });
});
