// POR DENTRO × POR FORA (FR-7), sem banco: a conta com os números do protótipo, a janela, o período, de qual empresa ela é, o que ela diz
// que não sabe — e que ela nunca diz qual lado escolher.
import { somarDias } from '../../common/data';
import { lerXlsx } from '../cliente/ler-xlsx';
import {
  CREDITOS, empresaDaConta, faixaDaJanela, impostoPorFora, CHEIA, DE_RESTAURANTE, montarAConta, naMediaDoMes, partesDaVenda, periodoDaConta, semVenda,
  type LojaDaConta, type NumerosDaEmpresa,
} from './fiscal-conferencia.dentro-fora';
import { planilhaDaConta } from './fiscal-conferencia.planilha';
import { cadastroDoCaso, caso, HOJE } from './fiscal-conferencia.teste-spec';

const ALIQUOTA = {
  vale: true as const, competencia: '2026-12', origem: 'informada' as const, rbt12: '1440000.00', faixa: 4, efetiva: '9.1375', pIBSSN: '0.0155', pCBSSN: '1.4008',
};
/** Um ano inteiro: 12 vezes o valor do mês dá a média exata. */
const UM_ANO = { inicio: '2025-12-22', fim: '2026-12-21', dias: 365 };
const mes = (centavos: number) => centavos * 12;

/** A loja do protótipo, na média de um mês. */
const PROTOTIPO: NumerosDaEmpresa = {
  lojas: { nomes: ['Loja Barra', 'Loja Centro'], todas: true }, periodo: UM_ANO, aliquota: ALIQUOTA,
  venda: mes(12_000_000), gorjeta: mes(230_000), partes: { casa: 9_120_000, alcool: 840_000, revenda: 2_040_000, semOrigem: 0 }, compras: mes(4_320_000),
  aplicativos: { da99: mes(590_000), semComissao: ['ifood'] }, folha: null, empresa: 'Burger da Praça', contador: { nome: 'Rita Contadora', whatsapp: '5521999990000' },
  chamado: 'Rita',
};
const conta = (muda: Partial<NumerosDaEmpresa> = {}, hoje = HOJE) => montarAConta({ ...PROTOTIPO, ...muda }, hoje);
const SEM_APLICATIVO: NumerosDaEmpresa['aplicativos'] = { da99: null, semComissao: [] };

describe('a conta com os números do protótipo', () => {
  it('por dentro: o DAS, e a parte dele que é o IBS e a CBS', () => {
    expect(conta().dentro).toEqual({
      linhas: [
        { rotulo: 'Venda do mês', detalhe: 'sem a gorjeta', centavos: 12_000_000 },
        { rotulo: 'DAS', detalhe: '9,1375% da venda', centavos: 1_096_500 },
        // 15,5% de R$ 10.965,00 = R$ 1.699,575: o meio centavo vai para o par.
        { rotulo: 'Dele, IBS e CBS', detalhe: '15,5% do DAS', centavos: 169_958 },
      ],
      totalCentavos: 1_096_500,
    });
  });

  it('por fora, com crédito em todas as compras', () => {
    expect(conta().fora.todas).toEqual({
      linhas: [
        { rotulo: 'DAS sem o IBS e a CBS', detalhe: null, centavos: 926_542 },
        { rotulo: 'Feito na casa', detalhe: '6,30%, sem a comissão do aplicativo', centavos: 505_541 },
        { rotulo: 'Bebida alcoólica', detalhe: '10,50%', centavos: 79_819 },
        { rotulo: 'Revenda', detalhe: '10,50%', centavos: 193_846 },
        { rotulo: 'Crédito das compras', detalhe: 'todas, com o imposto cheio', centavos: -410_498 },
      ],
      totalCentavos: 1_295_250,
      titulo: 'Por fora custaria R$ 1.987,50 a mais por mês',
      texto: 'É o melhor caso desta conta, com crédito em todas as compras. A escolha é sua, com o contador.',
    });
  });

  it('com menos crédito, o lado de fora sobe, e o texto diz o melhor caso', () => {
    const { metade, nenhuma } = conta().fora;
    const credito = (l: typeof metade) => l.linhas[l.linhas.length - 1];
    expect([credito(metade).detalhe, credito(metade).centavos, metade.totalCentavos]).toEqual(['metade das compras', -205_249, 1_500_499]);
    expect([credito(nenhuma).detalhe, credito(nenhuma).centavos, nenhuma.totalCentavos]).toEqual(['nenhuma compra', 0, 1_705_748]);
    expect([metade.titulo, nenhuma.titulo]).toEqual(['Por fora custaria R$ 4.039,99 a mais por mês', 'Por fora custaria R$ 6.092,48 a mais por mês']);
    for (const l of [metade, nenhuma])
      expect(l.texto).toBe('No melhor caso, com crédito em todas as compras, seriam R$ 1.987,50 a mais. A escolha é sua, com o contador.');
  });

  it('os números, com a origem de cada um e o que acontece com ele por fora', () => {
    expect(conta().numeros.map((n) => [n.chave, n.centavos, n.deOnde, n.porFora])).toEqual([
      ['casa', 9_120_000, 'As vendas do Regem, pela ficha técnica.', 'Alíquota 40% menor: 6,30%.'],
      ['alcool', 840_000, 'As vendas do Regem, pelo NCM.', 'Alíquota cheia: 10,50%.'],
      ['revenda', 2_040_000, 'As vendas do Regem, pelo item de estoque.', 'Alíquota cheia: 10,50%.'],
      ['aplicativos', 590_000, 'A comissão e a entrega que a 99 cobrou. A do iFood o Regem ainda não recebe.', 'Sai da conta, se a nota separar.'],
      ['gorjeta', 230_000, 'A taxa de serviço das vendas do Regem.', 'Fora da conta nos dois lados, até 15% da venda.'],
      ['compras', 4_320_000, 'Os recebimentos do estoque.', 'Viram crédito, se a nota trouxer o imposto.'],
      ['folha', null, 'Ainda sem lançamento de folha no Regem.', 'Não muda a conta: salário não dá crédito.'],
      ['receita', 144_000_000, 'A do PGDAS-D, informada na Configuração.', 'Dá a alíquota do DAS nos dois lados: 9,1375%.'],
    ]);
  });

  it('de quem é, de quando, e a pergunta ao contador', () => {
    const d = conta();
    expect([d.quem, d.periodo]).toEqual(['As duas lojas', 'média de um mês, com as vendas de 22/12/2025 a 21/12/2026']);
    expect(d.mensagem).toBe(
      'Olá, Rita. Segue a conta do IBS e da CBS por dentro e por fora do Simples, com os números da empresa Burger da Praça. A janela é de 01 a ' +
        '31/03/2027 e vale de julho a dezembro de 2027. O que você recomenda?',
    );
    expect(d.contador).toEqual({ nome: 'Rita Contadora', temWhatsapp: true, onde: null, vaiJunto: 'A planilha com os números da loja, as duas contas e as fontes.' });
    expect(d.fontes.map((f) => f.id)).toEqual(['BR-7', 'BR-10', 'BR-42', 'BR-67']);
    const quem = (nomes: string[], todas: boolean) => conta({ lojas: { nomes, todas } }).quem;
    expect([quem(['Loja Centro'], true), quem(['A', 'B', 'C'], true), quem(['Loja Barra', 'Loja Centro'], false)]).toEqual(['Loja Centro', 'As 3 lojas', 'Loja Barra e Loja Centro']);
    const vendas = (inicio: string, fim: string) => conta({ periodo: { inicio, fim, dias: 1 } }).periodo.replace('média de um mês, com as vendas de ', '');
    expect([vendas('2026-09-22', '2026-12-21'), vendas('2026-12-21', '2026-12-21')]).toEqual(['22/09 a 21/12/2026', '21/12/2026']);
    const semNinguem = conta({ contador: null, chamado: null, lojas: { nomes: ['Loja Centro'], todas: false } }, '2027-10-01');
    expect(semNinguem.contador).toMatchObject({ nome: null, temWhatsapp: false, onde: { rota: '/pessoas' } });
    expect(semNinguem.mensagem).toBe(
      'Olá. Segue a conta do IBS e da CBS por dentro e por fora do Simples, com os números da empresa Burger da Praça (Loja Centro). O que você recomenda?',
    );
  });
});

describe('a conta com outros números', () => {
  it('cada total é a soma das linhas, as três partes somam a venda e nada fica negativo, em qualquer combinação', () => {
    let vistas = 0;
    for (const venda of [1, 99, 100_003, 7_654_321])
      for (const partes of [[1, 1, 1], [7, 0, 3], [0, 5, 0], [0, 0, 9], [33, 33, 34]])
        for (const compras of [0, 1, 333_333, 99_999_999])
          for (const da99 of [null, 0, 12_345, 99_999_999])
            for (const dias of [1, 28, 91]) {
              const d = conta({
                venda, compras, periodo: { ...UM_ANO, dias }, aplicativos: { da99, semComissao: [] },
                partes: { casa: partes[0], alcool: partes[1], revenda: partes[2], semOrigem: 0 },
              });
              const [doMes, das] = d.dentro.linhas.map((l) => l.centavos);
              const n = (chave: string) => d.numeros.find((x) => x.chave === chave)!.centavos!;
              expect(n('casa') + n('alcool') + n('revenda')).toBe(doMes);
              expect(d.dentro.totalCentavos).toBe(das);
              for (const c of CREDITOS) {
                const { linhas, totalCentavos } = d.fora[c];
                expect(linhas.reduce((s, l) => s + l.centavos, 0)).toBe(totalCentavos);
                expect(linhas.slice(0, -1).every((l) => l.centavos >= 0) && linhas[4].centavos <= 0 && totalCentavos >= linhas[0].centavos).toBe(true);
              }
              expect(d.fora.todas.totalCentavos <= d.fora.metade.totalCentavos && d.fora.metade.totalCentavos <= d.fora.nenhuma.totalCentavos).toBe(true);
              vistas++;
            }
    expect(vistas).toBe(4 * 5 * 4 * 4 * 3);
  });

  it('o crédito que passa do imposto não abate o DAS: o resto fica para depois', () => {
    const { todas } = conta({ compras: mes(12_000_000) }).fora;
    expect(todas.linhas[4]).toEqual({
      rotulo: 'Crédito das compras', detalhe: 'todas, com o imposto cheio, até o valor do imposto; o resto fica para os meses seguintes', centavos: -779_206,
    });
    expect([todas.totalCentavos, todas.titulo]).toEqual([926_542, 'Por fora custaria R$ 1.699,58 a menos por mês']);
  });

  it('os dois lados iguais', () => {
    const { nenhuma, todas } = conta({ venda: mes(1), compras: 0, aplicativos: SEM_APLICATIVO }).fora;
    expect(nenhuma.titulo).toBe('Os dois lados dariam o mesmo');
    expect(nenhuma.texto).toBe('No melhor caso, com crédito em todas as compras, daria o mesmo. A escolha é sua, com o contador.');
    expect(todas.texto).toContain('É o melhor caso desta conta');
  });

  it('sem a comissão, a linha da casa não fala dela; o aplicativo que não a informou deixa o número em branco', () => {
    const sem = conta({ aplicativos: SEM_APLICATIVO });
    expect(sem.fora.todas.linhas[1]).toMatchObject({ detalhe: '6,30%', centavos: impostoPorFora(9_120_000, DE_RESTAURANTE) });
    expect(sem.numeros.map((n) => n.chave)).not.toContain('aplicativos');
    const linha = (aplicativos: NumerosDaEmpresa['aplicativos']) => {
      const n = conta({ aplicativos }).numeros.find((x) => x.chave === 'aplicativos');
      return [n?.centavos, n?.deOnde];
    };
    expect(linha({ da99: null, semComissao: ['ifood'] })).toEqual([null, 'A do iFood o Regem ainda não recebe.']);
    expect(linha({ da99: null, semComissao: ['ifood', '99food'] })).toEqual([null, 'A do iFood o Regem ainda não recebe. A da 99 ainda não chegou neste período.']);
    expect(linha({ da99: mes(100), semComissao: [] })).toEqual([100, 'A comissão e a entrega que a 99 cobrou.']);
  });

  it('a folha aparece, e não muda a conta', () => {
    const com = conta({ folha: { centavos: 3_100_000, deOnde: 'A folha informada ao Mister em 05/12/2026.' } });
    expect(com.numeros.find((n) => n.chave === 'folha')).toMatchObject({ centavos: 3_100_000, deOnde: 'A folha informada ao Mister em 05/12/2026.' });
    expect([com.dentro, com.fora]).toEqual([conta().dentro, conta().fora]);
  });

  it('o imposto por fora é a parte de dentro do preço', () => {
    // R$ 110,50 com 10,50% por fora: R$ 100,00 e R$ 10,50 de imposto. R$ 106,30 com 6,30%: R$ 6,30.
    expect([impostoPorFora(11_050, CHEIA), impostoPorFora(10_630, DE_RESTAURANTE), impostoPorFora(0, CHEIA)]).toEqual([1_050, 630, 0]);
  });
});

describe('o que a conta diz e o que ela nunca diz', () => {
  const tudo = (d: ReturnType<typeof conta>) => JSON.stringify({ ...d, mensagem: '' });

  it('nunca diz qual lado escolher', () => {
    const variadas = [conta(), conta({ compras: mes(12_000_000) }), conta({ compras: 0 }), conta({}, '2027-03-10'), conta({}, '2028-05-01')];
    for (const d of variadas) expect(tudo(d)).not.toMatch(/compensa|recomend|vale a pena|melhor (lado|escolha|opção)|deve(ria)? escolher|fique|prefira/i);
    for (const d of variadas) for (const c of CREDITOS) expect(d.fora[c].texto).toContain('A escolha é sua, com o contador.');
  });

  it('diz o que não sabe, conforme o que falta', () => {
    const sempre = ['Quanto de cada compra dá crédito.', 'O crédito do aluguel', 'Quanto do ICMS sai da base do IBS e da CBS [confirmar com o contador].', 'O Imposto Seletivo'];
    const comeca = (d: ReturnType<typeof conta>, t: string) => d.naoSabe.some((x) => x.startsWith(t));
    const semNada = conta({ aplicativos: SEM_APLICATIVO });
    expect(sempre.every((t) => comeca(semNada, t))).toBe(true);
    expect(semNada.naoSabe).toHaveLength(sempre.length);
    expect(comeca(conta(), 'A comissão do iFood, que também sai da base.')).toBe(true);
    expect(comeca(conta({ aplicativos: { da99: null, semComissao: ['ifood', '99food'] } }), 'A comissão do iFood e da 99, que')).toBe(true);
    expect(comeca(conta({ compras: 0 }), 'As compras: nenhum recebimento')).toBe(true);
    expect(comeca(conta({ partes: { casa: 100, alcool: 0, revenda: 0, semOrigem: mes(40) } }), 'Se R$ 0,40 por mês são feitos na casa ou revenda')).toBe(true);
    const semProduto = conta({ partes: { casa: 0, alcool: 0, revenda: 0, semOrigem: 0 } });
    expect(comeca(semProduto, 'De que é feita a venda')).toBe(true);
    expect(semProduto.numeros[0].centavos).toBe(12_000_000);
    expect(comeca(conta({ periodo: { ...UM_ANO, dias: 27 } }), 'Um mês inteiro da loja: a média saiu de só 27 dias')).toBe(true);
    expect(comeca(conta({ periodo: { ...UM_ANO, dias: 1 } }), 'Um mês inteiro da loja: a média saiu de só 1 dia de venda.')).toBe(true);
    // A janela de setembro vale em 2028, e a alíquota de 2028 ainda não saiu.
    expect(comeca(conta({}, '2027-03-31'), 'A alíquota de 2028')).toBe(false);
    for (const hoje of ['2027-04-01', '2028-02-01']) expect(comeca(conta({}, hoje), 'A alíquota de 2028. A conta usa a de 2027: 10,50%.')).toBe(true);
  });

  it('a planilha leva os dois lados, os três créditos, os números, o que falta e as fontes', () => {
    const { arquivo, bytes } = planilhaDaConta(conta(), HOJE);
    expect(arquivo).toBe('por-dentro-e-por-fora-2026-12-22.xlsx');
    const lidas = lerXlsx(bytes);
    expect(lidas[0]).toEqual(['Parte', 'Linha', 'Detalhe', 'Por mês (R$)']);
    expect(lidas[1].slice(0, 3)).toEqual(['A conta', 'As duas lojas', 'média de um mês, com as vendas de 22/12/2025 a 21/12/2026']);
    const total = (parte: string) => lidas.find((l) => l[0] === parte && l[1] === 'Total')![3];
    expect([
      total('Por dentro, no DAS'), total('Por fora, com crédito em todas as compras'), total('Por fora, com crédito na metade das compras'),
      total('Por fora, sem crédito das compras'),
    ]).toEqual(['10965', '12952.5', '15004.99', '17057.48']);
    expect(lidas.filter((l) => l[0] === 'Os números')).toHaveLength(8);
    expect(lidas.filter((l) => l[0] === 'O que a conta não sabe')).toHaveLength(conta().naoSabe.length);
    expect(lidas.filter((l) => l[0] === 'As fontes')).toHaveLength(4);
  });
});

describe('a janela e o período', () => {
  it.each([
    ['2026-12-22', 'Próxima janela: 01 a 31/03/2027', 'Vale de julho a dezembro de 2027. Cancelar, só de 01 a 31/05/2027.'],
    ['2027-03-01', 'A janela está aberta: 01 a 31/03/2027', 'Vale de julho a dezembro de 2027.'],
    ['2027-03-31', 'A janela está aberta: 01 a 31/03/2027', 'Vale de julho a dezembro de 2027.'],
    ['2027-04-01', 'Próxima janela: 01 a 30/09/2027', 'Vale de janeiro a junho de 2028. Cancelar, só de 01 a 30/11/2027.'],
    ['2027-09-30', 'A janela está aberta: 01 a 30/09/2027', 'Vale de janeiro a junho de 2028.'],
  ])('em %s: %s', (hoje, titulo, texto) => {
    expect(faixaDaJanela(hoje)).toMatchObject({ titulo, texto: expect.stringContaining(texto) });
    expect(faixaDaJanela(hoje)!.texto).toMatch(/A escolha não acaba sozinha: continua até a loja renunciar\.$/);
  });
  it('depois da última janela marcada, nenhuma é inventada', () => expect(faixaDaJanela('2027-10-01')).toBeNull());

  it('13 semanas inteiras até ontem; quem começou depois, desde a primeira venda', () => {
    expect(periodoDaConta(HOJE)).toEqual({ inicio: '2026-09-22', fim: '2026-12-21', dias: 91 });
    expect(periodoDaConta(HOJE, '2026-12-10')).toEqual({ inicio: '2026-12-10', fim: '2026-12-21', dias: 12 });
    expect(periodoDaConta(HOJE, '2020-01-01').dias).toBe(91);
    expect(periodoDaConta(HOJE, somarDias(HOJE, -1)).dias).toBe(1);
  });

  it('a média de um mês, em inteiros', () => {
    expect([naMediaDoMes(mes(12_345), 365), naMediaDoMes(9_100, 91), naMediaDoMes(0, 91)]).toEqual([12_345, 3_042, 0]);
  });
});

describe('de que é feita a venda', () => {
  const vendido = (chave: string, centavos: number, muda = {}) => ({ cadastro: { ...cadastroDoCaso(caso(chave)), ...muda }, centavos });

  it('cada produto na parte dele; o que saiu do cadastro se divide como o resto', () => {
    expect(
      partesDaVenda([
        vendido('xburger', 100), vendido('suco', 20), vendido('long', 30), vendido('chope', 5), vendido('energ', 7), vendido('brownie', 3), { cadastro: null, centavos: 999 },
      ]),
    ).toEqual({ casa: 120, alcool: 35, revenda: 10, semOrigem: 0 });
  });

  it('o que o cadastro não diz vai como a nota o leva hoje, e a conta sabe quanto é', () => {
    const solto = { fichaId: null, itemId: null };
    expect(partesDaVenda([vendido('xburger', 100, solto), vendido('xburger', 40, { ...solto, cClassTrib: '000001' }), vendido('long', 9, solto)])).toEqual({
      casa: 100, alcool: 9, revenda: 40, semOrigem: 140,
    });
  });
});

describe('de qual empresa é a conta', () => {
  const falta = { vale: false as const, competencia: '2026-12', motivo: null };
  const loja = (id: string, muda: Partial<LojaDaConta> = {}): LojaDaConta => ({
    id, nome: `Loja ${id}`, temConfiguracao: true, raiz: '11222333', aliquota: ALIQUOTA, ...muda,
  });
  const nomes = (r: ReturnType<typeof empresaDaConta>) => ('lojas' in r ? r.lojas.map((l) => l.id) : r.situacao);

  it('a escolha é do CNPJ inteiro: por uma loja vêm as outras dele', () => {
    const lojas = [loja('a'), loja('b'), loja('c', { raiz: '99888777' })];
    expect([nomes(empresaDaConta(lojas, ['a'], HOJE)), nomes(empresaDaConta(lojas, ['c'], HOJE))]).toEqual([['a', 'b'], ['c']]);
    expect(nomes(empresaDaConta(lojas.slice(0, 2), ['a', 'b'], HOJE))).toEqual(['a', 'b']);
  });

  it('todas as lojas, com CNPJs diferentes: pede uma', () => {
    expect(empresaDaConta([loja('a'), loja('c', { raiz: '99888777' })], ['a', 'c'], HOJE)).toMatchObject({ situacao: 'escolher_loja', titulo: 'Escolha uma loja', onde: null });
    // A do regime normal não entra na conta nem obriga a escolher.
    expect(nomes(empresaDaConta([loja('a'), loja('n', { raiz: '99888777', aliquota: null })], ['a', 'n'], HOJE))).toEqual(['a']);
  });

  it('a alíquota que uma loja do CNPJ já tem serve às outras; sem nenhuma, falta a receita', () => {
    const r = empresaDaConta([loja('a', { aliquota: falta }), loja('b')], ['a'], HOJE);
    expect('lojas' in r && r.aliquota.efetiva).toBe('9.1375');
    expect(empresaDaConta([loja('a', { aliquota: falta })], ['a'], HOJE)).toMatchObject({
      situacao: 'falta_receita', titulo: 'Falta a receita dos 12 meses', onde: { texto: 'Financeiro › Configuração', rota: '/fiscal-config' },
      texto: 'A alíquota do Simples sai dela. O número está no PGDAS-D, a declaração que o contador faz até o dia 20.',
      janela: { titulo: 'Próxima janela: 01 a 31/03/2027' },
    });
  });

  it('sem configuração, fora do Simples, depois de 2028 e sem venda', () => {
    expect(empresaDaConta([loja('a', { temConfiguracao: false, raiz: '', aliquota: null })], ['a'], HOJE)).toMatchObject({
      situacao: 'falta_receita', titulo: 'Falta a configuração fiscal', onde: { rota: '/fiscal-config' },
    });
    expect(empresaDaConta([loja('a', { aliquota: null })], ['a'], HOJE)).toMatchObject({ situacao: 'nao_se_aplica', titulo: 'Esta conta é do Simples Nacional', janela: null });
    expect(empresaDaConta([loja('a')], ['a'], '2028-12-31')).toHaveProperty('lojas');
    expect(empresaDaConta([loja('a')], ['a'], '2029-01-01')).toMatchObject({ situacao: 'nao_se_aplica', titulo: 'Esta conta é de 2027 e 2028', janela: null });
    expect(semVenda(HOJE)).toMatchObject({ situacao: 'sem_venda', onde: null });
  });

  it('sem o CNPJ na configuração, cada loja é uma', () => {
    expect(nomes(empresaDaConta([loja('a', { raiz: '' }), loja('b', { raiz: '' })], ['a'], HOJE))).toEqual(['a']);
  });
});
