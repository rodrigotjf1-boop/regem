import {
  type OperacaoDoRobo,
  type PedidoFeito,
  entregadorLevaAMaquininha,
  OPCOES_DE_AJUDA,
  TEXTO_DA_PEDIDA,
  contaDaMudanca,
  deltaDaMudanca,
  enderecoCurto,
  lerMudanca,
  lerMudancaQueEspera,
  linhasDaMudanca,
  motivoDoEnderecoDepoisQueSaiu,
  motivoParaNaoMudar,
  OPCOES_DA_CONFERENCIA_PELO_PIX,
  opcoesDaConferencia,
  opcoesDoTroco,
  ordemDoPedido,
  podePorPeloPix,
  textoDaConferencia,
  textoDaConferenciaPeloPix,
  vaiPeloPix,
  textoDaDecisao,
  textoDaPerguntaDoTroco,
  textoDaRecusaDaGravacao,
  textoDoFeito,
  textoDoFeitoDoTipo,
  tipoNovoDaOperacao,
  trocaOTipo,
  diferencaDaMudanca,
  textoDaObservacaoAnotada,
  visaoDoPedidoFeito,
  ACOES_DA_MUDANCA,
  parteEmDinheiro,
  textoDaConferenciaDaForma,
  textoDaPerguntaDoTrocoDaForma,
  textoDaRecusaDaForma,
  textoDoFeitoDaForma,
  textoDoRecadoDaForma,
  textoDoPixNaTroca,
  motivoDoPixAgora,
  ACOES_COM_ABERTURA,
  MAX_LETRAS_DA_ABERTURA,
  aberturaDaConferencia,
  comAbertura,
  comAPerguntaDaForma,
  perguntaAFormaDepois,
} from './robo-mudanca';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As regras puras da MUDANÇA DO PEDIDO JÁ FEITO PELO ROBÔ (PR 3): quando muda, a conta (a MESMA da gravação — V74) e o
// que o cliente lê nos textos e botões.

const pedido = (o: Partial<PedidoFeito> = {}): PedidoFeito => ({
  id: 'p1',
  numero: '57',
  status: 'confirmado',
  tipo: 'entrega',
  total: 45,
  trocoPara: 50,
  trocoPossivel: true,
  pagoAntes: false,
  pagoNoPix: false,
  cobraNoPix: false,
  pixDoAdicionalAberto: false,
  comNota: false,
  agendado: false,
  lojaSemVersaoDoTipo: false,
  endereco: { rua: 'Rua das Flores', numero: '120', bairro: 'Centro', referencia: null },
  taxaEntrega: 6,
  mudancaPendente: false,
  desligado: false,
  mudaForma: true,
  quitado: false,
  outroEmAndamento: false,
  lojaSemVersao: false,
  itens: [
    { linha: 1, comandaItemId: 'ci1', produtoId: 'xb', variacaoId: null, opcaoIds: [], descricao: 'X-Bacon', quantidade: 1, precoUnitario: 32, observacao: null, pronto: false },
    { linha: 2, comandaItemId: 'ci2', produtoId: 'co', variacaoId: null, opcaoIds: [], descricao: 'Coca lata', quantidade: 2, precoUnitario: 6.5, observacao: null, pronto: true },
  ],
  ...o,
});
const entra = (o: any = {}) => ({ produtoId: 'bt', variacaoId: null, complementos: [], quantidade: 1, observacao: null, descricao: 'Batata', precoUnitario: 14, ...o });
const por: OperacaoDoRobo = { tipo: 'por', entra: entra() };
const tirarCoca: OperacaoDoRobo = { tipo: 'tirar', sai: { comandaItemId: 'ci2', descricao: 'Coca lata', quantidade: 2, precoUnitario: 6.5 } };
const trocarXBacon: OperacaoDoRobo = {
  tipo: 'trocar',
  sai: { comandaItemId: 'ci1', descricao: 'X-Bacon', quantidade: 1, precoUnitario: 32 },
  entra: entra({ produtoId: 'xb', descricao: 'X-Bacon', precoUnitario: 32, observacao: 'sem cebola' }),
};
/** A mudança de endereço (PR 3b): do Centro (R$ 6) para o Jardim América (R$ 8), com o complemento. */
const paraOJardim: OperacaoDoRobo = {
  tipo: 'endereco',
  de: { rua: 'Rua das Flores', numero: '120', bairro: 'Centro', referencia: null },
  para: { rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América', referencia: 'casa azul, portão de ferro', bairroId: 'b2', lat: null, lng: null },
  taxaAntes: 6,
  taxaNova: 8,
};
/** O pedido como a gravação lê (a linha do `pedido_externo`): dinheiro na entrega, troco para R$ 50. */
const linha = (o: any = {}) => ({
  total: '45.00',
  taxaEntrega: '6.00',
  trocoPara: '50.00',
  valorPagoCliente: '45.00',
  pagamentos: [{ rotulo: 'Dinheiro', valor: 45, prepago: false, troco: 50 }],
  ...o,
});

describe('quando o robô muda o pedido', () => {
  it('a conta da operação: pôr soma, tirar subtrai, trocar faz a diferença', () => {
    expect(deltaDaMudanca(por)).toBe(14);
    expect(deltaDaMudanca(tirarCoca)).toBe(-13);
    expect(deltaDaMudanca(trocarXBacon)).toBe(0);
    expect(deltaDaMudanca({ tipo: 'trocar', sai: tirarCoca.sai, entra: entra({ quantidade: 1, precoUnitario: 6.5 }) })).toBe(-6.5);
  });

  it('pedido aceito, ainda na loja, nada pendente: muda', () => {
    expect(motivoParaNaoMudar(pedido())).toBeNull();
    expect(motivoParaNaoMudar(pedido({ status: 'pronto' }), por)).toBeNull();
  });

  it('a situação do pedido segue a mesma lista da alteração da equipe (STATUS_ALTERAVEL)', () => {
    const m = (status: string) => motivoParaNaoMudar(pedido({ status }));
    expect(m('novo')).toMatchObject({ motivo: 'chegando', chamaEquipe: false });
    expect(m('despachado')).toMatchObject({ motivo: 'saiu', chamaEquipe: true, mensagem: 'O pedido nº 57 já saiu para a entrega: não dá para mudar por aqui.' });
    expect(m('concluido')).toMatchObject({ motivo: 'entregue', chamaEquipe: true });
    expect(m('cancelado')).toMatchObject({ motivo: 'cancelado', chamaEquipe: false });
    expect(m('qualquer_outra')).toMatchObject({ motivo: 'situacao', chamaEquipe: true });
  });

  it('ERR-1921: o "novo" que está na loja, com a loja sem sinal, é com a equipe — nos itens, no endereço, na forma e no Pix', () => {
    const naLoja = (o: Partial<PedidoFeito> = {}) => pedido({ status: 'novo', lojaSemSinal: true, cobraNoPix: true, ...o });
    const comAEquipe = {
      motivo: 'loja_sem_sinal',
      chamaEquipe: true,
      mensagem: 'O pedido nº 57 já está com a loja, mas o sistema dela está sem conexão agora: a mudança não chega lá por aqui. Precisa de alguém da equipe.',
    };
    expect(motivoParaNaoMudar(naLoja())).toEqual(comAEquipe);
    expect(motivoParaNaoMudar(naLoja(), por)).toEqual(comAEquipe);
    expect(motivoParaNaoMudar(naLoja(), paraOJardim)).toEqual(comAEquipe);
    expect(motivoParaNaoMudar(naLoja(), null, 'forma')).toEqual(comAEquipe);
    expect(motivoDoPixAgora(naLoja())).toEqual(comAEquipe);
    // Quem tem hora para resolver continua sem a equipe: o aceite que está subindo (ERR-1909) e o Pix que ainda não caiu.
    expect(motivoParaNaoMudar(naLoja({ aceitoNaLoja: true }))).toMatchObject({ motivo: 'registrando', chamaEquipe: false });
    expect(motivoParaNaoMudar(naLoja({ pixAguardando: true }))).toMatchObject({ motivo: 'pix_esperando', chamaEquipe: false });
  });

  it('desligado na loja e dois pedidos em andamento: a equipe; uma mudança com a loja: esperar (C15: sem limite por pedido)', () => {
    expect(motivoParaNaoMudar(pedido({ desligado: true }))).toMatchObject({ motivo: 'desligado', chamaEquipe: true });
    expect(motivoParaNaoMudar(pedido({ outroEmAndamento: true }))).toMatchObject({ motivo: 'dois_pedidos', chamaEquipe: true });
    expect(motivoParaNaoMudar(pedido({ mudancaPendente: true }))).toMatchObject({ motivo: 'uma_por_vez', chamaEquipe: false });
    // C15 (01/12/2026): a segunda, a terceira… mudança passam — quem já mudou não é motivo (o pedido não traz mais a marca).
    expect(motivoParaNaoMudar(pedido())).toBeNull();
    expect(motivoParaNaoMudar(pedido({ mudancaPendente: true }), paraOJardim)).toMatchObject({ motivo: 'uma_por_vez' });
    expect(motivoParaNaoMudar(pedido({ mudancaPendente: true }), null, 'tipo')).toMatchObject({ motivo: 'uma_por_vez' });
  });

  it('o servidor da loja numa versão que ainda não aplica: a equipe, ANTES da conferência (a gravação recusaria)', () => {
    expect(motivoParaNaoMudar(pedido({ lojaSemVersao: true }))).toEqual({
      motivo: 'loja_sem_versao',
      mensagem: 'A mudança no pedido nº 57 é feita pela equipe da loja.',
      chamaEquipe: true,
    });
    expect(motivoParaNaoMudar(pedido({ lojaSemVersao: true }), por)).toMatchObject({ motivo: 'loja_sem_versao' });
  });

  it('pago pelo link e nota fiscal: TODA mudança pelo robô vai para a equipe — também a que não mexe no valor (4A e 7)', () => {
    expect(motivoParaNaoMudar(pedido({ pagoAntes: true }), por)).toMatchObject({ motivo: 'pago', chamaEquipe: true });
    expect(motivoParaNaoMudar(pedido({ comNota: true }), tirarCoca)).toMatchObject({ motivo: 'nota', chamaEquipe: true });
    expect(motivoParaNaoMudar(pedido({ pagoAntes: true }), trocarXBacon)).toEqual({
      motivo: 'pago',
      mensagem: 'O pedido nº 57 já foi pago pelo link: a mudança precisa de alguém da equipe.',
      chamaEquipe: true,
    });
    expect(motivoParaNaoMudar(pedido({ comNota: true }), trocarXBacon)).toMatchObject({ motivo: 'nota' });
    // O "dá para mudar?" do ver_pedido (sem a operação) já diz que não.
    expect(motivoParaNaoMudar(pedido({ pagoAntes: true }))).toMatchObject({ motivo: 'pago' });
    expect(motivoParaNaoMudar(pedido({ comNota: true }))).toMatchObject({ motivo: 'nota' });
  });

  it('o item que SAI já pronto na cozinha não sai nem troca por aqui; pôr um item novo, sim', () => {
    expect(motivoParaNaoMudar(pedido(), tirarCoca)).toMatchObject({
      motivo: 'item_pronto',
      mensagem: 'O Coca lata já ficou pronto na cozinha: não dá para tirar por aqui.',
    });
    expect(motivoParaNaoMudar(pedido(), { tipo: 'trocar', sai: tirarCoca.sai, entra: entra() })?.mensagem).toContain('não dá para trocar');
    expect(motivoParaNaoMudar(pedido(), por)).toBeNull();
    expect(motivoParaNaoMudar(pedido(), trocarXBacon)).toBeNull();
  });
});

// O Pix do item novo (mig 373): pôr item no pedido pago no Pix do cardápio, com o ajuste ligado — o robô cobra a diferença.
describe('pôr item no pedido já pago no Pix', () => {
  const pagoNoPix = (o: Partial<PedidoFeito> = {}) => pedido({ pagoAntes: true, pagoNoPix: true, cobraNoPix: true, trocoPossivel: false, trocoPara: null, ...o });

  it('com o ajuste ligado, PÔR passa (a conferência traz o Pix); tirar, trocar e o endereço continuam com a equipe', () => {
    expect(motivoParaNaoMudar(pagoNoPix())).toBeNull(); // o ver_pedido: dá para pôr
    expect(motivoParaNaoMudar(pagoNoPix(), por)).toBeNull();
    expect(vaiPeloPix(pagoNoPix(), por)).toBe(true);
    expect(motivoParaNaoMudar(pagoNoPix(), tirarCoca)).toMatchObject({ motivo: 'pago', chamaEquipe: true });
    expect(motivoParaNaoMudar(pagoNoPix(), trocarXBacon)).toMatchObject({ motivo: 'pago', chamaEquipe: true });
    expect(motivoParaNaoMudar(pagoNoPix(), paraOJardim)).toMatchObject({ motivo: 'pago' });
    expect(motivoParaNaoMudar(pagoNoPix(), null, 'endereco')).toMatchObject({ motivo: 'pago' });
  });

  it('sem o ajuste, pago fora do Pix do cardápio ou com nota: a equipe, como antes', () => {
    expect(motivoParaNaoMudar(pagoNoPix({ cobraNoPix: false }), por)).toMatchObject({ motivo: 'pago' });
    expect(motivoParaNaoMudar(pagoNoPix({ pagoNoPix: false }), por)).toMatchObject({ motivo: 'pago' });
    expect(motivoParaNaoMudar(pagoNoPix({ comNota: true }), por)).toMatchObject({ motivo: 'nota' });
    expect(podePorPeloPix(pagoNoPix({ pagoAntes: false }), 'itens', por)).toBe(false); // pago na entrega: o caminho de sempre
  });

  it('um Pix de item novo aberto: espera ele (sem chamar a equipe); item de valor zero entra sem Pix', () => {
    expect(motivoParaNaoMudar(pagoNoPix({ pixDoAdicionalAberto: true }), por)).toEqual({
      motivo: 'pix_aberto',
      mensagem: 'O Pix do item novo do pedido nº 57 está esperando o pagamento: assim que cair, o item entra no pedido.',
      chamaEquipe: false,
    });
    expect(vaiPeloPix(pagoNoPix(), { tipo: 'por', entra: entra({ precoUnitario: 0 }) })).toBe(false);
  });

  it('a conta é a da gravação com a diferença paga; a conferência traz o Pix e os botões', () => {
    const pago = linha({ pago: true, statusPagamento: 'aprovado', pagamentos: null, trocoPara: null });
    expect(contaDaMudanca(pago, por)).toMatchObject({ ok: false, code: 'PAGO_ONLINE' });
    expect(contaDaMudanca(pago, por, null, { peloPix: true })).toEqual({ ok: true, total: 59, aReceber: 0, troco: null });
    expect(textoDaConferenciaPeloPix('57', por, 45, 59)).toBe(
      [
        'Mudança no pedido nº 57',
        '➕ 1 Batata — R$ 14,00',
        'Total: R$ 45,00 → R$ 59,00',
        '',
        'Este pedido já foi pago no Pix. Para pôr o item, eu te mando um Pix de R$ 14,00.',
        'Ele vale 10 minutos: se não for pago a tempo, o código expira e o pedido pode sair sem o item.',
        '',
        'Mando o Pix? 👇',
      ].join('\n'),
    );
    expect(OPCOES_DA_CONFERENCIA_PELO_PIX).toEqual(['Mandar o Pix', 'Deixar como estava']);
    for (const o of OPCOES_DA_CONFERENCIA_PELO_PIX) expect(o.length).toBeLessThanOrEqual(20); // o limite do botão do WhatsApp
  });

  it('o ver_pedido diz que só dá para pôr, e que o Pix de um item novo está esperando', () => {
    const v: any = visaoDoPedidoFeito(pagoNoPix(), 'em produção', null);
    expect(v).toMatchObject({ podeMudar: true, soPor: true });
    expect(v.comoMudar).toMatch(/dá só para PÔR item/);
    expect(visaoDoPedidoFeito(pagoNoPix({ pixDoAdicionalAberto: true, pixParaOAtendente: 'O Pix já foi mandado' }), 'em produção', null)).toMatchObject({ podeMudar: false, motivo: 'pix_aberto', pixDoPedido: 'O Pix já foi mandado' });
  });
});

describe('a conta da mudança é a da gravação (valoresDepois)', () => {
  it('o total, o que o entregador recebe e o troco que fica', () => {
    expect(contaDaMudanca(linha(), tirarCoca)).toEqual({ ok: true, total: 32, aReceber: 32, troco: 50 });
    expect(contaDaMudanca(linha(), trocarXBacon)).toEqual({ ok: true, total: 45, aReceber: 45, troco: 50 });
  });

  it('o troco que não cobre o valor novo é a pergunta do troco; o troco novo (ou "sem troco") resolve', () => {
    expect(contaDaMudanca(linha(), por)).toMatchObject({ ok: false, code: 'TROCO_INSUFICIENTE' });
    expect(contaDaMudanca(linha(), por, 100)).toEqual({ ok: true, total: 59, aReceber: 59, troco: 100 });
    expect(contaDaMudanca(linha(), por, null)).toEqual({ ok: true, total: 59, aReceber: 59, troco: null });
    expect(contaDaMudanca(linha(), por, 55)).toMatchObject({ ok: false, code: 'TROCO_INSUFICIENTE' });
  });

  it('pago antes: mudar o valor é recusado pela mesma regra da gravação', () => {
    const pago = linha({ pagoOnline: true, pagamentos: [{ rotulo: 'Pix', valor: 45, prepago: true }], trocoPara: null });
    expect(contaDaMudanca(pago, por)).toMatchObject({ ok: false, code: 'PAGO_ONLINE' });
    expect(contaDaMudanca(pago, trocarXBacon)).toMatchObject({ ok: true, total: 45 });
  });
});

describe('o que o cliente lê', () => {
  it('as linhas da mudança', () => {
    expect(linhasDaMudanca(por)).toEqual(['➕ 1 Batata — R$ 14,00']);
    expect(linhasDaMudanca(tirarCoca)).toEqual(['➖ 2 Coca lata — R$ 13,00']);
    expect(linhasDaMudanca(trocarXBacon)).toEqual(['🔄 1 X-Bacon → 1 X-Bacon (sem cebola)']);
  });

  it('a conferência: o total antes → depois e o troco que continua, que muda ou que sai', () => {
    expect(textoDaConferencia('57', tirarCoca, 45, 32, { antes: 50, depois: 50, possivel: true })).toBe(
      ['Mudança no pedido nº 57', '➖ 2 Coca lata — R$ 13,00', 'Total: R$ 45,00 → R$ 32,00', 'Troco para R$ 50,00 (continua)', '', 'Confere a mudança 👇'].join('\n'),
    );
    expect(textoDaConferencia('57', por, 45, 59, { antes: 50, depois: 100, possivel: true })).toContain('Troco para R$ 100,00 (novo)');
    expect(textoDaConferencia('57', por, 45, 59, { antes: 50, depois: null, possivel: true })).toContain('Sem troco (novo)');
    expect(textoDaConferencia('57', trocarXBacon, 45, 45, { antes: 50, depois: 50, possivel: true })).toContain('Total: R$ 45,00 (não muda)');
    // Cartão na entrega sem troco, ou pago antes: nada de troco no texto.
    expect(textoDaConferencia(null, trocarXBacon, 45, 45, { antes: null, depois: null, possivel: true })).not.toContain('roco');
    expect(textoDaConferencia(null, trocarXBacon, 45, 45, { antes: null, depois: null, possivel: false }).split('\n')[0]).toBe('Mudança no pedido');
  });

  it('a pergunta do troco: o troco que não cobre, ou o "Mudar o troco"', () => {
    const t = textoDaPerguntaDoTroco('57', por, 45, 59, { naoCobre: true, trocoAntes: 50 });
    expect(t).toContain('Total: R$ 45,00 → R$ 59,00');
    expect(t.endsWith('O troco para R$ 50,00 não cobre o valor novo. Vai precisar de troco para quanto?')).toBe(true);
    expect(textoDaPerguntaDoTroco('57', por, 45, 59, { naoCobre: false, trocoAntes: 100 }).endsWith('\n\nVai precisar de troco para quanto?')).toBe(true);
  });

  it('os botões: cabem no WhatsApp (até 20 letras) e são os combinados', () => {
    expect(opcoesDaConferencia(true)).toEqual(['Pode alterar', 'Mudar o troco', 'Deixar como estava']);
    expect(opcoesDaConferencia(false)).toEqual(['Pode alterar', 'Deixar como estava']);
    expect(opcoesDoTroco(59)).toEqual(['R$ 100', 'R$ 150', 'Não preciso de troco']);
    expect(OPCOES_DE_AJUDA).toEqual(['Sim, quero ajuda', 'Não, obrigado']);
    for (const o of [...opcoesDaConferencia(true), ...opcoesDoTroco(59), ...OPCOES_DE_AJUDA]) expect(o.length).toBeLessThanOrEqual(20);
  });

  it('feito, pedido à loja e a decisão da loja (sem o motivo da equipe)', () => {
    expect(textoDoFeito('57', 59, 100)).toBe('✅ Pronto! Pedido nº 57 alterado.\nTotal: R$ 59,00 · troco para R$ 100,00.');
    expect(textoDoFeito(null, 32, null)).toBe('✅ Pronto! Pedido alterado.\nTotal: R$ 32,00.');
    expect(TEXTO_DA_PEDIDA).toBe('Pedi a mudança à loja ⏳ Te confirmo aqui em instantes.');
    expect(textoDaDecisao('57', 'aplicada', { total: 59, troco: 100 })).toBe('✅ A loja confirmou: pedido nº 57 alterado.\nTotal: R$ 59,00 · troco para R$ 100,00.');
    expect(textoDaDecisao('57', 'recusada')).toBe('A loja não conseguiu mudar o pedido nº 57 agora. Quer ajuda de alguém da equipe?');
    expect(textoDaDecisao('57', 'vencida')).toContain('Já chamei alguém da equipe');
  });

  it('a recusa da gravação vira o motivo para o cliente; sem código conhecido, a oferta da equipe', () => {
    expect(textoDaRecusaDaGravacao('57', 'PAGO_ONLINE')).toMatchObject({ motivo: 'pago', chamaEquipe: true });
    expect(textoDaRecusaDaGravacao('57', 'NOTA_FISCAL')).toMatchObject({ motivo: 'nota', chamaEquipe: true });
    expect(textoDaRecusaDaGravacao('57', 'LOJA_COM_SERVIDOR')).toEqual({ motivo: 'nao_mudou', mensagem: 'Não consegui mudar o pedido nº 57 agora.', chamaEquipe: true });
  });
});

describe('a mudança de endereço com o pedido em produção (PR 3b, decisão 8)', () => {
  it('a conferência: o endereço de antes → o novo (com o complemento) e a entrega de antes → a da área nova', () => {
    expect(enderecoCurto({ rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América' })).toBe('Rua Ipê, 45 · Jardim América');
    expect(linhasDaMudanca(paraOJardim)).toEqual(['📍 Rua das Flores, 120 · Centro → Rua Ipê, 45 · Jardim América (casa azul, portão de ferro)', 'Entrega: R$ 6,00 → R$ 8,00']);
    // A mesma área: só o endereço (sem a linha da entrega); sem complemento: sem os parênteses.
    const mesmaArea: OperacaoDoRobo = { ...paraOJardim, para: { ...(paraOJardim as any).para, referencia: null }, taxaNova: 6 } as any;
    expect(linhasDaMudanca(mesmaArea)).toEqual(['📍 Rua das Flores, 120 · Centro → Rua Ipê, 45 · Jardim América']);
    // Ainda sem o endereço novo: nada a mostrar.
    expect(linhasDaMudanca({ ...paraOJardim, para: null } as any)).toEqual([]);
  });

  it('a conta é a da gravação com a taxa da área nova (os itens não mudam); o troco que cobre continua', () => {
    expect(deltaDaMudanca(paraOJardim)).toBe(0);
    expect(contaDaMudanca(linha(), paraOJardim)).toEqual({ ok: true, total: 47, aReceber: 47, troco: 50 });
    expect(contaDaMudanca(linha({ trocoPara: '46.00', pagamentos: [{ rotulo: 'Dinheiro', valor: 45, prepago: false, troco: 46 }] }), paraOJardim)).toMatchObject({
      ok: false,
      code: 'TROCO_INSUFICIENTE',
    });
    expect(textoDaConferencia('57', paraOJardim, 45, 47, { antes: 50, depois: 50, possivel: true })).toBe(
      [
        'Mudança no pedido nº 57',
        '📍 Rua das Flores, 120 · Centro → Rua Ipê, 45 · Jardim América (casa azul, portão de ferro)',
        'Entrega: R$ 6,00 → R$ 8,00',
        'Total: R$ 45,00 → R$ 47,00',
        'Troco para R$ 50,00 (continua)',
        '',
        'Confere a mudança 👇',
      ].join('\n'),
    );
  });

  it('o endereço muda quantas vezes o cliente pedir (C15); retirada não tem endereço (vira entrega — C9)', () => {
    expect(motivoParaNaoMudar(pedido(), paraOJardim)).toBeNull();
    expect(motivoParaNaoMudar(pedido(), null, 'endereco')).toBeNull();
    expect(motivoParaNaoMudar(pedido({ tipo: 'retirada' }), null, 'endereco')).toEqual({
      motivo: 'retirada',
      mensagem: 'O pedido nº 57 é para retirar na loja: para receber em casa, ele vira entrega.',
      chamaEquipe: false,
    });
    // As regras de sempre valem também para o endereço: já saiu (o PR 3b-2 leva ao caso urgente), pago, nota.
    expect(motivoParaNaoMudar(pedido({ status: 'despachado' }), null, 'endereco')).toMatchObject({ motivo: 'saiu' });
    expect(motivoParaNaoMudar(pedido({ pagoAntes: true }), paraOJardim)).toMatchObject({ motivo: 'pago' });
  });

  it('o "Pronto" e a decisão da loja dizem para onde a entrega vai agora', () => {
    expect(textoDoFeito('57', 47, 50, (paraOJardim as any).para)).toBe(
      '✅ Pronto! Pedido nº 57 alterado. A entrega vai para: Rua Ipê, 45 · Jardim América.\nTotal: R$ 47,00 · troco para R$ 50,00.',
    );
    expect(textoDaDecisao('57', 'aplicada', { total: 47, troco: 50, endereco: (paraOJardim as any).para })).toBe(
      '✅ A loja confirmou: pedido nº 57 alterado. A entrega vai para: Rua Ipê, 45 · Jardim América.\nTotal: R$ 47,00 · troco para R$ 50,00.',
    );
  });

  it('as mudanças que o cliente já fez vão junto do pedido; o que está entrando agora pede a ferramenta, não "mande de novo"', () => {
    // A noite de 27/12/2026: sem nenhuma mudança, nem o campo.
    expect(visaoDoPedidoFeito(pedido(), 'em produção', null)).not.toHaveProperty('mudancasDoCliente');
    const mudancas = [{ mudanca: '➕ 1 Coca', pedidaAs: '21h54', situacao: 'já entrou no pedido' }];
    expect(visaoDoPedidoFeito(pedido({ mudancas }), 'em produção', null)).toMatchObject({ mudancasDoCliente: mudancas });
    // Quem espera o pedido entrar é o Regem: a IA chama a ferramenta, e o cliente não precisa voltar depois. ERR-2107 (a noite de
    // 29/12/2026): com "podeMudarEndereco: false" ao lado, a IA disse que não dava e chamou a equipe sem tentar.
    for (const [aceitoNaLoja, texto] of [
      [true, 'A loja já aceitou o pedido nº 57 e ele está entrando no sistema agora.'],
      [false, 'O pedido nº 57 está chegando à loja agora.'],
    ] as const) {
      const entra: any = visaoDoPedidoFeito(pedido({ status: 'novo', aceitoNaLoja }), 'recebido', null);
      expect(entra).toMatchObject({ podeMudar: true, podeMudarEndereco: true, podeTrocarOTipo: true, situacao: 'recebido' });
      expect(entra).not.toHaveProperty('motivo');
      expect(entra).not.toHaveProperty('motivoEndereco');
      expect(entra.estaEntrando).toContain(texto);
      expect(entra.estaEntrando).toContain('chame a ferramenta AGORA');
      expect(entra.estaEntrando).not.toMatch(/daqui a pouquinho|em 1 minuto/);
      expect(entra).not.toHaveProperty('mudancaAnotada');
    }
    expect(visaoDoPedidoFeito(pedido(), 'em produção', null)).not.toHaveProperty('estaEntrando');
    // O que não muda nem com o pedido na loja continua com o motivo dele.
    expect(visaoDoPedidoFeito(pedido({ status: 'novo', desligado: true }), 'recebido', null)).toMatchObject({ podeMudar: false, motivo: 'desligado' });
  });

  it('ERR-2107: a mudança anotada é lida à parte — não vira a mudança em conferência, e a IA vê o que ficou anotado', () => {
    const espera = {
      id: 'e1',
      pedidoId: pedido().id,
      numero: '57',
      token: 'tk',
      ferramenta: 'mexer_no_pedido' as const,
      dto: { acao: 'troco_da_mudanca', observacao: '50' },
      quer: 'o troco: 50',
      criadaEm: new Date().toISOString(),
    };
    expect(lerMudanca({ esperaEntrar: espera })).toBeNull();
    expect(lerMudancaQueEspera({ esperaEntrar: espera })).toEqual(espera);
    const aberta = { id: 'm1', pedidoId: 'p1', numero: '57', op: { tipo: 'obs', texto: 'x' }, criadaEm: 'x' };
    expect(lerMudanca({ ...aberta, esperaEntrar: espera })).toEqual(aberta);
    for (const v of [null, {}, { esperaEntrar: {} }, { esperaEntrar: { ...espera, ferramenta: 'outra' } }, { esperaEntrar: { ...espera, dto: null } }])
      expect(lerMudancaQueEspera(v)).toBeNull();
    const v: any = visaoDoPedidoFeito(pedido({ status: 'novo', aceitoNaLoja: true }), 'em produção', null, espera);
    expect(v.mudancaAnotada).toMatchObject({ mudanca: 'o troco: 50' });
    expect(visaoDoPedidoFeito(pedido({ id: 'outro' }), 'em produção', null, espera)).not.toHaveProperty('mudancaAnotada');
  });

  it('o robô vê o endereço do pedido e se dá para mudá-lo; na retirada, não', () => {
    const v: any = visaoDoPedidoFeito(pedido(), 'em produção', null);
    expect(v).toMatchObject({ endereco: 'Rua das Flores, 120 · Centro', podeMudar: true, podeMudarEndereco: true });
    expect(v.comoMudarEndereco).toContain('acao = pedido_endereco');
    const ret: any = visaoDoPedidoFeito(pedido({ tipo: 'retirada' }), 'em produção', null);
    expect(ret).toMatchObject({ retirada: true, podeMudar: true, podeMudarEndereco: false, motivoEndereco: 'retirada', podeTrocarOTipo: true });
    expect(ret.comoTrocarOTipo).toContain('acao = pedido_virar_entrega');
    expect(v).toMatchObject({ podeTrocarOTipo: true });
    expect(v.comoTrocarOTipo).toContain('acao = pedido_virar_retirada');
    // A mudança de endereço aberta, esperando o endereço novo.
    const m = { id: 'm1', pedidoId: 'p1', numero: '57', op: { ...paraOJardim, para: null } as any, aguardaEndereco: true, criadaEm: 'agora' };
    expect((visaoDoPedidoFeito(pedido(), 'em produção', m) as any).mudancaEmConferencia).toEqual({ mudanca: ['📍 esperando o endereço novo'], esperandoOEndereco: true });
  });
});

describe('o endereço do pedido que JÁ SAIU (PR 3b-2, decisão 8): o robô leva à equipe como urgente', () => {
  it('leva: o pedido de entrega na rua — mesmo pago pelo link, com nota ou numa loja de servidor antigo', () => {
    const saiu = (o: Partial<PedidoFeito> = {}) => pedido({ status: 'despachado', ...o });
    expect(motivoDoEnderecoDepoisQueSaiu(saiu())).toBeNull();
    // A equipe decide o que o robô não muda: o pago pelo link e a nota não barram o aviso ao entregador.
    for (const o of [{ pagoAntes: true }, { comNota: true }, { lojaSemVersao: true }])
      expect(motivoDoEnderecoDepoisQueSaiu(saiu(o))).toBeNull();
    // Na regra de sempre, o pedido na rua não muda pelo robô (a oferta da equipe).
    expect(motivoParaNaoMudar(saiu(), null, 'endereco')?.motivo).toBe('saiu');
  });

  it('não leva: a loja desligou o robô, dois pedidos em andamento, retirada ou o pedido ainda não saiu', () => {
    const saiu = (o: Partial<PedidoFeito> = {}) => pedido({ status: 'despachado', ...o });
    expect(motivoDoEnderecoDepoisQueSaiu(saiu({ desligado: true }))).toMatchObject({ motivo: 'desligado', chamaEquipe: true });
    expect(motivoDoEnderecoDepoisQueSaiu(saiu({ outroEmAndamento: true }))).toMatchObject({ motivo: 'dois_pedidos', chamaEquipe: true });
    expect(motivoDoEnderecoDepoisQueSaiu(saiu({ tipo: 'retirada' }))).toMatchObject({ motivo: 'retirada', chamaEquipe: true });
    expect(motivoDoEnderecoDepoisQueSaiu(pedido())).toMatchObject({ motivo: 'situacao' });
  });

  it('o robô vê que o endereço vai para a equipe (enderecoPelaEquipe) — e a mudança aberta esperando o endereço', () => {
    const v: any = visaoDoPedidoFeito(pedido({ status: 'despachado' }), 'saiu para entrega', null);
    expect(v).toMatchObject({ podeMudar: false, motivo: 'saiu', podeMudarEndereco: false, enderecoPelaEquipe: true });
    expect(v.comoMudarEndereco).toContain('o Regem chama a equipe como urgente');
    expect(v.motivoEndereco).toBeUndefined();
    // Desligado: nada de equipe pelo endereço (a regra de sempre — a oferta da equipe).
    const desl: any = visaoDoPedidoFeito(pedido({ status: 'despachado', desligado: true }), 'saiu para entrega', null);
    expect(desl.enderecoPelaEquipe).toBeUndefined();
    expect(desl.comoMudarEndereco).toBeUndefined();
    const m = { id: 'm1', pedidoId: 'p1', numero: '57', op: { ...paraOJardim, para: null } as any, aguardaEndereco: true, depoisQueSaiu: true, criadaEm: 'agora' };
    expect((visaoDoPedidoFeito(pedido({ status: 'despachado' }), 'saiu', m) as any).mudancaEmConferencia).toEqual({
      mudanca: ['📍 esperando o endereço novo (o pedido já saiu: vai para a equipe)'],
      esperandoOEndereco: true,
    });
  });
});

describe('a numeração dos itens do pedido feito', () => {
  // Os itens da venda nascem na mesma transação (o mesmo instante) e o id é aleatório: numerar pelo id dava "item 2" ao
  // X-Bacon que o cliente leu em primeiro no resumo (achado no teste contra o Postgres, 04/11).
  const item = (id: string, produtoId: string | null, descricao: string, criadoEm = 1000) => ({ id, produtoId, descricao, criadoEm });
  const lista = [
    { produtoId: 'xb', descricao: 'X-Bacon' },
    { produtoId: 'sc', descricao: 'Suco' },
    { produtoId: 'xb', descricao: 'X-Bacon' },
    { descricao: 'Item avulso' },
  ];

  it('os que nasceram juntos seguem a lista do pedido — não o id', () => {
    const r = ordemDoPedido([item('a-suco', 'sc', 'Suco'), item('b-xb', 'xb', 'X-Bacon'), item('0-avulso', null, 'item avulso'), item('c-xb', 'xb', 'X-Bacon')], lista);
    expect(r.map((x) => x.id)).toEqual(['b-xb', 'a-suco', 'c-xb', '0-avulso']);
  });

  it('os que entraram depois (numa mudança) vêm depois; sem lista, a ordem é a do instante e do id (sempre a mesma)', () => {
    const r = ordemDoPedido([item('z-batata', 'bt', 'Batata', 2000), item('a-suco', 'sc', 'Suco'), item('b-xb', 'xb', 'X-Bacon')], lista);
    expect(r.map((x) => x.id)).toEqual(['b-xb', 'a-suco', 'z-batata']);
    expect(ordemDoPedido([item('b', 'x', 'B'), item('a', 'y', 'A')], null).map((x) => x.id)).toEqual(['a', 'b']);
  });
});

describe('a mudança guardada e o que o robô vê', () => {
  it('a mudança sem a forma certa conta como nenhuma', () => {
    expect(lerMudanca(null)).toBeNull();
    expect(lerMudanca({ id: 'x' })).toBeNull();
    expect(lerMudanca({ id: 'x', pedidoId: 'p1', op: {} })).toBeNull();
    expect(lerMudanca({ id: 'x', pedidoId: 'p1', op: por, criadaEm: 'agora' })).toMatchObject({ id: 'x' });
  });

  it('o pedido feito no ver_pedido: os itens numerados, se dá para mudar e a mudança em conferência', () => {
    const v: any = visaoDoPedidoFeito(pedido(), 'em produção', null);
    expect(v).toMatchObject({ numero: '57', situacao: 'em produção', podeMudar: true, total: 'R$ 45,00' });
    expect(v.itens).toEqual([
      { linha: 1, item: '1x X-Bacon', valor: 'R$ 32,00' },
      { linha: 2, item: '2x Coca lata', valor: 'R$ 13,00', prontoNaCozinha: true },
    ]);
    expect(v.comoMudar).toContain('pedido_tirar');
    const naoDa: any = visaoDoPedidoFeito(pedido({ status: 'despachado' }), 'a caminho', null);
    expect(naoDa).toMatchObject({ podeMudar: false, motivo: 'saiu', chamaEquipe: true });
    expect(naoDa.comoMudar).toBeUndefined();
    const m = { id: 'm1', pedidoId: 'p1', numero: '57', op: por, aguardaTroco: true, criadaEm: 'agora' };
    expect((visaoDoPedidoFeito(pedido(), 'em produção', m) as any).mudancaEmConferencia).toEqual({ mudanca: ['➕ 1 Batata — R$ 14,00'], esperandoOTroco: true });
    // A de outro pedido, ou a que já foi aplicada, não aparece.
    expect((visaoDoPedidoFeito(pedido(), 'em produção', { ...m, pedidoId: 'outro' }) as any).mudancaEmConferencia).toBeUndefined();
    expect((visaoDoPedidoFeito(pedido(), 'em produção', { ...m, situacao: 'aplicada' }) as any).mudancaEmConferencia).toBeUndefined();
  });
});

describe('C9: o robô troca o pedido entre retirada e entrega (protótipo aprovado em 30/11/2026)', () => {
  const semEndereco = { rua: null, numero: null, bairro: null, referencia: null };
  const retirada = (o: Partial<PedidoFeito> = {}) => pedido({ tipo: 'retirada', taxaEntrega: 0, total: 39, endereco: semEndereco, ...o });
  const virarEntrega: OperacaoDoRobo = {
    tipo: 'endereco',
    virarEntrega: true,
    de: semEndereco,
    para: { rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América', referencia: 'casa azul, portão de ferro', bairroId: 'b2', lat: null, lng: null },
    taxaAntes: 0,
    taxaNova: 8,
  };
  const virarRetirada: OperacaoDoRobo = {
    tipo: 'retirada',
    de: { rua: 'Rua das Flores', numero: '120', bairro: 'Centro', referencia: null },
    taxaAntes: 6,
    enderecoDaLoja: 'Rua Central, 10',
  };

  it('as duas operações trocam o tipo; a mudança de endereço comum, não', () => {
    expect([trocaOTipo(virarEntrega), tipoNovoDaOperacao(virarEntrega)]).toEqual([true, 'entrega']);
    expect([trocaOTipo(virarRetirada), tipoNovoDaOperacao(virarRetirada)]).toEqual([true, 'retirada']);
    expect([trocaOTipo(paraOJardim), tipoNovoDaOperacao(paraOJardim)]).toEqual([false, null]);
    expect(deltaDaMudanca(virarRetirada)).toBe(0);
  });

  it('a conta: virar entrega soma a taxa da área nova; virar retirada tira a taxa — a mesma conta da gravação (V74)', () => {
    const daRetirada = linha({ total: '39.00', taxaEntrega: '0.00', valorPagoCliente: '39.00', pagamentos: [{ rotulo: 'Dinheiro', valor: 39, prepago: false, troco: 50 }] });
    expect(contaDaMudanca(daRetirada, virarEntrega)).toEqual({ ok: true, total: 47, aReceber: 47, troco: 50 });
    expect(contaDaMudanca(linha(), virarRetirada)).toEqual({ ok: true, total: 39, aReceber: 39, troco: 50 });
  });

  it('RE-2: a conta e a conferência pelo Pix só da taxa (a mesma conta da gravação com a taxa paga na hora — V74)', () => {
    const pagaNoPix = linha({ total: '39.00', taxaEntrega: '0.00', valorPagoCliente: '39.00', pagamentos: [{ rotulo: 'Pix', valor: 39, prepago: true }], trocoPara: null });
    expect(contaDaMudanca(pagaNoPix, virarEntrega, null, { peloPix: true })).toEqual({ ok: true, total: 47, aReceber: 0, troco: null });
    // Sem o Pix (a diferença não paga), a gravação recusaria o pedido pago que muda de valor.
    expect(contaDaMudanca(pagaNoPix, virarEntrega, null)).toMatchObject({ ok: false, code: 'PAGO_ONLINE' });
    expect(textoDaConferenciaPeloPix('123', virarEntrega, 39, 47)).toBe(
      [
        'Mudança no pedido nº 123',
        '🏪 Retirada → 🛵 Entrega',
        '📍 Rua Ipê, 45 · Jardim América (casa azul, portão de ferro)',
        'Entrega: + R$ 8,00',
        'Total: R$ 39,00 → R$ 47,00',
        '',
        'O pedido já foi pago no Pix. Para virar entrega, eu te mando um Pix da taxa de R$ 8,00.',
        'Ele vale 10 minutos: se não for pago a tempo, o código expira e o pedido continua para retirar.',
        '',
        'Mando o Pix? 👇',
      ].join('\n'),
    );
  });

  it('as linhas da conferência e os textos do "Pronto" e da loja que confirmou', () => {
    expect(linhasDaMudanca(virarEntrega)).toEqual(['🏪 Retirada → 🛵 Entrega', '📍 Rua Ipê, 45 · Jardim América (casa azul, portão de ferro)', 'Entrega: + R$ 8,00']);
    expect(linhasDaMudanca({ ...virarEntrega, taxaNova: 0 } as OperacaoDoRobo)).toContain('Entrega: grátis');
    expect(linhasDaMudanca(virarRetirada)).toEqual(['🛵 Entrega → 🏪 Retirada na loja (Rua Central, 10)', 'Sem a taxa de entrega: − R$ 6,00']);
    expect(linhasDaMudanca({ ...virarRetirada, enderecoDaLoja: null, taxaAntes: 0 } as OperacaoDoRobo)).toEqual(['🛵 Entrega → 🏪 Retirada na loja']);
    expect(textoDoFeitoDoTipo('123', virarEntrega, 53, 100)).toBe('✅ Pronto! O pedido nº 123 agora é entrega na Rua Ipê, 45.\nTotal: R$ 53,00 · troco para R$ 100,00.');
    expect(textoDoFeitoDoTipo('123', virarRetirada, 45, null)).toBe('✅ Pronto! O pedido nº 123 agora é para retirar aqui na loja (Rua Central, 10).\nTotal: R$ 45,00.');
    expect(textoDaDecisao('123', 'aplicada', { total: 45, op: virarRetirada })).toBe(
      '✅ A loja confirmou: o pedido nº 123 agora é para retirar aqui na loja (Rua Central, 10).\nTotal: R$ 45,00.',
    );
  });

  it('quando troca: até sair ou ser retirado (RE-1), quantas vezes o cliente pedir (C15); agendado, servidor antigo e pago com taxa vão à equipe', () => {
    expect(motivoParaNaoMudar(retirada(), virarEntrega)).toBeNull();
    expect(motivoParaNaoMudar(pedido(), virarRetirada)).toBeNull();
    expect(motivoParaNaoMudar(retirada({ status: 'pronto' }), null, 'tipo')).toBeNull();
    expect(motivoParaNaoMudar(pedido({ status: 'despachado' }), virarRetirada)).toMatchObject({ motivo: 'saiu' });
    expect(motivoParaNaoMudar(pedido({ tipo: 'local' }), null, 'tipo')).toMatchObject({ motivo: 'tipo' });
    // C15: a troca de novo passa (a RE-5 a limitava a uma por pedido); só a mudança ainda com a loja espera.
    expect(motivoParaNaoMudar(retirada(), null, 'tipo')).toBeNull();
    expect(motivoParaNaoMudar(retirada({ mudancaPendente: true }), null, 'tipo')).toMatchObject({ motivo: 'uma_por_vez', chamaEquipe: false });
    expect(motivoParaNaoMudar(retirada({ agendado: true }), null, 'tipo')).toMatchObject({ motivo: 'agendado', chamaEquipe: true });
    expect(motivoParaNaoMudar(retirada({ lojaSemVersaoDoTipo: true }), null, 'tipo')).toMatchObject({ motivo: 'loja_sem_versao', chamaEquipe: true });
    // O servidor que ainda não troca o tipo não barra as outras mudanças.
    expect(motivoParaNaoMudar(pedido({ lojaSemVersaoDoTipo: true }), por)).toBeNull();
    // RE-3: a entrega paga com taxa vira retirada pela equipe (que devolve a taxa); sem taxa (frete grátis), sozinha.
    expect(motivoParaNaoMudar(pedido({ pagoAntes: true }), virarRetirada)).toEqual({
      motivo: 'pago_taxa',
      mensagem: 'A entrega do pedido nº 57 já foi paga: para virar retirada, a equipe da loja muda o pedido e devolve os R$ 6,00 da taxa.',
      chamaEquipe: true,
    });
    expect(motivoParaNaoMudar(pedido({ pagoAntes: true, taxaEntrega: 0 }), virarRetirada)).toBeNull();
    // RE-2 (R1b): a retirada paga no Pix do cardápio, com "O robô cobra no Pix" ligado, vira entrega pelo Pix só da taxa;
    // pelo link (sem o Pix do cardápio) ou com o ajuste desligado, a equipe; com outro Pix esperando, espera.
    const pagaNoPix = retirada({ pagoAntes: true, pagoNoPix: true, cobraNoPix: true });
    expect(motivoParaNaoMudar(pagaNoPix, virarEntrega)).toBeNull();
    expect([vaiPeloPix(pagaNoPix, virarEntrega), diferencaDaMudanca(virarEntrega)]).toEqual([true, 8]);
    expect(vaiPeloPix(pagaNoPix, { ...virarEntrega, taxaNova: 0 } as OperacaoDoRobo)).toBe(false); // frete grátis: direto
    expect(vaiPeloPix(retirada(), virarEntrega)).toBe(false); // paga na retirada: a conferência de sempre
    expect(motivoParaNaoMudar(retirada({ pagoAntes: true, pagoNoPix: true, cobraNoPix: false }), virarEntrega)).toMatchObject({ motivo: 'pago', chamaEquipe: true });
    expect(motivoParaNaoMudar(retirada({ pagoAntes: true, pagoNoPix: false, cobraNoPix: true }), virarEntrega)).toMatchObject({ motivo: 'pago', chamaEquipe: true });
    expect(motivoParaNaoMudar({ ...pagaNoPix, pixDoAdicionalAberto: true }, virarEntrega)).toMatchObject({ motivo: 'pix_aberto', chamaEquipe: false });
    expect(motivoParaNaoMudar(pedido({ comNota: true }), virarRetirada)).toMatchObject({ motivo: 'nota' });
    expect(motivoParaNaoMudar(pedido({ desligado: true }), virarRetirada)).toMatchObject({ motivo: 'desligado' });
  });

  it('RE-7: a observação para o entregador — não mexe no valor (pago e nota não barram); retirada e servidor antigo, não', () => {
    const obs: OperacaoDoRobo = { tipo: 'obs', texto: 'não buzinar' };
    expect(linhasDaMudanca(obs)).toEqual(['📝 Para o entregador: não buzinar']);
    expect([deltaDaMudanca(obs), diferencaDaMudanca(obs), vaiPeloPix(pedido({ pagoAntes: true, pagoNoPix: true, cobraNoPix: true }), obs)]).toEqual([0, 0, false]);
    expect(contaDaMudanca(linha(), obs)).toEqual({ ok: true, total: 45, aReceber: 45, troco: 50 });
    expect(motivoParaNaoMudar(pedido(), obs)).toBeNull();
    for (const o of [{ pagoAntes: true }, { comNota: true }])
      expect(motivoParaNaoMudar(pedido(o), obs)).toBeNull();
    expect(motivoParaNaoMudar(retirada(), obs)).toMatchObject({ motivo: 'retirada', chamaEquipe: false });
    expect(motivoParaNaoMudar(pedido({ lojaSemVersaoDoTipo: true }), obs)).toMatchObject({ motivo: 'loja_sem_versao', chamaEquipe: true });
    expect(motivoParaNaoMudar(pedido({ desligado: true }), obs)).toMatchObject({ motivo: 'desligado' });
    expect(textoDaObservacaoAnotada('57', 'não buzinar')).toBe('✅ Pronto! Anotei no pedido nº 57 para o entregador: "não buzinar".');
    expect(textoDaDecisao('57', 'aplicada', { op: obs })).toBe('✅ A loja confirmou: anotei no pedido nº 57 para o entregador: "não buzinar".');
    // A visão diz como pôr a observação (na loja e já na rua); na retirada, não.
    expect((visaoDoPedidoFeito(pedido(), 'em produção', null) as any).comoPorObservacao).toContain('acao = pedido_observacao');
    expect((visaoDoPedidoFeito(pedido({ status: 'despachado' }), 'saiu', null) as any).comoPorObservacao).toContain('acao = pedido_observacao');
    expect((visaoDoPedidoFeito(retirada(), 'em produção', null) as any).comoPorObservacao).toBeUndefined();
  });

  it('o robô vê se dá para trocar o tipo e a troca aberta esperando o endereço', () => {
    const naoDa: any = visaoDoPedidoFeito(retirada({ agendado: true }), 'em produção', null);
    expect(naoDa).toMatchObject({ podeTrocarOTipo: false, motivoTipo: 'agendado' });
    expect(naoDa.comoTrocarOTipo).toBeUndefined();
    const m = { id: 'm1', pedidoId: 'p1', numero: '57', op: { ...virarEntrega, para: null } as any, aguardaEndereco: true, criadaEm: 'agora' };
    expect((visaoDoPedidoFeito(retirada(), 'em produção', m) as any).mudancaEmConferencia).toEqual({
      mudanca: ['🛵 virar entrega: esperando o endereço'],
      esperandoOEndereco: true,
    });
  });
});

// C14 (FP-1, FP-4, FP-5, FP-6, FP-7 — `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo dono em 01/12/2026): a forma de
// pagar na porta do pedido já feito pelo atendente.
describe('a forma de pagar na porta pelo robô (C14)', () => {
  const forma = (o: Partial<Extract<OperacaoDoRobo, { tipo: 'forma' }>> = {}): OperacaoDoRobo => ({
    tipo: 'forma',
    partes: [{ forma: 'entrega', meio: 'cartao', valor: 45 }],
    de: 'Dinheiro (troco para R$ 50,00)',
    para: 'Cartão (maquininha)',
    maquininha: true,
    aReceber: 45,
    ...o,
  });

  it('quando muda: na loja e na rua; o pago, o ajuste desligado, o servidor antigo e dois pedidos vão para a equipe; a nota não barra', () => {
    expect(motivoParaNaoMudar(pedido(), null, 'forma')).toBeNull();
    expect(motivoParaNaoMudar(pedido({ status: 'despachado' }), null, 'forma')).toBeNull(); // FP-1: também na rua
    expect(motivoParaNaoMudar(pedido({ comNota: true }), null, 'forma')).toBeNull(); // FP-5: a nota não muda com o pagamento
    expect(motivoParaNaoMudar(pedido({ pagoAntes: true, quitado: true }), null, 'forma')).toMatchObject({ motivo: 'ja_pago', chamaEquipe: true });
    expect(motivoParaNaoMudar(pedido({ pagoAntes: true, quitado: true }), null, 'forma')!.mensagem).toContain('não precisa pagar de novo');
    // FIN-R14-01: a encomenda antiga com o sinal numa parcela só (as parcelas cruas "pré-pagas") com o resto em aberto não é "já pago"
    expect(motivoParaNaoMudar(pedido({ pagoAntes: true, quitado: false }), null, 'forma')).toBeNull();
    expect(motivoParaNaoMudar(pedido({ mudaForma: false }), null, 'forma')).toMatchObject({ motivo: 'forma_desligado', chamaEquipe: true });
    expect(motivoParaNaoMudar(pedido({ desligado: true }), null, 'forma')).toMatchObject({ motivo: 'desligado' });
    expect(motivoParaNaoMudar(pedido({ lojaSemVersaoDoTipo: true }), null, 'forma')).toMatchObject({ motivo: 'loja_sem_versao' });
    expect(motivoParaNaoMudar(pedido({ outroEmAndamento: true }), null, 'forma')).toMatchObject({ motivo: 'dois_pedidos' });
    expect(motivoParaNaoMudar(pedido({ status: 'concluido' }), null, 'forma')).toMatchObject({ motivo: 'entregue' });
    expect(motivoParaNaoMudar(pedido({ mudancaPendente: true }), null, 'forma')).toMatchObject({ motivo: 'uma_por_vez', chamaEquipe: false });
    // com a operação, a regra é a da forma (a nota emitida não barra)
    expect(motivoParaNaoMudar(pedido({ comNota: true }), forma())).toBeNull();
    expect(deltaDaMudanca(forma())).toBe(0);
    expect(ACOES_DA_MUDANCA.forma).toContain('pedido_pagamento');
  });

  // O PEDIDO SEM CUSTO (o dono, 25/12/2026: "como não tem custo, não tem forma de pagamento nesses casos, só se ele adicionar algo à
  // parte"). Ele também vem `quitado` (não há nada a receber), e o atendente dizia "já está pago… a equipe devolve o valor".
  const deGraca = (o: Partial<PedidoFeito> = {}) => pedido({ tipo: 'retirada', total: 0, trocoPara: null, trocoPossivel: false, taxaEntrega: 0, semCusto: true, quitado: true, ...o });

  it('sem custo: não há forma para mudar, e não é "já pago" nem caso para a equipe; os itens mudam como sempre', () => {
    const r = motivoParaNaoMudar(deGraca(), null, 'forma')!;
    expect(r).toMatchObject({ motivo: 'sem_custo', chamaEquipe: false });
    expect(r.mensagem).toContain('saiu sem custo: não há nada a pagar');
    // Vale antes do ajuste da loja e da versão do servidor dela; com dois pedidos, antes a equipe confere qual é.
    expect(motivoParaNaoMudar(deGraca({ mudaForma: false }), null, 'forma')).toMatchObject({ motivo: 'sem_custo' });
    expect(motivoParaNaoMudar(deGraca({ lojaSemVersaoDoTipo: true }), null, 'forma')).toMatchObject({ motivo: 'sem_custo' });
    expect(motivoParaNaoMudar(deGraca({ outroEmAndamento: true }), null, 'forma')).toMatchObject({ motivo: 'dois_pedidos' });
    expect(motivoParaNaoMudar(deGraca())).toBeNull();
    expect(visaoDoPedidoFeito(deGraca(), 'em produção', null)).toMatchObject({ podeMudar: true, podeMudarPagamento: false, motivoPagamento: 'sem_custo' });
  });

  it('algo à parte no pedido sem custo: a confirmação pergunta como pagar — só com valor a pagar e quando o atendente pode gravar', () => {
    expect(perguntaAFormaDepois(deGraca())).toBe(true);
    expect(perguntaAFormaDepois(pedido())).toBe(false); // já tem a forma dele
    expect(perguntaAFormaDepois(deGraca({ mudaForma: false }))).toBe(false); // a forma é com a equipe
    expect(perguntaAFormaDepois(deGraca({ lojaSemVersaoDoTipo: true }))).toBe(false);
    const feito = textoDoFeito('57', 7, null);
    expect(comAPerguntaDaForma(feito, true, 7)).toBe(`${feito}\n\nAgora tem um valor a pagar: como você quer pagar?`);
    expect(comAPerguntaDaForma(feito, undefined, 7)).toBe(feito);
    for (const nada of [0, '0.00', 0.004, null, undefined]) expect(comAPerguntaDaForma(feito, true, nada)).toBe(feito);
  });

  it('o que a IA vê: podeMudarPagamento com o jeito de pedir; o pago diz o motivo', () => {
    const v: any = visaoDoPedidoFeito(pedido(), 'em produção', null);
    expect(v.podeMudarPagamento).toBe(true);
    expect(v.comoMudarPagamento).toContain('acao = pedido_pagamento');
    expect(v.comoMudarPagamento).toContain('"cartão 30 + dinheiro"');
    const pago: any = visaoDoPedidoFeito(pedido({ pagoAntes: true, quitado: true }), 'em produção', null);
    expect(pago.podeMudarPagamento).toBe(false);
    expect(pago.comoMudarPagamento).toBeUndefined();
  });

  it('os textos: a linha, a conferência (sem trava), a pergunta do troco da parte em dinheiro, o feito, a decisão e o recado', () => {
    expect(linhasDaMudanca(forma())).toEqual(['💳 Pagamento: Dinheiro (troco para R$ 50,00) → Cartão (maquininha)']);
    const conf = textoDaConferenciaDaForma('57', forma(), 45, { naRua: false });
    expect(conf).toContain('Mudança no pedido nº 57');
    expect(conf).toContain('Total: R$ 45,00 (não muda)');
    expect(conf).toContain('O entregador leva a maquininha.');
    expect(conf).not.toContain('aviso o entregador');
    expect(textoDaConferenciaDaForma('57', forma(), 45, { naRua: true })).toContain('O pedido já saiu: aviso o entregador pelo app.');
    const dividida = forma({
      partes: [
        { forma: 'entrega', meio: 'cartao', valor: 25 },
        { forma: 'entrega', meio: 'dinheiro', valor: 20 },
      ],
      para: 'Cartão (maquininha) R$ 25,00 + Dinheiro R$ 20,00',
    });
    expect(parteEmDinheiro(dividida)).toEqual({ forma: 'entrega', meio: 'dinheiro', valor: 20 });
    expect(parteEmDinheiro(forma())).toBeNull();
    expect(textoDaPerguntaDoTrocoDaForma('57', dividida, 45)).toContain('Vai pagar R$ 20,00 em dinheiro: precisa de troco para quanto?');
    expect(textoDaPerguntaDoTrocoDaForma('57', dividida, 45, { naoCobre: 10 })).toContain('O troco para R$ 10,00 não cobre os R$ 20,00 em dinheiro.');
    expect(opcoesDoTroco(20)).toEqual(['R$ 50', 'R$ 100', 'Não preciso de troco']);
    expect(textoDoFeitoDaForma('57', forma())).toBe('✅ Pronto! O pagamento do pedido nº 57 agora é Cartão (maquininha). O entregador leva a maquininha.');
    expect(textoDoFeitoDaForma('57', forma(), { recado: 'foi' })).toContain('Avisei o entregador pelo app.');
    expect(textoDoFeitoDaForma('57', forma(), { recado: 'nao_foi' })).toContain('a equipe avisa');
    expect(textoDaDecisao('57', 'aplicada', { op: forma() })).toBe('✅ A loja confirmou: o pagamento do pedido nº 57 agora é Cartão (maquininha). O entregador leva a maquininha.');
    expect(textoDoRecadoDaForma('57', forma())).toBe('O pagamento do pedido nº 57 mudou: Cartão (maquininha). Leve a maquininha.');
    expect(textoDaRecusaDaForma('57', 'PAGO_ONLINE', 'x')).toContain('não precisa pagar de novo');
    expect(textoDaRecusaDaForma('57', 'SOMA_DAS_FORMAS', 'A soma das formas (R$ 40,00) não fecha')).toBe('A soma das formas (R$ 40,00) não fecha');
  });

  // ERR-1460 (a 27ª rodada da avaliação do atendente, B15): na retirada não há entregador.
  it('ERR-1460: na retirada, nenhum texto da forma diz "o entregador leva a maquininha"; o Pix cancelado diz "na retirada"', () => {
    const naLoja = forma({ retirada: true });
    expect(entregadorLevaAMaquininha(forma())).toBe(true);
    expect(entregadorLevaAMaquininha(naLoja)).toBe(false);
    const conf = textoDaConferenciaDaForma('5', naLoja, 31.9, { naRua: false });
    expect(conf).toContain('💳 Pagamento: Dinheiro (troco para R$ 50,00) → Cartão (maquininha)');
    expect(conf).not.toContain('entregador');
    expect(textoDoFeitoDaForma('5', naLoja)).toBe('✅ Pronto! O pagamento do pedido nº 5 agora é Cartão (maquininha).');
    expect(textoDaDecisao('5', 'aplicada', { op: naLoja })).toBe('✅ A loja confirmou: o pagamento do pedido nº 5 agora é Cartão (maquininha).');
    const doPix = forma({ retirada: true, doPix: true, de: 'Pix' });
    expect(textoDoFeitoDaForma('5', doPix)).toBe('✅ Pronto! Cancelei o Pix do pedido nº 5: o pagamento agora é Cartão (maquininha), na retirada, e o pedido já foi para a loja.');
  });

  it('P1b: o Pix agora — só na loja, com "O robô cobra no Pix" e sem outro Pix esperando; a conferência com "Mando o Pix?"', () => {
    expect(motivoDoPixAgora(pedido({ cobraNoPix: true }))).toBeNull();
    expect(motivoDoPixAgora(pedido({ cobraNoPix: false }))).toMatchObject({ motivo: 'pix_agora', chamaEquipe: true });
    expect(motivoDoPixAgora(pedido({ cobraNoPix: true, status: 'despachado' }))).toMatchObject({ motivo: 'pix_na_rua', chamaEquipe: false });
    expect(motivoDoPixAgora(pedido({ cobraNoPix: true, pixDoAdicionalAberto: true }))).toMatchObject({ motivo: 'pix_aberto' });
    // um Pix esperando: nenhuma outra mudança (itens ou forma) entra no meio
    expect(motivoParaNaoMudar(pedido({ pixDoAdicionalAberto: true }))).toMatchObject({ motivo: 'pix_aberto', chamaEquipe: false });
    expect(motivoParaNaoMudar(pedido({ pixDoAdicionalAberto: true }), null, 'forma')).toMatchObject({ motivo: 'pix_aberto' });
    const conf = textoDaConferenciaDaForma('57', forma({ partes: [], pix: 45, para: 'Pix', maquininha: false }), 45, { naRua: false });
    expect(conf).toContain('💳 Pagamento: Dinheiro (troco para R$ 50,00) → Pix');
    expect(conf).toContain('Eu te mando um Pix de R$ 45,00. Ele vale 10 minutos: se não for pago a tempo, o pedido continua como estava, para pagar na entrega.');
    expect(conf.endsWith('Mando o Pix? 👇')).toBe(true);
    // o que a IA vê: com o Pix agora liberado, o jeito de pedir inclui o Pix
    expect((visaoDoPedidoFeito(pedido({ cobraNoPix: true }), 'em produção', null) as any).comoMudarPagamento).toContain('o PIX AGORA');
    expect((visaoDoPedidoFeito(pedido({ cobraNoPix: false }), 'em produção', null) as any).comoMudarPagamento).toContain('O Pix agora é com a equipe.');
  });

  it('P1b-2 (FP-3): o Pix ainda não pago vira pagamento na entrega — só com o Pix cancelável; outra mudança espera o Pix', () => {
    const noPix = (o: Partial<PedidoFeito> = {}) => pedido({ status: 'novo', pixAguardando: true, pixCancelavel: true, quitado: true, ...o });
    // a forma: muda (mesmo "novo" e com o Pix pré-pago nas parcelas, que pareceria quitado)
    expect(motivoParaNaoMudar(noPix(), null, 'forma')).toBeNull();
    // o banco que não deixa cancelar (PagBank, Rede): a equipe — o Pix antigo pago depois cobraria em dobro
    expect(motivoParaNaoMudar(noPix({ pixCancelavel: false }), null, 'forma')).toMatchObject({ motivo: 'pix_sem_cancelar', chamaEquipe: true });
    // o ajuste desligado e dois pedidos continuam valendo
    expect(motivoParaNaoMudar(noPix({ mudaForma: false }), null, 'forma')).toMatchObject({ motivo: 'forma_desligado' });
    expect(motivoParaNaoMudar(noPix({ outroEmAndamento: true }), null, 'forma')).toMatchObject({ motivo: 'dois_pedidos' });
    // os itens: não está "chegando" — espera o Pix
    expect(motivoParaNaoMudar(noPix())).toMatchObject({ motivo: 'pix_esperando', chamaEquipe: false });
    expect(motivoParaNaoMudar(noPix())!.mensagem).toContain('está esperando o pagamento do Pix');
    expect(motivoParaNaoMudar(pedido({ status: 'novo' }))).toMatchObject({ motivo: 'chegando' });
    // o que a IA vê
    const v: any = visaoDoPedidoFeito(noPix(), 'esperando o pagamento', null);
    expect(v.podeMudarPagamento).toBe(true);
    expect(v.comoMudarPagamento).toContain('ainda NÃO FOI PAGO');
    expect(v.comoMudarPagamento).toContain('cancela o Pix no banco');
    // os textos
    const op = forma({ de: 'Pix', para: 'Dinheiro (troco para R$ 100,00)', partes: [{ forma: 'entrega', meio: 'dinheiro', valor: 45 }], maquininha: false, doPix: true });
    const conf = textoDaConferenciaDaForma('57', op, 45, { naRua: false });
    expect(conf).toContain('💳 Pagamento: Pix → Dinheiro (troco para R$ 100,00)');
    expect(conf).toContain('O Pix do pedido fica cancelado (não dá mais para pagar por ele) e o pedido vai para a loja.');
    expect(conf.endsWith('Confere a mudança 👇')).toBe(true);
    expect(textoDoFeitoDaForma('57', op)).toBe(
      '✅ Pronto! Cancelei o Pix do pedido nº 57: o pagamento agora é Dinheiro (troco para R$ 100,00), na entrega, e o pedido já foi para a loja.',
    );
    expect(textoDoFeitoDaForma('57', { ...op, maquininha: true } as OperacaoDoRobo)).toContain('O entregador leva a maquininha.');
    expect(textoDoPixNaTroca('57', 'ja_pago')).toBe('O Pix do pedido nº 57 já caiu ✅ Não precisa pagar na entrega: o pedido já foi para a loja.');
    expect(textoDoPixNaTroca('57', 'cancelado')).toContain('foi cancelado porque o Pix não foi pago a tempo');
    expect(textoDoPixNaTroca('57', 'sem_resposta')).toContain('nada mudou: o Pix continua valendo');
  });

  it('a mudança da conversa com a forma (lerMudanca) volta como foi gravada', () => {
    const m = { id: 'm1', pedidoId: 'p1', numero: '57', op: forma(), trocoPara: 50, criadaEm: '2026-12-01T22:00:00.000Z' };
    expect(lerMudanca(JSON.parse(JSON.stringify(m)))).toEqual(m);
  });
});

// A linha da IA antes da conferência da mudança (aprovada pelo dono em 03/12/2026 — "cara de formulário", C4/C5/C6/C14).
describe('a frase da IA antes da conferência da mudança (abertura)', () => {
  it('só as mudanças que mandam a conferência na hora; endereço e virar entrega pedem o endereço antes', () => {
    // As seis que a ferramenta e as instruções nomeiam, com os outros nomes que a IA usa para elas (ACOES_DA_MUDANCA).
    for (const dentro of ['pedido_por', 'pedido_tirar', 'pedido_trocar', 'pedido_observacao', 'pedido_pagamento', 'pedido_virar_retirada', 'virar_retirada', 'pedido_adicionar'])
      expect(ACOES_COM_ABERTURA).toContain(dentro);
    for (const fora of [...ACOES_DA_MUDANCA.endereco, ...ACOES_DA_MUDANCA.entrega, ...ACOES_DA_MUDANCA.troco, ...ACOES_DA_MUDANCA.confirmar, ...ACOES_DA_MUDANCA.desistir, 'adicionar', 'cancelar_pedido_feito'])
      expect(ACOES_COM_ABERTURA).not.toContain(fora);
  });

  it('a frase curta passa como veio; espaços e quebras viram um espaço só', () => {
    expect(aberturaDaConferencia('Claro, Marina! Com o bebê dormindo, o entregador não buzina')).toBe('Claro, Marina! Com o bebê dormindo, o entregador não buzina');
    expect(aberturaDaConferencia('  Claro!\n\nVou ajustar   para você 😊 ')).toBe('Claro! Vou ajustar para você 😊');
  });

  it('o que a conferência já mostra ou não cabe na frase: nada sai (o bloco vai sozinho, como antes)', () => {
    for (const v of [
      undefined,
      null,
      '',
      '   ',
      'a',
      42,
      { texto: 'Claro!' },
      'Claro! Fica R$ 57,00 agora', // valor
      'Pus 2 batatas', // número
      'Quer mais alguma coisa?', // pergunta
      'Veja em https://exemplo.com.br', // link
      'Veja em www.exemplo.com.br',
      'Pedi para a cozinha segurar', // a cozinha: a linha da trava já fala dela
      'Claro! OPCOES: Pode alterar | Deixar como estava', // botões
      'x'.repeat(MAX_LETRAS_DA_ABERTURA + 1),
    ])
      expect(aberturaDaConferencia(v)).toBeNull();
    expect(aberturaDaConferencia('x'.repeat(MAX_LETRAS_DA_ABERTURA))).toBe('x'.repeat(MAX_LETRAS_DA_ABERTURA));
  });

  it('a frase vai em cima do bloco, com uma linha em branco; sem frase, o bloco fica igual', () => {
    const bloco = ['Mudança no pedido nº 57', '➕ 1 Batata — R$ 12,00', 'Total: R$ 45,00 → R$ 57,00', '', 'Confere a mudança 👇'].join('\n');
    expect(comAbertura('Claro, Marina!', bloco)).toBe(`Claro, Marina!\n\n${bloco}`);
    expect(comAbertura(null, bloco)).toBe(bloco);
    expect(comAbertura(undefined, bloco)).toBe(bloco);
    expect(comAbertura('', bloco)).toBe(bloco);
  });
});
