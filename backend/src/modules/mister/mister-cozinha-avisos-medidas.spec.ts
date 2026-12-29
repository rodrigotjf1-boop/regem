import { relogioDaLoja, type LinhaDaMedida, type Medida, type TipoDeEquipamento } from '../cozinha/cozinha-contas';
import { AJUSTES_DE_FABRICA, type EquipamentoDaLoja, type RetratoDaCozinha } from '../cozinha/cozinha-dados';
import { oQueNaoPodeDizer } from '../seguranca-alimentos/textos-proibidos.teste-spec';
import { textoDoAviso, textoDoLembrete, type Situacao } from './mister-avisos.regras';
import { FALTAS_POR_DIA, situacoesDasMedidas, type MedidasNaVolta } from './mister-cozinha-avisos-medidas';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// A MEDIDA FORA DA FAIXA E A QUE NINGUÉM FEZ, no gerente: as conversas 1 e 2 do desenho, com as horas dele. Uma terça de janeiro no Rio.

const EMPRESA = '00000000-0000-4000-8000-0000000000e1';
const LOJA = '00000000-0000-4000-8000-0000000000c1';
const [RAFAEL, MARINA] = ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2'];
const HOJE = '2027-01-19';
const relogio = relogioDaLoja('America/Sao_Paulo');
const as = (hora: string, dia = HOJE): number => relogio.instante(dia, hora);

let n = 0;
beforeEach(() => (n = 0));
const id = (): string => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
function medida(em: number, valor: number, mais: Partial<Medida> = {}): Medida {
  const linha: LinhaDaMedida = {
    id: id(), em, gravadaEm: em, valor, limite: { valor: 4, exclui: false }, fora: valor > 4, quemId: RAFAEL, quem: 'Rafael Souza', corrigeId: null, motivo: null,
  };
  return { ...linha, antes: [], ...mais };
}
function equipamento(nome: string, tipo: TipoDeEquipamento, medidas: Medida[], horas = ['10:00', '17:00']): EquipamentoDaLoja {
  const versao: any = { id: `v-${nome}`, desde: as('05:00', '2027-01-01'), horas, limite: null, folgas: [] };
  return { id: `eq-${nome}`, nome, tipo, emUso: true, versoes: [versao], rotina: versao, medidas } as any;
}
const retrato = (agora: number, equipamentos: EquipamentoDaLoja[], mais: Partial<RetratoDaCozinha> = {}): RetratoDaCozinha => ({
  loja: { id: LOJA, nome: 'Loja Centro', fuso: relogio.fuso } as any, uf: 'RJ', relogio, agora, hoje: relogio.dia(agora),
  ajustes: { ...AJUSTES_DE_FABRICA, ligada: true }, semana: { entrega: [], retirada: [] }, dias: new Map(), de: agora - 8 * 86_400_000, ate: agora + 1, equipamentos, ...mais,
});

/** A volta dos avisos: o que ficou aberto numa passada é o visto da seguinte. */
function daLoja() {
  let vistos: VistoDaEmpresa[] = [];
  const passa = (r: RetratoDaCozinha, mais: Partial<MedidasNaVolta> = {}) => {
    const v = situacoesDasMedidas({ tenantId: EMPRESA, r, variasLojas: false, vistos, parada: false, vezes: new Map(), ...mais });
    const chaves = new Set(v.situacoes.map((s) => s.chave));
    const antes = new Map(vistos.map((a) => [a.chave, a]));
    vistos = [
      ...vistos.filter((a) => !chaves.has(a.chave)).map((a) => ({ ...a, aberto: false, dados: { ...a.dados, fechou: 'resolvido' } })),
      ...v.situacoes.map((s): VistoDaEmpresa => ({
        tenantId: EMPRESA, unidadeId: s.unidadeId, tipo: s.tipo, chave: s.chave, aberto: true, titulo: s.titulo, detalhe: s.detalhe, dados: s.dados as any,
        abertoEm: antes.get(s.chave)?.abertoEm ?? new Date(r.agora).toISOString(),
      })),
    ];
    return v;
  };
  return { passa, vistos: () => vistos };
}
const marco = (s: Situacao | undefined): unknown => s?.dados?.marco;

describe('fora da faixa', () => {
  const primeira = () => medida(as('10:04'), 8.4);

  it('na empresa com mais de uma loja, o aviso começa pelo nome dela', () => {
    const geladeira = equipamento('Geladeira dos molhos', 'frio', [primeira()]);
    const freezer = equipamento('Freezer da batata', 'gelo', []);
    const titulos = (hora: string, e: EquipamentoDaLoja, variasLojas: boolean) => daLoja().passa(retrato(as(hora), [e]), { variasLojas }).situacoes.map((s) => s.titulo);
    expect(titulos('10:05', geladeira, true)).toEqual(['Loja Centro · A geladeira dos molhos deu 8,4 °C às 10:04']);
    expect(titulos('10:05', geladeira, false)).toEqual(['A geladeira dos molhos deu 8,4 °C às 10:04']);
    expect(titulos('10:41', freezer, true)).toEqual(['Loja Centro · Ninguém mediu o freezer da batata às 10:00']);
    expect(titulos('10:41', freezer, false)).toEqual(['Ninguém mediu o freezer da batata às 10:00']);
  });

  it('a conversa 1: a medida das 10:04, a hora de medir de novo e a que continuou fora', () => {
    const loja = daLoja();
    const m = primeira();
    const geladeira = equipamento('Geladeira dos molhos', 'frio', [m]);
    const aberta = loja.passa(retrato(as('10:05'), [geladeira]), { vezes: new Map([[geladeira.id, 3]]) });
    expect(aberta.contar).toEqual([geladeira.id]);
    expect(aberta.dependeDaLoja).toBe(false);
    expect(aberta.situacoes).toEqual([
      {
        tenantId: EMPRESA, unidadeId: LOJA, tipo: 'cozinha_medida', chave: `cozinha:fora:${geladeira.id}:${m.id}`,
        titulo: 'A geladeira dos molhos deu 8,4 °C às 10:04',
        detalhe: [
          'Tem de ficar: até 4 °C.',
          'Confira: a porta fecha até o fim? A borracha está inteira? Está cheia demais, com o ar preso?',
          'Peço outra medida às 10:34.',
          'É a terceira vez neste mês. O conserto se pede no equipamento, em Checklist & registros › Cozinha.',
          'Me conte o que achou, e eu anoto.',
        ].join('\n'),
        dados: { assunto: 'fora', marco: 'fora', equipamentoId: geladeira.id, equipamento: 'Geladeira dos molhos', desde: m.em, vezes: 3, jaSabe: [RAFAEL], semResolvido: true },
      },
    ]);
    const deNovo = loja.passa(retrato(as('10:34'), [geladeira]));
    expect(deNovo.dependeDaLoja).toBe(true);
    expect(deNovo.situacoes[0]).toMatchObject({
      chave: `cozinha:fora:${geladeira.id}:${m.id}`, titulo: 'Está na hora de medir de novo a geladeira dos molhos',
      detalhe: 'Às 10:04, estava em 8,4 °C. Tem de ficar: até 4 °C.\nMe mande o número, ou a foto do visor, e eu anoto com a hora de agora.',
      dados: { marco: 'denovo', jaSabe: [] },
    });
    expect(textoDoLembrete({ titulo: deNovo.situacoes[0].titulo, detalhe: deNovo.situacoes[0].detalhe })).toMatch(/^🔔 Lembrete: Está na hora de medir de novo a geladeira dos molhos\.\n\n/);

    const segunda = medida(as('10:35'), 7.9, { quemId: MARINA, quem: 'Marina Alves' });
    const continua = loja.passa(retrato(as('10:36'), [{ ...geladeira, medidas: [m, segunda] }]), { vezes: new Map([[geladeira.id, 1]]) });
    expect(continua.situacoes[0]).toMatchObject({
      chave: `cozinha:fora:${geladeira.id}:${m.id}`, titulo: 'A geladeira dos molhos continua fora: 7,9 °C às 10:35',
      detalhe: 'Fora desde as 10:04. Tem de ficar: até 4 °C.\nA comida que está dentro é você quem decide, e eu guardo o que me disser.',
      dados: { marco: 'continua:2027-01-19', jaSabe: [MARINA] },
    });
    expect(loja.passa(retrato(as('10:50'), [{ ...geladeira, medidas: [m, segunda, medida(as('10:48'), 3.6)] }])).situacoes).toEqual([]);
  });

  it('a mesma medida lida de novo não muda nada; no dia seguinte, o texto diz "ontem" sem ser outro aviso', () => {
    const loja = daLoja();
    const e = equipamento('Freezer da batata', 'frio', [primeira()]);
    const um = loja.passa(retrato(as('10:05'), [e]), { vezes: new Map([[e.id, 2]]) }).situacoes;
    for (const hora of ['10:06', '10:20', '10:33']) {
      const outra = loja.passa(retrato(as(hora), [e]));
      expect(outra).toEqual({ situacoes: um, contar: [], dependeDaLoja: false });
    }
    loja.passa(retrato(as('10:40'), [e]));
    const amanha = loja.passa(retrato(as('09:00', '2027-01-20'), [e]));
    expect(amanha).toMatchObject({ contar: [], dependeDaLoja: false, situacoes: [{ chave: um[0].chave, dados: { marco: 'denovo', vezes: 2 } }] });
    expect(amanha.situacoes[0].detalhe).toMatch(/^Ontem, às 10:04, estava em 8,4 °C\. /);
  });

  it('uma vez por dia de trabalho enquanto continua fora, e nunca para trás', () => {
    const loja = daLoja();
    const [a, b] = [primeira(), medida(as('17:02'), 9)];
    const e = (medidas: Medida[]) => [equipamento('Geladeira dos molhos', 'frio', medidas)];
    loja.passa(retrato(as('10:05'), e([a])));
    expect(marco(loja.passa(retrato(as('17:03'), e([a, b]))).situacoes[0])).toBe('continua:2027-01-19');
    const terceira = medida(as('17:40'), 9.2);
    const igual = loja.passa(retrato(as('17:41'), e([a, b, terceira])));
    expect([marco(igual.situacoes[0]), igual.contar]).toEqual(['continua:2027-01-19', []]);
    expect(igual.situacoes[0].titulo).toContain('9,2 °C às 17:40');
    // A das 00:30 ainda é do dia de trabalho de ontem.
    const madrugada = medida(as('00:30', '2027-01-20'), 9.1);
    expect(marco(loja.passa(retrato(as('00:31', '2027-01-20'), e([a, b, terceira, madrugada]))).situacoes[0])).toBe('continua:2027-01-19');
    const amanha = medida(as('10:02', '2027-01-20'), 8.8);
    const nova = loja.passa(retrato(as('10:03', '2027-01-20'), e([a, b, terceira, madrugada, amanha]))).situacoes[0];
    expect(nova).toMatchObject({ titulo: 'A geladeira dos molhos continua fora: 8,8 °C às 10:02', dados: { marco: 'continua:2027-01-20' } });
    expect(nova.detalhe).toContain('Fora desde ontem, às 10:04.');
  });

  it('a ocorrência mais velha que o que se lê continua sendo a mesma: a chave e o "desde" são os do aviso', () => {
    const loja = daLoja();
    const dias = ['2027-01-19', '2027-01-20', '2027-01-21'].map((d) => medida(as('10:04', d), 8));
    const e = (medidas: Medida[]) => [equipamento('Geladeira dos molhos', 'frio', medidas)];
    const [um] = loja.passa(retrato(as('10:05'), e([dias[0]]))).situacoes;
    loja.passa(retrato(as('10:05', '2027-01-20'), e(dias.slice(0, 2))));
    const [tres] = loja.passa(retrato(as('10:05', '2027-01-21'), e(dias.slice(1)))).situacoes;
    expect(tres).toMatchObject({ chave: um.chave, dados: { marco: 'continua:2027-01-21', desde: dias[0].em } });
    // Sobrou uma medida só na janela: a ocorrência não recomeça do zero.
    const [quatro] = loja.passa(retrato(as('10:06', '2027-01-21'), e(dias.slice(2)))).situacoes;
    expect(quatro).toMatchObject({ chave: um.chave, dados: { marco: 'continua:2027-01-21' } });
  });

  it('a medida corrigida é a mesma ocorrência, e quem corrigiu também já sabe', () => {
    const loja = daLoja();
    const m = primeira();
    const [um] = loja.passa(retrato(as('10:05'), [equipamento('Geladeira dos molhos', 'frio', [m])])).situacoes;
    const corrigida = medida(m.em, 7.4, { corrigeId: m.id, antes: [m], quemId: MARINA });
    const loja2 = daLoja();
    const [dois] = loja2.passa(retrato(as('10:07'), [equipamento('Geladeira dos molhos', 'frio', [corrigida])])).situacoes;
    expect(dois).toMatchObject({ chave: um.chave, titulo: 'A geladeira dos molhos deu 7,4 °C às 10:04' });
    expect(new Set(dois.dados!.jaSabe as string[])).toEqual(new Set([MARINA, RAFAEL]));
  });

  it('servidor da loja parado: o "fora" sai, e o pedido de medir de novo espera ele voltar', () => {
    const loja = daLoja();
    const e = [equipamento('Geladeira dos molhos', 'frio', [primeira()])];
    expect(marco(loja.passa(retrato(as('10:06'), e), { parada: true }).situacoes[0])).toBe('fora');
    const parado = loja.passa(retrato(as('10:40'), e), { parada: true });
    expect([marco(parado.situacoes[0]), parado.contar]).toEqual(['fora', []]);
    expect(marco(loja.passa(retrato(as('10:41'), e)).situacoes[0])).toBe('denovo');
    // Já saiu, e ele parou de novo: não volta para trás.
    expect(marco(loja.passa(retrato(as('10:42'), e), { parada: true }).situacoes[0])).toBe('denovo');
  });

  it('a medida velha não abre aviso: a de ontem abre, a de antes de ontem fica na tela', () => {
    const e = (dia: string) => [equipamento('Geladeira dos molhos', 'frio', [medida(as('17:00', dia), 8)], [])];
    expect(daLoja().passa(retrato(as('09:00'), e('2027-01-18'))).situacoes[0]).toMatchObject({ titulo: 'A geladeira dos molhos deu 8 °C ontem, às 17:00', dados: { marco: 'fora' } });
    expect(daLoja().passa(retrato(as('09:00'), e('2027-01-17'))).situacoes).toEqual([]);
  });

  it('com a rotina desligada ou o equipamento fora de uso, nada sai', () => {
    const e = equipamento('Geladeira dos molhos', 'frio', [primeira()]);
    expect(daLoja().passa(retrato(as('10:05'), [e], { ajustes: { ...AJUSTES_DE_FABRICA } })).situacoes).toEqual([]);
    expect(daLoja().passa(retrato(as('10:05'), [{ ...e, emUso: false } as any])).situacoes).toEqual([]);
  });
});

describe('a que ninguém fez', () => {
  const molhos = () => equipamento('Geladeira dos molhos', 'frio', [medida(as('10:04'), 3.4)]);
  const sem = (nome: string, horas?: string[]) => equipamento(nome, 'gelo', [], horas);

  it('a conversa 2: às 10:41, o freezer sem a medida das 10:00', () => {
    const loja = daLoja();
    const lista = [molhos(), sem('Freezer da batata')];
    for (const hora of ['10:05', '10:30', '10:39']) expect(loja.passa(retrato(as(hora), lista)).situacoes).toEqual([]);
    const v = loja.passa(retrato(as('10:41'), lista));
    expect(v.dependeDaLoja).toBe(true);
    expect(v.situacoes).toEqual([
      {
        tenantId: EMPRESA, unidadeId: LOJA, tipo: 'cozinha_medida', chave: `cozinha:faltou:${LOJA}:2027-01-19:10:00`,
        titulo: 'Ninguém mediu o freezer da batata às 10:00',
        detalhe: 'Dá para medir agora, e eu anoto a hora de agora.\nNa planilha, a medida das 10:00 fica em branco.',
        dados: { assunto: 'faltou', marco: 'faltou', dia: HOJE, hora: '10:00', equipamentos: ['eq-Freezer da batata'], ultimo: false, semResolvido: true },
      },
    ]);
    // Alguém mediu, fora de hora: o aviso fecha, e as 10:00 continuam em branco na planilha.
    expect(loja.passa(retrato(as('10:52'), [molhos(), equipamento('Freezer da batata', 'gelo', [medida(as('10:51'), -19, { fora: false })])])).situacoes).toEqual([]);
  });

  it('um aviso só por hora, com todos os equipamentos dela; quem foi medido sai do texto', () => {
    const loja = daLoja();
    const quatro = ['Freezer da batata', 'Freezer do hambúrguer', 'Fria 2', 'Câmara fria'].map((x) => sem(x));
    expect(loja.passa(retrato(as('10:41'), quatro)).situacoes.map((s) => s.titulo)).toEqual([
      'Ninguém mediu a câmara fria, o freezer da batata, o freezer do hambúrguer e mais 1 às 10:00',
    ]);
    const [resto] = loja.passa(retrato(as('10:45'), quatro.slice(1, 3))).situacoes;
    expect(resto.titulo).toBe('Ninguém mediu o freezer do hambúrguer e "Fria 2" às 10:00');
  });

  it(`no máximo ${FALTAS_POR_DIA} por dia em cada loja, e o último diz que é o último`, () => {
    const loja = daLoja();
    const e = [sem('Balcão quente', ['08:00', '10:00', '12:00', '14:00'])];
    const titulos = ['08:41', '10:41', '12:41', '14:41'].map((h) => loja.passa(retrato(as(h), e)).situacoes.map((s) => s.titulo));
    expect(titulos).toEqual([['Ninguém mediu o balcão quente às 08:00'], ['Ninguém mediu o balcão quente às 10:00'], ['Ninguém mediu o balcão quente às 12:00'], []]);
    const ultimo = loja.vistos().find((a) => a.chave.endsWith('12:00'))!;
    expect(ultimo.detalhe).toContain('Por hoje, é o último aviso de medida que faltou. As outras ficam em Checklist & registros › Cozinha.');
    expect(loja.passa(retrato(as('08:41', '2027-01-20'), e)).situacoes).toHaveLength(1);
  });

  it('servidor da loja parado: nada novo sai, e o que já estava aberto fica', () => {
    const loja = daLoja();
    const e = [sem('Freezer da batata')];
    expect(loja.passa(retrato(as('10:41'), e), { parada: true })).toEqual({ situacoes: [], contar: [], dependeDaLoja: true });
    expect(loja.passa(retrato(as('10:42'), e)).situacoes).toHaveLength(1);
    expect(loja.passa(retrato(as('10:43'), e), { parada: true }).situacoes).toHaveLength(1);
  });

  it('a hora que ficou muito para trás não é cobrada, e a da madrugada é do dia de trabalho de antes', () => {
    expect(daLoja().passa(retrato(as('15:00'), [sem('Freezer da batata')])).situacoes).toEqual([]);
    const [s] = daLoja().passa(retrato(as('01:45', '2027-01-20'), [sem('Freezer da batata', ['01:00'])])).situacoes;
    expect(s).toMatchObject({ titulo: 'Ninguém mediu o freezer da batata às 01:00', dados: { dia: '2027-01-20', hora: '01:00' } });
    expect(s.detalhe).toContain('a medida da 01:00 fica em branco');
  });

  it('quem está fora da faixa tem o aviso dele: a hora em branco não sai junto', () => {
    const e = [equipamento('Geladeira dos molhos', 'frio', [medida(as('17:00', '2027-01-18'), 8)])];
    expect(daLoja().passa(retrato(as('10:45'), e)).situacoes.map((s) => s.dados!.assunto)).toEqual(['fora']);
  });
});

it('nenhum texto daqui diz o que a regra da peça proíbe, e todos cabem na mensagem', () => {
  const nome = 'Geladeira horizontal de três portas que fica ao lado da chapa nova do salão';
  const todas: Situacao[] = [];
  for (const tipo of ['frio', 'gelo', 'quente', 'balcao_frio'] as const) {
    const m = medida(as('10:04'), 8.4, { fora: true });
    const loja = daLoja();
    const e = (medidas: Medida[]) => [equipamento(nome, tipo, medidas)];
    const vezes = new Map([[`eq-${nome}`, 12]]);
    todas.push(...loja.passa(retrato(as('10:05'), e([m])), { vezes }).situacoes, ...loja.passa(retrato(as('10:40'), e([m])), { vezes }).situacoes);
    todas.push(...loja.passa(retrato(as('10:45'), e([m, medida(as('10:44'), 9, { fora: true })])), { vezes }).situacoes);
    todas.push(...daLoja().passa(retrato(as('10:41'), e([]))).situacoes);
  }
  expect(todas).toHaveLength(16);
  for (const s of todas) {
    const texto = textoDoAviso({ tipo: s.tipo as any, titulo: s.titulo, detalhe: s.detalhe });
    expect(oQueNaoPodeDizer(texto)).toEqual([]);
    expect(texto.length).toBeLessThanOrEqual(1024);
    expect(s.titulo).not.toContain(' · ');
  }
});
