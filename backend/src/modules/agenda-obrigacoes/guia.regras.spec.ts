import { boletoDeTeste, contaDeConsumo, pixDeTeste } from '../contas-a-pagar/contas-pg.teste-spec';
import { pixDeCobranca } from './agenda-pg.teste-spec';
import { conferirGuia, ehAMesmaDivida, identidadeDaGuia, juntarAsGuias, lerGuia, type Esperado, type GuiaDigitada, type GuiaLida } from './guia.regras';

// A guia que chegou × a agenda. Os casos são os da aba "A guia e o pagamento" do protótipo.
const CNPJ = '12.345.678/0001-95';
const DAS = contaDeConsumo({ segmento: 5, empresa: '0328', centavos: 1_486_235 });
const guia = (d: GuiaDigitada = {}): GuiaLida => {
  const l = lerGuia({ mes: '2026-11', documento: CNPJ, quemRecebe: 'Receita Federal', vencimento: '2026-12-21', linhaDigitavel: DAS.linhaDigitavel, ...d });
  if (!l.ok) throw new Error(l.motivo);
  return l.guia;
};
const esperado = (mais: Partial<Esperado> = {}): Esperado => ({
  obrigacao: { tipo: 'das', competencia: '2026-11', lugar: 'empresa' }, nome: 'DAS de novembro', cnpj: '12345678000195', vence: '2026-12-21', naRegra: '2026-12-20', valorCentavos: 1_420_900,
  podeVirAcima: false, pagaEm: null, outra: null, ...mais,
});
const motivos = (g: GuiaLida, e: Esperado = esperado(), confirmou = false) => { const r = conferirGuia(g, e, confirmou); return [r.situacao, ...r.motivos.map((m) => m.motivo)]; };

describe('a guia que chegou × a agenda', () => {
  it('a que bate diz o quê, e quanto o valor se afasta do esperado', () => {
    const r = conferirGuia(guia(), esperado());
    expect(r).toMatchObject({ situacao: 'confere', titulo: 'Bate com a agenda', texto: 'A empresa, o mês e o vencimento conferem. O valor está 4,6% acima do esperado.', motivos: [] });
    expect(r.comparacao.map((l) => [l.oQue, l.naGuia, l.naAgenda, l.resposta])).toEqual([
      ['empresa', CNPJ, CNPJ, 'Confere'], ['mes', 'Novembro de 2026', 'Novembro de 2026', 'Confere'], ['vencimento', '21/12/2026', '21/12/2026', 'Confere'],
      ['valor', 'R$ 14.862,35', '≈ R$ 14.209,00', 'Perto: +4,6%'], ['paga', 'A guia não diz', 'Ainda não', 'Confere'],
    ]);
  });

  it('confere pela raiz do CNPJ e pelos dois dias: o da regra e o que o banco faz valer', () => {
    const domingo = guia({ documento: '12.345.678/0002-76', vencimento: '2026-12-20' });
    expect(motivos(domingo)).toEqual(['confere']);
    // Duas datas diferentes com "Confere" ao lado: a linha diz de onde sai a da guia.
    expect(conferirGuia(domingo, esperado()).comparacao.find((l) => l.oQue === 'vencimento')).toMatchObject({ naGuia: '20/12/2026', naAgenda: '21/12/2026 (na regra, 20/12/2026)', resposta: 'Confere' });
  });

  it('de outro mês, de outra empresa, já paga ou com outra na frente: nunca vira conta, nem com o contador dizendo que sim', () => {
    const outroMes = conferirGuia(guia({ mes: '2026-10' }), esperado(), true);
    expect(outroMes).toMatchObject({ situacao: 'nunca', titulo: 'Não lancei: esta guia é de outubro de 2026', texto: expect.stringContaining('a que falta é a de novembro de 2026') });
    expect(motivos(guia({ documento: '11.222.333/0001-81' }), esperado(), true)).toEqual(['nunca', 'outra_empresa']);
    expect(motivos(guia(), esperado({ pagaEm: '2026-12-18' }), true)).toEqual(['nunca', 'ja_paga']);
    expect(motivos(guia(), esperado({ outra: { valorCentavos: 1_400_000, vencimento: '2026-12-21', lancada: true } }), true)).toEqual(['nunca', 'outra_guia']);
  });

  it('15% é o limite: no limite passa, acima segura, e o contador pode confirmar', () => {
    const cem = (valor: number) => guia({ linhaDigitavel: undefined, valorCentavos: valor });
    const e = esperado({ valorCentavos: 100_000 });
    expect([motivos(cem(115_000), e), motivos(cem(85_000), e)]).toEqual([['confere'], ['confere']]);
    expect([motivos(cem(115_001), e), motivos(cem(84_999), e)]).toEqual([['segurada', 'valor_longe'], ['segurada', 'valor_longe']]);
    expect(conferirGuia(cem(130_000), e)).toMatchObject({ titulo: 'Segurei esta guia', texto: expect.stringContaining('30,0% acima do esperado') });
    // O valor que a loja esperava fica na tela: na pergunta ao contador vai só o quanto.
    expect(conferirGuia(cem(130_000), e).motivos).toEqual([
      { motivo: 'valor_longe', texto: 'O valor está 30,0% acima do esperado, que é perto de R$ 1.000,00.', aoContador: 'O valor está 30,0% acima do esperado.' },
    ]);
    expect(conferirGuia(cem(130_000), e, true)).toMatchObject({ situacao: 'confere', titulo: 'O contador confirmou esta guia' });
    // Sem de onde tirar um valor, a guia não é segurada por ele: a linha diz que não há com que comparar.
    expect(conferirGuia(cem(130_000), esperado({ valorCentavos: null }))).toMatchObject({ situacao: 'confere', texto: expect.stringContaining('Não há um valor esperado') });
  });

  it('o que a guia não diz segura, e o contador confirma', () => {
    const vazia = guia({ mes: null, documento: null, vencimento: null });
    expect(motivos(vazia)).toEqual(['segurada', 'sem_empresa', 'sem_mes', 'sem_vencimento']);
    expect(motivos(vazia, esperado(), true)[0]).toBe('confere');
    // Um CNPJ que não fecha é "não deu para ler", nunca "outra empresa".
    expect(motivos(guia({ documento: '12.345.678/0001-99' }))).toEqual(['segurada', 'sem_empresa']);
    // Só o ano, numa guia de todo mês, não diz qual é; o ano errado é outro mês.
    const soOAno = conferirGuia(guia({ mes: '2026' }), esperado());
    expect([soOAno.situacao, soOAno.motivos.map((m) => m.motivo), soOAno.comparacao.find((l) => l.oQue === 'mes')?.naGuia]).toEqual(['segurada', ['sem_mes'], 'Só o ano: 2026']);
    expect(motivos(guia({ mes: '2025' }), esperado(), true)).toEqual(['nunca', 'outro_mes']);
  });

  it('o código e o Pix de golpe não passam: boleto de banco, código de outra conta, CPF de alguém e valor que não é o do código', () => {
    const boleto = boletoDeTeste({ centavos: 1_486_235, vencimento: '2026-12-21' });
    expect(motivos(guia({ linhaDigitavel: boleto.linhaDigitavel }), esperado(), true)).toEqual(['nunca', 'outro_codigo']);
    expect(motivos(guia({ linhaDigitavel: contaDeConsumo({ segmento: 3, empresa: '4321', centavos: 1_486_235 }).linhaDigitavel }), esperado(), true)).toEqual(['nunca', 'outro_codigo']);
    expect(motivos(guia({ linhaDigitavel: undefined, pixCopiaECola: pixDeTeste('529.982.247-25'.replace(/\D/g, ''), 'FULANO DE TAL', 1_486_235) }), esperado(), true)).toEqual(['nunca', 'pix_de_pessoa']);
    expect(motivos(guia({ valorCentavos: 1_500_000 }), esperado(), true)).toEqual(['nunca', 'valor_do_codigo']);
  });

  it('a chave Pix solta segura sempre, também a de um CNPJ, e o contador pode confirmar; a cobrança com endereço passa', () => {
    const comPix = (pixCopiaECola: string) => guia({ linhaDigitavel: undefined, pixCopiaECola });
    for (const chave of ['contato@exemplo.com.br', '12345678000195', '11222333000181', '+5521999990000']) {
      const solta = comPix(pixDeTeste(chave, 'RECEITA', 1_486_235));
      expect([chave, motivos(solta), motivos(solta, esperado(), true)[0]]).toEqual([chave, ['segurada', 'pix_sem_cobranca'], 'confere']);
    }
    expect(motivos(comPix(pixDeCobranca('pix.exemplo.gov.br/cobranca/1', 1_486_235)))).toEqual(['confere']);
  });

  it('o FGTS é só por Pix, e o consignado pode deixar a guia mais alta', () => {
    const fgts = (mais: Partial<Esperado> = {}) => esperado({ obrigacao: { tipo: 'fgts', competencia: '2026-11', lugar: 'empresa' }, vence: '2026-12-18', valorCentavos: 700_000, ...mais });
    expect(motivos(guia({ vencimento: '2026-12-18' }), fgts({ valorCentavos: null }), true)).toEqual(['nunca', 'so_pix']);
    const digitada = guia({ vencimento: '2026-12-18', linhaDigitavel: undefined, valorCentavos: 900_000 });
    expect(motivos(digitada, fgts())).toEqual(['segurada', 'valor_longe']);
    expect(motivos(digitada, fgts({ podeVirAcima: true }))).toEqual(['confere']);
    expect(conferirGuia(digitada, fgts({ podeVirAcima: true })).comparacao.find((l) => l.oQue === 'valor')).toMatchObject({ confere: 'perto', resposta: 'Acima: +28,6%' });
    expect(motivos({ ...digitada, valorCentavos: 500_000 }, fgts({ podeVirAcima: true }))).toEqual(['segurada', 'valor_longe']);
  });

  it('o código com número errado, o Pix pela metade e a guia sem valor não entram', () => {
    const errada = `${DAS.linhaDigitavel.slice(0, -1)}${(Number(DAS.linhaDigitavel.slice(-1)) + 1) % 10}`;
    expect([lerGuia({ linhaDigitavel: errada }), lerGuia({ pixCopiaECola: pixDeTeste('contato@exemplo.com.br', 'X', 100).slice(0, -3) }), lerGuia({ mes: '2026-11' })])
      .toMatchObject([{ ok: false, code: 'CODIGO_NAO_CONFERE' }, { ok: false, code: 'PIX_NAO_CONFERE' }, { ok: false, code: 'GUIA_SEM_VALOR' }]);
  });

  it('a mesma guia por dois caminhos é uma só', () => {
    const o = esperado().obrigacao;
    // Pela foto (com o código) e digitada de novo com espaços e pontos.
    const pontuada = DAS.linhaDigitavel.replace(/(\d{12})(?=\d)/g, '$1 ');
    expect(identidadeDaGuia(guia({ linhaDigitavel: pontuada, mes: null }), o)).toBe(identidadeDaGuia(guia(), o));
    // Sem código nenhum, vale o que ela diz.
    const semCodigo = guia({ linhaDigitavel: undefined, valorCentavos: 1_486_235 });
    expect(identidadeDaGuia(semCodigo, o)).toBe(identidadeDaGuia(guia({ linhaDigitavel: undefined, valorCentavos: 1_486_235, documento: null }), o));
    // Posta em dezembro por engano, é a mesma: o mês está escrito nela. Sem o mês escrito, a parcela de todo mês é uma por mês.
    const semMes = { ...semCodigo, mes: null };
    const emDezembro = { ...o, competencia: '2026-12' };
    expect([identidadeDaGuia(semCodigo, o) === identidadeDaGuia(semCodigo, emDezembro), identidadeDaGuia(semMes, o) === identidadeDaGuia(semMes, emDezembro)]).toEqual([true, false]);
    // Uma pela foto e outra digitada sem o código: a mesma dívida.
    expect([ehAMesmaDivida(guia(), semCodigo), ehAMesmaDivida(guia(), { ...semCodigo, valorCentavos: 1 })]).toEqual([true, false]);
  });

  it('mandada de novo, completa a que está; o jeito de pagar não se troca pelo que chega depois', () => {
    const digitada = guia({ linhaDigitavel: undefined, valorCentavos: 1_486_235, documento: null, quemRecebe: null });
    const comCodigo = guia({ mes: null });
    const comPix = guia({ linhaDigitavel: undefined, quemRecebe: null, pixCopiaECola: pixDeCobranca('pix.exemplo.gov.br/cobranca/1', 1_486_235) });
    const outroPix = guia({ linhaDigitavel: undefined, quemRecebe: 'Outra Receita', pixCopiaECola: pixDeCobranca('pix.golpe.com.br/cobranca/9', 1_486_235, 'OUTRA RECEITA') });
    const como = (g: GuiaLida) => [g.mes, g.documento, g.quemRecebe, g.linhaDigitavel !== null, g.pix?.url ?? null];
    // A que não tinha como pagar ganha o código; o que a de agora não diz (o mês) fica.
    expect(como(juntarAsGuias(digitada, comCodigo, false))).toEqual(['2026-11', CNPJ, 'Receita Federal', true, null]);
    // A guia certa com o Pix de outro: fica o código, e quem recebe continua quem era.
    expect(como(juntarAsGuias(comCodigo, outroPix, false))).toEqual(['2026-11', CNPJ, 'Receita Federal', true, null]);
    expect(como(juntarAsGuias(comPix, outroPix, false))).toEqual(['2026-11', CNPJ, 'RECEITA FEDERAL', false, 'pix.exemplo.gov.br/cobranca/1']);
    // O código de arrecadação toma o lugar do Pix; o boleto de banco, não.
    expect(como(juntarAsGuias(outroPix, comCodigo, false))).toEqual(['2026-11', CNPJ, 'Receita Federal', true, null]);
    expect(como(juntarAsGuias(comPix, guia({ linhaDigitavel: boletoDeTeste({ centavos: 1_486_235, vencimento: '2026-12-21' }).linhaDigitavel }), false))[3]).toBe(false);
    // O mesmo código outra vez, sem o Pix que a primeira trazia: os dois ficam.
    const osDois = guia({ pixCopiaECola: pixDeCobranca('pix.exemplo.gov.br/cobranca/1', 1_486_235) });
    expect(como(juntarAsGuias(osDois, comCodigo, true))).toEqual(['2026-11', CNPJ, 'Receita Federal', true, 'pix.exemplo.gov.br/cobranca/1']);
  });

  it('o que vem escrito na guia é texto: nada de link nem formatação', () => {
    expect(guia({ quemRecebe: '*Receita* pague em www.golpe.com agora' }).quemRecebe).toBe('Receita pague em [endereço tirado] agora');
  });
});
