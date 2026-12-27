import { campoDaSaida, dialogoDaProtecao, quemSai, saidaNoDia } from './antes-de-desligar';
import type { RegrasDaLoja } from './conta-da-saida';
import { CENTRO, daqui, EQUIPE, FERIADOS_DA_CIDADE, HOJE, pessoa, RIO } from './equipe-do-prototipo.teste-spec';
import type { PessoaDosPrazos } from './linhas-dos-prazos';

// A tela "Antes de desligar" já escrita: uma pessoa, um dia. Os centavos são os do protótipo, provados em `contas-dos-prazos.spec.ts`; aqui,
// o que a tela mostra deles, e o que ela diz quando falta um dado.

const REGRAS: Omit<RegrasDaLoja, 'feriadosDaCidade'> = { dataBase: RIO.dataBase, homologaDepoisDe: 1, convencao: 'A convenção do Rio' };
const lojaDe = (id: string) => EQUIPE.find((x) => x.p.id === id)!.loja;
const saida = (id: string, dia: string, muda: Partial<PessoaDosPrazos> = {}, regras = REGRAS) => saidaNoDia({ ...pessoa(id), ...muda }, lojaDe(id), regras, dia);

describe('antes de desligar: o que a tela mostra', () => {
  it('o Bruno no dia de hoje: o que pesa, cada parcela em reais e o total do desenho', () => {
    const { semConta, conta, fontes } = saida('bruno', HOJE);
    expect(semConta).toBeNull();
    expect(conta).toMatchObject({
      resumo: 'Aviso de 36 dias. Trabalhado ou pago, o contrato termina em terça, 02/02/2027.', total: 'R$ 15.018,96', semCusto: null,
      foraDaConta: ['O 13º de 2026: some se ainda não foi pago.'],
    });
    expect(conta!.pesa.map((x) => x.titulo)).toEqual(['O aviso termina perto do reajuste', 'A saída é homologada no sindicato']);
    expect(conta!.itens.map((i) => i.valor)).toEqual(['R$ 2.006,67', 'R$ 2.580,00', 'R$ 179,17', 'R$ 2.866,67', 'R$ 2.627,78', 'R$ 2.608,67', 'R$ 2.150,00']);
    // Só o que a tela desenha: nem a chave da conta, nem o número em centavos.
    expect([...new Set(conta!.itens.flatMap((i) => Object.keys(i)))]).toEqual(['nome', 'nota', 'valor']);
    expect([...new Set(conta!.pesa.flatMap((i) => Object.keys(i)))]).toEqual(['tom', 'titulo', 'texto']);
    expect(FERIADOS_DA_CIDADE).toContain('2027-01-20');
    // Cada regra citada uma vez, com o endereço.
    expect(fontes.length).toBeGreaterThan(2);
    expect(new Set(fontes.map((f) => f.nome)).size).toBe(fontes.length);
  });

  it('sem o dia da admissão ou o contrato, diz o que falta e leva à linha que se completa', () => {
    expect(saida('helena', HOJE)).toEqual({
      semConta: {
        tom: 'ouro', titulo: expect.stringMatching(/^Falta /), texto: 'Sem isso, não dá para dizer o que pesa nem quanto custa.', completar: 'falta_helena',
      },
      conta: null, fontes: [],
    });
    expect(saida('joao', HOJE).semConta!.completar).toBe('falta_joao');
    expect(saida('bruno', HOJE, { contrato: null }).semConta!.titulo).toContain('contrato');
  });

  it('sem o salário, o que pesa aparece e o custo não vira zero', () => {
    const { semConta, conta } = saida('bruno', HOJE, { salario: null });
    expect(semConta).toBeNull();
    expect([conta!.itens, conta!.total]).toEqual([[], null]);
    expect(conta!.semCusto).toBe('Falta o salário de Bruno. Sem ele, não dá para dizer quanto custa.');
    expect(conta!.pesa.map((x) => x.titulo)).toEqual(['O aviso termina perto do reajuste', 'A saída é homologada no sindicato']);
  });

  it('a conta de quem é intermitente é da contabilidade, mesmo com tudo preenchido', () => {
    const s = saida('bruno', HOJE, { contrato: 'intermitente', salario: null });
    expect(s).toMatchObject({ semConta: { tom: 'info', titulo: 'Esta conta é da contabilidade', completar: null }, conta: null, fontes: [] });
  });

  it('na experiência não há aviso, e no último dia dela nada é a mais', () => {
    const antes = saida('ana', HOJE).conta!;
    expect([antes.resumo, antes.total]).toEqual(['Na experiência não há aviso prévio.', 'R$ 151,55']);
    expect(saida('ana', '2026-12-31').conta).toMatchObject({ itens: [], total: 'R$ 0,00' });
  });

  it('a licença do pai e a proteção anotada pesam, sem dizer o motivo', () => {
    const conta = saida('otavio', '2027-01-20', { protegidaAte: '2027-05-10' }).conta!;
    expect(conta.pesa.map((x) => x.titulo)).toEqual(expect.arrayContaining(['Não pode ser demitido até domingo, 28/02/2027', 'Tem proteção até segunda, 10/05/2027']));
  });

  it('sem a convenção guardada, o reajuste e a homologação não entram na conta', () => {
    const conta = saida('bruno', HOJE, {}, { dataBase: null, homologaDepoisDe: null, convencao: '' }).conta!;
    expect(conta.pesa).toEqual([]);
    // O salário a mais da data-base sai da soma.
    expect(conta.total).toBe('R$ 12.868,96');
  });
});

describe('antes de desligar: as férias que a conta considera', () => {
  // As férias do Bruno marcadas na Escala, de 27/01 a 25/02.
  const marcadas = [{ id: 'f1', comeca: '2027-01-27', termina: '2027-02-25', combinada: null }];

  it('as que ainda não começaram no dia da demissão são pagas como não tiradas', () => {
    expect(saida('bruno', HOJE, { naEscala: marcadas }).conta).toEqual(saida('bruno', HOJE).conta);
    // Depois que começam, o período delas sai da conta: fica só o que está correndo.
    const itens = (muda: Partial<PessoaDosPrazos>) => saida('bruno', '2027-02-10', muda).conta!.itens.length;
    expect(itens({ naEscala: marcadas })).toBe(itens({}) - 1);
  });

  it('quem não disse quando foram as últimas fica sem as férias na conta, e a tela avisa', () => {
    const semDizer = { ultimasFerias: null, admissao: '2022-03-04' };
    expect(quemSai({ ...pessoa('bruno'), ...semDizer }, HOJE, HOJE).tiradas).toBeNull();
    expect(saida('bruno', '2027-01-05', semDizer).conta!.foraDaConta).toEqual(['As férias: falta o dia das últimas férias de Bruno.']);
    // Quem nunca tirou tem todos os períodos em aberto, e a conta os soma.
    expect(quemSai({ ...pessoa('bruno'), ...semDizer, nuncaTirou: true }, HOJE, HOJE).tiradas).toBe(0);
  });

  it('os dias tirados em parte abatem dos 30', () => {
    const parte = [{ id: 'f1', comeca: '2026-11-04', termina: '2026-11-17', combinada: null }];
    expect(quemSai({ ...pessoa('davi'), naEscala: parte }, HOJE, HOJE)).toMatchObject({ tiradas: 0, diasJaTirados: 14 });
  });
});

describe('antes de desligar: os campos', () => {
  it('o dia vai de hoje a um ano, e a tela abre sem dia nenhum', () => {
    expect(campoDaSaida(HOJE)).toEqual({ rotulo: 'Dia da demissão, sem justa causa', min: HOJE, max: daqui(365), valor: null });
    expect(CENTRO.hoje).toBe(HOJE);
  });

  it('a proteção é só um dia: o que já passou não volta preenchido', () => {
    const d = dialogoDaProtecao(null, HOJE);
    expect(d).toMatchObject({ titulo: 'Anotar uma proteção', confirmar: 'Anotar', pares: [], dia: { rotulo: 'Tem proteção até', min: HOJE, valor: null } });
    expect(d.textos[0]).toBe('Só a data. Não escreva o motivo: o Regem não pergunta e não guarda.');
    expect(dialogoDaProtecao('2027-05-10', HOJE).dia!.valor).toBe('2027-05-10');
    expect(dialogoDaProtecao('2026-12-01', HOJE).dia!.valor).toBeNull();
  });
});
