// Montar a escala fora da linha principal da API (V106): um `worker_thread` por montagem, no máximo duas ao mesmo tempo no processo,
// e o prazo total por fora — se o otimizador não devolver, a linha é encerrada e a resposta é "o tempo acabou", nunca uma espera.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { EntradaDoMontador, ResultadoDoMontador } from './montador-da-escala';

/** O prazo do otimizador e a folga para ele encerrar sozinho antes de a linha ser derrubada. */
export const PRAZO_DA_MONTAGEM_MS = 20_000;
const FOLGA_MS = 3_000;
const MAX_AO_MESMO_TEMPO = 2;
/** Quem espera a vez mais do que isto desiste: a pessoa está na frente da tela. */
export const ESPERA_DA_VEZ_MS = 40_000;

let rodando = 0;
const fila: { entrar: () => void; vence: NodeJS.Timeout }[] = [];

/** A vez de rodar. Falso: esperou demais. */
function pegarAVez(esperaMs: number): Promise<boolean> {
  if (rodando < MAX_AO_MESMO_TEMPO) {
    rodando++;
    return Promise.resolve(true);
  }
  return new Promise((ok) => {
    const lugar = {
      entrar: () => {
        clearTimeout(lugar.vence);
        ok(true);
      },
      vence: setTimeout(() => {
        fila.splice(fila.indexOf(lugar), 1);
        ok(false);
      }, esperaMs),
    };
    fila.push(lugar);
  });
}
/** Passa a vez ao próximo da fila (a conta não muda) ou devolve o lugar. */
function devolverAVez(): void {
  const proximo = fila.shift();
  if (proximo) proximo.entrar();
  else rodando--;
}

/** Compilado (`dist`), o `.js` ao lado; em teste e no `start:dev` com ts-node, o `.ts` pelo registro do ts-node. */
function arquivoDaLinha(): { arquivo: string; execArgv: string[] } {
  const js = join(__dirname, 'montador.worker.js');
  if (existsSync(js)) return { arquivo: js, execArgv: [] };
  return { arquivo: join(__dirname, 'montador.worker.ts'), execArgv: ['-r', 'ts-node/register/transpile-only'] };
}

export type RespostaDaLinha = { resultado: ResultadoDoMontador } | { erro: string };

export async function montarNaOutraLinha(entrada: EntradaDoMontador, opcoes: { esperaMs?: number; folgaMs?: number } = {}): Promise<RespostaDaLinha> {
  if (!(await pegarAVez(opcoes.esperaMs ?? ESPERA_DA_VEZ_MS))) return { resultado: { situacao: 'sem_tempo' } };
  try {
    return await rodar(entrada, opcoes.folgaMs ?? FOLGA_MS);
  } finally {
    devolverAVez();
  }
}

function rodar(entrada: EntradaDoMontador, folgaMs: number): Promise<RespostaDaLinha> {
  const { arquivo, execArgv } = arquivoDaLinha();
  return new Promise((ok) => {
    const linha = new Worker(arquivo, { workerData: entrada, execArgv, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    const fim = (r: RespostaDaLinha) => {
      clearTimeout(relogio);
      // Encerra antes de devolver a vez: duas montagens são duas linhas, nunca três.
      linha.removeAllListeners();
      linha.on('error', () => undefined);
      void linha.terminate().then(
        () => ok(r),
        () => ok(r),
      );
    };
    const relogio = setTimeout(() => fim({ resultado: { situacao: 'sem_tempo' } }), entrada.prazoMs + folgaMs);
    linha.once('message', (m: RespostaDaLinha) => fim(m));
    linha.once('error', (e) => fim({ erro: e instanceof Error ? (e.stack ?? e.message) : String(e) }));
    linha.once('exit', (codigo) => fim({ erro: `a linha do montador saiu sozinha (código ${codigo})` }));
  });
}
