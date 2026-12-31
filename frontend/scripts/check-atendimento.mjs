// Confere o Atendimento contra o ERR-514 (17/11/2026): as linhas "ThrottlerException: Too Many Requests" empilhadas no caso.
//  1. As peças IRMÃS do caso (a decisão, a conversa e os detalhes, em components/atendimento/limpo) têm chaves DIFERENTES. Com a
//     mesma chave (`key={c.id}` em seis delas), o React perdia a cópia antiga sem desmontá-la quando uma peça aparecia ou sumia:
//     ela ficava na tela congelada e o relógio dela seguia lendo o servidor — até o 429 da rede inteira.
//  2. As peças do caso que leem sozinhas param com a aba escondida (o limite do servidor é por rede).
//  3. O cliente da API troca o 429 por uma frase em português (o texto cru do servidor ia para a tela).
// Uso: npm run check:atendimento
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const ler = (p) => readFileSync(join(src, p), 'utf8').replace(/\r\n/g, '\n');

// Onde moram as peças do caso na tela limpa, e quantas com chave cada arquivo tem no mínimo.
const LIMPO = 'components/atendimento/limpo';
const PECAS_DO_CASO = [
  ['decisao-do-caso.tsx', 8],
  ['conversa-escolhida.tsx', 5],
  ['gaveta-dos-detalhes.tsx', 2],
];

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log(`  ✓ ${nome}`);
};

caso('as peças irmãs do caso têm chaves diferentes (sem `key={c.id}` repetido)', () => {
  // a chave é um texto com crase (`chat-${c.id}`) OU uma expressão sem chaves (c.id)
  const chavesDe = (texto) => [...texto.matchAll(/\bkey=\{(`[^`]*`|[^{}]+)\}/g)].map((m) => m[1].trim());
  const chaves = [];
  for (const [arq, minimo] of PECAS_DO_CASO) {
    const daqui = chavesDe(ler(`${LIMPO}/${arq}`));
    assert.ok(daqui.length >= minimo, `${arq}: esperava as chaves das peças do caso (achei ${daqui.length})`);
    chaves.push(...daqui);
  }
  // Uma chave só em TODO o caso, e não só dentro de cada arquivo: a peça que muda de um para o outro continua protegida.
  const repetidas = chaves.filter((k, i) => chaves.indexOf(k) !== i);
  assert.deepEqual(repetidas, [], `chave repetida entre as peças do caso: ${[...new Set(repetidas)].join(', ')}`);
  // E em nenhuma peça da tela o id do caso sozinho, nem na página.
  const daTela = ['app/atendimento/page.tsx', ...readdirSync(join(src, LIMPO)).filter((a) => a.endsWith('.tsx')).map((a) => `${LIMPO}/${a}`)];
  for (const arq of daTela)
    for (const k of chavesDe(ler(arq)))
      assert.doesNotMatch(k, /^(c|caso)\??\.id$/, `${arq}: peça do caso com \`key={${k}}\` puro: use um prefixo da peça (\`chat-\${c.id}\`)`);
});

caso('as leituras automáticas do caso param com a aba escondida', () => {
  for (const arq of ['chat-da-plataforma.tsx', 'avisar-o-entregador.tsx', 'conversa-do-caso.tsx', 'conversa-do-instagram.tsx', 'conversa-do-messenger.tsx']) {
    const t = ler(`components/atendimento/${arq}`);
    const relogios = [...t.matchAll(/setInterval\(([\s\S]*?)\},? *\d[\d_]*\)/g)].map((m) => m[1]);
    assert.ok(relogios.length > 0, `${arq}: não achei o relógio de leitura`);
    for (const r of relogios) assert.match(r, /document\.visibilityState === 'visible'/, `${arq}: o relógio lê com a aba escondida`);
  }
});

caso('o cliente da API troca o 429 por uma frase em português, nos três caminhos', () => {
  const api = ler('lib/api.ts');
  assert.match(api, /export const MSG_MUITAS_CHAMADAS = '[^']+'/);
  // Cada um dos três caminhos gerais trata o 429 dentro do próprio corpo (do nome da função até a próxima `async function`
  // ou o fim do arquivo). Outros caminhos que leem a API à parte (o PDF do link do Mister) podem tratar também: não conta.
  for (const nome of ['reqAparelho', 'req', 'pub']) {
    const inicio = api.search(new RegExp(`async function ${nome}\\(`));
    assert.ok(inicio >= 0, `não achei o caminho ${nome}`);
    const resto = api.slice(inicio + 1);
    const fim = resto.search(/\nasync function |\nexport const api = /);
    const corpo = fim >= 0 ? resto.slice(0, fim) : resto;
    assert.match(corpo, /if \(res\.status === 429\) throw muitasChamadas\(\);/, `o caminho ${nome} não troca o 429 pela frase`);
  }
});

console.log(`\ncheck:atendimento — ${n} grupos de casos, todos certos.`);
