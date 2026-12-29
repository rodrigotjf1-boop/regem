import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { somarDias } from '../../common/data';
import {
  conferirGrau,
  costumeDoOleo,
  type DiasDiferentes,
  dura,
  ehExposto,
  esfriamento,
  estadoDoEquipamento,
  foraDaFaixa,
  grau,
  horasDeMedir,
  horasDoServico,
  lerGrau,
  limiteDoDia,
  type LinhaDaMedida,
  type Medida,
  medidasQueValem,
  naOrdemDoTurno,
  planilhaDoMes,
  recusaDaFaixa,
  relogioDaLoja,
  temDeFicar,
  type TipoDeEquipamento,
  type VersaoDaRotina,
  vezesForaDaFaixa,
} from './cozinha-contas';
import { textoDaSituacao, textoDaVez } from './cozinha-textos';
import { citarNorma, NORMAS, normaDoEstado, normaQueVem, NUMEROS_DA_REGRA, type Norma, numeroDaRegra, numeroOuReferencia } from './regras-da-cozinha';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PROVA DAS CONTAS É O SCRIPT DO PROTÓTIPO (`mockups/regem-seguranca-dos-alimentos.html`): ele roda aqui dentro, com uma página de
// faz de conta, e o que ele diz (`window.__prototipo`) é comparado com o que as contas do servidor dizem dos mesmos equipamentos.

const SP = relogioDaLoja('America/Sao_Paulo');
const t = (dia: string, hora: string, r = SP): number => r.instante(dia, hora);
const NENHUM: DiasDiferentes = new Map();
const MIN = 60_000;

let seq = 0;
const linha = (em: number, valor: number, p: Partial<LinhaDaMedida> = {}): LinhaDaMedida => ({
  id: p.id ?? `m${String(++seq).padStart(6, '0')}`,
  em,
  gravadaEm: p.gravadaEm ?? em,
  valor,
  limite: { valor: 5, exclui: true },
  fora: false,
  quem: 'Rafael',
  corrigeId: null,
  motivo: null,
  ...p,
});
const versao = (p: Partial<VersaoDaRotina> = {}): VersaoDaRotina => ({ id: 'v1', desde: t('2026-12-01', '00:00'), horas: ['10:00', '17:00'], limite: null, folgas: [], ...p });

/** O que o protótipo diz, rodando o script dele com uma página de faz de conta. */
function doPrototipo(): any {
  const html = readFileSync(join(__dirname, '../../../../mockups/regem-seguranca-dos-alimentos.html'), 'utf8');
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  const padrao = [...html.matchAll(/<button[^>]*data-padrao[^>]*>/g)].map((m) => ({
    dataset: { grupo: /data-grupo="([^"]+)"/.exec(m[0])?.[1], valor: /data-valor="([^"]+)"/.exec(m[0])?.[1] },
  }));
  const elemento = (): any => ({
    innerHTML: '',
    textContent: '',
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
    focus() {},
    appendChild() {},
  });
  const porId = new Map<string, any>();
  const document = {
    getElementById: (id: string) => porId.get(id) ?? porId.set(id, elemento()).get(id),
    querySelectorAll: (s: string) => (s === '[data-padrao]' ? padrao : []),
    querySelector: () => null,
    addEventListener() {},
    body: elemento(),
    documentElement: elemento(),
    createElement: () => elemento(),
  };
  const window: any = { addEventListener() {}, matchMedia: () => ({ matches: false }), scrollTo() {} };
  runInNewContext(script, { window, document, location: { hash: '' }, history: {}, setTimeout: () => 0, clearTimeout() {}, console });
  return window.__prototipo;
}

describe('as contas das medidas são as do protótipo', () => {
  // Os mesmos equipamentos do desenho: "hoje" é terça, 19/01/2027, às 10:40.
  const HOJE = '2027-01-19';
  const AGORA = t(HOJE, '10:40');
  const H2 = ['10:00', '17:00'];
  const HB = horasDoServico('11:00', '17:00', 120);
  const HN = horasDoServico('11:30', '15:30', 120);
  const EQ: { id: string; l: 'centro' | 'norte'; nome: string; tipo: TipoDeEquipamento; horas: string[]; hoje: [string, number][] }[] = [
    { id: 'molhos', l: 'centro', nome: 'Geladeira dos molhos', tipo: 'frio', horas: H2, hoje: [['10:04', 8.4], ['10:35', 6.8]] },
    { id: 'batata', l: 'centro', nome: 'Freezer da batata', tipo: 'gelo', horas: H2, hoje: [] },
    { id: 'carnes', l: 'centro', nome: 'Geladeira das carnes', tipo: 'frio', horas: H2, hoje: [['10:02', 3.1]] },
    { id: 'burger', l: 'centro', nome: 'Freezer dos hambúrgueres', tipo: 'gelo', horas: H2, hoje: [['10:05', -19.5]] },
    { id: 'estufa', l: 'centro', nome: 'Estufa do balcão', tipo: 'quente', horas: HB, hoje: [] },
    { id: 'gn', l: 'norte', nome: 'Geladeira da cozinha', tipo: 'frio', horas: H2, hoje: [['10:01', 3.6]] },
    { id: 'gs', l: 'norte', nome: 'Geladeira das sobremesas', tipo: 'frio', horas: H2, hoje: [['10:03', 3.2]] },
    { id: 'fn', l: 'norte', nome: 'Freezer', tipo: 'gelo', horas: H2, hoje: [['10:04', -18.6]] },
    { id: 'bq', l: 'norte', nome: 'Balcão quente do almoço', tipo: 'quente', horas: HN, hoje: [] },
    { id: 'bf', l: 'norte', nome: 'Balcão frio do almoço', tipo: 'balcao_frio', horas: HN, hoje: [] },
  ];
  const VAZIAS = ['2027-01-03 17:00 batata', '2027-01-03 17:00 burger', '2027-01-09 10:00 carnes', '2027-01-11 17:00 batata', '2027-01-18 17:00 molhos', '2027-01-10 15:30 bq'];
  const FORAS: Record<string, [number, number]> = { '2027-01-07 17:00 molhos': [6.3, 4.4], '2027-01-14 10:00 molhos': [7.1, 4.8] };
  const UF = { centro: 'RJ', norte: 'SP' } as const;
  // A loja de São Paulo já mede a 4 °C antes de a regra nova começar: é a faixa que ela escolheu.
  const DA_LOJA = { centro: null, norte: 4 } as const;
  const FECHADA: DiasDiferentes = new Map([['2027-01-01', 'fechada' as const]]);
  const NA_FAIXA: Record<TipoDeEquipamento, number> = { frio: 3.4, gelo: -19, quente: 66, balcao_frio: 7 };

  const equipamentos = EQ.map((e) => {
    const daLoja = e.tipo === 'frio' ? DA_LOJA[e.l] : null;
    const versoes = [versao({ id: `v-${e.id}`, horas: e.horas, limite: daLoja })];
    const limite = (dia: string) => limiteDoDia(e.tipo, UF[e.l], dia, daLoja);
    const mede = (dia: string, em: number, valor: number) => linha(em, valor, { limite: limite(dia), fora: foraDaFaixa(e.tipo, limite(dia), valor) });
    const linhas: LinhaDaMedida[] = [];
    for (const h of horasDeMedir(versoes, t('2027-01-01', '00:00'), t(HOJE, '00:00'), SP, FECHADA)) {
      const chave = `${h.dia} ${h.hora} ${e.id}`;
      if (VAZIAS.includes(chave)) continue;
      const f = FORAS[chave];
      if (f) linhas.push(mede(h.dia, h.em + 2 * MIN, f[0]), mede(h.dia, h.em + 32 * MIN, f[1]));
      else linhas.push(mede(h.dia, h.em + 3 * MIN, NA_FAIXA[e.tipo]));
    }
    for (const [hora, valor] of e.hoje) linhas.push(mede(HOJE, t(HOJE, hora), valor));
    return { ...e, versoes, medidas: medidasQueValem(linhas), limite: limite(HOJE) };
  });
  const estado = (e: (typeof equipamentos)[number]) =>
    estadoDoEquipamento({ tipo: e.tipo, versoes: e.versoes, medidas: e.medidas, agora: AGORA, relogio: SP, dias: FECHADA, deNovoMin: 30 });
  const planilha = (l: 'centro' | 'norte') => planilhaDoMes({ mes: '2027-01', agora: AGORA, relogio: SP, dias: FECHADA, equipamentos: equipamentos.filter((e) => e.l === l) });
  const P = doPrototipo();
  // O QUE DIVERGE DO DESENHO, de propósito: ele escreve "Até 5 °C" e "60 °C ou mais" onde a letra da RDC é "inferior a 5" e "superior
  // a 60". A tela segue a letra; a loja que apertou para 4 °C continua com "Até 4 °C".
  const PELA_LETRA: Record<string, string> = { 'Até 5 °C': 'Abaixo de 5 °C', '60 °C ou mais': 'Acima de 60 °C' };

  it('a faixa, a situação e o que vem agora de cada equipamento', () => {
    expect(equipamentos.map((e) => [e.id, temDeFicar(e.tipo, e.limite), estado(e).situacao, textoDaSituacao(estado(e), AGORA, SP)])).toEqual(
      P.equipamentos.map((x: string[]) => [x[0], PELA_LETRA[x[1]] ?? x[1], ...x.slice(2)]),
    );
    expect(P.equipamentos).toHaveLength(10);
  });

  it('a planilha do mês: o que era para medir, o que foi medido, os brancos e o que saiu da faixa', () => {
    const minha = (['centro', 'norte'] as const).map((l) => {
      const m = planilha(l);
      return [l, m.pedidas, m.feitas, m.brancos.length, m.foras.length];
    });
    expect(minha).toEqual(P.mes.map((x: any[]) => [...x]));
    expect(minha).toEqual([
      ['centro', 208, 202, 6, 3],
      ['norte', 207, 206, 1, 0],
    ]);
  });

  it('a terceira vez no mês, o que foi feito e os brancos com o nome e a hora', () => {
    const m = planilha('centro');
    const dosMolhos = m.foras.filter((f) => f.equipamentoId === 'molhos');
    expect(dosMolhos).toHaveLength(P.vezes);
    expect(P.vezes).toBe(3);
    // A de hoje: 8,4 às 10:04 e 6,8 às 10:35 são uma vez só, que continua.
    expect(textoDaVez(dosMolhos[0].vez, [], AGORA, SP, true)).toBe('Às 10:35, 6,8 °C. Continua fora.');
    expect(
      textoDaVez(dosMolhos[1].vez, [{ destino: null, nota: 'Estava cheia demais. Tiraram duas caixas.', quem: 'Rafael', em: 0 }], AGORA, SP, false),
    ).toBe('Estava cheia demais. Tiraram duas caixas. Depois, 4,8 °C.');
    expect(m.brancos.map((b) => `${b.dia} ${b.hora} ${b.equipamentoId}`)).toEqual([
      '2027-01-19 10:00 batata',
      '2027-01-18 17:00 molhos',
      '2027-01-11 17:00 batata',
      '2027-01-09 10:00 carnes',
      '2027-01-03 17:00 batata',
      '2027-01-03 17:00 burger',
    ]);
  });

  it('quantos dias faltam para a regra de São Paulo, e até quando se guarda a amostra', () => {
    expect(normaQueVem('SP', HOJE)?.faltam).toBe(P.faltam);
    expect(P.faltam).toBe(13);
    expect(normaQueVem('RJ', HOJE)).toBeNull();
    const horas = numeroOuReferencia('amostra_horas', 'SP', HOJE).valor;
    expect(SP.dia(t(HOJE, '14:00') + horas * 60 * MIN)).toBe(P.amostra);
  });
});

describe('o que era para medir', () => {
  const dias = (v: VersaoDaRotina[], de: string, ate: string, d: DiasDiferentes = NENHUM) =>
    horasDeMedir(v, t(de, '00:00'), t(ate, '00:00'), SP, d).map((h) => `${h.dia} ${h.hora}`);

  it('o dia em que a loja não abre não pede medida: a folga da semana e o feriado fechado', () => {
    // 04/01/2027 é segunda, a folga; 06/01 fechou; na segunda 11/01 a loja abriu, e aí pede.
    const d: DiasDiferentes = new Map([['2027-01-06', 'fechada' as const], ['2027-01-11', 'aberta' as const]]);
    expect(dias([versao({ folgas: [1] })], '2027-01-03', '2027-01-08', d)).toEqual([
      '2027-01-03 10:00', '2027-01-03 17:00', '2027-01-05 10:00', '2027-01-05 17:00', '2027-01-07 10:00', '2027-01-07 17:00',
    ]);
    expect(dias([versao({ folgas: [1] })], '2027-01-11', '2027-01-12', d)).toEqual(['2027-01-11 10:00', '2027-01-11 17:00']);
  });

  it('a hora que muda no meio do mês não mexe no que passou', () => {
    const v = [versao(), versao({ id: 'v2', desde: t('2027-01-10', '12:00'), horas: ['09:00', '15:00', '20:00'] })];
    expect(dias(v, '2027-01-09', '2027-01-12')).toEqual([
      '2027-01-09 10:00', '2027-01-09 17:00', '2027-01-10 10:00', '2027-01-10 15:00', '2027-01-10 20:00', '2027-01-11 09:00', '2027-01-11 15:00', '2027-01-11 20:00',
    ]);
    // Desligar é uma versão sem horas: dali em diante não se pede nada, e o que passou continua contado.
    expect(dias([...v, versao({ id: 'v3', desde: t('2027-01-11', '16:00'), horas: [] })], '2027-01-10', '2027-01-14')).toEqual([
      '2027-01-10 10:00', '2027-01-10 15:00', '2027-01-10 20:00', '2027-01-11 09:00', '2027-01-11 15:00',
    ]);
  });

  it('antes de ligar a rotina, nada era para medir', () => {
    expect(dias([versao({ desde: t('2027-01-19', '10:20') })], '2027-01-18', '2027-01-20')).toEqual(['2027-01-19 17:00']);
  });

  it('a hora da madrugada é do turno da véspera', () => {
    const v = [versao({ horas: ['18:00', '00:30'], folgas: [2] })];
    // Terça é folga: a 00:30 de terça é do turno de segunda (pede); a 00:30 de quarta seria do turno de terça (não pede).
    expect(dias(v, '2027-01-18', '2027-01-21')).toEqual(['2027-01-18 00:30', '2027-01-18 18:00', '2027-01-19 00:30', '2027-01-20 18:00']);
    expect(naOrdemDoTurno(['00:30', '18:00', '22:00'])).toEqual(['18:00', '22:00', '00:30']);
  });

  it('o balcão mede do começo ao fim do serviço, também quando ele vira a meia-noite', () => {
    expect(horasDoServico('11:00', '17:00', 120)).toEqual(['11:00', '13:00', '15:00', '17:00']);
    expect(horasDoServico('11:30', '15:30', 120)).toEqual(['11:30', '13:30', '15:30']);
    expect(horasDoServico('11:00', '16:30', 120)).toEqual(['11:00', '13:00', '15:00']);
    expect(horasDoServico('22:30', '01:00', 60)).toEqual(['22:30', '23:30', '00:30']);
  });

  it('a hora é a do relógio da loja: em Manaus, as 10:00 são as 11:00 de São Paulo', () => {
    const manaus = relogioDaLoja('America/Manaus');
    expect(manaus.instante('2027-01-19', '10:00')).toBe(t('2027-01-19', '11:00'));
    expect(manaus.dia(t('2027-01-19', '00:30'))).toBe('2027-01-18');
    expect(relogioDaLoja('Lugar/Nenhum').fuso).toBe('America/Sao_Paulo');
    // Dia com mudança de horário de verão: a hora da parede continua certa.
    const ny = relogioDaLoja('America/New_York');
    expect(new Date(ny.instante('2027-03-14', '01:00')).toISOString()).toBe('2027-03-14T06:00:00.000Z');
    expect(new Date(ny.instante('2027-03-14', '10:00')).toISOString()).toBe('2027-03-14T14:00:00.000Z');
  });
});

describe('a medida atrasada, a corrigida e a da meia-noite', () => {
  const plan = (medidas: LinhaDaMedida[], agora: number, versoes = [versao({ desde: t('2027-01-19', '00:00') })], tipo: TipoDeEquipamento = 'frio') =>
    planilhaDoMes({ mes: '2027-01', agora, relogio: SP, dias: NENHUM, equipamentos: [{ id: 'e', nome: 'Geladeira', tipo, versoes, medidas: medidasQueValem(medidas) }] });
  const estado = (medidas: LinhaDaMedida[], agora: number, versoes = [versao({ desde: t('2027-01-19', '00:00') })], tipo: TipoDeEquipamento = 'frio') =>
    estadoDoEquipamento({ tipo, versoes, medidas: medidasQueValem(medidas), agora, relogio: SP, dias: NENHUM, deNovoMin: 30 });

  it('a medida das 10:40 entra com a hora dela, e as 10:00 continuam em branco', () => {
    const m = plan([linha(t('2027-01-19', '10:40'), 3.8)], t('2027-01-19', '10:45'));
    expect([m.pedidas, m.feitas, m.brancos.map((b) => b.hora)]).toEqual([1, 0, ['10:00']]);
    expect(m.equipamentos[0].dias[0].foraDeHora.map((x) => SP.hora(x.em))).toEqual(['10:40']);
    // Quem olha a lista vê a última medida: o equipamento está na faixa.
    expect(estado([linha(t('2027-01-19', '10:40'), 3.8)], t('2027-01-19', '10:45')).situacao).toBe('ok');
  });

  it('a hora que chegou ainda pode ser medida por 30 minutos: até lá não é um branco', () => {
    const as = (h: string) => t('2027-01-19', h);
    expect(estado([], as('09:59')).situacao).toBe('tarde');
    expect(estado([], as('10:00')).situacao).toBe('agora');
    expect(textoDaSituacao(estado([], as('10:15')), as('10:15'), SP)).toBe('É a hora das 10:00. Conta até as 10:30');
    expect([plan([], as('10:29')).pedidas, plan([], as('10:29')).brancos.length]).toEqual([0, 0]);
    expect(estado([], as('10:30')).situacao).toBe('faltou');
    expect([plan([], as('10:30')).pedidas, plan([], as('10:30')).brancos.length]).toEqual([1, 1]);
    // Medida dez minutos antes da hora também conta para ela.
    expect(plan([linha(as('09:50'), 3)], as('12:00')).feitas).toBe(1);
    expect(estado([linha(as('09:50'), 3)], as('10:10')).situacao).toBe('ok');
  });

  it('corrigir: vale o último número, na hora da primeira medida, e a de antes continua à vista', () => {
    const certa = linha(t('2027-01-19', '10:06'), 38, { id: 'a', fora: true });
    const correcao = linha(t('2027-01-19', '10:09'), 3.8, { id: 'b', corrigeId: 'a', motivo: 'Esqueci a vírgula' });
    const [m] = medidasQueValem([correcao, certa]);
    expect([m.id, m.valor, SP.hora(m.em), m.fora, m.antes.map((x) => x.valor)]).toEqual(['b', 3.8, '10:06', false, [38]]);
    const p = plan([certa, correcao], t('2027-01-19', '11:00'));
    expect([p.feitas, p.foras.length]).toEqual([1, 0]);
    // Duas correções da mesma medida (os dois lados sem internet): vale a gravada por último, igual nos dois lados.
    const outra = linha(t('2027-01-19', '10:20'), 3.9, { id: 'c', corrigeId: 'a', motivo: 'Li de novo' });
    expect(medidasQueValem([certa, outra, correcao])).toEqual(medidasQueValem([outra, correcao, certa]));
    expect(medidasQueValem([certa, outra, correcao])[0].valor).toBe(3.9);
    // A correção da correção, e a correção de uma medida que ainda não chegou do outro lado.
    const daCorrecao = linha(t('2027-01-19', '10:30'), 4, { id: 'd', corrigeId: 'c', motivo: 'Agora sim' });
    expect(medidasQueValem([certa, outra, correcao, daCorrecao]).map((x) => [x.valor, x.antes.length])).toEqual([[4, 3]]);
    expect(medidasQueValem([correcao]).map((x) => x.valor)).toEqual([3.8]);
  });

  it('a virada da meia-noite: a das 23:50 feita às 00:10 é da hora de ontem, e o turno continua', () => {
    const v = [versao({ desde: t('2027-01-19', '00:00'), horas: ['18:00', '23:50'] })];
    const medidas = [linha(t('2027-01-19', '18:03'), 3), linha(t('2027-01-20', '00:10'), 3.2)];
    const p = plan(medidas, t('2027-01-20', '09:00'), v);
    expect([p.pedidas, p.feitas, p.brancos.length]).toEqual([2, 2, 0]);
    expect(p.equipamentos[0].dias.map((d) => d.dia)).toEqual(['2027-01-19']);
    // Às 00:25, sem a das 23:50, o turno ainda é o de ontem: faltou medir.
    expect(estado([medidas[0]], t('2027-01-20', '00:25'), v)).toMatchObject({ situacao: 'faltou', hora: { dia: '2027-01-19', hora: '23:50' } });
    expect(textoDaSituacao(estado([medidas[0]], t('2027-01-20', '00:25'), v), t('2027-01-20', '00:25'), SP)).toBe('Era ontem, às 23:50');
    // Às 05:00 começa o turno novo.
    expect(estado([medidas[0]], t('2027-01-20', '05:00'), v).situacao).toBe('tarde');
  });

  it('fora da faixa na geladeira continua no dia seguinte; no balcão, o serviço acabou', () => {
    const ontem = [linha(t('2027-01-19', '17:02'), 8.4, { fora: true })];
    const agora = t('2027-01-20', '09:00');
    const g = estado(ontem, agora);
    expect([g.situacao, textoDaSituacao(g, agora, SP)]).toEqual(['fora', 'Era para medir de novo ontem, às 17:32']);
    expect(estado(ontem, agora, undefined, 'quente').situacao).toBe('tarde');
    expect(ehExposto('quente') && ehExposto('balcao_frio') && !ehExposto('frio') && !ehExposto('gelo')).toBe(true);
    // No balcão, fora ontem e fora hoje são duas vezes; na geladeira, uma só.
    const dois = medidasQueValem([...ontem, linha(t('2027-01-20', '08:00'), 8, { fora: true })]);
    expect([vezesForaDaFaixa(dois, false, SP).length, vezesForaDaFaixa(dois, true, SP).length]).toEqual([1, 2]);
  });
});

describe('a faixa da regra e a da loja', () => {
  it('a regra de São Paulo entra sozinha em 01/02/2027, e nada muda antes dela', () => {
    expect(limiteDoDia('frio', 'SP', '2027-01-31', null)).toEqual({ valor: 5, exclui: true });
    expect(limiteDoDia('frio', 'SP', '2027-02-01', null)).toEqual({ valor: 4, exclui: false });
    expect(limiteDoDia('frio', 'RJ', '2027-02-01', null)).toEqual({ valor: 5, exclui: true });
    expect(limiteDoDia('frio', null, '2027-02-01', null)).toEqual({ valor: 5, exclui: true });
    // A loja que escolheu 4,5 quando podia: em fevereiro vale a regra, que é mais apertada.
    expect(limiteDoDia('frio', 'SP', '2027-02-01', 4.5)).toEqual({ valor: 4, exclui: false });
    expect(limiteDoDia('frio', 'SP', '2027-02-01', 2)).toEqual({ valor: 2, exclui: false });
    // No mesmo número, vale o que o deixa de fora.
    expect(limiteDoDia('frio', 'RJ', '2027-02-01', 5)).toEqual({ valor: 5, exclui: true });
    expect([normaDoEstado('SP', '2027-01-31'), normaDoEstado('SP', '2027-02-01')?.id, normaDoEstado('RJ', '2027-02-01')]).toEqual([null, 'cvs_3_2026', null]);
    expect(normaQueVem('SP', '2027-02-01')).toBeNull();
  });

  it('a loja aperta e não afrouxa', () => {
    expect(recusaDaFaixa('frio', 'RJ', '2027-01-19', 4)).toBeNull();
    expect(recusaDaFaixa('frio', 'RJ', '2027-01-19', 4.9)).toBeNull();
    // "Até 5 °C" é mais frouxo do que "abaixo de 5 °C": deixaria o próprio 5 dentro.
    expect(recusaDaFaixa('frio', 'RJ', '2027-01-19', 5)).toBe('A regra pede abaixo de 5 °C. Você pode apertar, e não afrouxar.');
    expect(recusaDaFaixa('frio', 'RJ', '2027-01-19', 6)).toBe('A regra pede abaixo de 5 °C. Você pode apertar, e não afrouxar.');
    expect(recusaDaFaixa('frio', 'SP', '2027-02-01', 5)).toBe('A regra pede até 4 °C. Você pode apertar, e não afrouxar.');
    expect(recusaDaFaixa('frio', 'SP', '2027-02-01', 4)).toBeNull();
    expect(recusaDaFaixa('gelo', null, '2027-01-19', -15)).toBe('A regra pede −18 °C ou menos. Você pode apertar, e não afrouxar.');
    expect([recusaDaFaixa('gelo', null, '2027-01-19', -18), recusaDaFaixa('gelo', null, '2027-01-19', -20)]).toEqual([null, null]);
    expect(recusaDaFaixa('quente', null, '2027-01-19', 55)).toBe('A regra pede acima de 60 °C. Você pode apertar, e não afrouxar.');
    expect(recusaDaFaixa('quente', null, '2027-01-19', 60)).toBe('A regra pede acima de 60 °C. Você pode apertar, e não afrouxar.');
    expect(recusaDaFaixa('quente', 'SP', '2027-02-01', 60)).toBeNull();
    expect(recusaDaFaixa('quente', null, '2027-01-19', 65)).toBeNull();
    expect(recusaDaFaixa('quente', null, '2027-01-19', 95)).toMatch(/mais do que este equipamento precisa/);
    expect(recusaDaFaixa('frio', null, '2027-01-19', -2)).toMatch(/Confira a faixa/);
  });

  it('na fronteira: a letra da nacional deixa o próprio número de fora; a de São Paulo o deixa dentro', () => {
    const fora = (tipo: TipoDeEquipamento, uf: string | null, dia: string, valores: number[], daLoja: number | null = null) =>
      valores.map((v) => foraDaFaixa(tipo, limiteDoDia(tipo, uf, dia, daLoja), v));
    const frase = (tipo: TipoDeEquipamento, uf: string | null, dia: string, daLoja: number | null = null) => temDeFicar(tipo, limiteDoDia(tipo, uf, dia, daLoja));
    const VESPERA = '2027-01-31';
    const DEPOIS = '2027-02-01';
    // No Rio, "inferior a 5" e "superior a 60", antes e depois de fevereiro. Em São Paulo, a conferência é pela nacional até 31/01.
    for (const [uf, dia] of [['RJ', VESPERA], ['RJ', DEPOIS], ['SP', VESPERA], [null, DEPOIS]] as const) {
      expect([uf, dia, fora('frio', uf, dia, [4.9, 5, 5.1]), frase('frio', uf, dia)]).toEqual([uf, dia, [false, true, true], 'Abaixo de 5 °C']);
      expect([uf, dia, fora('quente', uf, dia, [59.9, 60, 60.1]), frase('quente', uf, dia)]).toEqual([uf, dia, [true, true, false], 'Acima de 60 °C']);
    }
    // Em São Paulo, de 01/02/2027 em diante: "máximo 4" (art. 44) e "mínima de 60" (art. 60).
    expect([fora('frio', 'SP', DEPOIS, [3.9, 4, 4.1, 4.9, 5, 5.1]), frase('frio', 'SP', DEPOIS)]).toEqual([[false, false, true, true, true, true], 'Até 4 °C']);
    expect([fora('quente', 'SP', DEPOIS, [59.9, 60, 60.1]), frase('quente', 'SP', DEPOIS)]).toEqual([[true, false, false], '60 °C ou mais']);
    // O congelado é "igual ou inferior a −18" nas duas; o balcão frio, "até 10" na de São Paulo.
    for (const uf of ['RJ', 'SP']) expect([fora('gelo', uf, DEPOIS, [-18.1, -18, -17.9]), frase('gelo', uf, DEPOIS)]).toEqual([[false, false, true], '−18 °C ou menos']);
    expect([fora('balcao_frio', 'SP', DEPOIS, [9.9, 10, 10.1]), frase('balcao_frio', 'SP', DEPOIS)]).toEqual([[false, false, true], 'Até 10 °C']);
    // O que a loja aperta tem o número dentro.
    expect([fora('frio', 'RJ', DEPOIS, [3.9, 4, 4.1], 4), frase('frio', 'RJ', DEPOIS, 4)]).toEqual([[false, false, true], 'Até 4 °C']);
    expect([fora('quente', 'RJ', DEPOIS, [64.9, 65, 65.1], 65), frase('quente', 'RJ', DEPOIS, 65)]).toEqual([[true, false, false], '65 °C ou mais']);
  });

  it('a conta é em décimos: 4,1 + 0,8 não vira 4,8999', () => {
    expect([foraDaFaixa('frio', { valor: 4.1 + 0.8, exclui: false }, 4.9), foraDaFaixa('frio', { valor: 4.1 + 0.8, exclui: true }, 4.9)]).toEqual([false, true]);
  });

  it('o balcão frio: a regra nacional não dá o número, e o de São Paulo entra como referência', () => {
    expect(numeroDaRegra('balcao_frio_max', 'RJ', '2027-03-01')).toBeNull();
    expect(numeroOuReferencia('balcao_frio_max', 'RJ', '2027-03-01')).toMatchObject({ valor: 10, referencia: true });
    expect(numeroOuReferencia('balcao_frio_max', 'SP', '2027-03-01')).toMatchObject({ valor: 10, referencia: false });
  });
});

describe('os números da regra têm fonte', () => {
  it('toda linha diz a norma, onde está e, no PDF, a página', () => {
    for (const [assunto, linhas] of Object.entries(NUMEROS_DA_REGRA))
      for (const l of linhas) {
        expect([assunto, typeof l.valor, /^(item|art\.) \d/.test(l.onde)]).toEqual([assunto, 'number', true]);
        expect([assunto, l.norma === 'cvs_3_2026' ? l.pagina! >= 5 && l.pagina! <= 34 : l.pagina === null]).toEqual([assunto, true]);
      }
    // A letra "inferior a" / "superior a" está em duas linhas da nacional e em uma de São Paulo: o alimento quente que chega, "acima de 60 °C".
    const deixamDeFora = Object.entries(NUMEROS_DA_REGRA).flatMap(([assunto, linhas]) => linhas.filter((l) => l.exclui).map((l) => `${assunto} ${l.norma}`));
    expect(deixamDeFora).toEqual(['frio_max rdc_216_2004', 'quente_min rdc_216_2004', 'chegada_quente cvs_3_2026']);
    for (const n of Object.values(NORMAS) as Norma[]) {
      expect([n.desde, n.lidaEm].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))).toBe(true);
      expect(n.endereco).toMatch(/^https:\/\//);
    }
    expect(citarNorma(numeroDaRegra('medir_vezes_por_dia', 'SP', '2027-02-01')!)).toBe('Portaria CVS 3/2026, de São Paulo, art. 48, página 13');
    expect(citarNorma(numeroDaRegra('frio_max', 'SP', '2027-01-31')!)).toBe('RDC 216/2004, da Anvisa, item 4.8.16');
  });
});

describe('o número do visor', () => {
  it('lê vírgula, ponto, o sinal de menos de verdade e o "°C"', () => {
    expect([lerGrau('3,8'), lerGrau('3.8'), lerGrau('−18,6'), lerGrau('-18'), lerGrau(' 4 °C '), lerGrau('+4'), lerGrau(3.8), lerGrau('-0')]).toEqual([3.8, 3.8, -18.6, -18, 4, 4, 3.8, 0]);
    expect([lerGrau(''), lerGrau('abc'), lerGrau('3,85'), lerGrau('3 8 9 1'), lerGrau(null), lerGrau(NaN), lerGrau(3.85), lerGrau({}), lerGrau('1e2')]).toEqual(Array(9).fill(null));
    expect([grau(-18), grau(3.8), grau(0), grau(64)]).toEqual(['−18 °C', '3,8 °C', '0 °C', '64 °C']);
  });

  it('o que não pode ser volta com a pergunta, e não gravado', () => {
    expect(conferirGrau('frio', 'quatro')).toMatchObject({ recusa: { code: 'GRAU_INVALIDO', confirmavel: false } });
    expect(conferirGrau('frio', '301')).toMatchObject({ recusa: { code: 'GRAU_IMPOSSIVEL', confirmavel: false } });
    expect(conferirGrau('gelo', '-61', true)).toMatchObject({ recusa: { code: 'GRAU_IMPOSSIVEL' } });
    const semSinal = conferirGrau('gelo', '18');
    expect(semSinal).toMatchObject({ recusa: { code: 'GRAU_SEM_SINAL', confirmavel: true } });
    expect((semSinal as any).recusa.message).toBe('Faltou o sinal de menos? Você escreveu 18 °C. No freezer, o visor costuma marcar −18 °C.');
    // O freezer que parou marca 18 °C de verdade: a pessoa confirma, e entra.
    expect(conferirGrau('gelo', '18', true)).toEqual({ valor: 18 });
    expect(conferirGrau('gelo', '-18')).toEqual({ valor: -18 });
    expect(conferirGrau('frio', '38')).toMatchObject({ recusa: { code: 'GRAU_ESTRANHO', confirmavel: true } });
    expect(conferirGrau('quente', '-4')).toMatchObject({ recusa: { code: 'GRAU_ESTRANHO' } });
    expect(conferirGrau(null, '64')).toEqual({ valor: 64 });
  });
});

describe('o óleo e o que está esfriando', () => {
  it('o costume é a média das últimas trocas; sem troca anterior, não se sabe', () => {
    expect(costumeDoOleo([])).toBeNull();
    expect(costumeDoOleo([250, 270])).toBe(260);
    expect(costumeDoOleo([9999, 200, 240, 260, 280, 320])).toBe(260);
  });

  it('60 a 10 °C em 2 horas: chegou, está esfriando ou passou da hora', () => {
    const saiu = t('2027-01-19', '09:20');
    const agora = t('2027-01-19', '10:40');
    const e = esfriamento(saiu, 120, 10, [{ em: t('2027-01-19', '10:20'), valor: 27 }], agora);
    expect([SP.hora(e.ate), e.situacao, dura((e.ate - agora) / MIN)]).toEqual(['11:20', 'esfriando', '40 min']);
    expect(esfriamento(saiu, 120, 10, [], t('2027-01-19', '11:21')).situacao).toBe('passou');
    expect(esfriamento(saiu, 120, 10, [{ em: t('2027-01-19', '11:10'), valor: 10 }], t('2027-01-19', '12:00')).situacao).toBe('chegou');
    expect(esfriamento(saiu, 120, 10, [{ em: t('2027-01-19', '11:40'), valor: 9 }], t('2027-01-19', '12:00')).situacao).toBe('passou');
    expect([dura(65), dura(120), dura(0)]).toEqual(['1h05', '2h', '0 min']);
  });
});

it('somar dias não depende do fuso do servidor (a planilha anda dia a dia)', () => {
  expect(somarDias('2027-02-28', 1)).toBe('2027-03-01');
});
