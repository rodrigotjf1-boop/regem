import {
  OPCOES_DA_CONFERENCIA,
  OPCOES_DO_REPETIDO,
  ParaConferir,
  confirmaDepoisDeEntender,
  ehConfirmacaoDoResumo,
  normalizarResposta,
  partesDoItem,
  resumoDoPedido,
  textoParaConferir,
} from './robo-resumo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONFIRMAÇÃO DO RESUMO (mig 431 — o documento do dono de 16/11/2026): o que o CLIENTE manda e confirma o resumo para
// conferir — o 1º botão de cada conferência, o "1" do menu numerado e o sim claro, com a cortesia em volta. Nunca o
// "obrigado", o emoji, a resposta que muda o pedido ou o "não".
describe('a confirmação do resumo pelo cliente (mig 431)', () => {
  it('o 1º botão de cada conferência confirma; os outros botões não', () => {
    expect(ehConfirmacaoDoResumo(OPCOES_DA_CONFERENCIA[0])).toBe(true);
    expect(ehConfirmacaoDoResumo(OPCOES_DO_REPETIDO[0])).toBe(true);
    for (const outro of [...OPCOES_DA_CONFERENCIA.slice(1), ...OPCOES_DO_REPETIDO.slice(1)]) expect(ehConfirmacaoDoResumo(outro)).toBe(false);
  });

  it('o sim claro, o "1" e a cortesia em volta confirmam (sem acento, com pontuação ou emoji)', () => {
    for (const t of ['1', 'Sim', 'sim!', 'SIM', 's', 'Pode registrar 👍', 'pode sim', 'Sim, pode registrar por favor', 'isso mesmo', 'Está certo', 'tá tudo certo!', 'ok obrigado', 'Confirmo.', 'beleza', 'já pode registrar'])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, true]);
  });

  // A 5ª rodada da avaliação (03/12/2026 — F3): o cliente idoso mandou "Pode registrar meu filho" três vezes e o atendente repetiu
  // "Confere aí". O jeito de chamar quem atende é cortesia; confirmações seguidas valem juntas.
  it('F3: o jeito de chamar ("meu filho", "querida") e as confirmações seguidas ("pode registrar, tá tudo certo") confirmam', () => {
    for (const t of [
      'Pode registrar meu filho',
      'Pode registrar meu filho, tá tudo certo',
      'pode registrar querida',
      'sim senhor, pode mandar',
      'ok, tudo certo, pode registrar',
      'já falei, pode registrar!',
      '1) Pode registrar',
      '1 - Sim, quero os dois',
    ])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, true]);
    // A confirmação com algo que muda o pedido não confirma — vem outro resumo.
    for (const t of ['pode registrar meu filho, mas sem cebola', 'pode registrar sem a coca', 'meu filho', 'sim, mas é pra entregar', '1 sem cebola', '2) Pôr observação'])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, false]);
  });

  // A 13ª rodada da avaliação (03/12/2026 — F3 de novo): "Ah meu filho, tá certinho sim. Pode registrar." não registrou — o "ah" ficava
  // fora da cortesia e "tá certinho" fora das confirmações; o atendente repetiu "Confere aí". O limite de palavras conta sem a cortesia.
  it('F3 (13ª rodada): a interjeição do começo, "tá certinho", "tá bom" e a cortesia comprida confirmam', () => {
    for (const t of [
      'Ah meu filho, tá certinho sim. Pode registrar.',
      'ah, tá bom, pode registrar',
      'Opa, tá certinho!',
      'oi, pode registrar sim',
      'aham',
      'uhum, pode mandar',
      'tá tudo certinho meu filho, pode registrar por favor viu',
    ])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, true]);
    // O que muda o pedido continua não confirmando, com ou sem a interjeição; e a mensagem comprida demais também não.
    for (const t of [
      'ah, tá certinho, mas tira a cebola',
      'tá bom, mas é pra entregar',
      'ah não',
      'ah',
      'opa, quero mudar',
      'ah meu filho tá certinho sim pode registrar por favor viu obrigado meu querido amigo',
    ])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, false]);
  });

  // A rodada da .f108 (31/12/2026 — B22, ERR-2149): perguntou do aviso, entendeu, e "Entendi. Então tá, pode registrar." não registrou.
  it('B22: o "entendi" e o "tá" junto de quem pede para registrar confirmam; sozinhos, não', () => {
    for (const t of [
      'Entendi. Então tá, pode registrar.',
      'entendi, pode registrar',
      'Ah tá, entendi. Pode registrar então',
      'tudo bem, pode registrar',
      'Legal, pode confirmar',
      'pode registrar o pedido',
      'pode confirmar meu pedido',
      'pode registrar assim mesmo',
      'tranquilo, registra aí',
      'sem problemas, confirmo',
    ])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, true]);
    // Pode ser só a resposta à explicação; e o que muda o pedido, ou nega, continua fora.
    for (const t of [
      'entendi',
      'ah tá',
      'Então tá',
      'tudo bem',
      'ok, entendi',
      'legal',
      'o pedido',
      'entendi, mas não pode registrar',
      'não pode registrar',
      'entendi, pode registrar sem cebola',
      'tudo bem, pode registrar o endereço novo',
      'pode mandar o cardápio',
      'pode fazer duas batatas',
      'pode mandar os dois sem problemas',
    ])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, false]);
  });

  // A 2ª rodada da .f108 (31/12/2026 — B22): o cliente repetiu o que entendeu antes do sim, e teve de mandar só "sim" duas mensagens depois.
  it('B22: a explicação entendida e o "pode registrar" no fim da mesma fala confirmam; o que lembra mudança, negação ou pergunta, não', () => {
    for (const t of ['Pode registrar. Já falei, é só isso mesmo.', 'é só isso, pode registrar']) expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, true]);
    for (const t of ['é só isso', 'só isso mesmo']) expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, false]);
    for (const t of [
      'Ah, entendi. Então é só guardar o histórico e mandar oferta. Tudo bem, pode registrar.',
      'Entendi! Então vocês não vendem os dados. Pode registrar',
      'Entendido, é para ofertas. Pode confirmar meu pedido!',
      // A rodada das 19h37 do mesmo dia: o "1" do botão veio na linha de baixo, e só ele era lido como o fim da fala (ERR-2158).
      'Entendi. Então não vendem meus dados, só guardam os pedidos da loja. Tá bom, pode registrar.\n\n1',
      'Entendi… é só para oferta. Pode registrar. Obrigado!',
      // A rodada das 21h49: o "não" é às ofertas, e o pedido "pode ir".
      'Ah, entendi. Não quero receber oferta, mas o pedido pode ir. Pode registrar.',
      'Não quero receber mais promoções de vocês. Pode registrar.',
      'Entendi, não quero essas mensagens, mas meu pedido pode seguir. Pode confirmar',
      // A rodada das 22h35: o "não" é ao aviso, na mesma frase do sim.
      'ok, entendi. não vou mandar privacidade, pode registrar',
      'não ligo para os dados, pode registrar',
      'Não quero que guardem meu histórico. Pode registrar.',
      'Já li a política de privacidade, tudo bem, pode registrar',
    ])
      expect([t, ehConfirmacaoDoResumo(t), confirmaDepoisDeEntender(t)]).toEqual([t, false, true]);
    for (const t of [
      'Entendi. Tira a cebola. Pode registrar.',
      'Entendi. Então põe 2. Pode registrar.',
      'Entendi. E uma coca também. Pode registrar.',
      'Entendi. Pago no pix. Pode registrar.',
      'Entendi. É pra entregar na Rua B. Pode registrar.',
      'Entendi. Não pode registrar.',
      'Entendi. Pode registrar sem a coca.',
      'Entendi. Pode registrar?',
      'Entendi. Tira a cebola. Pode registrar.\n\n1',
      'Entendi. Então não vendem meus dados.\n\n1',
      'Entendi. Então não vendem meus dados. Pode registrar.\n\n2',
      'Entendi. Obrigado.',
      'Entendi. Não quero receber oferta, mas o pedido pode ir sem cebola. Pode registrar.',
      'Entendi. Não quero a coca, mas o pedido pode ir. Pode registrar.',
      'Não quero receber oferta, mas quero mais uma coca. Pode registrar.',
      'Não quero receber. Pode registrar.',
      'Não quero a promoção do trio. Pode registrar.',
      'Entendi. Não quero receber oferta, mas o pedido pode ir.',
      'Vocês guardam tudo. Pode registrar.',
      'Meus dados estão errados, pode registrar',
      'Entendi, meu endereço mudou nos dados, pode registrar',
      'Não ligo para a privacidade, tira a cebola, pode registrar',
      'Entendi, batata frita, pode registrar',
      'Entendi. Está errado. Pode registrar.',
      'não vou mandar privacidade',
      'não vou mandar privacidade, não pode registrar',
      'Entendi. Pode mandar o cardápio.',
      'Pode registrar',
      '',
      null,
    ])
      expect([t, confirmaDepoisDeEntender(t)]).toEqual([t, false]);
  });

  it('obrigado, emoji, figurinha (texto vazio), "não", a resposta que muda o pedido e o texto longo não confirmam', () => {
    for (const t of ['obrigado', 'valeu', '👍', '😊🙏', '', '   ', null, undefined, 'não', 'nao, quero mudar', 'sim, mas tira a cebola', 'pode tirar a cebola', '2', '3', 'Quero mudar algo', 'pode ser', 'manda o cardápio', 'sim sim sim sim sim sim sim sim sim'])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, false]);
  });

  it('a opção 1 copiada inteira do menu numerado confirma; as outras opções copiadas, não (B2 da avaliação, 02/12)', () => {
    for (const t of ['1) Pode registrar', '1 - Pode registrar', '1. pode registrar 👍', '1) Sim, quero os dois', '1 sim'])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, true]);
    for (const t of ['2) Pôr observação', '3) Quero mudar algo', '2) Não, foi repetido', '1 sem cebola', '1 x-bacon', '2 pode registrar', '1) Pode registrar, mas tira a cebola'])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, false]);
  });

  // A 16ª rodada da avaliação (04/12/2026 — F3): "Pode registrar, meu filho. Opção 1" três vezes e o pedido não saiu — o "opção" ficava
  // fora das confirmações. A opção 1 dita com a palavra confirma; outra opção, ou a 1 com mudança, não.
  it('F3 (16ª rodada): "Opção 1", "a primeira" e "número 1" confirmam; a opção 2 e a 1 com mudança não', () => {
    for (const t of ['Pode registrar, meu filho. Opção 1', 'opção 1', 'Opção um', 'a primeira opção', 'número 1', 'sim, a 1'])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, true]);
    // "pode ser" SOZINHO continua fora (é a resposta a qualquer pergunta, não o sim do resumo).
    for (const t of ['opção 2', 'Opção 3', 'a segunda', 'opção 1 mas sem cebola', 'número 2', 'opção', 'a', 'pode ser', 'Pode ser, meu filho'])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, false]);
  });

  // A 25ª rodada da avaliação (05/12/2026 — F3, ERR-1456): "Pode registrar meu filho, pode ser o número 1" duas vezes e o pedido não
  // saiu — o "pode ser" sobrava fora da lista. Junto de um sim ele não atrapalha; sozinho, ou junto de uma mudança, nada confirma.
  it('F3 (25ª rodada): o "pode ser" no meio de um sim confirma; sozinho, com a opção 2 ou com mudança, não', () => {
    for (const t of ['Pode registrar meu filho, pode ser o número 1', 'pode ser o número 1', 'pode ser a primeira', 'Pode ser, sim', 'pode ser o número um'])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, true]);
    for (const t of ['pode ser o número 2', 'pode ser sem cebola', 'pode ser a segunda', 'pode ser pode ser', 'pode registrar, pode ser sem a coca'])
      expect([t, ehConfirmacaoDoResumo(t)]).toEqual([t, false]);
  });

  it('normalizarResposta: sem acento, sem pontuação, minúsculas, um espaço', () => {
    expect(normalizarResposta('  Tá   CERTO!!! 👍 ')).toBe('ta certo');
    expect(normalizarResposta('Pôr observação')).toBe('por observacao');
  });
});

// O RESUMO DO PEDIDO DO ROBÔ (F4): do pedido GRAVADO, uma informação por linha, o que importa em negrito.
const PED: any = {
  displayId: '45',
  clienteNome: 'Ana Maria',
  status: 'novo',
  tipo: 'entrega',
  itens: [
    { descricao: 'X-Bacon (Bacon extra, Sim)', quantidade: 2, precoUnitario: 29.9, observacao: 'sem cebola' },
    { descricao: 'Coca-Cola lata', quantidade: 1, precoUnitario: 6 },
  ],
  valorBruto: '65.80',
  taxaEntrega: '5',
  desconto: '0',
  total: '70.80',
  enderecoRua: 'Rua A',
  enderecoNumero: '10',
  enderecoBairro: 'Centro',
  enderecoReferencia: 'portão azul',
  formaPagamento: 'entrega',
  trocoPara: '100',
};

describe('resumo do pedido registrado pelo robô', () => {
  it('as escolhas saem do texto do item, cada uma na sua linha', () => {
    expect(partesDoItem('X-Bacon · Grande (Bacon extra, Coca-Cola)')).toEqual({ nome: 'X-Bacon · Grande', escolhas: ['Bacon extra', 'Coca-Cola'] });
    expect(partesDoItem('Coca-Cola lata')).toEqual({ nome: 'Coca-Cola lata', escolhas: [] });
  });

  it('número, itens com escolhas e observação, totais, entrega, pagamento e troco — em blocos', () => {
    const r = resumoDoPedido(PED, { formaNome: 'Pagar na entrega (dinheiro ou maquininha)', tempoMin: 40 });
    expect(r.texto).toBe(
      [
        '✅ *Pedido nº 45 registrado!*',
        'Obrigado, Ana!',
        '',
        '🧾 *Itens*',
        '*2x X-Bacon* — R$ 59,80',
        '   + Bacon extra',
        '   + Sim',
        '   📝 _sem cebola_',
        '*1x Coca-Cola lata* — R$ 6,00',
        '',
        'Subtotal: R$ 65,80',
        'Taxa de entrega: R$ 5,00',
        '💰 *Total: R$ 70,80*',
        '',
        '🛵 *Entrega*',
        'Rua A, 10',
        'Centro',
        'Ref.: portão azul',
        '⏱️ Previsão de entrega: até 40 min',
        '',
        '💳 *Pagamento*',
        'Pagar na entrega (dinheiro ou maquininha)',
        'Troco para R$ 100,00 → *troco de R$ 29,20*',
        '',
        '📩 *Recebemos seu pedido!* Assim que a loja aceitar, ele entra em produção.',
      ].join('\n'),
    );
    expect(r).toMatchObject({ aceito: false, situacao: 'recebido — a loja vai aceitar em instantes' });
  });

  it('aceito pela loja: "aceito e já está em produção"; retirada sem endereço; frete grátis', () => {
    const r = resumoDoPedido({ ...PED, status: 'confirmado' });
    expect(r.aceito).toBe(true);
    expect(r.texto).toContain('👨‍🍳 *Seu pedido foi aceito e já está em produção!*');
    const ret = resumoDoPedido({ ...PED, tipo: 'retirada', taxaEntrega: '0', trocoPara: null, total: '65.80' }, { tempoMin: 20 });
    expect(ret.texto).toContain('🏪 *Retirada na loja*');
    expect(ret.texto).toContain('⏱️ Fica pronto em: até 20 min');
    expect(ret.texto).not.toContain('Rua A');
    expect(ret.texto).not.toContain('Troco');
    expect(resumoDoPedido({ ...PED, taxaEntrega: '0' }).texto).toContain('Entrega: *grátis* 🎉');
  });

  // O PEDIDO QUE SAIU DE GRAÇA (25/12/2026, ERR-1978): o prêmio da fidelidade cobriu tudo — no lugar da forma, "Nada a pagar".
  it('ERR-1978: o desconto cobriu o pedido inteiro — "Nada a pagar" no pagamento; o total zero sem desconto segue com a forma', () => {
    const deGraca = { ...PED, tipo: 'retirada', taxaEntrega: '0', trocoPara: null, desconto: '65.80', total: '0', formaPagamento: 'a_combinar' };
    const r = resumoDoPedido(deGraca, { formaNome: 'Pix' });
    expect(r.texto).toContain('💳 *Pagamento*\nNada a pagar neste pedido 🎉');
    expect(r.texto).toContain('💰 *Total: R$ 0,00*');
    expect(r.texto).not.toContain('a_combinar');
    expect(r.texto).not.toContain('Pix');
    expect(resumoDoPedido({ ...deGraca, desconto: '0' }, { formaNome: 'Dinheiro' }).texto).toContain('💳 *Pagamento*\nDinheiro');
  });

  // O NOME DO DESCONTO (pedido do dono, 25/12/2026): o do plano de fidelidade sai com o nome, separado do cupom e do cashback.
  it('o desconto do plano sai como "Desconto plano fidelidade", separado do resto; de graça, nem forma nem troco', () => {
    const doPlano = { origem: 'fidelidade', quemBanca: 'loja', rotulo: 'Fidelidade', valor: 60 };
    const dois = resumoDoPedido({ ...PED, desconto: '64.00', total: '6.80', descontos: [doPlano, { origem: 'cupom', quemBanca: 'loja', rotulo: 'Cupom X', valor: 4 }] });
    expect(dois.texto).toContain('\nDesconto plano fidelidade: −R$ 60,00\nDesconto: −R$ 4,00\n💰 *Total: R$ 6,80*');
    const deGraca = resumoDoPedido(
      { ...PED, tipo: 'retirada', taxaEntrega: '0', trocoPara: '100', desconto: '65.80', total: '0', formaPagamento: 'dinheiro', descontos: [{ ...doPlano, valor: 65.8 }] },
      { formaNome: 'Dinheiro' },
    );
    expect(deGraca.texto).toContain('\nDesconto plano fidelidade: −R$ 65,80\n💰 *Total: R$ 0,00*');
    expect(deGraca.texto).toContain('💳 *Pagamento*\nNada a pagar neste pedido 🎉');
    expect(deGraca.texto).not.toMatch(/Dinheiro|[Tt]roco/);
  });

  // UM AVISO SÓ NO ACEITE (regra do dono, 05/12/2026): o pedido do atendente aceito na hora é avisado por este resumo — o código
  // de entrega vem aqui (o Delivery não manda o "em produção" nem o código à parte). Não aceito, o código vai no aviso do aceite.
  it('aceito na hora, entrega: o código de entrega no fim do resumo (e o aviso que ele levou); não aceito ou retirada, sem código', () => {
    const r = resumoDoPedido({ ...PED, status: 'confirmado', codigoEntrega: '4821' });
    expect(r.texto.split('\n').slice(-2)).toEqual([
      '👨‍🍳 *Seu pedido foi aceito e já está em produção!*',
      '🔑 Código de entrega: *4821*. Informe ao entregador quando ele chegar.',
    ]);
    expect(r.aviso).toBe('confirmado');
    const novo = resumoDoPedido({ ...PED, status: 'novo', codigoEntrega: '4821' });
    expect(novo.texto).not.toContain('4821');
    expect(novo.aviso).toBeNull();
    expect(resumoDoPedido({ ...PED, tipo: 'retirada', status: 'confirmado', codigoEntrega: '4821' }).texto).not.toContain('Código de entrega');
    // A loja que desligou o código (mig 348): o pedido nasce sem ele.
    expect(resumoDoPedido({ ...PED, status: 'confirmado', codigoEntrega: null }).texto).not.toContain('Código de entrega');
    // O agendado aceito: o aviso é o "agendado", com o código.
    const agora = new Date('2026-12-03T08:57:00Z');
    const ag = resumoDoPedido(
      { ...PED, status: 'confirmado', codigoEntrega: '4821', retiradaTipo: 'agendado', agendamento: new Date('2026-12-04T13:45:00Z') },
      { tempoMin: 40, agora },
    );
    expect(ag.aviso).toBe('agendado');
    expect(ag.texto).toContain('🔑 Código de entrega: *4821*.');
  });

  it('F5: a observação GERAL do pedido sai num bloco próprio (a gravada; senão a do carrinho)', () => {
    const r = resumoDoPedido(PED, { observacao: 'interfone ruim, ligar ao chegar' });
    expect(r.texto).toContain('📝 *Observação do pedido*\ninterfone ruim, ligar ao chegar');
    expect(resumoDoPedido({ ...PED, observacao: 'não buzinar' }, { observacao: 'outra' }).texto).toContain('📝 *Observação do pedido*\nnão buzinar');
    expect(resumoDoPedido(PED).texto).not.toContain('Observação do pedido');
  });

  // ERR-1248 (a 8ª rodada da avaliação, 03/12/2026 — B11): o agendado aceito dizia "já está em produção", sem o horário.
  it('o pedido AGENDADO: o horário, "a cozinha começa" e nunca "em produção" antes da hora; o Pix por cair; já começou = o de sempre', () => {
    const agora = new Date('2026-12-03T08:57:00Z'); // quinta 05:57 em São Paulo
    const AG = { ...PED, tipo: 'retirada', taxaEntrega: '0', trocoPara: null, retiradaTipo: 'agendado', agendamento: new Date('2026-12-04T13:45:00Z') }; // sexta 10:45
    const aceito = resumoDoPedido({ ...AG, status: 'confirmado' }, { tempoMin: 20, agora });
    expect(aceito.texto).toContain('🕒 *Agendado para amanhã (sexta), 10:45*');
    expect(aceito.texto).toContain('📅 *Seu pedido está agendado para amanhã (sexta), 10:45!* A loja já aceitou, e a cozinha começa a preparar amanhã às 10:25.');
    expect(aceito.texto).not.toContain('em produção!');
    expect(aceito.texto).not.toContain('Fica pronto em');
    expect(aceito.situacao).toBe('aceito e AGENDADO para amanhã (sexta), 10:45 — ainda não está em produção: a cozinha começa amanhã às 10:25');
    expect(aceito.aceito).toBe(true);
    // Não aceito ainda; com o Pix por cair.
    expect(resumoDoPedido({ ...AG, status: 'novo' }, { tempoMin: 20, agora }).texto).toContain(
      '📩 *Recebemos seu pedido agendado para amanhã (sexta), 10:45!* Assim que a loja aceitar, ele fica garantido no horário.',
    );
    expect(resumoDoPedido({ ...AG, status: 'novo', statusPagamento: 'aguardando' }, { tempoMin: 20, agora }).texto).toContain(
      'Assim que o Pix cair, ele fica garantido no horário.',
    );
    // A cozinha já começou (10:25 passou): o texto de sempre.
    const depois = resumoDoPedido({ ...AG, status: 'confirmado' }, { tempoMin: 20, agora: new Date('2026-12-04T13:30:00Z') });
    expect(depois.texto).toContain('👨‍🍳 *Seu pedido foi aceito e já está em produção!*');
    // A encomenda e o pedido sem agendamento não mudam.
    expect(resumoDoPedido({ ...PED, status: 'confirmado', retiradaTipo: 'encomenda', agendamento: AG.agendamento }, { agora }).texto).toContain('já está em produção!');
  });
});

describe('F5: o resumo PARA CONFERIR (antes de registrar), com os botões', () => {
  const base: ParaConferir = {
    itens: [
      { quantidade: 1, descricao: 'TRIO X-BACON (Batata Frita - Media, Coca Cola - Lata)', observacao: 'sem cebola', totalCent: 3600 },
      { quantidade: 2, descricao: 'Coca lata', observacao: null, totalCent: 1200 },
    ],
    subtotal: 48,
    tipo: 'entrega',
    endereco: { rua: 'Av N. Sra. da Penha', numero: '400', bairro: 'Penha', referencia: 'Pro mult market' },
    taxa: 5,
    total: 53,
    formaNome: 'Dinheiro (pago na entrega)',
    trocoPara: 100,
    semTroco: false,
    observacao: 'interfone ruim, ligar ao chegar',
  };
  it('itens com as escolhas e a observação, totais, entrega, pagamento, troco e a observação do pedido — em blocos', () => {
    expect(textoParaConferir(base)).toBe(
      [
        '🧾 *Confere o seu pedido:*',
        '',
        '*1x TRIO X-BACON* — R$ 36,00',
        '   + Batata Frita - Media',
        '   + Coca Cola - Lata',
        '   📝 _sem cebola_',
        '*2x Coca lata* — R$ 12,00',
        '',
        'Subtotal: R$ 48,00',
        'Taxa de entrega: R$ 5,00',
        '💰 *Total: R$ 53,00*',
        '',
        '🛵 *Entrega*',
        'Av N. Sra. da Penha, 400',
        'Penha',
        'Ref.: Pro mult market',
        '',
        '💳 *Pagamento*',
        'Dinheiro (pago na entrega)',
        'Troco para R$ 100,00 → *troco de R$ 47,00*',
        '',
        '📝 *Observação do pedido*',
        'interfone ruim, ligar ao chegar',
        '',
        'Está tudo certo? 👇',
      ].join('\n'),
    );
    expect(OPCOES_DA_CONFERENCIA).toEqual(['Pode registrar', 'Pôr observação', 'Quero mudar algo']);
    expect(OPCOES_DA_CONFERENCIA.every((o) => o.length <= 20)).toBe(true); // cabem nos botões
  });
  it('retirada; sem troco; entrega grátis; sem observação', () => {
    const ret = textoParaConferir({ ...base, tipo: 'retirada', endereco: null, taxa: 0, trocoPara: null, semTroco: true, observacao: null });
    expect(ret).toContain('🏪 *Retirada na loja*');
    expect(ret).toContain('Sem troco');
    expect(ret).not.toContain('Taxa de entrega');
    expect(ret).not.toContain('Observação do pedido');
    expect(textoParaConferir({ ...base, taxa: 0 })).toContain('Entrega: *grátis* 🎉');
  });
  it('D4c: o pedido agendado mostra "🕒 Agendado para" logo depois da entrega; sem agendamento, nada', () => {
    const t = textoParaConferir({ ...base, agendadoPara: 'amanhã, 19:30' });
    expect(t).toContain('🕒 *Agendado para amanhã, 19:30*');
    expect(t.indexOf('🕒')).toBeGreaterThan(t.indexOf('🛵 *Entrega*'));
    expect(t.indexOf('🕒')).toBeLessThan(t.indexOf('💳 *Pagamento*'));
    expect(textoParaConferir(base)).not.toContain('Agendado');
  });
});
