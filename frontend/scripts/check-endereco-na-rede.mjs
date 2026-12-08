// Confere o cartão "Endereço na rede" (Configurações › Servidor local) da auditoria do Edge, PDF 345cb252 (07/12/2026), frente I:
// - EDGE-R1-125: sem o IPv4 medido, o nome e a porta da resposta valem (antes: a resposta descartada e a 3001 fixa);
// - EDGE-R1-112: as datas no fuso da LOJA que a resposta traz, com o nome dele (antes: no fuso do navegador);
// - EDGE-R1-109: com a página aberta, o cartão relê e conta a idade da leitura até agora (antes: uma leitura só, "agora" para sempre).
// Uso: npm run check:endereco-na-rede
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-endereco-na-rede-'));
async function carregar(caminho, nome, trocas = []) {
  let js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  for (const [de, para] of trocas) js = js.split(de).join(para);
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}
const fonte = (...p) => readFileSync(join(src, ...p), 'utf8');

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
    console.log('  ✗', nome, '\n     ', e?.message ?? e);
  }
};

try {
  const S = await carregar(join(src, 'lib', 'servidor-local.ts'), 'servidor-local.mjs');
  const R = await carregar(join(src, 'lib', 'endereco-na-rede.ts'), 'endereco-na-rede.mjs', [["from './servidor-local'", "from './servidor-local.mjs'"]]);
  await carregar(join(src, 'lib', 'leitura-mais-nova.ts'), 'leitura-mais-nova.mjs');
  const P = await carregar(join(src, 'lib', 'servidor-painel.ts'), 'servidor-painel.mjs', [["from './leitura-mais-nova'", "from './leitura-mais-nova.mjs'"]]);
  const L = await carregar(join(src, 'lib', 'leitura-com-aba-visivel.ts'), 'leitura-com-aba-visivel.mjs');
  const cartao = fonte('components', 'servidor', 'endereco-na-rede.tsx');

  // ===================== EDGE-R1-125 =====================
  await caso('EDGE-R1-125: cenário do auditor — app na 3443, a resposta sem o IPv4: o cartão orienta https://regem.local:3443', () => {
    const resposta = { nome: 'regem.local', maquina: 'SERVIDOR-MB', ip: null, interface: null, mac: null, gateway: null, outros: [], portas: { app: 3443, api: 3002 }, desde: null, anterior: null, medidoEm: '2026-12-07T15:00:00.000Z', pcsConectados: 0 };
    const rede = R.redeDaResposta(resposta);
    assert.ok(rede, 'a resposta sem IP não pode ser descartada');
    assert.equal(rede.ip, null);
    assert.equal(R.enderecoDosPcs(rede), 'https://regem.local:3443');
    assert.deepEqual(rede.portas, { app: 3443, api: 3002 });
    assert.equal(rede.maquina, 'SERVIDOR-MB');
  });

  await caso('EDGE-R1-125: com o IPv4 medido, o mesmo endereço (nome e porta da resposta)', () => {
    const rede = R.redeDaResposta({ nome: 'regem.local', ip: '192.168.1.40', portas: { app: 3443, api: 3002 }, outros: [{ ip: '192.168.56.1', interface: 'VirtualBox' }, { ip: '' }] });
    assert.equal(rede.ip, '192.168.1.40');
    assert.equal(R.enderecoDosPcs(rede), 'https://regem.local:3443');
    assert.deepEqual(rede.outros, [{ ip: '192.168.56.1', interface: 'VirtualBox' }]);
  });

  await caso('EDGE-R1-125: só sem nada do endereço na resposta (servidor antigo) vale o padrão do instalador', () => {
    for (const vazio of [null, undefined, {}, { ip: '' }, 'x', { portas: {} }]) assert.equal(R.redeDaResposta(vazio), null, JSON.stringify(vazio));
    assert.equal(R.enderecoDosPcs(null), 'https://regem.local:3001');
    // porta fora da faixa não vira número: cai no padrão
    assert.deepEqual(R.redeDaResposta({ ip: '10.0.0.2', portas: { app: 70000, api: '3002' } }).portas, { app: 3001, api: 3002 });
  });

  await caso('EDGE-R1-125: o cartão usa a resposta inteira, nunca o "só com IP" nem a porta fixa', () => {
    assert.ok(!/r\?\.ip \? r : null/.test(cartao), 'o cartão ainda descarta a resposta sem IP');
    assert.ok(!/regem\.local:3001/.test(cartao), 'o cartão ainda tem a porta 3001 escrita');
    assert.ok(cartao.includes('redeDaResposta(r)') && cartao.includes('redeDaResposta(s.rede)'), 'o cartão não lê pela redeDaResposta');
    assert.ok(cartao.includes('enderecoDosPcs(rede)') && cartao.includes('enderecoDosPcs(null)'), 'o endereço não sai da enderecoDosPcs');
  });

  // ===================== EDGE-R1-112 =====================
  const MEDICAO = '2026-12-06T03:20:00.000Z'; // 23h20 de 05/12 em Manaus (UTC-4)
  await caso('EDGE-R1-112: cenário do auditor — loja de Manaus, navegador em UTC: a medição das 03:20 UTC de 06/12 sai "05/12 às 23:20"', () => {
    const tzAntes = process.env.TZ;
    try {
      const vistas = [];
      for (const tz of ['UTC', 'America/Sao_Paulo', 'Asia/Tokyo']) {
        process.env.TZ = tz; // o fuso do "navegador" não pode mudar nada
        vistas.push(R.datasDoCartao({ medidoEm: MEDICAO, desde: MEDICAO }, 'America/Manaus', Date.parse('2026-12-08T12:00:00.000Z')));
      }
      for (const d of vistas) {
        assert.equal(d.fuso, 'America/Manaus');
        assert.equal(d.nomeDoFuso, 'horário de Manaus');
        assert.equal(d.medidoTxt, '05/12 às 23:20');
        assert.equal(d.desdeTxt, '05/12 às 23:20');
        assert.ok(!/06\/12|03:20|03h20/.test(d.medidoTxt), `o dia/hora do navegador vazou: ${d.medidoTxt}`);
      }
    } finally {
      if (tzAntes === undefined) delete process.env.TZ;
      else process.env.TZ = tzAntes;
    }
  });

  await caso('EDGE-R1-112: o "hoje"/"ontem" também é o da loja — na manhã de 06/12 em Manaus, a medição é de ontem', () => {
    // 12:00 UTC de 06/12 = 08:00 de 06/12 em Manaus: a medição (23:20 de 05/12 lá) é "ontem", não "hoje às 03:20".
    const d = R.datasDoCartao({ medidoEm: MEDICAO, desde: null }, 'America/Manaus', Date.parse('2026-12-06T12:00:00.000Z'));
    assert.equal(d.medidoTxt, 'ontem às 23:20');
    assert.equal(d.desdeTxt, null);
    // a mesma medição vista às 23:50 de 05/12 em Manaus (03:50 UTC de 06/12): "hoje"
    assert.equal(R.datasDoCartao({ medidoEm: MEDICAO, desde: null }, 'America/Manaus', Date.parse('2026-12-06T03:50:00.000Z')).medidoTxt, 'hoje às 23:20');
  });

  await caso('EDGE-R1-112: servidor antigo (sem o fuso) ou fuso que o navegador não conhece — São Paulo, escrito na tela', () => {
    for (const fuso of [undefined, null, '', 'Lua/Base_Alfa', 42]) {
      const d = R.datasDoCartao({ medidoEm: MEDICAO, desde: null }, fuso, Date.parse('2026-12-08T12:00:00.000Z'));
      assert.equal(d.fuso, 'America/Sao_Paulo', String(fuso));
      assert.equal(d.nomeDoFuso, 'horário de São Paulo');
      assert.equal(d.medidoTxt, '06/12 às 00:20');
    }
    const sem = R.datasDoCartao(null, 'America/Manaus', Date.parse('2026-12-08T12:00:00.000Z'));
    assert.deepEqual([sem.medidoTxt, sem.desdeTxt], [null, null]);
    assert.equal(R.datasDoCartao({ medidoEm: 'não é data', desde: null }, 'America/Manaus', 0).medidoTxt, null);
  });

  await caso('EDGE-R1-112: o cartão guarda o fuso das duas respostas e não formata data no fuso do navegador', () => {
    assert.ok(!/toLocaleDateString\(|toLocaleTimeString\(/.test(cartao), 'o cartão ainda formata data no fuso do navegador');
    assert.ok(!/function quando\(/.test(cartao), 'o cartão ainda tem a quando() do navegador');
    assert.ok(/fuso: r\?\.fuso/.test(cartao) && /fuso: s\.fuso/.test(cartao), 'o cartão não guarda o fuso da resposta (servidor da loja e nuvem)');
    assert.ok(/datasDoCartao\(rede, (estado|leitura)\.fuso,/.test(cartao), 'as datas não saem da datasDoCartao com o fuso da resposta');
    assert.ok(/datas\.nomeDoFuso/.test(cartao), 'o nome do fuso não aparece na tela');
  });

  // ===================== EDGE-R1-109 (o cartão de rede) =====================
  const T0 = Date.parse('2026-12-08T11:00:00.000Z'); // 08:00 em São Paulo: a última batida antes de o servidor parar
  const MIN = 60_000;
  const redeDaNuvem = { nome: 'regem.local', ip: '192.168.1.40', portas: { app: 3001, api: 3002 }, outros: [], medidoEm: '2026-12-08T11:00:00.000Z' };
  // A nuvem como o `minha-loja/servidor` responde: até 5 min depois da batida, online com 3 PCs; depois, sem sinal e 0 PCs.
  const nuvem = (agoraMs) => ({
    instalado: true,
    online: agoraMs - T0 <= 5 * MIN,
    pcsConectados: agoraMs - T0 <= 5 * MIN ? 3 : 0,
    fuso: 'America/Sao_Paulo',
    medicao: { em: '2026-12-08T11:00:00.000Z' },
    rede: redeDaNuvem,
  });
  // O que o cartão monta a cada pintura (a mesma conta do componente: o instante atual nunca antes da leitura).
  const conexaoDaTela = (tela, noEdge = false) =>
    R.conexaoDoCartao(
      { noEdge, online: noEdge ? true : !!tela.leitura.online, pcs: Number(tela.leitura.pcsConectados ?? 0), fuso: tela.leitura.fuso, ultimoSinal: noEdge ? null : tela.leitura.medicao?.em },
      tela.lidoEm,
      Math.max(tela.agora, tela.lidoEm),
    );
  // O laço do cartão com a API simulada: a leitura inicial e a releitura pelo relógio de `lerComAbaVisivel` (a aba visível),
  // com a `leituraDoCartao` de verdade. `minutos` voltas de 1 min; `buscar(agoraMs)` = a resposta (ou a falha) daquele minuto.
  async function painelAberto(minutos, buscar) {
    let relogio = T0;
    const tela = { leitura: null, lidoEm: 0, agora: 0, erro: '' };
    const ler = P.leituraDoCartao(
      async () => buscar(relogio),
      (v) => Object.assign(tela, { leitura: v, lidoEm: relogio, agora: relogio, erro: '' }),
      (e) => Object.assign(tela, { erro: String(e?.message ?? e), agora: relogio }),
    );
    await ler();
    let volta = null;
    let intervalo = null;
    const amb = { oculta: () => false, aoMudar: () => () => undefined, repetir: (fn, ms) => ((volta = fn), (intervalo = ms), 1), parar: () => (volta = null) };
    let emCurso = Promise.resolve();
    const parar = L.lerComAbaVisivel(() => {
      tela.agora = relogio;
      emCurso = ler({ seLivre: true });
    }, S.INTERVALO_DA_SAUDE_MS, amb);
    assert.equal(intervalo, 60_000, 'a releitura do cartão de rede é de minuto em minuto');
    for (let m = 1; m <= minutos; m++) {
      relogio += MIN;
      volta();
      await emCurso;
    }
    parar();
    return tela;
  }

  await caso('EDGE-R1-109: cenário do auditor — página aberta, 11 min sem batida nova: o cartão relê e mostra "sem sinal", sem PCs "agora"', async () => {
    const tela = await painelAberto(11, (agoraMs) => nuvem(agoraMs));
    const c = conexaoDaTela(tela);
    assert.equal(tela.lidoEm, T0 + 11 * MIN, 'a leitura na tela não é a de agora');
    assert.equal(c.selo, 'sem_sinal');
    assert.equal(c.semSinal, true);
    assert.equal(c.pcs, null, 'sem sinal, a faixa fica no lugar dos PCs');
    assert.equal(c.ultimoSinalTxt, 'hoje às 08:00');
    // controle: a 1ª leitura (servidor online) — "agora" com 3 PCs
    const t1 = await painelAberto(1, (agoraMs) => nuvem(agoraMs));
    const c1 = conexaoDaTela(t1);
    assert.deepEqual([c1.selo, c1.pcs], ['informado', 'PCs conectados agora: 3']);
  });

  await caso('EDGE-R1-109: a releitura falha (o navegador sem rede) — fica a última leitura, mas não como "agora"', async () => {
    const tela = await painelAberto(11, (agoraMs) => {
      if (agoraMs > T0) throw new Error('Sem conexão');
      return nuvem(agoraMs);
    });
    assert.equal(tela.erro, 'Sem conexão');
    assert.equal(tela.lidoEm, T0, 'a falha não pode apagar a última leitura conhecida');
    const c = conexaoDaTela(tela);
    assert.equal(c.recente, false);
    assert.equal(c.selo, 'sem_leitura_recente');
    assert.equal(c.pcs, 'PCs conectados na leitura de 08/12, 08:00 (horário de São Paulo): 3');
    assert.ok(!/agora/.test(c.pcs));
    assert.equal(c.lidaTxt, '08/12, 08:00');
  });

  await caso('EDGE-R1-109: a régua da leitura é a do cartão da saúde (2 min) e o "agora" conta até o instante atual', () => {
    const l = { noEdge: false, online: true, pcs: 3, fuso: 'America/Sao_Paulo' };
    assert.equal(R.conexaoDoCartao(l, T0, T0 + S.LEITURA_DA_SAUDE_VALE_MS).pcs, 'PCs conectados agora: 3');
    assert.equal(R.conexaoDoCartao(l, T0, T0 + S.LEITURA_DA_SAUDE_VALE_MS + 1).recente, false);
    // o instante "atual" antes da leitura (relógio do primeiro render) não deixa a leitura mais nova
    assert.equal(R.conexaoDoCartao(l, T0, 0).recente, true);
    // sem leitura nenhuma, nada é "agora"
    assert.equal(R.conexaoDoCartao(l, 0, T0).recente, false);
    // no próprio servidor da loja: "respondendo" com a leitura recente; velha, sem leitura recente — nunca "sem sinal"
    const local = { noEdge: true, online: true, pcs: 2, fuso: 'America/Manaus' };
    assert.deepEqual([R.conexaoDoCartao(local, T0, T0 + MIN).selo, R.conexaoDoCartao(local, T0, T0 + MIN).pcs], ['respondendo', 'PCs conectados agora: 2']);
    const velha = R.conexaoDoCartao(local, T0, T0 + 11 * MIN);
    assert.deepEqual([velha.selo, velha.semSinal], ['sem_leitura_recente', false]);
    assert.equal(velha.pcs, 'PCs conectados na leitura de 08/12, 07:00 (horário de Manaus): 2');
    // o "sem sinal" que a nuvem disse fica com a leitura velha; sem a data da última medição, "agora"
    const mudo = R.conexaoDoCartao({ noEdge: false, online: false, pcs: 3, fuso: 'America/Sao_Paulo', ultimoSinal: null }, T0, T0 + 30 * MIN);
    assert.deepEqual([mudo.selo, mudo.pcs, mudo.ultimoSinalTxt], ['sem_sinal', null, null]);
    // número de PCs que não é número não vira "NaN"
    assert.equal(R.conexaoDoCartao({ ...l, pcs: Number('x') }, T0, T0).pcs, 'PCs conectados agora: 0');
  });

  await caso('EDGE-R1-109: o cartão relê com a aba visível, guarda a última leitura e mostra a conexão pela conexaoDoCartao', () => {
    assert.ok(/lerComAbaVisivel\(/.test(cartao) && /INTERVALO_DA_SAUDE_MS/.test(cartao), 'o cartão não relê de tempo em tempo com a aba visível (V102)');
    assert.ok(/leituraDoCartao\(/.test(cartao), 'o cartão não lê pela leituraDoCartao (só a mais nova pinta; a falha não apaga a leitura)');
    assert.ok(/conexaoDoCartao\(/.test(cartao) && /conexao\.pcs/.test(cartao), 'a linha dos PCs não sai da conexaoDoCartao');
    assert.ok(!/PCs conectados agora: \{pcs\}/.test(cartao), 'o cartão ainda escreve "PCs conectados agora" sem olhar a idade da leitura');
    assert.ok(/Math\.max\(agora, lidoEm\)/.test(cartao), 'a idade da leitura não conta até o instante atual');
    assert.ok(/O que aparece é a leitura de/.test(cartao) && /Tentar de novo/.test(cartao), 'a falha da releitura não mostra a leitura conhecida');
  });

  if (falhas.length) {
    console.error(`check:endereco-na-rede — ${falhas.length} de ${n + falhas.length} casos REPROVARAM`);
    process.exitCode = 1;
  } else console.log(`check:endereco-na-rede — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
