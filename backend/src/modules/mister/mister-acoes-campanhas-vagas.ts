import { podeAcessar, type Permissoes } from '../../auth/permissoes';
import { aCampanhaDeNumero, ONDE_FICAM_AS_CAMPANHAS } from '../campanhas-com-teto/campanhas-na-conversa';
import { type ConviteMostrado, ONDE_FICAM_AS_VAGAS, oConviteEscrito, oTextoEscrito } from '../vagas-em-ordem/vagas-na-conversa';
import type { TextoMostrado } from '../vagas-em-ordem/vagas-pelo-mister.service';

// ESCREVER UMA CAMPANHA, CONVIDAR PARA A ENTREVISTA E USAR UM TEXTO DE VAGA (CV5): o que a conversa faz nestas duas áreas com um toque. Regras puras; quem
// confere e grava é o `MisterVagasService`, pelos serviços das telas.
//
//  • Cada uma mostra antes o que vai acontecer, e só isso é feito. A campanha escrita vira uma proposta, e nada sai.
//  • Convidar põe a ficha em "Entrevista" porque foi a pessoa que chamou. Aprovar, recusar, abrir vaga e avisar o banco de talentos são só da tela.
//  • O presidente e o gerente com a permissão da tela, cada um na loja dele.

export const ACOES_DAS_CAMPANHAS = ['escrever_campanha'] as const;
export const ACOES_DAS_VAGAS = ['convidar_para_entrevista', 'usar_texto_da_vaga'] as const;
export const ACOES_DE_CAMPANHA_E_VAGA = [...ACOES_DAS_CAMPANHAS, ...ACOES_DAS_VAGAS] as const;
export type AcaoDeCampanhaOuVaga = (typeof ACOES_DE_CAMPANHA_E_VAGA)[number];
export const ehDeCampanhaOuVaga = (a: unknown): a is AcaoDeCampanhaOuVaga => (ACOES_DE_CAMPANHA_E_VAGA as readonly unknown[]).includes(a);
const ehDaVaga = (a: AcaoDeCampanhaOuVaga): boolean => (ACOES_DAS_VAGAS as readonly unknown[]).includes(a);

export const DEFINICOES_DE_CAMPANHA_E_VAGA = {
  escrever_campanha: { id: 'escrever_campanha', nivel: 'botao', permissao: 'delivery', prazoMin: 60, nome: 'escrever uma campanha' },
  convidar_para_entrevista: { id: 'convidar_para_entrevista', nivel: 'botao', permissao: 'candidatos', prazoMin: 60, nome: 'convidar para a entrevista' },
  usar_texto_da_vaga: { id: 'usar_texto_da_vaga', nivel: 'botao', permissao: 'candidatos', prazoMin: 60, nome: 'mudar o texto de uma vaga' },
} as const;

/** Até 20 letras: é o que cabe no botão do WhatsApp. */
const BOTOES: Readonly<Record<AcaoDeCampanhaOuVaga, { autorizar: string; naoAgora: string }>> = {
  escrever_campanha: { autorizar: 'Guardar a proposta', naoAgora: 'Mudar o texto' },
  convidar_para_entrevista: { autorizar: 'Convidar', naoAgora: 'Agora não' },
  usar_texto_da_vaga: { autorizar: 'Usar este texto', naoAgora: 'Mudar' },
};
export const botoesDeCampanhaOuVaga = (a: AcaoDeCampanhaOuVaga): { autorizar: string; naoAgora: string } => BOTOES[a];

export interface ParametrosDeCampanhaOuVaga { acao: AcaoDeCampanhaOuVaga }
/** O que a pessoa disse se confere no serviço, com a tela de agora. Aqui não vai adiante nada do que veio. */
export const conferirCampanhaOuVaga = (acao: AcaoDeCampanhaOuVaga): { parametros: ParametrosDeCampanhaOuVaga; resumo: string } => ({ parametros: { acao }, resumo: '' });

/** A MESMA régua das rotas de cada área. */
export const veAsVagas = (e: { nivel: string; permissoes?: Permissoes | null }): boolean => e.nivel === 'presidente' || (e.nivel === 'gerente' && podeAcessar(e.permissoes ?? null, 'candidatos'));

export const ondeFica = (a: AcaoDeCampanhaOuVaga): string => (ehDaVaga(a) ? ONDE_FICAM_AS_VAGAS : ONDE_FICAM_AS_CAMPANHAS);
const oQueE = (a: AcaoDeCampanhaOuVaga): string => (a === 'escrever_campanha' ? 'A campanha se escreve' : a === 'convidar_para_entrevista' ? 'O convite se manda' : 'O texto da vaga se muda');
export const TEXTOS_DE_CAMPANHA_E_VAGA = {
  indisponivel: (a: AcaoDeCampanhaOuVaga): string => (ehDaVaga(a) ? 'As vagas em ordem ainda não estão disponíveis neste servidor.' : 'As campanhas com teto ainda não estão disponíveis neste servidor.'),
  vagasIndisponiveis: 'As vagas em ordem ainda não estão disponíveis neste servidor.',
  vagasSemAcesso: 'Este perfil não vê as fichas de candidatos.',
  naoLi: `Não consegui ler as vagas agora. Diga isso à pessoa, e que está tudo em ${ONDE_FICAM_AS_VAGAS}.`,
  comprido: 'Isso passa do que cabe numa mensagem com botões. Encurte o texto e proponha de novo, ou diga à pessoa que o texto comprido se põe na tela.',
  pedeOPin: 'Para fazer isso pela conversa, confirme antes o seu PIN: o link vai logo depois desta resposta.',
  naoPreparei: (a: AcaoDeCampanhaOuVaga): string => `Não consegui preparar agora. Diga isso à pessoa: ela também pode fazer na tela, em ${ondeFica(a)}.`,
  semBotao: (a: AcaoDeCampanhaOuVaga): string => `Pela conexão por QR Code, o WhatsApp não tem os botões. ${oQueE(a)} na tela, em ${ondeFica(a)}.`,
  noPlano: 'isto vai num pedido à parte, com os botões dele. Proponha os outros passos sem ele.',
  siga: (a: AcaoDeCampanhaOuVaga): string =>
    `Avise em uma frase que chega logo abaixo para conferir, com os botões "${BOTOES[a].autorizar}" e "${BOTOES[a].naoAgora}", e não repita o que ela traz. Nada acontece antes do toque: não diga que ${a === 'escrever_campanha' ? 'a campanha saiu nem que ficou guardada' : a === 'convidar_para_entrevista' ? 'convidou' : 'o texto mudou'}.`,
  comecou: { escrever_campanha: 'Guardando agora…', convidar_para_entrevista: 'Convidando agora…', usar_texto_da_vaga: 'Guardando agora…' } as Readonly<Record<AcaoDeCampanhaOuVaga, string>>,
  recusada: {
    escrever_campanha: 'Certo, não guardei. Me diga o que muda no texto.',
    convidar_para_entrevista: 'Certo, não convidei ninguém.',
    usar_texto_da_vaga: 'Certo, o texto da vaga continua como estava. Me diga o que muda.',
  } as Readonly<Record<AcaoDeCampanhaOuVaga, string>>,
  // As de baixo saem depois de "Não deu:".
  desligado: 'esta parte do Regem não está disponível agora. Nada foi feito.',
  venceu: 'este pedido não vale mais. Nada foi feito: peça de novo.',
  falhou: (a: AcaoDeCampanhaOuVaga): string => `algo falhou no meio. Confira em ${ondeFica(a)} antes de pedir de novo.`,
} as const;

// ─── o que a mensagem mostra ───────────────────────────────────────────────

/** O que a mensagem mostrou é o que a proposta guarda, e só isso é feito (V125). */
export interface PropostaDeCampanhaOuVaga { unidadeId: string | null; parametros: Record<string, unknown>; resumo: string; alvo: string }

export interface CampanhaEscrita { texto: string; lojaId: string | null; loja: string | null; avisos: string[] }
/** Uma campanha nova. `loja` nula: os clientes de todas as lojas. */
export function campanhaPreparada(c: CampanhaEscrita): PropostaDeCampanhaOuVaga {
  const titulo = `Guardar esta campanha como proposta, para os clientes ${c.loja ? `da ${c.loja}` : 'de todas as lojas'}`;
  const linhas = [`"${c.texto}"`, 'Nada sai agora: ela espera o presidente, com quem recebe e o custo', ...c.avisos.map((a) => `Confira: ${a}`)];
  return montada('escrever_campanha', c.lojaId, titulo, linhas, { texto: c.texto }, `${c.lojaId ?? 'todas'}:${c.texto}`);
}
export function conviteDaVaga(c: ConviteMostrado): PropostaDeCampanhaOuVaga {
  const [titulo, ...linhas] = oConviteEscrito(c).split('\n');
  // Os nomes já são os curtos: o sobrenome não vai para a conversa nem fica na proposta.
  return montada('convidar_para_entrevista', c.lojaId, titulo, linhas, { vagaId: c.vagaId, candidatoIds: c.pessoas.map((p) => p.id), mensagem: c.mensagem }, c.vagaId);
}
export function textoDaVagaPreparado(t: TextoMostrado): PropostaDeCampanhaOuVaga {
  const [titulo, ...linhas] = oTextoEscrito(t).split('\n');
  return montada('usar_texto_da_vaga', t.lojaId, titulo.replace(/:$/, ''), linhas, { vagaId: t.vagaId, vaga: t.vaga, versao: t.versao, texto: t.texto }, t.vagaId);
}
function montada(acao: AcaoDeCampanhaOuVaga, unidadeId: string | null, titulo: string, comMarca: readonly string[], fazer: Record<string, unknown>, alvo: string): PropostaDeCampanhaOuVaga {
  const linhas = comMarca.map((l) => l.replace(/^\s*•\s*/, ''));
  return { unidadeId, parametros: { acao, titulo, linhas, fazer }, resumo: [titulo, ...linhas.map((l) => (l.startsWith('"') ? l : `• ${l}`))].join('\n'), alvo };
}

const PERGUNTA: Readonly<Record<AcaoDeCampanhaOuVaga, string>> = { escrever_campanha: 'Guardo assim?', convidar_para_entrevista: 'Convido?', usar_texto_da_vaga: 'Uso este texto?' };
/** A mensagem com os botões. */
export const perguntaDeCampanhaOuVaga = (acao: AcaoDeCampanhaOuVaga, resumo: string, prazoMin: number): string =>
  `${resumo}\n\n${PERGUNTA[acao]} A pergunta vale por ${prazoMin === 60 ? '1 hora' : `${prazoMin} minutos`}.`;

/** O WhatsApp corta em 1.024 letras a mensagem com botões: a pessoa tem de ver inteiro o que vai confirmar. */
export const cabeNaMensagem = (acao: AcaoDeCampanhaOuVaga, resumo: string): boolean => perguntaDeCampanhaOuVaga(acao, resumo, DEFINICOES_DE_CAMPANHA_E_VAGA[acao].prazoMin).length <= 1000;

/** O cartão de Mister › Para você. */
export function apresentacaoDeCampanhaOuVaga(p: { procedimento: string; parametros?: unknown }): { titulo: string; itens: string[]; detalhe: null; valor: null; botao: string } | null {
  const d = (p.parametros ?? {}) as { titulo?: unknown; linhas?: unknown };
  if (!ehDeCampanhaOuVaga(p.procedimento) || !d.titulo || !Array.isArray(d.linhas)) return null;
  return { titulo: String(d.titulo).replace(/[.\s]*$/, '?'), itens: d.linhas.map(String), detalhe: null, valor: null, botao: BOTOES[p.procedimento].autorizar };
}

/** "Virou a campanha nº 3. Nada saiu ainda." O presidente sabe como a mandar; o gerente, de quem ela espera a resposta. */
export const viroUmaProposta = (numero: number, presidente: boolean): string =>
  `Virou a ${aCampanhaDeNumero(numero)}. Nada saiu ainda. ${presidente ? `Ela está em ${ONDE_FICAM_AS_CAMPANHAS}, com quem recebe e o custo. Se quiser mandar, me peça para mostrar a campanha.` : 'Quem manda é o presidente, e ela já aparece para ele.'}`;

/** O texto que a lei não deixa: o motivo e o que dá para fazer, numa frase só, para a IA contar. */
export function recusaDaLei(d: Readonly<Record<string, unknown>>): string {
  const junto = (v: unknown, antes = ''): string => {
    const t = Array.isArray(v) ? v.map(String).join(' ') : v ? String(v) : '';
    return t && `${antes}${t}${/[.!?]["”]?$/.test(t) ? '' : '.'}`;
  };
  return [junto(d.erro), junto(d.porque), junto(d.noLugar, 'No lugar: '), junto(d.comoFica, 'Como fica: '), junto(d.norma, 'A regra: '), junto(d.aVaga), junto(d.siga)].filter(Boolean).join(' ');
}

/** Na auditoria da empresa fica só onde ver: quem foi convidado é de quem abre as fichas. */
export const naAuditoriaDeCampanhaOuVaga = (a: AcaoDeCampanhaOuVaga): string => `O que foi feito está em ${ondeFica(a)}.`;
