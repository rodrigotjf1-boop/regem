// Confere as regras puras de Estoque › Notas de compra (`src/lib/notas-compra.ts`, protótipo `regem-notas-de-compra-sefaz`, NS-1 a
// NS-13): as listas da tela contra as da porta (as situações, os períodos, as respostas — V74), os campos que o cliente manda contra
// os DTOs (V100, V158), o número e o documento como no DANFE, a chave (limpar, conferir, o código de barras, o modelo 55), as datas
// no fuso da loja, os selos, o prazo da linha, a faixa da busca na SEFAZ, as faixas e os botões da gaveta (o presidente responde, o
// gerente confere o que chegou), o texto das respostas e o resumo da confirmação em lote.
// Uso: npm run check:notas-compra
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const porta = join(aqui, '..', '..', 'backend', 'src', 'modules', 'notas-compra');
const tmp = mkdtempSync(join(tmpdir(), 'check-notas-compra-'));

/** As strings de um `export const NOME = [...]` (com ou sem `as const`; `...OUTRA` do mesmo arquivo entra aberta). */
function listaDe(arquivo, nome) {
  const fonte = ts.createSourceFile(arquivo, readFileSync(arquivo, 'utf8'), ts.ScriptTarget.ES2022, true);
  let lista = null;
  fonte.forEachChild((n) => {
    if (!ts.isVariableStatement(n)) return;
    for (const d of n.declarationList.declarations) {
      if (d.name.getText(fonte) !== nome || !d.initializer) continue;
      let i = d.initializer;
      if (ts.isAsExpression(i)) i = i.expression;
      if (ts.isArrayLiteralExpression(i))
        lista = i.elements.flatMap((e) =>
          ts.isStringLiteral(e)
            ? [e.text]
            : ts.isSpreadElement(e) && ts.isIdentifier(e.expression)
              ? listaDe(arquivo, e.expression.text)
              : ts.isObjectLiteralExpression(e)
                ? [e.properties.find((p) => p.name?.getText(fonte) === 'v')?.initializer.text]
                : [null],
        );
    }
  });
  assert.ok(lista, `${nome} não está em ${arquivo}`);
  return lista;
}

/** Os textos de um `export type NOME = | 'a' | 'b'` (a união de literais). */
function uniaoDe(arquivo, nome) {
  const fonte = ts.createSourceFile(arquivo, readFileSync(arquivo, 'utf8'), ts.ScriptTarget.ES2022, true);
  let lista = null;
  fonte.forEachChild((n) => {
    if (!ts.isTypeAliasDeclaration(n) || n.name.text !== nome || !ts.isUnionTypeNode(n.type)) return;
    lista = n.type.types.map((t) => (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal) ? t.literal.text : null));
  });
  assert.ok(lista, `${nome} não está em ${arquivo}`);
  return lista;
}

/** Os campos de uma classe (os DTOs da porta). */
function camposDaClasse(arquivo, classe) {
  const fonte = ts.createSourceFile(arquivo, readFileSync(arquivo, 'utf8'), ts.ScriptTarget.ES2022, true);
  let campos = null;
  fonte.forEachChild((n) => {
    if (ts.isClassDeclaration(n) && n.name?.text === classe) campos = n.members.filter((m) => ts.isPropertyDeclaration(m)).map((m) => m.name.getText(fonte)).sort();
  });
  assert.ok(campos, `${classe} não está em ${arquivo}`);
  return campos;
}

try {
  writeFileSync(
    join(tmp, 'notas-compra.mjs'),
    ts.transpileModule(readFileSync(join(front, 'lib', 'notas-compra.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText,
  );
  const n = await import(pathToFileURL(join(tmp, 'notas-compra.mjs')).href);
  const semNbsp = (s) => String(s).replace(/\u00a0|\u202f/g, ' ');

  // ── V74: as listas da tela são as da porta ──
  const dto = join(porta, 'dto', 'notas-compra.dto.ts');
  assert.deepEqual([...n.SITUACOES_DA_LISTA], listaDe(dto, 'SITUACOES_DA_LISTA'), 'as situações da tela e da porta');
  assert.deepEqual([...n.RESPOSTAS_DA_TELA], listaDe(join(porta, 'notas-compra.regras.ts'), 'RESPOSTAS_DA_TELA'), 'as respostas da tela e da porta');
  const periodosDaPorta = listaDe(dto, 'PERIODOS_DA_LISTA');
  for (const p of n.PERIODOS_DA_LISTA) assert.ok(periodosDaPorta.includes(p.v), `o período ${p.v} existe na porta`);
  assert.deepEqual(
    n.OPCOES_DAS_SITUACOES.map((o) => o.id),
    n.SITUACOES_DA_LISTA.filter((s) => s !== 'todas'),
    'cada situação filtrável tem a ficha, na ordem',
  );
  // As situações de cada item: as do casamento (`casamento.ts`) são as da tela, e cada uma tem o selo dela (nunca o texto cru).
  const doItem = uniaoDe(join(porta, 'casamento.ts'), 'SituacaoDoItem');
  assert.deepEqual([...uniaoDe(join(front, 'lib', 'notas-compra.ts'), 'SituacaoDoItem')].sort(), [...doItem].sort(), 'as situações do item na tela e no casamento');
  for (const s of doItem) assert.notEqual(n.seloDoItem({ situacao: s, naNota: null, chegou: null, unidade: null }).texto, s, `o selo do item ${s}`);

  // ── V100/V158: o cliente manda só os campos que os DTOs leem ──
  assert.deepEqual(camposDaClasse(dto, 'ResponderNotaDto'), ['justificativa', 'motivo', 'pin', 'resposta']);
  assert.deepEqual(camposDaClasse(dto, 'ConfirmarLoteDto'), ['notas', 'pin']);
  assert.deepEqual(camposDaClasse(dto, 'BuscarPelaChaveDto'), ['chave', 'unidadeId']);
  assert.deepEqual(camposDaClasse(dto, 'LigarLojaDto'), ['soORegemBusca']);
  assert.deepEqual(camposDaClasse(dto, 'AutorizarCienciaDto'), ['pin']);
  for (const c of ['situacao', 'busca', 'unidadeId', 'periodo', 'pagina']) assert.ok(camposDaClasse(dto, 'ListarNotasDto').includes(c), `a lista lê ${c}`);
  const cliente = readFileSync(join(front, 'lib', 'api-notas-compra.ts'), 'utf8');
  for (const trecho of [
    "{ resposta: c.resposta, pin: c.pin }",
    "corpo.motivo = c.motivo",
    "corpo.justificativa = c.justificativa",
    "{ notas: notas.map((n) => ({ id: n.id, versao: n.versao })), pin }",
    "unidadeId ? { chave, unidadeId } : { chave }",
    "{ soORegemBusca: true }",
    "postar('/notas-compra/ciencia/autorizar', { pin })",
  ])
    assert.ok(cliente.includes(trecho), `o cliente manda: ${trecho}`);

  // ── O número e o documento ──
  assert.equal(n.numeroComPontos('000048213'), '48.213');
  assert.equal(n.numeroComPontos('7'), '7');
  assert.equal(n.numeroComPontos('1207'), '1.207');
  assert.equal(n.rotuloDaNota({ numero: '48213' }), 'Nota 48.213');
  assert.equal(n.rotuloDaNota({ numero: null }), 'Nota');
  assert.equal(n.documentoFormatado('12345678000195'), '12.345.678/0001-95');
  assert.equal(n.documentoFormatado('12ABC34501DE35'), '12.ABC.345/01DE-35');
  assert.equal(n.documentoFormatado('12345678909'), '123.456.789-09');
  assert.equal(n.nomeDoFornecedor({ emitente: { nome: '  ', documento: '12345678000195' } }), '12.345.678/0001-95');
  assert.equal(n.nomeDoFornecedor({ emitente: { nome: null, documento: null } }), 'Fornecedor sem nome');

  // ── A chave ──
  const chave = '35261212345678000195550010000482131000482135'; // 44 dígitos, modelo 55 nas posições 21 e 22
  assert.equal(chave.length, 44);
  assert.equal(n.limparChave('3526 1212.3456-7800 0195 5500 1000 0482 1310 0048 2135'), chave);
  assert.ok(n.chaveCompleta(chave));
  assert.ok(!n.chaveCompleta(chave.slice(1)));
  assert.equal(n.chaveEmGrupos(chave), '3526 1212 3456 7800 0195 5500 1000 0482 1310 0048 2135');
  assert.equal(n.chaveDoCodigoDeBarras(` ${chave} `), chave);
  assert.equal(n.chaveDoCodigoDeBarras('7891234567895'), null, 'o EAN de um produto não é chave');
  // O CNPJ de quem emitiu pode ter letras (NT Conjunta 2025.001, em produção desde 06/07/2026), e só ele: a câmera lê a chave dele também.
  const comLetras = '35261212ABC34501DE35550010000003111000000038';
  assert.equal(n.chaveDoCodigoDeBarras(comLetras), comLetras, 'a chave de quem tem CNPJ com letras');
  assert.equal(n.chaveDoCodigoDeBarras(comLetras.toLowerCase()), comLetras);
  assert.equal(n.chaveDoCodigoDeBarras(`A${comLetras.slice(1)}`), null, 'letra fora do CNPJ não é chave');
  assert.equal(n.chaveDoCodigoDeBarras(`${comLetras.slice(0, 18)}A${comLetras.slice(19)}`), null, 'nem nos dois números que conferem o CNPJ');
  assert.equal(n.problemaDaChave(chave), null);
  assert.equal(n.problemaDaChave(''), null);
  assert.equal(n.problemaDaChave(chave.slice(0, 43)), 'A chave de acesso tem 44 posições. Faltam 1.');
  assert.match(n.problemaDaChave(`${chave}1`), /sobrou/);
  assert.match(n.problemaDaChave(`${chave.slice(0, 20)}65${chave.slice(22)}`), /modelo 55/, 'o cupom fiscal (65) não chega pela SEFAZ');

  // ── As datas, no fuso da loja ──
  assert.equal(n.diaNaLoja('2026-12-23T02:30:00Z'), '2026-12-22', 'a madrugada em UTC ainda é o dia anterior na loja');
  assert.equal(n.dataCompleta('2026-12-22'), '22/12/2026');
  assert.equal(n.dataCompleta(null), '—');
  assert.equal(n.horaNaLoja('2026-12-22T17:05:00Z'), '14:05');
  assert.equal(n.diasEntre('2026-12-22', '2027-01-01'), 10);
  assert.equal(n.quantoFalta('2026-12-22', '2026-12-22'), 'hoje');
  assert.equal(n.quantoFalta('2026-12-23', '2026-12-22'), 'em 1 dia');
  assert.equal(n.quantoFalta('2026-12-25', '2026-12-22'), 'em 3 dias');
  assert.equal(n.quantoFalta('2026-12-20', '2026-12-22'), 'há 2 dias');
  const agora = new Date('2026-12-22T17:10:00Z'); // 14:10 na loja
  assert.equal(n.quando('2026-12-22T17:05:00Z', agora), 'hoje às 14:05');
  assert.equal(n.quando('2026-12-21T12:00:00Z', agora), 'ontem às 09:00');
  assert.equal(n.quando('2026-12-23T09:00:00Z', agora), 'amanhã às 06:00');
  assert.equal(n.quando('2026-12-18T13:02:00Z', agora), 'em 18/12 às 10:02');
  assert.equal(n.horarioDaBusca('2026-12-22T17:05:00Z', agora), 'das 14:05');

  // ── Os selos e o prazo da linha ──
  const base = {
    id: 'a',
    unidadeId: 'u1',
    loja: 'Loja Centro',
    chave,
    numero: '48213',
    versao: '1',
    emitente: { documento: '12345678000195', nome: 'Hortifruti da Serra' },
    valor: 1389,
    emitidaEm: '2026-12-01T13:00:00Z',
    autorizadaEm: '2026-12-01T13:00:00Z',
    prazo: '2027-03-01',
    ultimoDiaSeguro: '2027-02-24',
    passouDoDiaSeguro: false,
    prazoChegando: false,
    aberta: true,
    forma: 'completa',
    soResumo: false,
    cienciaEm: '2026-12-01T13:02:00Z',
    resposta: null,
    situacaoSefaz: 'autorizada',
    conferencia: 'ok',
    somosDestinatario: true,
    emAndamento: false,
    casamento: { situacao: 'casou', pedido: 'Hortifruti da semana', recebido: true, pelo: 'itens', pronta: true },
  };
  const textos = (x) => n.selosDaNota(x).map((s) => s.texto);
  assert.deepEqual(textos(base), ['Casou com o pedido']);
  assert.deepEqual(textos({ ...base, casamento: { ...base.casamento, recebido: false, pronta: false } }), ['Casou com o pedido', 'Esperando chegar']);
  assert.deepEqual(textos({ ...base, prazoChegando: true }), ['Casou com o pedido', 'Prazo chegando']);
  assert.deepEqual(textos({ ...base, passouDoDiaSeguro: true, prazoChegando: true }), ['Casou com o pedido', 'Passou do dia seguro']);
  assert.deepEqual(textos({ ...base, soResumo: true, casamento: null }), ['Só o resumo']);
  assert.deepEqual(textos({ ...base, emAndamento: true }), ['Casou com o pedido', 'Resposta a caminho']);
  assert.deepEqual(textos({ ...base, resposta: { tipo: 'confirmacao', nome: 'Confirmação da operação', em: '2026-12-10T13:00:00Z' }, aberta: false }), ['Confirmada']);
  assert.deepEqual(textos({ ...base, situacaoSefaz: 'cancelada', aberta: false }), ['Cancelada pelo fornecedor']);
  assert.deepEqual(textos({ ...base, somosDestinatario: false, aberta: false }), ['Não é da loja']);
  assert.deepEqual(n.prazoDaLinha(base, '2026-12-22'), { principal: '24/02/2027', apoio: 'em 64 dias · prazo 01/03/2027' });
  assert.deepEqual(n.prazoDaLinha({ ...base, resposta: { tipo: 'confirmacao', nome: 'x', em: '2026-12-10T13:00:00Z' } }, '2026-12-22'), { principal: 'Respondida em 10/12/2026', apoio: null });
  assert.deepEqual(n.prazoDaLinha({ ...base, aberta: false }, '2026-12-22'), { principal: 'Não pede resposta', apoio: null });

  // ── Os itens ──
  const item = { numero: 1, descricao: 'REFRIG LATA 350ML CX12', unidadeNaNota: 'CX', quantidadeNaNota: 10, linhaId: 'l1', produtoId: 'p1', produto: 'Refrigerante lata', unidade: 'un', fator: 12, naNota: 120, noPedido: 108, chegou: 108, jaCobrado: null, precoNaNota: 4.075, precoNoPedido: 4.075, situacao: 'a_mais', duvida: null };
  assert.equal(n.seloDoItem(item).texto, '12 un a mais na nota');
  assert.ok(n.quantidadeDifere(item));
  assert.equal(n.seloDoItem({ ...item, situacao: 'bate', naNota: 108 }).tom, 'ok');
  assert.ok(!n.quantidadeDifere({ ...item, situacao: 'preco' }));
  assert.equal(n.seloDoItem({ ...item, situacao: 'a_mais', naNota: 0.3, chegou: 0.2, unidade: 'kg' }, (x) => String(x)).texto, '0.1 kg a mais na nota', 'a conta sem o resto do ponto flutuante');
  // A nota em dobro: o que outra nota confirmada já cobrou da linha (crítico) e a nota que cobra menos do que chegou (aviso).
  const jaCobrado = { ...item, naNota: 108, situacao: 'ja_cobrado', jaCobrado: { quantidade: 108, notas: ['48213'] } };
  assert.deepEqual(n.seloDoItem(jaCobrado), { tom: 'critico', texto: 'Já cobrado em outra nota' });
  assert.ok(n.quantidadeDifere(jaCobrado) && n.chegouDifere(jaCobrado) && !n.pedidoDifere(jaCobrado));
  assert.ok(n.pedidoDifere({ ...jaCobrado, chegou: null }) && !n.chegouDifere({ ...jaCobrado, chegou: null }), 'antes de chegar, a conta é contra o pedido');
  assert.equal(n.textoDoJaCobrado(jaCobrado), 'Já cobrado: 108 un, na nota 48.213');
  assert.equal(n.textoDoJaCobrado({ ...jaCobrado, jaCobrado: { quantidade: 6, notas: ['48213', '1048300'] } }), 'Já cobrado: 6 un, nas notas 48.213, 1.048.300');
  assert.equal(n.textoDoJaCobrado({ ...jaCobrado, jaCobrado: { quantidade: 6, notas: [] } }), 'Já cobrado: 6 un, em outra nota');
  assert.equal(n.textoDoJaCobrado(item), null);
  const aMenos = { ...item, naNota: 72, situacao: 'a_menos' };
  assert.deepEqual(n.seloDoItem(aMenos), { tom: 'aviso', texto: 'Cobra menos do que chegou' });
  assert.ok(n.quantidadeDifere(aMenos) && n.chegouDifere(aMenos) && !n.pedidoDifere(aMenos));

  // ── A faixa da busca na SEFAZ ──
  const loja = (o = {}) => ({
    unidadeId: 'u1',
    loja: 'Loja Centro',
    cnpj: '12345678000195',
    certificado: { validoAte: '2027-08-14T00:00:00Z', vencido: false, daMesmaEmpresa: true },
    ligada: true,
    ligadaPorNome: 'Ana',
    ligadaEm: '2026-09-15T13:02:00Z',
    ultimaBuscaEm: '2026-12-22T17:05:00Z',
    proximaBuscaEm: '2026-12-22T18:08:00Z',
    bloqueadaAte: null,
    desfecho: 'nada_novo',
    frase: null,
    consultasPelaChaveRestam: 18,
    ...o,
  });
  const sit = (lojas, o = {}) => ({ disponivel: true, ciencia: { ligada: true, autorizadaPorNome: 'Ana', autorizadaEm: null, desligadaPorNome: null, desligadaEm: null }, lojas, ...o });
  const linha = n.faixaDaBusca(sit([loja()]), '', agora);
  assert.equal(linha.tipo, 'linha');
  assert.equal(linha.texto, 'Última busca na SEFAZ hoje às 14:05: nada novo. A próxima é hoje às 15:08, porque a SEFAZ pede 1 hora de espera depois de "nada novo".');
  assert.match(n.faixaDaBusca(sit([loja({ ultimaBuscaEm: null, desfecho: null })]), '', agora).texto, /^A primeira busca na SEFAZ sai hoje às 15:08\./);
  assert.equal(n.faixaDaBusca(sit([loja({ ligada: false })]), '', agora).acao, 'ligar');
  assert.equal(n.faixaDaBusca(sit([loja({ certificado: null })]), '', agora).acao, 'certificado');
  assert.match(n.faixaDaBusca(sit([loja({ certificado: { validoAte: '2026-12-10T12:00:00Z', vencido: true, daMesmaEmpresa: true } })]), '', agora).titulo, /venceu em 10\/12\/2026/);
  assert.match(n.faixaDaBusca(sit([loja({ certificado: { validoAte: '2027-08-14', vencido: false, daMesmaEmpresa: false } })]), '', agora).titulo, /outra empresa/);
  // Sem a busca neste ambiente (`disponivel: false`): nenhuma faixa — a tela é só o estado vazio, sem botão.
  assert.equal(n.faixaDaBusca(sit([loja()], { disponivel: false }), '', agora), null);
  assert.equal(n.faixaDaBusca(sit([loja({ ligada: false })], { disponivel: false }), '', agora), null, 'nem o "Ligar a busca"');
  assert.match(n.NOTAS_INDISPONIVEIS.titulo, /ainda não está ligada nesta conta/);
  const pausa = n.faixaDaBusca(sit([loja({ bloqueadaAte: '2026-12-22T18:12:00Z' })]), '', agora);
  assert.equal(pausa.acao, 'combinar');
  assert.equal(pausa.titulo, 'A SEFAZ pediu para esperar até 15:12');
  const fora = n.faixaDaBusca(sit([loja({ desfecho: 'sem_resposta', proximaBuscaEm: '2026-12-22T17:35:00Z' })]), '', agora);
  assert.equal(fora.titulo, 'A SEFAZ não respondeu na busca das 14:05');
  assert.match(fora.texto, /^Tento de novo hoje às 14:35\. Não consegui ler não quer dizer que não há nota nova/);
  // Duas lojas: a faixa diz qual; o filtro de loja olha só a dela.
  const duas = sit([loja(), loja({ unidadeId: 'u2', loja: 'Loja Norte', certificado: null })]);
  assert.match(n.faixaDaBusca(duas, '', agora).titulo, /da Loja Norte/);
  assert.equal(n.faixaDaBusca(duas, 'u1', agora).tipo, 'linha');
  assert.match(n.faixaDaBusca(sit([loja(), loja({ unidadeId: 'u2', loja: 'Loja Norte', ligada: false })]), '', agora).texto, /não está ligada na Loja Norte/);

  // ── A gaveta: as faixas e os botões ──
  const det = (o = {}) => ({
    ...base,
    anotacao: null,
    protocolo: '135260000000001',
    conferenciaMotivo: null,
    cienciaRecusada: null,
    ciencia: { cabe: false, cabeAte: '2026-12-11' },
    respondidaPorNome: null,
    recado: null,
    itens: [],
    casamento: { ...base.casamento, pedido: { id: 'p', nome: 'Hortifruti da semana', criadoEm: '2026-11-28T12:00:00Z', recebido: true, recebidoEm: '2026-12-02T12:00:00Z' }, itens: [item], diferenca: null, diferencas: 0, cobraAMais: false, conferirOQueChegou: null },
    fornecedor: { cadastrado: true, nome: 'Hortifruti da Serra', desde: '2025-01-10T12:00:00Z', comprasEm90Dias: 12, notasConfirmadas: 8 },
    respostas: [],
    eventos: [],
    ...o,
  });
  const titulos = (x, p = true) => n.faixasDaGaveta(x, p).map((f) => f.titulo);
  const rotulos = (x, o) => n.botoesDaNota(x, o).map((b) => `${b.rotulo}${b.primaria ? '*' : ''}`);
  assert.deepEqual(titulos(det()), ['Bate com o pedido e com o que chegou']);
  assert.match(n.faixasDaGaveta(det(), false)[0].texto, /presidente confirmar/);
  assert.deepEqual(rotulos(det(), { presidente: true, podeConferir: true }), ['Não aconteceu', 'Não conheço esta compra', 'Confirmar*']);
  assert.deepEqual(rotulos(det(), { presidente: false, podeConferir: true }), ['Avisar o presidente*'], 'o gerente não responde: avisa o presidente (NS-3)');
  // Casou e a mercadoria ainda não chegou: "Conferir o que chegou" primeiro (NS-11), também para o gerente.
  const esperando = det({ casamento: { ...det().casamento, situacao: 'casou', recebido: false, pronta: false, pedido: { ...det().casamento.pedido, recebido: false }, conferirOQueChegou: { listaId: 'p', notaRef: '48213', itens: [] } } });
  assert.deepEqual(titulos(esperando), ['Bate com o pedido; a mercadoria ainda não foi conferida']);
  assert.deepEqual(rotulos(esperando, { presidente: true, podeConferir: true }), ['Conferir o que chegou*', 'Não aconteceu', 'Confirmar']);
  assert.deepEqual(rotulos(esperando, { presidente: false, podeConferir: true }), ['Conferir o que chegou*', 'Avisar o presidente']);
  assert.deepEqual(rotulos(esperando, { presidente: false, podeConferir: false }), ['Avisar o presidente*']);
  // Com diferença: Confirmar não é a primária, e a faixa traz a frase do servidor.
  const dif = det({ casamento: { ...det().casamento, situacao: 'diferenca', pronta: false, cobraAMais: true, diferenca: 'A nota cobra 120 un de Refrigerante lata; chegaram 108.' } });
  assert.match(n.faixasDaGaveta(dif, true)[0].texto, /^A nota cobra 120 un .* resolva com ele antes\.$/);
  assert.deepEqual(rotulos(dif, { presidente: true, podeConferir: true }), ['Não aconteceu', 'Não conheço esta compra', 'Confirmar']);
  // O que a loja diz da nota que cobra a mais (NS-5): o gerente tem "Chegou, contei errado" e "Não chegou"; o que ele já disse sai, o
  // outro fica (o toque errado se corrige). O presidente não ganha botão: lê a faixa antes de responder.
  const daLoja = { presidente: false, podeConferir: true };
  const anotada = (resposta, o = {}) => det({ casamento: dif.casamento, anotacao: { resposta, porNome: 'Elaine Exemplo', em: '2026-12-10T13:00:00Z' }, ...o });
  const semBater = 'A nota não bate com o pedido ou com o que chegou';
  assert.deepEqual(rotulos(dif, daLoja), ['Chegou, contei errado', 'Não chegou', 'Avisar o presidente*']);
  assert.deepEqual(rotulos(anotada('faltou'), daLoja), ['Chegou, contei errado', 'Avisar o presidente*']);
  assert.deepEqual(rotulos(anotada('chegou'), daLoja), ['Não chegou', 'Avisar o presidente*']);
  assert.deepEqual(rotulos(anotada('conheco'), daLoja), ['Chegou, contei errado', 'Não chegou', 'Avisar o presidente*'], 'conhecer a compra não diz se chegou');
  assert.deepEqual(rotulos(anotada('faltou'), { presidente: true, podeConferir: true }), ['Não aconteceu', 'Não conheço esta compra', 'Confirmar']);
  assert.deepEqual(rotulos(anotada('faltou', { emAndamento: true }), daLoja), [], 'a resposta a caminho: nada a dizer');
  assert.deepEqual(rotulos(anotada('faltou', { aberta: false }), daLoja), []);
  assert.deepEqual(titulos(anotada('faltou')), ['A loja anotou que parte da nota não chegou', semBater], 'a anotação antes do que a nota é');
  assert.equal(n.faixasDaGaveta(anotada('faltou'), true)[0].texto, 'Elaine Exemplo, em 10/12/2026 às 10:00. Fale com o fornecedor antes de responder à SEFAZ.');
  assert.deepEqual(titulos(anotada('chegou')), ['A loja anotou que chegou tudo', semBater]);
  assert.deepEqual(titulos(anotada('conheco')), [semBater]);
  // Corrigido o recebimento: a nota bate (ou só falta outra coisa), e a anotação sai das faixas e fica em "O que aconteceu".
  assert.deepEqual(titulos(anotada('faltou', { casamento: det().casamento })), ['Bate com o pedido e com o que chegou']);
  assert.deepEqual(titulos(anotada('chegou', { casamento: { ...dif.casamento, cobraAMais: false } })), [semBater]);
  assert.equal(n.linhaDaAnotacao(anotada('faltou').anotacao), 'Elaine Exemplo anotou em 10/12/2026 às 10:00: parte da nota não chegou.');
  assert.equal(n.linhaDaAnotacao({ ...anotada('chegou').anotacao, porNome: null }), 'A loja anotou em 10/12/2026 às 10:00: chegou tudo, e a contagem do recebimento ficou errada.');
  assert.equal(n.linhaDaAnotacao(anotada('conheco').anotacao), 'Elaine Exemplo anotou em 10/12/2026 às 10:00: a loja conhece esta compra.');
  // Fornecedor desconhecido: "Não conheço" é a primária.
  const desc = det({ casamento: { ...det().casamento, situacao: 'desconhecido', pedido: null, pronta: false } });
  assert.deepEqual(titulos(desc), ['Fornecedor que ninguém conhece']);
  assert.deepEqual(rotulos(desc, { presidente: true, podeConferir: true }), ['Conheço: confirmar', 'Não conheço esta compra*']);
  // Só o resumo com a Ciência cabendo: "Registrar a Ciência desta nota" primeiro.
  const resumo = det({ forma: 'resumo', soResumo: true, conferencia: null, cienciaEm: null, ciencia: { cabe: true, cabeAte: '2026-12-11' }, casamento: null });
  assert.match(n.faixasDaGaveta(resumo, true)[0].texto, /ainda cabe até 11\/12\/2026/);
  assert.deepEqual(rotulos(resumo, { presidente: true, podeConferir: true }), ['Registrar a Ciência desta nota*', 'Não conheço esta compra', 'Confirmar']);
  // Respondida, cancelada, a caminho: nenhuma resposta.
  const respondida = det({ resposta: { tipo: 'nao_realizada', nome: 'Operação não realizada', em: '2026-12-10T13:00:00Z' }, aberta: false, respondidaPorNome: 'Ana', respostas: [{ tipo: 'nao_realizada', nome: 'Operação não realizada', origem: 'pin', situacao: 'registrada', pedidaPorNome: 'Ana', cStat: '135', motivo: null, justificativa: 'A mercadoria voltou inteira no caminhão.', protocolo: null, registradaEm: '2026-12-10T13:00:00Z', criadoEm: '2026-12-10T13:00:00Z' }] });
  assert.deepEqual(titulos(respondida), ['Registrado na SEFAZ: a compra não aconteceu']);
  assert.equal(n.faixasDaGaveta(respondida, true)[0].texto, 'Por Ana em 10/12/2026 às 10:00, com o PIN de aprovação. Motivo: "A mercadoria voltou inteira no caminhão.".');
  // A resposta dada fora do Regem (o contador, outro programa): decidida pelo DADO — nenhuma resposta nossa registrada daquele
  // tipo —, sem o PIN e sem o nome "Fora do Regem" como se fosse gente.
  const deFora = det({ resposta: { tipo: 'confirmacao', nome: 'Confirmação da operação', em: '2026-12-20T13:12:00Z' }, aberta: false, respondidaPorNome: 'Fora do Regem', respostas: [] });
  assert.equal(n.faixasDaGaveta(deFora, true)[0].texto, 'Respondida fora do Regem (pelo contador ou por outro programa) em 20/12/2026 às 10:12.');
  const recusadaNossa = { tipo: 'confirmacao', nome: 'Confirmação da operação', origem: 'pin', situacao: 'rejeitada', pedidaPorNome: 'Ana', cStat: '999', motivo: 'Rejeição', justificativa: null, protocolo: null, registradaEm: null, criadoEm: '2026-12-20T12:00:00Z' };
  assert.equal(n.faixasDaGaveta({ ...deFora, respostas: [recusadaNossa] }, true)[0].texto, 'Respondida fora do Regem (pelo contador ou por outro programa) em 20/12/2026 às 10:12.', 'a nossa recusada não conta');
  // A fila trouxe o nosso próprio evento antes (a nota diz "Fora do Regem"), e a nossa resposta ficou registrada: é nossa, com o PIN.
  assert.equal(
    n.faixasDaGaveta({ ...deFora, respostas: [{ ...recusadaNossa, situacao: 'registrada', cStat: '573', registradaEm: '2026-12-20T13:12:00Z' }] }, true)[0].texto,
    'Por Ana em 20/12/2026 às 10:12, com o PIN de aprovação.',
  );
  assert.deepEqual(rotulos(respondida, { presidente: true, podeConferir: true }), []);
  assert.deepEqual(rotulos(det({ emAndamento: true }), { presidente: true, podeConferir: true }), []);
  assert.deepEqual(titulos(det({ situacaoSefaz: 'cancelada', aberta: false })), ['O fornecedor cancelou esta nota']);
  assert.deepEqual(titulos(det({ passouDoDiaSeguro: true })).slice(0, 1), ['Passou do último dia seguro, 24/02/2027']);

  // ── O texto das respostas: a regra da porta ──
  assert.deepEqual(n.textoDaResposta('confirmacao', 'qualquer'), { valor: null, falta: null });
  assert.match(n.textoDaResposta('desconhecimento', ' ab ').falta, /pelo menos 5/);
  assert.deepEqual(n.textoDaResposta('desconhecimento', 'Não   compramos\n  dele'), { valor: 'Não compramos dele', falta: null });
  assert.deepEqual(n.textoDaResposta('nao_realizada', 'Voltou inteira\nno caminhão'), { valor: 'Voltou inteira no caminhão', falta: null });
  assert.match(n.textoDaResposta('nao_realizada', 'Voltou').falta, /pelo menos 15/);
  assert.equal(n.textoDaResposta('nao_realizada', 'x'.repeat(256)).falta, 'Até 255 letras.');
  for (const t of n.RESPOSTAS_DA_TELA) assert.ok(n.TEXTOS_DA_RESPOSTA[t]?.botao, `o texto da resposta ${t}`);
  assert.ok(!JSON.stringify(n.TEXTOS_DA_RESPOSTA).includes('30 dias'), 'sem prometer a correção em 30 dias (não existe nesta fase)');

  // ── O resumo da confirmação em lote ──
  const r = (id, situacao) => ({ id, situacao, frase: situacao, cStat: null });
  assert.equal(n.resumoDoLote([r('a', 'registrada'), r('b', 'registrada'), r('c', 'registrada')]).frase, '3 notas confirmadas na SEFAZ.');
  const misto = n.resumoDoLote([r('a', 'registrada'), r('b', 'ja_confirmada'), r('c', 'mudou'), r('d', 'incerta')]);
  assert.equal(misto.frase, '1 nota confirmada na SEFAZ, 1 já estava confirmada, 2 não saíram.');
  assert.deepEqual(misto.problemas.map((x) => x.id), ['c', 'd']);
  assert.equal(n.resumoDoLote([]).frase, 'Nenhuma nota foi confirmada.');
  assert.equal(n.tomDoResultado('registrada'), 'ok');
  assert.equal(n.tomDoResultado('incerta'), 'aviso');
  assert.equal(n.tomDoResultado('rejeitada'), 'erro');
  assert.ok(!semNbsp(n.MENSAGEM_AO_CONTADOR).includes('todo mês'), 'a mensagem ao contador não promete envio automático');

  console.log('check:notas-compra ok');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
