import { EnviadaLida, MensagemDaConversa, PerguntaLida, SEM_RESPOSTA_NA_TELA, montarConversa } from './mister-tela';

// A conversa com o Mister na tela: as contas puras que juntam o que foi perguntado, o que ele respondeu e o que ele mandou.

const em = (s: number) => `2026-12-20T10:00:${String(s).padStart(2, '0')}.000000Z`;
const pergunta = (n: number, o: Partial<PerguntaLida> = {}): PerguntaLida => ({
  id: `${n}`,
  em: em(n),
  respondidaEm: em(n + 1),
  pergunta: `pergunta ${n}`,
  resposta: `resposta ${n}`,
  situacao: 'respondida',
  origem: 'whatsapp',
  naTela: 0,
  acabouDeFechar: false,
  ...o,
});
const dita = (n: number, texto = `dita ${n}`): MensagemDaConversa => ({ id: `t:${n}`, de: 'mister', onde: 'tela', em: em(n), texto });
const mandada = (n: number): EnviadaLida => ({ id: `${n}`, em: em(n), texto: `aviso ${n}` });
const textos = (m: MensagemDaConversa[]) => m.map((x) => x.texto);

describe('a conversa com o Mister na tela', () => {
  it('as três fontes viram uma conversa só, da mais antiga para a mais nova, com por onde cada uma passou', () => {
    const c = montarConversa([pergunta(10), pergunta(20, { origem: 'tela', naTela: 1 })], [dita(22)], [mandada(15)], { verValores: true });
    expect(c.mensagens.map((m) => [m.de, m.onde, m.texto])).toEqual([
      ['pessoa', 'whatsapp', 'pergunta 10'],
      ['mister', 'whatsapp', 'resposta 10'],
      ['mister', 'whatsapp', 'aviso 15'],
      ['pessoa', 'tela', 'pergunta 20'],
      ['mister', 'tela', 'dita 22'],
    ]);
    expect([c.haMais, c.respondendo]).toEqual([false, false]);
  });

  it('a pergunta da tela em aberto mostra que ele está respondendo; a que fechou sem resposta diz para mandar de novo', () => {
    for (const situacao of ['na_fila', 'respondendo'] as const) {
      const c = montarConversa([pergunta(1, { origem: 'tela', situacao, respondidaEm: null, resposta: null })], [], [], { verValores: true });
      expect([textos(c.mensagens), c.respondendo]).toEqual([['pergunta 1'], true]);
    }
    // A do WhatsApp em aberto não segura a tela: a resposta dela vai para lá.
    expect(montarConversa([pergunta(1, { situacao: 'na_fila', respondidaEm: null, resposta: null })], [], [], { verValores: true }).respondendo).toBe(false);
    const falhou = { origem: 'tela', situacao: 'falhou', resposta: null } as const;
    expect(montarConversa([pergunta(1, { ...falhou, acabouDeFechar: true })], [], [], { verValores: true })).toMatchObject({ respondendo: true, mensagens: [{ texto: 'pergunta 1' }] });
    expect(textos(montarConversa([pergunta(1, falhou)], [], [], { verValores: true }).mensagens)).toEqual(['pergunta 1', SEM_RESPOSTA_NA_TELA]);
    // A resposta que não foi guardada como mensagem, mas ficou na pergunta, aparece.
    expect(textos(montarConversa([pergunta(1, { origem: 'tela' })], [], [], { verValores: true }).mensagens)).toEqual(['pergunta 1', 'resposta 1']);
    // A do WhatsApp que falhou não vira frase aqui: ele já falou com a pessoa por lá.
    expect(textos(montarConversa([pergunta(1, { situacao: 'falhou' })], [], [], { verValores: true }).mensagens)).toEqual(['pergunta 1']);
  });

  it('as seguidas respondidas juntas aparecem uma vez só, inteiras', () => {
    const c = montarConversa([pergunta(1, { respondidaEm: em(9), resposta: null }), pergunta(2, { respondidaEm: em(9), pergunta: 'a\nb', resposta: 'as duas' })], [], [], { verValores: true });
    expect(textos(c.mensagens)).toEqual(['a\nb', 'as duas']);
  });

  it('a página: as mais novas antes da marca, sem repetir nem pular; a antiga nunca diz que está respondendo', () => {
    const aberta = pergunta(50, { origem: 'tela', situacao: 'na_fila', respondidaEm: null });
    const todas = Array.from({ length: 7 }, (_, i) => dita(i + 1));
    const p1 = montarConversa([aberta], todas, [], { verValores: true, limite: 4 });
    expect([textos(p1.mensagens), p1.haMais, p1.respondendo]).toEqual([['dita 5', 'dita 6', 'dita 7', 'pergunta 50'], true, true]);
    const p2 = montarConversa([aberta], todas, [], { verValores: true, limite: 4, antes: p1.mensagens[0].em });
    expect([textos(p2.mensagens), p2.haMais, p2.respondendo]).toEqual([['dita 1', 'dita 2', 'dita 3', 'dita 4'], false, false]);
    // O banco cortou uma das fontes: há mais, mesmo com a página cabendo.
    expect(montarConversa([], [dita(1)], [], { verValores: true, cortado: true }).haMais).toBe(true);
  });

  it('quem não vê valores não relê o que foi dito quando via', () => {
    const c = montarConversa([pergunta(1, { resposta: 'Vendeu R$ 4.130,00.' })], [dita(3, 'O caixa tem R$ 99,90.')], [], { verValores: false });
    expect(textos(c.mensagens).join(' ')).not.toMatch(/4\.130|99,90/);
  });
});
