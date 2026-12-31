import type { Aplicativo, Assunto, Guardado, Visto } from './achado';
import type { VendasDoProduto } from './linha-do-achado';
import { montarQuadro, type Entrada, type LojaNoQuadro } from './quadro';

// O DESENHO APROVADO COMO TABELA DE CASOS: os achados de `mockups/regem-lojas-nos-aplicativos.html`, no dia e na hora dele (segunda, 11/01/2027,
// 11:10). A promoção que dá prejuízo ficou de fora: ela é da aba "Lucro de cada prato".

const HOJE = '2027-01-11';
const iso = (hhmm: string, dia = HOJE): string => new Date(`${dia}T${hhmm}:00-03:00`).toISOString();
const [CENTRO, NORTE, EU] = ['centro', 'norte', 'eu'];
let n = 0;
const achado = (lojaId: string, assunto: Assunto, apps: Aplicativo[], alvo: string, visto: Visto, g: Partial<Guardado> = {}): Guardado[] =>
  apps.map((aplicativo) => ({
    id: `a${++n}`, lojaId, aplicativo, assunto, alvo, produtoId: ['loja', 'semana'].includes(alvo) || /^\d/.test(alvo) ? null : alvo, situacao: 'aberto', visto,
    leituraEm: iso('11:08'), abertoEm: iso('11:05'), quietoAte: null, quietoEm: null, mudeiEm: null, ...g,
  }));
const SEGUNDA_A_SABADO = [1, 2, 3, 4, 5, 6].map((dia) => ({ dia, loja: '11:00 às 23:00', app: '11:00 às 23:30' }));
// Fora de ordem de propósito: quem ordena é o quadro.
const ACHADOS: Guardado[] = [
  ...achado(CENTRO, 'preco', ['99food'], 'salada', { nome: 'Salada com frango', noRegem: 3000, noApp: 2800 }, { situacao: 'proposito', quietoEm: iso('15:00', '2026-12-14') }),
  ...achado(CENTRO, 'feriado', ['ifood'], '2027-01-25', { nome: 'Aniversário da cidade', dia: '2027-01-25', ate: null, fechaTudo: false, abre: '11:00', fecha: '16:00', fechaDeSempre: '23:00', pausoSozinho: true }),
  ...achado(NORTE, 'tv', ['regemboard'], 'batata', { nome: 'Batata frita grande', porque: 'canal', desde: iso('10:40'), leuEm: iso('10:30') }),
  ...achado(CENTRO, 'foto', ['ifood', '99food'], 'pernil', { nome: 'Sanduíche de pernil' }),
  ...achado(NORTE, 'horario', ['ifood'], 'semana', { frase: 'Fecha 30 minutos depois da loja', dias: SEGUNDA_A_SABADO, perdidos: 3 }),
  ...achado(CENTRO, 'preco', ['99food'], 'parmeg', { nome: 'Filé à parmegiana', noRegem: 4690, noApp: 4490, chave: 'k1' }),
  ...achado(CENTRO, 'voltou', ['ifood', '99food', 'gogem'], 'suco', { nome: 'Suco de laranja', porque: 'estoque', desde: iso('10:05') }),
  ...achado(CENTRO, 'sem_estoque', ['99food', 'ifood'], 'pudim', { nome: 'Pudim da casa', porque: 'estoque', desde: iso('10:20') }),
  ...achado(NORTE, 'loja_fechada', ['ifood'], 'loja', { dia: HOJE, deviaAbrir: '11:00', la: 'fechada', vendeNoTurno: 64000 }),
];
const VENDAS: Record<string, VendasDoProduto> = {
  suco: { total: 157, por: { ifood: { quantidade: 55, centavos: 1300 }, '99food': { quantidade: 12, centavos: 1300 }, gogem: { quantidade: 90, centavos: 1200 } } },
  parmeg: { total: 80, por: { '99food': { quantidade: 14, centavos: 4490 } } },
  pernil: { total: 92, por: { ifood: { quantidade: 60, centavos: 2500 } } },
};
const lugares = (situacoes: Partial<Record<string, LojaNoQuadro['lugares'][number]['situacao']>>, quais: LojaNoQuadro['lugares'][number]['lugar'][]): LojaNoQuadro['lugares'] =>
  quais.map((lugar) => ({ lugar, situacao: situacoes[lugar] ?? 'aberto' }));
const LOJAS: LojaNoQuadro[] = [
  { id: CENTRO, nome: 'Loja Centro', naHora: true, ligados: ['ifood', '99food', 'gogem', 'regemboard'], lugares: lugares({}, ['ifood', '99food', 'cardapio', 'gogem', 'regemboard']) },
  { id: NORTE, nome: 'Loja Norte', naHora: true, ligados: ['ifood', '99food'], lugares: lugares({ ifood: 'fechado' }, ['ifood', '99food', 'cardapio']) },
];
const LEITURAS: Entrada['leituras'] = [CENTRO, NORTE].flatMap((lojaId) => (['ifood', '99food'] as const).map((lugar) => ({ lojaId, lugar, oQue: 'cardapio' as const, lidoEm: iso('11:08'), falhou: false })));
const quadro = (presidente = true, e: Partial<Entrada> = {}, contexto: Partial<Entrada['contexto']> = {}) =>
  montarQuadro({
    lojas: LOJAS, achados: ACHADOS, leituras: LEITURAS, semLeitura: [], pausa: null,
    contexto: {
      agora: new Date(iso('11:10')), presidente, colaboradorId: EU, vendas: (_, p) => VENDAS[p] ?? null, andamento: () => null, quemDisse: () => ({ id: EU, nome: 'Rosa Lima' }), temFoto: () => true,
      proximaAbertura: () => ({ dia: '2027-01-12', abre: '11:00' }), ...contexto,
    },
    ...e,
  });
const real = (t: string): string => t.replace(/\u00a0/g, ' ');

describe('a lista do desenho', () => {
  it('os nove achados, na ordem, com o lugar, o erro, o peso e o jeito de arrumar', () => {
    expect(quadro().linhas.map((l) => [l.nome, l.loja, l.ondeTexto, real(l.errado), real(l.peso.texto), l.nivel])).toEqual([
      ['A loja está fechada', 'Loja Norte', 'iFood', 'Devia ter aberto às 11:00', 'R$ 640,00 no almoço', 'toque'],
      ['Pudim da casa', 'Loja Centro', 'iFood e 99', 'Acabou às 10:20 e continua à venda', 'Pode virar cancelamento', 'toque'],
      ['Suco de laranja', 'Loja Centro', 'iFood, 99 e totem', 'Voltou ao estoque às 10:05 e segue pausado', 'R$ 65,03 por dia', 'toque'],
      ['Filé à parmegiana', 'Loja Centro', '99', 'O preço está diferente do cadastro', 'R$ 28,00 por mês', 'pin'],
      ['Horário da semana', 'Loja Norte', 'iFood', 'Fecha 30 minutos depois da loja', '3 pedidos perdidos em 30 dias', 'portal'],
      ['Sanduíche de pernil', 'Loja Centro', 'iFood e 99', 'Vende bem e está sem foto', 'Vendeu 92 em 30 dias', 'pin'],
      ['Batata frita grande', 'Loja Norte', 'TV', 'Está pausado, e a TV mostra à venda', 'O cliente pede e não tem', 'toque'],
      ['Aniversário da cidade, 25/01', 'Loja Centro', 'iFood', 'A loja fecha às 16:00, e o iFood não sabe', 'Em 14 dias', 'portal'],
      ['Salada com frango', 'Loja Centro', '99', 'R$ 2,00 a menos do que no cadastro', 'Você disse em 14/12', 'quieto'],
    ]);
  });

  it('o topo do desenho: a faixa, o que pede você e os aplicativos agora', () => {
    const q = quadro();
    expect([q.titulo, q.olhei, q.dica]).toEqual(['Todas as lojas', 'às 11:08', '8 coisas para arrumar. Se o iFood ou a 99 não responderem, eu digo, e nada muda sozinho.']);
    expect(q.faixa).toEqual({ titulo: 'Loja Norte está fechada no iFood', texto: expect.stringMatching(/^Devia ter aberto às 11:00\. Numa segunda, o almoço vende R\$.640,00 por lá\.$/) });
    expect(q.pedem.map((p) => [p.titulo, real(p.texto), p.botao.rotulo])).toEqual([
      ['Abrir Loja Norte no iFood', 'A 99 e o cardápio digital estão abertos', 'Abrir'],
      ['Pausar Pudim da casa', 'Loja Centro. Acabou, e está à venda no iFood e na 99', 'Pausar'],
      ['Religar Suco de laranja', 'Loja Centro. Voltou ao estoque. São R$ 65,03 por dia', 'Religar'],
      ['Acertar o preço de Filé à parmegiana', 'Loja Centro. Está R$ 2,00 mais barato na 99', 'Ver'],
      ['Tirar Batata frita grande da TV', 'Loja Norte. Está pausado', 'Tirar'],
    ]);
    expect(q.agora).toEqual([
      { id: CENTRO, nome: 'Loja Centro', texto: 'iFood, 99, cardápio digital, totem e TV', chip: { tom: 'ok', texto: 'Tudo aberto' } },
      { id: NORTE, nome: 'Loja Norte', texto: 'A 99 e o cardápio digital estão abertos', chip: { tom: 'crit', texto: 'iFood fechado' } },
    ]);
    expect(q.tudoCerto).toBe(false);
  });

  it('a gaveta de cada assunto diz os dois lados e tem o botão certo', () => {
    const q = quadro();
    const de = (nome: string) => q.linhas.find((l) => l.nome === nome)!;
    const botoes = (nome: string) => de(nome).gaveta.botoes.map((b) => b.rotulo);
    expect(botoes('A loja está fechada')).toEqual(['Abrir no iFood', 'Hoje não abre']);
    expect(botoes('Pudim da casa')).toEqual(['Pausar nos dois', 'Ainda tem']);
    expect(botoes('Suco de laranja')).toEqual(['Religar nos três', 'Deixar pausado']);
    expect(botoes('Filé à parmegiana')).toEqual(['Acertar na 99', 'É de propósito']);
    expect(botoes('Horário da semana')).toEqual(['Já mudei', 'Copiar o passo a passo', 'É de propósito']);
    expect(botoes('Batata frita grande')).toEqual(['Tirar da TV']);
    expect(botoes('Aniversário da cidade, 25/01')).toEqual(['Já mudei', 'Copiar o passo a passo']);
    expect(botoes('Salada com frango')).toEqual(['Voltar a avisar']);
    expect(de('Horário da semana').gaveta.partes.find((p) => p.passos)!.passos).toEqual(['Abra Horários.', 'Em segunda a sábado, ponha 11:00 às 23:00.', 'Salve.']);
    expect(de('Aniversário da cidade, 25/01').gaveta.partes.find((p) => p.passos)!.passos).toEqual(['Abra Horários.', 'Em Horário especial, escolha 25/01.', 'Ponha das 11:00 às 16:00 e salve.']);
    expect(de('Aniversário da cidade, 25/01').gaveta.partes.find((p) => p.texto)!.texto).toBe('Às 16:00 eu pauso a loja no iFood enquanto ela estiver fechada, como está em Dias especiais. Na 99, quem fecha é a loja.');
    const previa = de('Filé à parmegiana').gaveta.partes.find((p) => p.previa)!.previa!;
    expect([real(previa.hoje[0].valor), real(previa.depois[0].valor)]).toEqual(['R$ 44,90', 'R$ 46,90']);
  });

  it('nenhum texto da tela sai com "undefined", "null" ou dois espaços', () => {
    expect(JSON.stringify([quadro(), quadro(false)])).not.toMatch(/undefined|NaN|: null às| {2}|Invalid/);
  });
});

describe('o gerente', () => {
  const doGerente = () => quadro(false, { lojas: [LOJAS[1]] });
  it('vê só a loja dele, e nenhum valor em reais sai na resposta', () => {
    const q = doGerente();
    expect(q.titulo).toBe('Loja Norte');
    expect(new Set(q.linhas.map((l) => l.loja))).toEqual(new Set(['Loja Norte']));
    for (const t of [JSON.stringify(q), JSON.stringify(quadro(false))]) {
      expect(t).not.toContain('R$');
      expect(t).not.toMatch(/noRegem|noApp|4690|4490|64000/);
    }
  });
  it('resolve o de um toque; o preço, o horário e a foto são do presidente', () => {
    const q = quadro(false);
    const de = (nome: string) => q.linhas.find((l) => l.nome === nome)!;
    expect(de('Filé à parmegiana').gaveta).toMatchObject({ botoes: [], frase: 'Preço, horário e foto são com o presidente.' });
    expect(de('Filé à parmegiana').peso).toEqual({ texto: 'Com o presidente', escondido: true });
    expect(de('Sanduíche de pernil').gaveta.botoes).toEqual([]);
    expect(de('Pudim da casa').gaveta.botoes).toHaveLength(2);
    expect(de('Horário da semana').gaveta.botoes.map((b) => b.acao)).toEqual(['ja_mudei', 'copiar_passos']);
    expect(q.pedem.map((p) => p.titulo)).not.toContain('Acertar o preço de Filé à parmegiana');
    expect(q.dica).toContain('Preço, horário e foto são com o presidente.');
  });
});

describe('"Pedir ao presidente"', () => {
  const pedido = (de: Record<string, { id: string | null; nome: string | null; em: string }> = {}) => ({ pode: (lojaId: string) => lojaId === CENTRO, de: (id: string) => de[id] ?? null });
  const linha = (q: ReturnType<typeof quadro>, nome: string) => q.linhas.find((l) => l.nome === nome)!;
  it('é do gerente, no preço, na foto e no horário, e só na loja em que o presidente recebe', () => {
    const q = quadro(false, {}, { pedido: pedido() });
    expect(q.linhas.filter((l) => l.gaveta.botoes.some((b) => b.acao === 'pedir')).map((l) => l.nome)).toEqual(['Filé à parmegiana', 'Sanduíche de pernil']);
    expect(linha(q, 'Filé à parmegiana').gaveta.botoes).toEqual([{ acao: 'pedir', rotulo: 'Pedir ao presidente', principal: true }]);
    // No horário, o que vem primeiro continua sendo mudar no Portal.
    const horario = linha(quadro(false, {}, { pedido: { ...pedido(), pode: () => true } }), 'Horário da semana');
    expect(horario.gaveta.botoes.map((b) => [b.acao, !!b.principal])).toEqual([['ja_mudei', true], ['copiar_passos', false], ['pedir', false]]);
    expect(JSON.stringify(quadro(true, {}, { pedido: { ...pedido(), pode: () => true } }))).not.toContain('Pedir ao presidente');
    expect(linha(quadro(false, {}, { pedido: pedido(), andamento: () => ({ como: 'indo', frase: 'Pedi agora.' }) }), 'Filé à parmegiana').gaveta.botoes).toEqual([]);
  });
  it('pedido feito: o botão sai, e os dois veem quem pediu e quando', () => {
    const { ids } = linha(quadro(), 'Sanduíche de pernil');
    // A linha da foto é dos dois aplicativos: o pedido de um deles já vale para ela.
    const de = { [ids[1]]: { id: 'g1', nome: 'Gil Souza', em: iso('10:20') } };
    const [doDono, doGil, deOutro] = [quadro(true, {}, { pedido: pedido(de) }), quadro(false, {}, { pedido: pedido(de), colaboradorId: 'g1' }), quadro(false, {}, { pedido: pedido(de), colaboradorId: 'g2' })].map((q) => linha(q, 'Sanduíche de pernil').gaveta);
    expect([doDono, doGil, deOutro].map((g) => g.partes[0].pares!.at(-1))).toEqual([['Quem pediu', 'Gil, às 10:20'], ['Quem pediu', 'Você, às 10:20'], ['Quem pediu', 'Gil, às 10:20']]);
    expect([doDono.botoes.length, doGil.botoes, deOutro.botoes]).toEqual([2, [], []]);
  });
});

describe('o que não se leu', () => {
  const nada = { achados: [] as Guardado[], lojas: [LOJAS[0]] };
  it('tudo lido e nada aberto: tudo certo', () => {
    expect(quadro(true, { ...nada, leituras: LEITURAS.slice(0, 2) })).toMatchObject({ tudoCerto: true, faixa: null, pedem: [], avisos: [], dica: expect.stringContaining('Nada para arrumar.') });
  });
  it('com um aplicativo sem resposta, a tela diz a hora do que tem e nunca diz "tudo certo"', () => {
    const leituras = [{ ...LEITURAS[0], lidoEm: iso('10:40'), falhou: true }, LEITURAS[1]];
    expect(quadro(true, { ...nada, leituras })).toMatchObject({ tudoCerto: false, avisos: ['O iFood não respondeu agora. O que está na tela é das 10:40.'] });
    expect(quadro(true, { ...nada, leituras: [{ ...LEITURAS[0], lidoEm: iso('10:40', '2027-01-09'), falhou: true }] }).avisos).toEqual(['O iFood não respondeu agora. O que está na tela é de 09/01.']);
    expect(quadro(true, { ...nada, leituras: [{ ...LEITURAS[0], lidoEm: null, falhou: true }] }).avisos).toEqual(['O iFood não respondeu agora. Ainda não consegui ler nada de lá.']);
    expect(quadro(true, { ...nada, leituras: [{ ...LEITURAS[0], lidoEm: null }] }).tudoCerto).toBe(false);
    expect(quadro(true, { ...nada, leituras: [] }).tudoCerto).toBe(false);
  });
  it('o que não dá para ler aparece com o motivo, com a loja na frente quando há mais de uma', () => {
    const semLeitura = [{ lojaId: NORTE, lugar: '99food' as const, motivo: 'A 99 não está ligada.' }];
    expect(quadro(true, { semLeitura }).avisos).toEqual(['Loja Norte: A 99 não está ligada.']);
  });
  it('a loja fora do horário, pausada pelo Regem ou sem resposta', () => {
    const uma = (l: Partial<LojaNoQuadro>) => quadro(true, { ...nada, lojas: [{ ...LOJAS[1], ...l }] }).agora[0].chip;
    expect(uma({ naHora: false })).toEqual({ tom: 'neu', texto: 'Fora do horário' });
    expect(uma({ lugares: [{ lugar: '99food', situacao: 'pausado', ate: iso('12:30') }] })).toEqual({ tom: 'warn', texto: '99 pausada até 12:30' });
    expect(uma({ lugares: [{ lugar: '99food', situacao: 'nao_li', falhou: true }, { lugar: 'cardapio', situacao: 'aberto' }] })).toEqual({ tom: 'neu', texto: 'Não consegui ler' });
    expect(uma({ lugares: lugares({ '99food': 'nao_li' }, ['99food', 'cardapio']) })).toEqual({ tom: 'neu', texto: 'Ainda não li' });
    expect(uma({ naHora: null })).toEqual({ tom: 'neu', texto: 'Sem horário' });
    expect(uma({ semConferir: true })).toEqual({ tom: 'neu', texto: 'Sem conferir' });
    expect(uma({ abriuAgora: '11:00', lugares: lugares({ ifood: 'nao_li' }, ['ifood', 'cardapio']) })).toEqual({ tom: 'neu', texto: 'Abriu agora' });
    expect(uma({ abriuAgora: '11:00', lugares: lugares({}, ['ifood', 'cardapio']) })).toEqual({ tom: 'ok', texto: 'Tudo aberto' });
    expect(uma({ lugares: [], ligados: [] })).toEqual({ tom: 'neu', texto: 'Nenhum aplicativo' });
  });
});

describe('a loja que não usa um aplicativo por enquanto', () => {
  const fechadaNa99 = (quietoAte: string | null) =>
    quadro(true, {
      lojas: [{ ...LOJAS[0], lugares: lugares({ '99food': 'fechado' }, ['ifood', '99food', 'cardapio', 'regemboard']) }],
      achados: achado(CENTRO, 'loja_fechada', ['99food'], 'loja', { dia: HOJE, deviaAbrir: '11:00', la: 'fechada' }, { situacao: 'proposito', quietoEm: iso('11:12', '2026-12-28'), quietoAte }),
      leituras: LEITURAS.filter((l) => l.lojaId === CENTRO),
    });

  it('não deixa o vermelho, não pede ninguém, e tudo pode estar certo', () => {
    const q = fechadaNa99(null);
    expect(q.agora).toEqual([{ id: CENTRO, nome: 'Loja Centro', texto: 'O iFood e o cardápio digital estão abertos', chip: { tom: 'neu', texto: '99 fechada por escolha' } }]);
    expect([q.faixa, q.pedem, q.tudoCerto]).toEqual([null, [], true]);
    const [l] = q.linhas;
    expect([l.errado, l.nivel, l.gaveta.botoes.map((b) => b.acao)]).toEqual(['Por enquanto a loja não usa a 99', 'quieto', ['voltar_a_avisar']]);
    expect(l.gaveta.partes).toEqual([{ titulo: 'A diferença', pares: [['No cadastro', 'Abre às 11:00 na segunda'], ['Na 99', 'Fechada, na leitura das 11:08'], ['Você disse', 'Por enquanto a loja não usa a 99, em 28/12']] }]);
  });
  it('"só hoje" também sai do vermelho, e diz que vale só hoje', () => {
    const q = fechadaNa99(HOJE);
    expect(q.agora[0].chip).toEqual({ tom: 'neu', texto: '99 fechada por escolha' });
    expect(q.linhas[0].gaveta.partes[0].pares!.at(-1)).toEqual(['Você disse', 'É de propósito, em 28/12. Vale só hoje']);
  });
  it('outro lugar fechado sem ninguém dizer continua vermelho', () => {
    const q = quadro(true, {
      lojas: [{ ...LOJAS[0], lugares: lugares({ '99food': 'fechado', ifood: 'fechado' }, ['ifood', '99food', 'cardapio']) }],
      achados: achado(CENTRO, 'loja_fechada', ['99food'], 'loja', { dia: HOJE, deviaAbrir: '11:00', la: 'fechada' }, { situacao: 'proposito', quietoEm: iso('11:12') }),
    });
    expect(q.agora[0].chip).toEqual({ tom: 'crit', texto: 'iFood fechado' });
  });
});

describe('"Hoje não abre"', () => {
  const escolhas = (presidente: boolean, contexto: Partial<Entrada['contexto']> = {}) => quadro(presidente, {}, contexto).linhas[0].escolhas!;
  it('só hoje, até eu dizer, e nunca neste dia da semana, que pede o PIN e é só do presidente', () => {
    expect(escolhas(true)).toEqual([
      { quando: 'hoje', titulo: 'Só hoje', texto: 'Amanhã eu confiro de novo às 11:00' },
      { quando: 'ate_eu_dizer', titulo: 'Até eu dizer', texto: 'Por enquanto a loja não usa o iFood. Volto a olhar quando ela abrir lá, ou quando você disser' },
      { quando: 'nunca', titulo: 'Nunca às segundas', texto: 'Mudo o horário da loja, depois do seu PIN', pin: true },
    ]);
    expect(escolhas(false).map((e) => e.quando)).toEqual(['hoje', 'ate_eu_dizer']);
  });
  it('a próxima abertura longe, ou sem saber qual é', () => {
    expect(escolhas(true, { proximaAbertura: () => ({ dia: '2027-01-15', abre: '18:00' }) })[0].texto).toBe('Na sexta eu confiro de novo às 18:00');
    expect(escolhas(true, { proximaAbertura: () => null })[0].texto).toBe('Confiro de novo quando ela abrir');
  });
  it('as outras linhas não têm escolha nenhuma', () => {
    expect(quadro().linhas.slice(1).every((l) => l.escolhas === undefined)).toBe(true);
  });
});

describe('os casos de fora do desenho', () => {
  it('sem aplicativo ligado, a tela diz isso; com algum, o filtro mostra só os que há', () => {
    const sem = quadro(true, { lojas: [{ ...LOJAS[0], ligados: [], lugares: lugares({}, ['cardapio']) }], achados: [], leituras: [] });
    expect([sem.nenhumAplicativo, sem.tudoCerto, sem.aplicativos]).toEqual([true, false, []]);
    const q = quadro();
    expect([q.nenhumAplicativo, q.perguntoEm, q.aplicativos.map((a) => a.nome)]).toEqual([false, '10/02', ['iFood', '99', 'Totem', 'TV']]);
  });
  it('sem venda que baste, não inventa valor', () => {
    const q = quadro(true, {}, { vendas: () => ({ total: 3, por: { ifood: { quantidade: 3, centavos: 1300 }, '99food': { quantidade: 3, centavos: 1000 } } }) });
    expect(q.linhas.find((l) => l.assunto === 'preco' && l.nivel === 'pin')!.peso.texto).toBe('Vendeu 3 em 30 dias');
    const fechada = achado(NORTE, 'loja_fechada', ['ifood'], 'loja', { dia: HOJE, deviaAbrir: '11:00', la: 'fechada', vendeNoTurno: null });
    expect(quadro(true, { achados: fechada }).linhas[0].peso.texto).toBe('Nenhum pedido entra por lá');
  });
  it('o tirado de venda vem antes de tudo, com "Pausar agora" e sem "Ainda tem"', () => {
    const q = quadro(true, { achados: [...ACHADOS, ...achado(CENTRO, 'fora_de_venda', ['99food'], 'salada', { nome: 'Salada com frango', porque: 'tirado' })] });
    expect(q.linhas[0]).toMatchObject({ assunto: 'fora_de_venda', gaveta: { tom: 'crit', botoes: [{ acao: 'pausar', rotulo: 'Pausar agora', principal: true }] } });
    expect(q.faixa!.titulo).toBe('Salada com frango foi tirado de venda, e está à venda na 99');
  });
  it('no empate, a ordem é sempre a mesma: o nome, a loja e o aplicativo, e nunca a ordem em que foram achados (V168)', () => {
    const dois = (loja: string) => (['99food', 'ifood'] as const).flatMap((a) => achado(loja, 'preco', [a], 'arroz', { nome: 'Arroz de forno', noRegem: 3000, noApp: 2800, chave: a }));
    const todos = [...dois(NORTE), ...dois(CENTRO)];
    for (const achados of [todos, [...todos].reverse()])
      expect(quadro(true, { achados }, { vendas: () => null }).linhas.map((l) => `${l.loja} · ${l.ondeTexto}`)).toEqual(['Loja Centro · iFood', 'Loja Centro · 99', 'Loja Norte · iFood', 'Loja Norte · 99']);
  });
  it('com o pedido a caminho, a linha diz isso, e o topo não oferece o botão de novo', () => {
    const q = quadro(true, {}, { andamento: (g) => (g[0].assunto === 'sem_estoque' ? { como: 'indo', frase: 'Pedi a pausa ao iFood às 11:09' } : null) });
    expect(q.linhas[1].andamento).toEqual({ como: 'indo', frase: 'Pedi a pausa ao iFood às 11:09' });
    expect(q.pedem[1]).toMatchObject({ texto: 'Loja Centro. Pedi a pausa ao iFood às 11:09', botao: { acao: 'ver' } });
    // Com uma loja só, o nome dela já está no alto da tela.
    expect(quadro(true, { lojas: LOJAS.slice(0, 1) }).pedem[0]).toMatchObject({ titulo: 'Pausar Pudim da casa', texto: 'Acabou, e está à venda no iFood e na 99' });
  });
  it('o dia especial entra no topo quando está perto, e "por 30 dias" diz quando volta a perguntar', () => {
    const perto = achado(CENTRO, 'feriado', ['ifood'], '2027-01-13', { nome: 'Festa da rua', dia: '2027-01-13', ate: null, fechaTudo: true, abre: null, fecha: null, fechaDeSempre: '23:00' });
    const q = quadro(true, { achados: perto });
    expect(q.pedem[0].titulo).toBe('Mudar no Portal: Festa da rua, 13/01');
    expect(q.linhas[0].errado).toBe('A loja não abre, e o iFood não sabe');
    const trinta = achado(CENTRO, 'preco', ['ifood'], 'x', { nome: 'X', noRegem: 100, noApp: 90 }, { situacao: 'proposito', quietoEm: iso('09:00'), quietoAte: '2027-02-10' });
    expect(quadro(true, { achados: trinta }).linhas[0].gaveta.partes[0].pares!.pop()).toEqual(['Você disse', 'É de propósito, em 11/01. Pergunto de novo em 11/02']);
  });
});
