// SÓ PARA SPECS — o roteiro de tela (`frontend/roteiros/conciliacao.mjs`) responde no lugar do servidor com o que estes serviços devolveram
// de verdade, guardado em `conciliacao-respostas.json` (ERR-1919). A spec com Postgres confere que cada resposta guardada tem os mesmos
// campos da de agora: o campo que mudar no servidor reprova aqui, e não na tela da loja. Para gravar tudo de novo, a spec inteira com
// GRAVAR_RESPOSTAS=1 e TEST_PG_URL: `npm run test:rapido -- src/modules/conciliacao/conciliacao-pg.spec.ts`.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

const ARQUIVO = join(__dirname, '../../../../frontend/roteiros/conciliacao-respostas.json');
const GRAVANDO = process.env.GRAVAR_RESPOSTAS === '1';
const guardadas: Record<string, any> = GRAVANDO ? {} : JSON.parse(readFileSync(ARQUIVO, 'utf8'));

/** Os ids nascem outros a cada rodada: no arquivo, cada um é um número, na ordem em que aparece. */
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ids = new Map<string, string>();
const comIdsFixos = (resposta: unknown): any =>
  JSON.parse(
    JSON.stringify(resposta).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => {
      if (!ids.has(id)) ids.set(id, uuid(ids.size + 1));
      return ids.get(id)!;
    }),
  );

/** Os itens de uma lista num só: cada campo com o que o primeiro item que o preenche trouxer. */
const molde = (itens: any[]): any => {
  const ditos = itens.filter((i) => i !== null);
  if (typeof ditos[0] !== 'object') return ditos[0] ?? null;
  const campos: Record<string, any> = {};
  for (const item of ditos) for (const [campo, valor] of Object.entries(item)) campos[campo] ??= valor;
  return campos;
};
const tipo = (v: any): string => (Array.isArray(v) ? 'lista' : typeof v);

/** Os campos que só um dos lados tem, ou que mudaram de tipo. O que está vazio (`null`, lista sem itens) não diz nada. */
const diferencas = (guardada: any, agora: any, onde = 'resposta'): string[] => {
  if (guardada === undefined || agora === undefined) return [`${onde}: só na ${agora === undefined ? 'guardada' : 'de agora'}`];
  if (guardada === null || agora === null) return [];
  if (tipo(guardada) !== tipo(agora)) return [`${onde}: era ${tipo(guardada)}, agora é ${tipo(agora)}`];
  if (Array.isArray(guardada)) return guardada.length && agora.length ? diferencas(molde(guardada), molde(agora), `${onde}[]`) : [];
  if (typeof guardada !== 'object') return [];
  return [...new Set([...Object.keys(guardada), ...Object.keys(agora)])].flatMap((campo) => diferencas(guardada[campo], agora[campo], `${onde}.${campo}`));
};

export function doRoteiro(nome: string, resposta: unknown): void {
  const agora = comIdsFixos(resposta);
  if (!GRAVANDO) return expect([nome, diferencas(guardadas[nome], agora)]).toEqual([nome, []]);
  guardadas[nome] = agora;
  const linhas = Object.entries(guardadas).map(([n, r]) => `${JSON.stringify(n)}: ${JSON.stringify(r)}`);
  writeFileSync(ARQUIVO, `{\n${linhas.join(',\n')}\n}\n`);
}

/** Uma recusa como a tela a recebe: o código do HTTP e o corpo. */
export const recusado = (pedido: Promise<unknown>): Promise<Record<string, unknown>> =>
  pedido.then(
    () => {
      throw new Error('passou, e era para ser recusado');
    },
    (e) => ({ status: e.getStatus(), ...e.getResponse() }),
  );
