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
  // As câmeras, o vazamento, a folha e a cópia; e a gaveta do pedido, que vem logo depois deles no script.
  const telas = trecho('var ACERTO = {', 'var ENV = {');
  const textos = trecho('var TX = {', 'function montarDlg(o) {');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function(`${contas}\n${telas}\n${textos}\nreturn ${devolve};`)() as T;
}

/** O que uma parte da tela escreveu, peça a peça ("k-faixa", "z-passos"…). `estado`: o que os botões do protótipo escolhem. */
export function pecasDoDesenho(desenha: 'renderCam' | 'renderVaz' | 'renderGuarda', estado: Record<string, string> = {}): Record<string, string> {
  const pecas = noDesenho<Record<string, { innerHTML?: string; textContent?: string }>>(
    `(function () { var s = {}; $ = function (id) { return s[id] = s[id] || {}; }; Object.assign(estado, ${JSON.stringify(estado)}); ${desenha}(); return s; })()`,
  );
  return Object.fromEntries(Object.entries(pecas).map(([id, e]) => [id, e.innerHTML ?? e.textContent ?? '']));
}

/** O texto que a pessoa lê: sem a referência da fonte e sem as marcas. */
export const semMarcas = (html: string): string =>
  html.replace(/<span class="ref">[^<]*<\/span>/g, '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\u00a0/g, ' ').replace(/\s+([.,])/g, '$1').replace(/\s+/g, ' ').trim();

/** Uma faixa: a cor, o título e o texto. */
export function faixaDoDesenho(html: string): { tom: string; titulo: string; texto: string } {
  const [, tom, titulo, texto] = /aviso-faixa (\w+)"><b>(.*?)<\/b><span>(.*?)<\/span>/.exec(html) ?? [];
  return { tom, titulo: semMarcas(titulo ?? ''), texto: semMarcas(texto ?? '') };
}

/** Uma lista: o nome, o detalhe e a marca (ou o botão) do lado, com a cor. */
export const listaDoDesenho = (html: string): { titulo: string; texto: string; tom: string | null; marca: string }[] =>
  [...html.matchAll(/<li><span class="p-nome">(.*?)(?:<small>(.*?)<\/small>)?<\/span><span class="p-lado">(.*?)<\/span><\/li>|<li><span class="p-nome">(.*?)(?:<small>(.*?)<\/small>)?<\/span><span class="p-lado">(<button.*?<\/button>)<\/span><\/li>/g)].map((m) => {
    const lado = m[3] ?? m[6] ?? '';
    return { titulo: semMarcas(m[1] ?? m[4] ?? ''), texto: semMarcas(m[2] ?? m[5] ?? ''), tom: /class="chip (\w+)"/.exec(lado)?.[1] ?? null, marca: semMarcas(lado) };
  });

/** Um quadro de rótulo e valor; a letra miúda vira a nota. */
export const quadroDoDesenho = (html: string): { rotulo: string; valor: string; nota?: string }[] =>
  [...html.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(([, r, v]) => {
    const nota = /<small>(.*?)<\/small>/.exec(v)?.[1];
    return { rotulo: semMarcas(r), valor: semMarcas(v.replace(/<small>.*?<\/small>/, '')), ...(nota ? { nota: semMarcas(nota) } : {}) };
  });
