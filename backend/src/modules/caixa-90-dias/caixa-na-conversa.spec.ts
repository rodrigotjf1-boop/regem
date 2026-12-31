import { randomUUID } from 'node:crypto';
import {
  anotadaComo, type CaixaLido, caixaNaConversa, emprestimoNaConversa, lerAssuntoDoCaixa, lerEmprestimo, limiteNaConversa, oQueAnoto, retiradaDita, type RetiradaParaAnotar, retiradasNaConversa,
} from './caixa-na-conversa';
import { BASE, FIM, HOJE, SALDO, SALDO_EM, TAXAS } from './desenho.teste-spec';
import { quantoSaiDoBolso } from './dinheiro.textos';
import { sociosNaTela } from './socios-e-reserva.textos';
import { contaNaTela } from './tela-do-caixa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CAIXA NA CONVERSA COM O MISTER (CX5): o que a consulta devolve, a conta do empréstimo e a retirada que a pessoa explica, com os números do desenho
// (`mockups/regem-caixa-e-contratos.html`, "No celular": o aperto do Carnaval, "que retirada é esta?" e "pego o empréstimo?").

const comConta: CaixaLido = {
  ligada: true, hoje: HOJE, ate: FIM, saldo: { centavos: SALDO, de: 'extrato', texto: `Extrato de quinta, 28/01` }, faltam: [], avisos: [],
  conta: (() => { const c = contaNaTela(BASE, TAXAS); return { ...c, opcoes: c.opcoes.map((o) => ({ ...o, telefone: null })) }; })(),
  combinadas: [], ajuste: { dias: 90, minimoCentavos: 300_000 },
};
const semSaldo: CaixaLido = { ...comConta, saldo: null, conta: null, faltam: [{ oQue: 'saldo', texto: 'Falta o saldo do banco: importe o extrato ou diga o saldo de hoje.' }] as any };
const semAperto: CaixaLido = (() => { const c = contaNaTela({ ...BASE, saldos: [{ ...BASE.saldos[0], centavos: 9_000_000 }] }, TAXAS); return { ...comConta, conta: { ...c, opcoes: c.opcoes.map((o) => ({ ...o, telefone: null })) } }; })();
const BOLSO = { bolso: quantoSaiDoBolso(Object.entries(TAXAS).map(([tipo, porAno]) => ({ tipo, porAno, de: '2027-01-18', ate: '2027-01-22' }) as any)) };
const tudo = (o: unknown): string => JSON.stringify(o);

describe('o caixa na conversa', () => {
  it('o assunto vem da pergunta; com o valor de um empréstimo, é dele; sem nada, é o caixa', () => {
    expect([{ assuntoDoCaixa: 'limite' }, { assuntoDoCaixa: 'Retiradas' }, { assuntoDoCaixa: '', valorDoEmprestimo: '20000' }, { assuntoDoCaixa: 'outro' }, {}].map(lerAssuntoDoCaixa)).toEqual(['limite', 'retiradas', 'emprestimo', 'caixa', 'caixa']);
  });

  it('o aperto do Carnaval: o dia, quanto falta, por que, e o que resolve com o preço, tudo como na tela', () => {
    const d: any = caixaNaConversa(comConta, true);
    expect(d.comoEsta).toContain('Na terça, 09/02, vão faltar R$ 5.181,00. É a terça de Carnaval.');
    expect(d.saldoDeHoje).toBe('R$ 28.140,00. Extrato de quinta, 28/01');
    expect(d.oQueResolve[0]).toBe('Pagar Carne na quinta. Peça a entrega para quinta, 11/02. Não custa nada. Resolve o aperto inteiro.');
    expect(d.porQue.length).toBeGreaterThan(1);
    expect(d.asSemanas.join()).toMatch(/Faltam R\$ 5\.181,00 na terça, 09\/02/);
    expect(d.recadoAoFornecedor).toContain('recado_do_contrato');
    // Com os contratos desligados, ele não oferece o que não sabe fazer.
    expect(caixaNaConversa(comConta, false)).not.toHaveProperty('recadoAoFornecedor');
  });
  it('sem o saldo, diz o que falta e nunca que está tudo certo', () => {
    const d: any = caixaNaConversa(semSaldo, true);
    expect(d.comoEsta).toBe('Ainda não dá para fazer a conta do caixa. Falta o saldo do banco: importe o extrato ou diga o saldo de hoje.');
    for (const chave of ['oQueResolve', 'saldoDeHoje', 'recadoAoFornecedor', 'cuidado']) expect(d).not.toHaveProperty(chave);
  });

  it('"e se eu usar o limite do banco?": quanto custa, o risco de não bastar e a saída que não custa', () => {
    const d: any = limiteNaConversa(comConta, BOLSO);
    expect(d.oLimite).toMatch(/Custa: R\$ \d+,\d\d \(pela taxa do meio, sem contar tarifa e imposto\)/);
    expect(d.oLimite).toContain('Se o limite não bastar, o pagamento não sai, e a compra não chega.');
    expect(d.juroPorAno).toContain('Cheque especial: 217%');
    expect(d.semPagarJuro).toContain('Pagar Carne na quinta');
    expect((limiteNaConversa(semAperto, BOLSO) as any).oLimite).toBe('Pela conta de hoje, o caixa não precisa do limite.');
  });
});

describe('"pego o empréstimo?"', () => {
  const ditos = { valorDoEmprestimo: 'R$ 20.000,00', vezesDoEmprestimo: '12', juroAoMes: '2,30', seguroDoEmprestimo: '480', tarifaDoEmprestimo: '', impostoDoEmprestimo: '0' };
  it('lê os números da proposta; o que ela não disse fica como falta, e o zero é "não tem"', () => {
    expect(lerEmprestimo(ditos)).toEqual({ proposta: { valorCentavos: 2_000_000, vezes: 12, juroMesMilesimos: 2300, seguroCentavos: 48_000, tarifaCentavos: null, impostoCentavos: 0 } });
    expect([['2.3', 2300], ['2,3% ao mês', 2300], ['0', 0], ['1,855', 1855]].map(([t]) => (lerEmprestimo({ ...ditos, juroAoMes: t }) as any).proposta.juroMesMilesimos)).toEqual([2300, 2300, 0, 1855]);
    expect((lerEmprestimo({ ...ditos, vezesDoEmprestimo: '12 vezes' }) as any).proposta.vezes).toBe(12);
  });
  it('sem o valor, as vezes ou o juro não há conta: pergunta só o que falta', () => {
    expect(lerEmprestimo({})).toEqual({ erro: 'Para fazer a conta, falta quanto emprestam, em quantas vezes e o juro por mês. Está na proposta do banco. Pergunte só isso.' });
    expect(lerEmprestimo({ ...ditos, juroAoMes: '' })).toEqual({ erro: 'Para fazer a conta, falta o juro por mês. Está na proposta do banco. Pergunte só isso.' });
    for (const ruim of [{ valorDoEmprestimo: 'vinte mil' }, { vezesDoEmprestimo: '0' }, { vezesDoEmprestimo: '121' }, { juroAoMes: 'dois' }, { juroAoMes: '101' }, { seguroDoEmprestimo: 'uns 400' }]) expect(lerEmprestimo({ ...ditos, ...ruim })).toEqual({ erro: expect.stringContaining('Não entendi') });
  });
  it('mostra a parcela e o total, com o que falta na proposta e o caixa de hoje do lado, e não decide', () => {
    const { proposta } = lerEmprestimo(ditos) as any;
    const d: any = emprestimoNaConversa(proposta, comConta);
    expect(d.usei).toContain('R$ 20.000,00 em 12 vezes, a 2,30% ao mês');
    expect(d.parcela).toBe('12 parcelas de R$ 1.926,21');
    expect(d.pagaNoTotal).toBe('R$ 23.594,52');
    expect(d.aMaisDoQueEmprestam).toBe('R$ 3.594,52');
    expect(d.falta).toBe('Falta a tarifa: o total é maior do que este.');
    expect(d.oCaixaDeHoje).toContain('Na terça, 09/02, vão faltar R$ 5.181,00');
    expect(d.semPagarJuro).toContain('Pagar Carne na quinta');
    expect(d.quemDecide).toContain('quem decide é a pessoa');
    // Sem aperto, não inventa uma saída; sem o saldo, a conta do empréstimo sai do mesmo jeito.
    expect(emprestimoNaConversa(proposta, semAperto)).not.toHaveProperty('semPagarJuro');
    expect((emprestimoNaConversa(proposta, semSaldo) as any).pagaNoTotal).toBe('R$ 23.594,52');
  });
});

describe('"que retirada é esta?"', () => {
  const [EU, RENATO, R1, R2, R3] = Array.from({ length: 5 }, () => randomUUID());
  const PESSOAS = [{ id: EU, nome: 'Paulo Exemplo' }, { id: RENATO, nome: 'Renato Exemplo' }];
  const r = (id: string, dia: string, centavos: number, mais: any = {}) => ({ id, dia, centavos, quemId: null, quem: null, oQueE: null, versao: 0, ...mais });
  const L = [r(R1, '2027-01-22', 600_000), r(R2, '2027-01-15', 750_000, { quemId: RENATO, quem: 'Renato Exemplo', oQueE: 'lucro', versao: 1 })];
  const tela = (retiradas: any[] = L, pessoas = PESSOAS) => sociosNaTela({ hoje: HOJE, eu: EU, retiradas, pessoas });
  const dita = (en: any, s = tela(), falas: string[] | null = ['é adiantamento, meu']) => retiradaDita(en, s, EU, falas);

  it('a consulta mostra as retiradas, o que cada uma pode ser e como anotar', () => {
    const d: any = retiradasNaConversa(tela());
    expect(d.retiradas).toEqual(['R$ 6.000,00: na sexta, 22/01. Falta dizer de quem é e o que é', 'Renato Exemplo, R$ 7.500,00: na sexta, 15/01. Lucro']);
    expect(d.oQuePodeSer).toHaveLength(4);
    expect(d.comoAnotar).toContain('anotar_retirada');
    expect(retiradasNaConversa(tela([L[1]]))).not.toHaveProperty('comoAnotar');
    expect((retiradasNaConversa(tela([])) as any).retiradas).toBe('Nenhuma retirada de sócio no extrato, deste mês nem do mês passado.');
  });

  it('sem dizer qual, é a única que falta explicar; o "Vou fazer" traz o valor e o dia do extrato', () => {
    const x = dita({ oQueFoiARetirada: 'adiantamento', deQuemERetirada: 'eu' }) as RetiradaParaAnotar;
    expect(x).toEqual({ id: R1, versao: 0, qual: 'R$ 6.000,00, na sexta, 22/01', oQueE: 'adiantamento', quemId: EU, quem: 'Paulo Exemplo', minha: true, antes: null });
    expect(oQueAnoto(x).linhas).toEqual(['A retirada: R$ 6.000,00, na sexta, 22/01', 'De quem: você', 'O que foi: Adiantamento']);
    expect(anotadaComo('adiantamento')).toMatch(/^Anotado como adiantamento\. /);
    // O Regem não guarda um lembrete da volta: não promete (V87).
    expect(anotadaComo('adiantamento')).not.toMatch(/lembro/i);
  });
  it('o tipo é a pessoa que escolhe, e de quem é também', () => {
    expect(dita({ deQuemERetirada: 'eu' })).toEqual({ erro: expect.stringMatching(/^Pergunte o que é a retirada de R\$ 6\.000,00.*Salário de sócio \(paga INSS.*Quem escolhe é a pessoa\.$/) });
    expect(dita({ oQueFoiARetirada: 'lucro' })).toEqual({ erro: 'Pergunte de quem é a retirada: da própria pessoa; Renato Exemplo, ou o nome de outro sócio.' });
    // Com um sócio só, o botão ainda mostra o nome dele.
    expect(dita({ oQueFoiARetirada: 'lucro' }, tela(L, [PESSOAS[0]]))).toMatchObject({ quemId: EU, quem: 'Paulo Exemplo' });
  });
  it('acha pelo dia ou pelo valor; com duas iguais, pergunta; a que não existe não vira outra', () => {
    const tres = tela([...L, r(R3, '2027-01-08', 600_000)]);
    expect(dita({ oQueFoiARetirada: 'lucro', deQuemERetirada: 'Renato', diaDaRetirada: '2027-01-08' }, tres)).toMatchObject({ id: R3, quemId: RENATO, minha: false });
    expect(dita({ oQueFoiARetirada: 'lucro', deQuemERetirada: 'eu', valorDaRetirada: '6.000,00' }, tres)).toEqual({ erro: 'Pergunte qual delas: R$ 6.000,00, na sexta, 22/01; R$ 6.000,00, na sexta, 08/01.' });
    expect(dita({ oQueFoiARetirada: 'lucro', deQuemERetirada: 'eu', valorDaRetirada: '5.000,00' })).toEqual({ erro: expect.stringMatching(/^Não achei esta retirada no extrato\. As que há: /) });
    expect(dita({ oQueFoiARetirada: 'lucro', deQuemERetirada: 'eu', diaDaRetirada: '22/01' })).toEqual({ erro: expect.stringContaining('Não entendi') });
  });
  it('mudar uma já anotada mostra como ela está; sem dizer qual, com todas anotadas, pede o dia', () => {
    const x = dita({ oQueFoiARetirada: 'pro_labore', deQuemERetirada: 'Renato', valorDaRetirada: '7500' }) as RetiradaParaAnotar;
    expect([x.id, x.versao, x.antes]).toEqual([R2, 1, 'Lucro, de Renato Exemplo']);
    expect(oQueAnoto(x).linhas).toContain('Hoje está anotada como: Lucro, de Renato Exemplo');
    expect(dita({ oQueFoiARetirada: 'lucro', deQuemERetirada: 'eu' }, tela([L[1]]))).toEqual({ erro: expect.stringContaining('já estão anotadas') });
    expect(dita({}, tela([]))).toEqual({ erro: 'Não há retirada de sócio no extrato, deste mês nem do mês passado.' });
  });
  it('o sócio que não usa o Regem entra pelo nome que a pessoa disse, e não pelo que a IA completar', () => {
    const en = { oQueFoiARetirada: 'lucro', deQuemERetirada: 'Teodora Sócia' };
    expect(dita(en, tela(), ['foi lucro da Teodora Sócia'])).toMatchObject({ quemId: null, quem: 'Teodora Sócia' });
    expect(dita(en, tela(), ['foi lucro da Teodora'])).toEqual({ erro: 'Pergunte o nome do sócio de quem é a retirada.' });
    expect(dita(en, tela(), null)).toMatchObject({ quem: 'Teodora Sócia' }); // já conferido quando ela pediu
  });
});

it('nenhuma resposta daqui manda pegar, antecipar ou pagar pela pessoa', () => {
  const { proposta } = lerEmprestimo({ valorDoEmprestimo: '20000', vezesDoEmprestimo: '12', juroAoMes: '2,3' }) as any;
  for (const d of [caixaNaConversa(comConta, true), limiteNaConversa(comConta, BOLSO), emprestimoNaConversa(proposta, comConta)]) expect(tudo(d)).not.toMatch(/\b(pegue|contrate|antecipe|eu pago|vou pagar|pode pegar)\b/i);
});
