// Confere o recebimento avulso da aba Recebimento (auditoria do Estoque, rodada 2, 29/11/2026):
// - EST-R2-19: a confirmação sem nada recebido NÃO diz "estoque atualizado" — a frase sai das `entradas` que a API devolve;
// - decisão do dono "Nota avulsa repetida": o mesmo número de nota (digitado à mão) do mesmo fornecedor aparece como
//   coincidência no diálogo de confirmar — não bloqueia, porque duas notas diferentes podem ter o mesmo número.
// Uso: npm run check:recebimento
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-recebimento-'));
const js = ts.transpileModule(readFileSync(join(src, 'lib', 'recebimento-avulso.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
writeFileSync(join(tmp, 'recebimento-avulso.mjs'), js);
const { mensagemDaConfirmacao, chaveDoNumero, notaParecida, validadeDaLinha, problemaNosNumeros, seloDaValidadeNaNota } = await import(pathToFileURL(join(tmp, 'recebimento-avulso.mjs')).href);
// EST-R1-62: o resumo da conferência da compra e as duas libs que ele importa (os imports relativos ganham o `.mjs`).
for (const nome of ['campo-opcional', 'total-da-venda', 'conferencia-da-compra'])
  writeFileSync(
    join(tmp, `${nome}.mjs`),
    ts
      .transpileModule(readFileSync(join(src, 'lib', `${nome}.ts`), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } })
      .outputText.replace(/from '\.\/([a-z-]+)'/g, "from './$1.mjs'"),
  );
const { custoDigitado, custoDaLinhaConferida, resumoDaConferencia } = await import(pathToFileURL(join(tmp, 'conferencia-da-compra.mjs')).href);
// EST-R1-84: a linha, o selo, as ações e as situações da aba Recebimento (lib pura, sem import).
writeFileSync(
  join(tmp, 'recebimento-lista.mjs'),
  ts.transpileModule(readFileSync(join(src, 'lib', 'recebimento-lista.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText,
);
const { SITUACOES_DO_RECEBIMENTO, acoesDoRecebimento, linhaDaNota, linhaDoPedido, ordenarRecebimentos, seloDoRecebimento, textoDaDivergencia } = await import(
  pathToFileURL(join(tmp, 'recebimento-lista.mjs')).href
);

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log(`ok - ${nome}`);
};
try {
  caso('zero entradas: conferido, o estoque não mudou (nunca "estoque atualizado")', () => {
    const f = mensagemDaConfirmacao(0);
    assert.match(f, /nenhuma unidade chegou/);
    assert.doesNotMatch(f, /estoque atualizado/);
  });
  caso('com entradas: diz quantas', () => {
    assert.match(mensagemDaConfirmacao(1), /1 entrada no estoque/);
    assert.match(mensagemDaConfirmacao(3), /3 entradas no estoque/);
  });
  caso('a bebida que voltou ao vendedor: o aviso diz o que entrou e pede para separar o resto', () => {
    const separe = 'Deixe separado o que volta ao vendedor.';
    assert.deepEqual([[2, 1], [1, 3], [0, 1]].map(([n, v]) => mensagemDaConfirmacao(n, v)), [
      `Recebimento confirmado: 2 entradas no estoque. ${separe}`, `Recebimento confirmado: 1 entrada no estoque. ${separe}`, `Nada entrou no estoque. ${separe}`,
    ]);
    assert.equal(mensagemDaConfirmacao(3, undefined), mensagemDaConfirmacao(3));
  });
  caso('resposta sem o número (servidor antigo): não promete o estoque', () => {
    assert.equal(mensagemDaConfirmacao(undefined), 'Recebimento confirmado.');
  });
  caso('o número da nota compara pelos dígitos, sem zeros à frente nem pontuação', () => {
    assert.equal(chaveDoNumero('000.123'), '123');
    assert.equal(chaveDoNumero('NF 123'), '123');
    assert.equal(chaveDoNumero(''), '');
    assert.equal(chaveDoNumero('Sem número'), 'semnúmero');
  });
  // EST-R1-42 (auditoria do Estoque, prompt único): quem acha a coincidência é o SERVIDOR (em qualquer data, pelo id do fornecedor);
  // a tela não procura mais na lista do período nem pelo nome do fornecedor.
  caso('EST-R1-42: a coincidência é a que o servidor achou; sem ela (ou servidor antigo), nada', () => {
    const a = { id: 'a', notaRef: '000702', data: '2026-11-30', status: 'conferido' };
    assert.equal(notaParecida({ id: 'b', notaRef: '702', parecida: a })?.id, 'a');
    assert.equal(notaParecida({ id: 'b', notaRef: '702', parecida: null }), null);
    assert.equal(notaParecida({ id: 'b', notaRef: '101', fornecedorNome: 'Distribuidora Igual' }), null);
    assert.equal(notaParecida({ id: 'b', parecida: {} }), null);
    const tela = readFileSync(join(src, 'components', 'estoque', 'recebimento-secao.tsx'), 'utf8');
    assert.match(tela, /notaParecida\(confirmar\)/);
  });
  caso('a aba Recebimento usa a frase e o aviso daqui (nada de "estoque atualizado" fixo)', () => {
    const tela = readFileSync(join(src, 'components', 'estoque', 'recebimento-secao.tsx'), 'utf8');
    assert.doesNotMatch(tela, /Recebimento confirmado — estoque atualizado/);
    assert.match(tela, /mensagemDaConfirmacao\(/);
    assert.match(tela, /notaParecida\(/);
  });
  // EST-R3-01 (auditoria do Estoque, rodada 3): o produto de validade obrigatória leva a data, "sem validade" ou "não sei".
  caso('EST-R3-01: validade obrigatória — a data, "sem validade" ou "não sei" (pendente); nos outros, a data opcional', () => {
    assert.deepEqual(validadeDaLinha({ validade: '2026-12-10', escolhaValidade: 'data' }, true), { validade: '2026-12-10' });
    assert.deepEqual(validadeDaLinha({ validade: '', escolhaValidade: 'sem' }, true), { validadeIndefinida: true });
    assert.deepEqual(validadeDaLinha({ validade: '', escolhaValidade: 'naoSei' }, true), { validadePendente: true });
    assert.deepEqual(validadeDaLinha({ validade: '', escolhaValidade: 'naoSei' }, false), {});
    assert.deepEqual(validadeDaLinha({ validade: '' }, false), {});
    const form = readFileSync(join(src, 'components', 'recebimento', 'recebimento-form.tsx'), 'utf8');
    assert.match(form, /\.\.\.validadeDaLinha\(l, obrigatoria\(l\.itemId\)\)/);
    assert.match(form, /Não sei \(fica pendente\)/);
  });
  // EST-R1-41 (auditoria do Estoque, prompt único): custo −R$ 30 deixava o custo médio negativo; −10 un fechava a nota sem movimento.
  caso('EST-R1-41: custo ou quantidade negativos não saem do formulário; zero (bonificação) e em branco valem', () => {
    const l = (qtdEsperada, qtdRecebida, custoUnitario) => ({ qtdEsperada, qtdRecebida, custoUnitario });
    assert.match(problemaNosNumeros([l('', '10', '-30')]), /linha 1, o custo unitário/);
    assert.match(problemaNosNumeros([l('', '10', '10'), l('', '-10', '10')]), /linha 2, a quantidade recebida/);
    assert.match(problemaNosNumeros([l('-1', '1', '')]), /quantidade esperada/);
    assert.match(problemaNosNumeros([l('', '1', 'abc')]), /negativo ou inválido/);
    assert.equal(problemaNosNumeros([l('', '10', '0')]), null);
    assert.equal(problemaNosNumeros([l('', '0,5'.replace(',', '.'), '30')]), null);
    assert.equal(problemaNosNumeros([l('', '', '')]), null);
    const form = readFileSync(join(src, 'components', 'recebimento', 'recebimento-form.tsx'), 'utf8');
    assert.match(form, /problemaNosNumeros\(validas\)/);
    // `min={0}` sem `step="any"` faria o navegador recusar 0,5 kg (o passo padrão é 1): os dois juntos nos três campos.
    assert.equal((form.match(/min=\{0\}\s+step="any"/g) ?? []).length, 3);
  });
  // EST-R1-43: o dia do pedido recebido é o que o servidor calculou no fuso da loja (`diaRecebida`) — nada de recalcular por São Paulo.
  caso('EST-R1-43: a aba Recebimento mostra o dia do pedido que o servidor calculou (fuso da loja)', () => {
    const tela = readFileSync(join(src, 'components', 'estoque', 'recebimento-secao.tsx'), 'utf8');
    // EST-R1-84: a linha saiu para `lib/recebimento-lista.ts` — o dia continua o `diaRecebida` do servidor, sem fuso no navegador.
    const lib = readFileSync(join(src, 'lib', 'recebimento-lista.ts'), 'utf8');
    const recebido = { id: 'p', nome: 'p', status: 'recebida', diaRecebida: '2026-11-30', dataRecebimento: '2026-12-05', itens: 1 };
    assert.equal(linhaDoPedido(recebido, () => 0).data, '2026-11-30');
    assert.equal(linhaDoPedido({ ...recebido, conferida: false }, () => 0).data, '2026-11-30'); // o recebido sem conferência também
    assert.doesNotMatch(tela, /timeZone: 'America\/Sao_Paulo'/);
    assert.doesNotMatch(lib, /timeZone/);
  });
  // EST-R1-44: a gaveta "Novo pedido de compra" manda a chave da intenção (V149) — guardada ANTES do envio, liberada só pela
  // resposta ou pela recusa 4xx, presa à pessoa e à loja (o mesmo jeito da perda, das etiquetas e da lista de contagem).
  caso('EST-R1-44: o "Criar pedido" manda a chave da intenção, guardada antes e liberada só pela resposta', () => {
    const tela = readFileSync(join(src, 'components', 'estoque', 'compras-secao.tsx'), 'utf8');
    assert.match(tela, /const TIPO_DO_PEDIDO = 'pedido-compra'/);
    assert.match(tela, /donoDaIntencao\(getColaboradorDaSessao\(\), getUnidadeAtual\(\)\)/);
    const iChave = tela.indexOf('chaveDaIntencao(armazem, TIPO_DO_PEDIDO, dono, corpo, uuid, { qualquerConteudo: true })');
    const iEnvio = tela.indexOf('api.criarCompraLista({ chave, ...corpo })');
    const iLibera = tela.indexOf('liberarIntencao(armazem, TIPO_DO_PEDIDO, chave)');
    assert.ok(iChave >= 0 && iChave < iEnvio, 'a chave é guardada ANTES do envio');
    assert.ok(iLibera > iEnvio, 'só a resposta libera');
    assert.ok(tela.includes('respostaDecidiu(err)) liberarIntencao(armazem, TIPO_DO_PEDIDO, chave)'), 'a recusa (4xx) libera');
  });
  // EST-R1-62 (auditoria do Estoque R1b): a conferência da compra soma e conta as contas pela regra do `compras.receber` (V74) —
  // o digitado vale (R$ 0 também), em branco vale o do pedido, centavos linha a linha, conta só com total positivo. O spec do
  // servidor (`compras/conferencia-da-compra-pg.spec.ts`) compara este resumo com o título que o `receber` grava.
  caso('EST-R1-62: o custo da linha — digitado vale (R$ 0 também), em branco vale o do pedido', () => {
    assert.equal(custoDaLinhaConferida('', '10'), 10);
    assert.equal(custoDaLinhaConferida('  ', 10), 10);
    assert.equal(custoDaLinhaConferida('0', '10'), 0);
    assert.equal(custoDaLinhaConferida('3', null), 3);
    assert.equal(custoDaLinhaConferida('', null), null);
    assert.equal(custoDaLinhaConferida('2,5', null), 2.5);
    assert.equal(custoDigitado(''), undefined);
    assert.equal(custoDigitado('0'), 0);
  });
  caso('EST-R1-62: 2 × R$ 10 com o campo esvaziado + 1 × R$ 3 = R$ 23 e uma conta (a tela dizia R$ 3)', () => {
    const r = resumoDaConferencia([
      { quantidade: '2', custo: '', custoDoPedido: '10.0000', fornecedor: 'F' },
      { quantidade: '1', custo: '3', custoDoPedido: '3.0000', fornecedor: 'F' },
    ]);
    assert.equal(r.totalCentavos, 2300);
    assert.deepEqual(r.contas, [{ fornecedor: 'F', centavos: 2300, itens: 2, comValorDoPedido: false }]);
    assert.equal(r.peloValorDoPedido, 0);
  });
  caso('EST-R1-62: bonificação a R$ 0 digitado = nenhuma conta (a tela anunciava uma)', () => {
    const r = resumoDaConferencia([
      { quantidade: '2', custo: '0', custoDoPedido: '10', fornecedor: 'F' },
      { quantidade: '1', custo: '0', custoDoPedido: '3', fornecedor: 'F' },
    ]);
    assert.equal(r.totalCentavos, 0);
    assert.deepEqual(r.contas, []);
  });
  caso('EST-R1-62: quem não vê R$ deixa em branco — a linha vai pelo valor do pedido, a conta existe, a tela não inventa o valor', () => {
    const r = resumoDaConferencia([
      { quantidade: '2', custo: '', custoDoPedido: null, temCustoNoPedido: true, fornecedor: 'F' },
      { quantidade: '1', custo: '3', custoDoPedido: null, temCustoNoPedido: true, fornecedor: 'G' },
      { quantidade: '1', custo: '', custoDoPedido: null, temCustoNoPedido: false, fornecedor: 'H' },
      { quantidade: '1', custo: '5', custoDoPedido: null, fornecedor: '' },
    ]);
    assert.equal(r.totalCentavos, 800);
    assert.equal(r.peloValorDoPedido, 1);
    assert.deepEqual(r.contas, [
      { fornecedor: 'F', centavos: 0, itens: 1, comValorDoPedido: true },
      { fornecedor: 'G', centavos: 300, itens: 1, comValorDoPedido: false },
    ]);
    assert.equal(r.semFornecedor, 1);
  });
  caso('EST-R1-62: a tela de conferir usa o resumo e manda o custo pela mesma leitura', () => {
    const tela = readFileSync(join(src, 'components', 'estoque', 'compra-conferir.tsx'), 'utf8');
    assert.match(tela, /resumoDaConferencia\(/);
    assert.match(tela, /custoUnitario: custoDigitado\(c\.custoUnitario\)/);
    assert.match(tela, /temCustoNoPedido: !!it\.temCustoNoPedido/);
    assert.doesNotMatch(tela, /Number\(conf\[it\.id\]\.custoUnitario\) \|\| 0/);
  });
  // EST-R1-68: o pedido recebido sem conferência (a nota do Mister com "Não") não diz "conferido" — o servidor manda `conferida`
  // (toda linha aferida) e o valor sem conferência é a estimativa; o detalhe avisa quantos itens ninguém contou.
  caso('EST-R1-68: recebido sem conferência mostra "estimativa", e o detalhe avisa', () => {
    const lista = readFileSync(join(src, 'components', 'estoque', 'compras-secao.tsx'), 'utf8');
    assert.match(lista, /l\.conferida === false \? 'estimativa · recebido sem conferência' : 'conferido'/);
    assert.match(lista, /\{rotuloDoValor\(l\)\}/);
    assert.doesNotMatch(lista, /recebida\(l\) \? 'conferido' : 'estimado'/);
    const detalhe = readFileSync(join(src, 'components', 'estoque', 'compra-itens.tsx'), 'utf8');
    assert.match(detalhe, /itens\.filter\(\(it\) => it\.qtdRecebida == null\)\.length/);
    assert.match(detalhe, /Recebido sem conferência/);
  });
  // EST-R1-71 (V119): o detalhe da nota de recebimento mostra o nome de compra (o comercial) pela função das outras telas.
  caso('EST-R1-71: o detalhe do recebimento mostra o nome comercial pelo nomeDeCompra', () => {
    const tela = readFileSync(join(src, 'components', 'estoque', 'recebimento-secao.tsx'), 'utf8');
    assert.match(tela, /nomeDeCompra\(\{ nome: i\.itemNome, nomeComercial: i\.nomeComercial \}\)/);
    assert.doesNotMatch(tela, />\{i\.itemNome\}</);
  });
  // EST-R1-72 (auditoria do Estoque, rodada 1 de 06/12): as gavetas da nota avulsa e do pedido mandam a unidade que MOSTRAM em cada
  // linha — a gaveta aberta em kg e salva depois de o cadastro virar grama é recusada pelo servidor (409 UNIDADE_MUDOU).
  caso('EST-R1-72: a nota avulsa e o pedido mandam a unidade que a gaveta mostrou', () => {
    const form = readFileSync(join(src, 'components', 'recebimento', 'recebimento-form.tsx'), 'utf8');
    assert.match(form, /unidade: unidadeDe\(l\.itemId\)/);
    assert.match(form, /const unidadeDe = \(itemId: string\) => itens\.find\(\(it\) => it\.id === itemId\)\?\.unidadeMedida \|\| undefined/);
    const pedido = readFileSync(join(src, 'components', 'estoque', 'compras-secao.tsx'), 'utf8');
    assert.match(pedido, /unidade: porId\.get\(itemId\)\?\.unidadeMedida \|\| undefined/);
  });
  // EST-R1-84 (auditoria do Estoque, rodada 1 de 06/12): "recebido" não é "conferido". O pedido marcado recebido SEM conferência
  // (o servidor devolve `conferida=false`) aparecia com o selo "conferido" e a ação "Corrigir".
  caso('EST-R1-84: o pedido recebido sem conferência tem o selo dele, fica fora de "Conferidos" e não oferece "Corrigir"', () => {
    const dias = () => 0;
    const semConferencia = linhaDoPedido({ id: 'p1', nome: 'Pedido sem conferência', status: 'recebida', conferida: false, itens: 2, itensComFalta: 0, diaRecebida: '2026-12-06' }, dias);
    assert.equal(semConferencia.recebido, true);
    assert.equal(semConferencia.conferido, false);
    assert.deepEqual(seloDoRecebimento(semConferencia), { texto: 'recebido sem conferência', tom: 'aviso' });
    assert.deepEqual(acoesDoRecebimento(semConferencia, { conferirPedido: true, confirmarNota: true }), ['ver']);
    const porRotulo = (r) => Object.fromEntries(SITUACOES_DO_RECEBIMENTO.map((s) => [s.rotulo, s.filtro(r)]));
    assert.deepEqual(porRotulo(semConferencia), { 'A conferir': false, Conferidos: false, 'Recebidos sem conferência': true, 'Com divergência': false });
    // O conferido de verdade continua "conferido", com "Corrigir".
    const conferido = linhaDoPedido({ id: 'p2', nome: 'Pedido conferido', status: 'recebida', conferida: true, itens: 2, itensComFalta: 0, diaRecebida: '2026-12-06' }, dias);
    assert.deepEqual(seloDoRecebimento(conferido), { texto: 'conferido', tom: 'ok' });
    assert.deepEqual(acoesDoRecebimento(conferido, { conferirPedido: true, confirmarNota: true }), ['ver', 'corrigir']);
    assert.deepEqual(porRotulo(conferido), { 'A conferir': false, Conferidos: true, 'Recebidos sem conferência': false, 'Com divergência': false });
    // O que ainda vai chegar: "a conferir" (ou "atrasado"), com "Conferir".
    const aguardando = linhaDoPedido({ id: 'p3', nome: 'Pedido aberto', status: 'aberta', itens: 1, dataRecebimento: '2026-12-01' }, () => -5);
    assert.deepEqual(seloDoRecebimento(aguardando), { texto: 'atrasado', tom: 'critico' });
    assert.deepEqual(acoesDoRecebimento(aguardando, { conferirPedido: true, confirmarNota: true }), ['conferir', 'ver']);
    assert.deepEqual(acoesDoRecebimento(aguardando, { conferirPedido: false, confirmarNota: true }), ['ver']);
    // A nota avulsa: confirmar é conferir.
    const nota = linhaDaNota({ id: 'n1', status: 'conferido', notaRef: '909', itens: 1, divergencias: 0, data: '2026-12-06' });
    assert.deepEqual(seloDoRecebimento(nota), { texto: 'conferido', tom: 'ok' });
    assert.deepEqual(acoesDoRecebimento(nota, { conferirPedido: true, confirmarNota: true }), ['ver', 'corrigir']);
    const rascunho = linhaDaNota({ id: 'n2', status: 'aberto', notaRef: null, itens: 1, divergencias: 0, data: '2026-12-06' });
    assert.deepEqual(acoesDoRecebimento(rascunho, { conferirPedido: true, confirmarNota: true }), ['confirmar', 'ver']);
    // O servidor antigo (sem `conferida`): recebido segue como conferido, como antes.
    assert.equal(linhaDoPedido({ id: 'p4', nome: 'x', status: 'recebida', itens: 1 }, dias).conferido, true);
    // A ordem: o que falta receber primeiro.
    assert.equal([conferido, semConferencia, aguardando].sort(ordenarRecebimentos)[0].id, 'p3');
  });
  caso('EST-R1-84: a aba Recebimento tira a linha, o selo e as ações da lib (nada de "conferido = recebida" na tela)', () => {
    const tela = readFileSync(join(src, 'components', 'estoque', 'recebimento-secao.tsx'), 'utf8');
    assert.match(tela, /from '@\/lib\/recebimento-lista'/);
    assert.match(tela, /seloDoRecebimento\(r\)/);
    assert.match(tela, /acoesDoRecebimento\(r, /);
    assert.doesNotMatch(tela, /conferido = l\.status === 'recebida'/);
    assert.doesNotMatch(tela, /<Selo tom="ok">conferido<\/Selo>/);
  });
  // EST-R1-85 (auditoria do Estoque, rodada 1 de 06/12): o filtro "Com divergência" contava só a FALTA — 10 danificadas de 10 e 12
  // de 10 ficavam fora (a lista dizia 0). Agora conta toda divergência (`itensComDivergencia` do servidor); a falta fica à parte.
  caso('EST-R1-85: "Com divergência" conta toda divergência (10 danificadas; 12 de 10) e a falta fica à parte', () => {
    const dias = () => 0;
    const pedido = (id, itensComFalta, itensComDivergencia) =>
      linhaDoPedido({ id, nome: id, status: 'recebida', conferida: true, itens: 1, itensComFalta, itensComDivergencia, diaRecebida: '2026-12-06' }, dias);
    const danificadas = pedido('danificadas', 0, 1);
    const excedente = pedido('excedente', 0, 1);
    const faltou = pedido('7 de 10', 1, 1);
    const certo = pedido('certo', 0, 0);
    const comDivergencia = SITUACOES_DO_RECEBIMENTO.find((s) => s.rotulo === 'Com divergência').filtro;
    assert.deepEqual([danificadas, excedente, faltou, certo].filter(comDivergencia).map((r) => r.id), ['danificadas', 'excedente', '7 de 10']);
    assert.deepEqual([danificadas, excedente, faltou, certo].map((r) => r.faltas), [0, 0, 1, 0]);
    assert.equal(textoDaDivergencia(danificadas), '1 item com divergência');
    assert.equal(textoDaDivergencia(faltou), '1 item com falta');
    assert.equal(textoDaDivergencia(pedido('misto', 1, 3)), '3 itens com divergência · 1 com falta');
    assert.equal(textoDaDivergencia(certo), '');
    // O servidor antigo (sem `itensComDivergencia`) só sabia a falta.
    assert.equal(linhaDoPedido({ id: 'x', nome: 'x', status: 'recebida', itens: 1, itensComFalta: 2 }, dias).divergencias, 2);
    // O pedido que ainda não chegou não tem divergência.
    assert.equal(linhaDoPedido({ id: 'y', nome: 'y', status: 'aberta', itens: 1, itensComDivergencia: 4 }, dias).divergencias, 0);
  });
  // EST-R1-86 (auditoria do Estoque, rodada 1 de 06/12): o detalhe da nota mostrava o mesmo traço para "não sei" e "sem validade".
  caso('EST-R1-86: o detalhe da nota diz "validade a confirmar" ("não sei") e "sem validade" (a escolha), não o mesmo traço', () => {
    assert.deepEqual(seloDaValidadeNaNota({ validade: null, validadePendente: true, validadeIndefinida: false }), { texto: 'validade a confirmar', tom: 'aviso' });
    assert.deepEqual(seloDaValidadeNaNota({ validade: null, validadePendente: false, validadeIndefinida: true }), { texto: 'sem validade', tom: 'neutro' });
    assert.equal(seloDaValidadeNaNota({ validade: '2027-02-01', validadePendente: false }), null); // com a data, a data
    assert.equal(seloDaValidadeNaNota({ validade: null }), null); // nada escolhido (o produto sem validade obrigatória): o traço
    assert.equal(seloDaValidadeNaNota({}), null); // o servidor antigo, sem os estados: o traço, como antes
    const tela = readFileSync(join(src, 'components', 'estoque', 'recebimento-secao.tsx'), 'utf8');
    assert.match(tela, /const selo = seloDaValidadeNaNota\(i\)/);
    assert.doesNotMatch(tela, /\{i\.validade \? dataBr\(i\.validade\) : '—'\}/);
  });
  // EST-R1-87 (auditoria do Estoque, rodada 1 de 06/12): salvar de novo a nota cuja resposta se perdeu criava o 2º rascunho. A gaveta
  // manda a chave da intenção (V149) — guardada ANTES do envio, liberada só pela resposta ou pela recusa 4xx, presa à pessoa e à loja.
  caso('EST-R1-87: o "Salvar" da nota avulsa manda a chave da intenção, guardada antes e liberada só pela resposta', () => {
    const form = readFileSync(join(src, 'components', 'recebimento', 'recebimento-form.tsx'), 'utf8');
    const corpo = form.slice(form.indexOf('async function salvar('), form.indexOf('return (', form.indexOf('async function salvar(')));
    assert.match(corpo, /const chave = chaveDaIntencao\(armazem, TIPO_DA_NOTA, donoDaIntencao\(getColaboradorDaSessao\(\), getUnidadeAtual\(\)\), corpo, uuid, \{\s+qualquerConteudo: true,\s+\}\)/);
    assert.match(corpo, /api\.criarRecebimento\(\{ chave, \.\.\.corpo \}\)/);
    assert.ok(corpo.indexOf('chaveDaIntencao(') < corpo.indexOf('api.criarRecebimento('), 'a chave é guardada antes do envio');
    assert.ok(corpo.indexOf('liberarIntencao(armazem, TIPO_DA_NOTA, chave);') > corpo.indexOf('api.criarRecebimento('), 'só a resposta libera');
    assert.match(corpo, /if \(respostaDecidiu\(err\)\) liberarIntencao\(armazem, TIPO_DA_NOTA, chave\)/);
    assert.match(form, /const TIPO_DA_NOTA = 'nota-avulsa'/);
  });
  console.log(`check:recebimento — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
