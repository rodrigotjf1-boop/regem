// Confere as telas do servidor da loja da auditoria do Edge, PDF 345cb252 (07/12/2026), frente J
// (Configurações › Servidor local — atualização, restauração e saúde):
// - EDGE-R1-128: a resposta PERDIDA do pedido de instalar é resultado INCERTO — a tela acompanha a tentativa, reconsulta depois da
//   reconexão (a janela de 90 s recomeça na volta) e só oferece de novo depois de reconciliar a versão e o progresso;
// - EDGE-R1-129: o "Restaurar agora" do diálogo segue a liberação ATUAL e relê o estado antes de enviar;
// - EDGE-R1-109 (cartão de saúde): o cartão relê de minuto em minuto (aba visível) e conta a idade até AGORA;
// - EDGE-R1-114: cada verificação em dia | pede atenção | sem medição — "Está tudo em dia" só com TODAS em dia;
// - EDGE-R1-105 / 126: os avisos da leitura do estado e da verificação que falharam, com a última leitura/verificação conhecida.
// - Lateral K-L2 (frente K): o selo do cartão do app autenticador pela mesma régua do cartão da saúde (relê com a aba visível;
//   sem leitura recente, "◌ sem leitura recente" — nunca "● servidor online" da única leitura).
// Uso: npm run check:servidor-tela
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-servidor-tela-'));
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
const caso = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};

try {
  await carregar(join(src, 'lib', 'leitura-mais-nova.ts'), 'leitura-mais-nova.mjs');
  const S = await carregar(join(src, 'lib', 'servidor-local.ts'), 'servidor-local.mjs');
  const P = await carregar(join(src, 'lib', 'servidor-painel.ts'), 'servidor-painel.mjs', [["from './leitura-mais-nova'", "from './leitura-mais-nova.mjs'"]]);
  const A = await carregar(join(src, 'lib', 'servidor-acompanhamento.ts'), 'servidor-acompanhamento.mjs', [
    ["from './servidor-local'", "from './servidor-local.mjs'"],
    ["from './servidor-painel'", "from './servidor-painel.mjs'"],
  ]);
  const pagina = fonte('app', 'servidor', 'page.tsx');
  const trecho = (de, ate) => {
    const i = pagina.indexOf(de);
    const j = pagina.indexOf(ate, i + 1);
    assert.ok(i >= 0 && j > i, `trecho não achado: ${de}`);
    return pagina.slice(i, j);
  };

  // ===================== EDGE-R1-128 =====================
  await caso('EDGE-R1-128: a resposta que não chegou (rede, corpo cortado, 408/502/503/504) é incerta; a do serviço decidiu', () => {
    for (const e of [{ status: 0 }, new TypeError('Failed to fetch'), new SyntaxError('Unexpected end of JSON input'), { status: 408 }, { status: 502 }, { status: 503 }, { status: 504 }, null])
      assert.equal(A.pedidoSemResposta(e), true, JSON.stringify(e));
    for (const s of [400, 401, 403, 404, 409, 422, 500]) assert.equal(A.pedidoSemResposta({ status: s }), false, String(s));
  });

  await caso('EDGE-R1-128: cenário do auditor — 1.0.0 com a 2.0.0; a resposta se perde, a conexão cai e volta, 2 min depois 2.0.0: "Concluído"', () => {
    const t0 = Date.parse('2026-12-07T03:00:00.000Z');
    const antes = { fase: 'ok', ts: '2026-11-30T03:10:00.000Z' }; // a instalação anterior, ainda no arquivo
    // O que a página monta no `acompanharSemResposta` (sem o id nem a hora do pedido: a versão e a leitura de antes decidem).
    const acomp = { tentativa: null, pedidoEm: null, antes, viuEmCurso: false, versaoAntes: '1.0.0', tipo: 'instalar' };
    let e = A.novaEspera(t0, true);
    assert.deepEqual(e, { desdeMs: t0, caiu: true, caidaAgora: true, semResposta: true });
    let leituras = 0;
    const passo = (r, ms) => {
      leituras++;
      const p = A.passoDaEspera(r, acomp, e, t0 + ms);
      if (p.tipo === 'segue') {
        e = p.espera;
        if (p.viuEmCurso) acomp.viuEmCurso = true;
      }
      return p;
    };
    // 0–100 s: a API reiniciando (as leituras falham) — nenhuma decide nada.
    for (let ms = 2500; ms <= 100_000; ms += 2500) assert.equal(passo({ tipo: 'falhou', erro: { status: 0 } }, ms).tipo, 'segue');
    // A comunicação volta (102,5 s) ainda com a 1.0.0 e o progresso de antes — passou de 90 s desde o pedido, mas a janela
    // recomeça na reconexão: não encerra (antes, uma leitura só e "Instalar agora" de volta).
    let p = passo({ tipo: 'lida', valor: { atual: '1.0.0', disponivel: true, ultima: '2.0.0', progresso: antes } }, 102_500);
    assert.equal(p.tipo, 'segue');
    assert.equal(e.desdeMs, t0 + 102_500);
    assert.equal(e.caidaAgora, false);
    // Lendo a cada 2,5 s até 2 min depois da volta: o servidor informa 2.0.0 instalada.
    for (let ms = 105_000; ms < 160_000; ms += 2500) {
      p = passo({ tipo: 'lida', valor: { atual: '1.0.0', disponivel: true, ultima: '2.0.0', progresso: { fase: 'instalando', ts: '2026-12-07T03:00:05.000Z' } } }, ms);
      assert.equal(p.tipo, 'segue');
    }
    assert.equal(acomp.viuEmCurso, true);
    p = passo({ tipo: 'lida', valor: { atual: '2.0.0', disponivel: false, ultima: null, progresso: { fase: 'ok', ts: '2026-12-07T03:02:40.000Z' } } }, 222_500);
    assert.deepEqual(p, { tipo: 'fim', situacao: 'ok', mensagem: 'Concluído.' });
    assert.ok(leituras > 3, 'reconsultou depois da reconexão');
  });

  await caso('EDGE-R1-128: sem sinal nenhum 90 s depois de reconectar, com a resposta perdida — "não deu para confirmar", nunca "não começou"', () => {
    const t0 = Date.parse('2026-12-07T03:00:00.000Z');
    const acomp = { tentativa: null, pedidoEm: null, antes: null, viuEmCurso: false, versaoAntes: '1.0.0', tipo: 'instalar' };
    let e = A.novaEspera(t0, true);
    const lida = { tipo: 'lida', valor: { atual: '1.0.0', progresso: null } };
    let p = A.passoDaEspera(lida, acomp, e, t0 + 2500);
    assert.equal(p.tipo, 'segue');
    e = p.espera;
    p = A.passoDaEspera(lida, acomp, e, t0 + 2500 + 90_001);
    assert.equal(p.tipo, 'sem_sinal');
    assert.match(p.mensagem, /não deu para confirmar se a atualização começou/);
    assert.doesNotMatch(p.mensagem, /não começou \(nenhum sinal/);
    // Com a resposta entregue e sem queda: a mensagem de sempre (EDGE-R2-10).
    const normal = A.passoDaEspera(lida, acomp, A.novaEspera(t0), t0 + 90_001);
    assert.equal(normal.tipo, 'sem_sinal');
    assert.match(normal.mensagem, /^A atualização não começou/);
    // A queda no meio (sem a resposta perdida): "a conexão caiu" (EDGE-R2-10, rodada 4).
    const caida = A.passoDaEspera({ tipo: 'falhou', erro: {} }, acomp, A.novaEspera(t0), t0 + 2500);
    assert.equal(caida.espera.caiu, true);
  });

  await caso('EDGE-R1-128: na página, o pedido sem resposta acompanha e reconcilia — nunca "Erro ao iniciar" com a oferta de volta', () => {
    const instalar = trecho('async function instalar(', 'async function agendar(');
    assert.match(instalar, /if \(pedidoSemResposta\(e\)\) \{[\s\S]*?acompanharSemResposta\(antes, 'instalar'\);/);
    assert.ok(instalar.indexOf('pedidoSemResposta(e)') < instalar.indexOf("'Erro ao iniciar'"), 'a resposta perdida cai no "Erro ao iniciar"');
    const reverter = trecho('async function reverter(', 'const progresso = status?.progresso;');
    assert.match(reverter, /if \(pedidoSemResposta\(e\)\) return acompanharSemResposta\(antes, 'reverter'\);/);
    assert.match(trecho('async function agendar(', 'async function cancelarAgenda('), /if \(pedidoSemResposta\(e\)\) \{\s*await reconciliarSemResposta\(/);
    assert.match(trecho('async function cancelarAgenda(', 'async function reverter('), /if \(pedidoSemResposta\(e\)\) await reconciliarSemResposta\(/);
    assert.match(trecho('async function verificar(', 'async function instalar('), /if \(pedidoSemResposta\(e\)\) await reconciliarSemResposta\(/);
    const sem = trecho('const acompanharSemResposta = ', 'const reconciliarSemResposta = ');
    assert.match(sem, /semRespostaRef\.current = true;/);
    assert.match(sem, /setMonitorando\(true\);/);
    // O laço do acompanhamento: a espera nasce com a incerteza e cada passo sai da regra pura.
    assert.match(pagina, /esperaRef\.current = novaEspera\(Date\.now\(\), semRespostaRef\.current\);/);
    assert.match(pagina, /const p = passoDaEspera\(r, acompRef\.current, esperaRef\.current, Date\.now\(\)\);/);
    assert.equal(A.textoDoPedidoSemResposta('instalar'), 'A resposta do servidor não chegou: não dá para saber ainda se a instalação começou. Conferindo a versão e o progresso — não peça de novo até terminar.');
  });

  // ===================== EDGE-R1-129 =====================
  await caso('EDGE-R1-129: o diálogo bloqueia com a leitura que falhou ou com a fila, e diz por quê; livre libera', () => {
    assert.equal(A.motivoDaRestauracaoBloqueada({ solicitado: false, restaurando: false, livre: true }, false), null);
    assert.match(A.motivoDaRestauracaoBloqueada({ solicitado: false, restaurando: false, livre: true }, true), /^Não deu para ler o estado da restauração agora/);
    assert.match(A.motivoDaRestauracaoBloqueada({ solicitado: true, restaurando: false, livre: false }, false), /^Já há uma restauração na fila/);
    assert.match(A.motivoDaRestauracaoBloqueada({ solicitado: false, restaurando: true, livre: false }, false), /rodando agora/);
    assert.match(A.motivoDaRestauracaoBloqueada({ solicitado: false, restaurando: false, livre: true }, false, true), /^Conferindo o estado/);
    // O clique envia só com a leitura feita AGORA dizendo "livre".
    assert.equal(A.podeEnviarRestauracao({ tipo: 'lida', valor: { solicitado: false, restaurando: false, livre: true } }), true);
    assert.equal(A.podeEnviarRestauracao({ tipo: 'falhou', erro: { status: 0 } }), false);
    assert.equal(A.podeEnviarRestauracao({ tipo: 'lida', valor: { solicitado: true, restaurando: false, livre: false } }), false);
    assert.equal(A.podeEnviarRestauracao({ tipo: 'lida', valor: { solicitado: false, restaurando: true, livre: false } }), false);
    assert.equal(A.podeEnviarRestauracao({ tipo: 'descartada' }), false);
  });

  await caso('EDGE-R1-129: cenário do auditor — diálogo aberto com o estado livre; a consulta de 10 s falha (e depois, a fila): nada é enviado', async () => {
    // A leitura de verdade do cartão (`leituraDoCartao`) e a função de confirmar da página, com a API simulada.
    const respostas = [{ solicitado: false, restaurando: false, livre: true }];
    let enviados = 0;
    let estado = { status: null, naoLido: false };
    const ler = P.leituraDoCartao(
      async () => {
        const r = respostas.shift();
        if (r instanceof Error) throw r;
        return r;
      },
      (s) => (estado = { status: s, naoLido: false }),
      () => (estado = { status: null, naoLido: true }),
    );
    async function restaurar() {
      const releitura = await ler();
      if (!A.podeEnviarRestauracao(releitura)) return false;
      enviados++;
      return true;
    }
    await ler(); // abre: livre — o diálogo é aberto
    assert.equal(P.situacaoDaRestauracao(estado.status, estado.naoLido).liberada, true);
    respostas.push(new Error('falhou')); // o ciclo de 10 s falha com o diálogo aberto
    await ler();
    assert.equal(P.situacaoDaRestauracao(estado.status, estado.naoLido).liberada, false); // o botão do diálogo (o mesmo `sit`)
    respostas.push(new Error('ainda fora')); // o clique relê: falha de novo
    assert.equal(await restaurar(), false);
    respostas.push({ solicitado: true, restaurando: false, livre: false }); // a leitura válida diz que já há uma na fila
    assert.equal(await restaurar(), false);
    assert.match(A.motivoDaRestauracaoBloqueada(estado.status, estado.naoLido), /na fila/);
    assert.equal(enviados, 0); // antes: o diálogo enviava nos dois casos
    // Controle: livre de verdade no clique → envia.
    respostas.push({ solicitado: false, restaurando: false, livre: true });
    assert.equal(await restaurar(), true);
    assert.equal(enviados, 1);
  });

  await caso('EDGE-R1-129: na página, o botão do diálogo segue a liberação atual e o clique relê antes de pedir', () => {
    const cartao = trecho('function RestaurarServidor(', 'function espaco(');
    assert.match(cartao, /<Button type="button" variant="destructive" onClick=\{restaurar\} disabled=\{!sit\.liberada\}>/);
    const fn = trecho('async function restaurar()', 'const sit = situacaoDaRestauracao(');
    assert.match(fn, /const releitura = await ler\(\);\s*if \(!podeEnviarRestauracao\(releitura\)\) \{/);
    assert.ok(fn.indexOf('podeEnviarRestauracao(releitura)') < fn.indexOf('api.edgeRestaurar()'), 'envia antes de reler');
    assert.match(cartao, /\{bloqueioNoDialogo && \(/);
  });

  await caso('EDGE-R1-129 + frente E: a frase depois do pedido segue o que o servidor fez (iniciada, já na fila, já em andamento)', () => {
    // A resposta nova do `POST /edge/restaurar` (frente E): já na fila / já em andamento não gravam nada — antes, "iniciada" nos três.
    assert.match(A.textoDaRestauracaoPedida({ ok: true, jaNaFila: true }), /^A restauração já estava pedida e espera a vez/);
    assert.match(A.textoDaRestauracaoPedida({ ok: true, jaEmAndamento: true }), /^Já há uma restauração em andamento/);
    for (const r of [{ ok: true, jaNaFila: true }, { ok: true, jaEmAndamento: true }])
      assert.doesNotMatch(A.textoDaRestauracaoPedida(r), /iniciada/);
    // O corpo antigo (servidor sem os campos) continua valendo como "iniciada".
    for (const r of [{ ok: true }, undefined, null, { ok: true, jaNaFila: false, jaEmAndamento: false }])
      assert.equal(A.textoDaRestauracaoPedida(r), 'Restauração iniciada. Ela roda no próximo ciclo de sync — acompanhe o status abaixo.');
    const fn = trecho('async function restaurar()', 'const sit = situacaoDaRestauracao(');
    assert.match(fn, /const r = await api\.edgeRestaurar\(\);\s*setMsg\(textoDaRestauracaoPedida\(r\)\);/);
    assert.doesNotMatch(fn, /setMsg\('Restauração iniciada/);
  });

  // ===================== EDGE-R1-114 =====================
  const T0 = Date.parse('2026-12-07T15:00:00.000Z');
  const base = {
    instalado: true, online: true, fonte: 'nuvem', fuso: 'America/Sao_Paulo', bancoMb: 900,
    backup: { ok: true, em: '2026-12-07T06:00:00.000Z', horas: 9, mb: 120, problema: null },
    medicao: { em: '2026-12-07T14:59:30.000Z', desatualizada: false },
  };

  await caso('EDGE-R1-114 (1): online com o disco desconhecido — "sem medição", nada de "3 de 3" nem "Está tudo em dia"', () => {
    const srv = { ...base, discoLivreMb: null };
    const v = S.verificacoesDaSaude(srv, T0, T0);
    assert.equal(S.estadoDaVerificacao(v.find((x) => x.nome === 'Espaço livre')), 'sem_medicao');
    const c = S.conclusaoDaSaude(v);
    assert.equal(c.tudoEmDia, false); // antes: "Está tudo em dia" ao lado de "Medição indisponível"
    assert.deepEqual(c.semMedicao, ['Espaço livre']);
    assert.deepEqual(c.atencao, []);
    const topo = S.textoDoResumo({ lista: S.verificacoesDoServidor(srv, null, null, T0, T0), naoLidas: [] });
    assert.equal(topo, '2 de 3 verificações em dia · sem medição: Espaço livre'); // antes: "3 de 3"
  });

  await caso('EDGE-R1-114 (2): 8 GB livres e o servidor offline — selo, cartão e topo dizem o mesmo (pede atenção)', () => {
    const srv = { ...base, online: false, discoLivreMb: 8192 };
    const v = S.verificacoesDaSaude(srv, T0, T0);
    assert.equal(S.seloDoServidor(v), 'offline');
    const c = S.conclusaoDaSaude(v);
    assert.equal(c.tudoEmDia, false); // antes: o cartão seguia "tudo em dia"
    assert.deepEqual(c.atencao, ['Servidor online']);
    assert.match(S.textoDoResumo({ lista: S.verificacoesDoServidor(srv, null, null, T0, T0), naoLidas: [] }), /pede atenção: Servidor online/);
  });

  await caso('EDGE-R1-114 (controle): online com 8 GB medidos — tudo em dia, nos dois lugares', () => {
    const srv = { ...base, discoLivreMb: 8192 };
    const v = S.verificacoesDaSaude(srv, T0, T0);
    assert.equal(S.seloDoServidor(v), 'online');
    assert.equal(S.conclusaoDaSaude(v).tudoEmDia, true);
    assert.equal(S.textoDoResumo({ lista: S.verificacoesDoServidor(srv, null, null, T0, T0), naoLidas: [] }), '3 de 3 verificações em dia');
  });

  await caso('EDGE-R1-114: na página, a conclusão, o selo e o aviso de offline saem das mesmas verificações', () => {
    const cartao = trecho('function SaudeServidor(', 'function SuporteServidor()');
    assert.match(cartao, /const verificacoes = verificacoesDaSaude\(srv, agoraMs, lidoEm\);/);
    assert.match(cartao, /const conclusao = conclusaoDaSaude\(verificacoes\);/);
    assert.match(cartao, /const selo = seloDoServidor\(verificacoes\);/);
    assert.match(cartao, /\{conclusao\.tudoEmDia \? \(/);
    assert.doesNotMatch(cartao, /!backupAtrasado && !discoAcabando/); // a conclusão antiga, que ignorava o offline e o disco sem medição
    assert.match(pagina, /rotulo: 'Sem medição', filtro: \(v\) => estadoDaVerificacao\(v\) === 'sem_medicao'/);
  });

  // ===================== EDGE-R1-109 (cartão de saúde) =====================
  await caso('EDGE-R1-109: lida em T0 (online, cópia válida, 16 GB); 11 min depois sem leitura nova — não segue "online" nem "tudo em dia"', () => {
    const srv = { ...base, discoLivreMb: 16384 };
    // Na hora da leitura: tudo em dia (controle).
    assert.equal(S.conclusaoDaSaude(S.verificacoesDaSaude(srv, T0, T0)).tudoEmDia, true);
    const agora = T0 + 11 * 60_000;
    const v = S.verificacoesDaSaude(srv, agora, T0);
    assert.equal(S.estadoDaVerificacao(v.find((x) => x.nome === 'Servidor online')), 'sem_medicao');
    assert.equal(S.seloDoServidor(v), 'sem_leitura'); // antes: "● servidor online"
    assert.equal(S.estadoDaVerificacao(v.find((x) => x.nome === 'Backup')), 'atencao'); // a medição venceu (EDGE-R1-59)
    assert.equal(S.situacaoDoBackup(srv, agora).semNoticia, true);
    assert.equal(S.conclusaoDaSaude(v).tudoEmDia, false); // antes: "Está tudo em dia"
    // O topo, pela leitura que o cartão relatou (com a hora dela), conta o mesmo.
    const resumo = S.resumoDasLeituras({ saude: { ok: true, valor: srv, em: T0 } }, ['saude'], agora);
    assert.equal(S.textoDoResumo(resumo), '1 de 3 verificações em dia · pede atenção: Backup · sem medição: Servidor online');
    // Até 2 min sem leitura nova, a leitura vale como agora.
    assert.equal(S.seloDoServidor(S.verificacoesDaSaude(srv, T0 + S.LEITURA_DA_SAUDE_VALE_MS, T0)), 'online');
  });

  await caso('EDGE-R1-109: na página, o cartão relê com a aba visível, conta até agora e guarda a última leitura na falha', () => {
    const cartao = trecho('function SaudeServidor(', 'function SuporteServidor()');
    assert.match(cartao, /lerComAbaVisivel\(\(\) => \{\s*setAgora\(Date\.now\(\)\);\s*void ler\(\{ seLivre: true \}\);\s*\}, INTERVALO_DA_SAUDE_MS\)/);
    assert.match(cartao, /const agoraMs = Math\.max\(agora, lidoEm\);/);
    assert.match(cartao, /const sit = situacaoDoBackup\(srv, agoraMs\);/);
    assert.match(cartao, /aoLerRef\.current\?\.\(\{ ok: true, valor: s, em \}\);/);
    assert.doesNotMatch(cartao, /setSrv\(null\)/); // a falha não apaga a última leitura conhecida
    assert.match(cartao, /if \(erro && !srv\)/);
    assert.equal(S.INTERVALO_DA_SAUDE_MS, 60_000);
  });

  // ===================== Lateral K-L2 (frente K): o selo do app autenticador =====================
  await caso('K-L2: o selo do app autenticador — lido online em T0; 11 min depois sem leitura nova, "sem leitura recente"', () => {
    // O que `api.meuServidor()` devolve (só os campos do selo): instalado e online, como na leitura de T0.
    const srv = { instalado: true, online: true, versao: '1.30.18', travaAtiva: true, metodo: 'totp', temTotp: true };
    assert.equal(S.seloDoServidor(S.verificacoesDaSaude(srv, T0, T0)), 'online');
    assert.equal(S.seloDoServidor(S.verificacoesDaSaude(srv, T0 + S.LEITURA_DA_SAUDE_VALE_MS, T0)), 'online');
    assert.equal(S.seloDoServidor(S.verificacoesDaSaude(srv, T0 + 11 * 60_000, T0)), 'sem_leitura'); // antes: "● servidor online"
    assert.equal(S.seloDoServidor(S.verificacoesDaSaude({ ...srv, online: false }, T0 + 11 * 60_000, T0)), 'offline');
  });

  await caso('K-L2: na página, o cartão do autenticador relê com a aba visível, guarda a última leitura e pinta o selo pela régua da saúde', () => {
    const cartao = trecho('function AutenticadorAntiClone()', 'async function iniciar()');
    assert.match(cartao, /lerComAbaVisivel\(\(\) => \{\s*setAgora\(Date\.now\(\)\);\s*void carregar\(\);\s*\}, INTERVALO_DA_SAUDE_MS\)/);
    assert.match(cartao, /if \(!presidente\) return;\s*return lerComAbaVisivel\(/);
    assert.match(cartao, /const selo = seloDoServidor\(verificacoesDaSaude\(srv, Math\.max\(agora, lidoEm\), lidoEm\)\);/);
    assert.match(cartao, /jaLeu\.current = true;\s*setSrv\(s\);\s*setErro\(''\);\s*setLidoEm\(em\);\s*setAgora\(em\);/);
    // A releitura que falha não apaga o servidor; a primeira continua "não li" (EDGE-R1-68).
    assert.match(cartao, /\(e\) => \{\s*setAgora\(Date\.now\(\)\);[\s\S]{0,400}?if \(jaLeu\.current\) return;\s*setSrv\(null\);\s*setErro\(/);
    const inteiro = trecho('function AutenticadorAntiClone()', 'function useVerificacoes()');
    assert.match(inteiro, /\{selo === 'online' \? '● servidor online' : selo === 'offline' \? '○ servidor offline' : '◌ sem leitura recente'\}/);
    assert.match(inteiro, /\$\{selo === 'online' \? 'bg-ok\/15 text-foreground' : 'bg-secondary'\}/);
    assert.doesNotMatch(inteiro, /srv\.online \?/); // o selo antigo, da única leitura
  });

  // ===================== EDGE-R1-105 e EDGE-R1-126 =====================
  await caso('EDGE-R1-105: a leitura do estado que falhou é dita, com a última leitura conhecida (nunca "nada agendado")', () => {
    const erro = 'Não consegui ler o estado da atualização no banco do servidor da loja. Tente de novo em instantes.';
    assert.equal(
      A.textoDaLeituraDaAtualizacaoFalha(erro, null, 'America/Sao_Paulo'),
      `Não deu para ler o estado da atualização agora. ${erro} Sem ele, não dá para saber se há versão nova, agendamento ou aviso da distribuição.`,
    );
    const t = A.textoDaLeituraDaAtualizacaoFalha(erro, Date.parse('2026-12-07T11:00:00.000Z'), 'America/Sao_Paulo');
    assert.match(t, /O que aparece é a última leitura, de .*08:00.* \(/);
    // Na página: a falha não apaga o status (fica a última leitura) e o aviso aparece fora do acompanhamento.
    const falha = trecho('const carregar = useRef(', 'const depoisDoComando = ');
    assert.doesNotMatch(falha, /setStatus\(null\)/);
    assert.match(falha, /setErroDaLeitura\(/);
    assert.match(pagina, /\{reconectando && !ocupado && \(/);
    assert.match(pagina, /textoDaLeituraDaAtualizacaoFalha\(erroDaLeitura, lidoEm, fuso\)/);
  });

  await caso('EDGE-R1-126: a verificação que falhou diz que vale a última completa, e de quando', () => {
    const erro = 'Não consegui guardar o resultado da verificação no banco do servidor da loja. Continua valendo a última verificação completa.';
    const t = A.textoDaVerificacaoFalha(erro, '2026-12-07T10:00:00.000Z', 'America/Sao_Paulo');
    assert.match(t, /^Não consegui guardar o resultado da verificação no banco do servidor da loja\. Continua valendo a última verificação completa, de .*07:00/);
    assert.equal((t.match(/Continua valendo/g) ?? []).length, 1); // a frase do servidor não repete
    assert.equal(A.textoDaVerificacaoFalha('', null, 'America/Sao_Paulo'), 'Não consegui verificar agora. Tente de novo. Continua valendo a última verificação completa.');
    assert.match(trecho('async function verificar(', 'async function instalar('), /textoDaVerificacaoFalha\(r\.erro, st\?\.verificadoEm, fusoDaTela\(st\?\.fuso\)\)/);
  });

  console.log(`check-servidor-tela: ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
