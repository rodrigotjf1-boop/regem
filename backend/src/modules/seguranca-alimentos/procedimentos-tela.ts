import type { RelogioDaLoja } from '../cozinha/cozinha-contas';
import { diaInteiro } from '../cozinha/cozinha-textos';
import { citarNorma, numeroQueValeOuVem } from '../cozinha/regras-da-cozinha';
import { plural, type Faixa } from './equipe-contas';
import type { EquipeDaLoja } from './equipe.leitura';
import { NOME_DA_SITUACAO_DA_PECA, type Peca, type Secao, type SituacaoDaPeca } from './procedimentos';
import type { PecaLida, ProcedimentosDaLoja } from './procedimentos.leitura';

// O MANUAL E OS PROCEDIMENTOS NA TELA (protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Equipe e papéis"): a lista da aba, a gaveta e
// o texto corrido que a equipe lê em Documentos. Sem banco e sem conta: a tela só mostra.

/** O que falta contar, numa linha da lista. */
const FALTA_CONTAR: Record<Peca, string> = {
  manual: 'O que a loja faz, e de onde vem a água?',
  higiene: 'Que produtos ficam nas pias?',
  limpeza: 'Que produtos, quanto, quando e quem?',
  agua: "Quem limpa a caixa-d'água?",
  pragas: 'Que empresa faz?',
  treino: 'Quem organiza?',
  chegada: 'Confira o texto',
  manutencao: 'Quem revisa, e de quanto em quanto tempo?',
  lixo: 'Quem busca, e onde fica até lá?',
  transporte: 'Quem leva, em quê e em quanto tempo?',
};

export interface LinhaDoProcedimento {
  peca: Peca;
  nome: string;
  texto: string;
  situacao: SituacaoDaPeca;
  chip: string;
}
export interface ProcedimentosNaTela {
  manual: LinhaDoProcedimento;
  lista: LinhaDoProcedimento[];
}
const quemLeu = (x: PecaLida, e: Pick<EquipeDaLoja, 'pessoas'>): string => (e.pessoas.length ? `${x.leram.length} de ${e.pessoas.length} leram` : 'Falta dizer quem mexe com a comida');
function linha(x: PecaLida, e: Pick<EquipeDaLoja, 'pessoas'>, relogio: RelogioDaLoja): LinhaDoProcedimento {
  const assinado = x.peca === 'manual' && x.assinatura ? `Assinado em ${diaInteiro(relogio.dia(x.assinatura.em))}` : quemLeu(x, e);
  const texto = x.situacao === 'pergunta' ? FALTA_CONTAR[x.peca] : x.situacao === 'rascunho' ? 'Com os dados da loja, para você conferir' : x.novo ? `${assinado}. A loja mudou: há um texto novo` : assinado;
  return { peca: x.peca, nome: x.nome, texto, situacao: x.situacao, chip: NOME_DA_SITUACAO_DA_PECA[x.situacao] };
}
export const listaDosProcedimentos = (p: ProcedimentosDaLoja, e: Pick<EquipeDaLoja, 'pessoas'>, relogio: RelogioDaLoja): ProcedimentosNaTela => ({
  manual: linha(p.manual, e, relogio), lista: p.lista.map((x) => linha(x, e, relogio)),
});

export interface GavetaDoProcedimento {
  peca: Peca;
  nome: string;
  loja: { id: string; nome: string };
  situacao: SituacaoDaPeca;
  chip: string;
  topo: Faixa;
  /** O que se lê e se assina agora. Nulo: falta resposta. */
  texto: Secao[] | null;
  /** A loja escreveu o texto dela no lugar do pronto. */
  mudado: boolean;
  perguntas: { chave: string; texto: string; ajuda: string | null; resposta: string }[];
  /** A versão que a equipe tem hoje, quando o texto de agora já é outro. */
  valendo: { versao: number; texto: Secao[] } | null;
  assinado: { versao: number; em: string; por: string | null } | null;
  leitura: { texto: string; faltam: string[] } | null;
  regra: { texto: string; fonte: string | null };
  /** O que o diálogo de assinar mostra. */
  assinar: { valeDesde: string; quemLe: string } | null;
  acao: 'responder' | 'assinar' | 'mandar' | null;
  podeGravar: boolean;
  versao: string;
}

function topo(x: PecaLida, faltam: readonly string[]): Faixa {
  if (x.situacao === 'pergunta') return { tom: 'warn', titulo: 'Falta você contar como faz', texto: 'Não escrevo o que a loja não faz.' };
  if (x.situacao === 'rascunho')
    return { tom: 'info', titulo: 'Rascunho pronto', texto: `${x.documentoId ? 'A regra mudou desde a última assinatura. ' : ''}Leia, mude o que não for assim na loja e assine.` };
  if (x.novo) return { tom: 'warn', titulo: 'A loja mudou desde a assinatura', texto: 'Confira o texto novo e assine. Até lá, vale o que está assinado.' };
  return { tom: 'ok', titulo: 'Assinado', texto: faltam.length ? `${faltam.length === 1 ? 'Falta' : 'Faltam'} ${plural(faltam.length, 'pessoa ler', 'pessoas lerem')}.` : 'Todos leram.' };
}

/** `eu`: quem assina já leu, e não recebe para ler. */
export function gavetaDoProcedimento(p: ProcedimentosDaLoja, x: PecaLida, e: EquipeDaLoja, relogio: RelogioDaLoja, podeGravar: boolean, eu: string | null): GavetaDoProcedimento {
  const faltam = x.assinatura ? e.pessoas.filter((g) => !x.leram.includes(g.id)).map((g) => g.nome) : [];
  const recebem = e.pessoas.filter((g) => g.id !== eu).length;
  const norma = numeroQueValeOuVem('procedimentos', e.uf, e.hoje);
  const assina = x.texto !== null && (x.situacao === 'rascunho' || x.novo);
  return {
    peca: x.peca, nome: x.nome, loja: { id: e.loja.id, nome: e.loja.nome }, situacao: x.situacao, chip: NOME_DA_SITUACAO_DA_PECA[x.situacao], topo: topo(x, faltam), texto: x.texto, mudado: x.mudado,
    perguntas: x.perguntas.map((q) => ({ chave: q.chave, texto: q.texto, ajuda: q.ajuda ?? null, resposta: x.respostas[q.chave] ?? '' })),
    valendo: x.assinatura && x.novo ? { versao: x.assinatura.versao, texto: x.assinatura.texto } : null,
    assinado: x.assinatura ? { versao: x.assinatura.versao, em: diaInteiro(relogio.dia(x.assinatura.em)), por: x.assinatura.por } : null,
    leitura: x.assinatura ? { texto: quemLeu(x, e), faltam } : null,
    regra: {
      texto: p.regra === 'sp' ? `São ${p.lista.length} procedimentos, datados e assinados por quem responde pela loja.` : `São ${p.lista.length} procedimentos e o manual, à mão da equipe e do fiscal.`,
      fonte: norma ? citarNorma(norma) : null,
    },
    assinar: assina
      ? {
          valeDesde: diaInteiro(e.hoje),
          quemLe: recebem ? `${plural(recebem, 'pessoa', 'pessoas')}, em Tarefas` : e.pessoas.length ? 'Só você, que está assinando' : 'Ninguém ainda: falta dizer quem mexe com a comida',
        }
      : null,
    acao: x.situacao === 'pergunta' ? 'responder' : assina ? 'assinar' : faltam.length ? 'mandar' : null,
    podeGravar, versao: x.versao,
  };
}

/** O texto como a equipe lê em Documentos: cada parte com o título, e o passo a passo numerado. */
export const textoCorrido = (texto: readonly Secao[]): string =>
  texto.map((s) => [s.titulo.toUpperCase(), ...(s.itens.length > 1 ? s.itens.map((t, i) => `${i + 1}. ${t}`) : s.itens)].join('\n')).join('\n\n');
