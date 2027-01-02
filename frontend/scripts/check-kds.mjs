// Confere as regras puras da fila do KDS (`src/lib/kds-fila.ts`): cor do tempo, etapas, soma por
// item e a decisão do teclado (forma de uso toque × teclado). O frontend não tem runner de testes:
// este script transpila os arquivos com o TypeScript do projeto e roda asserts do Node.
// Uso: npm run check:kds
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'lib');
const tmp = mkdtempSync(join(tmpdir(), 'check-kds-'));
for (const nome of ['senha', 'escolha-no-item', 'kds-fila', 'origem-api', 'kds-tema', 'hoje-na-loja', 'pausa-do-pagamento']) {
  const js = ts.transpileModule(readFileSync(join(raiz, `${nome}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  })
    .outputText.replace("'./senha'", "'./senha.mjs'")
    .replace("'./escolha-no-item'", "'./escolha-no-item.mjs'")
    .replace("'./hoje-na-loja'", "'./hoje-na-loja.mjs'")
    .replace("'./pausa-do-pagamento'", "'./pausa-do-pagamento.mjs'");
  writeFileSync(join(tmp, `${nome}.mjs`), js);
}
// A regra dos complementos UM POR LINHA mora no servidor (via impressa); a tela tem a cópia em kds-fila — as duas se
// comparam nos mesmos exemplos (como o check:conversao faz com a conversão de unidade).
writeFileSync(
  join(tmp, 'adicionais-servidor.mjs'),
  ts.transpileModule(readFileSync(join(raiz, '..', '..', '..', 'backend', 'src', 'common', 'adicionais.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const k = await import(pathToFileURL(join(tmp, 'kds-fila.mjs')).href);
const o = await import(pathToFileURL(join(tmp, 'origem-api.mjs')).href);
const tema = await import(pathToFileURL(join(tmp, 'kds-tema.mjs')).href);
const servidor = await import(pathToFileURL(join(tmp, 'adicionais-servidor.mjs')).href);
// O Visto por evento (mig 533): a regra do servidor e a cópia da tela (`vistoCobreAlteracao`), comparadas nos mesmos casos.
writeFileSync(
  join(tmp, 'visto-servidor.mjs'),
  ts.transpileModule(readFileSync(join(raiz, '..', '..', '..', 'backend', 'src', 'common', 'visto-do-kds.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const visto = await import(pathToFileURL(join(tmp, 'visto-servidor.mjs')).href);
// Os avisos de cada KDS (mig 408): a regra do servidor e a cópia da tela, comparadas nos mesmos casos.
writeFileSync(
  join(tmp, 'avisos-servidor.mjs'),
  ts.transpileModule(readFileSync(join(raiz, '..', '..', '..', 'backend', 'src', 'common', 'avisos-do-kds.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const avisosServidor = await import(pathToFileURL(join(tmp, 'avisos-servidor.mjs')).href);
// Como cada KDS abre (mig 547): as opções e a leitura do servidor e da tela, comparadas nos mesmos casos.
for (const [arq, saida] of [
  [join(raiz, '..', '..', '..', 'backend', 'src', 'common', 'abertura-do-kds.ts'), 'abertura-servidor.mjs'],
  [join(raiz, 'abertura-do-kds.ts'), 'abertura-tela.mjs'],
  // Os códigos do teclado (mig 599): a regra do servidor e a cópia da tela.
  [join(raiz, '..', '..', '..', 'backend', 'src', 'common', 'codigos-do-kds.ts'), 'codigos-servidor.mjs'],
  [join(raiz, 'codigos-do-kds.ts'), 'codigos-tela.mjs'],
  // O cliente pagando no Pix (TR-9): a marca da trava no servidor e na tela.
  [join(raiz, '..', '..', '..', 'backend', 'src', 'common', 'pagamento-pelo-cliente.ts'), 'pagamento-servidor.mjs'],
  [join(raiz, 'pausa-do-pagamento.ts'), 'pagamento-tela.mjs'],
])
  writeFileSync(
    join(tmp, saida),
    ts.transpileModule(readFileSync(arq, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText,
  );
const aberturaServidor = await import(pathToFileURL(join(tmp, 'abertura-servidor.mjs')).href);
const aberturaTela = await import(pathToFileURL(join(tmp, 'abertura-tela.mjs')).href);
const codigosServidor = await import(pathToFileURL(join(tmp, 'codigos-servidor.mjs')).href);
const codigosTela = await import(pathToFileURL(join(tmp, 'codigos-tela.mjs')).href);
const pagamentoServidor = await import(pathToFileURL(join(tmp, 'pagamento-servidor.mjs')).href);
const pagamentoTela = await import(pathToFileURL(join(tmp, 'pagamento-tela.mjs')).href);

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const AGORA = new Date('2026-10-02T12:00:00-03:00').getTime();
const ha = (min) => new Date(AGORA - min * 60000).toISOString();
const LIM = { verdeAteMin: 5, amareloAteMin: 10 };
const ped = (id, status, min, itens, extra = {}) => ({ id, status, criadoEm: ha(min), itens, ...extra });
const it = (quantidade, descricao, extra = {}) => ({ quantidade, descricao, ...extra });

// Luminância relativa e contraste (WCAG) — para garantir que o texto de cada cor se lê.
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contraste = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

try {
  caso('cor do tempo: verde até o 1º limite, amarelo até o 2º, vermelho depois', () => {
    assert.equal(k.faixaTempo(0, LIM), 'ok');
    assert.equal(k.faixaTempo(5, LIM), 'ok');
    assert.equal(k.faixaTempo(6, LIM), 'atencao');
    assert.equal(k.faixaTempo(10, LIM), 'atencao');
    assert.equal(k.faixaTempo(11, LIM), 'atrasado');
  });

  caso('só três cores de status (mais o cinza do cancelado), todas com texto legível', () => {
    assert.deepEqual(Object.keys(k.COR_STATUS).sort(), ['atencao', 'atrasado', 'cancelado', 'ok']);
    for (const [nome, c] of Object.entries(k.COR_STATUS)) {
      assert.match(c.fundo, /^#[0-9A-F]{6}$/, `${nome}: fundo`);
      assert.ok(contraste(c.fundo, c.texto) >= 4.5, `${nome}: contraste ${contraste(c.fundo, c.texto).toFixed(2)} abaixo de 4,5`);
    }
    assert.equal(k.corDoPedido({ status: 'cancelado' }, 30, LIM), k.COR_STATUS.cancelado, 'cancelado é cinza mesmo velho');
    assert.equal(k.corDoPedido({ status: 'preparo' }, 30, LIM), k.COR_STATUS.atrasado);
  });

  caso('atrasado: passou do preparo do pedido OU entrou no vermelho; cancelado nunca', () => {
    assert.equal(k.estaAtrasado({ status: 'preparo', tempoPreparoMin: 8 }, 9, LIM), true, 'passou do preparo, ainda no amarelo');
    assert.equal(k.estaAtrasado({ status: 'preparo', tempoPreparoMin: 20 }, 9, LIM), false);
    assert.equal(k.estaAtrasado({ status: 'preparo' }, 11, LIM), true, 'sem tempo de preparo: vale o vermelho');
    assert.equal(k.estaAtrasado({ status: 'cancelado', tempoPreparoMin: 1 }, 60, LIM), false);
  });

  caso('minutos nunca ficam negativos (relógio do aparelho atrasado)', () => {
    assert.equal(k.minutosDesde(new Date(AGORA + 90000).toISOString(), AGORA), 0);
    assert.equal(k.minutosDesde(ha(7), AGORA), 7);
  });

  const FILA = [
    ped('a', 'preparo', 12, [it(2, 'X-Burger', { complementosTexto: 'sem cebola' }), it(1, 'Batata')], { senha: 41 }),
    ped('b', 'preparo', 7, [it(3, 'X-Burger'), it(2, 'Batata')], { senha: 12, senhaPrefixo: 'D' }),
    ped('c', 'recebido', 2, [it(1, 'X-Burger'), it(1, 'X-Burger')], { mesa: '7' }),
    ped('d', 'pronto', 14, [it(5, 'X-Burger')], { numero: 99 }),
    ped('e', 'cancelado', 5, [it(9, 'Batata')]),
  ];

  caso('contadores das etapas batem com o filtro', () => {
    const n2 = k.contarEtapas(FILA, AGORA, LIM);
    assert.deepEqual(n2, { todos: 5, recebido: 1, preparo: 2, pronto: 1, atrasados: 2 });
    for (const f of k.FILTROS_ETAPA) assert.equal(k.filtrarEtapa(FILA, f.key, AGORA, LIM).length, n2[f.key], f.key);
    assert.ok(!k.filtrarEtapa(FILA, 'preparo', AGORA, LIM).some((p) => p.status === 'cancelado'));
  });

  caso('rótulos em português', () => {
    assert.equal(k.rotuloEtapa('recebido'), 'A iniciar');
    assert.equal(k.rotuloEtapa('preparo'), 'Em preparo');
    assert.equal(k.proximaAcao('recebido'), 'Iniciar');
    assert.equal(k.proximaAcao('preparo'), 'Pronto');
    assert.equal(k.proximaAcao('pronto'), 'Entregar');
    assert.equal(k.identPedido(FILA[0]), 'Senha 41');
    assert.equal(k.identPedido(FILA[1]), 'Senha D-12');
    assert.equal(k.identPedido(FILA[2]), 'Mesa 7');
    assert.equal(k.identPedido(FILA[3]), '#99');
    assert.equal(k.identPedido({}), 'Balcão');
  });

  caso('C9 (RE-6): a troca de tipo ainda não vista diz "AGORA É ENTREGA/RETIRADA"; depois do Visto, não', () => {
    const base = { alteracaoNaoVista: true, alteradoEm: '2026-12-01T22:49:00Z', tipoMudou: { para: 'entrega', em: '2026-12-01T22:49:00Z' } };
    assert.equal(k.trocaDeTipoNaoVista(base), 'entrega');
    assert.equal(k.trocaDeTipoNaoVista({ ...base, tipoMudou: { para: 'retirada', em: base.tipoMudou.em } }), 'retirada');
    // O Visto depois da troca: o aviso que sobrar é de outra alteração (um item), não da troca.
    assert.equal(k.trocaDeTipoNaoVista({ ...base, vistoEm: '2026-12-01T22:50:00Z' }), null);
    assert.equal(k.trocaDeTipoNaoVista({ ...base, alteracaoNaoVista: false }), null);
    assert.equal(k.trocaDeTipoNaoVista({ ...base, tipoMudou: null }), null);
    assert.equal(k.trocaDeTipoNaoVista({ ...base, tipoMudou: { para: 'local', em: base.tipoMudou.em } }), null);
    // KDS-R5-03 (o cenário do auditor, relógios divergentes): a cozinha viu a alteração das 19h14 (recibo por evento, mig 533)
    // e o relógio da loja carimbou o toque às 19h19; a nuvem trocou o tipo às 19h17 — revisão POSTERIOR à vista. O servidor diz
    // "alteração sem Visto"; antes a tela comparava a troca com a HORA do toque (19h19) e caía no rótulo genérico.
    const r5 = (para, visto) => ({
      alteracaoNaoVista: true,
      alteradoEm: '2026-12-01T22:17:00.000Z',
      tipoMudou: { para, em: '2026-12-01T22:17:00.000Z' },
      ...visto,
    });
    const viuAs1914 = { vistoEm: '2026-12-01T22:19:00.000Z', vistoEvento: 'alteracao', vistoRevisao: '2026-12-01T22:14:00.000Z' };
    assert.equal(k.trocaDeTipoNaoVista(r5('entrega', viuAs1914)), 'entrega');
    assert.equal(k.trocaDeTipoNaoVista(r5('retirada', viuAs1914)), 'retirada');
    // Controle: o Visto às 19h15 (pela hora, recibo antigo) — os dois rótulos específicos.
    assert.equal(k.trocaDeTipoNaoVista(r5('entrega', { vistoEm: '2026-12-01T22:15:00.000Z' })), 'entrega');
    assert.equal(k.trocaDeTipoNaoVista(r5('retirada', { vistoEm: '2026-12-01T22:15:00.000Z' })), 'retirada');
    // Controle: a revisão DA TROCA confirmada (Visto dela, mesmo com o relógio da loja atrás) — sem o aviso da troca, mesmo que
    // sobre outra alteração mais nova (um item) por ver.
    const viuATroca = { vistoEm: '2026-12-01T22:16:00.000Z', vistoEvento: 'alteracao', vistoRevisao: '2026-12-01T22:17:00.000Z' };
    assert.equal(k.trocaDeTipoNaoVista(r5('entrega', viuATroca)), null);
    assert.equal(k.trocaDeTipoNaoVista({ ...r5('entrega', viuATroca), alteradoEm: '2026-12-01T22:18:00.000Z' }), null);
    // O Ciente do cancelamento cobre (o cartão cancelado não mostra alteração); evento desconhecido não cobre (o lado seguro).
    assert.equal(k.trocaDeTipoNaoVista(r5('entrega', { vistoEm: '2026-12-01T22:10:00.000Z', vistoEvento: 'cancelado' })), null);
    assert.equal(k.trocaDeTipoNaoVista(r5('entrega', { vistoEm: '2026-12-01T22:30:00.000Z', vistoEvento: 'outro' })), 'entrega');
    // A cópia da tela (`vistoCobreAlteracao`) e a regra do servidor (`common/visto-do-kds.ts`) dizem o mesmo nos mesmos casos.
    const em = '2026-12-01T22:17:00.000Z';
    for (const v of [
      {},
      viuAs1914,
      viuATroca,
      { vistoEm: '2026-12-01T22:15:00.000Z' },
      { vistoEm: '2026-12-01T22:17:00.000Z' },
      { vistoEm: '2026-12-01T22:10:00.000Z', vistoEvento: 'cancelado' },
      { vistoEm: '2026-12-01T22:30:00.000Z', vistoEvento: 'outro' },
      { vistoEm: '2026-12-01T22:30:00.000Z', vistoEvento: 'alteracao', vistoRevisao: null },
      { vistoEm: '2026-12-01T22:30:00.000Z', vistoEvento: '' },
    ])
      assert.equal(k.vistoCobreAlteracao(v, em), visto.vistoCobreAlteracao(v, em), JSON.stringify(v));
    // O cartão mostra o título novo e a linha da embalagem só com a troca.
    const cartao = readFileSync(join(raiz, '..', 'components', 'kds', 'kds-cartao-pedido.tsx'), 'utf8');
    assert.match(cartao, /'AGORA É ENTREGA' : trocaDeTipo === 'retirada' \? 'AGORA É RETIRADA' : 'Pedido alterado'/);
    assert.match(cartao, /data-kds-troca-de-tipo=\{trocaDeTipo\}>A embalagem e o destino mudaram\./);
  });

  caso('cartão da foto (12/11): a senha grande sem "Senha", as etiquetas do lugar e o prazo do preparo', () => {
    assert.equal(k.senhaDoCartao(FILA[0]), '41');
    assert.equal(k.senhaDoCartao(FILA[1]), 'D-12');
    assert.equal(k.senhaDoCartao(FILA[2]), 'Mesa 7');
    assert.equal(k.senhaDoCartao(FILA[3]), '#99');
    assert.equal(k.senhaDoCartao({}), 'Balcão');
    // VIAGEM cheia vem primeiro; a mesa só vira etiqueta quando a senha já é o número grande; o canal com o número dele
    assert.deepEqual(k.etiquetasDoLugar({ senha: 109, consumo: 'viagem', origem: 'balcao' }), [{ texto: 'Viagem', cheia: true }]);
    assert.deepEqual(k.etiquetasDoLugar({ senha: 110, origem: 'balcao' }), [{ texto: 'Balcão' }]);
    assert.deepEqual(k.etiquetasDoLugar({ senha: 111, mesa: 7, origem: 'salao' }), [{ texto: 'Mesa 7' }]);
    assert.deepEqual(k.etiquetasDoLugar({ mesa: 7, origem: 'salao' }), [], 'sem senha a mesa já é o número grande');
    assert.deepEqual(k.etiquetasDoLugar({ origem: 'balcao' }), [], 'sem senha nem número o número grande já diz "Balcão"');
    // Dono, 20/12/2026: "só o número da senha em destaque, com a palavra delivery" — a palavra vem antes do canal.
    assert.deepEqual(k.etiquetasDoLugar({ senha: 241, origem: 'delivery', plataforma: 'iFood', senhaPlataforma: '4821' }), [{ texto: 'Delivery' }, { texto: 'iFood #4821' }]);
    assert.deepEqual(k.etiquetasDoLugar({ senha: 242, origem: 'delivery' }), [{ texto: 'Delivery' }]);
    assert.deepEqual(k.etiquetasDoLugar({ senha: 14, consumo: 'viagem', origem: 'balcao', plataforma: 'Totem' }), [
      { texto: 'Viagem', cheia: true },
      { texto: 'Totem' },
    ]);
    // Dono, 22/12/2026 ("tem um botão de viagem, adicionar outro de mesa"): o "comer aqui" sem número vira MESA no lugar de
    // "Balcão" — como no alto da via; com o número, a mesa já aparece (no número grande ou na etiqueta "Mesa N").
    assert.deepEqual(k.etiquetasDoLugar({ senha: 112, consumo: 'local', origem: 'balcao' }), [{ texto: 'Mesa' }]);
    assert.deepEqual(k.etiquetasDoLugar({ senha: 15, consumo: 'local', origem: 'balcao', plataforma: 'Totem' }), [{ texto: 'Mesa' }, { texto: 'Totem' }]);
    assert.deepEqual(k.etiquetasDoLugar({ mesa: 7, consumo: 'local', origem: 'mesa' }), [], 'com o número, a mesa já é o número grande');
    assert.deepEqual(k.etiquetasDoLugar({ senha: 113, mesa: 7, consumo: 'local', origem: 'salao' }), [{ texto: 'Mesa 7' }]);
    // o prazo: só com o tempo de preparo e antes do pronto
    assert.deepEqual(k.prazoDoPreparo({ status: 'preparo', tempoPreparoMin: 15 }, 9), { preparo: 'Preparo 15 min', resta: 'faltam 6 min' });
    assert.deepEqual(k.prazoDoPreparo({ status: 'recebido', tempoPreparoMin: 15 }, 15), { preparo: 'Preparo 15 min', resta: 'no limite' });
    assert.deepEqual(k.prazoDoPreparo({ status: 'preparo', tempoPreparoMin: 15 }, 18), { preparo: 'Preparo 15 min', resta: 'passou 3 min' });
    assert.equal(k.prazoDoPreparo({ status: 'pronto', tempoPreparoMin: 15 }, 9), null, 'pronto: o rodapé mostra a etapa');
    assert.equal(k.prazoDoPreparo({ status: 'cancelado', tempoPreparoMin: 15 }, 9), null);
    assert.equal(k.prazoDoPreparo({ status: 'preparo' }, 9), null, 'sem tempo de preparo');
    assert.equal(k.prazoDoPreparo({ status: 'preparo', tempoPreparoMin: 0 }, 9), null);
  });

  caso('por item: soma o que falta produzir, fora cancelado e pronto', () => {
    const g = k.agruparPorItem(FILA, AGORA);
    assert.deepEqual(g.map((x) => [x.descricao, x.quantidade]), [['X-Burger', 7], ['Batata', 3]]);
    assert.equal(g[0].minMaisAntigo, 12, 'a cor do item é a do pedido mais antigo');
    assert.deepEqual(g[0].linhas.map((l) => [l.pedido.id, l.item.quantidade, l.min]), [['a', 2, 12], ['b', 3, 7], ['c', 2, 2]], 'pedidos do mais antigo para o mais novo; iguais dentro do pedido somam');
    assert.equal(g[0].linhas[0].item.complementosTexto, 'sem cebola', 'o complemento fica na linha do pedido');
  });

  caso('por item: o mais antigo vem primeiro; empate decide a quantidade', () => {
    const g = k.agruparPorItem([ped('n', 'recebido', 1, [it(9, 'Suco')]), ped('v', 'preparo', 20, [it(1, 'Pudim')]), ped('w', 'preparo', 20, [it(4, 'Filé')])], AGORA);
    assert.deepEqual(g.map((x) => x.descricao), ['Filé', 'Pudim', 'Suco']);
  });

  caso('resumo: mesma soma, da maior quantidade para a menor, contando pedidos', () => {
    assert.deepEqual(k.somarItens(FILA), [
      { descricao: 'X-Burger', quantidade: 7, pedidos: 3 },
      { descricao: 'Batata', quantidade: 3, pedidos: 2 },
    ]);
    assert.deepEqual(k.somarItens([]), []);
    assert.equal(k.pedidoTemItem(FILA[0], 'Batata'), true);
    assert.equal(k.pedidoTemItem(FILA[3], 'X-Burger'), false, 'pedido pronto não se destaca');
    assert.equal(k.pedidoTemItem(FILA[4], 'Batata'), false, 'cancelado não se destaca');
  });

  caso('agregar itens iguais dentro do pedido', () => {
    const r = k.agregarItens([it('1', 'A'), it(2, 'A'), it(1, 'A', { observacao: 'sem sal' })]);
    assert.deepEqual(r.map((x) => [x.descricao, x.quantidade, x.observacao ?? '']), [['A', 3, ''], ['A', 1, 'sem sal']]);
  });

  const fora = { tag: 'BODY', ehCampoSenha: false };
  const botao = { tag: 'BUTTON', ehCampoSenha: false };
  const select = { tag: 'SELECT', ehCampoSenha: false };
  const campo = { tag: 'INPUT', ehCampoSenha: true };
  const outroCampo = { tag: 'INPUT', ehCampoSenha: false };

  caso('teclado: número e Enter fora do campo são sempre da senha (e a tecla é tomada)', () => {
    for (const alvo of [fora, botao, select]) {
      assert.deepEqual(k.decidirTecla('teclado', '7', alvo), { acao: 'digito', tomar: true }, alvo.tag);
      assert.deepEqual(k.decidirTecla('teclado', 'Enter', alvo), { acao: 'enter', tomar: true }, `${alvo.tag}: Enter não aciona o botão`);
      assert.deepEqual(k.decidirTecla('teclado', 'Backspace', alvo), { acao: 'apagar', tomar: true }, alvo.tag);
    }
    assert.equal(k.decidirTecla('teclado', 'Tab', botao).acao, 'ignorar', 'Tab continua navegando');
    assert.equal(k.decidirTecla('teclado', ' ', botao).acao, 'ignorar', 'Espaço continua acionando o botão');
    assert.equal(k.decidirTecla('teclado', 'ArrowDown', select).acao, 'ignorar', 'setas do seletor continuam');
  });

  caso('toque: nada depende do foco — Enter num botão é do botão', () => {
    assert.equal(k.decidirTecla('toque', 'Enter', botao).acao, 'ignorar');
    assert.equal(k.decidirTecla('toque', '7', select).acao, 'ignorar');
    assert.deepEqual(k.decidirTecla('toque', '7', fora), { acao: 'digito', tomar: false }, 'número solto ainda cai na senha, como sempre foi');
    assert.deepEqual(k.decidirTecla('toque', 'Enter', fora), { acao: 'enter', tomar: false });
  });

  // 20/12/2026: quem tocava num botão e depois digitava a senha (ou o código) apertava o BOTÃO com o Enter.
  caso('toque, com número já digitado: o Enter é da senha, mesmo com um botão em foco', () => {
    assert.deepEqual(k.decidirTecla('toque', 'Enter', botao, true), { acao: 'enter', tomar: true }, 'toma a tecla: o botão não é apertado');
    assert.deepEqual(k.decidirTecla('toque', 'Enter', fora, true), { acao: 'enter', tomar: false });
    assert.equal(k.decidirTecla('toque', 'Enter', select, true).acao, 'ignorar', 'o seletor aberto continua dele');
    assert.equal(k.decidirTecla('toque', 'Enter', outroCampo, true).acao, 'ignorar');
    assert.equal(k.decidirTecla('toque', ' ', botao, true).acao, 'ignorar', 'Espaço continua acionando o botão');
  });

  // A tela dividida (dono, 20/12/2026): o lado sai do número GRANDE do cartão.
  caso('pares à esquerda, ímpares à direita: pela senha; sem ela, pela mesa ou pelo número; nenhum pedido some', () => {
    assert.equal(k.ladoDaSenha({ senha: 12 }), 'par');
    assert.equal(k.ladoDaSenha({ senha: '241', senhaPrefixo: 'D' }), 'impar');
    assert.equal(k.ladoDaSenha({ senha: 10 }), 'par');
    assert.equal(k.ladoDaSenha({ senha: 12, mesa: '7' }), 'par', 'com senha, o número grande é ela');
    assert.equal(k.ladoDaSenha({ mesa: '7' }), 'impar');
    assert.equal(k.ladoDaSenha({ mesa: 'Varanda 4' }), 'par');
    assert.equal(k.ladoDaSenha({ mesa: 'Varanda', numero: 3 }), 'par', 'mesa sem número: com os pares, como o cartão mostra');
    assert.equal(k.ladoDaSenha({ numero: 99 }), 'impar');
    assert.equal(k.ladoDaSenha({}), 'par');
    const lista = [12, 241, 14, 15, 250].map((senha) => ({ senha }));
    const [pares, impares] = k.dividirEmLados(lista);
    assert.deepEqual([pares.map((p) => p.senha), impares.map((p) => p.senha)], [[12, 14, 250], [241, 15]], 'cada lado na ordem da fila');
    assert.deepEqual(k.dividirEmLados(undefined), [[], []]);
  });

  caso('códigos do teclado: os MESMOS códigos, padrões e textos do servidor (backend/src/common/codigos-do-kds.ts)', () => {
    assert.deepEqual([...codigosTela.CODIGOS_DO_KDS], [...codigosServidor.CODIGOS_DO_KDS]);
    assert.deepEqual(codigosTela.CODIGOS_PADRAO, codigosServidor.CODIGOS_PADRAO);
    assert.deepEqual(codigosTela.ROTULO_DO_CODIGO, codigosServidor.ROTULO_DO_CODIGO);
    assert.deepEqual([codigosTela.CODIGO_MIN, codigosTela.CODIGO_MAX], [codigosServidor.CODIGO_MIN, codigosServidor.CODIGO_MAX]);
    for (const s of [undefined, null, {}, [], 'x', { dividir: '' }, { dividir: 5555, som: '7777' }, { som: '12', escuro: '123456', xyz: '1' }])
      assert.deepEqual(codigosTela.codigosDoKds(s), codigosServidor.codigosDoKds(s), JSON.stringify(s));
    // O que o formulário marca é o que o servidor recusa, caso a caso.
    const padrao = codigosTela.CODIGOS_PADRAO;
    for (const mudado of [{}, { som: '123' }, { som: '1234567' }, { som: '12a4' }, { som: '5555' }, { dividir: '', som: '5555' }, { somar: '6666', escuro: '6666' }]) {
      const c = { ...padrao, ...mudado };
      const doServidor = !codigosServidor.lerCodigosDoKds({ codigos: c }).ok || codigosServidor.codigoRepetido(c) !== null;
      assert.equal(Object.keys(codigosTela.errosDosCodigos(c)).length > 0, doServidor, JSON.stringify(mudado));
    }
    // Só o número inteiro é código: pedaço e número com a série continuam senha.
    assert.equal(codigosTela.configDoCodigo(padrao, '5555'), 'dividir');
    assert.equal(codigosTela.configDoCodigo(padrao, ' 5555 '), 'dividir');
    for (const s of ['555', '55555', 'D-5555', 'D5555', '', undefined]) assert.equal(codigosTela.configDoCodigo(padrao, s), null, String(s));
    assert.equal(codigosTela.configDoCodigo({ ...padrao, dividir: '' }, '5555'), null, 'código desligado');
    assert.equal(codigosTela.configDoCodigo({ ...padrao, som: '7777' }, '7777'), 'som');
  });

  caso('nos dois modos: o campo da senha e os outros campos tratam a própria tecla', () => {
    for (const uso of ['toque', 'teclado']) {
      assert.equal(k.decidirTecla(uso, '7', campo).acao, 'ignorar');
      assert.equal(k.decidirTecla(uso, 'Enter', campo).acao, 'ignorar');
      assert.equal(k.decidirTecla(uso, '7', outroCampo).acao, 'ignorar');
    }
  });

  caso('forma de uso: a escolha vale; sem escolha, adivinha pelo aparelho', () => {
    assert.equal(k.formaDeUso('toque', false), 'toque');
    assert.equal(k.formaDeUso('teclado', true), 'teclado');
    assert.equal(k.formaDeUso('', true), 'toque');
    assert.equal(k.formaDeUso(null, false), 'teclado');
    assert.equal(k.formaDeUso('qualquer', false), 'teclado');
  });

  // Auditoria do KDS (20/10/2026): o evento de produção vem para a empresa inteira — só o cartão DESTA tela apita e alerta.
  caso('só o cartão desta tela apita e alerta (fila deste KDS + sub-filtro escolhido aqui)', () => {
    const lista = [
      { id: 'a', plataforma: 'iFood', origem: 'delivery' },
      { id: 'b', plataforma: 'Anota AI', origem: 'delivery' },
      { id: 'c', plataforma: null, origem: 'mesa' },
    ];
    assert.equal(k.cartaoNaTela(lista, 'x', 'todos', 'todos'), undefined); // outro KDS, outra loja: não é daqui
    assert.equal(k.cartaoNaTela(lista, 'a', 'todos', 'todos')?.id, 'a');
    assert.equal(k.cartaoNaTela(lista, 'a', 'delivery', 'todos')?.id, 'a');
    assert.equal(k.cartaoNaTela(lista, 'a', 'delivery', 'marketplace')?.id, 'a');
    assert.equal(k.cartaoNaTela(lista, 'b', 'delivery', 'marketplace'), undefined); // escondido pelo sub-filtro
    assert.equal(k.cartaoNaTela(lista, 'b', 'delivery', 'digital')?.id, 'b');
    assert.equal(k.cartaoNaTela(lista, 'c', 'balcao', 'mesa')?.id, 'c');
    assert.equal(k.cartaoNaTela(lista, 'c', 'balcao', 'pdv'), undefined);
    assert.equal(k.cartaoNaTela(null, 'a', 'todos', 'todos'), undefined); // a recarga falhou: sem som
  });

  caso('o sub-filtro de origem (o que a tela mostra) é a mesma regra do som', () => {
    assert.equal(k.grupoPedido({ plataforma: '99Food' }, 'delivery'), 'marketplace');
    assert.equal(k.grupoPedido({ plataforma: 'Cardápio Web' }, 'delivery'), 'digital');
    assert.equal(k.grupoPedido({ plataforma: 'Totem GoGeM' }, 'balcao'), 'totem');
    assert.equal(k.grupoPedido({ origem: 'comanda' }, 'balcao'), 'mesa');
    assert.equal(k.grupoPedido({ origem: 'garcom' }, 'balcao'), 'garcom');
    assert.equal(k.grupoPedido({}, 'balcao'), 'pdv');
  });

  // O KDS do servidor da loja nunca conectava ao tempo real: o socket tinha conta própria e, lá, ficava sem endereço.
  caso('tempo real e API pela mesma regra: no servidor da loja, o host da página na porta da API', () => {
    const pagina = { protocol: 'https:', hostname: '192.168.0.10' };
    const loja = o.baseDaApi({ edge: '1', apiUrl: '', portaApi: '' }, pagina);
    assert.equal(loja, 'https://192.168.0.10:3002/api/v1');
    assert.equal(o.origemDoTempoReal(loja), 'https://192.168.0.10:3002'); // nunca vazio (era a porta do app → 404)
    assert.equal(o.baseDaApi({ edge: '1', portaApi: '4002' }, { protocol: 'https:', hostname: 'regem.local' }), 'https://regem.local:4002/api/v1');
    assert.equal(o.baseDaApi({ edge: '1', apiUrl: '' }, null), 'https://api.dmsregem.com/api/v1'); // fora do navegador
    const nuvem = o.baseDaApi({ apiUrl: 'https://api.dmsregem.com/api/v1' }, pagina);
    assert.equal(o.origemDoTempoReal(nuvem), 'https://api.dmsregem.com');
    assert.equal(o.baseDaApi({ apiUrl: '' }, pagina), 'https://api.dmsregem.com/api/v1'); // vazio vale a nuvem
  });

  caso('o tempo real usa a regra da API (nada de endereço próprio no rt.ts)', () => {
    const rt = readFileSync(join(raiz, 'rt.ts'), 'utf8');
    assert.match(rt, /origemDoTempoReal\(apiBase\(\)\)/);
    assert.doesNotMatch(rt, /process\.env\.NEXT_PUBLIC_API_URL/);
  });

  // ERR-264: cor fixa escolhida num tema reprovava no outro ("Marcar todos" 3,3:1 no claro, "salvo" 2,4:1 no escuro).
  caso('tema do KDS: todo texto se lê nos DOIS temas (≥ 4,5:1), e a ação dourada também', () => {
    for (const [nomeTema, t] of Object.entries(tema.TEMAS_KDS)) {
      const pares = [
        ['texto', t.text, [t.bg, t.panel, t.panel2]],
        ['secundário', t.muted, [t.bg, t.panel, t.panel2]],
        ['erro', t.erro, [t.bg, t.panel, t.panel2]],
        ['feito', t.feito, [t.bg, t.panel, t.panel2]],
        ['link', t.link, [t.bg, t.panel, t.panel2]],
        // Versão 2 (onda 2, 11/11/2026): a cor da prioridade vai só no texto, sobre o claro do painel.
        ['urgente', t.urg, [t.bg, t.panel, t.panel2]],
        ['atenção', t.aten, [t.bg, t.panel, t.panel2]],
        ['aviso', t.info, [t.bg, t.panel, t.panel2]],
        ['positivo', t.ok, [t.bg, t.panel, t.panel2]],
        // Adicionais e observação em vermelho (04/12/2026): no cartão e na faixa da observação; a etiqueta OBS cheia.
        ['adicionais e observação', t.destaque, [t.bg, t.panel, t.panel2]],
        ['etiqueta OBS', t.panel, [t.destaque]],
        ['aviso do toque', t.invFg, [t.invBg]],
        ['erro do toque', t.urg, [t.panel]],
      ];
      for (const [quem, cor, fundos] of pares)
        for (const fundo of fundos)
          assert.ok(contraste(cor, fundo) >= 4.5, `${nomeTema}: ${quem} ${cor} sobre ${fundo} = ${contraste(cor, fundo).toFixed(2)}`);
    }
    assert.ok(contraste(tema.ACAO_KDS.texto, tema.ACAO_KDS.fundo) >= 4.5, 'ação dourada');
  });

  // A trava do pedido enquanto o cliente altera (mig 517): a MESMA regra do servidor — só o "Pronto" final espera.
  caso('cliente alterando: só o "Pronto" final espera; o Iniciar, a passagem de estação e a trava vencida seguem', () => {
    const agora = Date.parse('2026-11-28T22:52:00Z');
    const ate = '2026-11-28T23:00:00.000Z';
    assert.equal(k.travadoAgora({ travadoAte: ate, status: 'preparo' }, agora), true);
    assert.equal(k.travadoAgora({ travadoAte: ate, status: 'preparo' }, Date.parse(ate) + 1), false); // venceu
    assert.equal(k.travadoAgora({ travadoAte: ate, status: 'cancelado' }, agora), false);
    assert.equal(k.travadoAgora({ travadoAte: null, status: 'preparo' }, agora), false);
    assert.equal(k.prontoEsperaOCliente({ travadoAte: ate, status: 'preparo' }, agora, null), true);
    assert.equal(k.prontoEsperaOCliente({ travadoAte: ate, status: 'recebido' }, agora, null), false); // "Iniciar" segue
    assert.equal(k.prontoEsperaOCliente({ travadoAte: ate, status: 'preparo' }, agora, 'Montagem'), false); // passagem segue
    assert.equal(k.prontoEsperaOCliente({ travadoAte: ate, status: 'recebido' }, agora, null, { usaPreparo: false }), true);
    assert.equal(k.prontoEsperaOCliente({ travadoAte: null, status: 'preparo' }, agora, null), false);
  });

  // TR-9 (31/12/2026): o texto que marca a trava é o MESMO dos dois lados, e só a saída da loja espera o pagamento.
  caso('cliente pagando no Pix: o "Pronto" segue; o "Despachar" e o "Entregue" esperam; a retirada ainda chama a senha', () => {
    const agora = Date.parse('2026-12-31T03:20:00Z');
    const travadoAte = '2026-12-31T03:30:00.000Z';
    const travaQuer = pagamentoServidor.querPagarNoPix(30.5);
    assert.equal(pagamentoTela.COMECO_DO_PAGAR_NO_PIX, pagamentoServidor.COMECO_DO_PAGAR_NO_PIX);
    for (const quer of [travaQuer, 'Cancelar o pedido', '➕ 1 Batata frita', '', null])
      assert.equal(pagamentoTela.ehPausaDoPagamento(quer), pagamentoServidor.ehTravaDePagamento(quer));
    assert.equal(k.prontoEsperaOCliente({ travadoAte, travaQuer, status: 'preparo' }, agora, null), false);
    const entrega = { origem: 'delivery', travadoAte, travaQuer };
    const retirada = { origem: 'balcao', travadoAte, travaQuer };
    assert.equal(k.despachoEsperaOCliente(entrega, 'pronto', agora), true);
    assert.equal(k.despachoEsperaOCliente(entrega, 'entregue', agora), true);
    assert.equal(k.despachoEsperaOCliente(retirada, 'pronto', agora), false);
    assert.equal(k.despachoEsperaOCliente(retirada, 'entregue', agora), true);
    assert.equal(k.despachoEsperaOCliente(entrega, 'pronto', Date.parse(travadoAte) + 1), false); // venceu
    assert.equal(k.despachoEsperaOCliente({ ...entrega, travadoAte: null }, 'entregue', agora), false);
    assert.equal(k.despachoEsperaOCliente(entrega, undefined, agora), false);
    // A mudança do pedido segura também a senha da retirada (como sempre).
    assert.equal(k.despachoEsperaOCliente({ ...retirada, travaQuer: '➕ 1 Batata frita' }, 'pronto', agora), true);
  });

  caso('estação com "vai para": o botão diz para onde o cartão vai', () => {
    assert.equal(k.proximaAcaoNaEstacao('preparo', 'Montagem'), 'Pronto → Montagem');
    assert.equal(k.proximaAcaoNaEstacao('preparo', null), 'Pronto');
    assert.equal(k.proximaAcaoNaEstacao('recebido', 'Montagem'), 'Iniciar');
  });

  // Auditoria do KDS (11/11/2026): prioridade desconhecida ('baixa', 'media') não passa na frente do cancelado.
  caso('rodapé: o urgente vence; prioridade desconhecida vale como alta (nunca na frente do CANCELADO)', () => {
    const cancelado = { id: 'c', prioridade: 'danger', em: '2026-11-11T10:00:00Z' };
    const compra = { id: 'b', prioridade: 'baixa', em: '2026-11-11T10:05:00Z' }; // mais nova, mas não urgente
    assert.equal(k.escolherAlertaDoRodape([cancelado, compra]).id, 'c');
    assert.equal(k.escolherAlertaDoRodape([compra, cancelado]).id, 'c');
    const info = { id: 'i', prioridade: 'info', em: '2026-11-11T10:06:00Z' };
    assert.equal(k.escolherAlertaDoRodape([info, compra]).id, 'b'); // desconhecida = alta > info
    const alta = { id: 'a', prioridade: 'alta', em: '2026-11-11T10:07:00Z' };
    assert.equal(k.escolherAlertaDoRodape([compra, alta]).id, 'a'); // empate: o mais recente
    assert.equal(k.escolherAlertaDoRodape([]), null);
  });

  // As medidas da cozinha (mig 622): o pedido de medir um equipamento fica no rodapé até alguém anotar, então espera atrás de todos, até do
  // positivo; a comida que esfria tem 2 horas e segue a prioridade dela. O que a tela esconde não está na faixa: o de trás conta o tempo.
  caso('rodapé: o pedido de medir um equipamento espera atrás de todos, e o escondido não segura ninguém', () => {
    const medir = { id: 'm', prioridade: 'alta', em: '2026-11-11T10:09:00Z', ref: 'medir:aparelho:x:1', restanteSeg: 0, fica: true };
    const esfria = { id: 'e', prioridade: 'alta', em: '2026-11-11T10:08:00Z', ref: 'medir:esfriamento:x:1', restanteSeg: 0, fica: true };
    const fora = { id: 'f', prioridade: 'alta', em: '2026-11-11T10:07:00Z', ref: 'fora:aparelho:x:1', restanteSeg: 0, fica: true };
    const info = { id: 'i', prioridade: 'info', em: '2026-11-11T10:01:00Z', restanteSeg: 5 };
    const ok = { id: 'o', prioridade: 'ok', em: '2026-11-11T10:00:00Z', restanteSeg: 5 };
    assert.deepEqual(k.ordenarAlertas([medir, ok, fora, esfria, info]).map((a) => a.id), ['e', 'f', 'i', 'o', 'm']);
    assert.equal(k.escolherAlertaDoRodape([medir]).id, 'm', 'sozinho, ele aparece');
    const contar = (as, naTela) => k.passarUmSegundo(as, naTela).map((a) => `${a.id}:${a.restanteSeg}`);
    assert.deepEqual(contar([medir, ok]), ['m:0', 'o:4'], 'o que sai sozinho passa na frente e conta');
    assert.deepEqual(contar([esfria, info]), ['e:0', 'i:5'], 'o que esfria segura os outros, como todo o que fica');
    assert.deepEqual(contar([esfria, info], (a) => a.id !== 'e'), ['e:0', 'i:4'], 'escondido: não está na faixa');
    const soEscondido = [esfria];
    assert.equal(k.passarUmSegundo(soEscondido, () => false), soEscondido, 'nada na faixa, nada muda');
  });

  caso('aviso: o texto é título — detalhe; a prioridade se lê pela palavra (desconhecida = atenção)', () => {
    assert.equal(k.textoDoAlerta({ titulo: 'Pedido alterado', detalhe: 'Senha D-12' }), 'Pedido alterado — Senha D-12');
    assert.equal(k.textoDoAlerta({ titulo: 'Lavar as mãos' }), 'Lavar as mãos');
    assert.equal(k.rotuloDaPrioridade('danger'), '⚠ Urgente');
    assert.equal(k.rotuloDaPrioridade('alta'), '▲ Atenção');
    assert.equal(k.rotuloDaPrioridade('info'), '● Aviso');
    assert.equal(k.rotuloDaPrioridade('ok'), '✓ Positivo');
    assert.equal(k.prioridadeDoRodape('baixa'), 'alta');
    assert.equal(k.rotuloDaPrioridade(undefined), '▲ Atenção');
  });

  // Onda 2 (aprovada em 11/11/2026, A7): o aviso fica PARADO; o que fica até o "Ciente" não conta nem sai sozinho, e
  // enquanto ele está na faixa os outros esperam; só o mostrado conta o tempo.
  caso('rodapé: só o mostrado conta o tempo; o que fica até o Ciente não sai sozinho e segura os outros', () => {
    const em = (min) => new Date(AGORA - min * 60000).toISOString();
    const loja = { id: 'l', prioridade: 'alta', em: em(2), restanteSeg: 2 };
    const info = { id: 'i', prioridade: 'info', em: em(1), restanteSeg: 5 };
    let as = k.passarUmSegundo([loja, info]);
    assert.deepEqual(as.map((a) => `${a.id}:${a.restanteSeg}`), ['l:1', 'i:5'], 'só o mostrado (alta) conta');
    as = k.passarUmSegundo(as);
    assert.deepEqual(as.map((a) => a.id), ['i'], 'zerou: sai, o próximo assume');
    const cancelado = { id: 'c', prioridade: 'danger', em: em(0), restanteSeg: 0, fica: true };
    as = k.passarUmSegundo([cancelado, info]);
    assert.deepEqual(as.map((a) => `${a.id}:${a.restanteSeg}`), ['c:0', 'i:5'], 'o cancelado fica e o outro espera');
    for (let s = 0; s < 120; s++) as = k.passarUmSegundo(as);
    assert.ok(as.some((a) => a.id === 'c'), 'dois minutos depois o cancelado continua até o Ciente');
    assert.deepEqual(k.ordenarAlertas([info, loja, cancelado]).map((a) => a.id), ['c', 'l', 'i']);
    assert.deepEqual(k.passarUmSegundo([]), []);
    // Um urgente do cadastro, mais NOVO, passa na frente do cancelado e conta o tempo dele — o cancelado (que fica até o
    // Ciente, com 0 s) não pode sair sozinho por isso.
    const urgenteDoCadastro = { id: 'u', prioridade: 'danger', em: new Date(AGORA).toISOString(), restanteSeg: 2 };
    const canceladoAntes = { ...cancelado, em: em(1) };
    as = k.passarUmSegundo([canceladoAntes, urgenteDoCadastro]);
    assert.deepEqual(as.map((a) => `${a.id}:${a.restanteSeg}`), ['c:0', 'u:1'], 'o cancelado espera atrás do urgente mais novo');
    as = k.passarUmSegundo(as);
    assert.deepEqual(as.map((a) => a.id), ['c'], 'o urgente do cadastro sai no tempo dele; o cancelado continua até o Ciente');
  });

  caso('aviso de cada toque: o que o servidor fez (etapa, outro KDS, entregue)', () => {
    const nome = (id) => ({ k2: 'Montagem' })[id];
    assert.equal(k.textoDoToque('Senha B-12', { ok: true, status: 'preparo' }, nome), 'Senha B-12 → Em preparo');
    assert.equal(k.textoDoToque('Senha B-12', { ok: true, status: 'pronto' }, nome), 'Senha B-12 → Pronto');
    assert.equal(k.textoDoToque('Senha B-12', { ok: true, status: 'recebido', passouPara: 'k2' }, nome), 'Senha B-12 → Montagem');
    assert.equal(k.textoDoToque('Senha B-12', { ok: true, status: 'recebido', passouPara: 'k9' }, nome), 'Senha B-12 → próximo KDS');
    assert.equal(k.textoDoToque('Mesa 7', { ok: true, status: 'entregue' }, nome), 'Mesa 7 entregue');
    assert.equal(k.textoDoToque('Mesa 7', null, nome), 'Mesa 7 avançou');
  });

  // Onda 2 (O10, decisão do dono: visível desde o aceite, contando 30 min antes).
  caso('encomenda: neutra e fora de "Atrasados" até 30 min antes; depois conta a partir dali', () => {
    const para = (min) => new Date(AGORA + min * 60000).toISOString();
    const enc = ped('e', 'recebido', 95, [it(20, 'Mini X-Burger')], { encomendaPara: para(73) }); // aceita há 95 min, para daqui a 73
    assert.equal(k.encomendaAguarda(enc, AGORA), true);
    assert.equal(k.atrasadoAgora(enc, AGORA, LIM), false, 'aceita há 95 min, mas não está atrasada');
    assert.equal(k.inicioDoTempo(enc), new Date(para(73)).getTime() - 30 * 60000, 'começa 30 min antes');
    assert.equal(k.contarEtapas([enc], AGORA, LIM).atrasados, 0);
    assert.equal(k.somarItens([enc], AGORA).length, 0, 'ainda não entra no que falta produzir');
    assert.equal(k.somarItens([enc]).length, 1, 'sem a hora, conta como antes');
    // 20 min depois do começo do preparo (= 10 min antes do horário): já conta, e está atrasada pelos limites.
    const depois = new Date(para(73)).getTime() - 10 * 60000;
    assert.equal(k.encomendaAguarda(enc, depois), false);
    assert.equal(k.minutosDoCartao(enc, depois), 20);
    assert.equal(k.atrasadoAgora(enc, depois, LIM), true);
    // Pedido em cima da hora (entrou 10 min antes do começo do preparo já ter passado): conta da entrada.
    const emCima = ped('c', 'recebido', 2, [it(1, 'X')], { encomendaPara: para(15) });
    assert.equal(k.encomendaAguarda(emCima, AGORA), false);
    assert.equal(k.minutosDoCartao(emCima, AGORA), 2);
    // Sem horário: igual a antes.
    const comum = ped('n', 'preparo', 12, [it(1, 'X')]);
    assert.equal(k.minutosDoCartao(comum, AGORA), 12);
    assert.equal(k.atrasadoAgora(comum, AGORA, LIM), true);
    // Cancelada nunca "aguarda".
    assert.equal(k.encomendaAguarda({ ...enc, status: 'cancelado' }, AGORA), false);
  });

  // Onda 2 (A13, mig 408; decisão do dono: gestão desligada no preparo, ligada no despacho).
  caso('avisos de cada tela: a MESMA regra do servidor (backend/src/common/avisos-do-kds.ts)', () => {
    assert.deepEqual([...k.TIPOS_DE_AVISO], [...avisosServidor.TIPOS_DE_AVISO]);
    for (const escopo of ['producao', 'despacho', 'entrega', 'avisos', null, undefined, ''])
      assert.deepEqual(k.avisosPadrao(escopo), avisosServidor.avisosPadrao(escopo), `padrão de ${escopo}`);
    const salvos = [{ gestao: true }, { chegou: true, estoque: false }, { gestao: 'sim', xyz: false }, [true], null, undefined, 'x'];
    for (const s of salvos)
      for (const escopo of ['producao', 'despacho', null])
        assert.deepEqual(k.avisosDoKds(escopo, s), avisosServidor.avisosDoKds(escopo, s), `${escopo} + ${JSON.stringify(s)}`);
    assert.equal(k.avisosPadrao('producao').gestao, false);
    assert.equal(k.avisosPadrao('despacho').gestao, true);
  });

  // Pedido do dono, 02/12/2026 (mig 547): só opções que a tela do KDS já tinha, as mesmas nos dois lados.
  caso('como cada KDS abre: as MESMAS opções e a mesma leitura do servidor (backend/src/common/abertura-do-kds.ts)', () => {
    assert.deepEqual(JSON.parse(JSON.stringify(aberturaTela.OPCOES_DA_ABERTURA)), JSON.parse(JSON.stringify(aberturaServidor.OPCOES_DA_ABERTURA)));
    assert.deepEqual(aberturaTela.ROTULO_DO_CAMPO, aberturaServidor.ROTULO_DO_CAMPO);
    for (const escopo of ['producao', 'despacho', 'entrega', 'avisos', null, undefined, ''])
      assert.deepEqual(aberturaTela.camposDoTipo(escopo), aberturaServidor.camposDoTipo(escopo), `campos de ${escopo}`);
    const salvos = [
      { canal: 'todos', ver: 'item', letra: '125', em: '2026-12-02T20:00:00.000Z', por: 'Ana' },
      { canal: 'ifood', letra: 125, som: true },
      { etapa: 'atrasados', resumo: 'fechado', xyz: 1 },
      { dividir: 'dividida' }, { dividir: true },
      [true], null, undefined, 'x',
    ];
    for (const s of salvos)
      for (const escopo of ['producao', 'despacho', 'entrega', null])
        assert.deepEqual(aberturaTela.lerAbertura(escopo, s), aberturaServidor.aberturaDoKds(escopo, s), `${escopo} + ${JSON.stringify(s)}`);
    // Todo valor tem o texto da tela, e o padrão da gaveta é um valor válido de cada opção.
    for (const c of aberturaTela.CAMPOS_DA_ABERTURA) {
      for (const v of aberturaTela.OPCOES_DA_ABERTURA[c]) assert.ok(aberturaTela.ROTULO_DO_VALOR[c][v], `rótulo de ${c}=${v}`);
      assert.ok(aberturaTela.OPCOES_DA_ABERTURA[c].includes(aberturaTela.ABERTURA_PADRAO[c]), `padrão de ${c}`);
    }
    // Os valores são os da própria tela do KDS (os filtros de etapa e os subfiltros de canal que ela já tinha).
    assert.deepEqual([...aberturaTela.OPCOES_DA_ABERTURA.etapa], k.FILTROS_ETAPA.map((f) => f.key));
    // O aviso da gaveta: o canal decide o que o KDS recebe (21/12/2026); os filtros de dentro do canal só escondem.
    assert.equal(aberturaTela.oQueOCanalRecebe({ canal: 'balcao' }), 'só os pedidos do balcão, do salão, do totem e da retirada');
    assert.equal(aberturaTela.oQueOCanalRecebe({ canal: 'delivery' }), 'só as entregas');
    for (const canal of ['todos', undefined]) assert.equal(aberturaTela.oQueOCanalRecebe({ canal }), null);
    assert.deepEqual(aberturaTela.oQueOFiltroEsconde({ canal: 'balcao', filtroBalcao: 'totem' }), ['o balcão e o salão fora de "Totens"']);
    assert.deepEqual(aberturaTela.oQueOFiltroEsconde({ canal: 'balcao', filtroDelivery: 'marketplace' }), []);
    assert.deepEqual(aberturaTela.oQueOFiltroEsconde({ canal: 'todos', filtroDelivery: 'todos', filtroBalcao: 'todos' }), []);
  });

  caso('avisos de cada tela: cancelado e alterado sempre; tipo desconhecido vale como alerta da loja', () => {
    const preparo = k.avisosPadrao('producao');
    assert.equal(k.recebeAviso(preparo, 'gestao'), false);
    assert.equal(k.recebeAviso(preparo, 'chegou'), false);
    assert.equal(k.recebeAviso(preparo, 'estoque'), true);
    assert.equal(k.recebeAviso({ ...preparo, loja: false }, 'cancelado'), true);
    assert.equal(k.recebeAviso({ ...preparo, loja: false }, 'alterado'), true);
    assert.equal(k.recebeAviso({ ...preparo, loja: false }, 'algo-novo'), false, 'desconhecido segue o "alertas da loja"');
    assert.equal(k.recebeAviso(preparo, undefined), true);
    // A aba "Avisos" mostra todos os tipos, e só cancelado/alterado travados.
    assert.deepEqual(k.AVISOS_DA_TELA.filter((t) => t.trava).map((t) => t.k), ['cancelado', 'alterado']);
    assert.deepEqual(k.AVISOS_DA_TELA.filter((t) => !t.trava).map((t) => t.k), [...k.TIPOS_DE_AVISO]);
  });

  // Onda 2 (A9, mig 409): o alerta cadastrado vai para os KDS escolhidos.
  caso('alerta para os KDS escolhidos: sem lista = todos; o aparelho sem KDS escolhido recebe todos', () => {
    assert.equal(k.alertaParaEstaTela({ kds: ['fritadeira'] }, 'fritadeira'), true);
    assert.equal(k.alertaParaEstaTela({ kds: ['fritadeira'] }, 'chapa'), false);
    assert.equal(k.alertaParaEstaTela({ kds: null }, 'chapa'), true);
    assert.equal(k.alertaParaEstaTela({ kds: [] }, 'chapa'), true);
    assert.equal(k.alertaParaEstaTela({}, 'chapa'), true);
    assert.equal(k.alertaParaEstaTela({ kds: ['fritadeira'] }, ''), true, 'loja de um KDS só');
  });

  caso('faixa da pausa: até quando e o contador; "reabre em" nos minutos do aviso; fim do dia sem contador; passou = reabriu', () => {
    const daqui = (s) => new Date(AGORA + s * 1000).toISOString();
    const ifood = { canal: 'ifood', nome: 'iFood', ate: daqui(754), motivo: 'Trocando o gás' };
    const f = k.faixaDaPausa(ifood, AGORA, 5);
    assert.match(f.texto, /^iFood pausado até \d{2}:\d{2}$/);
    assert.equal(f.detalhe, ' · Trocando o gás');
    assert.equal(f.contador, '12:34');
    assert.equal(f.logo, false);
    const logo = k.faixaDaPausa({ ...ifood, ate: daqui(299) }, AGORA, 5);
    assert.equal(logo.texto, 'iFood reabre em 5 min');
    assert.match(logo.detalhe, /^ · às \d{2}:\d{2} · Trocando o gás$/);
    assert.equal(logo.contador, '04:59');
    assert.equal(logo.logo, true);
    assert.equal(k.faixaDaPausa({ ...ifood, ate: daqui(299) }, AGORA, 0).logo, false, 'aviso desligado na loja: nunca âmbar');
    assert.equal(k.faixaDaPausa({ ...ifood, ate: daqui(2 * 3600 + 5) }, AGORA, 5).contador, '2:00:05');
    const da99 = k.faixaDaPausa({ canal: 'food99', nome: '99', ate: daqui(6 * 3600), fimDoDia: true, motivo: 'Sem entregador' }, AGORA, 5);
    assert.deepEqual(da99, { texto: '99 pausada até o fim do dia', detalhe: ' · Sem entregador', contador: null, logo: false });
    assert.equal(k.faixaDaPausa({ ...ifood, ate: daqui(0) }, AGORA, 5), null, 'a hora chegou: reabriu');
    assert.equal(k.faixaDaPausa({ ...ifood, ate: daqui(-30) }, AGORA, 5), null);
    assert.equal(k.faixaDaPausa({ ...ifood, ate: 'lixo' }, AGORA, 5), null);
    assert.equal(k.faixaDaPausa({ ...ifood, motivo: null }, AGORA, 5).detalhe, '');
  });

  caso('complementos um por linha: a MESMA regra da via impressa (backend/src/common/adicionais.ts)', () => {
    const exemplos = [
      '+ 2x Bacon · sem Cebola',
      'Batata média · 2x Coca-Cola',
      '- Picles · + Queijo extra',
      'sem cebola',
      'Molho barbecue, picante · Sem gelo',
      '',
      null,
      undefined,
    ];
    for (const t of exemplos) assert.deepEqual(k.linhasDasEscolhas(t), servidor.linhasDasEscolhas(t), `"${t}"`);
    // Com a quantidade do item (pedido do dono, 02/01/2027): quantos ao todo e quantos em cada um.
    for (const q of [1, 2, '3', 10, 0.5, 1.5, 0, null, undefined, 'x'])
      for (const t of [...exemplos, 'conferir no pedido: Queijo A ou nenhum', '+ 3X bacon'])
        assert.deepEqual(k.linhasDasEscolhas(t, q), servidor.linhasDasEscolhas(t, q), `"${t}" em ${q}`);
    assert.deepEqual(k.linhasDasEscolhas('+ blend 150gr · sem Cebola', 2), ['+ 2x blend 150gr (1 em cada)', 'sem Cebola (nos 2)']);
    assert.equal(k.SEPARADOR_ESCOLHAS, servidor.SEPARADOR_ESCOLHAS);
    assert.deepEqual(k.linhasDasEscolhas('Batata média · 2x Coca-Cola'), ['+ Batata média', '+ 2x Coca-Cola']);
  });

  // Auditoria do KDS (11/11/2026): o botão segue as etapas que a loja usa, como o servidor.
  caso('o botão segue as etapas da loja: sem "em preparo" diz Pronto; sem "entregue" o pronto não tem botão', () => {
    const semPreparo = { usaPreparo: false, usaEntregue: true };
    const semEntregue = { usaPreparo: true, usaEntregue: false };
    assert.equal(k.proximaAcaoNaEstacao('recebido', null, semPreparo), 'Pronto');
    assert.equal(k.proximaAcaoNaEstacao('recebido', 'Montagem', semPreparo), 'Pronto → Montagem');
    assert.equal(k.proximaAcaoNaEstacao('pronto', null, semEntregue), null);
    assert.equal(k.proximaAcaoNaEstacao('pronto', null, {}), 'Entregar');
    assert.equal(k.proximaAcaoNaEstacao('recebido', null, {}), 'Iniciar');
    assert.equal(k.proximaAcaoNaEstacao('preparo', null, semEntregue), 'Pronto');
  });

  caso('despacho: Despachar / chamar a senha só com as estações prontas; o gestor libera antes; depois, Entregue', () => {
    const delivery = { origem: 'delivery' };
    const balcao = { origem: 'balcao' };
    assert.deepEqual(k.acoesDoDespacho({ ...delivery, situacao: 'preparando' }), {
      principal: { acao: 'pronto', rotulo: 'Despachar', liberada: false },
      forcar: true,
    });
    assert.deepEqual(k.acoesDoDespacho({ ...balcao, situacao: 'pronto_para_despachar' }), {
      principal: { acao: 'pronto', rotulo: 'Pronto: chamar a senha', liberada: true },
      forcar: false,
    });
    assert.deepEqual(k.acoesDoDespacho({ ...balcao, situacao: 'pronto' }).principal, { acao: 'entregue', rotulo: 'Entregue (o cliente buscou)', liberada: true });
    assert.equal(k.acoesDoDespacho({ ...delivery, situacao: 'pronto' }).principal.rotulo, 'Entregue ao entregador');
    for (const s of ['cancelado', 'entregue', undefined]) assert.deepEqual(k.acoesDoDespacho({ ...delivery, situacao: s }), { principal: null, forcar: false });
  });

  caso('despacho: o andamento de cada estação, em palavras', () => {
    assert.equal(k.rotuloDaEstacao({ nome: 'Chapa', estado: 'feito' }, AGORA), 'Chapa ✓');
    assert.equal(k.rotuloDaEstacao({ nome: 'Chapa', estado: 'feito', forcado: true }, AGORA), 'Chapa ✓ (liberado pelo gestor)');
    assert.equal(k.rotuloDaEstacao({ nome: 'Chapa', estado: 'na_fila', desde: ha(7) }, AGORA), 'Chapa · na fila');
    assert.equal(k.rotuloDaEstacao({ nome: 'Montagem', estado: 'preparando', desde: ha(2) }, AGORA), 'Montagem · 2 min');
  });

  caso('despacho: o evento vem por cartão e acha o pedido inteiro (com o sub-filtro desta tela)', () => {
    const lista = [
      { comandaId: 'c1', origem: 'delivery', plataforma: 'iFood', cartoes: [{ id: 'k1' }, { id: 'k2' }] },
      { comandaId: 'c2', origem: 'delivery', plataforma: 'Anota Aí', cartoes: [{ id: 'k3' }] },
    ];
    assert.equal(k.pedidoDoDespachoNaTela(lista, 'k2', 'delivery', 'todos')?.comandaId, 'c1');
    assert.equal(k.pedidoDoDespachoNaTela(lista, 'k2', 'delivery', 'marketplace')?.comandaId, 'c1');
    assert.equal(k.pedidoDoDespachoNaTela(lista, 'k2', 'delivery', 'digital'), undefined);
    assert.equal(k.pedidoDoDespachoNaTela(lista, 'k9', 'todos', 'todos'), undefined);
  });

  // Pedido ALTERADO (mig 362): o item tirado fica no cartão (riscado, "Tirar") até o "Visto", mas não se produz.
  caso('pedido alterado: o tirado não soma nem se mistura com o igual que fica; o novo fica à parte', () => {
    const p = ped('a', 'preparo', 3, [
      it(1, 'Coca-Cola lata'),
      it(1, 'Coca-Cola lata', { status: 'removido' }),
      it(1, 'Batata', { status: 'novo' }),
      it(1, 'Batata'),
    ]);
    assert.deepEqual(
      k.agregarItens(p.itens).map((i) => `${i.quantidade} ${i.descricao} ${i.status ?? 'ok'}`),
      ['1 Coca-Cola lata ok', '1 Coca-Cola lata removido', '1 Batata novo', '1 Batata ok'],
    );
    const grupos = k.agruparPorItem([p], AGORA);
    assert.equal(grupos.find((g) => g.descricao === 'Coca-Cola lata').quantidade, 1); // o tirado aparece, não soma
    assert.equal(grupos.find((g) => g.descricao === 'Batata').quantidade, 2);
    // Só o tirado: nada a produzir — sai do resumo; e não acende o pedido como "leva o item".
    const soTirado = ped('b', 'preparo', 2, [it(1, 'Suco', { status: 'removido' })]);
    assert.equal(k.somarItens([soTirado]).length, 0);
    assert.equal(k.pedidoTemItem(soTirado, 'Suco'), false);
    assert.equal(k.somarItens([p, soTirado]).find((i) => i.descricao === 'Coca-Cola lata').pedidos, 1);
  });

  caso('pedido alterado: o rodapé diz a troca numa frase, ou o que entra e o que sai (só a última alteração)', () => {
    const em = '2026-11-04T19:51:00.000Z';
    const antes = '2026-11-04T19:40:00.000Z';
    const troca = { alteradoEm: em, itens: [it(1, 'Guaraná', { status: 'novo', mudouEm: em }), it(1, 'Coca-Cola lata', { status: 'removido', mudouEm: em })] };
    assert.equal(k.textoDaAlteracao(troca), 'troca de 1 Coca-Cola lata por 1 Guaraná');
    const por = { alteradoEm: em, itens: [it(2, 'Batata', { status: 'novo', mudouEm: em }), it(1, 'Suco', { status: 'novo', mudouEm: antes })] };
    assert.equal(k.textoDaAlteracao(por), '+ 2 Batata');
    assert.equal(k.textoDaAlteracao({ alteradoEm: em, itens: [] }), 'o pedido mudou');
  });

  caso('histórico dos avisos (mig 412): não mostrado, ciente, ainda sem ciente e o que saiu sozinho', () => {
    const preparo = k.avisosDoKds('producao', null); // sem gestão, sem "cliente chegou"
    const em = '2026-11-12T20:00:00.000Z';
    const hora = () => '20:01';
    assert.deepEqual(k.situacaoDoAviso({ tipo: 'gestao', em }, preparo, null, hora), {
      texto: 'Não mostrado: esta tela não recebe "Avisos de gestão"',
      mostrado: false,
      semCiente: false,
    });
    assert.equal(k.situacaoDoAviso({ tipo: 'loja', kds: ['outro'], em }, preparo, 'este', hora).texto, 'Não mostrado: o aviso é para outro KDS');
    assert.equal(
      k.situacaoDoAviso({ tipo: 'farol', em, fica: true, ciente: { em: '2026-11-12T20:03:00.000Z', por: 'Bruno Lima' } }, preparo, null, hora).texto,
      'Ciente: Bruno Lima às 20:01 (3 min depois)',
    );
    assert.deepEqual(k.situacaoDoAviso({ tipo: 'farol', em, fica: true }, preparo, null, hora), {
      texto: 'Ainda sem ciente: fica no rodapé até alguém tocar',
      mostrado: true,
      semCiente: true,
    });
    assert.equal(k.situacaoDoAviso({ tipo: 'loja', em, duracaoSeg: 120 }, preparo, null, hora).texto, 'Saiu sozinho depois de 120 s');
    assert.equal(k.tempoDepois(em, '2026-11-12T20:00:12.000Z'), '12 s depois');
    assert.equal(k.tempoDepois(em, '2026-11-12T22:00:00.000Z'), '2 h depois');
  });

  // As medidas da cozinha (mig 622): o pedido sai com a medida, e não com o "Ciente"; sem resposta, quando deixa de valer.
  caso('histórico: o pedido de medida diz quem anotou, o que ainda espera e o que saiu sem resposta', () => {
    const recebe = k.avisosDoKds('producao', null);
    const em = '2026-11-12T20:00:00.000Z';
    const situacao = (a, avisos = recebe) => k.situacaoDoAviso({ tipo: 'medida', em, ...a }, avisos, null, () => '20:01');
    const [medir, fora] = [{ ref: 'medir:aparelho:x:1' }, { ref: 'fora:aparelho:x:1' }];
    const quem = (quando) => ({ ciente: { em: quando, por: 'Rafael' } });
    assert.deepEqual(situacao({ ...medir, fica: true }), { texto: 'Esperando: fica no rodapé até alguém anotar a medida', mostrado: true, semCiente: true });
    assert.deepEqual(situacao({ ...fora, fica: true }), { texto: 'Esperando: fica no rodapé até alguém dizer o que foi feito', mostrado: true, semCiente: true });
    assert.deepEqual(situacao({ ...medir, fica: false }), { texto: 'Saiu sem resposta', mostrado: true, semCiente: false });
    assert.equal(situacao({ ...medir, fica: true, ...quem('2026-11-12T20:04:00.000Z') }).texto, 'Anotado: Rafael às 20:01 (4 min depois)');
    assert.equal(situacao({ ...fora, fica: true, ...quem('2026-11-12T20:04:00.000Z') }).texto, 'Respondido: Rafael às 20:01 (4 min depois)');
    // Quem mediu 2 minutos antes da hora já tinha respondido: nada de "0 s depois".
    assert.equal(situacao({ ...medir, ...quem('2026-11-12T19:58:00.000Z') }).texto, 'Anotado: Rafael às 20:01');
    assert.equal(situacao({ ...medir, fica: true }, { ...recebe, medida: false }).texto, 'Não mostrado: esta tela não recebe "Medidas da cozinha"');
  });

  // 16/11/2026, pedido do dono: o cartão cancelado ficava preso — o Enter da senha o pulava ("não está na fila").
  caso('Enter da senha: o cartão que anda; sem vivo, o CANCELADO sai com "Ciente"; senha de fora = null', () => {
    const anda = (p) => k.proximaAcaoNaEstacao(p.status, null, { usaEntregue: false }) != null;
    const velhoPronto = { id: 'v', senha: 12, senhaPrefixo: 'B', status: 'pronto' }; // o da alteração (mig 362)
    const novo = { id: 'n', senha: 12, senhaPrefixo: 'B', status: 'recebido' };
    const cancelado = { id: 'c', senha: 7, senhaPrefixo: 'B', status: 'cancelado' };
    const outraOrigem = { id: 'd', senha: 12, senhaPrefixo: 'D', status: 'preparo' };
    // o velho "pronto" (sem etapa a andar com o entregue desligado) vem antes na fila, mas o Enter vai no que anda
    assert.deepEqual(k.cartaoDaSenha([velhoPronto, novo], '12', anda), { cartao: novo, acao: 'avancar' });
    // "12" casa as duas origens: vai no primeiro que anda; "D12" separa
    assert.equal(k.cartaoDaSenha([velhoPronto, outraOrigem, novo], '12', anda).cartao.id, 'd');
    assert.equal(k.cartaoDaSenha([velhoPronto, outraOrigem, novo], 'B-12', anda).cartao.id, 'n');
    // nenhum anda: o primeiro vivo (o servidor diz por quê, como antes)
    assert.deepEqual(k.cartaoDaSenha([velhoPronto], '12', anda), { cartao: velhoPronto, acao: 'avancar' });
    // só o cancelado: "Ciente" (antes: "Senha 7 não está na fila" e o cartão ficava 30 min)
    assert.deepEqual(k.cartaoDaSenha([cancelado], '7', anda), { cartao: cancelado, acao: 'ciente' });
    assert.deepEqual(k.cartaoDaSenha([cancelado, { ...cancelado, id: 'c2', status: 'preparo' }], '7', anda).acao, 'avancar');
    assert.equal(k.cartaoDaSenha([novo, cancelado], '99', anda), null);
    assert.equal(k.cartaoDaSenha([], '7', anda), null);
  });

  // KDS-R1-11: o KDS físico pelo token do aparelho sabe qual KDS é (o `aparelho.id` da fila) — o alerta da Fritadeira
  // não toca na Chapa. KDS-R2-07: os pendentes pedem os tipos desta tela (o servidor filtra antes do limite).
  caso('KDS-R1-11 e R2-07: o KDS desta tela (escolhido ou o do aparelho) e os tipos que ela recebe', () => {
    const doOleo = { kds: ['FRITA'] };
    assert.equal(k.kdsDestaTela('', 'CHAPA'), 'CHAPA');
    assert.equal(k.kdsDestaTela('ESCOLHIDO', 'CHAPA'), 'ESCOLHIDO');
    assert.equal(k.kdsDestaTela('', null), null);
    assert.equal(k.alertaParaEstaTela(doOleo, k.kdsDestaTela('', 'CHAPA')), false, 'a Chapa (aparelho) não toca o da Fritadeira');
    assert.equal(k.alertaParaEstaTela(doOleo, k.kdsDestaTela('', 'FRITA')), true);
    const preparo = k.avisosPadrao('producao');
    assert.deepEqual(k.tiposQueRecebe(preparo), k.TIPOS_DE_AVISO.filter((t) => k.recebeAviso(preparo, t)));
    assert.equal(k.tiposQueRecebe(preparo).includes('gestao'), false);
    assert.equal(k.tiposQueRecebe({ ...preparo, loja: false }).includes('loja'), false);
  });

  // ── Auditoria do KDS, rodada 2 (29/11/2026): a tela do KDS ──────────────────────────────────────────────────────────
  const sen = await import(pathToFileURL(join(tmp, 'senha.mjs')).href);

  caso('KDS-R2-01: o campo e o teclado guardam a série — "D-17" avança o D-17 nas duas ordens da fila', () => {
    assert.equal(sen.senhaDoCampo('D-17'), 'D-17');
    assert.equal(sen.senhaDoCampo('d 17'), 'D17');
    assert.equal(sen.senhaDoCampo('17'), '17');
    assert.equal(sen.senhaDoCampo('-17'), '17');
    assert.equal(sen.senhaDoCampo('17D'), '17', 'letra depois do número não entra');
    assert.equal(sen.senhaDoCampo('D-1234567'), 'D-123456', 'até 6 dígitos');
    assert.equal(sen.senhaDoCampo('b'), 'B');
    assert.equal(sen.senhaDoCampo('D-'), 'D-');
    // o teclado físico: a letra e o hífen são da senha (antes eram ignorados e "D-17" virava "17")
    const fora = { tag: 'BODY', ehCampoSenha: false };
    assert.deepEqual(k.decidirTecla('teclado', 'd', fora), { acao: 'serie', tomar: true });
    assert.deepEqual(k.decidirTecla('teclado', '-', fora), { acao: 'serie', tomar: true });
    assert.deepEqual(k.decidirTecla('toque', 'D', fora), { acao: 'serie', tomar: false });
    assert.equal(k.decidirTecla('teclado', 'D', { tag: 'INPUT', ehCampoSenha: false }).acao, 'ignorar', 'outro campo é dele');
    // a sequência de teclas como a tela junta (senhaDoCampo a cada tecla)
    const digitar = (teclas) => teclas.reduce((v, t) => sen.senhaDoCampo(v + t), '');
    assert.equal(digitar(['D', '-', '1', '7']), 'D-17');
    const anda = () => true;
    const b17 = { id: 'b', senha: 17, senhaPrefixo: 'B', status: 'recebido' };
    const d17 = { id: 'd', senha: 17, senhaPrefixo: 'D', status: 'recebido' };
    for (const fila of [[b17, d17], [d17, b17]]) {
      assert.equal(k.cartaoDaSenha(fila, digitar(['D', '-', '1', '7']), anda).cartao.id, 'd');
      assert.equal(k.cartaoDaSenha(fila, sen.senhaDoCampo('B17'), anda).cartao.id, 'b');
    }
    // só o número continua achando as duas origens (quem usa assim não muda)
    assert.equal(k.cartaoDaSenha([b17, d17], sen.senhaDoCampo('17'), anda).cartao.id, 'b');
  });

  caso('KDS-R1-20: o relógio da tela segue o do servidor e a hora sai no fuso da loja', () => {
    const S = Date.parse('2026-11-29T23:00:00.000Z'); // 20:00 em São Paulo
    const D = S + 30 * 60000; // a TV 30 min adiantada
    const a = k.amostraDoRelogio(new Date(S + 100).toISOString(), D, D + 200);
    assert.deepEqual(a, { desvio: -30 * 60000, incerteza: 100, em: D + 200 });
    assert.equal(k.amostraDoRelogio('lixo', D, D + 200), null);
    assert.equal(k.amostraDoRelogio(new Date(S).toISOString(), D + 200, D), null, 'volta antes da ida');
    // o agendado para as 20:40 começa às 20:10 — às 20:00 do servidor ainda aguarda; pelo relógio da TV (20:30), não:
    // 20 min de preparo (o caso do relatório)
    const agendado = { status: 'recebido', criadoEm: new Date(S - 10 * 60000).toISOString(), encomendaPara: new Date(S + 40 * 60000).toISOString(), encomendaComeca: new Date(S + 10 * 60000).toISOString() };
    assert.equal(k.encomendaAguarda(agendado, D), false, 'sem a correção a TV já contava o preparo');
    assert.equal(k.minutosDoCartao(agendado, D), 20);
    assert.equal(k.encomendaAguarda(agendado, D + a.desvio), true);
    assert.equal(k.minutosDoCartao(agendado, D + a.desvio), 0);
    // a melhor amostra: a de menor ida e volta; passados 10 min, a nova vale
    const lenta = { desvio: 5, incerteza: 900, em: 1000 };
    const rapida = { desvio: 1, incerteza: 50, em: 2000 };
    assert.equal(k.melhorAmostra(rapida, lenta), rapida);
    assert.equal(k.melhorAmostra(lenta, rapida), rapida);
    assert.equal(k.melhorAmostra(rapida, { ...lenta, em: 2000 + 600_001 }).incerteza, 900, 'a velha venceu');
    assert.equal(k.melhorAmostra(null, null), null);
    // a hora no fuso da loja, seja qual for o do aparelho (rode também com TZ=UTC)
    assert.equal(k.horaNaLoja(S), '20:00');
    assert.equal(k.horaDoAviso(new Date(S).toISOString(), new Date(S + 3600_000)), '20:00');
    assert.match(k.horaDoAviso(new Date(S - 2 * 86_400_000).toISOString(), new Date(S)), /^27\/11/);
    assert.match(k.faixaDaPausa({ canal: 'ifood', nome: 'iFood', ate: new Date(S).toISOString() }, S - 3600_000, 5).texto, /até 20:00$/);
  });

  caso('KDS-R1-24: o pedido novo apita na leitura que o trouxer, mesmo que não seja a do aviso', () => {
    const naTela = (lista, id) => lista.some((c) => c.id === id);
    const esperados = new Map([['X', 1000], ['Y', 1000], ['Z', 1000]]);
    const r = k.novosNaTela(esperados, [{ id: 'X' }], naTela, 1000 + 60_000);
    assert.deepEqual(r.tocar, ['X']);
    assert.deepEqual([...r.restam.keys()], ['Y', 'Z'], 'os outros esperam a próxima leitura');
    const r2 = k.novosNaTela(r.restam, [], naTela, 1000 + 120_000);
    assert.deepEqual(r2.tocar, []);
    assert.equal(r2.restam.size, 0, 'o esperado vence em 2 min');
    // o despacho procura o pedido do cartão; os outros KDS, o cartão
    const lista = [{ id: 'P', comandaId: 'C', cartoes: [{ id: 'X' }], canal: 'balcao' }];
    assert.ok(k.cartaoOuPedidoNaTela(lista, 'X', true, 'todos', 'todos'));
  });

  caso('KDS-R1-23: o aviso confirmado noutra tela sai na reconexão e a leitura antiga não o traz de volta', () => {
    // A e B "ficam até o Ciente" (fica = true): são os que o servidor devolve nos pendentes (`and a.fica`)
    const A = { id: 'A', servidor: true, ciente: true, fica: true };
    const B = { id: 'B', servidor: true, ciente: true, fica: true };
    const info = { id: 'I', servidor: true, ciente: false }; // informativo: some sozinho, não está entre os pendentes
    const local = { id: 'alt-1' };
    const chegouEm = new Map([['A', 100], ['B', 300], ['I', 100]]);
    const base = { inicioMs: 200, chegouEm, confirmados: new Set(), completa: true };
    // A levou Ciente noutra tela (não está mais pendente) e chegou antes da leitura: sai; o local e o informativo ficam
    assert.deepEqual(k.conciliarPendentes([A, local, info], [], base).map((x) => x.id), ['alt-1', 'I']);
    // B chegou ao vivo DEPOIS de a leitura começar: fica
    assert.deepEqual(k.conciliarPendentes([B], [], base).map((x) => x.id), ['B']);
    // lista cortada no limite: a falta não prova o Ciente
    assert.deepEqual(k.conciliarPendentes([A], [], { ...base, completa: false }).map((x) => x.id), ['A']);
    // a leitura antiga que volta depois do evento do Ciente não traz o aviso de volta
    const confirmados = new Set(['A']);
    assert.deepEqual(k.conciliarPendentes([], [A], { ...base, confirmados }), []);
    // o pendente novo entra; nada mudou = a mesma lista (não redesenha)
    assert.deepEqual(k.conciliarPendentes([], [A], base).map((x) => x.id), ['A']);
    const igual = [A];
    assert.equal(k.conciliarPendentes(igual, [A], base), igual);
  });

  caso('KDS-R1-23 (DP-01): o urgente que NÃO fica até o Ciente não some na reconexão sem ninguém dar Ciente', () => {
    // O urgente do cadastro sem "fica até o Ciente" (etiquetas vencidas, lotes vencidos, manutenção crítica) tem o botão
    // "Ciente" (ciente = true) mas o servidor NÃO o lista nos pendentes (`and a.fica`): a falta dele na leitura não prova
    // nada — ele fica até o Ciente daqui ou até o tempo dele acabar. Antes, a 1ª reconexão o tirava da tela.
    const U = { id: 'U', servidor: true, ciente: true, fica: false, prioridade: 'danger' };
    const F = { id: 'F', servidor: true, ciente: true, fica: true, prioridade: 'danger' };
    const chegouEm = new Map([['U', 100], ['F', 100]]);
    const base = { inicioMs: 200, chegouEm, confirmados: new Set(), completa: true };
    // U chegou antes da leitura e não está entre os pendentes (nunca estará): continua; F (fica) levou Ciente noutra tela: sai
    assert.deepEqual(k.conciliarPendentes([U, F], [], base).map((x) => x.id), ['U']);
    // sem a marca `fica` (aviso antigo, informativo): também continua
    assert.deepEqual(k.conciliarPendentes([{ id: 'V', servidor: true, ciente: true }], [], base).map((x) => x.id), ['V']);
    // o Ciente DESTA tela (confirmado) tira o U, como antes
    assert.deepEqual(k.conciliarPendentes([U], [], { ...base, confirmados: new Set(['U']) }), []);
  });

  caso('KDS-R1-22: "reabriu" só depois de o servidor confirmar (pausa prorrogada noutra tela não apita)', () => {
    const S = Date.parse('2026-11-29T23:00:00.000Z');
    const ifood = { canal: 'ifood', nome: 'iFood', ate: new Date(S).toISOString() };
    // a hora chegou NESTA tela, mas o servidor ainda tem a pausa na lista: conferir antes
    assert.deepEqual(k.classificarReabertos([ifood], [ifood]), { anunciar: [], conferir: [ifood] });
    // o servidor já tirou a pausa: anuncia na hora
    assert.deepEqual(k.classificarReabertos([ifood], []), { anunciar: [ifood], conferir: [] });
    // a leitura nova: prorrogada até 23:30 → não reabriu; sem a pausa (ou a mesma hora, vencida) → reabriu
    const prorrogada = { ...ifood, ate: new Date(S + 30 * 60000).toISOString() };
    assert.deepEqual(k.reabertosConferidos([ifood], [prorrogada], S + 1000, 5), []);
    assert.deepEqual(k.reabertosConferidos([ifood], [], S + 1000, 5), [ifood]);
    assert.deepEqual(k.reabertosConferidos([ifood], [ifood], S + 1000, 5), [ifood]);
  });

  caso('KDS-R1-10: o Ciente (ou o Visto) recusado deixa o aviso na tela, com o motivo', () => {
    // deu certo, ou o servidor diz que o aviso já não existe (outra tela confirmou): sai
    assert.deepEqual(k.efeitoDoCiente(null), { tirar: true });
    assert.deepEqual(k.efeitoDoCiente({ status: 404, message: 'Aviso não encontrado' }), { tirar: true });
    // sem rede (status 0 ou ausente), 409 (mudou depois do que esta tela viu), 500: FICA, com o motivo
    assert.deepEqual(k.efeitoDoCiente({ status: 0 }), { tirar: false, motivo: 'sem resposta do servidor' });
    assert.deepEqual(k.efeitoDoCiente({}), { tirar: false, motivo: 'sem resposta do servidor' });
    assert.deepEqual(k.efeitoDoCiente({ status: 409, message: 'O cartão mudou' }), { tirar: false, motivo: 'O cartão mudou' });
    assert.deepEqual(k.efeitoDoCiente({ status: 500, message: 'Erro interno' }), { tirar: false, motivo: 'Erro interno' });
    // o aviso que ficou (Ciente recusado) e volta na reconexão não se duplica nem sai (continua pendente no servidor)
    const A = { id: 'A', servidor: true, ciente: true, fica: true };
    const igual = [A];
    assert.equal(k.conciliarPendentes(igual, [A], { inicioMs: 0, chegouEm: new Map([['A', 0]]), confirmados: new Set(), completa: true }), igual);
    // A ORDEM na tela: o aviso só sai DEPOIS da resposta e do efeito (tirar antes do `await` era o defeito original)
    const tela = readFileSync(join(raiz, '..', 'app', 'kds', 'page.tsx'), 'utf8').replace(/\r\n/g, '\n'); // a worktree no Windows tem CRLF
    const corpo = (nome) => {
      const i = tela.indexOf(`async function ${nome}(`);
      assert.ok(i >= 0, `a tela tem ${nome}()`);
      const fim = tela.indexOf('\n  }\n', i);
      return tela.slice(i, fim);
    };
    const ciente = corpo('ciente');
    const iCiente = ciente.indexOf('await api.kdsAvisoCiente(');
    // KDS-R1-47 (03/12/2026): o aviso guardado tem o efeito próprio (o 404 não é "confirmado noutra tela")
    const iEfeito = ciente.indexOf('efeitoDoCienteDoAviso(', iCiente);
    const iTira = ciente.indexOf('setAlertas(');
    assert.ok(iCiente >= 0 && iEfeito > iCiente && iTira > iEfeito, 'no Ciente: chamada → efeito → tira (nunca tirar antes da resposta)');
    assert.ok(ciente.indexOf('marcarConfirmado(') > iEfeito, 'o "confirmado" só depois do efeito');
    const visto = corpo('visto');
    const iVisto = visto.search(/await api\.(producaoVisto|kdsAparelhoVisto)\(/);
    assert.ok(iVisto >= 0 && visto.indexOf('efeitoDoCiente(') > iVisto && visto.indexOf('setAlertas(') > visto.indexOf('efeitoDoCiente('), 'no Visto: a mesma ordem');
  });

  caso('KDS-R2-06: a troca do destino do produto que falha volta a tela ao destino que ficou valendo', () => {
    // o servidor desfez tudo: a seleção volta à relida (a Chapa), não fica a Montagem marcada
    const r = k.destinosDepoisDaFalha([{ equipamentoId: 'chapa' }], ['velha'], 'Erro interno');
    assert.deepEqual(r.selecao, ['chapa']);
    assert.match(r.mensagem, /^Nada mudou: o destino de produção continua o de antes\. Erro interno$/);
    // a releitura também falhou: a última que esta tela sabe salva
    assert.deepEqual(k.destinosDepoisDaFalha(null, ['chapa'], 'sem rede').selecao, ['chapa']);
    assert.deepEqual(k.destinosDepoisDaFalha([], ['chapa'], 'x').selecao, [], 'relida vazia = nenhum destino salvo');
    // a tela usa a regra no erro do salvar (relê antes de decidir) e guarda a salva no sucesso
    const tela = readFileSync(join(raiz, '..', 'app', 'produtos', 'page.tsx'), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(tela.indexOf('\n  }\n', tela.indexOf('async function salvarDestinos(')) > 0, 'o fim da função foi achado');
    const i = tela.indexOf('async function salvarDestinos(');
    const corpo = tela.slice(i, tela.indexOf('\n  }\n', i));
    const iCatch = corpo.indexOf('catch (e)');
    assert.ok(iCatch > 0 && corpo.indexOf('api.destinosProduto(', iCatch) > iCatch, 'o erro relê os destinos');
    assert.ok(corpo.indexOf('destinosDepoisDaFalha(', iCatch) > iCatch && corpo.indexOf('setDestinosSel(', iCatch) > iCatch, 'e repõe a seleção');
    assert.ok(corpo.indexOf('destinosSalvosRef.current = ') < iCatch, 'o sucesso guarda a seleção salva');
  });

  caso('KDS-R1-35: o teclado só diz "saiu da tela" quando o Visto do cancelado deu certo', () => {
    assert.deepEqual(k.resultadoDoCiente('D-17', [true]), { texto: 'D-17: cancelado — saiu da tela', erro: false });
    assert.equal(k.resultadoDoCiente('D-17', [false]).erro, true);
    assert.equal(k.resultadoDoCiente('D-17', [true, false]).erro, true, 'um cartão do pedido ficou');
    assert.equal(k.resultadoDoCiente('D-17', []).erro, true);
  });

  caso('KDS-R3-04: "Finalizar todos" conta CARTÕES (não etapas) e diz o que ficou na tela e por quê', () => {
    // um cartão que passou por 3 etapas: 1 pedido finalizado (antes: "3 pedidos finalizados")
    assert.deepEqual(k.avisoDoFinalizar({ avancados: 3, concluidos: 1, cancelados: 0, encaminhados: 0, parados: 0, resultados: [] }), {
      texto: '1 pedido finalizado',
      erro: false,
    });
    // a trava do cliente segurou em preparo: nada finalizado, ficou com o motivo (antes: "1 pedido finalizado")
    const travado = k.avisoDoFinalizar({
      avancados: 1, concluidos: 0, cancelados: 0, encaminhados: 0, parados: 1,
      resultados: [{ id: 'a', situacao: 'parado', motivo: 'O cliente está alterando o pedido.' }],
    });
    assert.deepEqual(travado, { texto: '1 ficou na tela: O cliente está alterando o pedido', erro: true });
    // misto: finalizados, encaminhados e parados, cada um com o seu número
    const misto = k.avisoDoFinalizar({
      avancados: 9, concluidos: 2, cancelados: 1, encaminhados: 2, parados: 2,
      resultados: [
        { situacao: 'parado', motivo: 'A entrega é concluída no KDS de entrega.' },
        { situacao: 'parado', motivo: 'A entrega é concluída no KDS de entrega.' },
      ],
    });
    assert.equal(
      misto.texto,
      '2 pedidos finalizados · 1 pedido estava cancelado (saiu da tela) · 2 seguiram para a próxima estação · 2 ficaram na tela: A entrega é concluída no KDS de entrega',
    );
    assert.equal(misto.erro, false);
    // rodada 4: o canal cancelou antes do 1º avanço — zero concluídos, um cancelado: NÃO diz "1 pedido finalizado"
    assert.deepEqual(k.avisoDoFinalizar({ avancados: 0, concluidos: 0, cancelados: 1, encaminhados: 0, parados: 0, resultados: [] }), {
      texto: '1 pedido estava cancelado (saiu da tela)',
      erro: false,
    });
    // cancelado e travado no mesmo lote: o cancelado saiu da tela, então não é "nada saiu"
    assert.equal(
      k.avisoDoFinalizar({ concluidos: 0, cancelados: 1, encaminhados: 0, parados: 1, resultados: [{ situacao: 'parado', motivo: 'Travado.' }] }).erro,
      false,
    );
    // resposta sem as contagens (servidor antigo): não inventa número pelas etapas
    assert.doesNotMatch(k.avisoDoFinalizar({ ok: true, avancados: 3 }).texto, /3/);
    // a tela usa a regra (e não volta ao `avancados`)
    const tela = readFileSync(join(raiz, '..', 'app', 'kds', 'page.tsx'), 'utf8');
    assert.match(tela, /avisoDoFinalizar\(r\)/);
    assert.doesNotMatch(tela, /r\?\.avancados/);
  });

  // Prompt único, rodada 1 (03/12/2026), frente A: o "Finalizar todos" e a próxima etapa da loja.
  writeFileSync(
    join(tmp, 'etapas-servidor.mjs'),
    ts.transpileModule(readFileSync(join(raiz, '..', '..', '..', 'backend', 'src', 'common', 'etapas-do-kds.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    }).outputText,
  );
  const etapasServidor = await import(pathToFileURL(join(tmp, 'etapas-servidor.mjs')).href);
  caso('KDS-R1-43 e R1-51: o "Finalizar todos" manda o que a tela VIU (etapa, estação, revisão), em partes do limite do servidor', () => {
    // o MESMO limite do servidor (antes o servidor cortava em 500, calado, e o 501º ficava em preparo fora da resposta)
    const servidor = readFileSync(join(raiz, '..', '..', '..', 'backend', 'src', 'modules', 'producao-pedido', 'finalizar-todos.ts'), 'utf8');
    assert.equal(Number(/export const LIMITE_DO_FINALIZAR = (\d+)/.exec(servidor)?.[1]), k.LIMITE_DO_FINALIZAR);
    assert.equal(k.LIMITE_DO_FINALIZAR, 500);
    // o que a tela mostra de cada cartão
    assert.deepEqual(k.cartaoVistoNoFinalizar({ id: 'a', status: 'recebido', destinoEquipamentoId: 'k1', alteradoEm: null }), {
      id: 'a', de: 'recebido', destino: 'k1', revisao: null,
    });
    assert.deepEqual(k.cartaoVistoNoFinalizar({ id: 'b', status: 'preparo', destinoEquipamentoId: null, alteradoEm: '2026-12-03T22:00:00.123Z' }), {
      id: 'b', de: 'preparo', destino: null, revisao: '2026-12-03T22:00:00.123Z',
    });
    // 501 cartões: duas partes (500 + 1); nunca uma parte vazia
    assert.deepEqual(k.emPartes(Array.from({ length: 501 }, (_, i) => i), k.LIMITE_DO_FINALIZAR).map((p) => p.length), [500, 1]);
    assert.deepEqual(k.emPartes([], 500), []);
    // a soma das partes conta CARTÕES e junta os resultados — o 501º tem o seu
    const um = { ok: true, avancados: 1000, cartoes: 500, concluidos: 500, cancelados: 0, encaminhados: 0, parados: 0, resultados: [{ id: 'x', situacao: 'concluido' }] };
    const dois = { ok: true, avancados: 0, cartoes: 1, concluidos: 0, cancelados: 0, encaminhados: 0, parados: 1, resultados: [{ id: 'y', situacao: 'parado', motivo: 'O cartão já mudou de etapa.' }] };
    const soma = k.somarFinalizar(k.somarFinalizar(null, um), dois);
    assert.equal(soma.concluidos, 500);
    assert.equal(soma.parados, 1);
    assert.deepEqual(soma.resultados.map((x) => x.id), ['x', 'y']);
    assert.deepEqual(k.avisoDoFinalizar(soma), { texto: '500 pedidos finalizados · 1 ficou na tela: O cartão já mudou de etapa', erro: false });
    // o cartão que a outra tela iniciou no meio: fica, com o motivo, e nada é anunciado como finalizado
    assert.deepEqual(
      k.avisoDoFinalizar({ concluidos: 0, cancelados: 0, encaminhados: 0, parados: 1, resultados: [{ situacao: 'parado', motivo: 'O cartão já mudou de etapa.' }] }),
      { texto: '1 ficou na tela: O cartão já mudou de etapa', erro: true },
    );
    // servidor antigo (sem as contagens) numa parte: a soma não inventa número
    assert.doesNotMatch(k.avisoDoFinalizar(k.somarFinalizar({ ok: true, avancados: 3 }, { ok: true, avancados: 2 })).texto, /\d/);
    // a tela usa as regras: manda `cartoes` (o que viu) junto com os `ids` (a API antiga lê só eles), em partes do limite
    const tela = readFileSync(join(raiz, '..', 'app', 'kds', 'page.tsx'), 'utf8');
    assert.match(tela, /finalizaveis\.map\(cartaoVistoNoFinalizar\)/);
    assert.match(tela, /emPartes\(vistos, LIMITE_DO_FINALIZAR\)/);
    assert.match(tela, /ids: partes\[i\]\.map\(\(c\) => c\.id\),\s*cartoes: partes\[i\]/);
    assert.match(tela, /somarFinalizar\(r, parte\)/);
  });

  caso('KDS-R1-44: o botão do cartão e o servidor dão a MESMA próxima etapa em todas as combinações de etapas da loja (V74)', () => {
    const doBotao = { Iniciar: 'preparo', Pronto: 'pronto', Entregar: 'entregue' };
    for (const usaPreparo of [true, false, undefined])
      for (const usaEntregue of [true, false, undefined])
        for (const status of ['recebido', 'preparo', 'pronto']) {
          const etapas = { usaPreparo, usaEntregue };
          const rotulo = k.proximaAcaoNaEstacao(status, null, etapas);
          const tela = rotulo === null ? null : doBotao[rotulo];
          const servidor = etapasServidor.proximaEtapa(etapasServidor.fluxoDaLoja(etapas), status);
          assert.equal(servidor, tela, `${status} com ${JSON.stringify(etapas)}: tela ${rotulo} × servidor ${servidor}`);
        }
    // o caso do achado: "Em preparo" desligado com o cartão nela — a tela diz "Pronto" e o servidor agora leva a "pronto"
    assert.equal(etapasServidor.proximaEtapa(etapasServidor.fluxoDaLoja({ usaPreparo: false }), 'preparo'), 'pronto');
  });

  caso('KDS-R4-01: o despacho soma pela linha da venda — o Burger em duas estações é 1×, duas Cocas distintas 2×', () => {
    const itens = [
      { comandaItemId: 'l1', descricao: 'Burger', quantidade: 1, status: 'ok' }, // cópia da Chapa
      { comandaItemId: 'l2', descricao: 'Coca', quantidade: 1, status: 'ok' },
      { comandaItemId: 'l3', descricao: 'Coca', quantidade: 1, status: 'ok' },
      { comandaItemId: 'l1', descricao: 'Burger', quantidade: 1, status: 'ok' }, // cópia da Montagem
    ];
    const soma = (nome) => k.agregarItens(itens).filter((i) => i.descricao === nome).reduce((s, i) => s + Number(i.quantidade), 0);
    assert.equal(soma('Burger'), 1); // antes: 2
    assert.equal(soma('Coca'), 2);
    // sem a linha da venda (cartão antigo), não junta; entre as cópias, o "Tirar" vence
    assert.equal(k.consolidarCopias([{ descricao: 'X', quantidade: 1 }, { descricao: 'X', quantidade: 1 }]).length, 2);
    const tirado = k.consolidarCopias([
      { comandaItemId: 'l9', descricao: 'Burger', quantidade: 1, status: 'ok' },
      { comandaItemId: 'l9', descricao: 'Burger', quantidade: 1, status: 'removido' },
    ]);
    assert.equal(tirado.length, 1);
    assert.equal(tirado[0].status, 'removido');
  });

  caso('KDS-R3-05: 51 urgentes guardados e a leitura de 50 — o Ciente confirmado relê e o 51º aparece', () => {
    assert.equal(k.leituraNoLimite(50, 50), true, 'a leitura cheia pode ter deixado avisos de fora');
    assert.equal(k.leituraNoLimite(49, 50), false);
    assert.equal(k.leituraNoLimite(0, 50), false);
    // a leitura cheia não tira o que ficou de fora; a releitura depois dos 50 Cientes (1 guardado) o traz
    const cheia = Array.from({ length: 50 }, (_, i) => ({ id: `a${i}`, servidor: true, fica: true }));
    const naTela = k.conciliarPendentes([], cheia, { inicioMs: 0, chegouEm: new Map(), confirmados: new Set(), completa: !k.leituraNoLimite(50, 50) });
    assert.equal(naTela.length, 50);
    const confirmados = new Set(cheia.map((a) => a.id));
    const depois = k.conciliarPendentes([], [{ id: 'a50', servidor: true, fica: true }], {
      inicioMs: 0, chegouEm: new Map(), confirmados, completa: !k.leituraNoLimite(1, 50),
    });
    assert.deepEqual(depois.map((a) => a.id), ['a50']);
    // a tela: a leitura anota se veio cheia; o Ciente confirmado agenda a releitura quando veio
    const tela = readFileSync(join(raiz, '..', 'app', 'kds', 'page.tsx'), 'utf8').replace(/\r\n/g, '\n');
    assert.match(tela, /pendentesNoLimiteRef\.current = leituraNoLimite\(lista\.length, LIMITE_DOS_PENDENTES\)/);
    const i = tela.indexOf('async function ciente(');
    const corpo = tela.slice(i, tela.indexOf('\n  }\n', i));
    const iConf = corpo.indexOf('marcarConfirmado(a.id)');
    // rodada 4: a conferência da leitura cheia e a releitura moram em `reporPendentes` (a mesma do Ciente de outra tela)
    assert.ok(iConf > 0 && corpo.indexOf('reporPendentes()', iConf) > iConf, 'depois do Ciente confirmado, repõe pela leitura cheia');
    const iRepor = tela.indexOf('const reporPendentes = useCallback(');
    const repor = tela.slice(iRepor, tela.indexOf('\n  }, [', iRepor));
    assert.ok(iRepor > 0 && repor.includes('pendentesNoLimiteRef.current') && repor.includes('recuperarPendentes()'), 'confere a leitura cheia e relê os pendentes');
  });

  caso('KDS-R1-11 (rodada 3): o alerta só da Fritadeira que chega ANTES de o aparelho saber qual KDS é espera — não toca na Chapa', () => {
    const daFritadeira = { kds: ['frita'] };
    const geral = { kds: null };
    // antes da 1ª leitura da fila (o aparelho ainda não sabe qual KDS é): o direcionado espera; o geral aparece
    assert.equal(k.destinoDoAlertaAoVivo(daFritadeira, null, true), 'esperar');
    assert.equal(k.destinoDoAlertaAoVivo(geral, null, true), 'mostrar');
    // depois da 1ª leitura (a Chapa): o da Fritadeira não toca; o da Chapa, sim
    assert.equal(k.destinoDoAlertaAoVivo(daFritadeira, 'chapa', false), 'ignorar');
    assert.equal(k.destinoDoAlertaAoVivo({ kds: ['chapa'] }, 'chapa', false), 'mostrar');
    // o servidor antigo, que não diz o id: depois da 1ª leitura vale "para esta tela", como antes
    assert.equal(k.destinoDoAlertaAoVivo(daFritadeira, null, false), 'mostrar');
    // a pessoa logada que escolheu "Este KDS" não espera nada
    assert.equal(k.destinoDoAlertaAoVivo(daFritadeira, 'chapa', true), 'ignorar');
    // a tela: o ouvinte usa a regra (pela `decidirAvisoAoVivo`, que também confere os tipos — KDS-R1-49), guarda o que espera
    // e solta tudo quando a 1ª leitura do aparelho volta
    const tela = readFileSync(join(raiz, '..', 'app', 'kds', 'page.tsx'), 'utf8').replace(/\r\n/g, '\n');
    assert.match(
      tela,
      /decidirAvisoAoVivo\(a, \{\s*avisos: avisosRef\.current,\s*kdsSel: kdsDestaTela\(kdsRef\.current, kdsAparelhoRef\.current\),\s*aguardandoIdentificacao: !!deviceToken && !aparelhoIdentificadoRef\.current,?\s*\}\)/,
    );
    assert.match(tela, /socket\.on\('kds:alerta', receberAlerta\)/);
    const iId = tela.indexOf('kdsAparelhoRef.current = a.id');
    assert.ok(iId > 0 && tela.indexOf('aparelhoIdentificadoRef.current = true', iId) > iId, 'a 1ª leitura marca o aparelho identificado');
    assert.ok(tela.indexOf('receberAlertaRef.current?.(x)', iId) > iId, 'e solta os alertas que esperavam');
  });

  // Rodada 6 (KDS-R6-01): a estação leu o hambúrguer; a batata entrou no MESMO cartão (mesma etapa e destino) e o "Pronto"
  // confirmava as duas. O toque leva a revisão do conteúdo que a tela mostrava; o despacho, a do pedido da fila.
  caso('KDS-R6-01: o toque leva a revisão do conteúdo que a tela mostra (o cartão e o pedido do despacho)', () => {
    assert.equal(k.revisaoDoCartao({ alteradoEm: null }), null, 'sem alteração: null (o servidor confere "nunca alterado")');
    assert.equal(k.revisaoDoCartao({}), null);
    assert.equal(k.revisaoDoCartao({ alteradoEm: '2026-12-01T19:17:00.123Z' }), '2026-12-01T19:17:00.123Z');
    assert.equal(k.revisaoDoCartao({ alteradoEm: 'lixo' }), null, 'data inválida não derruba o toque');
    const tela = readFileSync(join(raiz, '..', 'app', 'kds', 'page.tsx'), 'utf8');
    assert.match(tela, /const revisao = revisaoDoCartao\(p\);/);
    assert.match(tela, /api\.kdsAparelhoAvancar\(\s*aparelho,\s*id,\s*de,\s*revisao,\s*lado\s*\)/, 'o KDS físico manda a revisão');
    assert.match(
      tela,
      /api\.producaoAvancar\(\s*id,\s*kdsSel \|\| undefined,\s*de,\s*modoEntrega \? 'entrega' : undefined,\s*revisao,\s*lado\s*\)/,
      'o KDS com login manda a revisão',
    );
    // (Em várias linhas desde o "Quem leva?" do acerto do entregador, AE-8: o corpo leva também quem leva.)
    assert.match(tela, /api\.kdsDespachoAcao\(kdsSel, \{\s*comandaId: p\.comandaId,\s*acao,\s*\.\.\.revisao,/, 'o despacho manda a revisão do pedido');
    const api = readFileSync(join(raiz, 'api.ts'), 'utf8');
    assert.match(api, /JSON\.stringify\(\{\s*equipamentoId,\s*de,\s*escopo,\s*\.\.\.\(revisao !== undefined \? \{ revisao \} : \{\}\),/);
    assert.match(api, /JSON\.stringify\(\{\s*de,\s*\.\.\.\(revisao !== undefined \? \{ revisao \} : \{\}\),/);
  });

  // 23/12/2026: cada metade da tela dividida é uma bancada, e o Farol filma uma delas. O toque leva o lado em que o cartão
  // estava; a tela inteira não manda nada. O lado sai da MESMA função que desenha as metades, e a divisão, de um ref: a senha +
  // Enter chega pelo ouvinte do teclado, que não acompanha cada desenho da tela.
  caso('a tela dividida: o toque leva o lado do cartão, nas duas portas (com login e pelo aparelho)', () => {
    const tela = readFileSync(join(raiz, '..', 'app', 'kds', 'page.tsx'), 'utf8');
    assert.match(tela, /const lado = divididaRef\.current \? ladoDaSenha\(p\) : undefined;/);
    assert.match(tela, /divididaRef\.current = dividir;/, 'o ref acompanha a divisão a cada desenho');
    const api = readFileSync(join(raiz, 'api.ts'), 'utf8');
    assert.equal((api.match(/\.\.\.\(lado \? \{ lado \} : \{\}\)/g) ?? []).length, 2, 'só vai no corpo quando existe');
  });

  // KDS-R1-47 (auditoria do KDS, rodada 1 de 03/12/2026): o aviso "até o Ciente" foi a duas telas com a gravação inicial
  // falhando; o Ciente na tela A recebeu 404, a A disse "Ciente" e tirou o aviso, a B seguiu com ele e nada ficou gravado.
  caso('KDS-R1-47: "Ciente" só com a confirmação gravada; o 404 do aviso guardado é "só nesta tela", nunca "Ciente"', () => {
    assert.deepEqual(k.efeitoDoCienteDoAviso(null), { resultado: 'registrado' });
    assert.deepEqual(k.efeitoDoCienteDoAviso({ status: 404, message: 'Aviso não encontrado.' }), { resultado: 'soNestaTela' });
    assert.deepEqual(k.efeitoDoCienteDoAviso({ status: 503, message: 'O aviso ainda não ficou guardado no servidor.' }), {
      resultado: 'fica',
      motivo: 'O aviso ainda não ficou guardado no servidor.',
    });
    assert.deepEqual(k.efeitoDoCienteDoAviso({ status: 0 }), { resultado: 'fica', motivo: 'sem resposta do servidor' });
    assert.deepEqual(k.efeitoDoCienteDoAviso({ status: 409, message: 'x' }), { resultado: 'fica', motivo: 'x' });
    // o que a tela DIZ em cada caso: "Ciente" só no registrado; o 404 diz que não foi registrado nem vale nas outras telas
    assert.deepEqual(k.textoDoCienteDoAviso('Trocar o óleo', { resultado: 'registrado' }), { texto: 'Ciente: Trocar o óleo', erro: false });
    const so = k.textoDoCienteDoAviso('Trocar o óleo', { resultado: 'soNestaTela' });
    assert.equal(so.erro, true);
    assert.doesNotMatch(so.texto, /^Ciente:/, 'o 404 não diz "Ciente"');
    assert.match(so.texto, /só desta tela/);
    assert.match(so.texto, /o Ciente não foi registrado/);
    assert.deepEqual(k.textoDoCienteDoAviso('X', { resultado: 'fica', motivo: 'O aviso ainda não ficou guardado no servidor.' }), {
      texto: 'Não confirmei o Ciente: O aviso ainda não ficou guardado no servidor. Tente de novo.',
      erro: true,
    });
    // o Visto do CARTÃO continua: 404 = o cartão já saiu (outra tela marcou) — vale como feito
    assert.deepEqual(k.efeitoDoCiente({ status: 404 }), { tirar: true });
    // a tela: o efeito próprio no aviso guardado, o texto pela regra e a releitura só com a confirmação gravada
    const tela = readFileSync(join(raiz, '..', 'app', 'kds', 'page.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const i = tela.indexOf('async function ciente(');
    const ciente = tela.slice(i, tela.indexOf('\n  }\n', i));
    assert.match(ciente, /const ef = efeitoDoCienteDoAviso\(falha\);/);
    assert.match(ciente, /textoDoCienteDoAviso\(nome, ef\)/);
    assert.match(ciente, /if \(ef\.resultado === 'fica'\) \{/);
    assert.match(
      ciente,
      /if \(ef\.resultado === 'registrado'\) reporPendentes\(\);\s*setAlertas\([^\n]*\);\s*mostrarToque\(aviso\.texto, aviso\.erro\);\s*return;/,
      'o aviso guardado não cai no "Ciente" genérico',
    );
    assert.doesNotMatch(ciente, /const ef = efeitoDoCiente\(falha\);/, 'o aviso guardado não usa a régua do cartão');
  });

  // KDS-R1-49 (auditoria do KDS, rodada 1 de 03/12/2026): estação de preparo com "Gestão" ligado e "Farol" desligado. Com
  // login, a tela usava a seleção da estação; o aparelho (token) pedia os tipos do PADRÃO e, ao vivo, mostrava e tocava o do
  // Farol e descartava o de Gestão.
  caso('KDS-R1-49: o KDS físico usa os tipos do KDS dele (vêm na fila) na recuperação e ao vivo, e espera até saber', () => {
    const daEstacao = { loja: true, farol: false, pausa: true, estoque: true, chegou: false, gestao: true, medida: false };
    // os tipos da fila do aparelho: só o mapa inteiro com verdadeiro/falso vale; servidor antigo → null (o padrão)
    assert.deepEqual(k.avisosDaFilaDoAparelho(daEstacao), daEstacao);
    assert.notEqual(k.avisosDaFilaDoAparelho(daEstacao), daEstacao, 'uma cópia');
    assert.equal(k.avisosDaFilaDoAparelho(undefined), null);
    assert.equal(k.avisosDaFilaDoAparelho(null), null);
    assert.equal(k.avisosDaFilaDoAparelho([]), null);
    assert.equal(k.avisosDaFilaDoAparelho({ ...daEstacao, farol: 'nao' }), null);
    const { gestao: _g, ...semGestao } = daEstacao;
    assert.equal(k.avisosDaFilaDoAparelho(semGestao), null);
    // o tipo que nasceu depois (as medidas da cozinha, mig 622): o servidor de antes não o manda, e os outros continuam valendo
    const { medida: _m, ...deAntes } = daEstacao;
    assert.deepEqual(k.avisosDaFilaDoAparelho(deAntes), { ...daEstacao, medida: true });
    assert.equal(k.avisosDaFilaDoAparelho({ ...daEstacao, medida: 'nao' }), null);
    const farol = { tipo: 'farol', kds: null };
    const gestao = { tipo: 'gestao', kds: null };
    const cancelado = { tipo: 'cancelado', kds: null };
    // o jeito antigo (o padrão da loja de um KDS só): mostrava o do Farol e descartava o de Gestão — o defeito
    const padrao = k.avisosPadrao(null);
    const antes = (a) => (k.recebeAviso(padrao, a.tipo) ? k.destinoDoAlertaAoVivo(a, 'chapa', false) : 'ignorar');
    assert.deepEqual([antes(farol), antes(gestao)], ['mostrar', 'ignorar']);
    // agora: antes da 1ª leitura TODO aviso espera (os tipos ainda não chegaram); depois, os tipos da estação
    const o = (aguardandoIdentificacao, avisos = daEstacao) => ({ avisos, kdsSel: 'chapa', aguardandoIdentificacao });
    for (const a of [farol, gestao, cancelado, { tipo: 'loja', kds: ['frita'] }]) assert.equal(k.decidirAvisoAoVivo(a, o(true)), 'esperar');
    assert.equal(k.decidirAvisoAoVivo(farol, o(false)), 'ignorar');
    assert.equal(k.decidirAvisoAoVivo(gestao, o(false)), 'mostrar');
    assert.equal(k.decidirAvisoAoVivo(cancelado, o(false, { ...daEstacao, loja: false })), 'mostrar', 'cancelado não desliga');
    assert.equal(k.decidirAvisoAoVivo({ tipo: 'gestao', kds: ['frita'] }, o(false)), 'ignorar', 'o de outro KDS continua fora');
    assert.equal(k.decidirAvisoAoVivo({ tipo: 'gestao', kds: ['chapa'] }, o(false)), 'mostrar');
    // a estação foi reconfigurada: o aviso guardado do tipo desligado sai do rodapé; os da própria tela (sem tipo) ficam
    const rodape = [
      { id: 'f', servidor: true, tipo: 'farol' },
      { id: 'g', servidor: true, tipo: 'gestao' },
      { id: 'canc-1' },
      { id: 'velho', servidor: true }, // de antes desta versão (sem o tipo): fica
    ];
    assert.deepEqual(k.semOsTiposDesligados(rodape, daEstacao).map((x) => x.id), ['g', 'canc-1', 'velho']);
    const tudo = { ...daEstacao, farol: true };
    assert.equal(k.semOsTiposDesligados(rodape, tudo), rodape, 'nada mudou: a mesma lista (sem desenho à toa)');
    // a tela: os tipos vêm da fila do aparelho, valem ANTES de soltar os avisos que esperavam e relê os pendentes com eles
    const tela = readFileSync(join(raiz, '..', 'app', 'kds', 'page.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const iRec = tela.indexOf('const recuperarPendentes = useCallback(');
    const iApi = tela.indexOf('api.kdsAparelhoAvisosPendentes(', iRec);
    const iEspera = tela.indexOf('if (aparelho && !aparelhoIdentificadoRef.current) return;', iRec);
    assert.ok(iRec > 0 && iEspera > iRec && iEspera < iApi, 'o aparelho só pede os pendentes depois de saber os tipos');
    const iFila = tela.indexOf('const carregarFila = useCallback(');
    const iLidos = tela.indexOf('avisosDaFilaDoAparelho(a?.avisos)', iFila);
    const iRef = tela.indexOf('avisosRef.current = tiposAgora;', iFila);
    const iSolta = tela.indexOf('receberAlertaRef.current?.(x)', iFila);
    const iRele = tela.indexOf('void recuperarPendentes();', iSolta);
    const iFimFila = tela.indexOf('\n  }, [', iFila);
    assert.ok(iLidos > iFila && iRef > iLidos && iSolta > iRef && iRele > iSolta && iRele < iFimFila, 'lê os tipos → valem → solta os que esperavam → relê');
    assert.match(tela, /setAlertas\(\(prev\) => semOsTiposDesligados\(prev, tiposAgora\)\)/);
    assert.match(tela, /const avisosDaTela = modoAparelho\s*\? avisosDoAparelho \?\? avisosPadrao\(null\)\s*: avisosDoKds\(kdsAtual\?\.escopo \?\? null, kdsAtual\?\.avisos\);/);
    assert.match(tela, /tipo: typeof a\.tipo === 'string' && a\.tipo \? a\.tipo : 'loja',/, 'o aviso do servidor guarda o tipo');
    // a pessoa logada que troca de estação (ou cujos tipos mudam) também relê os pendentes
    assert.match(tela, /const estacaoDosAvisos = `\$\{kdsSel\}\|\$\{chaveDosAvisos\}`;/);
    const api = readFileSync(join(raiz, 'api.ts'), 'utf8');
    assert.match(api, /export type AparelhoDaFila = AparelhoDoKds & \{ id\?: string; abertura\?: unknown; avisos\?: unknown \};/);
  });

  caso('KDS-R1-10, R1-23, R1-24, R1-25, R1-35: a tela usa as regras acima (e não volta ao jeito antigo)', () => {
    const tela = readFileSync(join(raiz, '..', 'app', 'kds', 'page.tsx'), 'utf8');
    const mapa = readFileSync(join(raiz, '..', 'components', 'kds', 'kds-mapa-entregadores.tsx'), 'utf8');
    const cartao = readFileSync(join(raiz, '..', 'components', 'kds', 'kds-cartao-pedido.tsx'), 'utf8');
    // R1-10: o Ciente do aviso guardado espera o servidor; a falha não tira o aviso da tela
    assert.doesNotMatch(tela, /kdsAvisoCiente\([^)]*\)\.catch\(\(\) => undefined\)/, 'o Ciente não pode ser "manda e esquece"');
    assert.match(tela, /await api\.kdsAvisoCiente\(/);
    // R1-35: o texto do teclado vem do resultado de cada Visto
    assert.match(tela, /resultadoDoCiente\(/);
    // R1-23 e R1-24: as leituras usam a conciliação e o pedido esperado
    assert.match(tela, /conciliarPendentes\(/);
    assert.match(tela, /novosNaTela\(/);
    assert.match(tela, /classificarReabertos\(/);
    assert.match(tela, /reabertosConferidos\(/);
    // R2-01: o campo guarda a série (antes: replace(/\D/g, ''))
    assert.match(tela, /senhaDoCampo\(e\.target\.value\)/);
    // R1-20: a hora corrigida pelo servidor e no fuso da loja
    assert.match(tela, /amostraDoRelogio\(/);
    assert.doesNotMatch(cartao, /toLocaleTimeString\(/, 'o cartão não formata hora no fuso do aparelho');
    // R1-20: o que a tela MOSTRA ("Fila lida às", "sem conexão desde", a hora dos avisos daqui) sai do relógio corrigido
    assert.doesNotMatch(tela, /hm\(new Date\(\)\)/, '"Fila lida às" pelo relógio do aparelho');
    assert.doesNotMatch(tela, /(const em = |em: |em: p\.em \?\? )new Date\(\)/, 'aviso ou falha com a hora do aparelho');
    assert.doesNotMatch(tela, /const desde = new Date\(\)/, '"sem conexão desde" pela hora do aparelho');
    assert.match(tela, /agoraCom\(relogioRef\)/);
    // R2-07-b: o KDS físico (só o token do aparelho) recupera os pendentes e dá o Ciente pela rota do aparelho
    assert.match(tela, /api\.kdsAparelhoAvisosPendentes\(aparelho,/);
    assert.match(tela, /await api\.kdsAparelhoAvisoCiente\(aparelho, a\.id\)/);
    // R1-25: o mapa só aplica a leitura mais nova
    assert.match(mapa, /soAMaisNova\(\)/);
  });

  console.log(`\ncheck:kds — ${n} casos, tudo certo`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
