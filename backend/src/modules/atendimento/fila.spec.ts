import { canalDoCaso, canalValido, compararNaFila, posicoes, situacaoDo } from './fila';

// AS REGRAS DA FILA (central de atendimento, Onda 1 — protótipo aprovado pelo dono em 02/11/2026), sem banco.

describe('canal do caso', () => {
  it('o gravado vale; fora da lista não é canal', () => {
    expect(canalValido('ifood')).toBe('ifood');
    expect(canalValido('99food')).toBe('99food');
    expect(canalValido('telegram')).toBeNull();
    expect(canalDoCaso({ canal: 'cardapio', telefone: '21987654321' })).toBe('cardapio');
  });

  it('chamado antigo (sem canal): o do pedido ligado; sem pedido, quem tem telefone veio do WhatsApp', () => {
    expect(canalDoCaso({ canal: null, pedidoCanal: 'ifood' })).toBe('ifood');
    expect(canalDoCaso({ canal: null, pedidoCanal: '99food' })).toBe('99food');
    expect(canalDoCaso({ canal: null, pedidoCanal: 'cardapio', telefone: '21987654321' })).toBe('cardapio');
    expect(canalDoCaso({ canal: null, pedidoCanal: null, telefone: '21987654321' })).toBe('whatsapp');
    expect(canalDoCaso({ canal: null, pedidoCanal: null, telefone: null })).toBeNull();
  });

  it('o Cardápio Web é canal (o caso do cancelamento em andamento — `canceling`, auditoria de Integrações R3): com o telefone não vira WhatsApp', () => {
    expect(canalValido('cardapio_web')).toBe('cardapio_web');
    expect(canalDoCaso({ canal: 'cardapio_web', telefone: '11999990000' })).toBe('cardapio_web');
    // Chamado antigo (sem canal) ligado a pedido do Cardápio Web: o do pedido, como os outros canais (na produção, 0 casos
    // ligados a pedido do Cardápio Web em 01/12/2026 — nada muda para caso que já existe).
    expect(canalDoCaso({ canal: null, pedidoCanal: 'cardapio_web', telefone: '11999990000' })).toBe('cardapio_web');
  });
});

describe('situação do caso', () => {
  it('resolvido > aguardando o cliente > com alguém > na fila', () => {
    expect(situacaoDo({ status: 'resolvido', responsavelId: 'x', aguardandoDesde: new Date() })).toBe('resolvido');
    expect(situacaoDo({ status: 'aberto', responsavelId: 'x', aguardandoDesde: new Date() })).toBe('aguardando');
    expect(situacaoDo({ status: 'aberto', responsavelId: 'x', aguardandoDesde: null })).toBe('com_alguem');
    expect(situacaoDo({ status: 'aberto', responsavelId: null, aguardandoDesde: null })).toBe('fila');
  });
});

describe('ordem da fila', () => {
  const agora = Date.now();
  const em = (seg: number) => new Date(agora + seg * 1000);
  const caso = (id: string, extra: Record<string, unknown>) => ({ id, prioridade: 'normal', criadoEm: em(-600), ...extra });

  it('triagem (mig 534): o nível de agora primeiro (o menor é o mais urgente), depois quem espera há mais tempo, depois o id', () => {
    const n = (nivel: number) => ({ triagem: { nivel } });
    const lista = [
      caso('pouco-novo', { ...n(4), criadoEm: em(-60) }),
      caso('muito', { ...n(2), criadoEm: em(-30) }),
      caso('imediato', n(1)),
      caso('pouco-velho', { ...n(4), criadoEm: em(-900) }),
      caso('urgente', n(3)),
      caso('b-empate', { ...n(5), criadoEm: em(-100) }),
      caso('a-empate', { ...n(5), criadoEm: em(-100) }),
      caso('sem-triagem', { criadoEm: em(-5000) }), // sem o nível = Não urgente (o padrão mais baixo)
    ];
    expect([...lista].sort(compararNaFila).map((c) => c.id)).toEqual([
      'imediato',
      'muito',
      'urgente',
      'pouco-velho',
      'pouco-novo',
      'sem-triagem',
      'a-empate',
      'b-empate',
    ]);
  });

  it('a posição conta só quem espera uma pessoa (sem responsável, sem aguardar o cliente, sem prazo)', () => {
    const ordenados = [
      { id: 'disputa', prazoEm: em(300), responsavelId: null, aguardandoDesde: null, status: 'aberto' },
      { id: 'a', prazoEm: null, responsavelId: null, aguardandoDesde: null, status: 'aberto' },
      { id: 'comigo', prazoEm: null, responsavelId: 'ana', aguardandoDesde: null, status: 'aberto' },
      { id: 'esperando', prazoEm: null, responsavelId: 'bruno', aguardandoDesde: em(-60), status: 'aberto' },
      { id: 'b', prazoEm: null, responsavelId: null, aguardandoDesde: null, status: 'aberto' },
    ];
    expect(posicoes(ordenados).map((c) => [c.id, c.posicao])).toEqual([
      ['disputa', null],
      ['a', 1],
      ['comigo', null],
      ['esperando', null],
      ['b', 2],
    ]);
  });
});
