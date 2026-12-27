import * as fs from 'fs';
import * as path from 'path';

const PROTOTIPO = path.join(__dirname, '..', '..', '..', '..', 'mockups', 'regem-dados-da-loja.html');

/**
 * SÓ PARA AS SPECS: roda o PRÓPRIO script do protótipo (`mockups/regem-dados-da-loja.html`) e devolve o que se pedir dele — os pedidos, as datas, a
 * ordem, as frases —, sem copiar número nenhum. Só os trechos que fazem conta e texto: nada ali toca na página.
 */
export function noDesenho<T>(devolve: string): T {
  const script = /<script>([\s\S]*?)<\/script>/.exec(fs.readFileSync(PROTOTIPO, 'utf8'))?.[1] ?? '';
  const trecho = (de: string, ate: string): string => {
    const [ini, fim] = [script.indexOf(de), script.indexOf(ate)];
    if (ini < 0 || fim < ini) throw new Error('o script do protótipo mudou de forma: a prova por ele precisa ser refeita');
    return script.slice(ini, fim);
  };
  const contas = trecho("var HOJE = '", '/* O que a gerente da Loja Centro faz');
  const gaveta = trecho('function topoPed(p)', 'var ENV = {');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function(`${contas}\n${gaveta}\nreturn ${devolve};`)() as T;
}
