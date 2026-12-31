import { doPrototipo, HOJE_DO_DESENHO as HOJE } from '../prototipo.teste-spec';
import {
  assuntoDaNota, demoraDita, ehReclamacao, faixaDoMes, feitoDaAvaliacao, feitoDaDeFora, feitoDaGuardada, feitoDoProblema, maisNovaAntes, mesDito, numerosDoMes, outrosLugares, porQueNaoGuarda,
  type DosOutrosLugares,
} from './registro.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O REGISTRO DO MÊS, sem banco: a frase do que a loja fez em cada situação, o que conta como reclamação, o alto da tela e o que não se guarda.
const FUSO = 'America/Sao_Paulo';
const em = (dia: string, hora = '10:00'): number => Date.parse(`${dia}T${hora}:00-03:00`);

describe('o que a loja fez', () => {
  const caso = { desculpa: null, dispensa: null, conferencia: null, porQueNao: null, casoAberto: false, casoFechadoEm: null, dia: '2027-01-12', fuso: FUSO };
  const mandada = { situacao: 'mandada', brinde: 'Pudim da casa', dia: '2027-01-10' };
  it('de quem comprou pelo cardápio: as frases do protótipo, e aberta enquanto ninguém respondeu', () => {
    const D = doPrototipo();
    const doDesenho = (x: any) => feitoDoProblema({ ...caso, dia: x.q[0], sit: x.sit, desculpa: x.em ? { ...mandada, brinde: D.BRINDE[x.brinde][0], dia: x.em } : null } as any);
    for (const x of D.CASOS) {
      const { feito, resolvida } = doDesenho(x);
      expect(resolvida).toBe(x.em ?? null);
      expect(feito).toBe(
        x.em ? `Desculpa e ${D.BRINDE[x.brinde][0].replace(/^./, (l) => l.toLowerCase())} no próximo pedido`
        : { fechada: 'Falta responder até 17/01', conferir: 'Falta ouvir a cozinha', mandar: 'Desculpa escrita, falta mandar', mandada: '', voltou: '' }[x.sit],
      );
    }
  });
  it.each([
    ['sem brinde', { sit: 'mandada', desculpa: { ...mandada, brinde: null } }, 'Desculpa mandada', '2027-01-10'],
    ['a cozinha disse que saiu certo', { sit: 'mandada', desculpa: { ...mandada, brinde: null }, conferencia: { o: 'saiu_certo' } }, 'A loja conferiu o pedido e respondeu', '2027-01-10'],
    ['ainda saindo', { sit: 'mandada', desculpa: { ...mandada, situacao: 'mandando' } }, 'A desculpa está saindo', null],
    ['sem confirmação do WhatsApp', { sit: 'mandada', desculpa: { ...mandada, situacao: 'incerta' } }, 'O WhatsApp não confirmou a mensagem', null],
    ['falou por outro caminho', { sit: 'nao', dispensa: { o: 'falei', em: em('2027-01-13', '23:30') } }, 'A loja falou com a pessoa', '2027-01-13'],
    ['não foi erro', { sit: 'nao', dispensa: { o: 'nao_foi_erro', em: em('2027-01-13') } }, 'A loja conferiu: não foi erro dela', '2027-01-13'],
    ['outro motivo', { sit: 'nao', dispensa: { o: 'outro', em: em('2027-01-13') } }, 'A loja olhou e não mandou mensagem', '2027-01-13'],
    ['resolvida na Central', { sit: 'nao', porQueNao: 'no_atendimento', casoFechadoEm: em('2027-01-14') }, 'Resolvida em Atendimento', '2027-01-14'],
    ['passou do prazo', { sit: 'nao', porQueNao: 'prazo' }, 'Passaram os 5 dias sem resposta', null],
    ['não dá pelo WhatsApp', { sit: 'nao', porQueNao: 'sair' }, 'Falta falar com a pessoa por outro caminho', null],
  ])('%s', (_n, o, feito, resolvida) => expect(feitoDoProblema({ ...caso, ...o } as any)).toEqual({ feito, resolvida }));

  it('a que não vira desculpa: a equipe cuida, o pedido foi cancelado, ou ficou sem resposta', () => {
    const f = { por: 'saude', casoAberto: false, casoFechadoEm: null, canceladoEm: null, fuso: FUSO } as const;
    expect(feitoDaDeFora({ ...f, casoAberto: true })).toEqual({ feito: 'A equipe está cuidando em Atendimento', resolvida: null });
    expect(feitoDaDeFora({ ...f, casoFechadoEm: em('2027-01-13') })).toEqual({ feito: 'Resolvida em Atendimento', resolvida: '2027-01-13' });
    expect(feitoDaDeFora({ ...f, por: 'cancelado', canceladoEm: em('2027-01-12') })).toEqual({ feito: 'O pedido foi cancelado', resolvida: '2027-01-12' });
    expect(feitoDaDeFora({ ...f, por: 'cancelado', canceladoEm: em('2027-01-12'), casoAberto: true }).resolvida).toBeNull();
    // O dia do cancelamento só serve à do pedido cancelado.
    expect(feitoDaDeFora({ ...f, por: 'gosto', canceladoEm: em('2027-01-12') })).toEqual({ feito: 'Ficou sem resposta', resolvida: null });
  });

  const nota = { lugar: 'ifood', sit: 'nao', fuso: FUSO, respondidaEm: null, dispensadaPor: null, dispensadaEm: null, casoFechadoEm: null, proposta: null, prazo: '' };
  it.each([
    [{ sit: 'respondida', respondidaEm: em('2027-01-12') }, 'Respondida no iFood', '2027-01-12'],
    [{ lugar: 'google', sit: 'conferindo' }, 'Resposta mandada, falta o Google mostrar', null],
    [{ sit: 'responder', proposta: 'Sentimos muito.' }, 'Resposta escrita, falta publicar', null],
    [{ sit: 'responder', prazo: '2027-01-16' }, 'Falta responder até 16/01', null],
    [{ dispensadaPor: 'falei', dispensadaEm: em('2027-01-13') }, 'A loja falou com a pessoa', '2027-01-13'],
    [{ dispensadaPor: 'deixar', dispensadaEm: em('2027-01-13') }, 'A loja escolheu não responder', '2027-01-13'],
    [{ casoFechadoEm: em('2027-01-13') }, 'Resolvida em Atendimento', '2027-01-13'],
    [{}, 'Ficou sem resposta', null],
  ])('a avaliação %j', (o, feito, resolvida) => expect(feitoDaAvaliacao({ ...nota, ...o } as any)).toEqual({ feito, resolvida }));
  it('a do Google diz a mesma coisa depois que o texto dela sai daqui', () => {
    for (const [como, o] of [['respondida', { sit: 'respondida', respondidaEm: em('2027-01-13') }], ['falei', { dispensadaPor: 'falei', dispensadaEm: em('2027-01-13') }], ['nao_respondeu', { dispensadaPor: 'xingamento', dispensadaEm: em('2027-01-13') }]] as const)
      expect(feitoDaGuardada(como, '2027-01-13')).toEqual(feitoDaAvaliacao({ ...nota, lugar: 'google', ...o } as any));
    expect(feitoDaGuardada(null, null)).toEqual(feitoDaAvaliacao({ ...nota, lugar: 'google' } as any));
  });
});

describe('o que conta como reclamação', () => {
  it('as mesmas do protótipo: a nota de 1 a 4 com comentário e um motivo', () => {
    for (const n of doPrototipo().NOTAS) expect([n.id, ehReclamacao({ nota: n.nota, texto: n.txt, motivo: n.m as any })]).toEqual([n.id, n.nota <= 4 && !!n.txt && n.m !== 'outro']);
  });
  it('a nota 1 ou 2 com comentário conta mesmo sem dar para dizer o motivo; a sem comentário, e a sem nota, não', () => {
    expect(ehReclamacao({ nota: 1, texto: 'A mesa estava suja.', motivo: 'outro' })).toBe(true);
    expect(ehReclamacao({ nota: 1, texto: '  ', motivo: 'outro' })).toBe(false);
    expect(ehReclamacao({ nota: null, texto: 'Chegou frio.', motivo: 'frio' })).toBe(false);
    expect(ehReclamacao({ nota: 5, texto: 'Demorou, mas valeu.', motivo: 'atraso' })).toBe(false);
  });
  it('o assunto é uma frase nossa, sem uma palavra de quem escreveu', () => {
    expect(['murcha', 'faltou', 'atraso', 'frio', 'outro', 'elogio'].map(assuntoDaNota)).toEqual(['A batata chegou murcha', 'Faltou algo no pedido', 'O pedido chegou atrasado', 'O pedido chegou frio', 'Reclamação do pedido', 'Reclamação do pedido']);
  });
  it('da mais nova para a mais antiga; no mesmo minuto, a ordem não muda de uma leitura para a outra', () => {
    const l = [{ emMs: 1, id: 'b' }, { emMs: 2, id: 'z' }, { emMs: 1, id: 'a' }];
    for (const x of [l, [...l].reverse()]) expect([...x].sort(maisNovaAntes).map((y) => y.id)).toEqual(['z', 'a', 'b']);
  });
});

describe('o alto da tela', () => {
  it('a faixa: quantas abertas e desde quando, o mês fechado e o mês sem nada', () => {
    const l = [{ dia: '2027-01-13', resolvida: null }, { dia: '2027-01-09', resolvida: null }, { dia: '2027-01-04', resolvida: '2027-01-06' }];
    expect(faixaDoMes(l, '2027-01', true)).toEqual({ tom: 'warn', titulo: '2 reclamações abertas', texto: 'A mais antiga é de 09/01.' });
    expect(faixaDoMes(l.slice(0, 1), '2027-01', true).titulo).toBe('1 reclamação aberta');
    expect(faixaDoMes([{ dia: '2026-12-03', resolvida: '2026-12-05' }], '2026-12', false)).toEqual({ tom: 'ok', titulo: 'Dezembro está fechado', texto: 'Todas as reclamações do mês foram resolvidas.' });
    // O mês que ainda corre não está fechado, mesmo com tudo resolvido.
    expect(faixaDoMes(l.slice(2), '2027-01', true)).toEqual({ tom: 'ok', titulo: 'Nenhuma reclamação aberta', texto: 'As de janeiro, até hoje, foram resolvidas.' });
    expect([faixaDoMes([], '2027-01', true), faixaDoMes([], '2026-12', false)].map((f) => [f.tom, f.texto])).toEqual([['info', 'Em janeiro, até hoje, nada chegou.'], ['info', 'Em dezembro, nada chegou.']]);
  });
  it('os números, e a demora como se fala', () => {
    expect(['1,3', '0,0', '2,0', '4,5', ''].map(demoraDita)).toEqual(['Em média, 1,3 dia', 'Em média, 0,0 dia', 'Em média, 2,0 dias', 'Em média, 4,5 dias', 'Nenhuma resolvida ainda']);
    expect(numerosDoMes({ total: 15, abertas: 8, resolvidas: 7, demora: '0,7' })).toEqual([
      { nome: 'Reclamações', valor: '15' }, { nome: 'Resolvidas', valor: '7' }, { nome: 'Abertas', valor: '8' }, { nome: 'Tempo até resolver', valor: 'Em média, 0,7 dia' },
    ]);
    expect(['2027-01', '2027-03', '2026-12'].map(mesDito)).toEqual(['janeiro de 2027', 'março de 2027', 'dezembro de 2026']);
  });
  it('os outros lugares: o prazo de cada um, e o que já venceu dito como vencido', () => {
    const o: DosOutrosLugares = { hoje: HOJE, daLei: ['2027-01-17', '2027-01-18'], reclameAqui: { total: 2, respondidas: 2 }, consumidor: [] };
    expect(outrosLugares(o)).toEqual([
      { lugar: 'cardapio', titulo: 'Compra pelo cardápio da loja', tom: 'warn', texto: 'A lei dá 5 dias para responder. 2 reclamações esperam; a primeira vence em 17/01.' },
      { lugar: 'reclame_aqui', titulo: 'Reclame Aqui', tom: 'ok', texto: 'As 2 dos últimos 6 meses foram respondidas. Com menos da metade, aparece "Não Recomendada".' },
      { lugar: 'consumidor', titulo: 'consumidor.gov.br', tom: 'ok', texto: 'Quem participa tem 10 dias para responder cada uma. Nenhuma espera agora.' },
    ]);
    const tarde = outrosLugares({ hoje: HOJE, daLei: ['2027-01-10'], reclameAqui: { total: 5, respondidas: 2 }, consumidor: ['2027-01-13', '2027-01-20'] });
    expect(tarde.map((x) => x.tom)).toEqual(['crit', 'crit', 'crit']);
    expect(tarde[0].texto).toContain('1 reclamação espera; a primeira venceu em 10/01.');
    expect(tarde[1].texto).toMatch(/^Foram respondidas 2 de 5 dos últimos 6 meses\./);
    expect(tarde[2].texto).toContain('2 reclamações esperam; a primeira venceu em 13/01.');
    const doRa = (total: number, respondidas: number) => outrosLugares({ ...o, daLei: [], reclameAqui: { total, respondidas } })[1];
    expect([doRa(0, 0), doRa(1, 1), doRa(2, 1)].map((x) => [x.tom, x.texto.split('.')[0]])).toEqual([
      ['ok', 'Nenhuma anotada nos últimos 6 meses'], ['ok', 'A única dos últimos 6 meses foi respondida'], ['warn', 'Foi respondida 1 de 2 dos últimos 6 meses'],
    ]);
    // No dia em que vence, ainda dá tempo.
    expect(outrosLugares({ ...o, daLei: [HOJE] })[0].tom).toBe('warn');
  });
});

describe('o que a lista não guarda', () => {
  it('telefone, e-mail, link e o nome de quem a loja conhece', () => {
    for (const t of ['Ligou do 21 99999-0000 e reclamou', 'Mandou para fulano@teste.example', 'Está em https://teste.example/reclamacao']) expect(porQueNaoGuarda(t, [])).toMatch(/^Tire o telefone, o e-mail ou o link/);
    expect(porQueNaoGuarda('A Helena esperou na fila', ['Rafael', 'Helena'])).toBe('Tire o nome "Helena": esta lista vai sem o nome de ninguém.');
    expect(porQueNaoGuarda('Esperou na fila sem ser atendido', ['Helena', null])).toBeNull();
  });
  it('o nome depois de "cliente", "dona" ou "seu" também não entra, mesmo de quem a loja não conhece', () => {
    for (const [t, nome] of [['A cliente Beatriz esperou na fila', 'Beatriz'], ['Dona Célia achou caro', 'Célia'], ['O seu Antônio reclamou da mesa', 'Antônio'], ['Sra. Odete pediu a nota', 'Odete']]) expect(porQueNaoGuarda(t, [])).toBe(`Tire o nome "${nome}": esta lista vai sem o nome de ninguém.`);
    for (const t of ['O cliente disse que o seu Pix não caiu', 'A cliente esperou na fila', 'O cliente do Reclame Aqui pediu o dinheiro', 'Trocaram o seu X-Tudo', 'O seu Combo Família veio sem a batata']) expect(porQueNaoGuarda(t, [])).toBeNull();
  });
});
