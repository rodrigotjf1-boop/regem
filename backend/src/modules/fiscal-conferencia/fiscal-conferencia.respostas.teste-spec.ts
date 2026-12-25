// SÓ PARA SPECS — o roteiro de tela (`frontend/roteiros/conferencia-fiscal.mjs`) responde no lugar do servidor com o que estes serviços
// devolveram de verdade. Quem grava e confere é a `fiscal-conferencia-pg.spec.ts`; o motor é o de todos os roteiros.
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';

export const doRoteiro = respostasDoRoteiro('conferencia-fiscal-respostas.json');
