// AS PLANILHAS DO PACOTE (PC-13): uma folha por assunto, com as colunas fechadas aqui. Funções puras, sobre os mesmos fatos da tela: o número da
// planilha é o da tela. O dinheiro vai como número, o dia escrito, e o que não se sabe fica em branco, nunca zero. Todas saem pelo escritor
// comum (V99): o texto que outra pessoa escreveu fica dentro da célula e nunca vira fórmula.
import type { Celula, Dinheiro, Folha } from '../../common/escrever-planilha';
import { dataNoFuso, horaNoFuso } from '../../common/data';
import type { NoCadastro } from './fontes/cadastro';
import type { Inutilizados, NotaNaRelacao, VendaSemNota } from './fontes/notas-emitidas';
import type { DiasDeVenda } from './fontes/vendas';
import type {
  Composta, FatosAReceber, FatosBebida, FatosEquipe, FatosEstoque, FatosGorjeta, FatosJornada, FatosPonto, FatosVendas, Loja, VendasDaLoja,
} from './pacote.fatos';
import { SEM_SABER } from './pacote.fiscal';
import { doQueFalta, O_QUE_NUNCA_VAI, SEM_AS_HORAS } from './pacote.folha';
import type { Valor } from './pacote.soma';
import { comMaiuscula, diaBr, ncmComPontos, nomes } from './pacote.textos';

type Coluna = [titulo: string, largura: number];
type Linha = (Celula | Dinheiro)[];

export const folha = (nome: string, colunas: readonly Coluna[], linhas: readonly Linha[]): Folha =>
  ({ nome, linhas: [colunas.map(([titulo]) => titulo), ...linhas], larguras: colunas.map(([, largura]) => largura) });
/** A folha que só existe quando tem o que mostrar. */
const seHouver = (nome: string, colunas: readonly Coluna[], linhas: readonly Linha[]): Folha[] => (linhas.length ? [folha(nome, colunas, linhas)] : []);

export const reais = (centavos: number | null | undefined): Dinheiro | null => (centavos === null || centavos === undefined ? null : { centavos });
const quando = (em: Date): string => `${diaBr(dataNoFuso(em))} ${horaNoFuso(em)}`;
/** "31:20", como as horas entram na folha de pagamento. */
export const horas = (minutos: number): string => `${Math.floor(minutos / 60)}:${String(minutos % 60).padStart(2, '0')}`;
export const cpfEscrito = (cpf: string | null | undefined): string | null => cpf?.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') ?? null;

const LOJA: Coluna = ['Loja', 22];
const VALOR: Coluna = ['Valor', 14];

/** O que acompanha os números: o que falta na parte e o que ela diz. É a última folha de toda planilha. */
export function paraConferir(c: Pick<Composta, 'faltas' | 'secoes'>): Folha[] {
  return seHouver('Para conferir', [['Assunto', 26], ['O que saber', 110]], [
    ...c.faltas.map((f): Linha => ['Falta', f.texto]),
    ...c.secoes.filter((s) => s.texto && s.titulo !== O_QUE_NUNCA_VAI).map((s): Linha => [s.titulo, s.texto]),
  ]);
}

// ─── Fiscal ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export function relacaoDasNotas(d: { relacao: readonly NotaNaRelacao[]; semNota: readonly VendaSemNota[]; inutilizados: readonly Inutilizados[] }): Folha[] {
  return [
    folha('Notas', [LOJA, ['Série', 8], ['Número', 11], ['Emitida em', 17], ['Canal', 20], VALOR, ['Situação', 30], ['Chave de acesso', 48]],
      d.relacao.map((n) => [n.loja.nome, n.serie, n.numero, quando(n.em), n.canal, reais(n.centavos), n.situacao, n.chave])),
    ...seHouver('Vendas sem nota', [LOJA, ['Quando', 17], ['Canal', 20], VALOR, ['Motivo', 40], ['O que fazer', 70], ['Série', 8], ['Número', 11], ['Código da SEFAZ', 16]],
      d.semNota.map((v) => [v.loja.nome, quando(v.em), v.canal, reais(v.centavos), v.motivo, v.fazer, v.nota?.serie, v.nota?.numero, v.nota?.codigo])),
    ...seHouver('Números inutilizados', [LOJA, ['Série', 8], ['Do número', 11], ['Ao número', 11], ['Aceito em', 17], ['Protocolo', 20]],
      d.inutilizados.map((i) => [i.loja.nome, i.serie, i.de, i.ate, quando(i.em), i.protocolo])),
  ];
}

const quantosEValor = (v: Valor): Linha => [v.quantos, reais(v.centavos)];
/** `comNotas`: a emissão está ligada. Sem ela, a coluna da nota fica em branco: não é zero nota, é não saber. */
export function vendasDoMes(f: FatosVendas, d: DiasDeVenda, nomeDoCanal: (canal: string) => string, comNotas: boolean): Folha[] {
  const daLoja = (id: string): string => f.porLoja.find((l) => l.loja.id === id)?.loja.nome ?? '';
  const total = (k: 'descontos' | 'taxaDeServico'): number => f.porLoja.reduce((s, l) => s + l[k], 0);
  const somado = (v: (l: VendasDaLoja) => Valor): Linha => quantosEValor(f.porLoja.map(v).reduce((s, x) => ({ centavos: s.centavos + x.centavos, quantos: s.quantos + x.quantos })));
  const porDia = (L: DiasDeVenda['descontos']): Linha[] => L.map((x) => [x.loja.nome, diaBr(x.dia), nomeDoCanal(x.canal), ...quantosEValor(x.valor)]);
  const DIA: Coluna = ['Dia', 12];
  const CANAL: Coluna = ['Canal', 20];
  const VENDAS: Coluna = ['Vendas', 10];
  return [
    folha('Por loja', [LOJA, VENDAS, ['Valor da venda', 16], ['Canceladas', 12], ['Valor cancelado', 16], ['Descontos', 14], ['Taxa de serviço', 16]], [
      ...f.porLoja.map((l): Linha => [l.loja.nome, ...quantosEValor(l.venda), ...quantosEValor(l.cancelamentos), reais(l.descontos), reais(l.taxaDeServico)]),
      ...(f.porLoja.length > 1 ? [['Total', ...somado((l) => l.venda), ...somado((l) => l.cancelamentos), reais(total('descontos')), reais(total('taxaDeServico'))] as Linha] : []),
    ]),
    folha('Por canal', [LOJA, CANAL, VENDAS, ['Valor da venda', 16], ['Notas', 10], ['Valor com nota', 16], ['Sem nota', 10], ['Valor sem nota', 16], ['Recebido', 16]],
      f.canais.map((c) => [daLoja(c.lojaId), c.nome, ...quantosEValor(c.venda), ...(comNotas ? [...quantosEValor(c.notas), ...quantosEValor(c.semNota)] : [null, null, null, null]), reais(c.recebido)])),
    folha('Por forma de pagamento', [LOJA, ['Forma', 40], VALOR], f.porLoja.flatMap((l) => l.formas.map((x): Linha => [l.loja.nome, x.nome, reais(x.centavos)]))),
    folha('Por dia', [LOJA, DIA, CANAL, VENDAS, VALOR, ['Taxa de serviço', 16]],
      d.vendas.map((x) => [x.loja.nome, diaBr(x.dia), nomeDoCanal(x.canal), ...quantosEValor(x.valor), reais(x.taxaDeServico)])),
    folha('Por dia e forma', [LOJA, DIA, ['Forma', 40], VALOR], d.formas.map((x) => [x.loja.nome, diaBr(x.dia), x.nome, reais(x.centavos)])),
    ...seHouver('Cancelamentos', [LOJA, DIA, CANAL, VENDAS, VALOR], porDia(d.cancelamentos)),
    ...seHouver('Descontos', [LOJA, DIA, CANAL, VENDAS, VALOR], porDia(d.descontos)),
  ];
}

export const bebidaDeRevenda = (f: FatosBebida): Folha[] => [
  folha('Bebida de revenda', [LOJA, ['Produto', 40], ['NCM', 13], ['Quantidade', 12], VALOR], f.itens.map((b) => [b.loja, b.nome, ncmComPontos(b.ncm), b.quantidade, reais(b.centavos)])),
];

/** Uma folha por loja contada. O item que deu menos que zero na virada fica sem valor: a última folha diz quantos são. */
export const contagemDaVirada = (f: FatosEstoque): Folha[] =>
  f.porLoja.filter((l) => l.itens.length).map((l) =>
    folha(l.loja.nome, [
      ['Item', 40], ['Unidade', 10], ['Contado em', 12], ['Contado', 12], ['Entrou depois', 14], ['Saiu depois', 14], [`Havia em ${diaBr(f.ultimoDia)}`, 20], ['Custo médio', 14], ['Custo de', 12], VALOR,
    ], l.itens.map((i) => [
      i.nome, i.unidade, diaBr(i.dia), i.contado, i.entrou, i.saiu, i.quantidade, Number(i.custo.toFixed(6)), i.deHoje ? 'agora' : diaBr(f.ultimoDia), reais(i.centavos),
    ])));

export const aReceber = (f: FatosAReceber): Folha[] => [
  folha('A receber', [LOJA, ['De quem', 30], VALOR, ['Por quê', 60]], f.itens.map((i) => [i.loja, i.nome, reais(i.centavos), i.porque])),
  ...seHouver('Fora da conta', [LOJA, ['De quem', 30], VALOR, ['Por quê', 60], ['O que falta', 40]],
    f.fora.map((x) => [x.loja.nome, x.nome, reais(x.centavos), SEM_SABER[x.motivo], x.falta.length ? comMaiuscula(nomes(x.falta, x.falta.length)) : null])),
];

// ─── Folha ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

type Cadastro = ReadonlyMap<string, NoCadastro>;
const PESSOA: readonly Coluna[] = [['Pessoa', 30], ['CPF', 16], ['Matrícula', 11], LOJA];
const daPessoa = (id: string, nome: string, loja: Loja, cadastro: Cadastro): Linha => [nome, cpfEscrito(cadastro.get(id)?.cpf), cadastro.get(id)?.matricula, loja.nome];

export const horasEFaltas = (f: FatosPonto, cadastro: Cadastro): Folha[] => [
  folha('Horas e faltas', [...PESSOA, ['Horas extras', 14], ['Horas da noite', 14], ['Faltas', 9], ['Atrasos', 9], ['O que falta', 60]], f.pessoas.map((p) => [
    ...daPessoa(p.id, p.nome, p.loja, cadastro),
    ...(p.semHoras || p.semBatida ? [null, null] : [horas(p.extraMin), horas(p.noiteMin)]), ...(p.semBatida ? [null, null] : [p.faltas, p.atrasos]),
    [p.semHoras ? 'As horas ainda não chegaram da Secullum' : '', p.semBatida || p.incompletos.length ? comMaiuscula(doQueFalta(p)) : ''].filter(Boolean).join('. '),
  ])),
];

/** O salário só de quem entrou no mês pela admissão do Regem: o das outras pessoas a contabilidade já tem. */
export const mudancasDaEquipe = (f: FatosEquipe, cadastro: Cadastro): Folha[] => [
  folha('Mudanças da equipe', [...PESSOA, ['O que mudou', 32], ['Dia', 12], ['Detalhe', 60], ['O que falta', 26], ['Salário do mês', 15], ['Hora de dia', 13], ['Hora da noite', 13]], f.mudancas.map((m) => {
    const c = m.tipo === 'entrou' ? cadastro.get(m.pessoaId) : undefined;
    return [...daPessoa(m.pessoaId, m.nome, m.loja, cadastro), m.texto, diaBr(m.dia), m.detalhe, m.falta && comMaiuscula(m.falta), reais(c?.salarioDoMes), reais(c?.horaDeDia), reais(c?.horaDaNoite)];
  })),
];

export const jornadaNova = (f: FatosJornada, cadastro: Cadastro): Folha[] => [
  folha('Jornada nova', [...PESSOA, ['Função', 22], ['Horas por semana', 17], ['Horário', 34], ['Folgas', 24], ['O que falta', 30]], f.pessoas.map((p) => [
    ...daPessoa(p.id, p.nome, p.loja, cadastro), p.funcao, p.horasPorSemana, p.horario, p.folgas && comMaiuscula(p.folgas), p.falta && SEM_AS_HORAS[p.falta].linha,
  ])),
];

export const gorjetaPorPessoa = (f: FatosGorjeta, cadastro: Cadastro): Folha[] => [
  folha('Gorjeta', [...PESSOA, VALOR], f.pessoas.map((p) => [...daPessoa(p.id, p.nome, p.loja, cadastro), reais(p.centavos)])),
  ...seHouver('Como foi dividida', [LOJA, ['A regra', 48], ['Taxa de serviço', 16], ['Fica na loja', 14], ['Para a equipe', 14], ['Pessoas', 10], ['Fechada em', 12], ['Por', 30]],
    f.porLoja.map((l) => [l.loja.nome, l.regra, reais(l.total), reais(l.fica), reais(l.dividido), l.pessoas, diaBr(l.dia), l.por])),
];
