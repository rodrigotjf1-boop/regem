import { ONDE_FICA } from '../saude-trabalho/frases-da-saude';
import type { OQueViu } from './mister-midia.regras';

// A FOTO DO LUGAR DE UM ACIDENTE, PELA CONVERSA (fase SS4). Depois de abrir ou completar uma ficha pelo Mister, a foto que a pessoa manda vira a pergunta
// "guardo na ficha?", com os botões. Nenhuma IA vê a foto, e ela só é guardada no toque.

export const PREFIXO_DA_FOTO = 'sstf:';
/** Por quanto tempo, depois de mexer na ficha, a foto que chega é dela. */
export const MIN_ESPERANDO_A_FOTO = 60;
/** Quantas podem esperar o toque ao mesmo tempo. A ficha guarda menos do que isso. */
export const FOTOS_NA_ESPERA = 10;

/** O número da foto no WhatsApp e o resumo do conteúdo: no toque ela é pega de novo, e só entra se for a mesma. */
export interface FotoNaEspera {
  midia: string;
  sha256: string;
}

type Botao = { id: string; titulo: string };
export const botoesDaFoto = (proposta: string, qual: number): Botao[] => [
  { id: `${PREFIXO_DA_FOTO}guardar:${proposta}:${qual}`, titulo: 'Guardar no caso' }, { id: `${PREFIXO_DA_FOTO}nao:${proposta}:${qual}`, titulo: 'Não é do caso' },
];
const BOTAO = new RegExp(`^${PREFIXO_DA_FOTO}(guardar|nao):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\\d)$`, 'i');
export function lerBotaoDaFoto(id: string): { guardar: boolean; proposta: string; qual: number } | null {
  const m = BOTAO.exec(id);
  return m && { guardar: m[1].toLowerCase() === 'guardar', proposta: m[2].toLowerCase(), qual: Number(m[3]) };
}

/** Quem escreve junto que é a nota, o boleto ou a lista não está falando do acidente: a foto segue o caminho de sempre. */
const OUTRA_COISA =
  /\b(?:notas?|boletos?|cupo(?:m|ns)|faturas?|contas? de (?:luz|energia|agua|gas|internet)|guias?|comprovantes?|recibos?|listas?|pedidos?|orcamentos?|contratos?|alvaras?|licencas?|precos?|cardapios?|estoque|pix)\b/;
export const falaDeOutraCoisa = (legenda: string | null | undefined): boolean => OUTRA_COISA.test(String(legenda ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());

const NA_TELA = `${ONDE_FICA.equipe.texto}, na parte Acidentes`;
/** `deQuem` nulo: a versão que fica na conversa guardada, e a de quem ainda deve o PIN. */
export const perguntaDaFoto = (deQuem: string | null): string =>
  `Guardo esta foto na ficha do acidente?${deQuem ? `\nDe quem: ${deQuem}` : ''}\n\nSó entra a foto do lugar, sem ninguém nela. O papel do médico não entra.`;
export const TEXTOS_DA_FOTO = {
  outraCoisa: 'Certo, não guardei. Se a foto era para outra coisa, mande de novo, que eu olho.',
  naoEspera: `Esta foto não espera mais resposta. Mande de novo, ou ponha na ficha pela tela, em ${NA_TELA}.`,
  naoChegou: `Não consegui pegar a foto no WhatsApp, e ela não foi guardada. Mande de novo, ou ponha na ficha pela tela, em ${NA_TELA}.`,
  demais: `Há muitas fotos esperando o seu toque. Responda às de cima, ou ponha as outras na ficha pela tela, em ${NA_TELA}.`,
  semAcesso: 'O seu perfil não abre mais esta ficha. A foto não foi guardada.',
  falhou: `Não consegui cuidar da foto agora, e ela não foi guardada. Mande de novo em instantes, ou ponha na ficha pela tela, em ${NA_TELA}.`,
} as const;

/** O que vai à IA junto do que a pessoa escreveu com a foto: a pergunta já foi, e da foto nada segue. */
export const NOTA_DA_FOTO: { nota: string; visto: OQueViu } = {
  nota:
    'O Regem já respondeu a esta foto: perguntou, com botões, se guarda na ficha do acidente. Você não viu a foto: não fale do que aparece nela, nem diga que ela foi guardada. ' +
    'Responda só ao que a pessoa escreveu junto. Se ela não pediu nada, diga só para tocar em "Guardar no caso".',
  visto: { resumo: 'uma foto para a ficha do acidente', descricao: 'Ninguém leu esta foto. O Regem já perguntou se guarda.', financeiro: false },
};
