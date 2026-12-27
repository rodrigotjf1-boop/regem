import { BACKUP_VELHO_HORAS, CopiaDeSegurancaParaOMister } from '../licenca/saude-do-servidor';
import type { LinhaDaLista } from './cameras.frases';
import { deMesAMes, diaComSemana, mil, plural, quandoCai } from './dados.frases';

// A CÓPIA DE SEGURANÇA E AS NOTAS DO MÊS, uma linha por loja (CD2, CD-14). O detalhe fica na tela de cada uma. A régua da cópia é a de sempre
// (`licenca/saude-do-servidor.ts`): aqui só se escreve o que ela já decidiu, para o dono não ler "em dia" num lugar e "parada" no outro (V74).

const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

export interface CopiaDaLoja {
  lojaId: string;
  loja: string;
  /** Nulo: a loja não tem computador do Regem, trabalha pela internet. */
  situacao: CopiaDeSegurancaParaOMister['situacao'] | null;
  /** A última cópia confirmada, no relógio da loja. */
  em: { dia: string; hora: string } | null;
  haHoras: number | null;
  /** O arquivo foi aberto e conferido depois de feito? */
  conferida: boolean;
}

export function linhaDaCopia(c: CopiaDaLoja, hoje: string): LinhaDaLista {
  const linha = (texto: string, tom: LinhaDaLista['tom'], marca: string): LinhaDaLista => ({ id: c.lojaId, titulo: c.loja, texto, tom, marca });
  if (c.situacao === null) return linha('Trabalha só pela internet, sem computador do Regem na loja', 'neu', 'Não tem');
  const quando = c.em ? `${diaComSemana(c.em.dia, hoje)}, às ${c.em.hora}` : '';
  if (c.situacao === 'sem medição') return linha(c.em ? `O computador está sem dar notícia. A última que conheço é de ${quando}` : 'O computador está sem dar notícia', 'warn', 'Sem notícia');
  if (!c.em) return linha('Nenhuma cópia até agora', 'crit', 'Sem cópia');
  if (c.situacao === 'em dia') {
    const perto = c.em.dia === hoje ? 'hoje' : quandoCai(c.em.dia, hoje) === 'há 1 dia' ? 'ontem' : diaComSemana(c.em.dia, hoje);
    return linha(`${maiuscula(perto)}, às ${c.em.hora}${c.conferida ? '. Conferida' : ''}`, 'ok', 'Boa');
  }
  const parada = c.haHoras !== null && c.haHoras > BACKUP_VELHO_HORAS;
  return linha(`De ${quando}`, 'crit', parada ? `Parada há ${plural(c.haHoras as number, 'hora', 'horas')}` : 'A última não saiu');
}

export interface NotasDaLoja {
  lojaId: string;
  loja: string;
  /** Os dois meses, como "AAAA-MM", com as notas que a loja emitiu de verdade. */
  passado: { mes: string; notas: number };
  atual: { mes: string; notas: number };
  /** Notas dos dois meses sem o arquivo guardado: é ele que vale, não o papel. */
  semArquivo: number;
}
const oMes = (m: string): string => maiuscula(deMesAMes(m, m));

export function linhaDasNotas(n: NotasDaLoja): LinhaDaLista {
  const linha = (texto: string, tom: LinhaDaLista['tom'], marca: string): LinhaDaLista => ({ id: n.lojaId, titulo: n.loja, texto, tom, marca });
  if (!n.passado.notas && !n.atual.notas) return linha(`Nenhuma nota em ${deMesAMes(n.passado.mes, n.passado.mes)} nem em ${deMesAMes(n.atual.mes, n.atual.mes)}`, 'neu', 'Nenhuma');
  const quantas = (q: number): string => (q === 1 ? '1 nota' : `${mil(q)} notas`);
  const texto = `${oMes(n.passado.mes)}: ${quantas(n.passado.notas)}. ${oMes(n.atual.mes)}, até agora: ${quantas(n.atual.notas)}`;
  return n.semArquivo ? linha(texto, 'warn', `${mil(n.semArquivo)} sem o arquivo`) : linha(texto, 'ok', 'Guardadas');
}
