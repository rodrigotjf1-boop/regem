import { Logger } from '@nestjs/common';
import { FERRAMENTA_DOS_DADOS } from './atendente-ferramentas';
import { AtendenteFerramentasService } from './atendente-ferramentas.service';
import { ANOTOU, OsDadosNaVez, SO_OFERECEU, dizQueCuidouDosDados } from './os-dados-na-vez';
import { PedidoPelaConversaService } from '../dados-da-loja/pedido-pela-conversa.service';
import { anotado, foraDaqui, jaAnotado, oferecerOCardapio, perguntarOQue, perguntarSePode, sairDasOfertas, semAnotar } from '../dados-da-loja/pela-conversa';
import { linkDoCardapioDaLoja } from '../whatsapp/links-do-robo';

// O pedido sobre os dados dentro de uma resposta do atendente (fase CD4): quando ele cuidou disso, quando falta, e o que fica na memória.

const naVez = (o: Partial<ConstructorParameters<typeof OsDadosNaVez>[0]> = {}) => new OsDadosNaVez({ canal: 'whatsapp', provedor: 'cloud', fala: 'dados', ...o });
const depoisDaOferta = { consultas: [SO_OFERECEU] };
const usou = (v: OsDadosNaVez, dados: unknown, nome = FERRAMENTA_DOS_DADOS) => (v.aoUsar(nome, { ok: true, dados }), v);

describe('onde o atendente cuida dos dados', () => {
  it('no WhatsApp e no teste do WhatsApp; nos outros canais, a equipe continua sendo chamada na hora', () => {
    expect(naVez().pediu).toBe(true);
    expect(naVez({ provedor: 'evolution' }).pediu).toBe(true);
    expect(naVez({ canal: 'teste', provedor: 'evolution' }).pediu).toBe(true);
    for (const canal of ['direct', 'messenger', 'comentarios', 'chat', null] as const) expect([canal, naVez({ canal, provedor: 'instagram' }).pediu]).toEqual([canal, false]);
    expect(naVez({ canal: 'teste', provedor: 'instagram' }).pediu).toBe(false);
  });

  it('só a fala dos dados: quem passou mal e o menor de idade não esperam ferramenta nenhuma', () => {
    for (const fala of ['saude', 'menor', null] as const) expect([fala, naVez({ fala }).pediu]).toEqual([fala, false]);
  });

  it('a mensagem seguinte à oferta leva o lembrete; depois de anotado, não', () => {
    expect(naVez({ fala: null, ultimaVez: depoisDaOferta })).toMatchObject({ pediu: false, seguindo: true });
    expect(naVez({ fala: null, ultimaVez: depoisDaOferta }).dica).toContain('nada foi anotado ainda');
    expect(naVez({ fala: null, ultimaVez: { consultas: [ANOTOU] } })).toMatchObject({ seguindo: false, dica: '' });
    expect(naVez({ fala: null, ultimaVez: null }).dica).toBe('');
    expect(naVez({ canal: 'direct', fala: null, ultimaVez: depoisDaOferta }).seguindo).toBe(false);
  });
});

describe('quando a resposta não pode sair assim', () => {
  it('ninguém cuidou do pedido: falta, qualquer que seja o texto', () => {
    expect(naVez().falta('Claro! Quer ver o cardápio?')).toBe(true);
    expect(naVez().falta('')).toBe(true);
  });

  it('ofereceu, perguntou, anotou ou chamou a equipe: a resposta sai', () => {
    for (const r of [oferecerOCardapio(), perguntarOQue(), perguntarSePode('copia', 'cliente'), perguntarSePode('corrigir', 'cliente'), sairDasOfertas(), anotado('apagar'), jaAnotado('apagar')])
      expect([r.paraOCliente, usou(naVez(), r).falta(r.paraOCliente ?? '')]).toEqual([r.paraOCliente, false]);
    expect(usou(naVez(), { ok: true, id: 'caso-1' }, 'chamar_atendente').falta('Já passei os seus dados à equipe.')).toBe(false);
  });

  it('a ferramenta que não deu não conta, e a que falhou também não', () => {
    expect(usou(naVez(), foraDaqui()).falta('Certo!')).toBe(true);
    const v = naVez();
    v.aoUsar(FERRAMENTA_DOS_DADOS, { ok: false, dados: { erro: 'x' } });
    v.aoUsar('chamar_atendente', { ok: false, dados: { erro: 'x' } });
    expect(v.falta('Certo!')).toBe(true);
  });

  it('ofereceu o cardápio e disse que já anotou: falta', () => {
    expect(usou(naVez(), oferecerOCardapio()).falta('Combinado. Anotei o seu pedido. A loja confere que é você.')).toBe(true);
    expect(usou(naVez(), oferecerOCardapio()).falta('Pronto, os seus dados foram apagados.')).toBe(true);
  });

  it('na mensagem seguinte: "anotei" sem a ferramenta falta; o assunto que mudou, não', () => {
    const v = () => naVez({ fala: null, ultimaVez: depoisDaOferta });
    expect(v().falta('Anotei o seu pedido. A loja responde em até 15 dias.')).toBe(true);
    expect(usou(v(), anotado('apagar')).falta('Anotei o seu pedido. A loja responde em até 15 dias.')).toBe(false);
    expect(v().falta('Anotei 1 X-Bacon e 1 Coca. Mais alguma coisa?')).toBe(false);
    expect(v().falta('Certo, é só abrir o cardápio.')).toBe(false);
  });

  it('fora do assunto, nada disso olha a resposta', () => {
    expect(naVez({ fala: null }).falta('Anotei os seus dados de entrega.')).toBe(false);
  });
});

describe('a frase que afirma', () => {
  it.each([
    'Anotei o seu pedido sobre os dados.',
    'O seu pedido está anotado, e a loja responde em até 15 dias.',
    'Já apaguei o seu cadastro.',
    'Os seus dados foram excluídos.',
    'Encaminhei para a loja apagar os seus dados.',
  ])('conta: %s', (t) => expect(dizQueCuidouDosDados(t)).toBe(true));

  it.each([
    'Ainda não anotei nada sobre os seus dados. Posso anotar?',
    'Nada foi anotado sobre os seus dados.',
    'A loja apaga os seus dados e responde em até 15 dias.',
    'Anotei 2 X-Bacon.',
    'Passei o seu pedido para a cozinha.',
    '',
  ])('não conta: %s', (t) => expect(dizQueCuidouDosDados(t)).toBe(false));
});

describe('a ferramenta no executor do atendente', () => {
  const conversa = { instancia: '', phoneNumberId: '77', de: '5521900000000', nome: 'bru', cardapioToken: 'tok', ficha: 'a-ficha' };
  const executor = (servico: { pedir: (...a: unknown[]) => unknown } | null) => {
    const pecas = { get: (tipo: unknown) => (tipo === PedidoPelaConversaService ? (servico ?? falta()) : {}) };
    const s = new AtendenteFerramentasService(pecas as never);
    s.onApplicationBootstrap();
    return s;
  };
  const falta = (): never => {
    throw new Error('não está neste servidor');
  };

  it('leva ao serviço a ficha da conversa e só o que o cliente disse; na oferta, o link é o do cardápio da loja', async () => {
    const pedir = jest.fn(async (_c: unknown, d: { aLojaFaz: boolean }) => (d.aLojaFaz ? anotado('apagar') : oferecerOCardapio()));
    const s = executor({ pedir: pedir as never });
    const ditado = { quer: 'apagar', aLojaFaz: false, quem: 'cliente', nome: '' };
    const oferta = await s.executar(FERRAMENTA_DOS_DADOS, { ...ditado, telefone: '5521911112222', tenantId: 'outra' }, conversa);
    expect(oferta).toEqual({ ok: true, dados: { ...oferecerOCardapio(), link: linkDoCardapioDaLoja('tok') } });
    expect(pedir).toHaveBeenLastCalledWith({ instancia: '', phoneNumberId: '77', de: '5521900000000', nome: 'bru', ficha: 'a-ficha' }, ditado);
    expect(await s.executar(FERRAMENTA_DOS_DADOS, { ...ditado, aLojaFaz: true }, conversa)).toEqual({ ok: true, dados: anotado('apagar') });
  });

  it('sem o serviço, manda chamar a equipe; no chat do iFood e da 99, a ferramenta não serve', async () => {
    const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const s = executor(null);
    expect(s.estaPronto).toBe(true);
    expect(await s.executar(FERRAMENTA_DOS_DADOS, { quer: 'apagar', aLojaFaz: true, quem: 'cliente', nome: '' }, conversa)).toEqual({ ok: true, dados: semAnotar('indisponivel') });
    const noChat = { ...conversa, instancia: 'chat:11111111-2222-4333-8444-555555555555' };
    expect(await s.executar(FERRAMENTA_DOS_DADOS, {}, noChat)).toMatchObject({ ok: false });
    aviso.mockRestore();
  });
});

describe('o que fica', () => {
  it('o link do cardápio só quando a oferta o trouxe', () => {
    expect(usou(naVez(), { ...oferecerOCardapio(), link: 'https://app.exemplo.com/c/tok' }).linkDoCardapio).toBe('https://app.exemplo.com/c/tok');
    expect(usou(naVez(), perguntarOQue()).linkDoCardapio).toBeNull();
  });

  it('a oferta escrita sem o endereço ganha o link no fim, antes das opções; quem não ofereceu, não', () => {
    const link = 'https://app.exemplo.com/c/tok';
    const v = usou(naVez(), { ...oferecerOCardapio(), link });
    expect(v.comOLink('Toque em Sua conta, Perfil e Excluir conta.')).toBe(`Toque em Sua conta, Perfil e Excluir conta.\n${link}`);
    expect(v.comOLink('Toque em Excluir conta.\nOPCOES: Pelo cardápio | A loja faz')).toBe(`Toque em Excluir conta.\n${link}\nOPCOES: Pelo cardápio | A loja faz`);
    expect(v.comOLink(`Toque em Excluir conta: ${link}`)).toBe(`Toque em Excluir conta: ${link}`);
    expect(v.comOLink('Certo, a loja faz.')).toBe('Certo, a loja faz.');
    expect(usou(naVez(), perguntarOQue()).comOLink('Toque em Excluir conta.')).toBe('Toque em Excluir conta.');
  });

  it('a memória diz no que deu, e deixa as outras ferramentas como estão', () => {
    const consultas = ['consultar_loja', FERRAMENTA_DOS_DADOS];
    expect(usou(naVez(), oferecerOCardapio()).naMemoria(consultas)).toEqual(['consultar_loja', SO_OFERECEU]);
    expect(usou(usou(naVez(), oferecerOCardapio()), anotado('apagar')).naMemoria(consultas)).toEqual(['consultar_loja', ANOTOU]);
    expect(usou(naVez(), foraDaqui()).naMemoria(consultas)).toEqual(consultas);
    expect(naVez().naMemoria(['ver_pedido'])).toEqual(['ver_pedido']);
  });

  it('oferecer não mudou nada; anotar, sim', () => {
    expect(usou(naVez(), oferecerOCardapio()).mudouAlgo(FERRAMENTA_DOS_DADOS)).toBe(false);
    expect(usou(naVez(), anotado('apagar')).mudouAlgo(FERRAMENTA_DOS_DADOS)).toBe(true);
    expect(naVez().mudouAlgo('registrar_pedido')).toBe(true);
  });
});
