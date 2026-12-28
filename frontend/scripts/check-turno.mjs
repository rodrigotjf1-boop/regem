// Confere o texto do turno aberto há mais de 24 horas (`src/lib/turno.ts`; pedido do dono, 12/11/2026) e a regra do
// servidor que decide (`backend/src/common/turno.ts`): a idade em horas e em dias, a abertura com a data no turno antigo.
// Uso: npm run check:turno
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'check-turno-'));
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
  const T = await carregar(join(aqui, '..', 'src', 'lib', 'turno.ts'), 'turno.mjs');
  const S = await carregar(join(aqui, '..', '..', 'backend', 'src', 'common', 'turno.ts'), 'turno-servidor.mjs');

  caso('a idade: horas até 47, depois dias', () => {
    assert.equal(T.idadeDoTurnoEmTexto(1), 'há 1 hora');
    assert.equal(T.idadeDoTurnoEmTexto(30), 'há 30 horas');
    assert.equal(T.idadeDoTurnoEmTexto(47), 'há 47 horas');
    assert.equal(T.idadeDoTurnoEmTexto(48), 'há 2 dias');
    assert.equal(T.idadeDoTurnoEmTexto(24 * 70), 'há 70 dias');
    assert.equal(T.idadeDoTurnoEmTexto(undefined), 'há 0 horas');
  });

  caso('a abertura: só a hora no turno de hoje; com a data no antigo', () => {
    const agora = new Date(2026, 10, 12, 15, 0);
    assert.match(T.aberturaDoTurno(new Date(2026, 10, 12, 9, 4).toISOString(), agora), /^09:04$/);
    assert.match(T.aberturaDoTurno(new Date(2026, 8, 3, 9, 4).toISOString(), agora), /^03\/09 09:04$/);
    assert.equal(T.aberturaDoTurno(null, agora), '');
    assert.equal(T.aberturaDoTurno('torto', agora), '');
  });

  caso('o servidor decide o limite: 24 horas', () => {
    const agora = Date.parse('2026-11-12T12:00:00.000Z');
    assert.equal(S.TURNO_LIMITE_HORAS, 24);
    assert.deepEqual(S.idadeDoTurno(new Date(agora - 23 * 3_600_000), agora), { horasAberto: 23, passouDoLimite: false });
    assert.deepEqual(S.idadeDoTurno(new Date(agora - 24 * 3_600_000), agora), { horasAberto: 24, passouDoLimite: true });
  });

  // FIN-R1-15: a situação e os totais do turno fechado somam TODAS as formas (a coluna antiga guarda só o dinheiro).
  const D = await carregar(join(aqui, '..', 'src', 'lib', 'diferenca-do-turno.ts'), 'diferenca-do-turno.mjs');
  caso('turno com a gaveta certa e R$ 5 faltando no cartão: faltou, não "bateu"', () => {
    const r = { diferenca: '0', valorEsperado: '150', valorInformado: '150', esperadoPorForma: { dinheiro: 150, cartao: 80 }, diferencaPorForma: { dinheiro: 0, cartao: -5 } };
    assert.equal(D.situacaoDoTurno(r), 'faltou');
    assert.equal(D.diferencaDoTurno(r), -500);
    assert.equal(D.esperadoDoTurno(r), 23000);
    assert.equal(D.contadoDoTurno(r), 22500);
  });
  // FT-7 (dono, 27/12/2026): "o importante é essa soma bater a soma das vendas". A forma que cobre a outra não é diferença do caixa.
  caso('a forma que cobre a outra (dinheiro +5, Pix −5): o total bate, e o turno "bateu"', () => {
    const r = { diferenca: '5', esperadoPorForma: { dinheiro: 100, pix: 50 }, diferencaPorForma: { dinheiro: 5, pix: -5 } };
    assert.equal(D.diferencaDoTurno(r), 0);
    assert.equal(D.temDiferencaNaForma(r), true);
    assert.equal(D.situacaoDoTurno(r), 'bateu');
    // Com uma forma em branco, a soma zero é só das contadas: continua "não conferido".
    assert.equal(D.situacaoDoTurno({ ...r, diferencaPorForma: { dinheiro: 5, pix: -5, cartao: null } }), 'nao-conferido');
  });
  caso('tudo certo em todas as formas: bateu; centavos somados sem resto de ponto flutuante', () => {
    assert.equal(D.situacaoDoTurno({ diferencaPorForma: { dinheiro: 0.1, pix: 0.2, cartao: -0.3 } }), 'bateu');
    assert.equal(D.diferencaDoTurno({ diferencaPorForma: { dinheiro: 0.1, pix: 0.2, cartao: -0.3 } }), 0);
    assert.equal(D.situacaoDoTurno({ diferencaPorForma: { dinheiro: 0, pix: 0 } }), 'bateu');
  });
  caso('o turno antigo, sem o detalhe por forma, usa as colunas antigas (o dinheiro)', () => {
    const r = { diferenca: '-12.50', valorEsperado: '300', valorInformado: '287.50', esperadoPorForma: null, diferencaPorForma: null };
    assert.equal(D.situacaoDoTurno(r), 'faltou');
    assert.equal(D.diferencaDoTurno(r), -1250);
    assert.equal(D.esperadoDoTurno(r), 30000);
    assert.equal(D.contadoDoTurno(r), 28750);
    assert.equal(D.situacaoDoTurno({ diferenca: '0', diferencaPorForma: {} }), 'bateu');
  });
  // Frente do caixa (22/12/2026): a forma em BRANCO no fechamento fica não conferida (o contado e a diferença `null`).
  caso('a forma não conferida não infla o contado nem vira diferença; o turno sem contagem nunca "bateu"', () => {
    // O caso da loja-piloto: dinheiro e cartão contados, o Pix em branco.
    const r = {
      esperadoPorForma: { dinheiro: 1405.5, cartao: 72.5, pix: 574 },
      diferencaPorForma: { dinheiro: -632, cartao: 1007, pix: null },
      valoresInformados: { dinheiro: 773.5, cartao: 1079.5, pix: null },
    };
    assert.equal(D.contadoDoTurno(r), 185300); // 773,50 + 1.079,50 — sem os R$ 574 do Pix que ninguém contou
    assert.equal(D.diferencaDoTurno(r), 37500); // só as contadas: −632 + 1.007
    assert.equal(D.esperadoDoTurno(r), 205200); // o esperado do turno continua o de todas as formas
    assert.deepEqual(D.formasNaoConferidas(r), ['pix']);
    assert.equal(D.situacaoDoTurno(r), 'sobrou');
    // Tudo em branco: diferença zero, mas "não conferido", nunca "bateu".
    const nada = { esperadoPorForma: { dinheiro: 7341, pix: 0 }, diferencaPorForma: { dinheiro: null, pix: null } };
    assert.equal(D.contadoDoTurno(nada), 0);
    assert.equal(D.diferencaDoTurno(nada), 0);
    assert.equal(D.temDiferencaNaForma(nada), false);
    assert.equal(D.situacaoDoTurno(nada), 'nao-conferido');
    assert.deepEqual(D.formasNaoConferidas(nada), ['dinheiro', 'pix']);
    // O zero DIGITADO vale zero: a forma contada com 0 é falta, não "não conferida".
    const zero = { esperadoPorForma: { dinheiro: 100 }, diferencaPorForma: { dinheiro: -100 } };
    assert.equal(D.situacaoDoTurno(zero), 'faltou');
    assert.deepEqual(D.formasNaoConferidas(zero), []);
  });
  caso('o painel do caixa: o branco vai como null com a escolha "Fechar sem contar"; o troco num diálogo, nunca prompt()', () => {
    const painel = readFileSync(join(aqui, '..', 'src', 'components', 'pdv', 'caixa-panel.tsx'), 'utf8').split('\r\n').join('\n');
    assert.doesNotMatch(painel, /\bprompt\(/, 'caixa-panel.tsx: o troco de abertura voltou ao prompt()');
    assert.match(painel, /valoresInformados\[f\.chave\] = null;/, 'a forma em branco não vai como null');
    assert.match(
      painel,
      /if \(emBranco\.some\(\(f\) => !escolhidas\.includes\(f\.chave\)\)\) \{[^}]*setSemContar\(outras\.length \? null : emBranco\);\s*return;\s*\}/,
      'fecha com forma em branco sem perguntar',
    );
    assert.match(painel, /fecharSemContar: emBranco\.map\(\(f\) => f\.chave\)/, 'a escolha não vai ao servidor');
    assert.match(painel, /`Fechar sem contar \$\{listaDeRotulos\(semContar\)\}`/, 'o botão não diz quais formas ficam sem contar');
    assert.match(painel, /api\.caixaAnterior\(origem\)/, 'o diálogo de abrir não lê o turno anterior');
    const retirada = readFileSync(join(aqui, '..', 'src', 'app', 'pdv', 'retirada', 'page.tsx'), 'utf8');
    assert.match(retirada, /<b>Este pedido é de \{diaEMes\(diaDoPedido\)\}<\/b>; o valor entra no caixa de agora/, 'a retirada de outro dia não avisa antes de cobrar');
    assert.match(retirada, /caixaAbertaEm=\{caixa\?\.abertaEm \?\? null\}/, 'a cobrança não recebe o dia em que o turno abriu');
  });

  // Revisão do ramo (22/12/2026): o "Esperado" de Turnos e do CSV só das formas CONTADAS — ao lado do contado, a conta fecha
  // na mesma linha (antes: esperado R$ 2.052 × contado R$ 1.853 = −R$ 199, onde a diferença era +R$ 375).
  caso('Turnos: o esperado das contadas (R$ 1.478) e o das não conferidas à parte (R$ 574); contado − esperado = diferença', () => {
    const piloto = { esperadoPorForma: { cartao: 72.5, dinheiro: 1405.5, pix: 574 }, diferencaPorForma: { cartao: 1007, dinheiro: -632, pix: null } };
    assert.equal(D.esperadoContadoDoTurno(piloto), 147800);
    assert.equal(D.esperadoNaoConferidoDoTurno(piloto), 57400);
    assert.equal(D.contadoDoTurno(piloto), 185300);
    assert.equal(D.contadoDoTurno(piloto) - D.esperadoContadoDoTurno(piloto), D.diferencaDoTurno(piloto));
    // Tudo contado: o esperado inteiro, nada à parte. O turno antigo (sem o detalhe): a coluna antiga.
    const contado = { esperadoPorForma: { dinheiro: 100, pix: 50 }, diferencaPorForma: { dinheiro: 0, pix: -5 } };
    assert.equal(D.esperadoContadoDoTurno(contado), 15000);
    assert.equal(D.esperadoNaoConferidoDoTurno(contado), 0);
    assert.equal(D.esperadoContadoDoTurno({ valorEsperado: '320.40' }), 32040);
    const turnos = readFileSync(join(aqui, '..', 'src', 'app', 'caixa', 'fechamentos', 'page.tsx'), 'utf8');
    assert.match(turnos, /const esperado = \(r: [^)]*\) => esperadoContadoDoTurno\(r\) \/ 100/, 'Turnos: o "Esperado" voltou a somar todas as formas');
    assert.doesNotMatch(turnos, /\besperadoDoTurno\(/, 'Turnos: o esperado de todas as formas ao lado do contado só das contadas');
    assert.match(turnos, /'nao conferido \(esperado\)': formasNaoConferidas\(r\)\.length \? esperadoSemContar\(r\) : ''/, 'o CSV não traz o esperado das não conferidas à parte');
    assert.match(turnos, /sem contar:\s*<span[^>]*>\{brl\(esperadoSemContar\(r\)\)\}<\/span>/, 'a célula não mostra o esperado das não conferidas');
  });

  // Revisão do ramo (22/12/2026, V74/V46): o aviso "Este pedido é de DD/MM" da Retirada pela régua do SERVIDOR — o fuso gravado
  // da loja do pedido (senão a do turno; sem nenhuma, o da operação), nunca São Paulo fixo.
  const P = await carregar(join(aqui, '..', 'src', 'lib', 'pedido-de-outro-dia.ts'), 'pedido-de-outro-dia.mjs');
  caso('o pedido de outro dia pelo fuso da loja: Manaus 23:30 de 21/12 no turno das 08:00 de 22/12 avisa; em São Paulo, não', () => {
    const pedido = '2026-12-22T03:30:00.000Z'; // 23:30 de 21/12 em Manaus; 00:30 de 22/12 em São Paulo
    const turno = '2026-12-22T12:00:00.000Z'; // 08:00 de 22/12 em Manaus
    assert.deepEqual(P.pedidoDeOutroDia({ instanteDoPedido: pedido, aberturaDoTurno: turno, fuso: 'America/Manaus' }), {
      diaDoPedido: '2026-12-21',
      diaDoTurno: '2026-12-22',
      deOutroDia: true,
    });
    assert.equal(P.pedidoDeOutroDia({ instanteDoPedido: pedido, aberturaDoTurno: turno, fuso: 'America/Sao_Paulo' }).deOutroDia, false);
    // O fuso que o navegador não conhece cai no da operação; sem o instante, nada a avisar.
    assert.equal(P.pedidoDeOutroDia({ instanteDoPedido: pedido, aberturaDoTurno: turno, fuso: 'Fuso/Inventado' }).deOutroDia, false);
    assert.equal(P.pedidoDeOutroDia({ instanteDoPedido: null, aberturaDoTurno: turno, fuso: 'America/Manaus' }).deOutroDia, false);
  });
  caso('o fuso da régua: a loja do pedido, senão a do turno; a loja fora do mapa (ou o mapa que não veio) = o da operação', () => {
    const fusos = { 'loja-mao': 'America/Manaus', 'loja-rb': 'America/Rio_Branco' };
    assert.equal(P.fusoDoPedidoNoTurno('loja-mao', 'loja-rb', fusos), 'America/Manaus');
    assert.equal(P.fusoDoPedidoNoTurno(null, 'loja-rb', fusos), 'America/Rio_Branco');
    assert.equal(P.fusoDoPedidoNoTurno('loja-nova', 'loja-rb', fusos), 'America/Sao_Paulo');
    assert.equal(P.fusoDoPedidoNoTurno('loja-mao', null, null), 'America/Sao_Paulo');
    assert.equal(P.fusoDoPedidoNoTurno(null, null, fusos), P.FUSO_DA_OPERACAO);
    const retirada = readFileSync(join(aqui, '..', 'src', 'app', 'pdv', 'retirada', 'page.tsx'), 'utf8');
    assert.match(retirada, /fusoDoPedidoNoTurno\(pedido\.unidadeId, caixaUnidadeId, fusosDasLojas\)/, 'a Retirada não usa o fuso da loja do pedido');
    assert.doesNotMatch(retirada, /hojeNaLoja/, 'a Retirada voltou ao dia de São Paulo fixo');
  });

  // FIN-R2-01 e 02 (auditoria do Financeiro, rodada 2): a intenção guarda o turno e a chave de QUANDO o diálogo abriu.
  const I = await carregar(join(aqui, '..', 'src', 'lib', 'intencao-do-caixa.ts'), 'intencao-do-caixa.mjs');
  let seq = 0;
  const gerar = () => `chave-${String(++seq).padStart(4, '0')}`;
  caso('o diálogo aberto no turno A não vale depois que a tela passa a mostrar o turno B (nem com o caixa fechado)', () => {
    const i = I.novaIntencao('turno-A', gerar);
    assert.equal(I.intencaoValeParaOTurno(i, 'turno-A'), true);
    assert.equal(I.intencaoValeParaOTurno(i, 'turno-B'), false); // a recarga de 15 s trouxe o B: não manda nada para o B
    assert.equal(I.intencaoValeParaOTurno(i, null), false); // o A fechou e nenhum abriu
    assert.equal(I.intencaoValeParaOTurno(null, 'turno-A'), false);
    assert.equal(I.intencaoValeParaOTurno(I.novaIntencao(null, gerar), null), false); // sem turno não há o que movimentar
  });
  caso('uma chave por diálogo: o reenvio usa a mesma, outro diálogo usa outra', () => {
    const a = I.novaIntencao('turno-A', gerar);
    const b = I.novaIntencao('turno-A', gerar);
    assert.equal(a.sessaoId, 'turno-A');
    assert.notEqual(a.chave, b.chave);
    assert.equal(a.chave, a.chave);
  });
  caso('FIN-R2-01 (rodada 3): o rascunho digitado no turno A não serve ao B (nem sem turno) — sai inteiro antes de reabrir', () => {
    assert.equal(I.rascunhoServeParaOTurno('turno-A', 'turno-A'), true);
    assert.equal(I.rascunhoServeParaOTurno('turno-A', 'turno-B'), false); // reabriu no B: os R$ 50 do A não vão para o B
    assert.equal(I.rascunhoServeParaOTurno('turno-A', null), false);
    assert.equal(I.rascunhoServeParaOTurno(null, 'turno-B'), false); // digitado sem turno: também sai
    assert.equal(I.rascunhoServeParaOTurno(undefined, undefined), false);
    // E o painel do caixa usa a regra ao abrir cada diálogo e quando o turno da tela muda (o diálogo só fechar não basta).
    // (com o fim de linha do Linux: o Windows guarda com CRLF e a fatia por "\n  }\n" passaria do fim)
    const painel = readFileSync(join(aqui, '..', 'src', 'components', 'pdv', 'caixa-panel.tsx'), 'utf8').split('\r\n').join('\n');
    const corpo = (inicio) => {
      const i = painel.indexOf(inicio);
      assert.ok(i >= 0, `caixa-panel.tsx: não achei "${inicio}"`);
      return painel.slice(i, painel.indexOf('\n  }\n', i));
    };
    assert.match(corpo('function abrirMov('), /rascunhoDoTurnoDaTela\(\)/);
    assert.match(corpo('async function abrirFechamento('), /rascunhoDoTurnoDaTela\(\)/);
    assert.match(corpo('function rascunhoDoTurnoDaTela('), /rascunhoServeParaOTurno\(/);
    assert.match(painel.slice(painel.indexOf('// O turno mudou (ou fechou) com um diálogo aberto'), painel.indexOf('}, [caixa?.id]);')), /rascunhoDoTurnoDaTela\(\)/);
  });
  caso('a chave do estorno fica até dar certo: o clique depois da falha reusa; depois do sucesso, é outra operação', () => {
    const c = I.chavesAteDarCerto(gerar);
    const primeira = c.de('titulo-1');
    assert.equal(c.de('titulo-1'), primeira); // a resposta se perdeu: o clique de novo manda a mesma
    assert.notEqual(c.de('titulo-2'), primeira); // outra conta, outra chave
    c.concluir('titulo-1');
    assert.notEqual(c.de('titulo-1'), primeira); // depois do sucesso, outro estorno
  });

  // A SENHA DE QUEM LIBERA na sangria e no suprimento (pedido do dono, 23/12/2026: "pedidos de sangria e suprimentos não tinha
  // onde colocar a senha, feitos pelos perfis de execução"): o campo segue o turno do servidor, nos dois tipos.
  const M = await carregar(join(aqui, '..', 'src', 'lib', 'senha-do-movimento.ts'), 'senha-do-movimento.mjs');
  caso('a senha do movimento: o turno do servidor decide, nos dois tipos (o suprimento do Execução pede)', () => {
    const turno = { sangria: true, suprimento: true };
    const execucao = { doTurno: turno, categoria: 'execucao', permissoes: { pdv: true } };
    assert.equal(M.movimentoPedeSenha('suprimento', execucao), true); // o caso da loja: antes não havia onde pôr a senha
    assert.equal(M.movimentoPedeSenha('sangria', execucao), true);
    // O gerente (ou o caixa livre): o servidor diz que não pede, mesmo com a chave da sangria no perfil do login.
    const livre = { doTurno: { sangria: false, suprimento: false }, categoria: 'execucao', permissoes: { sangria_pede_senha: true } };
    assert.equal(M.movimentoPedeSenha('sangria', livre), false);
    assert.equal(M.movimentoPedeSenha('suprimento', livre), false);
    // Só a sangria do perfil com a chave e o caixa livre ligado.
    const soSangria = { doTurno: { sangria: true, suprimento: false }, categoria: 'execucao', permissoes: {} };
    assert.equal(M.movimentoPedeSenha('sangria', soSangria), true);
    assert.equal(M.movimentoPedeSenha('suprimento', soSangria), false);
  });
  caso('a senha do movimento: o servidor antigo da loja (sem pedeSenha) cai na regra do login; a recusa mostra o campo do tipo', () => {
    const antigo = { doTurno: undefined, categoria: 'execucao', permissoes: { sangria_pede_senha: true } };
    assert.equal(M.movimentoPedeSenha('sangria', antigo), true);
    assert.equal(M.movimentoPedeSenha('suprimento', antigo), false); // o servidor antigo nem aceita a senha no suprimento
    assert.equal(M.movimentoPedeSenha('sangria', { ...antigo, categoria: 'presidente' }), false);
    assert.equal(M.movimentoPedeSenha('sangria', { ...antigo, permissoes: { sangria_pede_senha: false } }), false);
    assert.equal(M.movimentoPedeSenha('sangria', { ...antigo, doTurno: null, permissoes: null }), false);
    // O perfil mudou depois de a tela abrir: o servidor recusa pedindo a senha e o campo aparece só para aquele tipo.
    const recusado = { doTurno: { sangria: false, suprimento: false }, categoria: 'execucao', permissoes: {}, pediuNaRecusa: { suprimento: true } };
    assert.equal(M.movimentoPedeSenha('suprimento', recusado), true);
    assert.equal(M.movimentoPedeSenha('sangria', recusado), false);
    assert.equal(M.recusaPedeSenha('Informe a senha de autorização.'), true);
    assert.equal(M.recusaPedeSenha('Senha de gestor inválida.'), false);
    assert.equal(M.recusaPedeSenha('Nenhum caixa aberto.'), false);
  });
  caso('a senha do movimento: o painel do caixa usa a regra para os dois tipos e manda a senha no suprimento', () => {
    const painel = readFileSync(join(aqui, '..', 'src', 'components', 'pdv', 'caixa-panel.tsx'), 'utf8').split('\r\n').join('\n');
    assert.match(painel, /movimentoPedeSenha\(mov, \{ doTurno: caixa\?\.pedeSenha,/);
    assert.doesNotMatch(painel, /mov === 'sangria' && pedeSenha/, 'o campo da senha voltou a ser só da sangria');
    assert.doesNotMatch(painel, /mov === 'sangria' && \/senha de autoriza/, 'a recusa que pede a senha voltou a valer só na sangria');
    const corpo = painel.slice(painel.indexOf('async function confirmarMov('), painel.indexOf('\n  }\n', painel.indexOf('async function confirmarMov(')));
    assert.match(corpo, /const comSenha = pedeSenha;/);
    assert.match(corpo, /senhaAutorizacao: movSenha/);
    assert.match(corpo, /recusaPedeSenha\(msg\)/);
  });

  console.log(`\ncheck:turno — ${n} casos, tudo certo`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
