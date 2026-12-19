// As regras da escala vivem em DOIS arquivos IGUAIS — `src/lib/regras-escala.ts` (a prévia do "Gerar escala") e
// `backend/src/common/regras-escala.ts` (o servidor confere e grava). Este script:
//  1. confere que os dois são o mesmo texto (mudou um, copie para o outro); no CI a comparação nunca é pulada;
//  2. roda os casos da jornada de 42 horas na cópia da tela (as datas, o limite da semana dia a dia, o teto do dia
//     pelas horas TRABALHADAS, a 6x1 só até 15/12/2026, as 2 folgas, a folga de 24 horas mais as 11, os domingos — e o das
//     empregadas, a cada 2, com o sinal `domingoQuinzenal` que a tela lê pela rota da escala);
//  3. confere que a tela usa a cópia (sem conta própria e sem a data escrita à mão), que a lista de tipos do cadastro
//     é a do servidor e que a página inicial não promete a 6x1 nem um número de horas que muda com a lei.
// Uso: npm run check:escala
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, '..');
const tmp = mkdtempSync(join(tmpdir(), 'check-escala-'));
const ler = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
// O código sem os comentários (o comentário pode citar a data; o código não pode escrevê-la).
const semComentarios = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const carregar = async (origem, nome) => {
  writeFileSync(
    join(tmp, nome),
    ts.transpileModule(ler(origem), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    }).outputText,
  );
  return import(pathToFileURL(join(tmp, nome)).href);
};

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const arqTela = join(raiz, 'src', 'lib', 'regras-escala.ts');
  const arqServidor = join(raiz, '..', 'backend', 'src', 'common', 'regras-escala.ts');
  if (existsSync(arqServidor)) {
    caso('a cópia da tela é igual ao arquivo do servidor', () => {
      assert.equal(ler(arqTela), ler(arqServidor), 'src/lib/regras-escala.ts difere de backend/src/common/regras-escala.ts');
    });
  } else if (process.env.CI) {
    // No CI o repositório vem inteiro: sem o arquivo do servidor, alguém o moveu — a comparação não some calada.
    throw new Error('backend/src/common/regras-escala.ts não está aqui: no CI a comparação das duas cópias não pode sumir');
  } else {
    // Imagem só do frontend (Docker): o arquivo do servidor não está aqui. Os casos da tela rodam do mesmo jeito.
    console.log('  · backend/src/common/regras-escala.ts não está aqui — comparação pulada');
  }

  const r = await carregar(arqTela, 'regras.mjs');
  const T8 = { horaInicio: '08:00', horaFim: '17:00', pausaInicio: '12:00', pausaFim: '13:00' };
  const T9 = { horaInicio: '08:00', horaFim: '18:00', pausaInicio: '12:00', pausaFim: '13:00' };
  const regras = (vs) => vs.map((x) => x.regra);

  caso('a regra da semana: 44 h e 1 folga até 15/12/2026; 42 h e 2 folgas; 40 h a partir de 16/12/2027', () => {
    assert.deepEqual(r.regraDaSemana('2026-12-15'), { horasSemana: 44, folgasSemana: 1, desde: null });
    assert.deepEqual(r.regraDaSemana('2026-12-16'), { horasSemana: 42, folgasSemana: 2, desde: '2026-12-16' });
    assert.deepEqual(r.regraDaSemana('2027-12-16'), { horasSemana: 40, folgasSemana: 2, desde: '2027-12-16' });
    assert.equal(r.DATA_INICIO_42H, '16/12/2026');
    assert.equal(r.DATA_FIM_44H, '15/12/2026');
  });
  caso('a semana da mudança (14 a 20/12/2026) tem o limite dia a dia: 42h34 e 2 folgas', () => {
    const l = r.limiteDaSemana('2026-12-14');
    assert.equal(r.formatarHoras(l.horas), '42h34');
    assert.equal(l.folgas, 2);
    assert.match(l.texto, /Na semana da mudança, o limite é 42h34/);
  });
  caso('6x1 e 5x1 só até 15/12/2026', () => {
    assert.equal(r.tipoValeNaData('6x1', '2026-12-15'), true);
    assert.equal(r.tipoValeNaData('6x1', '2026-12-16'), false);
    assert.equal(r.tipoValeNaData('5x1', '2026-12-16'), false);
    assert.equal(r.tipoValeNaData('5x2', '2026-12-16'), true);
    assert.match(r.motivoDoTipoQueNaoVale('6x1'), /não vale a partir de 16\/12\/2026/);
  });
  caso('teto do dia da 5x2: 8h48, 8h24, 8h', () => {
    assert.equal(r.formatarHoras(r.jornadaMaximaHoras('5x2', '2026-12-15')), '8h48');
    assert.equal(r.formatarHoras(r.jornadaMaximaHoras('5x2', '2026-12-16')), '8h24');
    assert.equal(r.formatarHoras(r.jornadaMaximaHoras('5x2', '2027-12-16')), '8h');
  });
  caso('o teto compara as horas TRABALHADAS: 08:00–17:00 com 1h de almoço cabe; 9h de trabalho passa', () => {
    assert.ok(!regras(r.validarDia('5x2', '2026-12-21', T8)).includes('carga_horaria'));
    assert.ok(regras(r.validarDia('5x2', '2026-12-21', T9)).includes('carga_horaria'));
  });
  caso('a folga de 24 horas mais as 11 entre os turnos: fechar à meia-noite e abrir às 7h depois de 2 folgas avisa', () => {
    const fecha = { horaInicio: '15:00', horaFim: '00:00', pausaInicio: '19:00', pausaFim: '20:00' };
    const abre = { horaInicio: '07:00', horaFim: '16:00', pausaInicio: '11:00', pausaFim: '12:00' };
    const v = r.avisosDaPessoa({
      jornadaTipo: '5x2',
      dias: [{ data: '2027-01-10', turno: fecha }, { data: '2027-01-13', turno: abre }],
      de: '2027-01-10',
      ate: '2027-01-13',
    });
    assert.ok(regras(v).includes('folga_curta'));
  });
  caso('5x2 com domingo trabalhado toda semana: o aviso do domingo, uma vez', () => {
    const dias = r.gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: '2026-12-21', dataFim: '2027-01-31', folgasSemana: [1, 2] });
    const v = r.avisosDaGeracao({ jornadaTipo: '5x2', turno: T8, dias, outras: [], de: '2026-12-21', ate: '2027-01-31' });
    assert.deepEqual(regras(v), ['domingo']);
  });
  caso('o domingo das empregadas (CLT, art. 386): com domingoQuinzenal, o 2º domingo seguido já avisa; sem, só o 3º', () => {
    const lei =
      'Para as empregadas, a folga cai num domingo pelo menos 1 vez a cada 2 semanas (CLT, art. 386; Portaria 2.041/2026, art. 5º, § 3º).';
    const doisDomingos = [{ data: '2026-12-13', turno: T8 }];
    const com = r.validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-20', turno: T8, outras: doisDomingos, domingoQuinzenal: true });
    assert.deepEqual(
      com.filter((x) => x.regra === 'domingo').map((x) => x.msg),
      [`2 domingos seguidos sem folga (13/12 e 20/12). ${lei}`],
    );
    const sem = r.validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-20', turno: T8, outras: doisDomingos });
    assert.ok(!regras(sem).includes('domingo'), 'sem o sinal, 2 domingos não avisam (a regra do comércio)');
    // Na prévia do "Gerar escala": a opção vai pelo avisosDaGeracao.
    const dias = r.gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: '2026-12-21', dataFim: '2027-01-10', folgasSemana: [1, 2] });
    const previa = r.avisosDaGeracao({ jornadaTipo: '5x2', turno: T8, dias, outras: [], de: '2026-12-21', ate: '2027-01-10', domingoQuinzenal: true });
    assert.deepEqual(
      previa.filter((x) => x.regra === 'domingo').map((x) => x.msg),
      [`3 domingos seguidos sem folga (27/12, 03/01 e 10/01). ${lei}`],
    );
    const previaSemOSinal = r.avisosDaGeracao({ jornadaTipo: '5x2', turno: T8, dias, outras: [], de: '2026-12-21', ate: '2027-01-10' });
    assert.match(previaSemOSinal.find((x) => x.regra === 'domingo')?.msg ?? '', /No comércio, a folga cai num domingo pelo menos 1 vez a cada 3 semanas/);
  });
  caso('o menor de 18 (CF, art. 7º, XXXIII; CLT, art. 404): 19h–3h, 21h–23h e 4h–10h barram; 10h–19h passa', () => {
    const turnoDe = (horaInicio, horaFim) => ({ horaInicio, horaFim, pausaInicio: null, pausaFim: null });
    const menorNoite = (t, menor18) =>
      r.validarAlocacao({ jornadaTipo: 'horista', data: '2027-01-12', turno: t, outras: [], menor18 }).filter((x) => x.regra === 'menor_noite');
    for (const [ini, fim] of [
      ['19:00', '03:00'],
      ['21:00', '23:00'],
      ['04:00', '10:00'],
    ]) {
      const v = menorNoite(turnoDe(ini, fim), true);
      assert.equal(v.length, 1, `${ini}–${fim} toca as 22h às 5h: barra`);
      assert.equal(v[0].nivel, 'bloqueio');
      assert.equal(v[0].msg, r.MSG_MENOR_NOITE);
      assert.equal(menorNoite(turnoDe(ini, fim), false).length, 0, 'sem a marca, nada');
    }
    assert.equal(menorNoite(turnoDe('10:00', '19:00'), true).length, 0, '10h–19h não toca a noite');
    assert.equal(menorNoite(turnoDe('05:00', '13:00'), true).length, 0, 'começar às 5h já é fora da noite');
    assert.equal(menorNoite(turnoDe('17:00', '22:00'), true).length, 0, 'sair às 22h não entra na noite');
    assert.equal(
      r.MSG_MENOR_NOITE,
      'Menor de 18: o turno passa das 22h. A lei proíbe trabalho noturno, das 22h às 5h, antes dos 18 (Constituição Federal, art. 7º, XXXIII; CLT, art. 404).',
    );
  });
  caso('em admissão: qualquer turno barra; a geração devolve os dois sinais como aviso, uma frase cada', () => {
    const v = r.validarAlocacao({ jornadaTipo: '5x2', data: '2027-01-12', turno: T8, outras: [], admissaoPendente: true });
    assert.deepEqual(
      v.filter((x) => x.regra === 'admissao_pendente').map((x) => [x.nivel, x.msg]),
      [['bloqueio', 'Ainda em admissão: a lista do que falta está em Pessoas › Contratação › Admissões.']],
    );
    const noite = { horaInicio: '19:00', horaFim: '03:00', pausaInicio: '22:00', pausaFim: '23:00' };
    const dias = r.gerarDiasTrabalho({ jornadaTipo: '12x36', dataInicio: '2027-01-11', dataFim: '2027-01-24' });
    const previa = r.avisosDaGeracao({ jornadaTipo: '12x36', turno: noite, dias, outras: [], de: '2027-01-11', ate: '2027-01-24', menor18: true, admissaoPendente: true });
    assert.deepEqual(
      previa.filter((x) => x.regra === 'menor_noite' || x.regra === 'admissao_pendente').map((x) => [x.regra, x.nivel]),
      [
        ['admissao_pendente', 'aviso'],
        ['menor_noite', 'aviso'],
      ],
    );
    const semSinais = r.avisosDaGeracao({ jornadaTipo: '12x36', turno: noite, dias, outras: [], de: '2027-01-11', ate: '2027-01-24' });
    assert.ok(!regras(semSinais).some((x) => x === 'menor_noite' || x === 'admissao_pendente'), 'sem os sinais, nada');
  });
  caso('o "Gerar escala" passa o sinal da pessoa à prévia (a mesma regra do servidor) e lê pela rota da escala', () => {
    const tela = semComentarios(ler(join(raiz, 'src', 'components', 'escala', 'gerar-escala-wizard.tsx')));
    assert.match(tela, /domingoQuinzenal/, 'gerar-escala-wizard.tsx não passa o domingoQuinzenal ao avisosDaGeracao');
    assert.match(tela, /api\s*\.escalaRegrasDasPessoas\(/, 'gerar-escala-wizard.tsx não lê o sinal pela rota escala/regras-das-pessoas');
  });
  caso('5x2 de segunda a sexta, 8h: nenhum aviso', () => {
    const dias = r.gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: '2026-12-21', dataFim: '2027-01-31', folgasSemana: [0, 6] });
    assert.deepEqual(r.avisosDaGeracao({ jornadaTipo: '5x2', turno: T8, dias, outras: [], de: '2026-12-21', ate: '2027-01-31' }), []);
  });
  caso('a hora pelo divisor da data: 220, 210 e 200; arredonda a centavo uma vez (a vaga CLT)', () => {
    assert.equal(r.divisorDaHora('2026-12-15'), 220);
    assert.equal(r.divisorDaHora('2026-12-16'), 210);
    assert.equal(r.divisorDaHora('2027-12-16'), 200);
    assert.equal(r.horaPeloDivisor(2100, '2027-01-04'), 10);
    assert.equal(r.horaPeloDivisor(1637.21, '2027-01-04'), 7.8);
    assert.equal(r.horaPeloDivisor(0, '2027-01-04'), null);
    assert.equal(r.DATA_INICIO_40H, '16/12/2027');
  });
  caso('data vazia ou fora do formato não quebra nem gira sem fim (o campo de data apagado na tela)', () => {
    assert.deepEqual(r.avisosDaGeracao({ jornadaTipo: '5x2', turno: T8, dias: [], outras: [], de: '', ate: '' }), []);
    assert.deepEqual(r.gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: '20261-12-14', dataFim: '20261-12-14' }), []);
    const v = r.validarAlocacao({ jornadaTipo: '5x2', data: '9999-12-31', turno: T8, outras: [] });
    assert.ok(Array.isArray(v));
  });

  caso('o "Gerar escala" usa a cópia das regras, sem conta própria e sem a data escrita à mão', () => {
    const tela = semComentarios(ler(join(raiz, 'src', 'components', 'escala', 'gerar-escala-wizard.tsx')));
    assert.match(tela, /from '@\/lib\/regras-escala'/);
    for (const proibido of ['const jornadaMaxima', 'const folgasExigidas', 'const ehCiclo', '8.8', '7.34', '15/12/2026', '16/12/2026']) {
      assert.ok(!tela.includes(proibido), `gerar-escala-wizard.tsx voltou a ter conta ou data própria: ${proibido}`);
    }
  });
  caso('a lista de tipos do cadastro é a do servidor, e a 6x1 e a 5x1 dizem até quando valem pela constante', () => {
    const constantes = ler(join(raiz, 'src', 'components', 'cadastros', 'constants.ts'));
    const bloco = constantes.slice(constantes.indexOf('export const JORNADAS'));
    const lista = bloco.slice(0, bloco.indexOf('];'));
    const valores = [...lista.matchAll(/value: '([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual([...valores].sort(), [...r.TIPOS_DE_ESCALA].sort());
    for (const tipo of r.TIPOS_DE_UMA_FOLGA) {
      assert.match(lista, new RegExp(`value: '${tipo}', label: \`[^\`]*só até \\$\\{DATA_FIM_44H\\}\``));
    }
    assert.ok(!semComentarios(lista).includes('15/12/2026'), 'constants.ts escreve a data à mão');
  });
  caso('a página inicial não promete a 6x1 nem um número de horas que muda com a lei', () => {
    const pagina = ler(join(raiz, 'src', 'app', 'page.tsx'));
    assert.ok(!pagina.includes('6x1'), 'page.tsx ainda cita a 6x1');
    for (const horas of ['44 horas', '42 horas', '40 horas']) assert.ok(!pagina.includes(horas), `page.tsx cita "${horas}"`);
  });

  console.log(`check:escala — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
