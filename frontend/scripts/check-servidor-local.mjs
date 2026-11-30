// Confere as telas do servidor da loja da rodada 2 da auditoria do edge (29/11/2026):
// - EDGE-R2-10: "Instalar agora"/"Reverter" acompanham só o progresso DESTA tentativa (`situacaoDaTentativa`) — o `ok`
//   da instalação anterior, ainda no arquivo, não encerra a nova nem libera os botões;
// - EDGE-R2-14: disco sem medição (null) não é "0 MB" nem acende "acabando o espaço" (tela da loja e console);
// - EDGE-R2-15: leitura que falhou não vira "Nenhum servidor local instalado" (V37: "não li" ≠ "não há");
// - EDGE-R2-16: "Testar agora" durante uma medição em curso recebe o resultado DELA (`umaPorVez`), não a resposta passada;
// - EDGE-R2-17: "Continuar tentando o local" dispensa só aquela queda (`avisoDeQuedaVisivel`); a seguinte avisa de novo.
// Uso: npm run check:servidor-local
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-servidor-local-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}
const fonte = (...p) => readFileSync(join(src, ...p), 'utf8');

let n = 0;
const caso = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const S = await carregar(join(src, 'lib', 'servidor-local.ts'), 'servidor-local.mjs');
  const C = await carregar(join(src, 'lib', 'conexao-servidor-regras.ts'), 'conexao-regras.mjs');

  await caso('EDGE-R2-14: disco sem medição é null e não acende o aviso; o zero de verdade acende', () => {
    for (const v of [null, undefined, '']) {
      assert.equal(S.discoMedido(v), null);
      assert.equal(S.discoBaixo(v), false);
    }
    assert.equal(S.discoMedido(0), 0);
    assert.equal(S.discoBaixo(0), true);
    assert.equal(S.discoBaixo('300'), true);
    assert.equal(S.discoBaixo(2048), false);
    const v = S.verificacoesDoServidor({ instalado: true, online: true, backup: { ok: true, horas: 2 }, discoLivreMb: null }, null, null);
    assert.equal(v.find((x) => x.nome === 'Espaço livre').atencao, false);
  });

  await caso('EDGE-R2-10: o resultado da instalação anterior não encerra a nova', () => {
    const pedidoEm = '2026-11-29T13:00:00.000Z';
    // A tentativa vista andando (o desfecho dela vale) e a recém-pedida (ainda não vista).
    const andando = { tentativa: null, pedidoEm, antes: null, viuEmCurso: true };
    const pedida = { tentativa: null, pedidoEm, antes: null, viuEmCurso: false };
    const anterior = { fase: 'ok', ts: '2026-11-28T23:41:10.1234567-03:00' }; // o formato do PowerShell (Get-Date -Format o)
    assert.equal(S.situacaoDaTentativa(anterior, andando), 'aguardando');
    assert.equal(S.situacaoDaTentativa({ fase: 'erro', ts: '2026-11-29T09:59:50-03:00' }, andando), 'aguardando');
    assert.equal(S.situacaoDaTentativa(null, andando), 'aguardando');
    // O primeiro sinal desta tentativa (o PowerShell grava logo depois do pedido; folga para o arredondamento).
    assert.equal(S.situacaoDaTentativa({ fase: 'baixando', ts: '2026-11-29T10:00:00.5000000-03:00' }, pedida), 'em_curso');
    assert.equal(S.situacaoDaTentativa({ fase: 'instalando', ts: '2026-11-29T09:59:59-03:00' }, pedida), 'em_curso');
    assert.equal(S.situacaoDaTentativa({ fase: 'ok', ts: '2026-11-29T10:03:00-03:00' }, andando), 'ok');
    assert.equal(S.situacaoDaTentativa({ fase: 'erro', ts: '2026-11-29T10:03:00-03:00' }, andando), 'erro');
    // Acompanhando uma que já estava rodando (outra aba, agendamento): o desfecho dela vale.
    assert.equal(S.situacaoDaTentativa({ fase: 'ok', ts: '2026-11-29T10:03:00-03:00' }, S.ACOMPANHAR_A_QUE_RODA), 'ok');
    // A tela usa a regra no acompanhamento e nos botões (o `ok` antigo não destrava "Instalar agora").
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.match(pagina, /situacaoDaTentativa\(s\.progresso, acompRef\.current\)/);
    assert.match(pagina, /const ocupado = monitorando && sitAtual !== 'ok' && sitAtual !== 'erro';/);
    assert.match(pagina, /setAcomp\(doPedido\(r, antes\)\)/);
  });

  // EDGE-R2-10 (rodada 3): (a) o `ok` da anterior gravado 1,5 s ANTES do pedido (dentro da folga de 2 s) e (b) o `ok` de um dia
  // antes com um servidor que não devolve a hora do pedido encerravam a nova. Agora: o id da tentativa dos dois lados; sem ele,
  // a leitura de antes e a TRANSIÇÃO NOVA (o desfecho só depois de a tentativa ser vista andando).
  await caso('EDGE-R2-10 (rodada 3): o desfecho da anterior, na folga ou sem a hora do pedido, não encerra a nova', () => {
    const pedidoEm = '2026-11-29T13:00:00.000Z';
    // (a) resultado gravado 1,5 s antes do pedido (dentro dos 2 s de folga)
    const naFolga = { fase: 'ok', ts: '2026-11-29T09:59:58.5000000-03:00' };
    const pedida = { tentativa: null, pedidoEm, antes: null, viuEmCurso: false };
    assert.equal(S.situacaoDaTentativa(naFolga, pedida), 'aguardando'); // antes: 'ok' — liberava "Instalar agora"
    // (b) servidor antigo (sem pedidoEm) e o `ok` de um dia antes, que a tela tinha na mão ao pedir
    const deOntem = { fase: 'ok', ts: '2026-11-28T10:00:00-03:00' };
    const semHora = { tentativa: null, pedidoEm: null, antes: deOntem, viuEmCurso: false };
    assert.equal(S.situacaoDaTentativa(deOntem, semHora), 'aguardando'); // antes: 'ok' no primeiro segundo
    // Mesmo sem a leitura de antes: o desfecho só vale depois da transição nova.
    assert.equal(S.situacaoDaTentativa(deOntem, { ...semHora, antes: null }), 'aguardando');
    // A transição: vista andando, o desfecho dela vale.
    assert.equal(S.situacaoDaTentativa({ fase: 'instalando', ts: '2026-11-29T10:00:05-03:00' }, semHora), 'em_curso');
    assert.equal(S.situacaoDaTentativa({ fase: 'ok', ts: '2026-11-29T10:02:00-03:00' }, { ...semHora, viuEmCurso: true }), 'ok');
    // Com o id da tentativa (servidor e script novos): só o progresso DELA vale — o de outra, nunca; o dela, na hora.
    const comId = { tentativa: 'T-nova', pedidoEm, antes: null, viuEmCurso: false };
    assert.equal(S.situacaoDaTentativa({ ...naFolga, tentativa: 'T-velha' }, comId), 'aguardando');
    assert.equal(S.situacaoDaTentativa({ fase: 'erro', ts: '2026-11-29T10:00:01-03:00', tentativa: 'T-nova' }, comId), 'erro');
    // A tela marca a transição e o pedido leva o que ela tinha na mão.
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.match(pagina, /if \(sit === 'em_curso' && !acompRef\.current\.viuEmCurso\) setAcomp\(\{ \.\.\.acompRef\.current, viuEmCurso: true \}\)/);
    assert.match(pagina, /const antes = status\?\.progresso \?\? null;/);
  });

  // EDGE-R3-07: o agendamento lido e mostrado no fuso DA LOJA (Manaus), não no do navegador (São Paulo).
  await caso('EDGE-R3-07: o horário do agendamento é o da loja, com o fuso escrito', () => {
    assert.equal(S.fusoDaTela('America/Manaus'), 'America/Manaus');
    assert.equal(S.fusoDaTela(undefined), 'America/Sao_Paulo'); // servidor antigo
    assert.equal(S.fusoDaTela('Fuso/Inexistente'), 'America/Sao_Paulo');
    assert.equal(S.nomeDoFuso('America/Manaus'), 'horário de Manaus');
    assert.equal(S.nomeDoFuso('America/Sao_Paulo'), 'horário de São Paulo');
    assert.equal(S.nomeDoFuso('America/Porto_Velho'), 'horário de Porto Velho');
    // 08:00Z = 04:00 em Manaus (UTC−4) e 05:00 em São Paulo (UTC−3): a confirmação diz o da loja.
    assert.equal(S.horaNaLoja('2026-11-30T08:00:00.000Z', 'America/Manaus'), '30/11, 04:00');
    // O valor inicial do campo: 23h30 de hoje NA LOJA — às 00h30Z de 01/12 (20h30 em Manaus, 21h30 em SP) é 30/11 nos dois.
    assert.equal(S.proximoHorarioNaLoja(Date.parse('2026-12-01T00:30:00Z'), 'America/Manaus', 23, 30), '2026-11-30T23:30');
    // Às 04h00Z de 01/12 (00h00 em Manaus): já é 01/12 lá.
    assert.equal(S.proximoHorarioNaLoja(Date.parse('2026-12-01T04:00:00Z'), 'America/Manaus', 23, 30), '2026-12-01T23:30');
    // 23h45 na loja: o 23h30 de hoje já passou → amanhã.
    assert.equal(S.proximoHorarioNaLoja(Date.parse('2026-12-01T03:45:00Z'), 'America/Manaus', 23, 30), '2026-12-01T23:30');
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.match(pagina, /api\.edgeAplicarAtualizacao\(\{ agendarPara: horaAgenda \}\)/); // o horário de parede, sem fuso
    assert.ok(!/paraIso\(|hojeAs\(|formatarHora\(/.test(pagina), 'a conta no fuso do navegador voltou');
    assert.match(pagina, /Instalar em \(\{nomeDoFuso\(fuso\)\}\)/);
    assert.match(pagina, /\{horaNaLoja\(status\.agendadaPara, fuso\)\}<\/strong> \(\{nomeDoFuso\(fuso\)\}\)/);
  });

  // EDGE-R3-08: a presença atrasada (a 1ª, pendente além do intervalo) chegava depois da 2ª, que já informava a recuperação,
  // e a faixa voltava a "sem conexão com a nuvem". Agora só a resposta da MAIS NOVA vale, e cada uma tem prazo.
  await caso('EDGE-R3-08: a resposta de presença de um ciclo anterior não volta a mostrar a falha', async () => {
    const pendentes = [];
    const aplicadas = [];
    const presenca = C.presencaQueSoAplicaAMaisNova(
      () => new Promise((ok) => pendentes.push(ok)),
      (r) => aplicadas.push(r),
      5000,
    );
    const primeira = presenca(); // fica pendente
    const segunda = presenca(); // começa com a 1ª ainda pendente
    pendentes[1]({ nuvem: { semConexaoDesde: null } }); // a 2ª: a nuvem voltou
    assert.equal(await segunda, true);
    pendentes[0]({ nuvem: { semConexaoDesde: '2026-11-30T12:00:00Z' } }); // a 1ª chega DEPOIS
    assert.equal(await primeira, false); // descartada
    assert.deepEqual(aplicadas, [{ nuvem: { semConexaoDesde: null } }]); // antes: a falha de volta por último
    // O prazo: a chamada que não volta é "sem resposta" (nada aplicado).
    const presa = C.presencaQueSoAplicaAMaisNova(() => new Promise(() => {}), (r) => aplicadas.push(r), 30);
    assert.equal(await presa(), false);
    await assert.rejects(C.comPrazo(new Promise(() => {}), 20), /sem resposta em 20 ms/);
    assert.equal(await C.comPrazo(Promise.resolve(7), 20), 7);
    const conexao = fonte('lib', 'conexao-servidor.ts');
    assert.match(conexao, /const presenca = presencaQueSoAplicaAMaisNova\(/);
    assert.ok(!/const r: any = await api\.edgePresenca\(\);/.test(conexao), 'a presença sem prazo e sem a mais nova voltou');
  });

  await caso('EDGE-R2-15: leitura que falhou não é "nenhum servidor instalado"', () => {
    assert.equal(S.textoDoResumo(null), 'Conferindo o servidor…');
    assert.equal(S.textoDoResumo({ lista: [], naoLidas: [] }), 'Nenhum servidor local instalado nesta empresa.');
    const falhou = S.textoDoResumo({ lista: [], naoLidas: ['saúde do servidor', 'atualização', 'restauração'] });
    assert.ok(!/Nenhum servidor/.test(falhou), falhou);
    assert.match(falhou, /^Não deu para conferir o servidor agora/);
    const parcial = S.textoDoResumo({ lista: [{ nome: 'Versão do servidor', cartao: 'atualizacao', atencao: false }], naoLidas: ['saúde do servidor'] });
    assert.match(parcial, /1 de 1 verificações em dia · não deu para ler: saúde do servidor/);
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.ok(!pagina.includes(".catch(() => null),\n        NO_EDGE ? api.edgeAtualizacaoStatus()"), 'a falha da leitura não pode virar null calada');
    assert.match(pagina, /\{textoDoResumo\(resumo\)\}/);
    assert.match(pagina, /onClick=\{tentarDeNovo\}>Tentar de novo/);
  });

  await caso('EDGE-R2-16: "Testar agora" no meio de uma medição recebe o resultado dela', async () => {
    let chamadas = 0;
    let soltar;
    const medir = C.umaPorVez(() => {
      chamadas++;
      return new Promise((ok) => (soltar = ok));
    });
    const automatica = medir(); // o ping de 8 s em curso
    const doBotao = medir(); // "Testar agora" antes de ela terminar
    assert.equal(chamadas, 1);
    assert.equal(doBotao, automatica);
    soltar({ ok: false, ms: null }); // a medição em curso termina SEM resposta
    assert.deepEqual(await doBotao, { ok: false, ms: null }); // o botão diz "Não respondeu", não "14 ms"
    medir();
    assert.equal(chamadas, 2); // terminada a medição, a próxima mede de novo
    const conexao = fonte('lib', 'conexao-servidor.ts');
    assert.match(conexao, /const medir = umaPorVez\(/);
    assert.ok(!/if \(medindo\) return/.test(conexao), 'o atalho que devolvia o estado antigo voltou');
  });

  await caso('EDGE-R2-17: dispensar vale só para aquela queda', () => {
    const caiu1 = { fase: 'caiu', semRespostaDesde: 1000 };
    assert.equal(C.avisoDeQuedaVisivel(caiu1, null), true);
    assert.equal(C.avisoDeQuedaVisivel(caiu1, 1000), false); // dispensada
    assert.equal(C.avisoDeQuedaVisivel({ fase: 'ok', semRespostaDesde: null }, 1000), false); // voltou
    assert.equal(C.avisoDeQuedaVisivel({ fase: 'caiu', semRespostaDesde: 9000 }, 1000), true); // caiu de novo: avisa
    const aviso = fonte('components', 'ui', 'servidor-offline-aviso.tsx');
    assert.match(aviso, /avisoDeQuedaVisivel\(conexao, dispensadaDe\)/);
    assert.match(aviso, /setDispensadaDe\(conexao\.semRespostaDesde\)/);
    assert.ok(!aviso.includes('setDispensado(true)'));
  });

  await caso('EDGE-R2-14: o console da distribuição também não pinta "disco 0 MB" sem medição', () => {
    const dist = fonte('app', 'distribuicao', 'page.tsx');
    assert.match(dist, /const disco = discoMedido\(l\?\.discoLivreMb\);/);
    assert.ok(!dist.includes('Number(l?.discoLivreMb)'));
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.ok(!pagina.includes('Number(srv.discoLivreMb)'));
  });

  console.log(`check:servidor-local — ${n} casos OK`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
