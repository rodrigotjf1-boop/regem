import { contaDeConsumo } from '../contas-a-pagar/contas-pg.teste-spec';
import type { RegraEscolhida } from '../vencimento-regras/vencimento-regras';
import { pixDeCobranca } from './agenda-pg.teste-spec';
import { EMPRESA, idDaObrigacao, regimeDaEmpresa, type Identidade } from './agenda.regras';
import {
  aEmpresaTem, aLojaTem, chaveDaPergunta, datasDaTaxa, empresaDeCadaLoja, perguntasDaAgenda, type Cadastro, type EmpresaDaAgenda, type LojaDaAgenda, type Respostas,
} from './cadastro-da-agenda';
import type { DoMes } from './dinheiro-da-agenda';
import { lerGuia, type GuiaDigitada } from './guia.regras';
import type { GuiaNaAgenda, LinhaGravada } from './guias-da-agenda';
import { montarObrigacao, prever, quaisExistem, type Gravada } from './obrigacao-da-agenda';
import type { Tipo } from './obrigacoes';
import { decimoDaAgenda, folhaBruta, historico, podeVirAcima, valorEsperado, vendaQueODasPede, type DeOndeVem } from './valores-da-agenda';

// Do cadastro à obrigação pronta: o que a empresa tem, quanto deve dar e o que o gravado muda. "Hoje" é o do protótipo.
const HOJE = '2026-12-23';
const CNPJ = '12345678000195';
const [CENTRO, NORTE] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];

const loja = (o: Partial<LojaDaAgenda> = {}): LojaDaAgenda => ({
  id: CENTRO, nome: 'Loja Centro', fuso: null, hoje: HOJE, empresa: EMPRESA, cnpj: CNPJ, pessoas: 7, empregados: 7, folhaDasAdmissoes: null, feriados: [], taxa: { datas: [], papel: null, falta: 'falta a data' }, ...o,
});
const empresa = (lojas: LojaDaAgenda[], o: Partial<EmpresaDaAgenda> = {}): EmpresaDaAgenda => ({
  lugar: EMPRESA, escopo: 'Empresa toda', cnpj: CNPJ, regime: regimeDaEmpresa([1]), fuso: null, hoje: HOJE, empregados: lojas.reduce((s, l) => s + l.empregados, 0), lojas, ...o,
});
const cadastro = (lojas: LojaDaAgenda[], o: Partial<EmpresaDaAgenda> = {}): Cadastro => ({ lojas, empresas: [empresa(lojas, o)] });
const sim = (...L: [string, string][]): Respostas => new Map(L.map(([lugar, p]) => [`${lugar}.${p}`, { resposta: 'sim', em: '2026-12-01T12:00:00Z', contadorEm: null }]));
const NENHUMA: Respostas = new Map();
const doMes = (mes: string, centavos: number): DoMes => ({ mes, centavos });
const dinheiro = (o: { liquidas?: [string, DoMes[]][]; brutas?: [string, DoMes[]][]; impostos?: [string, DoMes[]][]; dita?: number; vendas?: [string, number][]; hoje?: string } = {}): DeOndeVem => ({
  hoje: o.hoje ?? HOJE, liquidas: new Map(o.liquidas), brutas: new Map(o.brutas), impostos: new Map(o.impostos),
  ditaAoMister: o.dita ? { centavos: o.dita, dia: '2026-12-02' } : null, vendas: new Map([[EMPRESA, new Map(o.vendas)]]),
});
const da = (tipo: Tipo, competencia: string, lugar = EMPRESA): Identidade => ({ tipo, competencia, lugar });

describe('de que empresa é cada loja', () => {
  it('a principal é a da loja mais antiga com CNPJ; a filial é a mesma empresa, e a loja sem CNPJ fica com ela', () => {
    const lojas = [{ id: 'a', cnpj: null }, { id: 'b', cnpj: CNPJ }, { id: 'c', cnpj: '12345678000276' }, { id: 'd', cnpj: '11222333000181' }];
    expect(Object.fromEntries(empresaDeCadaLoja(lojas))).toEqual({ a: EMPRESA, b: EMPRESA, c: EMPRESA, d: '11222333' });
    expect(Object.fromEntries(empresaDeCadaLoja([{ id: 'a', cnpj: null }]))).toEqual({ a: EMPRESA });
  });
});

describe('a data da taxa da prefeitura (AO-13)', () => {
  const regra = (prazo: object): RegraEscolhida => ({ regra: prazo, motivo: null }) as RegraEscolhida;
  const JULHO = regra({ prazoTipo: 'dia_fixo', prazoDia: 10, prazoMes: 7 });
  it('o papel diz a do ano dele, e a regra da cidade, as dos anos seguintes', () => {
    expect(datasDaTaxa({ situacao: 'guardado', vence: '2027-07-12' }, JULHO, '2026-12-01', '2028-12-31')).toEqual({ datas: ['2027-07-12', '2028-07-10'], papel: '2027-07-12', falta: null });
  });
  it('sem o papel, vale a regra; sem os dois, a tela diz o que falta; a loja que não paga não tem', () => {
    expect(datasDaTaxa(null, JULHO, '2026-12-01', '2027-12-31')).toEqual({ datas: ['2026-07-10', '2027-07-10'], papel: null, falta: null });
    expect(datasDaTaxa({ situacao: 'pedido', vence: '2027-07-12' }, { regra: null, motivo: 'sem_regra' }, '2026-12-01', '2027-12-31')).toEqual({ datas: [], papel: null, falta: expect.stringMatching(/\.$/) });
    expect(datasDaTaxa({ situacao: 'nao_se_aplica', vence: null }, JULHO, '2026-12-01', '2027-12-31')).toEqual({ datas: [], papel: null, falta: null });
    // Uma regra em meses conta da emissão do papel: sem ele, não há data para dizer.
    expect(datasDaTaxa(null, regra({ prazoTipo: 'meses', prazoMeses: 12 }), '2026-12-01', '2027-12-31').datas).toEqual([]);
  });
});

describe('o que a empresa tem', () => {
  it('o que depende de resposta só existe com o sim, e o que depende de gente, com gente', () => {
    const e = empresa([loja()]);
    expect([aEmpresaTem('das', e, NENHUMA), aEmpresaTem('destda', e, NENHUMA), aEmpresaTem('destda', e, sim([EMPRESA, 'destda']))]).toEqual([true, false, true]);
    const semGente = empresa([loja({ pessoas: 0, empregados: 0 })]);
    expect([aEmpresaTem('fgts', semGente, NENHUMA), aEmpresaTem('das', semGente, NENHUMA)]).toEqual([false, true]);
    // Só intermitente: há FGTS e eSocial, e não há folha do mês.
    const soTurno = loja({ pessoas: 0, empregados: 2 });
    expect([aEmpresaTem('fgts', empresa([soTurno]), NENHUMA), aLojaTem('salario', soTurno, NENHUMA)]).toEqual([true, false]);
  });

  it('fora do Simples, nenhuma data de imposto aparece: só a folha e a taxa', () => {
    const lojas = [loja({ taxa: { datas: ['2027-07-10'], papel: null, falta: null } })];
    const c = cadastro(lojas, { regime: regimeDaEmpresa([3]) });
    const tipos = quaisExistem(c, sim([EMPRESA, 'destda']), { de: '2026-12-01', ateDoMes: '2027-01-31', ateDoAno: '2027-12-31' }, []).map((x) => x.o.tipo);
    expect([...new Set(tipos)].sort()).toEqual(['decimo_2', 'salario', 'taxa_prefeitura']);
  });

  it('pergunta uma vez cada coisa; a confirmação do regime cai quando ele muda', () => {
    const c = cadastro([loja()]);
    const r: Respostas = new Map([
      [chaveDaPergunta(EMPRESA, 'destda'), { resposta: 'nao', em: '2026-12-01T12:00:00Z', contadorEm: '2026-12-02T12:00:00Z' }],
      [chaveDaPergunta(EMPRESA, 'regime'), { resposta: 'normal', em: '2026-01-01T12:00:00Z', contadorEm: '2026-01-02T12:00:00Z' }],
    ]);
    expect(perguntasDaAgenda(c, r).map((p) => [p.pergunta, p.lugar === EMPRESA, p.resposta, p.contadorConfirmou])).toEqual([
      ['regime', true, null, false], ['destda', true, 'nao', true], ['parcelamento', true, null, false], ['consignado', true, null, false], ['parte_variavel', false, null, false],
    ]);
  });
});

describe('o valor que se espera, e de onde ele vem', () => {
  const uma = { loja: loja(), empresa: empresa([loja()]) };
  const da11 = da('fgts', '2026-10');

  it('o FGTS sai da folha bruta, com a parcela do 13º em novembro e dezembro', () => {
    const h = dinheiro({ brutas: [[CENTRO, [doMes('2026-10', 10_000_00)]]] });
    expect(valorEsperado(da11, uma, h)).toEqual({ centavos: 800_00, compara: true, de: '8% da folha bruta de outubro' });
    expect(valorEsperado(da('fgts', '2026-11'), uma, h)).toEqual({ centavos: 1_200_00, compara: true, de: '8% da folha bruta de outubro, com a parcela do 13º' });
  });

  it('com a folha de uma loja só faltando, usa o último FGTS, no peso do 13º; nunca a soma pela metade', () => {
    const duas = [loja(), loja({ id: NORTE, nome: 'Loja Norte' })];
    const h = dinheiro({ brutas: [[CENTRO, [doMes('2026-10', 10_000_00)]]], impostos: [['fgts.empresa', [doMes('2026-10', 1_500_00)]]] });
    expect(valorEsperado(da('fgts', '2026-11'), { loja: null, empresa: empresa(duas) }, h)).toEqual({ centavos: 2_250_00, compara: true, de: 'Pelo FGTS de outubro' });
    // Alguém fora de loja nenhuma: a soma das lojas ficaria baixa.
    const comSolto = empresa([loja()], { empregados: 8 });
    expect(valorEsperado(da11, { loja: null, empresa: comSolto }, dinheiro({ brutas: [[CENTRO, [doMes('2026-10', 10_000_00)]]] }))).toBeNull();
  });

  it('o salário e o 13º são uma ideia: não seguram guia nem fingem a folha que não veio', () => {
    expect(valorEsperado(da('salario', '2026-12', CENTRO), uma, dinheiro())).toBeNull();
    expect(valorEsperado(da('salario', '2026-12', CENTRO), uma, dinheiro({ dita: 18_000_00 }))).toEqual({ centavos: 18_000_00, compara: false, de: 'Pela folha que você disse ao Mister' });
    const h = dinheiro({ liquidas: [[CENTRO, [doMes('2026-11', 17_500_00)]]], brutas: [[CENTRO, [doMes('2026-11', 21_000_01)]]], dita: 1 });
    expect(valorEsperado(da('salario', '2026-12', CENTRO), uma, h)).toEqual({ centavos: 17_500_00, compara: false, de: 'Pelo total da folha de novembro' });
    expect(valorEsperado(da('decimo_2', '2026', CENTRO), uma, h)).toEqual({ centavos: 10_500_01, compara: false, de: 'A metade da folha bruta de novembro' });
    // Sem o bruto dito, valem os salários das admissões, só quando cobrem todo mundo.
    expect(folhaBruta(loja({ folhaDasAdmissoes: 21_000_00 }), '2026-12', dinheiro())).toEqual({ centavos: 21_000_00, de: 'dos salários das admissões feitas no Regem' });
  });

  it('o DAS acompanha a venda, com o peso da última guia; o de dezembro de 2026 não serve de medida', () => {
    const vendas: [string, number][] = [['2026-10-05', 100_000_00], ['2026-11-05', 120_000_00]];
    const h = dinheiro({ impostos: [['das.empresa', [doMes('2026-10', 10_000_00)]]], vendas });
    expect(valorEsperado(da('das', '2026-11'), uma, h)).toEqual({ centavos: 12_000_00, compara: true, de: 'Pela venda de novembro, com o peso do DAS de outubro' });
    // Sem a venda do mês, a última guia é só uma ideia, e nenhuma guia é segurada por ela.
    expect(valorEsperado(da('das', '2026-11'), uma, dinheiro({ impostos: [['das.empresa', [doMes('2026-10', 10_000_00)]]] }))).toEqual({ centavos: 10_000_00, compara: false, de: 'Pelo DAS de outubro' });
    expect(valorEsperado(da('das', '2027-01'), uma, dinheiro({ impostos: [['das.empresa', [doMes('2026-12', 30_000_00)]]], hoje: '2027-02-10' }))).toBeNull();
    expect(vendaQueODasPede([doMes('2026-10', 1)], ['2026-11', '2026-12', '2027-01'], HOJE)).toEqual({ de: '2026-10', ate: '2026-12' });
    expect([vendaQueODasPede([doMes('2026-05', 1)], ['2026-11'], HOJE), vendaQueODasPede(undefined, ['2026-11'], HOJE)]).toEqual([null, null]);
  });

  it('o INSS e IR de dezembro, que leva o do 13º, não diz quanto é um mês comum', () => {
    const h = dinheiro({ impostos: [['inss_ir.empresa', [doMes('2026-11', 2_000_00), doMes('2026-12', 5_000_00)]]] });
    expect(valorEsperado(da('inss_ir', '2027-01'), uma, h)).toMatchObject({ centavos: 2_000_00, compara: true });
    expect(valorEsperado(da('inss_13', '2027'), uma, h)).toMatchObject({ centavos: 2_000_00, compara: false });
    const so = dinheiro({ impostos: [['inss_ir.empresa', [doMes('2026-12', 5_000_00)]]] });
    expect(valorEsperado(da('inss_ir', '2027-01'), uma, so)).toMatchObject({ centavos: 5_000_00, compara: false });
    expect([podeVirAcima(da('inss_ir', '2026-12'), false), podeVirAcima(da('inss_ir', '2026-11'), false), podeVirAcima(da11, true), podeVirAcima(da11, false)]).toEqual([true, false, true, false]);
  });
});

describe('quanto guardar para o 13º', () => {
  const [centro, norte] = [loja(), loja({ id: NORTE, nome: 'Loja Norte', pessoas: 3, empregados: 3 })];
  it('é tudo ou nada: a loja sem a folha aparece pelo nome, e a conta não sai pela metade', () => {
    const r = decimoDaAgenda([centro, norte], dinheiro({ brutas: [[CENTRO, [doMes('2026-11', 21_000_00)]]] }), '2026-12-10');
    expect([r.conta, r.semFolha.map((l) => l.nome), r.folhas.map((f) => [f.loja, f.centavos])]).toEqual([null, ['Loja Norte'], [['Loja Centro', 21_000_00]]]);
  });
  it('em dezembro a conta já é a do ano que vem, com a folha de cada loja à vista; quem não tem gente não conta', () => {
    const h = dinheiro({ brutas: [[CENTRO, [doMes('2026-11', 21_000_00)]], [NORTE, [doMes('2026-10', 9_000_00)]]] });
    const r = decimoDaAgenda([centro, norte, loja({ id: 'x', pessoas: 0 })], h, '2026-12-10');
    expect(r.conta).toMatchObject({ ano: 2027, folhaCentavos: 30_000_00, fgtsCentavos: 2_400_00, totalCentavos: 32_400_00, de: '2027-01', ate: '2027-11', refeita: false });
    expect(r.folhas.map((f) => f.de)).toEqual(['da folha bruta de novembro', 'da folha bruta de outubro']);
  });
  it('a folha que chegou depois do começo serve para o começo; em setembro, vale a de agosto', () => {
    const brutas: [string, DoMes[]][] = [[CENTRO, [doMes('2027-03', 20_000_00), doMes('2027-08', 26_000_00)]]];
    expect(decimoDaAgenda([centro], dinheiro({ brutas, hoje: '2027-04-10' }), '2026-12-10').conta).toMatchObject({ folhaCentavos: 20_000_00, refeita: false });
    const setembro = decimoDaAgenda([centro], dinheiro({ brutas, hoje: '2027-09-02' }), '2026-12-10');
    expect([setembro.conta?.refeita, setembro.conta?.folhaCentavos, setembro.folhas[0].de]).toEqual([true, 26_000_00, 'da folha bruta de agosto']);
  });
});

// ─── A montagem ─────────────────────────────────────────────────────────────────────────────────────

const linha = (o: Identidade, mais: Partial<LinhaGravada> = {}): LinhaGravada => ({
  ...o, id: 'l1', versao: '0', lojaId: o.lugar === EMPRESA ? null : o.lugar, disse: null, contadorData: null, contador: null, valorCentavos: null, brutaCentavos: null, valor: null,
  pagaEm: null, pagaCentavos: null, comprovanteRef: null, baixa: null, entregueEm: null, recibo: null, reciboRef: null, entrega: null, confirmadaEm: null, ...mais,
});
const DAS = contaDeConsumo({ segmento: 5, empresa: '0328', centavos: 1_200_000 });
let nGuia = 0;
function guia(d: GuiaDigitada = {}, mais: Partial<GuiaNaAgenda> = {}): GuiaNaAgenda {
  const lida = lerGuia({ mes: '2026-11', documento: '12.345.678/0001-95', vencimento: '2026-12-21', linhaDigitavel: DAS.linhaDigitavel, ...d });
  if (!lida.ok) throw new Error(lida.motivo);
  return {
    id: `g${++nGuia}`, obrigacaoId: 'l1', versao: '1', agora: 'chegou', lida: lida.guia, fechada: false, identidade: `i${nGuia}`, origem: 'digitada', fotoRef: null, mandada: null, confirmada: null,
    lancada: null, contaId: null, tituloId: null, naContaCentavos: null, naContaVence: null, pagaEm: null, pagaCentavos: null, ...mais,
  };
}
/** Uma obrigação da empresa de uma loja só, como a leitura a monta. */
function montar(o: Identidade, { l = null, guias = [], h = dinheiro(), r = NENHUMA, hoje = HOJE }: { l?: Partial<LinhaGravada> | null; guias?: GuiaNaAgenda[]; h?: DeOndeVem; r?: Respostas; hoje?: string } = {}) {
  const lojas = [loja({ hoje })];
  const c = cadastro(lojas, { hoje });
  const gravada = l || guias.length ? { linha: linha(o, l ?? {}), guias } : null;
  const [x] = quaisExistem(c, r, { de: '2026-12-01', ateDoMes: '2027-01-31', ateDoAno: '2027-12-31' }, gravada ? [gravada] : []).filter((e) => idDaObrigacao(e.o) === idDaObrigacao(o));
  return montarObrigacao(prever(x, r, h, 15), gravada?.linha ?? null, guias);
}
const NOVEMBRO = da('das', '2026-11');

describe('a obrigação, da regra ao que está gravado', () => {
  it('sem nada gravado: a data da regra, o valor estimado e a guia que não chegou', () => {
    const o = montar(NOVEMBRO, { h: dinheiro({ impostos: [['das.empresa', [doMes('2026-10', 11_000_00)]]] }), hoje: '2026-12-17' });
    expect(o).toMatchObject({
      id: 'das.2026-11.empresa', nome: 'DAS de novembro', escopo: 'Empresa toda', vence: '2026-12-21', guiaAte: '2026-12-15', situacao: 'semguia', parada: null, naConta: false,
      valorCentavos: 11_000_00, estimado: true, valorDe: 'estimado', ultimoDiaSeguro: '2026-12-18', quemFaz: 'loja', fora: false,
    });
  });

  it('a guia que bate espera o PIN; a que não bate fica segurada; a errada não conta como a que chegou', () => {
    expect(montar(NOVEMBRO, { guias: [guia()], hoje: '2026-12-17' })).toMatchObject({ situacao: 'vencelogo', parada: 'para_lancar', valorCentavos: 12_000_00, valorDe: 'guia', estimado: false });
    expect(montar(NOVEMBRO, { guias: [guia({ vencimento: '2026-12-10' })], hoje: '2026-12-17' })).toMatchObject({ situacao: 'vencelogo', parada: 'segurada' });
    const errada = montar(NOVEMBRO, { guias: [guia({ documento: '11.222.333/0001-81' })], hoje: '2026-12-17' });
    expect(errada).toMatchObject({ situacao: 'semguia', parada: 'segurada', valorCentavos: null });
    expect(errada.guias[0].resultado).toMatchObject({ situacao: 'nunca', titulo: 'Não lancei: esta guia é de outra empresa' });
  });

  it('a errada não atrapalha a certa; duas que servem se seguram uma à outra', () => {
    const [errada, certa] = [guia({ mes: '2026-10' }), guia()];
    const o = montar(NOVEMBRO, { guias: [errada, certa], hoje: '2026-12-17' });
    expect(o.guias.map((g) => g.resultado.situacao)).toEqual(['nunca', 'confere']);
    expect([o.parada, o.valorDe]).toEqual(['para_lancar', 'guia']);
    const duas = montar(NOVEMBRO, { guias: [guia(), guia({ linhaDigitavel: undefined, valorCentavos: 11_000_00 })], hoje: '2026-12-17' });
    expect(duas.guias.map((g) => g.resultado.motivos.map((m) => m.motivo))).toEqual([['outra_guia'], ['outra_guia']]);
    expect(duas.parada).toBe('segurada');
  });

  it('o estado é o da conta: lançada, segurada lá, paga lá e de volta à agenda', () => {
    const lancada = montar(NOVEMBRO, { guias: [guia({}, { agora: 'lancada', naContaCentavos: 12_100_00 })], hoje: '2026-12-17' });
    expect(lancada).toMatchObject({ situacao: 'lancada', naConta: true, guiaVence: null, parada: null, valorCentavos: 12_100_00, valorDe: 'conta' });
    // O dia da guia só interessa quando é depois do da agenda, ainda não passou e ela não está paga.
    const comDia = (naContaVence: string, agora: 'lancada' | 'paga' = 'lancada', hoje = '2026-12-23') => montar(NOVEMBRO, { guias: [guia({}, { agora, naContaVence })], hoje }).guiaVence;
    expect([comDia('2026-12-20'), comDia('2026-12-21'), comDia('2026-12-28'), comDia('2026-12-28', 'paga')]).toEqual([null, null, '2026-12-28', null]);
    expect([comDia('2026-12-28', 'lancada', '2026-12-28'), comDia('2026-12-28', 'lancada', '2026-12-29')]).toEqual(['2026-12-28', null]);
    expect(montar(NOVEMBRO, { guias: [guia({}, { agora: 'segurada_nas_contas' })], hoje: '2026-12-17' })).toMatchObject({ situacao: 'vencelogo', naConta: false, parada: 'nas_contas' });
    const paga = montar(NOVEMBRO, { guias: [guia({}, { agora: 'paga', naContaCentavos: 12_000_00, pagaEm: '2026-12-18', pagaCentavos: 12_000_00 })] });
    expect(paga).toMatchObject({ situacao: 'paga', pagaEm: '2026-12-18', valorCentavos: 12_000_00, valorDe: 'pago' });
    // A conta foi descartada lá: a guia volta a "chegou", e a obrigação, a pedir o lançamento.
    expect(montar(NOVEMBRO, { guias: [guia()], hoje: '2026-12-17' }).parada).toBe('para_lancar');
    // A descartada aqui não aparece nem conta.
    expect(montar(NOVEMBRO, { guias: [guia({}, { agora: 'descartada' })], hoje: '2026-12-17' })).toMatchObject({ situacao: 'semguia', guias: [] });
  });

  it('outra guia ao lado da lançada nunca vira conta, e a lançada não é julgada por ela', () => {
    const o = montar(NOVEMBRO, { guias: [guia({}, { agora: 'lancada', naContaCentavos: 12_000_00 }), guia({ linhaDigitavel: undefined, valorCentavos: 11_000_00 })], hoje: '2026-12-17' });
    expect(o.guias[1].resultado).toMatchObject({ situacao: 'nunca', motivos: [expect.objectContaining({ motivo: 'outra_guia', texto: expect.stringContaining('Já está em Contas a pagar outra guia') })] });
    expect([o.situacao, o.parada]).toEqual(['lancada', null]);
  });

  it('o contador diz outra data: ela vale na situação, no dia seguro e na conferência da guia, que ainda aceita a da regra', () => {
    const o = montar(NOVEMBRO, { l: { disse: 'outra_data', contadorData: '2026-12-23' }, guias: [guia()], hoje: '2026-12-22' });
    expect(o).toMatchObject({ vence: '2026-12-23', situacao: 'vencelogo', ultimoDiaSeguro: '2026-12-22', parada: 'para_lancar' });
    expect(o.daRegra).toMatchObject({ vence: '2026-12-21', naRegra: '2026-12-20' });
    // Ele disse um dia antes do da regra: a obrigação venceu, e a guia com o dia da regra ainda dá para pagar.
    const antes = (hoje: string) => montar(NOVEMBRO, { l: { disse: 'outra_data', contadorData: '2026-12-18' }, guias: [guia()], hoje });
    expect(antes('2026-12-19')).toMatchObject({ situacao: 'atrasada', parada: 'para_lancar', guiaVence: '2026-12-21' });
    expect(antes('2026-12-22')).toMatchObject({ situacao: 'atrasada', parada: 'para_lancar', guiaVence: null });
  });

  it('o contador diz que a empresa não tem: sai da agenda, a não ser que haja guia ou pagamento', () => {
    expect(montar(NOVEMBRO, { l: { disse: 'nao_tem' } }).fora).toBe(true);
    expect([montar(NOVEMBRO, { l: { disse: 'nao_tem' }, guias: [guia()] }).fora, montar(NOVEMBRO, { l: { disse: 'nao_tem', pagaEm: '2026-12-18' } }).fora]).toEqual([false, false]);
  });

  it('a folha que o contador mandou vale mais que a estimada; a baixa daqui vale mais que tudo', () => {
    const dezembro = da('salario', '2026-12', CENTRO);
    expect(montar(dezembro, { h: dinheiro({ dita: 18_000_00 }) })).toMatchObject({ vence: '2027-01-07', valorCentavos: 18_000_00, valorDe: 'estimado', escopo: 'Loja Centro', sub: '7 pessoas' });
    expect(montar(dezembro, { l: { valorCentavos: 17_321_00 }, h: dinheiro({ dita: 18_000_00 }) })).toMatchObject({ valorCentavos: 17_321_00, valorDe: 'folha', estimado: false });
    expect(montar(dezembro, { l: { valorCentavos: 17_321_00, pagaEm: '2026-12-22', pagaCentavos: null } })).toMatchObject({ situacao: 'paga', valorCentavos: null, valorDe: null, pagaEm: '2026-12-22' });
  });

  it('a declaração e a janela não têm valor; o recibo fecha a declaração', () => {
    expect(montar(da('dctfweb', '2026-11'))).toMatchObject({ valorCentavos: null, valorDe: null, situacao: 'vencelogo', quemFaz: 'contador' });
    expect(montar(da('dctfweb', '2026-11'), { l: { entregueEm: '2026-12-22' } })).toMatchObject({ situacao: 'entregue', entregueEm: '2026-12-22' });
    expect(montar(da('janela_ibs_cbs', '2027'))).toMatchObject({ abre: '2027-03-01', vence: '2027-03-31', situacao: 'prevista', ultimoDiaSeguro: null, valorCentavos: null });
  });

  it('o DAS de dezembro de 2026 pode vir maior até a guia chegar; o FGTS é só por Pix de cobrança', () => {
    expect(montar(da('das', '2026-12')).podeVirMaior).toBe(true);
    expect(montar(da('das', '2026-12'), { guias: [guia({ mes: '2026-12', vencimento: '2027-01-20' })] }).podeVirMaior).toBe(false);
    const pix = guia({ mes: '2026-12', vencimento: '2027-01-20', linhaDigitavel: undefined, pixCopiaECola: pixDeCobranca('pix.exemplo.gov.br/v2/abc', 1_500_00) });
    expect(montar(da('fgts', '2026-12'), { guias: [pix] })).toMatchObject({ vence: '2027-01-20', parada: 'para_lancar', valorCentavos: 1_500_00 });
  });

  it('a guia gravada que não se lê mais pede para ser mandada de novo, e não conta como a que chegou', () => {
    const o = montar(NOVEMBRO, { guias: [guia({}, { fechada: true })], hoje: '2026-12-17' });
    expect([o.situacao, o.guias[0].resultado.titulo]).toEqual(['semguia', 'Não lancei: esta guia não abre mais']);
  });
});

describe('quais existem', () => {
  const janela = { de: '2026-12-10', ateDoMes: '2027-01-31', ateDoAno: '2027-12-31' };
  const ids = (c: Cadastro, r: Respostas = NENHUMA, gravadas: Gravada[] = []): string[] => quaisExistem(c, r, janela, gravadas).map((x) => idDaObrigacao(x.o));

  it('o que venceu antes de a agenda começar não aparece; as de uma vez por ano, até um ano à frente', () => {
    const L = ids(cadastro([loja({ taxa: { datas: ['2027-07-10'], papel: null, falta: null } })]));
    expect(L).toEqual(expect.arrayContaining(['das.2026-11.empresa', 'das.2026-12.empresa', 'defis.2026.empresa', 'janela_ibs_cbs.2027.empresa', `taxa_prefeitura.2027.${CENTRO}`]));
    // Os salários de novembro venceram em 05/12, e a 1ª parcela do 13º, em 30/11.
    expect(L.filter((id) => /^(salario\.2026-11|decimo_1)/.test(id))).toEqual([]);
    expect(L).not.toContain('das.2027-01.empresa');
    expect(new Set(L).size).toBe(L.length);
  });

  it('o que alguém já mexeu continua à vista quando a empresa deixa de ter: a loja que ficou sem ninguém, o papel renovado', () => {
    const semGente = cadastro([loja({ pessoas: 0, empregados: 0 })]);
    const salario = da('salario', '2026-12', CENTRO);
    expect(ids(semGente)).not.toContain(idDaObrigacao(salario));
    expect(ids(semGente, NENHUMA, [{ linha: linha(salario, { valorCentavos: 1 }), guias: [] }])).toContain(idDaObrigacao(salario));
    // A linha que nasceu só para a trilha não segura nada.
    expect(ids(semGente, NENHUMA, [{ linha: linha(salario), guias: [] }])).not.toContain(idDaObrigacao(salario));
    const taxa = da('taxa_prefeitura', '2026', CENTRO);
    const paga = { linha: linha(taxa, { pagaEm: '2026-12-18' }), guias: [] };
    expect(quaisExistem(semGente, NENHUMA, janela, [paga]).find((x) => x.o.tipo === 'taxa_prefeitura')?.daRegra.vence).toBe('2026-12-18');
    // A loja que saiu leva as dela.
    expect(ids(cadastro([loja()]), NENHUMA, [{ linha: linha(da('salario', '2026-12', NORTE), { valorCentavos: 1 }), guias: [] }]).filter((id) => id.endsWith(NORTE))).toEqual([]);
  });
});

describe('o histórico', () => {
  it('conta a guia que virou conta (pelo valor de lá), ou a baixa com valor; a que só chegou não é medida de nada', () => {
    const h = historico([
      { linha: linha(da('das', '2026-09')), guias: [guia({}, { agora: 'paga', naContaCentavos: 9_000_00 })] },
      { linha: linha(da('das', '2026-10'), { pagaEm: '2026-11-20', pagaCentavos: 10_000_00 }), guias: [] },
      { linha: linha(da('das', '2026-11')), guias: [guia()] },
      { linha: linha(da('salario', '2026-11', CENTRO), { valorCentavos: 17_000_00, brutaCentavos: 21_000_00 }), guias: [] },
    ]);
    expect(h.impostos.get('das.empresa')).toEqual([doMes('2026-09', 9_000_00), doMes('2026-10', 10_000_00)]);
    expect([h.liquidas.get(CENTRO), h.brutas.get(CENTRO)]).toEqual([[doMes('2026-11', 17_000_00)], [doMes('2026-11', 21_000_00)]]);
  });
});
