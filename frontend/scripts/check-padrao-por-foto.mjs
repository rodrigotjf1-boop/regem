// Confere a parte "Fotos" (`src/lib/padrao-por-foto.ts`, `api-padrao-por-foto.ts` e as telas de `src/components/camera-e-foto/`; protótipo
// `regem-camera-e-foto`, mig 654): as listas da tela contra as da porta (V74), cada resposta gravada do serviço contra o tipo que a tela lê
// (ERR-1919), cada chamada contra a rota e o DTO dela (V100, V158), o que se digita e só o que mudou indo à porta (V16). E as duas peças que vivem
// fora daqui: a impressão da imagem que a tela da tarefa manda, comparada pelo código do servidor, e o aviso com a foto na tela da cozinha.
// O que não pode existir em lugar nenhum: quem tirou a foto, e a tela dizendo que a comida está boa ou ruim.
// Uso: npm run check:padrao-por-foto
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsCaminhos, conferirOsTextos, dtosDe, front, ler, modulos, ordenada, osModulos, respostasGravadas, rotasDe,
  uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'camera-e-foto');
const { abrir, fim } = osModulos('padrao-por-foto', 'api-padrao-por-foto', 'marca-da-foto', 'kds-foto-certa', 'api-cozinha', 'contagem-leitura', 'fila-do-aparelho', 'cozinha', 'leitura-com-aba-visivel');
/** Um arquivo do servidor que não importa nada, compilado para rodar aqui. */
const tmp = mkdtempSync(join(tmpdir(), 'padrao-por-foto-'));
async function doServidor(arquivo) {
  const { outputText } = ts.transpileModule(ler(arquivo), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
  assert.doesNotMatch(outputText, /^import /m, `${arquivo} roda sozinho`);
  const destino = join(tmp, 'servidor.mjs');
  writeFileSync(destino, outputText);
  return import(pathToFileURL(destino).href);
}

try {
  const lib = join(front, 'lib', 'padrao-por-foto.ts');
  const f = await abrir('padrao-por-foto');
  const { apiFotos } = await abrir('api-padrao-por-foto');
  const R = respostasGravadas('padrao-por-foto-respostas.json');
  const contas = join(porta, 'contas-das-fotos.ts');
  const dto = join(porta, 'dto', 'fotos.dto.ts');

  // ── V74: as listas da tela são as da porta ──
  const constante = (arquivo, nome) => {
    const [, itens] = new RegExp(`export const ${nome}[^=]*= \\[([^\\]]+)\\]`).exec(ler(arquivo)) ?? [];
    assert.ok(itens, `a lista ${nome}`);
    return [...itens.matchAll(/'([^']+)'/g)].map(([, v]) => v);
  };
  const numero = (arquivo, nome) => Number(new RegExp(`export const ${nome} = (\\d+)`).exec(ler(arquivo))?.[1]);
  assert.deepEqual(uniaoDe(lib, 'SituacaoDaFoto'), uniaoDe(contas, 'SituacaoDaFoto'), 'as situações, na ordem da lista');
  assert.deepEqual(f.FILTROS_DA_FOTO.map((x) => x.situacao), uniaoDe(contas, 'SituacaoDaFoto'), 'a tela filtra por todas');
  assert.deepEqual(uniaoDe(lib, 'TipoDaFoto'), constante(contas, 'TIPOS_DA_FOTO'), 'os tipos');
  assert.deepEqual(f.TIPOS_DA_FOTO.map((x) => x.v), constante(contas, 'TIPOS_DA_FOTO'), 'e os que se escolhem');
  assert.deepEqual(uniaoDe(lib, 'RespostaDoPonto'), constante(contas, 'RESPOSTAS'), 'as respostas de um ponto');
  assert.deepEqual(uniaoDe(lib, 'QuandoAcabando'), constante(contas, 'QUANDO_ACABANDO'), 'o que fazer com as fotos acabando');
  assert.deepEqual([f.PARTE_RUIM, f.CAI_HA_QUANTAS], [numero(contas, 'PARTE_RUIM'), numero(contas, 'CAI_HA_QUANTAS')], 'quando a semana é ruim, e quando ela cai');
  const doPonto = ler(join(porta, 'ponto-da-foto.ts'));
  for (const [limite, valor] of [['pontos', 5], ['ponto', 80]]) assert.equal(f.LIMITES_DA_CERTA[limite], valor, `o limite de ${limite}`);
  assert.ok(/\b5\b/.test(doPonto) && /\b80\b/.test(doPonto), 'e os do servidor são os mesmos');
  const motivos = new Set([...arquivosDe(porta).map(ler).join('\n').matchAll(/'(sem_ligacao|nao_chegou|desligada|acabando|acabou|falhou|sem_foto|grande|formato)'/g)].map(([, m]) => m));
  assert.deepEqual(ordenada(Object.keys(f.POR_QUE_SEM_LEITURA)), ordenada(motivos), 'cada motivo que o servidor grava tem a frase dele');

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê ──
  const { conferir, sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^aba · /, 'AbaDasFotos'], [/^foto · /, 'UmaFoto'], [/^feito · /, 'FeitoNasFotos'], [/^ajustes · /, 'AjustesDasFotos'], [/^tarefas · /, 'TarefaComFoto', (l) => l.map((x, i) => [String(i), x])],
      [/^cozinha · /, null, () => []],
    ],
    comparador(lib),
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  conferir('recusa · mudou no meio', R['recusa · mudou no meio'].corpo.details.certa, 'FotoCerta');
  conferir('recusa · os ajustes mudaram', R['recusa · os ajustes mudaram'].corpo.details.ajustes, 'AjustesDasFotos');
  for (const [nome, status, code] of [['o ponto fala de pessoa', 400, 'PONTO_DE_PESSOA'], ['mudou no meio', 409, 'MUDOU_NO_MEIO'], ['sem turno', 409, 'SEM_TURNO'], ['os ajustes mudaram', 409, 'MUDOU'], ['foto repetida', 409, 'FOTO_REPETIDA']])
    assert.deepEqual([R[`recusa · ${nome}`].status, R[`recusa · ${nome}`].corpo.code], [status, code], `recusa: ${nome}`);

  // ── O que não pode existir: quem tirou, o endereço da foto que ninguém leu ou que tem gente, e o que a gerente não vê ──
  const tudo = JSON.stringify(R);
  assert.doesNotMatch(tudo, /C[ée]lia|Marina|S[ôo]nia|Cozinheira|colaborador|"quem|tirouA|porId/i, 'nenhuma resposta diz quem tirou a foto');
  for (const nome of ['com gente', 'esperando', 'sem leitura', 'repetida']) {
    assert.equal(R[`foto · ${nome}`].foto, null, `${nome}: o endereço não sai`);
    assert.ok(f.NAO_APARECE[R[`foto · ${nome}`].porQueNaoAparece], `${nome}: e a tela diz por quê`);
  }
  assert.ok(R['foto · diferente'].foto, 'a lida, sem gente, aparece');
  assert.deepEqual([R['aba · presidente'].lojas.length, R['aba · gerente'].lojas.length], [2, 1], 'o gerente, só a loja dele');
  assert.equal(R['ajustes · gerente'].podeMudar, false, 'os ajustes do gerente são só leitura');

  // ── As palavras, com os números do desenho ──
  const cheia = R['aba · presidente'];
  assert.equal(f.doMes(cheia.mes, 'prato_vitrine'), 'Nesse ritmo, acabam em 26/07. Até o mês virar, confiro só prato e vitrine.');
  assert.equal(f.doMes({ ...cheia.mes, lendo: 'nada' }, 'parar'), 'Nesse ritmo, acabam em 26/07. Parei de conferir até o mês virar, como está nos ajustes.');
  assert.match(f.doMes({ ...cheia.mes, usadas: 420, lendo: 'nada' }, 'prato_vitrine'), /o que resta fica para o atendente e o Mister/, 'a reserva não é ajuste de ninguém');
  assert.deepEqual(cheia.semanas.map((l) => f.aQueCai(l)), [null, 'A Loja Norte cai há 3 semanas: 90%, 85%, 75% e 68%.'], 'a que cai diz há quanto tempo');
  assert.deepEqual(cheia.semanas.map((l) => f.parteIgual(l.semanas[3])), [90, 68], 'a semana de cada loja');
  assert.match(f.doMes(R['aba · nomes compridos'].mes, 'prato_vitrine'), /chegam até o fim do mês/);
  assert.match(f.doMes(R['aba · as fotos acabaram'].mes, 'prato_vitrine'), /^Acabaram\./);
  const topo = (nome) => f.topoDaFoto(R[`foto · ${nome}`]);
  assert.deepEqual(['diferente', 'repetida', 'escura', 'igual', 'esperando', 'sem leitura', 'fora da conta'].map((n) => topo(n).titulo), [
    'Diferente da certa', 'Foto repetida', 'Não dá para ver', 'Igual à certa', 'Esperando a leitura', 'Sem leitura', 'Fora da conta',
  ]);
  assert.match(topo('escura').texto, /Não digo que está certo nem errado/, 'na dúvida, a tela não conclui');
  assert.match(topo('já pediram outra').texto, /Outra já está pedida em Tarefas/);
  const daParaFazer = (nome) => Object.entries(f.oQueDaParaFazer(R[`foto · ${nome}`])).filter(([, pode]) => pode).map(([k]) => k);
  assert.deepEqual(
    ['diferente', 'repetida', 'escura', 'igual', 'com gente', 'já pediram outra', 'fora da conta', 'esperando', 'sem leitura'].map(daParaFazer),
    [['mandar', 'certo'], ['outra'], ['outra'], ['trocar'], ['trocar'], [], [], [], ['outra']],
    'o que cada foto deixa fazer',
  );

  // ── O que se digita e o que vai à porta ──
  assert.deepEqual(f.pontosEscritos(['  Molho  à vista ', '', '   ']), ['Molho à vista']);
  assert.equal(f.faltaNaCerta({ tarefaId: 't', nome: 'Burger', foto: 'x', pontos: ['Molho'] }), null);
  for (const [mudou, falta] of [[{ tarefaId: '' }, /tarefa/], [{ nome: ' ' }, /Diga o que é/], [{ foto: '' }, /Tire a foto/], [{ pontos: [' '] }, /um ponto/]])
    assert.match(f.faltaNaCerta({ tarefaId: 't', nome: 'Burger', foto: 'x', pontos: ['Molho'], ...mudou }) ?? 'nada', falta, JSON.stringify(mudou));
  const valores = f.ajustesDasFotosNaTela(R['ajustes · presidente']);
  assert.deepEqual([f.corpoDosAjustesDasFotos({ ...valores, quandoAcabando: 'parar', pedirOutra: false }, ['quandoAcabando']), f.corpoDosAjustesDasFotos(valores, [])], [{ quandoAcabando: 'parar' }, {}], 'só o que mudou');

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê ──
  const rotas = rotasDe(join(porta, 'fotos.controller.ts'));
  const P = '/camera-e-foto/fotos';
  const loja = { lojaId: 'l1' };
  const certa = { id: 'u-1', pontos: ['Molho à vista'], versao: 0 };
  /** A foto nova sobe pela porta de sempre das fotos, que não é desta peça. */
  const SOBE = 'POST /midia/upload';
  const casos = [
    [() => apiFotos.subirFoto(new Blob(['foto'])), SOBE, { file: true }, []],
    [() => apiFotos.aba(), `GET ${P}`, null, []],
    [() => apiFotos.tarefas('l1'), `GET ${P}/tarefas`, 'DaLojaDto', []],
    [() => apiFotos.uma('f1', 'l1'), `GET ${P}/:id`, 'DaLojaDto', []],
    [() => apiFotos.guardarCerta({ ...loja, ...certa, tarefaId: 't1', nome: 'Burger', tipo: 'prato', fotoRef: 'https://x' }), `POST ${P}/certas`, 'FotoCertaDto', []],
    [() => apiFotos.copiarCerta('c1', { ...loja, id: 'u-1', paraLojaId: 'l2', paraTarefaId: 't2', versao: 0 }), `POST ${P}/certas/:id/copiar`, 'CopiarDto', []],
    [() => apiFotos.tirarCerta('c1', loja), `POST ${P}/certas/:id/tirar`, 'DaLojaDto', []],
    [() => apiFotos.mandarCerta('c1', { ...loja, id: 'u-1', quando: 'agora', pontos: [0] }), `POST ${P}/certas/:id/mandar`, 'MandarACertaDto', []],
    [() => apiFotos.pedirOutra('f1', loja), `POST ${P}/:id/outra`, 'DaLojaDto', []],
    [() => apiFotos.leuErrado('f1', loja), `POST ${P}/:id/certo`, 'EstaCertoDto', []],
    [() => apiFotos.mudouOJeito('f1', { ...loja, ...certa }), `POST ${P}/:id/certo`, 'EstaCertoDto', ['id', 'pontos', 'versao']],
    [() => apiFotos.ajustes(), `GET ${P}/ajustes`, null, []],
    [() => apiFotos.mudarAjustes({ versao: 0, ...f.corpoDosAjustesDasFotos(valores, Object.keys(valores)) }), `POST ${P}/ajustes`, 'AjustesDasFotosDto', ['avisarGerente', 'compararFoto', 'pedirOutra', 'quandoAcabando']],
  ];
  const { DaLojaDto } = dtosDe(join(modulos, 'regras-do-salao', 'dto', 'salao.dto.ts'));
  // Os DTOs das fotos herdam o da loja, que mora no arquivo do Salão; os ajustes são da empresa inteira.
  const dtos = { DaLojaDto, ...Object.fromEntries(Object.entries(dtosDe(dto)).map(([nome, campos]) => [nome, nome === 'AjustesDasFotosDto' ? campos : { ...DaLojaDto, ...campos }])) };
  await conferirAsChamadas({ casos, rotas, dtos, cliente: apiFotos, nomeDoCliente: 'apiFotos', param: /:id/g, deOutraPorta: { [SOBE]: 'loja-do-topo' } });

  // ── A impressão da imagem: a conta é da tela, e quem compara é o servidor ──
  const m = await abrir('marca-da-foto');
  const S = await doServidor(join(modulos, '..', 'common', 'foto-repetida.ts'));
  const [W, H] = [m.LARGURA_DA_AMOSTRA, m.ALTURA_DA_AMOSTRA];
  /** Uma cena inventada, com `luz` somada em tudo e um chiado de `ruido`. */
  const cena = (semente, { luz = 0, ruido = 0 } = {}) => {
    const pixels = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const v = 128 + 70 * Math.sin((x * (semente + 1)) / 19 + y / 23) + 40 * Math.cos((y * (semente + 2)) / 17) + luz + (((x * 7 + y * 13) % 5) - 2) * ruido;
        pixels.set([v, v * 0.9, v * 0.8, 255], (y * W + x) * 4);
      }
    return m.impressaoDosPixels(pixels);
  };
  const igual = (a, b) => S.mesmaFoto({ arquivo: 'a'.repeat(64), imagem: a }, { arquivo: 'b'.repeat(64), imagem: b });
  assert.match(cena(1), /^[0-9a-f]{64}$/, 'o formato que a porta das tarefas aceita');
  assert.ok(igual(cena(1), cena(1, { luz: 4, ruido: 2 })), 'a mesma foto gravada de novo pelo celular');
  assert.ok(!igual(cena(1), cena(2)) && !igual(cena(2), cena(3)), 'fotos de coisas diferentes');
  const lisa = m.impressaoDosPixels(new Uint8ClampedArray(W * H * 4).fill(20));
  assert.ok(!S.mesmaFoto({ arquivo: 'a'.repeat(64), imagem: lisa }, { arquivo: 'b'.repeat(64), imagem: lisa }), 'duas fotos escuras não são a mesma só por serem escuras');
  assert.ok(S.mesmaFoto({ arquivo: 'a'.repeat(64), imagem: null }, { arquivo: 'a'.repeat(64), imagem: null }), 'sem a imagem, vale o arquivo');

  // ── A tela da cozinha: o começo do `ref` é o mesmo nas duas pontas ──
  const K = await abrir('kds-foto-certa');
  const [, doRef] = /export const FOTO_CERTA = '([^']+)'/.exec(ler(join(modulos, 'kds', 'alerta-kds.ts'))) ?? [];
  assert.equal(K.FOTO_CERTA, doRef, 'o começo do `ref` do aviso');
  const [aviso] = R['cozinha · avisos'];
  assert.match(K.fotoDoAviso(aviso.ref), /^https:\/\/midia\.exemplo\.com\//, 'o aviso de verdade abre a foto');
  assert.deepEqual([null, undefined, '', 'medir:aparelho:x:1', `${doRef}javascript:alert(1)`, `${doRef}sem endereço`].map(K.fotoDoAviso), [null, null, null, null, null, null], 'e só ele, com endereço de verdade');

  // ── Os arquivos das telas ──
  const pasta = join(front, 'components', 'camera-e-foto');
  const telas = [lib, join(front, 'lib', 'api-padrao-por-foto.ts'), join(front, 'lib', 'kds-foto-certa.ts'), join(front, 'components', 'tarefa', 'foto-repetida.tsx'), join(front, 'components', 'kds', 'foto-certa-no-kds.tsx'), ...readdirSync(pasta).map((x) => join(pasta, x))];
  const doModulo = [...arquivosDe(porta), dto];
  const recusas = conferirAsRecusas(telas, [...doModulo, join(modulos, 'tarefa', 'tarefa-instancia.service.ts')].map(ler).join('\n'));
  assert.ok(recusas >= 3, 'achei os códigos que a tela trata');
  conferirOsTextos(telas, (dela, nome) => {
    assert.doesNotMatch(dela, /localStorage|sessionStorage/, `${nome}: nada da foto fica guardado no aparelho`);
    assert.doesNotMatch(dela, /quem errou|mal feit|mal montad|caprich/i, `${nome}: não aponta ninguém`);
  });
  const registros = ler(join(front, 'app', 'docs', 'page.tsx'));
  assert.match(registros, /SecaoDasFotos/, 'a parte "Fotos" está em Checklist & registros');
  assert.equal(f.CHAVE_DAS_FOTOS, 'padrao_por_foto', 'a chave da tela');
  assert.match(ler(join(modulos, 'modulo', 'modulo.service.ts')), /padrao_por_foto/, 'é a que o servidor manda');
  conferirOsCaminhos([...telas, ...doModulo]);

  console.log(`check:padrao-por-foto ok (${casos.length} chamadas contra ${rotas.length} rotas, ${quantas()} respostas do servidor, ${recusas} recusas)`);
} finally {
  fim();
  rmSync(tmp, { recursive: true, force: true });
}
