// A linha à parte do montador: recebe a entrada, monta e devolve o resultado numa mensagem. O otimizador ocupa a CPU sem devolver a
// vez; aqui ele não segura as outras requisições da API. Quem chama (`montador-na-outra-linha.ts`) controla o prazo e encerra.
import { parentPort, workerData } from 'node:worker_threads';
import { montarEscala, type EntradaDoMontador } from './montador-da-escala';

if (parentPort) {
  const porta = parentPort;
  montarEscala(workerData as EntradaDoMontador)
    .then((resultado) => porta.postMessage({ resultado }))
    .catch((e: unknown) => porta.postMessage({ erro: e instanceof Error ? (e.stack ?? e.message) : String(e) }));
}
