// O NÚMERO QUE O CLIENTE TRAZ na Retirada (pedido do dono, 24/12/2026: "cliente chega com numeração do pedido e está difícil
// encontrar pela numeração tanto nas comandas e no PDV"). Confere:
//   1) a regra pura `src/lib/numero-do-pedido.ts`: o número em destaque (o do app; no totem, a senha que ele leva), os números
//      de apoio (a senha da venda e o nº do Regem) e a busca por cada um deles, pelo código da 99 e pelo nome;
//   2) o código de fora (`codigoExterno`): o da tela e o da via impressa (`codigoDoCanal`, em
//      `backend/src/common/via-do-pedido.ts`) dão a mesma resposta em todos os canais — o pedido que nasce no Regem não repete o
//      próprio número como código (pedido do dono, 24/12/2026: "nao tem logica ter dois numeros");
//   3) as telas usam a regra: PDV · Balcão › Retirada / Encomendas com o cartão e os títulos das janelas pelo número do cliente
//      (nunca mais o nº do Regem cru em destaque) e o campo "Buscar pedido" com o rótulo ligado; o painel do Delivery com o "Cód.
//      ext." pela regra.
// Uso: npm run check:numero-do-pedido
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

// ── 1) a regra ──────────────────────────────────────────────────────────────────────────────────────────────────
const tmp = mkdtempSync(join(tmpdir(), 'check-numero-do-pedido-'));
const carregar = async (origem, nome, ajustar = (js) => js) => {
  const js = ts.transpileModule(readFileSync(origem, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), ajustar(js));
  return import(pathToFileURL(join(tmp, nome)).href);
};
const { codigoExterno, numeroDoCliente, numerosDoCartao, pedidoCasaNaBusca, pedidoNoTitulo } = await carregar(join(src, 'lib', 'numero-do-pedido.ts'), 'numero-do-pedido.mjs');
// A regra do servidor, a de verdade: a via impressa e o grupo do canal. O `sql` do Drizzle, que aquele arquivo importa para outra
// função, não está instalado aqui e não entra na conta.
let servidor = null;
try {
  const doServidor = join(src, '..', '..', 'backend', 'src', 'common');
  const grupo = await carregar(join(doServidor, 'grupo-do-canal.ts'), 'grupo-do-canal.mjs', (js) => js.replace(/import \{ sql \} from 'drizzle-orm';/, 'const sql = () => null;'));
  const via = await carregar(join(doServidor, 'via-do-pedido.ts'), 'via-do-pedido.mjs', (js) => js.replace(/from '\.\/grupo-do-canal'/, "from './grupo-do-canal.mjs'"));
  servidor = { ...grupo, ...via };
} catch (e) {
  // A imagem só do frontend não traz o servidor. No CI o repositório vem inteiro: ali a comparação não pode sumir calada.
  if (e?.code !== 'ENOENT' || process.env.CI) throw e;
  console.log('  · servidor fora desta pasta: confere só a regra da tela');
}
rmSync(tmp, { recursive: true, force: true });

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

// Pedidos de mentira, nos formatos da lista (`delivery.service.ts › listarRetirada`).
const anota = { numero: 44, displayId: '321', senha: 43, senhaPrefixo: 'D', clienteNome: 'Ana Exemplo', grupoCanal: 'integrado' };
const cardapio = { numero: 46, displayId: '#252', senha: 45, senhaPrefixo: 'D', clienteNome: 'Bruno Ávila', grupoCanal: 'regem' };
const semVenda = { numero: 40, displayId: '248', senha: null, senhaPrefixo: null, clienteNome: 'Carla', grupoCanal: 'regem' };
const daRede = { numero: 55, displayId: '#55', clienteNome: 'Cliente de teste', grupoCanal: 'regem' };
const noventaENove = { numero: 47, displayId: '5764608203', codigoRetirada: '8812', senha: 46, senhaPrefixo: 'D', clienteNome: 'Davi', grupoCanal: 'marketplace' };
const totem = { numero: 48, displayId: '12', senha: 12, senhaPrefixo: 'T', clienteNome: null, grupoCanal: 'totem' };
// O a pagar ainda não é venda: a senha sai do próprio pedido (`backend/.../delivery/pedido-do-totem.ts`).
const totemAPagar = { numero: 49, displayId: '13', senha: 13, senhaPrefixo: 'T', grupoCanal: 'totem' };
const totemSemLetra = { numero: 50, displayId: '14', senha: null, senhaPrefixo: null, grupoCanal: 'totem' }; // servidor antigo
const antigo = { numero: 1042, clienteNome: 'Sem app', grupoCanal: 'regem' };

caso('o número em destaque é o que o cliente recebeu (o do app), sem o "#"; sem ele, o nº do Regem', () => {
  assert.equal(numeroDoCliente(anota), '321');
  assert.equal(numeroDoCliente(cardapio), '252');
  assert.equal(numeroDoCliente(daRede), '55');
  assert.equal(numeroDoCliente(antigo), '1042');
  assert.equal(numeroDoCliente({}), '');
});

caso('o cartão: o nº do app grande, a senha da venda e o nº do Regem embaixo (o nº só quando é outro)', () => {
  assert.deepEqual(numerosDoCartao(anota), { rotulo: '#', principal: '321', apoio: ['senha D-43', 'nº 44'] });
  assert.deepEqual(numerosDoCartao(cardapio), { rotulo: '#', principal: '252', apoio: ['senha D-45', 'nº 46'] });
  assert.deepEqual(numerosDoCartao(semVenda), { rotulo: '#', principal: '248', apoio: ['nº 40'] });
  assert.deepEqual(numerosDoCartao(daRede), { rotulo: '#', principal: '55', apoio: [] });
  assert.deepEqual(numerosDoCartao(antigo), { rotulo: '#', principal: '1042', apoio: [] });
  // A senha antiga, sem a série gravada, sai só com o número (como no `rotuloSenha`).
  assert.deepEqual(numerosDoCartao({ numero: 3, displayId: '9', senha: 7 }).apoio, ['senha 7', 'nº 3']);
});

// Pedido do dono, 24/12/2026: "no delivery o NUMERO DO PEDIDO … ja se torna a SENHA DO DELIVERY … nao tem logica ter dois
// numeros". Desde então a senha D é o nº do Regem: o cartão mostra o número uma vez só.
caso('a senha que é o nº do pedido não repete o número (o pedido feito depois de 24/12)', () => {
  const anotaNovo = { numero: 21, displayId: '306', senha: 21, senhaPrefixo: 'D', clienteNome: 'Ana Exemplo', grupoCanal: 'integrado' };
  assert.deepEqual(numerosDoCartao(anotaNovo), { rotulo: '#', principal: '306', apoio: ['senha D-21'] });
  const cardapioNovo = { numero: 22, displayId: '237', senha: 22, senhaPrefixo: 'D', grupoCanal: 'regem' };
  assert.deepEqual(numerosDoCartao(cardapioNovo), { rotulo: '#', principal: '237', apoio: ['senha D-22'] });
  // o número em destaque já é o do pedido (o canal sem número próprio): nada embaixo
  const daRedeNovo = { numero: 23, displayId: '#23', senha: 23, senhaPrefixo: 'D', grupoCanal: 'regem' };
  assert.deepEqual(numerosDoCartao(daRedeNovo), { rotulo: '#', principal: '23', apoio: [] });
  // outra série (o totem tem a T): não se confunde com o número do pedido
  assert.deepEqual(numerosDoCartao({ numero: 30, displayId: '9', senha: 30, senhaPrefixo: 'B' }).apoio, ['senha B-30', 'nº 30']);
  // e a busca acha pelo número de qualquer jeito
  assert.equal(pedidoCasaNaBusca(anotaNovo, '21'), true);
  assert.equal(pedidoCasaNaBusca(anotaNovo, 'D21'), true);
  assert.equal(pedidoCasaNaBusca(anotaNovo, '306'), true);
});

// O cardápio digital dava ao cliente um terceiro número (o "237" acima, de um contador só dele). Desde 25/12/2026 o cliente recebe
// o próprio nº do pedido: um número só na mensagem, no papel, no KDS, no painel e na Retirada.
caso('o pedido do cardápio tem um número só, do que o cliente recebe ao cartão da Retirada', () => {
  const cardapioDeHoje = { numero: 46, displayId: '46', senha: 46, senhaPrefixo: 'D', clienteNome: 'Bruno Ávila', grupoCanal: 'regem', canal: 'cardapio' };
  assert.deepEqual(numerosDoCartao(cardapioDeHoje), { rotulo: '#', principal: '46', apoio: [] });
  // antes do aceite, ainda sem a senha: o mesmo número
  assert.deepEqual(numerosDoCartao({ ...cardapioDeHoje, senha: null, senhaPrefixo: null }), { rotulo: '#', principal: '46', apoio: [] });
  for (const q of ['46', '#46', 'D46', 'd-46', 'bruno']) assert.equal(pedidoCasaNaBusca(cardapioDeHoje, q), true, q);
});

// ── 2) o código de fora ─────────────────────────────────────────────────────────────────────────────────────────
caso('o código de fora ("Cód. ext." do painel): só o que é de outro sistema, nunca o próprio número repetido', () => {
  // o que nasce no Regem: o número gravado é o do pedido
  assert.equal(codigoExterno({ canal: 'cardapio', numero: 46, displayId: '46' }), '');
  assert.equal(codigoExterno({ canal: 'manual', numero: 46, displayId: '#46' }), '');
  assert.equal(codigoExterno({ canal: 'n8n', numero: 46, displayId: '46' }), '');
  // o do cardápio de antes de 25/12/2026: o número que aquele cliente tem na mão continua à vista
  assert.equal(codigoExterno({ canal: 'cardapio', numero: 46, displayId: '252' }), '252');
  // as plataformas e o totem: o código de lá, sem o "#", mesmo quando calha de ser igual ao do Regem
  assert.equal(codigoExterno({ canal: 'ifood', numero: 281, displayId: '#4821' }), '4821');
  assert.equal(codigoExterno({ canal: 'anotaai', numero: 46, displayId: '46' }), '46');
  assert.equal(codigoExterno({ canal: 'totem', numero: 12, displayId: '12' }), '12');
  // a plataforma que não mandou código: o "#46" é o número que o Regem pôs
  assert.equal(codigoExterno({ canal: 'ifood', numero: 46, displayId: '#46' }), '');
  assert.equal(codigoExterno({ canal: 'ifood', numero: 46 }), '');
});

if (servidor)
  caso('o código de fora: a tela e a via impressa dão a mesma resposta em todos os canais', () => {
    const canais = new Set([
      ...Object.keys(servidor.ROTULO_CANAL),
      ...servidor.CANAIS_MARKETPLACE_DO_GRUPO,
      ...servidor.CANAIS_INTEGRADOS_DO_GRUPO,
      ...['CARDAPIO', 'iFood', 'GoGeM Totem', 'canal novo', '', ' ', null, undefined],
    ]);
    const codigos = [null, undefined, '', ' ', '#', '0', '46', '#46', ' 46 ', '##46', '# 46', '252', '#252', 'AN-5530', 46];
    const numeros = [46, '46', '#46', 0, null, undefined];
    let comparados = 0;
    for (const canal of canais)
      for (const displayId of codigos)
        for (const numero of numeros) {
          assert.equal(codigoExterno({ canal, displayId, numero }), servidor.codigoDoCanal(canal, displayId, numero) ?? '', JSON.stringify({ canal, displayId, numero }));
          comparados++;
        }
    assert.ok(comparados > 1500, `só ${comparados} combinações comparadas`);
  });

caso('no totem, o destaque é a senha que o cliente leva impressa, com a letra (antes e depois de pagar), sem apoio', () => {
  assert.deepEqual(numerosDoCartao(totem), { rotulo: 'Senha', principal: 'T-12', apoio: [] });
  assert.deepEqual(numerosDoCartao(totemAPagar), { rotulo: 'Senha', principal: 'T-13', apoio: [] });
  assert.deepEqual(numerosDoCartao(totemSemLetra), { rotulo: 'Senha', principal: '14', apoio: [] });
});

caso('o pedido no título das janelas: pela senha com a letra no totem, pelo nº do app nos outros', () => {
  assert.equal(pedidoNoTitulo(totem), 'da senha T-12');
  assert.equal(pedidoNoTitulo(totemAPagar), 'da senha T-13');
  assert.equal(pedidoNoTitulo(totemSemLetra), 'da senha 14');
  assert.equal(pedidoNoTitulo(anota), '#321');
  assert.equal(pedidoNoTitulo(antigo), '#1042');
});

caso('a busca vazia mostra todos', () => {
  for (const p of [anota, cardapio, semVenda, totem, antigo]) {
    assert.equal(pedidoCasaNaBusca(p, ''), true);
    assert.equal(pedidoCasaNaBusca(p, '   '), true);
  }
});

caso('a busca pelo nº do app, com ou sem "#", e pelo começo enquanto se digita', () => {
  assert.equal(pedidoCasaNaBusca(cardapio, '252'), true);
  assert.equal(pedidoCasaNaBusca(cardapio, '#252'), true);
  assert.equal(pedidoCasaNaBusca(cardapio, '25'), true);
  assert.equal(pedidoCasaNaBusca(anota, '252'), false);
  assert.equal(pedidoCasaNaBusca(anota, ' 321 '), true);
});

caso('a busca pela senha da venda: só o número casa com qualquer série; com a letra, só aquela série', () => {
  assert.equal(pedidoCasaNaBusca(anota, '43'), true);
  assert.equal(pedidoCasaNaBusca(anota, 'D43'), true);
  assert.equal(pedidoCasaNaBusca(anota, 'd-43'), true);
  assert.equal(pedidoCasaNaBusca(anota, 'D 43'), true);
  assert.equal(pedidoCasaNaBusca(anota, 'B43'), false);
  assert.equal(pedidoCasaNaBusca(totem, 'T12'), true);
  assert.equal(pedidoCasaNaBusca(totem, 'B12'), false);
  // quem ainda vai pagar também é achado pelo que está no papel dele
  assert.equal(pedidoCasaNaBusca(totemAPagar, 'T-13'), true);
  assert.equal(pedidoCasaNaBusca(totemAPagar, '13'), true);
  assert.equal(pedidoCasaNaBusca(totemAPagar, 'B13'), false);
  assert.equal(pedidoCasaNaBusca(semVenda, 'D4'), false);
});

caso('a busca pelo nº do Regem e pelo código de retirada da 99', () => {
  assert.equal(pedidoCasaNaBusca(anota, '44'), true);
  assert.equal(pedidoCasaNaBusca(antigo, '1042'), true);
  assert.equal(pedidoCasaNaBusca(noventaENove, '8812'), true);
  assert.equal(pedidoCasaNaBusca(noventaENove, '881'), true);
  assert.equal(pedidoCasaNaBusca(noventaENove, '999'), false);
});

caso('a busca pelo nome, sem diferenciar maiúscula nem acento', () => {
  assert.equal(pedidoCasaNaBusca(cardapio, 'bruno'), true);
  assert.equal(pedidoCasaNaBusca(cardapio, 'avila'), true);
  assert.equal(pedidoCasaNaBusca(cardapio, 'ÁVILA'), true);
  assert.equal(pedidoCasaNaBusca(anota, 'bruno'), false);
  assert.equal(pedidoCasaNaBusca(totem, 'ana'), false);
});

// ── 3) as telas usam a regra ────────────────────────────────────────────────────────────────────────────────────
caso('PDV › Retirada: o cartão, as janelas e a busca pela regra', () => {
  const t = readFileSync(join(src, 'app', 'pdv', 'retirada', 'page.tsx'), 'utf8');
  assert.match(t, /from '@\/lib\/numero-do-pedido'/, 'a Retirada não usa lib/numero-do-pedido');
  assert.match(t, /numerosDoCartao\(p\)/, 'o cartão não monta os números pela regra');
  assert.match(t, /pedidoCasaNaBusca\(/, 'a lista não filtra pela busca');
  // O nº do Regem cru em destaque (o "#46" que o cliente não conhece) não volta, nem nos títulos das janelas.
  assert.doesNotMatch(t, /#\{p\.numero \?\? p\.displayId/, 'o cartão voltou a destacar o nº do Regem');
  assert.doesNotMatch(t, /#\$\{pedido\.numero \?\? ''\}/, 'uma janela voltou ao nº do Regem no título');
  assert.equal((t.match(/pedidoNoTitulo\((?:pedido|naLoja\.pedido)\)/g) ?? []).length, 3, 'uma janela não monta o título pela regra');
  // O campo de busca com o rótulo ligado (V101).
  assert.match(t, /htmlFor="busca-da-retirada"/, 'o rótulo "Buscar pedido" não está ligado ao campo');
  assert.match(t, /id="busca-da-retirada"/, 'o campo de busca sem o id do rótulo');
});

caso('Delivery › Painel: a coluna "Cód. ext.", a prévia e os cancelados com o código pela regra', () => {
  const t = readFileSync(join(src, 'app', 'delivery', 'page.tsx'), 'utf8');
  assert.match(t, /import \{ codigoExterno \} from '@\/lib\/numero-do-pedido'/, 'o painel não usa lib/numero-do-pedido');
  // Cru, o código do pedido do cardápio é o próprio número: "#46 · Cardápio · #46".
  assert.doesNotMatch(t, /\bp\.displayId\b/, 'o painel voltou a mostrar o código gravado cru');
});

console.log(`check:numero-do-pedido — ${n} conferências ok`);
