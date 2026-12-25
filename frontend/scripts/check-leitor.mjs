// O LEITOR DE DOCUMENTOS na tela (Vencimentos e Pessoas; mig 617) — `src/lib/ficha-do-papel.ts`, `guardar-papel.ts`,
// `ajustes-do-leitor.ts`, `api-leitor.ts`, `api-vencimentos.ts` e `api-afastamento.ts`:
//   1) a ficha volta como veio: só o que a pessoa mudou é outro, e o número na caixa volta a ser o mesmo número (V164);
//   2) a lista dos campos: uma linha por campo, na ordem do papel, o que falta acrescentar e de que campo é a recusa;
//   3) o papel ao lado: os trechos de cada página, as páginas lidas e o "em 12 dias";
//   4) o corpo da conta e do "Guardar", campo a campo, conforme de onde o papel veio;
//   5) os ajustes: o "Não avisar", a ida e a volta, e só o que mudou (V16);
//   6) quantos dias de afastamento;
//   7) o que a tela repete do servidor é IGUAL ao dele (V74): os tipos de papel, as opções dos ajustes, os tetos, as situações e as
//      recusas tratadas pelo nome;
//   8) cada chamada vai a uma rota que existe, só com os campos que a porta lê (V100, V158);
//   9) os caminhos de menu escritos nas telas e nas frases do servidor existem (V65).
// Os papéis são os do roteiro de tela (`roteiros/leitor-de-documentos-respostas.json`), gravados pela API de verdade.
// Sem o `backend/` na cópia (a imagem só do frontend), as partes 7 a 9 e a volta do número ficam de fora, e o script diz isso.
// Uso: npm run check:leitor
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const SERVIDOR = join(aqui, '..', '..', 'backend', 'src');
const temServidor = existsSync(join(SERVIDOR, 'modules', 'vencimentos', 'leitor'));
const tela = (...p) => readFileSync(join(aqui, '..', 'src', ...p), 'utf8');
const servidor = (...p) => readFileSync(join(SERVIDOR, ...p), 'utf8');
const doLeitor = (nome) => servidor('modules', 'vencimentos', 'leitor', nome);

const tmp = mkdtempSync(join(tmpdir(), 'check-leitor-'));
const guardar = (nome, texto) => writeFileSync(join(tmp, `${nome}.mjs`), texto);
const emJs = (texto) => ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
// O `api.ts` de verdade lê o navegador inteiro: aqui basta o que os clientes usam dele.
guardar(
  'api',
  `export class ApiError extends Error { constructor(o) { super(o.message); Object.assign(this, o); } }
   export const MSG_MUITAS_CHAMADAS = 'muitas';
   export const apiBase = () => 'http://api/api/v1';
   export const clearToken = () => {}; export const getJwt = () => null; export const getUnidadeAtual = () => null;`,
);
const LIBS = ['api-vencimentos', 'api-leitor', 'api-afastamento', 'ficha-do-papel', 'guardar-papel', 'ajustes-do-leitor'];
for (const nome of LIBS) guardar(nome, emJs(tela('lib', `${nome}.ts`)).replace(/from '\.\/([\w-]+)'/g, "from './$1.mjs'"));
// Como o servidor lê o número que a pessoa digitou, tirado do arquivo dele.
if (temServidor) guardar('numero', emJs(/export function numeroDoPapel[\s\S]*?\n\}/.exec(doLeitor('ficha.ts'))[0]));
const F = await abrir('ficha-do-papel');
const G = await abrir('guardar-papel');
const J = await abrir('ajustes-do-leitor');
const { apiLeitor } = await abrir('api-leitor');
const { apiVencimentos } = await abrir('api-vencimentos');
const { apiAfastamento, quantosDias, MAIOR_AFASTAMENTO } = await abrir('api-afastamento');
const numeroDoPapel = temServidor ? (await abrir('numero')).numeroDoPapel : null;
rmSync(tmp, { recursive: true, force: true });

const R = JSON.parse(readFileSync(join(aqui, '..', 'roteiros', 'leitor-de-documentos-respostas.json'), 'utf8'));
const FAMILIAS = R['opções'].leitor.familias;
const lido = (nome) => ({ ...R[nome], catalogo: FAMILIAS[R[nome].tipo], ficha: R[nome].leitura.ficha });

const falhas = [];
async function parte(nome, corpo) {
  try {
    await corpo();
  } catch (e) {
    falhas.push(`${nome}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const UM = '11111111-1111-4111-8111-111111111111';
const DOIS = '22222222-2222-4222-8222-222222222222';
const LOJA = '33333333-3333-4333-8333-333333333333';
const auto = lido('ler · auto');
const contrato = lido('ler · contrato');
const cortado = lido('ler · auto cortado');
const campo = (papel, chave) => papel.ficha.campos.find((c) => c.chave === chave);
const doCatalogo = (papel, chave) => papel.catalogo.find((c) => c.chave === chave);

await parte('1) a ficha volta como veio', () => {
  for (const papel of [auto, contrato, cortado, lido('ler · luz'), lido('ler · seguro'), lido('ler · convenção')])
    assert.deepEqual(F.fichaComEdicoes(papel.ficha, {}, papel.catalogo), papel.ficha, 'sem mudança, a ficha é a mesma');

  // Mudar um campo troca só as partes dele: a página, o trecho e o selo vão como vieram, e quem tira o selo é o servidor.
  const prazo = campo(auto, 'prazo');
  const textos = { ...F.textosDasPartes(doCatalogo(auto, 'prazo'), prazo.partes), quantos: ' 10 ' };
  const mudada = F.fichaComEdicoes(auto.ficha, { prazo: { textos } }, auto.catalogo);
  assert.deepEqual(campo({ ficha: mudada }, 'prazo'), { ...prazo, partes: { ...Object.fromEntries(Object.entries(prazo.partes).map(([k, v]) => [k, v === null ? null : String(v)])), quantos: '10' } });
  assert.deepEqual(mudada.campos.filter((c) => c.chave !== 'prazo'), auto.ficha.campos.filter((c) => c.chave !== 'prazo'), 'os outros campos não mudam');

  // Tirar, e deixar tudo em branco, é o mesmo: o campo não vai.
  const vazio = Object.fromEntries(Object.keys(textos).map((k) => [k, ' ']));
  for (const e of [{ tirado: true }, { textos: vazio }]) assert.equal(campo({ ficha: F.fichaComEdicoes(auto.ficha, { prazo: e }, auto.catalogo) }, 'prazo'), undefined);
  // Do campo que ninguém leu vão só a chave e as partes; o que o papel não tem não vai.
  const aMao = F.fichaComEdicoes(F.fichaVazia(auto.ficha.versao), { multa: { textos: { valor: '4.200,00' } }, inventado: { textos: { x: '1' } } }, auto.catalogo);
  assert.deepEqual(aMao, { versao: auto.ficha.versao, campos: [{ chave: 'multa', partes: { valor: '4.200,00' } }], perguntas: [], mandaFazer: false, paginasLidas: null });

  // A pergunta respondida vira campo; apagada a resposta, ela volta.
  const pergunta = cortado.ficha.perguntas[0];
  const resposta = Object.fromEntries(F.partesParaPreencher(F.campoDaChave(cortado.catalogo, pergunta.chave).campo).map((p) => [p.chave, p.tipo === 'dia' ? '2026-12-18' : p.tipo === 'opcao' ? p.opcoes[0].valor : '15']));
  const respondida = F.fichaComEdicoes(cortado.ficha, { [pergunta.chave]: { textos: resposta } }, cortado.catalogo);
  assert.ok(campo({ ficha: respondida }, pergunta.chave), 'a resposta não virou campo');
  assert.ok(!respondida.perguntas.some((p) => p.chave === pergunta.chave), 'a pergunta respondida continuou na lista');
  const apagada = F.fichaComEdicoes(cortado.ficha, { [pergunta.chave]: { textos: {} } }, cortado.catalogo);
  assert.deepEqual(apagada, cortado.ficha);

  // O que está na caixa.
  const na = (tipo, v) => F.textoDaParte({ tipo }, v);
  assert.deepEqual(
    [na('valor', 4200), na('valor', 0.5), na('numero', 5180), na('numero', 7.5), na('inteiro', 1000), na('sim', true), na('sim', false), na('sim', null), na('dia', '2026-12-30'), na('texto', null), na('opcao', undefined)],
    ['4.200,00', '0,50', '5.180', '7,5', '1000', 'sim', 'nao', '', '2026-12-30', '', ''],
  );
  // Abrir o campo e fechar sem mexer não muda o número: o servidor lê da caixa o mesmo que a leitura deu.
  if (numeroDoPapel) {
    for (const x of [0.01, 0.5, 1, 7.5, 9.99, 180, 999.9, 1000, 1234, 4200, 5180, 12345.67, 1234567, 99999999.99]) assert.equal(numeroDoPapel(na('valor', x)), x, `valor ${x}`);
    for (const x of [0, 0.125, 0.5, 1.234, 7.5, 12.5, 100, 999.999, 1000, 1234, 5180, 1234567]) assert.equal(numeroDoPapel(na('numero', x)), x, `número ${x}`);
  }
});

await parte('2) a lista dos campos', () => {
  const itens = F.itensDaFicha(auto.ficha, {}, auto.catalogo, auto.ficha);
  assert.deepEqual(itens.map((i) => i.chave), [...new Set(itens.map((i) => i.chave))], 'uma linha por campo');
  assert.equal(itens.length, auto.ficha.campos.length + auto.ficha.perguntas.length);
  // A leitura traz os campos e depois as perguntas; na tela, a ordem é a do papel. O que a pessoa acrescenta também vai para o lugar dele.
  const naOrdem = (l) => assert.deepEqual(l.map((i) => i.chave), [...l].sort((a, b) => auto.catalogo.indexOf(a.campo) - auto.catalogo.indexOf(b.campo)).map((i) => i.chave), 'a ordem é a do papel');
  naOrdem(F.itensDaFicha(cortado.ficha, {}, auto.catalogo));
  const vazia = F.fichaVazia(1);
  const acrescentados = F.itensDaFicha(vazia, { multa: { textos: {} }, orgao: { textos: {} } }, auto.catalogo);
  assert.deepEqual(acrescentados.map((i) => i.chave), ['orgao', 'multa']);

  // A pergunta fica no lugar dela, e a resposta não troca a linha de lugar nem de chave.
  const chave = cortado.ficha.perguntas[0].chave;
  const antes = F.itensDaFicha(cortado.ficha, {}, cortado.catalogo);
  const depois = F.itensDaFicha(cortado.ficha, { [chave]: { textos: { dia: '2026-12-18' } } }, cortado.catalogo);
  assert.deepEqual(depois.map((i) => i.chave), antes.map((i) => i.chave));
  const linha = (l) => l.find((i) => i.chave === chave);
  assert.equal(F.semResposta(linha(antes)), true);
  assert.equal(F.semResposta(linha(depois)), false);
  assert.equal(F.semResposta({ ...linha(antes), edicao: { textos: { dia: ' ' } } }), true, 'em branco não é resposta');
  assert.equal(F.semResposta({ ...linha(antes), edicao: { tirado: true } }), true);

  // O que falta acrescentar é o que não está na lista; o que se repete entra item por item, com o nome dele.
  const faltam = F.camposQueFaltam(itens, auto.catalogo).map((f) => f.chave);
  assert.deepEqual([...itens.map((i) => i.chave), ...faltam].sort(), auto.catalogo.map((c) => c.chave).sort());
  const seguro = FAMILIAS.seguro;
  const coberturas = F.camposQueFaltam([], seguro).filter((f) => f.grupo === 'Coberturas');
  assert.equal(coberturas.length, seguro.find((c) => c.chave === 'coberturas').partes[0].opcoes.length);
  assert.deepEqual(coberturas[0], { chave: 'cob_incendio', rotulo: 'Incêndio', grupo: 'Coberturas' });
  assert.equal(F.campoDaChave(seguro, 'cob_incendio').item, 'incendio');
  assert.equal(F.campoDaChave(seguro, 'cob_incendio_2').item, 'incendio', 'a segunda cobertura igual');
  assert.equal(F.campoDaChave(FAMILIAS.conta_luz, 'cob_incendio'), null);
  assert.equal(F.campoDaChave(seguro, 'cob_inventada'), null);
  assert.ok(!F.partesParaPreencher(F.campoDaChave(seguro, 'cob_incendio').campo).some((p) => p.chave === 'qual'), 'qual cobertura já está dito na linha');
  assert.deepEqual(F.chavesQueDecidem(auto.catalogo), auto.catalogo.filter((c) => c.decide).map((c) => c.chave));

  // O que a convenção diz da Escala vem à parte na gaveta: a lista inteira do catálogo, e só ela, em qualquer papel.
  for (const [tipo, catalogo] of Object.entries(FAMILIAS)) {
    const faltam = F.camposQueFaltam([], catalogo);
    const daEscala = faltam.filter((f) => f.grupo === 'O que muda na Escala');
    assert.equal(daEscala.length > 0, tipo === 'convencao', tipo);
    for (const f of faltam) assert.equal(F.ehDaEscala(f.chave), daEscala.includes(f), `${tipo}: ${f.chave}`);
  }

  // De que campo é a recusa: a mensagem começa pelo nome dele, e o nome mais comprido vence.
  const recusa = R['recusa · conta'];
  assert.equal(F.campoDaRecusa(recusa.message, itens), itens.find((i) => recusa.message.startsWith(`${i.rotulo}:`)).chave);
  const nomes = [{ chave: 'a', rotulo: 'Multa' }, { chave: 'b', rotulo: 'Multa: a de saída' }];
  assert.equal(F.campoDaRecusa('Multa: a de saída: confira "Valor".', nomes), 'b');
  assert.equal(F.campoDaRecusa('Multa: confira "Valor".', nomes), 'a');
  assert.equal(F.campoDaRecusa('Sem conexão com o servidor.', nomes), null);

  // O que a pessoa acabou de digitar, enquanto a conta não volta.
  const escrito = (papel, c, textos) => F.textoDigitado(doCatalogo(papel, c), textos);
  assert.equal(escrito(auto, 'prazo', { quantos: '10', unidade: 'dias_uteis', ate: '2026-12-30' }), '10, dias úteis, 30/12/2026');
  assert.equal(escrito(contrato, 'garant', { fianca: 'sim', caucao: 'nao' }), 'Fiança: sim, Caução: não');
  assert.equal(escrito(auto, 'prazo', {}), '');
});

await parte('3) o papel ao lado', () => {
  const trechos = F.trechosDoPapel(contrato.ficha);
  const paginas = trechos.map((t) => t.pagina ?? Infinity);
  assert.deepEqual(paginas, [...paginas].sort((a, b) => a - b), 'as páginas em ordem, e o que não se achou por último');
  assert.equal(trechos.flatMap((t) => t.trechos).length, contrato.ficha.campos.filter((c) => c.trecho).length, 'todo trecho citado aparece uma vez');
  // A página da pergunta aparece mesmo sem nada citado dela: é lá que a pessoa vai conferir.
  const { pagina } = cortado.ficha.perguntas[0];
  assert.ok(pagina, 'a pergunta do papel do roteiro não diz mais a página');
  const semCitar = { ...cortado.ficha, campos: cortado.ficha.campos.filter((c) => c.pagina !== pagina) };
  assert.deepEqual(F.trechosDoPapel(semCitar).find((t) => t.pagina === pagina), { pagina, trechos: [] });

  assert.equal(F.oQueFoiLido({ paginas: 1, lidas: null }, false), 'Foto, uma página');
  assert.equal(F.oQueFoiLido({ paginas: 18, lidas: [1, 2, 3, 9] }, true), 'PDF, 18 páginas (lidas: 1 a 3 e 9)');
  assert.deepEqual([[], [4], [1, 2], [1, 2, 3], [1, 3, 5, 6, 7]].map(F.intervalos), ['', '4', '1 e 2', '1 a 3', '1, 3 e 5 a 7']);
  assert.deepEqual([0, 1, -1, 12, -3, 60, 61, 425, -400, NaN].map(F.emQuanto), ['hoje', 'amanhã', 'ontem', 'em 12 dias', 'há 3 dias', 'em 60 dias', 'em 2 meses', 'em 14 meses', 'há 13 meses', '']);
});

await parte('4) o corpo da conta e do "Guardar"', () => {
  const papel = { id: UM, nome: 'Contrato', tipo: 'aluguel', unidadeId: LOJA, loja: 'Loja', mime: 'application/pdf' };
  const mandado = { id: DOIS, unidadeId: LOJA };
  const conta = (o, sha256 = 'abc') => G.pedidoDaConta(o, { unidadeId: LOJA, tipo: 'seguro', sha256 });
  assert.deepEqual(conta({ de: 'novo' }), { unidadeId: LOJA, tipo: 'seguro', sha256: 'abc' });
  assert.deepEqual(conta({ de: 'novo' }, null), { unidadeId: LOJA, tipo: 'seguro' }, 'à mão, sem arquivo');
  assert.deepEqual(conta({ de: 'mandado', mandado }), { unidadeId: LOJA, tipo: 'seguro', sha256: 'abc' });
  assert.deepEqual(conta({ de: 'aditivo', papel }), { unidadeId: LOJA, aditivoDe: UM, sha256: 'abc' });
  assert.deepEqual(conta({ de: 'papel', papel }), { papelId: UM }, 'do papel que já está aqui, o servidor sabe o resto');

  const mais = { nome: ' Auto do dia 18 ', quemCuidaId: DOIS, quemAbre: 'presidente', observacao: ' ' };
  const q = { unidadeId: LOJA, tipo: 'seguro', folgaDias: 8, mais, escolheQuemAbre: true, trocarConta: null };
  const dito = { nome: 'Auto do dia 18', quemCuidaId: DOIS };
  assert.deepEqual(G.camposDoGuardar({ de: 'novo' }, q), { unidadeId: LOJA, tipo: 'seguro', ...dito, quemAbre: 'presidente', folgaDias: '8' });
  assert.deepEqual(G.camposDoGuardar({ de: 'novo' }, { ...q, escolheQuemAbre: false, folgaDias: undefined, mais: G.SEM_MAIS }), { unidadeId: LOJA, tipo: 'seguro' }, 'o que não foi dito não vai');
  assert.deepEqual(G.camposDoGuardar({ de: 'renova', papel }, q), { unidadeId: LOJA, tipo: 'aluguel', renovaDe: UM, folgaDias: '8' }, 'o resto vem do papel anterior');
  assert.deepEqual(G.camposDoGuardar({ de: 'aditivo', papel }, q), { unidadeId: LOJA, aditivoDe: UM, ...dito, folgaDias: '8' });
  assert.deepEqual(G.camposDoGuardar({ de: 'mandado', mandado }, q), { mandadoId: DOIS, tipo: 'seguro', ...dito, quemAbre: 'presidente', folgaDias: '8' }, 'a loja e o arquivo já estão no servidor');
  for (const [resposta, vai] of [[true, 'true'], [false, 'false']]) assert.equal(G.camposDoGuardar({ de: 'novo' }, { ...q, trocarConta: resposta }).trocarConta, vai);
  assert.ok(!('trocarConta' in G.camposDoGuardar({ de: 'novo' }, q)), 'sem a pergunta, a resposta não vai inventada');

  const suspeito = { tipo: 'taxa', numero: '99', orgao: null };
  assert.deepEqual(G.camposDoSuspeito({ de: 'novo' }, LOJA, suspeito), { unidadeId: LOJA, tipo: 'taxa', numero: '99', suspeito: 'true' });
  assert.deepEqual(G.camposDoSuspeito({ de: 'mandado', mandado }, LOJA, suspeito), { mandadoId: DOIS, tipo: 'taxa', numero: '99', suspeito: 'true' });
});

const { ajustes: AJUSTES, opcoes: OPCOES } = R['ajustes'];
await parte('5) os ajustes', () => {
  // A ida e a volta conservam cada valor que o servidor aceita, também o "Não avisar".
  for (const [chave, valores] of Object.entries(OPCOES))
    for (const v of valores) {
      const a = { ...AJUSTES, [chave]: v };
      assert.deepEqual(J.corpoDosAjustes(J.ajustesNaTela(a), Object.keys(a)), a, `${chave} = ${v}`);
      assert.ok(J.opcoesDoAjuste(chave, OPCOES).some((o) => o.v === J.ajustesNaTela(a)[chave]), `a lista de ${chave} não tem ${v}`);
    }
  assert.equal(J.ajustesNaTela({ ...AJUSTES, consumoAcima: null }).consumoAcima, 'nao', '"Não avisar" é uma escolha, não um campo vazio');
  assert.deepEqual(J.opcoesDoAjuste('consumoAcima', OPCOES).map((o) => o.rotulo), ['Quando subir mais de 15%', 'Quando subir mais de 25%', 'Não avisar']);
  assert.deepEqual(J.opcoesDoAjuste('precoAcima', OPCOES).map((o) => o.rotulo), ['Sempre', 'Acima de 5 páginas', 'Acima de 10 páginas']);
  assert.deepEqual(J.corpoDosAjustes(J.ajustesNaTela(AJUSTES), []), {});
  assert.deepEqual(J.corpoDosAjustes({ ...J.ajustesNaTela(AJUSTES), gerenteManda: false }, ['gerenteManda']), { gerenteManda: false }, 'só o que mudou');
});

await parte('6) quantos dias', () => {
  assert.deepEqual(['1', ' 3 ', '180', '0', '181', '', '1,5', '-2', 'três', '1e2', '0003'].map(quantosDias), [1, 3, 180, null, null, null, null, null, null, null, null]);
});

// ─── Contra o servidor ───────────────────────────────────────────────────────────────────────────────────────────────────
if (temServidor) {
  const regras = doLeitor('leitor.regras.ts');
  const leitor = doLeitor('leitor.service.ts');
  const acoes = doLeitor('leitor-acoes.service.ts');
  const vencimentos = servidor('modules', 'vencimentos', 'vencimentos.service.ts');
  const afastamento = servidor('modules', 'ponto', 'afastamento.ts');
  const achar = (texto, regex, oque) => {
    const m = regex.exec(texto);
    assert.ok(m, `não achei ${oque} no servidor`);
    return m;
  };
  const nomes = (texto) => [...texto.matchAll(/'([^']+)'/g)].map((x) => x[1]);
  const numero = (texto, nome) => Number(achar(texto, new RegExp(`const ${nome} = (\\d+);`), nome)[1]);

  await parte('7) igual ao servidor', () => {
    const familias = Object.fromEntries([...achar(regras, /FAMILIA_DO_TIPO[^=]*= \{([\s\S]*?)\}/, 'os tipos com ficha')[1].matchAll(/(\w+): '(\w+)'/g)].map((m) => [m[1], m[2]]));
    assert.deepEqual(Object.keys(FAMILIAS).sort(), Object.keys(familias).sort(), 'os papéis com campos próprios');
    const comAditivo = nomes(achar(regras, /export const aceitaAditivo = .*?\[([^\]]*)\]/, 'os que aceitam aditivo')[1]);
    for (const [tipo, familia] of Object.entries(familias)) {
      assert.equal(G.aceitaAditivo(tipo), comAditivo.includes(familia), `${tipo}: aceita aditivo`);
      assert.equal(G.ehContaDeConsumo(tipo), familia === 'conta', `${tipo}: é conta`);
      assert.equal(G.semPapelNovo(tipo), familia === 'conta' || familia === 'auto_infracao', `${tipo}: tem papel novo`);
    }
    for (const tipo of ['alvara', 'taxa', 'outro', 'saude']) assert.ok(!G.aceitaAditivo(tipo) && !G.semPapelNovo(tipo), tipo);

    // As opções gravadas para o roteiro são as de hoje, com a de fábrica entre elas.
    const opcoes = (nome) => achar(regras, new RegExp(`const ${nome}[^=]*= \\[([^\\]]*)\\]`), nome)[1].split(',').map(Number);
    assert.deepEqual(OPCOES, { precoAcima: opcoes('OPCOES_DO_PRECO'), avisoAluguelMeses: opcoes('OPCOES_DO_ALUGUEL'), avisoSeguroDias: opcoes('OPCOES_DO_SEGURO'), consumoAcima: [...opcoes('OPCOES_DO_CONSUMO'), null] });
    assert.deepEqual(Object.keys(AJUSTES).sort(), [...achar(doLeitor('ajustes-do-leitor.ts'), /const COLUNA[^=]*= \{([\s\S]*?)\};/, 'os ajustes')[1].matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]).sort());

    assert.equal(MAIOR_AFASTAMENTO, numero(afastamento, 'MAIOR_AFASTAMENTO'));
    assert.equal(numero(tela('components', 'vencimentos', 'leitor', 'fotos.ts'), 'MAX_FOTOS'), numero(servidor('modules', 'vencimentos', 'arquivo-do-papel.ts'), 'FOTOS_DO_PAPEL'), 'quantas fotos');
    assert.ok(tela('components', 'vencimentos', 'leitor', 'dialogo-encerrar.tsx').includes(`maxLength={${numero(acoes, 'PROTOCOLO_MAX')}}`), 'o tamanho do protocolo');

    // As situações da lista: as de sempre e as duas do leitor, com nome e cor na tela.
    const daTela = achar(tela('lib', 'api-vencimentos.ts'), /export type SituacaoDoPapel = ([^;]+);/, 'as situações na tela')[1];
    const doServidor = [...nomes(achar(servidor('modules', 'vencimentos', 'vencimentos.regras.ts'), /const SITUACOES[^=]*= \[([^\]]*)\]/, 'as situações')[1]), 'para_conferir', 'sem_ler'];
    assert.deepEqual(nomes(daTela).sort(), [...doServidor].sort(), 'as situações');
    assert.deepEqual(Object.keys(R['lista'].contagens).sort(), ['todos', ...doServidor].sort(), 'as contagens');

    // As recusas que a tela trata pelo nome existem no servidor.
    const pasta = (...p) => readdirSync(join(SERVIDOR, ...p)).filter((f) => f.endsWith('.ts') && !f.includes('spec')).map((f) => servidor(...p, f)).join('\n');
    const codigo = pasta('modules', 'vencimentos') + pasta('modules', 'vencimentos', 'leitor') + afastamento;
    const telas = ['', 'leitor'].flatMap((d) => readdirSync(join(aqui, '..', 'src', 'components', 'vencimentos', d)).filter((f) => /\.tsx?$/.test(f)).map((f) => tela('components', 'vencimentos', d, f)));
    const usadas = new Set([...`${telas.join('\n')}${tela('components', 'pessoas', 'gaveta-do-afastamento.tsx')}`.matchAll(/'((?:LEITOR|VENCIMENTO|AFASTAMENTO|PONTO)_[A-Z_]+)'/g)].map((m) => m[1]));
    assert.ok(usadas.size >= 6, `achei só ${usadas.size} recusas na tela`);
    for (const c of usadas) assert.ok(codigo.includes(`'${c}'`), `a tela trata ${c}, que o servidor não devolve`);
  });

  await parte('8) as chamadas', async () => {
    const rotasDe = (texto, base) =>
      [...texto.matchAll(/@(Get|Post|Put|Delete)\((?:'([^']*)')?\)/g)].map(([, metodo, caminho = '']) => {
        const inteiro = `/${[base, caminho].filter(Boolean).join('/')}`;
        return { metodo: metodo.toUpperCase(), rota: `${metodo.toUpperCase()} ${inteiro}`, casa: new RegExp(`^${inteiro.replace(/:\w+/g, '[^/]+')}$`), fixa: !caminho.includes(':') };
      });
    const rotas = [
      ...rotasDe(doLeitor('leitor.controller.ts'), 'vencimentos/leitor'),
      ...rotasDe(servidor('modules', 'vencimentos', 'vencimentos.controller.ts'), 'vencimentos'),
      ...rotasDe(servidor('modules', 'ponto', 'afastamento.controller.ts'), 'ponto/afastamentos'),
    ].sort((a, b) => Number(b.fixa) - Number(a.fixa));

    const listaDe = (texto, nome) => nomes(achar(texto, new RegExp(`const ${nome}[^=]*= \\[([^\\]]*)\\]`), nome)[1]);
    const doPapel = listaDe(vencimentos, 'CAMPOS_DO_PAPEL');
    const reler = listaDe(leitor, 'CAMPOS_DE_RELER');
    const naLinha = (texto, primeiro) => nomes(achar(texto, new RegExp(`soOsCampos\\([^,]+, \\[('${primeiro}'[^\\]]*)\\]`), `a porta de "${primeiro}"`)[1]);
    const PORTA = {
      ler: listaDe(leitor, 'CAMPOS_DE_LER'),
      lerDeSempre: listaDe(vencimentos, 'CAMPOS_DA_LEITURA'),
      conta: listaDe(leitor, 'CAMPOS_DA_CONTA'),
      guardar: [...doPapel, ...listaDe(leitor, 'CAMPOS_DE_GUARDAR')],
      renovar: listaDe(leitor, 'CAMPOS_DE_RENOVAR'),
      ficha: listaDe(leitor, 'CAMPOS_DA_FICHA'),
      mandar: naLinha(leitor, 'unidadeId'),
      reler,
      lerMandado: ['tipo', ...reler],
      ajustes: Object.keys(AJUSTES),
      conferi: naLinha(acoes, 'chave'),
      encerrar: naLinha(acoes, 'como'),
      reabrir: naLinha(acoes, 'encerradoEm'),
      consumo: naLinha(doLeitor('leitor-consulta.service.ts'), 'tipo'),
      afastamento: naLinha(afastamento, 'colaboradorId'),
      doPapel,
    };

    let pedido;
    globalThis.fetch = async (url, o = {}) => {
      const u = new URL(url);
      const caminho = u.pathname.replace('/api/v1', '');
      const metodo = o.method ?? 'GET';
      const rota = rotas.find((r) => r.metodo === metodo && r.casa.test(caminho));
      assert.ok(rota, `a tela chama ${metodo} ${caminho}, que não existe no servidor`);
      const deFormulario = o.body instanceof FormData;
      const corpo = deFormulario ? Object.fromEntries(o.body) : o.body ? JSON.parse(o.body) : Object.fromEntries(u.searchParams);
      const { arquivo, fotos, ...campos } = corpo;
      pedido = { rota: rota.rota, campos, arquivo: !!arquivo, fotos: deFormulario ? o.body.getAll('fotos').length : 0 };
      return new Response('{}', { status: 200 });
    };
    const arquivo = new File(['x'], 'papel.pdf', { type: 'application/pdf' });
    const papel = { id: UM, nome: 'Contrato', tipo: 'aluguel', unidadeId: LOJA, loja: 'Loja', mime: null };
    const mais = { nome: 'n', quemCuidaId: DOIS, quemAbre: 'loja', observacao: 'o' };
    const q = { unidadeId: LOJA, tipo: 'conta_luz', folgaDias: 8, mais, escolheQuemAbre: true, trocarConta: true };
    const ficha = auto.ficha;
    const chamadas = [
      ['POST /vencimentos/ler', 'ler', () => apiLeitor.ler({ unidadeId: LOJA, tipo: 'aluguel', paginas: '1-9', confirmo: 9, aditivoDe: UM }, arquivo)],
      ['POST /vencimentos/ler', 'lerDeSempre', () => apiVencimentos.ler(LOJA, arquivo)],
      ['POST /vencimentos/leitor/juntar', null, () => apiLeitor.juntar([arquivo, arquivo])],
      ['POST /vencimentos/leitor/conta', 'conta', () => apiLeitor.conta({ ...G.pedidoDaConta({ de: 'novo' }, { unidadeId: LOJA, tipo: 'seguro', sha256: 'a' }), ficha, folgaDias: 8 })],
      ['POST /vencimentos/leitor/conta', 'conta', () => apiLeitor.conta({ ...G.pedidoDaConta({ de: 'papel', papel }, { unidadeId: LOJA, tipo: 'seguro', sha256: 'a' }), ficha })],
      ['POST /vencimentos/leitor/guardar', 'guardar', () => apiLeitor.guardar(G.camposDoGuardar({ de: 'novo' }, q), ficha, arquivo)],
      ['POST /vencimentos/leitor/guardar', 'guardar', () => apiLeitor.guardar(G.camposDoGuardar({ de: 'aditivo', papel }, q), ficha, arquivo)],
      ['POST /vencimentos/leitor/guardar', 'guardar', () => apiLeitor.guardar(G.camposDoGuardar({ de: 'mandado', mandado: { id: DOIS } }, q), ficha)],
      ['POST /vencimentos/leitor/guardar', 'renovar', () => apiLeitor.guardar(G.camposDoGuardar({ de: 'renova', papel }, q), ficha, arquivo)],
      ['POST /vencimentos/leitor/guardar', 'guardar', () => apiLeitor.guardar(G.camposDoSuspeito({ de: 'novo' }, LOJA, { tipo: 'taxa', numero: '9', orgao: 'x' }), null, arquivo)],
      ['POST /vencimentos/leitor/mandar', 'mandar', () => apiLeitor.mandar(LOJA, 'aluguel', arquivo)],
      ['GET /vencimentos/leitor/mandados', null, () => apiLeitor.mandados()],
      ['GET /vencimentos/leitor/mandados/:id/arquivo', null, () => apiLeitor.arquivoDoMandado(UM)],
      ['POST /vencimentos/leitor/mandados/:id/ler', 'lerMandado', () => apiLeitor.lerMandado(UM, { tipo: 'aluguel', paginas: '1', confirmo: 1 })],
      ['DELETE /vencimentos/leitor/mandados/:id', null, () => apiLeitor.descartarMandado(UM)],
      ['POST /vencimentos/leitor/papeis/:id/ler', 'reler', () => apiLeitor.lerPapel(UM, { paginas: '1', confirmo: 1 })],
      ['PUT /vencimentos/leitor/papeis/:id/ficha', 'ficha', () => apiLeitor.gravarFicha(UM, { sha256: 'a', versaoLida: 'b', ficha, folgaDias: 8, trocarConta: false })],
      ['PUT /vencimentos/leitor/papeis/:id/ficha', 'ficha', () => apiLeitor.gravarFicha(UM, { sha256: 'a', versaoLida: 'b', suspeito: true })],
      ['POST /vencimentos/leitor/papeis/:id/conferi', 'conferi', () => apiLeitor.conferi(UM, { chave: 'a', marca: 'b', conferi: true })],
      ['POST /vencimentos/leitor/papeis/:id/encerrar', 'encerrar', () => apiLeitor.encerrar(UM, { como: 'defesa', dia: '2026-12-22', protocolo: '1' })],
      ['POST /vencimentos/leitor/papeis/:id/encerrar', 'encerrar', () => apiLeitor.encerrar(UM, { como: 'defesa', dia: '2026-12-22', semProtocolo: true })],
      ['POST /vencimentos/leitor/papeis/:id/reabrir', 'reabrir', () => apiLeitor.reabrir(UM, '2026-12-22T10:00:00.123456Z')],
      ['GET /vencimentos/leitor/consumo', 'consumo', () => apiLeitor.consumo({ tipo: 'luz', meses: 13 })],
      ['GET /vencimentos/leitor/ajustes', null, () => apiLeitor.ajustes()],
      ['PUT /vencimentos/leitor/ajustes', 'ajustes', () => apiLeitor.mudarAjustes(AJUSTES)],
      ['GET /ponto/afastamentos', null, () => apiAfastamento.listar()],
      ['GET /ponto/afastamentos/pessoas', null, () => apiAfastamento.pessoas()],
      ['GET /ponto/afastamentos/previa', 'afastamento', () => apiAfastamento.previa({ colaboradorId: UM, primeiroDia: '2026-12-22', dias: 3 })],
      ['POST /ponto/afastamentos', 'afastamento', () => apiAfastamento.anotar({ colaboradorId: UM, primeiroDia: '2026-12-22', dias: 3 })],
    ];
    const vistas = new Set();
    for (const [rota, porta, chamar] of chamadas) {
      await chamar();
      assert.equal(pedido.rota, rota);
      vistas.add(rota);
      const fora = Object.keys(pedido.campos).filter((c) => !(porta ? PORTA[porta] : []).includes(c));
      assert.deepEqual(fora, [], `${rota}: campo que a porta não lê`);
    }
    // Só a pergunta do Mister não tem tela.
    const semTela = rotas.filter((r) => /leitor|afastamentos/.test(r.rota) && !vistas.has(r.rota)).map((r) => r.rota);
    assert.deepEqual(semTela, ['GET /vencimentos/leitor/fichas'], 'há rota do leitor que nenhuma tela chama');

    // As fotos vão uma a uma, na ordem, e o corpo do afastamento leva só os três campos, mesmo que a tela saiba mais.
    await apiLeitor.juntar([arquivo, arquivo, arquivo]);
    assert.equal(pedido.fotos, 3);
    await apiAfastamento.anotar({ colaboradorId: UM, primeiroDia: '2026-12-22', dias: 3, nome: 'Carla', motivo: 'x' });
    assert.deepEqual(pedido.campos, { colaboradorId: UM, primeiroDia: '2026-12-22', dias: 3 });
  });

  await parte('9) os caminhos de menu', () => {
    const menu = tela('components', 'app-shell', 'shell.tsx');
    const semComentario = (t) => t.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const pasta = join(aqui, '..', 'src', 'components', 'vencimentos', 'leitor');
    const textos = [
      ...readdirSync(pasta).map((f) => tela('components', 'vencimentos', 'leitor', f)),
      ...readdirSync(join(SERVIDOR, 'modules', 'vencimentos', 'leitor')).filter((f) => !f.includes('spec')).map(doLeitor),
    ].map(semComentario);
    // "Financeiro › Contas a pagar": o grupo e o item do menu. "Mister › IA e uso": a parte da página do Mister.
    const escritos = new Set(textos.flatMap((t) => [...t.matchAll(/(\p{Lu}[\p{L}]+) › (\p{Lu}[\p{L}]*(?: [\p{Ll}]+)*)/gu)].map((m) => `${m[1]} › ${m[2]}`)));
    assert.ok(escritos.has('Financeiro › Contas a pagar') && escritos.size >= 3, `achei só ${[...escritos].join(', ')}`);
    const paginaDoMister = tela('app', 'mister', 'page.tsx');
    for (const caminho of escritos) {
      const [grupo, item] = caminho.split(' › ');
      if (grupo === 'Mister') {
        assert.ok(paginaDoMister.includes(`: '${item}',`), `a página do Mister não tem a parte "${item}"`);
        continue;
      }
      const inicio = menu.indexOf(`label: '${grupo}', icon`);
      assert.ok(inicio >= 0, `o menu não tem o grupo ${grupo}`);
      const fim = menu.slice(inicio + 1).search(/^ {4}label: '/m);
      assert.ok(menu.slice(inicio, fim < 0 ? undefined : inicio + 1 + fim).includes(`label: '${item}'`), `o menu não tem ${caminho}`);
    }
    // Os atalhos levam aonde o texto diz.
    const fimDaLeitura = tela('components', 'vencimentos', 'leitor', 'fim-da-leitura.tsx');
    for (const [rota, item] of [['/financeiro', 'Contas a pagar'], ['/pessoas', 'Gerenciamento de ponto']]) {
      assert.ok(new RegExp(`href="${rota}[?"]`).test(fimDaLeitura), `a tela não leva a ${rota}`);
      assert.ok(menu.includes(`{ href: '${rota}', label: '${item}'`), `o menu não tem ${item} em ${rota}`);
    }
  });
}

if (falhas.length) {
  console.error(`check:leitor — ${falhas.length} parte(s) com falha:\n- ${falhas.join('\n- ')}`);
  process.exit(1);
}
console.log(`check:leitor ok${temServidor ? '' : ' (sem o backend nesta cópia: a comparação com o servidor ficou de fora)'}`);
