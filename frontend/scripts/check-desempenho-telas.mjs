// Confere as correções da auditoria de Desempenho, rodada 2, nas TELAS (frente E), sem navegador e sem relógio de verdade:
//  · DES-R1-31 — as leituras de apresentação do WhatsApp (conversas e mensagens), do Painel de produção, das Encomendas e da
//    Frota param com a aba oculta (`lib/leitura-com-aba-visivel.ts`). Roda os EFEITOS de verdade das telas, tirados do fonte
//    pela árvore do TypeScript, com relógio e aba falsos.
//  · DES-R1-32 — o resumo do KDS (`somarItens`, `lib/kds-fila.ts`) sem as ordenações que a tela descarta: conta as
//    ordenações e as comparações (`Array.prototype.sort` instrumentado) e compara o resumo inteiro com a forma antiga.
//  · DES-R1-33 — as seções da vitrine do cardápio digital numa passagem pelos produtos (`lib/secoes-do-cardapio.ts`): roda o
//    `useMemo` de verdade de `use-cardapio.ts` e conta as leituras do `categoriaId` com um Proxy.
//  · DES-R1-39 — Delivery › Configurações carrega o painel de Atendimento sob demanda (`next/dynamic`): sem build, confere a
//    árvore do fonte (nenhum import estático) e roda o carregador e o "Carregando…" de verdade.
// Cada parte tem (a) a CONTAGEM que o código antigo faz a mais — e que reprova com o arquivo antigo no lugar — e (b) a
// EQUIVALÊNCIA (a mesma entrada, a mesma saída). Nenhum teste mede tempo. Transpila com o TypeScript do projeto e roda asserts
// do Node. Uso: npm run check:desempenho-telas
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-desempenho-telas-'));
const OPCOES = { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } };
for (const nome of ['leitura-com-aba-visivel', 'senha', 'hoje-na-loja', 'pausa-do-pagamento', 'escolha-no-item', 'kds-fila', 'secoes-do-cardapio']) {
  const js = ts
    .transpileModule(readFileSync(join(src, 'lib', `${nome}.ts`), 'utf8'), OPCOES)
    .outputText.replace("'./senha'", "'./senha.mjs'")
    .replace("'./hoje-na-loja'", "'./hoje-na-loja.mjs'")
    .replace("'./escolha-no-item'", "'./escolha-no-item.mjs'")
    .replace("'./pausa-do-pagamento'", "'./pausa-do-pagamento.mjs'");
  writeFileSync(join(tmp, `${nome}.mjs`), js);
}
const lv = await import(pathToFileURL(join(tmp, 'leitura-com-aba-visivel.mjs')).href);
const kf = await import(pathToFileURL(join(tmp, 'kds-fila.mjs')).href);
const sc = await import(pathToFileURL(join(tmp, 'secoes-do-cardapio.mjs')).href);
// O fim de linha vira LF: no Windows (autocrlf) a cópia de trabalho vem com CRLF; no CI, com LF.
const lerFonte = (arquivo) => readFileSync(join(src, ...arquivo.split('/')), 'utf8').replace(/\r\n/g, '\n');

/**
 * A função passada ao `useEffect`/`useMemo` (`gancho`) da tela que contém todos os `trechos` — achada pela árvore do TypeScript,
 * não por expressão regular —, transpilada e devolvida pronta para rodar num escopo simulado: `montar(escopo)` devolve a função.
 */
function funcaoDoGancho(arquivo, gancho, trechos) {
  const fonte = lerFonte(arquivo);
  const sf = ts.createSourceFile(arquivo, fonte, ts.ScriptTarget.Latest, true, arquivo.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const achados = [];
  const visitar = (no) => {
    if (ts.isCallExpression(no) && ts.isIdentifier(no.expression) && no.expression.text === gancho) {
      const fn = no.arguments[0];
      if (fn && ts.isArrowFunction(fn) && trechos.every((t) => fn.getText(sf).includes(t))) achados.push(fn.getText(sf));
    }
    ts.forEachChild(no, visitar);
  };
  visitar(sf);
  if (achados.length !== 1) throw new Error(`${arquivo}: ${achados.length} ${gancho} com ${trechos.join(' + ')} (esperado 1)`);
  const js = ts.transpileModule(`const __fn = ${achados[0]};`, OPCOES).outputText;
  return (escopo) => new Function(...Object.keys(escopo), `${js}\nreturn __fn;`)(...Object.values(escopo));
}

let n = 0;
const falhas = [];
// Cada caso roda mesmo se um anterior falhou (a lista diz todos os que reprovaram).
const caso = async (nome, fn) => {
  try {
    await fn();
    n++;
    console.log('  ✓', nome);
  } catch (e) {
    falhas.push(nome);
    console.log('  ✗', nome, '\n     ', String(e?.message ?? e).split('\n').slice(0, 12).join('\n      '));
  }
};

try {
  // ═══ DES-R1-31 — as quatro telas que liam em segundo plano ══════════════════════════════════════════════════════════════

  /** Relógio falso (só intervalos) e aba falsa; os `setInterval` da tela e os do `lerComAbaVisivel` correm no mesmo relógio. */
  function ambienteFalso() {
    let agora = 0;
    let prox = 1;
    let oculta = false;
    const timers = new Map();
    const ouvintes = new Set();
    const amb = {
      oculta: () => oculta,
      aoMudar: (fn) => (ouvintes.add(fn), () => ouvintes.delete(fn)),
      repetir: (fn, ms) => {
        const id = prox++;
        timers.set(id, { em: agora + ms, cada: ms, fn });
        return id;
      },
      parar: (id) => timers.delete(id),
    };
    return {
      amb,
      timers,
      ouvintes,
      agora: () => agora,
      oculta: () => oculta,
      mudar(o) {
        oculta = o;
        for (const f of [...ouvintes]) f();
      },
      ate(t) {
        for (;;) {
          let menor = null;
          for (const [id, x] of timers) if (x.em <= t && (!menor || x.em < menor[1].em)) menor = [id, x];
          if (!menor) break;
          agora = menor[1].em;
          menor[1].em += menor[1].cada;
          menor[1].fn();
        }
        agora = t;
      },
    };
  }
  /** O comportamento de ANTES: repetir sem olhar a aba (o `setInterval` cru). */
  const repetirSempre = (ler, ms, amb) => {
    const h = amb.repetir(() => ler(), ms);
    return () => amb.parar(h);
  };

  // Os cinco leitores de apresentação: o efeito que os relê, o intervalo e o que o auditor contou em 10 min de aba oculta.
  const LEITORES = [
    { nome: 'conversas', arquivo: 'app/whatsapp/page.tsx', trechos: ['carregarConversas', '8000'], leitor: 'carregarConversas', ms: 8000, auditor: 75 },
    { nome: 'mensagens', arquivo: 'app/whatsapp/page.tsx', trechos: ['carregarMsgs(selJids)', '4000'], leitor: 'carregarMsgs', ms: 4000, auditor: 150 },
    { nome: 'pedidos', arquivo: 'app/pedidos/page.tsx', trechos: ['reload', '15000'], leitor: 'reload', ms: 15000, auditor: 40 },
    { nome: 'encomendas', arquivo: 'app/encomendas/page.tsx', trechos: ['reload', '20000'], leitor: 'reload', ms: 20000, auditor: 30 },
    { nome: 'frota', arquivo: 'app/frota/page.tsx', trechos: ['carregar', '30000'], leitor: 'carregar', ms: 30000, auditor: 20 },
  ];

  /** O escopo da tela: os nomes que o efeito usa, com o relógio falso; cada leitura anota a hora e se a aba estava oculta. */
  function escopoDaTela(e, leituras, guarda) {
    const ler = (leitor) => () => {
      leituras.push({ leitor, t: e.agora(), oculta: e.oculta() });
      return Promise.resolve();
    };
    return {
      setInterval: (fn, ms) => e.amb.repetir(fn, ms),
      clearInterval: (id) => e.amb.parar(id),
      setTimeout: () => {
        throw new Error('o efeito usou setTimeout (o check não simula)');
      },
      clearTimeout: () => undefined,
      lerComAbaVisivel: (fn, ms) => guarda(fn, ms, e.amb),
      getToken: () => 'token-de-teste',
      getCategoria: () => 'presidente',
      router: {
        replace: () => {
          throw new Error('a tela mandou para o login');
        },
      },
      setCat: () => undefined,
      setAgora: () => undefined,
      setMsgs: () => undefined,
      setTexto: () => undefined,
      selJidsRef: { current: '' },
      selJids: '5521900000000@s.whatsapp.net', // uma conversa selecionada
      conectado: true,
      carregarConversas: ler('carregarConversas'),
      carregarMsgs: ler('carregarMsgs'),
      reload: ler('reload'),
      carregar: ler('carregar'),
    };
  }

  /**
   * O cenário do auditor: a tela abre em t=0, à vista por 2 min, oculta por 10 min (até 720 s), volta e fica mais 2 min à
   * vista; depois sai (a limpeza do efeito). `guarda` é o `lerComAbaVisivel` que a tela recebe (o de verdade, ou o de antes).
   */
  function cenario(l, guarda, { ocultaAoAbrir = false } = {}) {
    const e = ambienteFalso();
    if (ocultaAoAbrir) e.mudar(true);
    const leituras = [];
    const efeito = funcaoDoGancho(l.arquivo, 'useEffect', l.trechos)(escopoDaTela(e, leituras, guarda));
    const limpar = efeito();
    const volta = ocultaAoAbrir ? 300_000 : 720_000;
    if (!ocultaAoAbrir) {
      e.ate(120_000);
      e.mudar(true);
    }
    e.ate(volta);
    const antesDaVolta = leituras.length;
    e.mudar(false);
    const naVolta = leituras.length - antesDaVolta;
    e.ate(volta + 120_000);
    if (typeof limpar === 'function') limpar();
    const minhas = leituras.filter((x) => x.leitor === l.leitor);
    assert.equal(minhas.length, leituras.length, `${l.nome}: o efeito só chama o próprio leitor`);
    return {
      ocultas: minhas.filter((x) => x.oculta && x.t > 0).length, // a leitura inicial (t=0) é da tela, mesmo oculta
      naVolta,
      visiveis: minhas.filter((x) => !x.oculta).map((x) => x.t),
      inicial: minhas.filter((x) => x.t === 0).length,
      timers: e.timers.size,
      ouvintes: e.ouvintes.size,
    };
  }

  await caso('DES-R1-31: 10 min de aba oculta — 315 → 0 leituras (75 conversas, 150 mensagens, 40 pedidos, 30 encomendas, 20 frota)', () => {
    let agora = 0;
    let antes = 0;
    const porLeitor = [];
    for (const l of LEITORES) {
      const novo = cenario(l, lv.lerComAbaVisivel);
      const velho = cenario(l, repetirSempre);
      porLeitor.push(`${l.nome} ${velho.ocultas} → ${novo.ocultas}`);
      assert.equal(velho.ocultas, l.auditor, `${l.nome}: sem a guarda, ${velho.ocultas} leituras com a aba oculta (o auditor contou ${l.auditor})`);
      agora += novo.ocultas;
      antes += velho.ocultas;
    }
    console.log(`     segundo plano: ${porLeitor.join(' · ')}`);
    assert.equal(antes, 315);
    assert.equal(agora, 0, `com a aba oculta a tela ainda leu ${agora} vezes (${porLeitor.join(', ')})`);
  });

  await caso('DES-R1-31: na volta, cada leitor atualiza UMA vez, na hora (o que mudou com a aba oculta aparece já)', () => {
    for (const l of LEITORES) {
      const novo = cenario(l, lv.lerComAbaVisivel);
      assert.equal(novo.naVolta, 1, `${l.nome}: ${novo.naVolta} leituras na volta (esperado 1)`);
      assert.ok(novo.visiveis.includes(720_000), `${l.nome}: a leitura da volta (720 s) com a aba à vista`);
    }
  });

  await caso('DES-R1-31: equivalência — à vista, as mesmas leituras nas mesmas horas (a inicial, as de 2 min e o ritmo depois da volta)', () => {
    for (const l of LEITORES) {
      const novo = cenario(l, lv.lerComAbaVisivel);
      const velho = cenario(l, repetirSempre);
      // a única leitura à vista que o antigo não tem é a da volta (720 s: no antigo, a de 720 s saiu com a aba ainda oculta)
      const semAVolta = (x) => x.visiveis.filter((t) => t !== 720_000);
      assert.deepEqual(semAVolta(novo), semAVolta(velho), `${l.nome}: o ritmo à vista`);
      const depois = novo.visiveis.filter((t) => t > 720_000);
      for (let i = 1; i < depois.length; i++) assert.equal(depois[i] - depois[i - 1], l.ms, `${l.nome}: o intervalo depois da volta`);
      assert.equal(novo.visiveis.filter((t) => t <= 120_000).length, 120_000 / l.ms + 1, `${l.nome}: a leitura inicial e as de 2 min à vista`);
    }
  });

  await caso('DES-R1-31: aberta já oculta — a leitura inicial fica (a tela precisa dos dados); nada mais até aparecer', () => {
    for (const l of LEITORES) {
      const novo = cenario(l, lv.lerComAbaVisivel, { ocultaAoAbrir: true });
      assert.equal(novo.inicial, 1, `${l.nome}: a leitura inicial`);
      assert.equal(novo.ocultas, 0, `${l.nome}: ${novo.ocultas} leituras com a aba oculta`);
      assert.equal(novo.naVolta, 1, `${l.nome}: uma leitura ao aparecer`);
    }
  });

  await caso('DES-R1-31: ao sair da tela (a limpeza do efeito), nenhum relógio nem ouvinte da aba fica para trás', () => {
    for (const l of LEITORES) {
      const novo = cenario(l, lv.lerComAbaVisivel);
      assert.equal(novo.timers, 0, `${l.nome}: ${novo.timers} relógios depois da limpeza`);
      assert.equal(novo.ouvintes, 0, `${l.nome}: ${novo.ouvintes} ouvintes da aba depois da limpeza`);
    }
  });

  await caso('DES-R1-31: as quatro telas importam a guarda da aba de `lib/leitura-com-aba-visivel`', () => {
    for (const arq of new Set(LEITORES.map((l) => l.arquivo))) {
      assert.match(lerFonte(arq), /import \{ lerComAbaVisivel \} from '@\/lib\/leitura-com-aba-visivel';/, arq);
    }
  });

  // ═══ DES-R1-32 — o resumo do KDS sem ordenar o que a tela descarta ══════════════════════════════════════════════════════

  const AGORA = Date.UTC(2026, 11, 5, 22, 0, 0); // relógio fixo: 05/12/2026, 19:00 em Brasília
  const minAtras = (min) => new Date(AGORA - min * 60000).toISOString();
  const daquiA = (min) => new Date(AGORA + min * 60000).toISOString();

  // A forma ANTIGA do resumo (cópia literal de `somarItens` antes do DES-R1-32): a soma da visão por item (`agruparPorItem`,
  // que ordena as linhas de cada grupo e os grupos) e, depois, a ordem do resumo.
  const somarItensAntigo = (pedidos, agoraMs = 0) =>
    kf
      .agruparPorItem(pedidos, agoraMs)
      .filter((g) => g.quantidade > 0)
      .map((g) => ({
        descricao: g.descricao,
        quantidade: g.quantidade,
        pedidos: new Set(g.linhas.filter((l) => !kf.itemTirado(l.item)).map((l) => l.pedido.id)).size,
      }))
      .sort((a, b) => b.quantidade - a.quantidade || a.descricao.localeCompare(b.descricao, 'pt-BR'));

  /** Conta as ordenações (`Array.prototype.sort`) e as comparações que `fn` faz. */
  function contarOrdenacoes(fn) {
    const original = Array.prototype.sort;
    const conta = { ordenacoes: 0, comparacoes: 0, resultado: null };
    Array.prototype.sort = function (cmp) {
      conta.ordenacoes++;
      return original.call(this, cmp && ((a, b) => (conta.comparacoes++, cmp(a, b))));
    };
    try {
      conta.resultado = fn();
    } finally {
      Array.prototype.sort = original;
    }
    return conta;
  }

  /** O cenário do auditor: 100 pedidos ativos, 5 itens por pedido, 25 descrições (cada uma em 20 pedidos). */
  const cenarioDoKds = () =>
    Array.from({ length: 100 }, (_, i) => ({
      id: `p${i}`,
      status: i % 2 ? 'preparo' : 'recebido',
      criadoEm: minAtras((i * 7) % 45),
      itens: Array.from({ length: 5 }, (_, j) => ({
        descricao: `Item ${String((i * 3 + j * 7) % 25).padStart(2, '0')}`,
        quantidade: 1 + ((i + j) % 3),
        comandaItemId: `ci-${i}-${j}`,
      })),
    }));

  await caso('DES-R1-32: o resumo do KDS (100 pedidos, 5 itens, 25 descrições) — 27 → 1 ordenação por cálculo', () => {
    const pedidos = cenarioDoKds();
    const agora = contarOrdenacoes(() => kf.somarItens(pedidos, AGORA));
    const antes = contarOrdenacoes(() => somarItensAntigo(pedidos, AGORA));
    console.log(`     ordenações ${antes.ordenacoes} → ${agora.ordenacoes}; comparações ${antes.comparacoes} → ${agora.comparacoes}`);
    assert.equal(antes.ordenacoes, 27, 'a forma antiga: as linhas de cada um dos 25 grupos, os grupos e o resumo');
    assert.equal(agora.ordenacoes, 1, `${agora.ordenacoes} ordenações por cálculo do resumo (esperado 1: só as linhas que ele mostra)`);
    assert.ok(agora.comparacoes <= 25 * 5, `${agora.comparacoes} comparações para ordenar 25 linhas`);
    assert.ok(agora.comparacoes < antes.comparacoes);
    assert.equal(agora.resultado.length, 25);
    assert.deepEqual(agora.resultado, antes.resultado, 'as 25 linhas iguais');
  });

  const ped = (id, status, min, itens, extra = {}) => ({ id, status, criadoEm: minAtras(min), itens, ...extra });
  const item = (quantidade, descricao, extra = {}) => ({ quantidade, descricao, ...extra });
  const nfc = 'Açaí'.normalize('NFC');
  const nfd = 'Açaí'.normalize('NFD');

  await caso('DES-R1-32: equivalência — cópias, cancelados e prontos, tirados, encomendas antes e depois do horário', () => {
    const casos = {
      // a mesma linha da venda em dois cartões (o despacho) conta uma vez; o "Tirar" vence entre as cópias
      copias: [
        ped('a', 'preparo', 9, [item(1, 'X-Burger', { comandaItemId: 'l1' }), item(1, 'X-Burger', { comandaItemId: 'l1' }), item(2, 'Batata', { comandaItemId: 'l2' })]),
        ped('b', 'recebido', 4, [item(1, 'Suco', { comandaItemId: 'l3' }), item(1, 'Suco', { comandaItemId: 'l3', status: 'removido' })]),
      ],
      // cancelado, pronto e entregue não entram no que falta produzir
      cancelados: [
        ped('a', 'cancelado', 20, [item(5, 'X-Burger')]),
        ped('b', 'pronto', 15, [item(3, 'X-Burger')]),
        ped('c', 'entregue', 30, [item(9, 'Batata')]),
        ped('d', 'preparo', 2, [item(1, 'X-Burger')]),
      ],
      // o tirado não soma nem conta o pedido; o grupo só com tirado sai; o novo soma
      tirados: [
        ped('a', 'preparo', 3, [item(1, 'Coca-Cola lata'), item(1, 'Coca-Cola lata', { status: 'removido' }), item(1, 'Batata', { status: 'novo' }), item(1, 'Batata')]),
        ped('b', 'preparo', 2, [item(1, 'Suco', { status: 'removido' }), item(2, 'Coca-Cola lata', { status: 'removido' })]),
      ],
      // a encomenda que ainda aguarda a hora de começar fica de fora (com a hora); depois do começo, entra
      encomendas: [
        ped('antes', 'recebido', 95, [item(20, 'Mini X-Burger')], { encomendaPara: daquiA(73) }),
        ped('depois', 'recebido', 95, [item(4, 'Mini X-Burger'), item(1, 'Brigadeiro')], { encomendaPara: daquiA(10) }),
        ped('agendado', 'preparo', 40, [item(2, 'Brigadeiro')], { encomendaPara: daquiA(50), encomendaComeca: minAtras(5) }),
        ped('aguarda', 'preparo', 40, [item(7, 'Brigadeiro')], { encomendaPara: daquiA(50), encomendaComeca: daquiA(5) }),
      ],
      // empate na quantidade: a ordem do português ("Abacaxi" antes de "Água"); sem nome e com espaços nas pontas
      nomes: [
        ped('a', 'preparo', 8, [item(2, 'Água'), item(2, 'Abacaxi'), item(1, '  Batata  '), item(1, null), item('2', 'Batata'), item('x', 'Pudim')]),
        ped(undefined, 'recebido', 1, [item(1, 'Batata'), item(1, '')]),
        ped(undefined, 'recebido', 1, [item(1, 'Pudim')]),
      ],
      // data inválida no pedido (sem nomes que se ordenam juntos)
      dataInvalida: [ped('a', 'preparo', 5, [item(2, 'Suco')]), { id: 'b', status: 'recebido', criadoEm: 'sem data', itens: [item(1, 'Suco'), item(3, 'Batata')] }],
    };
    for (const [nome, pedidos] of Object.entries(casos)) {
      for (const agoraMs of [AGORA, 0]) assert.deepEqual(kf.somarItens(pedidos, agoraMs), somarItensAntigo(pedidos, agoraMs), `${nome} (agora ${agoraMs ? 'fixo' : '0'})`);
    }
    // conferências do que o caso prova (não só "igual ao antigo")
    assert.deepEqual(kf.somarItens(casos.copias, AGORA), [
      { descricao: 'Batata', quantidade: 2, pedidos: 1 },
      { descricao: 'X-Burger', quantidade: 1, pedidos: 1 },
    ]);
    assert.deepEqual(kf.somarItens(casos.cancelados, AGORA), [{ descricao: 'X-Burger', quantidade: 1, pedidos: 1 }]);
    assert.deepEqual(kf.somarItens(casos.tirados, AGORA), [
      { descricao: 'Batata', quantidade: 2, pedidos: 1 },
      { descricao: 'Coca-Cola lata', quantidade: 1, pedidos: 1 },
    ]);
    assert.deepEqual(kf.somarItens(casos.encomendas, AGORA), [
      { descricao: 'Mini X-Burger', quantidade: 4, pedidos: 1 },
      { descricao: 'Brigadeiro', quantidade: 3, pedidos: 2 },
    ]);
    assert.equal(kf.somarItens(casos.encomendas).find((i) => i.descricao === 'Mini X-Burger').quantidade, 24, 'sem a hora, conta tudo');
    // "  Batata  " junta com "Batata"; sem nome vira "Item sem nome"; os dois pedidos sem id contam como um (o Set de antes);
    // a quantidade "x" não soma, mas o pedido dela conta no Pudim (não é tirado) — como antes
    assert.deepEqual(
      kf.somarItens(casos.nomes, AGORA).map((i) => `${i.quantidade} ${i.descricao} (${i.pedidos})`),
      ['4 Batata (2)', '2 Abacaxi (1)', '2 Água (1)', '2 Item sem nome (2)', '1 Pudim (2)'],
    );
  });

  await caso('DES-R1-32: empate na quantidade e no nome ("Açaí" escrito de dois jeitos) — o do pedido mais antigo primeiro, como antes', () => {
    assert.notEqual(nfc, nfd);
    assert.equal(nfc.localeCompare(nfd, 'pt-BR'), 0, 'o português ordena os dois juntos');
    // o mais novo chega primeiro na lista; a visão por item punha o mais antigo na frente, e o resumo herdava essa ordem
    const pedidos = [ped('novo', 'recebido', 1, [item(2, nfc)]), ped('velho', 'preparo', 20, [item(2, nfd)])];
    const agora = kf.somarItens(pedidos, AGORA);
    assert.deepEqual(agora, somarItensAntigo(pedidos, AGORA));
    assert.deepEqual(agora.map((i) => i.descricao), [nfd, nfc]);
  });

  /** Gerador determinístico (mulberry32): a mesma semente, as mesmas filas em qualquer máquina. */
  function sorteio(semente) {
    let s = semente >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const um = (r, lista) => lista[Math.floor(r() * lista.length)];
  const NOMES_KDS = ['X-Burger', 'Batata', ' Batata ', 'Coca-Cola lata', nfc, nfd, 'Água', 'agua', 'Abacaxi', '', null, undefined, 'Coca­Cola', 'CocaCola', 'Suco'];
  function filaSorteada(r) {
    return Array.from({ length: Math.floor(r() * 12) }, () => {
      const p = {
        id: r() < 0.1 ? undefined : `p${Math.floor(r() * 8)}`, // id repetido e sem id também
        status: um(r, ['recebido', 'preparo', 'pronto', 'cancelado', 'entregue', 'recebido', 'preparo']),
        criadoEm: minAtras(Math.floor(r() * 90)),
        itens: Array.from({ length: Math.floor(r() * 6) }, () => ({
          descricao: um(r, NOMES_KDS),
          quantidade: um(r, [1, 2, 3, '2', 0, 'x', 1.5]),
          status: um(r, [undefined, undefined, undefined, 'novo', 'removido']),
          comandaItemId: r() < 0.5 ? `ci${Math.floor(r() * 6)}` : undefined,
          complementosTexto: r() < 0.2 ? 'sem cebola' : undefined,
        })),
      };
      if (r() < 0.25) {
        p.encomendaPara = daquiA(Math.floor(r() * 120) - 30);
        if (r() < 0.5) p.encomendaComeca = daquiA(Math.floor(r() * 120) - 60);
      }
      return p;
    });
  }

  await caso('DES-R1-32: equivalência em 3.000 filas sorteadas (semente fixa) — o resumo inteiro igual ao da forma antiga', () => {
    const r = sorteio(20261205);
    let linhas = 0;
    for (let i = 0; i < 3000; i++) {
      const fila = filaSorteada(r);
      for (const agoraMs of [AGORA, 0]) {
        const agora = kf.somarItens(fila, agoraMs);
        assert.deepEqual(agora, somarItensAntigo(fila, agoraMs), `fila ${i} (agora ${agoraMs ? 'fixo' : '0'})`);
        linhas += agora.length;
      }
    }
    assert.ok(linhas > 10_000, `as filas sorteadas têm resumo (${linhas} linhas)`);
  });

  // ═══ DES-R1-33 — as seções do cardápio numa passagem pelos produtos ═════════════════════════════════════════════════════

  // A forma ANTIGA (cópia literal do `useMemo` das seções em `use-cardapio.ts` antes do DES-R1-33): cada categoria percorre
  // todos os produtos.
  function secoesAntigas(menu, produtos) {
    const cats = menu?.categorias ?? [];
    const ids = new Set(cats.map((c) => c.id));
    const soltos = produtos.filter((p) => !p.categoriaId || !ids.has(p.categoriaId));
    const lista = cats
      .map((c) => ({ id: String(c.id), nome: String(c.nome ?? ''), descricao: c.descricao ?? null, imagemRef: c.imagemRef ?? null, itens: produtos.filter((p) => p.categoriaId === c.id) }))
      .filter((s) => s.itens.length > 0);
    return soltos.length ? [{ id: '_outros', nome: cats.length ? 'Outros' : 'Cardápio', descricao: null, imagemRef: null, itens: soltos }, ...lista] : lista;
  }
  /** O `useMemo` das seções de `use-cardapio.ts`, tirado do fonte e rodado de verdade (com a lib das seções no escopo). */
  const secoesDaTela = (menu, produtos) =>
    funcaoDoGancho('components/loja/cardapio/use-cardapio.ts', 'useMemo', ['menu?.categorias', 'produtos'])({ menu, produtos, secoesDoCardapio: sc.secoesDoCardapio })();

  /** Os produtos embrulhados num Proxy que conta as leituras do `categoriaId`. */
  function contarCategoriaId(produtos) {
    const conta = { leituras: 0 };
    const embrulhados = produtos.map(
      (p) =>
        new Proxy(p, {
          get(alvo, chave, rec) {
            if (chave === 'categoriaId') conta.leituras++;
            return Reflect.get(alvo, chave, rec);
          },
        }),
    );
    return { conta, embrulhados };
  }
  /** O cenário do auditor: 40 categorias e 800 produtos alternados entre elas. */
  const cardapioGrande = () => ({
    categorias: Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, nome: `Categoria ${i}`, descricao: null, imagemRef: null })),
    produtos: Array.from({ length: 800 }, (_, i) => ({ id: `p${i}`, nome: `Produto ${i}`, categoriaId: `c${i % 40}` })),
  });

  await caso('DES-R1-33: 40 categorias e 800 produtos — 33.600 → 800 leituras do `categoriaId` (o `useMemo` de verdade)', () => {
    const { categorias, produtos } = cardapioGrande();
    const novo = contarCategoriaId(produtos);
    const r = secoesDaTela({ categorias }, novo.embrulhados);
    const velho = contarCategoriaId(produtos);
    secoesAntigas({ categorias }, velho.embrulhados);
    console.log(`     leituras do categoriaId: ${velho.conta.leituras} → ${novo.conta.leituras}`);
    assert.equal(velho.conta.leituras, 33_600, 'a forma antiga dá as 33.600 do auditor');
    assert.equal(novo.conta.leituras, 800, `${novo.conta.leituras} leituras do categoriaId (esperado uma por produto)`);
    assert.equal(r.length, 40);
  });

  await caso('DES-R1-33: equivalência — categoria vazia ou repetida, produto sem categoria, referência órfã, loja sem categorias', () => {
    const cat = (id, nome = `Cat ${id}`, extra = {}) => ({ id, nome, ...extra });
    const prod = (id, categoriaId) => ({ id, nome: `Produto ${id}`, categoriaId });
    const casos = {
      grande: { menu: { categorias: cardapioGrande().categorias }, produtos: cardapioGrande().produtos },
      vazia: { menu: { categorias: [cat('a'), cat('vazia'), cat('b')] }, produtos: [prod(1, 'a'), prod(2, 'b'), prod(3, 'a')] },
      repetida: { menu: { categorias: [cat('a'), cat('b'), cat('a', 'A de novo')] }, produtos: [prod(1, 'a'), prod(2, 'b'), prod(3, 'a')] },
      semCategoria: { menu: { categorias: [cat('a')] }, produtos: [prod(1, null), prod(2, 'a'), prod(3, undefined), prod(4, '')] },
      orfa: { menu: { categorias: [cat('a')] }, produtos: [prod(1, 'apagada'), prod(2, 'a'), prod(3, 'outra')] },
      semCategorias: { menu: { categorias: [] }, produtos: [prod(1, 'a'), prod(2, null)] },
      semProdutos: { menu: { categorias: [cat('a')] }, produtos: [] },
      menuSemCategorias: { menu: {}, produtos: [prod(1, 'a')] },
      semMenu: { menu: null, produtos: [] },
      // 1 × '1' (o `===` separa); 0 e '' casam com a categoria de mesmo id e também ficam soltos (falsos), como antes
      tipos: { menu: { categorias: [cat(1), cat('1'), cat(0, 'Zero'), cat('', 'Vazio')] }, produtos: [prod(1, 1), prod(2, '1'), prod(3, 0), prod(4, ''), prod(5, 2)] },
      campos: { menu: { categorias: [{ id: 'a', nome: null, descricao: 'Lanches da casa', imagemRef: 'img/a.png' }, { id: 'b' }] }, produtos: [prod(1, 'a'), prod(2, 'b')] },
      nan: { menu: { categorias: [cat(NaN, 'NaN')] }, produtos: [prod(1, NaN), prod(2, 'x')] },
    };
    for (const [nome, { menu, produtos }] of Object.entries(casos)) assert.deepEqual(secoesDaTela(menu, produtos), secoesAntigas(menu, produtos), nome);
    // o que os casos provam (não só "igual ao antigo")
    const resumo = (secoes) => secoes.map((s) => `${s.id}:${s.nome}=${s.itens.map((p) => p.id).join(',')}`);
    assert.deepEqual(resumo(secoesDaTela(casos.vazia.menu, casos.vazia.produtos)), ['a:Cat a=1,3', 'b:Cat b=2']);
    assert.deepEqual(resumo(secoesDaTela(casos.repetida.menu, casos.repetida.produtos)), ['a:Cat a=1,3', 'b:Cat b=2', 'a:A de novo=1,3']);
    assert.deepEqual(resumo(secoesDaTela(casos.semCategoria.menu, casos.semCategoria.produtos)), ['_outros:Outros=1,3,4', 'a:Cat a=2']);
    assert.deepEqual(resumo(secoesDaTela(casos.orfa.menu, casos.orfa.produtos)), ['_outros:Outros=1,3', 'a:Cat a=2']);
    assert.deepEqual(resumo(secoesDaTela(casos.semCategorias.menu, casos.semCategorias.produtos)), ['_outros:Cardápio=1,2']);
    assert.deepEqual(resumo(secoesDaTela(casos.tipos.menu, casos.tipos.produtos)), ['_outros:Outros=3,4,5', '1:Cat 1=1', '1:Cat 1=2', '0:Zero=3', ':Vazio=4']);
    assert.deepEqual(secoesDaTela(casos.campos.menu, casos.campos.produtos).map((s) => [s.nome, s.descricao, s.imagemRef]), [
      ['', 'Lanches da casa', 'img/a.png'],
      ['', null, null],
    ]);
    assert.deepEqual(resumo(secoesDaTela(casos.nan.menu, casos.nan.produtos)), ['_outros:Outros=1,2']);
  });

  await caso('DES-R1-33: equivalência em 2.000 cardápios sorteados (semente fixa) — as seções, a ordem e os soltos iguais', () => {
    const r = sorteio(33);
    const IDS = ['a', 'b', 'c', 'd', 1, '1', 0, '', null, undefined];
    let secoes = 0;
    for (let i = 0; i < 2000; i++) {
      const categorias = Array.from({ length: Math.floor(r() * 7) }, (_, j) => ({ id: um(r, IDS), nome: r() < 0.1 ? null : `C${j}`, descricao: r() < 0.3 ? 'd' : undefined }));
      const produtos = Array.from({ length: Math.floor(r() * 25) }, (_, j) => ({ id: j, categoriaId: um(r, [...IDS, undefined, 'orfa']) }));
      const menu = r() < 0.05 ? {} : { categorias };
      const agora = secoesDaTela(menu, produtos);
      assert.deepEqual(agora, secoesAntigas(menu, produtos), `cardápio ${i}`);
      secoes += agora.length;
    }
    assert.ok(secoes > 4000, `os cardápios sorteados têm seções (${secoes})`);
  });

  // "Também aparece em" (mig 610): o MESMO produto na seção de cada categoria extra que o menu manda — sem repetir, sem "Outros"
  // por extra desconhecida, e ainda uma leitura do `categoriaId` por produto.
  await caso('mig 610: o produto com categoriasExtras aparece em cada seção dele, na ordem dos produtos, ainda numa passagem', () => {
    const resumo = (secoes) => secoes.map((s) => `${s.id}=${s.itens.map((p) => p.id).join(',')}`);
    const categorias = [{ id: 'bebidas', nome: 'Bebidas' }, { id: 'sobremesas', nome: 'Sobremesas' }, { id: 'lanches', nome: 'Lanches' }];
    const produtos = [
      { id: 'pudim', categoriaId: 'sobremesas' },
      { id: 'shake', categoriaId: 'bebidas', categoriasExtras: ['sobremesas', 'sobremesas', 'bebidas', 'fantasma'] },
      { id: 'suco', categoriaId: 'bebidas', categoriasExtras: [] },
      { id: 'xburger', categoriaId: 'lanches', categoriasExtras: null },
    ];
    const secoes = secoesDaTela({ categorias }, produtos);
    assert.deepEqual(resumo(secoes), ['bebidas=shake,suco', 'sobremesas=pudim,shake', 'lanches=xburger']);
    assert.equal(secoes[0].itens[0], secoes[1].itens[1], 'o mesmo objeto nas duas seções (o carrinho é do produto)');
    // A extra que é a única categoria do cardápio em que o produto está: a seção dela; a principal fora do cardápio = "Outros".
    assert.deepEqual(resumo(secoesDaTela({ categorias }, [{ id: 'cafe', categoriaId: 'apagada', categoriasExtras: ['bebidas'] }])), [
      '_outros=cafe',
      'bebidas=cafe',
    ]);
    // Uma leitura do `categoriaId` por produto, com ou sem extras.
    const { conta, embrulhados } = contarCategoriaId(cardapioGrande().produtos.map((p, i) => (i % 3 ? p : { ...p, categoriasExtras: ['c1', 'c2'] })));
    secoesDaTela({ categorias: cardapioGrande().categorias }, embrulhados);
    assert.equal(conta.leituras, 800);
  });

  // ═══ DES-R1-39 — o painel de Atendimento só baixa quando a aba abre ═════════════════════════════════════════════════════
  // Sem build (o build e a medida do pacote ficam na integração): a árvore do TypeScript do fonte de `config-panel.tsx` e o
  // carregador e o "Carregando…" rodados de verdade, com o `import()` e o React falsos.

  const PAINEL = 'components/delivery/config-panel.tsx';
  const MODULO_DO_ATENDIMENTO = '@/components/atendimento/ajustes-do-atendimento';
  /** A árvore do arquivo; reprova se o TypeScript achar erro de sintaxe. */
  function arvore(arquivo) {
    const fonte = lerFonte(arquivo);
    const diag = ts.transpileModule(fonte, { reportDiagnostics: true, fileName: arquivo, compilerOptions: { jsx: ts.JsxEmit.Preserve } }).diagnostics ?? [];
    assert.equal(diag.length, 0, `${arquivo}: erro de sintaxe — ${diag.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')).join(' | ')}`);
    return ts.createSourceFile(arquivo, fonte, ts.ScriptTarget.Latest, true, arquivo.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  }
  /** Os módulos que o arquivo importa de forma ESTÁTICA (o que entra no pacote dele). */
  const importsEstaticos = (sf) => sf.statements.filter((s) => ts.isImportDeclaration(s) && !s.importClause?.isTypeOnly).map((s) => s.moduleSpecifier.text);
  /** Um trecho do fonte (expressão) transpilado — JSX vira `React.createElement` — e rodado no escopo dado. */
  function rodarTrecho(texto, escopo) {
    const js = ts.transpileModule(`const __fn = ${texto};`, { fileName: 'trecho.tsx', compilerOptions: { ...OPCOES.compilerOptions, jsx: ts.JsxEmit.React } }).outputText;
    return new Function(...Object.keys(escopo), `${js}\nreturn __fn;`)(...Object.values(escopo));
  }
  const ReactFalso = { createElement: (type, props, ...filhos) => ({ type, props: props ?? {}, filhos: filhos.flat() }) };
  const textoDe = (el) => (el == null || typeof el === 'boolean' ? '' : typeof el !== 'object' ? String(el) : el.filhos.map(textoDe).join(''));
  /** A chamada `dynamic(...)` que declara `AjustesDoAtendimento` no painel (ou null). */
  function declaracaoSobDemanda(sf) {
    let achada = null;
    const visitar = (no) => {
      if (ts.isVariableDeclaration(no) && ts.isIdentifier(no.name) && no.name.text === 'AjustesDoAtendimento' && no.initializer && ts.isCallExpression(no.initializer)) {
        const c = no.initializer;
        if (ts.isIdentifier(c.expression) && c.expression.text === 'dynamic') achada = c;
      }
      ts.forEachChild(no, visitar);
    };
    visitar(sf);
    return achada;
  }

  await caso('DES-R1-39: Delivery › Configurações não traz mais o painel de Atendimento no pacote da página (import estático)', () => {
    const sf = arvore(PAINEL);
    assert.ok(!importsEstaticos(sf).includes(MODULO_DO_ATENDIMENTO), `${PAINEL} importa o painel de Atendimento de forma estática`);
    // nem a página nem os componentes que o painel importa o puxam de volta (o pedaço voltaria ao pacote da rota)
    const vizinhos = ['app/delivery/configuracoes/page.tsx'];
    for (const esp of importsEstaticos(sf).filter((m) => m.startsWith('@/'))) {
      const base = esp.slice(2);
      const achado = ['.tsx', '.ts', '/index.tsx', '/index.ts'].map((ext) => base + ext).find((a) => existsSync(join(src, ...a.split('/'))));
      if (achado) vizinhos.push(achado);
    }
    for (const arq of vizinhos) {
      assert.ok(!importsEstaticos(arvore(arq)).some((m) => m === MODULO_DO_ATENDIMENTO || m.endsWith('/ajustes-do-atendimento')), `${arq} importa o painel de Atendimento`);
    }
    assert.ok(vizinhos.length > 20, `os componentes do painel foram conferidos (${vizinhos.length})`);
  });

  await caso('DES-R1-39: a aba Atendimento carrega o painel sob demanda (`next/dynamic`), com "Carregando…" e a falha tratada', async () => {
    const sf = arvore(PAINEL);
    assert.ok(importsEstaticos(sf).includes('next/dynamic'), 'importa o `next/dynamic`');
    const chamada = declaracaoSobDemanda(sf);
    assert.ok(chamada, '`const AjustesDoAtendimento = dynamic(...)`');
    const [carregador, opcoes] = chamada.arguments;
    // o carregador de verdade: busca o módulo do painel e pega o componente; se o pedaço não vier, devolve a tela da falha
    const pedidos = [];
    const Painel = () => null;
    const Falha = () => null;
    const montarCarregador = (importar) => rodarTrecho(carregador.getText(sf).replace(/\bimport\(/g, '__importar('), { __importar: importar, AtendimentoNaoAbriu: Falha });
    const ok = await montarCarregador(async (m) => (pedidos.push(m), { AjustesDoAtendimento: Painel }))();
    assert.deepEqual(pedidos, [MODULO_DO_ATENDIMENTO], 'busca o módulo do painel de Atendimento');
    assert.equal(ok, Painel, 'entrega o componente `AjustesDoAtendimento` do módulo');
    const semRede = await montarCarregador(async () => {
      throw new Error('Loading chunk 1234 failed');
    })();
    assert.equal(semRede, Falha, 'o pedaço que não chega vira a tela da falha, sem quebrar a página');
    // o "Carregando…" enquanto o pedaço chega
    assert.ok(opcoes && ts.isObjectLiteralExpression(opcoes), 'as opções do `dynamic`');
    const loading = opcoes.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'loading');
    assert.ok(loading, 'a opção `loading`');
    const carregando = rodarTrecho(loading.initializer.getText(sf), { React: ReactFalso })({ isLoading: true, pastDelay: true, error: null });
    assert.equal(carregando.props.role, 'status', 'o "Carregando…" é anunciado (role=status)');
    assert.match(textoDe(carregando), /^Carregando/);
    // a tela da falha: diz o que houve e oferece recarregar
    let decl = null;
    ts.forEachChild(sf, (no) => {
      if (ts.isFunctionDeclaration(no) && no.name?.text === 'AtendimentoNaoAbriu') decl = no;
    });
    assert.ok(decl, '`function AtendimentoNaoAbriu()`');
    let recarregou = 0;
    const Button = 'Button';
    // a declaração vira expressão de função nomeada (`const __fn = function AtendimentoNaoAbriu() {…}`)
    const el = rodarTrecho(decl.getText(sf), { React: ReactFalso, Button, window: { location: { reload: () => recarregou++ } } })();
    const achar = (e, f) => (e && typeof e === 'object' ? (f(e) ? e : e.filhos.map((x) => achar(x, f)).find(Boolean)) : null);
    assert.ok(achar(el, (e) => e.props.role === 'alert'), 'a falha é anunciada (role=alert)');
    const botao = achar(el, (e) => e.type === Button);
    assert.match(textoDe(botao), /Recarregar a página/);
    botao.props.onClick();
    assert.equal(recarregou, 1, 'o botão recarrega a página');
    // a renderização: só com a aba Atendimento aberta
    assert.match(lerFonte(PAINEL), /\{sec === 'atendimento' && <AjustesDoAtendimento \/>\}/);
  });

  if (falhas.length) {
    console.error(`check-desempenho-telas: ${falhas.length} caso(s) reprovado(s), ${n} ok`);
    process.exitCode = 1;
  } else console.log(`check-desempenho-telas: ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
