import type { Aplicativo, Assunto, Guardado, Visto } from './achado';
import { aLoja, bebidaParaAvisar, contestarDa, juntos, paraAvisar, textoDaPergunta, textoDoContestar, TIPOS_DOS_AVISOS, type AchadoParaAvisar, type Dito } from './avisos-dos-aplicativos';
import type { Fatos } from './cancelamentos/contestar';
import type { Contexto } from './linha-do-achado';

// O QUE O MISTER DIZ (AP5): as seis conversas do desenho aprovado, no dia e na hora dele (segunda, 11/01/2027, 11:10). O valor em reais nunca está no
// que o gerente recebe: ele vem à parte, em `comValor`.

const iso = (hhmm: string, dia = '2027-01-11'): string => new Date(`${dia}T${hhmm}:00-03:00`).toISOString();
const [CENTRO, NORTE] = ['centro', 'norte'];
const real = (t: string | null): string => (t ?? '').replace(/\u00a0/g, ' ');
const contexto = (c: Partial<Contexto> = {}): Contexto => ({
  agora: new Date(iso('11:10')), presidente: true, colaboradorId: null, vendas: () => null, andamento: () => null, quemDisse: () => null, temFoto: () => true, proximaAbertura: () => null,
  lojas: new Map([[CENTRO, { nome: 'Loja Centro', abertos: ['ifood', '99food', 'cardapio'] }], [NORTE, { nome: 'Loja Norte', abertos: ['99food', 'cardapio'] }]]), ...c,
});
const UMA_SO = new Map([[CENTRO, { nome: 'Loja Centro', abertos: ['99food', 'cardapio'] as const }]]) as unknown as Contexto['lojas'];
const grupo = (lojaId: string, assunto: Assunto, apps: Aplicativo[], visto: Visto, alvo = 'p1'): [Guardado, ...Guardado[]] =>
  apps.map((aplicativo) => ({
    id: `${assunto}-${aplicativo}`, lojaId, aplicativo, assunto, alvo, produtoId: ['loja', 'semana'].includes(alvo) || /^\d/.test(alvo) ? null : alvo, situacao: 'aberto' as const, visto,
    leituraEm: iso('11:08'), abertoEm: iso('11:05'), quietoAte: null, quietoEm: null, mudeiEm: null,
  })) as unknown as [Guardado, ...Guardado[]];
const dito = (g: [Guardado, ...Guardado[]], c: Partial<Contexto> = {}): AchadoParaAvisar => paraAvisar(g, contexto(c), true);
const tudo = (d: Dito): string[] => [d.titulo, real(d.detalhe), real(d.comValor)];

const FECHADA = (visto: Visto = {}) => grupo(NORTE, 'loja_fechada', ['ifood'], { dia: '2027-01-11', deviaAbrir: '11:00', la: 'fechada', vendeNoTurno: 64000, ...visto }, 'loja');
const PUDIM = grupo(CENTRO, 'sem_estoque', ['ifood', '99food'], { nome: 'Pudim da casa', porque: 'estoque', desde: iso('10:20') });
const PRECO = grupo(CENTRO, 'preco', ['99food'], { nome: 'Filé à parmegiana', noRegem: 4690, noApp: 4490 });
const FERIADO = (dia = '2027-01-25') =>
  grupo(CENTRO, 'feriado', ['ifood'], { nome: 'Aniversário da cidade', dia, ate: null, fechaTudo: false, abre: '11:00', fecha: '16:00', fechaDeSempre: '23:00', pausoSozinho: true }, dia);
const TODOS: [Guardado, ...Guardado[]][] = [
  FECHADA(), FECHADA({ la: 'pausada', ateLa: iso('12:30') }), FECHADA({ la: 'fora_do_horario' }), FECHADA({ la: 'indisponivel' }), PUDIM, PRECO, FERIADO(),
  grupo(CENTRO, 'fora_de_venda', ['ifood'], { nome: 'Maionese da casa' }), grupo(CENTRO, 'voltou', ['ifood', '99food', 'gogem'], { nome: 'Suco de laranja', porque: 'estoque', desde: iso('10:05') }),
  grupo(NORTE, 'tv', ['regemboard'], { nome: 'Batata frita', porque: 'canal' }), grupo(CENTRO, 'foto', ['ifood', '99food'], { nome: 'Sanduíche de pernil' }),
  grupo(NORTE, 'horario', ['ifood'], { frase: 'Fecha 30 minutos depois da loja', perdidos: 3 }, 'semana'),
];

describe('o que está errado nos aplicativos, na frase do desenho', () => {
  it('a loja fechada na hora de abrir: o que está aberto, e o que o turno vende só para o presidente', () => {
    const a = dito(FECHADA());
    expect(tudo(a)).toEqual([
      'A Loja Norte devia ter aberto no iFood às 11:00 e está fechada',
      'A 99 e o cardápio digital estão abertos.',
      'A 99 e o cardápio digital estão abertos. Numa segunda, o almoço dela vende R$ 640,00 por lá.',
    ]);
    expect(a).toMatchObject({ tipo: 'aplicativo_loja_fechada', lojaId: NORTE, loja: 'Loja Norte', apps: ['ifood'], botoes: [{ acao: 'abrir', rotulo: 'Abrir no iFood' }, { acao: 'hoje_nao_abre', rotulo: 'Hoje não abre' }], passo: 1, indo: false, ids: ['loja_fechada-ifood'], vezes: [`loja_fechada-ifood@${iso('11:05')}`] });
  });
  it('pausada por fora, fora do horário de lá e com a ligação caída: cada uma diz o que é, e só as que dão para abrir oferecem abrir', () => {
    expect(tudo(dito(FECHADA({ la: 'pausada', ateLa: iso('12:30') })))[0]).toBe('A Loja Norte devia ter aberto no iFood às 11:00 e está pausada até 12:30');
    expect(dito(FECHADA({ la: 'fora_do_horario' }))).toMatchObject({ botoes: [{ acao: 'hoje_nao_abre' }], titulo: 'A Loja Norte devia ter aberto no iFood às 11:00 e está fora do horário de lá' });
    expect(dito(FECHADA({ la: 'indisponivel' }))).toMatchObject({ botoes: [{ acao: 'hoje_nao_abre' }], titulo: 'A ligação da Loja Norte com o iFood caiu' });
  });
  it('acabou no estoque e continua à venda; o preço diferente; o dia especial que o iFood não sabe', () => {
    expect(tudo(dito(PUDIM))).toEqual(['Pudim da casa acabou no estoque e continua à venda no iFood e na 99', 'Na Loja Centro. Acabou às 10:20. O pedido que entrar por lá pode virar cancelamento.', '']);
    const vendas = () => ({ total: 80, por: { '99food': { quantidade: 14, centavos: 4490 } } });
    expect(tudo(dito(PRECO, { vendas }))).toEqual([
      'O preço de Filé à parmegiana na 99 está diferente do cadastro', 'Na Loja Centro. É de propósito?',
      'Na Loja Centro. Está a R$ 44,90 na 99. No cadastro é R$ 46,90. São R$ 28,00 a menos por mês. É de propósito?',
    ]);
    const f = dito(FERIADO());
    expect(f).toMatchObject({ tipo: 'aplicativo_diferenca', passo: 1, dia: '2027-01-25' });
    expect(f.titulo).toBe('Aniversário da cidade, 25/01: a Loja Centro fecha às 16:00, e o iFood não sabe');
    expect(f.detalhe).toContain('feriado só muda no Portal');
    expect(f.detalhe).toContain('Às 16:00 eu pauso a loja no iFood');
  });
  it('o que o gerente pediu começa pelo nome dele, e o valor continua à parte', () => {
    const pedido = { pode: () => false, de: () => ({ id: 'g1', nome: 'Gil Souza', em: iso('10:20') }) };
    const [FOTO, HORARIO] = TODOS.slice(-2);
    expect([PRECO, FOTO, HORARIO].map((g) => dito(g, { pedido }).titulo)).toEqual([
      'Gil pediu para acertar o preço de Filé à parmegiana na 99', 'Gil pediu a foto de Sanduíche de pernil no iFood e na 99', 'Gil pediu para acertar o horário da semana da Loja Norte no iFood',
    ]);
    const [com, sem] = [dito(PRECO, { pedido }), dito(PRECO)];
    expect([com.pedido, sem.pedido]).toEqual([{ quem: 'Gil', em: iso('10:20') }, null]);
    expect([com.detalhe, com.comValor, com.botoes]).toEqual([sem.detalhe, sem.comValor, sem.botoes]);
  });
  it('o dia especial fala de novo na véspera, e só na véspera e no dia', () => {
    expect(['2027-01-13', '2027-01-12', '2027-01-11'].map((d) => dito(FERIADO(d)).passo)).toEqual([1, 2, 2]);
  });
  it('com uma loja só, a frase não diz de qual loja é', () => {
    expect(tudo(dito(PUDIM, { lojas: UMA_SO }))[1]).toBe('Acabou às 10:20. O pedido que entrar por lá pode virar cancelamento.');
    expect(aLoja(null)).toBe('A loja');
    expect([aLoja('Loja Centro'), aLoja('Centro')]).toEqual(['A Loja Centro', 'A loja Centro']);
  });
  it('nenhum assunto põe reais no que o gerente lê, nem deixa sobra na frase', () => {
    const c = { vendas: () => ({ total: 157, por: { ifood: { quantidade: 55, centavos: 1300 }, '99food': { quantidade: 14, centavos: 4490 } } }) };
    for (const lojas of [undefined, UMA_SO])
      for (const g of TODOS.filter(([x]) => !lojas || x.lojaId === CENTRO)) {
        const a = dito(g, { ...c, ...(lojas ? { lojas } : {}) });
        expect(`${a.titulo} ${a.detalhe}`).not.toMatch(/R\$|undefined|null|NaN| {2}|\.\./);
        expect(a.comValor ?? '').not.toMatch(/undefined|null|NaN| {2}|\.\./);
        expect(a.titulo).not.toMatch(/\.$/);
        expect(TIPOS_DOS_AVISOS).toContain(a.tipo);
      }
  });
  it('muitos do mesmo assunto viram uma frase, com quatro nomes à vista', () => {
    const de = (n: number) => Array.from({ length: n }, (_, i) => ({ ...dito(PUDIM), nome: `Prato ${i + 1}` }));
    expect(juntos(de(4))).toEqual({ titulo: '4 produtos sem ter para vender continuam à venda nos aplicativos', detalhe: 'Na Loja Centro. Prato 1, Prato 2, Prato 3 e Prato 4.', comValor: null });
    expect(juntos(de(9)).detalhe).toBe('Na Loja Centro. Prato 1, Prato 2, Prato 3, Prato 4 e mais 5.');
  });
});

describe('os cancelamentos que dá para contestar', () => {
  const AGORA = new Date(iso('11:10'));
  const fatos = (numero: string, centavos: number, vence: string, mais: Partial<Fatos> = {}): Fatos =>
    ({
      pedidoId: `id-${numero}`, lojaId: CENTRO, canal: 'ifood', numero, centavos, fuso: null, canceladoEm: new Date(new Date(vence).getTime() - 7 * 864e5).toISOString(), marca: null, ...mais,
    }) as unknown as Fatos;

  it('a frase do desenho: quantos, quanto, e o que vence primeiro, sem dizer reais ao gerente', () => {
    const p = [{ id: '1', numero: '4755', canal: 'ifood' as const, centavos: 8740, vence: '2027-01-12', quando: 'amanhã' }, { id: '2', numero: '4702', canal: '99food' as const, centavos: 28800, vence: '2027-01-14', quando: 'em 3 dias' }];
    expect(tudo(textoDoContestar({ loja: null, pedidos: p }))).toEqual([
      'Dá para contestar 2 cancelamentos', 'O primeiro vence amanhã: o pedido 4755. A prova e o texto estão prontos. Quem contesta é você, no Portal do iFood.',
      'São R$ 375,40 no total. O primeiro vence amanhã: o pedido 4755, de R$ 87,40. A prova e o texto estão prontos. Quem contesta é você, no Portal do iFood.',
    ]);
    expect(tudo(textoDoContestar({ loja: 'Loja Norte', pedidos: p.slice(1) }))).toEqual([
      'Dá para contestar o cancelamento do pedido 4702, na 99', 'Na Loja Norte. Vence em 3 dias. A prova e o texto estão prontos. Quem contesta é você, no aplicativo da 99.',
      'Na Loja Norte. Vence em 3 dias. São R$ 288,00. A prova e o texto estão prontos. Quem contesta é você, no aplicativo da 99.',
    ]);
  });
  it('o que é de outra loja fica fora', () => {
    expect(contestarDa({ id: NORTE, nome: 'Loja Norte', fuso: null }, [fatos('1', 1000, iso('23:00', '2027-01-13'))], 0, true, AGORA)).toMatchObject({ lojaId: NORTE, loja: 'Loja Norte', hoje: '2027-01-11', pedidos: [], perguntas: [] });
  });
  it('a resposta e o dinheiro o Regem não vê: ele pergunta, e o título não afirma nada', () => {
    const p = { id: '1', numero: '4755', canal: 'ifood' as const, em: '2027-01-08' };
    expect(textoDaPergunta({ ...p, qual: 'resposta' }, null)).toMatchObject({ titulo: 'Falta dizer se o iFood respondeu a contestação do pedido 4755', detalhe: expect.stringContaining('Foi contestado em 08/01.') });
    expect(textoDaPergunta({ ...p, qual: 'dinheiro', canal: '99food' }, 'Loja Norte')).toMatchObject({ titulo: 'Falta dizer se o dinheiro do pedido 4755 voltou', detalhe: expect.stringContaining('Na Loja Norte. A 99 aceitou em 08/01.') });
  });
});

describe('a data da bebida', () => {
  const resumo = (faltam: number, mais: object = {}) =>
    ({ ultimoDia: '2027-03-17', aPartirDe: '2027-03-18', faltam, valendo: false, escolha: null, bebidas: [{ noDigital: true, situacao: 'net' }, { noDigital: true, situacao: 'falta' }], ...mais }) as unknown as Parameters<typeof bebidaParaAvisar>[0];
  it('60, 30 e 7 dias antes e no último dia; antes disso e depois da data, nada', () => {
    expect([61, 60, 31, 30, 8, 7, 1, 0, -1].map((f) => bebidaParaAvisar(resumo(f))?.passo ?? null)).toEqual([null, 1, 1, 2, 2, 3, 3, 4, null]);
    expect(bebidaParaAvisar(resumo(0, { valendo: true }))).toBeNull();
  });
  it('diz o que falta: a escolha e quem ninguém respondeu, que nunca é lido como "não tem"', () => {
    const a = bebidaParaAvisar(resumo(30))!;
    expect(a.titulo).toBe('Faltam 30 dias para a regra da bebida pela internet');
    expect(a.detalhe).toContain('A partir de 18/03/2027');
    expect(a.detalhe).toContain('Sem escolha, nada sai sozinho.');
    expect(a.detalhe).toContain('Falta dizer se 1 produto tem álcool.');
    expect(bebidaParaAvisar(resumo(1))!.titulo).toBe('Falta 1 dia para a regra da bebida pela internet');
    expect(bebidaParaAvisar(resumo(0))!.titulo).toContain('Hoje, 17/03/2027, é o último dia');
  });
  it('com tudo respondido, só na última semana, que foi o que a tela prometeu; sem bebida no cardápio digital, nunca', () => {
    const pronta = { escolha: { qual: 'retirada' }, bebidas: [{ noDigital: true, situacao: 'net' }] };
    expect([60, 30, 8].map((f) => bebidaParaAvisar(resumo(f, pronta)))).toEqual([null, null, null]);
    expect(bebidaParaAvisar(resumo(7, pronta))!.detalhe).toContain('Você escolheu: no cardápio digital as bebidas ficam só para retirar na loja.');
    expect(bebidaParaAvisar(resumo(30, { ...pronta, bebidas: [{ noDigital: true, situacao: 'falta' }] }))).not.toBeNull();
    expect(bebidaParaAvisar(resumo(7, { bebidas: [{ noDigital: false, situacao: 'net' }] }))).toBeNull();
  });
});
