import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

// O PAPEL COMO A IMPRESSORA O RECEBE, para as specs: o conteúdo do trabalho passa pelo renderizador do servidor da loja
// (`edge/escpos.mjs`, que é ESM e roda num Node à parte). Ajudante de teste: fica fora do build e não roda sozinho.

export interface PapelPedido {
  conteudo: string;
  largura?: 58 | 80;
  linguagem?: 'escpos' | 'zpl' | 'epl';
}

/** Os bytes de cada papel, em texto (latin1). */
export function noPapel(papeis: readonly PapelPedido[]): string[] {
  const mod = join(__dirname, '..', '..', 'edge', 'escpos.mjs').replace(/\\/g, '/').replace(/^\//, '');
  const codigo = `import { renderEscpos } from 'file:///${mod}';
    const papeis = JSON.parse(process.env.PAPEIS);
    process.stdout.write(JSON.stringify(papeis.map((p) => renderEscpos(p.conteudo, p.largura ?? 80, p.linguagem).toString('latin1'))));`;
  const saida = execFileSync(process.execPath, ['--input-type=module', '-e', codigo], {
    env: { ...process.env, PAPEIS: JSON.stringify(papeis) },
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(saida.toString()) as string[];
}

const ESC = String.fromCharCode(0x1b);
const GS = String.fromCharCode(0x1d);
const COMANDOS = new RegExp(`${ESC}(?:@|[a-zA-Z!].)|${GS}(?:V.{1,2}|[a-zA-Z!].)`, 'gs');

/** As linhas de texto do papel de bobina, sem os comandos da impressora. */
export const linhasDoPapel = (bytes: string): string[] =>
  bytes
    .replace(COMANDOS, '')
    .split('\n')
    .map((l) => l.replace(/[^\x20-\x7e]/g, '').trimEnd())
    .filter((l) => l.trim());
