// Confere as correções da auditoria de Relatórios, rodada 1, frente C (acesso e loja), nas TELAS, sem navegador:
//  · REL-R1-04 — a aba "Conferência de valores" para quem NÃO tem "Ver valores em R$": roda o componente de verdade
//    (`components/relatorios/abas/aba-conferencia.tsx`, transpilado com um React falso) e confere os indicadores, as colunas
//    de cada lista, o texto e as linhas que vão ao CSV — nenhum valor em R$, nenhuma coluna de valor (nem de traços), com a
//    resposta anulada do servidor E com uma resposta que ainda trouxesse os valores. Quem vê valores continua vendo tudo.
//  · REL-R1-05 — o relatório por entregador da loja em uso: `api.relatorioEntregas(…, todas)` pede o total pelo cabeçalho
//    `X-Unidade-Id: todas` (o mesmo `daRede` das outras abas), e a tela "Relatórios de entrega" oferece "Somar todas as
//    lojas" (`useEscopoDeLoja`) e passa a escolha à leitura.
//  · L2 (lateral, corrigido pela frente E) — "Relatórios de entrega" sem "Ver valores em R$": a tela de verdade (React falso
//    com ganchos, `tela-falsa.mjs`) sem o indicador nem a coluna de ganhos, em tabela e em cartões.
//  · AE-15 (V48, ERR-1622 e ERR-1623) — a parte "Pedidos" da mesma tela e a gaveta "Ver": nenhum R$ sem "Ver valores em R$"
//    (a soma vira a contagem, a coluna "Total" sai, nem o troco, nem o "Em aberto", nem o aviso da lista impressa), e a leitura
//    da loja em uso, com o total só por "Somar todas as lojas".
// Transpila com o TypeScript do projeto e roda asserts do Node. Uso: npm run check:relatorios-acesso
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { ARQUIVO_DAS_ENTREGAS, esvaziar as esvaziarTela, gavetaDoPedido, telaDeEntregas, telaDePedidos } from './tela-falsa.mjs';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
// O fim de linha vira LF: no Windows (autocrlf) a cópia de trabalho vem com CRLF; no CI, com LF.
const lerFonte = (arquivo) => readFileSync(join(src, ...arquivo.split('/')), 'utf8').replace(/\r\n/g, '\n');
const arvore = (arquivo) =>
  ts.createSourceFile(arquivo, lerFonte(arquivo), ts.ScriptTarget.Latest, true, arquivo.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const OPCOES = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React };

/** O módulo sem os imports (o escopo falso entra no lugar deles), transpilado — JSX vira `React.createElement`. */
function modulo(arquivo, nomes, escopo) {
  const sf = arvore(arquivo);
  const corpo = sf.statements
    .filter((s) => !ts.isImportDeclaration(s))
    .map((s) => s.getText(sf).replace(/^export\s+/, ''))
    .join('\n');
  const js = ts.transpileModule(corpo, { fileName: 'modulo.tsx', compilerOptions: OPCOES }).outputText;
  return new Function(...Object.keys(escopo), `${js}\nreturn { ${nomes.join(', ')} };`)(...Object.values(escopo));
}

const ReactFalso = { createElement: (type, props, ...filhos) => ({ type, props: props ?? {}, filhos: filhos.flat() }), Fragment: 'Fragment' };
const ehElemento = (x) => !!x && typeof x === 'object' && 'type' in x && 'props' in x && Array.isArray(x.filhos);
/** Todo elemento da árvore — pelos filhos e pelas props que são elementos (as `acoes` do bloco). */
function elementos(x, saida = []) {
  if (Array.isArray(x)) x.forEach((y) => elementos(y, saida));
  else if (ehElemento(x)) {
    saida.push(x);
    for (const v of Object.values(x.props)) elementos(v, saida);
    x.filhos.forEach((f) => elementos(f, saida));
  }
  return saida;
}
const textoDe = (x) =>
  x == null || typeof x === 'boolean' || typeof x === 'function' ? '' : Array.isArray(x) ? x.map(textoDe).join('') : ehElemento(x) ? x.filhos.map(textoDe).join('') : String(x);

let n = 0;
const falhas = [];
async function caso(nome, fn) {
  try {
    await fn();
    n++;
  } catch (e) {
    falhas.push(nome);
    console.error(`✗ ${nome}\n  ${e instanceof Error ? e.message : e}`);
  }
}

// ═══ REL-R1-04 — Conferência de valores ═══════════════════════════════════════════════════════════════════════════════
// `rs`/`plural` de verdade (`formatos.ts`), com o `brl` de moeda brasileira.
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const { rs, plural } = modulo('components/relatorios/formatos.ts', ['rs', 'plural'], { brl });

const TITULOS_DE_VALOR = ['Venda bruta', 'Você bancou', 'Eles bancaram', 'Entrega (sua)', 'Taxas de serviço', 'Gorjeta', 'Faturamento', 'Cliente pagou', 'Valor'];
const CHAVES_DE_VALOR = ['venda_bruta', 'desconto_loja', 'desconto_loja_frete', 'desconto_marketplace', 'taxa_entrega_loja', 'taxa_entrega_terceiro', 'taxas_servico', 'gorjeta', 'faturamento', 'cliente_pagou', 'valor'];

/** A resposta da rota: com os valores (quem vê) ou anulada pelo servidor (quem não vê). */
function resposta(comValores) {
  const v = (x) => (comValores ? x : null);
  const canal = (canal, pedidos, bruta, fat, pagou) => ({
    canal, pedidos, venda_bruta: v(bruta), desconto_loja: v(10), desconto_loja_frete: v(0), desconto_marketplace: v(4), taxa_entrega_loja: v(8),
    taxa_entrega_terceiro: v(6), taxas_servico: v(5), gorjeta: v(2), faturamento: v(fat), cliente_pagou: v(pagou),
  });
  return {
    periodo: { inicio: '2026-09-15 00:00:00', fim: '2026-09-15 23:59:59' },
    verFinanceiro: comValores,
    porCanal: [canal('ifood', 2, 80, 80, 82.99), canal('cardapio', 1, 100, 103, 105)],
    taxasPorTipo: [
      { canal: 'cardapio', tipo: 'SERVICO_LOJA', rotulo: 'Taxa de serviço', ocorrencias: 1, valor: v(5), ehGorjeta: false, ehDaPlataforma: false },
      { canal: 'cardapio', tipo: 'TIP', rotulo: 'Gorjeta', ocorrencias: 1, valor: v(2), ehGorjeta: true, ehDaPlataforma: false },
    ],
    cobertura: { pedidos: 4, detalhados: 3, pct: 75 },
    total: {
      pedidos: 3, vendaBruta: v(180), descontoLoja: v(10), descontoLojaFrete: v(1.5), descontoMarketplace: v(4), taxaEntregaLoja: v(8),
      taxaEntregaTerceiro: v(6), taxasServico: v(5), gorjeta: v(2), faturamento: v(183), clientePagou: v(187.99),
    },
  };
}

/** Desenha a aba com o perfil e a resposta dados e devolve o que a pessoa vê e o que o CSV leva. */
function desenharConferencia(verFin, dados) {
  const { AbaConferencia } = modulo('components/relatorios/abas/aba-conferencia.tsx', ['AbaConferencia'], {
    React: ReactFalso,
    api: { relatorioConferencia: () => Promise.resolve(dados) },
    useLeitura: () => ({ dados, erro: null, carregando: false }),
    ListaDados: 'ListaDados',
    Selo: 'Selo',
    texto2: '',
    Indicadores: 'Indicadores',
    AvisoSemValores: 'AvisoSemValores',
    Bloco: 'Bloco',
    BotaoCsv: 'BotaoCsv',
    Parte: 'Parte',
    SemDados: 'SemDados',
    plural,
    rs,
  });
  const raiz = AbaConferencia({ inicio: '2026-09-15 00:00:00', fim: '2026-09-15 23:59:59', todas: false, chave: 'k', versao: 0, verFin, acompanhar: {} });
  const parte = elementos(raiz).find((e) => e.type === 'Parte');
  assert.ok(parte, 'a aba lê a conferência num <Parte>');
  const conteudo = parte.filhos.find((f) => typeof f === 'function')(dados);
  const todos = elementos(conteudo);
  const indicadores = todos.filter((e) => e.type === 'Indicadores').flatMap((e) => e.props.itens.filter(Boolean));
  const listas = todos.filter((e) => e.type === 'ListaDados');
  const colunas = listas.flatMap((l) => l.props.colunas.map((c) => c.titulo));
  const celulas = listas.flatMap((l) => l.props.linhas.flatMap((linha) => l.props.colunas.map((c) => textoDe(c.celula(linha)))));
  const csv = todos.filter((e) => e.type === 'BotaoCsv').flatMap((e) => e.props.linhas);
  const texto = [textoDe(conteudo), ...indicadores.map((k) => `${k.rotulo} ${textoDe(k.valor)} ${k.apoio ?? ''}`), ...celulas].join(' | ');
  return { raiz, indicadores, colunas, celulas, csv, texto };
}

for (const [rotulo, comValores] of [['a resposta anulada pelo servidor', false], ['uma resposta que ainda trouxesse os valores', true]]) {
  await caso(`REL-R1-04: sem "Ver valores em R$" (${rotulo}): só as quantidades na tela e no CSV`, () => {
    const d = desenharConferencia(false, resposta(comValores));
    assert.ok(elementos(d.raiz).some((e) => e.type === 'AvisoSemValores'), 'o aviso de que os valores estão ocultos');
    assert.deepEqual(d.indicadores.map((k) => [k.rotulo, k.valor]), [['Pedidos', 3]], 'indicador: só a quantidade de pedidos');
    assert.deepEqual(d.colunas.filter((t) => TITULOS_DE_VALOR.includes(t)), [], 'nenhuma coluna de valor');
    assert.deepEqual(d.colunas, ['Canal', 'Pedidos', 'Taxa', 'Canal', 'Código do canal', 'Pedidos', 'Entra no faturamento?']);
    assert.ok(!/R\$/.test(d.texto), `nenhum valor em R$ na tela: ${d.texto.match(/.{0,30}R\$.{0,20}/)?.[0]}`);
    assert.ok(!d.celulas.includes('—'), 'nenhuma célula de traço (valor oculto sem explicação)');
    const chaves = [...new Set(d.csv.flatMap((l) => Object.keys(l)))];
    assert.deepEqual(chaves.filter((k) => CHAVES_DE_VALOR.includes(k)), [], `o CSV sem coluna de valor (${chaves.join(', ')})`);
    assert.deepEqual(d.csv.slice(0, 2), [{ canal: 'ifood', pedidos: 2 }, { canal: 'cardapio', pedidos: 1 }], 'o CSV por canal: canal e pedidos');
    assert.deepEqual(Object.keys(d.csv[2]), ['canal', 'taxa', 'código', 'pedidos', 'entra no faturamento'], 'o CSV das taxas: sem o valor');
  });
}

await caso('REL-R1-04: com "Ver valores em R$": os valores, as colunas e o CSV continuam inteiros', () => {
  const d = desenharConferencia(true, resposta(true));
  assert.ok(!elementos(d.raiz).some((e) => e.type === 'AvisoSemValores'), 'sem o aviso');
  assert.deepEqual(d.indicadores.map((k) => k.rotulo), ['Faturamento', 'Você bancou em desconto', 'Marketplace bancou', 'Cliente pagou']);
  assert.equal(d.indicadores[0].valor, brl(183));
  for (const t of TITULOS_DE_VALOR) assert.ok(d.colunas.includes(t), `a coluna "${t}"`);
  assert.ok(d.celulas.includes(brl(103)), 'o faturamento do cardápio na lista');
  assert.equal(d.csv[0].faturamento, 80, 'o CSV por canal leva o faturamento');
  assert.equal(d.csv[2].valor, 5, 'o CSV das taxas leva o valor');
  assert.match(d.texto, /Gorjeta \(R\$/, '"Como ler estes números" com a gorjeta');
});

// ═══ REL-R1-05 — relatório por entregador da loja em uso ══════════════════════════════════════════════════════════════
await caso('REL-R1-05: `api.relatorioEntregas(…, todas)` pede o total pelo cabeçalho; sem ele, a loja em uso', () => {
  const sf = arvore('lib/api.ts');
  let daRede = null;
  let relatorio = null;
  const visitar = (no) => {
    if (ts.isVariableDeclaration(no) && no.name.getText(sf) === 'daRede') daRede = no.initializer.getText(sf);
    if (ts.isPropertyAssignment(no) && no.name.getText(sf) === 'relatorioEntregas') relatorio = no.initializer.getText(sf);
    ts.forEachChild(no, visitar);
  };
  visitar(sf);
  assert.ok(daRede && relatorio, '`daRede` e `relatorioEntregas` em lib/api.ts');
  const js = ts.transpileModule(`const daRede = ${daRede};\nconst __fn = ${relatorio};`, { fileName: 'api.ts', compilerOptions: OPCOES }).outputText;
  const pedidos = [];
  const req = (caminho, opcoes) => (pedidos.push({ caminho, opcoes: opcoes ?? {} }), Promise.resolve({}));
  const relatorioEntregas = new Function('req', `${js}\nreturn __fn;`)(req);
  relatorioEntregas('2026-12-01', '2026-12-07', true);
  relatorioEntregas('2026-12-01', '2026-12-07', false);
  relatorioEntregas('2026-12-01', '2026-12-07');
  assert.equal(pedidos[0].caminho, '/entregador/relatorio?inicio=2026-12-01&fim=2026-12-07');
  assert.deepEqual(pedidos[0].opcoes.headers, { 'X-Unidade-Id': 'todas' }, 'o total vai pelo cabeçalho "todas"');
  assert.equal(pedidos[1].opcoes.headers, undefined, 'sem o total: a loja em uso (o cabeçalho do seletor, que o `req` põe)');
  assert.equal(pedidos[2].opcoes.headers, undefined);
});

await caso('REL-R1-05: "Relatórios de entrega" oferece "Somar todas as lojas" e passa a escolha à leitura', () => {
  // A parte "Por entregador" (o componente: a página virou as partes "Pedidos" e "Por entregador" no AE-15).
  const arquivo = ARQUIVO_DAS_ENTREGAS;
  const sf = arvore(arquivo);
  const importa = sf.statements.some(
    (s) => ts.isImportDeclaration(s) && s.moduleSpecifier.text === '@/components/relatorios/escopo' && /\buseEscopoDeLoja\b/.test(s.importClause?.getText(sf) ?? ''),
  );
  assert.ok(importa, 'importa `useEscopoDeLoja`');
  const chamadas = [];
  const leituras = [];
  const visitar = (no) => {
    if (ts.isCallExpression(no) && no.expression.getText(sf) === 'api.relatorioEntregas') chamadas.push(no.arguments.map((a) => a.getText(sf)));
    // A leitura é o `useLeitura` dos relatórios (REL-R1-16, frente E): a chave é o recorte — mudou, relê.
    if (ts.isCallExpression(no) && /^useLeitura\b/.test(no.expression.getText(sf)) && no.arguments[0].getText(sf).includes('api.relatorioEntregas'))
      leituras.push(no.arguments[1]?.getText(sf) ?? '');
    ts.forEachChild(no, visitar);
  };
  visitar(sf);
  assert.deepEqual(chamadas, [['periodo.inicio', 'periodo.fim', 'loja.total']], 'a leitura pede o total quando marcado');
  assert.deepEqual(leituras, ['chave'], 'a leitura num `useLeitura` pela chave do recorte');
  const fonte = lerFonte(arquivo);
  assert.match(fonte, /const chave = [^\n]*\bloja\.total\b/, 'trocar o "Somar todas as lojas" muda a chave e relê');
  assert.match(fonte, /const loja = useEscopoDeLoja\(\);/);
  assert.match(fonte, /\{loja\.opcao && \(\s*<label[^>]*>\s*<input id="entregas-total" type="checkbox"[^\n]*checked=\{loja\.opcao\.ligado\}[^\n]*\/>\s*Somar todas as lojas\s*<\/label>/);
  assert.match(fonte, /· \{loja\.texto\}/, 'a tela escreve de qual loja são os números');
});

// ═══ L2 (lateral da frente C, corrigido pela frente E) — os ganhos do relatório por entregador ════════════════════════
// A rota `GET /entregador/relatorio` abre para a execução e a supervisão com "Delivery"; o servidor agora manda os ganhos
// nulos a quem não tem "Ver valores em R$" (`pagar-entregador-pg.spec.ts`), e a tela "Relatórios de entrega" (de verdade,
// com o React falso de `tela-falsa.mjs`) não mostra o indicador "Ganhos no período" nem a coluna "Ganhos" — na tabela e nos
// cartões —, mesmo com uma resposta que ainda trouxesse os valores.
const respostaDoEntregador = (verFinanceiro) => ({
  periodo: { inicio: '2026-12-02', fim: '2026-12-02' },
  verFinanceiro,
  entregadores: [{ colaboradorId: 'm1', nome: 'Moto Um', entregas: 3, dias: 1, ganhosCentavos: 2400, tempoMedioSeg: 1400, ciclos: 2, bairros: [{ bairro: 'Centro', n: 3 }] }],
  totais: { entregadores: 1, entregas: 3, ganhosCentavos: 2400, tempoMedioSeg: 1400 },
});
async function desenharEntregas(verFin, verFinanceiro, modo) {
  const e = telaDeEntregas({ verFin, modo, categoria: verFin ? 'gerente' : 'execucao' });
  e.pedidos[0].resolver(respostaDoEntregador(verFinanceiro));
  await esvaziarTela();
  const a = e.tela.arvore();
  const todos = elementos(a);
  return {
    texto: textoDe(a),
    titulos: todos.filter((x) => x.type === 'th').map((x) => textoDe(x).trim()),
    rotulos: todos.filter((x) => x.type === 'p').map((x) => textoDe(x).trim()),
    legendas: [...todos.filter((x) => x.type === 'caption').map((x) => textoDe(x)), ...todos.filter((x) => x.type === 'ul').map((x) => String(x.props['aria-label'] ?? ''))],
  };
}

for (const modo of [1, 2]) {
  for (const [rotulo, verFinanceiro] of [['a resposta anulada pelo servidor', false], ['uma resposta que ainda trouxesse os ganhos', true]]) {
    await caso(`L2: sem "Ver valores em R$" (${modo === 1 ? 'tabela' : 'cartões'}, ${rotulo}): nem o indicador nem a coluna de ganhos`, async () => {
      const d = await desenharEntregas(false, verFinanceiro, modo);
      assert.ok(!/R\$/.test(d.texto), `nenhum valor em R$ na tela: ${d.texto.match(/.{0,30}R\$.{0,20}/)?.[0]}`);
      assert.ok(!d.rotulos.includes('Ganhos no período'), 'sem o indicador "Ganhos no período"');
      assert.ok(!d.titulos.includes('Ganhos'), 'sem a coluna "Ganhos"');
      assert.ok(d.legendas.every((l) => !/ganhos/i.test(l)), `a legenda da lista sem "ganhos": ${d.legendas.join(' | ')}`);
      assert.match(d.texto, /Moto Um/, 'o resto da lista continua');
    });
  }
}

await caso('L2: com "Ver valores em R$": o indicador e a coluna de ganhos, com o valor', async () => {
  for (const modo of [1, 2]) {
    const d = await desenharEntregas(true, true, modo);
    assert.ok(d.rotulos.includes('Ganhos no período'));
    assert.match(d.texto, /R\$\s24,00/);
    if (modo === 1) assert.deepEqual(d.titulos, ['Entregador', 'Entregas', 'Dias com entrega', 'Tempo médio', 'Ganhos', 'Bairros']);
  }
  // O token diz que vê, mas o servidor (a régua) diz que não: vale o servidor.
  const d = await desenharEntregas(true, false, 1);
  assert.ok(!d.titulos.includes('Ganhos') && !d.rotulos.includes('Ganhos no período'));
});

// ═══ AE-15 (V48, ERR-1622 e ERR-1623) — a parte "Pedidos" de "Relatórios de entrega" ═══════════════════════════════════
// A rota `GET /delivery/relatorio/pedidos` soma só a loja em uso e manda os valores nulos a quem não tem "Ver valores em R$"
// (`relatorio-pedidos.spec.ts`, pela rota). A tela de verdade (React falso de `tela-falsa.mjs`), sem a permissão, não mostra
// nenhum R$ — nem com uma resposta que ainda trouxesse os valores: a soma vira a contagem por forma, a coluna "Total" sai, o
// pagamento fica sem o "troco para", o "Em aberto com a loja" fica só com as comandas, o aviso da lista impressa diz "sem os
// valores" e a gaveta "Ver" abre (e desenha) sem valores. A leitura e a lista impressa pedem a loja em uso; o total, só com
// "Somar todas as lojas" marcado — o que só o presidente com duas lojas ou mais vê.

/**
 * Todo texto que a tela mostra: o desenhado, as props de texto das peças e as células de cada linha da lista. O dado cru que
 * vai a uma peça-filha (as `linhas` da lista, o `pedido` da gaveta) não é texto: a lista entra pelas células, a gaveta tem o
 * caso dela.
 */
const DADO_CRU = new Set(['className', 'linhas', 'pedido']);
function todoTexto(a) {
  const partes = [textoDe(a)];
  for (const x of elementos(a)) {
    for (const [k, v] of Object.entries(x.props)) {
      if (DADO_CRU.has(k) || typeof v === 'function' || ehElemento(v)) continue;
      if (typeof v === 'string') partes.push(v);
      else if (v && typeof v === 'object') partes.push(JSON.stringify(v, (_, y) => (ehElemento(y) ? undefined : y)));
    }
    if (x.type === 'ListaDados')
      for (const linha of x.props.linhas) {
        for (const c of x.props.colunas) partes.push(c.titulo, todoTexto(c.celula(linha)));
        for (const acao of x.props.acoes?.(linha) ?? []) partes.push(acao.rotulo);
      }
  }
  return partes.join(' | ');
}
const peca = (a, tipo, id) => elementos(a).find((x) => x.type === tipo && (id === undefined || x.props.id === id));
const botao = (a, texto) => elementos(a).find((x) => x.type === 'Button' && textoDe(x).trim() === texto);

const LINHA_DO_PEDIDO = {
  pedidoId: '', numero: null, displayId: null, canal: 'cardapio', cliente: 'Ana', bairro: 'Centro', criadoEm: '2026-12-07T23:10:00.000Z',
  status: 'despachado', situacao: 'em_rota', pago: false, entregadorId: 'e1', entregadorNome: 'Carlos', entregaDoCanal: null,
  semEntregador: false, partes: [], total: null, detalheOnline: null, recebidoEm: null, finalizaSozinhoEm: null, finalizouSozinho: false,
};
/** A resposta da rota: com os valores (quem vê) ou anulada pelo servidor (quem não vê). */
function respostaDosPedidos(comValores, { emAberto = false } = {}) {
  const v = (x) => (comValores ? x : null);
  const parte = (grupo, rotulo, valor, extra = {}) => ({ grupo, rotulo, valor: v(valor), trocoPara: null, bandeira: null, ...extra });
  const pedido = (pedidoId, numero, partes, total, extra = {}) => ({ ...LINHA_DO_PEDIDO, pedidoId, numero, partes, total: v(total), ...extra });
  return {
    periodo: { tipo: 'hoje', dia: '2026-12-07', inicio: null, fim: null, turno: null },
    turnos: [],
    entregadores: [{ id: 'e1', nome: 'Carlos' }, { id: 'e2', nome: 'Jonas' }],
    contagem: { todos: 3, na_loja: 0, em_rota: 2, entregue: 1, finalizado: 0, cancelado: 0 },
    soma: {
      formas: [
        { grupo: 'dinheiro', rotulo: 'Dinheiro', pedidos: 2, valor: v(65.5) },
        { grupo: 'credito', rotulo: 'Crédito', pedidos: 1, valor: v(22) },
        { grupo: 'pix', rotulo: 'Pix', pedidos: 1, valor: v(42) },
      ],
      total: { pedidos: 3, valor: v(129.5) },
    },
    total: 3,
    pedidos: [
      pedido('p1', 101, [parte('dinheiro', 'Dinheiro', 45.5, { trocoPara: v(50) })], 45.5),
      pedido('p2', 102, [parte('dinheiro', 'Dinheiro', 20, { trocoPara: v(50) }), parte('credito', 'Crédito', 22, { bandeira: 'Visa' })], 42),
      pedido('p3', 103, [parte('pix', 'Pix', 42)], 42, { status: 'entregue', situacao: 'entregue', pago: true, finalizaSozinhoEm: '2026-12-07T23:50:00.000Z' }),
    ],
    emAberto: emAberto ? { comandas: 2, apresentar: v(115.5) } : null,
    verFinanceiro: comValores,
  };
}

/** Abre a parte "Pedidos", escolhe um entregador, imprime a lista e abre o "Ver" da primeira linha — o texto de cada passo. */
async function percorrerPedidos({ verFin, comValores }) {
  const e = telaDePedidos({ verFin, categoria: verFin ? 'gerente' : 'execucao' });
  await esvaziarTela();
  assert.equal(e.pedidos.length, 1, 'uma leitura ao abrir');
  e.pedidos[0].resolver(respostaDosPedidos(comValores));
  await esvaziarTela();
  const a = e.tela.arvore();
  const lista = peca(a, 'ListaDados');
  assert.ok(lista, 'a lista dos pedidos');
  const r = { lista: todoTexto(a), titulos: lista.props.colunas.map((c) => c.titulo), legenda: String(lista.props.legenda) };
  // Um entregador: o que ele tem em aberto com a loja.
  peca(a, 'FiltroSelect', 'rel-pedidos-entregador').props.aoMudar('e1');
  await esvaziarTela();
  assert.equal(e.pedidos.length, 2, 'o filtro relê');
  assert.equal(e.pedidos[1].args[0].entregador, 'e1');
  e.pedidos[1].resolver(respostaDosPedidos(comValores, { emAberto: true }));
  await esvaziarTela();
  r.emAberto = todoTexto(e.tela.arvore());
  assert.match(r.emAberto, /Abrir o acerto de Carlos/, 'o "Em aberto" do entregador escolhido');
  // "🖨 Imprimir a lista" e o "Ver" da primeira linha.
  botao(e.tela.arvore(), '🖨 Imprimir a lista').props.onClick();
  await esvaziarTela();
  assert.equal(e.impressoes.length, 1, 'a lista foi à impressão');
  const l2 = peca(e.tela.arvore(), 'ListaDados');
  l2.props.acoes(l2.props.linhas[0]).find((x) => x.rotulo === 'Ver').aoClicar(l2.props.linhas[0]);
  r.final = todoTexto(e.tela.arvore());
  r.gaveta = peca(e.tela.arvore(), 'RelatorioPedidoGaveta');
  r.impressao = e.impressoes[0];
  return r;
}

for (const [rotulo, comValores] of [['a resposta anulada pelo servidor', false], ['uma resposta que ainda trouxesse os valores', true]]) {
  await caso(`AE-15: "Pedidos" sem "Ver valores em R$" (${rotulo}): nenhum R$, a contagem no lugar da soma`, async () => {
    const r = await percorrerPedidos({ verFin: false, comValores });
    for (const [onde, t] of [['a lista', r.lista], ['com um entregador', r.emAberto], ['depois de imprimir e abrir o "Ver"', r.final]])
      assert.ok(!/R\$|troco/i.test(t), `${onde}: nenhum valor em R$ nem troco — ${t.match(/.{0,40}(R\$|troco).{0,30}/i)?.[0]}`);
    assert.ok(!r.titulos.includes('Total'), `sem a coluna "Total": ${r.titulos.join(', ')}`);
    assert.ok(!/total/i.test(r.legenda), `a legenda da lista sem "o total": ${r.legenda}`);
    assert.match(r.lista, /Pedidos por forma · fora os cancelados/);
    assert.match(r.lista, /Dinheiro[^|]*\| 2 pedidos|Dinheiro2 pedidos/, 'a forma com a contagem');
    assert.match(r.emAberto, /Em aberto com a loja/);
    assert.match(r.emAberto, /2 comandas/);
    assert.match(r.final, /com a contagem por forma, sem os valores/, 'o aviso da lista impressa');
    assert.equal(r.gaveta?.props.comValores, false, 'a gaveta "Ver" abre sem valores');
    assert.equal(r.impressao[1], false, 'a lista impressa da loja em uso');
  });
}

await caso('AE-15: "Pedidos" com "Ver valores em R$": a soma, a coluna "Total", o troco, o "Em aberto" e a gaveta com valores', async () => {
  const r = await percorrerPedidos({ verFin: true, comValores: true });
  assert.match(r.lista, /Soma por forma · fora os cancelados/);
  assert.match(r.lista, /R\$ 129,50/, 'o total da soma');
  assert.ok(r.titulos.includes('Total'), 'a coluna "Total"');
  assert.match(r.lista, /R\$ 45,50/, 'o total da linha');
  assert.match(r.lista, /troco para R\$ 50,00/, 'o troco no pagamento');
  assert.match(r.emAberto, /R\$ 115,50/);
  assert.match(r.emAberto, /\(com o troco\)/);
  assert.match(r.final, /com a soma por forma\./);
  assert.equal(r.gaveta?.props.comValores, true);
  // O token diz que vê, mas o servidor (a régua) diz que não: vale o servidor.
  const s = await percorrerPedidos({ verFin: true, comValores: false });
  assert.ok(!/R\$/.test(s.lista + s.emAberto + s.final), 'nenhum R$ quando o servidor não mandou');
  assert.ok(!s.titulos.includes('Total'));
  assert.equal(s.gaveta?.props.comValores, false);
});

await caso('AE-15: a gaveta "Ver" sem "Ver valores em R$": nem o total, nem o troco, nem o preço dos itens', async () => {
  for (const comValores of [false, true]) {
    // O pedido com os valores: quem esconde é a gaveta (a régua que a lista passa).
    const g = gavetaDoPedido(respostaDosPedidos(true).pedidos[1], comValores);
    await esvaziarTela();
    assert.equal(g.itens.length, 1, 'lê os itens do pedido');
    assert.deepEqual(g.itens[0].args, ['p2']);
    g.itens[0].resolver([{ nome: 'X-Burguer', quantidade: 2, precoUnitario: 21 }]);
    await esvaziarTela();
    const a = g.tela.arvore();
    const t = todoTexto(a);
    const itens = peca(a, 'ItensDoPedido');
    assert.ok(itens, 'a lista dos itens');
    const valores = itens.props.itens.map((it) => itens.props.valor(it));
    const rotulos = elementos(a).filter((x) => x.type === 'dt').map((x) => textoDe(x).trim());
    if (comValores) {
      assert.match(t, /R\$ 42,00/, 'o total');
      assert.ok(rotulos.includes('Total'));
      assert.deepEqual(valores, [42], 'o preço dos itens');
    } else {
      assert.ok(!/R\$|troco/i.test(t), `nenhum valor em R$ nem troco — ${t.match(/.{0,40}(R\$|troco).{0,30}/i)?.[0]}`);
      assert.ok(!rotulos.includes('Total'), 'sem o "Total"');
      assert.deepEqual(valores, [null], 'sem o preço dos itens');
      assert.match(t, /Dividido: 💵 em dinheiro \+ 💳 no crédito/, 'as formas, sem os valores');
    }
  }
});

await caso('AE-15 (ERR-1622): a parte "Pedidos" lê a loja em uso; o total só com "Somar todas as lojas"', async () => {
  // Quem não é o presidente: sem a opção; a leitura e o texto da loja em uso.
  const g = telaDePedidos({ verFin: true, categoria: 'gerente' });
  await esvaziarTela();
  assert.equal(g.pedidos.length, 1);
  assert.equal(g.pedidos[0].args[2], false, 'a leitura da loja em uso');
  g.pedidos[0].resolver(respostaDosPedidos(true));
  await esvaziarTela();
  assert.ok(!peca(g.tela.arvore(), 'input', 'rel-pedidos-total'), 'sem "Somar todas as lojas"');
  assert.match(textoDe(g.tela.arvore()), /· loja em uso/);
  // O presidente com duas lojas: a opção aparece; a leitura começa pela loja em uso; marcada, pede o total — a impressão também.
  const p = telaDePedidos({ verFin: true, categoria: 'presidente', lojas: [{ id: 'u1', nome: 'Centro' }, { id: 'u2', nome: 'Penha' }] });
  await esvaziarTela();
  assert.equal(p.pedidos.length, 1, 'saber das lojas não relê');
  assert.equal(p.pedidos[0].args[2], false, 'a leitura começa pela loja em uso');
  p.pedidos[0].resolver(respostaDosPedidos(true));
  await esvaziarTela();
  assert.match(textoDe(p.tela.arvore()), /· loja Centro/);
  const caixa = peca(p.tela.arvore(), 'input', 'rel-pedidos-total');
  assert.ok(caixa, 'a opção "Somar todas as lojas"');
  assert.equal(caixa.props.checked, false);
  caixa.props.onChange({ target: { checked: true } });
  await esvaziarTela();
  assert.equal(p.pedidos.length, 2, 'marcar relê');
  assert.equal(p.pedidos[1].args[2], true, 'a leitura pede o total');
  p.pedidos[1].resolver(respostaDosPedidos(true));
  await esvaziarTela();
  assert.match(textoDe(p.tela.arvore()), /· todas as lojas somadas/);
  botao(p.tela.arvore(), '🖨 Imprimir a lista').props.onClick();
  await esvaziarTela();
  assert.equal(p.impressoes.at(-1)?.[1], true, 'a lista impressa com o mesmo total');
});

if (falhas.length) {
  console.error(`check-relatorios-acesso: ${falhas.length} caso(s) reprovado(s), ${n} ok`);
  process.exitCode = 1;
} else console.log(`check-relatorios-acesso: ${n} casos ok`);
