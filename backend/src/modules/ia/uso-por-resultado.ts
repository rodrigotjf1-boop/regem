import { somarDias } from '../../common/data';
import type { Dolar } from './dolar-do-banco-central';
import { custoEstimadoUsd, type OrigemDaChave, usoDaSoma } from './ia.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O USO DA IA POR RESULTADO (D-AG-79): o que o presidente lê em Mister › IA e uso. O medidor (`ia_uso_dia`) guarda por recurso e modelo; aqui o recurso
// vira o que foi FEITO ("Perguntas respondidas"), quantas vezes e quanto custou, em reais. O nome do recurso, o modelo e o detalhe do consumo ficam no
// console da DMS. A conta em dólar é a mesma de sempre (`custoEstimadoUsd`): muda só como se junta. Sem banco e sem rede.

/**
 * De onde vem o "quantas vezes". `vezes`: cada uso do recurso é uma coisa feita (uma foto, um aviso), e conta o que deu certo. `perguntas` e `resumo`: uma
 * pergunta usa a IA várias vezes, então quem conta é a lista das perguntas e a dos resumos. `nao`: não há número de verdade para mostrar.
 */
type Conta = 'vezes' | 'perguntas' | 'resumo' | 'nao';
type Resultado = { nome: string; recursos: string[]; conta: Conta; onde?: string };

export const OUTROS = 'outros';
export const RESULTADOS: Record<string, Resultado> = {
  perguntas: { nome: 'Perguntas respondidas', recursos: ['mister_perguntas'], conta: 'perguntas' },
  resumo_dia: { nome: 'Resumos do dia', recursos: ['mister_resumo_dia'], conta: 'resumo' },
  resumo_semana: { nome: 'Resumos da semana', recursos: ['mister_resumo_semana'], conta: 'resumo' },
  ideias_semana: { nome: 'Ideias da semana', recursos: ['mister_ideias_semana'], conta: 'resumo' },
  avisos: { nome: 'Avisos escritos', recursos: ['mister_aviso_escrito'], conta: 'vezes' },
  tarefas: { nome: 'Respostas do que ele fez', recursos: ['mister_resposta_escrita'], conta: 'vezes' },
  escolha: { nome: 'Escolha do que vale uma mensagem', recursos: ['mister_decisao'], conta: 'nao' },
  jeito: { nome: 'Aprender o jeito de cada pessoa', recursos: ['mister_perfil'], conta: 'nao' },
  fotos: { nome: 'Fotos lidas', recursos: ['mister_foto'], conta: 'vezes' },
  documentos: { nome: 'Boletos e notas lidos', recursos: ['mister_documento'], conta: 'vezes' },
  ligacao: { nome: 'Notas e listas casadas com o seu cadastro', recursos: ['mister_ligacao'], conta: 'vezes' },
  imagens: { nome: 'Imagens conferidas', recursos: ['mister_imagem_conferida'], conta: 'vezes' },
  escala: { nome: 'Conversas da escala', recursos: ['escala', 'mister_escala'], conta: 'vezes' },
  papeis: { nome: 'Papéis lidos em Vencimentos', recursos: ['vencimento_papel'], conta: 'vezes' },
  guias: { nome: 'Guias de imposto lidas', recursos: ['guia_de_imposto'], conta: 'vezes' },
  atendente: { nome: 'Atendimento dos clientes', recursos: ['atendente'], conta: 'nao', onde: 'Quantas conversas foram está em Relatórios › Atendimento.' },
  fotos_de_clientes: { nome: 'Fotos de clientes lidas', recursos: ['foto_do_cliente'], conta: 'vezes' },
  sugestoes: { nome: 'Sugestões de resposta no Atendimento', recursos: ['copiloto'], conta: 'vezes' },
  banners: { nome: 'Textos de banner', recursos: ['banner-melhorar-pedido'], conta: 'vezes' },
  cotacoes: { nome: 'Respostas de fornecedor lidas', recursos: ['cotacao_resposta'], conta: 'vezes' },
  avaliacoes: { nome: 'Respostas de avaliação escritas', recursos: ['avaliacao_resposta'], conta: 'vezes' },
  treinos: { nome: 'Aulas de treino escritas', recursos: ['treino_aula'], conta: 'vezes' },
  candidatos: { nome: 'Pré-entrevistas de candidatos', recursos: ['pre_entrevista_ia', 'pre_entrevista_resumo'], conta: 'nao' },
  testes: { nome: 'Testes da chave', recursos: ['prova'], conta: 'vezes' },
  [OUTROS]: { nome: 'Outros usos do Mister', recursos: [], conta: 'nao' },
};
/** Pagos pela DMS no console, numa empresa de teste: nunca são da loja. Recurso novo entra num resultado ou aqui (a varredura da prova cobra). */
export const SO_DA_DMS = ['mister_avaliacao', 'mister_mentor', 'mister_sentinela', 'atendente_avaliacao'];

const DO_RECURSO = new Map(Object.entries(RESULTADOS).flatMap(([id, r]) => r.recursos.map((x) => [x, id] as const)));
export const resultadoDoRecurso = (recurso: string): string => DO_RECURSO.get(recurso) ?? OUTROS;

/** Uma linha do medidor, somada por dia (ou por período), recurso, modelo e de quem é a chave. */
export type LinhaDoMedidor = { recurso: string; modelo: string; origem: string; dia?: string; chamadas?: unknown; falhas?: unknown } & Record<string, unknown>;
type PorOrigem = Record<OrigemDaChave, number>;
const zero = (): PorOrigem => ({ lojista: 0, distribuicao: 0 });
const daOrigem = (l: LinhaDoMedidor): OrigemDaChave => (l.origem === 'distribuicao' ? 'distribuicao' : 'lojista');
const custoDa = (l: LinhaDoMedidor): number | null => custoEstimadoUsd(String(l.modelo), usoDaSoma(l));

/** O dólar de cada linha em centavos inteiros que somam o total certo: a sobra do arredondamento vai para quem tinha a maior fração. */
export function emCentavos(usd: number[], porDolar: number): number[] {
  const exatos = usd.map((v) => v * porDolar * 100);
  const total = Math.round(exatos.reduce((s, v) => s + v, 0));
  const centavos = exatos.map((v) => Math.floor(v + 1e-9));
  const sobra = total - centavos.reduce((s, v) => s + v, 0);
  const fila = exatos.map((v, i) => ({ i, resto: v - centavos[i] })).sort((a, b) => b.resto - a.resto || a.i - b.i);
  for (let k = 0; k < sobra && k < fila.length; k++) centavos[fila[k].i]++;
  return centavos;
}

/** O dinheiro como a tela escreve: o que custou menos de um centavo nunca vira zero. */
export type Dinheiro = { valor: number; menosDeUmCentavo: boolean };
const dinheiro = (centavos: number, usd: number): Dinheiro => ({ valor: centavos / 100, menosDeUmCentavo: usd > 0 && centavos === 0 });

export type ItemDoUso = {
  id: string;
  nome: string;
  /** null: não há número de verdade (o `detalhe` diz por quê, quando ajuda). */
  quantas: number | null;
  detalhe: string | null;
  /** null: nada do uso deste resultado tem preço na tabela. */
  valor: Dinheiro | null;
  /** A parte que foi na chave da Regem, e a empresa não paga. */
  porContaDaRegem: Dinheiro | null;
  /** Uma parte do uso ainda não tem preço, e ficou fora do valor. */
  faltaPreco: boolean;
};
export type ContasProntas = { perguntas: number | null; resumos: Record<string, number> };

/** Os resultados do período, do mais caro para o mais barato. A soma é a mesma do medidor por recurso e modelo. */
export function porResultado(linhas: LinhaDoMedidor[], porDolar: number, contas: ContasProntas) {
  const g = new Map<string, { usd: PorOrigem; vezes: number; temPreco: boolean; faltaPreco: boolean; daRegem: boolean }>();
  for (const l of linhas) {
    const id = resultadoDoRecurso(String(l.recurso));
    const x = g.get(id) ?? { usd: zero(), vezes: 0, temPreco: false, faltaPreco: false, daRegem: false };
    const c = custoDa(l);
    x.vezes += Math.max(0, (Number(l.chamadas) || 0) - (Number(l.falhas) || 0));
    if (c === null) x.faltaPreco = true;
    else {
      x.temPreco = true;
      x.usd[daOrigem(l)] += c;
      if (daOrigem(l) === 'distribuicao') x.daRegem = true;
    }
    g.set(id, x);
  }
  const ids = [...g.keys()];
  const conta = emCentavos(ids.map((id) => g.get(id)!.usd.lojista), porDolar);
  const regem = emCentavos(ids.map((id) => g.get(id)!.usd.distribuicao), porDolar);
  const usdDe = (id: string) => g.get(id)!.usd.lojista + g.get(id)!.usd.distribuicao;
  const itens = ids
    .map((id, i): ItemDoUso => {
      const [x, r] = [g.get(id)!, RESULTADOS[id]];
      const quantas = r.conta === 'vezes' ? x.vezes : r.conta === 'perguntas' ? contas.perguntas : r.conta === 'resumo' ? (contas.resumos[id] ?? 0) : null;
      return {
        id,
        nome: r.nome,
        quantas,
        detalhe: r.conta === 'perguntas' && quantas === null ? PERGUNTAS_ANTIGAS : (r.onde ?? null),
        valor: x.temPreco ? dinheiro(conta[i] + regem[i], usdDe(id)) : null,
        porContaDaRegem: x.daRegem ? dinheiro(regem[i], x.usd.distribuicao) : null,
        faltaPreco: x.faltaPreco,
      };
    })
    .sort((a, b) => usdDe(b.id) - usdDe(a.id) || (a.nome < b.nome ? -1 : 1));
  return { itens, total: total(linhas, porDolar) };
}

/** O registro das perguntas sai com 90 dias (`mister-fila.service.ts`). */
export const DIAS_DAS_PERGUNTAS = 90;
const PERGUNTAS_ANTIGAS = `O Regem guarda a lista das perguntas por ${DIAS_DAS_PERGUNTAS} dias. Para ver quantas foram, escolha um período dentro deles.`;

export type TotalDoUso = { valor: Dinheiro; porContaDaRegem: Dinheiro | null; faltaPreco: boolean };
export function total(linhas: LinhaDoMedidor[], porDolar: number): TotalDoUso {
  const usd = zero();
  let [faltaPreco, daRegem] = [false, false];
  for (const l of linhas) {
    const c = custoDa(l);
    if (c === null) faltaPreco = true;
    else {
      usd[daOrigem(l)] += c;
      if (daOrigem(l) === 'distribuicao') daRegem = true;
    }
  }
  const [conta] = emCentavos([usd.lojista], porDolar);
  const [regem] = emCentavos([usd.distribuicao], porDolar);
  return { valor: dinheiro(conta + regem, usd.lojista + usd.distribuicao), porContaDaRegem: daRegem ? dinheiro(regem, usd.distribuicao) : null, faltaPreco };
}

/** Cada dia do período, também os sem uso. Os dias somam o total. */
export function porDia(linhas: LinhaDoMedidor[], de: string, ate: string, porDolar: number): { dia: string; valor: number }[] {
  const dias: string[] = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) dias.push(d);
  const posicao = new Map(dias.map((d, i) => [d, i]));
  const usd: Record<OrigemDaChave, number[]> = { lojista: dias.map(() => 0), distribuicao: dias.map(() => 0) };
  for (const l of linhas) {
    const i = posicao.get(String(l.dia));
    if (i !== undefined) usd[daOrigem(l)][i] += custoDa(l) ?? 0;
  }
  const [conta, regem] = [emCentavos(usd.lojista, porDolar), emCentavos(usd.distribuicao, porDolar)];
  return dias.map((dia, i) => ({ dia, valor: (conta[i] + regem[i]) / 100 }));
}

/** Este mês até hoje e o mesmo período do mês passado: no dia 31, o mês passado de 30 dias (ou 28) vai até o último dele. */
export function mesAteHoje(hoje: string): { mes: { de: string; ate: string }; passado: { de: string; ate: string } } {
  const de = `${hoje.slice(0, 7)}-01`;
  const ultimo = somarDias(de, -1);
  const passado = `${ultimo.slice(0, 7)}-01`;
  const mesmoDia = `${ultimo.slice(0, 7)}-${hoje.slice(8, 10)}`;
  return { mes: { de, ate: hoje }, passado: { de: passado, ate: mesmoDia < ultimo ? mesmoDia : ultimo } };
}

/** Em que moeda a tela mostra: reais pelo último dólar lido; sem nenhum, o próprio dólar. */
export const moedaDoUso = (d: Dolar | null): { moeda: 'BRL' | 'USD'; porDolar: number } => (d ? { moeda: 'BRL', porDolar: d.venda } : { moeda: 'USD', porDolar: 1 });
