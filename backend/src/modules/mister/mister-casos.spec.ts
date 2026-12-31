import type { CasoParaAVoz } from '../atendimento/gestor-whatsapp.service';
import type { Rascunho } from '../atendimento/gestor-whatsapp-decisao';
import { areaDoAviso } from './mister-areas';
import {
  PROCEDIMENTO_DO_CASO, TEXTOS_DO_CASO, TIPOS_DA_CENTRAL, apresentacaoDoCaso, botoesDoCaso, casoDaChave, casoJaNoPedido, casosNoPedido, centralPelaConexao, chaveDoCaso, comoNaCentral,
  comoNoMister, idDoBotaoDoCaso, lerBotaoDoCaso, minutosParaOPin, nivelNoCartao, prazoDoCaso, semRespostaNoCaso, tituloDaOpcao,
} from './mister-avisos-da-central';
import { TIPOS_DE_AVISO, conferirRegras, destinosAceitos, tipoDoAviso } from './mister-avisos.regras';
import { escolhaTocada, marcaDoMotivo, mensagemDoCaso, pedidoDoCaso, perguntaDoPasso, rascunhoDoPedido, situacaoDoCaso } from './mister-casos';
import { decididaPorQuemPediu } from './mister-entrada.service';
import { MisterNumeroService, linhaDaLista } from './mister-numero.service';
import { AVISOS_OBRIGATORIOS } from './mister-travas';
import { passoDepoisDe } from '../atendimento/gestor-whatsapp-decisao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O caso da Central como o Mister o mostra e pergunta (PV2c). Nomes, falas e valores inventados.

const ID = '7f1f0c52-2a50-4d0c-9d1b-0a5a3f0c1d2e';
const AGORA = new Date('2026-12-30T23:30:00Z'); // 20:30 em Brasília
const CLIENTE = 'Joana P.';
const FALA = 'Veio sem o molho, quero meu dinheiro';

const caso = (o: Record<string, any> = {}, c: Partial<CasoParaAVoz> = {}): CasoParaAVoz => ({
  tenantId: 'a0000000-0000-4000-8000-000000000001',
  unidadeId: 'a0000000-0000-4000-8000-000000000002',
  loja: 'Loja Centro',
  tipo: 'decisao',
  limite: 10_000,
  encerrado: null,
  ...c,
  caso: {
    id: ID, tipo: 'disputa', canal: 'ifood', cliente: CLIENTE, pedidoNumero: '4521', mensagem: FALA, prazoEm: '2026-12-30T23:41:00Z', criadoEm: '2026-12-30T23:20:00Z', totalCentavos: 5890,
    detalhe: { disputa: { acao: 'REFUND', acaoAutomatica: 'ACCEPT_CANCELLATION', itens: [{ centavos: 1290 }], motivosParaAceitar: [] } },
    ...o,
  } as CasoParaAVoz['caso'],
});
const cancelamento99 = (motivos = ['preparing', 'prepared', 'courier taken']) =>
  caso({ tipo: 'cancelamento_99', canal: '99food', detalhe: { pedido99: { motivoDoCliente: FALA, motivosDeRecusa: motivos } } });
const doCardapio = () => caso({ tipo: 'cancelamento', canal: 'cardapio', prazoEm: null, detalhe: {} });
const semDono = (nivel: number | null = 2) =>
  caso({ tipo: 'erro', canal: 'whatsapp', prazoEm: null, nivel, sinais: [{ nivel: 2, texto: 'Diz que passou mal', chave: 'x' }], nivelIaMotivo: 'cliente irritado' }, { tipo: 'ninguem_pegou' });

describe('o que fica gravado no aviso (cartão, Histórico e modelo da Meta)', () => {
  it('a disputa: a loja, o que é, até quando, e o que acontece sozinho, com os dois botões', () => {
    const s = situacaoDoCaso(caso(), AGORA);
    expect(s).toMatchObject({
      tipo: 'caso_decisao', chave: `caso:${ID}`, titulo: 'Loja Centro · disputa do iFood no pedido 4521, responder até 20:41',
      dados: { chamadoId: ID, prazoEm: '2026-12-30T23:41:00.000Z', semResposta: 'às 20:41, o iFood aceita sozinho: cancela e o cliente recebe o valor de volta' },
    });
    expect(botoesDoCaso(s).map((b) => b.titulo)).toEqual(['Aceitar · R$ 12,90', 'Recusar', 'Ver o caso']);
    expect([prazoDoCaso(s), semRespostaNoCaso(s)]).toEqual(['2026-12-30T23:41:00.000Z', s.dados!.semResposta]);
  });

  it('nunca o nome do cliente, o que ele escreveu nem o porquê do nível', () => {
    for (const c of [caso(), cancelamento99(), doCardapio(), semDono(), semDono(null)]) {
      const gravado = JSON.stringify(situacaoDoCaso(c, AGORA));
      for (const x of [CLIENTE, 'Joana', FALA, 'molho', 'passou mal', 'irritado']) expect(gravado).not.toContain(x);
    }
  });

  it('o que ninguém pegou: o nível e desde quando, sem prazo, e o cartão leva ao caso', () => {
    const s = situacaoDoCaso(semDono(), AGORA);
    expect([s.titulo, s.detalhe]).toEqual(['Loja Centro · ninguém pegou um caso muito urgente', 'Problema no pedido · WhatsApp · pedido 4521. Esperando desde 20:20.']);
    expect(botoesDoCaso(s).map((b) => b.titulo)).toEqual(['Ver o caso']);
    expect([prazoDoCaso(s), semRespostaNoCaso(s)]).toEqual([null, 'o caso continua na fila do Atendimento até alguém pegar']);
    expect(situacaoDoCaso(semDono(null), AGORA).titulo).toBe('Loja Centro · ninguém pegou um caso');
  });

  it('acima do limite de "Aceitar pelo WhatsApp até", o cartão só recusa e diz onde aceitar', () => {
    const s = situacaoDoCaso(caso({}, { limite: 1000 }), AGORA);
    expect(s.detalhe).toContain('Acima do seu limite pelo WhatsApp (R$ 10,00)');
    expect(botoesDoCaso(s).map((b) => b.titulo)).toEqual(['Recusar', 'Ver o caso']);
  });

  it('o caso que não dá para responder por aqui fica só com "Ver o caso"', () => {
    const s = situacaoDoCaso(caso({ tipo: 'cancelamento_99', detalhe: { pedido99: { motivosDeRecusa: [] } } }, { limite: 0 }), AGORA);
    expect([s.detalhe, botoesDoCaso(s).map((b) => b.titulo)]).toEqual(['Este caso se responde pelo Regem, em Atendimento.', ['Ver o caso']]);
  });
});

describe('a mensagem', () => {
  it('leva o texto da Central, com o endereço escrito e os botões do Mister', () => {
    const m = mensagemDoCaso(caso(), AGORA, { comBotoes: true, dizerALoja: false });
    expect(m.texto).toContain(`${CLIENTE} diz: "${FALA}"`);
    expect(m.texto).toContain('Se ninguém responder até 20:41, o iFood aceita sozinho');
    expect(m.texto).toContain(`/atendimento?caso=${ID}`);
    expect(m.texto).not.toContain('Loja: ');
    expect(m.botoes!.map((b) => b.titulo)).toEqual(['Aceitar · R$ 12,90', 'Recusar']);
    expect(m.link).toBeUndefined();
  });

  it('com mais de uma loja, diz de qual é; pela conexão por QR Code vai sem botão e com o endereço', () => {
    expect(mensagemDoCaso(caso(), AGORA, { comBotoes: true, dizerALoja: true }).texto).toContain('Loja: Loja Centro.');
    for (const c of [caso(), semDono()]) {
      const m = mensagemDoCaso(c, AGORA, { comBotoes: false, dizerALoja: false });
      expect([m.botoes, m.link]).toEqual([undefined, undefined]);
      expect(m.texto).toContain(`/atendimento?caso=${ID}`);
    }
  });

  it('o que ninguém pegou sai com o endereço num botão', () => {
    const m = mensagemDoCaso(semDono(), AGORA, { comBotoes: true, dizerALoja: false });
    expect(m).toMatchObject({ link: { titulo: 'Ver o caso' } });
    expect(m.texto).toContain('*MUITO URGENTE*');
    expect(m.texto).not.toContain('atendimento?caso=');
  });

  it('o aviso adiado, pela conexão por QR Code, perde os botões e ganha o endereço; o de outro tipo passa igual', () => {
    const s = situacaoDoCaso(caso(), AGORA);
    const m = { texto: 'x', botoes: botoesDoCaso(s) };
    expect(centralPelaConexao(s, m, false)).toBe(m);
    expect(centralPelaConexao(s, m, true)).toMatchObject({ texto: expect.stringContaining(`/atendimento?caso=${ID}`), botoes: [] });
    expect(centralPelaConexao({ tipo: 'boleto_vencendo', dados: { chamadoId: ID } }, m, true)).toBe(m);
  });
});

describe('o botão', () => {
  it('vai e volta, em cada escolha, e não passa de 256 letras', () => {
    const escolhas = [{ acao: 'aceitar' }, { acao: 'recusar' }, { acao: 'recusar', motivo: marcaDoMotivo('x'.repeat(400)) }, { acao: 'aceitar', reaproveitado: true }, { acao: 'aceitar', reaproveitado: false }] as const;
    for (const e of escolhas) {
      const id = idDoBotaoDoCaso(ID, e);
      expect(id.length).toBeLessThanOrEqual(256);
      expect(lerBotaoDoCaso(id)).toEqual({ chamadoId: ID, ver: false, escolha: e });
    }
    expect(lerBotaoDoCaso(`mister_caso:${ID}:ver`)).toEqual({ chamadoId: ID, ver: true });
    // No cartão, responder diz que pede o PIN; ver o caso, e o botão de qualquer outro aviso, um toque.
    expect([idDoBotaoDoCaso(ID, { acao: 'aceitar' }), idDoBotaoDoCaso(ID, { acao: 'recusar' }), `mister_caso:${ID}:ver`, 'reiniciar:x'].map(nivelNoCartao)).toEqual(['ao_pin', 'ao_pin', 'toque', 'toque']);
  });

  it.each(['mister_caso:', `mister_caso:${ID}`, `mister_caso:${ID}:x`, `mister_caso:${ID}:a:m:zz`, `mister_caso:${ID}:a:i:talvez`, `mister_caso:${ID}:ver:a`, `caso:${ID}:a`, '', null])(
    'o que não é botão do caso não é lido: %s',
    (id) => expect(lerBotaoDoCaso(id)).toBeNull(),
  );

  it('o título cabe em 20 letras com o valor inteiro, ou sai sem ele', () => {
    const t = (titulo: string) => tituloDaOpcao({ valor: 'aceitar', titulo });
    expect([t('Aceitar · R$ 12,90'), t('Aceitar · R$ 123,45'), t('Aceitar · R$ 1.234,56'), t('Aceitar · R$ 111.234,56')]).toEqual(['Aceitar · R$ 12,90', 'Aceitar · R$ 123,45', 'Aceitar R$ 1.234,56', 'Aceitar']);
  });

  it('a chave do aviso é do caso, e a de outro aviso não é lida', () => {
    expect(casoDaChave(chaveDoCaso(ID))).toBe(ID);
    expect([casoDaChave('caso:1'), casoDaChave(null), casoDaChave(`x${chaveDoCaso(ID)}`)]).toEqual([null, null, null]);
  });
});

describe('o passo do meio', () => {
  it('o motivo da 99, com os rótulos da Central, volta pela marca; o que saiu da lista não vale', () => {
    const c = cancelamento99();
    const r: Rascunho = { acao: 'recusar' };
    const p = perguntaDoPasso(c, r, passoDepoisDe(c.caso, r, c.limite)!);
    expect(p.texto).toBe('Recusar o cancelamento do pedido 4521.\n\nQual o motivo? A lista é da 99.');
    expect(p.lista).toBe('Ver os motivos');
    expect(p.botoes!.map((b) => b.titulo)).toEqual(['O pedido já está em preparo', 'O pedido já está pronto', 'O entregador já levou o pedido']);
    const toque = lerBotaoDoCaso(p.botoes![2].id) as any;
    expect(escolhaTocada(c, toque.escolha)).toEqual({ acao: 'recusar', motivo: 'courier taken' });
    expect(escolhaTocada(cancelamento99(['preparing']), toque.escolha)).toBeNull();
  });

  it('os insumos do cancelamento do cardápio cabem em botões, e a pergunta não adianta a resposta', () => {
    const c = doCardapio();
    const p = perguntaDoPasso(c, { acao: 'aceitar' }, passoDepoisDe(c.caso, { acao: 'aceitar' }, c.limite)!);
    expect(p.texto.split('\n\n')[0]).toBe('Aceitar o cancelamento do pedido 4521.');
    expect([p.lista, p.botoes!.map((b) => b.titulo)]).toEqual([undefined, ['Reutilizados', 'Perda']]);
    expect(p.botoes!.map((b) => (lerBotaoDoCaso(b.id) as any).escolha)).toEqual([{ acao: 'aceitar', reaproveitado: true }, { acao: 'aceitar', reaproveitado: false }]);
  });

  it('com mais motivos do que o WhatsApp mostra, leva ao caso', () => {
    const c = cancelamento99(Array.from({ length: 11 }, (_, i) => `motivo ${i}`));
    const p = perguntaDoPasso(c, { acao: 'recusar' }, passoDepoisDe(c.caso, { acao: 'recusar' }, c.limite)!);
    expect(p).toMatchObject({ link: { titulo: 'Ver o caso' } });
    expect(p.botoes).toBeUndefined();
  });

  it('a lista sai no formato da Meta: a opção longa cortada na palavra e inteira na descrição', async () => {
    const corpos: any[] = [];
    const n = Object.create(MisterNumeroService.prototype) as any;
    Object.assign(n, {
      ler: async () => ({ provedor: 'oficial', phoneId: '1', situacao: 'conectado', ligado: true }), token: () => 't',
      buscar: async (_u: string, o: any) => (corpos.push(JSON.parse(o.body)), { ok: true, json: async () => ({ messages: [{ id: 'w' }] }) }),
    });
    const c = cancelamento99();
    await n.enviarResposta('5511900000000', perguntaDoPasso(c, { acao: 'recusar' }, passoDepoisDe(c.caso, { acao: 'recusar' }, c.limite)!));
    await n.enviarResposta('5511900000000', mensagemDoCaso(caso(), AGORA, { comBotoes: true, dizerALoja: false }));
    const [lista, botoes] = corpos.map((x) => x.interactive);
    expect(lista).toMatchObject({ type: 'list', action: { button: 'Ver os motivos', sections: [{ title: 'Opções' }] } });
    const linhas: any[] = lista.action.sections[0].rows;
    expect(linhas.map((l) => [l.title, l.description])).toEqual([
      ['O pedido já está em…', 'O pedido já está em preparo'], ['O pedido já está pronto', undefined], ['O entregador já levou…', 'O entregador já levou o pedido'],
    ]);
    for (const l of linhas) expect([l.title.length <= 24, (l.description ?? '').length <= 72, l.id.length <= 200]).toEqual([true, true, true]);
    expect(botoes.action.buttons.map((b: any) => b.reply.title)).toEqual(['Aceitar · R$ 12,90', 'Recusar']);
  });

  it('a linha de uma palavra só também cabe', () => {
    expect(linhaDaLista({ id: 'a', titulo: 'x'.repeat(100) })).toEqual({ id: 'a', title: `${'x'.repeat(23)}…`, description: `${'x'.repeat(71)}…` });
  });
});

describe('o pedido do PIN', () => {
  const quem = { colaboradorId: 'p1', nivel: 'gerente', variasLojas: true };
  it('diz o que vai ser respondido e guarda o valor visto, sem o nome do cliente', () => {
    const p = pedidoDoCaso(caso(), { acao: 'aceitar' }, quem);
    expect(p).toMatchObject({ resumo: 'Aceitar a disputa do pedido 4521, devolvendo R$ 12,90', detalhe: 'A resposta vai ao iFood, que aceita uma só.', valorCentavos: 1290, loja: 'Loja Centro' });
    expect(JSON.stringify(p)).not.toMatch(/Joana|molho/);
    expect(apresentacaoDoCaso(p)).toMatchObject({ titulo: 'Aceitar a disputa do pedido 4521, devolvendo R$ 12,90?', itens: ['Loja Centro'], botao: 'Autorizar' });
    expect(TEXTOS_DO_CASO.pedeOPin(p, '20:41')).toContain('confirme no Regem com o seu PIN. O pedido vale até 20:41.');
    expect(TEXTOS_DO_CASO.venceu(p.resumo, '20:41')).toContain('O pedido para aceitar a disputa do pedido 4521, devolvendo R$ 12,90 venceu às 20:41 sem o seu PIN, e nada foi enviado.');
  });

  it('a escolha guardada volta inteira', () => {
    const escolhas: Rascunho[] = [{ acao: 'aceitar' }, { acao: 'recusar', motivo: 'preparing' }, { acao: 'aceitar', reaproveitado: false }, { acao: 'aceitar', reaproveitado: true }];
    for (const r of escolhas) expect(rascunhoDoPedido(pedidoDoCaso(caso(), r, quem))).toEqual(r);
  });

  it('espera 15 minutos, ou o que falta para o prazo do caso', () => {
    const em = (min: number) => new Date(AGORA.getTime() + min * 60_000);
    expect([null, em(60), em(11), em(0.5), em(-5)].map((p) => minutosParaOPin(p, AGORA))).toEqual([15, 15, 11, 1, 1]);
  });

  it('com o pedido à espera, o cartão do aviso dá lugar ao do pedido; o "ninguém pegou" fica', () => {
    const noPedido = casosNoPedido([{ procedimento: PROCEDIMENTO_DO_CASO, parametros: { chamadoId: ID } }, { procedimento: 'pagar_conta', parametros: { chamadoId: 'outro' } }]);
    expect([...noPedido]).toEqual([ID]);
    const s = situacaoDoCaso(caso(), AGORA);
    expect([casoJaNoPedido(s, noPedido), casoJaNoPedido({ ...s, tipo: 'caso_sem_dono' }, noPedido), casoJaNoPedido(s, new Set())]).toEqual([true, false, false]);
  });

  it('só quem pediu decide', () => expect(decididaPorQuemPediu(PROCEDIMENTO_DO_CASO)).toBe(true));
});

describe('os dois avisos em Mister › Avisos e relatórios', () => {
  it('nascem desligados, vão só ao presidente e ao gerente, e nenhum é obrigatório', () => {
    expect(TIPOS_DA_CENTRAL.map((t) => [TIPOS_DE_AVISO.some((x) => x.tipo === t), tipoDoAviso(t).padrao.ligado, destinosAceitos(t)])).toEqual([[true, false, ['presidente', 'gerente']], [true, false, ['presidente', 'gerente']]]);
    for (const t of TIPOS_DA_CENTRAL) {
      expect((AVISOS_OBRIGATORIOS as readonly string[]).includes(t)).toBe(false);
      expect(areaDoAviso(t)).toBe('Delivery e aplicativos');
      expect(comoNoMister(comoNaCentral(t))).toBe(t);
    }
  });

  it('o texto do ajuste diz o que o aviso segue e por onde sai se o Mister não puder falar', () => {
    const d = tipoDoAviso('caso_decisao').descricao;
    for (const x of ['horário de ficar quieto', '"não me mande isso"', 'limite de mensagens', 'PARAR AVISOS', 'Para você', 'número da loja', 'PIN', 'Aceitar pelo WhatsApp até']) expect(d).toContain(x);
  });

  it('a tela da loja, o KDS e o "se ninguém resolver" são recusados', () => {
    const r = { ...tipoDoAviso('caso_decisao').padrao, ligado: true };
    const validar = (o: object) => conferirRegras({ regras: [{ tipo: 'caso_decisao', ...r, ...o }] }) as any;
    expect(validar({}).erro).toBeUndefined();
    expect(validar({ destinos: ['presidente', 'tela'] }).erro).toContain('vai só pelo WhatsApp do presidente ou do gerente da loja');
    expect(validar({ escalaMin: 15, escalaPara: ['presidente'] }).erro).toContain('sem "se ninguém resolver"');
  });
});
