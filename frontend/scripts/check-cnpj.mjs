// O CNPJ com letras (alfanumérico — IN RFB 2.119/2022, alterada pela IN RFB 2.229/2024; o primeiro saiu em julho de 2026).
// A regra mora nos DOIS lados e tem de ser a mesma (V74): `src/lib/br.ts` (a tela avisa cedo) e `backend/src/common/cnpj.ts`
// (o servidor garante). Este check transpila os dois e confere:
//   1) o exemplo oficial da Receita (12.ABC.345/01DE-35 — "Perguntas & Respostas — Novo CNPJ Alfanumérico"), o CNPJ só de
//      números, a minúscula que vira maiúscula, o dígito errado, as 14 posições iguais e a letra nos dígitos verificadores;
//   2) a máscara enquanto digita (a letra só nas 12 primeiras posições) e a máscara de exibição;
//   3) que a tela e o servidor dão a MESMA resposta para todos os casos e para 2.000 CNPJs sorteados.
// Uso: npm run check:cnpj
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'check-cnpj-'));
const carregar = async (arquivo, nome) => {
  const js = ts.transpileModule(readFileSync(arquivo, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, `${nome}.mjs`), js);
  return import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
};
const tela = await carregar(join(aqui, '..', 'src', 'lib', 'br.ts'), 'br');
const servidor = await carregar(join(aqui, '..', '..', 'backend', 'src', 'common', 'cnpj.ts'), 'cnpj');
rmSync(tmp, { recursive: true, force: true });

const CASOS = [
  // [como foi digitado, vale?]
  ['12.ABC.345/01DE-35', true], // o exemplo oficial da Receita
  ['12ABC34501DE35', true],
  ['12.abc.345/01de-35', true], // minúscula vale: vira maiúscula
  ['12.ABC.345/01DE-36', false], // o segundo dígito errado
  ['12.ABC.345/01DE-45', false], // o primeiro dígito errado
  ['12.ABC.345/01DE-3A', false], // letra no dígito verificador
  ['11.222.333/0001-81', true], // o CNPJ só de números continua valendo, pela mesma conta
  ['11222333000181', true],
  ['11.222.333/0001-82', false],
  ['00.000.000/0000-00', false], // as 14 posições iguais
  ['AA.AAA.AAA/AAAA-00', false],
  ['12.ABC.345/01DE-3', false], // faltando uma posição
  ['', false],
];

for (const [digitado, vale] of CASOS) {
  assert.equal(tela.cnpjValido(digitado), vale, `tela: ${digitado}`);
  assert.equal(servidor.cnpjValido(digitado), vale, `servidor: ${digitado}`);
  // "CNPJ com letras": só o alfanumérico que confere (o do cardápio recusa a nota com ele, nos dois lados).
  const comLetras = vale && /[A-Za-z]/.test(digitado);
  assert.equal(tela.cnpjComLetras(digitado), comLetras, `tela, com letras: ${digitado}`);
  assert.equal(servidor.cnpjComLetras(digitado), comLetras, `servidor, com letras: ${digitado}`);
}
// O rótulo antes do CPF não é CNPJ com letras (o cardápio segue para a conferência dos números).
assert.equal(tela.cnpjComLetras('CPF 123.456.789-09'), false);
assert.equal(servidor.cnpjComLetras('CPF 123.456.789-09'), false);

// A forma guardada: sem a pontuação e em maiúscula, igual nos dois lados.
assert.equal(tela.cnpjLimpo('12.abc.345/01de-35'), '12ABC34501DE35');
assert.equal(servidor.cnpjLimpo('12.abc.345/01de-35'), '12ABC34501DE35');

// A máscara enquanto digita: progressiva, com a letra só nas 12 primeiras posições.
assert.equal(tela.mascaraCnpj('12a'), '12.A');
assert.equal(tela.mascaraCnpj('12abc345'), '12.ABC.345');
assert.equal(tela.mascaraCnpj('12abc34501de'), '12.ABC.345/01DE');
assert.equal(tela.mascaraCnpj('12abc34501dex35'), '12.ABC.345/01DE-35'); // a letra depois da 12ª posição não entra
assert.equal(tela.mascaraCnpj('12abc34501de3599'), '12.ABC.345/01DE-35'); // no máximo 14 posições
assert.equal(tela.mascaraCnpj('11222333000181'), '11.222.333/0001-81');
assert.equal(tela.mascaraCnpj('112223330001'), '11.222.333/0001'); // como a máscara antiga, só de números
assert.equal(tela.mascaraCnpj('1122233300018'), '11.222.333/0001-8');

// A máscara de exibição: o guardado com a pontuação; o que não é CNPJ volta como veio.
assert.equal(tela.cnpjComMascara('12ABC34501DE35'), '12.ABC.345/01DE-35');
assert.equal(servidor.cnpjComMascara('12ABC34501DE35'), '12.ABC.345/01DE-35');
assert.equal(tela.cnpjComMascara('11222333000181'), '11.222.333/0001-81');
assert.equal(tela.cnpjComMascara('123'), '123');
assert.equal(tela.cnpjComMascara(null), '');

// O campo da tela aceita letras: o teclado do celular não pode ser o só de números.
assert.equal(tela.CAMPOS_BR.cnpj.modo, 'text');

// Tela × servidor: 2.000 CNPJs sorteados (a metade com os dígitos certos) dão a mesma resposta.
const POSICOES = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const dv = (base) => {
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += (base.charCodeAt(i) - 48) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = soma % 11;
  return r < 2 ? 0 : 11 - r;
};
let semente = 20261216;
const sorteio = (n) => {
  semente = (semente * 1103515245 + 12345) % 2147483648;
  return semente % n;
};
for (let i = 0; i < 2000; i++) {
  let base = '';
  for (let j = 0; j < 12; j++) base += POSICOES[sorteio(POSICOES.length)];
  const d1 = dv(base);
  const certo = `${base}${d1}${dv(base + d1)}`;
  const cnpj = i % 2 ? certo : `${base}${sorteio(10)}${sorteio(10)}`;
  assert.equal(tela.cnpjValido(cnpj), servidor.cnpjValido(cnpj), `tela × servidor: ${cnpj}`);
  assert.equal(tela.cnpjComLetras(cnpj), servidor.cnpjComLetras(cnpj), `tela × servidor, com letras: ${cnpj}`);
  if (i % 2) assert.equal(tela.cnpjValido(cnpj), !/^(.)\1{13}$/.test(cnpj), `com os dígitos certos: ${cnpj}`);
}

console.log('check:cnpj ok — o exemplo oficial, o CNPJ só de números e a máscara, iguais na tela e no servidor.');
