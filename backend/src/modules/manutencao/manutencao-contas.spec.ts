import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { somarDias } from '../../common/data';
import {
  antesDaHora,
  encheEm,
  estadoDoServico,
  type FichaDoAparelho,
  FOLGA_DA_EQUIPE,
  garantiaDe,
  naOrdemDaAgenda,
  oQueFalta,
  type Parada,
  paradoDesde,
  type Prazo,
  prazoMenor,
  prazoQueNaoDa,
  prazoValido,
  type Recipiente,
  type Registro,
  registrosQueValem,
  type ServicoDaAgenda,
  situacaoDoAparelho,
  somaDoAr,
  somarPrazo,
  ultimaVez,
  vezesPorAno,
} from './manutencao-contas';
import {
  cadaDito,
  detalheDoAparelho,
  detalheDoServico,
  faltaDita,
  folgaDita,
  garantiaDita,
  litros,
  origemCurta,
  prazoDito,
  previaDoPrazo,
  somaDita,
  textoQueNaoDa,
  topoDoAparelho,
  topoDoServico,
} from './manutencao-textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PROVA DAS CONTAS É O SCRIPT DO PROTÓTIPO (`mockups/regem-manutencao-preventiva.html`): ele roda aqui dentro, com uma página de faz de
// conta. Os aparelhos e os serviços são lidos do próprio script, e o que ele diz deles é comparado com o que as contas do servidor dizem.

const HOJE = '2027-01-28';

function doPrototipo(): { diz: any; AP: any[]; AG: any[] } {
  const html = readFileSync(join(__dirname, '../../../../mockups/regem-manutencao-preventiva.html'), 'utf8');
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  // As escolhas com que a página abre (quem vê, o momento da queda de luz).
  const padrao = [...html.matchAll(/<button[^>]*data-padrao[^>]*>/g)].map((m) => ({
    dataset: { grupo: /data-grupo="([^"]+)"/.exec(m[0])?.[1], valor: /data-valor="([^"]+)"/.exec(m[0])?.[1] },
  }));
  const peca = (): any => ({
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    dataset: {},
    style: {},
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {},
    setAttribute() {},
    getAttribute: () => '',
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    contains: () => false,
    focus() {},
    remove() {},
    appendChild() {},
  });
  const porId = new Map<string, any>();
  const document = {
    getElementById: (id: string) => porId.get(id) ?? porId.set(id, peca()).get(id),
    querySelectorAll: (s: string) => (s === '[data-padrao]' ? padrao : []),
    querySelector: () => null,
    addEventListener() {},
    body: peca(),
    documentElement: peca(),
    createElement: () => peca(),
  };
  const window: any = { addEventListener() {}, matchMedia: () => ({ matches: false }), scrollTo() {} };
  runInNewContext(script, { window, document, location: { hash: '' }, history: {}, setTimeout: () => 0, clearTimeout() {}, console });
  const lista = (nome: string): any[] => runInNewContext(`(${new RegExp(`var ${nome} = (\\[[\\s\\S]*?\\n {2}\\]);`).exec(script)![1]})`, {});
  return { diz: window.__prototipo, AP: lista('AP'), AG: lista('AG') };
}

let seq = 0;
const reg = (tipo: Registro['tipo'], dia: string, p: Partial<Registro> = {}): Registro => ({ id: `r${String(++seq).padStart(4, '0')}`, tipo, dia, em: seq, desfazId: null, ...p });
const servico = (p: Partial<ServicoDaAgenda> = {}): ServicoDaAgenda => ({ prazo: { n: 90, u: 'dia' }, recipiente: null, ultimaInformada: null, folga: 10, ...p });
const ficha = (p: Partial<FichaDoAparelho> = {}): FichaDoAparelho => ({
  marcaModelo: 'Nevasul RS-600',
  compradoEm: '2026-02-20',
  garantiaMeses: 12,
  paradoDesde: null,
  pedePotencia: false,
  btu: null,
  ...p,
});

describe('as contas da manutenção são as do protótipo', () => {
  const P = doPrototipo();
  const LOJAS = ['centro', 'norte'] as const;
  const JA_NA_M1 = (s: string) => (s === 'defeito' ? 'bom' : s);

  const servicos = P.AG.map((a) => {
    const prazo: Prazo | null = a.cada ? { n: a.cada[0], u: a.cada[1] === 'd' ? 'dia' : 'mes' } : null;
    const recipiente: Recipiente | null = a.cheio ? { cabe: a.cheio[1], tem: a.cheio[0], temNoDia: HOJE, temEm: 9_999, porDia: a.cheio[2] } : null;
    const feitos = [...(a.limpezas ?? (a.ult ? [a.ult] : []))].map((dia: string) => reg('feito', dia));
    const falhas = [...(a.entupiu ?? [])].map((dia: string) => reg('falha', dia));
    const s = servico({ prazo, recipiente, folga: a.folga ?? FOLGA_DA_EQUIPE });
    return { ...a, s, registros: [...feitos, ...falhas], estado: estadoDoServico(s, [...feitos, ...falhas], HOJE) };
  });
  const aparelhos = P.AP.map((a) => {
    const f = ficha({ marcaModelo: a.marca, compradoEm: a.compra, garantiaMeses: a.meses ?? null, paradoDesde: a.parado ?? null, pedePotencia: !!a.btu, btu: a.btu ?? null });
    return { ...a, f, situacao: situacaoDoAparelho(f, HOJE), garantia: garantiaDe(f, HOJE) };
  });

  it('a próxima data e a situação de cada serviço, nas duas lojas', () => {
    expect(servicos).toHaveLength(14);
    expect(servicos.map((a) => [a.id, a.estado.proxima, a.estado.situacao])).toEqual(P.diz.agenda.map((x: any[]) => [...x]));
  });

  it('a garantia e a situação de cada aparelho (o "Repete defeito" é da M2: aqui não aparece)', () => {
    expect(aparelhos).toHaveLength(13);
    expect(aparelhos.map((a) => [a.id, a.situacao, a.garantia.ate])).toEqual(P.diz.aparelhos.map((x: any[]) => [x[0], JA_NA_M1(x[1]), x[2]]));
    expect(P.diz.aparelhos.filter((x: any[]) => x[1] === 'defeito').map((x: any[]) => x[0])).toEqual(['molhos']);
  });

  it('as contagens por situação, em cada loja e nas duas', () => {
    const contar = (lista: { l: string }[], qual: (x: any) => string, ordem: string[], l?: string) =>
      ordem.map((s) => lista.filter((x) => (!l || x.l === l) && qual(x) === s).length);
    const daAgenda = (l?: string) => contar(servicos, (a) => a.estado.situacao, ['atrasada', 'hora', 'dia', 'sem'], l);
    expect(LOJAS.map(daAgenda)).toEqual([
      [2, 4, 3, 0],
      [0, 1, 3, 1],
    ]);
    expect(daAgenda()).toEqual([2, 5, 6, 1]);
    const dosAparelhos = (l?: string) => contar(aparelhos, (a) => a.situacao, ['parado', 'garantia', 'dados', 'bom'], l);
    expect(LOJAS.map(dosAparelhos)).toEqual([
      [1, 1, 1, 7],
      [0, 0, 1, 2],
    ]);
    expect(dosAparelhos()).toEqual([1, 1, 2, 9]);
  });

  it('a soma do ar-condicionado de cada loja', () => {
    const somas = LOJAS.map((l) => somaDoAr(aparelhos.filter((a) => a.l === l && a.btu).map((a) => ({ nome: a.nome, btu: a.btu }))));
    expect(somas.map((s) => s?.total)).toEqual([...P.diz.btu]);
    expect(somas.map((s) => somaDita(s!).texto)).toEqual(['Passa de 60.000', 'Abaixo de 60.000']);
  });

  it('a lista vem pela data, com o que não tem data por último', () => {
    expect(naOrdemDaAgenda(servicos.filter((a) => a.l === 'norte').map((a) => ({ id: a.id, nome: a.nome, proxima: a.estado.proxima }))).map((a) => a.id)).toEqual([
      'gnrev',
      'arnf',
      'gordn',
      'coifan',
      'termon',
    ]);
  });

  it('os textos da lista e das gavetas dizem o mesmo que o desenho', () => {
    const de = (id: string) => servicos.find((a) => a.id === id)!;
    const dito = (id: string) => {
      const a = de(id);
      return [cadaDito({ prazo: a.s.prazo, quandoEncher: !!a.s.recipiente }), detalheDoServico(a.estado, !!a.emp), topoDoServico(a.estado, !!a.emp, HOJE)];
    };
    expect(dito('gordura')).toEqual(['A cada 90 dias', 'Há 6 dias. Empresa', { tom: 'crit', titulo: 'Era em sexta, 22/01', texto: 'Há 6 dias.' }]);
    expect(dito('degelo')).toEqual(['Todo mês', 'Há 2 dias. A equipe', { tom: 'crit', titulo: 'Era em terça, 26/01', texto: 'Há 2 dias.' }]);
    expect(dito('coifa')).toEqual([
      'A cada 6 meses',
      'Faltam 13 dias. Empresa',
      { tom: 'warn', titulo: 'Próxima: quarta, 10/02', texto: 'Faltam 13 dias. A empresa leva dias para marcar.' },
    ]);
    expect(dito('moedor')).toEqual(['Todo mês', 'Faltam 2 dias. A equipe', { tom: 'warn', titulo: 'Próxima: sábado, 30/01', texto: 'Faltam 2 dias.' }]);
    expect(dito('oleo')[0]).toBe('Quando encher');
    expect(dito('geral')[0]).toBe('Todo ano');
    expect(dito('termon')).toEqual(['Sem prazo', 'Empresa', { tom: 'info', titulo: 'Sem data', texto: 'Ninguém disse de quanto em quanto tempo. O manual diz?' }]);
    // O ano só aparece quando não é o de hoje.
    expect(topoDoServico(de('gordura').estado, true, '2028-01-05').titulo).toBe('Era em sexta, 22/01/2027');
    expect(P.AG.map((a) => origemCurta(a.de[0])).slice(0, 4)).toEqual(['Referência dos bombeiros do Rio', 'Manual do fabricante', 'Referência dos bombeiros do Rio', 'A loja escolheu']);

    const doAparelho = (id: string) => {
      const a = aparelhos.find((x) => x.id === id)!;
      const x = { situacao: a.situacao, garantia: a.garantia, falta: oQueFalta(a.f), paradoDesde: a.f.paradoDesde };
      return [garantiaDita(a.garantia), detalheDoAparelho(x, HOJE), topoDoAparelho(x, HOJE).titulo];
    };
    expect(doAparelho('batata')).toEqual(['Acabou em 02/06/2024', 'Desde terça, 26/01', 'Parado desde terça, 26/01']);
    expect(doAparelho('carnes')).toEqual(['Até 20/02/2027', 'Faltam 23 dias', 'A garantia acaba em sábado, 20/02']);
    expect(doAparelho('forno')).toEqual(['Sem data', 'Sem a foto da etiqueta', 'Faltam dados']);
    expect(doAparelho('burger')).toEqual(['Acabou em 11/07/2025', '', 'Sem novidade']);
  });

  it('o prazo que não está dando: 74 e 81 dias pedem 60, e o quadro mostra o que muda', () => {
    const g = servicos.find((a) => a.id === 'gordura')!;
    const nao = prazoQueNaoDa(registrosQueValem(g.registros), g.s)!;
    expect(nao).toEqual({ dias: [74, 81], novo: { n: 60, u: 'dia' } });
    expect(P.AG.find((a) => a.id === 'gordura').novo).toBe(60);
    expect(textoQueNaoDa(nao.dias, 'entupiu')).toBe('Nas duas últimas vezes, entupiu antes da hora: com 74 e com 81 dias.');
    const previa = (ultimoValor: number | null) =>
      previaDoPrazo({ de: g.s.prazo!, para: nao.novo!, ultima: '2026-10-24', ultimoValor, vez: ['limpeza', 'limpezas'], hoje: HOJE });
    expect(previa(45_000)).toEqual({
      titulo: 'Mudar para 60 dias?',
      hoje: 'A cada 90 dias, 4 limpezas por ano',
      fica: 'A cada 60 dias, 6 limpezas por ano',
      aMais: { valor: 'R$\u00a0900,00', pelo: 'Pelo preço da última, R$\u00a0450,00' },
      proxima: 'Já passou: seria em quarta, 23/12/2026',
    });
    // Quem não vê valores não recebe a conta do dinheiro.
    expect(previa(null).aMais).toBeNull();
  });
});

describe('o prazo e a próxima data', () => {
  it('mês é mês de calendário: 31/08 mais 6 meses, e o ano bissexto', () => {
    const seis: Prazo = { n: 6, u: 'mes' };
    expect(somarPrazo('2026-08-31', seis)).toBe('2027-02-28');
    expect(somarPrazo('2027-08-31', seis)).toBe('2028-02-29');
    expect(somarPrazo('2028-02-29', { n: 12, u: 'mes' })).toBe('2029-02-28');
    expect(somarPrazo('2028-02-28', { n: 1, u: 'dia' })).toBe('2028-02-29');
    expect(somarPrazo('2027-12-31', { n: 2, u: 'mes' })).toBe('2028-02-29');
    expect(garantiaDe({ compradoEm: '2028-02-29', garantiaMeses: 12 }, '2029-02-28')).toEqual({ situacao: 'no_fim', ate: '2029-02-28', faltam: 0 });
  });

  it('"já foi feito" ontem e desfeito hoje: a data anterior volta a valer', () => {
    const antes = reg('feito', '2026-10-24');
    const ontem = reg('feito', '2027-01-27');
    const s = servico();
    expect(estadoDoServico(s, [antes, ontem], HOJE)).toMatchObject({ situacao: 'dia', proxima: '2027-04-27', ultima: { dia: '2027-01-27' } });
    const desfeito = [antes, ontem, reg('desfez', HOJE, { desfazId: ontem.id })];
    expect(registrosQueValem(desfeito)).toEqual([antes]);
    expect(estadoDoServico(s, desfeito, HOJE)).toMatchObject({ situacao: 'atrasada', proxima: '2027-01-22', ultima: { dia: '2026-10-24' } });
  });

  it('serviço sem a última vez fica sem data, e diz por quê; o dia contado no cadastro vale até haver anotação, e volta se ela for desfeita', () => {
    expect(estadoDoServico(servico(), [], HOJE)).toMatchObject({ situacao: 'sem', proxima: null, motivo: 'sem_ultima', faltam: null });
    expect(estadoDoServico(servico({ prazo: null }), [reg('feito', '2027-01-20')], HOJE)).toMatchObject({ situacao: 'sem', motivo: 'sem_prazo', ultima: { dia: '2027-01-20' } });
    const contado = servico({ ultimaInformada: '2026-12-01' });
    expect(estadoDoServico(contado, [], HOJE)).toMatchObject({ proxima: '2027-03-01', ultima: { dia: '2026-12-01', registro: null } });
    const feito = reg('feito', '2027-01-10');
    expect(estadoDoServico(contado, [feito], HOJE)).toMatchObject({ proxima: '2027-04-10', ultima: { dia: '2027-01-10', registro: feito } });
    expect(estadoDoServico(contado, [feito, reg('desfez', HOJE, { desfazId: feito.id })], HOJE)).toMatchObject({ proxima: '2027-03-01', ultima: { dia: '2026-12-01' } });
  });

  it('vale o dia em que foi feito, e não a ordem em que foi anotado', () => {
    const novo = reg('feito', '2027-01-15');
    const antigoAnotadoDepois = reg('feito', '2026-11-02');
    expect(ultimaVez(servico(), [novo, antigoAnotadoDepois])).toEqual({ dia: '2027-01-15', registro: novo });
    const doisNoMesmoDia = [reg('feito', '2027-01-15', { em: 5 }), reg('feito', '2027-01-15', { em: 9 })];
    expect(ultimaVez(servico(), doisNoMesmoDia)?.registro).toBe(doisNoMesmoDia[1]);
  });

  it('a hora de chamar começa na folga, e a data de hoje ainda não está atrasada', () => {
    const em = (hoje: string, folga: number) => estadoDoServico(servico({ prazo: { n: 30, u: 'dia' }, folga }), [reg('feito', '2027-01-01')], hoje).situacao;
    expect([em('2027-01-20', 10), em('2027-01-21', 10), em('2027-01-31', 10), em('2027-02-01', 10)]).toEqual(['dia', 'hora', 'hora', 'atrasada']);
    expect([em('2027-01-30', 0), em('2027-01-31', 0)]).toEqual(['dia', 'hora']);
    expect([-6, -1, 0, 1, 2].map(faltaDita)).toEqual(['há 6 dias', 'há 1 dia', 'é hoje', 'é amanhã', 'faltam 2 dias']);
  });

  it('num prazo curto a folga encolhe até a metade dele: o que acabou de ser feito não nasce com a hora chegada', () => {
    const em = (prazo: Prazo, folga: number, hoje: string) => {
      const e = estadoDoServico(servico({ prazo, folga }), [reg('feito', '2027-01-01')], hoje);
      return [e.folga, e.situacao];
    };
    const semana: Prazo = { n: 7, u: 'dia' };
    expect(['2027-01-01', '2027-01-04', '2027-01-05', '2027-01-08', '2027-01-09'].map((d) => em(semana, 10, d))).toEqual([
      [3, 'dia'],
      [3, 'dia'],
      [3, 'hora'],
      [3, 'hora'],
      [3, 'atrasada'],
    ]);
    // O que se faz todo dia só chega a hora no próprio dia.
    expect([em({ n: 1, u: 'dia' }, 3, '2027-01-01'), em({ n: 1, u: 'dia' }, 3, '2027-01-02')]).toEqual([
      [0, 'dia'],
      [0, 'hora'],
    ]);
    // Onde a folga cabe, nada muda: um mês (31 dias) com os 15 da empresa.
    expect([em({ n: 1, u: 'mes' }, 15, '2027-01-16'), em({ n: 1, u: 'mes' }, 15, '2027-01-17')]).toEqual([
      [15, 'dia'],
      [15, 'hora'],
    ]);
    // Sem data não há intervalo: fica a escolhida.
    expect(estadoDoServico(servico({ prazo: null, folga: 10 }), [], HOJE).folga).toBe(10);
    const dita = (vale: number, escolhida: number, empresa: boolean, quandoEncher = false) => folgaDita(vale, escolhida, { empresa, quandoEncher });
    expect([dita(10, 10, true), dita(3, 10, true), dita(2, 7, true, true), dita(0, 10, true), dita(3, 3, false), dita(1, 3, false), dita(0, 3, false)]).toEqual([
      'Com 10 dias de folga: a empresa leva dias para marcar.',
      'Com 3 dias de folga, porque o prazo é curto: a empresa leva dias para marcar.',
      'Com 2 dias de folga, porque enche em poucos dias: a empresa leva dias para marcar.',
      'No dia, porque o prazo é curto.',
      '3 dias antes: a equipe faz.',
      '1 dia antes, porque o prazo é curto: a equipe faz.',
      'No dia, porque o prazo é curto.',
    ]);
  });

  it('o prazo tem de ser inteiro, de pelo menos 1, e até o máximo', () => {
    expect([{ n: 1, u: 'dia' }, { n: 1095, u: 'dia' }, { n: 120, u: 'mes' }].every((p) => prazoValido(p as Prazo))).toBe(true);
    expect([{ n: 0, u: 'dia' }, { n: 1.5, u: 'mes' }, { n: 1096, u: 'dia' }, { n: 121, u: 'mes' }, { n: 3, u: 'ano' }].some((p) => prazoValido(p as Prazo))).toBe(false);
    expect([{ n: 1, u: 'dia' }, { n: 24, u: 'mes' }, { n: 18, u: 'mes' }].map((p) => prazoDito(p as Prazo))).toEqual(['Todo dia', 'A cada 2 anos', 'A cada 18 meses']);
    expect([{ n: 90, u: 'dia' }, { n: 6, u: 'mes' }, { n: 24, u: 'mes' }].map((p) => vezesPorAno(p as Prazo))).toEqual([4, 2, 0]);
  });
});

describe('o aparelho', () => {
  it('a garantia: o último dia ainda vale, zero mês é "sem garantia", e o que falta é dito', () => {
    const g = (p: Partial<FichaDoAparelho>, hoje = HOJE) => garantiaDita(garantiaDe(ficha(p), hoje));
    expect([g({}), g({}, '2027-02-20'), g({}, '2027-02-21')]).toEqual(['Até 20/02/2027', 'Até 20/02/2027', 'Acabou em 20/02/2027']);
    expect([g({ garantiaMeses: 0 }), g({ compradoEm: null }), g({ garantiaMeses: null })]).toEqual(['Sem garantia', 'Sem data', 'Sem os meses de garantia']);
    expect(situacaoDoAparelho(ficha(), '2027-01-20')).toBe('bom');
    expect(situacaoDoAparelho(ficha(), '2027-01-21')).toBe('garantia');
    expect(situacaoDoAparelho(ficha({ garantiaMeses: 0 }), HOJE)).toBe('bom');
    expect(oQueFalta(ficha({ marcaModelo: null, compradoEm: null, garantiaMeses: null }))).toEqual(['marca', 'compra']);
    expect(oQueFalta(ficha({ garantiaMeses: null, pedePotencia: true }))).toEqual(['meses', 'potencia']);
  });

  it('parado e de volta: vale a última linha anotada, e o parado vence o resto', () => {
    const p = (tipo: Parada['tipo'], dia: string, em: number): Parada => ({ id: `p${em}`, tipo, dia, em });
    const linhas = [p('parou', '2026-11-03', 1), p('voltou', '2026-11-05', 2), p('parou', '2027-01-26', 3)];
    expect(paradoDesde([])).toBeNull();
    expect(paradoDesde(linhas)).toBe('2027-01-26');
    expect(paradoDesde([...linhas, p('voltou', '2027-01-28', 4)])).toBeNull();
    expect(situacaoDoAparelho(ficha({ marcaModelo: null, paradoDesde: '2027-01-26' }), HOJE)).toBe('parado');
  });

  it('a soma do ar: 60.000 não passa, e o que está sem a potência é dito, nunca contado como zero', () => {
    const ar = (nome: string, btu: number | null) => ({ nome, btu });
    expect(somaDoAr([])).toBeNull();
    expect(somaDoAr([ar('a', 30_000), ar('b', 30_000)])).toMatchObject({ total: 60_000, situacao: 'no_limite' });
    expect(somaDoAr([ar('a', 30_000), ar('b', 30_001)])).toMatchObject({ situacao: 'passa' });
    const falta = somaDoAr([ar('a', 30_000), ar('b', null)])!;
    expect(falta).toEqual({ total: 30_000, situacao: 'falta', semPotencia: ['b'] });
    expect(somaDita(falta).texto).toBe('Falta a potência de um');
    expect(somaDoAr([ar('a', 72_000), ar('b', null)])).toMatchObject({ situacao: 'passa', semPotencia: ['b'] });
  });
});

describe('o óleo usado: "quando encher"', () => {
  const r = (p: Partial<Recipiente> = {}): Recipiente => ({ cabe: 100, tem: 84, temNoDia: HOJE, temEm: 1000, porDia: 3.2, ...p });

  it('conta do dia em que se viu quanto tinha: não anda para a frente com o passar dos dias', () => {
    expect(encheEm(r(), null)).toEqual({ dia: '2027-02-02' });
    const s = servico({ prazo: null, recipiente: r(), folga: 7 });
    expect(estadoDoServico(s, [], somarDias(HOJE, 5)).proxima).toBe('2027-02-02');
    expect(estadoDoServico(s, [], '2027-02-03').situacao).toBe('atrasada');
  });

  it('recipiente que enche em poucos dias: a folga é metade do caminho de vazio a cheio, e o quase cheio já é hora de chamar', () => {
    const pequeno = (tem: number) => servico({ prazo: null, recipiente: r({ cabe: 50, tem, porDia: 5 }), folga: 7 });
    const em = (tem: number, dias: number) => {
      const e = estadoDoServico(pequeno(tem), [], somarDias(HOJE, dias));
      return [e.faltam, e.folga, e.situacao];
    };
    // Vazio: 10 dias até encher. Com os 7 da empresa a hora chegaria no 3º; com metade do caminho, no 5º.
    expect([em(0, 0), em(0, 4), em(0, 5)]).toEqual([
      [10, 5, 'dia'],
      [6, 5, 'dia'],
      [5, 5, 'hora'],
    ]);
    expect(em(45, 0)).toEqual([1, 5, 'hora']);
  });

  it('a coleta esvazia: vale o que foi anotado por último', () => {
    expect(encheEm(r(), { dia: '2027-01-30', em: 1 })).toEqual({ dia: '2027-03-02' });
    expect(encheEm(r(), { dia: '2026-12-29', em: 1 })).toEqual({ dia: '2027-02-02' });
    // No mesmo dia: a coleta depois da olhada zera; antes dela, não.
    expect(encheEm(r(), { dia: HOJE, em: 2000 })).toEqual({ dia: somarDias(HOJE, 31) });
    expect(encheEm(r(), { dia: HOJE, em: 500 })).toEqual({ dia: '2027-02-02' });
  });

  it('o quociente não perde um dia para o binário, e o cheio enche hoje', () => {
    expect(encheEm(r({ tem: 0, cabe: 0.3, porDia: 0.1 }), null)).toEqual({ dia: somarDias(HOJE, 3) });
    expect(encheEm(r({ tem: 120 }), null)).toEqual({ dia: HOJE });
    expect([3.2, 1, 100].map(litros)).toEqual(['3,2 litros', '1 litro', '100 litros']);
  });

  it('sem um dos números, sem data, dizendo qual falta', () => {
    expect(encheEm(r({ cabe: null }), null)).toEqual({ motivo: 'sem_quanto_cabe' });
    expect(encheEm(r({ tem: null }), null)).toEqual({ motivo: 'sem_quanto_tem' });
    expect(encheEm(r({ porDia: null }), null)).toEqual({ motivo: 'sem_quanto_entra' });
    expect(encheEm(r({ porDia: 0 }), null)).toEqual({ motivo: 'sem_quanto_entra' });
    expect(encheEm(r({ tem: null }), { dia: HOJE, em: 1 })).toEqual({ dia: somarDias(HOJE, 31) });
  });
});

describe('o prazo que não está dando', () => {
  const s = servico();

  it('80% do menor intervalo, na dezena mais perto, sempre abaixo dele', () => {
    expect([74, 81, 13, 19, 20, 10, 6, 2, 1].map(prazoMenor)).toEqual([60, 60, 10, 15, 16, 8, 4, 1, 1]);
    for (let n = 2; n <= 400; n++) expect(prazoMenor(n)).toBeLessThan(n);
  });

  it('uma vez só não basta; a segunda falha da mesma limpeza não conta; a que veio com a limpeza atrasada também não', () => {
    const l1 = reg('feito', '2026-05-20');
    const l2 = reg('feito', '2026-08-03');
    expect(prazoQueNaoDa([l1, l2, reg('falha', '2026-08-02')], s)).toBeNull();
    expect(prazoQueNaoDa([l1, l2, reg('falha', '2026-08-01'), reg('falha', '2026-08-02')], s)).toBeNull();
    expect(prazoQueNaoDa([l1, l2, reg('falha', '2026-08-02'), reg('falha', '2026-11-20')], s)).toBeNull();
    expect(prazoQueNaoDa([l1, l2, reg('falha', '2026-08-02'), reg('falha', '2026-10-23')], s)).toMatchObject({ dias: [74, 81] });
    expect(antesDaHora([l1, reg('falha', '2026-05-20')], s)).toEqual([]);
  });

  it('com o prazo já encurtado, as de antes deixam de contar; em meses, compara pelo calendário', () => {
    const rs = [reg('feito', '2026-05-20'), reg('falha', '2026-08-02'), reg('feito', '2026-08-03'), reg('falha', '2026-10-23')];
    expect(prazoQueNaoDa(rs, servico({ prazo: { n: 60, u: 'dia' } }))).toBeNull();
    expect(prazoQueNaoDa(rs, servico({ prazo: { n: 3, u: 'mes' } }))).toEqual({ dias: [74, 81], novo: { n: 60, u: 'dia' } });
    expect(prazoQueNaoDa(rs, servico({ prazo: null }))).toBeNull();
  });

  it('a desfeita não conta', () => {
    const falha = reg('falha', '2026-10-23');
    const rs = [reg('feito', '2026-05-20'), reg('falha', '2026-08-02'), reg('feito', '2026-08-03'), falha, reg('desfez', '2026-10-25', { desfazId: falha.id })];
    expect(prazoQueNaoDa(registrosQueValem(rs), s)).toBeNull();
  });
});
