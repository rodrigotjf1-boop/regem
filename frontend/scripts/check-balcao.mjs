// Confere as regras puras da venda do balcão (`src/lib/balcao.ts`): leitura de valor digitado,
// divisão da conta em centavos (por pessoas e por item, com taxa de serviço), notas sugeridas e a
// busca de produto. O frontend não tem runner de testes: este script transpila o arquivo com o
// TypeScript do projeto e roda asserts do Node.
// Uso: npm run check:balcao
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'lib');
const tmp = mkdtempSync(join(tmpdir(), 'check-balcao-'));
writeFileSync(
  join(tmp, 'balcao.mjs'),
  ts.transpileModule(readFileSync(join(raiz, 'balcao.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const b = await import(pathToFileURL(join(tmp, 'balcao.mjs')).href);

let n = 0;
// O texto de um arquivo com o fim de linha do Linux: o Windows guarda com CRLF e as fatias por "\n  }\n" passariam do fim.
const lerSemCRLF = (arq) => readFileSync(arq, 'utf8').split('\r\n').join('\n');
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const soma = (v) => v.reduce((a, x) => a + Math.round(x * 100), 0);

try {
  caso('valor digitado: inteiro, vírgula, milhar com ponto e lixo', () => {
    assert.equal(b.valorDigitado('50'), 50);
    assert.equal(b.valorDigitado('50,5'), 50.5);
    assert.equal(b.valorDigitado('1.250,00'), 1250);
    assert.equal(b.valorDigitado('12.34'), 12.34); // ponto sem vírgula = decimal (campo type=number)
    assert.equal(b.valorDigitado(''), 0);
    assert.equal(b.valorDigitado('abc'), 0);
    assert.equal(b.valorDigitado('-5'), 0);
    assert.equal(b.valorDigitado(null), 0);
  });

  caso('partes iguais: o centavo que sobra fica com as primeiras e a soma fecha', () => {
    assert.deepEqual(b.partesIguais(100, 3), [33.34, 33.33, 33.33]);
    assert.deepEqual(b.partesIguais(105.6, 3), [35.2, 35.2, 35.2]);
    assert.deepEqual(b.partesIguais(0.05, 3), [0.02, 0.02, 0.01]);
    assert.deepEqual(b.partesIguais(82, 1), [82]);
    for (const [total, pessoas] of [[82, 7], [19.99, 6], [1234.57, 9], [0.01, 4]]) assert.equal(soma(b.partesIguais(total, pessoas)), Math.round(total * 100), `${total}/${pessoas}`);
  });

  caso('por item: cada pessoa paga o que consumiu; "todos" divide a linha por igual', () => {
    assert.deepEqual(b.partesPorItem([68, 18], [0, 1], 2), [68, 18]);
    assert.deepEqual(b.partesPorItem([68, 18], [null, null], 2), [43, 43]);
    assert.deepEqual(b.partesPorItem([10, 10, 5], [0, 0, null], 3), [21.67, 1.67, 1.66]);
    // dono fora da faixa (a pessoa foi tirada da divisão) volta a ser "todos"
    assert.deepEqual(b.partesPorItem([30], [5], 3), [10, 10, 10]);
  });

  caso('por item com taxa de serviço: proporcional, e a soma fecha em linhas + serviço', () => {
    assert.deepEqual(b.partesPorItem([68, 18], [0, 1], 2, 8.6), [74.8, 19.8]);
    const p = b.partesPorItem([10, 10, 10], [0, 1, 2], 3, 0.02); // 2 centavos para 3 iguais
    assert.equal(soma(p), 3002);
    assert.equal(Math.max(...p) - Math.min(...p) <= 0.011, true);
    for (const servico of [0.01, 3.33, 12.07]) assert.equal(soma(b.partesPorItem([19.9, 7.5, 33.33], [0, null, 2], 3, servico)), 6073 + Math.round(servico * 100));
    assert.deepEqual(b.partesPorItem([], [], 2, 5), [0, 0]); // sem itens não há a quem cobrar a taxa
  });

  caso('notas sugeridas: sempre cobrem o total, sem repetir, no máximo 4', () => {
    assert.deepEqual(b.notasSugeridas(82), [85, 90, 100, 200]);
    assert.deepEqual(b.notasSugeridas(4), [5, 10, 20, 50]);
    assert.deepEqual(b.notasSugeridas(100), [100, 200]);
    assert.deepEqual(b.notasSugeridas(0), []);
    for (const t of [0.5, 17.3, 250, 999.99]) assert.equal(b.notasSugeridas(t).every((x) => x >= t), true);
  });

  const PRODUTOS = [
    { nome: 'X-Bacon', codigo: '103' },
    { nome: 'X-Burger', codigo: '101' },
    { nome: 'Combo X-Burger', codigo: '501' },
    { nome: 'Água mineral', codigo: '303' },
    { nome: 'Suco natural de laranja', codigo: null },
    { nome: 'Açaí na tigela', codigo: '1010' },
  ];
  const nomes = (t) => b.buscarProdutos(PRODUTOS, t).map((p) => p.nome);

  caso('busca: código exato vem antes de tudo; depois começo do nome e começo do código', () => {
    assert.deepEqual(nomes('101'), ['X-Burger', 'Açaí na tigela']);
    assert.deepEqual(nomes('x-b'), ['X-Bacon', 'X-Burger', 'Combo X-Burger']);
    assert.deepEqual(nomes('10'), ['X-Bacon', 'X-Burger', 'Açaí na tigela']);
  });

  caso('busca: sem acento, sem hífen, pelas iniciais e pelo meio do nome', () => {
    assert.deepEqual(nomes('agua'), ['Água mineral']);
    assert.deepEqual(nomes('ACAI'), ['Açaí na tigela']);
    assert.deepEqual(nomes('xburger'), ['X-Burger', 'Combo X-Burger']);
    assert.deepEqual(nomes('sn'), ['Suco natural de laranja']); // iniciais: s·n·d·l
    assert.deepEqual(nomes('laranja'), ['Suco natural de laranja']);
    assert.deepEqual(nomes('   '), []);
    assert.deepEqual(nomes('pizza'), []);
    assert.equal(b.buscarProdutos(PRODUTOS, 'a', 2).length, 2); // respeita o limite
  });

  caso('linha do pedido: a ordem dos adicionais não cria outra linha; a observação cria', () => {
    const base = { produtoId: 'p1', variacaoId: 'v1' };
    assert.equal(b.chaveDoItem({ ...base, complementos: ['a', 'b', 'a'] }), b.chaveDoItem({ ...base, complementos: ['b', 'a', 'a'] }));
    assert.notEqual(b.chaveDoItem({ ...base, complementos: ['a'] }), b.chaveDoItem({ ...base, complementos: ['a', 'a'] }));
    assert.notEqual(b.chaveDoItem(base), b.chaveDoItem({ ...base, observacao: 'sem sal' }));
    assert.equal(b.chaveDoItem({ produtoId: 'p1' }), b.chaveDoItem({ produtoId: 'p1', variacaoId: null, complementos: [], observacao: undefined }));
  });

  // Sem o "Todos" (pedido do dono, 16/11/2026): abre na 1ª categoria com produto, na ordem da tela.
  const TOPO = [{ id: 'porcoes' }, { id: 'burger' }, { id: 'bebidas' }, { id: 'vazia' }];
  const TODAS = [...TOPO, { id: 'refri', parentId: 'bebidas' }, { id: 'lata', parentId: 'refri' }];
  const PRODS = [{ categoriaId: 'burger' }, { categoriaId: 'lata' }, { categoriaId: 'porcoes' }];

  caso('categoria do balcão: sem escolha, a 1ª categoria (na ordem da tela) que tem produto', () => {
    assert.equal(b.categoriasDoBalcao(TOPO, TODAS, PRODS, '').atual, 'porcoes');
    // a 1ª da ordem pessoal sem produto é pulada
    assert.equal(b.categoriasDoBalcao([{ id: 'vazia' }, ...TOPO], TODAS, PRODS, '').atual, 'porcoes');
    assert.equal(b.categoriasDoBalcao([{ id: 'bebidas' }, { id: 'burger' }], TODAS, PRODS, '').atual, 'bebidas');
  });

  caso('categoria do balcão: a escolhida vale enquanto existir (mesmo vazia); a que sumiu volta para a 1ª', () => {
    assert.equal(b.categoriasDoBalcao(TOPO, TODAS, PRODS, 'burger').atual, 'burger');
    assert.equal(b.categoriasDoBalcao(TOPO, TODAS, PRODS, 'vazia').atual, 'vazia');
    assert.equal(b.categoriasDoBalcao(TOPO, TODAS, PRODS, 'apagada').atual, 'porcoes');
    // a subcategoria não é pílula: escolher o id dela também volta para a 1ª
    assert.equal(b.categoriasDoBalcao(TOPO, TODAS, PRODS, 'refri').atual, 'porcoes');
  });

  caso('categoria do balcão: o produto de subcategoria conta na categoria de cima; sem categoria vira a pílula própria', () => {
    const r = b.categoriasDoBalcao(TOPO, TODAS, PRODS, '');
    assert.equal(r.topoDe('lata'), 'bebidas');
    assert.equal(r.topoDe('refri'), 'bebidas');
    assert.equal(r.topoDe('burger'), 'burger');
    assert.equal(r.semCategoria, false);
    const comSolto = [...PRODS, { categoriaId: null }, { categoriaId: 'apagada' }];
    const s = b.categoriasDoBalcao(TOPO, TODAS, comSolto, b.SEM_CATEGORIA);
    assert.equal(s.semCategoria, true);
    assert.equal(s.atual, b.SEM_CATEGORIA);
    assert.equal(s.topoDe(null), b.SEM_CATEGORIA);
    assert.equal(s.topoDe('apagada'), b.SEM_CATEGORIA);
    // só produtos soltos: abre em "Sem categoria"; sem a pílula, escolher "Sem categoria" volta para a 1ª
    assert.equal(b.categoriasDoBalcao(TOPO, TODAS, [{ categoriaId: null }], '').atual, b.SEM_CATEGORIA);
    assert.equal(b.categoriasDoBalcao(TOPO, TODAS, PRODS, b.SEM_CATEGORIA).atual, 'porcoes');
  });

  caso('categoria do balcão: sem produto nenhum, a 1ª categoria; sem categoria nenhuma, vazio (mostra tudo)', () => {
    assert.equal(b.categoriasDoBalcao(TOPO, TODAS, [], '').atual, 'porcoes');
    assert.equal(b.categoriasDoBalcao([], [], [{ categoriaId: null }], '').atual, b.SEM_CATEGORIA);
    assert.equal(b.categoriasDoBalcao([], [], [], '').atual, '');
    // pai em laço (dado torto) não trava
    assert.equal(b.categoriasDoBalcao(TOPO, [{ id: 'x', parentId: 'y' }, { id: 'y', parentId: 'x' }], [{ categoriaId: 'x' }], '').atual, b.SEM_CATEGORIA);
  });

  // "TAMBÉM APARECE EM" (mig 610): o mesmo produto em mais de uma categoria, com um código só.
  caso('também aparece em: o produto conta na pílula de cada categoria dele; a extra desconhecida não abre "Sem categoria"', () => {
    // Só o Milk-shake, principal em Bebidas (subcategoria Lata) e também em Porções: as duas pílulas têm produto.
    const r = b.categoriasDoBalcao(TOPO, TODAS, [{ categoriaId: 'lata', categoriasExtras: ['porcoes'] }], '');
    assert.equal(r.atual, 'porcoes');
    const soNaExtra = b.categoriasDoBalcao([{ id: 'burger' }, { id: 'bebidas' }], TODAS, [{ categoriaId: 'porcoes', categoriasExtras: ['bebidas'] }], '');
    assert.equal(soNaExtra.atual, 'bebidas'); // antes: "Sem categoria" — a extra não contava
    const desconhecida = b.categoriasDoBalcao(TOPO, TODAS, [{ categoriaId: 'burger', categoriasExtras: ['apagada'] }], '');
    assert.equal(desconhecida.semCategoria, false);
  });

  caso('também aparece em: a grade põe o MESMO produto no grupo de cada categoria, sem repetir no mesmo grupo', () => {
    const nomes = new Map([['bebidas', 'Bebidas'], ['sobremesas', 'Sobremesas'], ['burger', 'Burger']]);
    const shake = { id: 'p1', categoriaId: 'bebidas', categoriasExtras: ['sobremesas', 'bebidas', 'sobremesas'] };
    const suco = { id: 'p2', categoriaId: 'bebidas' };
    const tudo = b.gruposPorCategoria([shake, suco], nomes, () => true);
    assert.deepEqual(tudo.map((g) => [g.nome, g.itens.map((p) => p.id)]), [['Bebidas', ['p1', 'p2']], ['Sobremesas', ['p1']]]);
    assert.equal(tudo[1].itens[0], shake); // o mesmo objeto: a venda é dele (mesmo id, código e preço)
    // A pílula Sobremesas mostra só o grupo dela — com o shake.
    const naPilula = b.gruposPorCategoria([shake, suco], nomes, (c) => c === 'sobremesas');
    assert.deepEqual(naPilula.map((g) => [g.nome, g.itens.map((p) => p.id)]), [['Sobremesas', ['p1']]]);
    // A extra que a tela não conhece não abre grupo; a principal desconhecida continua indo para "Sem categoria".
    const torto = b.gruposPorCategoria([{ id: 'p3', categoriaId: null, categoriasExtras: ['fantasma'] }], nomes, () => true);
    assert.deepEqual(torto.map((g) => [g.nome, g.itens.map((p) => p.id)]), [['Sem categoria', ['p3']]]);
    // Sem "Também aparece em": exatamente como antes (um grupo por principal, na ordem dos produtos).
    assert.deepEqual(
      b.gruposPorCategoria([suco, { id: 'p4', categoriaId: 'burger' }], nomes, () => true).map((g) => g.nome),
      ['Bebidas', 'Burger'],
    );
  });


  // O TOTEM EM DINHEIRO A PAGAR (pedido do dono, 16/11/2026): o ícone desde a chegada, o pronto e não pago primeiro.
  writeFileSync(
    join(tmp, 'totem-a-pagar.mjs'),
    ts.transpileModule(readFileSync(join(raiz, 'totem-a-pagar.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    }).outputText,
  );
  const tt = await import(pathToFileURL(join(tmp, 'totem-a-pagar.mjs')).href);
  const P = (id, o = {}) => ({ id, senha: id.toUpperCase(), clienteNome: null, total: 10, minutos: 1, status: 'novo', pronto: false, atrasado: false, ...o });

  caso('totem a pagar: a resposta do servidor (a nova e a antiga) vira a lista da tela', () => {
    const r = tt.lerTotemAPagar({ ativo: true, aposPagamento: false, minutos: 8, pedidos: [
      { id: 'a', senha: 'B12', total: '25.5', minutos: 9, status: 'pronto', pronto: true, atrasado: true },
      { id: 'b', senha: '', total: 10, minutos: 2 },
      { senha: 'sem id' },
    ] });
    assert.equal(r.aposPagamento, false);
    assert.equal(r.pedidos.length, 2); // o sem id não entra
    assert.deepEqual(r.pedidos[0], { id: 'a', senha: 'B12', clienteNome: null, total: 25.5, minutos: 9, status: 'pronto', pronto: true, atrasado: true });
    assert.equal(r.pedidos[1].senha, null); // senha vazia = sem senha
    // a letra da série, como no papel do cliente: a senha 12 do balcão é de outra pessoa
    const comLetra = tt.lerTotemAPagar({ ativo: true, minutos: 8, pedidos: [
      { id: 't', senha: '12', senhaPrefixo: 'T' }, { id: 'u', senha: '7', senhaPrefixo: null }, { id: 'v', senha: '', senhaPrefixo: 'T' },
    ] }).pedidos;
    assert.deepEqual(comLetra.map((p) => p.senha), ['T-12', '7', null]);
    assert.equal(tt.senhaDoTotem(comLetra[0]), 'Senha T-12');
    assert.equal(r.pedidos[1].status, 'novo'); // servidor antigo: sem status = esperando
    // servidor antigo: só "atrasado" pelos minutos; e com a loja fora do "após pagamento" (ativo falso), nada
    assert.equal(tt.lerTotemAPagar({ ativo: true, minutos: 8, pedidos: [{ id: 'c', minutos: 8 }] }).pedidos[0].atrasado, true);
    assert.deepEqual(tt.lerTotemAPagar({ ativo: false, pedidos: [{ id: 'x' }] }).pedidos, []);
    assert.deepEqual(tt.lerTotemAPagar(null), { pedidos: [], aposPagamento: null, minutos: 8 });
  });

  caso('totem a pagar: o resumo separa o pronto e não pago (urgente) do atrasado; a faixa chama o pronto primeiro', () => {
    const pronto = P('b1', { pronto: true, status: 'pronto', atrasado: true });
    const atrasado = P('b2', { atrasado: true, minutos: 12 });
    const novo = P('b3');
    const r = tt.resumoDoTotemAPagar([pronto, atrasado, novo]);
    assert.equal(r.total, 3);
    assert.deepEqual(r.prontos.map((p) => p.id), ['b1']);
    assert.deepEqual(r.atrasados.map((p) => p.id), ['b2']); // o pronto atrasado conta só como pronto
    assert.deepEqual(tt.textoDaFaixa(r, 8), { tom: 'urgente', texto: 'Senha B1 do totem está PRONTA e NÃO PAGA (dinheiro): cobre antes de entregar' });
    assert.match(tt.textoDaFaixa(tt.resumoDoTotemAPagar([pronto, P('b4', { pronto: true })]), 8).texto, /^2 pedidos do totem estão PRONTOS e NÃO PAGOS/);
    assert.deepEqual(tt.textoDaFaixa(tt.resumoDoTotemAPagar([atrasado, novo]), 8), { tom: 'atencao', texto: '1 pedido do totem espera pagamento em dinheiro há mais de 8 min' });
    assert.equal(tt.textoDaFaixa(tt.resumoDoTotemAPagar([novo]), 8), null); // só chegou: o ícone basta
    assert.equal(tt.rotuloDoIcone(r), 'Totem: 3 pedidos esperando pagamento em dinheiro, 1 pronto sem pagar. Abrir Retirada / Encomendas');
    assert.equal(tt.rotuloDoIcone(tt.resumoDoTotemAPagar([novo])), 'Totem: 1 pedido esperando pagamento em dinheiro. Abrir Retirada / Encomendas');
  });

  caso('totem a pagar: o bipe toca no pedido novo e quando um fica PRONTO, uma vez cada', () => {
    const vistos = new Set();
    const prontos = new Set();
    assert.equal(tt.precisaBipar(vistos, prontos, [P('a')]), true); // chegou
    assert.equal(tt.precisaBipar(vistos, prontos, [P('a')]), false); // o mesmo de novo
    assert.equal(tt.precisaBipar(vistos, prontos, [P('a', { pronto: true })]), true); // ficou pronto sem pagar
    assert.equal(tt.precisaBipar(vistos, prontos, [P('a', { pronto: true })]), false);
    assert.equal(tt.precisaBipar(vistos, prontos, [P('a', { pronto: true }), P('b')]), true); // outro chegou
    assert.equal(tt.precisaBipar(vistos, prontos, []), false); // pagaram todos: silêncio
  });

  caso('totem a pagar: o ícone e a faixa só nas telas do PDV', () => {
    for (const p of ['/pdv', '/pdv/retirada', '/mesas', '/mesas/3']) assert.equal(tt.naTelaDoTotem(p), true, p);
    for (const p of ['/', '/delivery', '/pdvx', '/painel', '/cupons']) assert.equal(tt.naTelaDoTotem(p), false, p);
  });

  // A ETAPA (pedido do dono, 17/11/2026: "com o máximo 1, consegui escolher as duas batatas"): a regra do cardápio digital.
  writeFileSync(
    join(tmp, 'adicionais.mjs'),
    ts.transpileModule(readFileSync(join(raiz, 'adicionais.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    }).outputText,
  );
  const ad = await import(pathToFileURL(join(tmp, 'adicionais.mjs')).href);
  const BATATA = { max: 1, obrigatorio: true, opcoes: [{ id: 'media' }, { id: 'grande' }] };
  const MOLHOS = { max: 2, opcoes: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] };
  const LIVRE = { max: null, opcoes: [{ id: 'l1' }, { id: 'l2' }] };

  caso('etapa "até 1": a outra opção TROCA a escolha (rádio); a marcada desmarca; as outras etapas ficam', () => {
    assert.deepEqual(ad.alternarOpcao(BATATA, ['m1'], 'media'), ['m1', 'media']);
    assert.deepEqual(ad.alternarOpcao(BATATA, ['m1', 'media'], 'grande'), ['m1', 'grande']); // nunca as duas
    assert.deepEqual(ad.alternarOpcao(BATATA, ['grande'], 'grande'), []); // tocar na marcada desmarca
  });

  caso('etapa "até 2": trava no limite (a lista volta igual); sem limite (vazio ou 0) aceita todas', () => {
    assert.deepEqual(ad.alternarOpcao(MOLHOS, ['m1', 'm2'], 'm3'), ['m1', 'm2']);
    assert.deepEqual(ad.alternarOpcao(MOLHOS, ['m1', 'm2'], 'm1'), ['m2']);
    assert.deepEqual(ad.alternarOpcao(LIVRE, ['l1'], 'l2'), ['l1', 'l2']);
    assert.deepEqual(ad.alternarOpcao({ ...LIVRE, max: 0 }, ['l1'], 'l2'), ['l1', 'l2']);
    assert.equal(ad.maximoDaEtapa({ max: '2' }), 2);
  });

  caso('etapa obrigatória: o "Adicionar" espera a primeira que falta, na ordem da tela; o mínimo vale', () => {
    assert.equal(ad.etapaQueFalta([MOLHOS, BATATA], ['m1'])?.opcoes[0].id, 'media'); // a batata falta
    assert.equal(ad.etapaQueFalta([MOLHOS, BATATA], ['grande']), null);
    assert.equal(ad.etapaObrigatoria({ min: 2 }), true);
    assert.equal(ad.etapaCompleta({ min: 2, opcoes: [{ id: 'a' }, { id: 'b' }] }, ['a']), false);
    assert.equal(ad.etapaCompleta({ min: 2, opcoes: [{ id: 'a' }, { id: 'b' }] }, ['a', 'b']), true);
    assert.equal(ad.etapaObrigatoria(MOLHOS), false);
  });

  caso('TEF: a forma da maquininha é a escolhida (FIN-R1-05: o débito saía como crédito)', () => {
    assert.equal(b.formaDaMaquininha('debito'), 'debito');
    assert.equal(b.formaDaMaquininha('pix'), 'pix');
    assert.equal(b.formaDaMaquininha('credito'), 'credito');
    assert.equal(b.formaDaMaquininha(undefined), 'credito');
  });

  caso('TEF: a nova tentativa da mesma venda não cobra de novo (FIN-R1-04)', () => {
    const aprovada = { id: 'tef-1', parte: 0, centavos: 4590, formaId: 'f-debito', situacao: 'aprovado' };
    const debito = (centavos = 4590) => [{ formaId: 'f-debito', centavos, eletronica: true }];
    assert.deepEqual(b.planoDaMaquininha([], debito()), { tipo: 'seguir', usar: [null] }); // cobra
    assert.deepEqual(b.planoDaMaquininha([aprovada], debito()), { tipo: 'seguir', usar: [aprovada] }); // reusa, não cobra de novo
    assert.equal(b.planoDaMaquininha([aprovada], debito(5090)).tipo, 'bloquear'); // mexeu no carrinho depois de aprovar
    assert.equal(b.planoDaMaquininha([aprovada], [{ formaId: 'f-credito', centavos: 4590, eletronica: true }]).tipo, 'bloquear'); // trocou a forma
  });

  caso('FIN-R2-10: com o débito APROVADO, trocar para dinheiro ou dividir a conta para a venda (antes, o débito ficava sem venda)', () => {
    const aprovada = { id: 't1', parte: 0, centavos: 4590, formaId: 'f-debito', situacao: 'aprovado' };
    const r = b.planoDaMaquininha([aprovada], [{ formaId: 'f-dinheiro', centavos: 4590, eletronica: false }]);
    assert.equal(r.tipo, 'bloquear');
    assert.match(r.motivo, /APROVADO na maquininha/);
    const dividida = [{ formaId: 'f-debito', centavos: 2590, eletronica: true }, { formaId: 'f-dinheiro', centavos: 2000, eletronica: false }];
    assert.equal(b.planoDaMaquininha([aprovada], dividida).tipo, 'bloquear');
  });

  caso('FIN-R2-25: um pagamento sem resposta conferida (a espera acabou sem rede) para a venda até conferir', () => {
    const incerta = { id: 't2', parte: 0, centavos: 4590, formaId: 'f-debito', situacao: 'desconhecida' };
    const r = b.planoDaMaquininha([incerta], [{ formaId: 'f-debito', centavos: 4590, eletronica: true }]);
    assert.equal(r.tipo, 'bloquear');
    assert.match(r.motivo, /sem resposta conferida/);
  });

  caso('TEF na venda dividida (decisão do dono): cada parte eletrônica tem a sua cobrança; a aprovada é reusada na MESMA parte', () => {
    const partes = [
      { formaId: 'f-credito', centavos: 3000, eletronica: true },
      { formaId: 'f-debito', centavos: 1590, eletronica: true },
      { formaId: 'f-dinheiro', centavos: 1000, eletronica: false },
    ];
    assert.deepEqual(b.planoDaMaquininha([], partes), { tipo: 'seguir', usar: [null, null, null] });
    const segunda = { id: 't3', parte: 1, centavos: 1590, formaId: 'f-debito', situacao: 'aprovado' };
    assert.deepEqual(b.planoDaMaquininha([segunda], partes), { tipo: 'seguir', usar: [null, segunda, null] });
    // A mesma aprovação numa posição que mudou (outra parte com outro valor) para a venda.
    assert.equal(b.planoDaMaquininha([{ ...segunda, parte: 0 }], partes).tipo, 'bloquear');
    assert.equal(b.vaiAMaquininha('debito') && b.vaiAMaquininha('pix') && b.vaiAMaquininha('credito'), true);
    assert.equal(b.vaiAMaquininha('dinheiro') || b.vaiAMaquininha('vale') || b.vaiAMaquininha(undefined), false);
  });

  // FIN-R3-01 (auditoria do Financeiro, rodada 3): a resposta da CRIAÇÃO da cobrança se perdeu. A cobrança entra na lista do
  // PDV ANTES da requisição, só com a chave; a nova tentativa confere por ela (sem criar) em vez de criar outra.
  {
    const chave = b.chaveDaCobranca('3f1c-venda', 0, 'a1b2c3d4');
    assert.equal(chave, '3f1c-venda:p0:a1b2c3d4');
    assert.notEqual(b.chaveDaCobranca('3f1c-venda', 1, 'a1b2c3d4'), chave); // outra parte, outra chave
    const semResposta = { id: '', chave, parte: 0, centavos: 4590, formaId: 'f-debito', situacao: 'desconhecida' };
    const lidas = [];
    const porId = async (id) => (lidas.push(`id:${id}`), null);
    // O servidor recebeu a criação e a maquininha APROVOU: a nova tentativa reusa (não cria a segunda cobrança).
    const achou = await b.conferirCobrancasDaVenda([semResposta], porId, async (k) => (lidas.push(`chave:${k}`), { cobranca: { id: 't-9', status: 'aprovado' } }));
    assert.deepEqual(achou, [{ ...semResposta, id: 't-9', situacao: 'aprovado' }]);
    assert.deepEqual(lidas, [`chave:${chave}`]);
    assert.deepEqual(b.planoDaMaquininha(achou, [{ formaId: 'f-debito', centavos: 4590, eletronica: true }]), { tipo: 'seguir', usar: [achou[0]] });
    // Recebeu e ainda está na maquininha: a venda para até conferir (nada de cobrar outra vez).
    const naMaquininha = await b.conferirCobrancasDaVenda([semResposta], porId, async () => ({ cobranca: { id: 't-9', status: 'processando' } }));
    assert.equal(b.planoDaMaquininha(naMaquininha, [{ formaId: 'f-debito', centavos: 4590, eletronica: true }]).tipo, 'bloquear');
    // A criação não chegou ao servidor: nada foi à maquininha — sai da lista e a parte é cobrada de novo.
    assert.deepEqual(await b.conferirCobrancasDaVenda([semResposta], porId, async () => ({ cobranca: null })), []);
    // Não deu para perguntar (rede): fica sem resposta conferida e a venda para.
    const semRede = await b.conferirCobrancasDaVenda([semResposta], porId, async () => { throw new Error('fetch failed'); });
    assert.deepEqual(semRede, [semResposta]);
    assert.equal(b.planoDaMaquininha(semRede, [{ formaId: 'f-debito', centavos: 4590, eletronica: true }]).tipo, 'bloquear');
    // A recusada sai; a com id segue conferida pelo id, como antes.
    assert.deepEqual(await b.conferirCobrancasDaVenda([semResposta], porId, async () => ({ cobranca: { id: 't-9', status: 'negado' } })), []);
    const comId = { id: 't-1', parte: 0, centavos: 4590, formaId: 'f-debito', situacao: 'desconhecida' };
    assert.deepEqual(await b.conferirCobrancasDaVenda([comId], async () => ({ id: 't-1', status: 'aprovado' }), async () => { throw new Error('não deveria'); }), [{ ...comId, situacao: 'aprovado' }]);
    n++;
    console.log('  ✓ TEF: a resposta da criação se perdeu — a nova tentativa confere pela chave e não cria outra cobrança (FIN-R3-01)');
  }

  // E a página do PDV põe a cobrança na lista ANTES de criar, com a chave, e confere pela função acima.
  {
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    const i = pagina.indexOf('async function cobrarTef(');
    const corpo = pagina.slice(i, pagina.indexOf('\n  }\n', i));
    assert.ok(i >= 0, 'pdv/page.tsx: não achei cobrarTef');
    assert.ok(corpo.indexOf('tefRef.current = [...tefRef.current') >= 0 && corpo.indexOf('tefRef.current = [...tefRef.current') < corpo.indexOf('api.tefCriar('), 'a cobrança entra na lista ANTES de criar');
    assert.match(corpo, /chave\b/);
    assert.match(pagina, /conferirCobrancasDaVenda\(/);
    n++;
    console.log('  ✓ TEF: o PDV guarda a cobrança com a chave antes da primeira requisição (FIN-R3-01)');
  }

  // FIN-R4-01 (auditoria do Financeiro, rodada 4): guardar o pedido (F8) ou trocar de pedido durante a espera da maquininha
  // limpava a chave da venda — a aprovação virava DUAS vendas. O recebimento em curso trava os dois (pelo clique e pelo
  // teclado, antes e depois da resposta do pinpad, até a venda terminar), e a chave e os itens ficam fixados no início.
  {
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    const corpo = (inicio) => {
      const i = pagina.indexOf(inicio);
      assert.ok(i >= 0, `pdv/page.tsx: não achei "${inicio}"`);
      return pagina.slice(i, pagina.indexOf('\n  }\n', i));
    };
    const fin = corpo('async function finalizar(');
    assert.match(fin, /recebendoRef\.current = true;/, 'o recebimento não se marca em curso');
    assert.match(fin, /const fixo = \{ chave: chaveRef\.current, itens: carrinho[,}\s]/, 'a chave e os itens não são fixados no início');
    assert.match(fin, /finally \{\s*recebendoRef\.current = false;/, 'o fim do recebimento não destrava');
    assert.match(fin, /cobrarTef\(fixo\.chave,/, 'a cobrança não usa a chave fixada');
    assert.match(fin, /enviarVenda\([\s\S]*?tefIds,\s*fixo,?\s*(opcoes\?\.senhaGestor,?\s*)?\)/, 'a venda não usa a chave e os itens fixados');
    // Guardar (o F8 chama `emEspera` pelo `acoes.current`), trocar e descartar começam pela trava.
    assert.match(corpo('function emEspera('), /^function emEspera\(\) \{\s*if \(recebimentoEmCurso\(\)\) return;/);
    assert.match(corpo('function voltarAo('), /^function voltarAo\(p: PedidoGuardado\) \{\s*if \(recebimentoEmCurso\(\)\) return;/);
    assert.match(pagina, /ev\.key === 'F8'\) \{\s*ev\.preventDefault\(\);\s*acoes\.current\.emEspera\(\);/, 'o F8 não passa pelo emEspera');
    assert.match(pagina, /setDescartando\(false\);\s*if \(recebimentoEmCurso\(\)\) return;/, 'descartar no meio do recebimento');
    const envio = corpo('async function enviarVenda(');
    assert.match(envio, /idempotencyKey: fixo\.chave/);
    assert.match(envio, /itens: fixo\.itens\.map/);
    assert.match(envio, /tefPagamentoIds: tefPagIds/, 'as aprovações não vão na própria venda');
    assert.doesNotMatch(corpo('async function cobrarTef('), /chaveRef\.current =/, 'a cobrança troca a chave da venda');
    n++;
    console.log('  ✓ FIN-R4-01: recebimento em curso trava guardar/trocar/descartar; chave e itens fixados; aprovação vai na venda');
  }

  // FIN-R5-01/02/03 (auditoria do Financeiro, rodada 5): o PDV lê o TEF da LOJA do terminal; cada parte eletrônica leva a sua
  // aprovação; o 409 "a maquininha está ligada" relê e cobra pela maquininha (uma vez); o 409 "o preço mudou" atualiza os preços.
  {
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    assert.doesNotMatch(pagina, /api\.tefConfig\(\)/, 'o PDV ainda lê o TEF da rede (FIN-R5-02)');
    assert.equal((pagina.match(/api\.tefConfigDoPdv\(\)/g) ?? []).length >= 2, true, 'o PDV não lê o TEF da loja do terminal (FIN-R5-02)');
    const i = pagina.indexOf('async function finalizar(');
    const fin = pagina.slice(i, pagina.indexOf('\n  }\n', i));
    assert.match(fin, /tefPagamentoId: idsPorParte\[i\]/, 'a parte eletrônica não leva a sua aprovação (FIN-R5-01)');
    assert.match(fin, /code === 'TEF_EXIGE_MAQUININHA' && !jaRepetiuPelaMaquininha\.current/, 'o 409 da maquininha ligada não relê (FIN-R5-03)');
    assert.match(fin, /acoes\.current\.finalizar\(pagamentos\)/, 'o 409 da maquininha ligada não cobra pela maquininha (FIN-R5-03)');
    assert.match(fin, /code === 'VENDA_VALOR_MUDOU'/, 'o 409 do preço que mudou não atualiza os preços (FIN-R5-01)');
    assert.match(pagina, /jaRepetiuPelaMaquininha\.current = false;/, 'a nova tentativa não recomeça a cada pedido (FIN-R5-03)');
    n++;
    console.log('  ✓ FIN-R5: TEF da loja do terminal; aprovação por parte; o 409 da maquininha relê e cobra; o do preço atualiza');
  }

  // Rodada 6 (auditoria do Financeiro): a tela manda o total que mostrou (FIN-R5-01: o reajuste durante a cobrança não cai calado
  // no dinheiro); o TEF desligado depois de a tela abrir relê e recebe sem a maquininha (FIN-R5-03, o inverso); a espera da
  // maquininha mostra o valor DA PARCELA (FIN-R6-03).
  {
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    const corpo = (inicio) => {
      const i = pagina.indexOf(inicio);
      assert.ok(i >= 0, `pdv/page.tsx: não achei "${inicio}"`);
      return pagina.slice(i, pagina.indexOf('\n  }\n', i));
    };
    const fin = corpo('async function finalizar(');
    assert.match(fin, /const fixo = \{ chave: chaveRef\.current, itens: carrinho, totalCent: conta\.totalCentavos \}/, 'o total da tela não é fixado (FIN-R5-01)');
    assert.match(corpo('async function enviarVenda('), /totalCentavosDaTela: fixo\.totalCent/, 'a venda não manda o total da tela (FIN-R5-01)');
    assert.match(fin, /code === 'TEF_DESLIGADO'\) \{\s*const ativo = await api\.tefConfigDoPdv\(\)/, 'o TEF desligado não relê (FIN-R5-03)');
    assert.match(corpo('async function cobrarTef('), /setTefStatus\(\{ centavos: centavosDaParte \}\)/, 'a espera não guarda o valor da parcela (FIN-R6-03)');
    assert.match(pagina, /\{brl\(tefStatus\.centavos \/ 100\)\}/, 'a espera mostra o total da venda, não o da parcela (FIN-R6-03)');
    assert.doesNotMatch(pagina, /setTefStatus\('aguardando'\)/);
    n++;
    console.log('  ✓ Rodada 6: total da tela na venda; TEF desligado relê; a espera mostra o valor da parcela');
  }

  // Rodada 7 — FIN-R5-03 (reteste): R$ 20,00 aprovados na 1ª parcela e o TEF DESLIGADO antes de criar a 2ª (R$ 25,90). A releitura
  // marcava as duas partes como não eletrônicas e o plano recusava até a parcela aprovada; repetir igual seguia recusado. A
  // ELEGIBILIDADE da aprovação que existe (a MESMA parte, forma e valor) não depende da política de agora; a parte SEM cobrança
  // segue a política de agora (TEF desligado: sem a maquininha; ligado: cobrança nova). O que a página faz com o plano, parte a parte:
  caso('FIN-R5-03 (rodada 7): a parcela aprovada vale nas duas transições do TEF; a outra segue a política de agora', () => {
    const aprovada = { id: 'tef-20', parte: 0, centavos: 2000, formaId: 'f-debito', situacao: 'aprovado' };
    const partes = (tefLigado) => [
      { formaId: 'f-debito', centavos: 2000, eletronica: tefLigado },
      { formaId: 'f-credito', centavos: 2590, eletronica: tefLigado },
    ];
    const comoAPagina = (plano, ps) =>
      plano.tipo === 'bloquear' ? plano.tipo : ps.map((p, i) => (plano.usar[i] ? plano.usar[i].id : p.eletronica ? 'cobrar-na-maquininha' : 'sem-maquininha'));
    // Ligado → DESLIGADO depois da 1ª aprovação: a 1ª vai com a aprovação; a 2ª, sem a maquininha (antes: 'bloquear').
    assert.deepEqual(comoAPagina(b.planoDaMaquininha([aprovada], partes(false)), partes(false)), ['tef-20', 'sem-maquininha']);
    // Desligado → LIGADO (de novo) com a mesma aprovação: a 1ª reusa; a 2ª abre a cobrança dela.
    assert.deepEqual(comoAPagina(b.planoDaMaquininha([aprovada], partes(true)), partes(true)), ['tef-20', 'cobrar-na-maquininha']);
    // A elegibilidade continua presa à MESMA parte: outra forma, outro valor ou outra posição param a venda (ligado ou desligado).
    for (const ligado of [false, true]) {
      assert.equal(b.planoDaMaquininha([aprovada], [{ ...partes(ligado)[0], formaId: 'f-dinheiro' }, partes(ligado)[1]]).tipo, 'bloquear');
      assert.equal(b.planoDaMaquininha([aprovada], [{ ...partes(ligado)[0], centavos: 2590 }, partes(ligado)[1]]).tipo, 'bloquear');
      assert.equal(b.planoDaMaquininha([{ ...aprovada, parte: 1 }], partes(ligado)).tipo, 'bloquear');
      assert.equal(b.planoDaMaquininha([{ ...aprovada, situacao: 'desconhecida' }], partes(ligado)).tipo, 'bloquear');
    }
    // E a página usa a aprovação ANTES de olhar se a parte vai à maquininha (a ordem que faz a parcela aprovada valer desligado).
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    const i = pagina.indexOf('async function finalizar(');
    const fin = pagina.slice(i, pagina.indexOf('\n  }\n', i));
    const usa = fin.indexOf('const ja = plano.usar[i];');
    assert.ok(usa >= 0 && usa < fin.indexOf('if (!parte.eletronica) continue;'), 'a parte aprovada não é usada antes da política de agora (FIN-R5-03)');
  });

  // Rodada 8 — FIN-R5-03 (reteste): R$ 20,00 aprovados e o TEF desligado antes do crédito de R$ 25,90. Depois do 409 TEF_DESLIGADO,
  // a aba relia a configuração e o TEMPORIZADOR repetia a finalização: a 2ª parte pulava a cobrança e a venda era gravada com
  // R$ 25,90 sem aprovação ("Venda registrada"). Agora a mudança que RETIRA a cobrança não finaliza sozinha; com parte aprovada, a
  // parte de cartão/Pix sem a maquininha só segue com a confirmação do operador — a MESMA regra do servidor (V74): os mesmos casos
  // estão em `backend/src/modules/tef/partes-sem-maquininha.spec.ts`.
  caso('FIN-R5-03 (rodada 8): a parte que o TEF desligado deixou sem a maquininha só segue com a confirmação do operador', () => {
    const aprovada = { id: 'tef-20', parte: 0, centavos: 2000, formaId: 'f-debito', situacao: 'aprovado' };
    const partes = (ligado) => [
      { formaId: 'f-debito', centavos: 2000, eletronica: ligado },
      { formaId: 'f-credito', centavos: 2590, eletronica: ligado },
    ];
    const tipos = ['debito', 'credito'];
    // Ligado → DESLIGADO depois da 1ª aprovação: a 2ª (crédito) pede a confirmação.
    assert.deepEqual(b.partesSemMaquininhaParaConfirmar([aprovada, null], partes(false), tipos), [1]);
    // Ligado (de novo): a 2ª vai à maquininha — nada a confirmar.
    assert.deepEqual(b.partesSemMaquininhaParaConfirmar([aprovada, null], partes(true), tipos), []);
    // Sem parte aprovada (a loja sem TEF, ou nada cobrado ainda): o cartão sem maquininha é o recebimento de sempre.
    assert.deepEqual(b.partesSemMaquininhaParaConfirmar([null, null], partes(false), tipos), []);
    // O dinheiro (e o vale) nunca pede: não passaria pela maquininha de qualquer jeito.
    assert.deepEqual(b.partesSemMaquininhaParaConfirmar([aprovada, null], partes(false), ['debito', 'dinheiro']), []);
    // As duas partes aprovadas: nada a confirmar; o Pix sem maquininha numa venda com aprovação também pede.
    assert.deepEqual(b.partesSemMaquininhaParaConfirmar([aprovada, { ...aprovada, id: 'tef-25', parte: 1 }], partes(false), tipos), []);
    assert.deepEqual(b.partesSemMaquininhaParaConfirmar([aprovada, null, null], [...partes(false), { formaId: 'f-pix', centavos: 100, eletronica: false }], [...tipos, 'pix']), [1, 2]);

    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    const i = pagina.indexOf('async function finalizar(');
    const fin = pagina.slice(i, pagina.indexOf('\n  }\n', i));
    // O 409 TEF_DESLIGADO relê a configuração e NÃO repete a finalização (o temporizador gravava a parte sem cobrança).
    const desligado = fin.slice(fin.indexOf("if (code === 'TEF_DESLIGADO')"), fin.indexOf("if (code === 'VENDA_VALOR_MUDOU')"));
    assert.ok(desligado.length > 0, 'pdv/page.tsx: não achei o tratamento do TEF_DESLIGADO');
    assert.doesNotMatch(desligado, /finalizar\(/, 'o TEF desligado ainda repete a finalização sozinho (FIN-R5-03, rodada 8)');
    assert.match(desligado, /api\.tefConfigDoPdv\(\)/, 'o TEF desligado não relê a configuração');
    // A confirmação vem ANTES de qualquer cobrança e de enviar; relê o TEF antes de perguntar (se voltou, cobra).
    const pede = fin.indexOf('partesSemMaquininhaParaConfirmar(plano.usar, partes, tipos)');
    assert.ok(pede >= 0 && pede < fin.indexOf('for (const [i, parte] of partes.entries())'), 'a confirmação não vem antes da cobrança');
    assert.match(fin, /if \(semMaquininha\.length\) \{\s*const ativo = await api\.tefConfigDoPdv\(\)/, 'não relê o TEF antes de pedir a confirmação');
    assert.match(fin, /setForaDaMaquininha\(\{\s*modo: 'confirmar'/, 'não abre o diálogo da confirmação');
    // Só a parte confirmada leva a marca (rodada 9: a marca guardada da venda); a repetição pelo TEF ligado não vale para ela.
    assert.match(fin, /fora\[i\] && !idsPorParte\[i\] \? \{ recebidoForaDaMaquininha: true \}/, 'a marca não vai só na parte confirmada');
    assert.match(fin, /code === 'TEF_EXIGE_MAQUININHA' && !jaRepetiuPelaMaquininha\.current && !marcasNesta\.length/, 'a confirmação vira cobrança sozinha');
    // O diálogo: "Recebi por outro meio" é a única porta que GRAVA a marca.
    assert.equal((pagina.match(/\.\.\.d\.marcas\]/g) ?? []).length, 1, 'a marca nasce em outro lugar além do diálogo');
  });

  // Rodada 9 — FIN-R5-03 (reteste): R$ 20,00 aprovados, o TEF desligado, o operador recebe R$ 25,90 POR FORA e, com o diálogo aberto, o
  // gerente RELIGA o TEF. O servidor recusava a confirmação (TEF_EXIGE_MAQUININHA), a tela fechava o diálogo e PERDIA a confirmação; o
  // "Receber" seguinte relia o TEF ligado e cobrava R$ 25,90 DE NOVO na maquininha (R$ 71,80 por R$ 45,90). Agora a confirmação fica
  // guardada (chave da venda, parte, forma e valor; na sessão da aba — V149), a parte fica BLOQUEADA para cobrança e só sai por decisão
  // explícita: "Já recebi por fora" (senha do gestor, a mesma régua do servidor — V74) ou "Não recebi — cobrar na maquininha".
  // Os casos de `partesForaQuePedemGestor` são os do servidor (`backend/src/modules/tef/partes-sem-maquininha.spec.ts`).
  caso('FIN-R5-03 (rodada 9): a parte recebida por fora fica bloqueada para cobrança com o TEF religado; só sai por decisão explícita', () => {
    const marca = { chave: 'venda-1', parte: 1, formaId: 'f-credito', centavos: 2590 };
    const aprovada = { id: 'tef-20', parte: 0, centavos: 2000, formaId: 'f-debito', situacao: 'aprovado' };
    const partes = (ligado) => [
      { formaId: 'f-debito', centavos: 2000, eletronica: ligado },
      { formaId: 'f-credito', centavos: 2590, eletronica: ligado },
    ];
    const tipos = ['debito', 'credito'];
    // O que a página faz com o pagamento, parte a parte (a mesma ordem do `finalizar`).
    const comoAPagina = (marcas, ligado, cobrancas = [aprovada]) => {
      const pf = b.planoDoRecebidoFora(marcas, partes(ligado));
      if (pf.tipo === 'bloquear') return 'desfazer-ou-receber-igual';
      const ps = partes(ligado).map((p, i) => (pf.fora[i] ? { ...p, eletronica: false } : p));
      const plano = b.planoDaMaquininha(cobrancas, ps);
      if (plano.tipo === 'bloquear') return 'bloquear';
      if (b.partesSemMaquininhaParaConfirmar(plano.usar, ps, tipos).filter((i) => !pf.fora[i]).length) return 'confirmar';
      if (b.partesForaQuePedemGestor(pf.fora, tipos, plano.usar, ligado).length) return 'senha-do-gestor';
      return ps.map((p, i) => (plano.usar[i] ? plano.usar[i].id : pf.fora[i] ? 'recebido-por-fora' : p.eletronica ? 'cobrar-na-maquininha' : 'sem-maquininha'));
    };
    // O aceite: religar o TEF DEPOIS do recebimento por fora e clicar Receber de novo — ZERO cobranças de R$ 25,90: a tela pede a senha.
    assert.equal(comoAPagina([marca], true), 'senha-do-gestor');
    // Controles: TEF desligado até o fim (R$ 20 na maquininha + R$ 25,90 por fora); TEF sempre ligado (as duas na maquininha); religar
    // ANTES de receber por fora (sem marca: a 2ª vai à maquininha — R$ 45,90 no total).
    assert.deepEqual(comoAPagina([marca], false), ['tef-20', 'recebido-por-fora']);
    assert.deepEqual(comoAPagina([], true, []), ['cobrar-na-maquininha', 'cobrar-na-maquininha']);
    assert.deepEqual(comoAPagina([], true), ['tef-20', 'cobrar-na-maquininha']);
    assert.equal(comoAPagina([], false), 'confirmar');
    // A marca vale só para a MESMA parte: outra divisão, outra forma ou outro valor param a venda até receber igual ou desfazer.
    for (const outra of [{ ...marca, parte: 0 }, { ...marca, formaId: 'f-debito' }, { ...marca, centavos: 2593 }, { ...marca, parte: 5 }]) {
      const r = b.planoDoRecebidoFora([outra], partes(true));
      assert.equal(r.tipo, 'bloquear');
      assert.match(r.motivo, /recebido por fora da maquininha/);
    }
    // `partesForaQuePedemGestor`: os mesmos casos do servidor.
    assert.deepEqual(b.partesForaQuePedemGestor([false, true], tipos, [aprovada, null], true), [1]);
    assert.deepEqual(b.partesForaQuePedemGestor([false, true], tipos, [aprovada, null], false), []);
    assert.deepEqual(b.partesForaQuePedemGestor([false, false], tipos, [aprovada, null], true), []);
    assert.deepEqual(b.partesForaQuePedemGestor([false, true], ['debito', 'dinheiro'], [aprovada, null], true), []);
    assert.deepEqual(b.partesForaQuePedemGestor([true, false], tipos, [aprovada, null], true), []);

    // A sessão da aba (V149): o pedido em recebimento volta só para a MESMA pessoa e loja, dentro da validade; quem entra depois na
    // mesma aba não apaga o de quem saiu; sem cobrança nem marca, nada fica guardado.
    const armazem = (() => {
      const m = new Map();
      return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
    })();
    const ana = b.donoDoRecebimento('ana', 'loja-1');
    const bia = b.donoDoRecebimento('bia', 'loja-1');
    const pedido = { chave: 'venda-1', carrinho: [{ key: 'x' }], taxa: false, naMesa: false, mesa: '', viagem: false, tef: [aprovada], fora: [marca] };
    b.guardarRecebimentos(armazem, ana, [pedido], 1000);
    assert.deepEqual(b.recebimentosGuardados(armazem, ana, 2000), [pedido]);
    assert.deepEqual(b.recebimentosGuardados(armazem, b.donoDoRecebimento('ana', 'loja-2'), 2000), []);
    assert.deepEqual(b.recebimentosGuardados(armazem, ana, 1000 + b.VALIDADE_DO_RECEBIMENTO_MS), []);
    b.guardarRecebimentos(armazem, bia, [], 3000); // a Bia entra na mesma aba, sem nada a guardar
    assert.deepEqual(b.recebimentosGuardados(armazem, ana, 4000), [pedido]);
    b.guardarRecebimentos(armazem, ana, [{ ...pedido, tef: [], fora: [] }], 5000); // a venda fechou: nada a guardar
    assert.deepEqual(b.recebimentosGuardados(armazem, ana, 6000), []);
    assert.equal(armazem.m.size, 0);
    b.guardarRecebimentos(null, ana, [pedido]); // sem sessão (bloqueada): não quebra
    armazem.setItem(b.CHAVE_DOS_RECEBIMENTOS, '{lixo');
    assert.deepEqual(b.recebimentosGuardados(armazem, ana), []);

    // A página: a marca é desta venda; o plano das marcas vem ANTES da maquininha e de qualquer cobrança; a parte marcada nunca é
    // eletrônica; com o TEF ligado, a tela pede a senha ANTES de cobrar; a recusa do servidor depois do recebimento por fora abre o
    // diálogo e NÃO tira a marca; só os botões explícitos tiram.
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    const i = pagina.indexOf('async function finalizar(');
    const fin = pagina.slice(i, pagina.indexOf('\n  }\n', i));
    const laco = fin.indexOf('for (const [i, parte] of partes.entries())');
    assert.match(fin, /const marcas = foraRef\.current\.filter\(\(m\) => m\.chave === fixo\.chave\)/, 'a marca não é presa à chave da venda');
    const pf = fin.indexOf('planoDoRecebidoFora(marcas, montarPartes(tef))');
    assert.ok(pf >= 0 && pf < fin.indexOf('planoDaMaquininha(') && pf < laco, 'as marcas não são conferidas antes da maquininha');
    assert.equal((fin.match(/semAsDeFora\(montarPartes\(/g) ?? []).length, 2, 'a parte marcada pode virar eletrônica');
    const gestor = fin.indexOf('partesForaQuePedemGestor(fora, tipos, plano.usar, ativo === true)');
    assert.ok(gestor >= 0 && gestor < laco, 'a senha do gestor não é pedida antes de cobrar');
    const recusa = fin.slice(fin.indexOf("if ((code === 'TEF_FORA_PEDE_GESTOR' || code === 'TEF_EXIGE_MAQUININHA') && marcasNesta.length)"), fin.indexOf("if (code === 'TEF_EXIGE_MAQUININHA' && !jaRepetiu"));
    assert.ok(recusa.length > 0, 'a recusa depois do recebimento por fora não abre o diálogo');
    assert.match(recusa, /modo: 'tef-voltou'/);
    assert.doesNotMatch(recusa, /foraRef\.current =|tirarMarcas|finalizar\(/, 'a recusa tira a marca ou repete a finalização');
    assert.equal((pagina.match(/tirarMarcas\(\);/g) ?? []).length, 2, 'a marca sai por outro caminho além de "Não recebi"');
    assert.match(pagina, /onClick=\{\(\) => void finalizar\(d\.pagamentos, \{ senhaGestor: senhaFora \}\)\}/, '"Já recebi por fora" não manda a senha');
    assert.match(pagina, /<label htmlFor="pdv-fora-senha"[\s\S]{0,200}<Input\s+id="pdv-fora-senha"\s+\{\.\.\.campoSenhaFora\}/, 'a senha não usa o campo sem salvar (V54)');
    assert.match(pagina, /recebimentosGuardados<ItemDoPedido>\(sessaoDaAba\(\), donoRec\)/, 'o pedido em recebimento não volta do recarregar');
    assert.match(pagina, /if \(!restaurado\) return;[\s\S]{0,900}guardarRecebimentos\(sessaoDaAba\(\), donoRec,/, 'grava antes de ler o que estava guardado');
    assert.match(pagina, /tef: tefRef\.current, fora: foraRef\.current \}\);/, 'o pedido guardado (F8) não leva as marcas');
  });

  // Rodada 10 — FIN-R10-01: duas cópias da aba restauram a mesma venda em "Em espera" (a aba duplicada copia a sessão). A reserva da
  // cobrança é do SERVIDOR, por venda e parcela, lidas da chave da cobrança — o formato abaixo é o contrato com `parcelaDaChave`
  // (`backend/src/modules/tef/tef.service.ts`, os mesmos casos em `parcela-da-chave.spec.ts`). A aba que chega depois de a venda
  // fechar recebe 409 VENDA_JA_REGISTRADA e tira o pedido da tela (e da sessão da aba): não fica retomável de novo.
  caso('FIN-R10-01: a chave da cobrança leva a venda e a parcela; a venda já registrada em outra aba sai desta tela', () => {
    const venda = '3f1c9a2e-7b4d-4c1a-9e8f-0a1b2c3d4e5f';
    const formatoDoServidor = /^(.{8,100}):p(\d{1,2}):[A-Za-z0-9_-]{1,40}$/; // o de `parcelaDaChave`
    for (const [parte, sufixo] of [[0, 'a1b2c3d4'], [1, 'abaDois2'], [9, '0f0f0f0f']]) {
      const m = formatoDoServidor.exec(b.chaveDaCobranca(venda, parte, sufixo));
      assert.ok(m, `a chave da parte ${parte} não tem o formato que o servidor lê`);
      assert.equal(m[1], venda);
      assert.equal(Number(m[2]), parte);
    }
    // Duas tentativas (duas abas) da mesma parcela: a mesma venda e a mesma parcela, chaves diferentes — o servidor junta pela parcela.
    const [um, dois] = [b.chaveDaCobranca(venda, 1, 'abaUm001'), b.chaveDaCobranca(venda, 1, 'abaDois02')];
    assert.notEqual(um, dois);
    assert.deepEqual(formatoDoServidor.exec(um).slice(1, 3), formatoDoServidor.exec(dois).slice(1, 3));
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    const i = pagina.indexOf('async function finalizar(');
    const fin = pagina.slice(i, pagina.indexOf('\n  }\n', i));
    assert.match(fin, /if \(code === 'VENDA_JA_REGISTRADA'\) limparPedido\(\);/, 'a venda registrada em outra aba fica na tela para ser retomada de novo');
    // A cobrança usa a chave FIXADA da venda (a mesma das duas abas) — nunca uma chave nova por aba.
    assert.match(fin, /cobrarTef\(fixo\.chave, i,/, 'a cobrança não usa a chave da venda');
  });

  // Rodada 11 — FIN-R11-01: a 2ª aba pediu a 2ª parte com outro sufixo; o servidor devolveu a aprovação de R$ 25,90 da 1ª; a resposta se
  // perdeu 3×; a aba consultava pelo PRÓPRIO id → vazio → tirava a cobrança, o operador trocava a parte para dinheiro e a aprovação ficava
  // solta. Agora o servidor devolve, pela chave desta tentativa, a cobrança DA PARCELA (`reaproveitada`): a tela a segue (uma vez só), e o
  // plano trava a troca para dinheiro. O 409 do fechamento (aprovada fora do recebimento / na maquininha) traz as cobranças da venda, que
  // entram na lista. A cobrança de antes da atualização (sem venda) pede a conferência no diálogo.
  await (async () => {
    const vinte = { id: 't-20', chave: 'v:p0:um', parte: 0, centavos: 2000, formaId: 'f-debito', situacao: 'aprovado' };
    const perdida = { id: '', chave: 'v:p1:dois', parte: 1, centavos: 2590, formaId: 'f-credito', situacao: 'desconhecida' };
    const porId = async (id) => ({ id, status: 'aprovado' });
    // A resposta se perdeu: a consulta pela chave DESTA tentativa devolve a cobrança da parcela (a da outra aba), reaproveitada.
    const porChave = async () => ({ cobranca: { id: 't-2590', status: 'aprovado', reaproveitada: true } });
    const lista = await b.conferirCobrancasDaVenda([vinte, perdida], porId, porChave);
    assert.deepEqual(lista.map((c) => [c.id, c.parte, c.situacao]), [['t-20', 0, 'aprovado'], ['t-2590', 1, 'aprovado']]);
    // Trocar a 2ª parte para dinheiro PARA a venda (a aprovação não fica solta); receber igual usa as duas — nada cobrado de novo.
    const debito = { formaId: 'f-debito', centavos: 2000, eletronica: true };
    assert.equal(b.planoDaMaquininha(lista, [debito, { formaId: 'f-dinheiro', centavos: 2590, eletronica: false }]).tipo, 'bloquear');
    assert.deepEqual(
      b.planoDaMaquininha(lista, [debito, { formaId: 'f-credito', centavos: 2590, eletronica: true }]),
      { tipo: 'seguir', usar: [lista[0], lista[1]] },
    );
    // Duas tentativas da MESMA parcela (a desta aba e a recuperada) viram UMA cobrança na lista, nunca duas (o plano travaria).
    const dupla = await b.conferirCobrancasDaVenda([{ ...perdida, id: 't-2590', situacao: 'aprovado' }, perdida], porId, porChave);
    assert.equal(dupla.filter((c) => c.id === 't-2590').length, 1);
    // O 409 do fechamento traz as cobranças da venda: a aprovada entra aprovada (na forma da parte), a na maquininha "sem resposta".
    const juntas = b.juntarCobrancasDoServidor(
      [vinte],
      [
        { id: 't-20', parcela: 0, valor: 20, forma: 'debito', status: 'aprovado' },
        { id: 't-2590', parcela: 1, valor: 25.9, forma: 'credito', status: 'aprovado' },
        { id: 't-5', parcela: 2, valor: 5, forma: 'debito', status: 'pendente' },
        { parcela: 3, valor: 1 },
      ],
      (parte, forma) => `f-${forma}-${parte}`,
    );
    assert.deepEqual(juntas.map((c) => [c.id, c.parte, c.centavos, c.formaId, c.situacao]), [
      ['t-20', 0, 2000, 'f-debito', 'aprovado'],
      ['t-2590', 1, 2590, 'f-credito-1', 'aprovado'],
      ['t-5', 2, 500, 'f-debito-2', 'desconhecida'],
    ]);
    assert.equal(b.planoDaMaquininha(juntas, [debito, { formaId: 'f-dinheiro', centavos: 2590, eletronica: false }]).tipo, 'bloquear');
    n++;
    console.log('  ✓ FIN-R11-01: a recuperação segue a cobrança DA PARCELA (uma vez), a troca para dinheiro para, o 409 do fechamento entra na lista');
  })();
  {
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    const i = pagina.indexOf('async function finalizar(');
    const fin = pagina.slice(i, pagina.indexOf('\n  }\n', i));
    assert.match(fin, /\(code === 'TEF_APROVACAO_SEM_VINCULO' \|\| code === 'TEF_COBRANCA_EM_CURSO'\) && Array\.isArray\(detalhes\?\.cobrancas\)\) \{\s*const tipoDaParte[\s\S]{0,200}tefRef\.current = juntarCobrancasDoServidor\(/, 'o 409 do fechamento não entra na lista da venda');
    n++;
    console.log('  ✓ FIN-R11: o PDV junta as cobranças que o servidor aponta');
  }

  // Rodada 12 — FIN-R10-01, FIN-R12-01/02: a cobrança SEM VENDA (de antes da atualização) não se adivinha mais. O servidor para a criação e
  // o fechamento com TEF_COBRANCA_SEM_VENDA e a lista de TODAS; o PDV mostra o aviso com a lista e o painel TEF (em outra aba: o pedido
  // fica na tela, mesmo o só em dinheiro). A "conferência pelo operador" (usar a anterior / é de outra venda) saiu do PDV inteiro: ninguém
  // no balcão decide de qual venda a cobrança é.
  {
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    const i = pagina.indexOf('async function finalizar(');
    const fin = pagina.slice(i, pagina.indexOf('\n  }\n', i));
    // (Rodada 14: o aviso é montado num lugar só, `avisarSemVenda` — o 409 do servidor e a consulta da tela o usam.)
    assert.match(
      fin,
      /if \(code === 'TEF_COBRANCA_SEM_VENDA' && Array\.isArray\(detalhes\?\.cobrancas\)\) avisarSemVenda\(detalhes\.cobrancas, pagamentos\);/,
      'o 409 da cobrança sem venda não abre o aviso com a lista',
    );
    assert.match(
      pagina,
      /function avisarSemVenda\(cobrancas: any\[\], pagamentos\?: PagamentoDaVenda\[\]\) \{[\s\S]{0,200}modo: 'sem-venda'[\s\S]{0,600}semVenda: cobrancas\.map\(/,
      'o aviso da cobrança sem venda não leva a lista',
    );
    // Nada do caminho antigo: nem a escolha do operador no corpo da criação, nem o modo do diálogo, nem a resposta extra.
    for (const resto of ['usarAnterior', 'anterioresConferidas', 'TEF_CONFERIR_ANTERIOR', "modo: 'anterior'", 'opcoes?.anterior', '...(extra'])
      assert.ok(!pagina.includes(resto), `o PDV ainda tem o caminho de adivinhar a venda: ${resto}`);
    assert.match(pagina, /const corpo = \{ valor: centavosDaParte \/ 100, forma: formaDaMaquininha\(tipo\)[^}]*, chave \};/, 'a criação leva algo além do valor, da forma e da chave');
    // O aviso leva ao painel TEF em OUTRA aba (o pedido fica) e o texto diz o caminho do menu (V65: Financeiro › TEF / maquininha).
    assert.match(
      pagina,
      /d\.modo === 'sem-venda' && \(\s*<a href="\/tef" target="_blank" rel="noopener noreferrer"[^>]*>\s*Abrir o painel TEF\s*<\/a>/,
      'o aviso não abre o painel TEF em outra aba',
    );
    assert.ok(!/router\.push\('\/tef'\)/.test(pagina), 'o aviso troca de tela e perde o pedido');
    assert.match(pagina, /Um gestor confere em Financeiro › TEF \/ maquininha/, 'o aviso não diz onde o gestor confere');
    const menu = lerSemCRLF(join(raiz, '..', 'components', 'app-shell', 'shell.tsx'));
    assert.match(menu, /href: '\/tef'[^}]*label: 'TEF \/ maquininha'|label: 'TEF \/ maquininha'[^}]*href: '\/tef'/, 'o menu não tem mais "TEF / maquininha" em /tef');
    // O painel TEF mostra a cobrança sem venda (mesma regra do servidor) e o gestor marca cancelada (o caminho manual de sempre).
    const painel = lerSemCRLF(join(raiz, '..', 'app', 'tef', 'page.tsx'));
    assert.match(painel, /const semVendaLigada = \(p: any\) => !p\?\.chaveVenda && !p\?\.comandaId && SITUACOES_APTAS\.includes\(p\?\.status\);/);
    assert.match(painel, /const SITUACOES_APTAS = \['pendente', 'processando', 'aprovado'\];/);
    assert.match(painel, /isGestor \? \(\s*<Button[^>]*onClick=\{\(\) => setCancelando\(p\)\}>\s*Marcar cancelada/, 'o gestor não tem "Marcar cancelada"');
    assert.match(painel, /await api\.tefCancelar\(p\.id, \{\}\);/, '"Marcar cancelada" não usa o caminho do gestor');
    n++;
    console.log('  ✓ FIN-R12: a cobrança sem venda para o PDV com a lista e vai ao painel TEF (em outra aba); o gestor marca cancelada');
  }

  // Rodada 13 — FIN-R13-01 e a porta do TEF (`backend/src/modules/tef/porta-do-tef.ts`, `docs/tef-porta.md`). (1) A cobrança SEM VENDA que
  // volta na criação (a repetição de uma chave antiga), na consulta ou no tempo esgotado (`cancelado: false`) para o PDV na hora com o
  // aviso da rodada 12 — antes esperava 4 minutos e ficava "sem resposta". (2) V74: o que o PDV e o painel mandam cabe na porta — o
  // corpo da criação só com valor, forma e chave (nem parcelas, nem comanda), a forma entre as da porta, o simulador só na maquininha
  // de teste.
  {
    assert.equal(b.cobrancaSemVenda({ chaveVenda: null, comandaId: null }), true);
    assert.equal(b.cobrancaSemVenda({ chaveVenda: 'v-1', comandaId: null }), false);
    assert.equal(b.cobrancaSemVenda({ chaveVenda: null, comandaId: 'c-1' }), false);
    assert.equal(b.cobrancaSemVenda(null), false);
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    const i = pagina.indexOf('async function cobrarTef(');
    const cobrar = pagina.slice(i, pagina.indexOf('\n  }\n', i));
    assert.match(cobrar, /pararSeSemVenda\(pag\);\s*mudar\(\{ id: pag\.id \}\);/, 'a sem venda que volta na criação não para o PDV');
    assert.match(cobrar, /const at: any = await api\.tefGet\(pag\.id\)\.catch\(\(\) => null\);\s*pararSeSemVenda\(at\);/, 'a consulta não para na sem venda');
    assert.match(
      cobrar,
      /api\.tefCancelar\(pag\.id, \{ soPendente: true \}\)\.catch\(\(\) => null\);\s*pararSeSemVenda\(c && !c\.cancelado \? c : null\);/,
      'o tempo esgotado com `cancelado: false` numa sem venda vira espera',
    );
    // (Rodada 14: o erro sai de `erroDaCobrancaSemVenda`, o mesmo da consulta da sessão restaurada.)
    assert.match(cobrar, /if \(!cobrancaSemVenda\(x\)\) return;\s*mudar\(null\);\s*throw erroDaCobrancaSemVenda\(\[resumoDaSemVenda\(x\)\]\);/);
    const erro = b.erroDaCobrancaSemVenda([b.resumoDaSemVenda({ id: 't-1', valor: '25.90', forma: 'debito', status: 'pendente', criadoEm: 'x', nsu: null })]);
    assert.equal(erro.code, 'TEF_COBRANCA_SEM_VENDA');
    assert.deepEqual(erro.details.cobrancas, [{ id: 't-1', valor: 25.9, forma: 'debito', status: 'pendente', criadoEm: 'x', nsu: null }]);
    // V74 — o corpo da criação × o que a porta aceita.
    const porta = lerSemCRLF(join(raiz, '..', '..', '..', 'backend', 'src', 'modules', 'tef', 'porta-do-tef.ts'));
    const inicio = porta.indexOf('export const CAMPOS_DA_PORTA');
    const blocoDosCampos = porta.slice(inicio, porta.indexOf('} as const;', inicio));
    const camposDe = (rota) =>
      [...blocoDosCampos.matchAll(/\n\s+(\w+): \[([^\]]*)\],/g)].find((m) => m[1] === rota)?.[2].match(/'(\w+)'/g)?.map((s) => s.slice(1, -1)) ?? [];
    assert.deepEqual(camposDe('criar'), ['valor', 'forma', 'chave', 'parcelas', 'unidadeId'], 'não achei os campos da criação na porta');
    const corpo = /const corpo = \{ (valor): centavosDaParte \/ 100, (forma): formaDaMaquininha\(tipo\)[^,]*, (chave) \};/.exec(cobrar);
    assert.ok(corpo, 'o corpo da criação mudou: confira com a porta do TEF (docs/tef-porta.md)');
    for (const campo of corpo.slice(1)) assert.ok(camposDe('criar').includes(campo), `a porta não aceita o campo que o PDV manda: ${campo}`);
    assert.ok(!/parcelas|comandaId/.test(cobrar), 'o PDV passou a mandar parcelas ou comanda na criação: a porta recusa (FIN-R13-02)');
    assert.match(porta, /export const PARCELAS_MAXIMAS_NO_CREDITO = 1;/, 'a porta aceita parcelas que o PDV não oferece');
    const formas = /FORMAS_DA_MAQUININHA = \[([^\]]*)\]/.exec(porta)[1].match(/'(\w+)'/g).map((s) => s.slice(1, -1));
    for (const tipo of [undefined, null, 'credito', 'debito', 'pix', 'dinheiro']) assert.ok(formas.includes(b.formaDaMaquininha(tipo)), `forma fora da porta: ${tipo}`);
    // Os outros corpos do PDV e do painel (lib/api.ts) cabem nas rotas deles.
    const cliente = lerSemCRLF(join(raiz, 'api.ts'));
    assert.match(cliente, /tefCancelar: \(id: string, body: \{ soPendente\?: boolean \} = \{\}\) =>/);
    assert.ok(camposDe('cancelar').includes('soPendente'));
    assert.match(cliente, /tefVincular: \(id: string, comandaId: string\) =>[\s\S]{0,120}JSON\.stringify\(\{ comandaId \}\)/);
    assert.deepEqual(camposDe('vincular'), ['comandaId']);
    assert.match(cliente, /tefSimular: \(id: string, status\?: string\) =>[\s\S]{0,120}JSON\.stringify\(\{ status: status \?\? 'aprovado' \}\)/);
    assert.deepEqual(camposDe('simular'), ['status']);
    // O painel: o simulador só na maquininha de teste (o servidor recusa a de verdade) e nunca na sem venda pendente; liga com { ativo }.
    const painel = lerSemCRLF(join(raiz, '..', 'app', 'tef', 'page.tsx'));
    assert.match(painel, /const podeSimular = \(p: any\) =>\s*\(p\?\.status === 'pendente' \|\| p\?\.status === 'processando'\) && p\?\.provedor === 'mock' && !\(semVendaLigada\(p\) && p\?\.status === 'pendente'\);/);
    assert.match(painel, /\{podeSimular\(p\) && isGestor && \(/);
    assert.match(painel, /api\.setTefConfig\(\{ ativo \}\)/);
    assert.ok(camposDe('config').includes('ativo'));
    n++;
    console.log('  ✓ FIN-R13: a sem venda para o PDV na criação, na consulta e no tempo esgotado; o que o PDV e o painel mandam cabe na porta do TEF');
  }

  // Rodada 14 — FIN-R14-05: o PDV com a SESSÃO RESTAURADA (o pedido volta do recarregar em "Em espera" com as cobranças) consulta cada
  // cobrança por id ou pela chave. Quando o servidor devolve uma cobrança SEM VENDA (pendente ou processando), o aviso era só o genérico
  // "pagamento sem resposta"; agora ela sai da lista e abre o mesmo aviso do painel TEF da criação — nos dois caminhos.
  await (async () => {
    // Só a linha do servidor (com o campo `chaveVenda`, mesmo nulo) é a sem venda; o objeto sem o campo não é.
    assert.equal(b.cobrancaSemVenda({}), false);
    assert.equal(b.cobrancaSemVenda({ id: 't', status: 'aprovado' }), false);
    const semVenda = (id, status) => ({ id, status, chaveVenda: null, comandaId: null, valor: '25.90', forma: 'debito', criadoEm: '2026-12-01T10:00:00Z', nsu: null });
    const moderna = (id, status) => ({ id, status, chaveVenda: 'v-1', comandaId: null, valor: '20.00', forma: 'credito' });
    for (const status of ['pendente', 'processando']) {
      // Por ID (a sessão guardou o id da cobrança).
      const porId = async (id) => (id === 't-sv' ? semVenda(id, status) : moderna(id, 'aprovado'));
      const lista1 = await b.conferirCobrancasDaVenda(
        [
          { id: 't-mod', chave: 'v-1:p0:aaaa', parte: 0, centavos: 2000, formaId: 'f-c', situacao: 'aprovado' },
          { id: 't-sv', chave: 'v-1:p1:bbbb', parte: 1, centavos: 2590, formaId: 'f-d', situacao: 'desconhecida' },
        ],
        porId,
        async () => ({ cobranca: null }),
      );
      assert.deepEqual(lista1.map((c) => [c.id, c.situacao, !!c.semVenda]), [['t-mod', 'aprovado', false], ['t-sv', 'desconhecida', true]], `por id (${status})`);
      assert.deepEqual(lista1[1].semVenda, { id: 't-sv', valor: 25.9, forma: 'debito', status, criadoEm: '2026-12-01T10:00:00Z', nsu: null });
      // Pela CHAVE (a resposta da criação se perdeu: a sessão só tem a chave).
      const lista2 = await b.conferirCobrancasDaVenda(
        [{ id: '', chave: 'v-1:p1:cccc', parte: 1, centavos: 2590, formaId: 'f-d', situacao: 'desconhecida' }],
        async () => null,
        async () => ({ cobranca: semVenda('t-sv2', status) }),
      );
      assert.deepEqual(lista2.map((c) => [c.id, !!c.semVenda]), [['t-sv2', true]], `pela chave (${status})`);
    }
    // A cancelada ou negada sem venda sai como sempre (não é aviso).
    const lista3 = await b.conferirCobrancasDaVenda(
      [{ id: 't-c', parte: 0, centavos: 100, formaId: 'f', situacao: 'desconhecida' }],
      async (id) => semVenda(id, 'cancelado'),
      async () => ({ cobranca: null }),
    );
    assert.deepEqual(lista3, []);
    // A tela: a conferência tira a sem venda da lista (e da sessão da aba) e levanta o mesmo erro da criação; o recebimento e o
    // descarte do pedido abrem o aviso do painel TEF.
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    const i = pagina.indexOf('async function conferirCobrancas(');
    const conferir = pagina.slice(i, pagina.indexOf('\n  }\n', i));
    assert.match(
      conferir,
      /const semVenda = lista\.filter\(\(c\) => c\.semVenda\);\s*tefRef\.current = lista\.filter\(\(c\) => !c\.semVenda\);\s*mexeuNoRecebimento\(\);\s*if \(semVenda\.length\) throw erroDaCobrancaSemVenda\(semVenda\.map\(\(c\) => c\.semVenda!\)\);/,
      'a consulta da sessão restaurada não para na sem venda',
    );
    const f = pagina.indexOf('async function finalizar(');
    const fin = pagina.slice(f, pagina.indexOf('\n  }\n', f));
    assert.match(fin, /planoDaMaquininha\(tefRef\.current\.length \? await conferirCobrancas\(\) : \[\], partes\)/, 'o recebimento não consulta pela conferência');
    assert.match(fin, /if \(code === 'TEF_COBRANCA_SEM_VENDA' && Array\.isArray\(detalhes\?\.cobrancas\)\) avisarSemVenda\(detalhes\.cobrancas, pagamentos\);/);
    assert.match(
      pagina,
      /restantes = tefRef\.current\.length \? await conferirCobrancas\(\) : \[\];\s*\} catch \(e\) \{[\s\S]{0,200}if \(\(e as any\)\?\.code === 'TEF_COBRANCA_SEM_VENDA'\) \{\s*avisarSemVenda\(\(e as any\)\.details\.cobrancas\);/,
      'o descarte do pedido não abre o aviso da sem venda',
    );
    n++;
    console.log('  ✓ FIN-R14-05: a sessão restaurada (por id e pela chave) que acha a cobrança sem venda abre o aviso do painel TEF, não o genérico');
  })();

  caso('Mesa e Viagem (dono, 22/12/2026): o consumo da venda, o nome do pedido em espera e o botão Mesa sem o módulo', () => {
    assert.equal(b.consumoDoPedido({ naMesa: true, viagem: false }), 'local');
    assert.equal(b.consumoDoPedido({ naMesa: false, viagem: true }), 'viagem');
    assert.equal(b.consumoDoPedido({ naMesa: false, viagem: false }), undefined);
    assert.equal(b.consumoDoPedido({ naMesa: true, viagem: true }), 'viagem', 'os dois ligados: vale a viagem (a embalagem muda)');
    assert.equal(b.rotuloDoPedidoGuardado({ naMesa: true, mesa: '12' }, true), 'Mesa 12');
    assert.equal(b.rotuloDoPedidoGuardado({ naMesa: true, mesa: '12' }, false), 'Mesa', 'sem o módulo, o número guardado não aparece');
    assert.equal(b.rotuloDoPedidoGuardado({ naMesa: true, mesa: ' ' }, true), 'Mesa');
    assert.equal(b.rotuloDoPedidoGuardado({ naMesa: false, viagem: true }, true), 'Viagem');
    assert.equal(b.rotuloDoPedidoGuardado({ naMesa: false }, false), 'Balcão');
    const pagina = lerSemCRLF(join(raiz, '..', 'app', 'pdv', 'page.tsx'));
    // a venda manda o consumo da regra; o botão Mesa não depende do módulo de mesas; o número, sim
    assert.match(pagina, /const consumo = consumoDoPedido\(\{\s*naMesa,\s*viagem\s*\}\);/);
    const v = pagina.indexOf('api.vendaBalcao(');
    assert.match(pagina.slice(v, pagina.indexOf('\n    });', v)), /\n\s*consumo,\n/, 'a venda não manda o consumo');
    assert.doesNotMatch(pagina, /\{mesasAtivo && \(\s*<>\s*<button/, 'o botão Mesa voltou a depender do módulo de mesas');
    assert.match(pagina, /\{naMesa && mesasAtivo && \(\s*<input/, 'o número da mesa só com o módulo');
    assert.match(pagina, /\{rotuloDoPedidoGuardado\(p, mesasAtivo\)\}/, 'o pedido em espera não usa o nome da regra');
    // o servidor aceita os dois valores (V40: o que a tela manda × o que a porta exige)
    const dto = lerSemCRLF(join(raiz, '..', '..', '..', 'backend', 'src', 'modules', 'vendas', 'dto', 'venda-balcao.dto.ts'));
    assert.match(dto, /@IsIn\(\['local', 'viagem'\]\)\s*consumo\?: string;/, 'a porta da venda do balcão não aceita mais "local" e "viagem"');
  });

  caso('ERR-2124: a tela de cobrar não traz forma marcada; só a loja com uma forma única', () => {
    const [din, vou, pix] = [{ id: 'd' }, { id: 'v' }, { id: 'p' }];
    assert.equal(b.formaDeInicio([din, vou, pix]), undefined);
    assert.equal(b.formaDeInicio([din, vou]), undefined);
    assert.equal(b.formaDeInicio([pix]), pix);
    assert.equal(b.formaDeInicio([]), undefined);
    const ler = (...p) => lerSemCRLF(join(raiz, '..', ...p));
    const pdv = ler('app', 'pdv', 'page.tsx');
    // nenhuma tela que cobra (ou que lança o pedido) volta a marcar a primeira da lista
    for (const p of [['app', 'pdv', 'page.tsx'], ['app', 'mesas', 'page.tsx'], ['app', 'comandas', 'page.tsx'], ['components', 'pdv', 'balcao', 'dividir-conta.tsx'], ['components', 'delivery', 'novo-pedido.tsx']])
      assert.doesNotMatch(ler(...p), /\b(formas|ativas)\[\d\]/, `${p.join('/')}: marca uma forma pela posição na lista`);
    // a forma do cliente anterior não passa para o próximo: a venda registrada, o pedido guardado ou descartado e o retomado
    const trecho = (nome) => pdv.slice(pdv.indexOf(`function ${nome}(`), pdv.indexOf('\n  }\n', pdv.indexOf(`function ${nome}(`)));
    for (const f of ['limparPedido', 'voltarAo']) assert.match(trecho(f), /setFormaId\(formaDeInicio\(formas\)\?\.id \?\? ''\);/, `${f}: a forma do pedido anterior ficou marcada`);
  });

  console.log(`\ncheck:balcao — ${n} grupos de casos, todos certos.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
