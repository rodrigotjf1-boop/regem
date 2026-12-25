import { oQueVale, soDoAditivo, type PapelDoConjunto } from './aditivo';
import type { Pergunta } from './ficha';
import { CAMPO_DA_LINHA, marcaDe, paraConferir, type ParaConferir } from './para-conferir';

// LEITOR DE DOCUMENTOS (LD2) — "JÁ CONFERI". A gaveta mostra tudo o que põe o papel em "Para conferir": as linhas da regra fixa,
// cada pergunta sem resposta e a data que falta. A pessoa marca uma por uma (com quem e quando), e sem nenhuma aberta o papel
// volta à situação da data dele. A marca vale para o MOTIVO (`ParaConferir.marca`): uma leitura nova ou um aditivo só trazem a
// linha de volta com um motivo diferente.
//
// A lista não refaz esta conta: ela lê `vencimento_ficha.pede_por`, que é o que sobra das linhas de cada papel depois das marcas
// (`oQuePede`). Por isso toda chave de `pede_por` tem uma linha na gaveta — senão o papel ficaria preso em "Para conferir" sem
// nada para marcar. Cada papel guarda as marcas que valem para ele, também as feitas no contrato ou no aditivo: apagado um, o
// outro continua como estava. Puro.

/** Uma marca, como fica na ficha do papel. */
export interface Conferida {
  chave: string;
  marca: string;
  por: string | null;
  porNome: string;
  em: string;
}

/** Uma linha da gaveta. */
export interface LinhaDaGaveta extends ParaConferir {
  /** O campo que se preenche para resolver, quando é um. */
  campo: string | null;
  /** O que ela segura em `pede_por`. Vazio: a linha só informa. */
  pede: string[];
  /** Vale só para o papel em que está: o que não deu para ler num aditivo não é o que não deu para ler no contrato. */
  soDestePapel: boolean;
}

/** O papel do conjunto, com o que já se conferiu nele. */
export type PapelConferido = PapelDoConjunto & { temFicha: boolean; suspeito: boolean; conferidas: readonly Conferida[] };

const DO_PROPRIO_PAPEL = new Set(['ordem', 'paginas', 'suspeito', 'mais_de_uma', 'data']);
const PERGUNTA = 'pergunta_';
export const ehPergunta = (chave: string): boolean => chave.startsWith(PERGUNTA);
const campoDaPergunta = (chave: string): string => chave.slice(PERGUNTA.length);

const marcaDaPergunta = (p: Pergunta): string => marcaDe(`${PERGUNTA}${p.chave}`, [p.motivo, p.leituras.map((l) => l.partes)]);
/** "Uma leitura disse 15 dias; a outra, 10 dias." */
const oQueCadaLeituraDisse = (p: Pergunta): string => {
  const [a, b] = p.leituras.map((l) => l.texto).filter(Boolean);
  return a && b && a !== b ? ` Uma leitura disse ${a}; a outra, ${b}.` : '';
};

const FALTA_A_DATA: LinhaDaGaveta = {
  chave: 'data',
  titulo: 'Falta a data deste papel',
  texto: 'Sem ela, o Regem não avisa antes de vencer.',
  advogado: false,
  marca: marcaDe('data', null),
  campo: null,
  pede: ['data'],
  soDestePapel: true,
};
export const LINHA_DO_SUSPEITO: ParaConferir = {
  chave: 'suspeito',
  titulo: 'Não pague por este papel ainda',
  texto: 'Foi guardado como suspeito, sem data e sem conta. Confirme no órgão, pelo telefone do site oficial.',
  advogado: false,
  marca: marcaDe('suspeito', null),
};

/** Só o que o advogado olha, o que falta no comprovante e o suspeito põem o papel em "Para conferir"; o resto informa. */
const oQueSegura = (l: ParaConferir): string[] => (l.chave === 'suspeito' ? ['suspeito'] : l.advogado || l.chave === 'comprovante' ? [CAMPO_DA_LINHA[l.chave] ?? l.chave] : []);

/** As linhas de um papel: as da regra fixa, as perguntas sem resposta e a data que falta. */
export function linhasDaGaveta(conferir: readonly ParaConferir[], perguntas: readonly Pergunta[], semData: boolean): LinhaDaGaveta[] {
  return [
    ...conferir.map((l) => ({ ...l, campo: CAMPO_DA_LINHA[l.chave] ?? null, pede: oQueSegura(l), soDestePapel: DO_PROPRIO_PAPEL.has(l.chave) })),
    ...perguntas.map((p) => ({
      chave: `${PERGUNTA}${p.chave}`,
      titulo: p.rotulo,
      texto: `${p.texto}${oQueCadaLeituraDisse(p)}`,
      advogado: false,
      marca: marcaDaPergunta(p),
      campo: p.chave,
      pede: [p.chave],
      soDestePapel: true,
    })),
    ...(semData ? [FALTA_A_DATA] : []),
  ];
}

const igual = (l: Pick<ParaConferir, 'chave' | 'marca'>) => (c: Conferida): boolean => c.chave === l.chave && c.marca === l.marca;

/** Quem conferiu esta linha do papel `dono`. A do campo vale no conjunto todo: o aditivo que repete a cláusula não a traz de volta. */
const quemConferiuEm = (l: LinhaDaGaveta, dono: Pick<PapelConferido, 'conferidas'>, conjunto: readonly Pick<PapelConferido, 'conferidas'>[]): Conferida | null =>
  (l.soDestePapel ? dono.conferidas : [...dono.conferidas, ...conjunto.flatMap((p) => p.conferidas)]).find(igual(l)) ?? null;

/** Quem conferiu esta linha da gaveta do papel `i`. No contrato, a pergunta que se vê é a do papel mais novo que a tem. */
export function quemConferiu(l: LinhaDaGaveta, conjunto: readonly PapelConferido[], i: number): Conferida | null {
  const campo = !i && ehPergunta(l.chave) ? campoDaPergunta(l.chave) : null;
  const daPergunta = campo ? [...conjunto].reverse().find((p) => p.perguntas.some((x) => x.chave === campo)) : undefined;
  return quemConferiuEm(l, daPergunta ?? conjunto[i], conjunto);
}

/** As chaves de `pede_por` que as linhas ainda abertas seguram. */
export const oQuePede = (linhas: readonly LinhaDaGaveta[], conferida: (l: LinhaDaGaveta) => boolean): string[] => [...new Set(linhas.filter((l) => !conferida(l)).flatMap((l) => l.pede))];

/** As linhas do papel `i` só com o que está escrito nele (e, no aditivo, no contrato até ele): as que decidem o `pede_por` dele. */
function linhasDoPapel(tipo: string, conjunto: readonly PapelConferido[], i: number, hoje: string): LinhaDaGaveta[] {
  const este = conjunto[i];
  if (este.suspeito) return linhasDaGaveta([LINHA_DO_SUSPEITO], [], false);
  const vale = i ? oQueVale(tipo, conjunto.slice(0, i + 1)) : null;
  const conferir = paraConferir({ tipo, campos: vale?.campos ?? este.campos, perguntas: este.perguntas.map((p) => p.chave), datas: vale?.datas ?? este.datas, hoje });
  return linhasDaGaveta(
    i
      ? soDoAditivo(
          conferir,
          este.campos.map((c) => c.chave),
        )
      : conferir,
    este.perguntas,
    // O aditivo sem data não pede uma: valem as do contrato.
    !i && !este.venceEm,
  );
}

/** A lista com esta marca. Uma por linha: a de um motivo antigo sai. */
const comAMarca = (lista: readonly Conferida[], c: Conferida): Conferida[] => [...lista.filter((x) => x.chave !== c.chave), c];

/** O que se grava em cada papel do conjunto: o `pede_por` com as marcas de agora, e as marcas que valem para ele. O papel sem ficha não tem nada disso. */
export function oQueCadaUmPede(tipo: string, conjunto: readonly PapelConferido[], hoje: string): Map<string, { pedePor: string[]; conferidas: Conferida[] }> {
  return new Map(
    conjunto.flatMap((p, i) => {
      if (!p.temFicha) return [];
      const quem = new Map(linhasDoPapel(tipo, conjunto, i, hoje).map((l) => [l, quemConferiuEm(l, p, conjunto)]));
      const conferidas = [...quem.values()].reduce<Conferida[]>((lista, c) => (c && !lista.some(igual(c)) ? comAMarca(lista, c) : lista), [...p.conferidas]);
      return [[p.id, { pedePor: oQuePede([...quem.keys()], (l) => !!quem.get(l)), conferidas }] as const];
    }),
  );
}

/**
 * Onde a marca se grava: no papel de onde sai o motivo, para ir embora com a ficha dele. A pergunta se marca em cada papel que a
 * tem: a do contrato fica escondida atrás da do aditivo, e sozinha seguraria o papel em "Para conferir".
 */
function ondeMarcar(l: LinhaDaGaveta, tipo: string, conjunto: readonly PapelConferido[], i: number): Array<{ papelId: string; chave: string; marca: string }> {
  if (ehPergunta(l.chave)) {
    const campo = campoDaPergunta(l.chave);
    return conjunto.flatMap((p) => p.perguntas.filter((x) => x.chave === campo).map((x) => ({ papelId: p.id, chave: l.chave, marca: marcaDaPergunta(x) })));
  }
  const doAditivo = !i && l.campo && !l.soDestePapel ? oQueVale(tipo, conjunto).de.get(l.campo)?.id : undefined;
  return [{ papelId: doAditivo ?? conjunto[i].id, chave: l.chave, marca: l.marca }];
}

/** O conjunto com a linha `l` da gaveta do papel `i` marcada por `quem`; sem `quem`, desmarcada em todos os papéis dele. */
export function comALinhaMarcada<T extends PapelConferido>(l: LinhaDaGaveta, tipo: string, conjunto: readonly T[], i: number, quem: Pick<Conferida, 'por' | 'porNome' | 'em'> | null): T[] {
  if (!quem) return conjunto.map((p) => ({ ...p, conferidas: p.conferidas.filter((c) => c.chave !== l.chave) }));
  const onde = ondeMarcar(l, tipo, conjunto, i);
  return conjunto.map((p) => ({ ...p, conferidas: onde.filter((o) => o.papelId === p.id).reduce((lista, { chave, marca }) => comAMarca(lista, { chave, marca, ...quem }), [...p.conferidas]) }));
}

/** Como a trilha chama cada linha: um nome fixo, sem o valor que o título traz. */
const NOME_DA_LINHA: Readonly<Record<string, string>> = {
  ordem: 'a frase que manda fazer alguma coisa',
  paginas: 'as páginas que não foram lidas',
  prazo_sem_uteis: 'se os dias são úteis',
  desconto: 'o desconto da multa',
  garantias: 'as garantias do contrato',
  renovacao: 'a cláusula da renovação',
  tres_anos: 'os 3 anos de contrato',
  prazo: 'o prazo e as datas',
  cinco_anos: 'os 5 anos da renovação',
  valor: 'o valor da conta de todo mês',
  cotacao: 'o dia da cotação',
  estoque: 'o valor que o seguro cobre',
  mudou: 'o que mudou na loja',
  consumo: 'o consumo por dia',
  comprovante: 'o que falta no comprovante',
  mais_de_uma: 'a convenção da loja',
  suspeito: 'o papel suspeito',
  data: 'a data que falta',
};
export const nomeDaLinha = (l: Pick<LinhaDaGaveta, 'chave' | 'titulo'>): string => (ehPergunta(l.chave) ? `"${l.titulo}"` : (NOME_DA_LINHA[l.chave] ?? 'uma linha'));
