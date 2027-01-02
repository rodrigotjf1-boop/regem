// Confere as regras puras da TELA do KDS da rodada 4 da auditoria (`src/lib/kds-tela.ts` e o relógio de `src/lib/kds-fila.ts`),
// com os números do auditor, e que a página (`src/app/kds/page.tsx`) e o histórico as usam. Roda junto do `check:kds`.
// Uso: npm run check:kds  (ou: node scripts/check-kds-tela.mjs)
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, '..', 'src', 'lib');
const tmp = mkdtempSync(join(tmpdir(), 'check-kds-tela-'));
for (const nome of ['senha', 'pausa-do-pagamento', 'escolha-no-item', 'kds-fila', 'hoje-na-loja', 'kds-tela']) {
  const js = ts.transpileModule(readFileSync(join(raiz, `${nome}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  })
    .outputText.replace("'./senha'", "'./senha.mjs'")
    .replace("'./hoje-na-loja'", "'./hoje-na-loja.mjs'")
    .replace("'./escolha-no-item'", "'./escolha-no-item.mjs'")
    .replace("'./pausa-do-pagamento'", "'./pausa-do-pagamento.mjs'");
  writeFileSync(join(tmp, `${nome}.mjs`), js);
}
const k = await import(pathToFileURL(join(tmp, 'kds-fila.mjs')).href);
const t = await import(pathToFileURL(join(tmp, 'kds-tela.mjs')).href);
const tela = readFileSync(join(aqui, '..', 'src', 'app', 'kds', 'page.tsx'), 'utf8');
const hist = readFileSync(join(aqui, '..', 'src', 'components', 'kds', 'historico-avisos-kds.tsx'), 'utf8');

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  // KDS-R1-20 (rodada 4): 1ª leitura com 8 ms de ida e volta; o relógio do APARELHO é acertado +6 min; a leitura seguinte tem
  // 80 ms. Antes a amostra antiga (mais precisa) vencia — e às 22h01 do servidor o preparo previsto para 22h03 era liberado.
  caso('KDS-R1-20 (rodada 4): relógio do aparelho acertado entre duas leituras — a amostra antiga sai, nos dois sentidos', () => {
    const S = Date.parse('2026-11-30T00:55:00.000Z'); // 21:55 em São Paulo (servidor)
    const D0 = S; // aparelho certo na 1ª leitura
    const primeira = k.amostraDoRelogio(new Date(S + 4).toISOString(), D0, D0 + 8);
    assert.equal(primeira.incerteza, 4);
    const agendado = {
      status: 'recebido',
      criadoEm: new Date(S - 60 * 60_000).toISOString(),
      encomendaPara: new Date(S + 30 * 60_000).toISOString(),
      encomendaComeca: new Date(S + 8 * 60_000).toISOString(), // 22:03 do servidor
    };
    for (const ajuste of [6 * 60_000, -6 * 60_000]) {
      // 21:57 do servidor: o aparelho já foi acertado em `ajuste` e lê a fila de novo (80 ms) — dentro dos 10 min da antiga
      const S2 = S + 2 * 60_000;
      const D2 = S2 + ajuste;
      const segunda = k.amostraDoRelogio(new Date(S2 + 40).toISOString(), D2, D2 + 80);
      const usada = k.melhorAmostra(primeira, segunda);
      assert.equal(usada, segunda, `ajuste ${ajuste / 60000} min: a amostra de agora vale`);
      const noAparelho = (servidor) => servidor + ajuste; // o relógio do aparelho naquele instante do servidor
      const s2201 = S + 6 * 60_000;
      const s2204 = S + 9 * 60_000;
      assert.equal(k.encomendaAguarda(agendado, noAparelho(s2201) + usada.desvio), true, '22h01 do servidor: ainda não começa');
      assert.equal(k.encomendaAguarda(agendado, noAparelho(s2204) + usada.desvio), false, '22h04 do servidor: já começou');
      // com a amostra antiga (o jeito de antes): +6 min liberava 2 min antes; −6 min, segurava depois da hora
      if (ajuste > 0) assert.equal(k.encomendaAguarda(agendado, noAparelho(s2201) + primeira.desvio), false, 'o defeito (+6) reproduzido');
      else assert.equal(k.encomendaAguarda(agendado, noAparelho(s2204) + primeira.desvio), true, 'o defeito (−6) reproduzido');
    }
    // controle: sem acerto do relógio, a leitura lenta NÃO derruba a precisa (as faixas se cruzam)
    const S3 = S + 60_000;
    const lenta = k.amostraDoRelogio(new Date(S3 + 40).toISOString(), S3, S3 + 80);
    assert.equal(k.melhorAmostra(primeira, lenta), primeira);
  });

  // KDS-R4-07: o cabeçalho "Fritadeira" com o BURGER DA CHAPA — a 1ª leitura da nova estação falhou (503) e a fila velha ficou.
  caso('KDS-R4-07: trocar de estação — carregando e erro DESTE escopo; a falha no mesmo escopo mantém a lista', () => {
    const chapa = t.escopoDaFila({ aparelho: false, despacho: false, kds: 'CHAPA', setor: '', canal: 'todos' });
    const frita = t.escopoDaFila({ aparelho: false, despacho: false, kds: 'FRITA', setor: '', canal: 'todos' });
    assert.notEqual(chapa, frita);
    const burger = [{ id: 'burger-da-chapa' }];
    assert.deepEqual(t.filaNaTela(burger, chapa, chapa, null), { lista: burger, situacao: 'ok' });
    // trocou para a Fritadeira; a 1ª leitura ainda não voltou
    assert.deepEqual(t.filaNaTela(burger, chapa, frita, null), { lista: [], situacao: 'carregando' });
    // a 1ª leitura da Fritadeira deu 503
    assert.deepEqual(t.filaNaTela(burger, chapa, frita, { escopo: frita }), { lista: [], situacao: 'erro' });
    // a falha de uma leitura ANTERIOR (da Chapa) não vira erro da Fritadeira
    assert.equal(t.filaNaTela(burger, chapa, frita, { escopo: chapa }).situacao, 'carregando');
    // no MESMO escopo, a falha mantém a última lista boa (com a faixa)
    assert.deepEqual(t.filaNaTela(burger, chapa, chapa, { escopo: chapa }), { lista: burger, situacao: 'ok' });
    // canal e setor também mudam o escopo; o aparelho e o despacho têm o seu
    assert.notEqual(chapa, t.escopoDaFila({ aparelho: false, despacho: false, kds: 'CHAPA', setor: '', canal: 'delivery' }));
    assert.notEqual(chapa, t.escopoDaFila({ aparelho: false, despacho: false, kds: 'CHAPA', setor: 'S1', canal: 'todos' }));
    assert.equal(t.escopoDaFila({ aparelho: true, despacho: true, kds: 'X', setor: 'S', canal: 'todos' }), 'aparelho|todos');
    assert.match(t.escopoDaFila({ aparelho: false, despacho: true, kds: 'D', setor: 'S', canal: 'todos' }), /^despacho\|D\|/);
    // a página usa a regra: a leitura grava o escopo dela; o desenho decide pela regra
    assert.match(tela, /const escopo = escopoDaFila\(\{ aparelho: !!aparelho, despacho,/);
    assert.match(tela, /setEscopoLido\(escopo\)/);
    assert.match(tela, /filaNaTela\(modoDespacho \? pedidosDespacho : pedidos, escopoLido, escopoAtual, falhaFila\)/);
    assert.match(tela, /fila\.situacao === 'carregando'/);
  });

  // KDS-R4-06: ao reconectar, o "online" voltava com os cartões de antes da queda (o 71 ficava; o 72 só no próximo evento).
  caso('KDS-R4-06: a tela que (re)conecta relê a fila pelo controle de sequência', () => {
    const m = tela.match(/socket\.on\('connect', \(\) => \{([\s\S]*?)\}\);/);
    assert.ok(m, 'um ouvinte de "connect" com corpo');
    assert.match(m[1], /void carregarFila\(\)/);
    assert.match(m[1], /void recuperarPendentes\(\)/);
  });

  // KDS-R3-05: 1ª página cheia de pendentes e 50 Cientes vindos da OUTRA tela — o callback tirava todos e não relia; o 51º ficava fora.
  caso('KDS-R3-05: 50 Cientes de outra tela = UMA releitura depois da sequência; sem a leitura cheia, nenhuma', () => {
    const relogio = { fila: new Map(), id: 0 };
    let releituras = 0;
    const o = {
      agendar: (fn, ms) => {
        const id = ++relogio.id;
        relogio.fila.set(id, { fn, ms });
        return id;
      },
      cancelar: (h) => relogio.fila.delete(h),
      reler: () => releituras++,
    };
    let h = null;
    for (let i = 0; i < 50; i++) h = t.agendarReposicao(true, h, o);
    assert.equal(relogio.fila.size, 1, 'um temporizador só para a sequência');
    for (const { fn } of relogio.fila.values()) fn();
    assert.equal(releituras, 1);
    assert.equal(t.ESPERA_DA_REPOSICAO_MS, 800);
    // leitura que não veio cheia: nada a repor
    relogio.fila.clear();
    assert.equal(t.agendarReposicao(false, null, o), null);
    assert.equal(relogio.fila.size, 0);
    // a página repõe no Ciente daqui E no que chega de outra tela
    const ouvinte = tela.match(/socket\.on\('kds:aviso-ciente', \(p: any\) => \{([\s\S]*?)\}\);/);
    assert.ok(ouvinte);
    assert.match(ouvinte[1], /reporPendentes\(\)/);
    assert.match(tela, /marcarConfirmado\(a\.id\);[\s\S]{0,400}reporPendentes\(\);/);
  });

  // KDS-R4-10: "Sem ciente" 0 com um pendente — o servidor mandava os 300 mais novos e a tela filtrava depois.
  caso('KDS-R4-10: as contagens do servidor (antes da página) valem; servidor antigo: a conta daqui; páginas sem repetir', () => {
    const lista = Array.from({ length: 300 }, (_, i) => ({ id: `i${i}`, urg: false, semCiente: false, mostrado: true }));
    // servidor antigo: a página de 300 informativos — o pendente mais antigo nem veio
    assert.deepEqual(t.contagemDoHistorico(lista, { avisos: [] }), { todos: 300, urg: 0, sem: 0, nao: 0 });
    // servidor novo: contou antes de paginar
    assert.deepEqual(t.contagemDoHistorico(lista, { contagem: { todos: 301, urg: 1, sem: 1, nao: 0 } }), { todos: 301, urg: 1, sem: 1, nao: 0 });
    assert.deepEqual(t.contagemDoHistorico([], { contagem: { todos: 'x' } }), { todos: 0, urg: 0, sem: 0, nao: 0 }, 'contagem inválida: a daqui');
    const pag = t.juntarPaginaDoHistorico([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }]);
    assert.deepEqual(pag.map((x) => x.id), ['a', 'b', 'c']);
    assert.equal(t.noFiltroDoHistorico({ urg: true, semCiente: true, mostrado: true }, 'sem'), true);
    assert.equal(t.noFiltroDoHistorico({ urg: true, semCiente: false, mostrado: false }, 'nao'), true);
    assert.equal(t.noFiltroDoHistorico({ urg: false, semCiente: false, mostrado: true }, 'urg'), false);
    // o histórico manda a régua da tela e o filtro, e lê a página seguinte
    assert.match(hist, /api\.kdsAvisosHistorico\(undefined, \{ kds: kdsId, tipos, situacao: filtro \}\)/);
    assert.match(hist, /antes: proximo/);
    assert.match(hist, /contagemDoHistorico\(lista, resposta\)/);
  });

  // KDS-R1-41 (auditoria do KDS, rodada 1 de 03/12/2026): na mesma estação e canal, sempre uma leitura mais nova em voo (um aviso
  // atrás do outro, sem falha de rede) — as primeiras 65 respostas válidas eram descartadas e a fila antiga ficava; só a 66ª
  // pintou o cartão novo.
  caso('KDS-R1-41: leituras sobrepostas — a resposta mais nova que a APLICADA entra; troca de escopo ou credencial é barreira', () => {
    const chave = 'fila|CHAPA|-|todos#sessao';
    // o jeito antigo (só a última PEDIDA vale), no mesmo fluxo: 65 descartadas, só a 66ª entra — o defeito
    let ultimaPedida = 0;
    let aplicadasAntes = 0;
    ultimaPedida++;
    for (let i = 2; i <= 66; i++) {
      ultimaPedida++; // a leitura i sai antes de a i−1 voltar
      if (i - 1 === ultimaPedida) aplicadasAntes++;
    }
    if (66 === ultimaPedida) aplicadasAntes++; // a 66ª volta sem nenhuma em voo
    assert.equal(aplicadasAntes, 1, 'o defeito reproduzido');
    // agora: cada resposta válida entra assim que chega, mesmo com a seguinte em voo
    const c = t.novoControleDaFila();
    let aplicadas = 0;
    let anterior = t.pedirLeituraDaFila(c, chave);
    for (let i = 2; i <= 66; i++) {
      const nova = t.pedirLeituraDaFila(c, chave);
      if (t.respostaDaFilaVale(c, anterior)) aplicadas++;
      anterior = nova;
    }
    if (t.respostaDaFilaVale(c, anterior)) aplicadas++;
    assert.equal(aplicadas, 66);
    // a resposta velha que chega DEPOIS de uma mais nova aplicada continua descartada (o controle do auditor)
    const c2 = t.novoControleDaFila();
    const s1 = t.pedirLeituraDaFila(c2, chave);
    const s2 = t.pedirLeituraDaFila(c2, chave);
    assert.equal(t.respostaDaFilaVale(c2, s2), true);
    assert.equal(t.respostaDaFilaVale(c2, s1), false);
    assert.equal(t.falhaDaFilaVale(c2, s1), false, 'a falha da velha não acende a faixa sobre a lista nova');
    // a falha da leitura mais nova que a lista na tela avisa; a resposta que chega depois dela, se mais nova, entra
    const s3 = t.pedirLeituraDaFila(c2, chave);
    const s4 = t.pedirLeituraDaFila(c2, chave);
    assert.equal(t.falhaDaFilaVale(c2, s3), true);
    assert.equal(t.respostaDaFilaVale(c2, s4), true);
    assert.equal(t.falhaDaFilaVale(c2, s3), false, 'a falha atrasada da s3 (depois da s4 aplicada) não vale');
    // trocar de estação: a resposta E a falha das leituras de antes não mexem na tela; a da nova estação, sim
    const c3 = t.novoControleDaFila();
    const daChapa = t.pedirLeituraDaFila(c3, 'fila|CHAPA|-|todos#sessao');
    const daFrita = t.pedirLeituraDaFila(c3, 'fila|FRITA|-|todos#sessao');
    assert.equal(t.respostaDaFilaVale(c3, daChapa), false);
    assert.equal(t.falhaDaFilaVale(c3, daChapa), false, 'o erro tardio da Chapa não vira erro da Fritadeira');
    assert.equal(t.respostaDaFilaVale(c3, daFrita), true);
    // ida e volta (Chapa → Fritadeira → Chapa): a leitura da 1ª Chapa, de antes da barreira, continua fora
    const c4 = t.novoControleDaFila();
    const a1 = t.pedirLeituraDaFila(c4, 'fila|CHAPA|-|todos#sessao');
    t.pedirLeituraDaFila(c4, 'fila|FRITA|-|todos#sessao');
    const a3 = t.pedirLeituraDaFila(c4, 'fila|CHAPA|-|todos#sessao');
    assert.equal(t.respostaDaFilaVale(c4, a1), false);
    assert.equal(t.respostaDaFilaVale(c4, a3), true);
    // o mesmo escopo com OUTRA credencial (pessoa logada × token do aparelho, outro token) também é barreira
    const c5 = t.novoControleDaFila();
    const comSessao = t.pedirLeituraDaFila(c5, 'aparelho|todos#aparelho:tk1');
    const outroToken = t.pedirLeituraDaFila(c5, 'aparelho|todos#aparelho:tk2');
    assert.equal(t.respostaDaFilaVale(c5, comSessao), false);
    assert.equal(t.respostaDaFilaVale(c5, outroToken), true);
    // a barreira à mão (bloqueio, credencial nova): só a leitura posterior pinta
    const c6 = t.novoControleDaFila();
    const antesDoBloqueio = t.pedirLeituraDaFila(c6, chave);
    t.invalidarLeiturasDaFila(c6);
    assert.equal(t.respostaDaFilaVale(c6, antesDoBloqueio), false);
    assert.equal(t.falhaDaFilaVale(c6, antesDoBloqueio), false);
    assert.equal(t.respostaDaFilaVale(c6, t.pedirLeituraDaFila(c6, chave)), true);
    // a página usa a regra (e o contador antigo, que só aceitava a última pedida, saiu)
    assert.match(tela, /const seq = pedirLeituraDaFila\(filaCtl\.current, `\$\{escopo\}#\$\{aparelho \? `aparelho:\$\{aparelho\}` : 'sessao'\}`\);/);
    assert.match(tela, /if \(!respostaDaFilaVale\(filaCtl\.current, seq\)\) return null;/);
    assert.match(tela, /if \(falhaDaFilaVale\(filaCtl\.current, seq\)\) setFalhaFila\(/);
    assert.doesNotMatch(tela, /filaSeq/);
  });

  console.log(`\ncheck:kds-tela — ${n} casos, tudo certo`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
