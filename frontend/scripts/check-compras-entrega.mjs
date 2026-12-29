// Confere A ENTREGA DO FORNECEDOR do lado da tela (`src/lib/diferencas-da-entrega.ts`, `fornecedores-das-compras.ts` e `destilado.ts`; protótipo
// `regem-compras-e-fornecedores`, "Chegou diferente" e "Fornecedores", CF-10 a CF-15) contra o servidor (`backend/src/modules/compras-prontas/entregas`,
// `backend/src/modules/estoque` e `backend/src/common/destilado.ts`): os campos de cada resposta e quais podem vir vazios (V74, ERR-1919), o corpo
// exato de cada passo (V100, V158), as situações e os botões, os tetos do que a pessoa escreve e a chave da nota, que a tela confere com a mesma conta
// da porta. E as regras puras: o que falta dizer, a resposta dele, a conta em que se abate, a licença, o contato, a prova do destilado e a pausa.
// Uso: npm run check:compras-entrega
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { camposDe, contador, dtosDe, emJs, fonteDe, funcaoDe, listaDe, palavras, rotasDe, semNbsp, tiposDe, valorDe } from './tipos-dos-dois-lados.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const lib = join(aqui, '..', 'src', 'lib');
const servidor = join(aqui, '..', '..', 'backend', 'src');
const porta = join(servidor, 'modules', 'compras-prontas');
const entregas = join(porta, 'entregas');
const estoque = join(servidor, 'modules', 'estoque');
const componentes = join(aqui, '..', 'src', 'components');
const tmp = mkdtempSync(join(tmpdir(), 'check-compras-entrega-'));
const { caso, quantos } = contador();

const camposDoDto = dtosDe(
  ...['compras-prontas', 'entregas', 'fornecedores'].map((a) => join(porta, 'dto', `${a}.dto.ts`)),
  join(servidor, 'common', 'dto', 'prova-do-destilado.dto.ts'),
  join(servidor, 'modules', 'produto', 'dto', 'pausar-varios.dto.ts'),
  join(servidor, 'modules', 'recebimento', 'dto', 'create-recebimento.dto.ts'),
  join(servidor, 'modules', 'compras', 'dto', 'receber-compra.dto.ts'),
);
const gravadas = (nome) => JSON.parse(readFileSync(join(aqui, '..', 'roteiros', `${nome}-respostas.json`), 'utf8'));

try {
  const LIBS = ['br', 'conversao-unidade', 'catalogo-gestao', 'compras-prontas', 'envio-ao-fornecedor', 'diferencas-da-entrega', 'fornecedores-das-compras', 'notas-compra', 'destilado', 'api-compras-prontas'];
  for (const nome of LIBS) {
    const js = emJs(readFileSync(join(lib, `${nome}.ts`), 'utf8')).replace(/from '\.\/api'/, "from './api-de-mentira'");
    writeFileSync(join(tmp, `${nome}.mjs`), js.replace(/from '\.\/([\w-]+)'/g, "from './$1.mjs'"));
  }
  writeFileSync(
    join(tmp, 'api-de-mentira.mjs'),
    `export class ApiError extends Error { constructor(o) { super(o.message); Object.assign(this, o); } }
export const chamadas = [];
const chamar = (metodo) => (caminho, corpo) => { chamadas.push({ metodo, caminho, corpo }); return Promise.resolve({}); };
export const api = { get: chamar('GET'), post: chamar('POST') };`,
  );
  // As contas da porta que a tela também faz, tiradas do servidor como estão.
  const textosDaConta = join(porta, 'quanto-pedir.textos.ts');
  const [comum, notaPorFoto] = [(a) => join(servidor, 'common', a), join(servidor, 'common', 'nota-por-foto.ts')];
  writeFileSync(join(tmp, 'cnpj-da-porta.mjs'), emJs(readFileSync(comum('cnpj.ts'), 'utf8')));
  writeFileSync(
    join(tmp, 'da-porta.mjs'),
    emJs(
      [
        "import { chaveUnidade } from './conversao-unidade.mjs';",
        "import { cnpjLimpo, cnpjValido } from './cnpj-da-porta.mjs';",
        `const digitos = ${valorDe(comum('validadores-br.ts'), 'digitos').getText()};`,
        funcaoDe(comum('validadores-br.ts'), 'cpfValido'),
        funcaoDe(join(servidor, 'modules', 'fiscal', 'chave.ts'), 'dvModulo11'),
        `const FORMA_DA_CHAVE = ${valorDe(notaPorFoto, 'FORMA_DA_CHAVE').getText()};`,
        ...['chaveLimpa', 'documentoDaChave', 'lerChaveDaNfe'].map((nome) => funcaoDe(notaPorFoto, nome)),
        `export const CHAVE_ERRADA = ${valorDe(comum('destilado.ts'), 'CHAVE_ERRADA').getText()};`,
        funcaoDe(textosDaConta, 'numero'),
        funcaoDe(textosDaConta, 'unidadeCom'),
        `export const quanto = ${valorDe(textosDaConta, 'quanto').getText()};`,
        funcaoDe(comum('destilado.ts'), 'faltaNaProva'),
      ].join('\n'),
    ),
  );
  const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
  const d = await abrir('diferencas-da-entrega');
  const f = await abrir('fornecedores-das-compras');
  const b = await abrir('destilado');
  const { apiCompras } = await abrir('api-compras-prontas');
  const { chamadas } = await abrir('api-de-mentira');
  const daPorta = await abrir('da-porta');

  const [dif, credito, forn, bebida] = ['diferencas', 'credito', 'fornecedores', 'destilado'].map(gravadas);
  const lidas = dif.lista.itens;
  const situacao = (tipos, nome) => palavras(tipos, tipos.get(nome));

  // ── a tela e a porta falam da mesma coisa ──

  const ENVIO = ['envio/envio.ts', 'envio/envio.textos.ts', 'envio/envio.telas.ts'].map((a) => join(porta, a));
  await caso('a diferença: os mesmos campos dos dois lados, os mesmos nulos, as mesmas situações e os mesmos botões', () => {
    const daTela = tiposDe(join(lib, 'envio-ao-fornecedor.ts'), join(lib, 'diferencas-da-entrega.ts'));
    const naPorta = tiposDe(...ENVIO, ...['diferenca.ts', 'diferenca.textos.ts', 'diferencas.telas.ts'].map((a) => join(entregas, a)));
    for (const nome of ['ListaDeDiferencas', 'DiferencaNaGaveta', 'MedidaNaTela', 'Pergunta', 'RespostaDele', 'ContasDoAbate'])
      assert.deepEqual(camposDe(daTela, nome), camposDe(naPorta, nome), nome);
    // A comparação abriu os tipos até o fundo.
    for (const campo of ['.contas?.itens[].porQueNao?', '.perguntas[].proposta?.frase', '.rascunho?.outras', '.escreveu?.vale', '.envio?.respostas[].alertas[]'])
      assert.ok(camposDe(daTela, 'DiferencaNaGaveta').includes(campo), campo);
    for (const [aqui_, la] of [['SituacaoDaDiferenca', 'Situacao'], ['AcaoNaDiferenca', 'Acao'], ['OQueEleDisse', 'RespostaLida'], ['FaltaDizer', 'SoAPessoaDiz']])
      assert.deepEqual(situacao(daTela, aqui_), situacao(naPorta, la), aqui_);
    assert.deepEqual(d.SITUACOES_DA_DIFERENCA.map((s) => s.id).sort(), situacao(naPorta, 'Situacao'));
    const tons = palavras(naPorta, naPorta.get('Topo').members.find((m) => m.name.text === 'tom').type);
    for (const mapa of [d.TOM_DO_SELO, d.TOM_DA_FAIXA]) assert.deepEqual([...tons, 'neutral'].sort(), Object.keys(mapa).sort());
  });

  await caso('o fornecedor: os mesmos campos dos dois lados, as mesmas situações e os mesmos botões', () => {
    const daTela = tiposDe(join(lib, 'envio-ao-fornecedor.ts'), join(lib, 'diferencas-da-entrega.ts'), join(lib, 'fornecedores-das-compras.ts'));
    const naPorta = tiposDe(...ENVIO, ...['diferenca.ts', 'diferencas.telas.ts', 'fornecedor.ts', 'fornecedor.textos.ts', 'fornecedores.telas.ts'].map((a) => join(entregas, a)));
    for (const nome of ['ListaDeFornecedores', 'FornecedorNaGaveta', 'AvisoDaTroca']) assert.deepEqual(camposDe(daTela, nome), camposDe(naPorta, nome), nome);
    for (const campo of ['.licencaGuardada?.validade?', '.entregas.itens[].loja?', '.recados.hora?.selo', '.contato.telefone?']) assert.ok(camposDe(daTela, 'FornecedorNaGaveta').includes(campo), campo);
    for (const [aqui_, la] of [['SituacaoNoCadastro', 'SituacaoDoFornecedor'], ['AcaoNoFornecedor', 'Acao']]) assert.deepEqual(situacao(daTela, aqui_), situacao(naPorta, la), aqui_);
    assert.deepEqual(f.SITUACOES_NO_CADASTRO.map((s) => s.id).sort(), situacao(naPorta, 'SituacaoDoFornecedor'));
    // A troca do contato não tem um tipo com nome na porta: vale o que ela devolveu de verdade.
    assert.deepEqual(Object.keys(forn['contato · mudado']).sort(), ['aviso', 'fornecedor']);
    assert.equal(forn['contato · sem aviso'].aviso.saiu, false);
  });

  await caso('o destilado: os mesmos campos dos dois lados, na entrada e na bebida separada', () => {
    const daTela = tiposDe(join(lib, 'destilado.ts'));
    const naPorta = tiposDe(join(estoque, 'destilados.service.ts'), join(estoque, 'destilado-suspeita.ts'));
    for (const [aqui_, la] of [['EntradaDoDestilado', 'EntradaDoDestilado'], ['SuspeitaDoDestilado', 'Suspeita']]) assert.deepEqual(camposDe(daTela, aqui_), camposDe(naPorta, la), aqui_);
    for (const campo of ['.linhas[].anterior?.custo', '.linhas[].prova?.lote', '.vendedor?.jaVendeu']) assert.ok(camposDe(daTela, 'EntradaDoDestilado').includes(campo), campo);
    assert.ok(camposDe(daTela, 'SuspeitaDoDestilado').includes('.drinques[].canaisPausados[]'));
  });

  await caso('cada passo leva só os campos que a porta lê, no endereço dela, e toda rota tem quem a chame', async () => {
    const controladores = ['entregas', 'fornecedores'].map((a) => join(entregas, `${a}.controller.ts`));
    const rotas = controladores.flatMap((c) => rotasDe(c, '/compras-prontas'));
    assert.ok(rotas.length >= 17, `a varredura achou só ${rotas.length} rotas`);
    const usadas = new Set();
    const chamou = async (fazer) => {
      chamadas.length = 0;
      await fazer();
      const [{ metodo, caminho, corpo }] = chamadas;
      assert.ok(rotas.includes(`${metodo} ${caminho}`), `${metodo} ${caminho} não é uma rota da porta`);
      usadas.add(`${metodo} ${caminho}`);
      return corpo;
    };
    const leva = async (dto, esperado, fazer) => {
      const corpo = await chamou(fazer);
      assert.deepEqual(corpo, esperado);
      for (const campo of Object.keys(corpo)) assert.ok(camposDoDto(dto).includes(campo), `${campo} não está em ${dto}`);
    };
    for (const fazer of [apiCompras.diferencas, () => apiCompras.diferenca('x'), apiCompras.fornecedores, () => apiCompras.fornecedor('x')]) await chamou(fazer);

    // a diferença
    const campos = (o) => ({ igual: '', paraTodas: false, quanto: '', em: 'embalagem', preco: '', fornecedorId: '', ...o });
    const responde = async (falta, dito, esperado) => {
      const { corpo } = d.respostaDaPergunta(falta, campos(dito), 3);
      await leva('ConferirDto', { versao: 3, ...esperado }, () => apiCompras.conferirDiferenca('x', corpo));
    };
    await responde('nota', { igual: 'pedido', paraTodas: true }, { notaIgual: 'pedido', paraTodas: true });
    await responde('nota', { igual: 'chegou' }, { notaIgual: 'chegou' });
    await responde('nota', { quanto: '9,5' }, { nota: { n: 9.5, em: 'embalagem' } });
    await responde('quantas', { quanto: '0', em: 'unidade' }, { naoServe: { n: 0, em: 'unidade' } });
    await responde('preco', { preco: '48.90' }, { preco: { centavos: 4890, em: 'embalagem' } });
    await responde('fornecedor', { fornecedorId: 'f' }, { fornecedorId: 'f' });
    assert.deepEqual([camposDoDto('QuantidadeDto'), camposDoDto('PrecoDto')], [['em', 'n'], ['centavos', 'em']]);
    await leva('FotoDto', { versao: 3, foto: 'u' }, () => apiCompras.porFotoNaDiferenca('x', 3, 'u'));
    await leva('SoAVersaoDto', { versao: 3 }, () => apiCompras.faloComEle('x', 3));
    await leva('SoAVersaoDto', { versao: 3 }, () => apiCompras.reabrirDiferenca('x', 3));
    const leitura = (o) => d.corpoDaLeitura({ em: '', texto: '', dia: '2027-01-12', diz: 'desconto', paraTodas: false, ...o }, { versao: 3, dia: '2027-01-11' }, '2027-01-12').corpo;
    const em = '2027-01-12T11:10:00.000Z';
    await leva('RespostaDeleDto', { versao: 3, diz: 'desconto', em }, () => apiCompras.dizerOQueVale('x', leitura({ em, texto: 'não vai' })));
    await leva('RespostaDeleDto', { versao: 3, diz: 'proxima', texto: 'Mando na quarta', dia: '2027-01-12', paraTodas: true }, () => apiCompras.dizerOQueVale('x', leitura({ texto: ' Mando na quarta ', diz: 'proxima', paraTodas: true })));
    await leva('AcertarDto', { versao: 3, texto: 'Trocaram' }, () => apiCompras.acertarDiferenca('x', 3, 'Trocaram'));
    await leva('AcertarDto', { versao: 3 }, () => apiCompras.acertarDiferenca('x', 3, ''));
    await leva('AbaterDto', { versao: 3, contaId: 'c', contaVersao: 'v', pin: '123456' }, () => apiCompras.abaterNaConta('x', d.corpoDoAbate(3, { id: 'c', versao: 'v' }, '123456')));
    assert.equal('pin' in d.corpoDoAbate(3, { id: 'c', versao: 'v' }, ''), false);
    await leva('DesfazerAbateDto', { versao: 3, pin: '123456' }, () => apiCompras.desfazerAbate('x', 3, '123456'));

    // o fornecedor
    await leva('FichaDto', { versao: 2, vende: 'outro' }, () => apiCompras.mudarFicha('x', 2, { vende: 'outro' }));
    await leva('FichaDto', { versao: 2, criterio: '' }, () => apiCompras.mudarFicha('x', 2, { criterio: '' }));
    const licenca = f.corpoDaLicenca({ numero: ' 12-3 ', validade: '2027-04-30', semPrazo: false, foto: 'u' }, null).corpo;
    await leva('LicencaDto', { licencaVista: null, numero: '12-3', validade: '2027-04-30', foto: 'u' }, () => apiCompras.guardarLicenca('x', licenca));
    assert.deepEqual(camposDoDto('LicencaDto'), Object.keys(licenca).sort());
    await leva('TirarLicencaDto', { licencaId: 'l' }, () => apiCompras.tirarLicenca('x', 'l'));
    await leva('RecadoDto', { recado: 'licenca' }, () => apiCompras.prepararRecado('x', 'licenca'));
    await leva('RecadoDto', { recado: 'hora', pede: '07:00' }, () => apiCompras.prepararRecado('x', 'hora', '07:00'));
    const contato = { nome: ' Sônia ', telefone: '(21) 98888-1234', email: '' };
    await leva('ContatoDto', { versao: '9', nome: 'Sônia', telefone: '(21) 98888-1234', email: '', pin: '123456' }, () => apiCompras.mudarContato('x', f.corpoDoContato(contato, '9', '123456')));
    assert.deepEqual(camposDoDto('ContatoDto'), Object.keys(f.corpoDoContato(contato, '9', '1')).sort());

    // A entrega e o aceite do WhatsApp são da fase F1 e F2: quem os confere é o check das compras prontas.
    const sobram = rotas.filter((r) => !usadas.has(r) && !/\/(entrega|aceite)$/.test(r));
    assert.deepEqual(sobram, []);
  });

  await caso('o destilado na API geral: os endereços da porta, a prova campo a campo e a pausa em lote', () => {
    const api = readFileSync(join(lib, 'api.ts'), 'utf8');
    const rotas = [
      ...rotasDe(join(estoque, 'destilados.controller.ts'), '/estoque/destilados'),
      ...rotasDe(join(servidor, 'modules', 'produto', 'produto.controller.ts'), '/produtos'),
      ...rotasDe(join(servidor, 'modules', 'recebimento', 'recebimento.controller.ts'), '/recebimentos'),
    ];
    for (const [rota, chamada] of [
      ['GET /estoque/destilados/entrada', '`/estoque/destilados/entrada?tipo=${tipo}&id='],
      ['GET /estoque/destilados/x', '`/estoque/destilados/${encodeURIComponent(itemId)}${entrada ? `?entrada='],
      ['GET /estoque/destilados/x/pasta', '/estoque/destilados/${encodeURIComponent(itemId)}/pasta${entrada ? `?entrada='],
      ['POST /produtos/pausar-varios', "'/produtos/pausar-varios'"],
      ['POST /recebimentos/x/confirmar', '`/recebimentos/${id}/confirmar`'],
    ]) {
      assert.ok(rotas.includes(rota), `${rota} não é uma rota da porta`);
      assert.ok(api.includes(chamada), `${chamada} não está em api.ts`);
    }
    const prova = b.corpoDaProva({ chave: '3526 1211', fotoLacre: 'a', fotoRotulo: 'b', lote: ' L-1 ', pessoas: ['p1', 'p2'] });
    assert.deepEqual(prova, { chave: '35261211', fotoLacre: 'a', fotoRotulo: 'b', lote: 'L-1', pessoas: ['p1', 'p2'] });
    assert.deepEqual(camposDoDto('ProvaDoDestiladoDto'), Object.keys(prova).sort());
    assert.deepEqual([camposDoDto('PausarVariosDto'), camposDoDto('ProdutoParaPausar')], [['produtos'], ['canais', 'id']]);
    assert.deepEqual(Object.keys(bebida['pausar os drinques']).sort(), ['jaPausados', 'mudaram']);
  });

  await caso('cada recusa que a tela trata pelo código existe no servidor', () => {
    const telas = [join('estoque', 'diferencas'), join('estoque', 'destilado'), join('cadastros', 'fornecedores')].map((p) => fonteDe(join(componentes, p)));
    const libs = ['diferencas-da-entrega', 'fornecedores-das-compras', 'destilado'].map((n) => readFileSync(join(lib, `${n}.ts`), 'utf8'));
    const codigos = [...new Set([...[...telas, ...libs].join('\n').matchAll(/'([A-Z]+(?:_[A-Z]+)+)'/g)].map((m) => m[1]))];
    const doServidor = [porta, estoque, join(servidor, 'common')].map(fonteDe).join('\n');
    assert.ok(codigos.includes('DESTILADO_SEM_NOTA'), `a varredura achou só ${codigos}`);
    for (const codigo of codigos) assert.ok(doServidor.includes(`'${codigo}'`), `${codigo} não existe no servidor`);
  });

  await caso('a conferência do pedido: cada campo do corpo é um que a porta lê', () => {
    const tela = readFileSync(join(componentes, 'estoque', 'compra-conferir.tsx'), 'utf8').replace(/\r/g, '');
    const corpo = /return \{\n\s+compraItemId: it\.id,\n([\s\S]*?)\n\s+\};/.exec(tela)[1];
    const manda = [...corpo.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
    const le = camposDoDto('ConferenciaItemDto');
    for (const campo of ['divergencia', 'fotoRef', 'destilado']) assert.ok(manda.includes(campo), `${campo} não vai no corpo`);
    for (const campo of manda) assert.ok(le.includes(campo), `${campo} não está no ConferenciaItemDto`);
    // O que só quem viu a mercadoria sabe: as três respostas de "Veio com problema?" são motivos que a porta aceita.
    const aceitos = listaDe(join(servidor, 'common', 'divergencia.ts'), 'DIVERGENCIAS');
    for (const motivo of ['danificado', 'validade_curta', 'item_trocado']) {
      assert.ok(aceitos.includes(motivo), `${motivo} não é um motivo da porta`);
      assert.ok(tela.includes(`'${motivo}'`), `${motivo} não está na tela`);
    }
  });

  await caso('os tetos do que a pessoa escreve são os da porta', () => {
    const comPontos = (n) => String(n).replace(/(\d)(?=(\d{3})+$)/g, '$1_');
    const diz = (dto, trecho) => assert.ok(readFileSync(join(porta, 'dto', dto), 'utf8').includes(trecho), `${trecho} não está em ${dto}`);
    diz('entregas.dto.ts', `MAX_QUANTIDADE = ${comPontos(d.QUANTIDADE_MAXIMA)};`);
    diz('entregas.dto.ts', `@Length(${d.RESPOSTA_MINIMA}, ${d.RESPOSTA_MAXIMA}, { message: 'texto:`);
    diz('entregas.dto.ts', `@MaxLength(${d.ACERTO_MAXIMO}, { message: 'texto:`);
    diz('fornecedores.dto.ts', `@MaxLength(${f.NUMERO_DA_LICENCA_MAXIMO}, { message: 'numero:`);
    diz('fornecedores.dto.ts', `@MaxLength(${f.CRITERIO_MAXIMO}, { message: 'criterio:`);
    const prova = readFileSync(join(servidor, 'common', 'dto', 'prova-do-destilado.dto.ts'), 'utf8').replace(/\r/g, '');
    assert.ok(prova.includes(`@MaxLength(${b.LOTE_MAXIMO})\n  lote?`));
    assert.ok(readFileSync(join(porta, 'preco-do-insumo.ts'), 'utf8').includes(`QUEDA_DEMAIS = ${b.QUEDA_QUE_CHAMA};`));
  });

  // ── a diferença ──

  await caso('a lista: as abertas, a busca, e as que nasceram de um pedido', () => {
    assert.deepEqual([d.quantasAbertas(lidas), d.quantasAbertas([])], [4, 0]);
    assert.deepEqual(lidas.map((x) => d.abertaAinda(x)), lidas.map((x) => x.situacao !== 'acertada'));
    const [refri] = lidas;
    assert.equal(d.textoDaDiferenca(refri), 'Bebidas Litoral 2 fardos não servem Refrigerante em lata, fardo de 12 latas Centro');
    assert.equal(d.textoDaDiferenca({ ...refri, fornecedor: null }), '2 fardos não servem Refrigerante em lata, fardo de 12 latas Centro');
    assert.deepEqual(d.doDocumento(lidas, 'pedido', refri.documento.id), [refri]);
    assert.deepEqual([d.doDocumento(lidas, 'nota', refri.documento.id), d.doDocumento(lidas, 'pedido', 'outro')], [[], []]);
  });

  await caso('a pergunta abre com a proposta da conta, e só a que falta abre sozinha', () => {
    const [nota] = dif['por conferir · Alface'].perguntas;
    const { medidas } = dif['por conferir · Alface'];
    assert.deepEqual(d.camposDaPergunta(nota, medidas), { igual: '', paraTodas: false, quanto: '', em: 'embalagem', preco: '', fornecedorId: '' });
    const comConta = { ...nota, falta: 'quantas', proposta: { n: 2.5, em: 'unidade', frase: 'Sobram 2,5 kg.' } };
    assert.deepEqual([d.camposDaPergunta(comConta, medidas).quanto, d.camposDaPergunta(comConta, medidas).em], ['2,5', 'unidade']);
    // Sem embalagem no cadastro, a única medida é a do estoque.
    assert.equal(d.camposDaPergunta(nota, [{ em: 'unidade', nome: 'kg' }]).em, 'unidade');
    assert.equal(d.perguntaDeInicio(dif['por conferir · Alface'].perguntas), 'nota');
    assert.equal(d.perguntaDeInicio(dif['diferença · tomate'].perguntas), null);
    assert.equal(d.perguntaDeInicio([{ ...nota, falta: 'preco', responde: false }]), null);
  });

  await caso('o que falta na resposta vira a frase do campo, e nada vai à porta', () => {
    const campos = (o) => ({ igual: '', paraTodas: false, quanto: '', em: 'unidade', preco: '', fornecedorId: '', ...o });
    const erro = (falta, o = {}) => d.respostaDaPergunta(falta, campos(o), 1).erro;
    assert.deepEqual(['nota', 'quantas', 'preco', 'fornecedor'].map((x) => erro(x)), [
      'Escreva quantas a nota cobrou.', 'Escreva quantas não servem. Se todas servem, use 0.', 'Escreva o preço que está na nota.', 'Escolha o fornecedor.',
    ]);
    assert.match(erro('nota', { quanto: 'dez' }), /só o número/);
    assert.equal(erro('quantas', { quanto: '1000001' }), 'Até 1.000.000.');
    assert.equal(erro('preco', { preco: '0.00' }), 'Escreva o preço que está na nota.');
    // "Tudo o que pedi" já responde: o número que ficou escrito antes não segura.
    assert.deepEqual(d.respostaDaPergunta('nota', campos({ igual: 'pedido', quanto: 'dez' }), 1), { corpo: { versao: 1, notaIgual: 'pedido' } });
  });

  await caso('a resposta dele: a última que chegou já vem escolhida, e a colada pede o texto e o dia', () => {
    const { respostas } = dif['diferença · tomate · ele respondeu'];
    assert.deepEqual(d.leituraDeInicio(respostas, '2027-01-12'), { em: respostas[0].em, texto: '', dia: '2027-01-12', diz: '', paraTodas: false });
    // "Ele respondeu" sem o texto não é uma resposta que se leia.
    const [r] = respostas;
    assert.equal(d.leituraDeInicio([{ ...r, em: 'a' }, { ...r, em: 'b' }, { ...r, em: 'c', texto: '' }], '2027-01-12').em, 'b');
    assert.equal(d.leituraDeInicio([], '2027-01-12').em, '');
    const ler = (o) => d.corpoDaLeitura({ em: '', texto: 'Pode descontar', dia: '2027-01-12', diz: 'desconto', paraTodas: false, ...o }, { versao: 1, dia: '2027-01-11' }, '2027-01-12');
    assert.deepEqual(ler({ texto: ' a ', dia: '', diz: '' }).erros, { texto: 'Cole o que ele escreveu.', dia: 'Diga o dia em que ele escreveu.', diz: 'Diga o que ele combinou.' });
    for (const dia of ['2027-01-10', '2027-01-13']) assert.deepEqual(ler({ dia }).erros, { dia: 'O dia fica entre o da entrega e hoje.' });
    for (const dia of ['2027-01-11', '2027-01-12']) assert.ok('corpo' in ler({ dia }));
    assert.deepEqual(ler({ em: 'x', texto: '', dia: '', diz: '' }).erros, { diz: 'Diga o que ele combinou.' });
  });

  await caso('a conta em que se abate: a desta entrega, senão a única que serve', () => {
    const { contas } = credito['diferença'];
    const conta = (o) => ({ id: 'a', versao: 'v', nome: 'n', vence: null, hojeCentavos: 1, ficaCentavos: 0, desta: false, porQueNao: null, ...o });
    const de = (...itens) => d.contaDeInicio({ aviso: null, itens });
    assert.ok(contas.itens.length > 0);
    assert.deepEqual([de(conta(), conta({ id: 'b', desta: true })), de(conta()), de(conta(), conta({ id: 'b' })), de(conta({ porQueNao: 'Já paga.' })), d.contaDeInicio(null)], ['b', 'a', '', '', '']);
    // A desta entrega que já está pelo que chegou não serve: sobra a outra.
    assert.equal(de(conta({ desta: true, porQueNao: 'Já está pelo que chegou.' }), conta({ id: 'b' })), 'b');
  });

  await caso('a recusa que traz como está agora: só vale se for uma diferença, ou um fornecedor', () => {
    assert.equal(d.diferencaDaRecusa(dif['recusa · mudou'].details).id, lidas.find((x) => x.produto.startsWith('Tomate')).id);
    for (const outro of [undefined, null, {}, { diferenca: 'x' }, { diferenca: {} }]) assert.equal(d.diferencaDaRecusa(outro), null);
    assert.equal(f.fornecedorDaRecusa(forn['recusa · o cadastro mudou'].details).nome, 'Distribuidora Boa Mesa');
    for (const outro of [undefined, null, {}, { fornecedor: 'x' }, { fornecedor: { acoes: [] } }]) assert.equal(f.fornecedorDaRecusa(outro), null);
  });

  // ── o fornecedor ──

  await caso('a lista dos fornecedores: o cadastro manda em quem aparece', () => {
    const [horti, mesa] = forn.lista.itens;
    assert.equal(f.entregaNaLista(horti), 'Segunda, quarta e sexta, às 08:00');
    assert.equal(f.entregaNaLista({ entrega: null }), 'Sem dia de entrega');
    const linhas = f.comOCadastro([horti, mesa], [{ id: mesa.id, nome: 'Boa Mesa' }, { id: 'novo', nome: 'Feira do Bairro' }]);
    assert.deepEqual(linhas.map((l) => [l.id, l.nome, l.f?.nome ?? null]), [[mesa.id, 'Boa Mesa', 'Distribuidora Boa Mesa'], ['novo', 'Feira do Bairro', null]]);
    assert.deepEqual(linhas.map(f.textoDoFornecedor), ['Boa Mesa Bacon e queijo', 'Feira do Bairro']);
  });

  await caso('a licença: abre com a guardada, pede a foto e o prazo, e diz a que já venceu', () => {
    const { licencaGuardada: guardada } = forn['fornecedor · horti'];
    const aberta = f.licencaDeInicio(guardada);
    assert.deepEqual(aberta, { numero: guardada.numero, validade: '2027-04-30', semPrazo: false, foto: guardada.foto });
    assert.deepEqual([f.mesmaLicenca(guardada, aberta), f.mesmaLicenca(guardada, { ...aberta, numero: '1' }), f.mesmaLicenca(guardada, { ...aberta, semPrazo: true }), f.mesmaLicenca(null, aberta)], [true, false, false, false]);
    assert.deepEqual(f.licencaDeInicio(null), { numero: '', validade: '', semPrazo: false, foto: '' });
    assert.equal(f.licencaDeInicio({ ...guardada, validade: null }).semPrazo, true);
    assert.deepEqual(Object.keys(f.corpoDaLicenca(f.licencaDeInicio(null), null).erros).sort(), ['foto', 'validade']);
    assert.deepEqual(f.corpoDaLicenca({ numero: '', validade: '2027-01-01', semPrazo: true, foto: 'u' }, 'l').corpo, { licencaVista: 'l', numero: null, validade: null, foto: 'u' });
    const venceu = (validade, semPrazo = false) => f.licencaJaVenceu({ validade, semPrazo }, '2027-01-12');
    assert.deepEqual([venceu('2027-01-11'), venceu('2027-01-12'), venceu(''), venceu('2020-01-01', true)], [true, false, false, false]);
  });

  await caso('o contato: a máscara não é mudança, e o que está errado se diz no campo', () => {
    const mesa = forn['fornecedor · mesa'];
    const c = f.contatoDeInicio(mesa);
    assert.ok(f.mesmoContato(mesa, c));
    assert.ok(f.mesmoContato(mesa, { ...c, telefone: c.telefone.replace(/\D/g, ''), email: ` ${c.email.toUpperCase()} ` }));
    assert.ok(!f.mesmoContato(mesa, { ...c, email: '' }));
    assert.deepEqual(f.errosDoContato({ nome: '', telefone: '99', email: 'sonia' }), { telefone: 'Confira o número, com o DDD.', email: 'Confira o e-mail.' });
    assert.deepEqual(f.errosDoContato({ nome: '', telefone: '', email: '' }), {});
    assert.equal('pin' in f.corpoDoContato(c, '9', ''), false);
  });

  await caso('o que se pede ao fornecedor: a licença vem antes da hora, e o que já foi pedido se pede de novo', () => {
    const [horti, mesa, litoral] = ['horti', 'mesa', 'litoral'].map((n) => forn[`fornecedor · ${n}`]);
    const noPe = (g) => {
      const qual = f.pedidoDoPe(g);
      return qual && f.nomeDoPedido(qual, g);
    };
    assert.deepEqual([horti, mesa, litoral].map(noPe), ['Pedir outra hora', 'Pedir a licença nova', 'Pedir a licença']);
    assert.equal(noPe({ ...horti, acoes: ['pedir_licenca', 'pedir_hora'] }), 'Pedir a licença nova');
    assert.equal(noPe(forn['fornecedor · serra']), null);
    assert.deepEqual([noPe(forn['fornecedor · litoral · licença pedida']), noPe(forn['fornecedor · horti · pediu outra hora'])], ['Pedir a licença de novo', 'Pedir outra hora de novo']);
    // O recado que não saiu não conta como pedido.
    const naoSaiu = { ...litoral, recados: { licenca: { ...forn['fornecedor · litoral · licença pedida'].recados.licenca, situacao: 'nao_saiu' }, hora: null } };
    assert.equal(noPe(naoSaiu), 'Pedir a licença');
    // Cada ação que a porta devolve tem o seu lugar na gaveta.
    const gaveta = readFileSync(join(componentes, 'cadastros', 'fornecedores', 'gaveta-do-fornecedor.tsx'), 'utf8');
    for (const acao of situacao(tiposDe(join(entregas, 'fornecedores.telas.ts')), 'Acao')) assert.ok(gaveta.includes(`'${acao}'`), `${acao} não está na gaveta`);
  });

  await caso('o formulário do cadastro: o que pede o PIN não está nele, e a tela diz onde muda', () => {
    const o = (contas, compras) => ({ contas, compras });
    assert.deepEqual([o(false, false), o(true, false), o(false, true), o(true, true)].map(f.camposForaDoFormulario), [[], ['cnpj', 'telefone', 'email'], ['telefone', 'email'], ['cnpj', 'telefone', 'email']]);
    assert.equal(f.ondeMudam(o(false, false)), null);
    assert.ok(f.ondeMudam(o(true, false)).includes('mudam em "Como ele recebe", com o PIN de aprovação'));
    // O caminho é o mesmo da recusa do servidor, e o botão existe na gaveta.
    const recusa = readFileSync(join(servidor, 'common', 'compras-prontas.ts'), 'utf8');
    const gaveta = readFileSync(join(componentes, 'cadastros', 'fornecedores', 'gaveta-do-fornecedor.tsx'), 'utf8');
    for (const texto of [f.ondeMudam(o(false, true)), f.ondeMudam(o(true, true)), recusa]) assert.ok(texto.includes('"Mudar o contato"'));
    assert.ok(gaveta.includes('>Mudar o contato<'));
    assert.ok(!f.ondeMudam(o(false, true)).includes('CNPJ') && f.ondeMudam(o(true, true)).includes('O CNPJ muda em "Como ele recebe"'));
  });

  await caso('os botões da gaveta: o que cada situação pede primeiro, só entre o que a porta deixa', () => {
    const da = (g) => {
      const { principal, aoLado, outras } = d.botoesDaDiferenca(g);
      return [principal, aoLado, outras].flat().map((a) => (a ? d.nomeDaAcao(a, g) : null));
    };
    const [refri, tomate, blend, cheddar, caixa] = ['refri', 'tomate', 'blend', 'cheddar', 'caixa'].map((n) => dif[`diferença · ${n}`]);
    assert.deepEqual(da(tomate), ['Mandar a cobrança', 'Eu falo com ele', 'Já acertei']);
    // Ele já tinha combinado uma vez.
    assert.deepEqual(da(refri), ['Mandar a cobrança', 'Eu falo com ele', 'Ele respondeu de novo', 'Já acertei']);
    // Sem conta em que o crédito caiba, "Abater" não aparece: a gaveta diz o que falta.
    assert.ok(blend.acoes.includes('abater') && !d.temOndeAbater(blend));
    assert.deepEqual(da(blend), ['Já acertei', 'Ele respondeu de novo']);
    assert.deepEqual(da(credito['diferença']), ['Abater com o PIN', 'Já acertei', 'Ele respondeu de novo']);
    assert.deepEqual(da(cheddar), ['Já acertei', 'Ele respondeu', 'Eu falo com ele']);
    assert.deepEqual(da(dif['diferença · tomate · ele respondeu']).slice(0, 2), ['Ler a resposta', 'Já acertei']);
    assert.deepEqual(da(caixa), [null, 'Abrir de novo']);
    assert.deepEqual(da(credito.abatida), [null, 'Desfazer']);
    // O gerente confere e junta a prova; quem vê valores lê a mensagem.
    assert.deepEqual(da(dif['diferença · tomate · gerente']), [null, null]);
    assert.deepEqual(da(dif['diferença · tomate · gerente que vê valores']), ['Ver a mensagem', null]);
    // Cada ação da porta tem um lugar só: um botão, a pergunta ou a foto.
    for (const g of [...Object.values(dif), ...Object.values(credito)].filter((x) => Array.isArray(x?.acoes) && x?.topo)) {
      const { principal, aoLado, outras } = d.botoesDaDiferenca(g);
      const postas = [principal, aoLado, ...outras].filter(Boolean);
      assert.equal(new Set(postas).size, postas.length);
      const semBotao = g.acoes.filter((a) => !postas.includes(a));
      assert.deepEqual(semBotao.filter((a) => !['conferir', 'foto'].includes(a) && !(a === 'abater' && !d.temOndeAbater(g))), [], g.titulo);
    }
  });

  await caso('as respostas dele: a que uma pessoa já leu não aparece duas vezes', () => {
    const chegou = dif['diferença · tomate · ele respondeu'];
    assert.equal(d.respostasPorLer(chegou).length, chegou.respostas.length);
    const lida = dif['diferença · tomate · lida'];
    assert.ok(lida.escreveu && lida.respostas.some((r) => r.texto === lida.escreveu.texto));
    assert.equal(d.respostasPorLer(lida).some((r) => r.texto === lida.escreveu.texto), false);
  });

  // ── o destilado ──

  /** Uma chave que confere, com o CNPJ de exemplo da Receita. */
  const montar = (modelo, cnpj = '11222333000181') => {
    const base = `352612${cnpj}${modelo}001000009202100064414`;
    return base + daPorta.dvModulo11(base);
  };
  const CHAVE = montar('55');
  /** A de quem tem CNPJ com letras: 12.ABC.345/01DE-35 é o exemplo oficial da Receita Federal. */
  const COM_LETRAS = '35261212ABC34501DE35550010000003111000000038';
  const pronta = (o = {}) => ({ chave: CHAVE, fotoLacre: 'a', fotoRotulo: 'b', lote: 'L-1', pessoas: ['p1', 'p2'], ...o });

  await caso('a chave da nota: a tela confere com a mesma conta da porta', () => {
    const trocado = CHAVE.slice(0, 10) + (CHAVE[10] === '9' ? '0' : '9') + CHAVE.slice(11);
    const casos = [CHAVE, b.chaveNoCampo(CHAVE), montar('65'), montar('57'), trocado, CHAVE.slice(1), `${CHAVE}1`, '', 'abc', bebida.suspeita.entradas[0].chave];
    for (const texto of casos) {
      const la = daPorta.lerChaveDaNfe(texto, ['55', '65']);
      assert.equal(b.erroNaChave(texto), la.ok ? null : la.motivo, texto);
    }
    assert.deepEqual(casos.map(b.erroNaChave), [null, null, null, 'modelo', 'digito', 'tamanho', 'tamanho', 'tamanho', 'tamanho', null]);
    // Os 43 primeiros números de qualquer nota deste CNPJ: o último sai igual dos dois lados.
    for (let n = 0; n < 200; n++) {
      const solto = Array.from({ length: 43 }, (_, i) => (n * 7 + i * (n % 9)) % 10).join('');
      const base = `${solto.slice(0, 6)}1122233300018155${solto.slice(22)}`;
      assert.equal(b.erroNaChave(base + daPorta.dvModulo11(base)), null, base);
    }
    assert.match(b.chaveNoCampo(CHAVE), /^(\d{4} ){10}\d{4}$/);
    assert.equal(b.chaveNoCampo(`NFe${CHAVE}99`), b.chaveNoCampo(CHAVE));
    assert.deepEqual(['', '35 26', `${CHAVE}123`].map(b.quantosNumeros), ['0 de 44', '4 de 44', '44 de 44']);
    const [tamanho, naTela] = [daPorta.CHAVE_ERRADA.tamanho, b.TEXTO_DO_ERRO_NA_CHAVE.tamanho];
    assert.equal(naTela.charAt(0).toLowerCase() + naTela.slice(1), tamanho);
  });

  await caso('a chave de quem tem CNPJ com letras: entra igual dos dois lados, e nenhuma letra se perde no campo', () => {
    const trocar = (i, por) => COM_LETRAS.slice(0, i) + por + COM_LETRAS.slice(i + 1);
    const grupos = COM_LETRAS.replace(/(.{4})(?=.)/g, '$1 ');
    const certas = [COM_LETRAS, grupos, grupos.toLowerCase(), `NFe${COM_LETRAS}`, `Chave de acesso: ${grupos}`, `${grupos} (NF-e)`, montar('55', '12ABC34501DE35'), montar('65', '12ABC34501DE35'), montar('55', '00052998224725')];
    // O último número, uma letra por outra, a letra onde só há número, o CNPJ e o CPF que não fecham.
    const erradas = [trocar(43, '9'), trocar(8, 'B'), trocar(1, 'S'), trocar(18, 'O'), trocar(30, 'I'), montar('55', '12ABC34501DE36'), montar('55', '00052998224726')];
    const curtas = [COM_LETRAS.replace(/[A-Z]/g, ''), COM_LETRAS.slice(0, 43), `${COM_LETRAS.slice(0, 43)}A`, 'NFe', '12ABC'];
    for (const texto of [...certas, ...erradas, ...curtas]) {
      const la = daPorta.lerChaveDaNfe(texto, ['55', '65']);
      assert.equal(b.erroNaChave(texto), la.ok ? null : la.motivo, texto);
      // O que a tela manda é o que a porta lê do que a pessoa escreveu.
      if (la.ok) assert.equal(b.corpoDaProva({ chave: b.chaveNoCampo(texto), fotoLacre: '', fotoRotulo: '', lote: '', pessoas: ['', ''] }).chave, la.chave, texto);
    }
    assert.deepEqual([certas, erradas, curtas].map((l) => [...new Set(l.map(b.erroNaChave))]), [[null], ['digito'], ['tamanho']]);
    // Digitada uma a uma, com o campo refeito a cada tecla, também em minúscula.
    let campo = '';
    for (let i = 0; i < 44; i++) {
      campo = b.chaveNoCampo(campo + COM_LETRAS[i].toLowerCase());
      assert.equal(campo.replace(/ /g, ''), COM_LETRAS.slice(0, i + 1));
      assert.equal(b.quantosNumeros(campo), `${i + 1} de 44`);
    }
    assert.equal(campo, '3526 1212 ABC3 4501 DE35 5500 1000 0003 1110 0000 0038');
    assert.deepEqual([campo, '3526 1212 a', CHAVE, 'NFe 3526', ''].map(b.chaveTemLetras), [true, true, false, false, false]);
    assert.equal(b.porQueNaoEntra('Gin', pronta({ chave: COM_LETRAS })), null);
    const irmas = b.mudarAProva({ gin: pronta({ chave: '' }), vodca: pronta({ chave: '' }) }, 'gin', { chave: grupos }, ['vodca']);
    assert.equal(irmas.vodca.chave, grupos);
  });

  await caso('a chave no campo e na câmera: o erro espera as 44 posições, e o QR Code do cupom a leva dentro do endereço', () => {
    const errada = CHAVE.slice(0, 43) + ((Number(CHAVE[43]) + 1) % 10);
    assert.deepEqual(['', '3526', CHAVE.slice(0, 43), CHAVE, errada, montar('57')].map(b.erroNoCampo), [null, null, null, null, 'digito', 'modelo']);
    const cupom = montar('65');
    for (const [lido, chave] of [
      [CHAVE, CHAVE],
      [` ${COM_LETRAS} `, COM_LETRAS],
      [`https://www.exemplo.gov.br/qrcode?p=${cupom}|2|1|1|0A1B2C`, cupom],
      [`http://www.exemplo.gov.br/consulta?x=1&p=${cupom}`, cupom],
      [`https://www.exemplo.gov.br/consulta?chNFe=${cupom}&nVersao=100`, cupom],
    ])
      assert.equal(b.chaveDoQueACameraLeu(lido), b.chaveNoCampo(chave), lido);
    for (const lido of ['', '7891234567895', 'https://www.exemplo.com.br', `https://www.exemplo.gov.br/?p=${cupom}9`, CHAVE.slice(1), errada, montar('57')]) assert.equal(b.chaveDoQueACameraLeu(lido), null, lido);
  });

  await caso('a nota avulsa: a bebida com a nota leva a prova, a que volta ao vendedor leva só isso, e a chave que já conferia vai junto', () => {
    const provas = { l1: pronta(), l2: pronta({ chave: '3526' }), l3: pronta({ chave: b.chaveNoCampo(CHAVE) }) };
    const corpo = b.corpoDaNota([{ linhaId: 'l1' }, { linhaId: 'l2' }, { linhaId: 'l3' }], provas, ['l2', 'l3']);
    assert.deepEqual(corpo, [{ linhaId: 'l1', ...b.corpoDaProva(pronta()) }, { linhaId: 'l2', devolver: true }, { linhaId: 'l3', devolver: true, chave: CHAVE }]);
    const le = camposDoDto('DestiladoDaNotaDto');
    for (const campo of corpo.flatMap(Object.keys)) assert.ok(le.includes(campo), `${campo} não está no DestiladoDaNotaDto`);
    assert.deepEqual(camposDoDto('ConfirmarRecebimentoDto'), ['destilados']);
  });

  await caso('quem emitiu mora dentro da chave: é o do cadastro, é outro, ou não há com o que comparar', () => {
    const quem = (v) => b.quemEmitiu(CHAVE, v);
    assert.deepEqual([quem({ nome: 'Adega', cnpj: '11.222.333/0001-81' }).mesmo, quem({ nome: 'Adega', cnpj: '11444777000161' }).mesmo, quem({ nome: 'Adega', cnpj: null }).mesmo, quem({ nome: 'Adega' }).mesmo, quem(null).mesmo], [true, false, null, null, null]);
    assert.equal(quem({ nome: 'Adega', cnpj: '11222333000181' }).frase, 'Quem emitiu tem o CNPJ 11.222.333/0001-81, o mesmo de Adega no cadastro.');
    // "Não tem no cadastro" só de quem a tela leu; do outro, ela pede a conferência.
    assert.match(quem({ nome: 'Adega', cnpj: null }).frase, /O cadastro de Adega não tem CNPJ para comparar\.$/);
    assert.match(quem({ nome: 'Adega' }).frase, /Confira se é o de Adega\.$/);
    assert.match(quem({ nome: 'Adega', cnpj: '11444777000161' }).frase, /é 11\.444\.777\/0001-61\. Confirme com o vendedor antes de dar entrada\.$/);
    assert.match(quem(null).frase, /Este recebimento está sem fornecedor\.$/);
    // Com letras, e a do produtor rural pessoa física, que não tem CNPJ dentro.
    assert.equal(b.quemEmitiu(COM_LETRAS, { nome: 'Adega', cnpj: '12.abc.345/01de-35' }).frase, 'Quem emitiu tem o CNPJ 12.ABC.345/01DE-35, o mesmo de Adega no cadastro.');
    assert.equal(b.quemEmitiu(COM_LETRAS, { nome: 'Adega', cnpj: '11222333000181' }).mesmo, false);
    const produtor = montar('55', '00052998224725');
    assert.deepEqual([{ nome: 'Sítio', cnpj: '11222333000181' }, { nome: 'Sítio', cnpj: null }, null].map((v) => b.quemEmitiu(produtor, v)).map((x) => [x.cnpj, x.mesmo]), [[null, false], [null, null], [null, null]]);
    assert.equal(b.quemEmitiu(produtor, null).frase, 'Quem emitiu usou um CPF, e não um CNPJ. Confirme com o vendedor antes de dar entrada.');
  });

  await caso('a quantidade com a medida: a mesma escrita do servidor', () => {
    const medidas = ['garrafa', 'garrafas', 'litro', 'L', 'ml', 'kg', 'UN', 'unidade', 'barril', 'galão', 'colher', 'caixa com 12', 'vagem', 'lata de 350 ml', ''];
    for (const medida of medidas) for (const n of [0, 0.0004, 0.75, 1, 1.5, 2, 6, 1200.5]) assert.equal(semNbsp(b.comMedida(n, medida)), semNbsp(daPorta.quanto(n, medida)).trim(), `${n} ${medida}`);
    assert.deepEqual([b.comMedida(6, 'garrafa'), b.comMedida(1, 'garrafa'), b.comMedida(6, 'UN')], ['6 garrafas', '1 garrafa', '6 UN']);
  });

  await caso('o que falta na prova: a mesma lista da porta, na mesma ordem, e a linha pronta não diz nada', () => {
    for (const p of [pronta(), pronta({ fotoLacre: '' }), pronta({ fotoRotulo: 'a' }), pronta({ fotoRotulo: '', lote: ' ' }), pronta({ pessoas: ['p1', 'p1'] }), pronta({ pessoas: ['', 'p2'] }), pronta({ fotoLacre: '', fotoRotulo: '', lote: '', pessoas: ['', ''] })])
      assert.deepEqual(b.faltaNaProva(p), daPorta.faltaNaProva(p), JSON.stringify(p));
    assert.equal(b.textoDoQueFalta(['lacre', 'rotulo', 'lote', 'pessoas']), 'a foto do lacre, a foto do rótulo com o lote, o número do lote e as duas pessoas que abriram a caixa');
    assert.equal(b.porQueNaoEntra('Gin', pronta()), null);
    assert.equal(b.porQueNaoEntra('Gin', pronta({ lote: '' })), '"Gin": falta o número do lote.');
    for (const sem of [undefined, pronta({ chave: '' })]) assert.equal(b.porQueNaoEntra('Gin', sem), '"Gin" é destilado e só entra no estoque com a chave de 44 números da nota.');
    assert.match(b.porQueNaoEntra('Gin', pronta({ chave: '123' })), /^"Gin": a chave da nota tem 44 números\./);
  });

  await caso('a prova ao abrir, e a chave que passa às outras bebidas da mesma nota', () => {
    const { eu, pessoas, linhas } = bebida.entrada;
    assert.deepEqual(b.provaDeInicio(linhas[0], { eu, pessoas }), { chave: '', fotoLacre: '', fotoRotulo: '', lote: '', pessoas: [eu, ''] });
    // A de um recebimento desfeito volta escrita; quem saiu da equipe não volta escolhido.
    const antes = { chave: CHAVE, lote: 'L-1', fotoLacre: 'a', fotoRotulo: 'b', pessoas: [eu, 'saiu'] };
    assert.deepEqual(b.provaDeInicio({ prova: antes }, { eu: null, pessoas }), { chave: b.chaveNoCampo(CHAVE), fotoLacre: 'a', fotoRotulo: 'b', lote: 'L-1', pessoas: [eu, ''] });

    const vazia = pronta({ chave: '', fotoLacre: '', fotoRotulo: '', lote: '', pessoas: ['p1', ''] });
    const provas = { gin: vazia, vodca: vazia, rum: pronta({ chave: '3526', pessoas: ['p1', 'p9'] }) };
    const comChave = b.mudarAProva(provas, 'gin', { chave: CHAVE }, ['gin', 'vodca', 'rum', 'sumiu']);
    assert.deepEqual([comChave.gin.chave, comChave.vodca.chave, comChave.rum.chave, comChave.vodca.lote, 'sumiu' in comChave], [CHAVE, CHAVE, '3526', '', false]);
    assert.equal(b.mudarAProva(provas, 'gin', { chave: '3526' }, ['vodca']).vodca.chave, '');
    const comPessoas = b.mudarAProva(provas, 'gin', { pessoas: ['p1', 'p2'] }, ['vodca', 'rum']);
    assert.deepEqual([comPessoas.vodca.pessoas, comPessoas.rum.pessoas], [['p1', 'p2'], ['p1', 'p9']]);
    assert.equal(b.mudarAProva(provas, 'gin', { lote: 'L-9' }, ['vodca']).vodca.lote, '');
    assert.equal(provas.gin.chave, '');
  });

  await caso('de onde ela veio: o preço que caiu demais, quem nunca vendeu e quem não disse o CNPJ', () => {
    const [l] = bebida.entrada.linhas;
    const olha = (linha, v) => b.sinaisDaOrigem(linha, v).map((s) => [s.rotulo, semNbsp(s.valor), s.apoio && semNbsp(s.apoio), s.alerta]);
    const dia = l.anterior.dia.split('-').reverse().join('/');
    assert.deepEqual(olha(l, bebida.entrada.vendedor), [
      ['Preço por garrafa', 'R$ 40,00', `50% a menos que na nota de ${dia}: lá foram R$ 80,00`, true], ['Vendedor', 'Adega Exemplo', 'Já vendeu para você', false],
      ['CNPJ no cadastro', '11.222.333/0001-81', null, false],
    ]);
    const preco = (custo) => b.sinaisDaOrigem({ unidade: 'garrafa', custo, anterior: { dia: '2027-01-02', custo: 100 } }, null)[0];
    assert.deepEqual([70, 71, 100, 130].map((c) => preco(c).alerta), [true, false, false, false]);
    assert.deepEqual([100, 130].map((c) => semNbsp(preco(c).apoio).split(':')[0]), ['Como na nota de 02/01/2027', '30% a mais que na nota de 02/01/2027']);
    // Quem não vê valores não recebe o preço: a tela não mostra a linha.
    assert.deepEqual(olha({ unidade: 'garrafa', custo: null, anterior: null }, { nome: 'Feira', cnpj: null, jaVendeu: false }), [
      ['Vendedor', 'Feira', 'Nunca vendeu para você', true], ['CNPJ no cadastro', 'Não informou', null, true],
    ]);
    // A pessoa trocou o fornecedor na hora: o que ninguém leu dele não vira alerta.
    assert.deepEqual(olha({ unidade: '', custo: null, anterior: null }, { nome: 'Outro' }), [['Vendedor', 'Outro', null, false]]);
    assert.deepEqual(olha({ unidade: '', custo: null, anterior: null }, null), [['Vendedor', 'Não informado', null, true]]);
    assert.equal(b.textoDePedirANota(6, 'garrafa', 'Gin'), 'Olá. Recebemos 6 garrafas de Gin sem a nota. Pode mandar o arquivo ou a chave de 44 números? Sem ela, não damos entrada, e a mercadoria fica separada para devolução.');
  });

  await caso('nenhuma frase da tela diz que a bebida é boa, segura ou falsa', () => {
    const telas = [fonteDe(join(componentes, 'estoque', 'destilado')), readFileSync(join(componentes, 'alergenos', 'pergunta-do-destilado.tsx'), 'utf8')];
    const semComentario = (t) => t.replace(/\{?\/\*[\s\S]*?\*\/\}?/g, '').replace(/^\s*\/\/.*$/gm, '').replace(/https?:\S+/g, '');
    // As duas que dizem que NÃO se sabe são as únicas em que a palavra aparece.
    const fonte = [readFileSync(join(lib, 'destilado.ts'), 'utf8'), ...telas].map(semComentario).join('\n').replace(/Não diz (?:que|se) ela é segura/g, '');
    assert.doesNotMatch(fonte, /falsificad|\bfals[ao]\b|segur[ao]|adulterad|\bboa\b|metanol|verdadeir/i);
  });

  await caso('a prévia da pausa: só o que muda, em cada canal ligado, e o canal que não deu para ler', () => {
    const [combo] = bebida.suspeita.drinques;
    const nada = { ifood: false, n99: false, totem: false, tv: false };
    const livres = b.planoDaPausa(bebida.suspeita.drinques, nada);
    assert.deepEqual([livres.produtos.length, livres.produtos[0], livres.linhas[0], livres.jaPausados, livres.faltam], [
      4, { id: combo.id, canais: ['regem'] }, { id: combo.id, nome: 'Combo da noite', onde: 'no Regem' }, [], [],
    ]);
    const naRua = { ...combo, noIfood: true, na99: true, codigo: 'P0001' };
    const tudo = b.planoDaPausa([naRua], { ifood: true, n99: true, totem: true, tv: true });
    assert.deepEqual([tudo.produtos[0].canais, tudo.linhas[0].onde], [['regem', 'ifood', '99food', 'gogem', 'regemboard'], 'no Regem, no iFood, na 99, no totem e na TV']);
    // Os canais que a tela manda são os que a porta aceita.
    const aceitos = ['CANAIS_DE_PAUSA', 'CANAIS_DO_TOTEM_E_TV'].flatMap((n) => listaDe(join(servidor, 'modules', 'produto', 'produto-canais.ts'), n));
    for (const canal of tudo.produtos[0].canais) assert.ok(aceitos.includes(canal), canal);
    // O que já está pausado em tudo não vai, e o pausado só num canal vai nos outros.
    const parado = { ...combo, disponivelBalcao: false, disponivelCardapio: false };
    assert.deepEqual(b.planoDaPausa([parado], nada), { produtos: [], linhas: [], jaPausados: ['Combo da noite'], faltam: [] });
    assert.deepEqual(b.planoDaPausa([{ ...parado, noIfood: true }], { ...nada, ifood: true }).produtos, [{ id: combo.id, canais: ['ifood'] }]);
    // Sem saber se um canal está ligado, a pausa diz qual: não é "já pausado".
    const semLer = b.planoDaPausa([{ ...parado, codigo: 'P0001' }], { ...nada, totem: null });
    assert.deepEqual(semLer, { produtos: [], linhas: [], jaPausados: [], faltam: ['gogem'] });
    assert.deepEqual([b.quantosProdutos(1), b.quantosProdutos(4), b.canaisSemLeitura(['ifood', 'gogem'])], ['1 produto', '4 produtos', 'o iFood e o totem']);
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`check:compras-entrega — ${quantos()} casos ok`);
