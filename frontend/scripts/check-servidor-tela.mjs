// Confere as telas do servidor da loja da auditoria do Edge, PDF 345cb252 (07/12/2026), frente J
// (Configurações › Servidor local — atualização, restauração e saúde):
// - EDGE-R1-128: a resposta PERDIDA do pedido de instalar é resultado INCERTO — a tela acompanha a tentativa, reconsulta depois da
//   reconexão (a janela de 90 s recomeça na volta) e só oferece de novo depois de reconciliar a versão e o progresso;
// - EDGE-R1-129: o "Restaurar agora" do diálogo segue a liberação ATUAL e relê o estado antes de enviar;
// - EDGE-R1-109 (cartão de saúde): o cartão relê de minuto em minuto (aba visível) e conta a idade até AGORA;
// - EDGE-R1-114: cada verificação em dia | pede atenção | sem medição — "Está tudo em dia" só com TODAS em dia;
// - EDGE-R1-105 / 126: os avisos da leitura do estado e da verificação que falharam, com a última leitura/verificação conhecida.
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

  console.log(`check-servidor-tela: ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
