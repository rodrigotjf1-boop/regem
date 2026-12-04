// Confere Configurações › Alertas do KDS (`src/app/kds/alertas/alertas-tela.tsx`, regras em `src/lib/kds-alertas.ts`) com os
// cenários da auditoria do KDS, rodada 1 do prompt único (03/12/2026):
//  · KDS-R1-48: ligar duas regras e as releituras voltarem na ordem INVERSA — a tela ficava com uma desligada (o servidor com as
//    duas ligadas). Só a leitura mais nova pinta (`soAMaisNova`) e a gravação confirmada entra na linha dela (`comAlertaGravado`);
//  · KDS-R1-53: 503 só nas consultas das lojas e dos KDS — a gaveta dizia "Nenhum KDS cadastrado nesta loja" e o erro geral
//    ficava vazio. A falha é falha (`listaLida`, `ajudaDosKds`), ficam os últimos destinos e o alcance só muda com as duas lidas.
// Uso: npm run check:kds-alertas
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-kds-alertas-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}
const L = await carregar(join(raiz, 'lib', 'leitura-mais-nova.ts'), 'leitura.mjs');
const A = await carregar(join(raiz, 'lib', 'kds-alertas.ts'), 'alertas.mjs');
const fonte = readFileSync(join(raiz, 'app', 'kds', 'alertas', 'alertas-tela.tsx'), 'utf8').replace(/\r\n/g, '\n');

let n = 0;
const casoAssincrono = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

/** Uma leitura que a prova responde quando quiser (o retrato do servidor é o do instante em que a leitura saiu). */
function servidorFalso() {
  const regras = { a: { id: 'a', titulo: 'Lavar as mãos', ativo: false }, b: { id: 'b', titulo: 'Conferir o óleo', ativo: false } };
  const pendentes = [];
  return {
    regras,
    gravar(id, ativo) {
      regras[id] = { ...regras[id], ativo, updatedAt: `t${pendentes.length}` };
      return { ...regras[id] };
    },
    ler() {
      const retrato = [{ ...regras.a }, { ...regras.b }];
      return new Promise((res) => pendentes.push(() => res(retrato)));
    },
    entregar(i) {
      pendentes[i]();
    },
  };
}
const ativos = (lista) => lista.filter((x) => x.ativo).map((x) => x.id).sort();
const volta = () => new Promise((r) => setTimeout(r, 0));

try {
  await casoAssincrono('KDS-R1-48: ligar duas regras e as releituras voltarem na ordem inversa — a tela fica com as duas ligadas', async () => {
    // o defeito reproduzido: cada releitura que chega pinta a lista (o jeito antigo)
    {
      const s = servidorFalso();
      let lista = [{ ...s.regras.a }, { ...s.regras.b }];
      s.gravar('a', true);
      const l1 = s.ler().then((r) => (lista = r));
      s.gravar('b', true);
      const l2 = s.ler().then((r) => (lista = r));
      s.entregar(1);
      await l2;
      s.entregar(0);
      await l1;
      assert.deepEqual(ativos([s.regras.a, s.regras.b]), ['a', 'b'], 'o servidor terminou com as duas ligadas');
      assert.deepEqual(ativos(lista), ['a'], 'o jeito antigo: a releitura velha, chegando por último, desligava a B na tela');
    }
    // agora: a fila de leituras + a gravação confirmada na linha dela
    const s = servidorFalso();
    let lista = [{ ...s.regras.a }, { ...s.regras.b }];
    const ler = L.soAMaisNova();
    const carregar = () => ler(() => s.ler(), (r) => (lista = r));
    const l0 = carregar(); // a leitura da abertura, ainda no caminho
    lista = A.comAlertaGravado(lista, s.gravar('a', true));
    assert.deepEqual(ativos(lista), ['a'], 'a gravação confirmada entra na linha dela na hora');
    const l1 = carregar();
    lista = A.comAlertaGravado(lista, s.gravar('b', true));
    const l2 = carregar();
    s.entregar(2);
    await l2;
    s.entregar(1);
    await l1;
    s.entregar(0);
    await l0;
    assert.deepEqual(ativos(lista), ['a', 'b'], 'as releituras velhas, chegando depois, não desligam a B');
    // a releitura mais nova que volta pinta (e traz o que o servidor tem)
    s.gravar('a', false); // outra aba desligou a A
    const l3 = carregar();
    s.entregar(3);
    await l3;
    assert.deepEqual(ativos(lista), ['b']);
    await volta();
  });

  caso('KDS-R1-48: a resposta da gravação mexe só na linha dela; sem id ou sem lista, nada muda', () => {
    const lista = [{ id: 'a', titulo: 'A', ativo: false }, { id: 'b', titulo: 'B', ativo: true }];
    assert.deepEqual(A.comAlertaGravado(lista, { id: 'a', ativo: true }), [{ id: 'a', titulo: 'A', ativo: true }, { id: 'b', titulo: 'B', ativo: true }]);
    assert.equal(A.comAlertaGravado(lista, { ok: true }), lista, 'resposta sem id: a lista fica');
    assert.equal(A.comAlertaGravado(lista, { id: 'z', ativo: true }), lista, 'alerta que a lista não tem: a releitura traz');
    assert.equal(A.comAlertaGravado(null, { id: 'a' }), null);
    // a chave de cada alerta: ligar dois ao mesmo tempo não solta a chave do outro
    let g = A.comGravando(new Set(), 'a', true);
    g = A.comGravando(g, 'b', true);
    g = A.comGravando(g, 'a', false);
    assert.deepEqual([...g], ['b']);
  });

  caso('KDS-R1-48: a tela usa a fila de leituras e a gravação por id (e a releitura que falha não apaga a lista)', () => {
    assert.match(fonte, /const ler = useRef\(soAMaisNova\(\)\)\.current;/);
    assert.match(fonte, /ler\(\s*\(\) => api\.kdsAlertas\(\),/);
    assert.match(fonte, /setLista\(\(l\) => comAlertaGravado\(l, gravado\)\);/);
    assert.match(fonte, /ocupada=\{gravando\.has\(a\.id\)\}/);
    assert.doesNotMatch(fonte, /setGravando\(a\.id\)/, 'a chave de um alerta não é mais a de todos');
    assert.match(fonte, /if \(jaLida\.current\) return setAvisoLista\(msg\);/);
  });

  await casoAssincrono('KDS-R1-53: 503 nas lojas e nos KDS — a gaveta diz que não leu (com "Tentar de novo"), nunca "Nenhum KDS cadastrado"', async () => {
    const telasLidas = (r) => A.listaLida(r, (x) => ({ id: String(x.id), nome: String(x.nome), unidadeId: x.unidadeId ?? null }));
    // a leitura como a tela faz: a falha (ou a resposta fora do formato) marca 'erro' e guarda a última lista boa
    let telas = [];
    let estado = 'carregando';
    const lerTelas = L.soAMaisNova();
    const ler = (buscar) =>
      lerTelas(
        buscar,
        (t) => {
          const l = telasLidas(t);
          if (l) telas = l;
          estado = l ? 'ok' : 'erro';
        },
        () => (estado = 'erro'),
      );
    const erro503 = () => Promise.reject(Object.assign(new Error('Serviço indisponível'), { status: 503 }));
    await ler(erro503);
    assert.equal(estado, 'erro');
    const daLoja = telas.filter((t) => !t.unidadeId || t.unidadeId === 'loja-1');
    const destinos = A.estadoDosDestinos('erro', estado);
    const ajuda = A.ajudaDosKds(destinos, daLoja.length, true);
    assert.equal(ajuda.falhou, true);
    assert.doesNotMatch(ajuda.texto, /Nenhum KDS cadastrado/, 'a falha não vira "nenhum KDS"');
    assert.match(ajuda.texto, /Não consegui ler as lojas e os KDS agora\./);
    assert.equal(A.alcancePodeMudar('erro', estado), false, 'o alcance da regra não muda sem as duas listas');
    // o controle do auditor: a mesma loja e o mesmo KDS devolvidos com sucesso
    await ler(() => Promise.resolve([{ id: 'k1', nome: 'Chapa', unidadeId: 'loja-1' }]));
    assert.equal(estado, 'ok');
    assert.deepEqual(telas.map((t) => t.nome), ['Chapa']);
    assert.equal(A.alcancePodeMudar('ok', estado), true);
    assert.equal(A.ajudaDosKds('ok', 1, true).texto, 'Aparece em todos os KDS da loja.');
    // e depois falha de novo: o KDS conhecido FICA (e o alcance trava até ler de novo)
    await ler(erro503);
    assert.deepEqual(telas.map((t) => t.nome), ['Chapa'], 'os últimos destinos conhecidos ficam');
    assert.equal(A.alcancePodeMudar('ok', estado), false);
    // resposta fora do formato é falha, não lista vazia
    await ler(() => Promise.resolve({ erro: 'x' }));
    assert.equal(estado, 'erro');
    assert.deepEqual(telas.map((t) => t.nome), ['Chapa']);
  });

  caso('KDS-R1-53: "Nenhum KDS cadastrado nesta loja" só com a leitura certa e vazia; lendo, diz que está lendo', () => {
    assert.match(A.ajudaDosKds('ok', 0, true).texto, /^Nenhum KDS cadastrado nesta loja/);
    assert.equal(A.ajudaDosKds('carregando', 0, true).texto, 'Lendo as lojas e os KDS…');
    assert.match(A.ajudaDosKds('ok', 2, false).texto, /^Aparece só nos KDS marcados/);
    assert.equal(A.estadoDosDestinos('ok', 'carregando'), 'carregando');
    assert.equal(A.estadoDosDestinos('carregando', 'erro'), 'erro');
    assert.equal(A.estadoDosDestinos('ok', 'ok'), 'ok');
    assert.equal(A.listaLida(null, (x) => x), null);
    assert.deepEqual(A.listaLida([{ id: 'x' }, null], (x) => x.id), ['x']);
  });

  caso('KDS-R1-53: a tela não troca a falha por lista vazia e trava o alcance até ler de novo', () => {
    assert.doesNotMatch(fonte, /\.catch\(\(\) => setLojas\(\[\]\)\)/, 'a falha das lojas não vira lista vazia');
    assert.doesNotMatch(fonte, /\.catch\(\(\) => setTelas\(\[\]\)\)/, 'a falha dos KDS não vira lista vazia');
    assert.match(fonte, /const ajuda = ajudaDosKds\(destinos, daLoja\.length, form\.kdsIds === null\);/);
    assert.equal((fonte.match(/disabled=\{!podeMudar\}/g) ?? []).length, 3, 'a loja, "Todos os KDS" e cada KDS travados na falha');
    assert.match(fonte, /<AvisoDosDestinos texto=\{ajuda\.texto\} aoTentar=\{aoLerDestinos\} \/>/);
    assert.doesNotMatch(fonte, /daLoja\.length === 0\s*\?\s*'Nenhum KDS cadastrado/, 'o texto do vazio sai da regra, não da lista crua');
  });

  console.log(`\ncheck:kds-alertas — ${n} conferências certas`);
} catch (e) {
  console.error('\n✗ check:kds-alertas falhou:', e?.message ?? e);
  process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
