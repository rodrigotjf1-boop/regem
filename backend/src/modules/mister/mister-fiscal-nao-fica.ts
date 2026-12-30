import { fiscalizacaoLigada } from '../../common/fiscalizacao-ligada';
import { falaDoFiscal } from '../fiscalizacao/ditado-do-fiscal';

/**
 * O QUE SE FALA DO FISCAL NÃO FICA COM O MISTER (fase QF4 de "Quando o fiscal chega"). O que vale fica em Vencimentos › Fiscalização: a visita, que a loja vê, e o papel,
 * que só o presidente abre (QF-11). Fora dali, a frase que fala do fiscal ou do que ele deixou não vira anotação da memória, exemplo do que ele aprendeu nem lembrança
 * de conversa antiga: a memória da empresa vai à conversa de todos, e o que alguém acha dele não se guarda em lugar nenhum. Com a peça desligada, nada muda.
 */
export const contaDoFiscal = (texto: string | null | undefined): boolean => fiscalizacaoLigada() && falaDoFiscal(texto);
