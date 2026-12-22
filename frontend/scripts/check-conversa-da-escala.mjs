// Confere as contas puras da conversa que escreve as regras da escala (`src/lib/conversa-da-escala.ts`, fase E4, protótipo
// `regem-escala-pela-conversa`, "Montar pela conversa"): os códigos dos cartões, o que sai quando a pessoa corrige, o que o "Está
// certo" manda (só o marcado), o que ainda espera, o que a IA lê das falas de antes e as frases. E que os formatos e o tamanho da
// mensagem são os do servidor (`backend/src/common/conversa-da-escala.ts`): campo que um lado tem e o outro não reprova.
// Uso: npm run check:conversa-da-escala
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const daTela = join(aqui, '..', 'src', 'lib', 'conversa-da-escala.ts');
const doServidor = join(aqui, '..', '..', 'backend', 'src', 'common', 'conversa-da-escala.ts');
const tmp = mkdtempSync(join(tmpdir(), 'check-conversa-da-escala-'));

/** Os nomes dos campos de um tipo objeto exportado (o primeiro nível). */
function camposDe(arquivo, tipo) {
  const fonte = ts.createSourceFile(arquivo, readFileSync(arquivo, 'utf8'), ts.ScriptTarget.ES2022, true);
  let campos = null;
  fonte.forEachChild((n) => {
    if (ts.isTypeAliasDeclaration(n) && n.name.text === tipo && ts.isTypeLiteralNode(n.type)) campos = n.type.members.map((m) => m.name.getText(fonte)).sort();
  });
  assert.ok(campos, `${tipo} não está em ${arquivo}`);
  return campos;
}

try {
  writeFileSync(
    join(tmp, 'conversa.mjs'),
    ts.transpileModule(readFileSync(daTela, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText,
  );
  const c = await import(pathToFileURL(join(tmp, 'conversa.mjs')).href);

  for (const tipo of ['PropostaDeRegra', 'LeituraDaConversa']) assert.deepEqual(camposDe(daTela, tipo), camposDe(doServidor, tipo), tipo);
  const teto = /MAX_LETRAS_DA_MENSAGEM = ([\d_]+)/.exec(readFileSync(doServidor, 'utf8'));
  assert.equal(c.MAX_LETRAS_DA_MENSAGEM, Number(teto[1].replaceAll('_', '')));

  const regra = (resumo, extra = {}) => ({ tipo: 'nunca_juntas', nomeDoTipo: 'Nunca juntas', params: { pessoas: ['a', 'b'], quando: 'folga' }, resumo, forca: 'obrigatoria', forcaFixa: false, valeDe: null, valeAte: null, frase: 'x', origem: 'conversa', jaVale: false, ...extra });
  const leitura = (extra = {}) => ({ resposta: 'Entendi assim.', pergunta: null, periodo: null, semEstas: [], propostas: [], deixamDeValer: [], cartoesQueSaem: [], naoVirouRegra: [], ...extra });
  const troca = { id: 'r9', versao: '77', nomeDoTipo: 'Pausas', resumo: 'no máximo 1' };

  // Os códigos seguem a conversa; a que já vale nasce sem marca e não espera.
  let i = c.juntarLeitura([], 'a Marta e a Rosa', leitura({ propostas: [regra('Marta e Rosa'), regra('Bia e Lia', { jaVale: true })] }));
  assert.deepEqual(i.map((x) => [x.n, x.de]), [[0, 'eu'], [1, 'regem']]);
  assert.deepEqual(i[1].cartoes.map((x) => [x.codigo, x.marcado]), [['C1', true], ['C2', false]]);
  assert.equal(c.quantasEsperam(i), 1);

  // A pessoa corrige: o cartão antigo sai, o novo ganha o código seguinte, e só ele espera.
  i = c.juntarLeitura(i, 'não, é a Marta e a Bia', leitura({ cartoesQueSaem: ['C1', 'C9'], propostas: [regra('Marta e Bia')], deixamDeValer: [troca] }));
  assert.deepEqual(i[1].cartoes.map((x) => x.situacao), ['saiu', 'esperando']);
  assert.deepEqual(i[3].cartoes.map((x) => x.codigo), ['C3']);
  assert.equal(c.quantasEsperam(i), 2); // a nova e a que ela troca

  // O que a IA lê: os cartões com o código e a situação.
  assert.deepEqual(c.falasDeAntes(i)[1], { de: 'regem', texto: 'Entendi assim.\nCartões:\nC1 Nunca juntas: Marta e Rosa (dispensado)\nC2 Nunca juntas: Bia e Lia (já valia)' });
  assert.match(c.falasDeAntes(i)[3].texto, /C3 .* \(ainda não guardado\)$/);
  assert.equal(c.falasDeAntes(Array.from({ length: 30 }, (_, n) => ({ n, de: 'eu', texto: 'x' }))).length, 12);

  // O "Está certo" manda só o marcado, e com a versão da regra que sai.
  assert.deepEqual(c.corpoDoConjunto(i[3]), {
    regras: [{ tipo: 'nunca_juntas', params: { pessoas: ['a', 'b'], quando: 'folga' }, forca: 'obrigatoria', valeDe: null, valeAte: null, frase: 'x', origem: 'conversa' }],
    pausar: [{ id: 'r9', versao: '77' }],
  });
  const semTroca = c.marcar(i, 3, 'r9', false);
  assert.deepEqual(c.corpoDoConjunto(semTroca[3]).pausar, []);
  assert.deepEqual(c.corpoDoConjunto(c.marcar(semTroca, 3, 'C3', false)[3]), { regras: [], pausar: [] });
  assert.deepEqual(c.corpoDoConjunto(i[1]).regras, []); // a dispensada e a que já vale ficam de fora

  // Guardou: o marcado fica guardado, o desmarcado sai, e nada mais espera naquela fala.
  const g = c.marcarGuardado(semTroca, 3, { criadas: 1, jaValiam: 0, pausadas: 0 });
  assert.deepEqual([g[3].cartoes[0].situacao, g[3].trocas[0].situacao, c.quantasEsperam(g)], ['guardado', 'saiu', 0]);
  assert.match(c.falasDeAntes(g)[3].texto, /\(guardado\)$/);

  assert.equal(c.textoDoGuardar(1, 0), 'Está certo, guardar a regra');
  assert.equal(c.textoDoGuardar(3, 1), 'Está certo, guardar as 3 regras');
  assert.equal(c.textoDoGuardar(0, 1), 'Está certo, pausar a regra');
  assert.equal(c.textoDoGuardado({ criadas: 3, jaValiam: 0, pausadas: 0 }), '3 regras guardadas. A próxima montagem já usa.');
  assert.equal(c.textoDoGuardado({ criadas: 1, jaValiam: 2, pausadas: 1 }), '1 regra guardada, 1 pausada e 2 já valiam. A próxima montagem já usa.');
  assert.equal(c.textoDoGuardado({ criadas: 0, jaValiam: 1, pausadas: 0 }), '1 já valia. A próxima montagem já usa.');
  assert.equal(c.textoDoGuardado({ criadas: 0, jaValiam: 0, pausadas: 0 }), 'Nada mudou: as regras já estavam assim.');
  console.log('check:conversa-da-escala ok');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
