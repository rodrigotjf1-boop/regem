import { contaDaSaida, SAIDA_DO_INTERMITENTE, type OQuePesa, type QuemSai, type RegrasDaLoja } from './conta-da-saida';
import { afastamentosDeHoje, somarDias } from './contas-dos-prazos';
import type { CampoDeDia, DialogoDaAcao } from './dialogos-da-gaveta';
import type { Topo } from './gaveta-do-prazo';
import { feriasDaPessoa, oQueFalta, oQueFaltaEscrito, parteDaExperiencia, type LojaDosPrazos, type PessoaDosPrazos } from './linhas-dos-prazos';
import { FERIAS, FONTES, type ChaveDaFonte, type Fonte } from './regras-dos-prazos';
import { emReais, primeiroNome } from './textos';

// "ANTES DE DESLIGAR" (DP-7) como a tela a mostra: a conta de uma pessoa num dia, já escrita. Quem decide é o presidente: aqui não há
// lista com valores, comparação nem sugestão. Sem banco e sem relógio; as contas são as de `conta-da-saida.ts`.

/** De hoje em diante: quem já saiu tem a rescisão, na lista. */
const ATE_QUANDO = 365;
export const campoDaSaida = (hoje: string): CampoDeDia => ({ rotulo: 'Dia da demissão, sem justa causa', min: hoje, max: somarDias(hoje, ATE_QUANDO), valor: null });

export interface ContaNaTela {
  resumo: string;
  pesa: Array<Pick<OQuePesa, 'tom' | 'titulo' | 'texto'>>;
  itens: Array<{ nome: string; nota: string; valor: string }>;
  /** "R$ 8.431,20". Nulo: falta o salário. */
  total: string | null;
  /** Por que não há custo, quando falta o salário. */
  semCusto: string | null;
  rodape: string;
  foraDaConta: string[];
}
export interface SaidaCalculada {
  /** Não dá para fazer a conta: o porquê. `completar`: a linha da lista em que se preenche o que falta. */
  semConta: (Topo & { completar: string | null }) | null;
  conta: ContaNaTela | null;
  fontes: Fonte[];
}

/** O que a conta precisa saber dela naquele dia. As férias marcadas para depois da demissão ainda não foram tiradas. */
export function quemSai(p: PessoaDosPrazos, dia: string, hoje: string): QuemSai {
  const f = feriasDaPessoa({ ...p, naEscala: p.naEscala.filter((m) => m.comeca <= dia) }, dia);
  const semAsUltimas = oQueFalta(p, false, hoje).includes('ultimas_ferias');
  return {
    nome: primeiroNome(p.nome), admissao: p.admissao!, salario: p.salario,
    tiradas: f && !semAsUltimas ? f.numero : null, diasJaTirados: f ? FERIAS.dias - f.semData : 0,
    experienciaAte: p.experiencia ? parteDaExperiencia(p.experiencia, dia).fim : null,
    licencaEm: p.licenca?.dia ?? null, protegidaAte: p.protegidaAte, diasAfastada: afastamentosDeHoje(p.afastamentos, hoje)?.dias ?? 0,
  };
}

export function saidaNoDia(p: PessoaDosPrazos, loja: LojaDosPrazos, regras: Omit<RegrasDaLoja, 'feriadosDaCidade'>, dia: string): SaidaCalculada {
  const { hoje } = loja;
  const sem = (tom: Topo['tom'], titulo: string, texto: string, completar: string | null): SaidaCalculada => ({ semConta: { tom, titulo, texto, completar }, conta: null, fontes: [] });
  if (p.contrato === 'intermitente') return sem('info', 'Esta conta é da contabilidade', SAIDA_DO_INTERMITENTE, null);
  const falta = oQueFalta(p, true, hoje);
  if (falta.includes('admissao') || falta.includes('contrato'))
    return sem('ouro', `Falta ${oQueFaltaEscrito(falta)}`, 'Sem isso, não dá para dizer o que pesa nem quanto custa.', `falta_${p.id}`);

  const c = contaDaSaida(dia, hoje, quemSai(p, dia, hoje), { ...regras, feriadosDaCidade: loja.feriadosDaCidade });
  const chaves = [...c.pesa, ...c.itens].map((x) => x.fonte).filter((x): x is ChaveDaFonte => x !== null);
  return {
    semConta: null,
    conta: {
      resumo: c.resumo, rodape: c.rodape, foraDaConta: c.foraDaConta,
      pesa: c.pesa.map(({ tom, titulo, texto }) => ({ tom, titulo, texto })),
      itens: c.itens.map((i) => ({ nome: i.nome, nota: i.nota, valor: emReais(i.valor) })),
      total: c.total === null ? null : emReais(c.total),
      semCusto: c.total === null ? `Falta o salário de ${primeiroNome(p.nome)}. Sem ele, não dá para dizer quanto custa.` : null,
    },
    fontes: [...new Set(chaves)].map((k) => FONTES[k]),
  };
}

/** Só a data. Três anos cobrem qualquer proteção que a lei ou a convenção deem. */
const PROTEGE_ATE = 3 * 365;
export const dialogoDaProtecao = (ate: string | null, hoje: string): DialogoDaAcao => ({
  titulo: 'Anotar uma proteção', confirmar: 'Anotar', pares: [],
  textos: ['Só a data. Não escreva o motivo: o Regem não pergunta e não guarda.', 'Até lá, "Antes de desligar" avisa que a pessoa tem proteção.'],
  dia: { rotulo: 'Tem proteção até', min: hoje, max: somarDias(hoje, PROTEGE_ATE), valor: ate !== null && ate >= hoje ? ate : null },
});
