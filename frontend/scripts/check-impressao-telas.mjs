// Telas da impressão — auditoria de Impressão, rodada 2 (29/11/2026).
//  IMP-R2-15: a prévia da linha agrupada ("Junto do de cima") segue a regra do papel (`src/lib/previa-agrupada.ts`): Normal,
//             sem negrito, e o 3º campo agrupado em sequência sai na linha dele (antes a prévia mostrava negrito/ampliado e
//             trocava o telefone pelo endereço, enquanto o papel imprimia os três).
//  IMP-R2-16: o selo da impressora em Equipamentos só aceita a leitura de estado MAIS NOVA (a de antes, chegando por último
//             com "pronta", pintava de verde a impressora sem papel).
// Uso: npm run check:impressao-telas
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-impressao-telas-'));
const carregar = async (origem, nome) => {
  writeFileSync(
    join(tmp, nome),
    ts.transpileModule(readFileSync(origem, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2017 },
    }).outputText,
  );
  return import(pathToFileURL(join(tmp, nome)).href);
};
let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const { juntarNaLinhaDeCima, NIVEL_NORMAL } = await carregar(join(src, 'lib', 'previa-agrupada.ts'), 'previa-agrupada.mjs');
  const linha = (txt, extra = {}) => ({ txt, bold: true, lvl: 3, align: 'esquerda', ...extra });

  caso('IMP-R2-15: dois campos agrupados viram UMA linha, Normal e sem negrito (como o @LR do papel)', () => {
    const out = [linha('ANA CLIENTE')];
    assert.equal(juntarNaLinhaDeCima(out, '(21) 99999-0000', true), true);
    assert.deepEqual(out, [{ txt: 'ANA CLIENTE', dir: '(21) 99999-0000', bold: false, lvl: NIVEL_NORMAL, align: 'esquerda' }]);
  });

  caso('IMP-R2-15: o 3º campo agrupado em sequência NÃO troca o 2º — sai na linha dele, como no papel', () => {
    const out = [linha('ANA CLIENTE')];
    juntarNaLinhaDeCima(out, '(21) 99999-0000', true);
    assert.equal(juntarNaLinhaDeCima(out, 'Rua das Laranjeiras, 120', true), false);
    assert.equal(out[0].dir, '(21) 99999-0000');
  });

  caso('IMP-R2-15: campo de cima com várias linhas (ou nenhum) não agrupa — o servidor também não', () => {
    const out = [linha('1x X-SALADA'), linha('   BACON')];
    assert.equal(juntarNaLinhaDeCima(out, 'Mesa 4', false), false);
    assert.equal(out[1].dir, undefined);
    assert.equal(juntarNaLinhaDeCima([], 'Mesa 4', true), false);
  });

  caso('IMP-R2-15: a prévia do perfil usa a regra compartilhada (sem o negrito "anterior.bold || c.negrito")', () => {
    const tela = readFileSync(join(src, 'components', 'impressao', 'perfis-cupom.tsx'), 'utf8');
    assert.match(tela, /juntarNaLinhaDeCima\(out, mock\[0\], anteriorSimples\)/);
    assert.doesNotMatch(tela, /anterior\.bold = anterior\.bold \|\| c\.negrito/);
  });

  // Ressalva da conferência da rodada 2 (30/11/2026): depois do IMP-R2-12 o papel põe EMBAIXO a direita maior que meia linha (o
  // endereço longo agrupado com o nome); a prévia mostrava lado a lado. Mesma regra do `linhasDuasColunas` do edge/escpos.mjs.
  const { direitaVaiEmbaixo, COLUNAS_DA_PREVIA } = await carregar(join(src, 'lib', 'previa-agrupada.ts'), 'previa-agrupada-2.mjs');
  caso('IMP-R2-15: o endereço longo agrupado sai embaixo na prévia, como no papel; o telefone curto continua ao lado', () => {
    assert.equal(COLUNAS_DA_PREVIA, 48);
    assert.equal(direitaVaiEmbaixo('ANA CLIENTE', 'Rua das Laranjeiras, 120, bloco Azul, apto 204'), true);
    assert.equal(direitaVaiEmbaixo('ANA CLIENTE', '(21) 99999-0000'), false);
    assert.equal(direitaVaiEmbaixo('ANA CLIENTE', 'Rua das Laranjeiras, 120, bloco Azul, apto 204', 32), true);
    // O mesmo corte do papel: cabe tudo numa linha → ao lado; não cabe e a direita passa de meia linha → embaixo.
    const papel = readFileSync(join(src, '..', '..', 'backend', 'edge', 'escpos.mjs'), 'utf8');
    assert.match(papel, /if \(right\.length > Math\.floor\(cols \/ 2\) \|\| largura < 4\) return \[\.\.\.emPedacos\(left, cols\), \.\.\.emPedacos\(right, cols\)\];/);
    const tela = readFileSync(join(src, 'components', 'impressao', 'perfis-cupom.tsx'), 'utf8');
    assert.match(tela, /l\.dir !== undefined && direitaVaiEmbaixo\(l\.txt, l\.dir\)/);
  });

  caso('IMP-R2-16: a leitura do estado das impressoras passa pelo "só a mais nova vale"', () => {
    const tela = readFileSync(join(src, 'app', 'equipamentos', 'page.tsx'), 'utf8');
    assert.match(tela, /const lerEstadoUm = useRef\(soAMaisNova\(\)\)\.current/);
    assert.match(tela, /lerEstadoUm\(\s*\(\) => api\.impressorasEstado\(\)/);
    assert.doesNotMatch(tela, /api\s*\.impressorasEstado\(\)\s*\.then/);
  });

  const { soAMaisNova } = await carregar(join(src, 'lib', 'leitura-mais-nova.ts'), 'leitura-mais-nova.mjs');
  // Duas leituras em voo: a de ANTES (pronta) chega por último — o selo fica com a mais nova (sem papel).
  const ler = soAMaisNova();
  let selo = null;
  let soltaAntiga;
  const antiga = ler(() => new Promise((r) => (soltaAntiga = r)), (v) => (selo = v));
  const nova = ler(() => Promise.resolve('sem_papel'), (v) => (selo = v));
  await nova;
  soltaAntiga('pronta');
  await antiga;
  caso('IMP-R2-16: a resposta antiga ("pronta") que chega depois não troca o selo "sem papel"', () => {
    assert.equal(selo, 'sem_papel');
  });

  // ===== Rodada 3 (30/11/2026) =====
  // IMP-R3-09: a 1ª leitura da FILA (o retrato vazio de antes) voltava depois da leitura pedida pela página de teste e apagava a
  // via com falha que a mais nova mostrou. A fila passa pelo mesmo "só a mais nova vale".
  caso('IMP-R3-09: a leitura da fila em Equipamentos passa pelo "só a mais nova vale"', () => {
    const tela = readFileSync(join(src, 'app', 'equipamentos', 'page.tsx'), 'utf8');
    assert.match(tela, /const lerFilaUma = useRef\(soAMaisNova\(\)\)\.current/);
    assert.match(tela, /lerFilaUma\(\s*\(\) => api\.impressaoFila\(\)/);
    assert.doesNotMatch(tela, /setFila\(\(\(await api\.impressaoFila\(\)\)/);
  });
  {
    const lerFila = soAMaisNova();
    let fila = null;
    let soltaPrimeira;
    const primeira = lerFila(() => new Promise((r) => (soltaPrimeira = r)), (v) => (fila = v));
    const segunda = lerFila(() => Promise.resolve(['via com falha']), (v) => (fila = v));
    await segunda;
    soltaPrimeira([]); // o retrato vazio de antes chega por último
    await primeira;
    caso('IMP-R3-09: duas consultas intercaladas — o retrato vazio antigo não apaga a via com falha da leitura mais nova', () => {
      assert.deepEqual(fila, ['via com falha']);
    });
  }

  // IMP-R3-10: marcar Delivery e Salvar; com a resposta a caminho, marcar Balcão — a resposta (só o Delivery) desmarcava o Balcão.
  const { depoisDaGravacao } = await carregar(join(src, 'lib', 'edicao-durante-gravacao.ts'), 'edicao-durante-gravacao.mjs');
  caso('IMP-R3-10: a edição feita durante a gravação fica (e segue não salva); o resto passa a ser o gravado', () => {
    const docs = ['balcao', 'delivery', 'retirada', 'entregador'];
    const naHora = { balcao: 'antigo', delivery: 'novo-d', retirada: 'r', entregador: 'e' };
    const agora = { ...naHora, balcao: 'marcado-durante' };
    const gravados = { balcao: 'antigo', delivery: 'novo-d (do servidor)', retirada: 'r', entregador: 'e' };
    assert.deepEqual(depoisDaGravacao(docs, naHora, agora, gravados), { ...gravados, balcao: 'marcado-durante' });
    const tela = readFileSync(join(src, 'app', 'impressao', 'page.tsx'), 'utf8');
    assert.match(tela, /setRegras\(\(agora\) => depoisDaGravacao\(DOCUMENTOS, naHora, agora, gravadas\)\)/);
    assert.doesNotMatch(tela, /setRegrasSalvas\(gravadas\);\s*setRegras\(gravadas\);/);
  });

  // IMP-R3-01: a confirmação de um diálogo antigo de "Reimprimir" (outro operador já retomou) não pode reabrir o cupom — a tela
  // manda o erro que mostrava (as tentativas) e, no 409, fecha e relê a fila.
  caso('IMP-R3-01: "Reimprimir" manda o que a tela via e trata o 409 relendo a fila', () => {
    const tela = readFileSync(join(src, 'components', 'equipamentos', 'fila-impressao.tsx'), 'utf8');
    assert.match(tela, /api\.reimprimir\(job\.id, destino \|\| null, \{ tentativas: Number\(job\.tentativas\) \}\)/);
    assert.match(tela, /e instanceof ApiError && e\.status === 409/);
    const apiTs = readFileSync(join(src, 'lib', 'api.ts'), 'utf8');
    assert.match(apiTs, /reimprimir: \(id: string, equipamentoId\?: string \| null, visto\?: \{ tentativas\?: number \}\) =>/);
  });

  // Rodada 4 (30/11/2026) — o assistente "Novo PC com impressora".
  const { estacaoDaTentativa, lojaDaTentativa } = await carregar(join(src, 'lib', 'estacao-da-tentativa.ts'), 'estacao-da-tentativa.mjs');
  const assistente = readFileSync(join(src, 'components', 'equipamentos', 'novo-pc-impressora.tsx'), 'utf8');

  caso('IMP-R1-27: depois de uma falha na loja A, trocar para B não reusa a estação de A; voltar para A reusa a dela', () => {
    const deA = { id: 'est-a', nome: 'PC do delivery' };
    const criadas = { [lojaDaTentativa('loja-a')]: deA };
    assert.equal(estacaoDaTentativa(criadas, 'loja-b', 'PC do delivery', []), null); // antes: a de A
    assert.equal(estacaoDaTentativa(criadas, 'loja-a', ' PC do delivery ', []), deA);
    assert.equal(estacaoDaTentativa(criadas, 'loja-a', 'Outro nome', []), null);
    assert.equal(estacaoDaTentativa(criadas, 'loja-a', 'PC do delivery', [{ id: 'est-a' }]), null); // já é uma das existentes
    assert.equal(estacaoDaTentativa({ '': deA }, null, 'PC do delivery', []), deA); // sem loja = a rede
    assert.match(assistente, /estacaoDaTentativa\(criadasPorLoja, unidadeId, nome, existentes\)/);
    assert.match(assistente, /setUnidadeId\(e\.target\.value\);\s*setEscolha\('nova'\);\s*setEstacao\(null\);/);
  });

  caso('IMP-R4-02: o assistente manda só o que ACRESCENTA (o servidor une por id) — nada de ler a regra e mandar a lista', () => {
    assert.match(assistente, /api\.setDeliveryConfig\(\{ impressaoAcrescentar: acrescentar \}, escopo\)/);
    assert.doesNotMatch(assistente, /impressaoRegras: enviar/);
    assert.doesNotMatch(assistente, /api\.deliveryConfig\(escopo\)/);
  });

  console.log(`\ncheck:impressao-telas — ${n} casos, tudo certo`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
