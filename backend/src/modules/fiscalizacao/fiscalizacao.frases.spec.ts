import type { Caso, Nomes } from './caso';
import * as f from './fiscalizacao.frases';
import { FOLGA_DE_FABRICA, compararCasos, proximosDias } from './fiscalizacao.regras';
import { AGORA, IDS, doDesenho, noDesenho } from './prototipo.teste-spec';

// OS TEXTOS DO PAPEL DE FISCAL (QF1). A faixa da gaveta, a nota da situação e "Os próximos dias" saem do próprio script do protótipo, sem copiar. Uma
// troca só, de propósito: o nome de quem responde vem do cadastro ("para Reis Advogados"), e o script diz "ao Dr. Reis" — o Regem não sabe se é ele ou ela.

const NOMES: Nomes = { advogado: 'Dr. Reis', contadora: 'Rita' };
const SEM_NOMES: Nomes = { advogado: null, contadora: null };
const HOJE = AGORA.dia;
const SP = { uf: 'SP', codigoMunicipio: 3550308 };
const noCadastro = (t: string): string => t.replace(/ao Dr\. Reis/g, 'para Dr. Reis').replace(/à Rita/g, 'para Rita');

describe('como no protótipo', () => {
  const casos = IDS.map((id) => doDesenho(id)).sort(compararCasos);

  it.each(IDS)('%s: a faixa do alto da gaveta', (id) => {
    const t = f.topoDoCaso(doDesenho(id));
    expect([t.tom, t.titulo, t.texto]).toEqual(noDesenho(`topoCaso(casoD('${id}'))`));
  });

  it.each(IDS)('%s: a nota embaixo da situação', (id) => {
    expect(f.notaDaSituacao(doDesenho(id))).toBe(noDesenho(`subSit(casoD('${id}'))`));
  });

  it('a faixa dos urgentes e "O que pede você"', () => {
    const [titulo, texto] = noDesenho<[string, string]>(`(function () {
      var U = CASOS.filter(function (c) { return sit(c) === 'urgente'; }).sort(ordem);
      return [plural(U.length, 'papel urgente', 'papéis urgentes'), U.map(function (c) { return c.orgao + ': mande ' + QUEM[c.para][1] + ' até ' + (ate(seguro(c)[0]) === 0 ? 'hoje' : 'amanhã') + (seguro(c)[1] ? ', às ' + seguro(c)[1] : '') + '.'; }).join(' ')];
    })()`);
    expect(f.faixaDosUrgentes(casos, NOMES)).toEqual({ tom: 'crit', titulo, texto: noCadastro(texto) });
    expect(f.faixaDosUrgentes(casos.filter((c) => c.situacao !== 'urgente'), NOMES)).toEqual({ tom: 'ok', titulo: 'Nenhum prazo apertado', texto: '' });
    // A pasta é da fase QF3: até lá, o que se manda é o papel.
    const pede = noDesenho<string[]>(`faltamMandar().map(function (c) { return c.id === 'bomb' ? 'Já está arrumado. Falta responder' : 'Mandar o papel ' + QUEM[c.para][1] + ' até ' + emQue(seguro(c)); })`);
    expect(casos.filter((c) => c.situacao === 'urgente' || c.situacao === 'corre').map((c) => f.oQuePede(c, NOMES))).toEqual(pede.map(noCadastro));
  });

  it('"Os próximos dias": a data, de quem é, qual das duas e a cor', () => {
    const doScript = noDesenho<[string, string, string, string][]>(`eventos().map(function (e) {
      return [emQue(e[0]), e[1].orgao + ', ' + LOJAS[e[1].l].nome, e[2] === 'seguro' ? 'Dia seguro' : 'Último dia', ate(e[0][0]) <= 1 ? (e[2] === 'seguro' ? 'warn' : 'crit') : 'neu'];
    })`);
    const daqui = proximosDias(casos, AGORA).map((e) => {
      const l = f.nosProximosDias(e, casos.find((c) => c.id === e.id)!);
      return [l.quando, l.texto, l.qual, l.tom];
    });
    expect(daqui).toEqual(doScript);
  });

  it('as colunas da lista', () => {
    expect(casos.map((c) => [c.id, f.ultimoNaLista(c), f.seguroNaLista(c), f.queEhIsto(c)])).toEqual([
      ['procon', '09/04, às 15:00', '08/04, às 15:00', 'Pedido de informação'], ['vigi', '16/04', '09/04', 'Auto de infração'], ['trab', '15/04', '12/04', 'Pedido de informação'],
      ['bomb', '23/04', '16/04', 'Auto de infração'], ['dez', 'Entregue em 30/12/2026', null, 'Auto de infração'], ['bal', 'Sem prazo', null, 'Só orientou'],
    ]);
  });

  it('a caixa do Ministério do Trabalho', () => {
    const doScript = noDesenho<string>(`'O aviso entrou em ' + brs(casoD('trab').chegou) + ' e foi aberto em ' + brs(casoD('trab').em) + '. Depois de 15 dias, em ' + brs(mais(casoD('trab').chegou, 15)) + ', valeria como lido mesmo fechado.'`);
    expect(f.aCaixaDoMinisterio(doDesenho('trab'))).toBe(doScript);
    expect(f.aCaixaDoMinisterio(doDesenho('vigi'))).toBeNull();
    expect(f.aCaixaDoMinisterio(doDesenho('trab', { recebidoDia: '2027-04-12' }))).toBe(
      'O aviso entrou em segunda, 22/03. Depois de 15 dias, em terça, 06/04, ele vale como lido mesmo fechado: é desse dia que o prazo conta.',
    );
  });
});

describe('o prazo, com a conta à mostra', () => {
  const linhas = (c: Caso, n = NOMES) => Object.fromEntries(f.oPrazo(c, n, FOLGA_DE_FABRICA).map((l) => [l.rotulo, l.nota ? `${l.valor} | ${l.nota}` : l.valor]));

  it('dias corridos, com o dia seguro puxado do fim de semana', () => {
    expect(linhas(doDesenho('vigi'))).toEqual({
      'A loja soube em': 'terça, 06/04, às 14:40', 'Prazo escrito': '10 dias | Não diz "úteis". Conto corridos, que acabam antes', 'Último dia': 'sexta, 16/04',
      'Dia seguro': 'sexta, 09/04 | Dá 5 dias para Dr. Reis, sem cair no fim de semana',
    });
  });

  it('horas, e dias úteis', () => {
    expect(linhas(doDesenho('procon'))).toEqual({
      'A loja soube em': 'quarta, 07/04, às 15:00', 'Prazo escrito': '48 horas | Corridas, com hora marcada', 'Último momento': 'sexta, 09/04, às 15:00', 'Horário seguro': 'quinta, 08/04, às 15:00 | 24 horas antes',
    });
    expect(linhas(doDesenho('bomb'))).toMatchObject({ 'Prazo escrito': '30 dias úteis | Sem sábado, domingo e feriado', 'Último dia': 'sexta, 23/04' });
  });

  it('sem o nome no cadastro, e quando quem responde é a loja', () => {
    expect(linhas(doDesenho('vigi'), SEM_NOMES)['Dia seguro']).toBe('sexta, 09/04 | Dá 5 dias ao advogado, sem cair no fim de semana');
    expect(linhas(doDesenho('trab'), SEM_NOMES)['Dia seguro']).toBe('segunda, 12/04 | Dá 3 dias à contabilidade');
    expect(linhas(doDesenho('trab', { responde: 'loja' }))['Dia seguro']).toBe('segunda, 12/04 | Dá 3 dias à loja');
  });

  it('o prazo que acaba no domingo diz com que dia contar; o feriado, por que o dia seguro voltou', () => {
    const domingo = doDesenho('vigi', { recebidoDia: HOJE });
    expect(linhas(domingo)['Último dia']).toBe('domingo, 18/04 | Cai num dia sem expediente. Conte com sexta, 16/04');
    // 26/04 menos 5 é 21/04, Tiradentes.
    expect(linhas(doDesenho('vigi', { prazo: { ate: '2027-04-26' } }))['Dia seguro']).toBe('terça, 20/04 | Dá 5 dias para Dr. Reis, sem cair em dia parado');
  });

  it('o papel que chegou em cima da hora, sem o prazo, e sem o dia em que chegou', () => {
    expect(linhas(doDesenho('vigi', { recebidoDia: HOJE, prazo: { quantos: 3, unidade: 'dias' } }))['Dia seguro']).toBe('quinta, 08/04 | O papel já chegou em cima da hora');
    expect(linhas(doDesenho('vigi', { prazo: null }))).toEqual({ 'A loja soube em': 'terça, 06/04, às 14:40', 'Prazo escrito': 'Falta conferir no papel' });
    expect(linhas(doDesenho('vigi', { prazo: 'sem' }))['Prazo escrito']).toBe('O papel não diz | Pergunte a quem responde, e anote aqui');
    expect(linhas(doDesenho('vigi', { recebidoDia: null, recebidoHora: null }))['A loja soube em']).toBe('Falta dizer');
  });

  it('depois de entregue, e na visita sem papel, não há prazo para contar', () => {
    expect([f.oPrazo(doDesenho('dez'), NOMES, FOLGA_DE_FABRICA), f.oPrazo(doDesenho('bal'), NOMES, FOLGA_DE_FABRICA)]).toEqual([[], []]);
  });
});

describe('o que o desenho não mostra', () => {
  const em = (dia: string, hora = '10:20') => ({ dia, hora });
  const topo = (c: Caso) => { const t = f.topoDoCaso(c); return `${t.tom} | ${t.titulo} | ${t.texto}`; };

  it('o dia seguro que passou, e o prazo que acabou', () => {
    const passou = doDesenho('vigi', {}, em('2027-04-13'));
    expect(topo(passou)).toBe('crit | O dia seguro passou | O último é sexta, 16/04. Hoje é o dia 7 de 10.');
    expect([f.notaDaSituacao(passou), f.oQuePede(passou, NOMES)]).toEqual(['O último é em 3 dias', 'O dia seguro passou. O último é sexta, 16/04']);
    expect(f.faixaDosUrgentes([passou], NOMES).texto).toBe('Vigilância Sanitária: o último é em 3 dias.');
    const acabou = doDesenho('vigi', {}, em('2027-04-19'));
    expect(topo(acabou)).toBe('crit | O prazo acabou em sexta, 16/04 | Se a defesa já saiu, anote o protocolo. Se não saiu, fale hoje com quem responde.');
    expect([f.notaDaSituacao(acabou), f.faixaDosUrgentes([acabou], NOMES).texto]).toEqual(['O prazo acabou há 3 dias', 'Vigilância Sanitária: o prazo acabou em sexta, 16/04.']);
  });

  it('com hora marcada, a hora conta: às 15:01 o horário seguro passou', () => {
    expect(topo(doDesenho('procon', {}, em(HOJE, '15:01')))).toBe('crit | O horário seguro passou | O último é sexta, 09/04, às 15:00. Faltam 23h59.');
    expect(topo(doDesenho('procon', {}, em('2027-04-09', '15:01')))).toBe('crit | O prazo acabou em sexta, 09/04, às 15:00 | Se a resposta já saiu, anote o protocolo. Se não saiu, fale hoje com quem responde.');
  });

  it('no dia em que chega, em dias úteis e com a data pronta', () => {
    expect(f.topoDoCaso(doDesenho('vigi', { recebidoDia: HOJE })).texto).toBe('O último é domingo, 18/04. O prazo começa a contar amanhã.');
    expect(f.topoDoCaso(doDesenho('bomb', { pontos: { total: 1, feitos: 0, ate: null, arrumadoDia: null } })).texto).toBe('O último é sexta, 23/04. Faltam 15 dias.');
    expect(f.topoDoCaso(doDesenho('vigi', { prazo: { ate: '2027-04-20' } })).texto).toBe('O último é terça, 20/04. Faltam 12 dias.');
  });

  it('sem o prazo, e com a foto ainda na caixa', () => {
    const sem = doDesenho('vigi', { prazo: null });
    expect([topo(sem), f.notaDaSituacao(sem), f.oQuePede(sem, NOMES), f.ultimoNaLista(sem)]).toEqual([
      'crit | Falta conferir o prazo | Ele já pode estar correndo. Veja no papel quanto tempo a loja tem, e em que dia ele chegou.', 'Falta conferir o prazo', 'Falta conferir o prazo', 'Falta conferir',
    ]);
    // Quem já conferiu e viu que o papel não diz o prazo não é mandado de volta ao papel.
    const naoDiz = doDesenho('vigi', { prazo: 'sem' });
    expect([topo(naoDiz), f.notaDaSituacao(naoDiz), f.ultimoNaLista(naoDiz), f.faixaDosUrgentes([naoDiz], NOMES).texto]).toEqual([
      'crit | O papel não diz o prazo | Ele já pode estar correndo. Pergunte a quem responde quanto tempo a loja tem, e anote aqui.', 'O papel não diz o prazo', 'Sem prazo',
      'Vigilância Sanitária: o papel não diz o prazo.',
    ]);
    const caixa = doDesenho('vigi', { papel: 'na_caixa', prazo: null });
    expect([topo(caixa), f.queEhIsto(caixa), f.faixaDosUrgentes([caixa], NOMES).texto]).toEqual([
      'crit | Falta conferir o papel | O prazo já pode estar correndo. Abra o papel e guarde com as datas.', 'Papel esperando você', 'Vigilância Sanitária: falta conferir o papel.',
    ]);
  });

  it('quem responde é a loja, e já arrumou mas o dia seguro passou', () => {
    const loja = doDesenho('procon', { responde: 'loja' });
    expect([f.oQuePede(loja, NOMES), f.faixaDosUrgentes([loja], NOMES).texto]).toEqual(['Responder até quinta, 08/04, às 15:00', 'Procon: responda até hoje, às 15:00.']);
    expect(topo(doDesenho('bomb', {}, em('2027-04-19')))).toBe('crit | Já está arrumado. Falta responder | Até sexta, 23/04. O dia seguro passou.');
  });

  it('a decisão: aceita, a multa que ficou e a que foi paga', () => {
    const fim = (m: Partial<Caso>) => { const c = doDesenho('dez', { encerradoDia: '2027-04-07', ...m }); return [topo(c), f.notaDaSituacao(c), f.ultimoNaLista(c), f.seguroNaLista(c)]; };
    expect(fim({ decisao: 'aceita' })).toEqual(['ok | Encerrado | A defesa foi aceita em quarta, 07/04.', 'Defesa aceita em 07/04', '05/01', null]);
    expect(fim({ decisao: 'multa', decisaoValor: 420000 }).slice(0, 2)).toEqual(['info | Encerrado | A multa ficou, de R$ 4.200,00. A decisão chegou em quarta, 07/04.', 'A multa ficou, em 07/04']);
    expect(fim({ decisao: null, multaPaga: true }).slice(0, 2)).toEqual(['ok | Encerrado | A multa foi paga em quarta, 07/04.', 'Multa paga em 07/04']);
  });

  it('entregue hoje, e quem entregou não recebeu número', () => {
    const c = doDesenho('vigi', { entregueDia: HOJE, protocolo: null });
    expect([topo(c), f.notaDaSituacao(c)]).toEqual(['info | Esperando a decisão | A defesa foi entregue em quinta, 08/04, sem número de protocolo.', 'Defesa entregue hoje']);
  });

  it('a visita sem papel: o que falta arrumar, e a que não pediu nada', () => {
    const falta = doDesenho('bal', { pontos: { total: 3, feitos: 1, ate: '2027-04-20', arrumadoDia: null } });
    expect([topo(falta), f.notaDaSituacao(falta), f.oQuePede(falta, NOMES)]).toEqual([
      'warn | Falta arrumar 2 coisas | Até terça, 20/04. Esta foi a visita que orienta. A próxima já pode multar.', 'Arrumar até 20/04', 'Falta arrumar 2 coisas, até terça, 20/04',
    ]);
    const nada = doDesenho('bal', { pontos: { total: 0, feitos: 0, ate: null, arrumadoDia: null } });
    expect([topo(nada), f.notaDaSituacao(nada)]).toEqual(['ok | Encerrado | Ele não pediu nada. Esta foi a visita que orienta. A próxima já pode multar.', 'Não pediu nada']);
    const urgente = doDesenho('bal', { pontos: { total: 1, feitos: 0, ate: '2027-04-09', arrumadoDia: null } });
    expect(f.faixaDosUrgentes([urgente], NOMES).texto).toBe('Fiscal da balança: arrume até amanhã.');
  });

  it('mais de três urgentes: a faixa diz três e conta o resto', () => {
    const l = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...doDesenho('vigi'), id }));
    expect(f.faixaDosUrgentes(l, NOMES)).toMatchObject({ titulo: '5 papéis urgentes', texto: expect.stringMatching(/ E mais 2\.$/) });
  });

  it('outro órgão, com o nome que a pessoa escreveu', () => {
    const c = doDesenho('vigi', { orgao: 'outro', orgaoNome: 'Conselho Regional' });
    expect([f.nomeDoOrgao(c), f.orgaoELoja(c), f.nomeDoOrgao({ orgao: 'outro', orgaoNome: null })]).toEqual(['Conselho Regional', 'Conselho Regional, Loja Norte', 'Outro órgão']);
  });
});

describe('o que o papel diz', () => {
  it('o auto diz o valor da multa, ou que o papel não diz', () => {
    expect(f.oQueDiz(doDesenho('vigi'))).toEqual({
      titulo: 'O que o papel diz', linhas: [{ rotulo: 'Diz que', valor: 'Câmara fria e etiqueta de validade' }, { rotulo: 'Multa', valor: 'O papel não diz o valor' }, { rotulo: 'Número', valor: '0112/2027' }],
    });
    const com = f.oQueDiz(doDesenho('dez', { multa: 420000, desconto: { porcento: 20, ate: '2027-01-10', desiste: true } })).linhas;
    expect(com.slice(1, 3)).toEqual([{ rotulo: 'Multa', valor: 'R$ 4.200,00' }, { rotulo: 'Desconto', valor: '20% até 10/01', nota: 'É desistir da defesa' }]);
    expect(f.oQueDiz(doDesenho('vigi', { multa: 0 })).linhas[1]).toEqual({ rotulo: 'Multa', valor: 'O papel não traz multa' });
  });
  it('o pedido de informação pede, e a visita sem papel só falou', () => {
    expect(f.oQueDiz(doDesenho('procon')).linhas[0]).toEqual({ rotulo: 'Pede', valor: 'Destilados vendidos de janeiro a março' });
    expect(f.oQueDiz(doDesenho('bal'))).toEqual({ titulo: 'O que ele falou', linhas: [{ rotulo: 'Deixou papel?', valor: 'Não' }, { rotulo: 'Pediu', valor: 'Selo da balança' }] });
  });
});

describe('o recado para quem responde', () => {
  it('diz o que chegou, quando e as duas datas, e nada do que o papel aponta', () => {
    expect(f.recadoParaQuemResponde(doDesenho('vigi'))).toBe(
      'Chegou um papel de fiscal na Loja Norte. Vigilância Sanitária: Auto de infração nº 0112/2027, recebido em terça, 06/04, às 14:40. O prazo escrito é de 10 dias. Pela minha conta, o último dia é sexta, 16/04, e quero deixar tudo com você até sexta, 09/04. Posso mandar o papel?',
    );
    const comTudo = f.recadoParaQuemResponde(doDesenho('vigi', { multa: 420_000, assunto: 'Câmara fria com porta sem vedação' }));
    expect(comTudo).not.toMatch(/4\.200|420000|Câmara|vedação/);
  });
  it('com o dia seguro já passado, sem o prazo e com o papel que não diz', () => {
    expect(f.recadoParaQuemResponde(doDesenho('vigi', {}, { dia: '2027-04-12', hora: '10:20' }))).toMatch(/o último dia é sexta, 16\/04\. Posso mandar o papel\?$/);
    expect(f.recadoParaQuemResponde(doDesenho('vigi', { prazo: null }))).toMatch(/Ainda não confirmei o prazo\. Posso mandar o papel\?$/);
    expect(f.recadoParaQuemResponde(doDesenho('vigi', { prazo: 'sem', numero: null, recebidoDia: null }))).toBe(
      'Chegou um papel de fiscal na Loja Norte. Vigilância Sanitária: Auto de infração. Ele não diz prazo. Posso mandar o papel?',
    );
  });
});

describe('antes de pagar (QF-5 e QF-6)', () => {
  const itens = (o: Partial<f.OutrasVezes>, c = doDesenho('vigi'), loja: typeof SP | null = SP) =>
    f.antesDePagar(c, { pequena: true, nestaLoja: null, emOutra: null, ...o }, loja)!.itens.map((i) => `${i.rotulo} | ${i.titulo} | ${i.detalhe}`);

  it('mostra o que ajuda e o que atrapalha, com as palavras do desenho', () => {
    expect(itens({ emOutra: { loja: 'Loja Centro', dia: '2026-12-21' } }).slice(0, 2)).toEqual([
      'A favor | Pode ter direito à visita que só orienta | A empresa é pequena, e não achei visita da Vigilância antes nesta loja',
      'Contra | Pode contar como repetição | A Loja Centro teve um auto da Vigilância em 21/12/2026',
    ]);
  });

  it('já teve visita nesta loja; o porte que o Regem não sabe; e a empresa que não é pequena', () => {
    expect(itens({ nestaLoja: '2026-12-21' })[0]).toBe('Contra | Pode contar como repetição | Já teve visita ou papel da Vigilância nesta loja em 21/12/2026');
    expect(itens({ pequena: null })[0]).toBe(
      'A confirmar | Pode ter direito à visita que só orienta | Vale para a micro e a pequena empresa, e não achei visita da Vigilância antes nesta loja. O porte da sua, confirme com a contabilidade',
    );
    expect(itens({ pequena: false })[0]).toBe('Bom saber | A visita que só orienta não vale aqui | Ela é da micro e da pequena empresa');
  });

  it('o desconto sempre com o que a loja perde: o do papel; sem ele, o da lei', () => {
    expect(itens({}).at(-1)).toBe('Tem preço | 20% a menos para quem paga em 20 dias | É desistir da defesa. É a regra da lei: confira no papel');
    const doPapel = (desiste: boolean) => itens({}, doDesenho('vigi', { desconto: { porcento: 12.5, ate: '2027-04-20', desiste } })).at(-1);
    expect(doPapel(true)).toBe('Tem preço | 12,5% a menos para quem paga até 20/04 | O papel diz que é desistir da defesa');
    expect(doPapel(false)).toBe('Tem preço | 12,5% a menos para quem paga até 20/04 | É desistir da defesa');
    const bombeiros = itens({}, doDesenho('bomb', { desconto: { porcento: 50, ate: null, desiste: false } })).at(-1);
    expect(bombeiros).toBe('Tem preço | 50% a menos para quem paga logo | Pode ser desistir da defesa. Pergunte antes');
  });

  it('só no auto que ainda se responde', () => {
    const nada = (c: Caso) => f.antesDePagar(c, { pequena: true, nestaLoja: null, emOutra: null }, SP);
    expect(['procon', 'dez', 'bal'].map((id) => nada(doDesenho(id)))).toEqual([null, null, null]);
  });
});

describe('a parte da loja', () => {
  const ponto = (p: Partial<f.PontoDito>): f.PontoDito => ({ texto: 'Etiquetar as 2 carnes', ate: null, feitoDia: null, comFoto: false, com: 'Paulo', ...p });
  it('o que falta, até quando, e o que já foi feito', () => {
    const r = (p: Partial<f.PontoDito>) => { const x = f.rotuloDoPonto(ponto(p), HOJE); return `${x.tom} | ${x.texto} | ${f.detalheDoPonto(ponto(p), HOJE)}`; };
    expect([r({ ate: '2027-04-09' }), r({ ate: HOJE }), r({ ate: '2027-04-07' }), r({})]).toEqual(['warn | Até sexta, 09/04 | Com Paulo', 'warn | Até hoje | Com Paulo', 'crit | Era até quarta, 07/04 | Com Paulo', 'warn | Falta arrumar | Com Paulo']);
    expect([r({ feitoDia: '2026-12-22', comFoto: true }), r({ feitoDia: '2027-04-06' })]).toEqual(['ok | Com foto | Feito em 22/12/2026', 'neu | Sem foto | Feito em 06/04']);
  });
  it('a faixa do gerente é a do desenho, e a lista dele só tem o órgão e o dia', () => {
    const doScript = noDesenho<string>(`(function () {
      var T = TAR.filter(function (x) { return casoD(x.c).l === 'centro'; }), A = T.filter(function (x) { return !x.fez; });
      return 'Aqui está a sua parte: ' + plural(A.length, 'coisa aberta', 'coisas abertas') + ' e ' + plural(T.length - A.length, 'feita', 'feitas') + '.';
    })()`);
    expect(f.faixaDoGerente(2, 2)).toEqual({ tom: 'info', titulo: 'O papel do fiscal fica com o presidente', texto: doScript });
    expect([f.visitaDoGerente({ dia: '2027-04-05', pelaCaixa: true }, HOJE), f.visitaDoGerente({ dia: '2026-12-21', pelaCaixa: false }, HOJE)]).toEqual(['Pela caixa eletrônica, em 05/04', 'Em 21/12/2026']);
  });
});
