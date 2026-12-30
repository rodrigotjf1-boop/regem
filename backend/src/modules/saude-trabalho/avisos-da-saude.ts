import { somarDias } from '../../common/data';
import { diasEntre } from '../../common/regras-escala';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { ONDE } from '../prazos-pessoas/textos';
import { exameDeSaida, refazerAte, treinosComPrazo, treinosFeitos } from './contas-da-saude';
import { queExame } from './dia-calmo';
import { diaComSemana, minuscula, noDia, nomes, ONDE_FICA, plural, quandoFoi } from './frases-da-saude';
import type { Maquina } from './no-titulo';
import { pedidoSemExame } from './pessoa-na-tela';
import { AVISOS, MAQUINAS, PALAVRAS_DO_TREINO, TREINOS, type AjustesDaSaude, type AvisarAntes, type Treino } from './regras-da-saude';
import { nomeDaTarefa, type TarefaSemTreino } from './saude-na-conversa';
import type { EquipeDaSaude, MarcacaoLida, PessoaLida, QuemSaiu } from './saude-trabalho.leitura';

// O AVISO DA SAÚDE E SEGURANÇA, a parte da EQUIPE: o que avisar hoje, a partir das mesmas contas da lista. A parte da loja, com a mesma forma,
// está em `avisos-da-loja.ts`, e quem manda é a volta dos avisos do Mister (`mister/mister-avisos-saude.ts`).
//  • O que vence no mesmo dia, na mesma loja, sai numa mensagem só, com o nome de cada um, e de novo em cada marca do ajuste "Avisar antes de
//    o exame vencer". Quem já tem o horário na clínica, em tempo, fica fora dela até o dia passar.
//  • Quem usou a máquina sem o treino sai no mesmo dia. Se usar outra vez, sai de novo, uma vez por semana no máximo.
//  • A peça para trocar não tem prazo: avisa uma vez, a partir do dia seguinte.
//
// O texto nunca diz o porquê de um exame: nem que a pessoa volta, nem que muda de função, nem que saiu da loja.

export interface AvisoDaSaude {
  /** Um por loja, data e assunto. A loja entra porque quem muda de loja vira aviso do gerente novo, e sai do aviso do antigo. */
  chave: string;
  de: 'data' | 'usou' | 'trocar' | 'programa' | 'nomeacao' | 'acoes' | 'cresce';
  /** De quem, ou do que, a mensagem fala. `outraVez`: quem ouviu falar dele antes deste dia ouve outra vez. Nulo: uma vez só. */
  sobre: ReadonlyArray<{ id: string; outraVez: string | null }>;
  /** A loja do cadastro. Nula: todos os gerentes veem a pessoa. */
  unidadeId: string | null;
  fuso: string;
  /** Até quando faz diferença. Nulo: não tem data. */
  dia: string | null;
  titulo: string;
  detalhe: string;
  soPresidente: boolean;
  /** O horário de todos já foi pedido à clínica, em tempo, e o dia não passou: ainda não há o que lembrar. */
  esperaAClinica: boolean;
  /** A ordem em que saem: há um limite de mensagens por hora. */
  urgencia: string;
  /** O que o botão da mensagem faz, além de abrir a tela: pedir o horário à clínica, mostrar o texto a quem fez o programa ou passar a tarefa. */
  faz: 'pedir' | 'texto' | 'passar' | null;
  /** Quem está na lista da tela, das pessoas de que ele fala. Vazio: ele fala da loja, ou de quem já saiu. */
  quem: readonly string[];
  /** A máquina de que ele fala. */
  maquina: Maquina | null;
  /** Lembrar amanhã pode ser tarde: a pessoa não volta ao posto sem o exame. */
  naoEspera: boolean;
}
export const porUrgencia = (a: AvisoDaSaude, b: AvisoDaSaude): number => (a.urgencia === b.urgencia ? 0 : a.urgencia < b.urgencia ? -1 : 1);
/** Do que tem data, a mais perto primeiro. */
export const pelaData = (dia: string): string => `1${dia}`;

/** Com os prazos das pessoas ligados, o exame de saída se anota na rescisão, que nem todo gerente vê. */
export interface Rescisao {
  gerenteVe: boolean;
}

/** O dia em que chegou a última marca, contada para trás desta data. Nulo: ainda é cedo. O que passou da data fica na última. */
export function ultimaMarca(dia: string, hoje: string, marcas: readonly number[]): string | null {
  const chegaram = marcas.map((n) => somarDias(dia, -n)).filter((d) => d <= hoje);
  return chegaram.length ? chegaram.sort()[chegaram.length - 1] : null;
}

// ─── As frases ───────────────────────────────────────────────────────────────

const AQUI = `em ${ONDE_FICA.equipe.texto}.`;
/** O que vem depois da loja vai ao modelo da Meta, que aceita até isto (`PARAMETRO_MAX`, em `mister/mister-modelos.ts`). */
const LETRAS_DO_TITULO = 120;

/** "Loja Centro · Nilo e Dora: o exame vence na quarta, 10/03". Sem ponto no fim: quem manda põe. */
export const comALoja = (loja: string, oQue: string): string => `${loja ? `${deFora(loja, 40)} · ` : ''}${oQue}`;
/** Os nomes que cabem no título, com a frase. `todos`: a lista inteira, quando não couberam. */
function deQuem(lista: readonly string[], frase: string): { titulo: string; todos: string } {
  const curtos = lista.map((n) => deFora(n, lista.length > 1 ? 24 : 40));
  let cabem = 4;
  while (cabem > 2 && nomes(curtos, cabem).length + frase.length > LETRAS_DO_TITULO) cabem--;
  return { titulo: `${nomes(curtos, cabem)}${frase}`, todos: curtos.length > cabem ? `Todos: ${nomes(curtos, 12)}.` : '' };
}

/** O título já diz "hoje" e "amanhã": aí não há o que contar. */
export function contagem(dia: string, hoje: string): string {
  const faltam = diasEntre(hoje, dia);
  if (faltam < 0) return `Já faz ${plural(-faltam, 'dia', 'dias')}.`;
  return faltam > 1 ? `Faltam ${faltam} dias.` : '';
}

const osTreinos = (t: readonly Treino[]): string => `${t.length > 1 ? 'os treinos' : 'o treino'} ${nomes(t.map((x) => PALAVRAS_DO_TREINO[x].de))}`;
const vence = (varios: boolean, passou: boolean): string => (passou ? (varios ? 'venceram' : 'venceu') : varios ? 'vencem' : 'vence');

function oQueVence(comExame: boolean, treinos: readonly Treino[], dia: string, hoje: string): string {
  const faltam = diasEntre(hoje, dia);
  const oQue = [comExame ? 'o exame' : '', treinos.length ? osTreinos(treinos) : ''].filter(Boolean).join(' e ');
  const quando = faltam === 0 ? 'hoje' : faltam === 1 ? `amanhã, ${diaComSemana(dia, hoje)}` : noDia(dia, hoje);
  return `${oQue} ${vence(treinos.length + Number(comExame) > 1, faltam < 0)} ${quando}`;
}
/** O exame que tem de sair antes de um dia, ou até ele. */
function oExameTemDia(ate: 'antes de' | 'até', dia: string, hoje: string): string {
  const faltam = diasEntre(hoje, dia);
  const nome = diaComSemana(dia, hoje);
  if (faltam < 0) return `falta o exame, que era ${ate} ${nome}`;
  if (faltam === 0) return ate === 'até' ? 'o exame é até hoje' : 'o exame é hoje, antes de começar';
  return `o exame é ${ate} ${faltam === 1 ? `amanhã, ${nome}` : nome}`;
}
function oQueFazerComOExame(pedidos: ReadonlyArray<MarcacaoLida | null>, hoje: string): string {
  const dias = [...new Set(pedidos.map((p) => p?.paraODia ?? ''))];
  const [dia] = dias;
  if (dias.includes('') || (dias.length > 1 && dias.some((d) => d < hoje))) return `Marque na clínica, ou anote o dia se já foi feito, ${AQUI}`;
  if (dias.length > 1) return `O horário de cada um já foi pedido à clínica. Depois do exame, anote o dia ${AQUI}`;
  const para = diaComSemana(dia, hoje);
  return dia >= hoje
    ? `O horário foi pedido à clínica para ${para}. Depois do exame, anote o dia ${AQUI}`
    : `O horário pedido à clínica era para ${para}. Se o exame já foi feito, anote o dia ${AQUI}`;
}
export const detalhe = (oQueFazer: string, ...frases: string[]): string => [frases.filter(Boolean).join(' '), oQueFazer].filter(Boolean).join('\n\n');

// ─── O que vence ─────────────────────────────────────────────────────────────

/** O que vence para uma pessoa, numa data. */
interface Vence {
  id: string;
  nome: string;
  loja: string;
  hoje: string;
  unidadeId: string | null;
  fuso: string;
  soPresidente: boolean;
  dia: string;
  marca: string;
  qual: 'antes' | 'exame' | 'saida' | 'treino';
  treinos: readonly Treino[];
  pedido: MarcacaoLida | null;
  /** O horário na clínica é em tempo: dela não há o que lembrar. */
  espera: boolean;
  /** Onde se anota o exame de saída. */
  anotar: string;
}

/** O exame e os treinos que caem na mesma data são um aviso só. Depois do último dia de trabalho, nada mais vence para ela. */
function datasDela(x: PessoaLida, ajustes: AjustesDaSaude): Map<string, { comExame: boolean; treinos: Treino[] }> {
  const { antes, exame } = x.conta;
  const doExame = antes ? antes.dia : (exame?.valeAte ?? null);
  const treinos = treinosComPrazo(x.p, ajustes);
  const dias = new Set([...(doExame ? [doExame] : []), ...treinos.map((t) => t.ate)].filter((dia) => x.sai === null || dia <= x.sai));
  return new Map([...dias].map((dia) => [dia, { comExame: dia === doExame, treinos: TREINOS.filter((t) => treinos.some((f) => f.treino === t && f.ate === dia)) }]));
}

function venceParaEla(x: PessoaLida, ajustes: AjustesDaSaude): Vence[] {
  const { loja: { nome: loja, hoje } } = x;
  const ultimoPedido = pedidoSemExame(x);
  const pedido = ultimoPedido?.exame === queExame(x) ? ultimoPedido : null;
  return [...datasDela(x, ajustes)].flatMap(([dia, { comExame, treinos }]): Vence[] => {
    const marca = ultimaMarca(dia, hoje, AVISOS[ajustes.avisar]);
    if (marca === null) return [];
    const antes = comExame && x.conta.antes !== null;
    // O pedido que vai chegar depois da data não acalma ninguém. O exame de rotina que já venceu espera o dia pedido.
    const emTempo = pedido !== null && pedido.paraODia >= hoje && (pedido.paraODia <= dia || (dia < hoje && !antes));
    return [{
      id: x.p.id, nome: x.p.nome, loja, hoje, unidadeId: x.lojaDoCadastro, fuso: x.fuso, soPresidente: x.nivel === 'gerente', dia, marca, treinos,
      qual: antes ? 'antes' : comExame ? 'exame' : 'treino', pedido: comExame ? pedido : null, espera: comExame && !treinos.length && emTempo, anotar: '',
    }];
  });
}

/** O exame de saída de quem já foi. */
function venceParaQuemSaiu(s: QuemSaiu, avisar: AvisarAntes, rescisao: Rescisao | null): Vence[] {
  const { nome: loja, hoje } = s.loja;
  const { ate, situacao } = exameDeSaida(s.exames, s.saiuEm);
  const marca = ultimaMarca(ate, hoje, AVISOS[avisar]);
  if (situacao !== 'falta' || marca === null) return [];
  return [{
    id: s.id, nome: s.nome, loja, hoje, unidadeId: s.lojaDoCadastro, fuso: s.fuso, soPresidente: s.nivel === 'gerente' || (rescisao !== null && !rescisao.gerenteVe), dia: ate, marca,
    treinos: [], qual: 'saida', pedido: null, espera: false, anotar: rescisao ? `na rescisão, em ${ONDE.prazos.texto}.` : `o dia ${AQUI}`,
  }];
}

const mesmos = (a: readonly Treino[], b: readonly Treino[]): boolean => a.join() === b.join();
/** "Na mesma data vence o treino do moedor de Nilo." Com uma pessoa só, o nome dela já está no título. */
function naMesmaData(quem: readonly Vence[], passou: boolean): string {
  const conjuntos = quem.map((v) => v.treinos).filter((t, i, todos) => t.length && todos.findIndex((o) => mesmos(o, t)) === i);
  return conjuntos
    .map((t) => `Na mesma data ${vence(t.length > 1, passou)} ${osTreinos(t)}${quem.length > 1 ? ` de ${nomes(quem.filter((v) => mesmos(v.treinos, t)).map((v) => deFora(v.nome, 40)), 6)}` : ''}.`)
    .join(' ');
}

function oQueSeLe(quem: readonly Vence[]): Pick<AvisoDaSaude, 'titulo' | 'detalhe'> {
  const [{ loja, hoje, dia, qual, treinos, anotar }] = quem;
  const passou = dia < hoje;
  // Os treinos entram no título quando são os mesmos de todos.
  const noTitulo = qual !== 'antes' && quem.every((v) => mesmos(v.treinos, treinos));
  const frase =
    qual === 'antes' ? oExameTemDia('antes de', dia, hoje)
    : qual === 'saida' ? oExameTemDia('até', dia, hoje)
    : oQueVence(qual === 'exame', noTitulo ? treinos : [], dia, hoje);
  const { titulo, todos } = deQuem(quem.map((v) => v.nome), `: ${frase}`);
  const fazer =
    qual === 'saida' ? `Quando for feito, anote ${anotar}`
    : qual === 'treino' ? `Quando ${quem.length > 1 ? 'refizerem' : 'refizer'} ${treinos.length > 1 ? 'os treinos' : 'o treino'}, anote ${AQUI}`
    : oQueFazerComOExame(quem.map((v) => v.pedido), hoje);
  return {
    titulo: comALoja(loja, titulo),
    detalhe: detalhe(fazer, todos, contagem(dia, hoje), qual === 'antes' && !passou ? 'Sem o exame, não ponha na escala.' : '', noTitulo ? '' : naMesmaData(quem, passou)),
  };
}

/** O que vence no mesmo dia, na mesma loja, numa mensagem só. O que só o presidente vê é outra. */
function juntar(vencem: readonly Vence[]): AvisoDaSaude[] {
  const grupos = new Map<string, Vence[]>();
  for (const v of vencem) {
    const chave = `vence:${v.unidadeId ?? 'rede'}:${v.dia}:${v.qual === 'treino' ? v.treinos.join('+') : v.qual}${v.soPresidente ? ':presidente' : ''}`;
    grupos.set(chave, [...(grupos.get(chave) ?? []), v]);
  }
  return [...grupos].map(([chave, todos]) => {
    const faltam = todos.filter((v) => !v.espera);
    const quem = faltam.length ? faltam : todos;
    const [{ unidadeId, fuso, soPresidente, dia, marca, qual }] = quem;
    const doExame = qual === 'exame' || qual === 'antes';
    return {
      chave, de: 'data', sobre: quem.map((v) => ({ id: v.id, outraVez: marca })), unidadeId, fuso, dia, ...oQueSeLe(quem), soPresidente, esperaAClinica: !faltam.length, urgencia: pelaData(dia),
      // Cada loja tem a clínica dela: quem está sem loja no cadastro se resolve na tela.
      faz: doExame && unidadeId && faltam.length ? 'pedir' : null, quem: qual === 'saida' ? [] : quem.map((v) => v.id), maquina: null, naoEspera: qual === 'antes',
    };
  });
}

// ─── A máquina sem o treino ──────────────────────────────────────────────────

/** Quem usou outra vez dentro de uma semana já é assunto de quem recebeu. */
const DIAS_SEM_REPETIR = 7;

function quemUsou(e: Pick<EquipeDaSaude, 'ajustes' | 'pessoas'>): AvisoDaSaude[] {
  const pode = (x: PessoaLida, maquina: Treino): boolean => {
    const feito = treinosFeitos(x.p).get(maquina);
    const ate = feito && refazerAte(feito, e.ajustes);
    return !!feito && (!ate || ate >= x.loja.hoje);
  };
  return MAQUINAS.flatMap((maquina) => {
    const grupos = new Map<string, Array<{ x: PessoaLida; dia: string }>>();
    for (const x of e.pessoas)
      for (const { treino, dia } of x.usos) {
        const chave = `usou:${x.lojaDoCadastro ?? 'rede'}:${maquina}${x.nivel === 'gerente' ? ':presidente' : ''}`;
        if (treino === maquina) grupos.set(chave, [...(grupos.get(chave) ?? []), { x, dia }]);
      }
    const { comArtigo, de } = PALAVRAS_DO_TREINO[maquina];
    return [...grupos].map(([chave, usaram]): AvisoDaSaude => {
      const [{ x, dia }] = usaram;
      const { titulo, todos } = deQuem(usaram.map((u) => u.x.p.nome), usaram.length > 1 ? ` usaram ${comArtigo} sem o treino` : ` usou ${comArtigo} ${quandoFoi(dia, x.loja.hoje)}, sem o treino`);
      const treinaram = e.pessoas.filter((o) => o.loja.id === x.loja.id && pode(o, maquina)).map((o) => deFora(o.p.nome, 40));
      return {
        chave, de: 'usou', sobre: usaram.map((u) => ({ id: u.x.p.id, outraVez: somarDias(u.dia, 1 - DIAS_SEM_REPETIR) })), unidadeId: x.lojaDoCadastro, fuso: x.fuso, dia: null,
        titulo: comALoja(x.loja.nome, titulo),
        detalhe: detalhe(
          `Depois do treino, anote ${AQUI}`, todos,
          treinaram.length ? `Quem fez o treino ${de}: ${nomes(treinaram, 6)}.` : x.loja.id ? `Ninguém da loja fez o treino ${de}.` : '',
          e.ajustes.maquinaSoTreinado ? `Sem ele, a tarefa dessa máquina não cai para ${usaram.length > 1 ? 'essas pessoas' : 'essa pessoa'}.` : '',
        ),
        soPresidente: x.nivel === 'gerente', esperaAClinica: false, urgencia: '0', faz: null, quem: usaram.map((u) => u.x.p.id), maquina, naoEspera: false,
      };
    });
  });
}

/** A tarefa de hoje dessa máquina que ainda espera alguém com o treino entra na mensagem, e dá para passar dali. */
export function comATarefa(a: AvisoDaSaude, tarefas: readonly TarefaSemTreino[]): AvisoDaSaude {
  const dela = tarefas.filter((t) => t.maquina === a.maquina && t.loja.id === a.unidadeId);
  const [t, outra] = dela;
  if (!t) return a;
  const noTurno = nomes(t.quem.map((p) => deFora(p.nome, 40)));
  const frase = outra
    ? `Hoje, ${dela.length} tarefas dessa máquina esperam alguém com o treino: ${nomes(dela.map(nomeDaTarefa), 4)}.`
    : `A tarefa ${nomeDaTarefa(t)}, de hoje, está ${t.dono ? `com ${deFora(t.dono.nome, 40)}` : 'sem ninguém'}.` +
      (t.quem.length ? ` ${noTurno} ${t.quem.length > 1 ? 'estão no turno e podem' : 'está no turno e pode'} ficar com ela.` : t.treinaram.length ? ' Quem tem o treino não está no turno.' : '');
  return { ...a, faz: dela.some((x) => x.treinaram.length > 0) ? 'passar' : null, detalhe: `${frase}\n\n${a.detalhe}` };
}

// ─── A peça para trocar ──────────────────────────────────────────────────────

function paraTrocar({ p, loja: { nome: loja, hoje }, lojaDoCadastro, fuso, nivel }: PessoaLida): AvisoDaSaude[] {
  const porDia = new Map<string, string[]>();
  for (const { peca, trocar } of p.pecas)
    if (trocar && trocar.desde < hoje) porDia.set(trocar.desde, [...(porDia.get(trocar.desde) ?? []), minuscula(deFora(peca, 40))]);
  return [...porDia].map(([desde, pecas]) => ({
    chave: `trocar:${lojaDoCadastro ?? 'rede'}:${p.id}:${desde}`, de: 'trocar', sobre: [{ id: p.id, outraVez: null }], unidadeId: lojaDoCadastro, fuso, dia: null,
    titulo: comALoja(loja, `${deFora(p.nome, 40)}: falta trocar ${nomes(pecas)}, desde ${diaComSemana(desde, hoje)}`),
    detalhe: `Quando entregar ${pecas.length > 1 ? 'as peças novas' : 'a peça nova'}, anote ${AQUI}`, soPresidente: nivel === 'gerente', esperaAClinica: false, urgencia: `4${desde}`,
    faz: null, quem: [p.id], maquina: null, naoEspera: false,
  }));
}

/** Os avisos de hoje sobre a equipe, do mais urgente ao menos. */
export function avisosDaSaude(e: Pick<EquipeDaSaude, 'ajustes' | 'pessoas' | 'sairam'>, rescisao: Rescisao | null): AvisoDaSaude[] {
  if (!e.ajustes.lembrar) return [];
  const vencem = [...e.pessoas.flatMap((x) => venceParaEla(x, e.ajustes)), ...e.sairam.flatMap((s) => venceParaQuemSaiu(s, e.ajustes.avisar, rescisao))];
  return [...quemUsou(e), ...juntar(vencem), ...e.pessoas.flatMap(paraTrocar)].sort(porUrgencia);
}
