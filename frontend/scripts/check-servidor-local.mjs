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
    const anterior = { fase: 'ok', ts: '2026-11-28T23:41:10.1234567-03:00' }; // o formato do PowerShell (Get-Date -Format o)
    assert.equal(S.situacaoDaTentativa(anterior, pedidoEm), 'aguardando');
    assert.equal(S.situacaoDaTentativa({ fase: 'erro', ts: '2026-11-29T09:59:50-03:00' }, pedidoEm), 'aguardando');
    assert.equal(S.situacaoDaTentativa(null, pedidoEm), 'aguardando');
    // O primeiro sinal desta tentativa (o PowerShell grava logo depois do pedido; folga para o arredondamento).
    assert.equal(S.situacaoDaTentativa({ fase: 'baixando', ts: '2026-11-29T10:00:00.5000000-03:00' }, pedidoEm), 'em_curso');
    assert.equal(S.situacaoDaTentativa({ fase: 'instalando', ts: '2026-11-29T09:59:59-03:00' }, pedidoEm), 'em_curso');
    assert.equal(S.situacaoDaTentativa({ fase: 'ok', ts: '2026-11-29T10:03:00-03:00' }, pedidoEm), 'ok');
    assert.equal(S.situacaoDaTentativa({ fase: 'erro', ts: '2026-11-29T10:03:00-03:00' }, pedidoEm), 'erro');
    // Sem a hora do pedido (servidor antigo, ou acompanhando uma que já estava rodando): vale o que estiver lá.
    assert.equal(S.situacaoDaTentativa(anterior, null), 'ok');
    // A tela usa a regra no acompanhamento e nos botões (o `ok` antigo não destrava "Instalar agora").
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.match(pagina, /situacaoDaTentativa\(s\.progresso, pedidoEm\)/);
    assert.match(pagina, /const ocupado = monitorando && sitAtual !== 'ok' && sitAtual !== 'erro';/);
    assert.match(pagina, /setPedidoEm\(r\?\.pedidoEm \?\? null\)/);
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
