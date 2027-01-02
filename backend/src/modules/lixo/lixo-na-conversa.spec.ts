import type { ProntoPeloMister, SemPronto } from '../../common/pelo-mister';
import type { ItemDaSobra, SobraDaLoja } from '../sobra-do-dia/sobra-do-dia.service';
import { COISAS, doDesenho, HOJE, MUDANCA } from './desenho-do-lixo.teste-spec';
import { aSobraDita, lerMandadoDoLixo, oLoteDito, oTesteDito, type LoteDaLoja, type MandadoDoLixo, type SobraDitada } from './lixo-ditado';
import { acharNoLixo, itemNaConversa, lerPerguntaDoLixo, mesNaConversa, paraAbrir, repeteNaSemana, sobraNaConversa, venceNaConversa, type Falado } from './lixo-na-conversa';
import { linhasDe, oItemAberto, telaDoLixo, valeuNaTela, type LixoLido } from './lixo-na-tela';
import type { LoteVencendo } from './lixo-vencendo.service';
import { periodoDoMes, type LinhaDoLixo } from './o-que-se-repete';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LIXO NA CONVERSA COM O MISTER, com as anotações do protótipo: o que a IA lê, e o que ela repassa conferido com a situação de agora. Sem banco.

const LOJAS = [{ id: 'c', nome: 'Loja Centro' }, { id: 'n', nome: 'Loja Norte' }].map((l) => ({ ...l, fuso: 'America/Sao_Paulo', sozinha: false }));
function lido(so?: 'c' | 'n'): LixoLido {
  const anotadas = doDesenho(so);
  return {
    lojas: LOJAS.filter((l) => !so || l.id === so).map((loja) => ({ loja, hoje: HOJE, periodo: periodoDoMes(HOJE), registrados: new Set(anotadas.filter((a) => a.loja === loja.id).map((a) => a.dia)), abertos: null })),
    anotadas, mudancas: so === 'n' ? [] : [{ ...MUDANCA, nome: COISAS.brownie.nome, unidade: 'un', texto: null }],
  };
}
const FAZIA: Record<string, number> = { molho: 12 };
function conversa(valores: boolean, so?: 'c' | 'n') {
  const l = lido(so);
  const tela = telaDoLixo(l, l.mudancas.map((m) => valeuNaTela(l, m, new Set(['2027-05-31']), valores)), valores);
  const linhas = linhasDe(l, valores);
  const abre = (x: LinhaDoLixo): Falado => ({ linha: x, ...oItemAberto(l, x, { preparado: x.item !== 'alface', fazia: FAZIA[x.item!] ?? null, saiu: null }) });
  return { l, tela, linhas, abre, mes: () => mesNaConversa(l, tela, linhas, paraAbrir(linhas).slice(0, 4).map(abre)) as any };
}
const erro = (x: ProntoPeloMister | SemPronto): string => ('erro' in x ? x.erro : `não recusou: ${x.linhas.join(' | ')}`);
const pronto = (x: ProntoPeloMister | SemPronto): ProntoPeloMister => {
  if ('erro' in x) throw new Error(x.erro);
  return x;
};
const mandado = (v: Record<string, unknown>): MandadoDoLixo => {
  const m = lerMandadoDoLixo(v);
  if ('erro' in m) throw new Error(m.erro);
  return m;
};

describe('o que foi para o lixo no mês', () => {
  it('diz o período, o total, o de antes, cada motivo e cada loja, e o que não foi anotado', () => {
    const m = conversa(true).mes();
    expect(m.periodo).toBe('Em junho, até ontem (de 01/06 a 10/06)');
    expect(m.total).toBe('R$\u00a0477,15, em 17 anotações');
    expect(m.antes).toMatch(/^No mesmo período de maio(:| ninguém anotou nada: não dá para comparar$)/);
    expect(m.porMotivo).toEqual(['Sobra do dia: R$\u00a0248,34, em 8 anotações', 'Validade: R$\u00a0170,05, em 6 anotações', 'Preparo: R$\u00a041,00, em 2 anotações', 'Queda: R$\u00a017,76, em 1 anotação']);
    expect(m.porLoja).toEqual(['Loja Centro: R$\u00a0317,94, em 12 anotações', 'Loja Norte: R$\u00a0159,21, em 5 anotações']);
    expect(m.diasSemAnotacao).toEqual(['Loja Norte: 6 dias sem nenhuma anotação. Isso não quer dizer que não teve lixo.']);
  });

  it('o que se repete separa o que os números mostram do que o Regem acha, e só propõe o que dá para testar', () => {
    const [alface, molho, ...mais] = conversa(true).mes().oQueSeRepete;
    expect(mais).toEqual([]);
    expect(alface).toMatchObject({ item: 'Alface americana, Loja Centro', oQueOsNumerosMostram: '5 vezes em 30 dias. Validade.', oQueEuAcho: [expect.stringContaining('Duas entregas menores')] });
    expect(alface.daParaTestar).toBeUndefined();
    expect(molho).toMatchObject({ item: 'Molho da casa, Loja Norte', oQueOsNumerosMostram: 'Toda terça, 3 seguidas. Sobra do dia.', nestePeriodo: '3,9 kg, 2 vezes, R$\u00a057,72', oQueEuAcho: [expect.stringMatching(/^A loja faz 12 kg toda terça\. Pela conta, na terça, bastavam /)] });
    expect(molho.daParaTestar).toMatch(/^Fazer 1,\d+ kg a menos nas próximas 3 terças: 15\/06, 22\/06 e 29\/06\. Deixaria de ir para o lixo cerca de R\$\u00a0\d+,\d\d por mês\. Só vale depois do toque em "Testar"\.$/);
  });

  it('a mudança em teste diz o antes e o depois, o que faltou e o dia sem anotação', () => {
    const [x, ...mais] = conversa(true).mes().mudancasEmTeste;
    expect(mais).toEqual([]);
    expect(x).toMatch(/^Brownie, Loja Centro: 4 un a menos na segunda, desde 17\/05\. Nas 4 datas de antes foram para o lixo /);
    expect(x).toContain('Faltou antes de fechar 1 vez.');
    expect(x).toMatch(/Em \d dessas datas ninguém anotou nada, e não se sabe se sobrou\./);
  });

  it('quem não vê valores não recebe real nenhum; a ordem é pela quantidade de vezes', () => {
    const m = conversa(false).mes();
    expect(JSON.stringify(m)).not.toMatch(/R\$|\d,\d\d por mês/);
    expect([m.total, m.porMotivo[0]]).toEqual(['17 anotações', 'Sobra do dia: 8 anotações']);
    expect(m.oQueSeRepete.find((x: any) => x.item.startsWith('Molho')).daParaTestar).toContain('essa quantidade em cada data');
  });

  it('com uma loja só, o nome dela não se repete em cada linha', () => {
    const m = conversa(true, 'n').mes();
    expect([m.porLoja, m.oQueSeRepete.map((x: any) => x.item), m.diasSemAnotacao]).toEqual([undefined, ['Molho da casa'], ['6 dias sem nenhuma anotação. Isso não quer dizer que não teve lixo.']]);
  });

  it('o mês sem anotação nenhuma não é um mês sem lixo', () => {
    const vazio: LixoLido = { ...lido('n'), anotadas: [] };
    const m = mesNaConversa(vazio, telaDoLixo(vazio, [], true), [], []) as any;
    expect([m.total, m.antes, m.oQueSeRepete]).toEqual(['Ninguém anotou nada neste período', 'No mesmo período de maio ninguém anotou nada: não dá para comparar', undefined]);
    expect(m.diasSemAnotacao).toHaveLength(1);
  });
});

describe('um item do lixo', () => {
  it('o nome da pessoa acha o do cadastro, nas duas lojas; dois nomes parecidos, pergunta', () => {
    const { linhas, tela } = conversa(true);
    expect((acharNoLixo(linhas, 'molho', tela.periodo) as any[]).map((l) => l.loja).sort()).toEqual(['c', 'n']);
    expect(acharNoLixo([...linhas, { ...linhas.find((l) => l.item === 'molho')!, nome: 'Molho verde', item: 'outro' }], 'molho', tela.periodo)).toEqual({ erro: expect.stringMatching(/^Há mais de um: .*Pergunte qual\.$/) });
    expect(acharNoLixo(linhas, 'salmão', tela.periodo)).toMatchObject({ erro: expect.stringMatching(/^Não vejo "salmão" no que foi anotado de 01\/06 a 10\/06, nem no que se repete\. Isso não quer dizer que não foi para o lixo\./) });
  });

  it('mostra cada vez, do mais novo ao mais antigo, e com a mudança em teste quem fala é o antes e o depois', () => {
    const { l, tela, linhas, abre } = conversa(true);
    const abrir = (item: string, loja: string) => itemNaConversa(l, tela, abre(linhas.find((x) => x.item === item && x.loja === loja)!)) as any;
    const molho = abrir('molho', 'n');
    expect(molho.quando).toEqual(['terça, 08/06: 1,8 kg, Sobra do dia', 'terça, 01/06: 2,1 kg, Sobra do dia', 'terça, 25/05: 1,9 kg, Sobra do dia']);
    expect(molho.oQueOsNumerosMostram).toBe('Sobra toda terça, há 3 semanas.');
    const brownie = abrir('brownie', 'c');
    expect([brownie.oQueEuAcho, brownie.daParaTestar]).toEqual([undefined, undefined]);
    expect(brownie.mudanca).toMatch(/^Brownie, Loja Centro: 4 un a menos na segunda/);
  });

  it('do "já sei o motivo" só sai a data: o texto é da loja, e ninguém é citado', () => {
    const { l } = conversa(true);
    l.mudancas.push({ ...MUDANCA, id: 'm2', loja: 'n', item: 'molho', tipo: 'motivo', situacao: 'sabe', menos: null, fazia: null, diaSemana: null, desde: HOJE, ate: '2027-07-11', nome: 'Molho da casa', unidade: 'kg', texto: 'Foi o Fulano do turno da noite' } as any);
    const linhas = linhasDe(l, true);
    const tela = telaDoLixo(l, [], true);
    const m = mesNaConversa(l, tela, linhas, paraAbrir(linhas).map((x) => ({ linha: x, acho: [], proposta: null }))) as any;
    expect([m.jaSabemOMotivo, m.oQueSeRepete.map((x: any) => x.item)]).toEqual([['Molho da casa, Loja Norte: alguém já disse o motivo, e não falo dele até 11/07'], ['Alface americana, Loja Centro']]);
    expect(JSON.stringify([m, tela])).not.toContain('Fulano');
  });
});

describe('o resumo da semana', () => {
  it('leva só o que se repete e de que ninguém pediu silêncio, sem reais', () => {
    const { tela, linhas } = conversa(true);
    expect(repeteNaSemana(tela, linhas)).toEqual(['Alface americana, Loja Centro: 5 vezes em 30 dias. Validade.', 'Molho da casa, Loja Norte: toda terça, 3 seguidas. Sobra do dia.']);
    expect(repeteNaSemana(tela, linhas, 1)).toHaveLength(1);
  });
});

describe('o que está para vencer', () => {
  const lote = (o: Partial<LoteVencendo> = {}): LoteVencendo => ({
    id: 'l1', item: 'frango', validade: '2027-06-12', resta: 12, faltam: 1, sobra: 3.9, loja: 'n', nome: 'Filé de frango marinado', unidade: 'kg', codigo: '4471', centavos: 9321, preparado: true, primeiro: false, naoPreparar: false, ...o,
  } as LoteVencendo);
  const vencido = { id: 'l2', item: 'molho', nome: 'Molho da casa', unidade: 'kg', codigo: null, validade: '2027-06-10', resta: 1.4 };
  const o = { dias: 2, doar: true, valores: true, item: '', pratos: null, naoLidas: [] as string[] };
  const vence = (lotes: LoteVencendo[], vencidos: any[] = [], mais: Partial<typeof o> = {}) => (venceNaConversa([{ nome: 'Loja Norte', lido: { hoje: HOJE, lotes, vencidos } }], { ...o, ...mais }) as any).dados;

  it('diz quanto tem e quanto deve sobrar, com as três saídas na ordem; sem o ritmo, não chuta', () => {
    const d = vence([lote(), lote({ id: 'l3', nome: 'Cebola caramelizada', codigo: null, sobra: null, centavos: null, faltam: 0, validade: HOJE })]);
    expect(d.lojas).toEqual([{ deveSobrar: [
      'Filé de frango marinado, lote 4471: vence amanhã, 12/06. Tem 12 kg, e devem sobrar 3,9 kg. São R$\u00a093,21.', 'Cebola caramelizada: vence hoje, 11/06. Tem 12 kg, e ainda não sei em que ritmo sai.',
    ] }]);
    expect(d.oQueDaParaFazer.map((x: string) => x.split(' ').slice(0, 2).join(' '))).toEqual(['Usar primeiro:', 'Prato do', 'Doar a']);
    expect([vence([lote()], [], { doar: false }).oQueDaParaFazer.length, JSON.stringify(vence([lote()], [], { valores: false })).includes('R$')]).toEqual([2, false]);
  });

  it('o que já venceu vai para o lixo, e não ganha saída nenhuma', () => {
    const d = vence([], [vencido]);
    expect(d).toMatchObject({ lojas: [{ jaVenceu: ['Molho da casa: 1,4 kg, venceu em 10/06'] }], doQueJaVenceu: 'Passou da data da etiqueta, vai para o lixo. Cara e cheiro bons não garantem.' });
    expect(d.oQueDaParaFazer).toBeUndefined();
    // Sem nada vencido, ninguém fala dele.
    expect(vence([lote()]).doQueJaVenceu).toBeUndefined();
  });

  it('o item que não está na lista não é dado como bom, e a loja não lida é dita', () => {
    expect(vence([lote()], [vencido], { item: 'salmão' })).toMatchObject({ naoAchei: expect.stringContaining('quem diz é a etiqueta') });
    expect(vence([], []).lojas).toEqual([{ nada: 'Nenhum lote que vence nos próximos 2 dias deve sobrar.' }]);
    expect(vence([lote()], [], { naoLidas: ['Loja Centro'] })).toMatchObject({ naoLi: 'Não consegui ler agora: Loja Centro.', lojas: [{ loja: 'Loja Norte' }] });
    expect(venceNaConversa([], { ...o, naoLidas: ['Loja Norte'] })).toMatchObject({ erro: expect.stringContaining('Não consegui ler') });
  });
});

const item = (o: Partial<ItemDaSobra> & { item: string; nome: string }): ItemDaSobra => ({ unidade: 'kg', preparado: 10, palpite: 2.5, resposta: null, ...o });
const noite = (mais: Partial<SobraDaLoja> = {}): SobraDaLoja => ({
  loja: 'n', nome: 'Loja Norte', dia: HOJE, desde: '22:30', agora: false, respondida: false, nada: false,
  itens: [item({ item: 'molho', nome: 'Molho da casa' }), item({ item: 'batata', nome: 'Batata cortada', palpite: 0 }), item({ item: 'burger', nome: 'Hambúrguer de 150 g', unidade: 'un', preparado: 120, palpite: 14 })], ...mais,
});

describe('o que sobrou hoje', () => {
  it('a conta, item por item, e se a tela já pergunta', () => {
    const { lojas } = sobraNaConversa({ perguntar: true, lojas: [noite()] }).dados as any;
    expect(lojas).toEqual([{
      dia: 'sexta, 11/06', aTelaPergunta: 'A tela pergunta a partir das 22:30. Pela conversa, dá para dizer agora.',
      itens: ['Molho da casa: a loja fez 10 kg; pela conta, sobrou 2,5 kg; falta dizer', 'Batata cortada: a loja fez 10 kg; pela conta, não sobrou; falta dizer', 'Hambúrguer de 150 g: a loja fez 120 un; pela conta, sobraram 14 un; falta dizer'],
    }]);
    expect((sobraNaConversa({ perguntar: false, lojas: [] }).dados as any).desligada).toMatch(/Quem liga é o presidente/);
    expect((sobraNaConversa({ perguntar: true, lojas: [noite({ itens: [] })] }).dados as any).lojas[0].semItens).toMatch(/^Nenhuma ordem de produção ficou pronta hoje/);
  });

  it('o que a pessoa disse, com a quantidade dela ou a da conta, e o resto só quando ela falou do resto', () => {
    const p = pronto(aSobraDita(noite(), true, mandado({ sobras: [{ qualItem: 'hamburguer', paraOnde: 'guardado', quanto: 0 }, { qualItem: 'molho', paraOnde: 'lixo', quanto: '3,2' }], todosOsOutros: 'nada' })));
    expect([p.titulo, p.linhas]).toEqual(['Anotar a sobra de sexta, 11/06, Loja Norte', ['Molho da casa: 3,2 kg para o lixo. Sai do estoque', 'Hambúrguer de 150 g: 14 un, guardado com etiqueta', 'Dos outros, não sobrou nada']]);
    expect((p.ditado as SobraDitada).respostas.map((r) => [r.item, r.fim, r.quanto, r.daConta])).toEqual([['molho', 'lixo', 3.2, false], ['burger', 'guardado', 14, true]]);
    const so = pronto(aSobraDita(noite(), false, mandado({ sobras: [{ qualItem: 'molho', paraOnde: 'nada', quanto: '' }], todosOsOutros: '' })));
    expect([so.linhas, (so.ditado as SobraDitada).nada]).toEqual([['Molho da casa: não sobrou'], false]);
    // Mais do que a loja fez: a mensagem pede para conferir, e quem decide é a pessoa.
    expect(pronto(aSobraDita(noite(), false, mandado({ sobras: [{ qualItem: 'molho', paraOnde: 'guardado', quanto: 32 }] }))).linhas[0]).toContain('Hoje a loja fez 10 kg: confira se é isso mesmo');
  });

  it('"guardei tudo" usa a conta, e o que a conta diz que não sobrou é dito como conta', () => {
    const p = pronto(aSobraDita(noite(), false, mandado({ todosOsOutros: 'guardado' })));
    expect(p.linhas).toEqual(['Molho da casa: 2,5 kg, guardado com etiqueta', 'Hambúrguer de 150 g: 14 un, guardado com etiqueta', 'Dos outros, pela conta, não sobrou nada']);
  });

  it('o que falta se pergunta, e o que já foi para o lixo não se anota de novo', () => {
    const dita = (sobras: unknown[], n = noite()) => erro(aSobraDita(n, false, mandado({ sobras })));
    expect(erro(aSobraDita(noite(), false, mandado({})))).toMatch(/^Falta dizer o que sobrou e para onde foi/);
    expect(dita([{ qualItem: 'molho', quanto: 2 }])).toMatch(/falta dizer para onde foi/);
    expect(dita([{ qualItem: 'batata', paraOnde: 'lixo' }])).toBe('Batata cortada: pela conta, não sobrou. Pergunte quanto foi.');
    expect(dita([{ qualItem: 'salmão', paraOnde: 'lixo', quanto: 2 }])).toMatch(/^"salmão" não está no que a loja fez hoje: Molho da casa; Batata cortada/);
    const anotado = noite({ itens: [item({ item: 'molho', nome: 'Molho da casa', palpite: 0, resposta: { fim: 'lixo', quanto: 2 } as any })] });
    expect(dita([{ qualItem: 'molho', paraOnde: 'lixo', quanto: 1 }], anotado)).toMatch(/^Molho da casa: hoje já foram 2 kg para o lixo\. O que foi a mais se anota em "Registrar desperdício"/);
    expect(erro(aSobraDita(anotado, false, mandado({ todosOsOutros: 'nada' })))).toMatch(/já foi respondido/);
    expect(erro(aSobraDita(noite({ itens: [] }), false, mandado({ todosOsOutros: 'nada' })))).toMatch(/não há sobra do preparo para anotar/);
  });
});

describe('o que a IA repassou', () => {
  it('o vazio e o zero são "não disse"; número escrito em português vale; o que não é número se pergunta', () => {
    expect(mandado({ sobras: [], qualItem: '', quantoAMenos: 0, continuaPreparando: false, todosOsOutros: '' })).toEqual({ item: '', aMenos: null, continua: false, sobras: [], osOutros: null });
    expect(mandado({ quantoAMenos: '1.250,5' }).aMenos).toBe(1250.5);
    expect(mandado({ sobras: [{ qualItem: 'molho', paraOnde: 'para a geladeira', quanto: '' }, { paraOnde: 'lixo' }, null] }).sobras).toEqual([{ item: 'molho', fim: null, quanto: null }]);
    for (const quanto of ['um pouco', -2, 200_000]) expect(lerMandadoDoLixo({ sobras: [{ qualItem: 'molho', paraOnde: 'lixo', quanto }] })).toEqual({ erro: 'Não entendi quanto sobrou de molho. Pergunte a quantidade, em número.' });
    expect([mandado(undefined as any).sobras, lerPerguntaDoLixo({ assuntoDoLixo: 'outra coisa', qualItem: 3 })]).toEqual([[], { assunto: 'mes', item: expect.any(String) }]);
  });
});

describe('usar um lote primeiro', () => {
  const lote = (o: Partial<LoteDaLoja> & { id: string }): LoteDaLoja => ({ item: 'frango', nome: 'Filé de frango marinado', unidade: 'kg', codigo: 'F-20', validade: '2027-06-12', resta: 3, preparado: true, primeiro: false, naoPreparar: false, ...o } as LoteDaLoja);
  const dito = (lotes: LoteDaLoja[], v: Record<string, unknown> = { qualItem: 'frango' }) => oLoteDito('n', HOJE, lotes, mandado(v));

  it('é o que vence primeiro, e a lista do preparo para de pedir, a não ser que a pessoa diga que continua', () => {
    const p = pronto(dito([lote({ id: 'a' }), lote({ id: 'b', validade: '2027-06-15' })]));
    expect([p.titulo, p.linhas]).toEqual(['Usar primeiro: Filé de frango marinado, lote F-20', ['Restam 3 kg, até 12/06', 'A cozinha recebe o recado na tela dela', 'A lista do preparo para de pedir este item até o lote acabar ou vencer']]);
    expect(p.ditado).toMatchObject({ lote: 'a', naoPreparar: true });
    expect(pronto(dito([lote({ id: 'a' })], { qualItem: 'frango', continuaPreparando: true })).linhas[2]).toBe('A lista do preparo continua pedindo este item');
    expect(pronto(dito([lote({ id: 'a', preparado: false })])).ditado).toMatchObject({ naoPreparar: false });
    // Com mais de uma loja na empresa, a mensagem diz qual.
    expect(pronto(oLoteDito('n', HOJE, [lote({ id: 'a' })], mandado({ qualItem: 'frango' }), 'Loja Norte')).titulo).toBe('Usar primeiro: Filé de frango marinado, lote F-20, Loja Norte');
  });

  it('o vencido nunca se usa: com outro lote bom, vale o bom; sem outro, vai para o lixo', () => {
    const velho = lote({ id: 'v', validade: '2027-06-10' });
    expect(pronto(dito([velho, lote({ id: 'a' })])).ditado).toMatchObject({ lote: 'a' });
    expect(dito([velho])).toMatchObject({ erro: 'O que resta de Filé de frango marinado venceu em 10/06. Passou da data da etiqueta, vai para o lixo. Cara e cheiro bons não garantem. Não se usa nem se doa.', porque: 'seguranca' });
    // Vence hoje: ainda serve.
    expect(pronto(dito([lote({ id: 'h', validade: HOJE })])).ditado).toMatchObject({ lote: 'h' });
  });

  it('o recado já dado não se manda de novo, e o item sem lote é dito', () => {
    expect(erro(dito([lote({ id: 'a', primeiro: true, naoPreparar: true })]))).toMatch(/^A cozinha já recebeu o recado/);
    expect(erro(dito([lote({ id: 'a' })], { qualItem: 'salmão' }))).toMatch(/^Não vejo nenhum lote de "salmão" nesta loja\./);
    expect(erro(dito([lote({ id: 'a' })], {}))).toMatch(/^Falta o item/);
  });
});

describe('testar fazer menos', () => {
  it('a quantidade é a que o Regem propõe: outra, ou sem nada a testar, se pergunta e se explica', () => {
    const { linhas, abre } = conversa(true);
    const [molho, alface, brownie] = [['molho', 'n'], ['alface', 'c'], ['brownie', 'c']].map(([i, l]) => abre(linhas.find((x) => x.item === i && x.loja === l)!));
    const dito = (f: Falado, v: Record<string, unknown> = {}) => oTesteDito('n', f.linha, f.proposta, f.acho, mandado(v));
    const p = pronto(dito(molho));
    expect(p.titulo).toMatch(/^Testar: Molho da casa, 1,\d+ kg a menos na terça$/);
    expect(p.linhas).toEqual(['Vale em 3 terças: 15/06, 22/06, 29/06', expect.stringMatching(/^A loja faz 12 kg toda terça: a lista do preparo passa a pedir no máximo 10,\d+ kg$/), 'Depois, a tela mostra o antes e o depois, e você decide se fica assim']);
    expect(pronto(dito(molho, { quantoAMenos: molho.proposta!.menos })).ditado).toEqual(p.ditado);
    expect(erro(dito(molho, { quantoAMenos: 6 }))).toMatch(/o que dá para testar é 1,\d+ kg a menos.*Pergunte se testa assim\.$/);
    expect(erro(dito(alface))).toMatch(/^Alface americana: não há uma quantidade menor para testar\. O que eu acho: Chega mais/);
    expect(dito(brownie)).toMatchObject({ erro: expect.stringContaining('já tem uma mudança em teste'), porque: 'so_na_tela' });
  });
});
