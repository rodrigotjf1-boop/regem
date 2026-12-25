import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { RequestMethod, type Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../auth/roles.decorator';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças das provas de "nada aqui paga" (portão da AG8): as rotas de verdade de um controlador, os arquivos que um arquivo carrega, e
// quem, no Regem, move dinheiro ou fala com a rede. Tudo lido do código, sem subir o app. Quem usa: `contas-a-pagar/nada-paga.spec.ts` e
// `agenda-obrigacoes/nada-paga-nem-transmite.spec.ts`.

export const SRC = resolve(__dirname, '..');
export const curto = (arq: string) => relative(SRC, arq).replace(/\\/g, '/');

/** As rotas que o Nest registra: "MÉTODO /caminho" → quem pode (o papel do método vence o da classe). */
export function rotasDe(controladores: readonly Type<unknown>[]): Map<string, string[]> {
  const rotas = new Map<string, string[]>();
  for (const cls of controladores) {
    const base = Reflect.getMetadata(PATH_METADATA, cls) as string;
    for (const nome of Object.getOwnPropertyNames(cls.prototype)) {
      const fn = (cls.prototype as any)[nome];
      const metodo = typeof fn === 'function' ? (Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod | undefined) : undefined;
      if (metodo === undefined) continue;
      const caminho = String(Reflect.getMetadata(PATH_METADATA, fn)).replace(/^\/+|\/+$/g, '');
      rotas.set(`${RequestMethod[metodo]} /${[base, caminho].filter(Boolean).join('/')}`, Reflect.getMetadata(ROLES_KEY, fn) ?? Reflect.getMetadata(ROLES_KEY, cls));
    }
  }
  return rotas;
}

const lidos = new Map<string, { texto: string; imports: string[] }>();
/** O arquivo sem os comentários, e os arquivos do projeto que ele carrega (o `import type` não carrega nada). */
export function ler(arq: string): { texto: string; imports: string[] } {
  const ja = lidos.get(arq);
  if (ja) return ja;
  const texto = readFileSync(arq, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
  const alvos: string[] = [];
  for (const m of texto.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?[^;'"]*?from\s+['"](\.[^'"]+)['"]/g)) if (!m[1]) alvos.push(m[2]);
  for (const m of texto.matchAll(/(?:require|import)\(\s*['"](\.[^'"]+)['"]\s*\)/g)) alvos.push(m[1]);
  const imports = alvos.flatMap((alvo) => {
    const p = resolve(dirname(arq), alvo);
    const achado = [`${p}.ts`, join(p, 'index.ts'), p].find((c) => existsSync(c) && statSync(c).isFile());
    return achado ? [achado] : [];
  });
  const r = { texto, imports };
  lidos.set(arq, r);
  return r;
}

/** Todo arquivo do projeto que sobe junto com este, com o caminho por onde se chega. */
export function alcanca(partida: string): Map<string, string[]> {
  const vindo = new Map<string, string[]>([[partida, [curto(partida)]]]);
  const fila = [partida];
  while (fila.length) {
    const arq = fila.shift() as string;
    for (const b of ler(arq).imports) {
      if (vindo.has(b)) continue;
      vindo.set(b, [...(vindo.get(arq) as string[]), curto(b)]);
      fila.push(b);
    }
  }
  return vindo;
}

/** Os arquivos de uma pasta e das de dentro, sem os testes. */
export const arquivosDe = (pasta: string): string[] =>
  readdirSync(pasta, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? arquivosDe(join(pasta, d.name)) : d.name.endsWith('.ts') && !d.name.endsWith('spec.ts') ? [join(pasta, d.name)] : []));

/** Quem, no Regem, move dinheiro de verdade: cobra, devolve ou paga por um provedor. */
export const QUEM_MOVE_DINHEIRO = [
  'common/mercadopago.ts',
  'common/pagbank.ts',
  'common/erede.ts',
  'common/credencial-rede.ts',
  'modules/cardapio/adicional-pix.service.ts',
  'modules/cardapio/devolucao-pix.service.ts',
  'modules/cardapio/estorno-pix.service.ts',
  'modules/conta-do-dia/pagamento-da-conta.service.ts',
  'modules/tef/porta-do-tef.ts',
];
export const FALA_COM_A_REDE = /\bfetch\s*\(|\bfetchExterno\b|\benviarComSeguranca\b|\benviarAoDestino\b|\bbuscarUrlPublica\b|\baxios\b|\bundici\b|node:https?|\bhttps?\.request\b|child_process/;
