// Confere o cartão "Endereço na rede" (Configurações › Servidor local) da auditoria do Edge, PDF 345cb252 (07/12/2026), frente I:
// - EDGE-R1-125: sem o IPv4 medido, o nome e a porta da resposta valem (antes: a resposta descartada e a 3001 fixa).
// Uso: npm run check:endereco-na-rede
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-endereco-na-rede-'));
async function carregar(caminho, nome, trocas = []) {
  let js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  for (const [de, para] of trocas) js = js.split(de).join(para);
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}
const fonte = (...p) => readFileSync(join(src, ...p), 'utf8');

let n = 0;
const falhas = [];
// Cada caso roda mesmo se um anterior falhou (a lista diz todos os que reprovaram).
const caso = async (nome, fn) => {
  try {
    await fn();
    n++;
    console.log('  ✓', nome);
  } catch (e) {
    falhas.push(nome);
    console.log('  ✗', nome, '\n     ', e?.message ?? e);
  }
};

try {
  const R = await carregar(join(src, 'lib', 'endereco-na-rede.ts'), 'endereco-na-rede.mjs');
  const cartao = fonte('components', 'servidor', 'endereco-na-rede.tsx');

  // ===================== EDGE-R1-125 =====================
  await caso('EDGE-R1-125: cenário do auditor — app na 3443, a resposta sem o IPv4: o cartão orienta https://regem.local:3443', () => {
    const resposta = { nome: 'regem.local', maquina: 'SERVIDOR-MB', ip: null, interface: null, mac: null, gateway: null, outros: [], portas: { app: 3443, api: 3002 }, desde: null, anterior: null, medidoEm: '2026-12-07T15:00:00.000Z', pcsConectados: 0 };
    const rede = R.redeDaResposta(resposta);
    assert.ok(rede, 'a resposta sem IP não pode ser descartada');
    assert.equal(rede.ip, null);
    assert.equal(R.enderecoDosPcs(rede), 'https://regem.local:3443');
    assert.deepEqual(rede.portas, { app: 3443, api: 3002 });
    assert.equal(rede.maquina, 'SERVIDOR-MB');
  });

  await caso('EDGE-R1-125: com o IPv4 medido, o mesmo endereço (nome e porta da resposta)', () => {
    const rede = R.redeDaResposta({ nome: 'regem.local', ip: '192.168.1.40', portas: { app: 3443, api: 3002 }, outros: [{ ip: '192.168.56.1', interface: 'VirtualBox' }, { ip: '' }] });
    assert.equal(rede.ip, '192.168.1.40');
    assert.equal(R.enderecoDosPcs(rede), 'https://regem.local:3443');
    assert.deepEqual(rede.outros, [{ ip: '192.168.56.1', interface: 'VirtualBox' }]);
  });

  await caso('EDGE-R1-125: só sem nada do endereço na resposta (servidor antigo) vale o padrão do instalador', () => {
    for (const vazio of [null, undefined, {}, { ip: '' }, 'x', { portas: {} }]) assert.equal(R.redeDaResposta(vazio), null, JSON.stringify(vazio));
    assert.equal(R.enderecoDosPcs(null), 'https://regem.local:3001');
    // porta fora da faixa não vira número: cai no padrão
    assert.deepEqual(R.redeDaResposta({ ip: '10.0.0.2', portas: { app: 70000, api: '3002' } }).portas, { app: 3001, api: 3002 });
  });

  await caso('EDGE-R1-125: o cartão usa a resposta inteira, nunca o "só com IP" nem a porta fixa', () => {
    assert.ok(!/r\?\.ip \? r : null/.test(cartao), 'o cartão ainda descarta a resposta sem IP');
    assert.ok(!/regem\.local:3001/.test(cartao), 'o cartão ainda tem a porta 3001 escrita');
    assert.ok(cartao.includes('redeDaResposta(r)') && cartao.includes('redeDaResposta(s.rede)'), 'o cartão não lê pela redeDaResposta');
    assert.ok(cartao.includes('enderecoDosPcs(rede)') && cartao.includes('enderecoDosPcs(null)'), 'o endereço não sai da enderecoDosPcs');
  });

  if (falhas.length) {
    console.error(`check:endereco-na-rede — ${falhas.length} de ${n + falhas.length} casos REPROVARAM`);
    process.exitCode = 1;
  } else console.log(`check:endereco-na-rede — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
