import { type BaseDaDevolucao, lerDescontos } from '../pedido-alterado/devolucao-pix';
import {
  type OperacaoDoRobo,
  type PedidoFeito,
  contaDaMudanca,
  devolucaoDaMudanca,
  motivoParaNaoMudar,
  LIMITE_DO_BOTAO,
  OPCAO_DEIXAR,
  OPCAO_TIRAR_E_DEVOLVER,
  opcaoDeDevolver,
  opcoesDaConferenciaPelaDevolucao,
  oQueSaiDaMudanca,
  saidaDoPedido,
  textoDaConferenciaPelaDevolucao,
  textoDaRecusaDaGravacao,
  vaiPelaDevolucao,
  visaoDoPedidoFeito,
} from './robo-mudanca';

// O ATENDENTE TIRA O ITEM DO PEDIDO PAGO NO PIX E DEVOLVE SÓ O VALOR DELE (mig 557 — `mockups/regem-estorno-parcial-pix.html`,
// vista "No WhatsApp"): quando a mudança vai pela devolução, a conta que o cliente confere e quando ela fica com a equipe.

const base = (o: Partial<BaseDaDevolucao> = {}): BaseDaDevolucao => ({
  ligado: true,
  pagoNoPix: true,
  provedor: 'mercadopago',
  canal: 'cardapio',
  status: 'confirmado',
  comNota: false,
  comAdicionalPix: false,
  lojaSemVersao: false,
  descontos: lerDescontos([]),
  descontoRestanteCent: 0,
  itensCent: 7900,
  limites: [],
  ...o,
});

/** O pedido do protótipo: 2 X-Bacon (R$ 32) + 1 Batata (R$ 15) = R$ 79, pago no Pix do cardápio. */
const pedido = (o: Partial<PedidoFeito> = {}): PedidoFeito => ({
  id: 'p1',
  numero: '123',
  status: 'confirmado',
  tipo: 'retirada',
  total: 79,
  trocoPara: null,
  trocoPossivel: false,
  pagoAntes: true,
  pagoNoPix: true,
  cobraNoPix: false,
  pixDoAdicionalAberto: false,
  comNota: false,
  agendado: false,
  lojaSemVersaoDoTipo: false,
  endereco: { rua: '', numero: '', bairro: '', referencia: null },
  taxaEntrega: 0,
  mudancaPendente: false,
  desligado: false,
  mudaForma: true,
  quitado: true,
  outroEmAndamento: false,
  lojaSemVersao: false,
  itens: [
    { linha: 1, comandaItemId: 'ci1', produtoId: 'xb', variacaoId: null, opcaoIds: [], descricao: 'X-Bacon', quantidade: 2, precoUnitario: 32, observacao: null, pronto: false },
    { linha: 2, comandaItemId: 'ci2', produtoId: 'bt', variacaoId: null, opcaoIds: [], descricao: 'Batata', quantidade: 1, precoUnitario: 15, observacao: null, pronto: true },
  ],
  devolucao: base(),
  ...o,
});

const sai = { comandaItemId: 'ci1', descricao: 'X-Bacon', quantidade: 2, precoUnitario: 32 };
const entraXb = (q: number, o: any = {}) => ({ produtoId: 'xb', variacaoId: null, complementos: [], quantidade: q, observacao: null, descricao: 'X-Bacon', precoUnitario: 32, ...o });
/** "Tira um X-Bacon": a linha de 2 vira 1 (o "tirar parcial" = trocar pela mesma coisa com menos). */
const tirarUmXb: OperacaoDoRobo = { tipo: 'trocar', sai, entra: entraXb(1) };
const tirarOsDoisXb: OperacaoDoRobo = { tipo: 'tirar', sai };
const tirarBatata: OperacaoDoRobo = { tipo: 'tirar', sai: { comandaItemId: 'ci2', descricao: 'Batata', quantidade: 1, precoUnitario: 15 } };

const linhaPaga = (o: any = {}) => ({
  total: '79.00',
  taxaEntrega: '0.00',
  pago: true,
  pagamentos: [{ rotulo: 'Pix', valor: 79, prepago: true }],
  trocoPara: null,
  ...o,
});

describe('saidaDoPedido — a régua do "só tira" (a mesma da gravação)', () => {
  it('tirar a linha inteira e tirar parte da quantidade', () => {
    expect(saidaDoPedido(pedido(), tirarOsDoisXb)).toBe(true);
    expect(saidaDoPedido(pedido(), tirarUmXb)).toBe(true);
  });
  it('trocar por outro produto, por outro preço, pela mesma quantidade ou pôr: não', () => {
    expect(saidaDoPedido(pedido(), { tipo: 'trocar', sai, entra: entraXb(1, { produtoId: 'cb', descricao: 'X-Salada' }) })).toBe(false);
    expect(saidaDoPedido(pedido(), { tipo: 'trocar', sai, entra: entraXb(1, { precoUnitario: 30 }) })).toBe(false);
    expect(saidaDoPedido(pedido(), { tipo: 'trocar', sai, entra: entraXb(2) })).toBe(false);
    expect(saidaDoPedido(pedido(), { tipo: 'por', entra: entraXb(1) })).toBe(false);
    expect(saidaDoPedido(pedido(), null)).toBe(false);
  });
});

describe('devolucaoDaMudanca e vaiPelaDevolucao', () => {
  it('sem cupom: tirar um X-Bacon devolve R$ 32,00', () => {
    expect(devolucaoDaMudanca(pedido(), tirarUmXb)).toEqual({ ok: true, valorCent: 3200, descontoCent: 0 });
    expect(vaiPelaDevolucao(pedido(), tirarUmXb)).toBe(true);
  });

  it('cupom de R$ 7,90 (10%): tirar um X-Bacon devolve R$ 28,80', () => {
    const p = pedido({ devolucao: base({ descontoRestanteCent: 790 }) });
    expect(devolucaoDaMudanca(p, tirarUmXb)).toEqual({ ok: true, valorCent: 2880, descontoCent: 320 });
  });

  it('desligado, sem a base, não pago no Pix ou não pago: não vai pela devolução', () => {
    expect(vaiPelaDevolucao(pedido({ devolucao: base({ ligado: false }) }), tirarUmXb)).toBe(false);
    expect(vaiPelaDevolucao(pedido({ devolucao: null }), tirarUmXb)).toBe(false);
    expect(vaiPelaDevolucao(pedido({ pagoNoPix: false }), tirarUmXb)).toBe(false);
    expect(vaiPelaDevolucao(pedido({ pagoAntes: false }), tirarUmXb)).toBe(false);
  });
});

describe('motivoParaNaoMudar com a devolução ligada', () => {
  it('tirar item não pronto do pedido pago no Pix: o atendente faz', () => {
    expect(motivoParaNaoMudar(pedido(), tirarUmXb)).toBeNull();
    // Sem a operação ainda (o "ver pedido"): pode.
    expect(motivoParaNaoMudar(pedido(), null, 'itens')).toBeNull();
  });

  it('desligado: como antes — o pedido pago vai para a equipe', () => {
    expect(motivoParaNaoMudar(pedido({ devolucao: null }), tirarUmXb)?.motivo).toBe('pago');
  });

  it('o item pronto não sai por aqui', () => {
    expect(motivoParaNaoMudar(pedido(), tirarBatata)?.motivo).toBe('item_pronto');
  });

  it('cashback, nota, dois Pix e o último item: o motivo de cada um', () => {
    expect(motivoParaNaoMudar(pedido({ devolucao: base({ descontos: lerDescontos([{ origem: 'cashback', valor: 5 }]) }) }), tirarUmXb)?.motivo).toBe(
      'devolucao_beneficio',
    );
    expect(motivoParaNaoMudar(pedido({ devolucao: base({ comNota: true }) }), tirarUmXb)?.motivo).toBe('nota');
    expect(motivoParaNaoMudar(pedido({ devolucao: base({ comAdicionalPix: true }) }), tirarUmXb)?.motivo).toBe('devolucao_dois_pix');
    const ultimo = motivoParaNaoMudar(pedido({ devolucao: base({ itensCent: 6400 }) }), tirarOsDoisXb);
    expect(ultimo).toEqual(expect.objectContaining({ motivo: 'devolucao_ultimo_item', chamaEquipe: false }));
  });

  it('PÔR item no pedido pago (sem o Pix do adicional ligado) continua com a equipe', () => {
    expect(motivoParaNaoMudar(pedido(), { tipo: 'por', entra: entraXb(1) })?.motivo).toBe('pago');
  });
});

describe('a conferência que o cliente vê', () => {
  it('a conta do total pela devolução (a mesma da gravação)', () => {
    expect(contaDaMudanca(linhaPaga(), tirarUmXb, undefined, { devolvidoNoPix: 32 })).toEqual({ ok: true, total: 47, aReceber: 0, troco: null });
    expect(contaDaMudanca(linhaPaga({ total: '71.10', pagamentos: [{ rotulo: 'Pix', valor: 71.1, prepago: true }] }), tirarUmXb, undefined, { devolvidoNoPix: 28.8 })).toEqual(
      expect.objectContaining({ ok: true, total: 42.3 }),
    );
  });

  it('o texto: o que sai, a parte do cupom, o que volta, o total e para onde vai', () => {
    const t = textoDaConferenciaPelaDevolucao('123', tirarUmXb, 71.1, 42.3, { valorCent: 2880, descontoCent: 320 });
    expect(t).toContain('Mudança no pedido nº 123');
    expect(t).toContain('➖ 1 X-Bacon — R$ 32,00');
    expect(t).toContain('parte do cupom: − R$ 3,20');
    expect(t).toContain('💠 Volta para você no Pix: R$ 28,80');
    expect(t).toContain('para a mesma conta que pagou o Pix');
    const semCupom = textoDaConferenciaPelaDevolucao('123', tirarUmXb, 79, 47, { valorCent: 3200, descontoCent: 0 });
    expect(semCupom).not.toContain('parte do cupom');
  });

  it('o botão mostra o valor que volta quando cabe no WhatsApp (até 20 letras), e há a saída "deixar"', () => {
    expect(LIMITE_DO_BOTAO).toBe(20);
    expect(OPCAO_TIRAR_E_DEVOLVER.length).toBeLessThanOrEqual(LIMITE_DO_BOTAO);
    expect(opcoesDaConferenciaPelaDevolucao(3200)).toEqual(['Devolver R$ 32,00', OPCAO_DEIXAR]);
    expect(opcaoDeDevolver(2880)).toBe('Devolver R$ 28,80');
    // "Devolver R$ 1.234,56" tem 20 letras: ainda cabe.
    expect(opcaoDeDevolver(123456)).toBe('Devolver R$ 1.234,56');
    // Com 21 letras não cabe: o botão volta ao "Tirar e devolver" (o valor segue no texto da conferência).
    expect(opcaoDeDevolver(1234567)).toBe(OPCAO_TIRAR_E_DEVOLVER);
    // Valor sem sentido nunca vira botão com valor.
    for (const v of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) expect(opcaoDeDevolver(v)).toBe(OPCAO_TIRAR_E_DEVOLVER);
    for (const v of [1, 99, 3200, 99999, 123456, 1234567]) {
      for (const o of opcoesDaConferenciaPelaDevolucao(v)) expect(o.length).toBeLessThanOrEqual(LIMITE_DO_BOTAO);
    }
  });

  it('o que sai, para a frase do "Pronto": a linha inteira ou a parte da quantidade', () => {
    expect(oQueSaiDaMudanca(tirarOsDoisXb)).toBe('2 X-Bacon');
    expect(oQueSaiDaMudanca(tirarUmXb)).toBe('1 X-Bacon');
    expect(oQueSaiDaMudanca({ tipo: 'por', entra: entraXb(1) })).toBeNull();
  });
});

// ERR-1537 (pedido nº 84, 06/12/2026): com o Pix do item novo ligado, o pedido pago no Pix em que tirar não vai pela devolução
// caía no "só pôr" com "Tirar ou trocar item deste pedido é com a equipe." — sem o motivo, e a IA inventou um ("já está em
// produção"). Agora o ver_pedido leva o motivo da gravação (o `motivoDaBase`), com a ordem de não acrescentar outro.
describe('o ver_pedido do pedido em que só dá para pôr: o motivo de tirar ser com a equipe', () => {
  const soPor = (o: Partial<PedidoFeito>) => visaoDoPedidoFeito(pedido({ cobraNoPix: true, ...o }), 'em produção', null) as any;

  it('o pedido nº 84: a devolução ligada e o servidor da loja antigo — o motivo da gravação, e nada de "produção"', () => {
    const p = pedido({ cobraNoPix: true, devolucao: base({ lojaSemVersao: true }) });
    const v = soPor({ devolucao: base({ lojaSemVersao: true }) });
    expect(v).toMatchObject({ podeMudar: true, soPor: true, motivoTirar: 'loja_sem_versao' });
    expect(v.comoMudar).toMatch(/dá só para PÔR item/);
    expect(v.comoMudar).toContain('"A devolução do pedido nº 123 é feita pela equipe da loja."');
    expect(v.comoMudar).toContain('sem acrescentar outro');
    expect(v.comoMudar).toContain('OPCOES: Sim, quero ajuda | Não, obrigado');
    expect(v.comoMudar).not.toMatch(/produ[çc][ãa]o/i);
    // A mesma frase que a mexer_no_pedido responderia ao tirar.
    expect(motivoParaNaoMudar(p, tirarUmXb)).toMatchObject({ motivo: 'loja_sem_versao', mensagem: 'A devolução do pedido nº 123 é feita pela equipe da loja.' });
  });

  it('a devolução desligada (ou sem a base): o motivo de ela estar desligada', () => {
    for (const devolucao of [base({ ligado: false }), null]) {
      const v = soPor({ devolucao });
      expect(v).toMatchObject({ soPor: true, motivoTirar: 'devolucao_desligada' });
      expect(v.comoMudar).toContain('"O pedido nº 123 já foi pago no Pix: para tirar um item e devolver o valor, alguém da equipe ajuda."');
    }
  });

  it('dois Pix e cashback: o motivo de cada um', () => {
    expect(soPor({ devolucao: base({ comAdicionalPix: true }) })).toMatchObject({ soPor: true, motivoTirar: 'devolucao_dois_pix' });
    const cashback = soPor({ devolucao: base({ descontos: lerDescontos([{ origem: 'cashback', valor: 5 }]) }) });
    expect(cashback).toMatchObject({ soPor: true, motivoTirar: 'devolucao_beneficio' });
    expect(cashback.comoMudar).toContain('usou cashback');
  });

  it('a devolução ligada e sem motivo: tirar vai pela devolução, sem o "só pôr"', () => {
    const v = soPor({});
    expect(v.soPor).toBeUndefined();
    expect(v.motivoTirar).toBeUndefined();
    expect(v.comoMudar).toContain('TIRAR item');
  });
});

describe('a recusa da gravação', () => {
  it('o valor mudou: nada saiu, o atendente confere de novo (sem chamar a equipe)', () => {
    expect(textoDaRecusaDaGravacao('123', 'VALOR_DA_DEVOLUCAO')).toEqual(expect.objectContaining({ motivo: 'devolucao_mudou', chamaEquipe: false }));
  });
  it('a devolução não vale mais: a equipe', () => {
    expect(textoDaRecusaDaGravacao('123', 'DEVOLUCAO_PIX')).toEqual(expect.objectContaining({ motivo: 'devolucao_equipe', chamaEquipe: true }));
  });
});
