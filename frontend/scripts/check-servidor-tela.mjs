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

  console.log(`check-servidor-tela: ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
