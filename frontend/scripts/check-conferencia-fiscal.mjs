// A CONFERÊNCIA FISCAL na tela (Financeiro › Notas fiscais; mig 614) — `src/lib/conferencia-fiscal.ts` e `src/lib/api-conferencia-fiscal.ts`:
//   1) as abas e o endereço (o atalho do cadastro e do Mister);
//   2) a lista: a consulta, as situações que aparecem, o "tudo certo" e a frase dos que estão fora de venda;
//   3) a correção: os códigos, a busca do NCM, o corpo de cada pedido e o "enviar N";
//   4) a resposta do contador, produto por produto;
//   5) a frase do cadastro do produto;
//   6) os ajustes: o que o servidor manda vira valor da tela, e só o que mudou volta (V16); e a cor da nota de teste;
//   7) o que a tela repete do servidor é IGUAL ao dele (V74): os códigos e os nomes deles, as situações, as ações, os formatos, o "enviar
//      N", o teto da busca, os ajustes, a hora da conferência, os estados da nota de teste, os créditos da conta e as recusas por nome;
//   8) cada chamada vai a uma rota que existe, só com os campos que a porta lê (V100, V158), e toda rota é chamada por alguma tela;
//   9) os caminhos de menu que o servidor escreve existem no menu (V65);
//  10) a tentativa sem resposta é reconhecida (V149).
// Sem o `backend/` na cópia (a imagem só do frontend), as partes 7 a 9 ficam de fora e o script diz isso.
// Uso: npm run check:conferencia-fiscal
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tela = (...p) => readFileSync(join(aqui, '..', 'src', ...p), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'check-conferencia-fiscal-'));
const guardar = (nome, texto) => writeFileSync(join(tmp, `${nome}.mjs`), texto);
/** Transpila um `src/lib/*.ts` e liga os imports dele aos arquivos já guardados na mesma pasta. */
const transpilar = (nome) =>
  guardar(
    nome,
    ts
      .transpileModule(tela('lib', `${nome}.ts`), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } })
      .outputText.replace(/from '\.\/([\w-]+)'/g, "from './$1.mjs'"),
  );
// O `api.ts` de verdade lê o navegador inteiro: aqui basta o que o cliente da conferência usa dele.
guardar(
  'api',
  `export class ApiError extends Error { constructor(o) { super(o.message); Object.assign(this, o); } }
   export const MSG_MUITAS_CHAMADAS = 'muitas';
   export const apiBase = () => 'http://api/api/v1';
   export const clearToken = () => {}; export const getJwt = () => null; export const getUnidadeAtual = () => null;`,
);
for (const nome of ['ibscbs-classificacao', 'conferencia-fiscal', 'anexo-do-servidor', 'api-conferencia-fiscal']) transpilar(nome);
const L = await import(pathToFileURL(join(tmp, 'conferencia-fiscal.mjs')).href);
const A = await import(pathToFileURL(join(tmp, 'api-conferencia-fiscal.mjs')).href);
const { ApiError } = await import(pathToFileURL(join(tmp, 'api.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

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
const VERSAO = 'a1b2c3d4e5f60718293a4b5c';
const muda = (campo, de, para) => ({ campo, curto: campo.toUpperCase(), de, deTexto: de ?? 'em branco', para, paraTexto: para ?? 'escolher' });

await parte('1) as abas e o endereço', () => {
  assert.deepEqual(L.abasDe(true), [...L.ABAS], 'o presidente vê todas');
  assert.deepEqual(L.abasDe(false), ['notas', 'conferencia'], 'o gerente vê a tela de sempre e a lista');
  for (const a of L.ABAS) assert.ok(L.ROTULO_DA_ABA[a], `aba sem nome: ${a}`);

  assert.deepEqual(L.lerEndereco(''), { aba: 'notas', produto: null });
  assert.deepEqual(L.lerEndereco('?aba=outra'), { aba: 'notas', produto: null });
  assert.deepEqual(L.lerEndereco(`?aba=conferencia&produto=${UM}`), { aba: 'conferencia', produto: UM });
  assert.deepEqual(L.lerEndereco('?aba=conferencia&produto=1'), { aba: 'conferencia', produto: null }, 'só o id de verdade abre um produto');
  assert.deepEqual(L.lerEndereco(`?produto=${UM}`), { aba: 'notas', produto: null });
  assert.equal(L.enderecoDaAba('notas'), '/notas');
  assert.equal(L.enderecoDaAba('conferencia', null), '/notas?aba=conferencia');
  const atalho = L.enderecoDaAba('conferencia', UM);
  assert.deepEqual(L.lerEndereco(atalho.slice(atalho.indexOf('?'))), { aba: 'conferencia', produto: UM }, 'o atalho volta ao mesmo lugar');
});

await parte('2) a lista', () => {
  assert.equal(L.consultaDaLista(L.SEM_FILTROS, 1), '');
  assert.equal(L.consultaDaLista({ situacao: 'trava', campo: 'ncm', busca: ' cerveja ' }, 2), '?situacao=trava&campo=ncm&busca=cerveja&pagina=2');
  const longa = new URLSearchParams(L.consultaDaLista({ ...L.SEM_FILTROS, busca: 'x'.repeat(200) }, 1)).get('busca');
  assert.equal(longa.length, L.TETO_DA_BUSCA, 'a busca comprida é cortada no teto da porta, não recusada');

  const situacoes = [
    { chave: 'todos', rotulo: 'Todos', total: 3 }, { chave: 'trava', rotulo: 'A nota não sai', total: 3 }, { chave: 'combina', rotulo: 'Não combina', total: 0 },
  ];
  assert.deepEqual(L.situacoesNaTela(situacoes, 'todos').map((s) => s.chave), ['trava'], 'a situação sem produto não aparece');
  assert.deepEqual(L.situacoesNaTela(situacoes, 'combina').map((s) => s.chave), ['trava', 'combina'], 'a escolhida fica, mesmo vazia');
  assert.equal(L.totalDe(situacoes, 'trava'), 3);
  assert.equal(L.totalDe(situacoes, 'corrigido'), 0);

  const resumo = (n) => ({ titulo: '', texto: '', itens: Array(n).fill({}) });
  assert.equal(L.nadaAConferir({ resumo: resumo(0), situacoes: [{ chave: 'todos', total: 0 }] }), true);
  assert.equal(L.nadaAConferir({ resumo: resumo(0), situacoes }), false, 'com corrigido ou "não se aplica" na lista, ela continua à vista');
  assert.equal(L.nadaAConferir({ resumo: resumo(1), situacoes: [{ chave: 'todos', total: 0 }] }), false);

  const fora = (total, travam) => L.fraseForaDeVenda({ total, travam });
  assert.equal(fora(0, 0), null);
  assert.equal(fora(1, 0), '1 produto ativo não está à venda em canal nenhum e fica fora da lista.');
  assert.equal(fora(1, 1), '1 produto ativo não está à venda em canal nenhum e fica fora da lista. Se ele voltar, a nota com ele é recusada.');
  assert.equal(fora(5, 0), '5 produtos ativos não estão à venda em canal nenhum e ficam fora da lista.');
  assert.match(fora(5, 1), / 1 deles faria a nota ser recusada, se voltasse\.$/);
  assert.match(fora(5, 2), / 2 deles fariam a nota ser recusada, se voltassem\.$/);

  // A cor: vermelho só no que falta E trava a nota.
  assert.equal(L.tomDoItem({ situacao: 'falta', trava: true }), 'critico');
  assert.equal(L.tomDoItem({ situacao: 'falta', trava: false }), 'aviso');
  assert.equal(L.tomDoItem({ situacao: 'conferir', trava: true }), 'aviso');
  assert.equal(L.tomDoItem({ situacao: 'pronto', trava: true }), 'ok');
  for (const s of [...L.SITUACOES, 'certo']) assert.ok(L.TOM_DA_SITUACAO[s], `situação sem cor: ${s}`);
});

await parte('3) a correção', () => {
  assert.equal(L.limparCodigo('ncm', ' 2106.90.90 '), '21069090');
  assert.equal(L.ncmComPontos('21069090'), '2106.90.90');
  assert.ok(L.codigoValido('ncm', '2106.90.90') && L.codigoValido('cfop', '5405') && L.codigoValido('csosn', '500') && L.codigoValido('cClassTrib', '000001'));
  for (const [campo, errado] of [['ncm', '2106'], ['cfop', '6102'], ['cfop', '51011'], ['csosn', '50'], ['cClassTrib', '200043'], ['ncm', '']])
    assert.equal(L.codigoValido(campo, errado), false, `${campo} ${errado}`);

  // A busca do NCM: com a tabela oficial em vigor, só o que ela tem; sem ela, também o número inteiro que a pessoa digitou.
  const achado = { ncm: '22021000', escrito: '2202.10.00', descricao: 'Águas', exemplo: null, quantos: 0 };
  const outro = { ...achado, ncm: '21069090', escrito: '2106.90.90' };
  const busca = (tabela, itens = [achado]) => ({ itens, temMais: false, temDescricoes: true, tabela });
  assert.deepEqual(L.opcoesDoNcm(busca({ versao: '26.2.A', ate: null }), '19059090', null).map((o) => o.ncm), ['22021000']);
  assert.deepEqual(L.opcoesDoNcm(busca(null), '1905.90.90', null).map((o) => [o.ncm, o.escrito]), [['19059090', '1905.90.90'], ['22021000', '2202.10.00']]);
  assert.deepEqual(L.opcoesDoNcm(busca(null), '1905', null).map((o) => o.ncm), ['22021000'], 'pela metade não é opção');
  assert.deepEqual(L.opcoesDoNcm(busca(null), '22021000', null).map((o) => o.ncm), ['22021000'], 'o que a busca já achou não se repete');
  assert.deepEqual(L.opcoesDoNcm(busca(null), '', outro).map((o) => o.ncm), ['21069090', '22021000'], 'o escolhido continua à vista quando a busca muda');
  assert.deepEqual(L.opcoesDoNcm(busca(null), '', achado).map((o) => o.ncm), ['22021000']);
  assert.equal(L.quemUsaONcm({ exemplo: null, quantos: 0 }), null);
  assert.equal(L.quemUsaONcm({ exemplo: 'Combo kids', quantos: 1 }), 'Já usado em Combo kids');
  assert.equal(L.quemUsaONcm({ exemplo: 'Combo kids', quantos: 5 }), 'Já usado em 5 produtos, como Combo kids');

  // O corpo: o que o servidor já propôs mais o que a pessoa escolheu, e nada enquanto falta um código.
  const de = { ncm: null, cfop: '5102', csosn: '500', cClassTrib: null };
  assert.deepEqual(L.corpoDaCorrecao({ de, para: { cfop: '5405' }, escolher: [] }, {}), { de, para: { cfop: '5405' } });
  assert.equal(L.corpoDaCorrecao({ de, para: { cfop: '5405' }, escolher: ['ncm'] }, {}), null);
  assert.equal(L.corpoDaCorrecao({ de, para: { cfop: '5405' }, escolher: ['ncm'] }, { ncm: '2106' }), null);
  assert.deepEqual(L.corpoDaCorrecao({ de, para: { cfop: '5405' }, escolher: ['ncm'] }, { ncm: '2106.90.90', csosn: '102' }), { de, para: { cfop: '5405', ncm: '21069090' } }, 'só entra o código que faltava escolher');
  assert.equal(L.corpoDaCorrecao({ de, para: {}, escolher: [] }, {}), null, 'sem nada a mudar, não há o que mandar');

  // O "enviar N": o botão só fica pronto com o número certo.
  assert.equal(L.fraseDeEnviar(9), 'enviar 9');
  assert.ok(L.digitouOsN('enviar 9', 9) && L.digitouOsN('  Enviar  9 ', 9));
  for (const errado of ['', '9', 'enviar', 'enviar 8', 'enviar 90', 'enviar 9 agora', 'enviar nove']) assert.equal(L.digitouOsN(errado, 9), false, errado);
  assert.equal(L.digitouOsN('enviar 0', 0), false);

  const r = (...ainda) => ({ corrigidos: ainda.map((a, i) => ({ id: `${i}`, nome: `Produto ${i}`, mudancas: [], aindaNaoConfere: a })) });
  assert.equal(L.seguemNaLista(r(false, false)), null);
  assert.equal(L.seguemNaLista(r(false, true)), 'Produto 1 continua na lista: ainda tem código para conferir.');
  assert.equal(L.seguemNaLista(r(true, true)), '2 produtos continuam na lista: ainda têm código para conferir.');
  assert.equal(L.mudouPorBaixo('PRODUTO_MUDOU'), true);
  assert.equal(L.mudouPorBaixo('PIN_ERRADO'), false, 'o PIN errado fica no diálogo, não fecha');
  assert.equal(L.mudouPorBaixo(undefined), false);
});

await parte('4) a resposta do contador', () => {
  const p = (id, trava, ...proposta) => ({ id, versao: VERSAO, nome: `P ${id.slice(0, 1)}`, trava, proposta });
  const opcoes = (x) => L.respostasPossiveis(x).map((o) => o.valor);
  assert.deepEqual(opcoes(p(UM, false, muda('cfop', '5102', '5405'))), ['certo', 'outro', 'fica']);
  assert.deepEqual(opcoes(p(UM, true, muda('cfop', '5102', '5405'))), ['certo', 'outro'], 'o que faz a nota ser recusada não pode ficar como está');
  assert.deepEqual(opcoes(p(UM, true, muda('ncm', null, null))), ['outro'], 'sem o código proposto, "está certo" não diz qual é');

  const m = (resposta, codigos = {}, observacao = '') => ({ resposta, codigos, observacao });
  assert.equal(L.faltaNaResposta(m('')), null);
  assert.equal(L.faltaNaResposta(m('certo')), null);
  assert.equal(L.faltaNaResposta(m('outro')), 'Escreva o código que ele deu.');
  assert.equal(L.faltaNaResposta(m('outro', { ncm: '2203' })), 'Um dos códigos não está inteiro.');
  assert.equal(L.faltaNaResposta(m('outro', { ncm: '2203.00.00', cfop: ' ' })), null);

  const dois = [p(UM, false, muda('cfop', '5102', '5405')), p(DOIS, false, muda('ncm', null, null))];
  assert.equal(L.corpoDasRespostas(dois, new Map()), null, 'nenhum marcado: nada a guardar');
  assert.deepEqual(L.corpoDasRespostas(dois, new Map([[UM, m('certo', { cfop: '5102' }, '  ')], [DOIS, m('')]])), [{ id: UM, versao: VERSAO, resposta: 'certo' }], 'só o que ele respondeu, sem código fora do "outro"');
  assert.deepEqual(L.corpoDasRespostas(dois, new Map([[DOIS, m('outro', { ncm: '2203.00.00', cfop: '' }, ' Com brinde ')]])), [
    { id: DOIS, versao: VERSAO, resposta: 'outro', codigos: { ncm: '22030000' }, observacao: 'Com brinde' },
  ]);
  assert.equal(L.corpoDasRespostas(dois, new Map([[UM, m('certo')], [DOIS, m('outro')]])), null, 'um pela metade segura todos');
});

await parte('5) a frase do cadastro', () => {
  const base = { aVenda: true, situacao: 'combina', trava: false, topo: { titulo: 'A nota com este produto não sai', texto: '' }, porque: [{ titulo: 'Um' }, { titulo: 'Dois' }] };
  assert.deepEqual(L.fraseDoCadastro({ ...base, situacao: 'trava', trava: true }), { titulo: 'A nota com este produto não sai', texto: 'Um. Dois' });
  assert.equal(L.fraseDoCadastro(base).titulo, 'Um código fiscal não combina com este produto');
  assert.equal(L.fraseDoCadastro({ ...base, situacao: 'contador' }).texto, 'Um. Dois');
  for (const calado of [{ situacao: 'certo' }, { situacao: 'naplica' }, { situacao: 'corrigido' }, { aVenda: false }, { aVenda: false, situacao: 'trava', trava: true }])
    assert.equal(L.fraseDoCadastro({ ...base, ...calado }), null, JSON.stringify(calado));
});

// O que o servidor manda antes de alguém mexer (o mesmo padrão dele, conferido na parte 7).
const AJUSTES = { avisarTrava: true, avisarNaoCombina: true, lembrarContadorDias: 5, lembrarMarco: 'semana', contaDentroFora: true };
await parte('6) os ajustes e a nota de teste', () => {
  const naTela = L.ajustesNaTela(AJUSTES);
  assert.deepEqual(naTela, { ...AJUSTES, lembrarContadorDias: '5' });
  assert.equal(L.ajustesNaTela({ ...AJUSTES, lembrarContadorDias: null }).lembrarContadorDias, 'nao', '"não lembrar" é uma escolha, não um campo vazio');
  assert.deepEqual(L.corpoDosAjustes(naTela, []), {});
  assert.deepEqual(L.corpoDosAjustes({ ...naTela, avisarTrava: false }, ['avisarTrava']), { avisarTrava: false }, 'só o que mudou');
  assert.deepEqual(L.corpoDosAjustes({ ...naTela, lembrarContadorDias: 'nao' }, ['lembrarContadorDias']), { lembrarContadorDias: null });
  assert.deepEqual(L.corpoDosAjustes({ ...naTela, lembrarContadorDias: '3', lembrarMarco: 'mes' }, ['lembrarContadorDias', 'lembrarMarco']), { lembrarContadorDias: 3, lembrarMarco: 'mes' });
  // A ida e a volta conservam cada valor.
  for (const dias of [3, 5, null]) {
    const v = { ...AJUSTES, lembrarContadorDias: dias };
    assert.deepEqual(L.corpoDosAjustes(L.ajustesNaTela(v), Object.keys(v)), v);
  }

  // Verde só na que passou e ainda vale: a vencida pede outra, e o silêncio da SEFAZ não é recusa.
  const tom = (estado, vencida = false) => L.tomDoTeste({ estado, vencida });
  assert.deepEqual(
    ['nunca', 'passou', 'conta_nao_bate', 'parou', 'recusada', 'sem_resposta'].map((e) => tom(e)),
    ['aviso', 'ok', 'critico', 'critico', 'critico', 'info'],
  );
  assert.equal(tom('passou', true), 'aviso');
});

// ─── Contra o servidor ───────────────────────────────────────────────────────────────────────────────────────────────────
const SERVIDOR = join(aqui, '..', '..', 'backend', 'src');
const temServidor = existsSync(join(SERVIDOR, 'modules', 'fiscal-conferencia'));
if (temServidor) {
  const servidor = (...p) => readFileSync(join(SERVIDOR, ...p), 'utf8');
  const daArea = (nome) => servidor('modules', 'fiscal-conferencia', nome);
  const dto = daArea(join('dto', 'fiscal-conferencia.dto.ts'));
  const regras = daArea('fiscal-conferencia.regras.ts');
  const lista = (texto, nome) => {
    const m = new RegExp(`export const ${nome}[^=]*= \\[([^\\]]*)\\]`).exec(texto);
    assert.ok(m, `não achei ${nome} no servidor`);
    return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  };

  await parte('7) igual ao servidor', () => {
    assert.deepEqual([...L.CAMPOS], lista(servidor('common', 'codigos-fiscais.ts'), 'CHAVES_DOS_CAMPOS'), 'os códigos');
    const nomes = Object.fromEntries([...regras.matchAll(/chave: '(\w+)', rotulo: '([^']+)', curto:/g)].map((m) => [m[1], m[2]]));
    assert.deepEqual({ ...L.ROTULO_DO_CAMPO }, nomes, 'o nome de cada código');
    assert.deepEqual(['todos', ...L.SITUACOES], lista(regras, 'FILTROS_DE_SITUACAO'), 'as situações');

    // Os formatos: a mesma expressão nos dois lados.
    const formatos = (texto, inicio) => {
      const bloco = texto.slice(texto.indexOf(inicio), texto.indexOf('};', texto.indexOf(inicio)));
      return Object.fromEntries([...bloco.matchAll(/(ncm|cfop|csosn): .*?(\/\^\S+\$\/)\.test/g)].map((m) => [m[1], m[2]]));
    };
    const daTela = formatos(tela('lib', 'conferencia-fiscal.ts'), 'const VALE');
    assert.deepEqual(Object.keys(daTela), ['ncm', 'cfop', 'csosn']);
    assert.deepEqual(daTela, formatos(dto, 'const FORMATO'), 'o formato dos códigos');
    const enviar = (texto) => /\/\^\\s\*enviar.*?\/i/.exec(texto)?.[0];
    assert.ok(enviar(dto), 'não achei o "enviar N" no servidor');
    assert.equal(enviar(tela('lib', 'conferencia-fiscal.ts')), enviar(dto), 'o "enviar N"');
    assert.ok(dto.includes(`@MaxLength(${L.TETO_DA_BUSCA}, { message: 'busca:`), 'o teto da busca');

    // Os ajustes: as escolhas que a tela oferece são as que a porta aceita, e o padrão é o do servidor.
    const daPorta = (nome) => {
      const m = new RegExp(`export const ${nome} = \\[([^\\]]*)\\]`).exec(dto);
      assert.ok(m, `não achei ${nome} na porta`);
      return m[1].split(',').map((x) => x.trim().replace(/'/g, ''));
    };
    const ajustes = tela('components', 'fiscal', 'conferencia', 'ajustes-do-fiscal.tsx');
    const oferecidos = (chave) => {
      const trecho = ajustes.slice(ajustes.indexOf(`id: '${chave}'`));
      return [...trecho.slice(0, trecho.indexOf(']')).matchAll(/\bv: '(\w+)'/g)].map((m) => m[1]);
    };
    assert.deepEqual(oferecidos('lembrarContadorDias').sort(), [...daPorta('LEMBRAR_CONTADOR'), 'nao'].sort(), 'de quantos em quantos dias lembrar');
    assert.deepEqual(oferecidos('lembrarMarco').sort(), daPorta('LEMBRAR_MARCO').sort(), 'quando lembrar do que falta');
    // Os estados da nota de teste e os créditos da conta: os mesmos nomes nos dois lados.
    const uniao = (texto, nome) => {
      const m = new RegExp(`export type ${nome} = ([^;]+);`).exec(texto);
      assert.ok(m, `não achei ${nome}`);
      return [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]).sort();
    };
    const acoes = /export type AcaoDoProduto = \{\s*chave: ([^;]+);/.exec(daArea('fiscal-conferencia.telas.ts'));
    assert.ok(acoes, 'não achei as ações do produto no servidor');
    assert.deepEqual(uniao(tela('lib', 'conferencia-fiscal.ts'), 'ChaveDaAcao'), [...acoes[1].matchAll(/'(\w+)'/g)].map((x) => x[1]).sort(), 'as ações do produto');
    assert.ok(daArea('fiscal-conferencia.retrato.ts').includes(`export const HORA_DA_CONFERENCIA = '${L.HORA_DA_CONFERENCIA}';`), 'a hora da conferência');
    const testeNoServidor = new Set(uniao(tela('lib', 'conferencia-fiscal.ts'), 'EstadoDoTeste'));
    testeNoServidor.delete('nunca');
    assert.deepEqual([...testeNoServidor], uniao(daArea('fiscal-conferencia.prontidao.ts'), 'SituacaoDoTeste'), 'os estados da nota de teste');
    assert.deepEqual([...L.CREDITOS], lista(daArea('fiscal-conferencia.dentro-fora.ts'), 'CREDITOS'), 'os créditos da conta');
    const padrao = daArea('fiscal-conferencia-ajustes.service.ts');
    for (const [chave, valor] of Object.entries(AJUSTES))
      assert.match(padrao, new RegExp(`DE_FABRICA[^;]*\\b${chave}: ${typeof valor === 'string' ? `'${valor}'` : valor}[, ]`), `o padrão de ${chave}`);

    // As recusas que a tela trata pelo nome existem no servidor (as do PIN moram no Mister).
    const pasta = join(SERVIDOR, 'modules', 'fiscal-conferencia');
    const codigo = [
      ...readdirSync(pasta).filter((f) => f.endsWith('.ts') && !f.includes('spec')).map(daArea), dto,
      servidor('modules', 'produto', 'produto.service.ts'), servidor('modules', 'mister', 'mister-aprovacao.service.ts'),
    ].join('\n');
    const naTela = `${tela('lib', 'conferencia-fiscal.ts')}\n${['pin.tsx', 'dialogo-resposta.tsx'].map((f) => tela('components', 'fiscal', 'conferencia', f)).join('\n')}`;
    const usadas = new Set([...naTela.matchAll(/'([A-Z][A-Z_]{4,})'/g)].map((m) => m[1]));
    assert.ok(usadas.size >= 14, `achei só ${usadas.size} recusas na tela`);
    for (const c of usadas) assert.ok(codigo.includes(`'${c}'`), `a tela trata ${c}, que o servidor não devolve`);
  });

  await parte('8) as chamadas', async () => {
    // Os campos de cada porta, com os da classe de cima.
    const classes = {};
    for (const [, nome, pai, corpo = ''] of dto.matchAll(/^(?:export )?class (\w+)(?: extends (\w+))? \{(?:\}|([\s\S]*?)^\})/gm))
      classes[nome] = [...(classes[pai] ?? []), ...[...corpo.matchAll(/^ {2}(\w+)[!?]:/gm)].map((m) => m[1])];
    const rotas = [...daArea('fiscal-conferencia.controller.ts').matchAll(/@(Get|Post)\((?:'([^']*)')?\)/g)].map(([, metodo, caminho = '']) => ({
      metodo: metodo.toUpperCase(), casa: new RegExp(`^${caminho.replace(/:\w+/g, '[^/]+')}$`), caminho,
    }));

    const pedidos = [];
    globalThis.fetch = async (url, o = {}) => {
      const u = new URL(url);
      assert.ok(u.pathname.startsWith('/api/v1/fiscal/conferencia'), url);
      const caminho = u.pathname.slice('/api/v1/fiscal/conferencia'.length).replace(/^\//, '');
      const metodo = o.method ?? 'GET';
      const rota = rotas.find((r) => r.metodo === metodo && r.casa.test(caminho));
      assert.ok(rota, `a tela chama ${metodo} /${caminho}, que não existe no servidor`);
      pedidos.push({ rota: `${metodo} /${rota.caminho}`, campos: o.body ? Object.keys(JSON.parse(o.body)) : [...u.searchParams.keys()], corpo: o.body ? JSON.parse(o.body) : null });
      return new Response('{}', { status: 200, headers: { 'content-disposition': 'attachment; filename="x.xlsx"' } });
    };
    const c = A.apiConferenciaFiscal;
    const visto = { id: UM, versao: VERSAO };
    const daLista = { ...visto, nome: 'Suco', mudancas: [], trava: false };
    const de = { ncm: null, cfop: '5102', csosn: '102', cClassTrib: null };
    const chamadas = [
      [() => A.lerConferenciaDisponivel(), []],
      [() => c.lista({ situacao: 'trava', campo: 'ncm', busca: 'x' }, 2), 'ListarConferenciaDto'],
      [() => c.produto(UM), []],
      [() => c.lojas(), []],
      [() => c.bebidas(), []],
      [() => c.regras(), []],
      [() => c.ncm('suco', UM), 'BuscarNcmDto'],
      [() => c.pin(), []],
      [() => c.planilhaDasBebidas(), []],
      [() => c.planilhaDosProdutos([daLista]), 'PlanilhaDto'],
      [() => c.planilhaDaLista(DOIS), []],
      [() => c.mandar(DOIS, 'whatsapp', [daLista]), 'MandarDto'],
      [() => c.responder({ respondidoEm: '2026-12-24', contador: 'Rita', respostas: [{ ...visto, resposta: 'certo' }] }), 'RespostaDoContadorDto'],
      [() => c.naoSeAplica(daLista, 'Tem brinde'), 'NaoSeAplicaDto'],
      [() => c.voltar(daLista), 'VoltarDto'],
      [() => c.pedir(daLista), 'PedirDto'],
      [() => c.corrigir(UM, { chave: DOIS, de, para: { cfop: '5101' }, pin: '730951' }), 'CorrigirDto'],
      [() => c.corrigirVarios({ chave: DOIS, confirmacao: 'enviar 1', itens: [daLista], pin: '730951' }), 'CorrigirVariosDto'],
      [() => c.ajustes(), []],
      [() => c.salvarAjustes(AJUSTES), 'AjustesDto'],
      [() => c.notaDeTeste(UM), []],
      [() => c.fazerNotaDeTeste(UM, DOIS), 'FazerNotaDeTesteDto'],
      [() => c.dentroOuFora(), []],
      [() => c.planilhaDaConta(), []],
    ];
    for (const [chamar, porta] of chamadas) {
      await chamar();
      const { rota, campos } = pedidos.at(-1);
      const esperados = Array.isArray(porta) ? porta : classes[porta];
      assert.ok(esperados, `não achei ${porta} no servidor`);
      assert.deepEqual([...campos].sort(), [...esperados].sort(), rota);
    }
    // O produto que a tela mostrou volta só com o id e a versão, nunca com o que mais ela sabe dele.
    for (const p of pedidos.filter((x) => x.corpo?.itens)) assert.deepEqual(p.corpo.itens, [visto], p.rota);
    assert.equal(new Set(pedidos.map((p) => p.rota)).size, rotas.length, 'há rota do servidor que nenhuma tela chama');

    // Sem quem respondeu, o campo não vai em branco.
    await c.responder({ respondidoEm: '2026-12-24', respostas: [] });
    assert.deepEqual(pedidos.at(-1).campos, ['respondidoEm', 'respostas']);

    // A disponibilidade é lida uma vez.
    const antes = pedidos.length;
    await A.lerConferenciaDisponivel();
    assert.equal(pedidos.length, antes);
  });

  await parte('9) os caminhos de menu', () => {
    const menu = tela('components', 'app-shell', 'shell.tsx');
    const area = readdirSync(join(SERVIDOR, 'modules', 'fiscal-conferencia')).filter((f) => f.endsWith('.ts') && !f.includes('spec')).map(daArea).join('\n');
    const caminhos = [...area.matchAll(/texto: '([^']+ › [^']+)', rota: '(\/[^']*)'/g)];
    assert.ok(caminhos.length >= 2, 'não achei os caminhos no servidor');
    for (const [, texto, rota] of caminhos) {
      const [grupo, item, dentro] = texto.split(' › ');
      const inicio = menu.indexOf(`label: '${grupo}', icon`);
      assert.ok(inicio >= 0, `o menu não tem o grupo ${grupo}`);
      // Até o próximo grupo do menu.
      const fim = menu.slice(inicio + 1).search(/^ {4}label: '/m);
      assert.ok(menu.slice(inicio, fim < 0 ? undefined : inicio + 1 + fim).includes(`{ href: '${rota}', label: '${item}'`), `o menu não tem ${texto} em ${rota}`);
      if (dentro) assert.ok(tela('components', 'pessoas', 'desligamento-card.tsx').includes(dentro), `a tela ${item} não tem "${dentro}"`);
    }
  });
}

await parte('10) a tentativa sem resposta', () => {
  const erro = (status) => new ApiError({ status, message: 'x' });
  for (const s of [0, 408, 500, 502, 504]) assert.equal(A.semResposta(erro(s)), true, `${s}`);
  for (const s of [400, 403, 404, 409, 429]) assert.equal(A.semResposta(erro(s)), false, `${s}: o servidor respondeu, nada foi feito`);
  assert.equal(A.semResposta(new TypeError('a resposta veio pela metade')), true);
  assert.equal(A.codigoDaRecusa(new ApiError({ status: 409, message: 'x', code: 'PRODUTO_MUDOU' })), 'PRODUTO_MUDOU');
  assert.equal(A.codigoDaRecusa(new Error('x')), undefined);
});

if (falhas.length) {
  console.error(`check:conferencia-fiscal — ${falhas.length} parte(s) com falha:\n- ${falhas.join('\n- ')}`);
  process.exit(1);
}
console.log(`check:conferencia-fiscal ok${temServidor ? '' : ' (sem o backend nesta cópia: a comparação com o servidor ficou de fora)'}`);
