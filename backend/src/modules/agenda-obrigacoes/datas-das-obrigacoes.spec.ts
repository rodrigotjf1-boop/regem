import { quintoDiaUtil } from '../perfil-cliente/calendario-regra';
import {
  competenciaServe, dataDaObrigacao, dataPlausivel, destaVez, diaEscrito, guiaEsperadaAte, mesEscrito, mesSeguinte, queVencem, ultimoDiaSeguro, type DaLoja,
} from './datas-das-obrigacoes';
import { fontesPorId, gerenteVe, OBRIGACOES, podeVirMaior, quemFazAObrigacao, TIPOS, type Contexto, type Tipo } from './obrigacoes';

// A AGENDA DE IMPOSTOS E OBRIGAÇÕES — as datas. A prova principal é a tabela "Este fim de ano, dia a dia" do protótipo
// (`mockups/regem-agenda-obrigacoes.html`), linha por linha.

/** O que vence entre dois dias, como a tabela mostra: o dia e tudo o que cai nele. */
function diaADia(de: string, ate: string, o: DaLoja = {}): Record<string, string[]> {
  const dias: Record<string, string[]> = {};
  for (const tipo of TIPOS) for (const p of queVencem(tipo, de, ate, o)) (dias[p.data.vence] ??= []).push(`${tipo} ${p.competencia}`);
  return Object.fromEntries(Object.entries(dias).sort(([a], [b]) => (a < b ? -1 : 1)));
}
const vence = (tipo: Tipo, competencia: string, o?: DaLoja) => dataDaObrigacao(tipo, competencia, o)?.vence;
const contexto = (mais: Partial<Contexto> = {}): Contexto => ({ mes: 'novembro', numero: 11, ano: 2026, pessoas: 14, consignado: false, ...mais });

describe('agenda de impostos e obrigações: as datas', () => {
  it('este fim de ano, dia a dia: as nove linhas do protótipo, mais o INSS do 13º e o acerto da parte variável', () => {
    expect(diaADia('2026-12-01', '2027-01-20')).toEqual({
      // Sábado: o 5º dia útil, contando o sábado.
      '2026-12-05': ['salario 2026-11'],
      '2026-12-15': ['esocial 2026-11'],
      // O dia 20 é domingo: estes antecipam para a sexta.
      '2026-12-18': ['fgts 2026-11', 'inss_ir 2026-11', 'consignado 2026-11', 'dctfweb_13 2026', 'inss_13 2026', 'decimo_2 2026'],
      // E o DAS passa para a segunda.
      '2026-12-21': ['das 2026-11'],
      '2026-12-28': ['destda 2026-11'],
      // 31/12 não tem banco: o último dia útil com banco é a quarta.
      '2026-12-30': ['dctfweb 2026-11', 'parcelamento 2026-12'],
      // O dia 1º é feriado, e o sábado, dia 2, conta.
      '2027-01-07': ['salario 2026-12'],
      '2027-01-08': ['decimo_variavel 2026'],
      '2027-01-15': ['esocial 2026-12'],
      '2027-01-20': ['fgts 2026-12', 'inss_ir 2026-12', 'consignado 2026-12', 'das 2026-12'],
    });
    expect([diaEscrito('2026-12-05'), diaEscrito('2026-12-30'), diaEscrito('2027-01-07')]).toEqual(['sábado, 05/12', 'quarta, 30/12', 'quinta, 07/01']);
  });

  it('o que acontece uma vez: as parcelas do 13º, a Defis e as janelas', () => {
    expect([vence('decimo_1', '2026'), vence('decimo_2', '2026')]).toEqual(['2026-11-30', '2026-12-18']);
    expect(dataDaObrigacao('decimo_2', '2026')).toMatchObject({ naRegra: '2026-12-20', mudou: 'antecipou' });
    // O INSS do 13º tem prazo próprio na lei: 20/12 ou o dia com banco antes. O feriado da cidade não mexe nele.
    expect([vence('inss_13', '2026'), vence('inss_13', '2027'), vence('inss_13', '2028', { feriadosDaCidade: ['2028-12-20'] })]).toEqual(['2026-12-18', '2027-12-20', '2028-12-20']);
    // A Defis de 2028 vence num sábado, depois da Sexta-feira Santa: conta-se com a quinta.
    expect([vence('defis', '2026'), vence('defis', '2028')]).toEqual(['2027-03-31', '2029-03-29']);
    expect(dataDaObrigacao('janela_ibs_cbs', '2027')).toEqual({ abre: '2027-03-01', vence: '2027-03-31', naRegra: null, mudou: null });
    // A janela de setembro de 2027 é a do Simples de 2028.
    expect(dataDaObrigacao('janela_simples', '2028')).toMatchObject({ abre: '2027-09-01', vence: '2027-09-30' });
    // Janela que a norma ainda não marcou não ganha data inventada.
    expect([dataDaObrigacao('janela_simples', '2027'), dataDaObrigacao('janela_ibs_cbs', '2031')]).toEqual([null, null]);
  });

  it('20/06/2027 é domingo: o FGTS na sexta, o DAS na segunda', () => {
    expect([vence('fgts', '2027-05'), vence('inss_ir', '2027-05'), vence('das', '2027-05')]).toEqual(['2027-06-18', '2027-06-18', '2027-06-21']);
    expect([dataDaObrigacao('fgts', '2027-05')?.mudou, dataDaObrigacao('das', '2027-05')?.mudou]).toEqual(['antecipou', 'passou']);
  });

  it('Carnaval e Corpus Christi não têm banco, embora não sejam feriado', () => {
    // 20/02 na segunda de Carnaval (2023 e 2034): antecipa para a sexta, passa para a Quarta de Cinzas.
    for (const ano of [2023, 2034]) expect([vence('fgts', `${ano}-01`), vence('das', `${ano}-01`)]).toEqual([`${ano}-02-17`, `${ano}-02-22`]);
    // 20/06/2030 é Corpus Christi, numa quinta.
    expect([vence('fgts', '2030-05'), vence('das', '2030-05')]).toEqual(['2030-06-19', '2030-06-21']);
    // Fevereiro de 2028 acaba no Carnaval: a DeSTDA do dia 28 vai para março, e o último dia com banco é a sexta, 25.
    expect([vence('destda', '2028-01'), vence('dctfweb', '2028-01'), vence('parcelamento', '2028-02')]).toEqual(['2028-03-01', '2028-02-25', '2028-02-25']);
    // A que passou para o mês seguinte aparece nele, e não no mês da regra.
    expect(queVencem('destda', '2028-03-01', '2028-03-31').map((p) => `${p.competencia} ${p.data.vence}`)).toEqual(['2028-01 2028-03-01', '2028-02 2028-03-28']);
    expect(queVencem('destda', '2028-02-01', '2028-02-29')).toEqual([]);
  });

  it('o último dia útil com banco: 30/12/2026, e nunca o dia 31', () => {
    expect([vence('dctfweb', '2026-11'), vence('dctfweb', '2026-12'), vence('parcelamento', '2027-01')]).toEqual(['2026-12-30', '2027-01-29', '2027-01-29']);
    expect(vence('parcelamento', '2028-12')).toBe('2028-12-28');
  });

  it('um mês inteiro com feriado da cidade: só o salário muda; FGTS, tributo e declaração não', () => {
    const feriadosDaCidade = ['2027-01-06', '2027-01-08', '2027-01-15', '2027-01-20', '2027-01-29'];
    const { '2027-01-07': antes, ...sem } = diaADia('2027-01-01', '2027-01-31', {});
    const { '2027-01-09': depois, ...com } = diaADia('2027-01-01', '2027-01-31', { feriadosDaCidade });
    expect([antes, depois]).toEqual([['salario 2026-12'], ['salario 2026-12']]);
    // O acerto da parte variável também é pago pelo banco da loja: na dúvida, a data mais cedo.
    expect(sem).toEqual({
      '2027-01-08': ['decimo_variavel 2026'], '2027-01-15': ['esocial 2026-12'],
      '2027-01-20': ['fgts 2026-12', 'inss_ir 2026-12', 'consignado 2026-12', 'das 2026-12'], '2027-01-28': ['destda 2026-12'],
      '2027-01-29': ['dctfweb 2026-12', 'parcelamento 2027-01'],
    });
    expect(com).toEqual({ ...sem, '2027-01-07': ['decimo_variavel 2026'], '2027-01-08': undefined });
  });

  it('a data do salário é a mesma função do calendário da loja', () => {
    for (let ano = 2026; ano <= 2030; ano++)
      for (let mes = 1; mes <= 12; mes++) {
        const competencia = mesSeguinte(`${ano}-${String(mes).padStart(2, '0')}`, -1);
        expect(vence('salario', competencia)).toBe(quintoDiaUtil(ano, mes));
      }
  });

  it('a taxa da prefeitura só tem a data que Vencimentos der', () => {
    expect(dataDaObrigacao('taxa_prefeitura', '2027')).toBeNull();
    expect(vence('taxa_prefeitura', '2027', { daCidade: '2027-04-30' })).toBe('2027-04-30');
    expect(dataDaObrigacao('taxa_prefeitura', '2026', { daCidade: '2027-04-30' })).toBeNull();
    expect(queVencem('taxa_prefeitura', '2027-01-01', '2027-12-31', { daCidade: '2027-04-30' })).toHaveLength(1);
  });

  it('o mês e o ano: vira o ano, e a competência errada não dá data', () => {
    expect([mesSeguinte('2026-12'), mesSeguinte('2027-01', -1), mesSeguinte('2026-11', 14), mesSeguinte('2026-11', 0)]).toEqual(['2027-01', '2026-12', '2028-01', '2026-11']);
    expect([competenciaServe('das', '2026-12'), competenciaServe('das', '2026'), competenciaServe('das', '2026-13'), competenciaServe('defis', '2026'), competenciaServe('defis', '2026-01')]).toEqual([true, false, false, true, false]);
    expect(dataDaObrigacao('das', '2026')).toBeNull();
  });

  it('nenhuma data sai num dia sem banco, em cinco anos, e as que antecipam nunca passam da regra', () => {
    for (const tipo of TIPOS.filter((t) => t !== 'salario' && t !== 'taxa_prefeitura'))
      for (const { data } of queVencem(tipo, '2026-01-01', '2030-12-31')) {
        if (!data.naRegra) continue;
        expect(data.vence < data.naRegra).toBe(OBRIGACOES[tipo].semBanco === 'antecipa');
        expect(['sábado', 'domingo']).not.toContain(diaEscrito(data.vence).split(',')[0]);
      }
  });

  it('todo mês tem uma de cada, sem repetir e sem pular', () => {
    const porMes = queVencem('das', '2026-01-01', '2026-12-31').map((p) => p.competencia);
    expect(porMes).toHaveLength(12);
    expect(new Set(porMes).size).toBe(12);
    expect([porMes[0], porMes[11]]).toEqual(['2025-12', '2026-11']);
  });
});

describe('agenda de impostos e obrigações: o último dia seguro e a guia', () => {
  it('o último dia seguro é o dia útil com banco antes do vencimento', () => {
    const seguro = (tipo: Tipo, competencia: string, o?: DaLoja) => ultimoDiaSeguro(tipo, vence(tipo, competencia, o)!, o?.feriadosDaCidade);
    expect(seguro('fgts', '2026-11')).toBe('2026-12-17');
    expect(seguro('das', '2026-11')).toBe('2026-12-18');
    expect(seguro('destda', '2026-11')).toBe('2026-12-24');
    expect(seguro('dctfweb', '2026-11')).toBe('2026-12-29');
    expect(seguro('salario', '2026-12')).toBe('2027-01-06');
    // O salário que vence no sábado se paga na sexta.
    expect(seguro('salario', '2026-11')).toBe('2026-12-04');
    // O feriado da cidade é da loja: mexe no dia seguro do salário, não no do imposto.
    expect(ultimoDiaSeguro('salario', '2027-01-08', ['2027-01-07'])).toBe('2027-01-06');
    expect(ultimoDiaSeguro('das', '2027-01-20', ['2027-01-19'])).toBe('2027-01-19');
    // A janela é uma escolha no portal: não tem.
    expect(ultimoDiaSeguro('janela_ibs_cbs', '2027-03-31')).toBeNull();
  });

  it('a guia: o dia que o contador costuma mandar, nunca depois do último dia seguro', () => {
    expect([10, 15, 18].map((d) => guiaEsperadaAte('das', '2027-01-20', d))).toEqual(['2027-01-10', '2027-01-15', '2027-01-18']);
    // Em dezembro o FGTS vence na sexta, 18: a guia do dia 18 tem de chegar até a quinta.
    expect(guiaEsperadaAte('fgts', '2026-12-18', 18)).toBe('2026-12-17');
    expect([10, 15, 18].map((d) => guiaEsperadaAte('inss_13', '2026-12-18', d))).toEqual(['2026-12-10', '2026-12-15', '2026-12-17']);
    expect(guiaEsperadaAte('parcelamento', '2026-12-30', 15)).toBe('2026-12-20');
    expect(guiaEsperadaAte('taxa_prefeitura', '2027-04-30', 15)).toBe('2027-03-31');
    // O que não tem guia não tem esse dia.
    expect([guiaEsperadaAte('salario', '2027-01-07', 15), guiaEsperadaAte('esocial', '2027-01-15', 15), guiaEsperadaAte('consignado', '2027-01-20', 15)]).toEqual([null, null, null]);
  });

  it('a data que o contador corrige fica perto da regra', () => {
    expect([dataPlausivel('2027-01-21', '2027-01-20'), dataPlausivel('2027-02-30', '2027-01-20'), dataPlausivel('2027-06-20', '2027-01-20'), dataPlausivel('', '2027-01-20')]).toEqual([
      true, false, false, false,
    ]);
  });
});

describe('agenda de impostos e obrigações: o que se lê', () => {
  const frase = (tipo: Tipo, competencia: string, o: DaLoja = {}) => destaVez(tipo, dataDaObrigacao(tipo, competencia, o)!, o.feriadosDaCidade);

  it('a regra aplicada a esta vez, com o motivo da mudança', () => {
    expect(frase('fgts', '2026-11')).toBe('O dia 20 cai no domingo: antecipa para sexta, 18/12.');
    expect(frase('das', '2026-11')).toBe('O dia 20 cai no domingo: passa para segunda, 21/12.');
    expect(frase('das', '2030-05')).toBe('O dia 20 é Corpus Christi: passa para sexta, 21/06.');
    expect(frase('das', '2026-10')).toBe('O dia 20 é Dia Nacional de Zumbi e da Consciência Negra: passa para segunda, 23/11.');
    expect(frase('fgts', '2023-01')).toBe('O dia 20 é Carnaval (segunda-feira): antecipa para sexta, 17/02.');
    expect(frase('salario', '2026-12')).toBe('O 5º dia útil é quinta, 07/01, contando o sábado.');
    expect(frase('salario', '2026-12', { feriadosDaCidade: ['2027-01-03', '2027-01-06', '2027-01-20'] })).toBe('O 5º dia útil é sexta, 08/01, contando o sábado, com o feriado da cidade em 06/01.');
    expect(frase('decimo_2', '2028', { feriadosDaCidade: ['2028-12-20'] })).toBe('O dia 20 é feriado na cidade: antecipa para terça, 19/12.');
    expect(frase('parcelamento', '2026-12')).toBe('O último dia com banco do mês é quarta, 30/12.');
    expect(frase('esocial', '2026-11')).toBe('Terça, 15/12.');
    expect(frase('janela_ibs_cbs', '2027')).toBe('Abre segunda, 01/03, e fecha quarta, 31/03.');
    // A data da cidade pode cair num dia sem banco, e ninguém a muda por conta própria.
    expect(frase('taxa_prefeitura', '2027', { daCidade: '2027-07-10' })).toBe('Sábado, 10/07, um dia sem banco.');
  });

  it('os nomes de cada mês, como no protótipo', () => {
    expect(OBRIGACOES.salario.nome(contexto())).toBe('Salários de novembro');
    expect([OBRIGACOES.salario.sub(contexto()), OBRIGACOES.salario.sub(contexto({ pessoas: 1 })), OBRIGACOES.salario.sub(contexto({ pessoas: null }))]).toEqual(['14 pessoas', '1 pessoa', 'O salário da equipe']);
    expect(OBRIGACOES.fgts.nome(contexto({ mes: 'dezembro', numero: 12 }))).toBe('FGTS de dezembro e do 13º');
    expect(OBRIGACOES.fgts.oQueE(contexto({ consignado: true }))).toBe('O FGTS da folha de novembro, com a 1ª parcela do 13º, com a parcela do consignado de quem tem.');
    expect([OBRIGACOES.inss_ir.sub(contexto()), OBRIGACOES.inss_ir.sub(contexto({ mes: 'dezembro', numero: 12 }))]).toEqual(['O DARF da DCTFWeb', 'O DARF da DCTFWeb, com o IR do 13º']);
    expect(OBRIGACOES.inss_13.nome(contexto({ mes: '', numero: 0 }))).toBe('INSS descontado do 13º de 2026');
    expect(OBRIGACOES.janela_simples.nome(contexto({ mes: '', numero: 0, ano: 2028 }))).toBe('Janela do Simples de 2028');
    expect([mesEscrito('2026-11'), mesEscrito('2027-01-20')]).toEqual(['novembro', 'janeiro']);
    // Só o DAS de dezembro de 2026 soma o que o regime de caixa deixou para trás.
    expect([podeVirMaior('das', '2026-12'), podeVirMaior('das', '2027-12'), podeVirMaior('fgts', '2026-12')]).toEqual([true, false, false]);
    expect([OBRIGACOES.das.oQueE(contexto({ mes: 'dezembro', numero: 12 })).includes('regime de caixa'), OBRIGACOES.das.oQueE(contexto({ mes: 'dezembro', numero: 12, ano: 2027 })).includes('regime de caixa')]).toEqual([true, false]);
  });

  it('a tabela está inteira: o que se paga tem quem paga, a declaração não tem guia, e toda fonte existe e diz quando foi lida', () => {
    for (const tipo of TIPOS) {
      const o = OBRIGACOES[tipo];
      expect(fontesPorId(o.fontes).every((f) => f.url.startsWith('https://') && f.nome.length > 10 && /^2026-12-(14|25)$/.test(f.lidaEm))).toBe(true);
      // A taxa da prefeitura traz a fonte da regra da cidade, em Vencimentos.
      expect(o.fontes.length > 0).toBe(tipo !== 'taxa_prefeitura');
      if (o.especie !== 'pagar') expect(o.guia).toBeNull();
      for (const texto of [o.regra, o.quem, o.oQueE(contexto()), o.nome(contexto()), o.sub(contexto()), o.seAtrasar?.texto ?? '']) {
        // Texto de dono de loja: sem travessão, sem lacuna que ficou por preencher.
        expect(texto).not.toMatch(/[–—]|undefined|null|\[confirmar\]/);
      }
    }
    expect(TIPOS.filter((t) => quemFazAObrigacao(t) === 'contador')).toEqual(['esocial', 'destda', 'dctfweb', 'dctfweb_13', 'defis']);
    expect(TIPOS.filter((t) => OBRIGACOES[t].guia === 'dia_do_contador')).toEqual(['fgts', 'inss_ir', 'das', 'inss_13']);
    // Onde a norma não fala do dia sem banco, a tela diz que falta confirmar.
    expect(TIPOS.filter((t) => OBRIGACOES[t].confirmar)).toEqual(['decimo_1', 'decimo_2', 'decimo_variavel', 'defis']);
    expect(fontesPorId(['BR-36', 'LEI-8620']).map((f) => f.lidaEm)).toEqual(['2026-12-14', '2026-12-25']);
  });

  it('o gerente só alcança o salário, o 13º e a taxa da loja', () => {
    expect(TIPOS.filter(gerenteVe)).toEqual(['salario', 'decimo_1', 'decimo_2', 'decimo_variavel', 'taxa_prefeitura']);
    expect(TIPOS.filter(gerenteVe).every((t) => OBRIGACOES[t].deQuem === 'loja')).toBe(true);
  });
});
