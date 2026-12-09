// O RECADO DO CLIENTE À ENTREGA NA TELA DA LOJA (F2b da Q9 — `mockups/regem-chat-ponte-como-whatsapp.html`, vista "Na loja",
// aprovado pelo dono em 09/12/2026 com as recomendadas). Confere:
//   1) as regras de `src/lib/recado-da-entrega.ts`: os recados de cada pedido na ordem em que o cliente falou, o som só para o
//      recado que a tela não tinha (a primeira leitura não toca), a leitura que falha guarda a última lista (V37) e os recados
//      do "Quem leva?" na ordem dos pedidos;
//   2) a MESMA forma nos dois lados (V74): os campos do `RecadoNaLoja` da tela e os do servidor
//      (`backend/src/modules/ponte-chat/recados-da-entrega.service.ts`), e os caminhos que a tela chama contra as rotas;
//   3) o Painel: o leitor próprio na releitura de 15 s e no sinal `entrega:recado` (o servidor repassa), a leitura mais nova
//      (V64), o "Visto", o aviso de "sem conexão" e o recado no "Quem leva?".
// Uso: npm run check:recado-da-entrega
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const backend = join(aqui, '..', '..', 'backend', 'src');
const ler = (...p) => readFileSync(join(src, ...p), 'utf8');
const doServidor = (...p) => readFileSync(join(backend, ...p), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'check-recado-da-entrega-'));

const transpilar = (texto) =>
  ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  writeFileSync(join(tmp, 'recado-da-entrega.mjs'), transpilar(ler('lib', 'recado-da-entrega.ts')));
  const R = await import(pathToFileURL(join(tmp, 'recado-da-entrega.mjs')).href);
  const rec = (id, pedidoId, criadoEm, o = {}) => ({ id, pedidoId, numero: '4821', canal: 'ifood', texto: `recado ${id}`, querFalar: false, criadoEm, ...o });
  const a1 = rec('a1', 'p1', '2026-12-09T23:11:00.000Z');
  const a2 = rec('a2', 'p1', '2026-12-09T23:05:00.000Z');
  const b1 = rec('b1', 'p2', '2026-12-09T23:20:00.000Z', { canal: '99food', querFalar: true });

  caso('1 · os recados de cada pedido, o mais antigo primeiro (a ordem em que o cliente falou)', () => {
    const m = R.recadosPorPedido([a1, b1, a2]);
    assert.deepEqual([...m.keys()].sort(), ['p1', 'p2']);
    assert.deepEqual(m.get('p1').map((r) => r.id), ['a2', 'a1']);
    assert.deepEqual(m.get('p2').map((r) => r.id), ['b1']);
    assert.equal(R.recadosPorPedido([]).size, 0);
    // mesmo instante: desempate pelo id (ordem total — V168)
    const x = rec('x', 'p3', '2026-12-09T23:00:00.000Z');
    const w = rec('w', 'p3', '2026-12-09T23:00:00.000Z');
    assert.deepEqual(R.recadosPorPedido([x, w]).get('p3').map((r) => r.id), ['w', 'x']);
  });

  caso('1 · o som: a primeira leitura não toca; o recado que a tela não tinha toca; o que saiu não volta a contar', () => {
    const primeira = R.recadosNovos(null, [a1, a2]);
    assert.deepEqual(primeira.novos, []);
    assert.deepEqual([...primeira.conhecidos].sort(), ['a1', 'a2']);
    const segunda = R.recadosNovos(primeira.conhecidos, [a1, a2, b1]);
    assert.deepEqual(segunda.novos.map((r) => r.id), ['b1']);
    // a1 ganhou "Visto": sai do conjunto (não cresce sem fim); b1 continua conhecido — não toca de novo
    const terceira = R.recadosNovos(segunda.conhecidos, [a2, b1]);
    assert.deepEqual(terceira.novos, []);
    assert.deepEqual([...terceira.conhecidos].sort(), ['a2', 'b1']);
    // a lista vazia lida não toca e esvazia o conjunto
    assert.deepEqual(R.recadosNovos(terceira.conhecidos, []), { novos: [], conhecidos: new Set() });
  });

  caso('1 · a leitura que falha guarda a última lista e diz "não li" (V37); a lida troca a lista inteira', () => {
    const antes = [a1, b1];
    assert.deepEqual(R.recadosDepoisDaLeitura(antes, null), { recados: antes, naoLidos: true });
    assert.deepEqual(R.recadosDepoisDaLeitura(antes, { lido: false, recados: [], motivo: 'sem nuvem' }), { recados: antes, naoLidos: true });
    assert.deepEqual(R.recadosDepoisDaLeitura(antes, { lido: true, recados: null }), { recados: antes, naoLidos: true });
    assert.deepEqual(R.recadosDepoisDaLeitura(antes, { lido: true, recados: [a2] }), { recados: [a2], naoLidos: false });
    assert.deepEqual(R.recadosDepoisDaLeitura(antes, { lido: true, recados: [] }), { recados: [], naoLidos: false });
    // a cópia: mexer na lista devolvida não mexe na anterior
    const r = R.recadosDepoisDaLeitura(antes, null);
    r.recados.pop();
    assert.equal(antes.length, 2);
  });

  caso('1 · o "Quem leva?": os recados dos pedidos escolhidos, na ordem dos pedidos', () => {
    assert.deepEqual(R.recadosDosPedidos([a1, b1, a2], ['p2', 'p1']).map((r) => r.id), ['b1', 'a2', 'a1']);
    assert.deepEqual(R.recadosDosPedidos([a1, b1], ['p9']), []);
  });

  // ── 2) a mesma forma nos dois lados (V74) ──
  const campos = (texto, rotulo) => {
    const m = texto.match(/export type RecadoNaLoja = \{([\s\S]*?)\n\};/);
    assert.ok(m, `${rotulo}: o tipo RecadoNaLoja sumiu`);
    return [...m[1].matchAll(/^\s*([a-zA-Z]+)\??:/gm)].map((x) => x[1]).sort();
  };
  const servico = doServidor('modules', 'ponte-chat', 'recados-da-entrega.service.ts');
  caso('2 · os campos do recado são os mesmos na tela e no servidor (e o servidor monta todos na linha)', () => {
    const daTela = campos(ler('lib', 'recado-da-entrega.ts'), 'tela');
    const doBack = campos(servico, 'servidor');
    assert.deepEqual(daTela, ['canal', 'criadoEm', 'id', 'numero', 'pedidoId', 'querFalar', 'texto']);
    assert.deepEqual(daTela, doBack);
    const linha = servico.match(/export function recadoDaLinha[\s\S]*?\n\}/);
    assert.ok(linha, 'recadoDaLinha sumiu do servidor');
    for (const c of doBack) assert.match(linha[0], new RegExp(`\\b${c}:`), `a linha do servidor não monta "${c}"`);
  });

  caso('2 · os caminhos que a tela chama são as rotas do servidor; o sinal do tempo real é repassado à tela', () => {
    const api = ler('lib', 'api.ts');
    assert.match(api, /recadosDaEntrega: \([^)]*\)[^=]*=> req\('\/delivery\/recados-da-entrega'\)/);
    assert.match(api, /req\(`\/delivery\/recados-da-entrega\/\$\{encodeURIComponent\(id\)\}\/visto`, \{ method: 'POST', body: '\{\}' \}\)/);
    const ctrl = doServidor('modules', 'ponte-chat', 'recados-da-entrega.controller.ts');
    assert.match(ctrl, /@Controller\('delivery'\)/);
    assert.match(ctrl, /@Get\('recados-da-entrega'\)/);
    assert.match(ctrl, /@Post\('recados-da-entrega\/:id\/visto'\)/);
    // o "Visto" da tela vai sem campo (o servidor recusa campo a mais — V158)
    assert.match(servico, /export function conferirCorpoDoVisto/);
    const gateway = doServidor('modules', 'realtime', 'realtime.gateway.ts');
    assert.match(gateway, /@OnEvent\('entrega\.recado'\)/);
    assert.match(gateway, /'entrega:recado'/);
  });

  // ── 3) o Painel ──
  const pagina = ler('app', 'delivery', 'page.tsx');
  caso('3 · o Painel: leitor próprio na releitura de 15 s e no sinal, só a leitura mais nova pinta (V64)', () => {
    assert.match(pagina, /const lerRecados = useRef\(soAMaisNova\(\)\)\.current;/);
    assert.match(pagina, /const reload = useCallback\(async \(\) => \{\s*relerRecados\(\);/, 'a releitura de 15 s não lê os recados');
    assert.match(pagina, /ouvirComoGestor\(\{ 'entrega:recado': \(\) => relerRecados\(\) \}\)/, 'o sinal do recado não relê os recados');
    assert.match(pagina, /recadosDepoisDaLeitura\(recadosRef\.current, r\)/);
    assert.match(pagina, /recadosNovos\(conhecidosRef\.current, d\.recados\)/);
    // a leitura que falha não derruba o painel (o erro da leitura vira "não li")
    assert.match(pagina, /api\.recadosDaEntrega\(\)\.catch\(\(\) => null\)/);
    // as oito leituras do quadro seguem as mesmas (o check:desempenho-delivery conta)
    assert.doesNotMatch(ler('lib', 'leituras-do-painel.ts'), /recado/i);
  });

  caso('3 · o Painel: o recado debaixo da linha nas duas listas, com o "Visto"; o aviso de sem conexão; o "Quem leva?"', () => {
    assert.equal((pagina.match(/recados=\{recadosDoPedido\}/g) ?? []).length, 2, 'as duas listas recebem os recados');
    assert.equal((pagina.match(/onVisto=\{marcarRecadoVisto\}/g) ?? []).length, 2);
    assert.match(pagina, /<Fragment key=\{p\.id\}>/, 'a linha da tabela e a do recado sem a chave no Fragment');
    assert.match(pagina, /<td colSpan=\{nCols\}/);
    assert.match(pagina, /data-recados-nao-lidos/);
    assert.match(pagina, /api\.vistoNoRecado\(id\)/);
    assert.match(pagina, /recados=\{recadosDosPedidos\(recados, quemLeva\.map/);
    const dialogo = ler('components', 'delivery', 'quem-leva-dialogo.tsx');
    assert.match(dialogo, /data-recados-no-quem-leva/);
    assert.doesNotMatch(dialogo, /aoVisto=/, 'o "Quem leva?" só mostra — o "Visto" fica no Painel');
    const bloco = ler('components', 'delivery', 'recado-da-entrega.tsx');
    // a hora no fuso da operação, nunca no do aparelho (V46)
    assert.match(bloco, /horaDe\(recado\.criadoEm\)/);
    assert.doesNotMatch(bloco, /toLocale/);
    // o texto quebra a linha: nunca alarga a tabela (V45)
    assert.match(bloco, /\[overflow-wrap:anywhere\]/);
  });

  console.log(`check:recado-da-entrega — ${n} conferências ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
