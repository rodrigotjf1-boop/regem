// Confere o LUCRO DE CADA PRATO dos dois lados (`mockups/regem-lucro-do-prato-e-taxas.html`, LP-1 a LP-8 e LP-14).
//
// 1. A CONTA (LP-2) vive em DOIS arquivos: `src/lib/calculadora-preco.ts` (a calculadora refaz a conta a cada tecla, no navegador) e
//    `backend/src/common/calculadora-preco.ts` (o lucro de cada prato e a prévia do preço novo, no servidor). Compara o TEXTO de cada peça e os
//    NÚMEROS numa grade de casos, e falha se um dos dois mudar sozinho.
// 2. A TELA E A PORTA (`src/lib/lucro-do-prato.ts` e `src/lib/api-lucro.ts` × `backend/src/modules/lucro-do-prato`): os campos de cada resposta e
//    quais podem vir vazios (V74, ERR-1919), o corpo exato de cada envio (V100, V158), as rotas, os códigos de recusa e quem vê.
// 3. As frases e as contas pequenas que a tela faz sozinha.
// Uso: npm run check:lucro-do-prato
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { camposDe, contador, dtosDe, emJs, fonteDe, funcaoDe, listaDe, rotasDe, semNbsp, textos, tiposDe } from './tipos-dos-dois-lados.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const lib = join(aqui, '..', 'src', 'lib');
const servidor = join(aqui, '..', '..', 'backend', 'src');
const porta = join(servidor, 'modules', 'lucro-do-prato');
const tmp = mkdtempSync(join(tmpdir(), 'check-lucro-do-prato-'));
const ler = (arquivo) => readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n');
const { caso, quantos } = contador();
// Na imagem só da tela (Docker) os arquivos do servidor não estão aqui. No GitHub o repositório vem inteiro: ali a falta é erro.
const temServidor = existsSync(servidor) || !!process.env.CI;
const dosDoisLados = (nome, conferir) => (temServidor ? caso(nome, conferir) : console.log(`  · sem o servidor nesta pasta, não conferi: ${nome}`));

/** O trecho de um arquivo que começa em `inicio` e acaba no primeiro `fim` depois dele. */
const trecho = (texto, inicio, fim) => {
  const a = texto.indexOf(inicio);
  assert.ok(a >= 0, `não achei "${inicio}"`);
  const b = texto.indexOf(fim, a);
  assert.ok(b >= 0, `não achei o fim de "${inicio}"`);
  return texto.slice(a, b + fim.length);
};
const PECAS = [
  ['export type CanalCalc', ';'],
  ['export type JeitoDeEntregar', ';'],
  ['export type VendasDaLoja = {', '\n};'],
  ['export type Promo = {', '\n};'],
  ['export const PROMO_PADRAO', '};'],
  ['export const FAIXAS_SIMPLES', '\n];'],
  ['export function simples(', '\n}\n'],
  ['export function numerosEfetivos(', '\n}\n'],
  ['export type Base = {', '};'],
  ['export type Resultado = {', '\n};'],
  ['export type Calculo = {', '\n};'],
  ['export function calcular(', '\n}\n'],
];

const cenario = (com, pag, taxaFixa) => ({ com, pag, taxaFixa });
const taxas = (mudou = {}) => ({
  ifood: { plano: 'loja', baseComissao: 'loja', parteNaEntrega: null, loja: cenario(12, 3.2, 0), app: cenario(23, 3.2, 6.5), ...mudou.ifood },
  '99food': { plano: 'app', baseComissao: 'cliente', parteNaEntrega: 20, loja: cenario(10.9, 3.2, 0), app: cenario(8.9, 3.2, 0), ...mudou['99food'] },
  geral: { impostoModo: 'simples', imposto: 6, rbt12: null, margem: 20, antecipa: false, antec: 2.5, entregaLoja: 0.8, arred: true, maquininha: 2.9, itensPedido: null, ...mudou.geral },
});
const TAXAS = [
  taxas(),
  taxas({ geral: { impostoModo: 'media', imposto: 7.35, antecipa: true, arred: false, margem: 32.5 } }),
  taxas({ geral: { rbt12: 912345.67, itensPedido: 2.4 }, ifood: { baseComissao: 'cheio', parteNaEntrega: 50 }, '99food': { baseComissao: 'loja' } }),
  taxas({ geral: { rbt12: 6000000 } }),
];
const VENDAS = [null, { rbt12: 480000, rbt12Motivo: null, itensPorPedido: 1.8, pedidos: 40, parteNaEntrega: { ifood: { pct: 12.5, pedidos: 30 }, '99food': { pct: null, pedidos: 0 } }, dias: 90 }];
const PROMOS = [
  { ligada: false, tipo: 'pct', desconto: 30, descontoRs: 10, quemBanca: 'parte', lojaBanca: 100, appFixo: 5 },
  { ligada: true, tipo: 'pct', desconto: 30, descontoRs: 10, quemBanca: 'parte', lojaBanca: 60, appFixo: 5 },
  { ligada: true, tipo: 'rsPedido', desconto: 0, descontoRs: 12, quemBanca: 'appFixo', lojaBanca: 100, appFixo: 5 },
];
const BASES = [
  { custo: 17.9, emb: 1.1 },
  { custo: 2.33, emb: 0, semEntrega: true },
  { custo: 41.05, emb: 0.77 },
];

try {
  const gravar = (nome, texto) => writeFileSync(join(tmp, `${nome}.mjs`), emJs(texto).replace(/from '\.\/(conciliacao|gorjeta|lucro-do-prato)'/g, "from './$1.mjs'").replace(/from '\.\/api'/, "from './api-de-mentira.mjs'"));
  const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);

  // ── 1. a conta é a da calculadora de preço ──

  gravar('calculadora-da-tela', ler(join(lib, 'calculadora-preco.ts')));
  const daTela = await abrir('calculadora-da-tela');
  const conta = join(servidor, 'common', 'calculadora-preco.ts');

  await dosDoisLados('a calculadora da tela e a do servidor são o mesmo texto, peça por peça', () => {
    for (const [inicio, fim] of PECAS)
      assert.equal(trecho(ler(conta), inicio, fim), trecho(ler(join(lib, 'calculadora-preco.ts')), inicio, fim), `mudou só de um lado: ${inicio}. Mude também em backend/src/common/calculadora-preco.ts (ou em frontend/src/lib/calculadora-preco.ts)`);
  });

  await dosDoisLados('e dão o mesmo número em todos os casos: a conta, o preço recomendado, o mínimo e o maior desconto', async () => {
    gravar('calculadora-do-servidor', ler(conta));
    const doServidor = await abrir('calculadora-do-servidor');
    let comparados = 0;
    for (const canal of ['ifood', '99food'])
      for (const jeito of ['loja', 'app'])
        for (const t of TAXAS)
          for (const v of VENDAS)
            for (const promo of PROMOS)
              for (const base of BASES) {
                const [a, b] = [daTela, doServidor].map((m) => m.calcular(base, canal, jeito, t, v, promo));
                const { com: comA, descontoMax: maxA, ...numerosA } = a;
                const { com: comB, descontoMax: maxB, ...numerosB } = b;
                assert.deepEqual(numerosB, numerosA);
                for (const p of [5.9, 19.9, 36.9, 128.9]) {
                  assert.deepEqual(comB(p), comA(p));
                  assert.deepEqual(maxB(p), maxA(p));
                  comparados++;
                }
              }
    assert.equal(comparados, 2 * 2 * 4 * 2 * 3 * 3 * 4);
    for (const r of [null, undefined, 0, 100, 180000, 180000.01, 912345.67, 4800000, 4800001]) assert.deepEqual(doServidor.simples(r), daTela.simples(r));
    assert.deepEqual(doServidor.PROMO_PADRAO, daTela.PROMO_PADRAO);
  });

  // ── 2. a tela e a porta falam da mesma coisa ──

  writeFileSync(
    join(tmp, 'api-de-mentira.mjs'),
    `export class ApiError extends Error { constructor(o) { super(o.message); Object.assign(this, o); } }
export const chamadas = [];
export const responder = { com: () => ({}) };
const chamar = (metodo) => (caminho, corpo) => { chamadas.push({ metodo, caminho, corpo }); return Promise.resolve().then(() => responder.com(caminho)); };
export const api = { get: chamar('GET'), post: chamar('POST'), put: chamar('PUT') };`,
  );
  for (const nome of ['conciliacao', 'gorjeta', 'lucro-do-prato', 'api-lucro']) gravar(nome, ler(join(lib, `${nome}.ts`)));
  const l = await abrir('lucro-do-prato');
  const { apiLucro, lerLucroDisponivel } = await abrir('api-lucro');
  const { ApiError, chamadas, responder } = await abrir('api-de-mentira');

  const TIPOS_DA_PORTA = [
    'conta-do-prato.ts', 'custos-dos-pratos.ts', 'quadro-do-lucro.ts', 'tela-do-lucro.ts', 'mudanca-de-preco.ts', 'preco-nos-aplicativos.ts', 'lucro-preco.service.ts',
    'inflacao-de-comer-fora.ts', 'reajuste-do-ano.ts',
  ];
  await dosDoisLados('cada resposta tem os mesmos campos, e os mesmos podem vir nulos', () => {
    const tela = tiposDe(join(lib, 'lucro-do-prato.ts'));
    const naPorta = tiposDe(...TIPOS_DA_PORTA.map((a) => join(porta, a)), join(servidor, 'modules', 'produto', 'custo-do-combo.ts'));
    for (const nome of ['TelaDoLucro', 'TelaDoGerente', 'PlanoDoPrato', 'Pedida', 'Mudanca', 'NoAplicativo', 'Inflacao', 'DoReajuste']) assert.deepEqual(camposDe(tela, nome), camposDe(naPorta, nome), nome);
    // A comparação abriu os tipos até o fundo: sem isto, dois nomes iguais passariam sem ninguém olhar dentro.
    const doLucro = camposDe(tela, 'TelaDoLucro');
    for (const f of ['.pratos[].lugares[].conta?.sobra', '.pratos[].falta?.ficha?', '.pratos[].mudou?.causas[].pct', '.pratos[].volta?.ate', '.fora.vendas.semLoja', '.taxas[].balcao.semTaxa[]', '.perde?.cada'])
      assert.ok(doLucro.includes(f), `${f} em ${doLucro}`);
    assert.ok(camposDe(tela, 'Mudanca').includes('.precos[].de?') && camposDe(tela, 'DoReajuste').includes('.efeitos[].depois?.sobra'));
    // As escolhas entre dois formatos se comparam pelo texto, sem os comentários.
    const texto = (tipos, nome) => tipos.get(nome).getText().replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
    for (const nome of ['Sugestao', 'Pedido', 'Tarefa']) assert.equal(texto(tela, nome), texto(naPorta, nome), nome);
    for (const nome of ['Aplicativo', 'NaoVolta', 'ComoFoi', 'FonteDoCusto']) assert.deepEqual(textos(tela.get(nome)), textos(naPorta.get(nome)), nome);
    assert.deepEqual([[...l.LUGARES], [...l.TIPOS]], [listaDe(join(porta, 'conta-do-prato.ts'), 'LUGARES'), listaDe(join(porta, 'conta-do-prato.ts'), 'TIPOS')]);
  });

  await dosDoisLados('as escolhas dos ajustes, a frase de vários e quem vê são os da porta', async () => {
    for (const lista of ['LIMITES_DO_CUSTO', 'CONSUMO_ACIMA']) assert.deepEqual([...l[lista]], listaDe(join(porta, 'dto', 'lucro.dto.ts'), lista), lista);
    assert.equal(/RECLAMAR_DESDE = (\[[^\]]+\])/.exec(ler(join(porta, 'dto', 'lucro.dto.ts')))[1], `[${l.RECLAMAR_DESDE.map((c) => (c ? `${c / 1000}_000` : '0')).join(', ')}]`);
    // Cada campo que a porta lê existe na tela, e a escolha de uma lista volta como número.
    const daTela = tiposDe(join(lib, 'lucro-do-prato.ts'));
    assert.deepEqual(camposDe(daTela, 'AjustesDoLucro').map((f) => f.slice(1)), dtosDe(join(porta, 'dto', 'lucro.dto.ts'))('AjustesDoLucroDto'));
    assert.deepEqual(l.corpoDosAjustes({ limiteCusto: '10', reclamarDesde: '0', consumoAcima: '30', aguaSemanal: true, inflacao: 'pais' }, ['limiteCusto', 'reclamarDesde', 'consumoAcima', 'aguaSemanal', 'inflacao']), {
      limiteCusto: 10, reclamarDesde: 0, consumoAcima: 30, aguaSemanal: true, inflacao: 'pais',
    });
    const { fraseDe } = await import(`data:text/javascript,${encodeURIComponent(emJs(/export const fraseDe = [^\n]+/.exec(ler(join(porta, 'mudanca-de-preco.ts')))[0]))}`);
    for (const [verbo, n] of [['mudar', 1], ['mudar', 6], ['voltar', 14]]) assert.equal(l.fraseDe(verbo, n), fraseDe(verbo, n));
    // A mesma régua de quem escreveu: maiúscula e espaço a mais não contam.
    const regua = `.trim().toLowerCase().replace(/\\s+/g, ' ')`;
    assert.ok(funcaoDe(join(porta, 'mudanca-de-preco.ts'), 'conferirAFrase').includes(regua) && ler(join(lib, 'lucro-do-prato.ts')).includes(regua));
    assert.deepEqual([' Mudar   6 ', 'mudar 6', 'mudar6', 'mudar 7', ''].map((dita) => l.escreveu(dita, 'mudar 6')), [true, true, false, false, false]);
    const controlador = ler(join(porta, 'lucro-do-prato.controller.ts'));
    const papeis = [.../@Roles\(([^)]*)\)\n@RequirePerm\('loja'\)/.exec(controlador)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
    // O suporte entra como gerente no guarda.
    assert.deepEqual([...l.VEEM_O_LUCRO], [...papeis, 'suporte']);
  });

  await dosDoisLados('cada recusa que a tela trata pelo código existe na porta', () => {
    const telas = existsSync(join(aqui, '..', 'src', 'components', 'lucro')) ? fonteDe(join(aqui, '..', 'src', 'components', 'lucro')) : '';
    const codigos = [...new Set([...`${telas}\n${ler(join(lib, 'lucro-do-prato.ts'))}`.matchAll(/'([A-Z]+(?:_[A-Z]+)+)'/g)].map((m) => m[1]))];
    assert.ok(codigos.includes('PRECO_MUDOU') && codigos.includes('VOLTA_MUDOU'), `a varredura achou só ${codigos}`);
    const naPorta = fonteDe(porta);
    for (const codigo of codigos) assert.ok(naPorta.includes(`'${codigo}'`), `${codigo} não existe em ${porta}`);
    assert.deepEqual([...l.PEDE_RELER].filter((c) => !codigos.includes(c)), []);
  });

  const gravacoes = [{ prato: 'p', lugar: 'ifood', de: 2890, para: 3590 }, { prato: 'q', lugar: 'cardapio', de: null, para: 1500 }];
  await dosDoisLados('cada envio leva só os campos que a porta lê, no endereço dela', async () => {
    const camposDoDto = dtosDe(join(porta, 'dto', 'lucro.dto.ts'));
    const rotas = [...rotasDe(join(porta, 'lucro-do-prato.controller.ts'), '/lucro-do-prato'), 'GET /lucro-do-prato'];
    const chamadasDaPorta = new Set();
    const chamou = async (fazer) => {
      chamadas.length = 0;
      await fazer();
      const [{ metodo, caminho, corpo }] = chamadas;
      const rota = `${metodo} ${caminho.split('?')[0]}`;
      assert.ok(rotas.includes(rota), `${rota} não é uma rota da porta`);
      chamadasDaPorta.add(rota);
      return { caminho, corpo };
    };
    const leva = async (dto, esperado, fazer) => {
      const { corpo } = await chamou(fazer);
      assert.deepEqual(corpo, esperado);
      for (const campo of Object.keys(corpo)) assert.ok(camposDoDto(dto).includes(campo), `${campo} não está em ${dto}`);
    };
    // A lista vem da prévia, que pode trazer mais do que a porta aceita de volta.
    await leva('PreviaDto', { mudancas: [{ prato: 'p', lugar: 'ifood', para: 3590 }] }, () => apiLucro.previa([{ ...gravacoes[0], nome: 'x' }]));
    const varios = l.corpoDaMudanca(gravacoes.map((g) => ({ ...g, nome: 'x' })), 'c', ' mudar 2 ', '123456');
    assert.deepEqual(varios, { chave: 'c', mudancas: gravacoes, frase: 'mudar 2', pin: '123456' });
    await leva('MudarDto', varios, () => apiLucro.mudar(varios));
    // Um prato só vai sem a frase, e a que sobrou no campo não vai junto.
    assert.deepEqual(l.corpoDaMudanca([gravacoes[0]], 'c', 'mudar 2', ''), { chave: 'c', mudancas: [gravacoes[0]] });
    assert.deepEqual([camposDoDto('PrecoPedido'), camposDoDto('PrecoVisto')], [['lugar', 'para', 'prato'], ['de', 'lugar', 'para', 'prato']]);
    await leva('MudarDto', varios, () => apiLucro.voltar('x', varios));
    await leva('PreviaDaVoltaDto', { pratos: ['p'] }, () => apiLucro.previaDaVolta('x', ['p']));
    await leva('PreviaDaVoltaDto', {}, () => apiLucro.previaDaVolta('x'));
    await leva('DeixarDto', { prato: 'p' }, () => apiLucro.deixar('p'));
    await leva('ConferirNotaDto', { itemId: 'i', dia: '2026-12-29' }, () => apiLucro.conferirNota('i', '2026-12-29'));
    await leva('AjustesDoLucroDto', { gerenteVe: true }, () => apiLucro.salvarAjustes({ gerenteVe: true }));
    assert.equal((await chamou(() => apiLucro.mudancas('a b'))).caminho, '/lucro-do-prato/mudancas?antes=a%20b');
    assert.deepEqual(camposDoDto('ListaDeMudancasDto'), ['antes']);
    for (const fazer of [apiLucro.tela, () => apiLucro.mudancas(), () => apiLucro.mudanca('x'), apiLucro.pin, apiLucro.reajuste, apiLucro.ajustes, lerLucroDisponivel]) await chamou(fazer);
    assert.deepEqual(rotas.filter((r) => !chamadasDaPorta.has(r)), [], 'rota da porta que ninguém chama');
  });

  await caso('a pergunta "está ligado?" é uma por página; a falha não fica guardada, e a de dentro do servidor não vira frase na tela', async () => {
    // Uma cópia nova do cliente: a do caso de cima já guardou a resposta dela.
    writeFileSync(join(tmp, 'api-lucro-2.mjs'), readFileSync(join(tmp, 'api-lucro.mjs')));
    const outra = await abrir('api-lucro-2');
    chamadas.length = 0;
    responder.com = () => Promise.reject(new ApiError({ status: 503, message: 'fora' }));
    assert.deepEqual(await Promise.all([outra.lerLucroDisponivel(), outra.lerLucroDisponivel()]), [false, false]);
    assert.equal(chamadas.length, 1);
    responder.com = () => ({ ligado: true });
    assert.deepEqual([await outra.lerLucroDisponivel(), await outra.lerLucroDisponivel(), chamadas.length], [true, true, 2]);
    const falha = async (e) => {
      responder.com = () => Promise.reject(new ApiError(e));
      return outra.apiLucro.tela().then(() => 'passou', (r) => `${r.status} ${r.message}`);
    };
    assert.equal(await falha({ status: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }), '500 ');
    assert.equal(await falha({ status: 502, message: 'Bad gateway' }), '502 ');
    assert.equal(await falha({ status: 409, code: 'LUCRO_DESLIGADO', message: 'O lucro de cada prato está desligado.' }), '409 O lucro de cada prato está desligado.');
    responder.com = () => ({});
  });

  // ── 3. as frases da tela ──

  const HOJE = '2027-01-05';
  const NOMES = {
    lugares: { balcao: { nome: 'Salão e balcão', onde: 'no salão' }, cardapio: { nome: 'Cardápio digital', onde: 'no cardápio digital' }, ifood: { nome: 'iFood', onde: 'no iFood' }, '99food': { nome: '99', onde: 'na 99' } },
    tipos: Object.fromEntries([['preju', 'Dá prejuízo'], ['vs', 'Vende muito, sobra pouco'], ['sp', 'Sobra bem, vende pouco'], ['pp', 'Vende pouco, sobra pouco'], ['custo', 'Falta o custo'], ['vb', 'Vende e sobra bem'], ['sem_tipo', 'Sem comparação']].map(([k, nome]) => [k, { nome, fazer: `Fazer ${k}.` }])),
  };
  const dito = (x) => JSON.parse(semNbsp(JSON.stringify(x)));
  const contaDe = (sobra, custo = 1790) => ({ custo, taxa: 561, imposto: 221, entrega: 190, sobra });
  const no = (lugar, sobra, o = {}) => ({ lugar, preco: 3690, vendeu: 10, conta: contaDe(sobra), sobrou: sobra * 10, ...o });
  const prato = (o = {}) => ({
    id: 'p1', produtoId: 'p1', variacao: false, nome: 'Executivo de carne', grupoId: 'g', grupo: 'Pratos', tipo: 'vs', semCorte: null, vendeu: 96, lugares: [no('balcao', 1390), no('ifood', 928)], semPreco: [],
    resumo: { sobrou: 88040, media: 917, pior: 'ifood', melhor: 'balcao' }, fonte: 'ficha', falta: null, promocao: false, sugestao: null, mudou: null, preco: { subiu: '2026-04-06', desde: '2026-04-06', meses: 9, aoMenos: false },
    adiadoAte: null, volta: null, noCardapio: false, destaque: false, ...o,
  });
  const semCusto = (falta) => prato({ tipo: 'custo', resumo: null, fonte: null, falta: { nomes: [], fichaId: null, ficha: null, ...falta }, lugares: [no('balcao', 0, { conta: null, sobrou: null })] });
  const sugere = { lugar: 'ifood', de: 2890, para: 3590, deixa: 489, volta: 35264, tambem: [] };

  await caso('o alto: de quando é, quem dá prejuízo, quanto sobra de cada cem, e o que ficou de fora', () => {
    const t = { de: '2026-12-06', ate: '2027-01-04', hoje: HOJE, lojas: [{ id: 'c', nome: 'Centro' }] };
    assert.equal(l.deQuando(t), 'Últimos 30 dias, de 06/12/2026 a 04/01 · Centro');
    assert.match(l.deQuando({ ...t, lojas: [t.lojas[0], { id: 'n', nome: 'Norte' }] }), /· todas as lojas$/);
    const perde = { prato: 'p1', nome: 'Escondidinho', lugar: 'ifood', cada: 101, vendeu: 48, outros: 0 };
    assert.deepEqual(dito(l.faixaDoPrejuizo(perde, NOMES)), { titulo: 'Escondidinho dá prejuízo no iFood', texto: 'A loja perde R$ 1,01 em cada um. Foram 48 em 30 dias.' });
    assert.deepEqual([1, 0].map((vendeu) => dito(l.faixaDoPrejuizo({ ...perde, vendeu, outros: 1 + vendeu }, NOMES)).texto), [
      'A loja perde R$ 1,01 em cada um. Foi 1 em 30 dias. Mais 2 pratos dão prejuízo: a lista mostra todos.', 'A loja perde R$ 1,01 em cada um. Ninguém pediu em 30 dias. Mais 1 prato dá prejuízo: a lista mostra todos.',
    ]);
    assert.deepEqual([2873, -140, 0, null].map((deCadaCem) => semNbsp(l.textoDoTotal({ deCadaCem }))), [
      'De cada R$ 100,00 vendidos, sobram R$ 28,73', 'De cada R$ 100,00 vendidos, faltam R$ 1,40', 'De cada R$ 100,00 vendidos, sobram R$ 0,00', 'Nada vendido em 30 dias',
    ]);
    const nada = { vendas: { aplicativo: 0, variacao: 0, semLoja: 0, foraDoCardapio: 0 }, semPreco: [], parados: [] };
    assert.deepEqual(l.oQueFicouDeFora(nada), []);
    assert.deepEqual(l.oQueFicouDeFora({ vendas: { aplicativo: 1, variacao: 2.5, semLoja: 3, foraDoCardapio: 4 }, semPreco: ['A', 'B', 'C', 'D', 'E'], parados: ['F'] }), [
      'Sem preço no Regem: A, B, C e mais 2. Preencha em "Produtos e preços".', 'Não estão à venda em nenhum lugar: F.', '1 unidade vendida num aplicativo de que o Regem não tem o preço.',
      '2,5 unidades vendidas com variação num aplicativo: lá o Regem tem um preço só para o produto.', '4 unidades vendidas de produto que saiu do cardápio.', '3 unidades vendidas em venda que não diz a loja.',
    ]);
    const taxa = (semTaxa) => ({ pct: 2.9, de: 'maquininha', semTaxa });
    const taxasDasLojas = { taxas: [{ loja: 'Centro', salvas: true, balcao: taxa(['Voucher']), cardapio: taxa([]) }, { loja: 'Norte', salvas: false, balcao: taxa(['Voucher', 'Pix']), cardapio: taxa([]) }] };
    assert.deepEqual([l.semTaxasSalvas(taxasDasLojas), l.formasSemTaxa(taxasDasLojas)], [['Norte'], ['Voucher', 'Pix']]);
  });

  await caso('"O que pede você": uma linha para cada motivo, com o preço sugerido na frase', () => {
    const mudou = { dia: '2026-12-29', de: 1640, para: 1790, causas: [{ itemId: 'i', nome: 'Carne moída', dia: '2026-12-29', pct: 14 }], perdeEm: [], aperta: true };
    const pratos = [
      prato({ id: 'a', nome: 'Escondidinho', tipo: 'preju', sugestao: sugere }), prato({ id: 'b', mudou, sugestao: { ...sugere, volta: 0 } }), prato({ id: 'c', nome: 'Caldo', sugestao: { lugar: 'balcao', porque: 'demais' } }),
      prato({ id: 'd', nome: 'Pernil', tipo: 'sp' }), prato({ id: 'e', nome: 'Suco', tipo: 'preju', resumo: { sobrou: -9, media: -9, pior: 'cardapio', melhor: 'cardapio' }, lugares: [no('cardapio', -9)], sugestao: { lugar: 'cardapio', porque: 'promocao' } }),
    ];
    const linha = (como, id) => dito(l.linhaDoPedido({ como, prato: id }, { pratos, textos: NOMES, hoje: HOJE }));
    assert.deepEqual(linha('prejuizo', 'a'), { chave: 'prejuizo a', titulo: 'Escondidinho no iFood', texto: 'De R$ 28,90 para R$ 35,90: volta R$ 352,64 por mês, se vender igual.', prato: 'a' });
    assert.equal(linha('apertou', 'b').texto, 'Carne moída subiu na nota de 29/12/2026. De R$ 28,90 para R$ 35,90: passa a deixar R$ 4,89 em cada um.');
    assert.deepEqual([linha('pouco', 'c').titulo, linha('pouco', 'c').texto], ['Caldo no salão', 'O preço teria de subir demais de uma vez: comece pela ficha técnica.']);
    assert.deepEqual([linha('parado', 'd').titulo, linha('parado', 'd').texto], ['Pernil', 'Deixa R$ 9,17 em cada um, e quase ninguém pede.']);
    assert.equal(linha('prejuizo', 'e').texto, 'A loja perde R$ 0,09 em cada um. É a promoção que tira a sobra: reveja o preço dela em Cadastros › Cardápio.');
    // O prato que saiu da lista entre uma leitura e outra não vira uma linha pela metade.
    assert.equal(linha('prejuizo', 'z'), null);
    const reajuste = (nomes) => l.linhaDoPedido({ como: 'reajuste', quantos: nomes.length, nomes }, { pratos, textos: NOMES, hoje: HOJE });
    assert.deepEqual(reajuste(['A', 'B', 'C', 'D']), { chave: 'reajuste', titulo: '4 produtos não sobem há um ano', texto: 'A, B, C e mais 1.', prato: null });
    assert.deepEqual([reajuste(['A']).titulo, reajuste(['A', 'B']).texto], ['1 produto não sobe há um ano', 'A e B.']);
  });

  await caso('a lista e a gaveta: quanto sobra, onde sobra menos, de onde vem o custo e há quanto tempo não sobe', () => {
    assert.deepEqual([...l.faixaDaSobra(prato()), l.menosOnde(prato(), NOMES)].map(semNbsp), ['R$ 9,28', 'R$ 13,90', 'Menos no iFood']);
    const igual = prato({ lugares: [no('balcao', 900), no('ifood', 900)] });
    assert.deepEqual([l.faixaDaSobra(igual).map(semNbsp), l.menosOnde(igual, NOMES)], [['R$ 9,00'], null]);
    const falta = semCusto({ motivo: 'sem_ficha' });
    assert.deepEqual([l.faixaDaSobra(falta), l.menosOnde(falta, NOMES), l.textoDoCusto(falta)], [[], null, null]);
    assert.deepEqual([...l.situacoesDaLista(true)].sort(), [...l.TIPOS].sort());
    assert.deepEqual(l.situacoesDaLista(false), ['preju', 'custo']);
    assert.deepEqual(Object.keys(l.TOM_DO_TIPO).sort(), [...l.TIPOS].sort());

    const topo = (p) => Object.values(dito(l.topoDoPrato(p, NOMES)));
    assert.deepEqual(topo(prato({ tipo: 'preju', lugares: [no('ifood', -101), no('balcao', 500)] })), ['critico', 'Dá prejuízo no iFood', 'A loja perde R$ 1,01 em cada um.']);
    assert.deepEqual(topo(prato()), ['aviso', 'Vende muito, sobra pouco', 'Sobraram R$ 880,40 em 30 dias.']);
    assert.deepEqual(topo(prato({ tipo: 'sp', vendeu: 0 })), ['info', 'Sobra bem, vende pouco', 'Ninguém pediu em 30 dias.']);
    assert.deepEqual(topo(prato({ tipo: 'sem_tipo', semCorte: 'poucos' })), ['neutro', 'Sobraram R$ 880,40 em 30 dias.', 'O grupo dele tem menos de 3 pratos com o custo: não dá para comparar.']);
    // Com o ajuste dos quatro tipos desligado não há por que explicar.
    assert.equal(topo(prato({ tipo: 'sem_tipo' }))[2], '');
    assert.deepEqual(topo(semCusto({ motivo: 'insumo', nomes: ['Músculo'], ficha: 'Caldo' })), ['aviso', 'Falta o custo', 'Falta o custo de Músculo. Sem o custo, não dá para dizer quanto sobra.']);

    assert.equal(semNbsp(l.textoDoCusto(prato())), 'Custo da ficha hoje: R$ 17,90.');
    assert.equal(semNbsp(l.textoDoCusto(prato({ fonte: 'estoque', lugares: [no('balcao', 1), no('ifood', 1, { conta: contaDe(1, 1850) })] }))), 'Custo do produto no estoque hoje: de R$ 17,90 a R$ 18,50.');
    const causa = (o) => l.textoDaCausa({ itemId: 'i', nome: 'Carne moída', dia: '2026-12-29', pct: 14, ...o }, HOJE);
    assert.deepEqual([causa({}), causa({ certo: true }), causa({ contra: 'custo', pct: 0 }), causa({ contra: 'custo', dia: '2027-01-04' })], [
      'Carne moída subiu 14% na nota de 29/12/2026', 'Carne moída subiu 14% na nota de 29/12/2026 (já conferida)', 'O custo de Carne moída no estoque subiu com a nota de 29/12/2026', 'O custo de Carne moída no estoque subiu 14% com a nota de 04/01',
    ]);
    const nunca = { subiu: null, desde: '2026-11-11', meses: 1, aoMenos: true };
    assert.deepEqual([l.quandoSubiu(prato().preco), l.quandoSubiu(nunca), l.quandoSubiu({ ...nunca, aoMenos: false })], [
      { rotulo: 'Subiu pela última vez em', valor: '06/04/2026' }, { rotulo: 'Não sobe desde', valor: 'pelo menos 11/11/2026' }, { rotulo: 'Não sobe desde', valor: '11/11/2026' },
    ]);
    assert.deepEqual([nunca, prato().preco, { ...nunca, meses: 0 }].map(l.haQuanto), ['1 mês ou mais', '9 meses', 'Menos de 1 mês']);
    assert.deepEqual(['?aba=lucro&prato=p%3Av&loja=x', '?aba=lucro', '?aba=conferir&prato=p', ''].map(l.lerOEndereco), [
      { aba: true, prato: 'p:v' }, { aba: true, prato: null }, { aba: false, prato: null }, { aba: false, prato: null },
    ]);
  });

  await caso('o custo que falta: o que é, onde se preenche, e a tarefa do gerente sem nenhum valor', () => {
    const falta = (motivo, o = {}) => ({ motivo, nomes: [], fichaId: null, ficha: null, ...o });
    const casos = [
      [falta('sem_ficha'), 'Falta a ficha técnica', '/produtos'], [falta('ficha_vazia', { ficha: 'Massa' }), 'A ficha técnica está vazia', '/fichas?busca=Massa'],
      [falta('insumo', { nomes: ['Músculo', 'Alho'], ficha: 'Caldo & cia' }), 'Falta o custo de Músculo e Alho', '/fichas?busca=Caldo%20%26%20cia'], [falta('insumo', { nomes: ['Refri'] }), 'Falta o custo de Refri', '/operacao?aba=produtos'],
      [falta('combo', { nomes: ['Batata'] }), 'Falta o custo de Batata, que vai no combo', '/produtos'], [falta('zerado'), 'O custo está em zero', '/produtos'],
    ];
    for (const [f, texto, href] of casos) assert.deepEqual([l.oQueFalta(f), l.ondePreencher(f).href], [texto, href]);
    const ficha = (f) => l.textoDaTarefa({ tipo: 'ficha', prato: 'p', produtoId: 'p', nome: 'Caldo', falta: f }, HOJE);
    assert.deepEqual([ficha(falta('insumo', { nomes: ['Músculo'], ficha: 'Caldo' })), ficha(falta('sem_ficha'))], [
      { chave: 'ficha p', titulo: 'Completar a ficha: Caldo', texto: 'Falta o custo de Músculo.' }, { chave: 'ficha p', titulo: 'Completar o cadastro: Caldo', texto: 'Falta a ficha técnica.' },
    ]);
    const nota = (subiuPct) => l.textoDaTarefa({ tipo: 'nota', itemId: 'i', insumo: 'Carne moída', dia: '2026-12-29', subiuPct }, HOJE);
    assert.deepEqual(nota(14), { chave: 'nota i 2026-12-29', titulo: 'Conferir Carne moída na nota de 29/12/2026', texto: 'O preço subiu 14% de uma nota para a outra.' });
    assert.equal(nota(null).texto, 'Confira o preço e a quantidade dessa nota.');
  });

  await caso('a prévia: o que muda no lugar, nos outros, e o que se avisa antes do PIN', () => {
    const c = (sobra) => ({ preco: 1, custo: 1, taxa: 1, imposto: 1, entrega: 1, sobra });
    const plano = (o = {}) => ({ prato: 'p', nome: 'Escondidinho', efeitos: [{ lugar: 'ifood', de: 2890, para: 3590, antes: c(-62), depois: c(489), volta: 35264 }], volta: 35264, naPromocao: false, soNoRegem: [], gravar: [gravacoes[0]], ...o });
    assert.deepEqual(dito(l.linhasDaPrevia(plano(), 'ifood', NOMES)), [
      { rotulo: 'Hoje', valor: 'R$ 28,90, e perde R$ 0,62' }, { rotulo: 'Passa a deixar', valor: 'R$ 4,89 em cada um' }, { rotulo: 'Se vender igual', valor: 'Volta R$ 352,64 por mês' }, { rotulo: 'Nos outros lugares', valor: 'Não muda' },
    ]);
    const balcao = plano({ efeitos: [{ lugar: 'balcao', de: 1200, para: 1100, antes: c(300), depois: c(-5), volta: 0 }, { lugar: 'cardapio', de: 1200, para: 1100, antes: c(1), depois: c(1), volta: 0 }], volta: -2400 });
    assert.deepEqual(dito(l.linhasDaPrevia(balcao, 'balcao', NOMES)), [
      { rotulo: 'Hoje', valor: 'R$ 12,00, e sobra R$ 3,00' }, { rotulo: 'Continua perdendo', valor: 'R$ 0,05 em cada um' }, { rotulo: 'Se vender igual', valor: 'Perde R$ 24,00 por mês' },
      { rotulo: 'Nos outros lugares', valor: 'No cardápio digital, de R$ 12,00 para R$ 11,00' },
    ]);
    // Sem o custo não há conta: diz o preço, e só.
    assert.deepEqual(dito(l.linhasDaPrevia(plano({ efeitos: [{ lugar: 'ifood', de: 2890, para: 3590, antes: null, depois: null, volta: null }], volta: null }), 'ifood', NOMES)), [{ rotulo: 'Hoje', valor: 'R$ 28,90' }, { rotulo: 'Nos outros lugares', valor: 'Não muda' }]);
    assert.equal(l.textoDaVolta(0), 'Não muda nada no mês: ninguém pediu em 30 dias');

    assert.deepEqual(l.avisosDaPrevia([plano()], NOMES, ['o totem', 'a TV']), []);
    const doBalcao = plano({ nome: 'Suco', naPromocao: true, soNoRegem: ['99food'], gravar: [{ prato: 'p', lugar: 'balcao', de: 1, para: 2 }] });
    assert.deepEqual(l.avisosDaPrevia([doBalcao], NOMES, ['o totem', 'a TV']), [
      'Suco: está em promoção no cardápio digital, e o cliente continua pagando o preço dela.', 'Suco: o preço na 99 fica só no Regem, porque falta o código PDV ou a marca do aplicativo no cadastro.', 'O totem e a TV mostram o preço do balcão, e mudam junto.',
    ]);
    assert.equal(l.avisosDaPrevia([doBalcao], NOMES, ['o totem'])[2], 'O totem mostra o preço do balcão, e muda junto.');

    const g = (lugar, de, para) => ({ prato: 'p', lugar, de, para });
    assert.deepEqual(dito(l.deParaPorLugar([g('99food', 850, 900), g('balcao', 800, 850), g('ifood', 850, 900), g('cardapio', null, 800)], NOMES)), [
      'No salão: de R$ 8,00 para R$ 8,50', 'No cardápio digital: de igual ao balcão para R$ 8,00', 'No iFood e na 99: de R$ 8,50 para R$ 9,00',
    ]);
  });

  await caso('a mesma lista repete a chave do toque; outra lista ganha uma nova', () => {
    let n = 0;
    const nova = () => `chave-${++n}`;
    const primeira = l.chaveDaLista(null, gravacoes, nova);
    assert.equal(l.chaveDaLista(primeira, [...gravacoes].reverse(), nova), primeira);
    const outra = l.chaveDaLista(primeira, [{ ...gravacoes[0], para: 3690 }, gravacoes[1]], nova);
    assert.deepEqual([primeira.chave, outra.chave, n], ['chave-1', 'chave-2', 2]);
    // O preço que a pessoa viu também conta: mudou o "de", é outro pedido.
    assert.notEqual(l.chaveDaLista(primeira, [{ ...gravacoes[0], de: 2990 }, gravacoes[1]], nova).chave, primeira.chave);
    assert.equal(l.quantosPratos([...gravacoes, { prato: 'p' }]), 2);
  });

  await caso('a recusa traz o preço de agora; fora do formato, nada', () => {
    const agora = [{ prato: 'p', nome: 'Escondidinho', lugar: 'ifood', agora: 3090 }, { prato: 'q', nome: 'Suco', lugar: 'cardapio', agora: null, porque: 'x' }];
    assert.deepEqual(l.precosDaRecusa(agora).map((p) => semNbsp(l.comoEstaAgora(p, NOMES))), ['Escondidinho no iFood: agora R$ 30,90', 'Suco no cardápio digital: agora igual ao balcão']);
    for (const torto of [undefined, null, 'x', {}, [null, 1, { nome: 'A' }, { ...agora[0], lugar: 'outro' }, { ...agora[0], agora: '3090' }]]) assert.deepEqual(l.precosDaRecusa(torto), []);
  });

  await caso('depois de mudar: o que já vale, o que cada aplicativo fez, e em que loja ele recusou', () => {
    const visto = (prato_, lugar, como, o = {}) => ({ prato: prato_, nome: prato_, lugar, de: 1, para: 2, volta: 'da', porque: null, aplicativo: como && { como, frase: null, lojas: [], ...o } });
    assert.deepEqual([['ifood'], ['balcao', 'cardapio', 'ifood']].map((ls) => l.noRegem(ls.map((lugar) => ({ lugar })), NOMES)), ['No Regem, já está guardado.', 'No salão e no cardápio digital, já vale.']);
    const um = (como, o) => l.nosAplicativos([visto('A', 'ifood', como, o)], NOMES)[0].linhas;
    assert.deepEqual(um('indo'), [{ tom: 'info', texto: 'O preço novo está indo ao iFood.' }]);
    assert.deepEqual(um('foi'), [{ tom: 'ok', texto: 'O iFood já tem o preço novo.' }]);
    assert.deepEqual(um('nao_foi', { frase: 'O iFood não tem um item com o código deste produto.' }), [{ tom: 'critico', texto: 'O iFood não tem um item com o código deste produto.' }]);
    assert.deepEqual(um('nao_foi'), [{ tom: 'critico', texto: 'O iFood não aceitou o preço.' }]);
    const lojas = [{ loja: 'Centro', como: 'foi', frase: null }, { loja: 'Norte', como: 'nao_foi', frase: 'Sem o código.' }];
    assert.deepEqual(um('nao_foi', { frase: 'Sem o código.', lojas }), [{ tom: 'critico', texto: 'Norte: Sem o código.' }]);
    const varios = [visto('A', 'ifood', 'foi'), visto('B', 'ifood', 'foi'), visto('C', 'ifood', 'indo'), visto('D', 'ifood', 'nao_foi', { frase: 'Recusou.' }), visto('E', '99food', 'so_no_regem', { frase: 'Sem código.' }), visto('F', 'balcao', null)];
    assert.deepEqual(l.nosAplicativos(varios, NOMES), [
      { app: 'ifood', nome: 'iFood', linhas: [{ tom: 'ok', texto: '2 preços novos já estão lá.' }, { tom: 'info', texto: '1 preço está a caminho.' }, { tom: 'critico', texto: 'D. Recusou.' }] },
      { app: '99food', nome: '99', linhas: [{ tom: 'aviso', texto: 'Sem código.' }] },
    ]);
    assert.deepEqual([l.temIndo({ precos: varios }), l.temIndo({ precos: varios.slice(0, 2) })], [true, false]);
    assert.deepEqual([l.nomeDaMudanca(varios), l.nomeDaMudanca([varios[0], { ...varios[0], lugar: '99food' }])], ['6 produtos', 'A']);
    assert.deepEqual(l.porPrato([varios[0], varios[1], { ...varios[0], lugar: '99food' }]).map((p) => [p.nome, p.precos.map((x) => x.lugar)]), [['A', ['ifood', '99food']], ['B', ['ifood']]]);
    assert.equal(l.quando('2027-01-05T17:32:00.000Z'), '05/01, 14:32');
  });

  await caso('o reajuste: a inflação com a cidade e o mês, e só os marcados entram na soma', () => {
    const i = { lugar: '3550308', mes: '2026-11', centesimos: 679, nome: 'São Paulo', onde: 'em São Paulo', porque: null };
    assert.equal(l.textoDaInflacao(i), 'Comer fora subiu 6,79% em São Paulo em 12 meses, até novembro de 2026.');
    assert.equal(l.textoDaInflacao({ ...i, onde: 'no país', centesimos: 500, porque: 'sem_indice' }), 'Comer fora subiu 5,00% no país em 12 meses, até novembro de 2026. O IBGE não calcula a inflação da sua cidade. Usei a média do país.');
    const pratos = [{ prato: 'a', volta: 100, gravar: [gravacoes[0], gravacoes[1]] }, { prato: 'b', volta: null, gravar: [gravacoes[0]] }, { prato: 'c', volta: 7, gravar: [] }];
    const m = l.marcados(pratos, new Set(['a', 'b']));
    assert.deepEqual([m.gravar.length, m.quantos, m.volta], [3, 2, 100]);
  });

  console.log(`check:lucro-do-prato: ${quantos()} casos certos.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
