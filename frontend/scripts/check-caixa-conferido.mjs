// Confere a parte "Caixa e câmera" (`src/lib/caixa-conferido.ts`, `recorte-do-caixa.ts`, `api-caixa-conferido.ts` e as telas de
// `src/components/camera-e-foto/`; protótipo `regem-camera-e-foto`, OL-1 a OL-8, migs 654 e 667): as listas da tela contra as da porta (V74), cada
// resposta gravada do serviço contra o tipo que a tela lê (ERR-1919), cada chamada contra a rota e o DTO dela (V100, V158) e só o que mudou indo à
// porta (V16). O que não pode existir em lugar nenhum: quem estava no turno, a parte aparecendo para quem não é o presidente, e o recorte nas câmeras
// que o gerente vê.
// Uso: npm run check:caixa-conferido
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsCaminhos, conferirOsTextos, dtosDe, front, ler, modulos, ordenada, osModulos, respostasGravadas, rotasDe,
  semComentario, semNbsp, temNoMenu, uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'camera-e-foto');
const { abrir, fim } = osModulos(
  'caixa-conferido', 'recorte-do-caixa', 'api-caixa-conferido', 'auditoria-camera-e-foto', 'conciliacao', 'padrao-por-foto', 'api-cozinha', 'contagem-leitura', 'fila-do-aparelho', 'cozinha', 'leitura-com-aba-visivel',
);

try {
  const lib = join(front, 'lib', 'caixa-conferido.ts');
  const c = await abrir('caixa-conferido');
  const libDoRecorte = join(front, 'lib', 'recorte-do-caixa.ts');
  const q = await abrir('recorte-do-caixa');
  const { apiCaixa, apiCamerasDoFarol } = await abrir('api-caixa-conferido');
  const { ACOES_DA_CAMERA_E_FOTO } = await abrir('auditoria-camera-e-foto');
  const R = respostasGravadas('caixa-conferido-respostas.json');
  const contas = ler(join(porta, 'contas-do-caixa.ts'));
  const servico = ler(join(porta, 'caixa.service.ts'));
  const ligar = ler(join(porta, 'ligar-o-caixa.service.ts'));
  const oDto = ler(join(porta, 'dto', 'caixa.dto.ts'));

  // ── V74: as listas da tela são as da porta ──
  const numero = (texto, nome) => Number(new RegExp(`const ${nome} = (\\d+)`).exec(texto)?.[1]);
  const doObjeto = (nome) => [...(new RegExp(`export const ${nome} = \\{([^}]+)\\}`).exec(contas)?.[1] ?? '').matchAll(/(\w+): '([^']+)'/g)].map(([, v, rotulo]) => [v, rotulo]);
  assert.deepEqual(uniaoDe(lib, 'SituacaoDoCaso'), uniaoDe(join(porta, 'contas-do-caixa.ts'), 'SituacaoDoCaso'), 'as situações, na ordem da lista');
  assert.deepEqual([...c.SITUACOES_DO_CASO], uniaoDe(lib, 'SituacaoDoCaso'), 'a tela filtra por todas');
  const tipos = [...(/TIPOS_DO_CASO = \[([^\]]+)\]/.exec(contas)?.[1] ?? '').matchAll(/'(\w+)'/g)].map(([, t]) => t);
  assert.deepEqual(uniaoDe(lib, 'TipoDoCaso'), tipos, 'os tipos');
  assert.deepEqual(c.MOTIVOS_DITOS.map((m) => [m.v, m.rotulo]), doObjeto('MOTIVOS_DITOS'), 'os motivos, com as mesmas palavras que o caso vai mostrar');
  assert.deepEqual(uniaoDe(lib, 'MotivoDito'), c.MOTIVOS_DITOS.map((m) => m.v));
  assert.deepEqual(c.motivosDe('sangria').map((m) => m.v), ['errado', 'outro'], 'na sangria não há cliente');
  assert.deepEqual(c.motivosDe('cancela').length, 4);
  const resultados = [...(/@IsIn\(\[([^\]]+)\], \{ message: 'resultado/.exec(oDto)?.[1] ?? '').matchAll(/'(\w+)'/g)].map(([, r]) => r);
  assert.deepEqual([uniaoDe(lib, 'ResultadoDaConversa'), c.COMO_FICOU.map((x) => x.v)], [resultados, resultados], 'como a conversa ficou');
  assert.deepEqual([...c.A_PARTIR_DE], JSON.parse(/export const A_PARTIR_DE = (\[[^\]]+\])/.exec(contas)[1]), 'a partir de quantos');
  assert.deepEqual({ ...c.LIMITES_DO_CAIXA }, { texto: numero(servico, 'TEXTO_NO_MAXIMO'), avisoNoMinimo: numero(ligar, 'TEXTO_NO_MINIMO'), avisoNoMaximo: Number(/@MaxLength\((6000),/.exec(oDto)?.[1]) }, 'os limites');
  const telas = [
    'secao-do-caixa.tsx', 'quadros-do-caixa.tsx', 'lista-dos-casos.tsx', 'gaveta-do-caso.tsx', 'anotar-no-caso.tsx', 'antes-de-ligar.tsx', 'ajustes-do-caixa.tsx', 'use-parte-do-caixa.ts',
    'ajustes-em-gaveta.tsx', 'o-recorte.tsx', 'para-ver-o-recorte.tsx', 'as-cameras.tsx', 'gaveta-da-camera.tsx', 'dialogos-da-camera.tsx',
  ].map((x) => join(front, 'components', 'camera-e-foto', x));
  const daTela = Object.fromEntries(telas.map((t) => [t.split(/[\\/]/).pop(), semComentario(ler(t))]));
  // Os números que a tela escreve são os da conta.
  const [acompanha, guarda, minimo] = [numero(contas, 'DIAS_ACOMPANHANDO'), numero(contas, 'DIAS_DO_CASO'), numero(contas, 'TURNOS_NO_MINIMO')];
  assert.match(c.COMO_FICOU[1].ajuda, new RegExp(`em ${acompanha} dias`));
  assert.match(c.guardado({ fica: null }), new RegExp(`no máximo por ${guarda} dias`));
  assert.match(daTela['ajustes-do-caixa.tsx'], new RegExp(`No máximo ${guarda} dias`));
  for (const x of ['secao-do-caixa.tsx', 'antes-de-ligar.tsx']) assert.match(daTela[x], new RegExp(`menos de ${minimo} turnos no mesmo dia da semana`), x);

  // O recorte e as câmeras: as situações, o que falta e os prazos são os da porta.
  const [doRecorte, dasCameras] = [join(porta, 'recorte-do-caixa.ts'), join(porta, 'cameras-do-farol.ts')];
  assert.deepEqual(uniaoDe(libDoRecorte, 'FaltaDoRecorte'), uniaoDe(doRecorte, 'FaltaDoRecorte'), 'o que falta antes de pedir');
  assert.deepEqual(Object.keys(q.COMO_RESOLVER), uniaoDe(doRecorte, 'FaltaDoRecorte'), 'e onde se resolve cada coisa');
  assert.deepEqual(uniaoDe(libDoRecorte, 'SituacaoDoRecorte'), uniaoDe(join(porta, 'recortes.service.ts'), 'SituacaoDoRecorte'), 'as situações do recorte');
  assert.deepEqual(uniaoDe(libDoRecorte, 'SituacaoDaCamera'), uniaoDe(dasCameras, 'SituacaoDaCamera'), 'as situações da câmera, na ordem da lista');
  assert.deepEqual([...q.SITUACOES_DA_CAMERA], uniaoDe(dasCameras, 'SituacaoDaCamera'), 'a tela filtra por todas');
  assert.deepEqual([...c.GUARDAS_DO_RECORTE], JSON.parse(/export const GUARDAS_DO_RECORTE = (\[[^\]]+\])/.exec(ler(doRecorte))[1]), 'por quantos dias guardar');
  for (const motivo of ['sem_imagem_na_hora', 'hora_apagada']) assert.match(ler(doRecorte), new RegExp(`^  ${motivo}: \\{`, 'm'), `o servidor manda ${motivo}`);

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê ──
  const [doCaixa, daCamera] = [comparador(lib), comparador(libDoRecorte)];
  const { conferir, sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^(recorte · )?aba( |$)/, 'AbaDoCaixa'], [/^(caso|feito|recorte · caso)( |$)/, 'UmCaso'], [/^ajustes · /, 'AjustesDoCaixa'], [/^recorte · /, 'RecorteNaTela'], [/^cameras · /, 'CamerasDoFarol'],
    ],
    (valor, tipo, nome) => (['RecorteNaTela', 'CamerasDoFarol'].includes(tipo) ? daCamera : doCaixa)(valor, tipo, nome),
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  for (const [nome, code, dentro, tipo] of [
    ['caso fechado', 'CASO_FECHADO', 'caso', 'UmCaso'], ['mudou no meio', 'MUDOU_NO_MEIO', 'caso', 'UmCaso'], ['falta para ligar', 'FALTA_PARA_LIGAR', 'ajustes', 'LigarOCaixa'], ['os ajustes mudaram', 'MUDOU', 'ajustes', 'LigarOCaixa'],
  ]) {
    const { status, corpo } = R[`recusa · ${nome}`];
    assert.deepEqual([status, corpo.code], [409, code], `recusa: ${nome}`);
    conferir(`recusa · ${nome}`, corpo.details[dentro], tipo);
  }
  const semNada = R['recusa · falta para o recorte'];
  assert.deepEqual([semNada.status, semNada.corpo.code], [409, 'FALTA_PARA_O_RECORTE'], 'sem a placa, a ciência ou o relatório, a porta recusa antes de pedir');
  for (const o of semNada.corpo.details.falta) assert.ok(o.diz && q.COMO_RESOLVER[o.o], `a tela sabe dizer onde se resolve: ${o.o}`);
  const naoNasce = R['recusa · falta para o que nasce sozinho'];
  assert.deepEqual([naoNasce.status, naoNasce.corpo.code, naoNasce.corpo.details.falta.map((o) => o.o)], [409, 'FALTA_PARA_O_SOZINHO', ['aviso_sozinha']], 'com o aviso de antes, o recorte não nasce com o caso');
  conferir('recusa · falta para o que nasce sozinho', naoNasce.corpo.details.ajustes, 'LigarOCaixa');

  // ── O que não pode existir: quem estava no turno ──
  const DE_QUEM = /colaborador|operador|atendente|"quem"|quemId|porId|autor|abertoPor|fechadoPor|"pin/i;
  assert.doesNotMatch(JSON.stringify(R), DE_QUEM, 'nenhuma resposta diz quem estava no turno');
  for (const x of [lib, libDoRecorte]) assert.doesNotMatch(semComentario(ler(x)), DE_QUEM, 'nem a tela tem onde pôr');
  // Do recorte, o gerente não sabe que existe: nem o campo vai na resposta dele, e a tela só fala dele com o campo na mão.
  const daGerencia = Object.entries(R).filter(([n]) => /^cameras · .*gerente/.test(n));
  assert.ok(daGerencia.length >= 2, 'as respostas do gerente');
  for (const [nome, x] of daGerencia) assert.doesNotMatch(JSON.stringify(x), /"caixas"|recorte/i, `${nome}: nada do que é do caixa`);
  for (const [nome, x] of daGerencia) assert.doesNotMatch(JSON.stringify([x.cameras.map(q.topoDaCamera), x.cameras.map(q.oQueConfere), q.oQuePedemAsCameras(x.cameras).map((p) => p.texto), q.recadoDoFarol(x, false)]), /recorte|desconto|do caixa/i, `${nome}: nem nas frases`);
  assert.match(daTela['gaveta-da-camera.tsx'], /\{c\.caixas && <Par rotulo="Para o Regem">/, 'na gaveta também');

  // ── As palavras, com os números do desenho ──
  const claro = (x) => JSON.parse(semNbsp(JSON.stringify(x)));
  const casos = R['aba · presidente'].casos;
  assert.deepEqual(claro(c.oQuePede(casos[0])), { titulo: '1 cancelamento, Loja Centro', texto: 'Sábado, 10/07, às 23:46, no caixa 2. R$ 83,40.' });
  assert.deepEqual(claro(c.oQuePede(R['caso · sangria'])), { titulo: '1 sangria sem o tipo, Loja Centro', texto: 'Quinta, 08/07, às 21:52, no caixa 1. R$ 300,00.' });
  assert.deepEqual(claro(casos.map(c.naLista)), [
    { titulo: '6 cancelamentos', onde: 'Loja Centro, caixa 2', quando: 'Sábado, 10/07', horas: 'Às 23:46', falta: '1 de 6', valor: 'R$ 83,40' },
    { titulo: '4 cancelamentos', onde: 'Loja Centro, caixa 2', quando: 'Sexta, 02/07', horas: 'Das 22:31 às 22:47', falta: '2 de 4', valor: 'R$ 94,50' },
    { titulo: '1 sangria sem o tipo', onde: 'Loja Centro, caixa 1', quando: 'Quinta, 08/07', horas: 'Às 21:52', falta: 'Nada', valor: null },
    { titulo: '5 cancelamentos', onde: 'Loja Norte, caixa 1', quando: 'Terça, 06/07', horas: 'Das 20:14 às 20:40', falta: 'Nada', valor: null },
  ]);
  const topo = (nome) => c.topoDoCaso(R[nome]);
  assert.deepEqual(topo('caso · falta olhar'), { tom: 'aviso', titulo: '1 para olhar', texto: 'O comum de sábado é 1. Este turno teve 6. Aconteceu de novo num caixa que você acompanha.' });
  assert.deepEqual(topo('caso · quatro para olhar'), { tom: 'aviso', titulo: '4 para olhar', texto: 'O comum de sábado é 1. Este turno teve 4.' });
  assert.deepEqual(topo('caso · sangria'), { tom: 'aviso', titulo: '1 para olhar', texto: 'O comum é dizer o tipo. Este turno teve 1 sem ele.' });
  assert.deepEqual(topo('caso · acompanhando'), { tom: 'info', titulo: 'Acompanhando', texto: 'Desde 05/07, até 04/08: "Conversei com o gerente. Vou acompanhar até o fim de julho."' });
  assert.deepEqual(topo('caso · o caixa explica'), { tom: 'ok', titulo: 'Explicado', texto: 'O próprio caixa explica os 5.' });
  assert.deepEqual(topo('feito · ficou explicado'), { tom: 'ok', titulo: 'Explicado', texto: 'Você falou com a equipe em 12/07.' });
  assert.deepEqual(topo('feito · explicado'), { tom: 'ok', titulo: 'Explicado', texto: 'Nada falta olhar.' });
  const cheio = R['caso · falta olhar'];
  assert.deepEqual(claro([...cheio.faltam, ...cheio.doCaixa.slice(0, 2), R['caso · sangria'].faltam[0]].map(c.comoFoi)), [
    'Pedido 231, R$ 83,40', 'Pedido 212, R$ 48,90', 'Prato do pedido 215, do pedido 215, R$ 32,00', 'Sangria, R$ 300,00',
  ]);
  assert.equal(c.comoFoi({ id: 'x', oque: 'item', hora: '20:00', numero: null, nome: null, centavos: null, porque: '' }), 'Um item, sem o valor gravado', 'o registro antigo');
  // O registro antigo não dizia o valor: a tela diz isso, nunca "R$ 0,00".
  assert.deepEqual([{ centavos: 0, semValor: 1, falta: 1 }, { centavos: 6680, semValor: 1, falta: 3 }, { centavos: 6680, semValor: 0, falta: 3 }].map(c.oValor).map(semNbsp), ['Sem o valor gravado', 'R$ 66,80, e 1 sem o valor', 'R$ 66,80']);
  assert.deepEqual(['caixa 2', 'Caixa 2', 'Frente de loja', 'caixa do balcão'].map(c.noCaixa), ['no caixa 2', 'no caixa 2', 'no caixa Frente de loja', 'no caixa do balcão']);
  // O caso que a conversa fechou não deve mais nada, mesmo com linhas sem explicação uma a uma.
  assert.deepEqual([R['feito · ficou explicado'].falta, c.faltaOlhar(R['feito · ficou explicado']), c.tituloDoQueFalta(R['feito · ficou explicado'])], [3, 0, 'Explicado na conversa']);
  assert.deepEqual(
    ['falta olhar', 'acompanhando', 'o caixa explica'].map((n) => c.oQueDaParaAnotar(R[`caso · ${n}`])).concat(c.oQueDaParaAnotar(R['feito · ficou explicado'])),
    [{ explicar: true, conversar: true }, { explicar: true, conversar: false }, { explicar: false, conversar: false }, { explicar: false, conversar: false }],
    'o caso fechado só se lê',
  );
  assert.deepEqual([c.depoisDeExplicar(R['feito · explicado']), c.depoisDeExplicar(R['feito · uma das quatro'])], ['Anotado. Nada mais falta olhar neste turno.', 'Anotado. Faltam olhar 3 neste turno.']);
  const { trinta } = R['aba · presidente'];
  assert.equal(c.nosTrinta(trinta), '4 turnos fugiram do comum, com 16 registros:');
  assert.deepEqual(c.partesDosTrinta(trinta).map((p) => p.quantos), [11, 2, 2, 1]);
  for (const [nome, { trinta: t }] of Object.entries(R).filter(([n]) => n.startsWith('aba · '))) assert.equal(c.partesDosTrinta(t).reduce((s, p) => s + p.quantos, 0), t.registros, `${nome}: as partes somam o total`);

  // ── O recorte: onde está o trecho, o relógio que já entrou na conta e quanto tempo ele fica ──
  const r = (nome) => R[`recorte · ${nome}`];
  assert.equal(q.ondeEstaOTrecho(r('pronto')), 'O trecho inteiro está no gravador: câmera 2 (Balcão), sábado, 10/07, das 23:52 às 23:54. Fica lá até 09/08.');
  assert.equal(q.ondeEstaOTrecho({ motivo: null, gravador: { ...r('pronto').gravador, ficaAte: null } }), 'O trecho inteiro está no gravador: câmera 2 (Balcão), sábado, 10/07, das 23:52 às 23:54.', 'sem saber por quantos dias, a frase não aparece');
  assert.equal(q.ondeEstaOTrecho({ motivo: null, gravador: { ...r('pronto').gravador, camera: null } }), 'O trecho inteiro pode estar no gravador da loja: sábado, 10/07, das 23:52 às 23:54. Fica lá até 09/08.');
  assert.equal(q.ondeEstaOTrecho({ motivo: null, gravador: { ...r('pronto').gravador, jaSaiu: true } }), 'O gravador da loja guarda até 09/08. O trecho inteiro não deve estar mais lá.');
  assert.equal(q.ondeEstaOTrecho(r('não gravou nessa hora')), null, 'a câmera parada não manda procurar o que não existe');
  // O que o Farol mediu no gravador: a hora em que some, o que ele guarda de verdade, e o que não tem gravação nenhuma.
  assert.deepEqual(['poucas horas no gravador', 'já saiu do gravador', 'nenhuma gravação'].map((n) => q.ondeEstaOTrecho(r(n))), [
    'O trecho inteiro está no gravador: câmera 2 (Balcão), sábado, 10/07, das 23:52 às 23:54. Fica lá até 12/07, às 15:46: o gravador guarda perto de 40 horas.',
    'O gravador da loja guarda perto de 15 horas. O trecho inteiro não deve estar mais lá.',
    'O gravador da loja respondeu que não tem gravação nenhuma desta câmera. Confira nele se ela está gravando.',
  ]);
  const noGravador = (n) => q.oQueOGravadorGuarda(R[`cameras · ${n}`].cameras[0], R[`cameras · ${n}`].guardaDias);
  assert.deepEqual(['o que pede você', 'poucas horas no gravador', 'nenhuma gravação'].map(noGravador), [
    '30 dias, na loja', 'Perto de 40 horas. Medido hoje, às 06:12. Aqui a loja marcou 30 dias: acerte em "Mudar".',
    'Nenhuma gravação desta câmera. Medido hoje, às 06:12. Confira no gravador se ela está gravando.',
  ], 'sem medida, a tela fica como era');
  assert.equal(q.oQueOGravadorGuarda({ gravacao: { guarda: 'perto de 28 dias', em: 'ontem, às 22:10', menos: false } }, null), 'Perto de 28 dias. Medido ontem, às 22:10.', 'medido vale também para a loja que não disse por quantos dias');
  assert.equal(q.oQueOGravadorGuarda({ gravacao: null }, null), 'A loja ainda não disse por quantos dias');
  assert.deepEqual([r('pronto'), r('relógio certo'), r('relógio que ninguém mediu')].map((x) => q.oRelogioDiz(x.relogio)), [
    'O relógio do gravador está 7 minutos adiantado. Já descontei.', 'O relógio do gravador está certo.',
    'Não sei se o relógio do gravador está certo: ninguém mediu ainda. Procure também um pouco antes e um pouco depois.',
  ]);
  const imagens = (nome) => r(nome).imagens;
  assert.deepEqual([imagens('caso'), imagens('caso com ele'), imagens('caso explicado')].map(q.quantoFica), ['Nenhum guardado', 'Fica até o caso fechar, no máximo até 08/10', 'Apaga em 09/08']);
  assert.deepEqual([q.quemAbriu(imagens('caso').abriu), q.quemAbriu(imagens('caso com ele').abriu), q.quemAbriu({ voce: false, nome: null, em: '12/07', hora: '10:00' })], ['Ninguém ainda', 'Você, em 12/07, às 10:00', 'Outra pessoa, em 12/07, às 10:00']);
  assert.deepEqual([q.noGravadorAte({ ficaAte: null, jaSaiu: false, semGravacao: false }), ...['caso', 'caso com poucas horas no gravador', 'caso sem gravação nenhuma'].map((n) => q.noGravadorAte(imagens(n).noGravador))], [null, 'Até 09/08', 'Até 12/07, às 15:27', 'Nenhuma gravação desta câmera']);
  const linha = (situacao, semImagem = false) => ({ situacao, semImagem });
  assert.deepEqual(
    [q.doRecorte(linha('nenhum'), true), q.doRecorte(linha('nenhum', true), true), q.doRecorte(linha('pedido', true), true), q.doRecorte(linha('sem_recorte'), true), q.doRecorte(linha('sem_recorte'), false), q.doRecorte(linha('pronto'), false)],
    ['ver', 'parada', 'ver', 'ver', null, 'ver'], 'sem poder pedir, só se abre o que já veio',
  );
  assert.deepEqual(['caso', 'caso com ele', 'caso explicado', 'caso sem a placa', 'caso sem o Farol'].map((n) => c.podePedirRecorte(r(n))), [true, true, false, false, false]);
  assert.match(daTela['ajustes-do-caixa.tsx'], /O caso aberto fica até fechar, no máximo 90 dias\./);
  assert.equal(numero(ler(doRecorte), 'DIAS_NO_MAXIMO'), 90, 'e é esse o máximo da conta');
  assert.match(daTela['ajustes-do-caixa.tsx'], /Mil recortes custam perto de R\$\\u00a02,58\.', tipo: 'livre', desenhar: nuncaMuda\('Ainda não'\)/, 'a IA não olha o recorte nesta fase');
  // O que falta para pedir, loja por loja.
  const paraVer = (nome) => q.paraVerORecorte(r(nome).ligar.recorte, !!r(nome).ligar.ciencia.titulo).map((p) => [p.o, p.pronta, p.texto]);
  assert.deepEqual(paraVer('aba'), [['aviso', true, 'A equipe sabe que a imagem pode ser pedida, mas não que ela pode ser guardada sozinha.'], ['placa', true, 'A loja marcou que ela está lá.'], ['farol', true, 'Está ligado.']]);

  // ── O recorte que nasce com o caso (OL4): os números são os do servidor, e a tela diz quando não liga, onde não vale e quando parou ──
  const nasce = (nome) => c.doQueNasceSozinho(R[`ajustes · ${nome}`].sozinho);
  const oTeto = 'Só do que o caixa não explica. Até 3 por turno, os de maior valor, e 10 por dia em cada loja. Os outros, você pede.';
  const oImpacto = 'O relatório de impacto da empresa precisa contar disto.';
  const semOSozinha = naoNasce.corpo.details.falta[0].diz;
  assert.deepEqual(nasce('o aviso de antes'), { ajuda: `${oTeto} ${oImpacto}`, travado: `Ainda não dá para ligar. ${semOSozinha}` });
  assert.deepEqual(nasce('pronto para nascer'), { ajuda: `${oTeto} ${oImpacto} Ainda não vale em Loja Norte.`, travado: null });
  assert.deepEqual(nasce('nasce com o caso'), { ajuda: `${oTeto} Ainda não vale em Loja Norte.`, travado: null });
  assert.deepEqual(nasce('nasce com o caso, parado'), { ajuda: `${oTeto} Parado agora. Falta a placa de aviso na área do caixa.`, travado: null }, 'ligado e parado: dá para desligar');
  assert.match(nasce('desligado').travado, /A conferência do caixa está desligada\./);
  const doAviso = (x) => q.paraVerORecorte(x.recorte, !!x.ciencia.titulo)[0];
  assert.deepEqual([doAviso(R['ajustes · o aviso de antes']).como, doAviso(R['ajustes · pronto para nascer']).como], ['Para pedir o recorte quando o caso nasce, publique o aviso novo. Todos leem de novo e, até lá, o recorte não sai.', null]);
  assert.deepEqual(['caso com ele', 'caso que nasceu com ele'].map((n) => q.oQueNasceuSozinho(imagens(n))), [null, '2 recortes, quando o caso nasceu']);

  // ── As câmeras ──
  const cams = (nome) => R[`cameras · ${nome}`];
  const pedem = (nome) => q.oQuePedemAsCameras(cams(nome).cameras).map((p) => [p.o, p.titulo, p.texto]);
  assert.deepEqual(pedem('o que pede você'), [
    ['parada', 'Estoque', 'Sem imagem desde segunda, 12/07, por volta das 01:00. É a 3ª vez em 7 dias.'],
    ['relogio', 'Balcão', 'O relógio está 4 minutos adiantado. Desconto na conta até alguém acertar.'],
    ['placa', 'Balcão e Caixa do delivery', 'Falta a placa de aviso nestas áreas.'],
  ]);
  assert.equal(pedem('do gerente')[1][2], 'O relógio está 4 minutos adiantado. A hora da gravação sai trocada até alguém acertar.');
  assert.match(pedem('conserto pedido')[0][2], / A manutenção já foi pedida\.$/);
  assert.deepEqual([pedem('tudo certo'), q.recadoDoFarol(cams('tudo certo'), true)], [[], null]);
  assert.equal(numero(ler(dasCameras), 'DIAS_DAS_QUEDAS'), 7, 'os dias que a frase diz');
  assert.deepEqual(q.COMO_ACERTAR(cams('o que pede você').cameras[1])[2], 'Se não tiver, tire 4 minutos à mão.');
  const recados = ['programa desligado', 'a leitura de antes', 'o Farol não respondeu', 'o Farol de antes', 'nenhuma', 'sem ligação'].map((n) => q.recadoDoFarol(cams(n), true));
  assert.deepEqual(recados.map((x) => x?.titulo ?? null), [
    'O programa do Farol está desligado na loja', 'O Farol não respondeu agora', 'O Farol não respondeu agora', 'O Farol desta loja ainda não conta como estão as câmeras',
    'O programa do Farol está desligado na loja', 'O Farol não está ligado nesta loja',
  ]);
  assert.match(recados[1].texto, /^O que está aqui é de /);
  assert.equal(recados[2].texto, 'Ainda não sei como as câmeras estão.');
  assert.match(recados[5].texto, /abra Conexões e toque em "Conectar ao Regem"\.$/);
  assert.match(q.recadoDoFarol(cams('sem ligação, do gerente'), false).texto, /Quem liga é o presidente\.$/);
  for (const nome of ['o que pede você', 'conserto pedido'])
    for (const { manutencao: m } of cams(nome).cameras.filter((x) => x.manutencao)) assert.deepEqual([m.prioridade, m.titulo.length <= 120, m.equipamentoRef.length > 0], ['alta', true, true], 'o pedido cabe na manutenção');

  // ── Antes de ligar ──
  const L = (nome) => R[`ajustes · ${nome}`];
  assert.deepEqual(['nada pronto', 'sete de nove', 'falta uma parte', 'tudo pronto'].map((n) => c.quandoAbre(L(n).faltam)), [
    'O botão abre quando as 2 partes estiverem prontas. Faltam 2.', 'O botão abre quando as 2 partes estiverem prontas. Faltam 2.', 'O botão abre quando as 2 partes estiverem prontas. Falta 1.', 'As 2 partes estão prontas.',
  ]);
  assert.deepEqual([c.comoEstaACiencia(L('sete de nove').ciencia), c.porLoja(L('sete de nove').ciencia), c.porLoja(L('tudo pronto').ciencia)], ['7 de 9 pessoas leram o aviso.', 'Loja Centro: 5 de 6. Loja Norte: 2 de 3.', null]);
  assert.equal(c.comoEstaOImpacto(L('falta uma parte').impacto), 'Guardado em 12/07/2027: Relatório de impacto.pdf.');
  assert.deepEqual([c.quemEntrouDepois(L('ligado')), c.quemEntrouDepois(L('sete de nove'))], [null, null], 'pronta, ou ainda desligada: nada a dizer');
  assert.equal(c.quemEntrouDepois({ ...L('sete de nove'), ligado: true }), '2 pessoas ainda não leram o aviso à equipe.', 'conta, sem dizer quem');
  assert.equal(c.quemEntrouDepois({ ...L('nada pronto'), ligado: true }), 'O aviso à equipe saiu do ar. Publique outro.');
  const valores = c.ajustesDoCaixaNaTela(L('ligado'));
  assert.deepEqual(
    [valores, c.corpoDosAjustesDoCaixa({ ...valores, aPartirDe: '6' }, ['aPartirDe']), c.corpoDosAjustesDoCaixa({ ...valores, guardaRecorteDias: '60' }, ['guardaRecorteDias']), c.corpoDosAjustesDoCaixa(valores, [])],
    [{ ligado: true, aPartirDe: '4', pedeSozinho: false, guardaRecorteDias: '30' }, { aPartirDe: 6 }, { guardaRecorteDias: 60 }, {}], 'só o que mudou, e o número como número',
  );
  assert.deepEqual([true, false].map((pedeSozinho) => c.corpoDosAjustesDoCaixa({ ...valores, pedeSozinho }, ['pedeSozinho'])), [{ pedeSozinho: true }, { pedeSozinho: false }], 'liga e desliga');

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê ──
  const P = '/camera-e-foto/caixa';
  const rotas = rotasDe(join(porta, 'caixa.controller.ts'));
  const daAnotacao = { id: 'u-1', versao: 1 };
  const chamadas = [
    [() => apiCaixa.aba(), `GET ${P}`, null, []],
    [() => apiCaixa.um('c1'), `GET ${P}/casos/:id`, null, []],
    [() => apiCaixa.explicar('c1', { ...daAnotacao, linhas: ['l1'], motivo: 'errado', texto: 'x' }), `POST ${P}/casos/:id/explicar`, 'ExplicarDto', ['texto']],
    [() => apiCaixa.conversar('c1', { ...daAnotacao, resultado: 'acompanha' }), `POST ${P}/casos/:id/conversa`, 'ConversaDto', []],
    [() => apiCaixa.ajustes(), `GET ${P}/ajustes`, null, []],
    [() => apiCaixa.mudarAjustes({ versao: 0, ...c.corpoDosAjustesDoCaixa(valores, Object.keys(valores)) }), `POST ${P}/ajustes`, 'AjustesDoCaixaDto', ['ligado', 'aPartirDe', 'pedeSozinho', 'guardaRecorteDias']],
    [() => apiCaixa.pedirRecorte('c1', 'l1'), `POST ${P}/casos/:id/recortes/:linha`, null, []],
    [() => apiCaixa.verRecorte('c1', 'l1'), `GET ${P}/casos/:id/recortes/:linha`, null, []],
    [() => apiCaixa.imagemDoRecorte('c1', 'l1'), `GET ${P}/casos/:id/recortes/:linha/imagem`, null, []],
    [() => apiCaixa.usarDocumento({ versao: 0, documentoId: 'd1' }), `POST ${P}/ciencia`, 'CienciaDoCaixaDto', ['documentoId']],
    [() => apiCaixa.publicarAviso({ versao: 0, id: 'u-1', texto: 'x' }), `POST ${P}/ciencia`, 'CienciaDoCaixaDto', ['id', 'texto']],
    [() => apiCaixa.guardarImpacto(new File(['x'], 'relatorio.pdf', { type: 'application/pdf' })), `POST ${P}/impacto`, { arquivo: true }, []],
  ];
  // As duas anotações herdam a tentativa, a versão e o texto da mesma classe.
  const { DoCasoDto, ...outros } = dtosDe(join(porta, 'dto', 'caixa.dto.ts'));
  const dtos = Object.fromEntries(Object.entries(outros).map(([nome, campos]) => [nome, ['ExplicarDto', 'ConversaDto'].includes(nome) ? { ...DoCasoDto, ...campos } : campos]));
  await conferirAsChamadas({ casos: chamadas, rotas, dtos, cliente: apiCaixa, nomeDoCliente: 'apiCaixa', param: /:(id|linha)/g });
  const rotasDasCameras = rotasDe(join(porta, 'cameras-do-farol.controller.ts'));
  await conferirAsChamadas({ casos: [[() => apiCamerasDoFarol.ver('l1'), 'GET /camera-e-foto/cameras', 'VerAsCamerasDto', ['lojaId']]], rotas: rotasDasCameras, dtos, cliente: apiCamerasDoFarol, nomeDoCliente: 'apiCamerasDoFarol' });

  // ── Só o presidente: a porta, a chave e a pergunta ──
  const controle = semComentario(ler(join(porta, 'caixa.controller.ts')));
  assert.match(controle, /@Roles\('presidente'\)/, 'a porta é do presidente');
  assert.doesNotMatch(controle, /@Roles\([^)]*gerente/, 'e só dele');
  assert.equal(c.CHAVE_DO_CAIXA, 'caixa_conferido');
  assert.match(ler(join(modulos, 'modulo', 'modulo.service.ts')), /caixa_conferido/, 'a chave é a que o servidor manda');
  const parte = daTela['use-parte-do-caixa.ts'];
  assert.ok(parte.indexOf("getCategoria() !== 'presidente') return;") >= 0 && parte.indexOf("getCategoria() !== 'presidente') return;") < parte.indexOf('api.modulosMeus()'), 'para os outros não sai nem a pergunta');
  const pagina = semComentario(ler(join(front, 'app', 'vendas', 'remocoes', 'page.tsx')));
  assert.match(pagina, /const partes = doCaixa\.existe && \(/, 'sem a parte, a tela não tem nem a faixa');
  assert.match(pagina, /if \(doCaixa\.aberta\)\s+return \(/, 'e a parte só abre quando existe');

  // ── A Auditoria: cada ação gravada tem nome, e as do caixa só o presidente recebe ──
  const servicos = arquivosDe(porta).map((x) => semComentario(ler(x))).join('\n');
  const [, soEle] = /SO_O_PRESIDENTE_LE = '(\w+)'/.exec(ler(join(modulos, 'auditoria', 'auditoria.service.ts'))) ?? [];
  assert.match(servicos, /anotarFoto = naTrilha\('checklist', 'foto_'\)/);
  assert.match(servicos, /anotarCaixa = naTrilha\('gestao', `\$\{SO_O_PRESIDENTE_LE\}caixa_conferido_`\)/, 'o começo que só o presidente lê');
  const gravadas = (funcao) => [...servicos.matchAll(new RegExp(`${funcao}\\(this\\.auditoria, tx, u, ([^{]+?), \\{`, 'g'))].flatMap(([, x]) => [...x.matchAll(/'([a-z_]+)'/g)].map(([, a]) => a));
  const doCaso = [...semComentario(servico).matchAll(/acao: '([a-z_]+)'/g)].map(([, a]) => a);
  assert.deepEqual(ordenada(Object.keys(ACOES_DA_CAMERA_E_FOTO)), ordenada(new Set([...gravadas('anotarFoto').map((a) => `foto_${a}`), ...[...gravadas('anotarCaixa'), ...doCaso].map((a) => `${soEle}caixa_conferido_${a}`)])), 'as ações e os nomes');
  assert.match(ler(join(front, 'app', 'auditoria', 'page.tsx')), /\.\.\.ACOES_DA_CAMERA_E_FOTO/);
  for (const texto of Object.values(ACOES_DA_CAMERA_E_FOTO)) assert.doesNotMatch(texto, /R\$|turno/, 'sem valor e sem turno');

  // ── Os textos, as recusas e os caminhos ──
  const doModulo = [...arquivosDe(porta), join(porta, 'dto', 'caixa.dto.ts')];
  const arquivos = [lib, libDoRecorte, join(front, 'lib', 'api-caixa-conferido.ts'), ...telas];
  const recusas = conferirAsRecusas([...arquivos, join(front, 'components', 'camera-e-foto', 'pecas.tsx')], doModulo.map(ler).join('\n'));
  assert.ok(recusas >= 3, 'achei os códigos que a tela trata');
  conferirOsTextos(arquivos, (texto, nome) => {
    assert.doesNotMatch(texto, /localStorage|sessionStorage/, `${nome}: nada do caixa fica guardado no aparelho`);
    assert.doesNotMatch(texto, /desvi|roubo|furto|fraude|suspeit|culpad|flagra/i, `${nome}: o caso não acusa ninguém`);
  });
  conferirOsCaminhos([...arquivos, ...doModulo]);
  assert.ok(temNoMenu('Turnos', 'Cancelamentos de itens'), 'as telas de Relatórios que os textos dizem');
  assert.match(daTela['gaveta-do-caso.tsx'], /href="\/caixa\/fechamentos"/, '"Ver o turno" abre Turnos');
  assert.match(ler(join(front, 'components', 'app-shell', 'shell.tsx')), /label: 'Checklist & registros'/, 'onde a equipe lê o aviso');
  assert.match(ler(join(front, 'components', 'docs', 'documento-card.tsx')), /Dar ciência/, 'e o botão que ela toca');

  console.log(`check:caixa-conferido ok (${chamadas.length} chamadas contra ${rotas.length} rotas, ${quantas()} respostas do servidor, ${recusas} recusas)`);
} finally {
  fim();
}
