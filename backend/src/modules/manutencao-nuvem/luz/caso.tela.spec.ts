import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { diaDito } from '../../cozinha/cozinha-textos';
import { aparelhoDoDesenho, CAIU, casoCom, comOEstadoEm, COMIDA, DO_DESENHO, MOMENTOS, O_NUMERO, passo, PEDIDO, relogio, telaEm } from './caso.teste-spec';
import { feitoDoPasso, linhaDoCaso, oQuePedeOCaso } from './caso.tela';
import { momentoDoCaso } from './prazos-da-distribuidora';

/** Os quatro momentos do desenho: o dia em que ele olha, e os passos que já aconteceram. */
const NO_DESENHO: Record<string, string> = { pedir: '2027-01-27', vistoria: '2027-01-28', passou: '2027-01-29', negou: '2027-02-12' };
const daVez = (momento: string) => MOMENTOS.find(([m]) => m === momento)!;
const tela = (momento: string, comida = COMIDA.map((c) => c.id), mais = {}) => {
  const [, hoje, passos] = daVez(momento);
  return telaEm(hoje, casoCom(passos, { comida }), mais);
};

describe('os quatro momentos do protótipo', () => {
  const [antes, passou] = DO_DESENHO.diz.prazos.map((x: string[]) => [...x]) as string[][];
  const ditas = (momento: string) => tela(momento).prazos.map((p) => [p.chave, p.texto.replace(/\..*$/, ''), p.selo]);
  const ate = (dia: string) => `Até ${diaDito(dia, '2027-01-28')}`;

  it('para pedir: o texto, o protocolo e não consertar; as datas são as de quem pede hoje', () => {
    const t = tela('pedir');
    expect([t.momento, t.topo.titulo, t.topo.texto]).toEqual(['pedir', 'Peça hoje à distribuidora', 'Com o pedido de hoje, ela tem até quinta, 28/01 para vir olhar. Não conserte antes.']);
    expect(t.fazer.map((f) => [f.titulo, f.botao?.rotulo])).toEqual([
      ['Fazer o pedido', 'Ver o texto'],
      ['Anotar o protocolo', 'Anotar'],
      ['Não consertar ainda', 'Preciso consertar já'],
    ]);
    // O pedido e o número entram juntos: é "Anotar o protocolo" que grava o dia do pedido.
    expect(t.fazer[1].botao!.faz).toEqual({ que: 'passo', tipo: 'pedido' });
    expect(ditas('pedir')).toEqual([
      ['vistoria', ate(antes[0]), 'Falta 1 dia'],
      ['resposta', `${ate(antes[1])}, se vierem no último dia`, 'Faltam 16 dias'],
      ['pagamento', `${ate(antes[2])}, se responderem no último dia`, 'Faltam 36 dias'],
      ['sem_nota', ate(antes[3]), 'Faltam 89 dias'],
    ]);
    expect(t.prazos[3].texto).toContain('São 90 dias da queda. O último dia para pedir é 26/01/2032');
    expect(t.datasDeHoje).toBe('As datas são as de quem pede hoje.');
    expect(t.naoPodem[0]).toBe(`A nota fiscal da compra, se o pedido sair até ${diaDito(antes[3], '2027-01-28')}.`);
  });

  it('esperando a vistoria: hoje é o último dia, e a loja não conserta', () => {
    const t = tela('vistoria');
    expect(t.topo).toEqual({ tom: 'info', titulo: 'Hoje é o último dia da vistoria', texto: 'O pedido saiu em quarta, 27/01, às 09:50. Protocolo 2027.0127.4418.' });
    expect(t.fazer.map((f) => f.titulo)).toEqual(['Vieram olhar o aparelho?', 'Deixar o aparelho à mão', 'Não consertar ainda', 'A comida perdida']);
    expect(ditas('vistoria').map((x) => [x[0], x[2]])).toEqual([['vistoria', 'É hoje'], ['resposta', 'Faltam 15 dias'], ['pagamento', 'Faltam 35 dias']]);
    expect(t.prazos[0].texto).toBe('Até quinta, 28/01. É 1 dia útil, porque ele guarda comida.');
    expect(t.datasDeHoje).toBeNull();
    // Consertar antes: avisa, lembra das provas e deixa seguir.
    expect(t.conserto).toMatchObject({ anota: true, aviso: { titulo: 'A vistoria ainda não aconteceu', texto: 'Se consertar antes de quinta, 28/01, guarde dois orçamentos, o laudo, a nota e as peças trocadas. Sem isso, eles podem dizer não.' } });
  });

  it('ninguém veio: a loja já conserta, e a resposta conta do pedido', () => {
    const t = tela('passou');
    expect([t.topo.titulo, t.topo.texto]).toEqual(['Ninguém veio no prazo', 'A loja já pode consertar, sem pedir autorização. O pedido continua valendo.']);
    expect(t.fazer.map((f) => f.titulo).slice(0, 3)).toEqual(['Consertar o aparelho', 'Guardar as provas', 'Avisar que ninguém veio']);
    expect(ditas('passou').slice(0, 2)).toEqual([['vistoria', ate(antes[0]), 'Passou'], ['resposta', ate(passou[1]), 'Faltam 13 dias']]);
    expect(t.prazos[1].texto).toBe(`${ate(passou[1])}. São 15 dias do pedido, porque ninguém veio`);
    expect(t.conserto).toMatchObject({ aviso: null, anota: false });
  });

  it('disseram não: a Ouvidoria, o laudo e a ANEEL; nada a pagar na conta deles', () => {
    const t = tela('negou');
    expect([t.topo.titulo, t.topo.texto]).toEqual(['A distribuidora disse não', 'A resposta tem de trazer o motivo e o artigo da norma. Ainda dá para reclamar.']);
    expect(t.fazer.map((f) => f.titulo)).toEqual(['Reclamar na Ouvidoria', 'Anotar a reclamação', 'Mandar o laudo da loja', 'Veio outra resposta?', 'ANEEL, telefone 167', 'A comida perdida']);
    expect(ditas('negou').map((x) => [x[0], x[2]])).toEqual([['vistoria', 'Vieram'], ['resposta', 'Responderam']]);
  });

  it('o que juntei: a hora do servidor, as medidas de quem mediu e o que ainda falta, sem inventar', () => {
    const linhas = Object.fromEntries(tela('vistoria').juntei.map((l) => [l.rotulo, [l.valor, l.nota, l.falta]]));
    expect(linhas).toEqual({
      'A queda': ['Terça, 26/01, das 21:32 às 21:51', 'Às 21:32, o servidor da loja parou de dar sinal', false],
      'O aparelho': ['Freezer da batata', 'Frigobom FH-520, comprado em 02/06/2023', false],
      'O que aconteceu': ['Não liga mais, e o visor ficou apagado', null, false],
      'Antes da queda': ['−18,4 °C, às 17:00', null, false],
      Depois: ['−6,1 °C, às 23:10', null, false],
      Fotos: ['Nenhuma', 'Mande a da etiqueta e a do visor apagado', true],
      'Número da instalação': ['Falta', 'Está na conta de luz, no alto', true],
      Protocolo: ['2027.0127.4418', 'Quarta, 27/01, às 09:50', false],
    });
    const semMedida = tela('vistoria', [], { temperatura: { antes: null, depois: null, quantasDepois: 0 } });
    expect(semMedida.juntei.filter((l) => /queda$|^Depois$/.test(l.rotulo)).map((l) => l.valor)).toEqual(['Terça, 26/01, das 21:32 às 21:51', 'Ninguém mediu', 'Ninguém mediu']);
  });
});

describe('os momentos que vêm entre os do desenho', () => {
  it('cada um tem a sua faixa, a sua linha na lista e o que fazer', () => {
    const esperado: Record<string, [string, string, string]> = {
      resposta: ['Vieram olhar', 'Eles têm até sexta, 12/02 para responder', 'Eles responderam?'],
      sem_resposta: ['Passou o prazo da resposta', 'O prazo da resposta era até sexta, 12/02', 'Reclamar na Ouvidoria'],
      pagar: ['A distribuidora disse sim', 'Eles têm até quinta, 04/03 para consertar, trocar ou pagar', 'Esperar o conserto, a troca ou o pagamento'],
      sem_pagamento: ['Passou o prazo deles', 'O prazo era até quinta, 04/03', 'Reclamar na Ouvidoria'],
      fim: ['Caso encerrado', 'Pagaram, em sexta, 26/02', 'A comida perdida'],
    };
    for (const [momento, [titulo, linha, primeiro]] of Object.entries(esperado)) {
      const [, hoje, passos] = daVez(momento);
      const t = tela(momento);
      expect([momento, t.momento, t.topo.titulo, linhaDoCaso(comOEstadoEm(hoje, casoCom(passos)).estado, hoje), t.fazer[0].titulo]).toEqual([momento, momento, titulo, linha, primeiro]);
    }
    // Vieram e não deixaram nada: pedir a cópia é obrigação deles.
    expect(tela('resposta').fazer.map((f) => f.titulo)).toContain('Pedir a cópia da vistoria');
  });

  it('falta um papel nosso: a conta deles para, nenhuma data é dita, e a tela diz o que entregar', () => {
    const passos = [...daVez('resposta')[2], passo('pediram_papel', '2027-02-01', { nota: 'O laudo do técnico' })];
    const t = telaEm('2027-02-20', casoCom(passos));
    expect(t.topo).toEqual({ tom: 'warn', titulo: 'Falta entregar um papel', texto: 'Desde segunda, 01/02, a conta deles está parada. Passando de 90 dias assim, eles podem dizer não.' });
    expect([t.momento, t.prazos[1].selo, t.prazos[1].texto]).toEqual(['resposta', 'Parado', 'Parado desde segunda, 01/02: falta entregar um papel nosso']);
    expect(t.fazer.find((f) => f.chave === 'papel')).toMatchObject({ titulo: 'Entregar o papel que pediram', botao: { rotulo: 'Já entreguei' } });
    // Entregue o papel, a conta anda de novo, com os dias parados a mais.
    const depois = telaEm('2027-02-20', casoCom([...passos, passo('entreguei_papel', '2027-02-04')]));
    expect([depois.momento, depois.prazos[1].selo]).toEqual(['sem_resposta', 'Passou']);
  });

  it('o feriado da cidade na dúvida fica escrito, e ninguém diz que o prazo venceu', () => {
    const t = telaEm('2027-01-28', casoCom([PEDIDO, O_NUMERO]), {}, ['2027-01-28']);
    expect(t.prazos[0].texto).toBe('Até sexta, 29/01. É 1 dia útil, porque ele guarda comida. A data é essa se o feriado da cidade não contar como dia útil para eles; se contar, é quinta, 28/01. Confirme com a distribuidora.');
    expect(telaEm('2027-01-29', casoCom([PEDIDO, O_NUMERO]), {}, ['2027-01-28']).momento).toBe('vistoria');
  });

  it('sem número de protocolo, o caso anda, e a tela pede o número em todos os momentos', () => {
    for (const momento of ['vistoria', 'passou', 'resposta']) {
      const [, hoje, passos] = daVez(momento);
      const t = telaEm(hoje, casoCom(passos.filter((p) => p !== O_NUMERO)));
      expect(t.fazer.find((f) => f.chave === 'protocolo')).toMatchObject({ titulo: 'Anotar o protocolo', botao: { faz: { que: 'passo', tipo: 'protocolo' } } });
      expect(t.juntei.find((l) => l.rotulo === 'Protocolo')).toMatchObject({ falta: true, nota: 'A distribuidora é obrigada a dar o número' });
    }
  });

  it('mais de 5 anos depois, não se oferece pedir', () => {
    const t = telaEm('2032-01-27', casoCom([], { comida: [COMIDA[0].id] }));
    expect([t.topo.titulo, t.fazer.map((f) => f.titulo)]).toEqual(['Passou o prazo para pedir', ['A comida perdida']]);
  });
});

describe('o que pede alguém', () => {
  it('o que tem data hoje, o que venceu e o que se pode reclamar; o resto é só esperar', () => {
    const pede = Object.fromEntries(MOMENTOS.map(([m, hoje, passos]) => [m, oQuePedeOCaso(comOEstadoEm(hoje, casoCom(passos)).estado, 'Freezer da batata', hoje)]));
    expect(pede).toEqual({
      pedir: { titulo: 'Freezer da batata: peça hoje à distribuidora', texto: 'O texto está pronto. Com o pedido de hoje, ela tem até quinta, 28/01 para vir olhar', dia: null },
      vistoria: { titulo: 'Freezer da batata: a vistoria é hoje', texto: 'A distribuidora tem até o fim do dia', dia: '2027-01-28' },
      passou: { titulo: 'Freezer da batata: ninguém veio olhar', texto: 'O prazo passou, e a loja já pode consertar', dia: '2027-01-28' },
      resposta: null,
      sem_resposta: { titulo: 'Freezer da batata: passou o prazo da resposta', texto: 'Era até sexta, 12/02. Dá para reclamar', dia: '2027-02-12' },
      negou: { titulo: 'Freezer da batata: a distribuidora disse não', texto: 'Ainda dá para reclamar na Ouvidoria. O texto está pronto', dia: '2027-02-12' },
      pagar: null,
      sem_pagamento: { titulo: 'Freezer da batata: passou o prazo da distribuidora', texto: 'Era até quinta, 04/03 para consertar, trocar ou pagar', dia: '2027-03-04' },
      fim: null,
    });
  });

  it('a véspera da vistoria não pede nada; a reclamação que já saiu para de pedir', () => {
    const vespera = comOEstadoEm('2027-01-27', casoCom([PEDIDO, O_NUMERO]));
    expect([vespera.estado.momento, oQuePedeOCaso(vespera.estado, 'Freezer', '2027-01-27')]).toEqual(['vistoria', null]);
    const [, hoje, passos] = daVez('negou');
    expect(oQuePedeOCaso(comOEstadoEm(hoje, casoCom([...passos, passo('ouvidoria', '2027-02-12', { numero: '88' })])).estado, 'Freezer', hoje)).toBeNull();
  });
});

describe('o que a tela nunca diz', () => {
  const TODAS = MOMENTOS.map(([m]) => [m, JSON.stringify(tela(m))] as const);

  it('que a distribuidora tem de pagar, que o pedido vai ser aceito, nem para trocar; e nenhum travessão', () => {
    for (const [momento, texto] of TODAS) {
      for (const proibido of [/tem de pagar|têm de pagar|é obrigada a pagar|vai pagar|vão pagar/i, /\btroque\b|compre um|compre outro/i, /garantid|com certeza|vai dar certo|vão aceitar/i, /[—–]/, /regra manda pagar/i])
        expect([momento, proibido.source, proibido.test(texto)]).toEqual([momento, proibido.source, false]);
    }
  });

  it('nenhum número em reais, nem porcentagem, a quem não vê valores: nem na comida, nem no texto, nem no que eles pagaram', () => {
    for (const [momento] of MOMENTOS) {
      const semVer = semSorteio(tela(momento, undefined, { veValores: false }));
      expect([momento, /R\$\s*-?\d|\d\s?%|[Cc]entavos|357,60|135,00|119,80|612,40|3\.890/.exec(semVer)?.[0] ?? null]).toEqual([momento, null]);
    }
    // A mesma tela, com valores, mostra os dois: a prova olha para o lugar certo.
    expect([/612,40/.test(TODAS[1][1]), /3\.890,00/.test(TODAS[8][1])]).toEqual([true, true]);
  });
});

describe('quem mexe no caso', () => {
  const [, hoje, passos] = daVez('vistoria');
  const pode = (muda: boolean, colaboradorId: string) => telaEm(hoje, casoCom(passos), { muda, quem: { colaboradorId, nome: 'Rafael', categoria: muda ? 'gerente' : 'execucao' } }).pode;

  it('quem abriu e quem anotou, o gerente e o presidente; os outros da equipe só anotam', () => {
    expect(pode(true, 'paulo')).toEqual({ anotar: true, mudar: true, decidir: true, valores: true, desfazer: { passoId: O_NUMERO.id, titulo: 'Protocolo' } });
    expect(pode(false, 'marina')).toEqual({ anotar: true, mudar: true, decidir: false, valores: true, desfazer: { passoId: O_NUMERO.id, titulo: 'Protocolo' } });
    expect(pode(false, 'rafael')).toEqual({ anotar: true, mudar: false, decidir: false, valores: true, desfazer: null });
    expect(tela('vistoria', undefined, { veValores: false }).pode.valores).toBe(false);
  });

  it('a resposta e o que eles fizeram são do gerente e do presidente: a equipe vê a linha, com quem falar, e não o botão', () => {
    const naEquipe = (momento: Parameters<typeof tela>[0], chave: string) => tela(momento, undefined, { muda: false }).fazer.find((f) => f.chave === chave)!;
    expect(naEquipe('resposta', 'resposta')).toMatchObject({ botao: null, texto: expect.stringMatching(/^Eles têm até .+\. Quem anota é o gerente ou o presidente$/) });
    expect(naEquipe('pagar', 'pago').botao).toBeNull();
    expect(tela('resposta').fazer.find((f) => f.chave === 'resposta')!.botao).not.toBeNull();
    // O resto continua com a equipe; a comida, com quem mexe no caso.
    expect(naEquipe('vistoria', 'vieram').botao).not.toBeNull();
    const semEscolher = telaEm(hoje, casoCom(passos), { muda: false, quem: { colaboradorId: 'rafael', nome: 'Rafael', categoria: 'execucao' } }).fazer.find((f) => f.chave === 'comida')!;
    expect(semEscolher).toMatchObject({ botao: null, texto: expect.stringMatching(/Quem escolhe é quem abriu o caso, o gerente ou o presidente$/) });
  });

  it('encerrado, nada se anota; dá para desfazer o fim', () => {
    const t = tela('fim');
    expect(t.pode).toMatchObject({ anotar: false, mudar: false, decidir: false, desfazer: { titulo: 'Pagaram' } });
    expect([t.prazos, t.naoPodem]).toEqual([[], []]);
  });

  it('a hora do servidor não se muda; a que a pessoa informou, sim', () => {
    expect(tela('vistoria').dados.mudaCaiu).toBe(false);
    const pessoa = casoCom([]);
    expect(telaEm('2027-01-27', { ...pessoa, queda: { ...pessoa.queda, origem: 'pessoa', voltouEm: null } }).dados).toMatchObject({ mudaCaiu: true, caiuDia: '2027-01-26', caiuHora: '21:32', voltouDia: null, voltouHora: null });
  });
});

describe('as fotos e a história', () => {
  it('a foto do papel da vistoria sai com o passo dela; a solta, quem mandou tira', () => {
    const passos = [PEDIDO, O_NUMERO, passo('vistoria', '2027-01-28', { como: 'com_papel', fotoRef: '/m/papel.jpg' }), passo('foto', '2027-01-28', { como: 'visor', fotoRef: '/m/visor.jpg', em: relogio.instante('2027-01-28', '11:00') })];
    const t = telaEm('2027-01-28', casoCom(passos));
    expect(t.fotos.map((f) => [f.nome, f.quando, f.tira])).toEqual([['Vieram olhar e deixaram o papel', 'Às 10:00', false], ['Foto do visor', 'Às 11:00', true]]);
    expect(t.juntei.find((l) => l.rotulo === 'Fotos')).toMatchObject({ valor: '2, com a hora', nota: 'Papel e visor' });
    // A foto não é o "último passo": o que se desfaz é a vistoria.
    expect(t.pode.desfazer).toEqual({ passoId: passos[2].id, titulo: 'Vieram olhar e deixaram o papel' });
  });

  it('a história vem do mais novo para o mais antigo, com quem anotou, e o desfeito some', () => {
    const errada = passo('vistoria', '2027-01-28', { como: 'com_papel' });
    const t = telaEm('2027-01-28', casoCom([PEDIDO, O_NUMERO, errada, passo('desfez', null, { desfazId: errada.id })]));
    expect(t.historia.map((h) => [h.titulo, h.quando, h.texto])).toEqual([
      ['Protocolo', 'Quarta, 27/01', 'Número 2027.0127.4418. Anotado por Marina L.'],
      ['Pedido à distribuidora', 'Quarta, 27/01, às 09:50', 'Anotado por Marina L.'],
    ]);
    expect([t.momento, t.abriu]).toEqual(['vistoria', 'Aberto por Marina L. em quarta, 27/01']);
  });

  it('o que se diz depois de guardar é a próxima data deles', () => {
    const e = (hoje: string, p: ReturnType<typeof passo>[]) => comOEstadoEm(hoje, casoCom(p)).estado;
    expect(feitoDoPasso('pedido', e('2027-01-27', [PEDIDO]), '2027-01-27')).toBe('Guardado. Eles têm até quinta, 28/01 para vir olhar.');
    expect(feitoDoPasso('ninguem_veio', e('2027-01-28', [PEDIDO, passo('ninguem_veio', '2027-01-28')]), '2027-01-28')).toBe('Guardado. Eles têm até quinta, 28/01 para vir olhar.');
    expect(feitoDoPasso('ninguem_veio', e('2027-01-29', [PEDIDO, passo('ninguem_veio', '2027-01-28')]), '2027-01-29')).toBe('Guardado. O prazo era até quinta, 28/01. A loja já pode consertar.');
    expect([feitoDoPasso('foto', e('2027-01-27', []), '2027-01-27'), feitoDoPasso('fim', e('2027-01-27', []), '2027-01-27')]).toEqual(['Foto guardada, com a hora.', 'Guardado. O caso está encerrado.']);
  });
});

describe('o aparelho que não guarda comida', () => {
  it('tem 10 dias corridos, a tela diz por quê, e a comida só aparece se alguém escolheu', () => {
    const forno = aparelhoDoDesenho('ar1');
    const t = telaEm('2027-01-28', casoCom([PEDIDO, O_NUMERO], { guardaComida: false, aparelhoId: 'ar1' }), { aparelho: forno });
    // 06/02 é sábado, e segunda e terça são Carnaval: na dúvida, o dia mais tarde para eles.
    expect(t.prazos[0].texto).toBe('Até quarta, 10/02. São 10 dias, porque ele não guarda comida nem remédio.');
    expect(t.fazer.map((f) => f.chave)).not.toContain('comida');
    expect(t.naoPodem).not.toContain('Abater conta atrasada, porque ele guarda comida.');
    expect(momentoDoCaso(comOEstadoEm('2027-01-28', casoCom([PEDIDO], { guardaComida: false })).estado.conta, comOEstadoEm('2027-01-28', casoCom([PEDIDO], { guardaComida: false })).estado.prazos, '2027-01-28')).toBe('vistoria');
  });

  it('a queda sem a hora da volta sai só com a hora em que caiu', () => {
    const c = casoCom([]);
    const t = telaEm('2027-01-27', { ...c, queda: { ...c.queda, voltouEm: null, caiuEm: CAIU } });
    expect(t.juntei[0].valor).toBe('Terça, 26/01, às 21:32');
  });
});
