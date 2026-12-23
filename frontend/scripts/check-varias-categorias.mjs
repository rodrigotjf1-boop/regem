// O MESMO PRODUTO EM VÁRIAS CATEGORIAS (mig 610) — as regras puras das telas, em `src/lib/produto-varias-categorias.ts`:
//   1) o "Também aparece em": o teto de 20 com a frase do servidor (V40, V158), o "＋ cadastrar nova" sobre a lista de AGORA,
//      e a troca da principal que vai e volta sem perder a categoria calada (com o aviso da principal antiga);
//   2) as categorias dos banners: a que só tem produto pelo "Também aparece em" também é destino;
//   3) o "Juntar a cópia ao original": o "Para desfazer" só com os canais em que a cópia vendia e TODAS as categorias que entram,
//      a releitura que decide o diálogo, as frases dos usos iguais às do servidor (`juntar-copias.ts` → `descreverUso`);
//   4) a frase de excluir categoria, a mesma regra do servidor (`categoriaExcluida`);
//   5) cada tela usa as regras acima (e o "Reativar" pela ação própria, a principal salva no "Também aparece em");
//   6) a Gestão do catálogo só com o que vende (o produto inativo sem a marca de app nenhum fora, com a frase);
//   7) o "Ligar a um produto" não liga o inativo (a gaveta o marca; o servidor recusa — a mesma regra do "Marcar").
// Uso: npm run check:varias-categorias
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'check-varias-categorias-'));
const arquivo = join(aqui, '..', 'src', 'lib', 'produto-varias-categorias.ts');
const js = ts.transpileModule(readFileSync(arquivo, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
writeFileSync(join(tmp, 'lib.mjs'), js);
const L = await import(pathToFileURL(join(tmp, 'lib.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

const backend = (...p) => readFileSync(join(aqui, '..', '..', 'backend', 'src', ...p), 'utf8');

// Cada parte roda até o fim e as falhas se juntam: a prova contra o código antigo (V137) lista TODAS as partes que faltavam,
// não só a primeira.
const falhas = [];
function parte(nome, corpo) {
  try {
    corpo();
  } catch (e) {
    falhas.push(`${nome}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// ── 1) "Também aparece em" ──
parte('1) "Também aparece em"', () => {
  // O teto e a frase são os do servidor (V74): o número e o texto lidos do arquivo dele.
  const srv = backend('modules', 'produto', 'categorias-extras.ts');
  const max = Number(/export const MAX_CATEGORIAS_EXTRAS = (\d+)/.exec(srv)?.[1]);
  assert.equal(L.MAX_CATEGORIAS_EXTRAS, max, 'o teto da tela é o do servidor');
  assert.ok(
    srv.includes('Um produto aparece em no máximo ${MAX_CATEGORIAS_EXTRAS} categorias além da principal.'),
    'a frase da recusa é a do servidor',
  );
  assert.equal(L.FRASE_CATEGORIAS_EXTRAS_DEMAIS, `Um produto aparece em no máximo ${max} categorias além da principal.`);

  const vinte = Array.from({ length: 20 }, (_, i) => `c${i}`);
  // Marcar a 21ª: recusada em português, a lista não muda.
  const r21 = L.alternarCategoria(vinte, 'nova');
  assert.equal(r21.recusa, L.FRASE_CATEGORIAS_EXTRAS_DEMAIS);
  assert.deepEqual(r21.lista, vinte);
  // Desmarcar sempre pode, mesmo cheia.
  assert.deepEqual(L.alternarCategoria(vinte, 'c3'), { lista: vinte.filter((c) => c !== 'c3'), recusa: null });
  assert.deepEqual(L.alternarCategoria(['a'], 'b'), { lista: ['a', 'b'], recusa: null });

  // "＋ cadastrar nova": entra na lista de AGORA (a pessoa marcou "x" enquanto criava), nunca na lida antes da espera.
  assert.deepEqual(L.acrescentarCategoriaNova(['a', 'x'], 'nova', 'p'), { lista: ['a', 'x', 'nova'], recusa: null });
  // A nova é a principal de agora, já está na lista, ou não veio id: nada muda.
  assert.deepEqual(L.acrescentarCategoriaNova(['a'], 'p', 'p'), { lista: ['a'], recusa: null });
  assert.deepEqual(L.acrescentarCategoriaNova(['a'], 'a', 'p'), { lista: ['a'], recusa: null });
  assert.deepEqual(L.acrescentarCategoriaNova(['a'], null, 'p'), { lista: ['a'], recusa: null });
  // Cheia: a recusa diz o teto.
  assert.equal(L.acrescentarCategoriaNova(vinte, 'nova', 'p').recusa, L.FRASE_CATEGORIAS_EXTRAS_DEMAIS);

  // A principal vai e volta: a categoria que virou principal sai da lista e VOLTA quando a principal muda de novo. O aviso
  // "pode entrar na lista" é sobre a principal SALVA (`salva`), não a da troca anterior (2ª revisão).
  let estado = { valor: ['B'], principal: 'A', salva: 'A', tirada: null };
  const trocar = (nova) => {
    const r = L.aoTrocarPrincipal({
      valor: estado.valor,
      principalAntes: estado.principal,
      principalNova: nova,
      principalSalva: estado.salva,
      tirada: estado.tirada,
    });
    estado = { ...estado, valor: r.valor, principal: nova, tirada: r.tirada };
    return r;
  };
  let r = trocar('B');
  assert.deepEqual(r.valor, []);
  assert.deepEqual(r.aviso, { saiu: 'B', antiga: 'A' }, 'avisa que B saiu e que A pode entrar na lista');
  r = trocar('A');
  assert.deepEqual(r.valor, ['B'], 'voltou à principal antiga: B volta à lista, nada se perde calado');
  assert.equal(r.aviso, null);

  // Duas trocas seguidas e a volta: [B, C] → principal B → principal C → principal A = [B, C] de novo.
  estado = { valor: ['B', 'C'], principal: 'A', salva: 'A', tirada: null };
  trocar('B');
  r = trocar('C');
  assert.deepEqual(r.valor, ['B']);
  // 2ª revisão: B (a de antes) voltou à lista, mas o produto SALVO está em A, que não está na lista: ao salvar, ele sai de A —
  // o aviso tem de dizer (antes dizia "antiga: null" e o produto saía de A calado).
  assert.deepEqual(r.aviso, { saiu: 'C', antiga: 'A' }, 'a principal SALVA (A) fora da lista: avisa que ela pode entrar');
  r = trocar('A');
  assert.deepEqual([...r.valor].sort(), ['B', 'C']);
  assert.equal(r.aviso, null);

  // Trocar para uma categoria que não está na lista: nada sai; o aviso lembra da principal salva.
  estado = { valor: ['B'], principal: 'A', salva: 'A', tirada: null };
  r = trocar('Z');
  assert.deepEqual(r.valor, ['B']);
  assert.deepEqual(r.aviso, { saiu: null, antiga: 'A' });
  // A salva já entrou na lista à mão e a principal troca de novo: nada a avisar sobre ela.
  estado = { valor: ['B', 'A'], principal: 'Z', salva: 'A', tirada: null };
  r = trocar('Y');
  assert.equal(r.aviso, null);

  // Produto NOVO (nada salvo): a principal escolhida antes não é "antiga" — o produto ainda não está em categoria nenhuma.
  estado = { valor: ['B'], principal: null, salva: null, tirada: null };
  r = trocar('A');
  assert.equal(r.aviso, null);
  r = trocar('B');
  assert.deepEqual(r.aviso, { saiu: 'B', antiga: null });
});

// ── 2) banners: "Ao tocar, abre › Categoria" ──
parte('2) banners', () => {
  const categorias = [
    { id: 'lanches', nome: 'Lanches' },
    { id: 'combos', nome: 'Combos' },
    { id: 'apagada', nome: '' },
  ];
  const produtos = [
    { id: 'x', categoriaId: 'lanches', categoriaNome: 'Lanches', categoriasExtras: ['combos'] },
    { id: 'y', categoriaId: 'lanches', categoriaNome: 'Lanches', categoriasExtras: ['sem-cadastro'] },
  ];
  const r = L.categoriasDosBanners(produtos, categorias);
  assert.deepEqual(
    r.map((c) => c.id).sort(),
    ['combos', 'lanches'],
    'Combos só tem produto pelo "Também aparece em" e é destino; a extra sem cadastro fica de fora',
  );
  assert.equal(r.find((c) => c.id === 'combos').nome, 'Combos');
  // Sem o cadastro de categorias (a leitura falhou): a principal pelo nome que vem no produto.
  assert.deepEqual(L.categoriasDosBanners(produtos, []), [{ id: 'lanches', nome: 'Lanches' }]);
});

// ── 3) "Juntar a cópia ao original" ──
parte('3) "Juntar a cópia ao original"', () => {
  const parte = (o) => ({
    id: 'id',
    nome: 'X-Burguer',
    codigo: null,
    categoriaId: 'c',
    categoriaNome: 'Combos',
    precoVenda: '20.00',
    fichaId: null,
    categoriasExtras: [],
    disponivelBalcao: true,
    disponivelCardapio: true,
    ...o,
  });
  const par = {
    copia: parte({ id: 'copia', disponivelBalcao: false, disponivelCardapio: true }),
    original: parte({ id: 'orig', codigo: '101', categoriaNome: 'Lanches', disponivelCardapio: false }),
    usos: [],
    efeito: {
      categoriasAcrescentadas: [
        { id: 'c', nome: 'Combos' },
        { id: 'd', nome: 'Promoções' },
      ],
      canaisLigadosNoOriginal: ['cardapio'],
    },
  };
  const d = L.comoDesfazer(par);
  // A cópia volta pelo "Reativar" e SÓ no canal em que ela vendia (o cardápio), não nos dois.
  assert.match(d, /toque em "Reativar" e marque de novo "Ativo no cardápio digital"/);
  assert.doesNotMatch(d, /Ativo no balcão \(PDV\)"; no original/);
  assert.ok(!/na cópia[^;]*balcão/.test(d), 'a cópia não vendia no balcão: o desfazer não manda marcar o balcão');
  // No original: TODAS as categorias que entraram e o canal que o "Juntar" ligou.
  assert.match(d, /no original, tire Combos e Promoções do "Também aparece em" e desmarque "Ativo no cardápio digital"/);
  assert.match(d, /Fica registrado na auditoria, com como cada um estava\.$/);

  // Sem categoria nova nem canal ligado: só a parte da cópia.
  const so = L.comoDesfazer({ ...par, efeito: { categoriasAcrescentadas: [], canaisLigadosNoOriginal: [] } });
  assert.ok(!so.includes('no original'), so);
  assert.equal(L.fraseDasRecorrencias(par), null, 'sem recorrência, o diálogo não fala dela');

  // 3ª revisão, 1) as encomendas recorrentes passam ao original: o diálogo diz quais, e o desfazer diz que elas ficam com ele.
  const comRecs = { ...par, efeito: { ...par.efeito, recorrenciasTrocadas: [{ id: 'r1', nome: 'seg, qua às 08:00' }] } };
  assert.equal(
    L.fraseDasRecorrencias(comRecs),
    'A encomenda recorrente de um cliente (seg, qua às 08:00) passa a levar o original no lugar da cópia, com a mesma variação e as mesmas escolhas.',
  );
  const duas = { ...par, efeito: { ...par.efeito, recorrenciasTrocadas: [{ id: 'r1', nome: 'seg às 08:00' }, { id: 'r2', nome: 'sex às 12:00' }] } };
  assert.match(L.fraseDasRecorrencias(duas), /^As 2 encomendas recorrentes de clientes \(seg às 08:00; sex às 12:00\) passam a levar o original/);
  assert.match(L.comoDesfazer(comRecs), /as encomendas recorrentes continuam com o original \(é o mesmo produto\)/);
  const juntar = readFileSync(join(aqui, '..', 'src', 'components', 'produtos', 'juntar-copias.tsx'), 'utf8');
  assert.ok(/recorrenciasTrocadas: \(par\.efeito\.recorrenciasTrocadas \?\? \[\]\)\.map/.test(juntar), 'a tela manda as recorrências que o diálogo mostrou (V141)');
  assert.ok(juntar.includes('fraseDasRecorrencias(confirmar)'), 'o diálogo do "Juntar" mostra as recorrências');

  // Os preços que mudam na categoria da cópia (mig 609): o do balcão e o do cardápio digital (em branco = o do balcão), cada um
  // só quando difere em centavos (V74: a tela diz o que acontece — a cópia que custava R$ 27 no cardápio passa ao do original).
  const preco = (precoVenda, precoCardapio = null) => ({ precoVenda, precoCardapio });
  assert.deepEqual(L.precosQueMudam(preco('20'), preco('20.00')), [], 'o mesmo preço escrito de outro jeito não muda');
  assert.deepEqual(L.precosQueMudam(preco('20', '27.00'), preco('20')), [{ onde: 'cardápio digital', copia: '27.00', original: '20' }], 'só o do cardápio muda');
  assert.deepEqual(L.precosQueMudam(preco('18'), preco('20', '18.00')), [{ onde: 'balcão', copia: '18', original: '20' }], 'só o do balcão muda (o cardápio fica 18 nos dois)');
  assert.deepEqual(
    L.precosQueMudam(preco('18'), preco('20')),
    [{ onde: 'balcão', copia: '18', original: '20' }, { onde: 'cardápio digital', copia: '18', original: '20' }],
    'o do balcão muda e, com os dois cardápios em branco, o do cardápio junto',
  );
  assert.ok(
    (juntar.match(/precosQueMudam\((par|confirmar)\.copia, (par|confirmar)\.original\)/g) ?? []).length >= 2 && !juntar.includes('precoIgual('),
    'a coluna "Diferenças" e o diálogo do "Juntar" mostram os dois preços pela mesma regra',
  );

  assert.deepEqual(L.canaisDaCopia(par), ['cardapio']);
  assert.equal(L.emLista(['A']), 'A');
  assert.equal(L.emLista(['A', 'B', 'C']), 'A, B e C');
  assert.equal(L.emLista([]), '');

  // A releitura decide o diálogo: a cópia ainda na lista → o par de AGORA; fora dela ou sem lista → fecha (o aviso fica).
  const outro = { ...par, efeito: { categoriasAcrescentadas: [], canaisLigadosNoOriginal: [] } };
  assert.equal(L.depoisDaReleitura([outro], 'copia').par, outro);
  assert.equal(L.depoisDaReleitura([], 'copia').par, null);
  assert.equal(L.depoisDaReleitura(null, 'copia').par, null);

  // As frases dos usos são as do servidor, uma a uma (V74): o mesmo molde no `descreverUso`.
  const srv = backend('modules', 'produto', 'juntar-copias.ts');
  const casos = [
    [{ tipo: 'combo', id: '1', nome: 'Trio' }, 'o combo "Trio"', 'return `o combo "${u.nome}"`;'],
    [
      { tipo: 'opcao_do_catalogo', id: '2', nome: 'Bebida' },
      'a opção "Bebida" (Cadastros › Cardápio › Opções)',
      'return `a opção "${u.nome}" (Cadastros › Cardápio › Opções)`;',
    ],
    [
      { tipo: 'opcao_do_produto', id: '3', nome: 'Extra', de: 'Pizza' },
      'a opção "Extra" do produto "Pizza"',
      "return `a opção \"${u.nome}\" do produto \"${u.de ?? ''}\"`;",
    ],
    [{ tipo: 'sugestao', id: '4', nome: 'Batata' }, 'o "Peça também" do produto "Batata"', 'return `o "Peça também" do produto "${u.nome}"`;'],
    [{ tipo: 'premio_do_clube', id: '5', nome: 'Brinde' }, 'o prêmio "Brinde" do Clube', 'return `o prêmio "${u.nome}" do Clube`;'],
    [{ tipo: 'fidelidade', id: '6', nome: 'Fiel' }, 'o plano de fidelidade "Fiel"', 'return `o plano de fidelidade "${u.nome}"`;'],
    [{ tipo: 'cashback', id: '7', nome: 'Cashback' }, 'o valor próprio do produto no cashback', "return 'o valor próprio do produto no cashback';"],
    // 3ª revisão: a recorrência só segura o "Juntar" quando leva o que o original não tem — e a frase diz a saída (ajustar o original).
    [
      { tipo: 'encomenda_recorrente', id: '8', nome: 'seg, qua às 08:00', falta: 'escolheu "Nutella" em "Recheio", que o original não tem' },
      'a encomenda recorrente de um cliente (seg, qua às 08:00), que escolheu "Nutella" em "Recheio", que o original não tem — ajuste o original em Cadastros › Cardápio e junte de novo',
      "return `a encomenda recorrente de um cliente (${u.nome}), que ${u.falta ?? 'leva o que o original não tem'} — ajuste o original em Cadastros › Cardápio e junte de novo`;",
    ],
    [
      { tipo: 'banner', id: '9', nome: 'Promo do shake' },
      'o banner "Promo do shake" (Delivery › Configurações › Banners)',
      'return `o banner "${u.nome}" (Delivery › Configurações › Banners)`;',
    ],
  ];
  for (const [uso, frase, molde] of casos) {
    assert.equal(L.textoDoUso(uso), frase, uso.tipo);
    assert.ok(srv.includes(molde), `o servidor diz o mesmo para ${uso.tipo}`);
  }
});

// ── 4) excluir categoria ──
parte('4) excluir categoria', () => {
  const f = L.fraseDeExcluirCategoria('Bebidas');
  assert.match(f, /^Excluir a categoria "Bebidas"\?/);
  // O que o servidor faz, e não o "ficam sem categoria" de antes: a principal passa à 1ª do "Também aparece em".
  assert.match(f, /passa para a primeira categoria do "Também aparece em"/);
  assert.match(f, /o que não tem outra fica sem categoria/);
  assert.match(f, /sai do "Também aparece em" dos outros produtos/);
  assert.match(f, /Nenhum produto é apagado/);
  const srv = backend('modules', 'produto', 'categorias-extras.ts');
  assert.ok(/update produto p set categoria_id = nova\.categoria_id/.test(srv), 'o servidor promove a 1ª da lista à principal');
  const svc = backend('modules', 'produto', 'produto.service.ts');
  assert.ok(/await categoriaExcluida\(tx, tenantId, id\);/.test(svc), 'o excluir categoria passa pela regra da lista');
});

// ── 5) as telas usam as regras acima (a revisão do 795e2cb98: cada tela tinha a sua conta, e a de cada uma errava) ──
parte('5) as telas usam as regras', () => {
  const tela = (...p) => readFileSync(join(aqui, '..', 'src', ...p), 'utf8');
  // Junta as faltas e reprova uma vez, com todas (a prova contra o código antigo lista cada achado que faltava).
  const faltas = [];
  const confere = (cond, motivo) => cond || faltas.push(motivo);
  const usa = (texto, trecho, motivo) => confere(texto.includes(trecho), motivo);

  // 8) a marca "também aqui · principal: X" quebra a linha (o nome da categoria pode ser comprido).
  const catalogo = tela('app', 'catalogo', 'page.tsx');
  confere(/<Selo tom="info" quebrar>\s*também aqui · principal:/.test(catalogo), 'a marca "também aqui" da Gestão do catálogo quebra a linha');

  // 9) o "Juntar": a releitura decide o diálogo, o "Para desfazer" e os usos com a frase do servidor, e o pedido leva o que a tela mostrou.
  const juntar = tela('components', 'produtos', 'juntar-copias.tsx');
  usa(juntar, 'depoisDaReleitura(', 'o "Juntar" decide pela releitura');
  usa(juntar, 'comoDesfazer(', 'o "Para desfazer" sai da regra única');
  usa(juntar, 'textoDoUso(', 'os usos da cópia com a frase do servidor');
  usa(juntar, "'COPIA_EM_USO'", 'a recusa da cópia em uso mostra onde ela é usada');
  usa(juntar, "'SERVIDOR_DA_LOJA_ATRASADO'", 'a recusa do servidor da loja atrasado chega à pessoa');
  usa(juntar, "'JUNTAR_SO_NA_NUVEM'", 'a recusa do "Juntar" aberto pelo servidor da loja chega à pessoa e trava o botão');
  confere(
    backend('modules', 'produto', 'categorias-extras.ts').includes('app.dmsregem.com') &&
      /if \(ehServidorLocal\(\)\) return \{ code: 'JUNTAR_SO_NA_NUVEM'/.test(backend('modules', 'produto', 'produto.service.ts')),
    'o servidor da loja recusa o "Juntar" com o código e a frase que diz onde fazer',
  );
  const api = tela('lib', 'api.ts');
  confere(/juntarAoOriginal[\s\S]{0,400}esperado/.test(api), 'o pedido do "Juntar" leva o que a tela mostrou');

  // 10, 12 e 13) o "Também aparece em": a troca da principal, o "＋ cadastrar nova" e o teto, pelas regras puras.
  const tambem = tela('components', 'produtos', 'tambem-aparece-em.tsx');
  usa(tambem, 'aoTrocarPrincipal(', 'a troca da principal vai e volta sem perder a categoria');
  usa(tambem, 'acrescentarCategoriaNova(', 'o "＋ cadastrar nova" soma à lista de agora');
  usa(tambem, 'alternarCategoria(', 'marcar e desmarcar respeitam o teto');
  usa(tambem, 'MAX_CATEGORIAS_EXTRAS', 'a tela diz o teto');

  // 11) o excluir categoria diz o que o servidor faz.
  usa(tela('components', 'produtos', 'categorias-card.tsx'), 'fraseDeExcluirCategoria(', 'o excluir categoria com a frase da regra única');

  // 17) os banners oferecem também a categoria que só tem produto pelo "Também aparece em".
  usa(tela('components', 'delivery', 'config-panel.tsx'), 'categoriasDosBanners(', 'as categorias dos banners pela regra única');

  // 2ª revisão, 3) o "Reativar" é a ação própria e auditada; o PATCH genérico não aceita `ativo` (nem para inativar calado).
  const produtosTela = tela('app', 'produtos', 'page.tsx');
  usa(produtosTela, 'api.reativarProduto(', 'o "Reativar" vai pela ação própria e auditada');
  confere(!/atualizarProduto\([^)]*ativo/.test(produtosTela), 'o "Reativar" não passa pelo PATCH genérico');
  confere(/reativarProduto:[\s\S]{0,200}\/reativar`/.test(api), 'a API do "Reativar" chama a rota própria');
  confere(!/\bativo\?: boolean/.test(backend('modules', 'produto', 'dto', 'update-produto.dto.ts')), 'o PATCH do produto não aceita `ativo`');

  // 2ª revisão, 4) a Gestão do catálogo só com o que vende: o inativo fora da lista e da contagem, com a frase.
  usa(catalogo, 'produtosQueVendem(', 'a Gestão do catálogo tira o produto inativo da lista');
  usa(catalogo, 'fraseDosInativos(', 'a Gestão do catálogo diz quantos inativos ficaram de fora');
  confere(!/total=\{produtos\.length\}/.test(catalogo) && !/Produtos · \$\{produtos\.length\}/.test(catalogo), 'a contagem da Gestão do catálogo é só do que vende');

  // 2ª revisão, 5) a troca da principal compara com a principal SALVA, que a tela lê do servidor.
  usa(tambem, 'principalSalva', 'o "Também aparece em" recebe a principal salva');
  usa(produtosTela, 'setPrincipalLida(p.categoriaId', 'a tela guarda a principal salva ao abrir o produto');
  assert.deepEqual(faltas, [],`as telas sem a regra única:\n  - ${faltas.join('\n  - ')}`);
});

// ── 6) a Gestão do catálogo só com o que vende (2ª revisão, 4) ──
parte('6) a Gestão do catálogo só com o que vende', () => {
  const ps = [
    { id: 'a', ativo: true },
    { id: 'b', ativo: false },
    { id: 'c' },
    { id: 'd', ativo: null },
    // 3ª revisão: o inativo ainda marcado num app FICA — o app pode vendê-lo, e a pausa dele é por aqui.
    { id: 'e', ativo: false, noIfood: true },
    { id: 'f', ativo: false, na99: true },
  ];
  const r = L.produtosQueVendem(ps);
  // Só o `false` exato é inativo (o que não veio é ativo — como `p.ativo !== false` do servidor e do Cadastros).
  assert.deepEqual(r.lista.map((p) => p.id), ['a', 'c', 'd', 'e', 'f']);
  assert.equal(r.inativos, 1);
  assert.equal(L.fraseDosInativos(0), null);
  // A frase diz só o que o filtro garante: fora do Regem (inativo) e de nenhum app (sem a marca).
  assert.equal(
    L.fraseDosInativos(1),
    '1 produto inativo não aparece aqui: ele não está no balcão, no cardápio digital, no iFood nem na 99. Está em Cadastros › Cardápio, com o "Reativar".',
  );
  assert.match(L.fraseDosInativos(3), /^3 produtos inativos não aparecem aqui: eles não estão/);
});

// ── 7) o "Ligar a um produto" não liga o inativo (3ª revisão, 2) — a mesma regra na tela e no servidor (V74) ──
parte('7) o "Ligar" não liga o inativo', () => {
  const tela = (...p) => readFileSync(join(aqui, '..', 'src', ...p), 'utf8');
  const apps = tela('lib', 'conferencia-apps.ts');
  const gaveta = tela('components', 'catalogo', 'conferencia-ligar.tsx');
  const srv = backend('modules', 'conferencia', 'conferencia.service.ts');
  assert.ok(/export const podeLigar = \(p[^)]*\): boolean => p\.ativo !== false;/.test(apps), 'a regra da tela: só o `false` exato é inativo');
  assert.ok(gaveta.includes('podeLigar(x)') && gaveta.includes('disabled={inativo}'), 'a gaveta marca o inativo e não deixa escolher');
  assert.ok(/escolhido && podeLigar\(x\)/.test(gaveta), 'o escolhido que ficou inativo não vale');
  const ligar = srv.slice(srv.indexOf('async ligar('), srv.indexOf('private previaVista('));
  assert.ok(ligar.includes('coalesce(ativo, true) as ativo') && ligar.includes("code: 'PRODUTO_INATIVO'"), 'o servidor recusa o inativo no "Ligar"');
  assert.ok(srv.includes('coalesce(t.ativo, true)'), 'a mesma regra do "Marcar pelo código"');
  assert.ok(apps.includes('Cadastros › Cardápio ("Reativar")') && ligar.includes('Cadastros › Cardápio, "Reativar"'), 'a tela e o servidor apontam o mesmo lugar');
});

assert.deepEqual(falhas, [], `check:varias-categorias — falhou:\n  - ${falhas.join('\n  - ')}`);
console.log('check:varias-categorias ok');
