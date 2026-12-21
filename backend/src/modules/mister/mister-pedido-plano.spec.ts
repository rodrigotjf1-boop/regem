import {
  botoesDoDesfecho,
  botoesDoPlanoAcabando,
  cartaoDoPedido,
  DIAS_DO_CARTAO,
  HORA_DO_LEMBRETE,
  idDoBotaoDoPlano,
  lerBotaoDoPlano,
  linkDaResposta,
  pedidoDePlanoLigado,
  type PedidoDaPessoa,
  resumoDosFormatos,
  TEXTOS_DO_PEDIDO_DE_PLANO as T,
} from './mister-pedido-plano';
import { HORA_DOS_LEMBRETES } from '../integracao-api/marketing-pedido-plano.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO DE PLANO do lado do Mister (P55, mig 602) — sem banco: a marca que liga, os botões (ida e volta), as frases e o cartão
// de "Para você" em cada situação. Dados fictícios.

const AVISO = '1f0c2a3b-0000-4000-8000-0000000000aa';
const PEDIDO = '1f0c2a3b-0000-4000-8000-000000000013';
const LOJA = '1f0c2a3b-0000-4000-8000-000000000001';
const LINK = 'https://app.agencialiame.com/planos/123';
const hora = (d: Date) => d.toISOString().slice(11, 16);

const pedido = (x: Partial<PedidoDaPessoa> = {}): PedidoDaPessoa => ({
  id: PEDIDO,
  unidadeId: LOJA,
  situacao: 'aguardando',
  criadoEm: '2027-02-01T12:00:00Z',
  respondidoEm: null,
  fechadoEm: null,
  encerradoEm: null,
  periodoDe: '2027-02-11',
  periodoAte: '2027-03-13',
  formatos: [{ formato: 'reels', quantidade: 4 }],
  motivo: null,
  resposta: null,
  fuso: 'America/Sao_Paulo',
  ...x,
});

describe('pedido de plano no Mister — a marca e os botões', () => {
  const antes = process.env.MISTER_PEDIDO_DE_PLANO;
  afterEach(() => {
    if (antes === undefined) delete process.env.MISTER_PEDIDO_DE_PLANO;
    else process.env.MISTER_PEDIDO_DE_PLANO = antes;
  });

  it('nasce desligado: só "1" liga', () => {
    delete process.env.MISTER_PEDIDO_DE_PLANO;
    expect(pedidoDePlanoLigado()).toBe(false);
    process.env.MISTER_PEDIDO_DE_PLANO = 'true';
    expect(pedidoDePlanoLigado()).toBe(false);
    process.env.MISTER_PEDIDO_DE_PLANO = '1';
    expect(pedidoDePlanoLigado()).toBe(true);
  });

  it('"Pedir um igual" só ao presidente (D-PC-97) e só com a marca', () => {
    expect(botoesDoPlanoAcabando(AVISO, 'presidente', true)).toEqual([{ id: `pla:i:${AVISO}`, titulo: 'Pedir um igual' }]);
    expect(botoesDoPlanoAcabando(AVISO, 'gerente', true)).toEqual([]);
    expect(botoesDoPlanoAcabando(AVISO, 'presidente', false)).toEqual([]);
    expect(botoesDoPlanoAcabando('nao-e-uuid', 'presidente', true)).toEqual([]);
    expect(botoesDoPlanoAcabando(null, 'presidente', true)).toEqual([]);
  });

  it('a ida e a volta do id do botão, dentro do limite de 120 letras do WhatsApp', () => {
    for (const acao of ['igual', 'de_novo', 'lembrar', 'deixar'] as const) {
      const id = idDoBotaoDoPlano(acao, PEDIDO);
      expect(id.length).toBeLessThanOrEqual(120);
      expect(lerBotaoDoPlano(id)).toEqual({ acao, alvo: PEDIDO });
    }
    expect(lerBotaoDoPlano(`pla:i:${PEDIDO.toUpperCase()}`)).toEqual({ acao: 'igual', alvo: PEDIDO });
    expect(lerBotaoDoPlano('pla:x:' + PEDIDO)).toBeNull();
    expect(lerBotaoDoPlano('pla:i:nao-e-uuid')).toBeNull();
    expect(lerBotaoDoPlano('mkt:i:' + PEDIDO)).toBeNull();
    expect(lerBotaoDoPlano(undefined)).toBeNull();
  });

  it('o "Deixar para lá" leva a marca que "Para você" conta como recusa (`:nao:`)', () => {
    expect(idDoBotaoDoPlano('deixar', PEDIDO)).toMatch(/:(nao|outra)(:|$)/);
    for (const acao of ['igual', 'de_novo', 'lembrar'] as const) expect(idDoBotaoDoPlano(acao, PEDIDO)).not.toMatch(/:(nao|outra)(:|$)/);
  });

  it('os botões do desfecho: só no "não deu" e no vencido', () => {
    expect(botoesDoDesfecho('nao_deu', PEDIDO).map((b) => b.titulo)).toEqual(['Pedir de novo', 'Lembrar amanhã', 'Deixar para lá']);
    expect(botoesDoDesfecho('vencido', PEDIDO, false).map((b) => b.titulo)).toEqual(['Pedir de novo', 'Deixar para lá']);
    expect(botoesDoDesfecho('pronto', PEDIDO)).toEqual([]);
    expect(botoesDoDesfecho('ja_havia', PEDIDO)).toEqual([]);
  });

  it('o "Lembrar amanhã" e o lembrete do dia de decidir saem na mesma hora da loja', () => {
    expect(HORA_DO_LEMBRETE).toBe(HORA_DOS_LEMBRETES);
  });
});

describe('pedido de plano no Mister — as frases', () => {
  it('o pedido feito diz o período e os formatos, e que nada sai sem aprovar', () => {
    expect(resumoDosFormatos([{ formato: 'reels', quantidade: 4 }])).toBe('4 postagens');
    expect(resumoDosFormatos([{ formato: 'reels', quantidade: 4 }, { formato: 'stories', quantidade: 1 }])).toBe('5 postagens (4 Reels, 1 Story)');
    const t = T.pedi('2027-02-11', '2027-03-13', [{ formato: 'carrossel', quantidade: 2 }, { formato: 'video', quantidade: 3 }]);
    expect(t).toContain('de 11/02 a 13/03');
    expect(t).toContain('5 postagens (2 carrosséis, 3 vídeos)');
    expect(t).toContain('Nada é publicado sem você aprovar lá.');
  });

  it('o pronto com e sem os números; o link só se vier', () => {
    expect(T.pronto({ postagens: 12, inicio: '2027-02-11', fim: '2027-03-13', custoUsd: 0.4, fotosFaltando: 1, link: LINK })).toBe(
      `O plano novo está pronto: 12 postagens, de 11/02 a 13/03. Custou US$ 0,40.\n\nFalta 1 foto. Você vê e aprova no Liame: ${LINK}`,
    );
    expect(T.pronto({ postagens: null, inicio: null, fim: null, custoUsd: null, fotosFaltando: null, link: null })).toBe(
      'O plano novo está pronto.\n\nVocê vê e aprova no Liame.',
    );
  });

  it('o "não deu" escreve a frase do Regem (nunca o texto do Liame), e o motivo desconhecido vira o genérico', () => {
    expect(T.naoDeu('limite_do_mes')).toContain('o limite de pedidos do mês no Liame acabou');
    expect(T.naoDeu('qualquer coisa')).toContain('o Liame não conseguiu montar o plano');
    expect(T.naoDeu(null)).toContain('o Liame não conseguiu montar o plano');
  });

  it('o já havia diz quem pediu e não pede outro', () => {
    const t = T.jaHavia({ quemPediu: 'Bia', pedidoEm: 'hoje às 08:10', inicio: '2027-02-11', fim: '2027-03-13', link: null });
    expect(t).toBe('Já há um plano esperando aprovação no Liame. Bia pediu hoje às 08:10, de 11/02 a 13/03.\n\nNão pedi outro.');
  });

  it('o link da resposta só se for do Liame', () => {
    expect(linkDaResposta({ plano: { link: LINK } })).toBe(LINK);
    expect(linkDaResposta({ plano: { link: 'https://exemplo.invalid/plano' } })).toBeNull();
    expect(linkDaResposta(null)).toBeNull();
  });
});

describe('pedido de plano no Mister — o cartão de "Para você" (só de quem pediu, D-PC-102)', () => {
  const agora = new Date('2027-02-05T15:00:00Z');

  it('aguardando e buscado: em andamento, sem botão', () => {
    for (const situacao of ['aguardando', 'buscado']) {
      const c = cartaoDoPedido(pedido({ situacao }), agora, hora);
      expect(c).toMatchObject({ id: `plano:${PEDIDO}`, fonte: 'plano', area: 'Marketing', situacao: 'andamento', botoes: [] });
      expect(c.porque).toContain('Você pediu às 12:00, de 11/02 a 13/03.');
    }
  });

  it('pronto: espera até o dia de decidir, com o link e o "Agora não"; depois, feita', () => {
    const resposta = { plano: { inicio: '2027-02-11', fim: '2027-03-13', postagens: 12, fotos_faltando: 2, decidir_ate: '2027-02-09', link: LINK } };
    const c = cartaoDoPedido(pedido({ situacao: 'pronto', respondidoEm: '2027-02-01T12:30:00Z', resposta }), agora, hora);
    expect(c).toMatchObject({ situacao: 'espera', ate: '2027-02-09', link: { titulo: 'Abrir no Liame', url: LINK } });
    expect(c.porque).toBe('12 postagens, de 11/02 a 13/03. Faltam 2 fotos. A aprovação é no Liame.');
    expect(c.botoes).toEqual([{ id: `pla:nao:${PEDIDO}`, titulo: 'Agora não', nivel: 'toque' }]);
    const depois = cartaoDoPedido(pedido({ situacao: 'pronto', respondidoEm: '2027-02-01T12:30:00Z', resposta }), new Date('2027-02-10T15:00:00Z'), hora);
    expect(depois).toMatchObject({ situacao: 'feita', botoes: [] });
    const encerrado = cartaoDoPedido(pedido({ situacao: 'pronto', resposta, encerradoEm: '2027-02-02T10:00:00Z' }), agora, hora);
    expect(encerrado.situacao).toBe('feita');
  });

  it('pronto sem o dia de decidir: espera por 7 dias', () => {
    const p = pedido({ situacao: 'pronto', respondidoEm: '2027-02-01T12:30:00Z', resposta: { plano: {} } });
    expect(cartaoDoPedido(p, agora, hora).situacao).toBe('espera');
    expect(cartaoDoPedido(p, new Date(Date.parse('2027-02-01T12:30:00Z') + (DIAS_DO_CARTAO + 1) * 86_400_000), hora).situacao).toBe('feita');
  });

  it('o link que não é do Liame não vai ao cartão', () => {
    const c = cartaoDoPedido(pedido({ situacao: 'pronto', resposta: { plano: { link: 'https://exemplo.invalid/x' } } }), agora, hora);
    expect((c as any).link).toBeUndefined();
  });

  it('não deu e vencido: espera com "Pedir de novo" e "Deixar para lá"; 7 dias sem resposta → sem resposta', () => {
    const naoDeu = cartaoDoPedido(pedido({ situacao: 'nao_deu', motivo: 'formato_desligado', fechadoEm: '2027-02-04T12:00:00Z' }), agora, hora);
    expect(naoDeu).toMatchObject({ situacao: 'espera', titulo: 'O plano novo não ficou pronto' });
    expect(naoDeu.porque).toBe('Um dos formatos pedidos está desligado no Liame. Nada mudou nas postagens de hoje.');
    expect(naoDeu.botoes.map((b) => b.titulo)).toEqual(['Pedir de novo', 'Deixar para lá']);
    const vencido = cartaoDoPedido(pedido({ situacao: 'vencido', fechadoEm: '2027-01-20T12:00:00Z' }), agora, hora);
    expect(vencido).toMatchObject({ situacao: 'vencida', titulo: 'O pedido do plano venceu', botoes: [] });
    const deixado = cartaoDoPedido(pedido({ situacao: 'nao_deu', motivo: 'outro', fechadoEm: '2027-02-04T12:00:00Z', encerradoEm: '2027-02-04T13:00:00Z' }), agora, hora);
    expect(deixado).toMatchObject({ situacao: 'feita', botoes: [] });
  });

  it('já havia: feita, com o link do Liame', () => {
    const c = cartaoDoPedido(pedido({ situacao: 'ja_havia', respondidoEm: '2027-02-01T12:30:00Z', resposta: { plano: { link: LINK } } }), agora, hora);
    expect(c).toMatchObject({ situacao: 'feita', titulo: 'Já havia um plano esperando aprovação', link: { url: LINK } });
  });

  it('nenhum cartão expõe o colaborador ou o aviso', () => {
    const c = cartaoDoPedido(pedido({ situacao: 'pronto', resposta: { plano: { link: LINK } } }), agora, hora);
    expect(JSON.stringify(c)).not.toContain('0000000000aa');
  });
});
