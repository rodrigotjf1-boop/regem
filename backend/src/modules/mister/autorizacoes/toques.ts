import { diaBr } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import { RESPONDA_NA_TELA } from '../mister-avisos-notas-compra';
import { ehDia } from '../../../common/regras-escala';
import { ehAvisoDasAutorizacoes, PREFIXO_DAS_AUTORIZACOES } from './aviso';
import { ONDE_FICAM_AS_CORRIDAS } from '../../entregador-de-fora/entregador.nomes';
import { CATALOGO, ehTipo, ondeVale, type Tipo } from './catalogo';
import { cadaDito, diaDito, estaViva, limiteDito, PORQUES, type Porque } from './contas';
import { lojasDela, type Autorizacao } from './leitura';
import type { UsoAVista } from './autorizacoes.service';
import type { UsoNaTela } from './tela';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DAS AUTORIZAÇÕES (AG12, fase SQ3; `mockups/regem-mister-autorizacoes.html`, "No celular"). Regras puras: quem trata o toque é
// `toques.service.ts`, com o acesso de agora e pela mesma porta da tela.
//
//  • Nenhum botão dá, muda ou renova uma autorização: "Ver a frase" e "Renovar" mostram a frase, com o link da página do PIN.
//  • Parar, "não desta vez" e "não era para fazer" valem no toque: são a pessoa segurando o Mister.

const DO_AVISO = ['frase', 'depois', 'nunca', 'desta', 'parar', 'certo', 'ver'] as const;
export type ToqueNoAviso = (typeof DO_AVISO)[number];
export type Toque =
  | { de: 'aviso'; acao: ToqueNoAviso; id: string }
  | { de: 'uso'; acao: 'nao_era' | 'pausar'; id: string }
  | { de: 'uso'; acao: 'porque'; porque: Porque; id: string }
  | { de: 'empresa'; acao: 'lista'; id: string }
  | { de: 'empresa'; acao: 'dia'; dia: string; id: string }
  | { de: 'loja'; acao: 'pedir'; tipo: Tipo; id: string }
  | { de: 'loja'; acao: 'nao_pedir'; id: string };

type AvisoGravado = { tipo: string; dados?: any };
export type Botao = { id: string; titulo: string };

const BOTAO = new RegExp(`^${PREFIXO_DAS_AUTORIZACOES}([a-z_]+)(?:\\.([a-z0-9_-]+))?:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i');
const botao = (acao: string, id: string, titulo: string, que?: string): Botao => ({ id: `${PREFIXO_DAS_AUTORIZACOES}${acao}${que ? `.${que}` : ''}:${id}`, titulo });

export function lerToque(doBotao: string): Toque | null {
  const m = BOTAO.exec(doBotao);
  if (!m) return null;
  const acao = m[1].toLowerCase();
  const que = m[2];
  const id = m[3].toLowerCase();
  if (que === undefined) {
    if ((DO_AVISO as readonly string[]).includes(acao)) return { de: 'aviso', acao: acao as ToqueNoAviso, id };
    if (acao === 'nao_era' || acao === 'pausar') return { de: 'uso', acao, id };
    if (acao === 'lista') return { de: 'empresa', acao, id };
    return acao === 'nao_pedir' ? { de: 'loja', acao, id } : null;
  }
  if (acao === 'porque') return PORQUES.includes(que as Porque) ? { de: 'uso', acao, porque: que as Porque, id } : null;
  if (acao === 'dia') return ehDia(que) ? { de: 'empresa', acao, dia: que, id } : null;
  return acao === 'pedir' && ehTipo(que) && !CATALOGO[que].soPresidente ? { de: 'loja', acao, tipo: que, id } : null;
}

// ── os do aviso ──

const ROTULOS: Readonly<Record<ToqueNoAviso, string>> = {
  frase: 'Ver a frase', depois: 'Agora não', nunca: 'Não ofereça mais', desta: 'Não desta vez', parar: 'Parar de vez', certo: 'Está certo', ver: 'Ver a nota',
};
/** O que cada aviso oferece, até três, na ordem da mensagem. */
export function toquesDoAviso(a: AvisoGravado): readonly ToqueNoAviso[] {
  if (!ehAvisoDasAutorizacoes(a.tipo)) return [];
  switch (a.tipo) {
    case 'autorizacao_oferta': return ['frase', 'depois', 'nunca'];
    case 'autorizacao_vespera': return a.dados?.fase === 'pergunta' ? ['certo', 'desta', 'parar'] : ['desta', 'parar', 'certo'];
    case 'autorizacao_pedido': return ['frase', 'depois'];
    case 'autorizacao_recado': return ['ver', 'certo'];
    default: return ['frase', 'certo'];
  }
}
function rotulo(a: AvisoGravado, acao: ToqueNoAviso): string {
  if (a.tipo === 'autorizacao_acabando') return acao === 'frase' ? 'Renovar' : 'Deixar acabar';
  if (a.tipo === 'autorizacao_parou') return acao === 'frase' ? 'Assinar de novo' : 'Depois';
  if (acao === 'certo' && a.tipo === 'autorizacao_recado') return 'Certo';
  return acao === 'certo' && a.dados?.fase === 'pergunta' ? 'Pode pedir' : ROTULOS[acao];
}
export const botoesDaAutorizacao = (a: { id: string; tipo: string; dados?: any }): Botao[] => toquesDoAviso(a).map((acao) => botao(acao, a.id, rotulo(a, acao)));

/** Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso vai sem botão, com o lugar de responder. */
export function autorizacoesPelaConexao<B extends { id: string }>(a: AvisoGravado, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  return semJanela && ehAvisoDasAutorizacoes(a.tipo) && m.botoes.length ? { texto: `${m.texto}\n\n${RESPONDA_NA_TELA}`, botoes: [] } : m;
}

// ── os das outras mensagens ──

export const botaoNaoEra = (usoId: string): Botao => botao('nao_era', usoId, 'Não era para fazer');
export const botaoDePausar = (usoId: string): Botao => botao('pausar', usoId, 'Pausar de novo');
const PORQUE_DITO: Readonly<Record<Porque, string>> = { estoque_errado: 'O estoque errou', nao_queria: 'Não queria vender', outro: 'Outro motivo' };
export const botoesDosPorques = (usoId: string): Botao[] => PORQUES.map((p) => botao('porque', usoId, PORQUE_DITO[p], p));
/** Depois do resumo do dia: um só vai direto; com mais de um, ele pergunta qual. */
export const botoesDoDia = (tenantId: string, dia: string, usos: readonly { usoId: string }[]): Botao[] => [
  botao('lista', tenantId, 'Ver no Regem'), usos.length === 1 ? botaoNaoEra(usos[0].usoId) : botao('dia', tenantId, 'Não era para fazer', dia),
];
/** "Número 1", "Número 2"…: os da lista que a mensagem mostrou. */
export const botoesDosUsos = (usos: readonly { usoId: string }[]): Botao[] => usos.slice(0, 3).map((u, i) => botao('nao_era', u.usoId, `Número ${i + 1}`));
export const botoesDePedir = (tipo: Tipo, lojaId: string): Botao[] => [botao('pedir', lojaId, 'Pedir', tipo), botao('nao_pedir', lojaId, 'Agora não')];
export const botaoDaLista = (tenantId: string): Botao => botao('lista', tenantId, 'Ver a lista');

// ── o que ele responde ──

export const ONDE_FICAM = 'Mister › Autorizações';
export const ROTA_DAS_AUTORIZACOES = '/mister?parte=autorizacoes';
export const ONDE_FICAM_AS_NOTAS = { rotulo: 'Estoque › Notas de compra', rota: '/operacao?aba=notas' } as const;

const FIZ: Readonly<Record<Tipo, string>> = { religar: 'religuei', plano: 'pedi', impressao: 'reiniciei', teste: 'mandei', nota: 'perguntei', boleto: 'anotei', de_fora: 'chamei' };
/** "X-Burger: religuei às 09:12, na Loja Norte. À venda nos dois aplicativos." É a linha da tela, na voz dele. */
export function linhaDoUso(u: Pick<UsoNaTela, 'tipo' | 'oQue' | 'texto'>): string {
  const { fez } = CATALOGO[u.tipo];
  return `${u.oQue}: ${u.texto.startsWith(fez) ? `${FIZ[u.tipo]}${u.texto.slice(fez.length)}` : u.texto}`;
}
const LINHAS_NO_RESUMO = 8;
/** O que ele fez no dia, com o nome de cada um: vai logo depois do resumo, que só conta quantos. */
export function oQueEuFiz(usos: readonly UsoNaTela[], dia: string, hoje: string): string {
  const quando = diaDito(dia, hoje);
  const sobra = usos.length - LINHAS_NO_RESUMO;
  return [`O que eu fiz sem perguntar ${quando}:`, ...usos.slice(0, LINHAS_NO_RESUMO).map((u) => `• ${linhaDoUso(u)}`), ...(sobra > 0 ? [`E mais ${sobra}, em ${ONDE_FICAM}.`] : [])].join('\n');
}

/** Como está a autorização agora, para quem chegou depois de ela mudar. */
export function comoEsta(a: Pick<Autorizacao, 'tipo' | 'situacao' | 'ate' | 'limite' | 'valorCentavos' | 'lojas' | 'fora'> | null): string {
  if (!a) return 'Não há nenhuma valendo. Eu pergunto toda vez.';
  if (!estaViva(a.situacao)) return a.situacao === 'venceu' ? 'Ela já acabou, e eu pergunto toda vez.' : 'Ela está parada, e eu pergunto toda vez.';
  const cada = cadaDito(a.valorCentavos);
  return `"${CATALOGO[a.tipo].nome}" vale até ${diaBr(a.ate)}, ${ondeVale(lojasDela(a))}. ${limiteDito(a.tipo, a.limite)}${cada ? `, ${cada.charAt(0).toLowerCase()}${cada.slice(1)}` : ''}.`;
}

export const TEXTOS_DO_TOQUE = {
  naoESeu: 'Isto não é mais para você: quem decide as autorizações é o presidente.',
  mudou: (como: string): string => `Isto mudou desde a mensagem. ${como}`,
  onde: `Está em ${ONDE_FICAM}.`,
  aNota: `A nota está em ${ONDE_FICAM_AS_NOTAS.rotulo}.`,
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
  // a oferta e o pedido do gerente
  depois: 'Certo. Continuo perguntando toda vez.',
  nunca: `Certo, não ofereço mais esta. Continuo perguntando toda vez. Se mudar de ideia, dá para autorizar em ${ONDE_FICAM}.`,
  boletoDepois: (ate: string): string => `Certo. Até ${diaBr(ate)}, o boleto continua como está. Depois, eu pergunto antes de anotar.`,
  depoisDoGerente: 'Certo. Continuo perguntando ao gerente.',
  naoPedir: 'Certo. Continuo perguntando a você.',
  // a véspera
  combinado: (quando: string, hora: string): string => `Combinado. ${quando}, às ${hora}, eu peço.`,
  vouPedir: 'Certo, vou pedir. É um rascunho no Liame, e publicar continua com você.',
  destaNao: 'Certo, desta vez eu não peço. A autorização continua valendo para o próximo plano.',
  jaPedi: 'O próximo plano eu já pedi. Dá para jogar fora o rascunho no Liame.',
  jaDispensou: 'Desta vez você já disse que não, e eu não vou pedir.',
  // acabar, parar
  deixaAcabar: 'Certo, deixo acabar. Depois disso, eu volto a perguntar.',
  ficaParada: 'Certo. Enquanto ela estiver parada, eu pergunto toda vez.',
  parei: 'Parei. Daqui para a frente, eu pergunto antes.',
  jaEstavaParada: 'Ela já não valia. Eu já pergunto toda vez.',
  nadaMudou: 'Certo. Nada mudou: sigo só o registro do Regem.',
  // "não era para fazer"
  porQue: (oQue: string): string => `Entendi. Por que não era para religar: ${oQue}?`,
  guardado: (parou: boolean, presidente: boolean): string =>
    parou ? `Guardado. Era o segundo em 30 dias: parei de fazer isso sozinho, e só volto com o PIN ${presidente ? 'de quem autoriza' : 'do presidente'}.` : 'Guardado.',
  continuaAVenda: 'O produto continua à venda. Quer que eu pause de novo?',
  aContaContinua: 'A conta continua na lista: para tirar, use "Desfazer" na conversa do boleto.',
  aCorridaContinua: `A corrida continua: para cancelar, use ${ONDE_FICAM_AS_CORRIDAS}.`,
  pausei: 'O produto está pausado de novo.',
  naoPausei: 'Não consegui pausar em todos os aplicativos. Confira em Delivery › Gestão do catálogo.',
  passouDaHora: 'Já passou um dia, e o produto pode ter mudado. Para pausar, use Delivery › Gestão do catálogo.',
  qualDeles: 'Qual deles não era para fazer?',
  nenhumUso: `Não há mais o que marcar nesse dia. Está tudo em ${ONDE_FICAM}.`,
  maisDeles: (n: number): string => `Os outros ${n} estão em ${ONDE_FICAM}.`,
} as const;

/** O que a porta recusa, na voz dele. O resto sai como a tela diz. */
export const RECUSAS_NA_VOZ_DELE: Readonly<Record<string, string>> = {
  JA_FOI: TEXTOS_DO_TOQUE.jaPedi, SEM_PROXIMA: 'Não há um próximo plano para pedir agora.', NAO_FOI_FEITO: 'Isto eu não cheguei a fazer.', PRESIDENTE_ASSINA: `Você mesmo assina. ${TEXTOS_DO_TOQUE.onde}`,
};

// ── "não era para fazer", pelo botão e pela conversa ──

/** O produto religado pede o porquê: é ele que diz se o engano foi do estoque. Os outros não têm o que perguntar. */
export const pedeOPorque = (uso: Pick<UsoAVista, 'tipo' | 'naoEra' | 'situacao'>, porque: Porque | null): boolean =>
  uso.tipo === 'religar' && !porque && !uso.naoEra && ['feito', 'sem_resposta'].includes(uso.situacao);
/** `uso`: como estava antes de marcar. */
export function depoisDoNaoEra(uso: Pick<UsoAVista, 'id' | 'tipo' | 'naoEra' | 'dados'>, parou: boolean, presidente: boolean): { texto: string; botoes?: Botao[] } {
  const partes: string[] = [TEXTOS_DO_TOQUE.guardado(parou, presidente)];
  if (uso.tipo === 'boleto') partes.push(TEXTOS_DO_TOQUE.aContaContinua);
  if (uso.tipo === 'de_fora') partes.push(TEXTOS_DO_TOQUE.aCorridaContinua);
  const daParaPausar = uso.tipo === 'religar' && !uso.naoEra && uso.dados?.aplicativos?.length;
  return daParaPausar ? { texto: [...partes, TEXTOS_DO_TOQUE.continuaAVenda].join(' '), botoes: [botaoDePausar(uso.id)] } : { texto: partes.join(' ') };
}

/** Quem toca no modelo de um aviso que já saiu. */
export const saiuDasAutorizacoes = (): string => `Isto mudou desde o aviso. Como está agora: ${ONDE_FICAM}.`;
