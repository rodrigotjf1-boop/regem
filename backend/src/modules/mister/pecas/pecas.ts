import type { ProntoPeloMister, SemPronto } from '../../../common/pelo-mister';
import { minuscula } from '../../cozinha/cozinha-contas';
import { comPonto } from '../../cozinha/cozinha-textos';
import { deFora } from '../../governo/governo.textos';
import type { Area } from '../mister-areas';
import { motivoDoPerfil, type MotivoDaFerramenta } from '../mister-motivo';
import { ACOES_DA_CAMERA, AVISOS_DA_CAMERA, FERRAMENTA_DA_CAMERA, PECA_DA_CAMERA } from './camera';
import { ACOES_DO_DE_FORA, AVISOS_DO_DE_FORA, FERRAMENTA_DO_DE_FORA, PECA_DO_DE_FORA } from './entregador';
import { ACOES_DA_IA, AVISOS_DA_IA, FERRAMENTA_DA_IA, PECA_DA_IA } from './ia';
import { ACOES_DO_LIXO, AVISOS_DO_LIXO, FERRAMENTA_DO_LIXO, PECA_DO_LIXO } from './lixo';
import type { AcaoDaPeca, AvisoDaPeca, Lugar, NaConversaDe, Peca, QuemPede } from './peca';
import { ACOES_DO_PREPARO, AVISOS_DO_PREPARO, FERRAMENTA_DO_PREPARO, PECA_DO_PREPARO } from './preparo';
import { ACOES_DE_FORA, AVISOS_DE_FORA, FERRAMENTA_DE_FORA, PECA_DAS_SUGESTOES } from './sugestoes';

// AS PEÇAS DO MISTER — a lista de todas, e as frases que são iguais em qualquer uma. O Mister liga cada lista sua aqui uma vez; peça nova entra só
// neste arquivo, com o arquivo dela. Sem a chave de uma peça, a regra, a consulta, as ações e os avisos dela não existem.
//
// As listas do Mister leem isto ao nascer. Por isso o arquivo de cada peça só usa, da área dela, nomes de um arquivo sem volta para o Mister
// (`preparo.nomes.ts`): um `import` do serviço da área aqui deixa uma das pontas vazia, conforme quem carrega primeiro.

export const PECAS = { preparo: PECA_DO_PREPARO, camera: PECA_DA_CAMERA, ia: PECA_DA_IA, entregador: PECA_DO_DE_FORA, lixo: PECA_DO_LIXO, sugestoes: PECA_DAS_SUGESTOES } as const satisfies Record<string, Peca>;
export type IdDaPeca = keyof typeof PECAS;
export const IDS_DAS_PECAS = Object.keys(PECAS) as IdDaPeca[];
const TODAS: readonly Peca[] = Object.values(PECAS);
const existe = (p: Peca, c: NaConversaDe): boolean => (c.tudo || p.ligada()) && (p.existe?.(c) ?? true);

// ─── A conversa ──────────────────────────────────────────────────────────────

export const FERRAMENTAS_DAS_PECAS = [FERRAMENTA_DO_PREPARO, FERRAMENTA_DA_CAMERA, FERRAMENTA_DA_IA, FERRAMENTA_DO_DE_FORA, FERRAMENTA_DO_LIXO, FERRAMENTA_DE_FORA] as const;
export type FerramentaDaPeca = (typeof FERRAMENTAS_DAS_PECAS)[number];
const DE_QUAL_FERRAMENTA: Record<FerramentaDaPeca, IdDaPeca> = { [FERRAMENTA_DO_PREPARO]: 'preparo', [FERRAMENTA_DA_CAMERA]: 'camera', [FERRAMENTA_DA_IA]: 'ia', [FERRAMENTA_DO_DE_FORA]: 'entregador', [FERRAMENTA_DO_LIXO]: 'lixo', [FERRAMENTA_DE_FORA]: 'sugestoes' };
export const ehFerramentaDaPeca = (n: unknown): n is FerramentaDaPeca => (FERRAMENTAS_DAS_PECAS as readonly unknown[]).includes(n);
export const pecaDaFerramenta = (n: FerramentaDaPeca): IdDaPeca => DE_QUAL_FERRAMENTA[n];
/** A tela do que se perguntou. */
export const lugarDaConsulta = (id: IdDaPeca, pedido: Record<string, unknown>): Lugar => (PECAS[id] as Peca).lugarDe?.(pedido) ?? PECAS[id];

export const REGRAS_DAS_PECAS = TODAS.flatMap((p) => p.regras);
export const REGRA_DAS_PECAS = REGRAS_DAS_PECAS.map((r) => r.texto).join('');
type Definicao = { name: FerramentaDaPeca; description: string; input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false } };
export const definicoesDasPecas = (loja: unknown, c: NaConversaDe): Definicao[] => TODAS.filter((p) => existe(p, c)).map((p) => p.definicao(loja, c) as Definicao);
/** As que esta conversa não vê. */
export const ferramentasForaDaConversa = (c: NaConversaDe): FerramentaDaPeca[] => FERRAMENTAS_DAS_PECAS.filter((f) => !existe(PECAS[DE_QUAL_FERRAMENTA[f]], c));
/** O que a IA lê junto de uma foto (`mister-midia.service.ts`). */
export const notasDaFoto = (): string[] => TODAS.flatMap((p) => p.naFoto?.() ?? []);

// ─── As ações ────────────────────────────────────────────────────────────────

export const ACOES_DAS_PECAS = [...ACOES_DO_PREPARO, ...ACOES_DA_CAMERA, ...ACOES_DA_IA, ...ACOES_DO_DE_FORA, ...ACOES_DO_LIXO, ...ACOES_DE_FORA] as const;
export type AcaoDasPecas = (typeof ACOES_DAS_PECAS)[number];
export const ehAcaoDaPeca = (a: unknown): a is AcaoDasPecas => (ACOES_DAS_PECAS as readonly unknown[]).includes(a);
const DA_ACAO = new Map<string, { peca: IdDaPeca; acao: AcaoDaPeca }>(IDS_DAS_PECAS.flatMap((id) => Object.entries((PECAS[id] as Peca).acoes).map(([a, acao]) => [a, { peca: id, acao }] as const)));
export const pecaDaAcao = (a: AcaoDasPecas): IdDaPeca => DA_ACAO.get(a)!.peca;
export const acaoDaPeca = (a: AcaoDasPecas): AcaoDaPeca => DA_ACAO.get(a)!.acao;
export const acaoLigada = (a: AcaoDasPecas): boolean => (acaoDaPeca(a).ligada ?? PECAS[pecaDaAcao(a)].ligada)();

/** A que só existe para o presidente. */
export const acaoReservada = (a: unknown): boolean => ehAcaoDaPeca(a) && !!acaoDaPeca(a).soDoPresidente;
/** A que pede o PIN: só na página, com o pedido inteiro à vista. Áudio não vale. */
export const assinaNaPagina = (a: unknown): boolean => ehAcaoDaPeca(a) && acaoDaPeca(a).nivel === 'pin';
/** Os campos de `propor_acao`, e as ações que entram na lista dela. */
export const acoesNaConversa = (c: NaConversaDe): AcaoDasPecas[] => ACOES_DAS_PECAS.filter((a) => (c.tudo || acaoLigada(a)) && (c.presidente || !acaoReservada(a)));
export const camposDasPecas = (c: NaConversaDe): Record<string, unknown> => Object.assign({}, ...TODAS.filter((p) => existe(p, c)).map((p) => p.campos(c)));
export const todasAsPecasLigadas = (): boolean => ACOES_DAS_PECAS.every(acaoLigada);

export const DEFINICOES_DAS_PECAS = Object.fromEntries(ACOES_DAS_PECAS.map((id) => [id, { id, nivel: acaoDaPeca(id).nivel, permissao: 'pecas', prazoMin: acaoDaPeca(id).prazoMin, nome: acaoDaPeca(id).nome }])) as {
  [A in AcaoDasPecas]: { id: A; nivel: 'botao' | 'pin'; permissao: 'pecas'; prazoMin: number; nome: string };
};
export const podeNaPeca = (q: QuemPede, a: string): boolean => ehAcaoDaPeca(a) && acaoDaPeca(a).pode(q);
export const semAcessoNaPeca = (a: AcaoDasPecas): { erro: string; motivo?: MotivoDaFerramenta } =>
  acaoReservada(a) ? { erro: TEXTOS_DAS_PECAS.naoExiste } : { erro: acaoDaPeca(a).semAcesso ?? PECAS[pecaDaAcao(a)].semAcesso, motivo: motivoDoPerfil(acaoDaPeca(a).quemPode) };
/** O motivo de uma recusa da área, como a conversa o recebe. Sem motivo: a recusa é só uma pergunta que falta fazer. */
export function motivoDaPeca(r: SemPronto, p: Peca, lugar: Lugar = p): MotivoDaFerramenta | undefined {
  if (!r.porque) return undefined;
  if (r.porque === 'perfil') return motivoDoPerfil(r.quemPode ?? p.quemVe);
  return { motivo: r.porque, caminhos: r.caminhos ?? [`fazer pela tela, em ${lugar.onde}`] };
}
export const areasDasAcoes = (): Record<AcaoDasPecas, Area> => Object.fromEntries(ACOES_DAS_PECAS.map((a) => [a, acaoDaPeca(a).area])) as Record<AcaoDasPecas, Area>;

export interface ParametrosDaPeca { acao: AcaoDasPecas }
/** O que foi ditado se confere com a situação de agora, no serviço da área. Na proposta só entra o já conferido. */
export const conferirPeca = (acao: AcaoDasPecas): { parametros: ParametrosDaPeca; resumo: string } => ({ parametros: { acao }, resumo: '' });

export const botoesDaPeca = (a: AcaoDasPecas): { autorizar: string; naoAgora: string } => ({ autorizar: acaoDaPeca(a).autorizar, naoAgora: acaoDaPeca(a).naoAgora });
export const sigaDaPeca = (a: AcaoDasPecas): string => acaoDaPeca(a).siga;
export const comecouNaPeca = (a: AcaoDasPecas): string => acaoDaPeca(a).comecou;
export const recusadaNaPeca = (a: AcaoDasPecas): string => acaoDaPeca(a).recusada;

export interface PropostaDaPeca { parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId: string | null }
/** Os nomes de `quemPediu` e `resumoGuardado` (`mister-pedido.ts`): o desfecho vai também a quem pediu. */
const deQuemPediu = (q: ProntoPeloMister['quemPediu']): Record<string, unknown> => (q ? { pedidaPor: q.id, pedidaPorNome: q.nome, resumoDoPedido: q.oQue, ...(q.negado ? { pedidoNegado: true } : {}) } : {});
export const preparadaNaPeca = (acao: AcaoDasPecas, p: ProntoPeloMister): PropostaDaPeca => ({
  parametros: { acao, titulo: p.titulo, linhas: p.linhas, lojaId: p.lojaId, ditado: p.ditado, ...deQuemPediu(p.quemPediu) },
  resumo: [comPonto(p.titulo), ...p.linhas].join('\n'),
  alvo: `${p.alvo}:${p.lojaId ?? 'empresa'}`,
  unidadeId: p.lojaId,
});
const prazoDito = (min: number): string => (min === 60 ? '1 hora' : min % 60 === 0 && min > 60 ? `${min / 60} horas` : `${min} minutos`);
export const perguntaDaPeca = (a: AcaoDasPecas, resumo: string): string => `${resumo}\n\n${acaoDaPeca(a).pergunta} A pergunta vale por ${prazoDito(acaoDaPeca(a).prazoMin)}.`;
/** Com botões, o WhatsApp corta em 1.024 letras. O que a pessoa autoriza tem de aparecer inteiro (V125). */
export const cabeNaMensagem = (a: AcaoDasPecas, resumo: string): boolean => perguntaDaPeca(a, resumo).length <= 1000;

/** O cartão de Mister › Para você, que só quem pediu vê. */
export function apresentacaoDaPeca(p: { procedimento: string; parametros?: unknown }): { titulo: string; itens: string[]; detalhe: null; valor: null; botao: string } | null {
  const d = (p.parametros ?? {}) as { titulo?: unknown; linhas?: unknown };
  if (!ehAcaoDaPeca(p.procedimento) || !d.titulo || !Array.isArray(d.linhas)) return null;
  return { titulo: `${String(d.titulo)}?`, itens: d.linhas.map(String), detalhe: null, valor: null, botao: acaoDaPeca(p.procedimento).autorizar };
}

// ─── As frases ───────────────────────────────────────────────────────────────

export const lugarDaAcao = (a: AcaoDasPecas): Lugar => acaoDaPeca(a).lugar ?? PECAS[pecaDaAcao(a)];
const ondeDa = (a: AcaoDasPecas): string => lugarDaAcao(a).onde;
export const ondeConferirNaPeca = (a: unknown): string => (ehAcaoDaPeca(a) ? ondeDa(a) : 'Mister › Para você');
export const falhouNaPeca = (a: unknown): string => `algo falhou no meio. Confira em ${ondeConferirNaPeca(a)} antes de pedir de novo.`;
/** O que a auditoria da empresa guarda do desfecho: cada tela tem a trilha dela. */
export const naAuditoriaDaPeca = (a: unknown): string => `O que mudou está em ${ondeConferirNaPeca(a)}.`;
/** "Não deu: …": o motivo da tela (V131), começando em minúscula. */
export const motivoDaRecusaDaPeca = (m: unknown): string => minuscula(comPonto(deFora(String(m ?? ''), 400).trim() || 'O Regem recusou. Nada foi feito'));

export const TEXTOS_DAS_PECAS = {
  naoExiste: 'Essa ação não existe. As ações são as da lista de propor_acao.',
  pedeOPin: 'Para isto, falta confirmar o PIN: o link vai logo depois desta resposta. Diga isso em uma frase.',
  naoLi: (onde: string): string => `Não consegui ler agora. Diga isso à pessoa, e que está tudo em ${onde}.`,
  naoPreparei: (onde: string): string => `Não consegui preparar agora. Diga isso à pessoa, e que nada foi feito: ela também pode fazer na tela, em ${onde}.`,
  semBotao: (a: AcaoDasPecas): string => `Pela conexão por QR Code, o WhatsApp não tem os botões. Isto se faz na tela, em ${ondeDa(a)}. O que você tem a dizer sobre o assunto, diga do mesmo jeito.`,
  comprido: (onde: string): string => `Isto não cabe numa mensagem com botões, e a pessoa tem de ver tudo o que autoriza. Diga que se faz pela tela, em ${onde}, ou por partes.`,
  noPlano: (a: AcaoDasPecas): string => `${acaoDaPeca(a).nome} vai num pedido à parte, com os botões dele. Proponha os outros passos sem ele.`,
  // As de baixo saem depois de "Não deu:".
  desligado: 'isto não está disponível agora. Nada foi feito.',
  perdeuOAcesso: 'o seu perfil não faz mais isso. Nada foi feito.',
} as const;

// ─── Os avisos ───────────────────────────────────────────────────────────────

export const TIPOS_DAS_PECAS = [...AVISOS_DO_PREPARO, ...AVISOS_DA_CAMERA, ...AVISOS_DA_IA, ...AVISOS_DO_DE_FORA, ...AVISOS_DO_LIXO, ...AVISOS_DE_FORA] as const;
export type TipoDasPecas = (typeof TIPOS_DAS_PECAS)[number];
export const ehAvisoDaPeca = (t: unknown): t is TipoDasPecas => (TIPOS_DAS_PECAS as readonly unknown[]).includes(t);
const DO_AVISO = new Map<string, { peca: IdDaPeca; aviso: AvisoDaPeca }>(IDS_DAS_PECAS.flatMap((id) => Object.entries((PECAS[id] as Peca).avisos).map(([t, aviso]) => [t, { peca: id, aviso }] as const)));
export const pecaDoAviso = (t: TipoDasPecas): IdDaPeca => DO_AVISO.get(t)!.peca;
export const avisoDaPeca = (t: TipoDasPecas): AvisoDaPeca => DO_AVISO.get(t)!.aviso;
export const lugarDoAviso = (t: TipoDasPecas): Lugar => avisoDaPeca(t).lugar ?? PECAS[pecaDoAviso(t)];
export const avisoDaPecaLigado = (t: TipoDasPecas): boolean => (avisoDaPeca(t).ligada ?? PECAS[pecaDoAviso(t)].ligada)();
export const destinosDaPeca = (t: TipoDasPecas): ('presidente' | 'gerente')[] => [...avisoDaPeca(t).aceita] as ('presidente' | 'gerente')[];
export const areasDosAvisos = (): Record<TipoDasPecas, Area> => Object.fromEntries(TIPOS_DAS_PECAS.map((t) => [t, avisoDaPeca(t).area])) as Record<TipoDasPecas, Area>;
/** O perfil de agora, como a rota da tela pede, e o que a área reservou ao presidente. A loja, cada um confere por si. */
export const pecaPodeIrA = (a: { tipo: string; dados?: any }, q: QuemPede): boolean =>
  !ehAvisoDaPeca(a.tipo) || (avisoDaPeca(a.tipo).aceita.includes(q.nivel as never) && avisoDaPeca(a.tipo).pode(q) && (a.dados?.soPresidente !== true || q.nivel === 'presidente'));
