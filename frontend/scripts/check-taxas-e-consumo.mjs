// Confere "VALE E MAQUININHA" e "CONTAS DE CONSUMO" dos dois lados (fases LP3 e LP4; `mockups/regem-lucro-do-prato-e-taxas.html`, LP-9 a LP-13):
// `src/lib/taxas-do-vale.ts`, `src/lib/contas-de-consumo.ts` e o `api-lucro.ts` × `backend/src/modules/lucro-do-prato/taxas` e `/consumo`.
//
// 1. Os campos de cada resposta e quais podem vir vazios (V74, ERR-1919), o corpo exato de cada envio (V100, V158), as rotas e as situações.
// 2. As frases e as contas pequenas que a tela faz sozinha: o topo da gaveta, a regra do vale, os filtros, a planilha da prova.
// 3. O mesmo das contas de consumo, com o item do menu que só o servidor liga (V65) e o texto de cada ação na Auditoria.
// Uso: npm run check:taxas-e-consumo
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { camposDe, contador, dtosDe, emJs, rotasDe, semNbsp, textos, tiposDe } from './tipos-dos-dois-lados.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const lib = join(aqui, '..', 'src', 'lib');
const modulos = join(aqui, '..', '..', 'backend', 'src', 'modules');
const porta = join(modulos, 'lucro-do-prato');
const tmp = mkdtempSync(join(tmpdir(), 'check-taxas-e-consumo-'));
const { caso, quantos } = contador();
// Na imagem só da tela (Docker) os arquivos do servidor não estão aqui. No GitHub o repositório vem inteiro: ali a falta é erro.
const temServidor = existsSync(modulos) || !!process.env.CI;
const dosDoisLados = (nome, conferir) => (temServidor ? caso(nome, conferir) : console.log(`  · sem o servidor nesta pasta, não conferi: ${nome}`));
const dito = (x) => JSON.parse(semNbsp(JSON.stringify(x)));

try {
  const LIBS = ['conciliacao', 'envio-ao-fornecedor', 'gorjeta', 'hoje-na-loja', 'valor-digitado', 'lucro-do-prato', 'taxas-do-vale', 'contas-de-consumo', 'api-lucro', 'auditoria-lucro'];
  const doisPontos = new RegExp(`from '\\./(${LIBS.join('|')})'`, 'g');
  writeFileSync(
    join(tmp, 'api-de-mentira.mjs'),
    `export class ApiError extends Error { constructor(o) { super(o.message); Object.assign(this, o); } }
export const chamadas = [];
const chamar = (metodo) => (caminho, corpo) => { chamadas.push({ metodo, caminho, corpo }); return Promise.resolve({}); };
export const api = { get: chamar('GET'), post: chamar('POST'), put: chamar('PUT'), mandarFoto: chamar('POST') };`,
  );
  for (const nome of LIBS)
    writeFileSync(join(tmp, `${nome}.mjs`), emJs(readFileSync(join(lib, `${nome}.ts`), 'utf8')).replace(doisPontos, "from './$1.mjs'").replace(/from '\.\/api'/, "from './api-de-mentira.mjs'"));
  const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
  const v = await abrir('taxas-do-vale');
  const { apiTaxasDoVale, apiConsumo, lerConsumoDisponivel } = await abrir('api-lucro');
  const { chamadas } = await abrir('api-de-mentira');

  /** Chama e devolve a única chamada feita, já conferida contra as rotas da porta. */
  const espia = (rotas) => {
    const usadas = new Set();
    return {
      usadas,
      chamou: async (fazer) => {
        chamadas.length = 0;
        await fazer();
        assert.equal(chamadas.length, 1);
        const [{ metodo, caminho, corpo }] = chamadas;
        const rota = `${metodo} ${caminho.split('?')[0]}`;
        assert.ok(rotas.includes(rota), `${rota} não é uma rota da porta`);
        usadas.add(rota);
        return { caminho, corpo };
      },
    };
  };

  // ── 1. o vale: a tela e a porta falam da mesma coisa ──

  await dosDoisLados('vale e maquininha: cada resposta tem os mesmos campos, e os mesmos podem vir nulos', () => {
    const daTela = tiposDe(join(lib, 'taxas-do-vale.ts'), join(lib, 'envio-ao-fornecedor.ts'));
    const naPorta = tiposDe(
      ...['tela-das-taxas', 'norma-do-vale', 'vales.leitura', 'perguntas.service', 'taxas.service'].map((a) => join(porta, 'taxas', `${a}.ts`)),
      join(porta, 'vale-da-lei.ts'), join(porta, 'maquininha-e-mercado.ts'),
      ...['envio.ts', 'envio.telas.ts'].map((a) => join(modulos, 'compras-prontas', 'envio', a)),
    );
    for (const nome of ['TelaDasTaxas', 'TaxasDoGerente', 'EsperaDaLeitura', 'ParaCopiar', 'ParaMandar', 'LinhaDaProva']) assert.deepEqual(camposDe(daTela, nome), camposDe(naPorta, nome), nome);
    // A comparação abriu os tipos até o fundo: sem isto, dois nomes iguais passariam sem ninguém olhar dentro.
    const tela = camposDe(daTela, 'TelaDasTaxas');
    for (const f of ['.vales[].pergunta.envio?.respostas[].alertas[]', '.vales[].demora?.pagoEm', '.vales[].outras[].centavos', '.norma?.limite?.tetoCentesimos', '.maquininha[].mediaCentesimos', '.antecipacoes[].taxaCentesimos?'])
      assert.ok(tela.includes(f), `${f} em ${tela}`);
    for (const nome of ['SituacaoDaNorma', 'SituacaoDaPergunta']) assert.deepEqual(textos(daTela.get(nome)), textos(naPorta.get(nome)), nome);
    assert.deepEqual(textos(daTela.get('SituacaoDoVale')), [...textos(naPorta.get('SituacaoDoVale')), 'sem_norma']);
    assert.deepEqual([...v.SITUACOES_DO_VALE], textos(daTela.get('SituacaoDoVale')));
  });

  const ALVO = { loja: 'l', mes: '2026-12', operadora: 'Vale Sol' };
  await dosDoisLados('vale e maquininha: cada envio leva só os campos que a porta lê, no endereço dela', async () => {
    const rotas = [...rotasDe(join(porta, 'taxas', 'taxas.controller.ts'), '/lucro-do-prato/taxas'), 'GET /lucro-do-prato/taxas'];
    const { usadas, chamou } = espia(rotas);
    const camposDoDto = dtosDe(join(porta, 'dto', 'taxas.dto.ts'));
    assert.equal((await chamou(() => apiTaxasDoVale.tela({ mes: null, loja: '' }))).caminho, '/lucro-do-prato/taxas');
    assert.equal((await chamou(() => apiTaxasDoVale.tela({ mes: '2026-12', loja: 'l' }))).caminho, '/lucro-do-prato/taxas?mes=2026-12&loja=l');
    assert.deepEqual(camposDoDto('ConsultaDasTaxasDto'), ['loja', 'mes']);
    assert.equal((await chamou(() => apiTaxasDoVale.prova({ ...ALVO, outra: 1 }))).caminho, '/lucro-do-prato/taxas/prova?loja=l&mes=2026-12&operadora=Vale%20Sol');
    assert.deepEqual((await chamou(() => apiTaxasDoVale.previa({ ...ALVO, outra: 1 }))).corpo, ALVO);
    assert.deepEqual(camposDoDto('DaOperadoraDto'), Object.keys(ALVO).sort());
    assert.deepEqual((await chamou(() => apiTaxasDoVale.resolver('x', 'e', false))).corpo, { envioId: 'e', recebeu: false });
    assert.deepEqual(camposDoDto('ResolverDaPerguntaDto'), ['envioId', 'recebeu']);
    assert.deepEqual((await chamou(() => apiTaxasDoVale.desfecho('x', null))).corpo, { desfecho: null });
    assert.deepEqual(camposDoDto('DesfechoDaPerguntaDto'), ['desfecho']);
    assert.deepEqual((await chamou(() => apiTaxasDoVale.porFora('x'))).corpo, {});
    // O corpo de mandar é o das compras, conferido no `check:compras-prontas`: aqui, só o endereço.
    const corpo = { enviar: 'enviar 7', itens: [], tentativa: 't' };
    assert.deepEqual((await chamou(() => apiTaxasDoVale.enviar('x', corpo))).corpo, corpo);
    await chamou(apiTaxasDoVale.pin);
    assert.deepEqual(rotas.filter((r) => !usadas.has(r)), [], 'rota da porta que ninguém chama');
  });

  // ── 2. as frases do vale ──

  const HOJE = '2027-01-05';
  const norma = (o = {}) => ({ situacao: 'hoje', limite: { tetoCentesimos: 360, prazoDias: 15 }, norma: 'Decreto 12.712/2025', url: 'https://x', observacao: null, lidaEm: HOJE, ...o });
  const pergunta = (situacao = 'aberta', o = {}) => ({ id: 'p', situacao, frase: null, responderAte: null, porFora: false, vista: false, envio: null, ...o });
  const vale = (o = {}) => ({
    chave: 'l:vale sol', unidadeId: 'l', loja: 'Loja Centro', operadora: 'Vale Sol', vendas: 96, vendeuCentavos: 842000, taxaCentesimos: 510, cobrouCentavos: 45932, outras: [{ rotulo: 'Anuidade', centavos: 2990 }],
    demora: { dias: 14, vendaEm: '2026-12-01', pagoEm: '2026-12-15', marcado: false }, podiaCentavos: 30312, aMaisCentavos: 15620, passouDoPrazo: false, situacao: 'taxa', naoPede: null, pergunta: pergunta(), ...o,
  });

  await caso('o topo da gaveta diz o número e de quando é a leitura da norma, sem dizer que a operadora errou', () => {
    assert.deepEqual(dito(v.topoDoVale(vale(), norma(), HOJE)), { tom: 'critico', titulo: 'Cobrou R$ 156,20 a mais', texto: 'A DMS leu a norma em 05/01.' });
    assert.equal(v.topoDoVale(vale({ passouDoPrazo: true, demora: { ...vale().demora, dias: 22 } }), norma(), HOJE).texto, 'E levou 22 dias para pagar. A DMS leu a norma em 05/01.');
    assert.deepEqual(v.topoDoVale(vale({ situacao: 'prazo', demora: { ...vale().demora, dias: 22 } }), norma({ lidaEm: '2026-12-29' }), HOJE), { tom: 'aviso', titulo: 'Pagou depois do prazo', texto: 'Levou 22 dias. O limite é 15. A DMS leu a norma em 29/12/2026.' });
    assert.equal(v.topoDoVale(vale({ situacao: 'certo' }), norma(), HOJE).tom, 'ok');
    // Sem a norma, nada se compara: nem o vale que passou do limite de antes.
    assert.deepEqual(v.topoDoVale(vale({ situacao: 'sem_norma' }), norma({ situacao: 'desligada', limite: null, lidaEm: null }), HOJE), { tom: 'info', titulo: 'Sem comparar com o limite', texto: 'A DMS parou de usar o limite do vale.' });
    const ditas = ['taxa', 'prazo', 'certo', 'sem_norma'].map((situacao) => JSON.stringify(v.topoDoVale(vale({ situacao }), norma(), HOJE))).join(' ');
    assert.doesNotMatch(ditas, /descumpr|irregular|infra|ilega|dentro da lei/i);
  });

  await caso('a regra do vale: lida hoje, noutro dia, nunca lida e desligada', () => {
    const [hoje, outro, nunca, fora] = [norma(), norma({ situacao: 'outro_dia', lidaEm: '2026-12-29' }), norma({ situacao: 'sem_leitura', limite: null, lidaEm: null }), norma({ situacao: 'desligada', limite: null, lidaEm: null })].map((n) => v.regraDoVale(n, HOJE));
    assert.deepEqual(hoje.linhas, [['Situação', 'Vale, para todas as operadoras'], ['O limite', 'Taxa de até 3,6%, sem outra cobrança, e o dinheiro em até 15 dias corridos'], ['Lida pela DMS em', '05/01/2027']]);
    assert.match(hoje.depois, /para de comparar e avisa você/);
    assert.match(outro.depois, /alguém da DMS lê a norma de novo no mesmo dia/);
    assert.deepEqual([nunca.linhas, fora.linhas], [[['Situação', 'A DMS ainda não leu a norma']], [['Situação', 'A DMS parou de usar este limite']]]);
    assert.match(fora.depois, /a comparação volta sozinha/);
  });

  await caso('quem pode ser perguntado, e quando a pessoa conta no que deu', () => {
    assert.deepEqual(['aberta', 'esperando', 'nao_saiu', 'saindo', 'nao_sei', 'mandada', 'respondida', 'sem_resposta', 'resolveu', 'nao_resolveu'].map((s) => [v.podePerguntar(vale({ pergunta: pergunta(s) })), v.faltaODesfecho(pergunta(s))]), [
      [true, false], [true, false], [true, false], [false, false], [false, false], [false, true], [false, true], [false, true], [false, false], [false, false],
    ]);
    // Abaixo do mínimo do ajuste sai da lista do que pede, e a pessoa ainda pode abrir.
    assert.deepEqual([vale({ naoPede: 'pouco' }), vale({ situacao: 'certo', naoPede: 'certo' }), vale({ situacao: 'sem_norma' })].map(v.podePerguntar), [true, false, false]);
  });

  await caso('a busca acha sem acento, pela operadora e pela loja, e a contagem é a do que a busca deixou', () => {
    const vales = [vale(), vale({ chave: 'b', operadora: 'Vale Água', situacao: 'prazo', loja: 'Loja Norte' }), vale({ chave: 'c', operadora: 'Vale Lua', situacao: 'certo' })];
    const { base, vistos } = v.filtrarVales(vales, { busca: ' AGUA ', situacao: 'todas' });
    assert.deepEqual([base.length, vistos[0].chave], [1, 'b']);
    assert.deepEqual([v.filtrarVales(vales, { busca: 'centro', situacao: 'certo' })].map((x) => [x.base.length, x.vistos.length]), [[2, 1]]);
  });

  await caso('a planilha da prova: uma linha por venda, ou por lote, e o nome sem acento', () => {
    const linha = { dia: '2026-12-01', ate: null, pedido: '123', valorCentavos: 8900, taxaCentavos: 454, caiuEm: '2026-12-15' };
    const p = { loja: 'Loja Centro', operadora: 'Vale Água & Sol', mes: '2026-12', linhas: [linha, { ...linha, pedido: null, caiuEm: null }], porLote: false, temMais: false };
    assert.deepEqual(v.planilhaDaProva(p), {
      nome: 'vale-vale-agua-sol-2026-12',
      linhas: [
        { 'Dia da venda': '01/12/2026', 'Nº da venda': '123', 'Valor (R$)': '89,00', 'Taxa (R$)': '4,54', 'Caiu em': '15/12/2026' },
        { 'Dia da venda': '01/12/2026', 'Nº da venda': '', 'Valor (R$)': '89,00', 'Taxa (R$)': '4,54', 'Caiu em': '' },
      ],
    });
    assert.deepEqual(Object.keys(v.planilhaDaProva({ ...p, porLote: true }).linhas[0]), ['Vendas de', 'Vendas até', 'Valor (R$)', 'Taxa (R$)', 'Caiu em']);
  });

  await caso('sem vale na lista, a tela diz por quê, e oferece o último mês que tem', () => {
    const t = { semVales: 'sem_relatorio', mes: '2026-12', hoje: HOJE, ultimoMes: '2026-10' };
    assert.deepEqual(v.semOsVales(t), { titulo: 'Nenhum relatório de vale em dezembro de 2026', texto: 'O último que chegou é o de outubro de 2026.', verMes: '2026-10' });
    assert.equal(v.semOsVales({ ...t, ultimoMes: null }).verMes, null);
    assert.equal(v.semOsVales({ ...t, ultimoMes: '2026-12' }).verMes, null);
    assert.match(v.semOsVales({ ...t, semVales: 'desligado' }).texto, /Ajustes/);
    assert.equal(v.semOsVales({ ...t, semVales: null }), null);
  });

  await caso('a maquininha: só o que passou da média entra na soma', () => {
    const m = (situacao, diferencaCentavos) => ({ situacao, diferencaCentavos });
    assert.equal(v.acimaDaMedia([m('acima', 40474), m('na_media', 120), m('abaixo', -900)]), 40474);
  });

  // ── 3. as contas de consumo ──

  const k = await abrir('contas-de-consumo');
  const consumo = join(porta, 'consumo');

  await dosDoisLados('consumo: cada resposta tem os mesmos campos, e os mesmos podem vir nulos', () => {
    const daTela = tiposDe(join(lib, 'contas-de-consumo.ts'));
    const naPorta = tiposDe(join(consumo, 'tela-do-consumo.ts'), join(consumo, 'relogio-foto.service.ts'), join(porta, 'partes-da-conta.ts'), join(porta, 'relogio-da-agua.ts'));
    for (const nome of ['TelaDoConsumo', 'ContaNaTela', 'PedacosDaLuz', 'ParteDaDiferenca', 'RelogioNaTela', 'LeituraNaTela', 'AguaDaNoite', 'InternetNaTela', 'QuedasDoMes', 'PedeNoConsumo', 'FotoLida'])
      assert.deepEqual(camposDe(daTela, nome), camposDe(naPorta, nome), nome);
    const tela = camposDe(daTela, 'TelaDoConsumo');
    for (const f of ['.contas[].porQue?.partes[].centavos', '.contas[].luz?.antes?.bandeiraCor?', '.contas[].branca?.brancaCentavos', '.relogios[].agua?.litros', '.internet[].meses[].quedas[].duracao', '.internet[].contrato?.avisarEm?', '.ajuste?.aguaSemanal'])
      assert.ok(tela.includes(f), `${f} em ${tela}`);
    for (const nome of ['SituacaoDaConta', 'ChaveDaParte', 'FaltaParaSeparar']) assert.deepEqual(textos(daTela.get(nome)), textos(naPorta.get(nome)), nome);
  });

  await dosDoisLados('consumo: cada envio leva só os campos que a porta lê, no endereço dela', async () => {
    const BASE = '/lucro-do-prato/consumo';
    const rotas = [...rotasDe(join(consumo, 'consumo.controller.ts'), BASE), `GET ${BASE}`];
    const { usadas, chamou } = espia(rotas);
    const camposDoDto = dtosDe(join(porta, 'dto', 'consumo.dto.ts'));
    await chamou(lerConsumoDisponivel);
    assert.equal((await chamou(() => apiConsumo.tela(''))).caminho, BASE);
    assert.equal((await chamou(() => apiConsumo.tela('l'))).caminho, `${BASE}?loja=l`);
    assert.deepEqual(camposDoDto('ConsultaDoConsumoDto'), ['loja']);
    assert.deepEqual((await chamou(() => apiConsumo.iluminacao('l', '2026-12', null))).corpo, { loja: 'l', mes: '2026-12', centavos: null });
    assert.deepEqual(camposDoDto('IluminacaoDto'), ['centavos', 'loja', 'mes']);
    const contrato = { loja: 'l', mensalCentavos: 18990, fidelidadeAte: '2027-03-06', versao: 0 };
    assert.deepEqual((await chamou(() => apiConsumo.internet({ ...contrato, outra: 1 }))).corpo, contrato);
    assert.deepEqual(camposDoDto('InternetDto'), Object.keys(contrato).sort());
    assert.deepEqual((await chamou(() => apiConsumo.pedirFotos('l'))).corpo, { loja: 'l' });
    assert.deepEqual(camposDoDto('PedirRelogioDto'), ['loja']);
    assert.equal((await chamou(() => apiConsumo.foto('x', { name: 'a.jpg' }))).caminho, `${BASE}/relogio/x/foto`);
    for (const qual of ['fechou', 'abriu']) assert.deepEqual((await chamou(() => apiConsumo.numero('x', qual, '1.284,60', 2))).corpo, { numero: '1.284,60', versao: 2 });
    assert.deepEqual(camposDoDto('LeituraDoRelogioDto'), ['numero', 'versao']);
    for (const qual of ['cancelar', 'resolver']) assert.deepEqual((await chamou(() => apiConsumo[qual]('x', 3))).corpo, { versao: 3 });
    assert.deepEqual(camposDoDto('VersaoDoRelogioDto'), ['versao']);
    assert.deepEqual(rotas.filter((r) => !usadas.has(r)), [], 'rota da porta que ninguém chama');
  });

  await dosDoisLados('consumo: o gerente sem "financeiro" chega pelo item que só o servidor liga, e a Auditoria tem o nome de cada ação', async () => {
    const ler = (...onde) => readFileSync(join(...onde), 'utf8');
    const app = join(aqui, '..', 'src');
    assert.match(ler(app, 'components', 'app-shell', 'shell.tsx'), /href: '\/financeiro\?consumo=contas', label: 'Contas de consumo',.*soGestao: true, soNuvem: true, soLigado: 'contas_consumo'/);
    assert.match(ler(modulos, 'modulo', 'modulo.service.ts'), /lucroDoPratoLigado\(\)\) out\.contas_consumo = true/);
    assert.match(ler(app, 'app', 'financeiro', 'page.tsx'), /const CONSUMO = \{ valor: 'consumo', label: 'Contas de consumo' \}/);
    const { ACOES_DO_LUCRO } = await abrir('auditoria-lucro');
    const dosServicos = ['consumo/consumo.service.ts', 'consumo/relogio.service.ts', 'taxas/perguntas.service.ts', 'custo-que-mudou.service.ts', 'lucro-ajustes.service.ts', 'lucro-do-prato.service.ts', 'lucro-pin.service.ts'].map((a) => ler(porta, a)).join('\n') + ler(porta, 'lucro.comum.ts') + ler(modulos, 'mister', 'mister-aprovacao.service.ts');
    for (const acao of Object.keys(ACOES_DO_LUCRO)) assert.ok(dosServicos.includes(`'${acao.replace(/^so_presidente_/, '')}'`), `o servidor não grava ${acao}`);
    for (const [, acao] of dosServicos.matchAll(/naAuditoria\(u, '(\w+)'/g)) assert.ok(ACOES_DO_LUCRO[acao], `${acao} sem texto na Auditoria`);
    assert.match(ler(app, 'app', 'auditoria', 'page.tsx'), /\.\.\.ACOES_DO_LUCRO/);
  });

  const medida = (o = {}) => ({ mes: '2026-12', nome: 'Dezembro de 2026', dias: 31, consumo: '4.820 kWh', porDia: '155,5 kWh', centavos: 565993, ...o });
  const luz = (o = {}) => ({
    chave: 'c:luz', unidadeId: 'c', loja: 'Loja Centro', tipo: 'luz', nome: 'Luz', agora: medida(), antes: medida({ mes: '2025-12', nome: 'Dezembro de 2025', dias: 30, consumo: '4.610 kWh', porDia: '153,7 kWh', centavos: 501890 }),
    mudouDecimos: 12, situacao: 'normal', antiga: false, texto: 'Foi mais o reajuste do que o consumo.', vendaPct: 4, papelId: 'p',
    porQue: { diferencaCentavos: 64103, partes: [{ chave: 'reajuste', centavos: 26510 }, { chave: 'consumo', centavos: 19278 }, { chave: 'bandeira', centavos: 12822 }, { chave: 'iluminacao', centavos: 5493 }], falta: [] },
    luz: { agora: { energiaCentavos: 468986, bandeiraCentavos: 21512, bandeiraCor: 'vermelha_1', iluminacaoCentavos: 75000 }, antes: { energiaCentavos: 423198, bandeiraCentavos: null, bandeiraCor: 'amarela', iluminacaoCentavos: 0 } },
    branca: { hojeCentavos: 468986, brancaCentavos: 503222, diferencaCentavos: 34236 }, ...o,
  });

  await caso('a conta: o topo, as partes com o nome de cada uma e o que não veio, que nunca vira zero', () => {
    assert.deepEqual(dito(k.topoDaConta(luz())), { tom: 'info', titulo: 'Subiu R$ 641,03', texto: 'O consumo por dia subiu 1,2%. Contra dezembro de 2025.' });
    assert.deepEqual(dito(k.linhasDoPorQue(luz())).map((p) => [p.titulo, p.centavos]), [['Reajuste da distribuidora', 26510], ['Consumo', 19278], ['Bandeira', 12822], ['Iluminação da rua', 5493]]);
    assert.equal(k.linhasDoPorQue(luz())[2].texto, 'De amarela para vermelha 1.');
    const semSeparar = luz({ porQue: { diferencaCentavos: 100, partes: [{ chave: 'separar', centavos: 100 }], falta: ['iluminacao', 'bandeira'] } });
    assert.equal(k.linhasDoPorQue(semSeparar)[0].texto, 'Falta a iluminação da rua dos dois meses e o valor da bandeira, que uma das contas não trouxe.');
    const linhas = dito(k.linhasDaConta(luz()));
    assert.deepEqual(linhas.map((x) => x.oQue), ['Consumo', 'Dias', 'Por dia', 'Energia', 'Bandeira', 'Iluminação da rua', 'Total']);
    assert.deepEqual([linhas[4].antes, linhas[5].antes, linhas[5].agora], ['Não veio na conta, amarela', 'R$ 0,00', 'R$ 750,00']);
    assert.equal(dito(k.linhasDaConta(luz({ luz: { agora: { ...luz().luz.agora, iluminacaoCentavos: null, energiaCentavos: null }, antes: null } }))).find((x) => x.oQue === 'Iluminação da rua').agora, 'Falta dizer');
  });

  await caso('o gerente: sem os valores, a conta fala do consumo, e nenhuma linha diz reais', () => {
    const semReais = (m) => ({ ...m, centavos: null });
    const c = luz({ agora: semReais(luz().agora), antes: semReais(luz().antes), porQue: null, luz: null, branca: null, vendaPct: null });
    assert.deepEqual(k.topoDaConta(c), { tom: 'info', titulo: 'O consumo por dia subiu 1,2%', texto: 'Contra dezembro de 2025.' });
    assert.deepEqual([k.linhasDoPorQue(c), k.linhasDaConta(c).map((x) => x.oQue)], [[], ['Consumo', 'Dias', 'Por dia']]);
    assert.doesNotMatch(JSON.stringify([k.topoDaConta(c), k.linhasDaConta(c), k.oQueDaParaFazer(c)]), /R\$/);
  });

  const semInternet = { unidadeId: 'c', loja: 'Loja Centro', temServidor: true, semSinalDesde: null, contrato: null, meses: [], proposta: null };
  await caso('a lista: uma linha por conta de cada loja, a que não chegou sem botão, e a internet sempre', () => {
    const linhas = k.linhasDoConsumo({ hoje: HOJE, contas: [luz()], naoChegaram: [{ unidadeId: 'n', loja: 'Loja Norte', nome: 'Luz', esperada: '2026-12-28' }], internet: [semInternet, { ...semInternet, unidadeId: 'n', loja: 'Loja Norte' }] });
    assert.deepEqual(linhas.map((x) => [x.loja, x.nome, x.situacao.rotulo, x.abre?.qual ?? null]), [
      ['Loja Centro', 'Luz', 'Normal', 'conta'], ['Loja Centro', 'Internet', 'Sem somar', 'internet'], ['Loja Norte', 'Luz', 'Não chegou', null], ['Loja Norte', 'Internet', 'Sem somar', 'internet'],
    ]);
    assert.equal(linhas[2].texto, 'Costuma chegar até 28/12/2026.');
  });

  const mes = (o = {}) => ({ mes: '2026-12', nome: 'Dezembro de 2026', quedas: [], minutos: 0, total: '0 min', descontoCentavos: null, foraDaConta: 0, ...o });
  await caso('a internet: sem sinal, com queda, sem o servidor e sem nenhuma, cada uma com a sua frase', () => {
    const queda = { id: 'q', caiuEm: '2026-12-12T23:10:00.000Z', voltouEm: '2026-12-13T01:20:00.000Z', duracao: '2h10' };
    const dizer = (o) => k.resumoDaInternet({ ...semInternet, meses: [mes({ mes: '2027-01', nome: 'Janeiro de 2027' }), mes()], ...o }, HOJE);
    assert.deepEqual(dizer({}), { texto: 'Nenhuma queda desde o começo de dezembro de 2026.', situacao: { rotulo: 'Normal', tom: 'ok' } });
    assert.equal(dizer({ meses: [mes(), mes({ quedas: [queda], total: '2h10' })] }).texto, '1 queda em dezembro de 2026, 2h10 no total.');
    assert.equal(dizer({ temServidor: false }).situacao.rotulo, 'Sem ver');
    assert.match(dizer({ semSinalDesde: '2027-01-05T13:00:00.000Z' }).texto, /Ainda não dá para saber se é a internet/);
    assert.equal(k.linhaDaQueda(queda), '12/12, 20:10 até 22:20');
    assert.equal(dito(k.contratoGuardado({ mensalCentavos: 18990, fidelidadeAte: '2027-03-06', quem: 'Paulo' }, HOJE)), 'Guardado por Paulo: R$ 189,90 por mês, fidelidade até 06/03.');
  });

  const relogio = (o = {}) => ({
    id: 'r', versao: 1, unidadeId: 'c', loja: 'Loja Centro', motivo: 'conta', porQue: 'x', passo: 'fechar', refazer: false, pedidoEm: '2027-01-04T13:00:00.000Z', fechou: null, abriu: null, agua: null, resolvidoEm: null, resolvidoPor: null, ...o,
  });
  await caso('o relógio da água: cada passo, e "vazamento" nunca como certeza', () => {
    assert.equal(k.resumoDoRelogio(relogio()).titulo, 'Falta a foto de hoje, ao fechar');
    assert.equal(k.resumoDoRelogio(relogio({ passo: 'abrir' })).titulo, 'Falta a foto de amanhã cedo');
    assert.equal(k.resumoDoRelogio(relogio({ refazer: true })).tom, 'aviso');
    const feito = relogio({ passo: 'feito', agua: { litros: 820, oQue: 'correu' } });
    assert.deepEqual(k.resumoDoRelogio(feito), { tom: 'aviso', titulo: 'Correu água com a loja fechada', texto: 'Foram 820 litros. Pode ser vazamento, descarga ou máquina de gelo. Quem confirma é o encanador.' });
    assert.equal(k.resumoDoRelogio({ ...feito, resolvidoEm: '2027-01-05T13:00:00.000Z' }).tom, 'ok');
    assert.equal(k.limparNumero('1.284,60 m³ abc'), '1.284,60');
    // O que a pessoa mandou vale até a tela ler de novo, e a leitura mais nova vence.
    assert.deepEqual([k.comOMaisNovo([relogio()], feito)[0].passo, k.comOMaisNovo([relogio()], { ...feito, versao: 2 })[0].passo, k.comOMaisNovo([], feito).length], ['fechar', 'feito', 1]);
    assert.equal(k.relogioDaLoja([feito, relogio({ id: 's' })], 'c').id, 's');
  });

  await caso('o endereço de um aviso abre a gaveta certa, e o que não existe não abre nada', () => {
    const t = { contas: [luz(), luz({ chave: 'n:luz', unidadeId: 'n' })], relogios: [relogio()], internet: [semInternet] };
    assert.deepEqual(['?consumo=contas', '?consumo=luz', '?consumo=luz&loja=n', '?consumo=agua', '?consumo=relogio&loja=c', '?consumo=relogio&loja=n', '?consumo=internet'].map((q) => k.abrirPeloEndereco(q, t)?.alvo ?? null), [null, 'c:luz', 'n:luz', null, 'c', null, 'c']);
    assert.deepEqual(k.oQueOPedidoAbre({ tipo: 'fotos', alvo: 'r' }, t), { qual: 'relogio', alvo: 'c' });
    assert.equal(k.oQueOPedidoAbre({ tipo: 'nao_chegou', alvo: 'n' }, t), null);
  });

  await caso('o valor digitado: vazio apaga, letra não vale, e o zero é zero', () => {
    assert.deepEqual(['', '189,90', '1.189,90', 'abc', '0', '-3'].map(k.centavosDoCampo), [null, 18990, 118990, undefined, 0, undefined]);
    assert.equal(k.linhaDoHorario({ nome: 'No horário caro', parte: 18, preco: 190 }), 'No horário caro: 18% do consumo, a 1,9 vez o preço de hoje.');
  });

  console.log(`check-taxas-e-consumo: ${quantos()} conferências passaram`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
