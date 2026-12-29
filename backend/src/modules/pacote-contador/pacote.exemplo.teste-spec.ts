// O DEZEMBRO DO PROTÓTIPO (`mockups/regem-pacote-do-contador.html`, "As contas, para conferir de fora"), em fatos: as mesmas lojas, vendas,
// notas, contagem e equipe inventadas. As specs das regras puras provam por ele que a tela dá os números do desenho.
import type { Fatos } from './pacote.composicao';
import { comValor, type ItemDaContagem } from './pacote.contagem';
import type { Contexto, PessoaNoPonto } from './pacote.fatos';
import type { DoCanal, Forma, SemNota } from './pacote.soma';

export const HOJE = '2027-01-04';
export const DEZEMBRO = '2026-12';
export const CENTRO = { id: 'centro', nome: 'Loja Centro' };
export const NORTE = { id: 'norte', nome: 'Loja Norte' };
export const doPresidente: Contexto = { mes: DEZEMBRO, hoje: HOJE, lojas: [CENTRO, NORTE], valores: true };
export const doGerente: Contexto = { mes: DEZEMBRO, hoje: HOJE, lojas: [CENTRO], valores: false };

/** [canal, nome, venda, quantas, venda sem nota, quantas sem nota] */
const VENDA: Record<string, [string, string, number, number, number, number][]> = {
  centro: [['balcao', 'Balcão e salão', 9841230, 2912, 39130, 9], ['cardapio', 'Cardápio digital', 3128090, 611, 0, 0], ['ifood', 'iFood', 5490340, 1018, 0, 0], ['n99', '99', 987050, 204, 0, 0]],
  norte: [['balcao', 'Balcão e salão', 7105520, 2140, 15650, 4], ['cardapio', 'Cardápio digital', 1864470, 377, 0, 0], ['ifood', 'iFood', 4731010, 903, 0, 0], ['n99', '99', 1220460, 251, 0, 0]],
};
export const CANAIS: DoCanal[] = Object.entries(VENDA).flatMap(([lojaId, L]) =>
  L.map(([canal, nome, centavos, quantos, sem, quantasSem]) => ({
    lojaId, canal, nome, venda: { centavos, quantos }, semNota: { centavos: sem, quantos: quantasSem },
    notas: { centavos: centavos - sem, quantos: quantos - quantasSem }, recebido: centavos,
  })));

export const SEM_NOTA: SemNota[] = [
  { chave: 'sefaz', motivo: 'A SEFAZ não respondeu na noite de 19/12', lojaId: 'centro', loja: 'Loja Centro', vendas: 9, centavos: 39130, fazer: 'A nota não saiu, e o prazo de emitir passou. A contabilidade diz como acertar.' },
  { chave: 'ncm', motivo: 'Produto sem o código fiscal', lojaId: 'norte', loja: 'Loja Norte', vendas: 4, centavos: 15650, fazer: 'Preencha o código do produto. Senão, falta nota em janeiro também.' },
];

const formas = (L: [string, string, number][]): Forma[] => L.map(([forma, nome, centavos]) => ({ forma, nome, centavos }));
const DO_CENTRO = formas([['dinheiro', 'Dinheiro', 1418460], ['pix', 'Pix', 4030225], ['credito', 'Cartão de crédito', 4394480], ['debito', 'Cartão de débito', 2315245], ['vale', 'Vale', 810910], ['ifood', 'Pago no iFood', 5490340], ['n99', 'Pago na 99', 987050]]);
const DO_NORTE = formas([['dinheiro', 'Dinheiro', 1000000], ['pix', 'Pix', 2800000], ['credito', 'Cartão de crédito', 3000000], ['debito', 'Cartão de débito', 1600000], ['vale', 'Vale', 569990], ['ifood', 'Pago no iFood', 4731010], ['n99', 'Pago na 99', 1220460]]);

/** `quantos` itens contados que, juntos, valem `total` centavos. */
function contados(loja: string, dia: string, quantos: number, total: number): ItemDaContagem[] {
  const cada = 1000;
  return Array.from({ length: quantos }, (_, i) => comValor({
    itemId: `${loja}-${i}`, nome: `Item ${i + 1}`, unidade: 'un', contado: 1, dia, quantidade: 1, entrou: 0, saiu: 0, deHoje: false,
    custo: (i === 0 ? total - cada * (quantos - 1) : cada) / 100,
  }));
}

/** `quantas` pessoas de uma loja que, juntas, somam as horas, as faltas e os atrasos; a primeira leva tudo. */
function pessoas(loja: typeof CENTRO, nomes: string[], extraMin: number, noiteMin: number, faltas: number, atrasos: number): PessoaNoPonto[] {
  return nomes.map((nome, i) => ({
    id: nome.toLowerCase().replace(/ /g, '-'), nome, loja, noRegem: true, semBatida: false, semHoras: false, incompletos: [], dias: [],
    extraMin: i ? 0 : extraMin, noiteMin: i ? 0 : noiteMin, faltas: i ? 0 : faltas, atrasos: i ? 0 : atrasos,
  }));
}
const EQUIPE_DO_CENTRO = pessoas(CENTRO, ['Helena Castro', 'Igor Martins', 'Ana Souza', 'Carla Dias', 'Bruno Nunes', 'Marina Alves', 'Davi Rocha', 'Lia Prado'], 1120, 3495, 1, 5);
const EQUIPE_DO_NORTE = pessoas(NORTE, ['Paula Ferraz', 'Fábio Lima', 'Caio Melo', 'Rosa Pires', 'Tiago Reis', 'Vera Luz'], 760, 2275, 1, 4);
EQUIPE_DO_CENTRO[0] = {
  ...EQUIPE_DO_CENTRO[0],
  incompletos: [{ dia: '2026-12-14', falta: 'saida', detalhe: 'Entrou às 14:02' }, { dia: '2026-12-21', falta: 'saida', detalhe: 'Entrou às 13:58' }],
  dias: [
    { dia: '2026-12-14', batidas: [['entrada', '14:02']], vale: 'trabalhado', extraMin: 0, noiteMin: 0, atraso: false },
    { dia: '2026-12-21', batidas: [['entrada', '13:58'], ['saida', '22:00']], vale: 'trabalhado', extraMin: 0, noiteMin: 0, atraso: false },
  ],
};
const EM_COLABORADORES = { texto: 'Cadastros › Colaboradores', rota: '/cadastros' };

export const FATOS: Fatos = {
  emitidas: { ligada: true, fatos: { vendas: 8416, semNota: SEM_NOTA, porLoja: [
    { loja: CENTRO, autorizadas: { centavos: 19407580, quantos: 4736 }, canceladas: 22, inutilizadas: 0, esperando: 0, arquivos: 4758, semArquivo: 0 },
    { loja: NORTE, autorizadas: { centavos: 14905810, quantos: 3667 }, canceladas: 16, inutilizadas: 0, esperando: 0, arquivos: 3683, semArquivo: 0 },
  ] } },
  compra: { ligada: true, fatos: { cupons: { centavos: 128640, quantos: 5 }, semFoto: 0, semBusca: false, porLoja: [
    { loja: CENTRO, notas: { centavos: 4500000, quantos: 40 }, soResumo: 0, parada: null, fora: 0 },
    { loja: NORTE, notas: { centavos: 2620488, quantos: 24 }, soResumo: 0, parada: null, fora: 0 },
  ] } },
  vendas: { ligada: true, fatos: { canais: CANAIS, porLoja: [
    { loja: CENTRO, venda: { centavos: 19446710, quantos: 4745 }, formas: DO_CENTRO, cancelamentos: { centavos: 120000, quantos: 25 }, descontos: 400000, taxaDeServico: 600000, abertas: 0 },
    { loja: NORTE, venda: { centavos: 14921460, quantos: 3671 }, formas: DO_NORTE, cancelamentos: { centavos: 73240, quantos: 16 }, descontos: 241890, taxaDeServico: 331820, abertas: 0 },
  ] } },
  bebida: { ligada: true, fatos: { semCodigo: 0, itens: [
    ['Refrigerante em lata', '22021000', 984020], ['Cerveja long neck', '22030000', 691560], ['Chá e energético', '22029900', 231040], ['Refrigerante de 600 ml', '22021000', 162410],
    ...Array.from({ length: 10 }, (_, i): [string, string, number] => [`Bebida ${i + 1}`, '22021000', 7900]),
  ].map(([nome, ncm, centavos]) => ({ produtoId: String(nome), nome: String(nome), ncm: String(ncm), centavos: Number(centavos), quantidade: 1, lojaId: 'centro', loja: 'Loja Centro' })) } },
  estoque: { ligada: true, fatos: { ultimoDia: '2026-12-31', contaAte: '2027-01-05', porLoja: [
    { loja: CENTRO, itens: contados('centro', '2027-01-02', 212, 1820435), semContar: 0 },
    { loja: NORTE, itens: contados('norte', '2027-01-03', 187, 1487010), semContar: 0 },
  ] } },
  areceber: { ligada: true, fatos: { ultimoDia: '2026-12-31', fora: [], itens: [
    ['ifood', 'iFood', 1360240, 'O repasse da última semana'], ['n99', '99', 211830, 'O repasse da última semana'], ['credito', 'Cartão de crédito', 2194470, 'A Loja Norte recebe em 30 dias'],
    ['debito', 'Cartão de débito', 188020, 'As vendas de 31/12'], ['vale', 'Vale', 330610, 'As operadoras pagam em janeiro'],
  ].map(([grupo, nome, centavos, porque]) => ({ grupo: String(grupo), nome: String(nome), centavos: Number(centavos), porque: String(porque), lojaId: 'norte', loja: 'Loja Norte' })) } },
  extrato: { ligada: true, fatos: { conciliacao: null, contas: [
    { id: 'c1', nome: 'Loja Centro', final: '1010', lojaId: 'centro', ate: '2026-12-31', faltam: [], movimentos: 342, foraDaLoja: 4 },
    { id: 'c2', nome: 'Loja Norte', final: '2020', lojaId: 'norte', ate: '2026-12-29', faltam: ['2026-12-30', '2026-12-31'], movimentos: 287, foraDaLoja: 2 },
  ] } },
  ponto: { ligada: true, fatos: { naSecullum: [], semPonto: [], pelaMetade: [], pessoas: [...EQUIPE_DO_CENTRO, ...EQUIPE_DO_NORTE] } },
  gorjeta: { ligada: true, fatos: { taxaDeServico: 931820, fechada: false, pessoas: [], porLoja: [], abertas: [{ loja: CENTRO, falta: 'fechar' }], semLoja: 0, onde: { texto: 'Pessoas › Prazos e sindicato', rota: '/pessoas/prazos' } } },
  equipe: { ligada: true, fatos: { mudancas: [
    { chave: 'paula|entrou', pessoaId: 'paula', nome: 'Paula Ferraz', loja: NORTE, tipo: 'entrou', dia: '2026-12-07', texto: 'Entrou em 07/12/2026', detalhe: 'Atendente, CLT, em experiência', falta: null, onde: null },
    { chave: 'igor|saiu', pessoaId: 'igor', nome: 'Igor Martins', loja: CENTRO, tipo: 'saiu', dia: '2026-12-22', texto: 'Saiu em 22/12/2026', detalhe: 'Cozinheiro. A rescisão foi paga em 30/12/2026', falta: null, onde: null },
    { chave: 'ana|experiencia', pessoaId: 'ana', nome: 'Ana Souza', loja: CENTRO, tipo: 'experiencia', dia: '2026-12-31', texto: 'Experiência renovada', detalhe: 'Vai até 14/02/2027', falta: null, onde: null },
    { chave: 'fabio|afastou', pessoaId: 'fabio', nome: 'Fábio Lima', loja: NORTE, tipo: 'afastou', dia: '2026-12-15', texto: 'Afastado por 4 dias', detalhe: 'De 15/12 a 18/12', falta: null, onde: null },
    { chave: 'carla|afastou', pessoaId: 'carla', nome: 'Carla Dias', loja: CENTRO, tipo: 'afastou', dia: '2026-12-29', texto: 'Afastada desde 29/12', detalhe: null, falta: 'o dia da volta', onde: EM_COLABORADORES },
  ] } },
  jornada: { ligada: true, fatos: { pessoas: [...EQUIPE_DO_CENTRO.filter((p) => p.nome !== 'Igor Martins'), ...EQUIPE_DO_NORTE].map((p) => ({
    id: p.id, nome: p.nome, loja: p.loja, funcao: 'Atendente', horasPorSemana: 40, horario: '14:00 às 22:00', folgas: 'segunda e terça', falta: null,
  })) } },
};

/** Os fatos que a leitura do gerente entrega: só os da loja dele. */
export const FATOS_DO_CENTRO: Fatos = {
  ...FATOS,
  estoque: { ligada: true, fatos: { ultimoDia: '2026-12-31', contaAte: '2027-01-05', porLoja: [{ loja: CENTRO, itens: contados('centro', '2027-01-02', 212, 1820435), semContar: 0 }] } },
  ponto: { ligada: true, fatos: { naSecullum: [], semPonto: [], pelaMetade: [], pessoas: EQUIPE_DO_CENTRO } },
  equipe: { ligada: true, fatos: { mudancas: (FATOS.equipe.ligada ? FATOS.equipe.fatos.mudancas : []).filter((m) => m.loja.id === 'centro') } },
  jornada: { ligada: true, fatos: { pessoas: (FATOS.jornada.ligada ? FATOS.jornada.fatos.pessoas : []).filter((p) => p.loja.id === 'centro') } },
};
