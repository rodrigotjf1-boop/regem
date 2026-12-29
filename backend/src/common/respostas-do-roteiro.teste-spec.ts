// SÓ PARA SPECS — as respostas de verdade que os roteiros de tela (`frontend/roteiros/`) usam no lugar do servidor.
//
// O roteiro simula a API. Para ele nunca conferir a tela contra um formato inventado (V47, ERR-1919), quem escreve o arquivo de
// respostas é a spec com Postgres do módulo: cada chamada guarda o que o serviço devolveu, e a mesma spec, em toda rodada, confere que a
// resposta guardada tem os mesmos campos da de agora. O campo que mudar no servidor reprova na spec, e não na tela da loja.
//
// Para gravar de novo, a spec inteira do módulo com GRAVAR_RESPOSTAS=1 e TEST_PG_URL. Cada arquivo é gravado por uma spec só.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

const ROTEIROS = join(__dirname, '../../../frontend/roteiros');
const GRAVANDO = process.env.GRAVAR_RESPOSTAS === '1';
const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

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
export const diferencas = (guardada: any, agora: any, onde = 'resposta'): string[] => {
  if (guardada === undefined || agora === undefined) return [`${onde}: só na ${agora === undefined ? 'guardada' : 'de agora'}`];
  if (guardada === null || agora === null) return [];
  if (tipo(guardada) !== tipo(agora)) return [`${onde}: era ${tipo(guardada)}, agora é ${tipo(agora)}`];
  if (Array.isArray(guardada)) return guardada.length && agora.length ? diferencas(molde(guardada), molde(agora), `${onde}[]`) : [];
  if (typeof guardada !== 'object') return [];
  return [...new Set([...Object.keys(guardada), ...Object.keys(agora)])].flatMap((campo) => diferencas(guardada[campo], agora[campo], `${onde}.${campo}`));
};

/** O que está guardado num arquivo, para a spec pura de quem lê o que o serviço devolve (o Mister). */
export const respostasGuardadas = (arquivo: string): Record<string, any> => JSON.parse(readFileSync(join(ROTEIROS, arquivo), 'utf8'));

/** O `doRoteiro(nome, resposta)` de um arquivo da pasta dos roteiros: grava com GRAVAR_RESPOSTAS=1; sem isso, confere os campos. */
export function respostasDoRoteiro(arquivo: string): (nome: string, resposta: unknown) => void {
  const caminho = join(ROTEIROS, arquivo);
  const guardadas: Record<string, any> = GRAVANDO ? {} : respostasGuardadas(arquivo);
  /** Os ids nascem outros a cada rodada: no arquivo, cada um é um número, na ordem em que aparece. */
  const ids = new Map<string, string>();
  const comIdsFixos = (resposta: unknown): any =>
    JSON.parse(
      JSON.stringify(resposta).replace(UUID, (id) => {
        if (!ids.has(id)) ids.set(id, `00000000-0000-4000-8000-${String(ids.size + 1).padStart(12, '0')}`);
        return ids.get(id)!;
      }),
    );

  return (nome, resposta) => {
    const agora = comIdsFixos(resposta);
    if (!GRAVANDO) return expect([nome, diferencas(guardadas[nome], agora)]).toEqual([nome, []]);
    guardadas[nome] = agora;
    const linhas = Object.entries(guardadas).map(([n, r]) => `${JSON.stringify(n)}: ${JSON.stringify(r)}`);
    writeFileSync(caminho, `{\n${linhas.join(',\n')}\n}\n`);
  };
}
