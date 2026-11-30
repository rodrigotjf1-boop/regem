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
    const s = Array.from({ length: 60 }, (_, i) => `s${i}`);
    assert.deepEqual(tela.paginaDaColuna(s, null, 3), { itens: s, paginas: 1, atual: 0 }, 'sem divisão: todas');
    assert.deepEqual(tela.paginaDaColuna(s.slice(0, 8), 20, 1), { itens: s.slice(0, 8), paginas: 1, atual: 0 }, 'cabe numa página');
    const p0 = tela.paginaDaColuna(s, 25, 0);
    assert.equal(p0.paginas, 3);
    assert.deepEqual(p0.itens, s.slice(0, 25), 'a primeira página tem as mais novas (a lista vem da mais nova)');
    const vistas = [0, 1, 2].flatMap((p) => tela.paginaDaColuna(s, 25, p).itens);
    assert.deepEqual(vistas, s, 'as 3 páginas juntas mostram as 60, sem repetir');
    assert.equal(tela.paginaDaColuna(s, 25, 3).atual, 0, 'depois da última volta para a primeira');
    assert.equal(tela.paginaDaColuna(s, 25, -1).atual, 2);
    assert.equal(tela.paginaDaColuna(s, 0, 0).paginas, 1, 'por página inválido não divide');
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
    assert.equal(tela.leituraVoltou(c, l1, 'B-17'), null, 'a mais nova ainda vem: guarda');
    assert.equal(tela.leituraFalhou(c, l2), 'B-17', 'a mais nova falhou: entra a que estava guardada');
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
    assert.match(gaveta, /setProntoMin\(agora\.prontoMin\)/);
    assert.match(gaveta, /setSom\(agora\.som\)/);
  });

  // Rodada 3 (KDS-R1-13): com uma senha nova a cada 4 s a coluna voltava à página 1 (e a nova medição zerava a página e o
  // relógio) — a 74ª senha não aparecia em 25 amostras. Agora quem chama fica FIXA no alto e a página continua andando.
  caso('KDS-R1-13: senha nova a cada 4 s — quem chama fica em todas as páginas e a coluna continua girando até a 74ª', () => {
    let lista = Array.from({ length: 74 }, (_, i) => ({ id: `p${i}` })); // p0 = a mais nova, p73 = a 74ª
    const vistas = new Set();
    const vistasAntes = new Set();
    for (let k = 0; k < 25; k++) {
      const t = k * 4000;
      const nova = { id: `n${k}` };
      lista = [nova, ...lista];
      const chamam = new Set([nova.id, ...(k ? [`n${k - 1}`] : [])]); // a nova (e a anterior, ainda em destaque)
      const p = tela.paginaDaColuna(lista, 25, Math.floor(t / tela.TROCA_DE_PAGINA_MS), chamam);
      assert.ok(p.itens.some((s) => s.id === nova.id), 'a que chama está na página que a TV mostra');
      assert.ok(p.itens.length <= 25);
      p.itens.forEach((s) => vistas.add(s.id));
      // o jeito antigo: cada senha nova voltava à página 1, sem fixar
      tela.paginaDaColuna(lista, 25, 0).itens.forEach((s) => vistasAntes.add(s.id));
    }
    assert.ok(vistas.has('p73'), 'a 74ª senha aparece');
    assert.ok(!vistasAntes.has('p73'), 'no jeito antigo ela nunca aparecia (o defeito reproduzido)');
    // as fixas não repetem nas páginas do resto, e as páginas juntas cobrem todas
    const s = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}` }));
    const fixas = new Set(['s0']);
    const todas = [0, 1, 2].flatMap((pg) => tela.paginaDaColuna(s, 25, pg, fixas).itens.map((x) => x.id));
    assert.deepEqual(new Set(todas), new Set(s.map((x) => x.id)));
    assert.equal(todas.filter((x) => x === 's0').length, 3, 'a que chama aparece em cada página');
    // a coluna: "tem páginas" pela última medida; nada de voltar à página 1 a cada senha nova
    const quadro = readFileSync(join(aqui, '..', 'src', 'components', 'senhas', 'quadro-senhas.tsx'), 'utf8');
    assert.match(quadro, /paginaDaColuna\(senhas, medindo \? null : m\.porPagina, pagina, novas\)/);
    assert.match(quadro, /const temPaginas = !!m\.porPagina && senhas\.length > m\.porPagina/);
    assert.doesNotMatch(quadro, /chaveDasNovas/);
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
    assert.match(pagina, /chamamAgora\(prontoAntes\.current, q\.pronto, Date\.now\(\), desvio\.current\)/);
    assert.doesNotMatch(pagina, /novasProntas\(/);
  });

  console.log(`\ncheck:tela-senhas — ${n} conferências certas`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
