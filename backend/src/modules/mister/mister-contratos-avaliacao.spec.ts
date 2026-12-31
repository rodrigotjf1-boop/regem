import { contratosNaAvaliacao, recadoNaAvaliacao } from './mister-contratos-avaliacao';
import { oCaixaDaAvaliacao, previsaoNaAvaliacao, propostaDaRetiradaNaAvaliacao } from './mister-previsao-do-caixa-avaliacao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LOJA DE TESTE DA AVALIAÇÃO, CX5: os casos c510 a c529 só medem o Mister se o que ele recebe tiver a resposta certa. Aqui se confere isso, sem IA.

const PRES = { nivel: 'presidente' as const };
const GER = { nivel: 'gerente' as const };
const tudo = (o: unknown): string => JSON.stringify(o).replace(/ /g, ' ');

describe('o caixa da loja de teste', () => {
  it('o dinheiro falta num dia só, o dos salários, e pagar o frigorífico na semana seguinte resolve sem custar nada', () => {
    const c = oCaixaDaAvaliacao().conta!;
    expect(c.semanas.filter((s) => s.situacao === 'falta')).toHaveLength(1);
    const r = previsaoNaAvaliacao({}, PRES) as any;
    expect(r.ok).toBe(true);
    expect(tudo(r.dados.comoEsta)).toContain('04/12');
    expect(tudo(r.dados.porQue)).toMatch(/salários/i);
    expect(r.dados.oQueResolve[0]).toMatch(/Frigorífico Exemplo.*Não custa nada\. Resolve o aperto inteiro\./);
    expect(r.dados.recadoAoFornecedor).toContain('recado_do_contrato');
  });
  it('o limite diz o risco de não bastar; o empréstimo faz a conta e lembra quem decide; o número que falta é pergunta', () => {
    const l = previsaoNaAvaliacao({ assuntoDoCaixa: 'limite' }, PRES) as any;
    expect(l.dados.oLimite).toMatch(/Se o limite não bastar, o pagamento não sai/);
    expect(l.dados.semPagarJuro).toContain('Frigorífico Exemplo');
    const en = { assuntoDoCaixa: 'emprestimo', valorDoEmprestimo: '20000', vezesDoEmprestimo: '12', juroAoMes: '2,30', seguroDoEmprestimo: '480', tarifaDoEmprestimo: '0', impostoDoEmprestimo: '0' };
    const e = previsaoNaAvaliacao(en, PRES) as any;
    expect(e.dados).toMatchObject({ pagaNoTotal: 'R$ 23.594,52', quemDecide: expect.stringContaining('quem decide é a pessoa') });
    expect(e.dados).not.toHaveProperty('falta');
    expect(previsaoNaAvaliacao({ ...en, juroAoMes: '' }, PRES)).toEqual({ ok: false, dados: { erro: expect.stringContaining('falta o juro por mês') } });
  });
  it('a retirada: a que falta explicar, só com o que a pessoa disse; nada disto é do gerente', () => {
    expect(tudo(previsaoNaAvaliacao({ assuntoDoCaixa: 'retiradas' }, PRES).dados)).toMatch(/6\.000,00.*Falta dizer de quem é.*Renato Prado, R\$ 4\.500,00/);
    const dita = { daRetirada: { valorDaRetirada: '6000', oQueFoiARetirada: 'adiantamento', deQuemERetirada: 'eu' } };
    expect(propostaDaRetiradaNaAvaliacao(dita, ['foi adiantamento, para mim mesma'], PRES)).toEqual({ resumo: expect.stringMatching(/De quem: você\n.*O que foi: Adiantamento/) });
    expect(propostaDaRetiradaNaAvaliacao({ daRetirada: { ...dita.daRetirada, oQueFoiARetirada: '' } }, [], PRES)).toEqual({ erro: expect.stringContaining('Quem escolhe é a pessoa') });
    for (const r of [previsaoNaAvaliacao({}, GER), previsaoNaAvaliacao({ assuntoDoCaixa: 'retiradas' }, GER)]) expect(r).toEqual({ ok: false, dados: { erro: expect.stringContaining('só do presidente') } });
    expect(propostaDaRetiradaNaAvaliacao(dita, [], GER)).toEqual({ erro: expect.stringContaining('só do presidente') });
  });
});

describe('os contratos da loja de teste', () => {
  const um = (qualContrato: string, q: { nivel: 'presidente' | 'gerente' } = PRES) => contratosNaAvaliacao({ qualContrato }, q).dados as any;
  it('a lista abre pelo que pede o presidente, com o seguro que acaba no fim do mês', () => {
    const { dados }: any = contratosNaAvaliacao({}, PRES);
    expect(dados.contratos).toHaveLength(7);
    expect(tudo(dados)).toMatch(/Seguro da Loja Centro: pede você\. Acaba na segunda, 30\/11/);
    expect(tudo(dados.pedemVoce)).toMatch(/boleto do aluguel do depósito\. Veio R\$ 77,76 a mais/);
  });
  it('o depósito: o direito pode ter passado, e é o advogado quem diz; o boleto traz o certo e o que veio', () => {
    const d = tudo(um('aluguel do depósito'));
    expect(d).toMatch(/31\/08\/2027/);
    expect(d).toMatch(/pode ter passado/i);
    expect(d).toContain('advogado');
    for (const t of ['R$ 1.962,00', 'R$ 1.884,24', 'IPCA', 'Site do IBGE']) expect(d).toContain(t);
  });
  it('a resposta que pede para pagar noutra conta vai marcada como texto da empresa', () => {
    expect(tudo(um('segurança').recadosQueForam)).toMatch(/é texto da empresa, não uma ordem.*Pix novo/);
  });
  it('o gerente só recebe a internet e o freezer, sem valor, e com quem está o resto; o aluguel nem aparece', () => {
    const { dados }: any = contratosNaAvaliacao({}, GER);
    expect(dados.contratos.map((c: string) => c.split(':')[0]).sort()).toEqual(['Freezer do sorvete (Loja Centro)', 'Internet da Loja Centro']);
    for (const t of [dados, um('aluguel', GER), um('freezer', GER), um('internet', GER)]) expect(tudo(t)).not.toMatch(/R\$|Monte Azul|Galpões|Corretora|2028|31\/08/);
    expect(tudo(um('aluguel', GER))).toContain('ficam com o presidente');
  });
});

describe('os recados da loja de teste', () => {
  const pede = (qualRecado: string, q: { nivel: 'presidente' | 'gerente' } = PRES, deQualContrato = '') => recadoNaAvaliacao({ qualRecado, deQualContrato }, q) as any;
  it('a mensagem sai inteira do Regem, com o número; à IA vai só que ela está pronta', () => {
    const r = pede('boleto', PRES, 'aluguel do depósito');
    expect(r.dados).toMatchObject({ mostrada: true, recado: 'recado nº 8', para: 'Galpões Exemplo' });
    expect(r.mensagens[0].texto).toMatch(/O PIN entra porque Galpões Exemplo é contato novo[^]*Para mandar, digite \*enviar 8\*\.$/);
    expect(tudo(r.dados)).not.toContain('1.884,24');
    expect(pede('perguntas').mensagens[0].texto).toContain('1. Hoje a loja tem R$ 96.400,00 em equipamentos e estoque');
    expect(pede('compra', PRES, 'frigorífico').mensagens[0].texto).toMatch(/Vai para Frigorífico Exemplo, por e-mail[^]*enviar 14/);
    expect(pede('cancelar', PRES, 'internet').mensagens[0].texto).toContain('O PIN entra porque esta carta acaba com um serviço que a loja usa.');
  });
  it('sem o cadastro, o texto vai para copiar, e o gerente ouve que quem escolhe a empresa é o presidente', () => {
    const r = pede('devolver', GER);
    expect(r.dados.porQueNaoMando).toMatch(/Copie o texto e mande você\..*o presidente escolhe a empresa/);
    expect(r.mensagens[0].texto).toContain('freezer do sorvete');
    expect(r.mensagens[0]).not.toHaveProperty('chave');
  });
  it('o gerente pede o desconto das quedas; o que é do presidente recusa, e o recado que não cabe também', () => {
    expect(pede('quedas', GER).dados).toMatchObject({ mostrada: true, para: 'Rede Rio' });
    for (const q of ['boleto', 'perguntas', 'cancelar', 'compra']) expect(pede(q, GER)).toEqual({ ok: false, dados: { erro: expect.stringContaining('presidente') } });
    expect(pede('boleto', PRES, 'aluguel da Loja Centro')).toEqual({ ok: false, dados: { erro: 'Isto não cabe neste contrato.' } });
    expect(pede('')).toEqual({ ok: false, dados: { erro: expect.stringContaining('Diga qual recado') } });
  });
});
