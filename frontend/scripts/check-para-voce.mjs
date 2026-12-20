// Confere as contas puras de Mister › Para você (`src/lib/para-voce.ts`, protótipo `regem-mister-para-voce`): o prazo escrito no fuso da
// loja (de noite, com o computador em UTC, o dia é o da loja — V46), "no último dia com folga" pela MESMA régua do servidor (V74), o
// negrito do WhatsApp que não aparece na tela, quando a resposta cabe num aviso, o custo do mês e o endereço do cartão na API.
// Uso: npm run check:para-voce
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-para-voce-'));
const gravar = (arquivo, nome, trocas = []) => {
  let js = ts.transpileModule(readFileSync(arquivo, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  for (const [de, para] of trocas) js = js.split(de).join(para);
  writeFileSync(join(tmp, nome), js);
};

try {
  gravar(join(front, 'lib', 'hoje-na-loja.ts'), 'hoje-na-loja.mjs');
  gravar(join(front, 'lib', 'para-voce.ts'), 'para-voce.mjs', [["'./hoje-na-loja'", "'./hoje-na-loja.mjs'"]]);
  const p = await import(pathToFileURL(join(tmp, 'para-voce.mjs')).href);

  // 22h30 de sexta, 18/12/2026, em São Paulo: em UTC já é sábado, 19/12.
  const noite = new Date('2026-12-19T01:30:00Z');
  assert.equal(p.diaEscrito('2026-12-18', noite), 'hoje');
  assert.equal(p.diaEscrito('2026-12-19', noite), 'amanhã');
  assert.equal(p.diaEscrito('2026-12-17', noite), 'ontem');
  assert.match(p.diaEscrito('2026-12-24', noite), /^qui\.? 24\/12$/);
  assert.match(p.diaEscrito('2027-01-05', noite), /^ter\.? 05\/01\/2027$/, 'outro ano: com o ano');
  assert.equal(p.instanteEscrito('2026-12-19T02:10:00Z', noite), 'hoje, às 23:10');
  assert.equal(p.instanteEscrito('2026-12-19T03:05:00Z', noite), 'amanhã, às 00:05');
  assert.equal(p.instanteEscrito(null, noite), '—');
  assert.equal(p.instanteEscrito('não é data', noite), '—');

  assert.equal(p.prazoEscrito('2026-12-18', noite), 'hoje');
  assert.equal(p.prazoEscrito('2026-12-17', noite), 'ontem (já passou)');
  assert.equal(p.prazoEscrito('2026-12-19T01:29:00Z', noite), 'hoje, às 22:29 (já passou)');
  assert.equal(p.prazoEscrito('2026-12-19T01:45:00Z', noite), 'hoje, às 22:45');

  // "No último dia com folga": só com um dia, e depois de amanhã — como o serviço aceita.
  assert.equal(p.temUltimoDia('2026-12-20', noite), true);
  assert.equal(p.temUltimoDia('2026-12-19', noite), false, 'amanhã já é o "amanhã de manhã"');
  assert.equal(p.temUltimoDia('2026-12-20T12:00:00Z', noite), false, 'um instante não é um dia');
  assert.equal(p.temUltimoDia(null, noite), false);
  const servico = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'mister', 'mister-para-voce.service.ts'), 'utf8');
  assert.match(servico, /quando === 'ultimo_dia'\s*&&\s*c\.ate\?\.length === 10\s*&&\s*c\.ate > somarDias\(hojeISO\(\), 1\)/, 'a régua do servidor mudou: acerte `temUltimoDia` junto');

  assert.equal(p.semNegrito('*Pedido 2051*\nParado há *24* min'), 'Pedido 2051\nParado há 24 min');
  assert.equal(p.semNegrito('3 * 4 = 12'), '3 * 4 = 12');

  assert.equal(p.cabeNoAviso([{ texto: 'Certo.' }]), true);
  assert.equal(p.cabeNoAviso([{ texto: 'Certo.', botoes: [{ id: 'a', titulo: 'b' }] }]), false, 'com botão, nunca some sozinho');
  assert.equal(p.cabeNoAviso([{ texto: 'Veja', link: { titulo: 'a', url: 'b' } }]), false);
  assert.equal(p.cabeNoAviso([{ texto: 'duas\nlinhas' }]), false);
  assert.equal(p.cabeNoAviso([{ texto: 'x'.repeat(141) }]), false);
  assert.equal(p.cabeNoAviso([{ texto: 'a' }, { texto: 'b' }]), false);
  assert.equal(p.cabeNoAviso([]), false);

  assert.equal(p.linkDaConversa('+55 21 5555-0100'), 'https://wa.me/552155550100');
  assert.equal(p.linkDaConversa(null), null);
  assert.equal(p.linkDaConversa('123'), null);

  assert.match(p.custoDoMes(0), /ainda não gastou/);
  assert.match(p.custoDoMes(Number.NaN), /ainda não gastou/);
  assert.match(p.custoDoMes(0.004), /menos de US\$ 0,01/);
  assert.match(p.custoDoMes(1.234), /cerca de US\$ 1,23 da chave/);

  assert.equal(p.esperandoVoce(1), '1 esperando você');
  assert.equal(p.esperandoVoce(120), '99+ esperando você');
  assert.equal(p.rotaDoItem('aviso:abc', 'agora-nao'), '/mister/para-voce/itens/aviso%3Aabc/agora-nao');
  assert.equal(p.rotaDoItem('aviso:abc'), '/mister/para-voce/itens/aviso%3Aabc');

  // As situações da tela são as do servidor, na mesma ordem.
  const doServidor = /SITUACOES = \[([^\]]+)\]/.exec(readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'mister', 'mister-para-voce.ts'), 'utf8'))[1].match(/'([^']+)'/g).map((x) => x.slice(1, -1));
  assert.deepEqual(p.SITUACOES.map((s) => s.v), doServidor);
  console.log('check:para-voce OK — o prazo no dia da loja, o último dia com folga, a resposta que cabe no aviso e as situações do servidor.');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
