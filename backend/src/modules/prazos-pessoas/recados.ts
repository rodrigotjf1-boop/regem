import { comoChamar } from '../fiscal-conferencia/fiscal-conferencia.telas';
import type { Periodo } from '../ponto/afastamento';
import { deFora, diaBr, diaComSemana, emReais, mesEscrito, nomes, plural } from './textos';

// OS RECADOS À CONTABILIDADE: a mensagem pronta de cada prazo, com as datas e os números do Regem. Funções puras. Nada sai sozinho: a pessoa
// lê, muda se quiser, confirma com o PIN de aprovação, e o WhatsApp dela abre com o texto. O texto que sai não é guardado: só o assunto e o
// dia.

export const ASSUNTOS_DO_RECADO = ['dados', 'renovacao', 'encerramento', 'rescisao', 'previdencia', 'piso', 'ferias', 'custo', 'convencao'] as const;
export type AssuntoDoRecado = (typeof ASSUNTOS_DO_RECADO)[number];

/** O único que não fala de ninguém. */
export const levaNomeDePessoa = (a: AssuntoDoRecado): boolean => a !== 'convencao';
export const porQuePedePin = (a: AssuntoDoRecado): string =>
  levaNomeDePessoa(a) ? 'Vai o nome de uma pessoa da equipe. Por isso pede o PIN.' : 'O recado vai em nome da loja. Por isso pede o PIN.';

/** Como o recado aparece em "o que aconteceu". */
export const NOME_DO_RECADO: Record<AssuntoDoRecado, string> = {
  dados: 'Pediu os dados à contabilidade', renovacao: 'Avisou a contabilidade da renovação', encerramento: 'Avisou a contabilidade do fim da experiência',
  rescisao: 'Cobrou a conta da rescisão da contabilidade', previdencia: 'Avisou a contabilidade dos afastamentos', piso: 'Mandou o salário e o piso à contabilidade',
  ferias: 'Avisou a contabilidade das férias', custo: 'Pediu a conta da saída à contabilidade', convencao: 'Perguntou à contabilidade qual é a convenção',
};

const TITULO: Record<AssuntoDoRecado, string> = {
  dados: 'Pedir os dados à contabilidade?', renovacao: 'Avisar a contabilidade?', encerramento: 'Avisar a contabilidade?', rescisao: 'Cobrar a contabilidade?',
  previdencia: 'Avisar a contabilidade?', piso: 'Mandar à contabilidade?', ferias: 'Avisar a contabilidade?', custo: 'Pedir a conta certa?',
  convencao: 'Confirmar com a contabilidade?',
};
/** A pergunta do diálogo, com a palavra do botão que o abriu. */
export const tituloDoRecado = (r: Recado): string => (r.assunto === 'convencao' && !r.atual ? 'Perguntar à contabilidade?' : TITULO[r.assunto]);

/** O nome de alguém na mensagem: sem nada que vire link nem formatação. */
const n = (nome: string): string => deFora(nome);

export type Recado =
  | { assunto: 'dados'; pessoa: string; falta: string }
  | { assunto: 'renovacao'; pessoa: string; entrou: string; vaiAte: string }
  | { assunto: 'encerramento'; pessoa: string; fim: string; pagarAte: string }
  | { assunto: 'rescisao'; pessoa: string; saiuEm: string; prazo: string; porque: string; seguro: string; contaChegou: boolean }
  | { assunto: 'previdencia'; pessoa: string; dias: number; quais: readonly Periodo[] }
  | { assunto: 'piso'; pessoa: string; funcao: string; salario: number; piso: number; pisoEspecial: number | null; pagamento: string; desde: string }
  | { assunto: 'ferias'; pessoa: string; comeca: string; termina: string; dias: number; periodo: { inicio: string; fim: string } | null; pagarAte: string }
  | { assunto: 'custo'; pessoa: string; dia: string }
  | { assunto: 'convencao'; atual: string | null };

function corpo(r: Recado, hoje: string): string {
  const por = (dia: string): string => diaComSemana(dia, hoje);
  switch (r.assunto) {
    case 'dados':
      return `Pode me mandar ${r.falta} de ${n(r.pessoa)}?`;
    case 'renovacao':
      return `Renovamos a experiência de ${n(r.pessoa)}, que começou em ${diaBr(r.entrou)}. Ela vai até ${diaBr(r.vaiAte)}. Pode informar o governo com estas datas?`;
    case 'encerramento':
      return `A experiência de ${n(r.pessoa)} termina em ${diaBr(r.fim)}, no dia certo, e não vamos renovar. Pode preparar a rescisão? Preciso pagar até ${por(r.pagarAte)}.`;
    case 'rescisao':
      return `${r.contaChegou ? 'Sobre a rescisão' : 'Falta a conta da rescisão'} de ${n(r.pessoa)}, que saiu em ${diaBr(r.saiuEm)}${
        r.contaChegou ? ':' : ', e a guia do FGTS.'
      } ${r.contaChegou ? 'o' : 'O'} prazo é ${diaBr(r.prazo)}. ${r.porque ? `${r.porque} ` : ''}Preciso pagar até ${por(r.seguro)}. ${
        r.contaChegou ? 'Falta alguma coisa?' : 'Consegue mandar hoje?'
      }`;
    case 'previdencia':
      return `${n(r.pessoa)} teve ${plural(r.dias, 'dia', 'dias')} de afastamento em 60: ${nomes(
        r.quais.map((p) => `${plural(p.dias, 'dia', 'dias')} a partir de ${diaBr(p.primeiroDia)}`),
        r.quais.length,
      )}. Pode conferir, pelos atestados que estão com vocês, se é caso de Previdência?`;
    case 'piso':
      return `O salário de ${n(r.pessoa)} está em ${emReais(r.salario)}, e o piso de ${deFora(r.funcao).toLocaleLowerCase('pt-BR')} na convenção é ${emReais(r.piso)}. ${
        r.pisoEspecial ? `A loja pode usar o piso especial, de ${emReais(r.pisoEspecial)}? Se não, corrija` : 'Se for este mesmo, corrija'
      } no pagamento de ${diaBr(r.pagamento)} e me diga quanto devemos desde ${mesEscrito(r.desde)}${r.desde.slice(0, 4) === hoje.slice(0, 4) ? '' : ` de ${r.desde.slice(0, 4)}`}.`;
    case 'ferias':
      return `Combinamos as férias de ${n(r.pessoa)}: de ${diaBr(r.comeca)} a ${diaBr(r.termina)}, ${plural(r.dias, 'dia', 'dias')}${
        r.periodo ? `, do período de ${diaBr(r.periodo.inicio)} a ${diaBr(r.periodo.fim)}` : ''
      }. Pode preparar o recibo? Preciso pagar até ${por(r.pagarAte)}.`;
    case 'custo':
      return `Quanto ficaria a rescisão de ${n(r.pessoa)}, sem justa causa, em ${diaBr(r.dia)}? Ainda não decidi: é só para eu saber o valor.`;
    case 'convencao':
      return `Qual convenção coletiva vale para cada loja nossa?${r.atual ? ` A que eu tenho é a ${deFora(r.atual)}.` : ''} E a loja pode usar o piso especial, se ela tiver um?`;
  }
}

/** A mensagem inteira, com o cumprimento a quem vai ler. */
export function textoDoRecado(r: Recado, contador: string | null, hoje: string): string {
  const quem = contador ? comoChamar(deFora(contador)) : null;
  return `Olá${quem ? `, ${quem}` : ''}. ${corpo(r, hoje)}`;
}
