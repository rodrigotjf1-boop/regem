import { conferirResposta, type LugarPublico } from '../../common/resposta-publica';
import { somarDias } from '../../common/data';
import { delicadaNaAvaliacao } from './assunto-delicado';
import { falta, mediaDasNotas, motivosRepetidos, ordemDaLista, porPrazo, prazoDe, situacaoDe, type Avaliacao } from './avaliacoes.regras';
import { esperaPronta, fatosDoPedido, motivoDa, porQue, type PassosDoPedido } from './motivo-da-nota';
import { doPrototipo, HOJE_DO_DESENHO as HOJE, type NotaDoDesenho } from './prototipo.teste-spec';

// AS CONTAS DAS AVALIAÇÕES (RC1), comparadas com o script do protótipo: o prazo, a ordem, as que murcharam, a média e as letras.

const D = doPrototipo();

/** A nota do desenho como o banco a devolveria: a situação NÃO vem escrita, sai da conta. */
const doDesenho = (n: NotaDoDesenho): Avaliacao => ({
  id: n.id, lugar: n.lugar, lojaId: n.loja, loja: n.loja === 'c' ? 'Loja Centro' : 'Loja Norte', nota: n.nota, texto: n.txt || null, dia: n.q[0], hora: n.q[1],
  pedidoId: n.pedido || null, pedido: n.pedido || null, motivo: motivoDa({ nota: n.nota, texto: n.txt }), espera: n.espera ?? null,
  aberta: true, respondida: n.sit === 'respondida', conferindo: false, dispensada: false, casoAberto: n.sit === 'equipe', delicada: null,
});
const TODAS = D.NOTAS.map(doDesenho);
const comSit = (a: Avaliacao, hoje = HOJE) => {
  const { sit } = situacaoDe(a, hoje);
  return { id: a.id, dia: a.dia, hora: a.hora, sit, prazo: sit === 'responder' ? prazoDe(a) : '' };
};
const nota = (m: Partial<Avaliacao> = {}): Avaliacao => ({ ...doDesenho(D.NOTAS.find((n) => n.id === 'i2')!), ...m });

describe('as contas do desenho', () => {
  it('a situação de cada uma sai da conta igual à do protótipo', () => {
    expect(TODAS).toHaveLength(13);
    expect(TODAS.map((a) => [a.id, situacaoDe(a, HOJE).sit])).toEqual(D.NOTAS.map((n) => [n.id, n.sit]));
  });
  it('e a frase de quem não aceita resposta também', () => {
    const semTag = (t: string) => t.replace(/\s*<span[^>]*>.*?<\/span>/g, '').trim();
    for (const n of D.NOTAS.filter((x) => x.sit === 'nao')) expect([n.id, situacaoDe(doDesenho(n), HOJE).por]).toEqual([n.id, semTag(n.por!)]);
  });
  it('o prazo do iFood e a ordem de quem vence antes', () => {
    const abertas = TODAS.map((a) => comSit(a)).filter((a) => a.prazo).sort(porPrazo);
    expect(abertas.map((a) => [a.id, a.prazo, falta(a.prazo, HOJE)])).toEqual(D.diz.prazos);
  });
  it('a lista inteira na ordem do protótipo: o que pede resposta primeiro, e o prazo mais curto na frente', () => {
    expect(TODAS.map((a) => comSit(a)).sort(ordemDaLista).map((a) => a.id)).toEqual(['i6', 'i2', 'i1', 'g1', 'r3', 'r2', 'r1', 'r4', 'r5', 'g2', 'i3', 'i5', 'i4']);
  });
  it('as que murcharam: quantas, e a menor espera', () => {
    const [m, ...outros] = motivosRepetidos(TODAS, HOJE);
    expect(outros).toEqual([]);
    expect(m).toMatchObject({ motivo: 'murcha', loja: 'Loja Norte' });
    expect([m.notas, m.menorEspera]).toEqual(D.diz.murcha);
  });
  it('a média de cada lugar', () => {
    const media = (k: 'regem' | 'ifood') => mediaDasNotas((['c', 'n'] as const).map((l) => ({ soma: D.MEDIA[k][l][0] * D.MEDIA[k][l][1], n: D.MEDIA[k][l][1] })));
    expect([media('regem'), media('ifood')]).toEqual(D.diz.medias);
    expect(mediaDasNotas([])).toBe('');
    expect(mediaDasNotas([{ soma: 0, n: 0 }])).toBe('');
  });
  it('a conta das letras: as quatro respostas prontas passam, e os quatro textos-teste, não', () => {
    const prontas = D.NOTAS.filter((n) => n.sit === 'responder').map((n) => {
      const r = conferirResposta(n.resp, n.lugar as LugarPublico);
      return [n.id, r.letras, r.ok];
    });
    expect(prontas).toEqual(D.diz.letras);
    const testes = ['Ligue 5555-0101 que a gente resolve.', 'Ganhe um cupom no próximo.', 'Ok.', 'a'.repeat(301)];
    expect(testes.map((t) => conferirResposta(t, 'ifood').ok)).toEqual(D.diz.regra);
  });
  it('o motivo de cada nota sai do que o cliente escreveu', () => {
    expect(TODAS.map((a) => [a.id, a.motivo])).toEqual(D.NOTAS.map((n) => [n.id, n.m]));
  });
});

describe('a situação', () => {
  const ifood = (m: Partial<Avaliacao>) => situacaoDe(nota({ lugar: 'ifood', dia: '2027-01-09', ...m }), HOJE);
  it('no último dia ainda dá; no dia seguinte, não', () => {
    expect(prazoDe({ lugar: 'ifood', dia: '2027-01-09' })).toBe('2027-01-14');
    expect(ifood({})).toEqual({ sit: 'responder', por: null });
    expect(ifood({ dia: '2027-01-08' })).toEqual({ sit: 'nao', por: 'O prazo do iFood acabou em 13/01.' });
    expect(prazoDe({ lugar: 'google', dia: '2027-01-09' })).toBe('');
  });
  it('mandada e sem a confirmação do lugar nunca é "respondida"', () => {
    expect(ifood({ conferindo: true }).sit).toBe('conferindo');
    expect(situacaoDe(nota({ lugar: 'google', conferindo: true }), HOJE).sit).toBe('conferindo');
    expect(ifood({ conferindo: true, respondida: true }).sit).toBe('respondida');
  });
  it('respondida por outro caminho continua respondida, mesmo com o prazo vencido', () => {
    expect(ifood({ dia: '2026-12-01', respondida: true, aberta: false }).sit).toBe('respondida');
  });
  it('a fechada pelo lugar e a que a loja escolheu não responder dizem o porquê', () => {
    expect(ifood({ aberta: false })).toEqual({ sit: 'nao', por: 'O iFood fechou esta avaliação.' });
    expect(situacaoDe(nota({ lugar: 'google', aberta: false }), HOJE).por).toBe('O Google fechou esta avaliação.');
    expect(ifood({ dispensada: true })).toEqual({ sit: 'nao', por: 'A loja escolheu não responder.' });
  });
  it('a nota sem comentário no Google se responde; no iFood, não', () => {
    expect(situacaoDe(nota({ lugar: 'google', texto: null, nota: 5 }), HOJE).sit).toBe('responder');
    expect(ifood({ texto: '  ' }).sit).toBe('nao');
  });
  it('a ordem não muda de uma leitura para a outra no mesmo minuto', () => {
    const iguais = ['b', 'a', 'c'].map((id) => comSit(nota({ id })));
    expect([...iguais].sort(ordemDaLista).map((x) => x.id)).toEqual(['c', 'b', 'a']);
    expect([...iguais].reverse().sort(ordemDaLista).map((x) => x.id)).toEqual(['c', 'b', 'a']);
  });
  it('quanto falta, no plural e no singular', () => {
    const em = (n: number) => falta(somarDias(HOJE, n), HOJE);
    expect([-2, -1, 0, 1, 2, 30].map(em)).toEqual(['há 2 dias', 'há 1 dia', 'hoje', 'amanhã', 'em 2 dias', 'em 30 dias']);
  });
});

describe('várias notas pelo mesmo motivo viram um aviso só', () => {
  const a = (id: string, m: Partial<Avaliacao> = {}) => nota({ id, dia: HOJE, ...m });
  it('três da mesma loja em sete dias; de lojas diferentes, ou mais antigas, não somam', () => {
    expect(motivosRepetidos([a('1'), a('2')], HOJE)).toEqual([]);
    expect(motivosRepetidos([a('1'), a('2'), a('3', { lojaId: 'c' })], HOJE)).toEqual([]);
    expect(motivosRepetidos([a('1'), a('2'), a('3', { dia: '2027-01-07' })], HOJE)).toEqual([]);
    expect(motivosRepetidos([a('1'), a('2'), a('3', { dia: '2027-01-08' })], HOJE)).toMatchObject([{ notas: 3 }]);
  });
  it('sem a espera de uma delas, não diz quanto esperaram', () => {
    expect(motivosRepetidos([a('1'), a('2'), a('3', { espera: null })], HOJE)).toMatchObject([{ notas: 3, menorEspera: null }]);
  });
  it('elogio e "outro" não são motivo que se repete', () => {
    for (const motivo of ['elogio', 'outro'] as const) expect(motivosRepetidos(['1', '2', '3'].map((id) => a(id, { motivo })), HOJE)).toEqual([]);
  });
});

describe('o motivo da nota', () => {
  const m = (texto: string, nota_ = 2, pesou: string[] = []) => motivoDa({ nota: nota_, texto, pesou });
  it.each([
    ['A batata frita chegou toda mole', 'murcha'], ['murcha demais a batata', 'murcha'], ['Faltou a bebida', 'faltou'], ['esqueceram o canudo', 'faltou'], ['Não veio o molho', 'faltou'],
    ['A comida chegou gelada', 'frio'], ['Demorou uma hora', 'atraso'], ['Levou 90 minutos para chegar', 'atraso'], ['Atrasou muito', 'atraso'], ['Não gostei do tempero', 'outro'],
  ] as const)('"%s" é %s', (texto, motivo) => expect(m(texto)).toBe(motivo));
  it.each([['Não faltou nada, ótimo', 5], ['Não demorou nada', 5], ['A cerveja veio bem gelada', 5], ['Chegou antes, nunca atrasa', 5]] as const)('"%s" é elogio', (texto, n) => expect(m(texto, n)).toBe('elogio'));
  it('sem texto, a nota baixa usa o que o cliente marcou; a boa, não', () => {
    expect(m('', 2, ['Temperatura'])).toBe('frio');
    expect(m('', 2, ['Sabor'])).toBe('outro');
    expect(m('', 5, ['Tempo de entrega'])).toBe('elogio');
    expect(motivoDa({ nota: null, texto: null })).toBe('outro');
  });
});

describe('o que se conferiu no pedido', () => {
  const as = (h: string) => Date.parse(`2027-01-12T${h}:00-03:00`);
  const horaDe = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(11, 16);
  const p = (o: Partial<PassosDoPedido> = {}): PassosDoPedido => ({ criadoEm: as('20:00'), prontoEm: as('20:21'), saiuEm: as('20:43'), entregueEm: as('20:58'), ...o });
  it('os passos com a hora e a espera, como no desenho', () => {
    const doDesenho_ = D.NOTAS.find((n) => n.id === 'i2')!.fatos!;
    expect(fatosDoPedido(p({ criadoEm: null }), horaDe)).toEqual(doDesenho_);
    expect(esperaPronta(p())).toBe(22);
    expect(porQue('murcha', p())).toBe('Ficou 22 minutos pronto, esperando');
  });
  it('sem a hora de um passo, o motivo não é dito', () => {
    expect(porQue('murcha', p({ prontoEm: null }))).toBe('');
    expect(porQue('frio', p({ saiuEm: null }))).toBe('');
    expect(porQue('atraso', p())).toBe('');
    expect(fatosDoPedido(p({ prontoEm: null }), horaDe)).toEqual([['20:00', 'O pedido entrou'], ['20:43', 'Saiu para entrega'], ['20:58', 'Foi entregue']]);
    expect(fatosDoPedido({ criadoEm: null, prontoEm: null, saiuEm: null, entregueEm: null }, horaDe)).toEqual([]);
  });
  it('o atraso é contra o combinado, e o que chegou antes não é atraso', () => {
    const tarde = p({ prometidoAte: as('20:30') });
    expect(porQue('atraso', tarde)).toBe('Chegou 28 minutos depois do combinado');
    expect(fatosDoPedido(tarde, horaDe).at(-1)).toEqual(['20:58', 'Foi entregue, 28 minutos depois do combinado']);
    expect(porQue('atraso', p({ prometidoAte: as('21:30') }))).toBe('');
  });
  it('a rua demorada explica a comida fria', () => {
    expect(porQue('frio', p({ prontoEm: as('20:41'), entregueEm: as('21:15') }))).toBe('Ficou 32 minutos na rua');
  });
  it('a retirada não espera entregador, e a hora trocada não vira espera', () => {
    expect(esperaPronta(p({ retirada: true }))).toBeNull();
    expect(esperaPronta(p({ saiuEm: as('20:10') }))).toBeNull();
    expect(esperaPronta(p({ saiuEm: as('20:43') + 24 * 3_600_000 }))).toBeNull();
    expect(fatosDoPedido(p({ retirada: true }), horaDe).at(-1)).toEqual(['20:58', 'Foi retirado']);
  });
});

describe('o assunto que não ganha resposta pronta', () => {
  it.each([
    ['Passei mal a noite toda.', 'saude'], ['Esse lanche fez todo mundo passar mal.', 'saude'], ['Comemos e ficamos doentes no dia seguinte.', 'saude'], ['Minha filha não parou de vomitar.', 'saude'],
    ['Venderam cerveja para o meu filho de 15 anos.', 'menor'], ['Entregaram vodka para um menor de idade, absurdo!', 'menor'], ['Minha sobrinha tem 16 anos e serviram caipirinha para ela', 'menor'],
    ['Quero que apaguem os meus dados.', 'dados'],
    // Fala de criança, de anos ou de bebida, sem ninguém ter vendido bebida a um menor.
    ['Fui com o meu filho de 10 anos, e a cerveja estava quente.', null], ['Compro há 10 anos, e a cerveja veio quente.', null], ['Meu filho de 8 anos comprou um lanche e veio frio.', null],
    ['Estava passando mal de fome e o lanche demorou.', null], ['A batata veio murcha.', null], [null, null],
  ])('%s → %s', (texto, tipo) => expect(delicadaNaAvaliacao(texto)).toBe(tipo));
});
