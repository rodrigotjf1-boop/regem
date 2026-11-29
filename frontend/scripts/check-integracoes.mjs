// Confere os textos de Configurações › Aplicativos conectados e do DMS Graph (auditoria de Integrações R1, 29/11/2026):
// a coluna "Recebe" diz EXATAMENTE as permissões concedidas, com uma palavra para cada permissão do catálogo do servidor
// (INT-R1-30); o caminho para religar segue a via da ligação — o clique volta pelo clique (INT-R1-29); e o selo da reserva
// de IA diz o mesmo que o texto quando a empresa não tem chave de IA.
// Uso: npm run check:integracoes
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'check-integracoes-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const T = await carregar(join(aqui, '..', 'src', 'components', 'integracoes', 'textos.ts'), 'textos.mjs');
  const G = await carregar(join(aqui, '..', 'src', 'components', 'integracoes', 'graph-situacao.ts'), 'graph-situacao.mjs');

  caso('"Recebe": só cupons não vira "cupons e usos"; os dois juntos, sim', () => {
    assert.equal(T.resumoDoAcesso(['cupons.ler'], 'liame').recebe, 'Cupons');
    assert.equal(T.resumoDoAcesso(['cupons.uso.ler'], 'liame').recebe, 'Usos de cupom');
    assert.equal(T.resumoDoAcesso(['pedidos.ler', 'cupons.ler', 'cupons.uso.ler'], 'liame').recebe, 'Pedidos, cupons e usos');
  });

  caso('"Recebe": a disponibilidade do RegeMBoard e a leitura isolada dos avisos de cliente esquecido aparecem', () => {
    assert.equal(T.resumoDoAcesso(['catalogo.ler', 'catalogo.disponibilidade.ler'], 'regemboard').recebe, 'Produtos e adicionais, o que está esgotado');
    assert.equal(T.resumoDoAcesso(['clientes.anonimizacao.ler'], 'liame').recebe, 'Avisos de cliente esquecido');
    assert.equal(T.resumoDoAcesso([], 'liame').recebe, '—');
  });

  caso('as notas de ação continuam (criar cupom, lançar a venda do totem)', () => {
    assert.equal(T.resumoDoAcesso(['pedidos.ler', 'cupons.criar'], 'liame').nota, 'Cria cupom de campanha');
    assert.equal(T.resumoDoAcesso(['totem.catalogo.ler', 'totem.vendas.lancar'], 'gogem').nota, 'Lança as vendas do totem');
    assert.equal(T.resumoDoAcesso(['totem.catalogo.ler', 'totem.vendas.lancar'], 'gogem').recebe, 'Cardápio do totem');
  });

  caso('toda permissão do catálogo do servidor tem a sua palavra (nenhuma some da coluna)', () => {
    const fonte = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'integracao-api', 'escopos.ts'), 'utf8');
    const bloco = fonte.slice(fonte.indexOf('export const ESCOPOS_INTEGRACAO = ['), fonte.indexOf('] as const;'));
    const escopos = [...bloco.matchAll(/'([a-z0-9.]+)'/g)].map((m) => m[1]);
    assert.ok(escopos.length >= 19, `achei só ${escopos.length} permissões no escopos.ts`);
    const sem = escopos.filter((e) => !(e in T.RESUMO_DA_PERMISSAO));
    assert.deepEqual(sem, [], `permissões sem palavra em RESUMO_DA_PERMISSAO: ${sem.join(', ')}`);
  });

  const clique = { via: 'clique' };
  const token = { via: 'distribuicao' };
  caso('religar: a ligação de empresa feita pelo clique manda ao aplicativo, não ao suporte', () => {
    const app = (acessos) => ({ cliente: 'regemcast', rotulo: 'RegemCast', abrangencia: 'empresa', acessos });
    assert.match(T.comoMudar(app([clique])), /comece pelo RegemCast/);
    assert.match(T.comoMudar(app([token])), /fale com o suporte/);
  });

  caso('revogar o GoGeM: a volta é pelo clique quando a ligação veio dele; pelo token quando veio da distribuição', () => {
    const app = { cliente: 'gogem', acessos: [] };
    assert.match(T.fraseAoRevogar(app, clique), /ligue de novo pelo GoGeM/);
    assert.match(T.fraseAoRevogar(app, token), /token novo/);
    assert.equal(T.fraseAoRevogar({ cliente: 'liame' }, clique), undefined);
  });

  const mes = new Date().toISOString().slice(0, 7);
  const graph = (reservaIa) => ({ ligacao: { franquia: { mes, usados: 500, total: 500, em: '', doMesAtual: true } }, reservaIa });
  caso('franquia do Graph esgotada SEM chave de IA: o selo não diz "IA da empresa"', () => {
    const r = G.quemLeAgora(graph(false));
    assert.match(r.selo, /^Cliente escreve até /);
    assert.match(r.texto, /pede para o cliente escrever/);
  });
  caso('controle: com a chave de IA, o selo e o texto dizem "IA da empresa"', () => {
    const r = G.quemLeAgora(graph(true));
    assert.match(r.selo, /^IA da empresa até /);
    assert.match(r.texto, /IA da empresa/);
  });

  console.log(`check-integracoes: ${n} casos OK`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
