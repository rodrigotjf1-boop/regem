import { naLoja } from '../dados-da-loja/dados.frases';
import type { AvisoDoAcidente } from '../saude-trabalho/aviso-do-acidente';
import type { AvisoDaSaude } from '../saude-trabalho/avisos-da-saude';
import { ONDE_FICA } from '../saude-trabalho/frases-da-saude';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import type { Situacao } from './mister-avisos.regras';

// OS AVISOS DA SAÚDE E SEGURANÇA (SS1 e SS3; protótipo `mockups/regem-saude-e-seguranca.html`, Ajustes). As regras puras de como eles entram
// na volta dos avisos: quem lê o banco é o `mister-avisos-saude.leitura.ts`, e o que avisar, com o texto, está em `saude-trabalho/`.
//
// O LEMBRETE (a equipe em `avisos-da-saude.ts`, a loja em `avisos-da-loja.ts`) nasce desligado, em Configurações › Saúde e segurança.
//  • Um por loja, data e assunto, ao gerente da loja e ao presidente, das 9h às 20h da loja. O aviso guarda de quem já falou e em que dia
//    (`ditos`): sai outra mensagem quando entra alguém novo nele, ou quando chega uma marca que é de depois da última. Mudar o ajuste "Avisar
//    antes de o exame vencer" com o aviso aberto não repete.
//  • Com o horário de todos pedido à clínica, em tempo, ele fica quieto até o dia passar.
//  • Fecha calado, quando a data nova é anotada. Desfeita em poucos dias, reabre sem outra mensagem (`semResolvido`).
//
// O PRAZO DO ACIDENTE (`aviso-do-acidente.ts`) nasce ligado, e é um por caso, sem o nome da pessoa.
//  • O caso que alguém acabou de abrir avisa a qualquer hora, menos a quem abriu. As cobranças seguintes, das 9h às 20h da loja.
//  • Fecha calado com o número da comunicação anotado, ou com o caso fora da lista.
//
// Nenhum dos dois diz o que a pessoa teve nem o porquê de um exame, e nenhum é escrito pela IA.

export const AVISOS_DA_SAUDE = ['saude_lembrete', 'saude_acidente'] as const;
export type TipoDaSaude = (typeof AVISOS_DA_SAUDE)[number];
export const ehAvisoDaSaude = (t: unknown): t is TipoDaSaude => (AVISOS_DA_SAUDE as readonly unknown[]).includes(t);

const DAS = '09:00';
const ATE_AS = '20:00';
/** De noite ninguém precisa saber que um exame vence: o aviso espera a manhã da loja. */
export function naHoraDeAvisar(agora: Date, fuso: string | null): boolean {
  const { hora } = naLoja(agora, fuso);
  return hora >= DAS && hora < ATE_AS;
}

/** O que está gravado do mesmo aviso. */
export type AvisoAbertoDaSaude = Pick<Situacao, 'dados'>;
/** O aberto, ou o que fechou há pouco: se ele voltar, é o mesmo, e não repete o que já disse. */
export interface AvisoDeAntes extends AvisoAbertoDaSaude {
  aberto: boolean;
}

/** A situação deste aviso agora. Nula: ele é novo, e espera a hora ou o dia da clínica. */
export function situacaoDaSaude(tenantId: string, a: AvisoDaSaude, antes: AvisoDeAntes | undefined, agora: Date, variasLojas = false): Situacao | null {
  const quieto = a.esperaAClinica || !naHoraDeAvisar(agora, a.fuso);
  if (!antes?.aberto && quieto) return null;
  // `marco`: quantas mensagens este aviso já mandou. É por ele mudar que a volta manda outra (`mudouDeMarco`).
  const { marco = 0, ditos = {} } = (antes?.dados ?? {}) as { marco?: number; ditos?: Record<string, string> };
  const novidade = a.sobre.some(({ id, outraVez }) => !ditos[id] || (outraVez !== null && ditos[id] < outraVez));
  const fala = !marco || (!quieto && novidade);
  const { dia: hoje } = naLoja(agora, a.fuso);
  return {
    tenantId, unidadeId: a.unidadeId, tipo: 'saude_lembrete', chave: a.chave, titulo: a.titulo, detalhe: a.detalhe,
    dados: {
      marco: fala ? marco + 1 : marco, ditos: fala ? { ...ditos, ...Object.fromEntries(a.sobre.map(({ id }) => [id, hoje])) } : ditos, de: a.de, ...(a.dia ? { dia: a.dia } : {}),
      ...(a.faz ? { faz: a.faz } : {}), ...(a.quem.length ? { quem: a.quem } : {}), ...(a.maquina ? { maquina: a.maquina } : {}), ...(a.naoEspera ? { naoEspera: true } : {}),
      semResolvido: true, ...(a.soPresidente ? { soPresidente: true } : {}), ...(variasLojas ? { variasLojas: true } : {}),
    },
  };
}

/** O prazo de um acidente agora. `variasLojas`: quem é da gerência e não tem loja não vê os casos de nenhuma. */
export function situacaoDoAcidente(tenantId: string, a: AvisoDoAcidente, aberto: AvisoAbertoDaSaude | undefined, agora: Date, variasLojas: boolean): Situacao {
  const foi = (aberto?.dados as { marco?: number } | undefined)?.marco;
  const anda = foi === undefined || (a.passo > foi && naHoraDeAvisar(agora, a.fuso));
  return {
    tenantId, unidadeId: a.unidadeId, tipo: 'saude_acidente', chave: a.chave, titulo: a.titulo, detalhe: a.detalhe,
    dados: {
      marco: anda ? a.passo : foi, dia: a.dia, semResolvido: true, ...(a.abriu ? { abriu: a.abriu } : {}), ...(a.comOContador ? { mandado: true } : {}), ...(a.soPresidente ? { soPresidente: true } : {}), ...(variasLojas ? { variasLojas: true } : {}),
    },
  };
}

type AvisoGravado = { tipo: string; dados?: any };

/**
 * Este aviso pode ir a esta pessoa? O exame de quem é gerente só o presidente vê, e o acidente também, com "O gerente vê os acidentes da loja
 * dele" desligado. A mesma régua na entrega, no toque e no "Para você".
 */
export function saudePodeIrA(a: AvisoGravado, quem: { nivel?: string | null; unidadeId?: string | null }): boolean {
  if (!ehAvisoDaSaude(a.tipo) || quem.nivel === 'presidente') return true;
  return a.dados?.soPresidente !== true && (a.dados?.variasLojas !== true || !!quem.unidadeId);
}

/** Foi esta pessoa que abriu o caso? A primeira mensagem não conta a ela o que ela acabou de escrever; as cobranças, sim. */
export const abriuOCaso = (a: AvisoGravado, fase: string, colaboradorId: string | null | undefined): boolean =>
  a.tipo === 'saude_acidente' && fase === 'abriu' && !!colaboradorId && a.dados?.abriu === colaboradorId;

/** Para quem toca no aviso depois de ele fechar. "Resolvido" não serve: o Regem só sabe que algo foi anotado na tela. */
export const saiuDaSaude = (a: Pick<AvisoGravado, 'tipo'>): string =>
  a.tipo === 'saude_acidente'
    ? 'Este caso saiu dos avisos: o número da comunicação foi anotado, ou ele saiu da lista. Veja como está em Pessoas › Saúde e segurança, na parte Acidentes.'
    : 'Isto saiu dos avisos: já foi anotado, ou algo mudou. Veja como está em Pessoas › Saúde e segurança.';

// ─── Os botões (fase SS4) ────────────────────────────────────────────────────

export const PREFIXO_DA_SAUDE = 'sst:';
/** O que se resolve dali: a mensagem à clínica, o texto a quem fez o programa e a tarefa da máquina. Nenhum muda nada no primeiro toque. */
const ROTULO: Record<NonNullable<AvisoDaSaude['faz']>, string> = { pedir: 'Pedir o horário', texto: 'Ver o texto', passar: 'Passar a tarefa' };
const DO_AVISO = ['ver', 'depois', 'pedir', 'texto', 'passar'] as const;
export type AcaoDoBotaoDaSaude = (typeof DO_AVISO)[number];
type Botao = { id: string; titulo: string };
const BOTAO = new RegExp(`^${PREFIXO_DA_SAUDE}(${DO_AVISO.join('|')}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i');
export function lerBotaoDaSaude(id: string): { acao: AcaoDoBotaoDaSaude; aviso: string } | null {
  const m = BOTAO.exec(id);
  return m && { acao: m[1].toLowerCase() as AcaoDoBotaoDaSaude, aviso: m[2].toLowerCase() };
}

/** Até três por aviso: o que dá para resolver dali, a tela e "Me lembra amanhã". */
export function botoesDaSaude(a: { id: string; tipo: string; dados?: any }): Botao[] {
  if (!ehAvisoDaSaude(a.tipo)) return [];
  const botao = (acao: AcaoDoBotaoDaSaude, titulo: string): Botao => ({ id: `${PREFIXO_DA_SAUDE}${acao}:${a.id}`, titulo });
  const d = a.dados ?? {};
  // O prazo do acidente é o dia útil seguinte: amanhã já é tarde.
  if (a.tipo === 'saude_acidente') return [botao('ver', d.mandado ? 'Ver o caso' : 'Ver e mandar')];
  const faz = d.faz as AvisoDaSaude['faz'];
  return [
    ...(faz && ROTULO[faz] ? [botao(faz, ROTULO[faz])] : []), botao('ver', d.de === 'usou' ? 'Anotar o treino' : 'Abrir no Regem'), ...(d.naoEspera ? [] : [botao('depois', 'Me lembra amanhã')]),
  ];
}
/** "Me lembra amanhã" é da conversa: em Mister › Para você, a tela já tem o dela. */
export const soDaConversaNaSaude = (id: string): boolean => id.startsWith(`${PREFIXO_DA_SAUDE}depois:`);

/** Pela conexão por QR Code não há botão. O texto já diz onde abrir a tela; o que se resolve dali fica em Mister › Para você. */
export function saudePelaConexao<B extends { id: string }>(a: { tipo: string }, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  if (!semJanela || !ehAvisoDaSaude(a.tipo) || !m.botoes.length) return m;
  return { texto: m.botoes.some((b) => !/^sst:(?:ver|depois):/.test(b.id)) ? `${m.texto}\n\n${RESPONDA_NA_TELA}` : m.texto, botoes: [] };
}

const DA_LOJA: readonly unknown[] = ['programa', 'nomeacao', 'acoes', 'cresce'];
type NaTela = { tipo: string; chave: string; unidadeId?: string | null; dados?: any };
/** A parte da tela de que o aviso fala. */
export function rotaDaSaude(a: NaTela): string {
  const { rota } = ONDE_FICA.equipe;
  if (a.tipo === 'saude_acidente') return `${rota}?parte=acidentes&caso=${a.chave}`;
  if (DA_LOJA.includes(a.dados?.de)) return `${rota}?parte=loja${a.unidadeId ? `&loja=${a.unidadeId}` : ''}`;
  const quem = (a.dados?.quem ?? []) as string[];
  return quem.length === 1 ? `${rota}?pessoa=${quem[0]}` : rota;
}
export const ondeDaSaude = (a: NaTela): string => `${ONDE_FICA.equipe.texto}${a.tipo === 'saude_acidente' ? ', na parte Acidentes' : DA_LOJA.includes(a.dados?.de) ? ', na parte Loja' : ''}`;

// ─── Em Mister › Para você ─────────────────────────────────────────────────────

/** Até quando faz diferença responder. Nulo: não tem data. */
export const prazoDoAvisoDaSaude = (a: AvisoGravado): string | null => (typeof a.dados?.dia === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.dados.dia) ? a.dados.dia : null);

const SEM_RESPOSTA: Record<AvisoDaSaude['de'], string> = {
  data: 'nada é marcado sozinho, e o aviso continua aberto até a data nova ser anotada',
  trocar: 'nada é trocado sozinho, e o aviso continua aberto até a entrega nova ser anotada',
  usou: 'nenhuma tarefa troca de pessoa sozinha, e o aviso continua aberto até o treino ser anotado',
  programa: 'nada vai a quem fez o programa sozinho, e o aviso continua aberto até a data do papel novo ser anotada',
  nomeacao: 'ninguém é nomeado sozinho, e o aviso continua aberto até a data nova ser anotada',
  acoes: 'nenhuma ação é dada como feita sozinha, e o aviso continua aberto até o dia ser anotado',
  cresce: 'nada muda sozinho, e o aviso continua aberto enquanto a equipe estiver perto desse tamanho',
};
/** O que acontece se ninguém responder. Nulo: o aviso não é daqui. */
export function semRespostaNaSaude(a: AvisoGravado): string | null {
  if (!ehAvisoDaSaude(a.tipo)) return null;
  if (a.tipo === 'saude_acidente') return 'nada vai ao contador sozinho, e o aviso continua aberto até o número da comunicação ser anotado';
  return SEM_RESPOSTA[a.dados?.de as AvisoDaSaude['de']] ?? SEM_RESPOSTA.data;
}
