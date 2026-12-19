// Confere a tela do ponto oficial pela Secullum (fase P1; protótipo `mockups/regem-ponto-secullum.html`) sem navegador:
//  1) as regras puras de `src/lib/ponto-oficial.ts` — a hora no fuso da loja, as situações de hoje e do mês, os selos, os
//     totais e as caras do cartão; "não li" nunca vira "não bateu" nem falta (V37);
//  2) os corpos que a tela manda contra os campos que o servidor aceita em cada porta (V158) — lidos como TEXTO de
//     `backend/src/modules/ponto-oficial/ponto-oficial-ligacao.service.ts` (o arquivo importa o Nest);
//  3) as listas iguais nos dois lados (os tipos do relógio, as situações de hoje, os estados da ligação);
//  4) os caminhos de menu que os textos citam existem como estão escritos (V65).
// Uso: npm run check:ponto-oficial
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const backend = join(aqui, '..', '..', 'backend', 'src', 'modules', 'ponto-oficial');
const tmp = mkdtempSync(join(tmpdir(), 'check-ponto-oficial-'));
// O fim de linha vira LF (no Windows, com autocrlf, a cópia de trabalho vem com CRLF).
const ler = (...partes) => readFileSync(join(...partes), 'utf8').replace(/\r\n/g, '\n');
const js = ts.transpileModule(ler(src, 'lib', 'ponto-oficial.ts'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const soltos = [...js.matchAll(/from ['"]([^'"]+)['"]/g)].map((m) => m[1]);
if (soltos.length) throw new Error(`check:ponto-oficial — lib/ponto-oficial.ts importa ${soltos.join(', ')}: transpile junto e troque o caminho`);
writeFileSync(join(tmp, 'ponto-oficial.mjs'), js);

let n = 0;
const falhas = [];
// Cada conferência roda mesmo com a anterior reprovada (a lista inteira do que falta aparece de uma vez).
const caso = (nome, fn) => {
  try {
    fn();
    n++;
    console.log('  ✓', nome);
  } catch (e) {
    falhas.push(nome);
    console.log('  ✗', nome);
    console.log(`    ${String(e?.message ?? e).split('\n')[0]}`);
  }
};

try {
  const P = await import(pathToFileURL(join(tmp, 'ponto-oficial.mjs')).href);
  const HOJE = '2026-12-19';

  console.log('check:ponto-oficial — as regras da tela');
  caso('a hora no fuso da loja: hoje, ontem e outro dia (e o ano só quando muda)', () => {
    assert.equal(P.quandoFoi('2026-12-19T13:42:00Z', HOJE), 'Hoje às 10:42');
    assert.equal(P.quandoFoi('2026-12-19T02:30:00Z', HOJE), 'Ontem às 23:30'); // 23:30 do dia 18 em Brasília
    assert.equal(P.quandoFoi('2026-12-17T01:10:00Z', HOJE), '16/12 às 22:10');
    assert.equal(P.quandoFoi('2025-11-30T15:00:00Z', HOJE), '30/11/2025 às 12:00');
    assert.equal(P.quandoFoi(null, HOJE), '—');
    assert.equal(P.desdeCurto('2026-12-19T11:12:00Z', HOJE), '08:12');
    assert.equal(P.desdeCurto('2026-12-18T22:10:00Z', HOJE), 'ontem às 19:10');
    assert.equal(P.quandoNaFrase('2026-12-19T06:10:00Z', HOJE, true), 'hoje às 03:10');
    assert.equal(P.quandoNaFrase('2026-12-19T06:10:00Z', HOJE), 'às 03:10');
    assert.equal(P.quandoNaFrase('2026-12-01T06:40:00Z', HOJE), 'em 01/12 às 03:40');
  });
  caso('as horas, a duração, o mês e as competências dos atalhos (janeiro volta a dezembro do ano anterior)', () => {
    assert.equal(P.horaCurta('10:00:00'), '10:00');
    assert.equal(P.horaCurta('7:00'), '—');
    assert.equal(P.duracao(7), '7 min');
    assert.equal(P.duracao(90), '1 h 30 min');
    assert.equal(P.duracao(120), '2 h');
    assert.equal(P.duracao(0), '0');
    assert.equal(P.duracao(null), '0');
    assert.deepEqual(P.competenciasDaTela('2026-12-19'), { este: '2026-12', passado: '2026-11' });
    assert.deepEqual(P.competenciasDaTela('2027-01-05'), { este: '2027-01', passado: '2026-12' });
    assert.equal(P.nomeDoMes('2026-11', HOJE), 'novembro');
    assert.equal(P.nomeDoMes('2025-11', HOJE), 'novembro de 2025');
    assert.equal(P.diaCurto('2026-12-19', true), 'sáb 19/12');
  });
  caso('"não li" nunca vira "não bateu" nem falta (V37)', () => {
    const p = { colaboradorId: 'c', nome: 'Ana', unidadeId: 'u', escala: { inicio: '10:00:00', fim: '18:00:00' }, batidas: [], situacao: 'sem_leitura', atrasoMin: 0, saiu: false };
    const s = P.seloDeHoje(p, '08:12');
    assert.equal(s.texto, 'Sem leitura desde 08:12');
    assert.ok(!/não bateu|falt/i.test(s.texto));
    assert.deepEqual(P.filtrosDeHoje(p), ['semleitura']);
    const t = P.totaisDeHoje([p, { ...p, situacao: 'nao_bateu' }]);
    assert.equal(t.naoBateram, 1, 'só quem a leitura viu sem batida conta como "ainda não bateu"');
    assert.equal(t.semLeitura, 1);
    // O dia sem leitura da Secullum (o cartão não chegou) não é falta.
    assert.deepEqual(P.seloDoDia({ situacao: 'nao_lido', escala: { inicio: '10:00', fim: '18:00' }, previa: null, falta: false }), [{ texto: 'Não lido', tom: 'neutro' }]);
  });
  caso('as situações de hoje: bater com atraso e sem escala também contam em "Bateram"', () => {
    const base = { colaboradorId: 'c', nome: 'Ana', unidadeId: 'u', escala: { inicio: '10:00', fim: '18:00' }, batidas: ['10:12'], atrasoMin: 12, saiu: false };
    assert.deepEqual(P.filtrosDeHoje({ ...base, situacao: 'atraso' }), ['bateram', 'atraso']);
    assert.deepEqual(P.filtrosDeHoje({ ...base, situacao: 'sem_escala' }), ['bateram', 'semescala']);
    assert.equal(P.seloDeHoje({ ...base, situacao: 'atraso' }, null).texto, 'Atrasou 12 min');
    assert.equal(P.seloDeHoje({ ...base, situacao: 'nao_bateu', batidas: [] }, null).texto, 'Ainda não bateu · escala às 10:00');
    assert.equal(P.seloDeHoje({ ...base, situacao: 'bateu', batidas: ['10:00', '18:00'], saiu: true }, null).texto, 'Já saiu');
    assert.equal(P.textoDasBatidas(['10:07:00', '14:02']), 'Entrada 10:07 · Saída 14:02');
    const todas = P.situacoesDeHoje('08:12').map((o) => o.chave);
    assert.deepEqual(todas, ['bateram', 'atraso', 'naobateu', 'tarde', 'semescala', 'folga', 'semleitura', 'semlig']);
    assert.equal(P.situacoesDeHoje('08:12').find((o) => o.chave === 'semleitura').rotulo, 'Sem leitura desde 08:12');
  });
  caso('o mês: as horas da Secullum, o selo e os totais (sem cálculo não vira zero)', () => {
    const lig = { situacao: 'ligado', atrasos: 2, faltas: 1, horas: { normais: 6000, noturnas: 120, extras: 90 }, calculadoEm: '2026-12-19T06:10:00Z' };
    assert.deepEqual(P.filtrosDoMes(lig), ['atraso', 'falta', 'extra']);
    assert.deepEqual(P.filtrosDoMes({ ...lig, atrasos: 0, faltas: 0, horas: null }), ['semcalculo']);
    assert.deepEqual(P.filtrosDoMes({ situacao: 'sem_ligacao', atrasos: 0, faltas: 0, horas: null }), ['semlig']);
    assert.deepEqual(P.seloDoMes({ ...lig, atrasos: 0, faltas: 0 }), [{ texto: 'Em dia', tom: 'ok' }]);
    assert.deepEqual(P.totaisDoMes([lig, { situacao: 'sem_ligacao', atrasos: 0, faltas: 0, horas: null }]), { extras: 90, faltas: 1, atrasos: 2, semLigacao: 1 });
    assert.equal(P.calculadoEm([{ calculadoEm: '2026-12-19T06:10:00Z' }, { calculadoEm: '2026-12-19T06:05:00Z' }, { calculadoEm: null }]), '2026-12-19T06:05:00.000Z');
    assert.equal(P.calculadoEm([{ calculadoEm: null }]), null);
  });
  caso('o cartão: as caras e os selos de cada estado; a linha da leitura', () => {
    assert.equal(P.caraDoCartao('suspensa'), 'religar');
    assert.equal(P.caraDoCartao('desligado'), 'nao_ligado');
    assert.equal(P.seloDoEstado('configurando').texto, 'Ligação pela metade');
    assert.ok(P.temListas('suspensa') && !P.temListas('desligado') && !P.temListas('configurando'));
    assert.equal(P.linhaDaLeitura('ligado', { em: '2026-12-19T13:42:00Z', emDia: true }, HOJE).texto, 'Ponto oficial: Secullum · Atualizado às 10:42');
    assert.equal(P.linhaDaLeitura('ligado', { em: '2026-12-19T11:12:00Z', emDia: false }, HOJE).texto, 'Ponto oficial: Secullum · Última leitura às 08:12');
    assert.equal(P.linhaDaLeitura('precisa_religar', { em: '2026-12-19T11:12:00Z', emDia: false }, HOJE).texto, 'Ponto oficial: Secullum · Precisa religar · Última leitura às 08:12');
    assert.equal(P.linhaDaLeitura('ligado', { em: null, emDia: false }, HOJE).texto, 'Ponto oficial: Secullum · Lendo pela primeira vez');
    assert.equal(P.juntarNomes(['Centro', 'Norte', 'Sul']), 'Centro, Norte e Sul');
  });
  caso('as lojas do passo 3: sem CNPJ ou sem a empresa de mesmo CNPJ não se marcam', () => {
    assert.equal(P.lojaPodeUsar({ cnpj: null, empresa: null }).pode, false);
    assert.equal(P.lojaPodeUsar({ cnpj: '12345678000190', empresa: null }).pode, false);
    assert.equal(P.lojaPodeUsar({ cnpj: '12345678000190', empresa: { documento: '12345678000190', nome: 'X', desativada: false } }).pode, true);
    assert.equal(P.cnpjComPontos('12345678000190'), '12.345.678/0001-90');
  });
  caso('o console: a situação de cada ligação (suspensa = precisa religar com 3 recusas)', () => {
    assert.equal(P.situacaoNoConsole({ estado: 'ligado', suspensa: false }), 'emdia');
    assert.equal(P.situacaoNoConsole({ estado: 'precisa_religar', suspensa: true }), 'suspensa');
    assert.equal(P.situacaoNoConsole({ estado: 'precisa_religar', suspensa: false }), 'religar');
    assert.equal(P.situacaoNoConsole({ estado: 'desligado', suspensa: false }), 'desligada');
  });

  caso('o terminal e o "Meu ponto" (PS-4): a leitura antes, a recusa depois, e "não li" deixa marcar', () => {
    const lido = P.pontoNaLoja({ pontoNaSecullum: true, pontoNaSecullumDesde: '2026-12-19T12:10:00Z', pontoDoRegemDesligado: false, codigoDoPonto: 'PONTO_NA_SECULLUM', fraseDoPonto: 'O ponto desta loja é batido no relógio da Secullum.', marcacoesNaoGravadas: [], marcacoesNaoGravadasLidas: true });
    const b = P.bloqueioDaLoja(lido);
    assert.equal(b.codigo, 'PONTO_NA_SECULLUM');
    assert.deepEqual(P.textoDoBloqueio(b, 'terminal').linhas, [
      'Bata o ponto no relógio de ponto da loja.',
      'Este terminal não marca o ponto nesta loja desde 19/12/2026, quando o presidente ligou o ponto oficial, para a loja não ter dois registros.',
    ]);
    assert.equal(P.textoDoBloqueio(b, 'meu_ponto').titulo, 'O ponto desta loja é marcado no aparelho de ponto');
    // O "Meu ponto" lê `codigo` e `frase`; o PIN, `codigoDoPonto` e `fraseDoPonto`.
    assert.equal(P.bloqueioDaLoja(P.pontoNaLoja({ codigo: 'PONTO_DO_REGEM_DESLIGADO', frase: 'Desligado.' })).frase, 'Desligado.');
    // Não leu: nada bloqueia (a porta do servidor confere de novo).
    const naoLeu = P.pontoNaLoja({ pontoNaSecullum: null, codigo: null });
    assert.equal(naoLeu.pontoNaSecullum, null);
    assert.equal(P.bloqueioDaLoja(naoLeu), null);
    assert.equal(P.pontoNaLoja({ codigo: 'OUTRA_COISA' }).codigo, null, 'código desconhecido não bloqueia');
    // A recusa 409 com o código liga o aviso; outra recusa não.
    assert.equal(P.bloqueioDaRecusa({ status: 409, code: 'PONTO_NA_SECULLUM', message: 'x' }).codigo, 'PONTO_NA_SECULLUM');
    assert.equal(P.bloqueioDaRecusa({ status: 409, code: 'OUTRO' }), null);
    assert.equal(P.bloqueioDaRecusa({ status: 403, code: 'PONTO_NA_SECULLUM' }), null);
    assert.equal(P.bloqueioDaRecusa(null), null);
  });
  caso('as marcações não gravadas: a da pessoa e a que a gestão lê (sem o CPF; "da pessoa", sem gênero)', () => {
    const t = P.textoDasNaoGravadas([{ id: 'r1', colaboradorId: 'c', unidadeId: 'u', tipo: 'entrada', marcadoEm: '2026-12-19T12:40:00Z', desde: '2026-12-19T12:10:00Z' }], HOJE);
    assert.equal(t.titulo, '1 marcação guardada sem internet não foi gravada');
    assert.deepEqual(t.itens, ['Entrada às 09:40']);
    assert.equal(t.explicacao, 'O ponto oficial desta loja passou a ser o da Secullum hoje às 09:10. Bata no aparelho de ponto da loja; se já bateu lá, não precisa fazer nada.');
    assert.equal(P.textoDasNaoGravadas([], HOJE), null);
    const g = { id: 'r1', colaboradorId: 'c', nome: 'Bruno Lima', unidadeId: 'u', loja: 'Centro', tipo: 'entrada', origem: 'terminal', marcadoEm: '2026-12-19T12:40:00Z', dia: HOJE, desde: '2026-12-19T12:10:00Z', recusadaEm: '2026-12-19T13:00:00Z', batidasNaSecullum: ['10:12'] };
    assert.deepEqual(P.frasesDaNaoGravada(g, HOJE), [
      'Bruno Lima marcou a entrada às 09:40 no terminal do Regem, sem internet, depois de o ponto oficial ligar (09:10).',
      'Na Secullum, as batidas da pessoa nesse dia: 10:12.',
    ]);
    assert.equal(P.frasesDaNaoGravada({ ...g, batidasNaSecullum: null }, HOJE).length, 1, 'sem a Secullum (nulo), não diz "nenhuma batida"');
    assert.equal(P.frasesDaNaoGravada({ ...g, batidasNaSecullum: [] }, HOJE)[1], 'Na Secullum, nenhuma batida da pessoa nesse dia.');
  });

  console.log('check:ponto-oficial — os corpos contra as portas do servidor (V158)');
  const servico = ler(backend, 'ponto-oficial-ligacao.service.ts');
  const metodo = (nome) => {
    const i = servico.indexOf(`async ${nome}(`);
    assert.ok(i >= 0, `não achei o método ${nome} no serviço da ligação`);
    const fim = servico.slice(i + 1).search(/\n {2}(async |private |\/\*\*)/);
    return servico.slice(i, fim < 0 ? undefined : i + 1 + fim);
  };
  const lista = (trecho, rotulo) => {
    const m = trecho.match(/soOsCampos\((?:dto|l), \[([^\]]*)\]\)/);
    assert.ok(m, `${rotulo}: não achei o soOsCampos`);
    return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  };
  const camposDoLogin = lista(servico.slice(servico.indexOf('function lerLogin(')), 'lerLogin');
  caso('ligar e religar mandam só o e-mail e a senha (o lerLogin dos dois)', () => {
    assert.ok(metodo('ligar').includes('lerLogin(dto)') && metodo('religar').includes('lerLogin(dto)'));
    assert.deepEqual(Object.keys(P.corpoDoLogin(' a@b.c ', 'x')).sort(), camposDoLogin);
    assert.equal(P.corpoDoLogin(' a@b.c ', ' x ').senha, ' x ', 'a senha vai como foi digitada');
  });
  caso('o banco manda só o bancoId', () => {
    assert.deepEqual(Object.keys(P.corpoDoBanco(7)).sort(), lista(metodo('escolherBanco'), 'escolherBanco'));
  });
  // Cada campo que a tela manda tem de estar na lista da porta (a porta pode aceitar mais: o opcional que a tela não usa).
  const soAceitos = (manda, aceita, rotulo) => {
    const fora = manda.filter((k) => !aceita.includes(k));
    assert.deepEqual(fora, [], `${rotulo}: a porta recusaria ${fora.join(', ')} (aceita ${aceita.join(', ')})`);
  };
  caso('as lojas mandam as lojas e o ciente; cada loja, o id, o usar e o tipo (nulo na desmarcada)', () => {
    const m = metodo('gravarLojas');
    const [topo, item] = [...m.matchAll(/soOsCampos\((?:dto|l), \[([^\]]*)\]\)/g)].map((x) => [...x[1].matchAll(/'([^']+)'/g)].map((y) => y[1]).sort());
    const corpo = P.corpoDasLojas([{ unidadeId: 'u1', usar: true, tipoRelogio: 'rep_c_1510' }, { unidadeId: 'u2', usar: false, tipoRelogio: 'rep_p' }], true);
    assert.deepEqual(Object.keys(corpo).sort(), topo);
    soAceitos(Object.keys(corpo.lojas[0]), item, 'cada loja');
    for (const k of ['unidadeId', 'usar', 'tipoRelogio']) assert.ok(item.includes(k), `a porta das lojas não aceita ${k}`);
    assert.equal(corpo.lojas[1].tipoRelogio, null);
  });
  caso('desligar manda a escolha do terminal (PS-5), o campo que a porta da parte 2 exige', () => {
    const m = metodo('desligar');
    const aceita = lista(m, 'desligar');
    assert.deepEqual(Object.keys(P.corpoDoDesligar(false)).sort(), aceita, 'o servidor do desligar não aceita os campos que a tela manda (PS-5)');
    assert.ok(/terminalVoltaAMarcar/.test(m) && /exigirBooleano|Diga o que\s+acontece|true ou false/.test(m), 'a porta do desligar exige a escolha do terminal');
  });

  caso('PS-4: os códigos da recusa e os campos que a tela lê existem no servidor (o PIN, o "Meu ponto" e a gestão)', () => {
    const comum = ler(backend, '..', '..', 'common', 'ponto-na-secullum.ts');
    for (const c of P.CODIGOS_DO_PONTO) assert.ok(comum.includes(`'${c}'`), `o código ${c} não está em common/ponto-na-secullum.ts`);
    const auth = ler(backend, '..', '..', 'auth', 'auth.service.ts');
    for (const campo of ['pontoNaSecullum', 'pontoNaSecullumDesde', 'pontoDoRegemDesligado', 'codigoDoPonto', 'fraseDoPonto', 'marcacoesNaoGravadas', 'marcacoesNaoGravadasLidas'])
      assert.ok(new RegExp(`\\b${campo}:`).test(auth), `a resposta do PIN não tem ${campo}`);
    const tela = comum.slice(comum.indexOf('export interface SituacaoDoPontoParaATela'), comum.indexOf('export async function situacaoDoPontoParaATela'));
    for (const campo of ['pontoNaSecullum', 'pontoNaSecullumDesde', 'pontoDoRegemDesligado', 'codigo', 'frase', 'marcacoesNaoGravadas', 'marcacoesNaoGravadasLidas'])
      assert.ok(new RegExp(`\\b${campo}:`).test(tela), `o GET /ponto/situacao não tem ${campo}`);
    assert.ok(ler(backend, '..', 'ponto', 'ponto.controller.ts').includes("@Get('situacao')"), 'o GET /ponto/situacao não existe');
    const ctrl = ler(backend, 'ponto-oficial.controller.ts');
    assert.ok(ctrl.includes("@Get('marcacoes-nao-gravadas')"), 'o GET /ponto-oficial/marcacoes-nao-gravadas não existe');
    const consulta = ler(backend, 'ponto-oficial-consulta.service.ts');
    for (const campo of ['batidasNaSecullum', 'recusadaEm', 'maisDeCem']) assert.ok(consulta.includes(campo), `a lista das não gravadas não tem ${campo}`);
    assert.ok(/naoGravadas: await this\.contarNaoGravadas/.test(consulta), 'a situação não conta as não gravadas');
  });

  console.log('check:ponto-oficial — as listas iguais nos dois lados');
  caso('os tipos do relógio', () => {
    const m = ler(backend, 'regras.ts').match(/TIPOS_DE_RELOGIO: readonly TipoDoRelogio\[\] = \[([^\]]*)\]/);
    assert.ok(m);
    assert.deepEqual([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]), [...P.TIPOS_DE_RELOGIO]);
    for (const t of P.TIPOS_DE_RELOGIO) assert.ok(P.ROTULO_DO_RELOGIO[t], `sem rótulo para ${t}`);
  });
  caso('as situações de hoje e os estados da ligação', () => {
    const c = ler(backend, 'ponto-oficial-consulta.service.ts');
    const tipo = (nome) => [...c.match(new RegExp(`export type ${nome} = ([^;]+);`))[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
    const daTela = ler(src, 'lib', 'ponto-oficial.ts');
    const tipoDaTela = (nome) => [...daTela.match(new RegExp(`export type ${nome} = ([^;]+);`))[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
    assert.deepEqual(tipoDaTela('SituacaoDeHoje'), tipo('SituacaoDeHoje'));
    assert.deepEqual(tipoDaTela('EstadoDaLigacao'), tipo('EstadoDaLigacao'));
    // Cada situação de hoje cai em pelo menos um filtro da tela.
    for (const s of tipo('SituacaoDeHoje')) assert.ok(P.filtrosDeHoje({ situacao: s }).length, s);
  });

  console.log('check:ponto-oficial — os caminhos de menu que os textos citam (V65)');
  caso('Pessoas › Gerenciamento de ponto, Cadastros › Colaboradores › Dados pessoais e Financeiro › Configuração', () => {
    const shell = ler(src, 'components', 'app-shell', 'shell.tsx');
    const grupo = (rotulo) => {
      const i = shell.indexOf(`label: '${rotulo}', icon:`);
      assert.ok(i >= 0, `o grupo "${rotulo}" não está no menu`);
      return shell.slice(i, shell.indexOf('],', i));
    };
    assert.ok(grupo('Pessoas').includes("label: 'Gerenciamento de ponto'"));
    assert.ok(grupo('Financeiro').includes("label: 'Configuração'"));
    assert.ok(shell.includes("href: '/cadastros', label: 'Cadastros'"));
    // O desligar com "continua sem marcar" aponta onde religar o terminal: Visão C&O › Módulos do produto › Terminal de Ponto.
    assert.ok(shell.includes("href: '/diretoria', label: 'Visão C&O'"));
    assert.ok(ler(src, 'app', 'diretoria', 'page.tsx').includes('Módulos do produto'));
    assert.ok(ler(backend, '..', 'modulo', 'modulo.service.ts').includes("{ chave: 'terminal_ponto', label: 'Terminal de Ponto'"));
    assert.ok(ler(src, 'components', 'cadastros', 'build-secoes.ts').includes("titulo: 'Colaboradores'"));
    assert.ok(ler(src, 'components', 'cadastros', 'dados-pessoais.tsx').includes('Dados pessoais'));
    // PS-3: sem o módulo, o item aparece para a gestão.
    assert.match(shell, /href: '\/pessoas', label: 'Gerenciamento de ponto'[^}]*semModuloParaGestao: true/);
    assert.match(shell, /temModulo\(c\.modulo, modulos\) \|\| \(!!c\.semModuloParaGestao && \(isPres \|\| cat === 'gerente'\)\)/);
  });

  if (falhas.length) {
    console.log(`check:ponto-oficial — ${falhas.length} reprovada(s): ${falhas.join(' | ')}`);
    process.exitCode = 1;
  } else console.log(`check:ponto-oficial — ${n} conferências ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
