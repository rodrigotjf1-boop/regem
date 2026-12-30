// Confere a parte "Loja" e os acidentes de trabalho (`src/lib/saude-loja.ts`, `saude-acidentes.ts` e os clientes deles; protótipo
// `regem-saude-e-seguranca`, mig 642): as escolhas e os limites da tela contra os da porta (V74), cada resposta gravada do serviço contra o
// tipo que a tela lê (ERR-1919), cada chamada do cliente contra a rota e o DTO dela (V100, V158), que cada botão do servidor aparece em alguma
// resposta gravada (é por ela que o roteiro passa), que o gerente só recebe a loja dele (V130) e que nenhuma porta tem campo para o que o
// médico disse nem para a culpa. A Auditoria, os códigos de recusa, os caminhos de menu e os textos destas telas ficam com o
// `check-saude-trabalho.mjs`, que lê a pasta inteira.
// Uso: npm run check:saude-loja
import assert from 'node:assert/strict';
import { join } from 'node:path';
import ts from 'typescript';
import { comparador, compararComOsTipos, conferirAsChamadas, dtosDe, front, ler, listaDe, modulos, ordenada, osModulos, respostasGravadas, rotasDe, uniaoDe } from './porta-da-tela.mjs';

const porta = join(modulos, 'saude-trabalho');
const daLib = (nome) => join(front, 'lib', `${nome}.ts`);
const { abrir, fim } = osModulos('saude-trabalho', 'api-saude-trabalho', 'saude-loja', 'api-saude-loja', 'saude-acidentes', 'api-saude-acidentes');

try {
  const l = await abrir('saude-loja');
  const a = await abrir('saude-acidentes');
  const { apiLoja } = await abrir('api-saude-loja');
  const { apiAcidentes } = await abrir('api-saude-acidentes');
  const [daLoja, dosAcidentes] = [daLib('saude-loja'), daLib('saude-acidentes')];
  const [dtoDaLoja, dtoDoAcidente] = [join(porta, 'dto', 'loja.dto.ts'), join(porta, 'dto', 'acidente.dto.ts')];
  const [lojaNaTela, casoNaTela, contas] = [join(porta, 'loja-na-tela.ts'), join(porta, 'acidente-na-tela.ts'), join(porta, 'contas-do-acidente.ts')];

  // ── V74: as escolhas e os limites da tela são os da porta ──
  const chavesDe = (arquivo, nome) => [...new RegExp(`const ${nome} = \\{([^}]*)\\}`).exec(ler(arquivo))[1].matchAll(/(\w+):/g)].map((m) => m[1]);
  const situacoesDaPorta = listaDaSituacao(ler(dtoDoAcidente));
  for (const [nome, daTela, daPorta] of [
    ['FazerNaLoja', daLoja, uniaoDe(lojaNaTela, 'FazerNaLoja')],
    ['FazerNoCaso', dosAcidentes, uniaoDe(casoNaTela, 'FazerNoCaso')],
    ['Recado', dosAcidentes, uniaoDe(casoNaTela, 'Recado')],
    ['Momento', dosAcidentes, listaDe(contas, 'MOMENTOS')],
    ['SituacaoDoCaso', dosAcidentes, situacoesDaPorta],
    ['ComOEquipamento', dosAcidentes, chavesDe(join(porta, 'regras-da-saude.ts'), 'COM_O_EQUIPAMENTO')],
    ['DisseDaSaudeMental', daLoja, listaDe(dtoDaLoja, 'DISSE_DA_SAUDE_MENTAL')],
    ['DecisaoDoTexto', daLoja, listaDe(dtoDaLoja, 'DECISOES_DO_TEXTO')],
  ])
    assert.deepEqual(ordenada(uniaoDe(daTela, nome)), ordenada(daPorta), `${nome}: as opções da porta`);
  assert.deepEqual(a.SITUACOES_DO_CASO.map((s) => s.situacao), situacoesDaPorta, 'as situações, na ordem da porta');
  assert.deepEqual(situacoesDaPorta, [...uniaoDe(contas, 'SituacaoDoCaso'), 'desfeito'], 'as três do caso, e o aberto por engano');
  assert.deepEqual(l.SAUDE_MENTAL.map((x) => x.v), listaDe(dtoDaLoja, 'DISSE_DA_SAUDE_MENTAL'), 'o que se diz da saúde mental no programa');

  const numero = (texto, qual) => Number((qual.exec(texto) ?? assert.fail(`não achei ${qual}`))[1]);
  const classe = (arquivo, nome) => (new RegExp(`export class ${nome} [\\s\\S]*?\\n\\}`).exec(ler(arquivo)) ?? assert.fail(`não achei ${nome}`))[0];
  assert.deepEqual(l.LIMITES_DA_LOJA, { acao: numero(classe(dtoDaLoja, 'AcaoDto'), /@Frase\(2, (\d+)\)/), naCamara: numero(classe(dtoDaLoja, 'EntraramDto'), /@ArrayMaxSize\((\d+)/) }, 'os limites da loja');
  const TAMANHOS = new Function(`return ${/TAMANHOS = (\{[^}]+\})/.exec(ler(dtoDoAcidente))[1]}`)();
  assert.deepEqual(
    a.LIMITES_DO_CASO,
    { ...TAMANHOS, acao: numero(classe(dtoDoAcidente, 'AcaoDaCausaDto'), /v\.length <= (\d+)/), acoes: numero(ler(dtoDoAcidente), /ACOES_POR_VEZ = (\d+)/), busca: numero(classe(dtoDoAcidente, 'ListaDosAcidentesDto'), /@MaxLength\((\d+)/) },
    'os limites do caso',
  );
  // O número da comunicação: a tela e a porta aceitam os mesmos.
  const daPorta = new Function(`return ${ts.transpileModule(/const ehNumeroDaComunicacao = (.+);/.exec(ler(dtoDoAcidente))[1], { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText}`)();
  const NUMEROS = ['2027.0223.0091', '20270223', '12-34/56', 'A1B2C3D4', '1234', 'nº 1234', '1.2.3.4', 'x'.repeat(36) + '1234', '123', 'pendente', 'não sei', '', ' 1234', '1234 5678', '.1234', '1234\n', 'x'.repeat(37) + '1234'];
  assert.deepEqual(NUMEROS.map(a.ehNumeroDaComunicacao), NUMEROS.map(daPorta), 'o número que vale');
  assert.deepEqual(NUMEROS.filter(daPorta).length, 7);

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const { chamadas, ...R } = respostasGravadas('saude-loja-respostas.json');
  const TIPOS_DE = {
    'saude-loja': ['LojaNaTela', 'AnotadoNaLoja'],
    'saude-acidentes': ['ListaDosAcidentes', 'QuemPodeSer', 'CasoNaTela', 'AnotadoNoCaso', 'PapelMandado'],
    'saude-trabalho': ['Anotado', 'Mandado', 'ParaEla', 'Confirmou', 'AjustesNaTela', 'ListaDaEquipe'],
    'mister-link': ['PinDaPagina'],
  };
  const doTipo = Object.fromEntries(
    Object.entries(TIPOS_DE).flatMap(([nome, tipos]) => {
      const com = comparador(daLib(nome));
      return tipos.map((t) => [t, com]);
    }),
  );
  const cada = (x) => Object.entries(x);
  const dentroDe = (campo) => (x) => [['', x[campo]]];
  /** [os nomes, o tipo, o que comparar em cada um: pares de nome e valor] */
  const DO_TIPO = [
    [/^loja( ·|$)/, 'LojaNaTela'],
    [/^pin( ·|$)/, 'PinDaPagina'],
    [/^ajustes · salvos$/, 'AjustesNaTela', dentroDe('ajustes')],
    [/^ajustes( ·|$)/, 'AjustesNaTela'],
    [/^(minha · aviso|página · nomeação) confirmad[ao]$/, 'Confirmou'],
    [/^(minha · aviso|página · nomeação)$/, 'ParaEla'],
    [/^mandado · /, 'Mandado'],
    [/^equipe · /, 'ListaDaEquipe'],
    [/^acidentes$/, 'ListaDosAcidentes', cada],
    [/^acidentes · /, 'ListaDosAcidentes'],
    [/^quem( ·|$)/, 'QuemPodeSer'],
    [/^caso · /, 'CasoNaTela'],
    [/^papel do caso$/, 'PapelMandado'],
    [/^feito · treino da máquina$/, 'Anotado'],
    [/^feito · (abrir|perguntas|completar|dias parados|com a luva|mandado|número|causa|caso tirado|foto (do lugar|apagada))/, 'AnotadoNoCaso'],
    [/^(feito|desfeito) · /, 'AnotadoNaLoja'],
  ];
  const { conferir, sobraram, quantas } = compararComOsTipos(R, DO_TIPO, (valor, tipo, onde) => doTipo[tipo](valor, tipo, onde));
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  /** O que vem junto de cada recusa. O estado de agora chega no mesmo formato da leitura. */
  const NO_DETALHE = {
    'loja mudou': ['loja', 'LojaNaTela'], 'caso mudou': ['caso', 'CasoNaTela'], 'já aberto': ['id'], 'quem recebe mudou': ['pessoas'], 'PIN errado': ['restam'], 'PIN errado no caso': ['restam'],
    'não cabe na ação': ['palavras'], 'não cabe na ficha': ['palavras'],
  };
  const recusas = Object.entries(R).filter(([nome]) => nome.startsWith('recusa · '));
  for (const [nome, { status, corpo }] of recusas) {
    const [campo, tipo] = NO_DETALHE[nome.slice('recusa · '.length)] ?? [];
    assert.ok(status >= 400 && corpo.message && corpo.code, `${nome}: diz por quê`);
    assert.deepEqual(Object.keys(corpo.details ?? {}), campo ? [campo] : [], `${nome}: o que vem junto`);
    if (tipo) conferir(nome, corpo.details[campo], tipo);
  }
  assert.ok(recusas.length >= 12 && Object.keys(NO_DETALHE).every((k) => R[`recusa · ${k}`]), 'cada recusa que traz algo foi gravada');
  // A palavra que não coube volta ao lado do campo, e a tela lê a mesma lista.
  const { corpo: naoCabe } = R['recusa · não cabe na ficha'];
  assert.deepEqual(a.oQueNaoCabe(Object.assign(Object.create((await abrir('api')).ApiError.prototype), naoCabe)), { fazia: ['atestado', 'culpa'] });
  assert.deepEqual(a.oQueNaoCabe(new Error('outro')), {});

  // ── Cada botão que o servidor pode mandar está em alguma resposta gravada: o roteiro passa por ele ──
  const vistos = new Set();
  const andar = (v) => {
    if (!v || typeof v !== 'object') return;
    if (typeof v.fazer === 'string') vistos.add(v.fazer);
    Object.values(v).forEach(andar);
  };
  andar(R);
  // Os três que a própria tela desenha: as fotos do caso e o que mudou na loja.
  const DA_TELA = ['ver_foto', 'tirar_foto', 'abrir_loja'];
  assert.deepEqual(uniaoDe(daLoja, 'FazerNaLoja').filter((f) => !vistos.has(f)), [], 'os botões da loja que nenhuma resposta traz');
  assert.deepEqual(uniaoDe(dosAcidentes, 'FazerNoCaso').filter((f) => !vistos.has(f) && !DA_TELA.includes(f)), [], 'os botões do caso que nenhuma resposta traz');

  // ── V130: o gerente só recebe a loja dele ──
  const { loja: norte, pessoas } = R['quem · norte'];
  const daNorte = [norte.nome, ...pessoas.filter((p) => p.sub.endsWith(norte.nome)).map((p) => p.nome)];
  const doGerente = Object.keys(R).filter((k) => / (gerente|gerência)$/.test(k));
  assert.ok(doGerente.length === 5 && daNorte.length >= 5, `achei as respostas do gerente (${doGerente.join(', ')}) e quem é da outra loja (${daNorte.join(', ')})`);
  for (const k of doGerente) for (const nome of daNorte) assert.ok(!new RegExp(`(?<!\\p{L})${nome}(?!\\p{L})`, 'u').test(JSON.stringify(R[k])), `${k}: nada de ${nome}`);

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  const [DA_LOJA, DO_ACIDENTE] = [dtosDe(dtoDaLoja), dtosDe(dtoDoAcidente)];
  // O toque vem do DTO de que estes herdam, que está em outro arquivo.
  const { DoToque } = dtosDe(join(porta, 'dto', 'saude-trabalho.dto.ts'));
  assert.deepEqual(ordenada(Object.keys(DoToque)), ['pedido', 'versao']);
  const toque = { versao: '0123456789abcdef01234567', pedido: 'u-1' };
  const { versao } = toque;
  const foto = new File(['%PDF-1.7'], 'foto.pdf');
  const L = '/saude-trabalho/loja';
  const N = `${L}/:loja`;
  await conferirAsChamadas({
    cliente: apiLoja, nomeDoCliente: 'apiLoja', rotas: rotasDe(join(porta, 'saude-loja.controller.ts')), dtos: DA_LOJA, param: /:\w+/g,
    extras: { ProgramaDto: { ...DoToque, arquivo: false }, AcaoFeitaDto: { arquivo: false }, NomearDto: DoToque, PublicarNoMuralDto: DoToque },
    casos: [
      [() => apiLoja.ver(), `GET ${L}`],
      [() => apiLoja.ver('l1'), `GET ${L}`, 'QualLojaDto', ['loja']],
      [() => apiLoja.pin(), `GET ${L}/pin`],
      [() => apiLoja.programa('l1', { ...toque, feitoEm: '2027-02-22', saudeMental: 'sim' }, null), `POST ${N}/programa`, 'ProgramaDto', []],
      [() => apiLoja.programa('l1', { ...toque, feitoEm: '2027-02-22', saudeMental: 'nao_sei' }, foto), `POST ${N}/programa`, 'ProgramaDto', ['arquivo']],
      [() => apiLoja.desfazerPrograma('l1', 'p1'), `POST ${N}/programa/:id/desfazer`],
      [() => apiLoja.acao('l1', { oQue: 'Trocar o tapete', quem: 'p1', ate: '2027-03-10', pedido: 'u-1' }), `POST ${N}/acoes`, 'AcaoDto', []],
      [() => apiLoja.acaoFeita('l1', 'a1', '2027-02-23', null), `POST ${N}/acoes/:id/feita`, 'AcaoFeitaDto', []],
      [() => apiLoja.acaoFeita('l1', 'a1', '2027-02-23', foto), `POST ${N}/acoes/:id/feita`, 'AcaoFeitaDto', ['arquivo']],
      [() => apiLoja.tirarAcao('l1', 'a1'), `POST ${N}/acoes/:id/desfazer`],
      [() => apiLoja.foto('l1', 'f1'), `GET ${N}/fotos/:foto`],
      [() => apiLoja.nomear('l1', { ...toque, pessoa: 'p1', de: '2027-03-02', pin: '482913' }), `POST ${N}/nomeacao`, 'NomearDto', []],
      [() => apiLoja.treinoDaPrevencao('l1', 'n1', '2027-02-20'), `POST ${N}/nomeacao/:id/treino`, 'TreinoDaPrevencaoDto', []],
      [() => apiLoja.desfazerNomeacao('l1', 'n1'), `POST ${N}/nomeacao/:id/desfazer`],
      [() => apiLoja.pedirFoto('l1'), `POST ${N}/saida/foto`],
      [() => apiLoja.saidaTodoDia('l1', false), `POST ${N}/saida/todo-dia`, 'TodoDiaDto', []],
      [() => apiLoja.vistoria('l1'), `POST ${N}/vistoria`],
      [() => apiLoja.publicar('l1', toque), `POST ${N}/mural`, 'PublicarNoMuralDto', []],
      [() => apiLoja.lembrar('l1', 'm1'), `POST ${N}/mural/:id/lembrar`],
      [() => apiLoja.entraram('l1', { quem: ['p1', 'p2'], pedido: 'u-1' }), `POST ${N}/camara`, 'EntraramDto', []],
      [() => apiLoja.entraram('l1', { quem: ['p1'], hora: '11:40', pedido: 'u-1' }), `POST ${N}/camara`, 'EntraramDto', ['hora']],
      [() => apiLoja.sairam('l1', 'c1'), `POST ${N}/camara/:id/sairam`],
      [() => apiLoja.decidirTexto('l1', 't1', 'desistiu'), `POST ${N}/textos/:id`, 'DecidirTextoDto', []],
    ],
  });
  const A = '/saude-trabalho/acidentes';
  const acoes = [{ oQue: 'Subir o gancho', quem: 'p1', ate: '2027-03-05' }];
  assert.deepEqual(ordenada(Object.keys(acoes[0])), ordenada(Object.keys(DO_ACIDENTE.AcaoDaCausaDto)), 'cada ação do que falhou');
  await conferirAsChamadas({
    cliente: apiAcidentes, nomeDoCliente: 'apiAcidentes', rotas: rotasDe(join(porta, 'saude-acidentes.controller.ts')), dtos: DO_ACIDENTE, param: /:\w+/g, extras: { MandarAoContadorDto: DoToque, CausaDto: DoToque },
    casos: [
      [() => apiAcidentes.listar(), `GET ${A}`],
      [() => apiAcidentes.listar({ situacao: 'comunicar', loja: 'l1', busca: 'bia' }), `GET ${A}`, 'ListaDosAcidentesDto', ['situacao', 'loja', 'busca']],
      [() => apiAcidentes.quem(), `GET ${A}/quem`],
      [() => apiAcidentes.quem('l1'), `GET ${A}/quem`, 'QualLojaDoAcidenteDto', ['loja']],
      [() => apiAcidentes.ver('c1'), `GET ${A}/:id`],
      [() => apiAcidentes.abrir({ loja: 'l1', pessoa: 'p1', dia: '2027-02-22', pedido: 'u-1' }), `POST ${A}`, 'AbrirAcidenteDto', []],
      [() => apiAcidentes.abrir({ loja: 'l1', pessoa: 'p1', dia: '2027-02-22', hora: '21:40', pedido: 'u-1' }), `POST ${A}`, 'AbrirAcidenteDto', ['hora']],
      [() => apiAcidentes.ficha('c1', { versao, hora: '21:40' }), `POST ${A}/:id/ficha`, 'FichaDto', ['hora']],
      [
        () => apiAcidentes.ficha('c1', { versao, dia: '2027-02-22', hora: null, onde: 'x', fazia: 'x', viu: 'x', parte: null, atendida: true, atendidaOnde: 'x', atendidaHora: '22:25', equipamento: 'estava' }),
        `POST ${A}/:id/ficha`, 'FichaDto', ['dia', 'hora', 'onde', 'fazia', 'viu', 'parte', 'atendida', 'atendidaOnde', 'atendidaHora', 'equipamento'],
      ],
      [() => apiAcidentes.mandarFoto('c1', foto), `POST ${A}/:id/foto`, { arquivo: true }, []],
      [() => apiAcidentes.foto('c1', 'f1'), `GET ${A}/:id/fotos/:foto`],
      [() => apiAcidentes.tirarFoto('c1', 'f1'), `POST ${A}/:id/fotos/:foto/tirar`],
      [() => apiAcidentes.afastamento('c1', { afastamento: null, versao }), `POST ${A}/:id/afastamento`, 'AfastamentoDoAcidenteDto', []],
      [() => apiAcidentes.mandar('c1', { ...toque, texto: 'x', pessoas: ['p1'], pin: '482913' }), `POST ${A}/:id/mandar`, 'MandarAoContadorDto', []],
      [() => apiAcidentes.papel('c1', 'x1'), `GET ${A}/:id/papeis/:papel`],
      [() => apiAcidentes.numero('c1', { numero: '2027.0223.0091', dia: '2027-02-23', versao }), `POST ${A}/:id/numero`, 'NumeroDaComunicacaoDto', []],
      [() => apiAcidentes.desfazerNumero('c1'), `POST ${A}/:id/numero/desfazer`],
      [() => apiAcidentes.causa('c1', { ...toque, oQueFalhou: 'x', acoes }), `POST ${A}/:id/causa`, 'CausaDto', []],
      [() => apiAcidentes.desfazer('c1'), `POST ${A}/:id/desfazer`],
    ],
  });

  // ── O que se escreve é da loja e do lugar: nenhuma porta tem campo para o papel do médico, a doença nem a culpa ──
  const campos = Object.entries({ ...DA_LOJA, ...DO_ACIDENTE }).flatMap(([nome, x]) => Object.keys(x).map((k) => `${nome}.${k}`));
  assert.ok(campos.length >= 40, 'achei os campos das portas');
  assert.deepEqual(campos.filter((k) => /\.\w*(diagn|rem[eé]dio|cid|doen|m[eé]dic|culpa|motivo|laudo|atestado|obs)/i.test(k)), [], 'os campos que não podem existir');

  console.log(`check:saude-loja ok (${quantas()} respostas do servidor, ${recusas.length} recusas, ${vistos.size} botões, ${campos.length} campos das portas)`);
} finally {
  fim();
}

/** As situações que o filtro da lista aceita, na ordem em que a porta as escreve. */
function listaDaSituacao(texto) {
  const [, dentro] = /class ListaDosAcidentesDto[\s\S]*?@IsIn\(lista\(\[([^\]]+)\]\)/.exec(texto) ?? assert.fail('não achei o filtro da lista');
  return [...dentro.matchAll(/'(\w+)'/g)].map((m) => m[1]);
}
