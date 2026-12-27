import { emReais } from '../fiscal-conferencia/fiscal-conferencia.textos';
import type { GuiaNaTela } from './agenda-na-tela';
import { fraseDoVencimento, nomeNaMensagem, ONDE_FICA_A_AGENDA } from './agenda.textos';
import { diaEscrito } from './datas-das-obrigacoes';
import type { Obrigacao } from './obrigacao-da-agenda';
import { OBRIGACOES } from './obrigacoes';

// A GUIA, COMO O MISTER A CONTA NA CONVERSA (fase O3): funções puras. O nome, a data, o valor e o que bate saem da mesma conferência da tela:
// a IA lê o papel, e quem escreve o que ele diz é o Regem.

/** O que a conversa usa da guia, como a tela a mostra. */
export type GuiaNaConversa = Pick<GuiaNaTela, 'situacao' | 'confere' | 'titulo' | 'texto' | 'valorCentavos' | 'vencimento' | 'temCodigo' | 'temPix'>;

/** O que falta para pagar com o que ficou guardado. */
const comoSePaga = (o: Obrigacao, g: GuiaNaConversa): string =>
  OBRIGACOES[o.tipo].soPix
    ? ` Ela só se paga por Pix${g.temPix ? ', e o copia e cola está guardado.' : '. O copia e cola não ficou guardado: use o que está na guia.'}`
    : g.temCodigo || g.temPix ? '' : ' O código de barras não ficou guardado: ele está na guia.';

/** `comBotoes` falso (a conexão por QR Code): a frase diz onde se lança. */
export function fraseDaGuia(o: Obrigacao, g: GuiaNaConversa, comBotoes: boolean): string {
  const valor = emReais(g.valorCentavos as number);
  // A que não bate pode ser de outro mês ou de outra empresa: o nome da obrigação não entra.
  if (g.situacao === 'chegou' && g.confere !== 'confere') return `Li a guia que você mandou, de ${valor}. ${g.titulo}.\n\n${g.texto}`;
  const li = `Li a guia: ${nomeNaMensagem(o)}, ${valor}.`;
  if (g.situacao === 'segurada_nas_contas') return `${li} Ela está segurada em Financeiro › Contas a pagar, e é lá que você libera ou descarta.`;
  if (g.situacao !== 'chegou') return `${li} Ela já está em Financeiro › Contas a pagar${g.situacao === 'paga' ? ', e consta como paga' : ''}. Nada foi lançado de novo.`;
  const outroDia = g.vencimento && g.vencimento !== o.vence && g.vencimento !== o.daRegra.naRegra ? ` Nesta guia, o vencimento é ${diaEscrito(g.vencimento)}.` : '';
  return [
    `${li} ${fraseDoVencimento(o, o.hoje)}${outroDia}${comoSePaga(o, g)}`,
    `${g.titulo}. ${g.texto}`,
    comBotoes ? 'Lanço nas contas a pagar?' : `Para lançar, abra ${ONDE_FICA_A_AGENDA}. Lá ele pede o seu PIN de aprovação.`,
  ].join('\n\n');
}

/** Depois do PIN certo. `jaEstava`: a conta já estava em Contas a pagar, e a guia foi ligada a ela. */
export function fraseDoLancamento(o: Obrigacao, g: { vencimento: string; temPix: boolean; jaEstava: boolean }): string {
  const onde = g.jaEstava ? 'já estava em Contas a pagar, e agora está ligada à agenda' : 'está em Contas a pagar';
  const doPix = OBRIGACOES[o.tipo].soPix && g.temPix ? ` O Pix copia e cola está na guia, em ${ONDE_FICA_A_AGENDA}.` : '';
  return `A guia ${onde}: ${nomeNaMensagem(o)}, com o vencimento ${diaEscrito(g.vencimento)}. Lançar não paga: quem paga é você, no banco.${doPix}`;
}
