// O ENVIO, ANTES DE SAIR (PC-5, PC-6 e PC-7): o que cada pessoa recebe, até quando o link vale, o que vai faltando, o que se digita e o que impede. Funções
// puras: o diálogo mostra isto, e na hora de mandar a mesma conta é refeita e comparada com a que a pessoa viu.
import { createHash } from 'node:crypto';
import { conflito, recusa } from '../governo/governo.comum';
import { listaDoQueFalta, partesNaFrase, quantasFaltam, type Faixa, type Fatos } from './pacote.composicao';
import type { Mudanca } from './pacote.correcao';
import type { Composta } from './pacote.fatos';
import { cuidaDe, PARTE, partesDe, semQuemReceba, type Cuida, type ParteId } from './pacote.partes';
import type { SituacaoDoContato } from './pacote.pessoas';
import { valeAte } from './pacote.prazos';
import { diaEscrito, quantos } from './pacote.textos';

export type PessoaDoEnvio = { id: string; nome: string; cuida: Cuida; situacao: SituacaoDoContato; conferidoEm: string | null; versao: number };
/** Por que o mês não pode sair agora, antes de alguém digitar o PIN. */
export type Impede = { code: 'SEM_QUEM_RECEBA' | 'SEM_CHAVE' | 'SEM_EMAIL' | 'SEM_WHATSAPP'; frase: string };

export type Previsto = {
  /** Quantas partes saem: as ligadas que alguém recebe. */
  quantas: number;
  /** Só no primeiro envio da empresa: o que se digita antes do PIN. */
  digite: string | null;
  pessoas: { id: string; nome: string; cuida: Cuida; partes: ParteId[]; frase: string; conferidoEm: string | null }[];
  /** Quem está na lista e ainda não confirmou o contato: não recebe este. */
  esperando: { id: string; nome: string; situacao: SituacaoDoContato }[];
  valeAte: { dia: string; escrito: string };
  /** O que vai faltando, dito antes: mandar assim é escolha de quem manda. */
  falta: { titulo: string; lista: Faixa['lista'] } | null;
  dica: string | null;
  naoLigadas: { parte: ParteId; nome: string; porque: string }[];
  semQuemReceba: { parte: ParteId; nome: string }[];
  impede: Impede | null;
};

export type ParaPrever = {
  hoje: string; validade: number; compostas: readonly Composta[]; fatos: Pick<Partial<Fatos>, 'emitidas' | 'equipe'>; pessoas: readonly PessoaDoEnvio[]; primeiro: boolean;
  /** O que falta neste servidor ou na loja para o recado sair. */
  semCanal: Impede | null;
};

export const conferidas = <P extends Pick<PessoaDoEnvio, 'situacao'>>(pessoas: readonly P[]): P[] => pessoas.filter((p) => p.situacao === 'conferido');
/** As partes que saem no envio: as ligadas, com quem as receba. */
export const asQueVao = (compostas: readonly Pick<Composta, 'id' | 'ligada'>[], pessoas: readonly { cuida: Cuida }[]): ParteId[] =>
  compostas.filter((c) => c.ligada && pessoas.some((p) => cuidaDe(p.cuida, c.id))).map((c) => c.id);

export function envioPrevisto(d: ParaPrever): Previsto {
  const vao = conferidas(d.pessoas);
  const ligadas = d.compostas.filter((c) => c.ligada).map((c) => c.id);
  const quantas = asQueVao(d.compostas, vao).length;
  const [faltam, dia] = [quantasFaltam(d.compostas), valeAte(d.hoje, d.validade)];
  return {
    quantas, digite: d.primeiro ? `enviar ${quantas}` : null,
    pessoas: vao.map((p) => {
      const partes = partesDe(p.cuida, ligadas);
      return { id: p.id, nome: p.nome, cuida: p.cuida, partes, frase: partesNaFrase(partes), conferidoEm: p.conferidoEm };
    }),
    esperando: d.pessoas.filter((p) => p.situacao !== 'conferido').map((p) => ({ id: p.id, nome: p.nome, situacao: p.situacao })),
    valeAte: { dia, escrito: diaEscrito(dia, d.hoje) },
    falta: faltam ? { titulo: `Vai faltando ${quantos(faltam, 'coisa', 'coisas')}`, lista: listaDoQueFalta(d.compostas) } : null,
    dica: avisoDoQueVai(d.fatos, vao) || null,
    naoLigadas: d.compostas.filter((c) => !c.ligada).map((c) => ({ parte: c.id, nome: PARTE[c.id].nome, porque: c.vai[1] })),
    semQuemReceba: vao.length ? semQuemReceba(ligadas, vao).map((p) => ({ parte: p, nome: PARTE[p].nome })) : [],
    impede: !vao.length ? { code: 'SEM_QUEM_RECEBA', frase: semQuemRecebaEmPalavras(d.pessoas.length) } : d.semCanal,
  };
}
export const semQuemRecebaEmPalavras = (naLista: number): string =>
  naLista ? 'Ninguém da lista confirmou o contato ainda. O pacote sai quando alguém do escritório digitar os dois códigos.' : 'Falta escolher quem recebe no escritório.';

/** O que quem manda precisa saber do que está dentro: dado da equipe e venda sem nota. */
function avisoDoQueVai({ emitidas, equipe }: ParaPrever['fatos'], vao: readonly { cuida: Cuida }[]): string {
  const semNota = emitidas?.ligada ? emitidas.fatos.semNota.reduce((s, x) => s + x.vendas, 0) : 0;
  const entrou = equipe?.ligada && equipe.fatos.mudancas.some((m) => m.tipo === 'entrou');
  return [
    ...(vao.some((p) => cuidaDe(p.cuida, 'ponto')) ? [`Vai o CPF da equipe${entrou ? ' e o salário de quem entrou' : ''}.`] : []),
    ...(semNota && vao.some((p) => cuidaDe(p.cuida, 'emitidas')) ? [`${quantos(semNota, 'venda vai', 'vendas vão')} sem nota.`] : []),
  ].join(' ');
}

/** No primeiro envio da empresa: "enviar" e o número de partes que a tela mostra (PC-5). */
export function conferirOEnviar(digitado: string | undefined, quantas: number): void {
  const n = /^\s*enviar\s+(\d{1,4})\s*$/i.exec(digitado ?? '')?.[1];
  if (!n) throw recusa('Para mandar, digite "enviar" e o número de partes.', 'CONFIRMACAO_INVALIDA');
  if (Number(n) !== quantas) throw conflito(`São ${quantos(quantas, 'parte', 'partes')}. Para mandar, digite "enviar ${quantas}".`, 'NUMERO_DIFERENTE', { total: quantas });
}

/**
 * A marca do que a tela mostrou: o que vai em cada parte, o que falta, quem recebe e por quanto tempo. Se uma linha mudou desde então, a marca é outra, e o
 * envio mostra o de agora em vez de mandar o que a pessoa não viu (V141).
 */
export function versaoDoMes(d: { mes: string; validade: number; compostas: readonly Composta[]; pessoas: readonly PessoaDoEnvio[] }): string {
  const partes = d.compostas.map((c) => [c.id, c.ligada, c.vai, c.faltas, c.secoes, c.arquivos, c.linhas]);
  return marca([d.mes, d.validade, conferidas(d.pessoas).map((p) => [p.id, p.versao]), partes]);
}
/** O mesmo para a correção: as linhas que a tela mostrou, com o antes e o depois de cada uma, em qualquer ordem, e quem recebe o quê. */
export const versaoDaCorrecao = (
  L: readonly Pick<Mudanca, 'parte' | 'chave' | 'antes' | 'depois' | 'efeito'>[], para: readonly { pessoa: { id: string; versao: number }; partes: readonly ParteId[] }[],
): string => marca([L.map((m) => JSON.stringify([m.parte, m.chave, m.antes, m.depois, m.efeito])).sort(), para.map((p) => [p.pessoa.id, p.pessoa.versao, p.partes])]);

const marca = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);
