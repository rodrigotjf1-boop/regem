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
const { mensagemDaConfirmacao, chaveDoNumero, notaParecida, validadeDaLinha, problemaNosNumeros } = await import(pathToFileURL(join(tmp, 'recebimento-avulso.mjs')).href);
// EST-R1-62: o resumo da conferência da compra e as duas libs que ele importa (os imports relativos ganham o `.mjs`).
for (const nome of ['campo-opcional', 'total-da-venda', 'conferencia-da-compra'])
  writeFileSync(
    join(tmp, `${nome}.mjs`),
    ts
      .transpileModule(readFileSync(join(src, 'lib', `${nome}.ts`), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } })
      .outputText.replace(/from '\.\/([a-z-]+)'/g, "from './$1.mjs'"),
  );
const { custoDigitado, custoDaLinhaConferida, resumoDaConferencia } = await import(pathToFileURL(join(tmp, 'conferencia-da-compra.mjs')).href);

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
    assert.match(tela, /l\.diaRecebida \? String\(l\.diaRecebida\)\.slice\(0, 10\)/);
    assert.doesNotMatch(tela, /timeZone: 'America\/Sao_Paulo'/);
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
  console.log(`check:recebimento — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
