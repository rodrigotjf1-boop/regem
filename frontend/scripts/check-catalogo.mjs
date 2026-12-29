// Confere as regras puras da Gestão do catálogo › Produtos e preços (`src/lib/catalogo-gestao.ts`): a pausa do Regem
// e do iFood, o esgotado, o "sem preço no iFood", o texto do preço digitado e a ordem dos grupos por categoria. O
// frontend não tem runner de testes: este script transpila o arquivo com o TypeScript do projeto e roda asserts do Node.
// Uso: npm run check:catalogo
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'lib');
const tmp = mkdtempSync(join(tmpdir(), 'check-catalogo-'));
writeFileSync(
  join(tmp, 'catalogo-gestao.mjs'),
  ts.transpileModule(readFileSync(join(raiz, 'catalogo-gestao.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const c = await import(pathToFileURL(join(tmp, 'catalogo-gestao.mjs')).href);
// "Conferir com os apps" (R3 F4a): as regras da tela, num arquivo próprio (sem import, como o de cima).
writeFileSync(
  join(tmp, 'conferencia-apps.mjs'),
  ts.transpileModule(readFileSync(join(raiz, 'conferencia-apps.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const cf = await import(pathToFileURL(join(tmp, 'conferencia-apps.mjs')).href);
// A calculadora de preço (R3 F5): o arquivo da tela e, para comparar, a função `calcular` do PROTÓTIPO aprovado.
writeFileSync(
  join(tmp, 'calculadora-preco.mjs'),
  ts.transpileModule(readFileSync(join(raiz, 'calculadora-preco.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const calc = await import(pathToFileURL(join(tmp, 'calculadora-preco.mjs')).href);
// Cadastros › Cardápio depois da Gestão (R3 F7): o "Onde vende" ao criar e o "só o que mudou" ao editar.
writeFileSync(
  join(tmp, 'cadastro-onde-vende.mjs'),
  ts.transpileModule(readFileSync(join(raiz, 'cadastro-onde-vende.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const ov = await import(pathToFileURL(join(tmp, 'cadastro-onde-vende.mjs')).href);
// O "Exportar catálogo" da 99 (INT-R2-06/10): a mensagem com os totais da pausa dos que ficaram de fora.
writeFileSync(
  join(tmp, 'exportacao-99.mjs'),
  ts.transpileModule(readFileSync(join(raiz, 'exportacao-99.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const ex99 = await import(pathToFileURL(join(tmp, 'exportacao-99.mjs')).href);
// INT-R1-54 (auditoria de Integrações R1): a leitura que falha não esconde o canal — o catálogo e as configurações.
writeFileSync(
  join(tmp, 'leitura-dos-apps.mjs'),
  ts.transpileModule(readFileSync(join(raiz, 'leitura-dos-apps.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const la = await import(pathToFileURL(join(tmp, 'leitura-dos-apps.mjs')).href);
// O fonte das telas (a regra só vale se a tela a usa — o código antigo engolia a falha com `.catch(() => ({ ligado: false }))`).
const fonteCatalogo = readFileSync(join(raiz, '..', 'app', 'catalogo', 'page.tsx'), 'utf8');
const fonteConfig = readFileSync(join(raiz, '..', 'components', 'delivery', 'config-panel.tsx'), 'utf8');
const comStatus = (status, msg) => Object.assign(new Error(msg), { status });
const leituras = {
  ok: await la.lerComFalha(Promise.resolve({ ligado: true })),
  okLigada: await la.lerComFalha(Promise.resolve({ ligada: true })),
  desligado: await la.lerComFalha(Promise.resolve({ ligado: false })),
  caiu: await la.lerComFalha(Promise.reject(comStatus(503, 'Serviço indisponível'))),
  semRede: await la.lerComFalha(Promise.reject(comStatus(0, 'Sem conexão com o servidor. Verifique a internet.'))),
  recusada: await la.lerComFalha(Promise.reject(comStatus(403, 'Sem permissão'))),
};
const prototipo = (() => {
  const html = readFileSync(join(raiz, '..', '..', '..', 'mockups', 'regem-conciliacao-ifood.html'), 'utf8');
  const ini = html.indexOf('  const FAIXAS_SIMPLES = [');
  const fim = html.indexOf('  // ── o estado da tela');
  if (ini < 0 || fim < 0) throw new Error('não achei a calculadora no protótipo');
  return new Function(`${html.slice(ini, fim)}; return { simples, calcular };`)();
})();

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  caso('a pausa do Regem é balcão E cardápio; um só fora é "parcial", não pausado', () => {
    assert.deepEqual(c.pausaNoRegem({ disponivelBalcao: false, disponivelCardapio: false }), { pausado: true, parcial: null });
    assert.deepEqual(c.pausaNoRegem({ disponivelBalcao: false, disponivelCardapio: true }), { pausado: false, parcial: 'fora do balcão' });
    assert.deepEqual(c.pausaNoRegem({ disponivelBalcao: true, disponivelCardapio: false }), { pausado: false, parcial: 'fora do cardápio digital' });
    // Ausente = disponível (o servidor antigo não manda os campos).
    assert.deepEqual(c.pausaNoRegem({}), { pausado: false, parcial: null });
  });

  caso('a pausa do iFood é o "ifood" na lista; lista nula ou estranha não quebra', () => {
    assert.equal(c.pausadoNoIfood({ canaisPausados: ['gogem', 'ifood'] }), true);
    assert.equal(c.pausadoNoIfood({ canaisPausados: ['99food'] }), false);
    assert.equal(c.pausadoNoIfood({ canaisPausados: null }), false);
    assert.equal(c.pausadoNoIfood({ canaisPausados: '{"ifood":true}' }), false);
    assert.deepEqual(c.canaisPausados({ canaisPausados: ['ifood', 3, null] }), ['ifood']);
  });

  caso('pausado em algum canal: o iFood só conta com ele ligado E o produto no iFood', () => {
    const p = { noIfood: true, canaisPausados: ['ifood'] };
    assert.equal(c.pausadoEmAlgumCanal(p, true), true);
    assert.equal(c.pausadoEmAlgumCanal(p, false), false);
    assert.equal(c.pausadoEmAlgumCanal({ ...p, noIfood: false }, true), false);
    assert.equal(c.pausadoEmAlgumCanal({ disponivelBalcao: false, disponivelCardapio: false }, false), true);
  });

  caso('esgotado: pausado pelo estoque, a não ser que venda no negativo', () => {
    assert.equal(c.esgotado({ pausadoEstoque: true }), true);
    assert.equal(c.esgotado({ pausadoEstoque: true, permiteNegativo: true }), false);
    assert.equal(c.esgotado({}), false);
  });

  caso('tirado de venda (mig 637): fora de tudo, também o que vende sem estoque, e os textos dizem que só volta com o PIN', () => {
    assert.equal(c.esgotado({ foraDeVenda: true }), true);
    assert.equal(c.esgotado({ foraDeVenda: true, pausadoEstoque: true, permiteNegativo: true }), true);
    assert.equal(c.esgotado({ foraDeVenda: false, pausadoEstoque: true, permiteNegativo: true }), false);
    assert.deepEqual(c.motivoDoEsgotado({ foraDeVenda: true }), { selo: 'Fora de venda', noCanal: 'fora de venda', ateQuando: 'até voltar com o PIN', tom: 'critico' });
    // Sem a marca, os textos são os de sempre.
    assert.deepEqual(c.motivoDoEsgotado({}), { selo: 'Esgotado pelo estoque', noCanal: 'pausado pelo estoque', ateQuando: 'até repor', tom: 'aviso' });
    // O "em todos" não oferece o totem nem a TV, como no esgotado: nada religa por ali.
    const tirado = { codigo: '2051', noIfood: false, na99: false, foraDeVenda: true, permiteNegativo: true };
    assert.deepEqual(c.destinosDoTodos(tirado, { ifood: false, n99: false, totem: true, tv: true }), { canais: ['regem'], faltam: [] });
  });

  caso('sem preço no iFood: só quem está no iFood e sem o preço de lá', () => {
    assert.equal(c.semPrecoNoIfood({ noIfood: true, precoIfood: null }), true);
    assert.equal(c.semPrecoNoIfood({ noIfood: true, precoIfood: '' }), true);
    assert.equal(c.semPrecoNoIfood({ noIfood: true, precoIfood: '45.00' }), false);
    assert.equal(c.semPrecoNoIfood({ noIfood: false, precoIfood: null }), false);
  });

  caso('preço digitado: vírgula, ponto, milhar, "R$"; sempre 2 casas com ponto', () => {
    assert.deepEqual(c.precoDigitado('39,90', false), { valor: '39.90' });
    assert.deepEqual(c.precoDigitado('39.9', false), { valor: '39.90' });
    assert.deepEqual(c.precoDigitado('1.234,50', false), { valor: '1234.50' });
    assert.deepEqual(c.precoDigitado('R$ 12', false), { valor: '12.00' });
    assert.deepEqual(c.precoDigitado(' 7,5 ', false), { valor: '7.50' });
  });

  caso('preço digitado: vazio só vale onde pode (o iFood); zero, letra e 3 casas são recusados com o motivo', () => {
    assert.deepEqual(c.precoDigitado('', true), { valor: null });
    assert.match(c.precoDigitado('', false).erro, /Digite o preço/);
    assert.match(c.precoDigitado('0', false).erro, /maior que zero/);
    assert.match(c.precoDigitado('0,00', true).erro, /deixe em branco/);
    assert.match(c.precoDigitado('abc', false).erro, /só números/);
    assert.match(c.precoDigitado('-3', false).erro, /só números/);
    assert.match(c.precoDigitado('1,234', false).erro, /2 casas/);
    assert.match(c.precoDigitado('1000000', false).erro, /alto demais/);
  });

  caso('o campo abre com o preço em vírgula; sem preço, vazio', () => {
    assert.equal(c.precoNoCampo('39.9'), '39,90');
    assert.equal(c.precoNoCampo(45), '45,00');
    assert.equal(c.precoNoCampo(null), '');
    assert.equal(c.precoNoCampo(''), '');
    assert.equal(c.precoNoCampo('x'), '');
  });

  caso('grupos na ordem do cardápio; categoria vazia some; "Sem categoria" no fim (inclusive a apagada)', () => {
    const cats = [
      { id: 'b', nome: 'Bebidas', ordem: 2 },
      { id: 'l', nome: 'Lanches', ordem: 1 },
      { id: 'v', nome: 'Vazia', ordem: 3 },
      { id: 's', nome: 'Sobremesas' },
    ];
    const prods = [
      { id: '1', nome: 'X-Tudo', categoriaId: 'l' },
      { id: '2', nome: 'Água', categoriaId: 'b' },
      { id: '3', nome: 'X-Bacon', categoriaId: 'l' },
      { id: '4', nome: 'Avulso', categoriaId: null },
      { id: '5', nome: 'Antigo', categoriaId: 'apagada' },
      { id: '6', nome: 'Pudim', categoriaId: 's' },
    ];
    const g = c.agruparPorCategoria(prods, cats);
    assert.deepEqual(
      g.map((x) => [x.nome, x.produtos.map((p) => p.nome)]),
      [
        ['Lanches', ['X-Bacon', 'X-Tudo']],
        ['Bebidas', ['Água']],
        ['Sobremesas', ['Pudim']],
        ['Sem categoria', ['Antigo', 'Avulso']],
      ],
    );
    assert.deepEqual(c.agruparPorCategoria([], cats), []);
  });

  caso('"Também aparece em" (mig 610): o produto em cada categoria dele, o mesmo objeto, e a marca "também aqui"', () => {
    const cats = [
      { id: 'b', nome: 'Bebidas', ordem: 1 },
      { id: 's', nome: 'Sobremesas', ordem: 2 },
    ];
    const shake = { id: '1', nome: 'Milk-shake', categoriaId: 'b', categoriasExtras: ['s', 's', 'b', 'apagada'] };
    const suco = { id: '2', nome: 'Suco', categoriaId: 'b' };
    const g = c.agruparPorCategoria([shake, suco], cats);
    assert.deepEqual(
      g.map((x) => [x.nome, x.produtos.map((p) => p.nome)]),
      [
        ['Bebidas', ['Milk-shake', 'Suco']],
        ['Sobremesas', ['Milk-shake']],
      ],
    );
    // O mesmo objeto nas duas (o preço e a pausa de uma linha são os da outra); a extra repetida, a principal e a apagada não
    // criam grupo nem linha a mais.
    assert.equal(g[0].produtos[0], g[1].produtos[0]);
    assert.equal(c.principalSeTambemAqui(shake, 's', cats), 'Bebidas');
    assert.equal(c.principalSeTambemAqui(shake, 'b', cats), null);
    assert.equal(c.principalSeTambemAqui(suco, 's', cats), null);
    // Antes (o código antigo): o Milk-shake só em Bebidas — "Sobremesas" nem aparecia.
  });

  caso('mig 610: a extra que vira a principal no editar diz que sai do "Também aparece em"', () => {
    const p = { id: 'p1', nome: 'Milk-shake', codigo: 'MS', categoriaId: 'b', categoriaNome: 'Bebidas', categoriasExtras: ['s'], precoVenda: '18.00' };
    const ctx = { comIfood: false, podeMudarPreco: true, outros: [p], categorias: [{ id: 'b', nome: 'Bebidas' }, { id: 's', nome: 'Sobremesas' }] };
    const r = c.analisarEdicao(p, { ...c.edicaoInicial(p), categoriaId: 's' }, ctx);
    assert.deepEqual(r.patch, { categoriaId: 's' });
    assert.ok(r.regem.some((t) => /Sobremesas sai de "Também aparece em"/.test(t)), r.regem.join(' | '));
  });

  // ── a gaveta de editar ──
  const P = {
    id: 'p1', nome: 'X-Bacon', descricao: 'Pão e bacon', codigo: '2051', categoriaId: 'l', categoriaNome: 'Lanches',
    imagemRef: 'https://x/a.jpg', precoVenda: '39.90', precoIfood: '45.00', noIfood: true,
    disponivelBalcao: true, disponivelCardapio: true, canaisPausados: ['gogem'],
  };
  const CTX = {
    comIfood: true, podeMudarPreco: true,
    outros: [P, { id: 'p2', nome: 'X-Tudo', codigo: '2052' }],
    categorias: [{ id: 'l', nome: 'Lanches' }, { id: 'b', nome: 'Bebidas' }],
  };
  const plano = (mudar, ctx = CTX, p = P) => c.analisarEdicao(p, { ...c.edicaoInicial(p), ...mudar }, ctx);

  caso('abrir e salvar sem mexer: nada muda, nada grava', () => {
    const r = plano({});
    assert.equal(r.mudou, false);
    assert.deepEqual([r.erros, r.patch, r.precos, r.pausas], [[], {}, [], []]);
  });

  caso('cadastro e preços: o PATCH só com o que mudou; os preços pelo canal; "Ao salvar" em palavras', () => {
    const r = plano({ nome: ' X-Bacon duplo ', categoriaId: 'b', precoRegem: '42,9', precoIfood: '49,90' });
    assert.deepEqual(r.patch, { nome: 'X-Bacon duplo', categoriaId: 'b' });
    assert.deepEqual(r.precos, [{ canal: 'regem', valor: '42.90' }, { canal: 'ifood', valor: '49.90' }]);
    assert.equal(r.regem.length, 3);
    assert.match(r.regem[2], /preço no balcão R\$\s39,90 → R\$\s42,90 \(o cardápio digital, igual ao balcão, vai junto\)/);
    assert.deepEqual(r.ifoodVai.length, 2);
    assert.match(r.ifoodVai[0], /^preço R\$\s45,00 → R\$\s49,90$/);
    // R3 F1b (Orzuni 1.2.0): o nome vai ao iFood; nada fica para o Gestor
    assert.equal(r.ifoodVai[1], 'nome');
    assert.deepEqual(r.ifoodAtencao, []);
  });

  caso('nome e descrição ao iFood: só o que mudou; acima do limite do iFood avisa; entrar no iFood não sobrescreve', () => {
    assert.deepEqual(plano({ descricao: 'Nova' }).ifoodVai, ['descrição']);
    assert.deepEqual(plano({ descricao: 'Nova', nome: 'Outro' }).ifoodVai, ['nome e descrição']);
    const longo = plano({ nome: 'X'.repeat(101) });
    assert.match(longo.ifoodAtencao[0], /até 100 caracteres: o nome não vai/);
    const entra = plano({ noIfood: true, nome: 'Novo' }, CTX, { ...P, noIfood: false });
    assert.deepEqual(entra.ifoodVai, ['entra no cardápio do iFood: vão o preço e a situação']);
    assert.deepEqual(entra.ifoodAtencao, ['ao entrar no iFood, o nome e a descrição de lá ficam como estão']);
    assert.deepEqual(plano({ imagemRef: 'https://x/b.jpg' }).ifoodAtencao, ['a foto no iFood muda no Gestor de Pedidos']);
  });

  caso('erros ANTES de gravar: código de outro produto, nome e categoria vazios, preço inválido', () => {
    const r = plano({ codigo: '2052', nome: '  ', categoriaId: '', precoRegem: '0', precoIfood: 'abc' });
    assert.equal(r.erros.length, 5);
    assert.match(r.erros[0], /nome/);
    assert.match(r.erros[1], /2052 já é do produto "X-Tudo"/);
    assert.match(r.erros[3], /^Preço no balcão:/);
    assert.match(r.erros[4], /^Preço no iFood:/);
    assert.equal('codigo' in r.patch, false);
  });

  // ── os dois preços do Regem (mig 609, P-7 e P-11 do `regem-preco-balcao-cardapio.html`) ──
  caso('o preço no cardápio digital: em branco = igual ao balcão; pôr, mudar e limpar vão pelo canal "cardapio"', () => {
    assert.equal(c.edicaoInicial(P).precoCardapio, '');
    assert.equal(c.edicaoInicial({ ...P, precoCardapio: '44.90' }).precoCardapio, '44,90');
    const poe = plano({ precoCardapio: '44,9' });
    assert.deepEqual(poe.precos, [{ canal: 'cardapio', valor: '44.90' }]);
    assert.deepEqual(poe.regem, ['preço no cardápio digital igual ao balcão → R$\u00a044,90']);
    const PC = { ...P, precoCardapio: '44.90' };
    const limpa = plano({ precoCardapio: '' }, CTX, PC);
    assert.deepEqual(limpa.precos, [{ canal: 'cardapio', valor: null }]);
    assert.deepEqual(limpa.regem, ['preço no cardápio digital R$\u00a044,90 → igual ao balcão']);
    // o balcão muda e o cardápio tem preço próprio: o "vai junto" não aparece
    assert.deepEqual(plano({ precoRegem: '41' }, CTX, PC).regem, ['preço no balcão R$\u00a039,90 → R$\u00a041,00']);
    // sem mexer: nada
    assert.equal(plano({}, CTX, PC).mudou, false);
  });

  caso('o preço no cardápio digital: zero recusado com a frase da P-11; o inválido também, ANTES de gravar', () => {
    const zero = plano({ precoCardapio: '0,00' });
    assert.deepEqual(zero.erros, ['Preço no cardápio digital: Sairia de graça para o cliente: informe o preço ou deixe em branco — vale o do balcão.']);
    assert.deepEqual(zero.precos, []);
    assert.match(plano({ precoCardapio: 'abc' }).erros[0], /^Preço no cardápio digital: Use só números/);
    assert.match(plano({ precoCardapio: '1,999' }).erros[0], /^Preço no cardápio digital: Use no máximo 2 casas/);
    assert.deepEqual(c.precoDoCardapioDigitado(''), { valor: null });
    assert.deepEqual(c.precoDoCardapioDigitado('R$ 12,5'), { valor: '12.50' });
  });

  caso('a ordem das duas gravações: o cardápio com preço vai antes do balcão; o cardápio esvaziado, depois', () => {
    const PC = { ...P, precoCardapio: '44.90' };
    assert.deepEqual(plano({ precoRegem: '30', precoCardapio: '35' }).precos.map((x) => x.canal), ['cardapio', 'regem']);
    assert.deepEqual(plano({ precoRegem: '50', precoCardapio: '' }, CTX, PC).precos.map((x) => x.canal), ['regem', 'cardapio']);
    // o balcão e o cardápio com preço: a frase do balcão não diz "vai junto"
    assert.equal(plano({ precoRegem: '30', precoCardapio: '35' }).regem.some((f) => f.includes('vai junto')), false);
    // sem "Ver valores em R$": nenhum dos dois entra
    assert.deepEqual(plano({ precoRegem: '30', precoCardapio: '35' }, { ...CTX, podeMudarPreco: false }).precos, []);
  });

  caso('código novo: vai ao Regem e troca no iFood (antes do resto)', () => {
    const r = plano({ codigo: '3000', precoIfood: '60' });
    assert.deepEqual(r.patch, { codigo: '3000' });
    assert.equal(r.ifoodVai[0], 'troca o código 2051 → 3000');
    assert.match(r.ifoodVai[1], /^preço/);
    assert.deepEqual(r.ifoodAtencao, []);
    // apagar o código: null; sem código, nada vai ao iFood
    const s = plano({ codigo: '' });
    assert.deepEqual(s.patch, { codigo: null });
    assert.match(s.ifoodAtencao[0], /sem código PDV/);
  });

  caso('pausas: Regem e iFood pelo canal; esgotado avisa que segue pausado no iFood', () => {
    const r = plano({ pausaRegem: true, pausaIfood: true });
    assert.deepEqual(r.pausas, [{ canal: 'regem', pausado: true }, { canal: 'ifood', pausado: true }]);
    assert.deepEqual(r.ifoodVai, ['pausa']);
    const esg = { ...P, canaisPausados: ['ifood'], pausadoEstoque: true };
    const s = plano({ pausaIfood: false }, CTX, esg);
    assert.deepEqual(s.ifoodVai, ['reativa']);
    assert.match(s.ifoodAtencao[0], /esgotado pelo estoque/);
  });

  caso('"Está no iFood": sair pausa lá e não manda a pausa à parte; preço em branco é aviso, não envio', () => {
    const r = plano({ noIfood: false, pausaIfood: true });
    assert.deepEqual(r.patch, { noIfood: false });
    assert.deepEqual(r.pausas, []);
    assert.deepEqual(r.ifoodVai, ['sai do cardápio do iFood: o item lá fica pausado']);
    const s = plano({ precoIfood: '' });
    assert.deepEqual(s.precos, [{ canal: 'ifood', valor: null }]);
    assert.deepEqual(s.ifoodVai, []);
    assert.match(s.ifoodAtencao[0], /preço em branco/);
  });

  caso('sem o iFood ligado ou sem "Ver valores em R$": nem a coluna nem o preço entram', () => {
    const r = plano({ noIfood: false, precoIfood: '1', pausaIfood: true }, { ...CTX, comIfood: false });
    assert.equal(r.mudou, false);
    const s = plano({ precoRegem: '1,00', nome: 'Outro' }, { ...CTX, podeMudarPreco: false });
    assert.deepEqual(s.precos, []);
    assert.deepEqual(s.patch, { nome: 'Outro' });
  });

  // ── a 99 (R3 F2; migs 401/402) ──
  const P99 = { ...P, preco99: '44.90', na99: true };
  const CTX99 = { ...CTX, com99: true };

  caso('a 99: pausa = "99food" na lista; sem preço só quem está na 99; "pausado em algum canal" só com ela ligada', () => {
    assert.equal(c.pausadoNa99({ canaisPausados: ['99food'] }), true);
    assert.equal(c.pausadoNa99({ canaisPausados: ['ifood'] }), false);
    assert.equal(c.semPrecoNa99({ na99: true, preco99: null }), true);
    assert.equal(c.semPrecoNa99({ na99: false, preco99: null }), false);
    const p = { na99: true, canaisPausados: ['99food'] };
    assert.equal(c.pausadoEmAlgumCanal(p, false, true), true);
    assert.equal(c.pausadoEmAlgumCanal(p, false, false), false);
    assert.equal(c.pausadoEmAlgumCanal(p, false), false); // chamada antiga (sem a 99) segue igual
  });

  caso('a 99 na gaveta: preço, pausa e nome vão na hora; o iFood não muda por causa dela', () => {
    const r = plano({ preco99: '49,9', pausa99: true, nome: 'X-Bacon duplo' }, CTX99, P99);
    assert.deepEqual(r.precos, [{ canal: '99food', valor: '49.90' }]);
    assert.deepEqual(r.pausas, [{ canal: '99food', pausado: true }]);
    assert.equal(r.n99Vai.length, 3);
    assert.match(r.n99Vai[0], /^preço R\$\s44,90 → R\$\s49,90$/);
    assert.deepEqual(r.n99Vai.slice(1), ['pausa', 'nome']);
    assert.deepEqual(r.n99Atencao, []);
    assert.deepEqual(r.ifoodVai, ['nome']);
    // Sem a 99 ligada: nada da 99 entra (a mesma edição, sem a 99).
    const s = plano({ preco99: '49,9', pausa99: true, na99: false }, CTX, P99);
    assert.deepEqual([s.precos, s.pausas, s.n99Vai, 'na99' in s.patch], [[], [], [], false]);
  });

  caso('a 99 não troca o código: com o código novo, liga a outro item de lá (o nome de lá fica); limites 180/1500', () => {
    const r = plano({ codigo: '3000', nome: 'Outro' }, CTX99, P99);
    assert.match(r.n99Atencao[0], /a 99 não troca o código de um item: com o código 3000/);
    assert.match(r.n99Atencao[1], /nome e a descrição de lá ficam como estão/);
    assert.equal(r.n99Vai.includes('nome'), false);
    assert.match(plano({ nome: 'X'.repeat(181) }, CTX99, P99).n99Atencao[0], /até 180 caracteres: o nome não vai/);
    assert.deepEqual(plano({ nome: 'X'.repeat(150) }, CTX99, P99).n99Atencao, []); // 150 passa na 99 (no iFood não)
    assert.match(plano({ descricao: 'D'.repeat(1501) }, CTX99, P99).n99Atencao[0], /até 1500 caracteres/);
  });

  caso('"Está na 99": entrar manda preço e situação; sair pausa lá; preço em branco é aviso; sem código nada vai', () => {
    const entra = plano({ na99: true }, CTX99, { ...P99, na99: false });
    assert.deepEqual(entra.patch, { na99: true });
    assert.deepEqual(entra.n99Vai, ['entra no cardápio da 99: vão o preço e a situação']);
    const sai = plano({ na99: false, pausa99: true }, CTX99, P99);
    assert.deepEqual([sai.patch, sai.pausas, sai.n99Vai], [{ na99: false }, [], ['sai do cardápio da 99: o item lá fica pausado']]);
    const branco = plano({ preco99: '' }, CTX99, P99);
    assert.deepEqual(branco.precos, [{ canal: '99food', valor: null }]);
    assert.match(branco.n99Atencao[0], /preço em branco/);
    const semCod = plano({ preco99: '50' }, CTX99, { ...P99, codigo: '' });
    assert.deepEqual(semCod.n99Vai, []);
    assert.match(semCod.regem[0], /preço na 99 .* \(guardado\)/);
    assert.match(semCod.n99Atencao.join(' | '), /sem código PDV: nada vai à 99/);
    // Preço inválido: erro antes de gravar; esgotado avisa que segue pausado.
    assert.match(plano({ preco99: 'abc' }, CTX99, P99).erros[0], /^Preço na 99:/);
    const esg = plano({ pausa99: false }, CTX99, { ...P99, canaisPausados: ['99food'], pausadoEstoque: true });
    assert.deepEqual(esg.n99Vai, ['reativa']);
    assert.match(esg.n99Atencao[0], /segue pausado na 99/);
  });

  // ── os complementos (R3 F3a) ──
  const OPC = { opcaoId: 'o1', nome: 'Bacon extra', codigoPdv: 'A01', preco: '5', esgotado: false, canaisPausados: [], precoIfood: '5.00' };
  const GRS = [{ id: 'g1', nome: 'Adicionais', preco: '5' }, { id: 'g2', nome: 'Adicionais da batata', preco: '4.5' }];
  const planoOpc = (mudar, ctx = { comIfood: true, podeMudarPreco: true }, o = OPC) =>
    c.analisarEdicaoDaOpcao(o, GRS, { ...c.edicaoInicialDaOpcao(o, GRS), ...mudar }, ctx);

  caso('complemento: pausa por canal e "Em falta" (todos os canais); informativo = sem código', () => {
    assert.equal(c.opcaoPausadaNo({ ...OPC, canaisPausados: ['regem'] }, 'regem'), true);
    assert.equal(c.opcaoPausadaNo({ ...OPC, canaisPausados: ['regem'] }, 'ifood'), false);
    assert.equal(c.opcaoPausadaNo({ ...OPC, esgotado: true }, 'ifood'), true);
    assert.equal(c.opcaoPausadaEmAlgumCanal({ ...OPC, canaisPausados: ['ifood'] }, false), false); // sem o iFood, só o Regem conta
    assert.equal(c.opcaoPausadaEmAlgumCanal({ ...OPC, canaisPausados: ['ifood'] }, true), true);
    assert.equal(c.informativa({ codigoPdv: ' ' }), true);
    assert.equal(c.opcaoSemPrecoNoIfood({ ...OPC, precoIfood: null }), true);
    assert.equal(c.opcaoSemPrecoNoIfood({ codigoPdv: '', precoIfood: null }), false);
    const grupos = [
      { id: 'g1', nome: 'Adicionais', produtos: [], opcoes: [OPC, { ...OPC, opcaoId: 'o2' }] },
      { id: 'g2', nome: 'Batata', produtos: [], opcoes: [{ ...OPC, preco: '4.5' }] },
    ];
    assert.deepEqual(c.gruposDaOpcao(grupos, 'o1').map((g) => [g.id, g.preco]), [['g1', '5'], ['g2', '4.5']]);
  });

  caso('preço do complemento digitado: zero vale (grátis); vazio só nos apps', () => {
    assert.deepEqual(c.precoDoComplementoDigitado('0', false), { valor: '0.00' });
    assert.deepEqual(c.precoDoComplementoDigitado('4,5', false), { valor: '4.50' });
    assert.match(c.precoDoComplementoDigitado('', false).erro, /0 para grátis/);
    assert.deepEqual(c.precoDoComplementoDigitado('', true), { valor: null });
    assert.match(c.precoDoComplementoDigitado('4,555', false).erro, /2 casas/);
  });

  caso('a gaveta do complemento: o preço de cada grupo, o do iFood e as pausas; "Ao salvar" em palavras', () => {
    assert.equal(planoOpc({}).mudou, false);
    assert.deepEqual(c.edicaoInicialDaOpcao(OPC, GRS).precos, { g1: '5,00', g2: '4,50' });
    const r = planoOpc({ precos: { g1: '6', g2: '4,50' }, precoIfood: '5,5', pausaRegem: true, pausaIfood: true });
    assert.deepEqual(r.precosGrupo, [{ grupoId: 'g1', valor: '6.00' }]);
    assert.deepEqual(r.precosApp, [{ canal: 'ifood', valor: '5.50' }]);
    assert.deepEqual(r.pausas, [{ canal: 'regem', pausado: true }, { canal: 'ifood', pausado: true }]);
    assert.match(r.regem[0], /^preço em "Adicionais" R\$\s5,00 → R\$\s6,00$/);
    assert.match(r.regem[1], /pausado no balcão e no cardápio digital/);
    assert.match(r.ifoodVai[0], /em todos os grupos com o código A01/);
    assert.equal(r.ifoodVai[1], 'pausa');
    // Erros antes de gravar; sem "Ver valores em R$" nenhum preço entra; sem o iFood, nada do iFood.
    assert.match(planoOpc({ precos: { g1: '', g2: '4,5' } }).erros[0], /^Preço em "Adicionais":/);
    assert.deepEqual(planoOpc({ precos: { g1: '9', g2: '9' } }, { comIfood: true, podeMudarPreco: false }).precosGrupo, []);
    const semIfood = planoOpc({ precoIfood: '1', pausaIfood: true }, { comIfood: false, podeMudarPreco: true });
    assert.deepEqual([semIfood.precosApp, semIfood.pausas, semIfood.mudou], [[], [], false]);
    // "Em falta": reativar a pausa do Regem avisa que segue fora; o do iFood, que segue pausado lá.
    const emFalta = planoOpc({ pausaRegem: false, pausaIfood: false }, undefined, { ...OPC, esgotado: true, canaisPausados: ['regem', 'ifood'] });
    assert.match(emFalta.regem.join(' | '), /segue fora: está "Em falta"/);
    assert.match(emFalta.ifoodAtencao[0], /segue pausado no iFood/);
    // Sem preço antes: só o novo (nada de "sem preço → …").
    assert.match(planoOpc({ precoIfood: '5' }, undefined, { ...OPC, precoIfood: null }).ifoodVai[0], /^preço R\$\s5,00, em todos os grupos/);
    // Preço em branco no iFood = aviso, não envio.
    const branco = planoOpc({ precoIfood: '' });
    assert.deepEqual([branco.precosApp, branco.ifoodVai], [[{ canal: 'ifood', valor: null }], []]);
    assert.match(branco.ifoodAtencao[0], /preço em branco/);
  });

  caso('a 99 nos complementos (F3b): preço por código a cada grupo da 99, pausa, "Em falta"; sem a 99 nada entra', () => {
    const o99 = { ...OPC, preco99: '4.00' };
    const ctx = { comIfood: true, com99: true, podeMudarPreco: true };
    const r = planoOpc({ preco99: '4,5', pausa99: true }, ctx, o99);
    assert.deepEqual(r.precosApp, [{ canal: '99food', valor: '4.50' }]);
    assert.deepEqual(r.pausas, [{ canal: '99food', pausado: true }]);
    assert.match(r.n99Vai[0], /^preço R\$\s4,00 → R\$\s4,50, em cada grupo da 99 com o código A01$/);
    assert.equal(r.n99Vai[1], 'pausa');
    assert.deepEqual(r.ifoodVai, []);
    // Zero vale (grátis); em branco = aviso; "Em falta" segue pausado lá.
    assert.deepEqual(planoOpc({ preco99: '0' }, ctx, o99).precosApp, [{ canal: '99food', valor: '0.00' }]);
    assert.match(planoOpc({ preco99: '' }, ctx, o99).n99Atencao[0], /preço em branco/);
    const falta = planoOpc({ pausa99: false }, ctx, { ...o99, esgotado: true, canaisPausados: ['99food'] });
    assert.match(falta.n99Atencao[0], /segue pausado na 99/);
    // Sem a 99 ligada: nada da 99 (a mesma edição).
    const sem = planoOpc({ preco99: '4,5', pausa99: true }, { comIfood: true, podeMudarPreco: true }, o99);
    assert.deepEqual([sem.precosApp, sem.pausas, sem.n99Vai], [[], [], []]);
    assert.equal(c.opcaoSemPrecoNa99({ ...OPC, preco99: null }), true);
    assert.equal(c.opcaoPausadaEmAlgumCanal({ ...OPC, canaisPausados: ['99food'] }, true, true), true);
    assert.equal(c.opcaoPausadaEmAlgumCanal({ ...OPC, canaisPausados: ['99food'] }, true, false), false);
  });

  // ── Conferir com os apps (R3 F4a) ────────────────────────────────────────────────────────────────────────────
  const L = (o) => ({
    chave: 'pdv:1', tipo: 'item', nome: 'X-Salada', pdv: '2052', grupos: ['Burgers'], precos: [29.9], promoDe: null, pausado: false,
    regem: { id: 'p1', nome: 'X-Salada', preco: 32.9, ativo: true }, ligaPeloId: false, situacao: 'igual', motivo: null, outros: [], ...o,
  });
  caso('conferência: o selo e a frase de cada situação, nas palavras do protótipo (iFood e 99)', () => {
    assert.match(cf.seloDa(L({ situacao: 'preco', motivo: 'precoDiferente' }), 'ifood').frase, /^iFood R\$\s29,90 · Regem R\$\s32,90$/);
    assert.equal(cf.seloDa(L({ situacao: 'preco', motivo: 'semPrecoNoRegem' }), '99food').frase, 'No Regem o preço da 99 está em branco.');
    assert.match(cf.seloDa(L({ situacao: 'preco', motivo: 'precosDiferentesNosGrupos', precos: [6, 6.5] }), '99food').frase, /^99: R\$\s6,00 a R\$\s6,50, conforme o grupo/);
    assert.equal(cf.seloDa(L({ situacao: 'soApp', regem: null }), 'ifood').frase, 'Item sem produto no Regem com este código: a venda pelo iFood não baixa o estoque.');
    assert.equal(cf.seloDa(L({ situacao: 'soApp', tipo: 'opcao', regem: null }), '99food').rotulo, 'Só na 99');
    assert.equal(cf.seloDa(L({ situacao: 'soRegem', pdv: '2080', nome: 'Hot dog' }), 'ifood').frase, '"Hot dog" está marcado "Está no iFood", mas o iFood não tem item com o código 2080.');
    assert.match(cf.seloDa(L({ situacao: 'soRegem', motivo: 'semCodigoNoRegem', nome: 'Hot dog' }), 'ifood').frase, /não tem código PDV no Regem: não liga ao iFood/);
    assert.equal(
      cf.seloDa(L({ situacao: 'naoLiga', motivo: 'repetidoNoApp', nome: 'Smash', pdv: '2060', outros: ['Smash Cheddar', 'Smash Bacon'] }), 'ifood').frase,
      'O código 2060 está em 3 itens do iFood: "Smash", "Smash Cheddar" e "Smash Bacon".',
    );
    assert.equal(cf.seloDa(L({ situacao: 'naoLiga', motivo: 'repetidoNoRegem', outros: ['Wrap', 'Wrap (cópia)'], pdv: '2070' }), 'ifood').rotulo, 'Código repetido no Regem');
    assert.match(cf.seloDa(L({ situacao: 'naoLiga', motivo: 'semCodigo', tipo: 'opcao', pdv: null }), 'ifood').frase, /o código que o Orzuni gera/);
    assert.equal(cf.seloDa(L({ situacao: 'ignorada', motivo: 'precoDiferente' }), 'ifood').tom, 'neutro');
    // INT-R1-17: exportado sem código não é "igual" — não liga (o preço e a pausa andam pelo código).
    assert.match(cf.seloDa(L({ ligaPeloId: true, situacao: 'naoLiga', motivo: 'publicadoPeloId' }), '99food').frase, /com o id do produto.*não chegam lá/);
    assert.equal(cf.seloDa(L({ ligaPeloId: true, situacao: 'naoLiga', motivo: 'publicadoPeloId' }), '99food').tom, 'critico');
    // INT-R1-24: o app sem preço.
    assert.match(cf.seloDa(L({ situacao: 'preco', motivo: 'semPrecoNoApp', precos: [] }), 'ifood').frase, /^iFood não informou o preço deste item · Regem R\$\s32,90$/);
    assert.equal(cf.entraNoUsarEmMassa(L({ situacao: 'preco', motivo: 'semPrecoNoApp', precos: [] })), false);
  });
  caso('conferência: "Sem a marca" — a frase, quem entra no "Marcar" e o que a marcação faz (protótipo regem-conferir-marcar-pelo-codigo)', () => {
    const sem = (o) => L({ situacao: 'semMarca', regem: { id: 'p1', nome: 'X-Salada', preco: null, ativo: true }, ...o });
    assert.equal(
      cf.seloDa(sem({}), 'ifood').frase,
      'Está no iFood com o código 2052, mas no Regem não está marcado "Está no iFood": o preço e a pausa que você muda no Regem não vão ao iFood.',
    );
    assert.equal(cf.seloDa(sem({ motivo: 'inativoNoRegem' }), '99food').frase, 'Está na 99 com o código 2052, mas o produto está inativo no Regem: ative o produto antes de marcar "Está na 99".');
    assert.equal(cf.seloDa(sem({}), 'ifood').rotulo, 'Sem a marca');
    // Entra: item "sem a marca" com produto ativo e código; o inativo, a opção e as outras situações não.
    assert.equal(cf.entraNoMarcar(sem({})), true);
    assert.equal(cf.entraNoMarcar(sem({ motivo: 'inativoNoRegem' })), false);
    assert.equal(cf.entraNoMarcar(sem({ tipo: 'opcao' })), false);
    assert.equal(cf.entraNoMarcar(sem({ pdv: null })), false);
    assert.equal(cf.entraNoMarcar(L({ situacao: 'preco', motivo: 'precoDiferente' })), false);
    assert.equal(cf.pendente(sem({})), true);
    // O preço: em branco + um preço no app = vem; preenchido = fica (ou igual); vários preços no app = fica em branco.
    assert.deepEqual(cf.efeitoDeMarcar(sem({ pausado: true })), { preco: 'vem', pausado: true, esgotadoNoAr: false });
    assert.equal(cf.efeitoDeMarcar(sem({ precos: [22, 24] })).preco, 'branco');
    assert.equal(cf.efeitoDeMarcar(sem({ regem: { id: 'p1', nome: 'X', preco: 32.9, ativo: true } })).preco, 'fica');
    assert.equal(cf.efeitoDeMarcar(sem({ regem: { id: 'p1', nome: 'X', preco: 29.9, ativo: true } })).preco, 'igual');
    // Esgotado no Regem e no ar no app: o diálogo avisa; pausado lá, não.
    assert.equal(cf.efeitoDeMarcar(sem({ regem: { id: 'p1', nome: 'X', preco: null, ativo: true, esgotado: true } })).esgotadoNoAr, true);
    assert.equal(cf.efeitoDeMarcar(sem({ pausado: true, regem: { id: 'p1', nome: 'X', preco: null, ativo: true, esgotado: true } })).esgotadoNoAr, false);
  });
  caso('conferência: "Usar os preços do app" só leva preço diferente, preenchido no Regem e um preço só no app; a busca e as fichas', () => {
    assert.equal(cf.entraNoUsarEmMassa(L({ situacao: 'preco', motivo: 'precoDiferente' })), true);
    assert.equal(cf.entraNoUsarEmMassa(L({ situacao: 'preco', motivo: 'semPrecoNoRegem', regem: { id: 'p1', nome: 'X', preco: null, ativo: true } })), false);
    assert.equal(cf.entraNoUsarEmMassa(L({ situacao: 'preco', motivo: 'precosDiferentesNosGrupos', precos: [6, 6.5] })), false);
    assert.equal(cf.entraNoUsarEmMassa(L({ situacao: 'ignorada', motivo: 'precoDiferente' })), false);
    assert.equal(cf.bateNaBusca(L({ nome: 'Pão de Açúcar' }), 'acucar'), true);
    assert.equal(cf.bateNaBusca(L({}), '2052'), true);
    assert.equal(cf.bateNaBusca(L({ regem: { id: 'p', nome: 'Lanche da casa', preco: 1, ativo: true } }), 'casa'), true);
    assert.equal(cf.bateNaBusca(L({}), 'pizza'), false);
    assert.deepEqual(cf.situacoesDa('ifood', 'item').map((s) => s.rotulo), ['Só no iFood', 'Sem a marca', 'Só no Regem', 'Preço diferente', 'Não dá para ligar', 'Iguais', 'Ignoradas']);
    assert.equal(cf.situacoesDa('99food', 'opcao').some((s) => s.k === 'soRegem' || s.k === 'semMarca'), false);
    assert.equal(cf.pendente(L({ situacao: 'ignorada' })), false);
    assert.equal(cf.pendente(L({ situacao: 'soApp' })), true);
    assert.equal(cf.listaE(['A']), '"A"');
    const agora = new Date('2026-11-11T18:00:00Z');
    assert.equal(cf.quandoLido('2026-11-11T17:30:00Z', agora), 'hoje às 14:30');
    assert.equal(cf.quandoLido('2026-11-10T12:05:00Z', agora), 'em 10/11 às 09:05');
    assert.equal(cf.quandoLido(null, agora), 'ainda não lido');
  });

  // ── F4b: criar no Regem, ligar, corrigir o código ─────────────────────────────────────────────────────────
  const APPL = L({ chave: 'pdv:3000', nome: 'Combo do app', pdv: '3000', precos: [59.9], regem: null, situacao: 'soApp', pausado: false });
  caso('F4b: ligar diz antes o que muda — o código de → para, quem usava o antigo, o outro app, o preço e a pausa de lá', () => {
    const comCodigo = cf.efeitoDeLigar({ id: 'p', nome: 'X-Bacon', codigo: '2051', na99: true }, APPL, 'ifood');
    assert.equal(comCodigo.tom, 'critico');
    assert.deepEqual(comCodigo.frases.slice(0, 3), [
      'O código de "X-Bacon" passa de 2051 para 3000.',
      'Os pedidos que chegarem com o código 2051 (dos apps, do totem ou de outro canal) não ligam mais a este produto.',
      'Na 99, ele passa a ligar ao item de código 3000 de lá.',
    ]);
    assert.match(comCodigo.frases[3], /^O preço do iFood no Regem fica o de lá \(R\$\s59,90\): nada muda no iFood\.$/);
    const sem = cf.efeitoDeLigar({ id: 'p', nome: 'Combo da casa', codigo: '' }, { ...APPL, pausado: true }, '99food');
    assert.equal(sem.tom, 'info');
    assert.equal(sem.frases[0], '"Combo da casa" ganha o código 3000 e passa a ser marcado "Está na 99": a venda pela 99 baixa o estoque dele.');
    assert.match(sem.frases[1], /e ele fica pausado, como lá: nada muda na 99\.$/);
  });
  caso('INT-R1-86: a gaveta manda a prévia que mostrou (a mesma função do texto); INT-R1-77: o "Usar o preço" manda o produto confirmado', () => {
    // A prévia do "Ligar" é a mesma do servidor (conferencia.regras.ts › previaDoLigar): o código, o preço único e a pausa.
    assert.deepEqual(cf.previaDoLigar(APPL), { pdv: '3000', preco: 59.9, pausado: false });
    assert.deepEqual(cf.previaDoLigar({ ...APPL, precos: [10, 12], pausado: true }), { pdv: '3000', preco: null, pausado: true });
    // O texto da gaveta sai da mesma prévia que o pedido leva: R$ 22 e pausado na leitura = o texto diz R$ 22 e pausado.
    const nova = cf.efeitoDeLigar({ id: 'p', nome: 'Batata', codigo: '' }, { ...APPL, pdv: '909', precos: [22], pausado: true }, 'ifood');
    assert.match(nova.frases.join(' '), /R\$\s22,00/);
    assert.match(nova.frases.join(' '), /fica pausado/);
    // "Usar o preço do app": a linha aprovada leva o produto do Regem que a tela mostrou (o servidor recusa se o código mudou de dono).
    assert.deepEqual(cf.precoAprovado(L({ chave: 'pdv:101', precos: [25], regem: { id: 'pA', nome: 'Hambúrguer A', preco: 19, ativo: true } })), {
      chave: 'pdv:101',
      preco: 25,
      regemId: 'pA',
    });
    const fonteTela = readFileSync(join(raiz, '..', 'components', 'catalogo', 'conferir-apps.tsx'), 'utf8');
    assert.match(fonteTela, /previa: previaDoLigar\(alvo\)/, 'o "Ligar" manda a prévia da linha que a gaveta mostrou');
    assert.match(fonteTela, /code === 'PREVIA_MUDOU'/, 'a prévia que mudou relê e mostra a nova');
  });
  caso('F4b: "Corrigir o código" só aceita o código de um item "só no app"; diz qual é e por que não', () => {
    const itens = [
      APPL,
      L({ chave: 'pdv:2051', nome: 'X-Bacon', pdv: '2051', situacao: 'igual' }),
      L({ chave: 'pdv:2060|a', nome: 'Smash', pdv: '2060', situacao: 'naoLiga', motivo: 'repetidoNoApp' }),
      L({ chave: 'pdv:7', nome: 'Ignorado', pdv: '7', situacao: 'ignorada', regem: null }),
      L({ chave: 'regem:p9', nome: 'Hot dog', pdv: '2080', situacao: 'soRegem' }),
    ];
    assert.match(cf.itemDoCodigo(itens, ' 3000 ', 'ifood').frase, /^É "Combo do app" no iFood \(R\$\s59,90\)\.$/);
    assert.equal(cf.itemDoCodigo(itens, '3000', 'ifood').linha.chave, 'pdv:3000');
    assert.equal(cf.itemDoCodigo(itens, '2051', 'ifood').linha, null);
    assert.match(cf.itemDoCodigo(itens, '2051', 'ifood').frase, /já liga a "X-Salada" do Regem/);
    assert.match(cf.itemDoCodigo(itens, '2060', 'ifood').frase, /código está repetido lá/);
    assert.match(cf.itemDoCodigo(itens, '7', 'ifood').frase, /desfaça o "Ignorar" antes/);
    assert.equal(cf.itemDoCodigo(itens, '2080', 'ifood').frase, 'Nenhum item do iFood tem esse código.');
    assert.equal(cf.itemDoCodigo(itens, '', '99food').frase, 'Digite o código: a tela diz qual item da 99 ele é.');
  });
  caso('F4b: "Criar no Regem" — o pedido com o código e o preço do app, o "Onde vende", a pausa e a baixa; e o que falta', () => {
    // A categoria do Regem com o nome da do app (sem acento nem caixa) já vem escolhida; sem ela, o servidor recusa.
    const cats = [{ id: 'c1', nome: 'Burgers' }, { id: 'c2', nome: 'Combos da Casa' }];
    assert.equal(cf.formDeCriar({ ...APPL, grupos: ['COMBOS DA CASA'] }, 'ifood', cats).categoriaId, 'c2');
    const semCat = cf.formDeCriar({ ...APPL, grupos: ['Outra'] }, 'ifood', cats);
    assert.equal(semCat.categoriaId, '');
    assert.equal(cf.pedidoDeCriar({ ...semCat, baixa: 'nada' }, APPL, 'ifood', { comIfood: true, com99: false }).erro, 'Escolha a categoria no Regem: ela organiza o produto no cardápio digital e no balcão.');
    const f = { ...cf.formDeCriar({ ...APPL, pausado: true }, 'ifood'), categoriaId: 'c1' };
    assert.deepEqual([f.nome, f.precoRegem, f.ondeRegem, f.ondeIfood, f.onde99, f.baixa], ['Combo do app', '59,90', false, true, false, 'ficha']);
    assert.equal(cf.pedidoDeCriar(f, APPL, 'ifood', { comIfood: true, com99: true }).erro, 'Escolha a ficha técnica (ou outra forma de baixar o estoque).');
    const combo = { ...f, baixa: 'combo', combo: [{ componenteProdutoId: 'p1', quantidade: '2' }, { componenteProdutoId: '', quantidade: '1' }], ondeRegem: true, precoRegem: '62,5' };
    const r = cf.pedidoDeCriar(combo, { ...APPL, pausado: true }, 'ifood', { comIfood: true, com99: true });
    assert.equal(r.ok, true);
    assert.deepEqual(r.corpo, {
      nome: 'Combo do app', codigo: '3000', categoriaId: 'c1', tipo: 'combo', precoVenda: 62.5, fichaId: null, itemId: null, itemUnidade: null,
      controlaEstoque: true, combo: [{ componenteProdutoId: 'p1', quantidade: 2 }], disponivelBalcao: true, disponivelCardapio: true,
      canaisPausados: ['ifood'], noIfood: true, precoIfood: '59.90', na99: false, preco99: null,
    });
    const nada = cf.pedidoDeCriar({ ...f, baixa: 'nada', precoRegem: '' }, APPL, '99food', { comIfood: false, com99: true });
    assert.deepEqual([nada.corpo.controlaEstoque, nada.corpo.precoVenda, nada.corpo.disponivelBalcao, 'noIfood' in nada.corpo], [false, 0, false, false]);
    assert.equal(cf.pedidoDeCriar({ ...f, baixa: 'nada', ondeRegem: true, precoRegem: '' }, APPL, 'ifood', { comIfood: true, com99: false }).erro, 'Digite o preço no Regem (ex.: 29,90).');
    assert.equal(cf.pedidoDeCriar({ ...f, nome: '  ' }, APPL, 'ifood', { comIfood: true, com99: false }).erro, 'Dê um nome ao produto.');
    assert.equal(cf.pedidoDeCriar({ ...f, baixa: 'item' }, APPL, 'ifood', { comIfood: true, com99: false }).erro, 'Escolha o item de estoque (ou outra forma de baixar o estoque).');
    const item = cf.pedidoDeCriar({ ...f, baixa: 'item', itemId: 'i1', itemUnidade: 'fardo' }, APPL, 'ifood', { comIfood: true, com99: false });
    assert.deepEqual([item.corpo.itemId, item.corpo.itemUnidade, item.corpo.fichaId], ['i1', 'fardo', null]);
    assert.deepEqual([cf.precoDigitado('R$ 29,90'), cf.precoDigitado('29.9'), cf.precoDigitado('abc'), cf.precoDigitado('1,234')], [29.9, 29.9, null, null]);
  });
  caso('F4c: "Criar a opção no Regem" — código, ligação e "Controlar estoque" (V49); o preço do iFood no pedido, o da 99 e a pausa depois', () => {
    const OP = L({ chave: 'pdv:A01', tipo: 'opcao', nome: 'Bacon extra', pdv: 'A01', precos: [6.5], regem: null, situacao: 'soApp', pausado: true });
    const f = cf.formDeCriarOpcao(OP);
    assert.deepEqual([f.nome, f.baixa], ['Bacon extra', 'item']);
    assert.equal(cf.pedidoDeCriarOpcao(f, OP, 'ifood', { comIfood: true }).erro, 'Escolha o item de estoque (ou outra forma de baixar o estoque).');
    const i = cf.pedidoDeCriarOpcao({ ...f, itemId: 'i1', itemUnidade: 'g' }, OP, 'ifood', { comIfood: true });
    assert.deepEqual(i.corpo, { nome: 'Bacon extra', codigoPdv: 'A01', tipo: 'insumo', fichaId: null, itemId: 'i1', itemUnidade: 'g', produtoRefId: null, controlaEstoque: true, precoIfood: '6.50' });
    assert.deepEqual([i.preco99, i.pausar], [null, true]);
    const n99 = cf.pedidoDeCriarOpcao({ ...f, baixa: 'ficha', fichaId: 'f1' }, { ...OP, pausado: false }, '99food', { comIfood: true });
    assert.deepEqual([n99.corpo.tipo, n99.corpo.fichaId, 'precoIfood' in n99.corpo, n99.preco99, n99.pausar], ['ficha', 'f1', false, '6.50', false]);
    const nada = cf.pedidoDeCriarOpcao({ ...f, baixa: 'nada' }, { ...OP, precos: [6, 6.5] }, '99food', { comIfood: false });
    assert.deepEqual([nada.corpo.tipo, nada.corpo.controlaEstoque, nada.preco99], ['simples', false, null]);
    const prod = cf.pedidoDeCriarOpcao({ ...f, baixa: 'produto', produtoRefId: 'p7' }, OP, 'ifood', { comIfood: false });
    assert.deepEqual([prod.corpo.tipo, prod.corpo.produtoRefId, 'precoIfood' in prod.corpo], ['simples', 'p7', false]);
    assert.equal(cf.pedidoDeCriarOpcao({ ...f, baixa: 'produto' }, OP, 'ifood', { comIfood: true }).erro, 'Escolha o produto do Regem (ou outra forma de baixar o estoque).');
    assert.equal(cf.pedidoDeCriarOpcao({ ...f, nome: ' ' }, OP, 'ifood', { comIfood: true }).erro, 'Dê um nome à opção.');
  });

  // ── F5: a calculadora de preço ────────────────────────────────────────────────────────────────────────────
  const TAXAS = {
    ifood: { plano: 'loja', baseComissao: 'loja', parteNaEntrega: null, loja: { com: 12, pag: 3.2, taxaFixa: 0 }, app: { com: 23, pag: 3.2, taxaFixa: 0 } },
    '99food': { plano: 'app', baseComissao: 'cliente', parteNaEntrega: null, loja: { com: 10.9, pag: 3.2, taxaFixa: 0 }, app: { com: 8.9, pag: 3.2, taxaFixa: 0 } },
    geral: { impostoModo: 'simples', imposto: 6, rbt12: 540000, margem: 20, antecipa: false, antec: 2.5, entregaLoja: 0.8, arred: true, maquininha: 2.9, itensPedido: 2 },
  };
  const VENDAS = { rbt12: null, rbt12Motivo: null, itensPorPedido: null, pedidos: 0, parteNaEntrega: { ifood: { pct: 30, pedidos: 10 }, '99food': { pct: 30, pedidos: 10 } }, dias: 90 };
  caso('F5: Simples Nacional, Anexo I — a faixa e a alíquota efetiva; acima de R$ 4,8 mi, fora (a mesma do protótipo)', () => {
    const s = calc.simples(540000);
    assert.deepEqual([s.faixa, s.nominal, Math.round(s.efetiva * 1000) / 1000], [3, 9.5, 6.933]);
    assert.equal(calc.simples(180000).efetiva, 4);
    assert.equal(calc.simples(5_000_000), null);
    assert.equal(calc.simples(0), null);
    for (const v of [50_000, 300_000, 1_000_000, 4_000_000]) assert.equal(calc.simples(v).efetiva, prototipo.simples(v).efetiva);
  });
  caso('F5: o exemplo à mão — X-Bacon (custo 6,90 + embalagem 1,50) no iFood, a loja entrega: R$ 15,90 recomendado, R$ 11,80 mínimo', () => {
    const r = calc.calcular({ custo: 6.9, emb: 1.5 }, 'ifood', 'loja', TAXAS, VENDAS, calc.PROMO_PADRAO);
    // pagamento: 70% online (3,2%) + 30% maquininha (2,9%) = 3,11%; imposto do Simples 6,93%; fixo = 6,90 + 1,50 + 0,80
    assert.equal(Math.round(r.partes.pagamento * 100) / 100, 3.11);
    assert.equal(Math.round(r.fixo * 100) / 100, 9.2);
    assert.deepEqual([r.recomendado, r.minimo], [15.9, 11.8]);
    const hoje = r.com(39.9);
    assert.ok(Math.abs(hoje.lucro - (39.9 - hoje.taxasR - 9.2)) < 1e-9);
  });
  caso('F5: a conta é a MESMA do protótipo aprovado — uma grade de cenários (apps, jeitos, promoções, bases, imposto, antecipação)', () => {
    const promos = [
      { ligada: false },
      { ligada: true, tipo: 'pct', desconto: 30, quemBanca: 'parte', lojaBanca: 100 },
      { ligada: true, tipo: 'pct', desconto: 20, quemBanca: 'parte', lojaBanca: 50 },
      { ligada: true, tipo: 'rsItem', descontoRs: 5, quemBanca: 'appFixo', appFixo: 3 },
      { ligada: true, tipo: 'rsPedido', descontoRs: 10, quemBanca: 'appFixo', appFixo: 7 },
    ].map((p) => ({ ...calc.PROMO_PADRAO, ...p }));
    let casos = 0;
    for (const canal of ['ifood', '99food'])
      for (const k of ['loja', 'app'])
        for (const promo of promos)
          for (const base of ['cliente', 'loja', 'cheio'])
            for (const [modo, antecipa, taxaFixa, semEntrega] of [['simples', false, 0, false], ['media', true, 4.5, false], ['simples', true, 2, true]]) {
              const t = JSON.parse(JSON.stringify(TAXAS));
              t[canal].baseComissao = base;
              t[canal].app.taxaFixa = taxaFixa;
              t.geral.impostoModo = modo;
              t.geral.antecipa = antecipa;
              const b = { custo: 12.4, emb: 2.1, semEntrega };
              const meu = calc.calcular(b, canal, k, t, VENDAS, promo);
              // O protótipo: o mesmo cenário no formato dele (`cen` e `g`).
              const g = { ...t.geral, parteNaEntrega: 30, promo: promo.ligada, promoTipo: promo.tipo, desconto: promo.desconto, descontoRs: promo.descontoRs, quemBanca: promo.quemBanca, lojaBanca: promo.lojaBanca, appFixo: promo.appFixo };
              const cen = { ...t[canal][k], k, baseComissao: base, entrega: semEntrega ? 0 : k === 'loja' ? g.entregaLoja : 0, taxaFixa: semEntrega ? 0 : t[canal][k].taxaFixa };
              const dele = prototipo.calcular(b, cen, g);
              assert.deepEqual([meu.recomendado, meu.minimo], [dele.recomendado, dele.minimo], `${canal} ${k} ${promo.tipo}/${promo.ligada} ${base} ${modo}`);
              for (const p of [19.9, 34.9]) {
                const a = meu.com(p);
                const d = dele.com(p);
                for (const c of ['clientePaga', 'vende', 'comissao', 'pagamento', 'imposto', 'lucro']) assert.ok(Math.abs(a[c] - d[c]) < 1e-9, `${c} em ${p}`);
                assert.ok(Math.abs(meu.descontoMax(p).rs - dele.descontoMax(p).rs) < 1e-9);
              }
              casos++;
            }
    assert.equal(casos, 180);
  });
  caso('F6: a foto de cada app pela última leitura — falta lá, só lá ou nada a dizer; a medida que a 99 pede', () => {
    const f = { canais: { ifood: { lidoEm: 'x', porProduto: { p1: 'https://a/1.jpg', p2: null } }, '99food': null } };
    assert.deepEqual(cf.fotosDoProduto(f, 'p1'), { ifood: 'https://a/1.jpg' });
    assert.deepEqual(cf.fotosDoProduto(f, 'p2'), { ifood: null });
    assert.deepEqual(cf.fotosDoProduto(f, 'p9'), {});
    assert.deepEqual(cf.fotosDoProduto(null, 'p1'), {});
    // G3: as fotos do complemento, do mesmo jeito (o servidor antigo, sem `porOpcao`, não diz nada).
    const fo = { canais: { ifood: { lidoEm: 'x', porProduto: {}, porOpcao: { o1: null } }, '99food': { lidoEm: 'x', porProduto: {}, porOpcao: { o1: 'https://b/1.png' } } } };
    assert.deepEqual(cf.fotosDaOpcao(fo, 'o1'), { ifood: null, '99food': 'https://b/1.png' });
    assert.deepEqual(cf.fotosDaOpcao(f, 'o1'), {});
    assert.deepEqual(cf.fotosDaOpcao(null, 'o1'), {});
    assert.equal(cf.situacaoDaFoto(true, null), 'faltaNoApp');
    assert.equal(cf.situacaoDaFoto(false, 'https://a/1.jpg'), 'soNoApp');
    assert.equal(cf.situacaoDaFoto(true, 'https://a/1.jpg'), null);
    assert.equal(cf.situacaoDaFoto(true, undefined), null);
    assert.deepEqual([cf.medidaParaA99(800, 600), cf.medidaParaA99(100, 600), cf.medidaParaA99(3200, 1000), cf.medidaParaA99(150, 3000)], [true, false, false, true]);
    // F6b: o iFood pede quadrada (folga de 2% do maior lado) e 300 px ou mais — os mesmos limites de `orzuni-foto.regras.ts`.
    assert.deepEqual(
      [cf.medidaParaOIfood(800, 800), cf.medidaParaOIfood(800, 815), cf.medidaParaOIfood(800, 830), cf.medidaParaOIfood(800, 600), cf.medidaParaOIfood(299, 299), cf.medidaParaOIfood(300, 300)],
      [true, true, false, false, false, true],
    );
    // F6c: a foto que não serve vai enquadrada — o quadrado do centro (o lado menor), reduzido a até 1200 px; menos de
    // 300 px no lado menor não se enquadra (aumentar borraria).
    assert.deepEqual(cf.recorteCentral(1920, 1280), { sx: 320, sy: 0, lado: 1280, saida: 1200 });
    assert.deepEqual(cf.recorteCentral(800, 600), { sx: 100, sy: 0, lado: 600, saida: 600 });
    assert.deepEqual(cf.recorteCentral(1080, 1921), { sx: 0, sy: 420, lado: 1080, saida: 1080 });
    assert.equal(cf.recorteCentral(1200, 299), null);
    assert.deepEqual(cf.recorteCentral(300, 300), { sx: 0, sy: 0, lado: 300, saida: 300 });
    // G2: o recorte à mão fica DENTRO da foto (lado entre 300 px e o lado menor; canto sem passar das bordas).
    assert.deepEqual(cf.limitarRecorte(1920, 1280, { sx: 1000, sy: -50, lado: 900 }), { sx: 1000, sy: 0, lado: 900 });
    assert.deepEqual(cf.limitarRecorte(1920, 1280, { sx: 1800, sy: 700, lado: 900 }), { sx: 1020, sy: 380, lado: 900 });
    assert.deepEqual(cf.limitarRecorte(1920, 1280, { sx: 0, sy: 0, lado: 100 }), { sx: 0, sy: 0, lado: 300 });
    assert.deepEqual(cf.limitarRecorte(1920, 1280, { sx: 0, sy: 0, lado: 5000 }), { sx: 0, sy: 0, lado: 1280 });
    assert.deepEqual(cf.limitarRecorte(1920, 1280, { sx: NaN, sy: 10.6, lado: 600.4 }), { sx: 0, sy: 11, lado: 600 });
    assert.equal(cf.limitarRecorte(800, 250, { sx: 0, sy: 0, lado: 250 }), null);
    // Mudar o tamanho mantém o centro (e volta para dentro na borda).
    assert.deepEqual(cf.mudarLadoDoRecorte(1920, 1280, { sx: 320, sy: 0, lado: 1280 }, 640), { sx: 640, sy: 320, lado: 640 });
    assert.deepEqual(cf.mudarLadoDoRecorte(1920, 1280, { sx: 0, sy: 0, lado: 300 }, 900), { sx: 0, sy: 0, lado: 900 });
    // A prévia: o recorte do centro de 1920×1280 é a foto a 150% × 100%, no meio.
    assert.deepEqual(cf.previaDoRecorte(1920, 1280, { sx: 320, sy: 0, lado: 1280 }), { backgroundSize: '150% 100%', backgroundPosition: '50% 0%' });
    assert.deepEqual(cf.previaDoRecorte(1920, 1280, { sx: 1020, sy: 380, lado: 900 }), { backgroundSize: '213.33% 142.22%', backgroundPosition: '100% 100%' });
  });
  caso('F5: os números digitados × os das vendas; sem vendas, os exemplos; e o que não dá para pagar', () => {
    const t = JSON.parse(JSON.stringify(TAXAS));
    t.geral.rbt12 = null;
    t.geral.itensPedido = null;
    const v = { ...VENDAS, rbt12: 300000, itensPorPedido: 3.4, parteNaEntrega: { ifood: { pct: 12.5, pedidos: 8 }, '99food': { pct: null, pedidos: 0 } } };
    assert.deepEqual(
      [calc.numerosEfetivos(t, v, 'ifood').rbt12, calc.numerosEfetivos(t, v, 'ifood').itensPedido, calc.numerosEfetivos(t, v, 'ifood').parteNaEntrega, calc.numerosEfetivos(t, v, '99food').parteNaEntrega],
      [300000, 3.4, 12.5, 30],
    );
    assert.equal(calc.numerosEfetivos(t, null, 'ifood').itensPedido, 2);
    t.geral.impostoModo = 'media';
    assert.equal(calc.numerosEfetivos(t, v, 'ifood').imposto, 6);
    const caro = calc.calcular({ custo: 5, emb: 0 }, 'ifood', 'app', TAXAS, VENDAS, calc.PROMO_PADRAO, 80);
    assert.equal(caro.recomendado, null);
    assert.deepEqual([calc.numeroDigitado('540.000,00'), calc.numeroDigitado('12,5'), calc.numeroDigitado('12.5'), calc.numeroDigitado('abc'), calc.numeroDigitado('')], [540000, 12.5, 12.5, null, null]);
  });
  caso('INT-R1-87: a gaveta das taxas manda só o que a pessoa mudou — só a margem não leva a comissão que ela abriu', () => {
    // O pedido como a gaveta monta (`pedidoDe`): a comissão de 12% que ela abriu e a margem de 20%.
    const abriu = {
      ifood: { plano: 'loja', baseComissao: 'loja', parteNaEntrega: null, loja: { com: 12, pag: 3.2 }, app: { com: 23, pag: 3.2, taxaFixa: 0 } },
      geral: { impostoModo: 'simples', imposto: 6, rbt12: null, maquininha: 2.9, itensPedido: null, margem: 20, antecipa: false, antec: 2.5, entregaLoja: 0.8, arred: true },
    };
    const soMargem = JSON.parse(JSON.stringify(abriu));
    soMargem.geral.margem = 28;
    assert.deepEqual(calc.soOQueMudou(soMargem, abriu), { geral: { margem: 28 } });
    // Nada mudou: nada vai (o servidor não grava por cima).
    assert.deepEqual(calc.soOQueMudou(JSON.parse(JSON.stringify(abriu)), abriu), {});
    // Uma folha dentro do jeito de entregar; voltar a "das vendas" (null) também é mudança; o número inválido vai como digitado.
    const varias = JSON.parse(JSON.stringify(abriu));
    varias.ifood.loja.com = 18;
    varias.ifood.parteNaEntrega = 30;
    varias.geral.imposto = 'abc';
    assert.deepEqual(calc.soOQueMudou(varias, abriu), { ifood: { parteNaEntrega: 30, loja: { com: 18 } }, geral: { imposto: 'abc' } });
    const tela = readFileSync(join(raiz, '..', 'components', 'catalogo', 'taxas-e-margem.tsx'), 'utf8');
    assert.match(tela, /api\.salvarTaxas\(soOQueMudou\(pedidoDe\(f, canais\), base\)\)/, 'o "Salvar" da gaveta manda só o que mudou');
    assert.match(tela, /const \[base\] = useState\(\(\) => pedidoDe\(formDe\(dados\), canais\)\)/, 'a base é o que a gaveta abriu');
  });

  caso('F7: "Onde vende" ao criar — Regem = balcão E cardápio digital; o campo de um app só vai com o app ligado', () => {
    assert.deepEqual(ov.camposDoOndeVende(ov.ONDE_VENDE_NOVO, true, true), { disponivelBalcao: true, disponivelCardapio: true, noIfood: true, na99: true });
    assert.deepEqual(ov.camposDoOndeVende({ regem: false, ifood: true, n99: false }, true, true), { disponivelBalcao: false, disponivelCardapio: false, noIfood: true, na99: false });
    // Sem o app ligado, o campo nem vai (ausente = o servidor guarda o padrão; sem o direito, nem grava).
    assert.deepEqual(ov.camposDoOndeVende({ regem: true, ifood: true, n99: true }, false, false), { disponivelBalcao: true, disponivelCardapio: true });
    assert.deepEqual(ov.ondeNaoVende({ regem: false, ifood: true, n99: false }, true, true), ['no Regem', 'na 99']);
    assert.deepEqual(ov.ondeNaoVende({ regem: true, ifood: false, n99: false }, false, false), []);
    assert.equal(ov.linkDaGestao('X-Bacon & cia'), '/catalogo?busca=X-Bacon%20%26%20cia');
  });
  caso('F7: ao editar, só o que a pessoa mudou — nada que a Gestão possa ter mudado no meio; os canais um por vez', () => {
    const lido = ov.estadoDeVenda({ disponivelBalcao: true, disponivelCardapio: false, noIfood: true, canaisPausados: ['gogem', 'ifood'] });
    assert.deepEqual(lido, { disponivelBalcao: true, disponivelCardapio: false, noIfood: true, na99: false, canaisPausados: ['gogem', 'ifood'] });
    // Nada mexido: nada vai (nem a lista, nem os booleanos).
    assert.deepEqual(ov.mudancasAoEditar(lido, { ...lido }, true), { patch: {}, canais: [] });
    // Despausou o iFood e pausou o Keeta; o totem (gogem) não aparece porque não mudou.
    const agora = { ...lido, disponivelCardapio: true, canaisPausados: ['gogem', 'keeta'] };
    assert.deepEqual(ov.mudancasAoEditar(lido, agora, true), {
      patch: { disponivelCardapio: true },
      canais: [{ canal: 'keeta', pausado: true }, { canal: 'ifood', pausado: false }],
    });
    // "Está no iFood" mudado só vai com o iFood ligado.
    assert.deepEqual(ov.mudancasAoEditar(lido, { ...lido, noIfood: false }, true).patch, { noIfood: false });
    assert.deepEqual(ov.mudancasAoEditar(lido, { ...lido, noIfood: false }, false).patch, {});
    // MP-11: "Está no cardápio da 99" mudado no editar só vai com a 99 ligada (o 4º argumento); sem mudar, nada vai.
    assert.deepEqual(ov.mudancasAoEditar(lido, { ...lido, na99: true }, true, true).patch, { na99: true });
    assert.deepEqual(ov.mudancasAoEditar(lido, { ...lido, na99: true }, true).patch, {});
    assert.deepEqual(ov.mudancasAoEditar(lido, { ...lido }, true, true), { patch: {}, canais: [] });
    assert.equal(ov.estadoDeVenda({ na99: true }).na99, true);
    // Ausente = disponível; lista ausente = vazia.
    assert.deepEqual(ov.estadoDeVenda({}), { disponivelBalcao: true, disponivelCardapio: true, noIfood: false, na99: false, canaisPausados: [] });
  });
  caso('INT-R2-10: a 99 pausou 1 de 4 — a frase dá os totais e manda exportar de novo; 4 de 4 é outra frase', () => {
    const base = { categorias: 2, produtos: 5, deFora: { semCodigo: 0, foraDa99: 1, indisponiveis: 3 } };
    const parcial = ex99.mensagemDaExportacao99({
      ...base,
      pausadosNa99: 1,
      pausa: { pedidos: 4, confirmados: ['3001'], recusados: [], pendentes: ['3002', '3003', '3004'] },
    });
    const integral = ex99.mensagemDaExportacao99({
      ...base,
      pausadosNa99: 4,
      pausa: { pedidos: 4, confirmados: ['3001', '3002', '3003', '3004'], recusados: [], pendentes: [] },
    });
    // Antes: as duas eram "Cardápio exportado: 5 itens em 2 categorias. Ficaram de fora: …" — iguais.
    assert.notEqual(parcial, integral);
    assert.equal(
      parcial,
      'Cardápio exportado: 5 itens em 2 categorias. Ficaram de fora: 1 sem a marca "Está na 99", 3 esgotados ou pausados na 99. ' +
        '1 de 4 pausados na 99; 3 ficam para a próxima tentativa — exporte de novo.',
    );
    assert.match(integral, / 4 de 4 pausados na 99\.$/);
    // O que a 99 recusou (não tem o item) e um só pendente; a chamada que falhou inteira: 0 de N, todos pendentes.
    assert.equal(
      ex99.fraseDaPausaNa99({ pausadosNa99: 1, pausa: { pedidos: 3, confirmados: ['a'], recusados: ['b'], pendentes: ['c'] } }),
      '1 de 3 pausados na 99; 1 a 99 não pausou (confira se o código existe no cardápio de lá); 1 fica para a próxima tentativa — exporte de novo.',
    );
    assert.equal(
      ex99.fraseDaPausaNa99({ pausadosNa99: null, pausa: { pedidos: 2, confirmados: [], recusados: [], pendentes: ['a', 'b'] } }),
      '0 de 2 pausados na 99; 2 ficam para a próxima tentativa — exporte de novo.',
    );
    // Nada a pausar: nenhuma frase. A resposta antiga (sem `pausa`): só a falha inteira fala.
    assert.equal(ex99.fraseDaPausaNa99({ pausadosNa99: 0, pausa: { pedidos: 0, confirmados: [], recusados: [], pendentes: [] } }), '');
    assert.equal(ex99.fraseDaPausaNa99({ pausadosNa99: 2 }), '');
    assert.match(ex99.fraseDaPausaNa99({ pausadosNa99: null }), /Não deu para deixar indisponíveis na 99/);
  });
  caso('INT-R2-06: nenhum produto disponível — o cardápio não vai, e a frase diz a pausa do que esgotou', () => {
    assert.equal(
      ex99.mensagemDaExportacao99({
        categorias: 0,
        produtos: 0,
        deFora: { semCodigo: 0, foraDa99: 0, indisponiveis: 1 },
        pausadosNa99: 1,
        pausa: { pedidos: 1, confirmados: ['2051'], recusados: [], pendentes: [] },
      }),
      'Nenhum produto disponível para enviar: o cardápio não foi enviado à 99. Ficaram de fora: 1 esgotados ou pausados na 99. 1 de 1 pausados na 99.',
    );
  });

  caso('INT-R1-53: as respostas do "Pausar em todos" em ordem INVERSA — a tela fica como o servidor (iFood e 99 pausados, Regem pausado)', () => {
    // O cenário do auditor: pausar o produto no Regem, no iFood e na 99; as três gravações terminam e as respostas chegam
    // na ordem inversa. Cada resposta traz a lista como estava quando ELA gravou.
    const p0 = { id: 'p1', nome: 'X-Burger', disponivelBalcao: true, disponivelCardapio: true, canaisPausados: ['keeta'] };
    const rRegem = { canal: 'regem', disponivelBalcao: false, disponivelCardapio: false, canaisPausados: ['keeta'] };
    const rIfood = { canal: 'ifood', disponivelBalcao: false, disponivelCardapio: false, canaisPausados: ['keeta', 'ifood'] };
    const r99 = { canal: '99food', disponivelBalcao: false, disponivelCardapio: false, canaisPausados: ['keeta', 'ifood', '99food'] };
    const aplicar = (p, ordem) => ordem.reduce((x, r) => c.aplicarPausaDoCanal(x, r.canal, r), p);
    for (const ordem of [[rRegem, rIfood, r99], [r99, rIfood, rRegem], [rIfood, rRegem, r99]]) {
      const fim = aplicar(p0, ordem);
      assert.equal(c.pausaNoRegem(fim).pausado, true);
      assert.equal(c.pausadoNoIfood(fim), true);
      assert.equal(c.pausadoNa99(fim), true);
      assert.deepEqual([...c.canaisPausados(fim)].sort(), ['99food', 'ifood', 'keeta']); // o canal de fora (keeta) fica
    }
    // Reativar em todos, fora de ordem: tudo volta.
    const tudo = aplicar(p0, [rRegem, rIfood, r99]);
    const vRegem = { canal: 'regem', disponivelBalcao: true, disponivelCardapio: true, canaisPausados: ['keeta', 'ifood', '99food'] };
    const vIfood = { canal: 'ifood', disponivelBalcao: true, disponivelCardapio: true, canaisPausados: ['keeta', '99food'] };
    const v99 = { canal: '99food', disponivelBalcao: true, disponivelCardapio: true, canaisPausados: ['keeta'] };
    const volta = aplicar(tudo, [v99, vRegem, vIfood]);
    assert.equal(c.pausadoEmAlgumCanal({ ...volta, noIfood: true, na99: true }, true, true), false);
    assert.deepEqual(c.canaisPausados(volta), ['keeta']);
    // Servidor antigo (resposta sem a lista / sem os campos): nada muda.
    assert.deepEqual(c.aplicarPausaDoCanal(p0, 'ifood', {}), p0);
    assert.deepEqual(c.aplicarPausaDoCanal(p0, 'regem', {}), p0);
    // A tela usa a regra (o código antigo aplicava a lista INTEIRA da resposta: `canaisPausados: r.canaisPausados`).
    assert.match(fonteCatalogo, /aplicarPausaDoCanal\(x, canal, r\)/);
    assert.doesNotMatch(fonteCatalogo, /canaisPausados:\s*r\.canaisPausados/);
  });

  caso('INT-R1-54: a consulta que falha (503, sem rede) é "não li" — vale a última leitura boa; a recusa (403) é "não"', () => {
    assert.equal(la.ligadoDaLeitura(leituras.ok, 'ligado'), true);
    assert.equal(la.ligadoDaLeitura(leituras.desligado, 'ligado'), false);
    assert.equal(la.ligadoDaLeitura(leituras.caiu, 'ligado'), null);
    assert.equal(la.ligadoDaLeitura(leituras.semRede, 'ligado'), null);
    assert.equal(la.ligadoDaLeitura(leituras.recusada, 'ligado'), false);
    assert.equal(la.ligadoDaLeitura(leituras.okLigada, 'ligada'), true);
    // a última leitura boa fica; nunca lido segue nulo; a leitura nova vence
    assert.equal(la.ligadoDepois(true, null), true);
    assert.equal(la.ligadoDepois(null, null), null);
    assert.equal(la.ligadoDepois(true, false), false);
    // fotos/aviso: a falha passageira mantém, a recusa limpa
    assert.deepEqual(la.valorDepois({ a: 1 }, leituras.caiu), { a: 1 });
    assert.equal(la.valorDepois({ a: 1 }, leituras.recusada), null);
    assert.deepEqual(la.valorDepois(null, leituras.ok), { ligado: true });
    assert.equal(leituras.caiu.erro, 'Serviço indisponível');
  });

  caso('INT-R1-54: a faixa do catálogo diz o que não foi lido — com a última leitura, "mostrando a última leitura"; sem, o que não aparece', () => {
    const nada = { ifood: false, n99: false, conferir: false };
    assert.equal(la.avisoDaLeituraDosApps(nada, nada), null);
    assert.equal(
      la.avisoDaLeituraDosApps({ ifood: true, n99: true, conferir: true }, { ifood: true, n99: true, conferir: true }),
      'Não consegui atualizar agora a situação do iFood pelo Orzuni, da 99 e da conferência com os apps — mostrando a última leitura.',
    );
    assert.equal(
      la.avisoDaLeituraDosApps({ ifood: true, n99: true, conferir: true }, nada),
      'Não deu para ler agora a situação do iFood pelo Orzuni, da 99 e da conferência com os apps: a coluna do iFood, a coluna da 99 e a aba "Conferir com os apps" só aparecem quando a leitura der certo.',
    );
    assert.equal(
      la.avisoDaLeituraDosApps({ ifood: false, n99: true, conferir: false }, { ifood: true, n99: false, conferir: true }),
      'Não deu para ler agora a situação da 99: a coluna da 99 só aparece quando a leitura der certo.',
    );
    // A tela não engole mais a falha nem diz "a coluna aparece quando está ligado" sem a leitura confirmar.
    assert.doesNotMatch(fonteCatalogo, /\.catch\(\(\) => \(\{ ligad[oa]: false \}\)\)/);
    assert.match(fonteCatalogo, /ligIfood === false && ' A coluna do iFood aparece/);
    assert.match(fonteCatalogo, /lig99 === false && ' A coluna da 99 aparece/);
  });

  caso('INT-R1-54: o cartão da 99 sem a situação lida NUNCA oferece "Conectar com 99Food"; a lista de integrações não vira vazia', () => {
    assert.deepEqual(la.cartaoDa99(null, null), { mostra: 'lendo', desatualizado: false });
    assert.deepEqual(la.cartaoDa99(null, { recusada: false }), { mostra: 'nao_lido', desatualizado: false });
    assert.deepEqual(la.cartaoDa99(null, { recusada: true }), { mostra: 'recusado', desatualizado: false });
    assert.deepEqual(la.cartaoDa99({ conectado: true }, null), { mostra: 'conectado', desatualizado: false });
    assert.deepEqual(la.cartaoDa99({ conectado: true }, { recusada: false }), { mostra: 'conectado', desatualizado: true });
    assert.deepEqual(la.cartaoDa99({ conectado: false, pendingBind: { appShopId: 'x' } }, null), { mostra: 'confirmar', desatualizado: false });
    assert.deepEqual(la.cartaoDa99({ conectado: false }, null), { mostra: 'conectar', desatualizado: false });
    // O painel usa as regras (antes: `catch { /* ignore */ }` na situação da 99 e `.catch(() => {})` na lista).
    assert.match(fonteConfig, /cartaoDa99\(f99Status, f99Falha\)/);
    assert.doesNotMatch(fonteConfig, /food99Status\(\)\); \} catch \{ \/\* ignore \*\/ \}/);
    assert.doesNotMatch(fonteConfig, /integracoesDelivery\(\)\.then\([^)]*\)\)\.catch\(\(\) => \{\}\)/);
    assert.match(fonteConfig, /lerComFalha\(api\.integracoesDelivery\(\)/);
  });

  caso('INT-R1-60 (rodada 2): "Pausar em todos" com a leitura do iFood/99 falhando não pausa só o Regem nem vira "Reativar em todos"', () => {
    const p = { noIfood: true, na99: true };
    // as duas leituras falharam (nunca houve uma boa): faltam as duas — o "em todos" não age
    assert.deepEqual(c.destinosDoTodos(p, { ifood: null, n99: null }), { canais: ['regem'], faltam: ['ifood', '99food'] });
    // uma falhou: falta ela
    assert.deepEqual(c.destinosDoTodos(p, { ifood: true, n99: null }), { canais: ['regem', 'ifood'], faltam: ['99food'] });
    // controle: as duas lidas e ligadas — os três
    assert.deepEqual(c.destinosDoTodos(p, { ifood: true, n99: true }), { canais: ['regem', 'ifood', '99food'], faltam: [] });
    // desligado (lido) ou o produto fora do app: não é destino nem falta
    assert.deepEqual(c.destinosDoTodos(p, { ifood: false, n99: false }), { canais: ['regem'], faltam: [] });
    assert.deepEqual(c.destinosDoTodos({ noIfood: false, na99: false }, { ifood: null, n99: null }), { canais: ['regem'], faltam: [] });
    assert.equal(
      c.avisoDoTodosSemLeitura('X-Burger', ['ifood', '99food']),
      '"X-Burger": não deu para conferir agora o iFood e a 99 — nada foi mudado. Toque em "Tentar de novo" no topo antes de usar o "em todos".',
    );
    // a tela usa a regra: o "em todos" para quando falta um canal, e o "Reativar" exige o conjunto inteiro conhecido
    assert.match(fonteCatalogo, /destinosDoTodos\(p, \{ ifood: ligIfood, n99: lig99, totem: ligTotem, tv: ligTv \}\)/);
    assert.match(fonteCatalogo, /if \(faltam\.length\) return void toast\.error\(avisoDoTodosSemLeitura\(p\.nome, faltam\)\)/);
    assert.match(fonteCatalogo, /const tudoPausado = \(p: any\) => !destinos\(p\)\.faltam\.length &&/);
  });

  caso('TT-5/TT-6: o totem (com código PDV) e a TV no "em todos"; o esgotado do estoque tira os dois; sem leitura, faltam', () => {
    const fora = { noIfood: false, na99: false };
    // ligados e lidos: os dois entram
    assert.deepEqual(c.destinosDoTodos({ ...fora, codigo: '2051' }, { ifood: false, n99: false, totem: true, tv: true }), {
      canais: ['regem', 'gogem', 'regemboard'],
      faltam: [],
    });
    // não lidos (nunca houve uma leitura boa): faltam — o "em todos" não age (INT-R1-60)
    assert.deepEqual(c.destinosDoTodos({ ...fora, codigo: '2051' }, { ifood: false, n99: false, totem: null, tv: null }), {
      canais: ['regem'],
      faltam: ['gogem', 'regemboard'],
    });
    // a chamada antiga (sem o totem e a TV) segue igual: ausente = não ligado
    assert.deepEqual(c.destinosDoTodos({ ...fora, codigo: '2051' }, { ifood: false, n99: false }), { canais: ['regem'], faltam: [] });
    // sem código PDV não vai ao totem; a TV não liga pelo código
    assert.deepEqual(c.destinosDoTodos({ ...fora, codigo: '  ' }, { ifood: false, n99: false, totem: true, tv: true }), {
      canais: ['regem', 'regemboard'],
      faltam: [],
    });
    // esgotado do estoque (TT-6): nem destino nem falta — o controle fica desligado até repor
    assert.deepEqual(c.destinosDoTodos({ ...fora, codigo: '2051', pausadoEstoque: true }, { ifood: false, n99: false, totem: null, tv: null }), {
      canais: ['regem'],
      faltam: [],
    });
    // "permite vender sem estoque" não é esgotado
    assert.deepEqual(
      c.destinosDoTodos({ ...fora, codigo: '2051', pausadoEstoque: true, permiteNegativo: true }, { ifood: false, n99: false, totem: true, tv: true }).canais,
      ['regem', 'gogem', 'regemboard'],
    );
    assert.equal(
      c.avisoDoTodosSemLeitura('X-Burger', ['gogem', 'regemboard']),
      '"X-Burger": não deu para conferir agora o totem e a TV — nada foi mudado. Toque em "Tentar de novo" no topo antes de usar o "em todos".',
    );
  });

  caso('TT-9: "pausado em algum canal" com o totem e a TV só com a ligação viva; o totem sem código não conta', () => {
    assert.equal(c.pausadoEmAlgumCanal({ codigo: '1', canaisPausados: ['gogem'] }, false, false, true), true);
    assert.equal(c.pausadoEmAlgumCanal({ codigo: '1', canaisPausados: ['gogem'] }, false, false, false), false);
    assert.equal(c.pausadoEmAlgumCanal({ codigo: '', canaisPausados: ['gogem'] }, false, false, true), false);
    assert.equal(c.pausadoEmAlgumCanal({ canaisPausados: ['regemboard'] }, false, false, false, true), true);
    assert.equal(c.pausadoEmAlgumCanal({ canaisPausados: ['regemboard'] }, false, false, true, false), false);
    assert.equal(c.pausadoNoTotem({ canaisPausados: ['regemboard'] }), false);
    assert.equal(c.esgotadoNaTv({ canaisPausados: null }), false);
  });

  caso('TT-1: a leitura do totem e da TV em três estados; a faixa diz o que não foi lido', () => {
    assert.deepEqual(c.totemETvDaLeitura({ ok: true, valor: { totem: true, tv: false, semConexao: false } }), { totem: true, tv: false });
    // valor estranho (servidor antigo) não liga: "não sei"
    assert.deepEqual(c.totemETvDaLeitura({ ok: true, valor: { totem: null, tv: 'sim' } }), { totem: null, tv: null });
    assert.deepEqual(c.totemETvDaLeitura({ ok: false, recusada: true }), { totem: false, tv: false });
    assert.deepEqual(c.totemETvDaLeitura({ ok: false, recusada: false }), { totem: null, tv: null });
    // TT-11: o produto que o totem mostra como esgotado porque uma etapa não tem opções que bastem.
    const trava = { p1: { etapa: 'Sanduíches', pede: 4, tem: 3 } };
    assert.deepEqual(c.naoFechamDaLeitura({ ok: true, valor: { totem: true, tv: false, naoFecham: trava } }), trava);
    assert.deepEqual(c.naoFechamDaLeitura({ ok: true, valor: { totem: true, naoFecham: { ...trava, p2: { etapa: 'X' }, p3: null } } }), trava);
    assert.deepEqual(c.naoFechamDaLeitura({ ok: true, valor: { totem: false } }), {});
    assert.deepEqual(c.naoFechamDaLeitura({ ok: false, recusada: true }), {});
    // Não veio nesta leitura (servidor antigo, a consulta falhou): a tela fica com a última, nunca com "nenhum".
    assert.equal(c.naoFechamDaLeitura({ ok: true, valor: { totem: true, tv: false } }), null);
    assert.equal(c.naoFechamDaLeitura({ ok: true, valor: { totem: null, naoFecham: ['x'] } }), null);
    assert.equal(c.naoFechamDaLeitura({ ok: false, recusada: false }), null);
    assert.equal(c.fraseDaEtapaQueTrava(trava.p1), 'a etapa “Sanduíches” pede 4 opções diferentes e só 3 estão à venda. Acerte em Cadastros › Cardápio.');
    assert.equal(c.fraseDaEtapaQueTrava({ etapa: 'Molhos', pede: 2, tem: 1 }), 'a etapa “Molhos” pede 2 opções diferentes e só 1 está à venda. Acerte em Cadastros › Cardápio.');
    assert.equal(c.fraseDaEtapaQueTrava({ etapa: 'Bebida', pede: 1, tem: 0 }), 'a etapa “Bebida” não tem opção à venda. Acerte em Cadastros › Cardápio.');
    assert.equal(c.avisoDaLeituraDoTotemETv({ totem: true, tv: false }, { totem: true, tv: true }), null);
    assert.equal(
      c.avisoDaLeituraDoTotemETv({ totem: null, tv: null }, { totem: false, tv: false }),
      'Não deu para conferir agora a ligação do totem (GoGeM) e da TV (RegeMBoard): as colunas deles só aparecem quando a leitura der certo.',
    );
    assert.equal(
      c.avisoDaLeituraDoTotemETv({ totem: null, tv: true }, { totem: true, tv: true }),
      'Não consegui conferir agora a ligação do totem (GoGeM) — mostrando a última leitura.',
    );
    // a tela junta a faixa dos apps com a do totem e da TV, e as colunas só com a ligação viva
    assert.match(fonteCatalogo, /avisoDaLeituraDoTotemETv\(lidoTotemTv, jaLidoTotemTv\)/);
    assert.match(fonteCatalogo, /\.\.\.\(comTotem \? \[\{ titulo: 'Totem \(GoGeM\)', celula: colunaTotem \}\] : \[\]\)/);
    assert.match(fonteCatalogo, /\.\.\.\(comTv \? \[\{ titulo: 'TV \(RegeMBoard\)', celula: colunaTv \}\] : \[\]\)/);
  });

  caso('TT-10: o "Ao salvar" com o totem e a TV; publicar no totem só quando muda o que ele segue', () => {
    const CT = { ...CTX, comTotem: true, comTv: true };
    const r = plano({ nome: 'X-Bacon da casa', precoRegem: '41,90' }, CT);
    assert.equal(r.totem.vai[0], 'o nome');
    assert.match(r.totem.vai[1], /^o preço .*39,90.*41,90/);
    assert.equal(r.totem.nada, null);
    assert.equal(r.publicaNoTotem, true);
    assert.match(r.tv, /^nada muda na TV/);
    // a foto e a categoria do totem são do painel do GoGeM: nada a publicar, a atenção diz onde
    const f = plano({ imagemRef: 'https://x/b.jpg', categoriaId: 'b' }, CT);
    assert.deepEqual(f.totem.vai, []);
    assert.equal(f.publicaNoTotem, false);
    assert.deepEqual(f.totem.atencao, ['a foto do totem muda no painel do GoGeM', 'a categoria do totem muda no painel do GoGeM']);
    assert.match(f.totem.nada, /^nada muda no totem/);
    // trocar o código: o totem liga pelo código
    assert.match(plano({ codigo: '3000' }, CT).totem.atencao[0], /^o totem liga o produto pelo código: com o código 3000/);
    // sem código PDV: não vai
    assert.match(plano({ nome: 'Outro' }, CT, { ...P, codigo: '' }).totem.atencao[0], /^não vai: o produto não tem código PDV/);
    assert.equal(plano({ nome: 'Outro' }, CT, { ...P, codigo: '' }).publicaNoTotem, false);
    // sem as ligações: nada do totem nem da TV
    const s = plano({ nome: 'X-Bacon da casa' });
    assert.deepEqual([s.totem, s.tv, s.publicaNoTotem], [null, null, false]);
    // a tela publica ao mudar a pausa do totem e ao salvar o que o totem segue
    assert.match(fonteCatalogo, /if \(canal === CANAL_DO_TOTEM && r\.mudou\) void publicarNoTotem\(\[p\.id\]\)/);
    assert.match(fonteCatalogo, /if \(totem\) void publicarNoTotem\(\[editando\.id\]\)/);
  });

  caso('INT-R1-54 (rodada 2): a RECUSA (403/404) depois de um 200 não deixa o "Conectado" (nem o "Conectar") de antes como atual', () => {
    assert.deepEqual(la.cartaoDa99({ conectado: true }, { recusada: true }), { mostra: 'recusado', desatualizado: false });
    assert.deepEqual(la.cartaoDa99({ conectado: false }, { recusada: true }), { mostra: 'recusado', desatualizado: false });
    // o 503 depois do sucesso segue como antes: a última leitura, marcada como desatualizada
    assert.deepEqual(la.cartaoDa99({ conectado: true }, { recusada: false }), { mostra: 'conectado', desatualizado: true });
    // o painel: a recusa limpa a situação e a lista guardadas, e o "Exportar catálogo" segue a situação verificável
    assert.match(fonteConfig, /if \(l\.recusada\) setF99Status\(null\);/);
    assert.match(fonteConfig, /if \(l\.recusada\) \{\s*setIntegracoes\(\[\]\);\s*setIntegracoesLidas\(false\);/);
    assert.match(fonteConfig, /\{f99\.mostra === 'conectado' && pode && \(/);
    assert.doesNotMatch(fonteConfig, /\{f99Status\?\.conectado && pode && \(/);
  });

  console.log(`\ncheck:catalogo — ${n} grupos de casos, todos certos.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
