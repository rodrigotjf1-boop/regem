import { somarDias } from '../../common/data';
import { diasEntre } from '../../common/regras-escala';
import { minuscula } from '../cozinha/cozinha-contas';
import { semanaDe } from '../treino-equipe/contas-do-treino';
import type { ConfigDoSalao } from './base-do-salao.service';
import { quantas, type Cobranca } from './contas-do-salao';
import type { HoraDescoberta } from './curso.leitura';
import type { NoiteContada } from './noite.leitura';
import { diaCerto, diaDito, paraOResumo } from './recados.textos';
import type { SomNaTela } from './som.service';

// O QUE O SALÃO E OS TREINOS TÊM A AVISAR (fase ST5): as regras puras, uma por assunto. Quem lê é o `SalaoParaAvisarService`; quem escolhe a hora e manda é o Mister.
//
//  • `salao_show`: a noite de show, na véspera (ou dois dias antes) e de novo 2 horas antes de abrir, com o que ainda falta.
//  • `salao_cobrancas`: o que há para conferir nas contas, todo dia ou toda segunda, como a loja escolheu. Sem valor nenhum.
//  • `salao_som`: o vizinho que reclamou ontem. Só ao presidente.
//  • `salao_curso`: o curso que a lei pede e que vai vencer, venceu, ou a hora da escala sem ninguém com ele. Só onde a regra foi conferida.
//  • `aula_esperando`: a aula pronta que ninguém leu ainda.
//
// Cada marco fala uma vez. Nada aqui diz de quem foi um erro.

export const TIPOS_DE_AVISO_DO_SALAO = ['salao_show', 'salao_cobrancas', 'salao_som', 'salao_curso', 'aula_esperando'] as const;
export type TipoDeAvisoDoSalao = (typeof TIPOS_DE_AVISO_DO_SALAO)[number];

export interface AvisoDoSalao {
  tipo: TipoDeAvisoDoSalao;
  lojaId: string;
  /** O que não se repete: o assunto e o momento dele. */
  marco: string;
  titulo: string;
  detalhe: string;
  /** Falso: o que já está aberto continua, e um novo não abre agora. */
  podeAbrir: boolean;
  /** As 2 horas antes de abrir não esperam o horário de avisar. */
  aQualquerHora: boolean;
  /** Até quando adianta responder. */
  prazo: string | null;
  semResposta: string;
}
interface DaLoja {
  id: string;
  nome: string;
  hoje: string;
  noite: string;
}
const aviso = (tipo: TipoDeAvisoDoSalao, loja: DaLoja, marco: string, titulo: string, detalhe: string, semResposta: string, o: Partial<AvisoDoSalao> = {}): AvisoDoSalao => ({
  tipo, lojaId: loja.id, marco, titulo, detalhe, semResposta, podeAbrir: true, aQualquerHora: false, prazo: null, ...o,
});
const HORA_MS = 3_600_000;
/** Quanto antes de abrir a noite é lembrada de novo. */
const ANTES_DE_ABRIR = 2 * HORA_MS;
const NUMERO = ['', 'uma', 'duas', 'três', 'quatro', 'cinco'];
const coisas = (n: number): string => (n === 1 ? 'falta uma coisa' : `faltam ${NUMERO[n] ?? n} coisas`);
const emLista = (l: readonly string[]): string => l.map((x, i) => `${i + 1}. ${x}`).join('\n');

// ─── O show ──────────────────────────────────────────────────────────────────

/** `instante`: a hora do relógio da loja num dia, em milissegundos. */
export function avisosDoShow(loja: DaLoja & { instante(dia: string, hora: string): number }, quando: ConfigDoSalao['listaDaNoite'], noites: readonly Pick<NoiteContada, 'noite' | 'faltam'>[], agora: number): AvisoDoSalao[] {
  return noites.flatMap(({ noite, faltam }) => {
    const abre = loja.instante(noite.dia, noite.abre);
    // A música que passa da meia-noite acaba no dia seguinte.
    const acaba = loja.instante(noite.tocaAte <= noite.abre ? somarDias(noite.dia, 1) : noite.dia, noite.tocaAte);
    if (agora >= acaba || loja.hoje < somarDias(noite.dia, quando === 'dois_dias' ? -2 : -1)) return [];
    const perto = agora >= abre - ANTES_DE_ABRIR;
    const dia = diaDito(noite.dia, loja.noite);
    const detalhe = [
      `O show é ${dia}, às ${noite.tocaDe}. A casa abre às ${noite.abre}.`,
      faltam.length ? `${maiuscula(coisas(faltam.length))}:\n${emLista(faltam.map((f) => `${f.nome}: ${minuscula(f.porque)}.`))}` : 'Está tudo pronto: nada falta.',
      ...(faltam.some((f) => f.tipo === 'porta') ? ['Para anotar quem conta na porta, me diga o nome.'] : []),
      'Para mandar a lista da noite a um colega, me diga para quem.',
    ].join('\n');
    return [
      aviso('salao_show', loja, `noite:${noite.id}:${perto ? 'antes' : 'vespera'}`, `Show ${dia} na ${loja.nome}: ${faltam.length ? coisas(faltam.length) : 'está tudo pronto'}`, detalhe, 'a noite acontece com o que estiver pronto', {
        aQualquerHora: perto, prazo: noite.dia,
      }),
    ];
  });
}
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

// ─── As cobranças ────────────────────────────────────────────────────────────

const CASOS_DITOS = 5;
export function avisosDasCobrancas(loja: DaLoja, quando: ConfigDoSalao['avisarCobrancas'], cobrancas: readonly Cobranca[]): AvisoDoSalao[] {
  const abertas = paraOResumo(cobrancas);
  if (quando === 'tela' || !abertas.length) return [];
  const segunda = semanaDe(loja.hoje);
  const linhas = abertas.slice(0, CASOS_DITOS).map((c) => `${c.nome}: ${minuscula(quantas(c))}. ${c.faz}`);
  const mais = abertas.length - linhas.length;
  return [
    aviso(
      'salao_cobrancas', loja, `cobrancas:${quando}:${loja.id}:${quando === 'dia' ? loja.hoje : segunda}`,
      `${abertas.length === 1 ? 'Uma cobrança' : `${abertas.length} cobranças`} para conferir na ${loja.nome}`,
      [`Nas contas dos últimos 30 dias:\n${emLista(linhas)}`, ...(mais > 0 ? [`E mais ${mais}, na tela.`] : []), 'Eu não mexo na conta de ninguém. Para perguntar a alguém ou mandar o resumo, me diga para quem.'].join('\n'),
      'as contas continuam na lista para conferir', { podeAbrir: quando === 'dia' || loja.hoje === segunda },
    ),
  ];
}

// ─── O som ───────────────────────────────────────────────────────────────────

/** O que aconteceu na noite passada, contado de manhã. */
export function avisosDoSom(loja: DaLoja, sons: readonly SomNaTela[]): AvisoDoSalao[] {
  const ontem = somarDias(loja.noite, -1);
  const dela = sons.filter((s) => s.lojaId === loja.id && s.dia === ontem).sort((a, b) => a.vez - b.vez);
  if (!dela.length) return [];
  const linha = (s: SomNaTela): string => `Às ${s.hora}, ${s.vez === 1 ? 'a primeira vez' : `a ${s.vez}ª vez`} em 30 dias. ${s.baixouAs ? `O som baixou às ${s.baixouAs}.` : 'Ninguém anotou quando o som baixou.'}`;
  return [
    aviso('salao_som', loja, `som:${loja.id}:${ontem}`, `O vizinho reclamou do som na ${loja.nome}, na noite de ${diaCerto(ontem, loja.hoje)}`, dela.map(linha).join('\n'), 'fica anotado na loja'),
  ];
}

// ─── O curso ─────────────────────────────────────────────────────────────────

export interface CursoParaAvisar {
  id: string;
  nome: string;
  vence: string;
}
/** Os momentos de falar do curso que vence: o da loja e, com 60 ou 30 dias, o seguinte. */
export const MOMENTOS_DO_CURSO: Readonly<Record<ConfigDoSalao['cursoDias'], readonly number[]>> = { 60: [60, 30], 30: [30, 15], 15: [15] };
/** Passado este tanto, o curso vencido é assunto da tela, e não de mensagem nova. */
const VENCIDO_HA_POUCO = 30;

export function avisosDoCurso(loja: DaLoja, dias: ConfigDoSalao['cursoDias'], cursos: readonly CursoParaAvisar[], descobertas: readonly HoraDescoberta[]): AvisoDoSalao[] {
  const saida: AvisoDoSalao[] = [];
  for (const c of cursos) {
    const faltam = diasEntre(loja.hoje, c.vence);
    const momento = MOMENTOS_DO_CURSO[dias].filter((d) => faltam <= d).pop();
    if (momento === undefined || faltam < -VENCIDO_HA_POUCO) continue;
    const venceu = faltam < 0;
    const como = venceu ? `venceu em ${diaCerto(c.vence, loja.hoje)}` : faltam === 0 ? 'vence hoje' : `vence em ${diaCerto(c.vence, loja.hoje)}`;
    saida.push(
      aviso('salao_curso', loja, `curso:${c.id}:${venceu ? 'venceu' : momento}`, `O curso de ${c.nome} ${como} (${loja.nome})`,
        `É o de ajuda à mulher em risco, que a lei pede todo ano. O recado para ${c.nome} e a foto do certificado novo são em Checklist & registros › Treinos.`,
        venceu ? 'a noite pode ficar sem ninguém com o curso em dia' : 'o curso vence', { prazo: c.vence }),
    );
  }
  const linha = (d: HoraDescoberta): string => `${maiuscula(diaDito(d.dia, loja.hoje))}, ${d.horas}`;
  // A que uma troca resolve é uma mensagem por dia: há o que fazer. As outras vão juntas, uma vez por semana.
  for (const d of descobertas.filter((x) => x.troca))
    saida.push(
      aviso('salao_curso', loja, `hora:${loja.id}:${d.dia}`, `${linha(d)}: ninguém com o curso na ${loja.nome}`,
        `${d.troca!.a.nome} está das ${d.troca!.a.de}, e ${d.troca!.b.nome}, das ${d.troca!.b.de}. ${d.porque}: é só uma sugestão, e eu não mexo na escala. Fale com os dois primeiro, e troque em Escalas.`,
        'a loja fica sem ninguém com o curso nesse horário', { prazo: d.dia }),
    );
  const semTroca = descobertas.filter((x) => !x.troca);
  if (semTroca.length)
    saida.push(
      aviso('salao_curso', loja, `horas:${loja.id}:${semanaDe(loja.hoje)}`, `Há hora sem ninguém com o curso na ${loja.nome}`,
        `${semTroca.map((d) => `${linha(d)}.`).join('\n')}\nQuem está na escala nessas horas não tem o curso de ajuda à mulher em risco em dia. Dá para mudar a escala, ou combinar o curso com alguém do turno.`,
        'a loja fica sem ninguém com o curso nesses horários'),
    );
  return saida;
}

// ─── A aula ──────────────────────────────────────────────────────────────────

export interface AulaParaAvisar {
  id: string;
  nome: string;
  situacao: 'pedir' | 'refazer';
  porQue: string;
  /** A versão do procedimento: mudou de novo, é outro aviso. */
  marca: string;
}
export const avisosDasAulas = (loja: DaLoja, aulas: readonly AulaParaAvisar[]): AvisoDoSalao[] =>
  aulas.map((a) =>
    aviso('aula_esperando', loja, `aula:${a.id}:${a.situacao === 'refazer' ? `refazer:${a.marca.slice(0, 12)}` : 'pedir'}`, `Uma aula de 2 minutos espera você ler: ${a.nome} (${loja.nome})`,
      `${a.porQue} ${a.situacao === 'refazer' ? 'A aula espera você ler e mandar de novo.' : 'Preparei a aula com o que está no procedimento da casa. Ela só chega depois de você mandar, no começo do turno de cada um.'}\nPara ler, me peça a aula pelo nome.`,
      'a aula não chega a ninguém'),
  );
