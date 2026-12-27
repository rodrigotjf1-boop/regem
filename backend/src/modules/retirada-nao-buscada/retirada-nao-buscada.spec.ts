import {
  ajusteDaLinha,
  AJUSTE_DA_RETIRADA_PADRAO as PADRAO,
  chaveDoCliente,
  classeDe,
  conferirPrazos,
  lerAjusteDaRetirada,
  lerMotivo,
  lerResposta,
  recusaDaRetirada,
  situacaoDe,
  textoDaResposta,
  textoDoAviso,
  textoDoCaso,
} from './retirada-nao-buscada';

// A RETIRADA QUE NINGUÉM BUSCA (mig 629): os ajustes, a conta de quem não busca, a resposta do cliente e os textos.
describe('retirada que ninguém busca (regras)', () => {
  it('os ajustes: só os campos que vieram, cada um dentro da lista; o liga e desliga só com booleano', () => {
    expect(lerAjusteDaRetirada(undefined)).toEqual({});
    expect(lerAjusteDaRetirada({ avisaCliente: true, prazo1Min: 15, contaDe: 'pronto' })).toEqual({ avisaCliente: true, prazo1Min: 15, contaDe: 'pronto' });
    for (const torto of [{ avisaCliente: 'sim' }, { bloqueia: 1 }, { prazo1Min: 11 }, { prazo1Min: '10' }, { prazo2Min: 0 }, { contaDe: 'entrada' }, { bloqueiaCom: 1 }])
      expect(() => lerAjusteDaRetirada(torto)).toThrow();
    expect(() => conferirPrazos({ prazo1Min: 20, prazo2Min: 20 })).toThrow('maior');
    // sem linha, ou com um par de prazos que não vale: o padrão
    expect(ajusteDaLinha(null)).toEqual(PADRAO);
    expect(ajusteDaLinha({ retirada_prazo1_min: 30, retirada_prazo2_min: 20 })).toMatchObject({ prazo1Min: 10, prazo2Min: 20 });
  });

  it('1 = atenção, 2 = alerta, 3 = bloqueado; com o bloqueio desligado, o terceiro fica em alerta', () => {
    const liga = { bloqueia: true, bloqueiaCom: 3 };
    expect([0, 1, 2, 3, 4].map((n) => classeDe(n, liga))).toEqual([null, 'atencao', 'alerta', 'bloqueado', 'bloqueado']);
    expect([1, 2, 3].map((n) => classeDe(n, { bloqueia: false, bloqueiaCom: 3 }))).toEqual(['atencao', 'alerta', 'alerta']);
    // a decisão de uma pessoa vence a conta
    const d = { situacao: 'bloqueado' as const, motivo: 'trote', em: '2026-12-26T12:00:00Z', porNome: 'Ana' };
    expect(situacaoDe(0, d, PADRAO)).toMatchObject({ classe: 'bloqueado', aMao: true, motivo: 'trote' });
  });

  it('quem é o cliente: a central do iFood e o número virtual da 99 são de muitos, e não contam para ninguém (V161)', () => {
    const da99 = (phone: string, virtual: string) => ({ canal: '99food', clienteTelefone: phone, raw: { receive_address: { phone, virtual_phone_number: virtual, calling_code: '+55' } } });
    expect(chaveDoCliente({ canal: 'cardapio', clienteTelefone: '+55 (21) 98765-4321' })).toBe('21987654321');
    expect(chaveDoCliente({ canal: 'anotaai', clienteTelefone: '2133334444' })).toBe('2133334444');
    for (const canal of ['ifood', 'anotaai', 'cardapio', 'manual'])
      for (const central of ['0800 200 1234', '08007001234', '4004-1234', '0300 789 1234']) expect(chaveDoCliente({ canal, clienteTelefone: central })).toBeNull();
    expect(chaveDoCliente({ canal: 'ifood', clienteTelefone: '21987654321' })).toBeNull();
    expect(chaveDoCliente(da99('02123456789', '02123456789'))).toBeNull();
    expect(chaveDoCliente(da99('21987654321', '02123456789'))).toBe('21987654321');
    expect(chaveDoCliente({ canal: 'canal_novo', clienteTelefone: '21987654321' })).toBeNull();
    expect(chaveDoCliente({ canal: 'cardapio', clienteTelefone: null })).toBeNull();
  });

  it('o bloqueado não retira, nem pagando antes (decisão do dono, mig 630); na loja que liga o ajuste, só no Pix; o motivo só para quem provou que o número é dele', () => {
    const o = { pagaAntes: false, provado: false, temPix: true, temEntrega: true };
    const bloqueado = { classe: 'bloqueado' as const };
    expect(PADRAO.bloqueadoPagaAntes).toBe(false);
    // a linha sem o valor (a coluna que ainda não chegou à loja) também não abre
    expect([undefined, null, false, true].map((v) => ajusteDaLinha({ retirada_bloqueado_paga_antes: v }).bloqueadoPagaAntes)).toEqual([false, false, false, true]);
    for (const pagaAntes of [true, false])
      for (const temPix of [true, false])
        expect(recusaDaRetirada(bloqueado, PADRAO, { ...o, pagaAntes, temPix })).toMatchObject({ code: 'RETIRADA_INDISPONIVEL', message: expect.not.stringContaining('Pix') });
    const LIGADO = { bloqueadoPagaAntes: true };
    expect(recusaDaRetirada({ classe: 'alerta' }, PADRAO, o)).toBeNull();
    for (const temPix of [true, false]) expect(recusaDaRetirada(bloqueado, LIGADO, { ...o, pagaAntes: true, temPix })).toBeNull(); // já pago: não depende do Pix da loja
    const noSite = recusaDaRetirada(bloqueado, LIGADO, o)!;
    expect(noSite.code).toBe('RETIRADA_PAGAR_ANTES');
    expect(noSite.message).not.toContain('não foram buscados');
    for (const a of [LIGADO, PADRAO]) expect(recusaDaRetirada(bloqueado, a, { ...o, provado: true })!.message).toContain('não foram buscados');
    // a loja que ligou o ajuste e não tem Pix, e a que não ligou: nem pagando
    for (const r of [recusaDaRetirada(bloqueado, LIGADO, { ...o, temPix: false }), recusaDaRetirada(bloqueado, PADRAO, { ...o, pagaAntes: true })])
      expect(r).toMatchObject({ code: 'RETIRADA_INDISPONIVEL', message: expect.stringContaining('pedir para entregar') });
    expect(recusaDaRetirada(bloqueado, PADRAO, { ...o, temPix: false, temEntrega: false })!.message).not.toContain('entregar');
  });

  it('a resposta do cliente: o botão e a frase curta; a pergunta e o prazo maior vão para o atendente', () => {
    expect(lerResposta('Estou a caminho', 'retirada:a_caminho')).toBe('a_caminho');
    expect(lerResposta('qualquer', 'retirada:nao_vou')).toBe('nao_vou');
    // o botão do modelo da Meta volta só com o texto
    expect(lerResposta('Não vou buscar')).toBe('nao_vou');
    for (const s of ['Tô indo', 'já estou chegando', 'chego em 5 min', 'Sim, estou a caminho']) expect([s, lerResposta(s)]).toEqual([s, 'a_caminho']);
    for (const s of ['chego em 40 minutos', 'tô indo, posso trocar a coca?', 'cancela por favor', 'oi', '', 'não vou conseguir buscar agora'])
      expect([s, lerResposta(s)]).toEqual([s, null]);
  });

  it('os textos: quem pagou não ouve que vai ser cancelado; o "#" do canal não dobra; pelo QR a resposta é escrita', () => {
    expect(textoDoAviso({ nome: 'Marina Souza', numero: '#46', ate: '20:45', pago: false })).toBe(
      'Oi, Marina! Seu pedido #46 está pronto e esperando você. Guardamos até as 20:45; depois disso ele vai ser cancelado. Já está vindo?',
    );
    const pago = textoDoAviso({ numero: 46, ate: '20:45', pago: true, semBotao: true });
    expect(pago).not.toMatch(/cancel/i);
    expect(pago).toContain('Responda "estou a caminho"');
    expect(textoDaResposta({ resposta: 'a_caminho', ate: '20:45', cheguei: true })).toContain('CHEGUEI');
    const caso = { numero: '46', minutos: 21, avisoSaiu: true, avisadoAs: '20:35', respondeu: null, pago: false, total: 'R$ 32,00', vezes: 2 };
    expect(textoDoCaso(caso)).toBe(
      'O pedido nº 46 está pronto há 21 min e ninguém veio buscar. Lembrado às 20:35, sem resposta. A pagar na loja: R$ 32,00. Já deixou 2 pedidos sem buscar.',
    );
    expect(textoDoCaso({ ...caso, avisoSaiu: false, vezes: 0 })).toContain('O aviso ao cliente não saiu.');
    expect(textoDoCaso({ ...caso, respondeu: 'nao_vou' })).toContain('não vai buscar');
  });

  it('o motivo da decisão é obrigatório e cabe numa linha', () => {
    expect(lerMotivo('  ligou \n e pediu  desculpas ')).toBe('ligou e pediu desculpas');
    for (const m of [undefined, '', 'ab', 'x'.repeat(201)]) expect(() => lerMotivo(m)).toThrow();
  });
});
