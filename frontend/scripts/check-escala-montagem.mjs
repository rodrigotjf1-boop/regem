// Confere as contas puras de Escalas › Montar escala (`src/lib/escala-montagem.ts`, protótipo `regem-escala-pela-conversa`, "Prévia e
// publicar"): o mês que vem (também na virada do ano), as semanas de segunda a domingo com o que fica fora do período, o que cada
// célula diz, a cobertura do dia, os domingos, os turnos sem gente juntos por regra e a lista "quem precisa saber". E que os formatos
// da tela são os do servidor (`backend/src/common/escala-montagem.ts`): campo que um lado tem e o outro não reprova.
// Uso: npm run check:escala-montagem
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-escala-montagem-'));
const gravar = (arquivo, nome, trocas = []) => {
  let js = ts.transpileModule(readFileSync(arquivo, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  for (const [de, para] of trocas) js = js.split(de).join(para);
  writeFileSync(join(tmp, nome), js);
};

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
  gravar(join(front, 'lib', 'regras-da-escala.ts'), 'regras-da-escala.mjs');
  gravar(join(front, 'lib', 'escala-montagem.ts'), 'escala-montagem.mjs', [["'./regras-da-escala'", "'./regras-da-escala.mjs'"]]);
  const e = await import(pathToFileURL(join(tmp, 'escala-montagem.mjs')).href);

  // O período que a tela traz: o mês que vem inteiro.
  assert.deepEqual(e.mesQueVem('2026-12-21'), { de: '2027-01-01', ate: '2027-01-31' });
  assert.deepEqual(e.mesQueVem('2027-01-31'), { de: '2027-02-01', ate: '2027-02-28' });
  assert.deepEqual(e.mesQueVem('2026-11-02'), { de: '2026-12-01', ate: '2026-12-31' });

  // O período que veio no endereço ("Resolver pelo Regem" e "Ver o que muda"): sempre de amanhã em diante e no limite de dias.
  const preparo = { amanha: '2027-02-10', escaladoAte: '2027-02-28', maxDias: 100 };
  assert.equal(e.enderecoDaMontagem({ de: '2027-02-08', ate: '2027-02-14' }), '/escala/montar?de=2027-02-08&ate=2027-02-14');
  assert.deepEqual(e.periodoDoEndereco('?de=2027-02-08&ate=2027-02-14', preparo), { de: '2027-02-10', ate: '2027-02-14' });
  assert.deepEqual(e.periodoDoEndereco(e.enderecoDaMontagem().split('?')[1], preparo), { de: '2027-02-10', ate: '2027-02-28' });
  assert.deepEqual(e.periodoDoEndereco('refazer=1', { ...preparo, escaladoAte: '2027-12-31' }), { de: '2027-02-10', ate: '2027-05-20' });
  for (const nada of ['', '?montagem=x', '?de=2027-02-08&ate=2027-02-09', '?de=ontem&ate=2027-02-14', '?de=2027-02-08']) assert.equal(e.periodoDoEndereco(nada, preparo), null, nada);
  assert.equal(e.periodoDoEndereco('refazer=1', { ...preparo, escaladoAte: null }), null);

  // As semanas: de segunda a domingo; o dia de fora do período vem vazio.
  const s = e.semanasDoPeriodo('2027-01-01', '2027-01-31'); // 01/01/2027 é sexta; 31/01, domingo
  assert.equal(s.length, 5);
  assert.deepEqual(s[0].dias, [null, null, null, null, '2027-01-01', '2027-01-02', '2027-01-03']);
  assert.equal(s[0].rotulo, '01/01 a 03/01');
  assert.deepEqual(s[4].dias[6], '2027-01-31');
  assert.equal(e.semanasDoPeriodo('2027-02-01', '2027-02-28').length, 4);
  assert.deepEqual(
    e.semanasDoPeriodo('2027-02-07', '2027-02-08').map((x) => x.rotulo),
    ['07/02', '08/02'],
    'o domingo e a segunda são de semanas diferentes',
  );
  assert.equal(new Set(e.semanasDoPeriodo('2027-01-01', '2027-04-10').map((x) => x.rotulo)).size, 15, 'o rótulo é a chave do botão: não se repete em 100 dias');
  assert.equal(e.quantosDias('2027-02-01', '2027-02-28'), 28);
  assert.equal(e.diaCurto('2027-02-07'), 'dom 07/02');

  assert.equal(e.horasEscritas(38 + 1 / 3), '38h20');
  assert.equal(e.horasEscritas(42), '42h');
  assert.equal(e.horasEscritas(7.0833), '7h05');
  assert.equal(e.horasEscritas(0), '0h');

  const turno = (p, d, extra = {}) => ({ p, d, t: 'noite', f: p === 'marta' ? 'ge' : 'at', hi: '19:00', hf: '03:40', pi: '22:00', pf: '23:00', fixo: null, ...extra });
  const previa = (extra = {}) => ({
    pessoas: [
      { id: 'lia', nome: 'Lia', funcaoId: 'at', funcao: 'Atendente', jornadaTipo: '5x2', naMontagem: true },
      { id: 'bia', nome: 'Bia', funcaoId: 'at', funcao: 'Atendente', jornadaTipo: null, naMontagem: false },
      { id: 'marta', nome: 'Marta', funcaoId: 'ge', funcao: 'Gerente', jornadaTipo: '5x2', naMontagem: true },
    ],
    funcoes: { at: 'Atendente', ge: 'Gerente' },
    turnos: [turno('lia', '2027-02-06'), turno('bia', '2027-02-06', { fixo: 'fora_da_montagem' }), turno('marta', '2027-02-07', { fixo: 'outra_loja' }), turno('lia', '2027-02-08')],
    ausencias: [{ p: 'marta', d: '2027-02-06', oQue: 'ferias' }, { p: 'marta', d: '2027-02-08', oQue: 'afastamento' }],
    fechados: ['2027-02-14'],
    minimos: [{ regraId: 'r1', nome: 'Frente', resumo: 'Frente: pelo menos 2', funcaoIds: ['at', 'ge'], dias: [0, 6], quantidade: 2, valeDe: null, valeAte: null }],
    semGente: [
      { regraId: 'r1', data: '2027-02-07', pede: 2, tem: 0, porque: [{ nome: 'Lia', motivo: 'é o domingo de folga que a lei pede' }] },
      { regraId: 'r1', data: '2027-02-13', pede: 2, tem: 1, porque: [] },
    ],
    regras: [
      { regraId: 'r1', nomeDoTipo: 'Mínimo do dia', resumo: 'x', frase: null, forca: 'obrigatoria', versao: '7', semConferencia: false, cumprida: false, total: 2, ocorrencias: [] },
      { regraId: 'r2', nomeDoTipo: 'Nunca juntas', resumo: 'x', frase: null, forca: 'obrigatoria', versao: '8', semConferencia: false, cumprida: true, total: 0, ocorrencias: [] },
      { regraId: 'r3', nomeDoTipo: 'Preferência', resumo: 'x', frase: null, forca: 'preferencia', versao: '9', semConferencia: false, cumprida: true, total: 0, ocorrencias: [] },
      { regraId: 'r4', nomeDoTipo: 'Quem cobre quem', resumo: 'x', frase: null, forca: 'obrigatoria', versao: '9', semConferencia: true, cumprida: true, total: 0, ocorrencias: [] },
    ],
    modo: 'menor_mudanca',
    perto: '2027-02-08',
    haviaEscala: true,
    mudancas: [{ p: 'lia', d: '2027-02-08', antes: null, depois: '19:00–03:40' }, { p: 'lia', d: '2027-02-09', antes: '19:00–03:40', depois: null }],
    horasPorSemana: [{ p: 'lia', maior: 38 + 1 / 3 }],
    deAntes: [],
    fora: [],
    tipoDiferente: [],
    lei: [],
    provada: true,
    ...extra,
  });
  const p = previa();
  const i = e.indexar(p);
  assert.equal(e.textoDaCelula(i.celula('lia', '2027-02-06')), '19:00–03:40');
  assert.equal(e.textoDaCelula(i.celula('lia', '2027-02-09')), 'Folga');
  assert.equal(i.celula('lia', '2027-02-09').muda, true, 'a folga que era turno muda');
  assert.equal(e.textoDaCelula(i.celula('marta', '2027-02-06')), 'Férias');
  assert.equal(e.textoDaCelula(i.celula('marta', '2027-02-08')), 'Afastada');
  assert.equal(e.textoDaCelula(i.celula('marta', '2027-02-07')), '19:00–03:40 (outra loja)');
  assert.equal(e.textoDaCelula(i.celula('lia', '2027-02-14')), 'Loja fechada');
  // Na escala que nasce agora tudo é novo: nada leva a marca "muda".
  assert.equal(e.indexar(previa({ haviaEscala: false })).celula('lia', '2027-02-08').muda, false);

  assert.deepEqual(e.coberturaDoDia(p, i, '2027-02-06'), [{ funcao: 'Atendente', nomes: ['Bia', 'Lia'] }]);
  assert.deepEqual(e.coberturaDoDia(p, i, '2027-02-07'), [], 'o turno em outra loja não cobre esta');
  assert.deepEqual(i.semGente('2027-02-13'), [{ nome: 'Frente', falta: 1, porque: [] }]);
  assert.deepEqual(e.domingos(p, i, '2027-02-06', '2027-02-14'), [
    { d: '2027-02-07', fechada: false, folgam: ['Lia', 'Bia'], trabalham: ['Marta'] },
    { d: '2027-02-14', fechada: true, folgam: ['Lia', 'Bia', 'Marta'], trabalham: [] },
  ]);
  assert.deepEqual(e.faltasPorRegra(p), [
    { regraId: 'r1', nome: 'Frente', falta: 3, dias: ['2027-02-07', '2027-02-13'], forca: 'obrigatoria', versao: '7', porque: [{ nome: 'Lia', motivo: 'é o domingo de folga que a lei pede' }] },
  ]);
  // Só os turnos que a montagem escolheu contam; a regra sem conferência não entra no "N de M".
  assert.deepEqual(e.contasDaPrevia(p), { turnos: 2, pessoas: 1, obrigatorias: 2, cumpridas: 1, preferencias: 1, preferenciasCumpridas: 1, semGente: 3, maiorSemana: 38 + 1 / 3 });

  // A mudança até o dia "perto" é em cima da hora.
  assert.deepEqual(e.contasDaMudanca(p), { pessoas: 1, dias: 2, emCimaDaHora: 1 });
  assert.deepEqual(e.contasDaMudanca(previa({ mudancas: [] })), { pessoas: 0, dias: 0, emCimaDaHora: 0 });

  const quem = e.mudancasPorPessoa(p);
  assert.deepEqual(quem.map((x) => [x.nome, x.dias.length]), [['Lia', 2]]);
  assert.equal(e.textoDeQuemPrecisaSaber(quem, 'Escala · Centro'), 'Escala · Centro\n\nLia\n  seg 08/02: 19:00–03:40\n  ter 09/02: folga (antes: 19:00–03:40)');

  // Os formatos são os do servidor.
  const daTela = join(front, 'lib', 'escala-montagem.ts');
  const doServidor = join(aqui, '..', '..', 'backend', 'src', 'common', 'escala-montagem.ts');
  for (const t of ['PreviaDaMontagem', 'TurnoDaPrevia', 'PessoaDaPrevia', 'NaoCabe', 'MudancaDaEscala']) assert.deepEqual(camposDe(daTela, t), camposDe(doServidor, t), `${t}: a tela e o servidor têm campos diferentes`);
  // Os modos são os que o servidor aceita, com o padrão dele primeiro.
  const motor = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'common', 'montador-da-escala.ts'), 'utf8');
  const doMotor = /MODOS_DA_MONTAGEM = \[([^\]]+)\]/.exec(motor)?.[1].match(/'([a-z_]+)'/g)?.map((x) => x.slice(1, -1));
  assert.deepEqual(e.MODOS.map((x) => x.v), doMotor, 'os modos da tela e os do servidor');
  const servico = join(aqui, '..', '..', 'backend', 'src', 'modules', 'escala', 'escala-montagem.service.ts');
  assert.deepEqual(camposDe(daTela, 'Publicacao').filter((c) => c !== 'repetido'), camposDe(servico, 'Publicacao'), 'Publicacao: a tela e o servidor têm campos diferentes');

  console.log('check:escala-montagem — as contas da prévia e os formatos, todos certos.');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
