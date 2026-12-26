// CERTIDÕES, CAIXAS DO GOVERNO E DIÁRIO DA JUSTIÇA na tela (Vencimentos; mig 621) — `src/lib/governo.ts` e `api-governo.ts`:
//   1) as palavras: os dias, os nomes e o que cada coluna mostra;
//   2) os papéis e as certidões juntos: o que cada filtro pede, a soma das contagens e a ordem;
//   3) "Enviar a certidão": o que foi lido vira campo, e o "Guardar" leva só o que tem valor;
//   4) as caixas, a lista do Banco Central e o Diário: "não li" nunca vira "nada achado" (V37);
//   5) os ajustes: a ida e a volta de cada valor, e só o que mudou (V16);
//   6) o que a tela repete do servidor é IGUAL ao dele (V74): os tipos, as situações, as opções, os tetos e as recusas tratadas pelo nome;
//   7) cada chamada vai a uma rota que existe, só com os campos que a porta lê e com todos os obrigatórios (V100, V158);
//   8) os caminhos de menu escritos nas telas e nas frases do servidor existem (V65), e o site do governo só abre fora do Regem.
// As respostas são as do roteiro de tela (`roteiros/certidoes-e-caixas-respostas.json`), gravadas pela API de verdade.
// Sem o `backend/` na cópia (a imagem só do frontend), as partes 6 a 8 ficam de fora, e o script diz isso.
// Uso: npm run check:governo
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const SERVIDOR = join(aqui, '..', '..', 'backend', 'src');
const temServidor = existsSync(join(SERVIDOR, 'modules', 'governo'));
const tela = (...p) => readFileSync(join(aqui, '..', 'src', ...p), 'utf8');
const servidor = (...p) => readFileSync(join(SERVIDOR, ...p), 'utf8');
const doGoverno = (...p) => servidor('modules', 'governo', ...p);

const tmp = mkdtempSync(join(tmpdir(), 'check-governo-'));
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
for (const nome of ['api-vencimentos', 'api-governo', 'governo'])
  guardar(nome, emJs(tela('lib', `${nome}.ts`)).replace(/from '\.\/([\w-]+)'/g, "from './$1.mjs'"));
// As palavras de um prazo, tiradas do servidor: a frase dele e a da coluna ao lado são as mesmas.
if (temServidor) {
  const textos = doGoverno('governo.textos.ts');
  const de = (regex) => regex.exec(textos)[0];
  guardar(
    'textos',
    emJs(`const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
      ${de(/export const plural = .*;/)}\n${de(/export function faltam[\s\S]*?\n\}/)}\n${de(/export const noMeio = .*;/)}`),
  );
}
const G = await abrir('governo');
const { apiGoverno } = await abrir('api-governo');
const doServidor = temServidor ? await abrir('textos') : null;
rmSync(tmp, { recursive: true, force: true });

const R = JSON.parse(readFileSync(join(aqui, '..', 'roteiros', 'certidoes-e-caixas-respostas.json'), 'utf8'));
const HOJE = R.hoje;
const que = (prefixo) => Object.keys(R).filter((k) => k.startsWith(prefixo));
const falhas = [];
async function parte(nome, corpo) {
  try {
    await corpo();
  } catch (e) {
    falhas.push(`${nome}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
/** Um texto pronto para a tela: escrito, e sem buraco de conta. */
const escrito = (t, onde) => assert.ok(typeof t === 'string' && !/undefined|null|NaN/.test(t), `${onde}: "${t}"`);
const duasLinhas = (d, onde) => {
  escrito(d.em, onde);
  escrito(d.sub, onde);
  assert.match(d.em, /^(\d{2}\/\d{2}\/\d{4}|Sem data)$/, onde);
};
const ids = (l) => l.map((x) => x.id);

const TODAS = R['certidões'].itens;
const certidao = (mudou) => ({ ...TODAS[0], situacao: 'em_dia', diaSeguro: null, venceEm: null, andamentoAte: null, pendencia: null, temArquivo: false, emAndamento: false, ...mudou });

await parte('1) as palavras', () => {
  assert.equal(G.diaBr('2026-12-23'), '23/12/2026');
  assert.deepEqual(['2026-12-23', '2026-12-24', '2026-12-22', '2027-01-01', '2026-11-23'].map((d) => G.faltam(d, HOJE)), ['hoje', 'em 1 dia', 'há 1 dia', 'em 9 dias', 'há 30 dias']);
  assert.equal(G.noMeio('Certidão do FGTS'), 'certidão do FGTS');
  assert.equal(G.nomeComLoja({ nome: 'Certidão federal', loja: null }), 'Certidão federal · Empresa toda');
  assert.equal(G.nomeComLoja({ nome: 'Certidão da cidade', loja: 'Loja Norte' }), 'Certidão da cidade · Loja Norte');

  const seguro = (mudou) => G.diaSeguroDaCertidao(certidao(mudou));
  assert.deepEqual(seguro({ situacao: 'faltando' }), { em: 'Sem data', sub: 'Ninguém guardou' });
  assert.deepEqual(seguro({ situacao: 'pedir', diaSeguro: '2027-01-10' }), { em: 'Sem data', sub: 'Só quando pedirem' });
  assert.deepEqual(seguro({ situacao: 'pendencia', diaSeguro: '2026-12-20', pendencia: { dia: '2026-12-21', motivo: null } }), { em: '20/12/2026', sub: 'Não saiu em 21/12/2026' });
  assert.deepEqual(seguro({ situacao: 'pendencia' }), { em: 'Sem data', sub: 'Não saiu' }, 'para o gerente, sem o dia');
  assert.deepEqual(seguro({ situacao: 'andamento', diaSeguro: '2026-12-20', andamentoAte: '2026-12-28' }), { em: '28/12/2026', sub: 'Você tira até lá' });
  assert.deepEqual(seguro({ situacao: 'andamento', diaSeguro: '2026-12-20' }), { em: '20/12/2026', sub: 'Já estão tirando' }, 'o dia combinado é do presidente');
  assert.deepEqual(seguro({ diaSeguro: '2027-01-10' }), { em: '10/01/2027', sub: 'em 18 dias' });
  const vale = (mudou) => G.valeAteDaCertidao(certidao(mudou));
  assert.deepEqual(vale({}), { em: 'Sem data', sub: '' });
  assert.deepEqual(vale({ venceEm: '2027-01-22' }), { em: '22/01/2027', sub: 'vence em 30 dias' });
  assert.deepEqual(vale({ venceEm: HOJE }), { em: '23/12/2026', sub: 'vence hoje' }, 'no dia do vencimento ainda vale');
  assert.deepEqual(vale({ situacao: 'pendencia', venceEm: '2026-12-01' }), { em: '01/12/2026', sub: 'a última, venceu há 22 dias' });

  assert.equal(G.primeiraVez(R['começo · certidões'].itens), true);
  assert.equal(G.primeiraVez(TODAS), false);
  assert.equal(G.primeiraVez([]), false, 'sem certidão nenhuma na lista, não é o começo');
  assert.deepEqual(
    ['nao_saiu', 'andamento', 'falta', 'vale', 'vence_antes'].map((s) => G.seloDoQueDepende(s, '2027-01-04').rotulo),
    ['Não saiu', 'Em andamento', 'Ninguém guardou', 'Vale em 04/01/2027', 'Vence antes'],
  );

  // Nenhuma resposta gravada deixa um buraco numa coluna, num selo ou numa faixa.
  for (const k of que('certidões').concat('começo · certidões')) {
    for (const c of R[k].itens) {
      const onde = `${k} · ${G.nomeComLoja(c)}`;
      duasLinhas(G.diaSeguroDaCertidao(c), onde);
      duasLinhas(G.valeAteDaCertidao(c), onde);
      assert.ok(G.SELO_DA_CERTIDAO[c.situacao] && G.TOM_DA_CERTIDAO[c.situacao], onde);
    }
    for (const d of R[k].dependencias) for (const i of d.itens) escrito(G.seloDoQueDepende(i.situacao, d.ate).rotulo, k);
  }
  for (const k of que('caixas').concat('começo · caixas'))
    for (const c of R[k].itens) {
      const onde = `${k} · ${c.nome}`;
      duasLinhas(G.ultimaOlhada(c), onde);
      duasLinhas(G.piorCaso(c), onde);
      duasLinhas(G.proximoLembrete(c, R[k].hoje), onde);
      assert.ok(G.SELO_DA_CAIXA[c.situacao] && G.TOM_DA_CAIXA[c.situacao], onde);
      if (c.ultima) assert.ok(G.O_QUE_TINHA[c.ultima.resultado], onde);
    }
  if (doServidor)
    for (const d of ['2026-12-23', '2026-12-24', '2026-12-22', '2027-03-01', '2025-12-23']) assert.equal(G.faltam(d, HOJE), doServidor.faltam(d, HOJE), `as mesmas palavras do servidor em ${d}`);
});

const PAPEL = { categoria: 'casa', situacao: 'em_dia', encerrado: null, hoje: HOJE };
await parte('2) os papéis e as certidões juntos', () => {
  // As situações da certidão entram no lugar que têm na lista dela, e as do papel ficam na ordem delas.
  const doPapel = ['vencido', 'passou', 'chegando', 'para_conferir', 'andamento', 'faltando', 'sem_ler', 'em_dia'].map((id) => ({ id, rotulo: id }));
  const juntas = ids(G.situacoesJuntas(doPapel));
  assert.deepEqual(juntas, ['pendencia', 'vencido', 'passou', 'chegando', 'para_conferir', 'andamento', 'faltando', 'sem_ler', 'pedir', 'em_dia']);
  assert.deepEqual(juntas.filter((id) => !['para_conferir', 'sem_ler'].includes(id)), ids(G.SITUACOES_DAS_CERTIDOES), 'a mesma ordem do tipo "Certidão"');

  const sem = { situacao: null, categoria: '', loja: '' };
  const pede = (f, tem = true) => G.oQueLer({ ...sem, ...f }, tem);
  assert.deepEqual(pede({}), { papeis: true, soAContagem: false, situacaoDoPapel: undefined, certidoes: true });
  assert.deepEqual(pede({ situacao: 'vencido', categoria: 'casa' }, false), { papeis: true, soAContagem: false, situacaoDoPapel: 'vencido', certidoes: false }, 'desligada: como sempre foi');
  assert.deepEqual(pede({ categoria: 'casa' }), { papeis: true, soAContagem: false, situacaoDoPapel: undefined, certidoes: false });
  assert.deepEqual(pede({ categoria: G.TIPO_CERTIDAO, situacao: 'vencido' }), { papeis: false, soAContagem: false, situacaoDoPapel: 'vencido', certidoes: true });
  assert.equal(pede({ loja: G.EMPRESA_TODA }).papeis, false, 'papel é sempre de uma loja');
  for (const situacao of ['pendencia', 'pedir'])
    assert.deepEqual(pede({ situacao }), { papeis: true, soAContagem: true, situacaoDoPapel: undefined, certidoes: true }, `${situacao} não existe do lado dos papéis: não vai na pergunta`);

  assert.deepEqual(G.contagensJuntas({ todos: 7, vencido: 1 }, { todos: 2, vencido: 1, pendencia: 1 }), { todos: 9, vencido: 2, pendencia: 1 });
  assert.deepEqual(G.contagensJuntas(null, { todos: 2 }), { todos: 2 });
  assert.deepEqual(['pendencia', 'pedir', 'para_conferir', 'sem_ler', 'vencido'].map((s) => [G.situacaoCabe(s, ''), G.situacaoCabe(s, 'casa'), G.situacaoCabe(s, 'certidao')]), [
    [true, false, true], [true, false, true], [true, true, false], [true, true, false], [true, true, true],
  ]);

  // Os papéis ficam na ordem do servidor, e cada certidão entra pelo último dia seguro dela; quem não tem dia vai para o fim.
  const papeis = [['p1', '2026-12-20'], ['p2', '2026-12-30'], ['p3', null]].map(([id, diaSeguro]) => ({ ...PAPEL, id, diaSeguro, situacao: diaSeguro ? 'chegando' : 'em_dia' }));
  const certidoes = [['c1', null, 'faltando'], ['c2', '2026-12-25', 'chegando'], ['c3', '2026-12-01', 'vencido'], ['c4', '2026-12-26', 'pedir']].map(([id, diaSeguro, situacao]) => certidao({ id, diaSeguro, situacao }));
  assert.deepEqual(ids(G.juntar(papeis, certidoes)), ['c3', 'p1', 'c2', 'p2', 'p3', 'c1', 'c4'], 'a "quando pedirem" não tem dia para mostrar');
  assert.deepEqual(ids(G.juntar([], certidoes)), ['c3', 'c2', 'c1', 'c4']);
  assert.deepEqual(ids(G.juntar(papeis, [])), ids(papeis));
  assert.deepEqual(ids(certidoes), ['c1', 'c2', 'c3', 'c4'], 'a lista lida não muda de ordem por dentro');
  assert.deepEqual(G.daSituacao(TODAS, 'pendencia').map((c) => c.situacao), Array(R['certidões'].contagens.pendencia).fill('pendencia'));
  assert.equal(G.daSituacao(TODAS, null).length, TODAS.length);
});

await parte('3) enviar a certidão', () => {
  for (const k of que('ler · ')) {
    const campos = G.camposDaLeitura(R[k].leitura);
    assert.deepEqual(Object.keys(campos).sort(), Object.keys(G.SEM_CAMPOS).sort(), k);
    for (const [c, v] of Object.entries(campos)) assert.equal(typeof v, 'string', `${k}: ${c} em branco vira texto vazio`);
  }
  const lida = R['ler · cidade, Loja Norte'];
  const campos = G.camposDaLeitura(lida.leitura);
  const { emitidaEm, valeAte, numero, cnpj, resultado } = lida.leitura;
  assert.deepEqual(G.corpoDoEnvio('k', campos, 'cidade', 'cidade'), { chave: 'k', emitidaEm, valeAte, numero, tipo: 'cidade', cnpj, resultado });
  assert.deepEqual(
    JSON.parse(JSON.stringify(G.corpoDoEnvio('k', { ...G.SEM_CAMPOS, emitidaEm: '2026-12-22', numero: '  ', resultado: 'negativa' }, 'fgts', null))),
    { chave: 'k', emitidaEm: '2026-12-22' },
    'o que está em branco não vai, e a do FGTS não tem resultado',
  );
  assert.deepEqual([G.temResultado('fgts'), G.temResultado('federal')], [false, true]);
  assert.deepEqual([G.nomeDoResultado('efeito_negativa'), G.nomeDoResultado(null)], ['Positiva com efeito de negativa', null]);
});

await parte('4) as caixas, o relatório e o Diário', () => {
  assert.deepEqual([G.quemE('presidente', 'Fulano'), G.quemE('contador', null), G.quemE('advogado', null), G.quemE('contador', 'Rita')], ['você', 'o contador', 'o advogado', 'Rita']);
  const receita = R['caixas'].itens.find((c) => c.caixa === 'receita');
  const caixa = (mudou) => ({ ...receita, relatorio: false, situacao: 'em_dia', ultima: null, piorCaso: null, lembrete: null, ...mudou });
  assert.deepEqual(G.ultimaOlhada(caixa({})), { em: 'Sem data', sub: 'Ninguém marcou' });
  assert.deepEqual(G.ultimaOlhada(caixa({ ultima: { dia: '2026-12-14', resultado: 'nada', prazo: null, quem: 'presidente', nome: 'Paula' } })), { em: '14/12/2026', sub: 'por Paula' }, 'o nome de quem marcou, e não "você"');
  assert.deepEqual(G.piorCaso(caixa({ relatorio: true })), { em: 'Sem data', sub: 'É uma consulta' });
  assert.deepEqual(G.piorCaso(caixa({})), { em: 'Sem data', sub: 'Sem uma olhada, não dá para contar' });
  assert.deepEqual(G.piorCaso(caixa({ caixa: 'justica', piorCaso: '2027-01-26' })).sub, 'fim dos 3 dias úteis');
  assert.deepEqual(G.proximoLembrete(caixa({ situacao: 'chegou' }), HOJE), { em: 'Sem data', sub: 'Falta abrir a mensagem' });
  assert.deepEqual(G.proximoLembrete(caixa({}), HOJE), { em: 'Sem data', sub: 'Marque a primeira olhada' });
  assert.deepEqual(G.proximoLembrete(caixa({ lembrete: '2026-12-21' }), HOJE), { em: '21/12/2026', sub: 'passou há 2 dias' });

  // A lista do Banco Central só vai se a pessoa mexeu nela; em branco, "desde" vai nulo.
  const guardados = [{ especie: 'conta', banco: 'Banco Exemplo', tipo: 'Conta corrente', desde: '2020-03-10', conhecida: true }, { especie: 'divida', banco: 'Financeira Exemplo', tipo: 'Cartão', desde: null, conhecida: false }];
  const naTela = G.itensNaTela(guardados);
  assert.equal(naTela[1].desde, '');
  assert.equal(G.itensDoCorpo(naTela, naTela), undefined);
  assert.equal(G.itensDoCorpo(naTela.map((i) => ({ ...i, banco: `${i.banco} ` })), naTela), undefined, 'um espaço no fim não é mudança');
  assert.deepEqual(G.itensDoCorpo(naTela.slice(0, 1), naTela), [guardados[0]]);
  assert.deepEqual([{ ...naTela[0], banco: 'B' }, { ...naTela[0], tipo: ' ' }, naTela[0]].map(G.itemPronto), [false, false, true]);

  // Só a leitura inteira deixa dizer "nada achado". As outras têm o aviso.
  const leituras = Object.fromEntries(que('diário').concat(que('começo · diário')).filter((k) => R[k].leitura).map((k) => [k, R[k].leitura]));
  assert.ok(new Set(Object.values(leituras).map((l) => l.situacao)).size === 6, `o roteiro não tem as seis leituras: ${Object.values(leituras).map((l) => l.situacao)}`);
  for (const [k, l] of Object.entries(leituras)) {
    assert.equal(G.nadaAchado(l), l.situacao === 'completa', k);
    assert.equal(G.avisoDaLeitura(l) === null, l.situacao === 'completa', k);
  }
  assert.deepEqual([G.nomeDaPublicacao({ tipo: null }), G.nomeDaPublicacao({ tipo: 'Edital' })], ['Publicação', 'Edital']);
});

const SO_DA_TELA = ['bcProtege'];
await parte('5) os ajustes', () => {
  for (const k of que('ajustes').concat('começo · ajustes')) {
    const r = R[k];
    const valores = G.ajustesNaTela(r);
    for (const [c, v] of Object.entries(valores)) assert.ok(typeof v === 'string' || typeof v === 'boolean', `${k}: ${c} = ${v}`);
    // A ida e a volta: o que a tela mostra vira o mesmo valor que o servidor mandou.
    const { bcProtegeEm, ...doServidor } = r.valores;
    const volta = G.corpoDosAjustes(valores, Object.keys(valores));
    for (const [c, v] of Object.entries(doServidor)) assert.deepEqual(volta[c], v, `${k}: ${c}`);
    assert.equal(volta.bcProtege, !!bcProtegeEm);
    assert.equal(volta.escritorio, r.advogado?.escritorio ?? null);
    assert.equal(volta.email, r.advogado?.email ?? null);
    assert.equal(volta.whatsapp && `55${volta.whatsapp.replace(/\D/g, '')}`, r.advogado?.whatsapp ?? null, 'o telefone que a tela mostra é o mesmo que está guardado');
  }
  const valores = G.ajustesNaTela(R['ajustes']);
  assert.deepEqual(G.corpoDosAjustes({ ...valores, folgaLonga: '45' }, ['folgaLonga']), { folgaLonga: 45 }, 'só o que mudou, em número');
  assert.deepEqual(G.corpoDosAjustes({ ...valores, outroNome: '  ' }, ['outroNome']), { outroNome: null }, 'em branco, tira');
  assert.deepEqual(G.corpoDosAjustes(valores, []), {});
  assert.deepEqual(['5511999990142', '551133330142', '', null, '123'].map(G.telefoneNaTela), ['11 99999-0142', '11 3333-0142', '', '', '123']);
  assert.deepEqual(G.nomesParaEscolher('NOVO', 'ANTIGO').map((o) => o.v), ['NOVO', 'ANTIGO', ''], 'o que se procura continua na lista quando o cadastro muda');
  assert.deepEqual(G.nomesParaEscolher('UM', 'UM').map((o) => o.rotulo), ['UM', 'Não procurar']);
});

// ─── Contra o servidor ───────────────────────────────────────────────────────────────────────────────────────────────────
if (temServidor) {
  const achar = (texto, regex, oque) => {
    const m = regex.exec(texto);
    assert.ok(m, `não achei ${oque} no servidor`);
    return m;
  };
  const nomes = (texto) => [...texto.matchAll(/'([^']+)'/g)].map((x) => x[1]);
  const lista = (arquivo, nome) => nomes(achar(doGoverno(...arquivo.split('/')), new RegExp(`const ${nome}\\b[^=]*= \\[([^\\]]*)\\]`), nome)[1]);

  // As portas, lidas das classes: cada campo com os decoradores dele, e o que é obrigatório.
  const PORTAS = {};
  const fonte = ts.createSourceFile('dto.ts', doGoverno('dto', 'governo.dto.ts'), ts.ScriptTarget.ES2022, true);
  fonte.forEachChild((no) => {
    if (!ts.isClassDeclaration(no)) return;
    const mae = no.heritageClauses?.[0]?.types[0]?.expression.getText();
    const campos = { ...(mae && PORTAS[mae]) };
    for (const m of no.members)
      if (ts.isPropertyDeclaration(m)) campos[m.name.getText()] = { obrigatorio: !m.questionToken, regras: (ts.getDecorators(m) ?? []).map((d) => d.getText()).join('\n') };
    PORTAS[no.name.text] = campos;
  });
  const campo = (porta, nome) => PORTAS[porta]?.[nome] ?? assert.fail(`a porta ${porta} não tem o campo ${nome}`);
  const teto = (porta, nome) => Number(achar(campo(porta, nome).regras, /@(?:MaxLength\(|Length\(\d+, )(\d+)/, `o teto de ${porta}.${nome}`)[1]);

  const AJUSTES = tela('components', 'vencimentos', 'governo', 'ajustes-do-governo.tsx');
  const pastaDasTelas = join(aqui, '..', 'src', 'components', 'vencimentos', 'governo');
  const telas = Object.fromEntries(readdirSync(pastaDasTelas).map((f) => [f, tela('components', 'vencimentos', 'governo', f)]));

  await parte('6) igual ao servidor', () => {
    const mesmos = (daqui, dele, oque) => assert.deepEqual([...daqui].sort(), [...dele].sort(), oque);
    assert.deepEqual([...G.TIPOS_NA_ORDEM], lista('certidoes.regras.ts', 'TIPOS_DE_CERTIDAO'), 'os tipos de certidão');
    const daCertidao = lista('certidoes.regras.ts', 'SITUACOES_DA_CERTIDAO');
    mesmos(ids(G.SITUACOES_DAS_CERTIDOES), daCertidao, 'as situações da certidão');
    mesmos(Object.keys(R['certidões'].contagens), ['todos', ...daCertidao], 'as contagens das certidões');
    assert.deepEqual([...G.CAIXAS_DO_GOVERNO], lista('caixas.regras.ts', 'CAIXAS'), 'as caixas');
    mesmos(ids(G.SITUACOES_DAS_CAIXAS), lista('caixas.regras.ts', 'SITUACOES_DA_CAIXA'), 'as situações das caixas');
    mesmos(ids(G.SITUACOES_DO_DIARIO), lista('dto/governo.dto.ts', 'SITUACOES_DA_PUBLICACAO'), 'as situações da publicação');
    mesmos(G.RESULTADOS.map((r) => r.v), lista('dto/governo.dto.ts', 'RESULTADOS'), 'os resultados');
    mesmos(G.PEDEM_O_PIN, lista('governo-ajustes.service.ts', 'CONTATO'), 'o que pede o PIN');

    // Os ajustes: cada um que a porta aceita está na tela, com as mesmas opções, e nenhum a mais.
    const daPorta = Object.keys(PORTAS.AjustesDto).filter((c) => !['versao', 'pin'].includes(c));
    mesmos(Object.keys(G.ajustesNaTela(R['ajustes'])), daPorta, 'os ajustes');
    for (const c of daPorta) assert.ok(new RegExp(`(?:id: |quemOlha\\(|nome\\()'${c}'`).test(AJUSTES), `a tela dos ajustes não mostra ${c}`);
    const opcoes = (c) => achar(campo('AjustesDto', c).regras, /@IsIn\((?:lista\((\w+)\)|\[([^\]]*)\])/, `as opções de ${c}`);
    for (const c of ['folgaLonga', 'folgaCurta', 'bcMeses'])
      assert.equal(achar(AJUSTES, new RegExp(`id: '${c}'[\\s\\S]*?opcoesEm\\(\\[([^\\]]*)\\]`), `as opções de ${c} na tela`)[1], opcoes(c)[2], `as opções de ${c}`);
    for (const c of ['modoFgts', 'modoEstado', 'modoCidade']) mesmos(nomes(opcoes(c)[2]), G.OPCOES_DO_MODO.map((o) => o.v), `as opções de ${c}`);
    for (const c of ['quemReceita', 'quemSimples', 'quemTrabalho']) assert.equal(opcoes(c)[1], 'PRESIDENTE_OU_CONTADOR', `quem olha: ${c}`);
    mesmos(lista('dto/governo.dto.ts', 'PRESIDENTE_OU_CONTADOR'), [...achar(AJUSTES, /const quemOlha[\s\S]*?\n {2}\}\);/, 'quem olha, na tela')[0].matchAll(/v: '(\w+)'/g)].map((m) => m[1]), 'quem olha');
    for (const c of ['quemJustica', 'domicilio'])
      mesmos(nomes(opcoes(c)[2]), [...achar(AJUSTES, new RegExp(`id: '${c}'[\\s\\S]*?\\],`), `${c} na tela`)[0].matchAll(/v: '(\w+)'/g)].map((m) => m[1]), `as opções de ${c}`);

    // Os tetos de cada campo de texto.
    const naTela = (arquivo, regex) => Number(achar(telas[arquivo], regex, `o teto em ${arquivo}`)[1]);
    const doAjuste = (c) => naTela('ajustes-do-governo.tsx', new RegExp(`id: '${c}'[\\s\\S]*?maximo: (\\d+)`));
    for (const [daqui, dele, oque] of [
      ...['outroNome', 'escritorio', 'whatsapp', 'email'].map((c) => [doAjuste(c), teto('AjustesDto', c), c]),
      [naTela('dialogos-da-certidao.tsx', /-nome`\}[^>]*?maxLength=\{(\d+)\}/), teto('DependenciaDto', 'nome'), 'quem depende'],
      [naTela('dialogos-da-certidao.tsx', /maxLength=\{(\d+)\}/), teto('PendenciaDto', 'motivo'), 'por que não saiu'],
      [naTela('gaveta-da-publicacao.tsx', /maxLength=\{(\d+)\}/), teto('NaoEDto', 'motivo'), 'por que não é'],
      [naTela('enviar-certidao.tsx', /-numero`\}[^>]*?maxLength=\{(\d+)\}/), teto('EnviarCertidaoDto', 'numero'), 'o número'],
      [naTela('dialogos-da-caixa.tsx', /-banco`\}[^>]*?maxLength=\{(\d+)\}/), Number(achar(doGoverno('dto', 'governo.dto.ts'), /v\.length < 2 \|\| v\.length > (\d+)/, 'o teto do banco')[1]), 'o banco'],
    ])
      assert.equal(daqui, dele, `o tamanho de "${oque}"`);
    assert.ok(naTela('enviar-certidao.tsx', /-cnpj`\}[^>]*?maxLength=\{(\d+)\}/) <= teto('EnviarCertidaoDto', 'cnpj'), 'o CNPJ');

    // As recusas que a tela trata pelo nome existem no servidor.
    const codigo = [
      ...readdirSync(join(SERVIDOR, 'modules', 'governo')).filter((f) => f.endsWith('.ts') && !f.includes('spec')).map((f) => doGoverno(f)),
      doGoverno('dto', 'governo.dto.ts'),
      servidor('modules', 'vencimentos', 'vencimentos.service.ts'),
    ].join('\n');
    const recusas = new Set([...G.PEDE_RELER, ...Object.values(telas).flatMap((t) => [...t.matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'|code === '([A-Z]+)'/g)].map((m) => m[1] ?? m[2])), ...[...AJUSTES.matchAll(/\b([A-Z]+_INVALIDO):/g)].map((m) => m[1])]);
    assert.ok(recusas.size >= 16, `achei só ${recusas.size} recusas na tela`);
    for (const c of recusas) assert.ok(codigo.includes(`'${c}'`), `a tela trata ${c}, que o servidor não devolve`);

    // Toda coluna que a lista dos papéis pode ter tem a célula da certidão.
    const colunas = new Set([...tela('components', 'vencimentos', 'vencimentos.tsx').matchAll(/titulo: '([^']+)'/g)].map((m) => m[1]));
    assert.ok(colunas.size >= 6, `achei só ${[...colunas]} em vencimentos.tsx`);
    const celulas = achar(telas['lista-das-certidoes.tsx'], /const NA_COLUNA[\s\S]*?> = \{([\s\S]*?)\n\};/, 'as células da certidão')[1];
    for (const c of colunas) assert.ok(new RegExp(`^ {2}'?${c}'?:`, 'm').test(celulas), `a certidão não tem célula na coluna "${c}"`);
  });

  await parte('7) as chamadas', async () => {
    const rotas = [...doGoverno('governo.controller.ts').matchAll(/@(Get|Post)\('([^']+)'\)/g)]
      .map(([, metodo, caminho]) => ({ metodo: metodo.toUpperCase(), rota: `${metodo.toUpperCase()} /governo/${caminho}`, casa: new RegExp(`^/governo/${caminho.replace(/:\w+/g, '[^/]+')}$`), fixa: !caminho.includes(':') }))
      .sort((a, b) => Number(b.fixa) - Number(a.fixa));
    let pedido;
    globalThis.fetch = async (url, o = {}) => {
      const u = new URL(url);
      const caminho = u.pathname.replace('/api/v1', '');
      const metodo = o.method ?? 'GET';
      const rota = rotas.find((r) => r.metodo === metodo && r.casa.test(caminho));
      assert.ok(rota, `a tela chama ${metodo} ${caminho}, que não existe no servidor`);
      const corpo = o.body instanceof FormData ? Object.fromEntries(o.body) : o.body ? JSON.parse(o.body) : Object.fromEntries(u.searchParams);
      const { arquivo, ...campos } = corpo;
      pedido = { rota: rota.rota, campos, arquivo: !!arquivo };
      return new Response('{}', { status: 200 });
    };
    const UM = '11111111-1111-4111-8111-111111111111';
    const DOIS = '22222222-2222-4222-8222-222222222222';
    const arquivo = new File(['x'], 'certidao.pdf', { type: 'application/pdf' });
    const lida = R['ler · cidade, Loja Norte'].leitura;
    const envio = G.corpoDoEnvio(UM, G.camposDaLeitura(lida), 'cidade', 'cidade');
    const relatorio = { chave: UM, resultado: 'estranho', itens: G.itensDoCorpo(G.itensNaTela([{ especie: 'conta', banco: 'Banco', tipo: 'Conta', desde: null, conhecida: true }]), []) };
    const ajustes = G.corpoDosAjustes(G.ajustesNaTela(R['ajustes']), Object.keys(G.ajustesNaTela(R['ajustes'])));
    // [rota, a porta dela (`null` = um toque, sem campo nenhum), a chamada, se leva o arquivo]
    const chamadas = [
      ['GET /governo/disponivel', null, () => apiGoverno.disponivel()],
      ['GET /governo/pin', null, () => apiGoverno.pin()],
      ['GET /governo/certidoes', 'ListarCertidoesDto', () => apiGoverno.certidoes({ busca: 'fgts', loja: 'empresa' })],
      ['GET /governo/certidoes/:id', null, () => apiGoverno.certidao(UM)],
      ['GET /governo/certidoes/:id/documentos/:docId/arquivo', null, () => apiGoverno.arquivo(UM, DOIS)],
      ['POST /governo/certidoes/ler', 'LerCertidaoDto', () => apiGoverno.lerCertidao(arquivo, UM), true],
      ['POST /governo/certidoes/ler', 'LerCertidaoDto', () => apiGoverno.lerCertidao(arquivo), true],
      ['POST /governo/certidoes/:id/enviar', 'EnviarCertidaoDto', () => apiGoverno.enviar(UM, envio, arquivo), true],
      ['POST /governo/certidoes/:id/documentos/:docId/apagar', 'SoAVersaoDto', () => apiGoverno.apagarDocumento(UM, DOIS, { versao: 1 })],
      ['POST /governo/certidoes/:id/tirando', 'TirandoDto', () => apiGoverno.tirando(UM, { versao: 1, ate: null })],
      ['POST /governo/certidoes/:id/modo', 'ModoDto', () => apiGoverno.modo(UM, { versao: 1, modo: 'pedir' })],
      ['POST /governo/certidoes/:id/liberar', 'LiberarDto', () => apiGoverno.liberar(UM, { versao: 1, liberar: true })],
      ['POST /governo/certidoes/:id/precisa', 'PrecisaDto', () => apiGoverno.precisa(UM, { versao: 1, precisa: false })],
      ['POST /governo/certidoes/:id/pendencia', 'PendenciaDto', () => apiGoverno.naoSaiu(UM, { chave: UM, dia: HOJE, motivo: 'Há uma guia em aberto.', unidadeId: DOIS })],
      ['POST /governo/certidoes/:id/pendencia/:pendenciaId/resolvida', null, () => apiGoverno.resolvida(UM, DOIS)],
      ['POST /governo/certidoes/:id/contador', null, () => apiGoverno.perguntarAoContador(UM)],
      ['POST /governo/dependencias', 'DependenciaDto', () => apiGoverno.marcarQuemDepende({ chave: UM, nome: 'Banco', ate: HOJE, certidoes: [UM] })],
      ['POST /governo/dependencias/:id/encerrar', 'SoAVersaoDto', () => apiGoverno.naoDependeMais(UM, { versao: 1 })],
      ['GET /governo/caixas', 'ListarCaixasDto', () => apiGoverno.caixas({ busca: 'receita', quem: 'contador', situacao: 'pede' })],
      ['GET /governo/caixas/:caixa', null, () => apiGoverno.caixa('receita')],
      ['POST /governo/caixas/:caixa/olhada', 'OlhadaDto', () => apiGoverno.olhada('receita', { chave: UM, resultado: 'abri', prazo: HOJE })],
      ['POST /governo/caixas/:caixa/perguntar', null, () => apiGoverno.perguntarDaCaixa('simples')],
      ['POST /governo/banco-central/relatorio', 'RelatorioDto', () => apiGoverno.relatorio(relatorio)],
      ['GET /governo/diario', 'ListarDiarioDto', () => apiGoverno.diario({ situacao: 'nao_e', busca: 'x', dias: '30', pagina: '2' })],
      ['GET /governo/diario/:id', null, () => apiGoverno.publicacao(UM)],
      ['POST /governo/diario/:id/da-empresa', 'DaEmpresaDto', () => apiGoverno.daEmpresa(UM, { versao: 1, mandarAoAdvogado: true })],
      ['POST /governo/diario/:id/nao-e', 'NaoEDto', () => apiGoverno.naoE(UM, { versao: 1, motivo: 'Não é daqui.' })],
      ['POST /governo/diario/:id/perguntar-de-novo', 'SoAVersaoDto', () => apiGoverno.perguntarDeNovo(UM, { versao: 1 })],
      ['POST /governo/diario/:id/advogado', null, () => apiGoverno.aoAdvogado(UM)],
      ['GET /governo/tarefas', null, () => apiGoverno.tarefas()],
      ['POST /governo/tarefas/:id/feita', 'FeitaDto', () => apiGoverno.feita(UM, { versao: 1, feita: true })],
      ['GET /governo/ajustes', null, () => apiGoverno.ajustes()],
      ['POST /governo/ajustes', 'AjustesDto', () => apiGoverno.salvarAjustes({ versao: 1, ...ajustes, pin: '1234' })],
    ];
    const vistas = new Set();
    for (const [rota, porta, chamar, comArquivo = false] of chamadas) {
      await chamar();
      assert.equal(pedido.rota, rota);
      assert.equal(pedido.arquivo, comArquivo, `${rota}: o arquivo`);
      vistas.add(rota);
      const daPorta = porta ? (PORTAS[porta] ?? assert.fail(`não achei a porta ${porta}`)) : {};
      assert.deepEqual(Object.keys(pedido.campos).filter((c) => !daPorta[c]), [], `${rota}: campo que a porta não lê`);
      if (rota.startsWith('POST'))
        assert.deepEqual(Object.keys(daPorta).filter((c) => daPorta[c].obrigatorio && pedido.campos[c] === undefined), [], `${rota}: campo obrigatório que a tela não manda`);
    }
    assert.deepEqual(rotas.map((r) => r.rota).filter((r) => !vistas.has(r)), [], 'há rota do governo que nenhuma tela chama');
    assert.deepEqual(Object.keys(ajustes).sort(), Object.keys(PORTAS.AjustesDto).filter((c) => !['versao', 'pin'].includes(c)).sort(), 'todos os ajustes foram na chamada');
    assert.ok(SO_DA_TELA.every((c) => c in ajustes));
  });

  await parte('8) os caminhos de menu e os sites de fora', () => {
    const menu = tela('components', 'app-shell', 'shell.tsx');
    const semComentario = (t) => t.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const doModulo = readdirSync(join(SERVIDOR, 'modules', 'governo')).filter((f) => f.endsWith('.ts') && !f.includes('spec')).map((f) => doGoverno(f));
    // O caminho do contador é de quem o cadastra, e a tela recebe pronto.
    const onde = R['certidões'].contador.onde;
    const textos = [...Object.values(telas), ...doModulo, tela('components', 'vencimentos', 'vencimentos-em-partes.tsx'), tela('lib', 'governo.ts'), onde.texto].map(semComentario);
    const escritos = new Set(textos.flatMap((t) => [...t.matchAll(/(\p{Lu}[\p{L}]+) › (\p{Lu}[\p{L}]*(?: [\p{Ll}]+)*)/gu)].map((m) => `${m[1]} › ${m[2]}`)));
    assert.ok(escritos.has('Financeiro › Configuração') && escritos.has('Pessoas › Gerenciamento de ponto'), `achei só ${[...escritos].join(', ')}`);
    const partes = tela('components', 'vencimentos', 'vencimentos-em-partes.tsx');
    for (const caminho of escritos) {
      const [grupo, item] = caminho.split(' › ');
      // "Vencimentos › Caixas do governo": a parte da página de Vencimentos.
      if (grupo === 'Vencimentos') {
        assert.ok(partes.includes(`label: '${item}'`), `Vencimentos não tem a parte "${item}"`);
        continue;
      }
      const inicio = menu.indexOf(`label: '${grupo}', icon`);
      assert.ok(inicio >= 0, `o menu não tem o grupo ${grupo}`);
      const fim = menu.slice(inicio + 1).search(/^ {4}label: '/m);
      assert.ok(menu.slice(inicio, fim < 0 ? undefined : inicio + 1 + fim).includes(`label: '${item}'`), `o menu não tem ${caminho}`);
    }
    assert.ok(menu.includes(`{ href: '${onde.rota}', label: '${onde.texto.split(' › ')[1]}'`), 'o atalho do contador leva aonde o texto diz');
    assert.ok(menu.includes("{ href: '/vencimentos', label: 'Vencimentos'"), 'Vencimentos está no menu');

    // O site do órgão e o WhatsApp abrem noutra aba do navegador da pessoa: a tela não os mostra por dentro nem os chama.
    const tudo = Object.entries(telas).map(([f, t]) => [f, semComentario(t)]);
    for (const [f, t] of tudo) {
      assert.ok(!/<iframe|<embed|<object|window\.open|fetch\(|https?:/i.test(t), `${f}: site de fora por dentro da tela`);
      for (const [link] of t.matchAll(/<a\s[^>]*?href=\{[^>]*>/g)) if (!/contador\.onde\.rota/.test(link)) assert.match(link, /target="_blank" rel="noopener noreferrer"/, `${f}: ${link}`);
    }
  });
}

if (falhas.length) {
  console.error('✗ as telas das certidões, das caixas e do Diário:');
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  temServidor
    ? '✓ certidões, caixas do governo e Diário: as contas da tela, a lista junta, os envios, os ajustes, as rotas, as recusas e os caminhos iguais aos do servidor.'
    : '✓ certidões, caixas do governo e Diário: as contas da tela (sem o backend na cópia: as partes contra o servidor ficaram de fora).',
);
