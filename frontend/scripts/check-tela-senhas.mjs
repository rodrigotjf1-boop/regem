// Confere a tela de senhas (Cozinha em estações, entrega 4; mig 337):
//  · as faixas dos ajustes da tela (`src/lib/tela-senhas.ts`) são as MESMAS do servidor
//    (`backend/src/modules/tela-senhas/tela-senhas.regras.ts`) — tempos em Pronto, tamanhos e padrões;
//  · as regras puras da TV: a senha que "chama", o relógio pelo servidor, os tamanhos e as iniciais;
//  · as cores da TV se leem (WCAG ≥ 4,5:1) em cada fundo onde aparecem (V62).
// Uso: npm run check:tela-senhas
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'check-tela-senhas-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}
const tela = await carregar(join(aqui, '..', 'src', 'lib', 'tela-senhas.ts'), 'tela.mjs');
const servidor = await carregar(join(aqui, '..', '..', 'backend', 'src', 'modules', 'tela-senhas', 'tela-senhas.regras.ts'), 'servidor.mjs');

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const casoAssincrono = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contraste = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

try {
  caso('as faixas dos ajustes são as mesmas na tela e no servidor', () => {
    for (const k of ['TEMPOS_PRONTO_MIN', 'TEMPO_PRONTO_PADRAO', 'SOM_PADRAO', 'TAMANHO_MIN', 'TAMANHO_MAX', 'TAMANHO_PASSO', 'TAMANHO_PADRAO', 'CAMPOS_TAMANHO'])
      assert.deepEqual(tela[k], servidor[k], `${k} difere entre a tela e o servidor`);
  });

  caso('a senha que chama: só a que entrou em Pronto agora — na primeira leitura, nenhuma', () => {
    const s = (id) => ({ id, senha: 1, prefixo: 'B', prontoEm: '', saiEm: null });
    assert.deepEqual(tela.novasProntas(null, [s('a'), s('b')]), []);
    assert.deepEqual(tela.novasProntas([s('a')], [s('b'), s('a')]), ['b']);
    assert.deepEqual(tela.novasProntas([s('a'), s('b')], [s('a')]), []);
  });

  caso('a senha sai de Pronto na hora do SERVIDOR, mesmo com o relógio da TV errado', () => {
    const agoraServidor = Date.parse('2026-10-21T20:00:00Z');
    const relogioDaTv = agoraServidor - 5 * 60_000; // a TV está 5 min atrasada
    const desvio = tela.desvioDoRelogio(new Date(agoraServidor).toISOString(), relogioDaTv);
    assert.equal(desvio, 5 * 60_000);
    const s = { id: 'a', senha: 1, prefixo: 'B', prontoEm: '', saiEm: new Date(agoraServidor + 60_000).toISOString() };
    assert.equal(tela.aindaNaTela(s, relogioDaTv, desvio), true);
    assert.equal(tela.aindaNaTela(s, relogioDaTv + 61_000, desvio), false);
    assert.equal(tela.aindaNaTela({ ...s, saiEm: null }, relogioDaTv + 10 ** 9, desvio), true); // até o balcão entregar
  });

  caso('tamanhos: o que vem fora da faixa vira 100% (a TV nunca desenha torto)', () => {
    assert.deepEqual(tela.tamanhosValidos({ pronto: 140, preparando: 300, titulos: 85 }), { pronto: 140, preparando: 100, titulos: 100 });
    assert.deepEqual(tela.tamanhosValidos(null), { pronto: 100, preparando: 100, titulos: 100 });
  });

  // Onda 2 da auditoria do KDS (T2): nenhuma senha some — a coluna cheia vira páginas, a primeira com as mais novas.
  caso('coluna cheia: páginas que cobrem TODAS as senhas, a primeira com as mais novas; a página dá a volta', () => {
    const s = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}` }));
    const ids = (p) => p.itens.map((x) => x.id);
    assert.deepEqual(tela.paginaDaColuna(s, null, tela.GIRO_INICIAL), { itens: s, paginas: 1, atual: 0 }, 'sem divisão: todas');
    assert.deepEqual(tela.paginaDaColuna(s.slice(0, 8), 20), { itens: s.slice(0, 8), paginas: 1, atual: 0 }, 'cabe numa página');
    // a coluna ganhou páginas: a 1ª é o alto (as mais novas); a cada 8 s o giro troca (o tempo na tela é contado)
    let g = tela.GIRO_INICIAL;
    const p0 = tela.paginaDaColuna(s, 25, g);
    g = tela.contarTela(g, ids(p0), 0);
    assert.equal(p0.paginas, 3);
    assert.equal(p0.atual, 0);
    assert.deepEqual(p0.itens, s.slice(0, 25), 'a primeira página tem as mais novas (a lista vem da mais nova)');
    const vistas = [...ids(p0)];
    for (let k = 1; k <= 2; k++) {
      g = tela.girarColuna(g, s, 25, k * tela.TROCA_DE_PAGINA_MS);
      const p = tela.paginaDaColuna(s, 25, g);
      assert.equal(p.atual, k, `página ${k + 1} de 3`);
      vistas.push(...ids(p));
    }
    assert.deepEqual(vistas, s.map((x) => x.id), 'as 3 páginas juntas mostram as 60, sem repetir');
    g = tela.girarColuna(g, s, 25, 3 * tela.TROCA_DE_PAGINA_MS);
    assert.equal(tela.paginaDaColuna(s, 25, g).atual, 0, 'depois da última volta para a primeira');
    assert.deepEqual(ids(tela.paginaDaColuna(s, 25, g)), s.slice(0, 25).map((x) => x.id));
    assert.equal(tela.paginaDaColuna(s, 0).paginas, 1, 'por página inválido não divide');
    assert.equal(tela.LETRA_MINIMA, 0.6);
    assert.equal(tela.TROCA_DE_PAGINA_MS, 8000);
  });

  caso('iniciais da loja sem logo', () => {
    assert.equal(tela.iniciais('Burger da Esquina'), 'BE');
    assert.equal(tela.iniciais('Regem'), 'RE');
    assert.equal(tela.iniciais('  '), 'R');
  });

  caso('as cores da TV se leem em cada fundo onde aparecem (≥ 4,5:1)', () => {
    const T = tela.TEMA_TV;
    const pares = [
      ['tinta', T.tinta, 'fundo', T.fundo],
      ['fraco', T.fraco, 'fundo', T.fundo],
      ['fraco', T.fraco, 'chip (senha em Preparando)', T.chip],
      ['sobreOk', T.sobreOk, 'ok (senha que chama)', T.ok],
      ['ok (título Pronto)', T.ok, 'okSuave (alto da coluna)', T.okSuave],
      ['ok', T.ok, 'fundo', T.fundo],
      ['sobreOk', T.sobreOk, 'marca (iniciais)', T.marca],
      ['erro', T.erro, 'fundo', T.fundo],
      ['sobreAcao', T.sobreAcao, 'acao (botão)', T.acao],
      ['tinta', T.tinta, 'chip (botão "Parear com um código novo")', T.chip],
    ];
    for (const [a, ca, b, cb] of pares) {
      const r = contraste(ca, cb);
      assert.ok(r >= 4.5, `${a} sobre ${b}: ${r.toFixed(2)} abaixo de 4,5`);
    }
  });

  // ── Auditoria do KDS, rodada 2 (29/11/2026) ──

  caso('KDS-R2-11: com 8 s de atraso na ida, a senha que ainda tem 2 s NÃO sai antes da hora', () => {
    // Relógios certos (desvio real = 0). A TV pede às 0 s; o servidor lê o pedido aos 8 s; a resposta chega aos 8 s.
    const t0 = Date.parse('2026-11-29T20:00:00Z');
    const agoraDoServidor = new Date(t0 + 8000).toISOString();
    const senha = { id: 'a', senha: 17, prefixo: 'B', prontoEm: '', saiEm: new Date(t0 + 10_000).toISOString() };
    // O jeito antigo (o instante do PEDIDO como "recebido") achava o servidor 8 s adiantado e tirava a senha aos 8 s.
    assert.equal(tela.aindaNaTela(senha, t0 + 8000, tela.desvioDoRelogio(agoraDoServidor, t0)), false, 'o defeito: sumia com 2 s restantes');
    const amostra = tela.amostraDoRelogio(agoraDoServidor, t0, t0 + 8000);
    assert.deepEqual(amostra, { min: 0, max: 8000, em: t0 + 8000 });
    const desvio = tela.desvioPelasAmostras([amostra], t0 + 8000);
    assert.equal(desvio, 0, 'o menor desvio possível: nunca antecipa');
    assert.equal(tela.aindaNaTela(senha, t0 + 8000, desvio), true, 'ainda faltam 2 s: fica');
    assert.equal(tela.aindaNaTela(senha, t0 + 10_001, desvio), false, 'passou a hora: sai');
  });

  caso('KDS-R2-11: as leituras recentes estreitam o desvio; relógio acertado no meio = vale a mais nova; sem leitura = 0', () => {
    const t = 1_000_000;
    // TV 5 s atrasada: o servidor sempre 5 s à frente. Uma leitura lenta (faixa 4–9 s) e uma rápida (faixa 5–5,2 s).
    const lenta = { min: 4000, max: 9000, em: t };
    const rapida = { min: 5000, max: 5200, em: t + 30_000 };
    assert.equal(tela.desvioPelasAmostras([lenta, rapida], t + 30_000), 5000);
    // A faixa de uma leitura que não encaixa (a TV acertou o relógio): vale a mais nova.
    const depoisDoAcerto = { min: -100, max: 50, em: t + 60_000 };
    assert.equal(tela.desvioPelasAmostras([lenta, rapida, depoisDoAcerto], t + 60_000), -100);
    // Leituras com mais de 10 min não estreitam.
    assert.equal(tela.desvioPelasAmostras([{ min: 9000, max: 9000, em: t }, { min: 100, max: 300, em: t + 11 * 60_000 }], t + 11 * 60_000), 100);
    assert.equal(tela.desvioPelasAmostras([], t), 0);
    assert.equal(tela.amostraDoRelogio('não é data', t, t), null);
  });

  caso('KDS-R2-08: leitura válida mais velha + a mais nova falhando = a válida entra (a senha não se perde)', () => {
    const c = tela.novoControleDeLeituras();
    const l1 = tela.pedirLeitura(c);
    const l2 = tela.pedirLeitura(c); // 850 ms depois
    // rodada 4: a válida que chegou entra JÁ (antes ficava guardada esperando a mais nova)
    assert.equal(tela.leituraVoltou(c, l1, 'B-17'), 'B-17', 'chegou e é mais nova que a da tela: entra');
    assert.equal(tela.leituraFalhou(c, l2), null, 'a mais nova falhou: a tela já mostra a B-17');
    assert.equal(c.aplicada, l1);
    // Na ordem inversa: a mais nova falha primeiro, a mais velha chega depois — entra.
    const d = tela.novoControleDeLeituras();
    const m1 = tela.pedirLeitura(d);
    const m2 = tela.pedirLeitura(d);
    assert.equal(tela.leituraFalhou(d, m2), null);
    assert.equal(tela.leituraVoltou(d, m1, 'D-5'), 'D-5');
  });

  caso('KDS-R2-08: a resposta ultrapassada por uma VÁLIDA mais nova continua descartada (V64)', () => {
    const c = tela.novoControleDeLeituras();
    const l1 = tela.pedirLeitura(c);
    const l2 = tela.pedirLeitura(c);
    assert.equal(tela.leituraVoltou(c, l2, 'novo'), 'novo');
    assert.equal(tela.leituraVoltou(c, l1, 'velho'), null, 'chegou depois da mais nova: fora');
    assert.equal(tela.leituraFalhou(c, l1), null, 'a falha de uma leitura velha não mexe em nada');
    const l3 = tela.pedirLeitura(c);
    assert.equal(tela.leituraFalhou(c, l3), null, 'sem nada guardado: a tela fica como está');
  });

  // Rodada 4 (KDS-R2-08 parcial): onze leituras com respostas válidas contínuas, cada uma voltando enquanto a seguinte já
  // estava em voo — antes as dez primeiras voltavam null e só a 11ª (a do fim do fluxo) atualizava a TV.
  caso('KDS-R2-08 (rodada 4): leituras contínuas — cada resposta válida que chega entra, com a seguinte em voo', () => {
    const c = tela.novoControleDeLeituras();
    let emVoo = tela.pedirLeitura(c);
    const aplicadas = [];
    for (let i = 1; i <= 11; i++) {
      const seguinte = i < 11 ? tela.pedirLeitura(c) : null; // a próxima sai antes de esta voltar
      const r = tela.leituraVoltou(c, emVoo, `quadro ${i}`);
      if (r) aplicadas.push(r);
      if (seguinte) emVoo = seguinte;
    }
    assert.equal(aplicadas.length, 11, 'as onze entram, uma a uma');
    assert.equal(aplicadas[0], 'quadro 1');
    // e a mais velha que chega atrasada, depois de uma mais nova aplicada, continua fora
    const d = tela.novoControleDeLeituras();
    const a = tela.pedirLeitura(d);
    const b = tela.pedirLeitura(d);
    assert.equal(tela.leituraVoltou(d, b, 'novo'), 'novo');
    assert.equal(tela.leituraVoltou(d, a, 'velho'), null);
  });

  // KDS-R1-13 (rodada 4): o servidor pagina o quadro; a TV junta as páginas numa leitura, sem repetir senha.
  caso('KDS-R1-13 (rodada 4): a TV lê as páginas do quadro e junta — a B-1 da página 1 aparece', () => {
    const p = (id, senha) => ({ id, senha, prefixo: 'B', prontoEm: '', saiEm: null });
    const base = { agora: '2026-11-30T22:00:00Z', tela: { id: 't', nome: 'TV' }, loja: { nome: 'L', logoRef: null, logoEmoji: null }, ajustes: {} };
    const p0 = { ...base, preparando: [{ id: 'x', senha: 900, prefixo: 'B' }], pronto: Array.from({ length: 500 }, (_, i) => p(`r${501 - i}`, 501 - i)), paginas: 2, pagina: 0 };
    const p1 = { ...base, agora: '2026-11-30T22:00:01Z', preparando: [], pronto: [p('r2', 2), p('r1', 1)], paginas: 2, pagina: 1 };
    assert.equal(tela.paginasDoQuadro(p0), 2);
    assert.equal(tela.paginasDoQuadro({}), 1, 'servidor antigo (sem páginas): só a 0');
    // sem teto de páginas (KDS-R1-42): a TV lê todas as que o servidor anunciou
    assert.equal(tela.paginasDoQuadro({ paginas: 21 }), 21);
    assert.equal(tela.paginasDoQuadro({ paginas: 1.5 }), 1, 'número quebrado: só a 0');
    const j = tela.juntarPaginasDoQuadro([p0, p1]);
    assert.equal(j.pronto.length, 501, 'a r2 repetida (mudou de página no meio) conta uma vez');
    assert.equal(j.pronto[500].senha, 1, 'a B-1 (a mais antiga) no fim de Pronto');
    assert.equal(j.agora, p0.agora, 'a hora e o resto vêm da página 0');
    assert.equal(servidor.paginaDoQuadro([], new Date(), 0).paginas, 1);
  });

  // Rodada 1 do prompt único (03/12/2026), KDS-R1-42: 10.001 senhas em Preparando — o servidor anunciava 21 páginas e a TV
  // montava só as 10.000 primeiras (o teto de 20 páginas aqui; no servidor a 21ª voltava como a 0). O servidor falso é a função
  // REAL do servidor, com a página pedida pela regra real da rota (`paginaPedida`).
  await casoAssincrono('KDS-R1-42: 10.001 em Preparando — a TV lê as 21 páginas (a mesma revisão) e mostra a 10.001ª', async () => {
    const T0 = new Date('2026-12-03T20:00:00Z');
    const prep = Array.from({ length: 10_001 }, (_, i) => ({
      comandaId: `p-${i + 1}`, senha: i + 1, senhaPrefixo: 'B', status: 'preparo', criadoEm: new Date(T0.getTime() - (700 - i * 0.01) * 60_000), prontoEm: null,
    }));
    const base = { agora: T0.toISOString(), tela: { id: 't', nome: 'TV' }, loja: { nome: 'L', logoRef: null, logoEmoji: null }, ajustes: { tamanhos: {}, prontoMin: 10, som: true } };
    const lidas = [];
    const servidorFalso = async (p) => {
      const pagina = servidor.paginaPedida(String(p));
      lidas.push(pagina);
      return { ...base, ...servidor.paginaDoQuadro(prep, T0, 10, pagina) };
    };
    const lida = await tela.lerRetratoDoQuadro(servidorFalso);
    assert.equal(lidas.length, 21, 'leu as 21 páginas anunciadas');
    assert.deepEqual(lidas, Array.from({ length: 21 }, (_, i) => i), 'cada uma pela página dela (a 21ª não volta como a 0)');
    assert.equal(lida.r.preparando.length, 10_001, 'as 10.001 senhas no quadro');
    assert.equal(lida.r.preparando[10_000].senha, 10_001, 'a 10.001ª (a mais nova de Preparando) no fim');
    assert.equal(servidor.paginaPedida('20'), 20, 'a rota não troca a 21ª página pela 0');
  });

  // KDS-R4-08 (rodada 4): salvou Pronto 10→15 e, antes da resposta, desmarcou o som — a resposta religava o som.
  caso('KDS-R4-08: a edição feita enquanto salva fica como a pessoa deixou (e segue "não salvo")', () => {
    const tam = { pronto: 100, preparando: 100, titulos: 100 };
    const naHora = { tamanhos: tam, prontoMin: 15, som: true };
    const agora = { tamanhos: { ...tam, titulos: 120 }, prontoMin: 15, som: false }; // mexeu no som e num tamanho depois do clique
    const gravado = tela.depoisDeSalvar({ prontoMin: 15, som: true, tamanhos: tam }, naHora);
    const { mostrar, mudouDurante } = tela.gavetaDepoisDaGravacao(naHora, agora, gravado);
    assert.equal(mostrar.som, false, 'o som desmarcado durante a gravação fica desmarcado');
    assert.equal(mostrar.tamanhos.titulos, 120);
    assert.equal(mostrar.prontoMin, 15);
    assert.equal(mudouDurante, true);
    // a base (o gravado) × o que a gaveta mostra: o Salvar segue ligado só pelo que não foi
    assert.deepEqual(tela.soOQueMudou(gravado, mostrar), { tamanhos: { titulos: 120 }, som: false });
    // sem mexer durante a gravação: mostra o gravado (inclusive o que outra aba salvou) e nada fica pendente
    const outra = tela.gavetaDepoisDaGravacao(naHora, naHora, { ...gravado, som: false });
    assert.equal(outra.mostrar.som, false);
    assert.equal(outra.mudouDurante, false);
  });

  caso('KDS-R1-14: falha de rede na 1ª leitura reconecta (a credencial fica); só "revogada" esquece (V70)', () => {
    assert.equal(tela.depoisDaFalhaDaLeitura(0, undefined, false), 'reconectar', 'sem rede e sem lista: tenta de novo, sem pedir código');
    assert.equal(tela.depoisDaFalhaDaLeitura(503, undefined, false), 'reconectar');
    assert.equal(tela.depoisDaFalhaDaLeitura(0, undefined, true), 'manter', 'com lista: ela fica, com o aviso');
    assert.equal(tela.depoisDaFalhaDaLeitura(401, 'TERMINAL_NAO_RECONHECIDO', false), 'reconectar', 'não reconhecida agora: guarda e tenta');
    assert.equal(tela.depoisDaFalhaDaLeitura(401, undefined, false), 'reconectar', 'servidor antigo, sem motivo: não apaga o pareamento');
    assert.equal(tela.depoisDaFalhaDaLeitura(401, 'TERMINAL_REVOGADO', true), 'esquecer');
    assert.equal(tela.depoisDaFalhaDaLeitura(403, undefined, true), 'desligado');
  });

  caso('KDS-R1-34: a hora do cabeçalho no fuso da LOJA, seja qual for o relógio do aparelho', () => {
    const instante = Date.parse('2026-11-29T02:30:00Z');
    assert.equal(tela.horaNaLoja(instante, 'America/Sao_Paulo'), '23:30');
    assert.equal(tela.horaNaLoja(instante, 'America/Manaus'), '22:30');
    assert.equal(tela.horaNaLoja(instante, undefined), '23:30', 'servidor antigo, sem fuso: o da operação');
    assert.equal(tela.horaNaLoja(instante, 'Fuso/Inexistente'), '23:30');
    assert.equal(tela.horaNaLoja(Date.parse('2026-11-29T03:05:00Z'), 'America/Sao_Paulo'), '00:05', 'meia-noite em 00, não 24');
  });

  caso('KDS-R1-32: a gaveta manda só o que mudou — a outra aba não tem o campo dela desfeito', () => {
    const lido = { tamanhos: { pronto: 100, preparando: 100, titulos: 100 }, prontoMin: 5, som: true };
    assert.deepEqual(tela.soOQueMudou(lido, { ...lido, som: false }), { som: false }, 'mudou só o aviso: o tempo não vai');
    assert.deepEqual(tela.soOQueMudou(lido, { ...lido, prontoMin: 15 }), { prontoMin: 15 });
    // os tamanhos, um a um (de passagem do KDS-R1-32): mudou só "Pronto" → só ele vai; o servidor junta aos de agora
    assert.deepEqual(tela.soOQueMudou(lido, { ...lido, tamanhos: { ...lido.tamanhos, pronto: 130 } }), { tamanhos: { pronto: 130 } });
    assert.deepEqual(tela.soOQueMudou(lido, { ...lido, tamanhos: { ...lido.tamanhos, preparando: 80 } }), { tamanhos: { preparando: 80 } });
    assert.deepEqual(tela.soOQueMudou(lido, lido), {});
  });

  caso('KDS-R1-32: depois de salvar, a gaveta fica com o que o servidor devolveu — o 2º salvar não devolve o tempo da outra aba', () => {
    // lido 10; a outra aba salvou 15; esta muda só o aviso e salva — o servidor devolve o tempo de agora (15)
    const lido = { tamanhos: { pronto: 100, preparando: 100, titulos: 100 }, prontoMin: 10, som: true };
    const enviado = { ...lido, som: false };
    assert.deepEqual(tela.soOQueMudou(lido, enviado), { som: false });
    const agora = tela.depoisDeSalvar({ tamanhos: { pronto: 130, preparando: 100, titulos: 100 }, prontoMin: 15, som: false }, enviado);
    assert.deepEqual(agora, { tamanhos: { pronto: 130, preparando: 100, titulos: 100 }, prontoMin: 15, som: false });
    // a gaveta mostra 15 e não tem mudança pendente; o 2º salvar (liga o aviso de novo) manda só o aviso — sem prontoMin
    assert.deepEqual(tela.soOQueMudou(agora, agora), {});
    assert.deepEqual(tela.soOQueMudou(agora, { ...agora, som: true }), { som: true });
    // resposta sem um campo (servidor antigo): fica o enviado
    assert.deepEqual(tela.depoisDeSalvar({}, enviado), enviado);
    assert.deepEqual(tela.depoisDeSalvar(null, enviado), enviado);
    // a gaveta usa a regra (e não só a base da comparação)
    const gaveta = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'components', 'senhas', 'tela-senhas-gaveta.tsx'), 'utf8');
    assert.match(gaveta, /depoisDeSalvar\(/);
    // rodada 4 (KDS-R4-08): o que a gaveta mostra passa pela edição feita durante a gravação
    assert.match(gaveta, /gavetaDepoisDaGravacao\(naHora, valoresRef\.current,/);
    assert.match(gaveta, /setProntoMin\(mostrar\.prontoMin\)/);
    assert.match(gaveta, /setSom\(mostrar\.som\)/);
  });

  // Rodada 3 (KDS-R1-13): com uma senha nova a cada 4 s a coluna voltava à página 1 (e a nova medição zerava a página e o
  // relógio) — a 74ª senha não aparecia em 25 amostras. Agora quem chama fica FIXA no alto e a página continua andando.
  caso('KDS-R1-13: senha nova a cada 4 s — quem chama fica em todas as páginas e a coluna continua girando até a 74ª', () => {
    let lista = Array.from({ length: 74 }, (_, i) => ({ id: `p${i}` })); // p0 = a mais nova, p73 = a 74ª
    const vistas = new Set();
    const vistasAntes = new Set();
    let g = tela.GIRO_INICIAL;
    for (let k = 0; k < 25; k++) {
      const t = k * 4000;
      const nova = { id: `n${k}` };
      lista = [nova, ...lista];
      const chamam = new Set([nova.id, ...(k ? [`n${k - 1}`] : [])]); // a nova (e a anterior, ainda em destaque)
      if (k && t % tela.TROCA_DE_PAGINA_MS === 0) g = tela.girarColuna(g, lista, 25, t, chamam);
      const p = tela.paginaDaColuna(lista, 25, g, chamam);
      g = tela.contarTela(g, p.itens.map((s) => s.id), t);
      assert.ok(p.itens.some((s) => s.id === nova.id), 'a que chama está na página que a TV mostra');
      assert.ok(p.itens.length <= 25);
      p.itens.forEach((s) => vistas.add(s.id));
      // o jeito antigo: cada senha nova voltava à página 1, sem fixar
      tela.paginaDaColuna(lista, 25, tela.GIRO_INICIAL).itens.forEach((s) => vistasAntes.add(s.id));
    }
    assert.ok(vistas.has('p73'), 'a 74ª senha aparece');
    assert.ok(!vistasAntes.has('p73'), 'no jeito antigo ela nunca aparecia (o defeito reproduzido)');
    // as fixas não repetem nas páginas do resto, e as páginas juntas cobrem todas
    const s = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}` }));
    const fixas = new Set(['s0']);
    let gf = tela.GIRO_INICIAL;
    const todas = [];
    for (let k = 0; k < 3; k++) {
      if (k) gf = tela.girarColuna(gf, s, 25, k * tela.TROCA_DE_PAGINA_MS, fixas);
      const p = tela.paginaDaColuna(s, 25, gf, fixas);
      gf = tela.contarTela(gf, p.itens.map((x) => x.id), k * tela.TROCA_DE_PAGINA_MS);
      todas.push(...p.itens.map((x) => x.id));
    }
    assert.deepEqual(new Set(todas), new Set(s.map((x) => x.id)));
    assert.equal(todas.filter((x) => x === 's0').length, 3, 'a que chama aparece em cada página');
    // a coluna: "tem páginas" pela última medida; nada de voltar à página 1 a cada senha nova
    const quadro = readFileSync(join(aqui, '..', 'src', 'components', 'senhas', 'quadro-senhas.tsx'), 'utf8');
    assert.match(quadro, /paginaDaColuna\(senhas, medindo \? null : m\.porPagina, giro, novas\)/);
    assert.match(quadro, /const temPaginas = !!m\.porPagina && senhas\.length > m\.porPagina/);
    assert.doesNotMatch(quadro, /chaveDasNovas/);
  });

  // Rodada 1 do prompt único (03/12/2026), KDS-R1-45: 12 senhas prontas, "Pronto" por 2 min, 4 lugares por página, uma senha nova
  // a cada 4,03 s durante 2 min; a página troca a cada 8 s e a nova chama (fixa no alto) por 10 s. As páginas eram fatias da lista
  // pelo NÚMERO da página — cada senha nova empurrava as outras uma posição e algumas nunca caíam na página da vez: a TV mostrou
  // 34 de 42 e a B1 ficou 109 s válida sem aparecer. Agora o giro segue QUEM já apareceu nesta volta.
  const paginaPeloNumero = (senhas, porPagina, pagina, fixas) => {
    // o jeito antigo (até 03/12/2026), copiado para reproduzir o defeito
    if (!porPagina || porPagina < 1 || senhas.length <= porPagina) return { itens: [...senhas] };
    const presas = fixas?.size && porPagina > 1 ? senhas.filter((s) => fixas.has(s.id)).slice(0, porPagina - 1) : [];
    const ids = new Set(presas.map((s) => s.id));
    const resto = presas.length ? senhas.filter((s) => !ids.has(s.id)) : [...senhas];
    const cabem = porPagina - presas.length;
    const paginas = Math.max(1, Math.ceil(resto.length / cabem));
    const atual = ((pagina % paginas) + paginas) % paginas;
    return { itens: [...presas, ...resto.slice(atual * cabem, atual * cabem + cabem)] };
  };
  /**
   * A TV ao longo do tempo, de 10 em 10 ms: a coluna Pronto (a mais nova primeiro) só com as válidas, as que chamam (10 s depois
   * de ficar pronta; as 12 do começo não chamam — a TV acabou de ligar), a troca a cada 8 s e o tempo na tela de cada senha.
   */
  const tvAoLongoDoTempo = ({ vagas, intervalo = 4030, chegadas = true, jeito = 'giro', senhas: dadas, janela = 2 * 60_000, passo = 10, ate = 4 * 60_000 }) => {
    const JANELA = janela;
    const senhas = dadas ?? [];
    if (!dadas) {
      // as 12 do começo: a B1 ficou pronta 11 s antes (vale até 109 s), a B12 no instante 0
      for (let i = 0; i < 12; i++) senhas.push({ id: `B${i + 1}`, pronto: -11_000 + i * 1000, chamaAte: -1 });
      if (chegadas) for (let k = 0; k * intervalo < 120_000; k++) senhas.push({ id: `N${k + 1}`, pronto: k * intervalo, chamaAte: k * intervalo + 10_000 });
    }
    // como a TV recebe: a hora em que cada senha sai de Pronto
    for (const s of senhas) s.saiEm = new Date(Date.UTC(2026, 11, 3, 20) + s.pronto + JANELA).toISOString();
    const naTela = new Map();
    let g = tela.GIRO_INICIAL;
    let antes = '';
    for (let t = 0; t <= ate; t += passo) {
      const vivas = senhas.filter((s) => s.pronto <= t && t < s.pronto + JANELA).sort((a, b) => b.pronto - a.pronto);
      const chamam = new Set(vivas.filter((s) => t < s.chamaAte).map((s) => s.id));
      let itens;
      if (jeito === 'antigo') itens = paginaPeloNumero(vivas, vagas, Math.floor(t / tela.TROCA_DE_PAGINA_MS), chamam).itens;
      else {
        if (t > 0 && t % tela.TROCA_DE_PAGINA_MS === 0) g = tela.girarColuna(g, vivas, vagas, t, chamam);
        itens = tela.paginaDaColuna(vivas, vagas, g, chamam).itens;
        const chave = itens.map((s) => s.id).join(',');
        if (chave !== antes) {
          g = tela.contarTela(g, itens.map((s) => s.id), t);
          antes = chave;
        }
      }
      assert.ok(itens.length <= vagas, 'nunca mais senhas que os lugares da página');
      for (const s of itens) naTela.set(s.id, (naTela.get(s.id) ?? 0) + passo);
    }
    return { total: senhas.length, naTela, nunca: senhas.filter((s) => !naTela.has(s.id)).map((s) => s.id) };
  };
  caso('KDS-R1-45: uma senha nova a cada 4,03 s com 4 lugares — as 42 aparecem, cada uma ao menos meia vez (4 s) enquanto vale', () => {
    // o defeito reproduzido (o giro pelo número da página)
    const antigo = tvAoLongoDoTempo({ vagas: 4, jeito: 'antigo' });
    assert.equal(antigo.total, 42);
    assert.ok(antigo.nunca.includes('B1') && antigo.nunca.length >= 6, `o jeito antigo escondia ${antigo.nunca.length} (${antigo.nunca.join(', ')})`);
    // agora: todas, cada uma pelo menos VISTA_MS na tela enquanto ainda vale
    const agora = tvAoLongoDoTempo({ vagas: 4 });
    assert.deepEqual(agora.nunca, [], 'nenhuma senha deixou de aparecer');
    const pouco = [...agora.naTela].filter(([, ms]) => ms < tela.VISTA_MS);
    assert.deepEqual(pouco, [], 'cada uma ficou ao menos 4 s na tela');
    assert.ok((agora.naTela.get('B1') ?? 0) >= tela.VISTA_MS, 'a B1 aparece antes de vencer (109 s)');
    // os controles do auditor: sem chegadas, as 12; com 5 lugares, as 42 (nos dois jeitos)
    assert.deepEqual(tvAoLongoDoTempo({ vagas: 4, chegadas: false }).nunca, []);
    assert.deepEqual(tvAoLongoDoTempo({ vagas: 5 }).nunca, []);
    // mais apertado: uma nova a cada 3 s (52 senhas) e só 3 lugares
    assert.deepEqual(tvAoLongoDoTempo({ vagas: 4, intervalo: 3000 }).nunca, []);
    assert.deepEqual(tvAoLongoDoTempo({ vagas: 3 }).nunca, []);
  });

  caso('KDS-R1-45: carga aleatória (60 cozinhas: 2 a 6 lugares, 1 a 5 min em Pronto, uma senha a cada 1 a 10 s) — quase nenhuma vence sem aparecer', () => {
    let total = 0;
    let antigo = 0;
    let agora = 0;
    for (let rodada = 0; rodada < 60; rodada++) {
      let semente = rodada + 1;
      const rnd = () => ((semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648);
      const vagas = 2 + Math.floor(rnd() * 5);
      const janela = (1 + Math.floor(rnd() * 5)) * 60_000;
      const base = [];
      const ini = Math.floor(rnd() * 30);
      for (let i = 0; i < ini; i++) base.push({ id: `I${i}`, pronto: -Math.floor(rnd() * janela * 0.8), chamaAte: -1 });
      for (let t = 0; t < 180_000; ) {
        t += 1000 + Math.floor(rnd() * 9000);
        base.push({ id: `R${t}`, pronto: t, chamaAte: t + 10_000 });
      }
      total += base.length;
      const copia = () => base.map((s) => ({ ...s }));
      antigo += tvAoLongoDoTempo({ vagas, janela, senhas: copia(), jeito: 'antigo', passo: 100, ate: 400_000 }).nunca.length;
      agora += tvAoLongoDoTempo({ vagas, janela, senhas: copia(), passo: 100, ate: 400_000 }).nunca.length;
    }
    assert.ok(agora <= Math.ceil(total * 0.002), `pela identidade, com o prazo primeiro: ${agora} de ${total} nunca apareceram`);
    assert.ok(antigo > 20 * Math.max(1, agora), `pelo número da página: ${antigo} de ${total} nunca apareceram (o defeito)`);
  });

  caso('KDS-R1-45: o giro pela identidade — a nova que chama não empurra as antigas; a escondida no meio da vez volta; a 1ª da vez fica inteira', () => {
    const s = (n) => Array.from({ length: n }, (_, i) => ({ id: `s${i}` }));
    const ids = (p) => p.itens.map((x) => x.id);
    let lista = s(10);
    let g = tela.contarTela(tela.GIRO_INICIAL, ids(tela.paginaDaColuna(lista, 4)), 0);
    assert.deepEqual(ids(tela.paginaDaColuna(lista, 4, g)), ['s0', 's1', 's2', 's3']);
    g = tela.girarColuna(g, lista, 4, 8000);
    assert.deepEqual(ids(tela.paginaDaColuna(lista, 4, g)), ['s4', 's5', 's6', 's7'], 'a vez 2: as próximas que ainda não apareceram');
    // uma nova entra no alto e CHAMA: fica fixa; a vez segue com as mesmas (a última cede o lugar), sem andar a fila
    lista = [{ id: 'n1' }, ...lista];
    const chamam = new Set(['n1']);
    g = tela.contarTela(g, ids(tela.paginaDaColuna(lista, 4, g, chamam)), 9000);
    assert.deepEqual(ids(tela.paginaDaColuna(lista, 4, g, chamam)), ['n1', 's4', 's5', 's6']);
    // a vez 3: a s7 (escondida aos 9 s, 1 s na tela) volta primeiro; a n1, que chamou 7 s, já conta como vista
    g = tela.girarColuna(g, lista, 4, 16000, chamam);
    assert.deepEqual(ids(tela.paginaDaColuna(lista, 4, g, chamam)), ['n1', 's7', 's8', 's9']);
    g = tela.contarTela(g, ids(tela.paginaDaColuna(lista, 4, g, chamam)), 16000);
    // parou de chamar: a n1 não entra de novo nesta volta; a volta acaba (todas vistas) e a próxima começa pelo alto
    g = tela.girarColuna(g, lista, 4, 24000);
    assert.deepEqual(ids(tela.paginaDaColuna(lista, 4, g)), ['n1', 's0', 's1', 's2'], 'volta nova: o alto da coluna');
    assert.equal(tela.paginaDaColuna(lista, 4, g).atual, 0);
    // a que sai da coluna abre lugar para a próxima da fila, sem mexer nas outras
    const semS1 = lista.filter((x) => x.id !== 's1');
    assert.deepEqual(ids(tela.paginaDaColuna(semS1, 4, g)), ['n1', 's0', 's2', 's3']);
    // com 3 fixas em 4 lugares, sobra 1 — e a 1ª da fila ocupa a vez inteira
    const tres = new Set(['n1', 's0', 's1']);
    assert.deepEqual(ids(tela.paginaDaColuna(lista, 4, g, tres)).length, 4);
    // o componente usa o giro (nada de número de página)
    const quadro = readFileSync(join(aqui, '..', 'src', 'components', 'senhas', 'quadro-senhas.tsx'), 'utf8');
    assert.match(quadro, /girarColuna\(g, c\.senhas, c\.porPagina, relogioDaTv\(\), c\.novas\)/);
    assert.match(quadro, /contarTela\(g, naTela \? naTela\.split\(','\) : \[\], relogioDaTv\(\)\)/);
    assert.doesNotMatch(quadro, /setPagina\(/);
  });

  // Rodada 3 (KDS-R3-07): a novidade era calculada sobre a lista recebida ANTES da validade — a senha que venceu no
  // trânsito não aparecia no quadro, mas a TV tocava por ela.
  caso('KDS-R3-07: a senha que venceu no trânsito não chama; a válida da mesma resposta chama', () => {
    const S = Date.parse('2026-11-30T20:00:00Z');
    const recebidas = [
      { id: 'B-901', senha: 901, saiEm: new Date(S + 1300).toISOString() }, // 1,3 s no instante do servidor
      { id: 'B-902', senha: 902, saiEm: new Date(S + 60_000).toISOString() },
    ];
    // a resposta chega 4,8 s depois; o relógio da TV está certo (desvio 0)
    assert.deepEqual(tela.chamamAgora([], recebidas, S + 4800, 0), ['B-902']);
    assert.deepEqual(tela.novasProntas([], recebidas), ['B-901', 'B-902'], 'o jeito antigo chamava as duas');
    // a mesma régua da pintura: o que não chama é o que a TV não mostra
    assert.equal(tela.aindaNaTela(recebidas[0], S + 4800, 0), false);
    // com o relógio da TV 5 s atrasado (desvio +5 s), a conta é a mesma
    assert.deepEqual(tela.chamamAgora([], recebidas, S - 200, 5000), ['B-902']);
    // na primeira leitura nenhuma chama (como antes)
    assert.deepEqual(tela.chamamAgora(null, recebidas, S, 0), []);
    const pagina = readFileSync(join(aqui, '..', 'src', 'app', 'senhas', 'page.tsx'), 'utf8');
    // o "agora" pelo relógio monotônico da página (rodada 6, KDS-R6-07)
    assert.match(pagina, /chamamAgora\(prontoAntes\.current, q\.pronto, relogioDaTv\(\), desvio\.current\)/);
    assert.doesNotMatch(pagina, /novasProntas\(/);
  });

  // Rodada 5 (KDS-R5-01): 501 senhas prontas com "Até o balcão entregar"; o balcão entrega a B-501 depois de a TV ler a
  // página 0 e antes da 1. A 2ª página vinha do quadro RECALCULADO: a TV mostrava 500, guardava a B-501 (entregue) e perdia
  // a B-1 (ainda pronta) — que "chamava" de novo na leitura seguinte. O servidor falso é a função REAL do servidor.
  await casoAssincrono('KDS-R5-01: entrega entre as páginas — a TV refaz a leitura; a B-1 fica e só a passagem REAL a Pronto chama', async () => {
    const T0 = new Date('2026-12-01T20:00:00Z');
    const em = (min) => new Date(T0.getTime() + min * 60_000);
    const pronta = (i) => ({ comandaId: `b-${i}`, senha: i, senhaPrefixo: 'B', status: 'pronto', criadoEm: em(-700), prontoEm: em(-600 + i) });
    const original = Array.from({ length: 501 }, (_, i) => pronta(i + 1)); // a B-1 ficou pronta primeiro
    let cartoes = original;
    const base = { agora: T0.toISOString(), tela: { id: 't', nome: 'TV' }, loja: { nome: 'L', logoRef: null, logoEmoji: null }, ajustes: { tamanhos: {}, prontoMin: 0, som: true } };
    let lidas = [];
    let depoisDaPagina0 = null; // o que o balcão faz depois de a TV ler a página 0 (uma vez)
    const servidorFalso = async (p) => {
      lidas.push(p);
      const r = { ...base, ...servidor.paginaDoQuadro(cartoes, T0, 0, p) };
      if (p === 0 && depoisDaPagina0) {
        const f = depoisDaPagina0;
        depoisDaPagina0 = null;
        f();
      }
      return r;
    };
    const entregar = (id) => (cartoes = cartoes.map((c) => (c.comandaId === id ? { ...c, status: 'entregue' } : c)));
    const ids = (q) => new Set(q.pronto.map((s) => s.id));

    // controle: quadro estável — as 501, páginas 0 e 1 com a MESMA revisão
    const estavel = await tela.lerRetratoDoQuadro(servidorFalso);
    assert.equal(estavel.r.pronto.length, 501);
    assert.deepEqual(lidas, [0, 1]);
    assert.equal(servidor.paginaDoQuadro(cartoes, T0, 0, 0).revisao, servidor.paginaDoQuadro(cartoes, T0, 0, 1).revisao);

    // o defeito (o jeito antigo: juntar as páginas sem olhar a revisão), com os números do auditor
    const p0 = await servidorFalso(0);
    entregar('b-501');
    const p1 = await servidorFalso(1);
    const antigo = tela.juntarPaginasDoQuadro([p0, p1]);
    assert.equal(antigo.pronto.length, 500);
    assert.ok(ids(antigo).has('b-501') && !ids(antigo).has('b-1'), 'o defeito: guardava a entregue e perdia a B-1');
    assert.notEqual(p0.revisao, p1.revisao, 'a revisão denuncia o quadro que mudou');

    // agora: a mesma entrega no meio da leitura — a página 1 de outra revisão faz a leitura recomeçar da 0
    cartoes = original;
    lidas = [];
    depoisDaPagina0 = () => entregar('b-501');
    const lida = await tela.lerRetratoDoQuadro(servidorFalso);
    assert.deepEqual(lidas, [0, 1, 0], 'refez a leitura inteira (o quadro novo cabe numa página)');
    assert.equal(lida.r.pronto.length, 500);
    assert.ok(ids(lida.r).has('b-1') && !ids(lida.r).has('b-501'), 'a B-1 (pronta) fica; a B-501 (entregue) sai');

    // a leitura seguinte, com o quadro parado: ninguém chama (antes a B-1 chamava de novo)
    const seguinte = await tela.lerRetratoDoQuadro(servidorFalso);
    assert.deepEqual(tela.chamamAgora(lida.r.pronto, seguinte.r.pronto, T0.getTime(), 0), []);
    assert.deepEqual(tela.chamamAgora(antigo.pronto, seguinte.r.pronto, T0.getTime(), 0), ['b-1'], 'o jeito antigo: a B-1 chamava de novo');
    // só a passagem REAL a Pronto chama
    cartoes = [...cartoes, pronta(502)];
    const comNova = await tela.lerRetratoDoQuadro(servidorFalso);
    assert.deepEqual(tela.chamamAgora(seguinte.r.pronto, comNova.r.pronto, T0.getTime(), 0), ['b-502']);

    // o quadro que muda a CADA leitura: depois das tentativas, null (a tela fica como está), sem ler para sempre
    cartoes = original;
    lidas = [];
    let proxima = 600;
    const sempreMuda = async (p) => {
      lidas.push(p);
      const r = { ...base, ...servidor.paginaDoQuadro(cartoes, T0, 0, p) };
      if (p === 0) cartoes = [...cartoes, pronta(proxima++)];
      return r;
    };
    assert.equal(await tela.lerRetratoDoQuadro(sempreMuda), null);
    assert.equal(lidas.filter((p) => p === 0).length, tela.TENTATIVAS_DO_RETRATO);
    // a leitura que deixou de valer no meio para de ler as páginas
    lidas = [];
    cartoes = original;
    assert.equal(await tela.lerRetratoDoQuadro(servidorFalso, Date.now, () => lidas.length === 0), null);
    assert.deepEqual(lidas, [0]);
    // servidor antigo (sem revisão): junta como antes
    const antigoServidor = async (p) => {
      const { revisao: _r, ...r } = { ...base, ...servidor.paginaDoQuadro(original, T0, 0, p) };
      return r;
    };
    assert.equal((await tela.lerRetratoDoQuadro(antigoServidor)).r.pronto.length, 501);
    // o relógio sai da ida e volta da página 0 da leitura que valeu
    let relogio = 1000;
    cartoes = original;
    depoisDaPagina0 = () => entregar('b-501');
    const comRelogio = await tela.lerRetratoDoQuadro(async (p) => {
      relogio += 10;
      return servidorFalso(p);
    }, () => relogio);
    assert.deepEqual([comRelogio.enviado, comRelogio.recebido], [1020, 1030], 'o envio e a chegada da página 0 que valeu');
    // a página usa a leitura de um retrato só (pela `lerQuadroDaTv`, que chama a `lerRetratoDoQuadro` — rodada 5, KDS-R5-02)
    const pagina = readFileSync(join(aqui, '..', 'src', 'app', 'senhas', 'page.tsx'), 'utf8');
    assert.match(pagina, /lerQuadroDaTv\(\s*leituras\.current,\s*\(p\) => api\.quadroDaTelaSenhas\(c\.id, c\.segredo, p\)/);
    assert.doesNotMatch(pagina, /juntarPaginasDoQuadro\(/);
  });

  // Rodada 5 (KDS-R5-02): uma leitura autorizada fica em trânsito; a POSTERIOR volta 401 TERMINAL_REVOGADO (a TV apaga a
  // credencial e abre o pareamento) e a anterior chega DEPOIS — trazia o quadro de volta, com a credencial apagada, e a TV
  // parava de ler. Com 403 (KDS desligado), o mesmo: voltava de "desligado" para o quadro. A `lerQuadroDaTv` é a leitura
  // inteira da página; as respostas são promessas que o teste resolve na ordem do auditor.
  await casoAssincrono('KDS-R5-02: depois do 401 de revogada ou do 403, a resposta autorizada atrasada não pinta; só uma leitura POSTERIOR', async () => {
    const quadro = (id) => ({ agora: '2026-12-01T20:00:00Z', tela: { id: 't', nome: 'TV' }, loja: { nome: 'L', logoRef: null, logoEmoji: null }, ajustes: {}, preparando: [], pronto: [{ id, senha: 1, prefixo: 'B', prontoEm: '', saiEm: null }] });
    const erro = (status, code) => Object.assign(new Error(status === 403 ? 'O KDS está desligado nesta loja.' : 'recusada'), { status, code });
    const motivo = (e) => ({ status: typeof e?.status === 'number' ? e.status : 0, code: e?.code });
    // um "servidor" que só responde quando o teste manda
    const pendentes = [];
    const lerPagina = () => new Promise((ok, falha) => pendentes.push({ ok, falha }));
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const ler = (c, temQuadro = true) => tela.lerQuadroDaTv(c, lerPagina, motivo, () => temQuadro);

    // 401 explícito: A (autorizada) em voo; B volta 401 TERMINAL_REVOGADO; A chega depois
    let c = tela.novoControleDeLeituras();
    let a = ler(c);
    let b = ler(c);
    await tick();
    pendentes[1].falha(erro(401, 'TERMINAL_REVOGADO'));
    assert.equal((await b).acao, 'esquecer', 'B: esquece e abre o pareamento');
    pendentes[0].ok(quadro('B-7'));
    assert.deepEqual(await a, { acao: 'ignorar' }, 'A (autorizada, atrasada) não traz o quadro de volta');
    // o defeito, no controle antigo: a resposta de A seria aplicada
    const velho = { ultima: 2, aplicada: 0, ultimaFalhou: true, reserva: null };
    assert.equal(tela.leituraVoltou({ ...velho, barreira: 0 }, 1, 'quadro de A'), 'quadro de A', 'sem a barreira, A entrava (o defeito)');
    // credencial nova (pareada de novo) → outra geração; a leitura nova consulta o servidor e pinta
    tela.invalidarLeiturasPendentes(c);
    const nova = ler(c);
    await tick();
    pendentes[2].ok(quadro('B-8'));
    assert.equal((await nova).acao, 'aplicar');

    // 403 (KDS desligado): A em voo; B volta 403; A chega depois — continua "desligado"; só a POSTERIOR (C) volta ao quadro
    pendentes.length = 0;
    c = tela.novoControleDeLeituras();
    a = ler(c);
    b = ler(c);
    await tick();
    pendentes[1].falha(erro(403));
    const rb = await b;
    assert.equal(rb.acao, 'desligado');
    assert.match(rb.erro.message, /KDS está desligado/);
    pendentes[0].ok(quadro('B-7'));
    assert.deepEqual(await a, { acao: 'ignorar' }, 'A atrasada não tira a TV de "desligado"');
    const posterior = ler(c);
    await tick();
    pendentes[2].ok(quadro('B-9'));
    const rc = await posterior;
    assert.equal(rc.acao, 'aplicar', 'a leitura POSTERIOR autorizada volta ao quadro');
    assert.equal(rc.leitura.r.pronto[0].id, 'B-9');
    // o 403 de uma leitura MAIS VELHA também bloqueia (a mais nova, já em voo, não pinta)
    pendentes.length = 0;
    c = tela.novoControleDeLeituras();
    a = ler(c);
    b = ler(c);
    await tick();
    pendentes[0].falha(erro(403));
    assert.equal((await a).acao, 'desligado');
    pendentes[1].ok(quadro('B-7'));
    assert.deepEqual(await b, { acao: 'ignorar' });

    // falha de REDE: nada de barreira — A (válida) que chega depois da falha de B entra (KDS-R2-08 continua)
    pendentes.length = 0;
    c = tela.novoControleDeLeituras();
    a = ler(c);
    b = ler(c);
    await tick();
    pendentes[1].falha(new TypeError('Failed to fetch'));
    const rede = await b;
    assert.equal(rede.acao, 'manter', 'com lista: ela fica, com o aviso');
    assert.equal(rede.status, 0);
    pendentes[0].ok(quadro('B-7'));
    assert.equal((await a).acao, 'aplicar', 'a válida que chegou depois da falha de rede entra');
    // sem lista: reconecta; 401 sem motivo (servidor antigo) também — nunca esquece (V70)
    pendentes.length = 0;
    c = tela.novoControleDeLeituras();
    const semLista = ler(c, false);
    await tick();
    pendentes[0].falha(erro(401, undefined));
    assert.equal((await semLista).acao, 'reconectar');

    // sucesso atrasado sem bloqueio: B (mais nova) pinta; A, mais velha, chega depois e fica fora (V64)
    pendentes.length = 0;
    c = tela.novoControleDeLeituras();
    a = ler(c);
    b = ler(c);
    await tick();
    pendentes[1].ok(quadro('B-8'));
    assert.equal((await b).acao, 'aplicar');
    pendentes[0].ok(quadro('B-7'));
    assert.deepEqual(await a, { acao: 'ignorar' });

    // o 401 da credencial VELHA voltando depois do pareamento novo não apaga a nova
    pendentes.length = 0;
    c = tela.novoControleDeLeituras();
    a = ler(c);
    await tick();
    tela.invalidarLeiturasPendentes(c); // pareou de novo
    pendentes[0].falha(erro(401, 'TERMINAL_REVOGADO'));
    assert.deepEqual(await a, { acao: 'ignorar' }, 'a falha da geração anterior não mexe na TV');

    // a leitura que fica atrás da barreira no MEIO das páginas para de ler (não pede a página seguinte)
    pendentes.length = 0;
    c = tela.novoControleDeLeituras();
    a = ler(c);
    await tick();
    tela.invalidarLeiturasPendentes(c);
    pendentes[0].ok({ ...quadro('B-1'), paginas: 2, revisao: 'r1' });
    assert.deepEqual(await a, { acao: 'ignorar' });
    assert.equal(pendentes.length, 1, 'não leu a página 1');

    // a página: a leitura pela `lerQuadroDaTv` (com o motivo do ApiError), e o pareamento invalida as leituras em voo
    const pagina = readFileSync(join(aqui, '..', 'src', 'app', 'senhas', 'page.tsx'), 'utf8');
    assert.match(pagina, /\(e\) => \(e instanceof ApiError \? \{ status: e\.status, code: e\.code \} : \{ status: 0 \}\)/);
    assert.match(pagina, /guardarCredencial\(c\);\s*\/\/[^\n]*\n\s*invalidarLeiturasPendentes\(leituras\.current\);\s*cred\.current = c;/);
    assert.doesNotMatch(pagina, /leituraVoltou\(|leituraFalhou\(|depoisDaFalhaDaLeitura\(/, 'a decisão fica só na lerQuadroDaTv');
  });

  // Rodada 6 (KDS-R6-06): a TV abre com 501 senhas prontas e uma senha entra entre a página 0 e a 1 em cada uma das três
  // tentativas; depois a fila fica estável com 504. A leitura voltava sem quadro e a TV, ainda sem lista, ficava em
  // "Abrindo…" para sempre: zero senhas, zero leituras novas e zero tempo real (o descarte era o mesmo da credencial trocada).
  await casoAssincrono('KDS-R6-06: quadro instável na 1ª leitura — a TV arma outra leitura (e ouve os avisos) e mostra as 504', async () => {
    const T0 = new Date('2026-12-01T20:00:00Z');
    const em = (s) => new Date(T0.getTime() + s * 1000);
    const pronta = (i) => ({ comandaId: `b-${i}`, senha: i, senhaPrefixo: 'B', status: 'pronto', criadoEm: em(-3600), prontoEm: em(-3000 + i) });
    let cartoes = Array.from({ length: 501 }, (_, i) => pronta(i + 1));
    const base = { agora: T0.toISOString(), tela: { id: 't', nome: 'TV' }, loja: { nome: 'L', logoRef: null, logoEmoji: null }, ajustes: { tamanhos: {}, prontoMin: 0, som: true } };
    const lidas = [];
    let entram = 3; // uma senha entra logo depois da página 0 em cada uma das três tentativas
    let aoLerPagina0 = null;
    const servidorFalso = async (p) => {
      lidas.push(p);
      const r = { ...base, ...servidor.paginaDoQuadro(cartoes, T0, 0, p) };
      if (p === 0 && entram > 0) {
        entram--;
        cartoes = [...cartoes, pronta(cartoes.length + 1)];
      }
      if (p === 0 && aoLerPagina0) aoLerPagina0();
      return r;
    };
    const motivo = (e) => ({ status: typeof e?.status === 'number' ? e.status : 0, code: e?.code });
    const c = tela.novoControleDeLeituras();
    const primeira = await tela.lerQuadroDaTv(c, servidorFalso, motivo, () => false);
    assert.deepEqual(primeira, { acao: 'instavel' }, 'a leitura que ainda vale e não firmou o quadro (antes: "ignorar", igual à da credencial trocada)');
    assert.deepEqual(lidas, [0, 1, 0, 1, 0, 1], 'as três tentativas (o limite segue)');
    assert.equal(tela.depoisDaLeituraInstavel(false), 'tentar_de_novo', 'sem lista: arma outra leitura');
    assert.equal(tela.depoisDaLeituraInstavel(true), 'manter', 'com lista: fica como está (o aviso traz outra leitura)');
    // a leitura armada: a fila já está estável — as 504 aparecem
    const armada = await tela.lerQuadroDaTv(c, servidorFalso, motivo, () => false);
    assert.equal(armada.acao, 'aplicar');
    assert.equal(armada.leitura.r.pronto.length, 504);
    // a barreira continua valendo: a leitura que fica atrás dela no meio é 'ignorar' (não arma nada)
    const c2 = tela.novoControleDeLeituras();
    aoLerPagina0 = () => tela.invalidarLeiturasPendentes(c2);
    assert.deepEqual(await tela.lerQuadroDaTv(c2, servidorFalso, motivo, () => false), { acao: 'ignorar' });
    aoLerPagina0 = null;
    // controle: a falha de rede na 1ª leitura segue em "reconectar" (5 s)
    const c3 = tela.novoControleDeLeituras();
    const rede = await tela.lerQuadroDaTv(c3, async () => { throw new TypeError('Failed to fetch'); }, motivo, () => false);
    assert.equal(rede.acao, 'reconectar');
    // a página: 'instavel' sem lista → espera o quadro: lê a cada 5 s e entra no tempo real
    const pagina = readFileSync(join(aqui, '..', 'src', 'app', 'senhas', 'page.tsx'), 'utf8');
    assert.match(pagina, /if \(r\.acao === 'instavel'\) \{\s*if \(depoisDaLeituraInstavel\(temQuadro\.current\) === 'tentar_de_novo'\) setEsperandoQuadro\(true\);/);
    assert.match(pagina, /const abrindoInstavel = estado\.tipo === 'carregando' && esperandoQuadro;/);
    assert.match(pagina, /if \(!reconectando && !abrindoInstavel\) return;\s*const t = setInterval\(\(\) => void ler\(\), RECONECTAR_MS\);/);
    assert.match(pagina, /const pareada = [^;]*\|\| abrindoInstavel;/, 'a TV que espera o 1º quadro ouve o "senhas:mudou"');
    assert.match(pagina, /setEsperandoQuadro\(false\);\s*setEstado\(\{ tipo: 'quadro' \}\);/, 'o quadro que chega encerra a espera');
  });

  // Rodada 6 (KDS-R6-07): a B-1 fica 2 min em Pronto; depois da 1ª leitura a rede cai e a hora CIVIL do aparelho pula 1 h para
  // a frente (o tempo transcorrido e a validade do servidor continuam normais). A TV somava o desvio à hora civil nova e
  // escondia a B-1 no 1º segundo; aos 30, 60 e 89 s o servidor ainda a mantinha; só voltava na reconexão (90 s).
  await casoAssincrono('KDS-R6-07: a hora civil pula durante a queda — a senha válida fica até a hora do servidor (para a frente e para trás)', async () => {
    const T0 = Date.parse('2026-12-01T20:00:00Z');
    const b1 = { id: 'b-1', senha: 1, prefixo: 'B', prontoEm: new Date(T0).toISOString(), saiEm: new Date(T0 + 120_000).toISOString() };
    let decorrido = 0; // ms desde a 1ª leitura (o tempo de verdade)
    let salto = 0; // o pulo da hora civil do aparelho
    const perfFalso = { timeOrigin: T0, now: () => decorrido }; // a página abriu na hora certa
    const civil = () => T0 + decorrido + salto;
    const monotonico = () => tela.relogioDaTv(perfFalso);
    const quadro = (agoraServidor) => ({ agora: new Date(agoraServidor).toISOString(), tela: { id: 't', nome: 'TV' }, loja: { nome: 'L', logoRef: null, logoEmoji: null }, ajustes: { prontoMin: 2 }, preparando: [], pronto: [b1] });
    const motivo = () => ({ status: 0 });
    // uma leitura como a página faz: o envio e a chegada pelo relógio dado; devolve o desvio pelas amostras
    const ler = async (relogio, amostras) => {
      const c = tela.novoControleDeLeituras();
      const r = await tela.lerQuadroDaTv(c, async () => quadro(T0 + decorrido), motivo, () => true, relogio);
      const a = tela.amostraDoRelogio(r.leitura.r.agora, r.leitura.enviado, r.leitura.recebido);
      amostras.push(a);
      return tela.desvioPelasAmostras(amostras, r.leitura.recebido);
    };
    const visivel = (relogio, desvio) => tela.aindaNaTela(b1, relogio(), desvio);

    for (const pulo of [3_600_000, -3_600_000]) {
      // AGORA: o relógio monotônico da página
      decorrido = 0;
      salto = 0;
      const am = [];
      let desvio = await ler(monotonico, am);
      salto = pulo; // a rede cai e a hora civil pula
      for (const s of [1, 30, 60, 89]) {
        decorrido = s * 1000;
        assert.equal(visivel(monotonico, desvio), true, `pulo ${pulo / 60_000} min: a B-1 segue aos ${s} s`);
      }
      decorrido = 90_000; // reconexão antes do vencimento: a amostra nova recalibra
      desvio = await ler(monotonico, am);
      decorrido = 119_000;
      assert.equal(visivel(monotonico, desvio), true, 'aos 119 s ainda');
      decorrido = 120_000;
      assert.equal(visivel(monotonico, desvio), false, 'vence aos 120 s, a hora do servidor');
      decorrido = 121_000; // sem reconexão depois do vencimento: sai do mesmo jeito
      assert.equal(visivel(monotonico, desvio), false);
      decorrido = 125_000; // reconexão depois do vencimento: continua fora
      desvio = await ler(monotonico, am);
      assert.equal(visivel(monotonico, desvio), false);

      // O DEFEITO, pelo relógio civil (o jeito antigo da página)
      decorrido = 0;
      salto = 0;
      const ac = [];
      const dCivil = await ler(civil, ac);
      salto = pulo;
      decorrido = 1000;
      if (pulo > 0) assert.equal(visivel(civil, dCivil), false, 'o defeito: a B-1 sumia no 1º segundo');
      decorrido = 121_000;
      if (pulo < 0) assert.equal(visivel(civil, dCivil), true, 'o defeito: para trás, a B-1 ficava depois de vencer (até a reconexão)');
    }
    // sem `performance` (navegador antigo): a hora civil, como antes
    assert.equal(typeof tela.relogioDaTv(undefined), 'number');
    assert.ok(Math.abs(tela.relogioDaTv({}) - Date.now()) < 1000);
    // a página mede tudo pelo relógio monotônico: o envio e a chegada, o "agora" da pintura e quem chama
    const pagina = readFileSync(join(aqui, '..', 'src', 'app', 'senhas', 'page.tsx'), 'utf8');
    assert.match(pagina, /\(\) => temQuadro\.current,\s*\/\/[^\n]*\n\s*relogioDaTv,\s*\);/, 'lerQuadroDaTv com o relógio monotônico');
    assert.match(pagina, /chamamAgora\(prontoAntes\.current, q\.pronto, relogioDaTv\(\), desvio\.current\)/);
    assert.equal((pagina.match(/setAgora\(relogioDaTv\(\)\)/g) ?? []).length, 2, 'o relógio da tela a cada segundo');
    assert.match(pagina, /const agoraLocal = agora \?\? relogioDaTv\(\);/);
    assert.doesNotMatch(pagina, /Date\.now\(\)/, 'nada de hora civil na conta do tempo da TV');
  });

  console.log(`\ncheck:tela-senhas — ${n} conferências certas`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
