import { deFora } from '../governo/governo.textos';
import { diaComSemana, plural } from '../saude-trabalho/frases-da-saude';
import type { ExameNaConversa, ExamePedido } from '../saude-trabalho/saude-pelo-mister.service';
import type { PedidoMandado } from '../saude-trabalho/saude-trabalho-clinica.service';
import { pedeEsteEnviar } from './mister-compras';
import { SIGA_DO_EXAME } from './mister-saude-ferramentas';
import type { Resposta } from './mister.regras';

// "ENVIAR 12": O PEDIDO DE HORÁRIO À CLÍNICA NA CONVERSA COM O MISTER (fase SS4; SST-6). Regras puras; quem faz é o `MisterSaudeClinicaService`.
//
//  • O Regem não manda nada sozinho. Ele mostra a mensagem inteira; a pessoa digita a frase, e o WhatsApp dela abre com o texto e o contato da clínica.
//  • O número é o da mensagem, da mesma conta da tela. As compras também usam "enviar" e um número: a frase responde à última que a pediu.

export const PROCEDIMENTO_DO_EXAME = 'marcar_exame_na_clinica';
export const ehDoExame = (procedimento: unknown): boolean => procedimento === PROCEDIMENTO_DO_EXAME;
/** Quanto tempo a mensagem mostrada espera a frase. */
export const PRAZO_DA_FRASE_MIN = 120;

/** O que a pessoa viu: é isto, e só isto, que a frase confirma. Sem os nomes, que estão no cadastro. */
export interface PropostaDoExame {
  colaboradorId: string;
  nivel: string;
  loja: string | null;
  numero: number;
  /** O que ela digita: "enviar 12". */
  frase: string;
  pedido: ExamePedido;
  resumo: string;
}

/**
 * A última mensagem do Mister que pediu este "enviar" é a da clínica? As compras e a conferência fiscal também usam a frase; a minha sempre diz que é um
 * exame, na clínica. Sem cópia de nenhuma, não se adivinha.
 */
export function fuiEuQuePedi(doMaisNovo: readonly string[], numero: number): boolean {
  const ultimo = doMaisNovo.find((t) => pedeEsteEnviar(t, [numero]));
  return ultimo !== undefined && /\bexames?\b/i.test(ultimo) && /\bclínica\b/i.test(ultimo);
}

/** De quem e para que dia, como a IA mandou. Sem nomes, são os que estão vencendo. */
export const oExameDito = (en: Readonly<Record<string, unknown>>): [quem: string[], dia: string] => [
  (Array.isArray(en.examesDeQuem) ? en.examesDeQuem : [en.examesDeQuem]).map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, 20), String(en.diaDoExame ?? '').trim(),
];

// ─── A mensagem mostrada ─────────────────────────────────────────────────────

const daTela = (t: string): string => deFora(t, 120);
const quantas = (n: number): string => plural(n, 'pessoa', 'pessoas');
const COMO_MANDAR: Record<'whatsapp' | 'email', { por: string; depois: string }> = {
  whatsapp: { por: 'pelo WhatsApp', depois: 'Respondo com o botão que abre o seu WhatsApp já com este texto, e você aperta enviar.' },
  email: { por: 'por e-mail', depois: 'Respondo com o endereço da clínica, para você mandar do seu e-mail.' },
};

/** `antes`: por que a pessoa está vendo de novo. `memoria`: o que fica da conversa, sem os nomes. */
export function mensagemDoExame({ tela }: Pick<ExameNaConversa, 'tela'>, quantasPessoas: number, antes: string | null): { texto: string; memoria: string; chave: string } {
  const { numero, clinica, confirma } = tela;
  const { por, depois } = COMO_MANDAR[clinica!.porOnde];
  const texto = [antes, `*Exame na clínica: mensagem ${numero}*`, `Vai para ${daTela(clinica!.nome)}, ${por}:`, tela.mensagem, tela.dica, `Para mandar, digite *${confirma}*. ${depois}`].filter(Boolean).join('\n\n');
  return {
    texto, chave: 'exame-na-clinica',
    memoria: `Mostrei a mensagem ${numero} à clínica, para marcar o exame de ${quantas(quantasPessoas)}. Ainda não foi. Para mandar, a pessoa digita "${confirma}".`,
  };
}

/** O que a IA recebe: que a mensagem está abaixo, de quem é e para quando. O texto e a frase de mandar são da mensagem do Regem. */
export const exameMostrado = ({ tela, quem }: ExameNaConversa): Record<string, unknown> => ({
  mostrada: true, numero: tela.numero, clinica: daTela(tela.clinica!.nome), exameDe: quem.map(daTela), paraODia: diaComSemana(tela.dia, tela.de), siga: SIGA_DO_EXAME,
});

export const propostaDoExame = (e: { colaboradorId: string; nivel: string }, loja: string | null, { pedido, tela }: ExameNaConversa): PropostaDoExame => ({
  colaboradorId: e.colaboradorId, nivel: e.nivel, loja, numero: tela.numero, frase: tela.confirma, pedido,
  resumo: `Pedir à clínica o exame de ${quantas(pedido.pessoas.length)}, para ${diaComSemana(tela.dia, tela.de)}. É a mensagem ${tela.numero}.`,
});

// ─── As frases ───────────────────────────────────────────────────────────────

/** O que diz a frase de mandar diz também "exame" e "clínica": é por aí que o "enviar 12" seguinte volta para cá. */
const digite = (frase: string): string => `Para mandar o pedido de exame à clínica, digite "${frase}" aqui na conversa.`;
export const TEXTOS_DO_EXAME = {
  mudou: 'Mudou desde que eu mostrei. Confira como está agora:',
  confira: 'Já faz um tempo que eu mostrei. Confira de novo antes de mandar:',
  digite: (frase: string): string => `Botão não manda esta mensagem. ${digite(frase)}`,
  naoAchei: 'Não achei mais essa mensagem à clínica. Peça para eu mostrar de novo. Nada foi mandado.',
  semAcesso: 'O seu perfil não cuida mais da saúde e segurança. Nada foi mandado.',
  desligado: 'A saúde e segurança não está disponível agora. Nada foi mandado.',
  emAndamento: 'Já há uma mensagem à clínica sendo preparada. Diga para a pessoa pedir de novo daqui a pouco.',
  falhou: 'Não deu agora no Regem. Nada foi mandado: tente daqui a pouco, ou em Pessoas › Saúde e segurança.',
} as const;

/** O cartão de Mister › Para você, enquanto espera a frase. */
export const esperaAFraseDoExame = (par: Partial<PropostaDoExame> | null | undefined): string =>
  [par?.resumo ?? 'Pedir o exame à clínica.', digite(par?.frase ?? 'enviar')].join('\n');

// ─── Depois da frase ─────────────────────────────────────────────────────────

/** O endereço comprido não cabe num botão do WhatsApp: vai escrito. */
const MAIOR_NO_BOTAO = 2000;
/**
 * O que a pessoa recebe para mandar. O WhatsApp da clínica abre por um botão. O e-mail não abre de dentro da conversa: vai o endereço e o assunto, e o texto é
 * o que ela acabou de ver.
 */
export function prontaParaIr({ feito, abrir }: Pick<PedidoMandado, 'feito' | 'abrir'>, numero: number): Resposta {
  const email = /^mailto:([^?]+)\?(.*)$/s.exec(abrir);
  if (email) {
    const assunto = new URLSearchParams(email[2]).get('subject');
    return { texto: `Mensagem ${numero} pronta. Falta você mandar do seu e-mail: copie o texto que eu mostrei e mande para ${email[1]}${assunto ? `, com o assunto "${assunto}"` : ''}.` };
  }
  return abrir.length <= MAIOR_NO_BOTAO ? { texto: feito, link: { titulo: 'Abrir o WhatsApp', url: abrir } } : { texto: `${feito}\n\n${abrir}` };
}
