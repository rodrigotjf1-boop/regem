import type { EnvioAoTrabalhador } from '../convocacao/envio-ao-trabalhador';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { ONDE, primeiroNome } from '../prazos-pessoas/textos';
import { diaBr, minuscula, noDia, nomes, ONDE_FICA } from './frases-da-saude';
import { proximaNomeacao } from './contas-da-loja';
import { O_QUE_ELA_FAZ } from './loja-na-tela';
import { esperaPorEla } from './pessoa-na-tela';
import { LICAO_DE_HOJE, LICOES, PALAVRAS_DO_TREINO, type ComoConfirma } from './regras-da-saude';
import type { EntregaLida, NomeadaLida, PessoaLida, TreinoLido } from './saude-trabalho.leitura';

// O QUE SÓ A PRÓPRIA PESSOA CONFIRMA: o que aparece no celular dela, a mensagem que a chama e o que a loja fica sabendo do envio. Sem banco.
//
// Ninguém confirma no lugar de ninguém: o link da página vai só para o telefone do cadastro, e a tela de quem pediu nunca o recebe. Quem
// entra no Regem vê o mesmo em Tarefas.

// ─── O que aparece para ela ──────────────────────────────────────────────────

export interface ItemParaConfirmar {
  que: 'treino' | 'entrega' | 'nomeacao' | 'aviso';
  id: string;
  titulo: string;
  texto: string;
  /** O que ler antes de confirmar. Nula: não há texto. */
  licao: readonly string[] | null;
  botao: string;
}

function doTreino(t: TreinoLido, hoje: string): ItemParaConfirmar {
  const { nome, de } = PALAVRAS_DO_TREINO[t.treino];
  if (t.como === 'leitura')
    return { que: 'treino', id: t.id, titulo: nome, texto: 'Leia antes do próximo turno. No fim, toque em "Li e entendi".', licao: LICOES[t.licao ?? LICAO_DE_HOJE], botao: 'Li e entendi' };
  return { que: 'treino', id: t.id, titulo: `Treino ${de}`, texto: `Feito ${noDia(t.dia!, hoje)}, com ${t.ensinou}.`, licao: null, botao: 'Fiz este treino' };
}
function daEntrega(e: EntregaLida, hoje: string): ItemParaConfirmar {
  const texto = [`Entregue ${noDia(e.dia, hoje)}`, e.quantidade > 1 ? `${e.quantidade} unidades` : '', e.ca ? `CA ${e.ca}` : ''].filter(Boolean).join('. ');
  return { que: 'entrega', id: e.id, titulo: e.peca, texto: `${texto}.`, licao: null, botao: 'Recebi' };
}

function daNomeacao({ id, de }: NomeadaLida, loja: string): ItemParaConfirmar {
  return {
    que: 'nomeacao', id, titulo: 'Você é a pessoa da prevenção', texto: `${loja} nomeou você, de ${diaBr(de)} a ${diaBr(proximaNomeacao(null, de).ate)}.`, licao: O_QUE_ELA_FAZ,
    botao: 'Li e entendi',
  };
}

/** O aviso do mural que a loja lembrou. Só se confirma a leitura: o Regem não pergunta mais nada sobre ele. */
export const doAviso = ({ id, titulo, corpo }: { id: string; titulo: string; corpo: string }): ItemParaConfirmar => ({
  que: 'aviso', id, titulo, texto: 'Está no mural da loja.', licao: [corpo], botao: 'Li o aviso',
});

export function itensParaConfirmar(x: Pick<PessoaLida, 'treinos' | 'entregas' | 'nomeada' | 'loja'>, confirma: ComoConfirma): ItemParaConfirmar[] {
  const { treinos, entregas, nomeada } = esperaPorEla(x, confirma);
  return [...treinos.map((t) => doTreino(t, x.loja.hoje)), ...entregas.map((e) => daEntrega(e, x.loja.hoje)), ...(nomeada ? [daNomeacao(nomeada, x.loja.nome)] : [])];
}

// ─── A mensagem que a chama ──────────────────────────────────────────────────

/** Até quantas coisas a mensagem escreve pelo nome. */
const PELO_NOME = 6;
export const TEXTO_DO_EXTINTOR = 'texto do extintor';

/** Como cada coisa se chama na mensagem. */
export const coisasDaMensagem = ({ treinos, entregas, nomeada }: ReturnType<typeof esperaPorEla>): string[] => [
  ...treinos.map((t) => (t.como === 'leitura' ? TEXTO_DO_EXTINTOR : `treino ${PALAVRAS_DO_TREINO[t.treino].de}`)), ...entregas.map((e) => minuscula(e.peca)),
  ...(nomeada ? ['nomeação da prevenção de acidentes'] : []),
];

/** Uma linha só: a Meta recusa quebra de linha dentro do modelo. */
export function avisoParaOCelular(nome: string, coisas: readonly string[]): string {
  const quem = deFora(primeiroNome(nome));
  if (coisas.length === 1 && coisas[0] === TEXTO_DO_EXTINTOR) return `${quem}, leia o texto do extintor antes do próximo turno e, no fim, toque em "Li e entendi".`;
  return `${quem}, falta você confirmar: ${nomes(coisas.map((c) => deFora(c)), PELO_NOME)}. Confirme só o que for verdade.`;
}
/** Nas 24 horas depois de a pessoa escrever para a loja: o texto livre, com o link dela. */
export const textoParaOCelular = (loja: string, aviso: string, link: string): string => `📋 ${loja} avisa:\n${aviso}\nÉ no link abaixo.\n${link}`;
/** Fora delas, o modelo aprovado é o da convocação, que termina em "Seus turnos estão no link abaixo.": a página é a mesma. */
export const avisoNoModelo = (aviso: string): string => `${aviso} É na mesma página dos seus turnos.`;

// ─── O que a loja fica sabendo do envio ──────────────────────────────────────

export interface ComoFoiOEnvio {
  /** A mensagem saiu agora. */
  mandou: boolean;
  feito: string;
}

const EM_TAREFAS = 'Quem entra no Regem também confirma em Tarefas';

/** O segundo toque não pede outra: a página dela já mostra tudo o que falta. Se a primeira chegou, daqui não dá para saber. */
export const jaPediAgora = (nome: string): ComoFoiOEnvio => ({
  mandou: false, feito: `Já pedi uma mensagem para o celular de ${nome} há menos de 2 minutos. Tudo o que falta está na mesma página.`,
});

export function comoFoiOEnvio(nome: string, { resultado, porque }: Pick<EnvioAoTrabalhador, 'resultado' | 'porque'>): ComoFoiOEnvio {
  const naoSaiu = (motivo: string, saida: string): ComoFoiOEnvio => ({ mandou: false, feito: `Não saiu: ${motivo}. ${saida}` });
  switch (resultado) {
    case 'enviado': return { mandou: true, feito: `Mandado para o celular de ${nome}.` };
    case 'sem_telefone': return naoSaiu(`${nome} não tem um celular no cadastro`, `Ponha o número em ${ONDE.colaboradores.texto}. ${EM_TAREFAS}.`);
    case 'equipe_na_conversa': return naoSaiu(`alguém da equipe está na conversa com ${nome} agora`, 'Mande de novo daqui a pouco.');
    case 'fora_da_janela': return naoSaiu(`a Meta ainda não liberou a mensagem, e ${nome} não escreveu para a loja nas últimas 24 horas`, `Mande de novo amanhã. ${EM_TAREFAS}.`);
    case 'sem_modelo':
      return naoSaiu(
        porque === 'qr' ? 'o WhatsApp da loja é por QR Code, e por ele o Regem não começa conversa' : 'a loja não tem o WhatsApp oficial ligado ao Regem',
        `${EM_TAREFAS}. Para os outros, dá para assinar no papel: o presidente muda em ${ONDE_FICA.ajustes.texto}.`,
      );
    case 'falhou': return { mandou: false, feito: `O WhatsApp da loja não confirmou o envio. Pergunte a ${nome} se chegou, antes de mandar de novo.` };
  }
}
/** Com certeza não saiu: o link que ninguém recebeu é apagado, e dá para mandar de novo na hora. */
export const naoSaiuComCerteza = (resultado: EnvioAoTrabalhador['resultado']): boolean => resultado !== 'enviado' && resultado !== 'falhou';
