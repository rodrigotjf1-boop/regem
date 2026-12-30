import type { AcaoDoMes } from './pacote.comum';
import { emPalavras, faixaDoQueNaoFoi, filtrarMeses, mesNaLista, mesPorDentro, nenhumMes, seApagaram, type ParaOMes } from './pacote.meses';
import { partesDe, PARTES, type Cuida } from './pacote.partes';
import type { Envio, Historico, Mudou } from './pacote.recebimento';

// OS MESES MANDADOS, sem banco: os do protótipo. Setembro com uma cobrança, outubro recebido, novembro com uma correção e dezembro por mandar.

const HOJE = '2027-01-04';
const em = (dia: string, hora = '10:00'): Date => new Date(`${dia}T${hora}:00-03:00`);
const NOMES = { rita: ['Rita Moraes', 'fiscal'], paulo: ['Paulo Siqueira', 'folha'], ivo: ['Ivo Braga', 'tudo'] } as const;
type Quem = keyof typeof NOMES;

const envio = (quem: Quem, dia: string, x: Partial<Envio> = {}): Envio => {
  const [nome, cuida] = NOMES[quem] as readonly [string, Cuida];
  return {
    id: `${quem}-${dia}`, pessoaId: quem, tipo: 'mes', correcaoId: null, partes: partesDe(cuida, PARTES), em: em(dia), valeAte: dia, venceu: true, parado: null, paradoEm: null, aberturas: 1,
    abriuEm: em(dia, '12:00'), pediuOutroEm: null, nome, cuida, naLista: true, ...x,
  };
};
const recibo = (quem: Quem, dia: string, hora: string, correcaoId: string | null = null) => ({ pessoaId: quem, correcaoId, em: em(dia, hora) });
const historia = (x: Partial<Historico>): Historico => ({ envios: [], recibos: [], correcoes: [], mudancas: [], ...x });
const BRUNO: Mudou = {
  id: 'm1', parte: 'ponto', chave: 'bruno|2026-11-28', lojaId: 'centro', pessoaId: 'bruno', quem: 'Bruno Nunes', oQue: 'sábado, 28/11', antes: 'Saída às 23:10', depois: 'Saída às 22:10',
  efeito: '1 hora extra a menos', vistaEm: em('2026-12-07', '07:00'), correcaoId: 'c1',
};

const SETEMBRO = historia({ envios: [envio('rita', '2026-10-01', { aberturas: 4 }), envio('paulo', '2026-10-01', { aberturas: 2 })], recibos: [recibo('rita', '2026-10-06', '09:02'), recibo('paulo', '2026-10-02', '14:26')] });
const OUTUBRO = historia({ envios: [envio('rita', '2026-11-03', { aberturas: 2 }), envio('paulo', '2026-11-03')], recibos: [recibo('rita', '2026-11-03', '17:12'), recibo('paulo', '2026-11-04', '11:05')] });
const NOVEMBRO = historia({
  envios: [envio('rita', '2026-12-02', { aberturas: 3 }), envio('paulo', '2026-12-02', { aberturas: 1 }), envio('paulo', '2026-12-07', { tipo: 'correcao', correcaoId: 'c1' })],
  recibos: [recibo('rita', '2026-12-03', '15:20'), recibo('paulo', '2026-12-02', '16:41'), recibo('paulo', '2026-12-08', '09:00', 'c1')], correcoes: [{ id: 'c1', numero: 1, em: em('2026-12-07') }], mudancas: [BRUNO],
});
const lista = (mes: string, mandadoEm: Date | null, h: Historico) => mesNaLista({ mes, mandadoEm }, h, HOJE);
const MESES = [lista('2026-12', null, historia({})), lista('2026-11', em('2026-12-02', '10:04'), NOVEMBRO), lista('2026-10', em('2026-11-03', '09:31'), OUTUBRO), lista('2026-09', em('2026-10-01', '10:20'), SETEMBRO)];

describe('a lista dos meses', () => {
  it('cada mês com o recibo e o que mudou depois, como no protótipo', () => {
    expect(MESES.map((m) => [m.nome, m.rotulo, m.mudou])).toEqual([
      ['Dezembro de 2026', 'A mandar', null], ['Novembro de 2026', 'Os dois confirmaram', '1 correção, em segunda, 07/12/2026'], ['Outubro de 2026', 'Os dois confirmaram', 'Nada'],
      ['Setembro de 2026', 'Os dois confirmaram', 'Nada'],
    ]);
    expect(MESES[1]).toMatchObject({ mes: '2026-11', situacao: 'recebido', comCorrecao: true, mandadoEm: '2026-12-02T13:04:00.000Z' });
  });
  it('as contagens são da lista inteira, e o mês corrigido também está entre os recebidos', () => {
    const { contagens } = filtrarMeses(MESES, 'todos');
    expect(contagens).toEqual({ todos: 4, a_mandar: 1, esperando: 0, recebido: 3, com_correcao: 1 });
    const quais = (f: Parameters<typeof filtrarMeses>[1]) => filtrarMeses(MESES, f).meses.map((m) => m.mes);
    expect([quais('todos').length, quais('a_mandar'), quais('esperando'), quais('recebido'), quais('com_correcao')]).toEqual([4, ['2026-12'], [], ['2026-11', '2026-10', '2026-09'], ['2026-11']]);
    expect(filtrarMeses(MESES, 'com_correcao').contagens).toEqual(contagens);
  });
  it('o recibo diz quem falta, e nunca que todos confirmaram quando alguém saiu sem confirmar', () => {
    const rotulo = (h: Partial<Historico>) => lista('2026-11', em('2026-12-02'), historia(h)).rotulo;
    const [rita, paulo, ivo] = (['rita', 'paulo', 'ivo'] as const).map((q) => envio(q, '2026-12-02'));
    const [daRita, doPaulo, doIvo] = [recibo('rita', '2026-12-03', '09:00'), recibo('paulo', '2026-12-03', '09:00'), recibo('ivo', '2026-12-03', '09:00')];
    expect([
      rotulo({ envios: [rita, paulo], recibos: [doPaulo] }), rotulo({ envios: [rita, paulo], recibos: [] }), rotulo({ envios: [rita], recibos: [daRita] }),
      rotulo({ envios: [rita, paulo, ivo], recibos: [daRita, doPaulo, doIvo] }), rotulo({ envios: [{ ...rita, naLista: false }, paulo], recibos: [doPaulo] }),
      rotulo({ envios: [{ ...rita, naLista: false }, paulo, ivo], recibos: [doPaulo, doIvo] }), rotulo({ envios: [{ ...rita, naLista: false }], recibos: [] }),
    ]).toEqual(['Falta Rita confirmar', 'Faltam 2 confirmar', 'Rita confirmou', 'Todos confirmaram', 'Paulo confirmou', 'Paulo e Ivo confirmaram', 'Ninguém confirmou']);
    // Só a correção está sem recibo: o mês já foi confirmado, e a frase não o põe em dúvida.
    expect(rotulo({ ...NOVEMBRO, recibos: NOVEMBRO.recibos.filter((r) => !r.correcaoId) })).toBe('Falta Paulo confirmar a correção');
  });
  it('o que mudou e ainda não foi aparece ao lado das correções que já foram', () => {
    const outra = { ...BRUNO, id: 'm2', chave: 'bruno|2026-11-29', correcaoId: null };
    const mudou = (h: Partial<Historico>) => lista('2026-11', em('2026-12-02'), historia({ ...NOVEMBRO, ...h })).mudou;
    expect([
      mudou({ mudancas: [BRUNO, outra] }), mudou({ correcoes: [], mudancas: [outra, { ...outra, id: 'm3', chave: 'x' }] }),
      mudou({ correcoes: [...NOVEMBRO.correcoes, { id: 'c2', numero: 2, em: em('2027-01-04') }] }),
    ]).toEqual(['1 correção, em segunda, 07/12/2026. 1 linha por mandar', '2 linhas por mandar', '2 correções, a última em segunda, 04/01']);
  });
  it('o último mês sem ir: o que faltava é da leitura da manhã, e a folha só se lembra até o dia dela', () => {
    const faixa = (faltas: number, lidoEm: Date | null, hoje = HOJE) => faixaDoQueNaoFoi({ mes: '2026-12', faltas, lidoEm }, hoje);
    const lida = em('2027-01-04', '07:00');
    expect(faixa(4, lida)).toEqual({ tom: 'info', titulo: 'Dezembro ainda não foi', texto: 'Faltavam 4 coisas em segunda, 04/01, às 07:00. A folha fecha no governo em sexta, 15/01.', lista: [] });
    expect([faixa(1, lida).texto, faixa(0, lida).texto, faixa(0, null).texto, faixa(0, null, '2027-01-16').texto]).toEqual([
      'Faltava 1 coisa em segunda, 04/01, às 07:00. A folha fecha no governo em sexta, 15/01.', 'Estava completo em segunda, 04/01, às 07:00. A folha fecha no governo em sexta, 15/01.',
      'A folha fecha no governo em sexta, 15/01.', null,
    ]);
  });
  it('sem nenhum mês mandado, diz qual é o primeiro', () => {
    expect(nenhumMes('2026-12')).toEqual({
      mes: '2026-12', titulo: 'Nenhum mês mandado por aqui', texto: 'O primeiro pacote é o de dezembro. O ponto que já foi pelo WhatsApp continua em Pessoas › Gerenciamento de ponto.',
    });
  });
});

describe('a gaveta de um mês', () => {
  const RESUMOS = PARTES.map((parte) => ({ parte, ligada: parte !== 'gorjeta', vai: ['O que vai', 'e mais'] as [string, string], faltas: 0 }));
  const M = { id: 'mes', faltas: 0, soma: null, empresa: 'Burger da Praça', lidoEm: null, lidoDia: null, mandadoPor: 'Lia Prado', chave: null, versao: 1, montadoEm: null, avisarAoFechar: false };
  const abrir = (h: Historico, x: Partial<ParaOMes> & { mes?: string; mandadoEm?: Date } = {}) =>
    mesPorDentro({ m: { ...M, mes: x.mes ?? '2026-11', mandadoEm: x.mandadoEm ?? em('2026-12-02', '10:04') }, h, resumos: RESUMOS, arquivos: [], recados: [], trilha: [], hoje: HOJE, ...x });

  it('novembro: os dois confirmaram, e a correção também', () => {
    const g = abrir(NOVEMBRO);
    expect(g).toMatchObject({ mes: '2026-11', nome: 'Novembro de 2026', sub: 'Mandado em quarta, 02/12/2026, às 10:04', situacao: 'recebido', topo: { tom: 'ok', titulo: 'Os dois confirmaram', texto: 'E a correção também.' } });
    expect(g.quem.map((q) => [q.nome, q.confirmou, q.frase, q.dica])).toEqual([
      ['Rita Moraes', true, 'Abriu 3 vezes. Confirmou em quinta, 03/12/2026, às 15:20.', null], ['Paulo Siqueira', true, 'Abriu 2 vezes. Confirmou em quarta, 02/12/2026, às 16:41.', null],
    ]);
    expect(g.quem[1].recebeu).toBe('ponto do mês, gorjeta, mudanças da equipe e jornada nova');
    expect(g.correcoes).toEqual([{
      numero: 1, em: '2026-12-07T13:00:00.000Z', frase: 'Mandada em segunda, 07/12/2026. Paulo confirmou em terça, 08/12/2026.',
      linhas: [{ oQue: 'Bruno Nunes, sábado, 28/11', antes: 'Saída às 23:10', depois: 'Saída às 22:10', efeito: '1 hora extra a menos' }],
    }]);
    // O que foi: as partes que chegaram a alguém, com o que ia em cada uma.
    expect(g.partes.map((p) => p.id)).toEqual([...PARTES]);
    expect(abrir(historia({ envios: [envio('paulo', '2026-12-02')] })).partes.map((p) => p.id)).toEqual(partesDe('folha', PARTES));
  });
  it('setembro: a cobrança que veio antes do recibo é dita; a que não saiu e a que veio depois, não', () => {
    const cobranca = (quem: Quem, dia: string, situacao: ParaOMes['recados'][number]['situacao'] = 'mandado') => ({ tipo: 'cobranca' as const, pessoaId: quem, situacao, em: em(dia, '09:00') });
    const dicas = (recados: ParaOMes['recados']) => abrir(SETEMBRO, { mes: '2026-09', mandadoEm: em('2026-10-01', '10:20'), recados }).quem.map((q) => q.dica);
    expect(dicas([cobranca('rita', '2026-10-04')])).toEqual(['Rita confirmou depois de uma cobrança, em domingo, 04/10/2026.', null]);
    expect(dicas([cobranca('rita', '2026-10-02'), cobranca('rita', '2026-10-05')])).toEqual(['Rita confirmou depois de 2 cobranças, a última em segunda, 05/10/2026.', null]);
    expect(dicas([cobranca('rita', '2026-10-04', 'desistiu'), cobranca('paulo', '2026-10-05'), { ...cobranca('rita', '2026-10-04'), tipo: 'link' }])).toEqual([null, null]);
  });
  it('quem ainda não abriu, quem abriu e não confirmou e quem saiu da lista', () => {
    const frase = (x: Partial<Envio>) => abrir(historia({ envios: [envio('rita', '2026-12-02', x)] })).quem[0].frase;
    expect([frase({ aberturas: 0, abriuEm: null }), frase({}), frase({ aberturas: 2 }), frase({ aberturas: 0, abriuEm: null, naLista: false }), frase({ naLista: false })]).toEqual([
      'Ainda não abriu.', 'Abriu em quarta, 02/12/2026, às 12:00. Ainda não confirmou.', 'Abriu 2 vezes, a última em quarta, 02/12/2026, às 12:00. Ainda não confirmou.', 'Saiu da lista sem abrir.',
      'Abriu em quarta, 02/12/2026, às 12:00. Saiu da lista sem confirmar.',
    ]);
  });
  it('o alto diz o que ainda pede alguém: o que mudou e não foi, quem falta confirmar e a correção sem recibo', () => {
    const outra = { ...BRUNO, id: 'm2', chave: 'x', correcaoId: null };
    expect(abrir({ ...NOVEMBRO, mudancas: [BRUNO, outra] }).topo).toEqual({ tom: 'aviso', titulo: 'O ponto mudou depois do envio', texto: '1 linha ainda não foi ao escritório.' });
    expect(abrir({ ...NOVEMBRO, mudancas: [BRUNO, outra, { ...outra, id: 'm3', parte: 'estoque' }] }).topo).toEqual({ tom: 'aviso', titulo: '2 partes mudaram depois do envio', texto: '2 linhas ainda não foram ao escritório.' });
    const semRecibo = NOVEMBRO.recibos.filter((r) => !r.correcaoId);
    expect(abrir({ ...NOVEMBRO, recibos: semRecibo }).topo).toEqual({
      tom: 'info', titulo: 'Falta Paulo confirmar a correção', texto: 'Rita confirmou em quinta, 03/12/2026. Paulo confirmou em quarta, 02/12/2026, e ainda não confirmou a correção.',
    });
    // Paulo saiu antes de confirmar a correção: ninguém mais a deve, e a tela não diz que ela foi confirmada.
    const saiu = abrir({ ...NOVEMBRO, recibos: semRecibo, envios: NOVEMBRO.envios.map((e) => (e.pessoaId === 'paulo' ? { ...e, naLista: false } : e)) });
    expect([saiu.situacao, saiu.topo.texto, saiu.correcoes[0].frase]).toEqual(['recebido', 'Houve correção que ninguém confirmou.', 'Mandada em segunda, 07/12/2026. Paulo saiu da lista sem confirmar.']);
    expect(abrir(OUTUBRO, { mes: '2026-10' }).topo).toEqual({ tom: 'ok', titulo: 'Os dois confirmaram', texto: 'Nada mudou depois.' });
  });
  it('a cópia diz o que já não está nela', () => {
    const arquivo = (parte: 'vendas' | 'ponto' | 'equipe', apagado: boolean) => ({ parte, apagado });
    expect([
      seApagaram([arquivo('vendas', false)]), seApagaram([arquivo('vendas', false), arquivo('ponto', true), arquivo('ponto', true)]), seApagaram([arquivo('equipe', true), arquivo('ponto', true)]),
    ]).toEqual([null, 'Ponto do mês: o arquivo se apagou quando os links venceram.', 'Ponto do mês e mudanças da equipe: os arquivos se apagaram quando os links venceram.']);
    const copia = (L: ReturnType<typeof arquivo>[]) => abrir(OUTUBRO, { arquivos: L }).copia;
    expect([copia([arquivo('vendas', false)]), copia([arquivo('ponto', true)]).tem]).toEqual([{ tem: true, semArquivo: null }, false]);
  });
});

describe('o que aconteceu, em frases', () => {
  const linha = (acao: AcaoDoMes, detalhe: Record<string, unknown> = {}, quem: string | null = 'Lia Prado', pessoa: string | null = 'Rita Moraes') => emPalavras({ acao, detalhe, quem, pessoa, em: em('2027-01-05') });

  it('cada acontecimento tem a sua', () => {
    expect([
      linha('montado', { faltas: 4 }, null, null), linha('montado', { faltas: 0 }, null, null), linha('mandado', { partes: 10, pessoas: ['Rita Moraes', 'Paulo Siqueira'], faltas: 1, valeDias: 7 }),
      linha('mandado', { partes: 1, pessoas: ['Ivo Braga'], faltas: 0, valeDias: 7 }), linha('outro_link', { partes: 4, novas: 0 }), linha('outro_link', { partes: 4, novas: 1 }),
      linha('cobrada', { de: 'mes' }), linha('cobrada', { de: 'correcao' }, null), linha('pedido', { para: ['Marina Costa'], coisas: 3 }), linha('respondida'),
      linha('mudou', { linhas: 2, partes: ['ponto', 'estoque'] }, null, null), linha('correcao', { numero: 1, linhas: 1, pessoas: ['Paulo Siqueira'] }), linha('arquivos_apagados', { partes: ['ponto', 'equipe'] }, null, null),
      linha('ponto_resumido', {}, null, null),
    ]).toEqual([
      'O Regem montou o pacote, com 4 coisas por resolver.', 'O Regem montou o pacote, completo.', 'Lia Prado mandou o pacote a Rita Moraes e Paulo Siqueira: 10 partes, com 1 coisa faltando.',
      'Lia Prado mandou o pacote a Ivo Braga: 1 parte.', 'Lia Prado mandou outro link a Rita Moraes.', 'Lia Prado mandou outro link a Rita Moraes, com 1 parte pela primeira vez.',
      'Lia Prado cobrou de Rita Moraes o recibo.', 'O Regem cobrou de Rita Moraes o recibo da correção.', 'Lia Prado pediu 3 coisas a Marina Costa.', 'Lia Prado respondeu a pergunta de Rita Moraes.',
      '2 linhas mudaram depois do envio: ponto do mês e contagem de 31/12.', 'Lia Prado mandou a correção 1 a Paulo Siqueira, com 1 linha.',
      'Os links venceram, e os arquivos com dado da equipe se apagaram: ponto do mês e mudanças da equipe.',
      'A comparação deste mês acabou: do ponto, o Regem guardou só o total de cada pessoa.',
    ]);
  });
  it('o que a pessoa do escritório fez', () => {
    const dela = (acao: AcaoDoMes, detalhe = {}) => linha(acao, detalhe, 'Rita Moraes');
    expect([
      dela('abriu', { vez: 1 }), dela('abriu', { vez: 3 }), dela('recebido', { mes: true, correcoes: 0 }), dela('recebido', { mes: true, correcoes: 2 }), dela('recebido', { mes: false, correcoes: 1 }),
      dela('pergunta'), dela('link_parou'), dela('pediu_outro_link'), linha('abriu', { vez: 1 }, null, null),
    ]).toEqual([
      'Rita Moraes abriu o link.', 'Rita Moraes abriu o link pela 3ª vez.', 'Rita Moraes confirmou o pacote.', 'Rita Moraes confirmou o pacote e 2 correções.', 'Rita Moraes confirmou a correção.',
      'Rita Moraes avisou que falta uma coisa.', 'O link de Rita Moraes parou: o código foi errado 5 vezes.', 'Rita Moraes pediu outro link.', 'Alguém do escritório abriu o link.',
    ]);
  });
});
