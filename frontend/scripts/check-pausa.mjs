// Confere as regras puras da tela da pausa dos pedidos (mig 392; `src/lib/pausa-dos-pedidos.ts`): a frase da prévia (a
// mesma conta do servidor para o "Outro motivo"), o destaque do WhatsApp em negrito, o aviso do cardápio online e o fim
// da pausa escolhido no diálogo. O que a tela diz de cada situação no iFood e na 99 é conferido com o que as regras DE VERDADE do
// servidor mandam (`backend/src/common/pausa-do-canal.ts`, V74).
// Transpila com o TypeScript do projeto e roda asserts do Node.  Uso: npm run check:pausa
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-pausa-'));
let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
/** Transpila um arquivo para esta pasta temporária, com os imports trocados pelos arquivos dela. */
const gravar = (arquivo, nome, trocas = []) => {
  let js = ts.transpileModule(readFileSync(arquivo, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  for (const [de, para] of trocas) js = js.split(`'${de}'`).join(`'${para}'`);
  writeFileSync(join(tmp, nome), js);
};
try {
  gravar(join(src, 'lib', 'pausa-dos-pedidos.ts'), 'pausa.mjs');
  const p = await import(pathToFileURL(join(tmp, 'pausa.mjs')).href);

  // As regras da pausa do SERVIDOR. O que é do Nest e do banco não entra nelas: uma imitação basta.
  const comum = join(src, '..', '..', 'backend', 'src', 'common');
  writeFileSync(join(tmp, 'nest.mjs'), 'export class Logger { log() {} warn() {} error() {} }\n');
  writeFileSync(join(tmp, 'drizzle.mjs'), 'export const sql = () => null;\n');
  gravar(join(comum, 'data.ts'), 'data.mjs');
  gravar(join(comum, 'horario-da-data.ts'), 'horario-da-data.mjs');
  gravar(join(comum, 'dia-fechado.ts'), 'dia-fechado.mjs', [['./horario-da-data', './horario-da-data.mjs']]);
  gravar(join(comum, 'pausa-do-canal.ts'), 'servidor.mjs', [
    ['@nestjs/common', './nest.mjs'],
    ['drizzle-orm', './drizzle.mjs'],
    ['./data', './data.mjs'],
    ['./dia-fechado', './dia-fechado.mjs'],
    ['./horario-da-data', './horario-da-data.mjs'],
  ]);
  const s = await import(pathToFileURL(join(tmp, 'servidor.mjs')).href);

  caso('a frase da prévia: a pronta, ou o "Outro motivo" com maiúscula, em destaque e sem asterisco solto', () => {
    assert.equal(p.fraseDaPrevia('Estamos com *muitos pedidos agora*', 'ignorado'), 'Estamos com *muitos pedidos agora*');
    assert.equal(p.fraseDaPrevia(null, '  estamos   trocando o *gás* '), '*Estamos trocando o gás*');
    assert.equal(p.fraseDaPrevia(null, '   '), '*(o motivo que você escrever)*');
  });

  caso('o destaque do WhatsApp vira trechos em negrito (sem HTML)', () => {
    assert.deepEqual(p.trechosComDestaque('Estamos com *muitos pedidos agora* e pausamos.'), [
      { texto: 'Estamos com ', destaque: false },
      { texto: 'muitos pedidos agora', destaque: true },
      { texto: ' e pausamos.', destaque: false },
    ]);
    assert.deepEqual(p.trechosComDestaque('<b>x</b>'), [{ texto: '<b>x</b>', destaque: false }]);
    assert.deepEqual(p.trechosComDestaque('sem destaque'), [{ texto: 'sem destaque', destaque: false }]);
  });

  caso('o aviso do cardápio online: título, motivo, volta e que dá para olhar o cardápio', () => {
    assert.deepEqual(p.avisoDaPausa({ frase: 'Estamos com *muitos pedidos agora*', volta: { texto: 'às 21:40' } }), {
      titulo: '⏸️ Pedidos pausados por alguns minutos',
      motivo: 'Estamos com *muitos pedidos agora* e pausamos para não atrasar ninguém.',
      volta: '🕒 Voltamos às 21:40',
      rodape: 'Você pode olhar o cardápio à vontade. Assim que reabrirmos, é só pedir.',
    });
  });

  caso('o fim da prévia: N minutos, ou a próxima vez que o relógio marca HH:MM (passou, é amanhã)', () => {
    const agora = new Date(2026, 10, 10, 21, 10, 0);
    assert.equal(p.fimDaPrevia({ minutos: 30 }, agora).getTime(), new Date(2026, 10, 10, 21, 40).getTime());
    assert.equal(p.fimDaPrevia({ ate: '22:30' }, agora).getTime(), new Date(2026, 10, 10, 22, 30).getTime());
    assert.equal(p.fimDaPrevia({ ate: '00:30' }, agora).getTime(), new Date(2026, 10, 11, 0, 30).getTime());
    assert.equal(p.fimDaPrevia({ ate: '' }, agora), null);
    assert.deepEqual(p.voltaDaPrevia(new Date(2026, 10, 11, 0, 30), agora), { hora: '00:30', amanha: true, texto: 'amanhã às 00:30' });
    assert.deepEqual(p.voltaDaPrevia(new Date(2026, 10, 10, 21, 40), agora), { hora: '21:40', amanha: false, texto: 'às 21:40' });
  });

  caso('F2: o contador — segundos até o fim, "12:34" ou "1:02:03", e zero depois do fim', () => {
    const agora = Date.UTC(2026, 10, 11, 0, 10, 0);
    assert.equal(p.segundosAte('2026-11-11T00:22:34Z', agora), 754);
    assert.equal(p.segundosAte('2026-11-11T00:09:00Z', agora), 0);
    assert.equal(p.segundosAte('2026-11-11T00:10:00.400Z', agora), 1); // fração de segundo conta como 1 (não some antes)
    assert.equal(p.relogioDaPausa(754), '12:34');
    assert.equal(p.relogioDaPausa(59), '00:59');
    assert.equal(p.relogioDaPausa(3723), '1:02:03');
    assert.equal(p.relogioDaPausa(-5), '00:00');
  });

  caso('F2: a hora do aviso — faltam N min ou menos, com o aviso ligado; depois do fim, não', () => {
    assert.equal(p.naHoraDoAviso(300, 5), true);
    assert.equal(p.naHoraDoAviso(301, 5), false);
    assert.equal(p.naHoraDoAviso(10, 0), false); // "Não avisar"
    assert.equal(p.naHoraDoAviso(10, undefined), false); // servidor antigo, sem o aviso
    assert.equal(p.naHoraDoAviso(0, 5), false);
    assert.equal(p.faltamTexto(179), 'Faltam 3 min');
    assert.equal(p.faltamTexto(60), 'Falta 1 min');
    assert.equal(p.faltamTexto(42), 'Falta menos de 1 min');
  });

  caso('F3: a mensagem da pausa dá o MESMO texto do servidor (os casos de casos-mensagem-da-pausa.json)', () => {
    const casos = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'casos-mensagem-da-pausa.json'), 'utf8'));
    for (const c of casos.casos) assert.equal(p.montarMensagemDaPausa(c.modelo ?? casos.padrao, c.dados, { semDestaque: c.semDestaque }), c.esperado, c.nome);
    assert.equal(p.primeiroNome('ANA PAULA'), 'Ana');
    assert.equal(p.primeiroNome('5521999990000'), '');
  });

  caso('cada canal tem o texto do cartão e o nome na frase do botão', () => {
    for (const c of ['cardapio', 'ifood', 'food99']) {
      assert.ok(p.DESCRICAO_DO_CANAL[c], c);
      assert.ok(p.NOME_NA_FRASE[c], c);
    }
  });

  caso('F5: a pausa no iFood e na 99 como a faixa diz (pedindo, pausada lá, erro) e a cor de cada uma', () => {
    assert.deepEqual(p.situacaoNoCanal('ifood', { situacao: 'aplicada', erro: null }), { texto: 'Pausado no iFood pelo Regem', tom: 'ok' });
    assert.deepEqual(p.situacaoNoCanal('food99', { situacao: 'aplicada', erro: null }), {
      texto: 'Pausada na 99 pelo Regem (a 99 confirma em instantes)',
      tom: 'ok',
    });
    assert.deepEqual(p.situacaoNoCanal('ifood', { situacao: 'pausando', erro: null }), { texto: 'Pedindo a pausa ao iFood…', tom: 'espera' });
    assert.equal(
      p.situacaoNoCanal('food99', { situacao: 'pausando', erro: 'A 99 não respondeu agora — o Regem tenta de novo.' }).texto,
      'Pedindo a pausa à 99… (A 99 não respondeu agora — o Regem tenta de novo.)',
    );
    assert.deepEqual(p.situacaoNoCanal('ifood', { situacao: 'erro', erro: 'sem permissão' }), { texto: 'Não pausou no iFood: sem permissão', tom: 'erro' });
  });

  caso('ERR-1939: aceita não é valendo — o que a conferência achou no canal entra no lugar de "Pausado no iFood pelo Regem", com o tom de erro', () => {
    const outraHora =
      'A pausa ficou no iFood com outro horário (das 21:00 às 23:00; o certo é até 20:00): a loja pode estar recebendo pedidos lá. Feche a loja no Gestor de Pedidos do iFood.';
    assert.deepEqual(p.situacaoNoCanal('ifood', { situacao: 'aplicada', erro: outraHora, problema: true }), { texto: outraHora, tom: 'erro' });
    // Mais de 10 minutos sem o canal confirmar: deixa de ser "Pedindo a pausa…".
    const semConfirmar =
      'A 99 não confirmou a pausa há mais de 10 minutos (código 10102): a loja pode estar recebendo pedidos lá. Feche a loja no app da 99 (para voltar a vender, abra a loja por lá: o Regem não reabre).';
    assert.deepEqual(p.situacaoNoCanal('food99', { situacao: 'pausando', erro: semConfirmar, problema: true }), { texto: semConfirmar, tom: 'erro' });
    // A falha recente, e a 99 que não confirma mas mostra a loja fechada (sem `problema`): o pedido continua indo, como antes.
    const fechada = 'A 99 não confirmou a pausa (código 10102), mas mostra a loja fechada: não entram pedidos por lá agora. O Regem tenta de novo.';
    assert.deepEqual(p.situacaoNoCanal('food99', { situacao: 'pausando', erro: fechada }), { texto: `Pedindo a pausa à 99… (${fechada})`, tom: 'espera' });
    // `problema` sem o texto: diz onde conferir. O servidor antigo (sem o campo): os textos de sempre.
    assert.deepEqual(p.situacaoNoCanal('ifood', { situacao: 'aplicada', erro: null, problema: true }), {
      texto: 'A pausa pode não estar valendo no iFood: confira no Gestor de Pedidos do iFood se a loja está fechada.',
      tom: 'erro',
    });
    assert.equal(
      p.situacaoNoCanal('food99', { situacao: 'pausando', erro: null, problema: true }).texto,
      'A pausa pode não estar valendo na 99: confira no app da 99 se a loja está fechada.',
    );
    assert.equal(p.situacaoNoCanal('ifood', { situacao: 'aplicada', erro: null, problema: false }).texto, 'Pausado no iFood pelo Regem');
    assert.equal(p.situacaoNoCanal('ifood', { situacao: 'aplicada', erro: '' }).texto, 'Pausado no iFood pelo Regem');
    // A recusa do canal continua com a frase dela, mesmo com `problema`.
    assert.equal(p.situacaoNoCanal('ifood', { situacao: 'erro', erro: 'sem permissão', problema: true }).texto, 'Não pausou no iFood: sem permissão');
  });

  caso('ERR-1939: o cartão do "⏸ Pausar" só diz "pausado até…" da pausa que a faixa não mostra como erro', () => {
    const pausa = (externo, amanha = false) => ({ volta: { hora: amanha ? '00:30' : '20:00', amanha, texto: '' }, externo });
    assert.deepEqual(p.situacaoNoCartao('cardapio', null), { texto: 'aberto agora', tom: 'aberto' });
    assert.deepEqual(p.situacaoNoCartao('food99', null), { texto: 'aberta agora', tom: 'aberto' });
    // O cardápio digital (sem `externo`), a aceita sem problema, a que ainda vai ao canal e a falha de agora: a hora, como antes.
    const semProblema = [
      undefined,
      { situacao: 'aplicada', erro: null },
      { situacao: 'pausando', erro: null },
      { situacao: 'pausando', erro: 'A 99 não respondeu agora — o Regem tenta de novo.' },
    ];
    for (const externo of semProblema) assert.deepEqual(p.situacaoNoCartao('ifood', pausa(externo)), { texto: 'pausado até 20:00', tom: 'pausado' });
    assert.equal(p.situacaoNoCartao('ifood', pausa(undefined, true)).texto, 'pausado até amanhã às 00:30');
    // O que a faixa mostra como erro, o cartão não chama de pausado.
    const comProblema = [
      ['ifood', { situacao: 'erro', erro: 'sem permissão' }, 'a pausa não entrou'],
      ['ifood', { situacao: 'aplicada', erro: 'A pausa ficou no iFood com outro horário…', problema: true }, 'a pausa não está valendo'],
      ['food99', { situacao: 'pausando', erro: 'A 99 não confirmou a pausa há mais de 10 minutos…', problema: true }, 'a pausa não foi confirmada'],
    ];
    for (const [canal, externo, texto] of comProblema) {
      assert.equal(p.situacaoNoCanal(canal, externo).tom, 'erro', texto);
      assert.deepEqual(p.situacaoNoCartao(canal, pausa(externo)), { texto, tom: 'erro' });
    }
    const dialogo = readFileSync(join(src, 'components', 'delivery', 'pausa', 'dialogo-pausa.tsx'), 'utf8');
    assert.match(dialogo, /situacaoNoCartao\(c\.canal, c\.pausa\)/);
    assert.doesNotMatch(dialogo, /pausado até|Já pausado/i); // quem diz "pausado" é o cartão; o rodapé só diz que já há uma pausa
  });

  caso('ERR-1939: o que o SERVIDOR escreve na linha da pausa e o que a tela diz dela — o canal que reabriu no aplicativo não é "pausado"', () => {
    const agora = new Date('2026-12-25T23:00:00Z'); // 20:00 na loja
    const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
    const daLinha = (canal, externo_situacao, externo_erro) =>
      s.pausaDaLinha(
        {
          canal,
          unidade_id: 'u1',
          ate: '2026-12-26T02:00:00Z',
          motivo: 'pedidos',
          motivo_texto: null,
          pausado_em: '2026-12-25T22:00:00Z',
          pausado_por_nome: 'Ana',
          externo_situacao,
          externo_erro,
        },
        agora,
      );
    const PAUSADO = 'Pausado · Muitos pedidos agora';
    const ate = new Date('2026-12-26T02:00:00Z');
    const outraHora = s.textoDaPausaComOutraHora({ inicio: ate, fim: null, ate });
    const semConfirmar = s.textoSemConfirmacao('food99', { codigo: 10102 });
    const deFora = s.textoDaPausaDeForaQueCobre(new Date('2026-12-26T02:30:00Z'), agora);
    const fechada99 = s.PAUSA_COM_A_LOJA_FECHADA_NA_99;
    const casos = [
      // [canal, o que está na linha: situação e texto, conta como pausado?, o cartão, a cor dele, o título da faixa, o que ela diz]
      ['ifood', 'aplicada', null, true, 'pausado até 23:00', 'pausado', PAUSADO, 'Pausado no iFood pelo Regem'],
      ['ifood', 'aplicada', outraHora, true, 'a pausa não está valendo', 'erro', PAUSADO, outraHora],
      ['ifood', 'aplicada', s.PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD, true, 'a pausa não está valendo', 'erro', PAUSADO, s.PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD],
      ['ifood', 'aplicada', s.PAUSA_SAIU_DO_IFOOD, false, 'reaberto pela equipe', 'aberto', 'Reaberto antes da hora', s.PAUSA_SAIU_DO_IFOOD],
      ['ifood', 'erro', deFora, true, 'pausado por fora do Regem', 'pausado', PAUSADO, `Não pausou no iFood: ${deFora}`],
      ['ifood', 'erro', 'sem permissão', true, 'a pausa não entrou', 'erro', PAUSADO, 'Não pausou no iFood: sem permissão'],
      ['food99', null, semConfirmar, true, 'a pausa não foi confirmada', 'erro', PAUSADO, semConfirmar],
      ['food99', 'aplicada', s.PAUSA_SAIU_DA_99, false, 'aberta de novo na 99', 'aberto', 'Reaberta antes da hora', s.PAUSA_SAIU_DA_99],
      ['food99', 'erro', fechada99, true, 'fechada no app da 99', 'pausado', PAUSADO, `Não pausou na 99: ${fechada99}`],
      // a recusa que virou reabertura: a frase começa com maiúscula, sem o "Não pausou na 99:" na frente
      [
        'food99',
        'erro',
        s.LOJA_ABERTA_DE_NOVO_NA_99,
        false,
        'aberta de novo na 99',
        'aberto',
        'Reaberta antes da hora',
        'A loja foi aberta de novo no app da 99 depois desta pausa. Para parar os pedidos de lá, pause de novo.',
      ],
    ];
    for (const [canal, situacao, texto, conta, cartao, cor, titulo, diz] of casos) {
      const pausa = daLinha(canal, situacao, texto);
      const caso = `${canal} ${situacao}: ${texto}`;
      assert.equal(p.canalSeguePausado(pausa), conta, caso);
      assert.equal(s.canalSeguePausado(pausa), conta, caso); // a régua do KDS, do Mister e do vigia
      assert.deepEqual(p.situacaoNoCartao(canal, pausa), { texto: cartao, tom: cor }, caso);
      assert.equal(p.textoDaFaixa(canal, pausa, hora).titulo, titulo, caso);
      const naFaixa = p.situacaoNoCanal(canal, pausa.externo);
      assert.equal(naFaixa.texto, diz, caso);
      // Quem reabriu não errou nada: a faixa informa, sem o vermelho nem a leitura urgente do leitor de tela.
      if (!conta) assert.equal(naFaixa.tom, 'espera', caso);
    }
    // O detalhe da faixa: a que vale diz a que horas reabre; a que não vale mais, de que pausa está falando e até quando ela ia.
    assert.equal(
      p.textoDaFaixa('ifood', daLinha('ifood', 'aplicada', null), hora).detalhe,
      'A loja fica "fechada temporariamente" no iFood · pausado às 19:00 por Ana · reabre às 23:00',
    );
    assert.equal(
      p.textoDaFaixa('ifood', daLinha('ifood', 'aplicada', s.PAUSA_SAIU_DO_IFOOD), hora).detalhe,
      'motivo da pausa: Muitos pedidos agora · pausado às 19:00 por Ana · a pausa ia até às 23:00',
    );
    assert.equal(p.canalSeguePausado(null), false);
    assert.equal(p.canalSeguePausado(daLinha('cardapio', null, null)), true); // o cardápio digital não tem situação de fora
    // Quem conta e quem avisa usam a régua: o botão do topo e o som da faixa.
    assert.match(readFileSync(join(src, 'app', 'delivery', 'page.tsx'), 'utf8'), /canaisPausados = \(pausas\.estado\?\.canais \?\? \[\]\)\.filter\(\(c\) => canalSeguePausado\(c\.pausa\)\)\.length/);
    assert.match(readFileSync(join(src, 'components', 'delivery', 'pausa', 'faixas-da-pausa.tsx'), 'utf8'), /if \(canalSeguePausado\(c\.pausa\) && naHoraDoAviso\(/);
  });

  caso('ERR-1939: depois do "⏸ Pausar", o iFood e a 99 são "Pausa pedida" (a faixa é que diz o que o canal respondeu)', () => {
    const as20 = { hora: '20:00', amanha: false };
    const aviso = (canais, volta = as20) => p.avisoDePausado(new Set(canais), volta);
    assert.equal(aviso(['cardapio']), 'Pausado até 20:00 · motivo registrado');
    assert.equal(aviso(['cardapio'], { hora: '00:30', amanha: true }), 'Pausado até amanhã às 00:30 · motivo registrado');
    assert.equal(aviso(['ifood']), 'Pausa pedida até 20:00 · motivo registrado · o pedido vai ao iFood em instantes');
    assert.equal(aviso(['cardapio', 'food99']), 'Pausa pedida até 20:00 · motivo registrado · o pedido vai à 99 em instantes');
    assert.equal(aviso(['cardapio', 'ifood', 'food99']), 'Pausa pedida até 20:00 · motivo registrado · o pedido vai ao iFood e à 99 em instantes');
    assert.equal(aviso(['ifood'], null), 'Pausa pedida · motivo registrado · o pedido vai ao iFood em instantes');
  });

  caso('INT-R4-07: a reabertura no canal depois da pausa — pedindo, a recusa (a loja continua fechada lá); a confirmação não ganha faixa', () => {
    assert.deepEqual(p.situacaoDaReabertura('food99', { situacao: 'reabrindo', erro: null }), { texto: 'Pedindo a reabertura à 99…', tom: 'espera' });
    assert.deepEqual(p.situacaoDaReabertura('ifood', { situacao: 'reabrindo', erro: 'O Orzuni não respondeu agora.' }), {
      texto: 'Pedindo a reabertura ao iFood… (O Orzuni não respondeu agora.)',
      tom: 'espera',
    });
    assert.deepEqual(p.situacaoDaReabertura('food99', { situacao: 'erro', erro: 'a loja está FECHADA no app da 99 e, pela regra da 99, só reabre por lá: abra a loja no app da 99.' }), {
      texto: 'Não reabriu na 99: a loja está FECHADA no app da 99 e, pela regra da 99, só reabre por lá: abra a loja no app da 99.',
      tom: 'erro',
    });
    assert.equal(p.situacaoDaReabertura('food99', { situacao: 'reaberta', erro: null }), null);
    assert.equal(p.situacaoDaReabertura('food99', undefined), null);
  });

  caso('INT-R1-72: a resposta da pausa se perdeu — a faixa diz que o Regem confere no canal, nunca some como "reaberta"', () => {
    assert.deepEqual(p.situacaoDaReabertura('food99', { situacao: 'conferindo', erro: null }), {
      texto: 'Conferindo na 99 se a pausa do Regem ficou lá…',
      tom: 'espera',
    });
    assert.deepEqual(
      p.situacaoDaReabertura('ifood', {
        situacao: 'conferindo',
        erro: 'o canal ainda não mostra a pausa, e ela pode chegar em instantes — o Regem confere de novo',
      }),
      {
        texto: 'Conferindo no iFood se a pausa do Regem ficou lá… (o canal ainda não mostra a pausa, e ela pode chegar em instantes — o Regem confere de novo)',
        tom: 'espera',
      },
    );
  });

  caso('F5: a 99 "até o fim do dia" não estende (mais de 35 min); o resto estende; a prévia do fim do dia é a do servidor (sem ela, 23:59)', () => {
    assert.equal(p.daPraEstender('food99', 30 * 60), true);
    assert.equal(p.daPraEstender('food99', 36 * 60), false);
    assert.equal(p.daPraEstender('ifood', 5 * 3600), true);
    const fim = p.fimDaPrevia({ fimDoDia: true }, new Date(2026, 10, 10, 21, 10));
    assert.equal(`${fim.getHours()}:${fim.getMinutes()}`, '23:59');
    // ERR-1849: o servidor manda a hora em que a loja fecha (00:30 do dia seguinte) — a prévia mostra essa, não 23:59
    const doServidor = new Date(2026, 10, 11, 0, 30).toISOString();
    assert.equal(p.fimDaPrevia({ fimDoDia: true }, new Date(2026, 10, 10, 21, 10), doServidor).toISOString(), doServidor);
    assert.equal(p.fimDaPrevia({ fimDoDia: true }, new Date(2026, 10, 10, 21, 10), 'lixo').getHours(), 23);
    assert.equal(p.fimDaPrevia({ minutos: 10 }, new Date(2026, 10, 10, 21, 10), doServidor).getMinutes(), 20);
  });

  caso('"Todos os canais": marca todos (ou desmarca, se já estão); um a um também chega a "todos"; o botão diz "todos"', () => {
    const tres = ['cardapio', 'ifood', 'food99'];
    assert.deepEqual([...p.alternarTodos(new Set(['ifood']), tres)].sort(), ['cardapio', 'food99', 'ifood']);
    assert.deepEqual([...p.alternarTodos(new Set(tres), tres)], []);
    assert.equal(p.todosMarcados(new Set(['cardapio', 'food99', 'ifood']), tres), true);
    assert.equal(p.todosMarcados(new Set(['cardapio', 'ifood']), tres), false);
    assert.equal(p.todosMarcados(new Set(['cardapio']), ['cardapio']), false); // com um canal só, não há "todos"
    assert.equal(p.rotuloDoPausar([], tres), '⏸ Pausar');
    assert.equal(p.rotuloDoPausar(['ifood'], tres), '⏸ Pausar o iFood');
    assert.equal(p.rotuloDoPausar(['cardapio', 'food99'], tres), '⏸ Pausar 2 canais');
    assert.equal(p.rotuloDoPausar(tres, tres), '⏸ Pausar todos os canais');
    assert.equal(p.rotuloDoPausar(['cardapio', 'ifood'], ['cardapio', 'ifood']), '⏸ Pausar todos os canais');
    assert.equal(p.listaDeNomes(['Cardápio digital', 'iFood', '99']), 'Cardápio digital, iFood e 99');
    assert.equal(p.listaDeNomes(['Cardápio digital', '99']), 'Cardápio digital e 99');
  });

  caso('INT-R1-55: o canal NÃO CONFERIDO aparece no "⏸ Pausar" com o motivo e "Tentar de novo"; o sem integração não aparece', () => {
    const canal = (c, x) => ({ canal: c, nome: c === 'food99' ? '99' : c === 'ifood' ? 'iFood' : 'Cardápio digital', pausa: null, ...x });
    const NAO_LI = 'Não deu para conferir a 99 desta loja agora: toque em "Tentar de novo".';
    const semPoder = p.canaisSemPoder([
      canal('cardapio', { disponivel: true }),
      canal('ifood', { disponivel: false, motivo: null }), // sem integração: não aparece
      canal('food99', { disponivel: false, motivo: NAO_LI, naoLido: true }),
    ]);
    assert.deepEqual(semPoder, [{ canal: 'food99', nome: '99', motivo: NAO_LI, naoLido: true }]);
    // o motivo que a empresa tem ("escolha a loja", "de outra loja"): aparece, sem "Tentar de novo"
    assert.deepEqual(p.canaisSemPoder([canal('food99', { disponivel: false, motivo: 'A 99 desta empresa é de outra loja.' })]), [
      { canal: 'food99', nome: '99', motivo: 'A 99 desta empresa é de outra loja.', naoLido: false },
    ]);
    // "não li" sem motivo (servidor que não mandou o texto): a frase padrão
    assert.equal(p.canaisSemPoder([canal('ifood', { disponivel: false, naoLido: true })])[0].motivo, 'Não deu para conferir o iFood desta loja agora.');
    // o diálogo usa a regra e o painel passa o "Tentar de novo" (antes: só o canal com motivo, sem como reler)
    const dialogo = readFileSync(join(src, 'components', 'delivery', 'pausa', 'dialogo-pausa.tsx'), 'utf8');
    const painel = readFileSync(join(src, 'app', 'delivery', 'page.tsx'), 'utf8');
    assert.match(dialogo, /canaisSemPoder\(estado\.canais\)/);
    assert.match(dialogo, /Tentar de novo/);
    assert.match(painel, /aoTentarDeNovo=\{pausas\.recarregar\}/);
  });

  console.log(`\n${n} grupos de casos: tudo certo.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
