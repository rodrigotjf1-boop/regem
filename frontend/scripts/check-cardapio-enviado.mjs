// O CARDÁPIO EM IMAGENS PELO BOTÃO DA CAIXA DE CONVERSAS (PC-3, pedido do dono de 11/12/2026). Confere:
//   1) a mensagem de `src/lib/cardapio-enviado.ts`: em imagens (com a quantidade e, num cardápio enorme, o que ficou só no
//      link), o PDF de reserva, singular e plural, e a resposta antiga sem `forma` (= PDF);
//   2) a MESMA forma nos dois lados (V74): os campos que a tela lê (`forma`, `imagens`, `fora`, `itens`) são os que o
//      `enviarCardapio` do servidor devolve (`whatsapp-provedor.service.ts`);
//   3) Delivery › WhatsApp usa a mensagem e o botão não fala mais em PDF.
// Uso: npm run check:cardapio-enviado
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
const tmp = mkdtempSync(join(tmpdir(), 'check-cardapio-enviado-'));

const transpilar = (texto) =>
  ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  writeFileSync(join(tmp, 'cardapio-enviado.mjs'), transpilar(ler('lib', 'cardapio-enviado.ts')));
  const C = await import(pathToFileURL(join(tmp, 'cardapio-enviado.mjs')).href);

  caso('em imagens: quantas imagens e quantos itens', () => {
    assert.equal(C.textoDoCardapioEnviado({ ok: true, itens: 69, forma: 'imagem', imagens: 2, fora: 0 }), 'Cardápio enviado em 2 imagens (69 itens).');
    assert.equal(C.textoDoCardapioEnviado({ itens: 1, forma: 'imagem', imagens: 1, fora: 0 }), 'Cardápio enviado em 1 imagem (1 item).');
  });

  caso('cardápio enorme: o que não coube fica só no link, e a tela diz', () => {
    assert.equal(
      C.textoDoCardapioEnviado({ itens: 219, forma: 'imagem', imagens: 3, fora: 195 }),
      'Cardápio enviado em 3 imagens (219 itens). 195 ficaram só no link do cardápio.',
    );
    assert.equal(
      C.textoDoCardapioEnviado({ itens: 80, forma: 'imagem', imagens: 3, fora: 1 }),
      'Cardápio enviado em 3 imagens (80 itens). 1 ficou só no link do cardápio.',
    );
  });

  caso('o PDF de reserva, e a resposta sem `forma` (servidor de antes) também é PDF', () => {
    assert.equal(C.textoDoCardapioEnviado({ ok: true, itens: 12, forma: 'pdf' }), 'Cardápio enviado em PDF (12 itens).');
    assert.equal(C.textoDoCardapioEnviado({ ok: true, itens: 12 }), 'Cardápio enviado em PDF (12 itens).');
    assert.equal(C.textoDoCardapioEnviado(null), 'Cardápio enviado em PDF (0 itens).');
  });

  caso('V74: os campos que a tela lê são os que o servidor devolve', () => {
    const s = doServidor('modules', 'whatsapp', 'whatsapp-provedor.service.ts');
    const corpo = s.slice(s.indexOf('async enviarCardapio('), s.indexOf('private async folhasDoCardapio('));
    assert.ok(corpo.length > 100, 'enviarCardapio do servidor não achado');
    assert.match(corpo, /forma:\s*'imagem'\s*as const,\s*imagens,\s*fora:\s*folhas\.fora/);
    assert.match(corpo, /itens:\s*folhas\.itens/);
    assert.equal((corpo.match(/forma:\s*'pdf'\s*as const/g) ?? []).length, 2, 'as duas vias do PDF dizem forma: pdf');
    for (const campo of ['forma', 'imagens', 'fora', 'itens']) assert.match(ler('lib', 'cardapio-enviado.ts'), new RegExp(`\\b${campo}\\?:`));
  });

  caso('Delivery › WhatsApp usa a mensagem; o botão não promete PDF', () => {
    const p = ler('app', 'whatsapp', 'page.tsx');
    assert.match(p, /toast\.success\(textoDoCardapioEnviado\(r\)\)/);
    assert.doesNotMatch(p, /Cardápio enviado \(/);
    assert.match(p, /title="Enviar o cardápio em imagens para este contato"/);
  });

  console.log(`check:cardapio-enviado — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
