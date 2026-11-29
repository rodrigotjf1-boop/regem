// O pedido AGENDADO nas listas da loja (teste do dono, 29/11/2026: "ela tem que aparecer em retirada mesmo agendada para
// somente 20 horas?" — o cartão dizia "Em preparo", com o "Avisar pronto", desde o aceite). Confere:
//   1) a regra pura `src/lib/agendado-aguarda.ts`: "Agendado · começa HH:MM" até o começo do preparo; o Pix que ainda não
//      entrou; a hora no fuso da operação;
//   2) o painel do Delivery, a Retirada / Encomendas e a agenda das Encomendas usam a MESMA regra; a Retirada mostra o
//      "Agendado", esconde o "Avisar pronto" do que aguarda e não oferece "Aceitar" ao pedido que espera o Pix; a agenda
//      mostra o nome do cliente.
// Uso: npm run check:agendado
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

// ── 1) a regra ──────────────────────────────────────────────────────────────────────────────────────────────────
const tmp = mkdtempSync(join(tmpdir(), 'check-agendado-'));
writeFileSync(
  join(tmp, 'agendado-aguarda.mjs'),
  ts.transpileModule(readFileSync(join(src, 'lib', 'agendado-aguarda.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const { aguardaAgendado, horaDe, rotuloDoAgendado, esperaPagamentoOnline } = await import(
  pathToFileURL(join(tmp, 'agendado-aguarda.mjs')).href
);
rmSync(tmp, { recursive: true, force: true });

// O pedido do teste do dono: para 29/11 20:00 (São Paulo), retirada com 20 min de preparo → começa 19:40.
const comeca = '2026-11-29T22:40:00.000Z';
const pedido = { status: 'confirmado', agendadoComeca: comeca };
const antes = Date.parse('2026-11-29T00:19:36.000Z'); // pago às 21:19 do dia 28
const depois = Date.parse('2026-11-29T22:41:00.000Z');
assert.equal(aguardaAgendado(pedido, antes), true, 'o agendado pago e ainda longe do horário aguarda');
assert.equal(aguardaAgendado(pedido, depois), false, 'na hora de começar, volta à situação de sempre');
assert.equal(aguardaAgendado({ ...pedido, status: 'novo' }, antes), true, 'o agendado ainda não aceito também aguarda');
for (const status of ['pronto', 'concluido', 'cancelado'])
  assert.equal(aguardaAgendado({ ...pedido, status }, antes), false, `o ${status} não aguarda`);
assert.equal(aguardaAgendado({ status: 'confirmado' }, antes), false, 'sem `agendadoComeca` (pedido de agora, encomenda) não aguarda');
assert.equal(horaDe(comeca), '19:40');
assert.equal(rotuloDoAgendado(pedido), 'Agendado · começa 19:40');
assert.equal(esperaPagamentoOnline({ status: 'novo', statusPagamento: 'aguardando' }), true);
assert.equal(esperaPagamentoOnline({ status: 'novo', sinalStatus: 'pendente' }), true);
assert.equal(esperaPagamentoOnline({ status: 'confirmado', statusPagamento: 'aguardando' }), false, 'já aceito: não espera mais');
assert.equal(esperaPagamentoOnline({ status: 'novo', statusPagamento: 'aprovado' }), false);

// ── 2) as telas usam ────────────────────────────────────────────────────────────────────────────────────────────
const ler = (...p) => readFileSync(join(src, ...p), 'utf8');
const painel = ler('app', 'delivery', 'page.tsx');
const retirada = ler('app', 'pdv', 'retirada', 'page.tsx');
const agenda = ler('app', 'encomendas', 'page.tsx');
for (const [nome, t] of [['painel do Delivery', painel], ['Retirada', retirada], ['agenda das Encomendas', agenda]]) {
  assert.match(t, /from '@\/lib\/agendado-aguarda'/, `${nome}: não usa lib/agendado-aguarda`);
  assert.doesNotMatch(t, /const aguardaAgendado\s*=/, `${nome}: tem uma cópia própria da regra`);
}
assert.match(retirada, /'🗓 Agendado'/, 'Retirada: o pedido agendado não diz "Agendado"');
assert.match(retirada, /aguarda && !esperaPix && \(\s*<span[^>]*>começa \{horaDe\(p\.agendadoComeca\)\}<\/span>/, 'Retirada: o "começa HH:MM" do agendado sumiu');
assert.match(retirada, /p\.grupoCanal !== 'totem' && !aguarda && \(/, 'Retirada: o "Avisar pronto" aparece no agendado que ainda aguarda');
assert.match(retirada, /esperaPix \? \(\s*<span[^>]*>Vai para a cozinha quando o Pix entrar<\/span>/, 'Retirada: o pedido que espera o Pix oferece "Aceitar"');
assert.match(agenda, /p\.clienteNome \|\| p\.cliente \|\| 'Cliente'/, 'agenda das Encomendas: o nome do cliente não aparece');

console.log('check:agendado OK — a regra do agendado que aguarda e as três telas');
