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
    assert.match(tela, /lerFilaUma\(\s*\(\) => api\.impressaoFila\((true)?\)/);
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
    // Rodada 4: além das tentativas, a VERSÃO do trabalho que o diálogo mostrava (o erro novo com o mesmo contador é outro).
    assert.match(tela, /const visto = \{ tentativas: Number\(job\.tentativas\), \.\.\.\(typeof job\.versao === 'string' \? \{ versao: job\.versao \} : \{\}\) \};/);
    assert.match(tela, /api\.reimprimir\(job\.id, destino \|\| null, visto\)/);
    assert.match(tela, /e instanceof ApiError && e\.status === 409/);
    const apiTs = readFileSync(join(src, 'lib', 'api.ts'), 'utf8');
    assert.match(apiTs, /reimprimir: \(id: string, equipamentoId\?: string \| null, visto\?: \{ tentativas\?: number; versao\?: string \}\) =>/);
  });

  // ===== Rodada 4 (30/11/2026) =====
  // IMP-R4-12: 300 descartes mais recentes escondiam o cupom com erro — o painel dizia "nenhuma falha". A tela pede os TOTAIS
  // reais e o título conta a falha pelo servidor; com o que pede ação além do que veio, diz quantos mostra.
  const { resumoDaFila } = await carregar(join(src, 'lib', 'resumo-da-fila.ts'), 'resumo-da-fila.mjs');
  caso('IMP-R4-12: o título conta a falha e o total pelos totais do servidor, não pela lista carregada', () => {
    const lista = [{ status: 'erro' }, ...Array.from({ length: 40 }, () => ({ status: 'descartado' })), { status: 'impresso' }];
    const r = resumoDaFila(lista, { naFila: 0, falharam: 1, descartadas: 300, impressas: 3 });
    assert.equal(r.total, 304);
    assert.match(r.extra, /^1 falhou · das impressas e descartadas, só as mais recentes$/);
    // o que pede ação além do que veio
    const cortada = resumoDaFila([{ status: 'erro' }, { status: 'pendente' }], { naFila: 400, falharam: 2, descartadas: 0, impressas: 0 });
    assert.match(cortada.extra, /^2 falharam · mostrando 2 de 402 que pedem ação · das impressas, só as mais recentes$/);
    // o servidor antigo (sem totais): conta a lista, como antes
    assert.deepEqual(resumoDaFila([{ status: 'impresso' }], null), { total: 1, extra: 'nenhuma falha · das impressas, só as mais recentes' });
  });
  caso('IMP-R4-12: Equipamentos pede a fila com os totais e aceita a lista do servidor antigo', () => {
    const tela = readFileSync(join(src, 'app', 'equipamentos', 'page.tsx'), 'utf8');
    assert.match(tela, /\(\) => api\.impressaoFila\(true\)/);
    assert.match(tela, /setFila\(Array\.isArray\(r\) \? r : \(r\?\.itens \?\? \[\]\)\)/);
    assert.match(tela, /<FilaDeImpressao fila=\{fila\} totais=\{totaisFila\}/);
    const fila = readFileSync(join(src, 'components', 'equipamentos', 'fila-impressao.tsx'), 'utf8');
    assert.match(fila, /const resumo = resumoDaFila\(lista, totais\);/);
    assert.doesNotMatch(fila, /total=\{lista\.length\}/);
  });
  // IMP-R4-11: a etiquetadora recebe uma ETIQUETA de teste — o aviso diz que foi a etiqueta.
  caso('IMP-R4-11: "Imprimir teste" avisa quando saiu a etiqueta de teste', () => {
    const tela = readFileSync(join(src, 'app', 'equipamentos', 'page.tsx'), 'utf8');
    assert.match(tela, /r\?\.etiqueta\s*\?\s*'Etiqueta de teste enviada\.'/);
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

  // ===== Rodada 5 (01/12/2026) =====
  // IMP-R5-01: o "Reimprimir" oferecia a etiquetadora ZPL/EPL para o CUPOM (o servidor aceitava e o PC mandava ESC/POS à Zebra).
  // A regra documento × linguagem é UMA: o MESMO texto na tela e no servidor (V74) — qualquer diferença reprova.
  const regraTela = join(src, 'lib', 'documento-da-impressora.ts');
  const regraServidor = join(aqui, '..', '..', 'backend', 'src', 'modules', 'producao-pedido', 'documento-da-impressora.ts');
  const textoSemCr = (f) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
  caso('IMP-R5-01: a regra documento × impressora da tela é o MESMO texto da do servidor', () => {
    let servidor = null;
    try {
      servidor = textoSemCr(regraServidor);
    } catch {
      // Imagem só do frontend (Docker): o arquivo do servidor não está aqui; o CI (repositório inteiro) confere.
    }
    if (servidor !== null) assert.equal(textoSemCr(regraTela), servidor, 'documento-da-impressora.ts difere entre a tela e o servidor');
  });
  const docImp = await carregar(regraTela, 'documento-da-impressora.mjs');
  caso('IMP-R5-01: cupom e produção só em ESC/POS; a etiqueta em ZPL, EPL ou ESC/POS (como o renderizador escolhe)', () => {
    const { impressoraServeAoDocumento: serve, documentoDoTrabalho: doc, linguagemDaImpressora: lingua } = docImp;
    // o documento pelo que o renderizador lê: o cabeçalho @ETIQUETA; senão a via
    assert.equal(doc('@ETIQUETA:60x40;v=2;d=x', 'etiqueta'), 'etiqueta');
    assert.equal(doc('@ETIQUETA:40x40', 'teste'), 'etiqueta'); // o teste da etiquetadora (IMP-R4-11) é etiqueta
    assert.equal(doc('@CB *** REIMPRESS', 'cliente'), 'cupom');
    assert.equal(doc('PEDIDO 12', 'producao'), 'producao');
    assert.equal(doc('PEDIDO 12', 'entregador'), 'cupom');
    assert.equal(doc(null, null), 'cupom');
    // a linguagem como `renderEscpos`: zpl/epl (sem caixa); o resto (vazio, desconhecido) é ESC/POS
    assert.equal(lingua('ZPL'), 'zpl');
    assert.equal(lingua('epl'), 'epl');
    assert.equal(lingua(null), 'escpos');
    assert.equal(lingua('tspl'), 'escpos');
    for (const [documento, aceitas] of [['cupom', ['escpos']], ['producao', ['escpos']], ['etiqueta', ['zpl', 'epl', 'escpos']]]) {
      for (const l of ['escpos', 'zpl', 'epl', 'ZPL', null]) {
        const esperado = aceitas.includes(String(l || 'escpos').toLowerCase());
        assert.equal(serve(documento, l), esperado, `${documento} × ${l}`);
      }
    }
    assert.equal(serve('desconhecido', 'zpl'), false); // documento desconhecido = texto ESC/POS
    assert.match(docImp.motivoDaImpressoraQueNaoServe('cupom', 'Zebra', 'zpl'), /^A Zebra é etiquetadora \(ZPL\) e não imprime o cupom\. Escolha uma impressora de cupom \(ESC\/POS\) da loja\.$/);
  });
  caso('IMP-R5-01: o "Reimprimir" só oferece as que servem, tira "a mesma" que não serve e trata a recusa sem fechar', () => {
    const tela = readFileSync(join(src, 'components', 'equipamentos', 'fila-impressao.tsx'), 'utf8');
    assert.match(tela, /from '@\/lib\/documento-da-impressora'/);
    assert.match(tela, /const serve = \(e: any\) => !doc \|\| impressoraServeAoDocumento\(doc, e\.linguagemEtiqueta\);/);
    assert.match(tela, /const peloFormato = daLojaAtivas\.filter\(serve\);/);
    assert.match(tela, /<option value="" disabled=\{atualNaoServe\}>A mesma impressora<\/option>/);
    assert.match(tela, /e\.status === 409 && e\.code === 'IMPRESSORA_NAO_SERVE'/);
  });

  // ===== 24/12/2026 — a via de produção só em impressora de produção =====
  // Pedido do dono: "via de produção nao pode ser reimpressa em via de caixa, impressora que imprime via de caixa nao recebe via
  // de produção". A regra é a mesma nos dois lados (`impressoraRecebeProducao`, no arquivo que o check acima já compara).
  caso('24/12: a via de produção não vai para a impressora do caixa (a regra, o "Reimprimir" e a impressora do KDS)', () => {
    const { impressoraRecebeProducao: recebe, motivoDaImpressoraSemProducao: motivo } = docImp;
    // a loja com impressora de produção: só a de produção recebe
    assert.equal(recebe(true, true), true);
    assert.equal(recebe(false, true), false);
    assert.equal(recebe(null, true), false);
    assert.equal(recebe(undefined, true), false);
    // a loja sem nenhuma de produção (uma impressora só): a que ela tem serve, como antes
    assert.equal(recebe(false, false), true);
    assert.equal(recebe(null, false), true);
    assert.match(motivo('Caixa delivery'), /^A Caixa delivery não faz produção \(é de caixa\) e não recebe a via de produção\. Escolha uma impressora de produção da loja\.$/);
    const fila = readFileSync(join(src, 'components', 'equipamentos', 'fila-impressao.tsx'), 'utf8');
    assert.match(fila, /const recebe = \(e: any\) => doc !== 'producao' \|\| impressoraRecebeProducao\(e\.fazProducao, lojaTemProducao\);/);
    assert.match(fila, /const opcoes = peloFormato\.filter\(recebe\);/);
    assert.match(fila, /const atualNaoServe = !!atual && \(!serve\(atual\) \|\| !recebe\(atual\)\);/);
    const form = readFileSync(join(src, 'components', 'equipamentos', 'equipamento-form.tsx'), 'utf8');
    assert.match(form, /const impressorasDeProducao = impressoras\.filter\(\(e\) => impressoraRecebeProducao\(e\.fazProducao, lojaTemProducao\)\);/);
    assert.match(form, /\{impressorasDeProducao\.map\(\(i\) => <option key=\{i\.id\} value=\{i\.id\}>\{i\.nome\}<\/option>\)\}/);
    // o servidor aplica a mesma regra na chegada, no KDS e na reimpressão (na imagem só do frontend, o arquivo não está aqui)
    let svc = null;
    try {
      svc = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'producao-pedido', 'producao-pedido.service.ts'), 'utf8');
    } catch {
      // o CI (repositório inteiro) confere
    }
    if (svc !== null) {
      assert.match(svc, /if \(!recebeProducao\(d\.equipamentoId\)\)/); // destino explícito no roteamento
      assert.match(svc, /emUso\.some\(\(e\) => e\.id === id\) && recebe\(id\)/); // as marcadas no modelo de produção
      assert.match(svc, /if \(alvo && !recebe\(alvo\)\)/); // a impressora escolhida no KDS
      assert.match(svc, /message: motivoDaImpressoraSemProducao\(destino\.nome\)/); // a reimpressão
    }
  });

  // ===== Rodada 6 (01/12/2026) =====
  // IMP-R6-07: a impressora da etapa do KDS (o ticket = a via de produção) era escolhida entre TODAS as da loja — a etiquetadora
  // ZPL/EPL recebia a ficha em ESC/POS. A tela oferece só as que servem (o servidor recusa as outras com a mesma regra).
  caso('IMP-R6-07: o "Impressora de destino" do KDS só oferece as que imprimem a via de produção', () => {
    const tela = readFileSync(join(src, 'components', 'equipamentos', 'equipamento-form.tsx'), 'utf8');
    assert.match(tela, /import \{ impressoraRecebeProducao, impressoraServeAoDocumento \} from '@\/lib\/documento-da-impressora';/);
    assert.match(tela, /const impressoras = ativos\.filter\(\(e\) => e\.tipo === 'impressora' && daUnidade\(e\) && impressoraServeAoDocumento\('producao', e\.linguagemEtiqueta\)\);/);
    const { impressoraServeAoDocumento: serve } = docImp;
    assert.deepEqual(['escpos', 'zpl', 'epl', null].map((l) => serve('producao', l)), [true, false, false, true]);
  });

  // IMP-R6-08: duas abas editando perfis personalizados diferentes — a tela relia a lista e mandava a lista INTEIRA (a 2ª aba
  // devolvia o perfil da 1ª como era; a lista lida antes de uma exclusão recriava o excluído). Agora vai a OPERAÇÃO deste perfil.
  caso('IMP-R6-08: o perfil personalizado é gravado pela operação dele (salvar/excluir pelo id), nunca a lista inteira', () => {
    const tela = readFileSync(join(src, 'components', 'impressao', 'perfis-cupom.tsx'), 'utf8');
    const gravar = tela.slice(tela.indexOf('async function gravarPerfil('), tela.indexOf('export function PerfisCupom('));
    assert.match(gravar, /cupomPerfilPersonalizado: excluir \? \{ acao: 'excluir', id: p\.id \} : \{ acao: 'salvar', novo: !!p\._novo, perfil: customParaSalvar\(p\) \}/);
    assert.doesNotMatch(gravar, /_custom:/);
    assert.doesNotMatch(gravar, /api\.cupomPerfis\(\)/);
  });

  // IMP-R6-09: "Duplicar" perdia o aumento do cupom inteiro — a cópia de "Produção – balcão" (2 passos) reabria com aumento zero.
  const { copiaDoPerfil } = await carregar(join(src, 'lib', 'copia-do-perfil.ts'), 'copia-do-perfil.mjs');
  caso('IMP-R6-09: a cópia leva o aumento (0, 1 e 2) e é NOVA; a tela usa a cópia da lib e salva o aumento', () => {
    for (const aumento of [0, 1, 2]) {
      const copia = copiaDoPerfil({ nome: 'Produção – balcão', descricao: 'x', grupo: 'producao', aumento, campos: [{ key: 'itens', fixo: true }] }, 'custom_c');
      assert.equal(copia.aumento, aumento);
      assert.equal(copia._novo, true);
      assert.equal(copia.campos[0].fixo, false);
    }
    assert.equal('aumento' in copiaDoPerfil({ nome: 'A', campos: [] }, 'custom_c'), false); // sem aumento na origem: nada inventado
    const tela = readFileSync(join(src, 'components', 'impressao', 'perfis-cupom.tsx'), 'utf8');
    assert.match(tela, /const copia = copiaDoPerfil\(p, novoId\(\)\);/);
    assert.match(tela, /\.\.\.\(Number\.isFinite\(Number\(p\.aumento\)\) \? \{ aumento: aumentoDe\(p\) \} : \{\}\),/);
  });
  let perfisDoServidor = null;
  try {
    perfisDoServidor = await carregar(join(aqui, '..', '..', 'backend', 'src', 'modules', 'delivery', 'cupom-perfis.ts'), 'cupom-perfis.mjs');
  } catch {
    // Imagem só do frontend (Docker): o arquivo do servidor não está aqui; o CI (repositório inteiro) confere.
  }
  if (perfisDoServidor) {
    caso('IMP-R6-09: a cópia de "Produção – balcão" reabre no servidor com a MESMA escala de impressão da origem (0, 1 e 2 passos)', () => {
      const { perfilEfetivo, perfilCustom, subirNivelDaFonte } = perfisDoServidor;
      const escalas = (p) => p.campos.map((c) => subirNivelDaFonte(!!c.mini, c.escala ?? 1, Number(p.aumento) || 0));
      for (const aumento of [0, 1, 2]) {
        const origem = perfilEfetivo('producao_balcao', { aumento });
        const copia = copiaDoPerfil(origem, 'custom_copia');
        // como a tela salva (`customParaSalvar`) e o servidor reabre (`perfilCustom`)
        const reaberta = perfilCustom({ id: copia.id, nome: copia.nome, descricao: copia.descricao, grupo: copia.grupo, campos: copia.campos, aumento: copia.aumento });
        assert.deepEqual(escalas(reaberta), escalas(origem), `aumento ${aumento}`);
      }
    });
  }

  // Onde cada documento sai (22/12/2026, o "Caixa do delivery"): a tela lê, mostra e grava cada documento pela lista DOCUMENTOS
  // da página — o documento que o servidor conhece e a lista esquece nunca aparece para escolher (nem volta da gravação).
  const docsDe = (texto, re, onde) => {
    const m = texto.match(re);
    assert.ok(m, `não achei a lista de documentos em ${onde}`);
    return [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort();
  };
  const pagina = readFileSync(join(src, 'app', 'impressao', 'page.tsx'), 'utf8');
  const componente = readFileSync(join(src, 'components', 'impressao', 'onde-cada-documento.tsx'), 'utf8');
  const daPagina = docsDe(pagina, /const DOCUMENTOS = \[([^\]]*)\] as const;/, 'app/impressao/page.tsx');
  caso('Onde cada documento sai: a página e o componente têm os mesmos documentos, com o "Caixa do delivery"', () => {
    assert.deepEqual(docsDe(componente, /export type Documento = ([^;]*);/, 'onde-cada-documento.tsx'), daPagina);
    assert.ok(daPagina.includes('caixa_delivery'));
    assert.match(componente, /id: 'caixa_delivery',\s*rotulo: 'Caixa do delivery',/);
    assert.ok(daPagina.includes('cancelamento_delivery')); // 02/01/2027: o comprovante do cancelamento tem a linha dele
    assert.match(componente, /id: 'cancelamento_delivery',\s*rotulo: 'Cancelamento do delivery',/);
  });
  let regrasDoServidor = null;
  try {
    regrasDoServidor = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'common', 'regras-impressao.ts'), 'utf8');
  } catch {
    // Imagem só do frontend (Docker): o arquivo do servidor não está aqui; o CI (repositório inteiro) confere.
  }
  if (regrasDoServidor) {
    caso('Onde cada documento sai: a tela tem todos os documentos do servidor (`DocumentoImpressao`), nem mais nem menos', () => {
      assert.deepEqual(docsDe(regrasDoServidor, /export type DocumentoImpressao = ([^;]*);/, 'regras-impressao.ts'), daPagina);
    });
  }

  console.log(`\ncheck:impressao-telas — ${n} casos, tudo certo`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
