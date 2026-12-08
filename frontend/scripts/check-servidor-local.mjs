// Confere as telas do servidor da loja da rodada 2 da auditoria do edge (29/11/2026):
// - EDGE-R2-10: "Instalar agora"/"Reverter" acompanham só o progresso DESTA tentativa (`situacaoDaTentativa`) — o `ok`
//   da instalação anterior, ainda no arquivo, não encerra a nova nem libera os botões;
// - EDGE-R2-14: disco sem medição (null) não é "0 MB" nem acende "acabando o espaço" (tela da loja e console);
// - EDGE-R2-15: leitura que falhou não vira "Nenhum servidor local instalado" (V37: "não li" ≠ "não há");
// - EDGE-R2-16: "Testar agora" durante uma medição em curso recebe o resultado DELA (`umaPorVez`), não a resposta passada;
// - EDGE-R2-17: "Continuar tentando o local" dispensa só aquela queda (`avisoDeQuedaVisivel`); a seguinte avisa de novo.
// Rodada 4 (30/11/2026):
// - EDGE-R4-04: o service worker do quiosque (public/sw.js) só guarda resposta válida; o 502 do reinício do Next não troca a
//   cópia offline (navegação nem revalidação) e a cópia ruim gravada antes sai ao ativar;
// - EDGE-R4-10: sem rede, a cópia é só a da MESMA tela (o Ponto nunca abre o KDS); sem ela, a página neutra diz qual tela;
// - EDGE-R4-07 / EDGE-R2-10 (parcial): ver os casos abaixo.
// Uso: npm run check:servidor-local
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-servidor-local-'));
async function carregar(caminho, nome) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  writeFileSync(join(tmp, nome), js);
  return import(pathToFileURL(join(tmp, nome)).href);
}
const fonte = (...p) => readFileSync(join(src, ...p), 'utf8');

let n = 0;
const caso = async (nome, fn) => {
  await fn();
  n++;
  console.log('  ✓', nome);
};

try {
  const S = await carregar(join(src, 'lib', 'servidor-local.ts'), 'servidor-local.mjs');
  const C = await carregar(join(src, 'lib', 'conexao-servidor-regras.ts'), 'conexao-regras.mjs');

  await caso('EDGE-R2-14: disco sem medição é null e não acende o aviso; o zero de verdade acende', () => {
    for (const v of [null, undefined, '']) {
      assert.equal(S.discoMedido(v), null);
      assert.equal(S.discoBaixo(v), false);
    }
    assert.equal(S.discoMedido(0), 0);
    assert.equal(S.discoBaixo(0), true);
    assert.equal(S.discoBaixo('300'), true);
    assert.equal(S.discoBaixo(2048), false);
    const v = S.verificacoesDoServidor({ instalado: true, online: true, backup: { ok: true, horas: 2 }, discoLivreMb: null }, null, null);
    assert.equal(v.find((x) => x.nome === 'Espaço livre').atencao, false);
  });

  // ===== A cópia e a saúde — auditoria do edge, R1 do prompt único (04/12/2026), frente E =====
  await caso('EDGE-R1-59: backup em 1º/12, batida 1 h depois, aberto em 4/12 sem batida nova — 72 h e "pede atenção" (era "em dia")', () => {
    const agora = Date.parse('2026-12-04T06:00:00.000Z');
    const srv = {
      instalado: true, online: false, fonte: 'nuvem', fuso: 'America/Sao_Paulo',
      backup: { ok: true, em: '2026-12-01T06:00:00.000Z', horas: 1, mb: 2, problema: null },
      medicao: { em: '2026-12-01T07:00:00.000Z', desatualizada: true }, discoLivreMb: 40960,
    };
    assert.equal(S.verificacoesDoServidor(srv, null, null, agora).find((x) => x.nome === 'Backup').atencao, true);
    const sit = S.situacaoDoBackup(srv, agora);
    assert.equal(sit.horas, 72);
    assert.equal(sit.motivo, 'velha');
    assert.equal(sit.semNoticia, true);
    // A decisão do dono (a recomendada): a última cópia com a data e "sem notícia do servidor desde …".
    assert.equal(S.textoSemNoticia(sit, 'America/Sao_Paulo', agora, 'nuvem'),
      'Sem notícia do servidor desde 01/12 às 04:00 — o que aparece aqui é a última medição que ele mandou.');
    assert.equal(S.quandoNaLoja(sit.em, 'America/Sao_Paulo', agora), 'há 3 dias (01/12 às 03:00)');
    // A mesma medição recente: em dia (2 h, medição de 1 min atrás).
    const emDia = { ...srv, online: true, backup: { ...srv.backup, em: '2026-12-04T04:00:00.000Z' }, medicao: { em: '2026-12-04T05:59:00.000Z', desatualizada: false } };
    assert.equal(S.verificacoesDoServidor(emDia, null, null, agora).find((x) => x.nome === 'Backup').atencao, false);
    // A medição que chegou "em dia" envelhece com o painel aberto (a conta é com a hora da leitura).
    assert.equal(S.situacaoDoBackup(emDia, agora + 11 * 60_000).semNoticia, true);
  });

  await caso('EDGE-R1-58: a cópia que sumiu ou ficou vazia pede atenção, com a última cópia confirmada (ou nenhuma)', () => {
    const agora = Date.parse('2026-12-04T06:00:00.000Z');
    const medicao = { em: '2026-12-04T05:59:00.000Z', desatualizada: false };
    const sumiu = S.situacaoDoBackup({ instalado: true, backup: { ok: false, em: '2026-12-01T06:00:00.000Z', horas: 72, mb: 3, problema: 'ausente' }, medicao }, agora);
    assert.equal(sumiu.motivo, 'ausente');
    assert.equal(sumiu.em, '2026-12-01T06:00:00.000Z');
    assert.equal(sumiu.atencao, true);
    const vazia = S.situacaoDoBackup({ instalado: true, backup: { ok: false, em: null, horas: null, mb: null, problema: 'vazio' }, medicao }, agora);
    assert.deepEqual([vazia.motivo, vazia.em, vazia.horas], ['vazio', null, null]);
    assert.equal(S.situacaoDoBackup({ instalado: true, backup: null, medicao }, agora).motivo, 'nunca');
  });

  await caso('EDGE-R1-73: backup 4/12 02:00 UTC, referência 04:00 UTC — "ontem às 23:00" no fuso da loja, seja qual for o do navegador', () => {
    const agora = Date.parse('2026-12-04T04:00:00.000Z');
    assert.equal(S.quandoNaLoja('2026-12-04T02:00:00.000Z', 'America/Sao_Paulo', agora), 'ontem às 23:00');
    assert.equal(S.quandoNaLoja('2026-12-04T02:00:00.000Z', 'America/Manaus', agora), 'ontem às 22:00');
    assert.equal(S.quandoNaLoja('2026-12-04T03:30:00.000Z', 'America/Sao_Paulo', agora), 'hoje às 00:30');
    assert.equal(S.quandoNaLoja('2026-10-01T15:00:00.000Z', 'America/Sao_Paulo', agora), '01/10/2026');
    assert.equal(S.quandoNaLoja(null, 'America/Sao_Paulo', agora), null);
    // A tela usa a regra com o fuso que o servidor manda (nada de toLocaleTimeString no fuso do navegador).
    const pagina = fonte('app', 'servidor', 'page.tsx');
    const cartao = pagina.slice(pagina.indexOf('function SaudeServidor('), pagina.indexOf('function SuporteServidor()'));
    assert.match(cartao, /const fuso = fusoDaTela\(srv\.fuso\);/);
    // EDGE-R1-109 (PDF 345cb252): a referência é o instante ATUAL (`agoraMs`), não mais o da leitura.
    assert.match(cartao, /quandoNaLoja\(sit\.em, fuso, agoraMs\)/);
    assert.doesNotMatch(pagina, /function quandoBackup/);
    assert.doesNotMatch(cartao, /toLocale(Time|Date)?String\(/);
  });

  await caso('EDGE-R1-60: o cartão da saúde lê pela fonte do ambiente (no servidor da loja, a API local)', () => {
    const api = fonte('lib', 'api.ts');
    assert.match(api, /saudeDoServidor: \(\) => req\(ehEdge\(\) \? '\/edge\/saude' : '\/minha-loja\/servidor'\)/);
    const pagina = fonte('app', 'servidor', 'page.tsx');
    const cartao = pagina.slice(pagina.indexOf('function SaudeServidor('), pagina.indexOf('function SuporteServidor()'));
    assert.match(cartao, /\(\) => api\.saudeDoServidor\(\),/);
    assert.doesNotMatch(cartao, /api\.meuServidor\(\)/);
    // No próprio servidor, a medição velha fala de "medição", não de "notícia do servidor" (é ele quem responde).
    const sit = { medidoEm: '2026-12-01T07:00:00.000Z' };
    assert.match(S.textoSemNoticia(sit, 'America/Sao_Paulo', Date.parse('2026-12-04T06:00:00.000Z'), 'servidor_local'), /^Sem medição nova do servidor desde 01\/12 às 04:00 /);
  });

  await caso('EDGE-R2-10: o resultado da instalação anterior não encerra a nova', () => {
    const pedidoEm = '2026-11-29T13:00:00.000Z';
    // A tentativa vista andando (o desfecho dela vale) e a recém-pedida (ainda não vista).
    const andando = { tentativa: null, pedidoEm, antes: null, viuEmCurso: true };
    const pedida = { tentativa: null, pedidoEm, antes: null, viuEmCurso: false };
    const anterior = { fase: 'ok', ts: '2026-11-28T23:41:10.1234567-03:00' }; // o formato do PowerShell (Get-Date -Format o)
    assert.equal(S.situacaoDaTentativa(anterior, andando), 'aguardando');
    assert.equal(S.situacaoDaTentativa({ fase: 'erro', ts: '2026-11-29T09:59:50-03:00' }, andando), 'aguardando');
    assert.equal(S.situacaoDaTentativa(null, andando), 'aguardando');
    // O primeiro sinal desta tentativa (o PowerShell grava logo depois do pedido; folga para o arredondamento).
    assert.equal(S.situacaoDaTentativa({ fase: 'baixando', ts: '2026-11-29T10:00:00.5000000-03:00' }, pedida), 'em_curso');
    assert.equal(S.situacaoDaTentativa({ fase: 'instalando', ts: '2026-11-29T09:59:59-03:00' }, pedida), 'em_curso');
    assert.equal(S.situacaoDaTentativa({ fase: 'ok', ts: '2026-11-29T10:03:00-03:00' }, andando), 'ok');
    assert.equal(S.situacaoDaTentativa({ fase: 'erro', ts: '2026-11-29T10:03:00-03:00' }, andando), 'erro');
    // Acompanhando uma que já estava rodando (outra aba, agendamento): o desfecho dela vale.
    assert.equal(S.situacaoDaTentativa({ fase: 'ok', ts: '2026-11-29T10:03:00-03:00' }, S.ACOMPANHAR_A_QUE_RODA), 'ok');
    // A tela usa a regra no acompanhamento e nos botões (o `ok` antigo não destrava "Instalar agora").
    const pagina = fonte('app', 'servidor', 'page.tsx');
    // EDGE-R1-128 (PDF 345cb252): o passo do acompanhamento foi para `servidor-acompanhamento.ts` (`passoDaEspera`), com a mesma regra.
    assert.match(pagina, /passoDaEspera\(r, acompRef\.current, esperaRef\.current, Date\.now\(\)\)/);
    assert.match(fonte('lib', 'servidor-acompanhamento.ts'), /situacaoDaTentativa\(s\?\.progresso, a, s\?\.atual\)/);
    assert.match(pagina, /const ocupado = monitorando && sitAtual !== 'ok' && sitAtual !== 'erro';/);
    assert.match(pagina, /setAcomp\(doPedido\(r, antes, 'instalar'\)\)/);
    assert.match(pagina, /setAcomp\(doPedido\(r, antes, 'reverter'\)\)/);
  });

  // EDGE-R2-10 (rodada 3): (a) o `ok` da anterior gravado 1,5 s ANTES do pedido (dentro da folga de 2 s) e (b) o `ok` de um dia
  // antes com um servidor que não devolve a hora do pedido encerravam a nova. Agora: o id da tentativa dos dois lados; sem ele,
  // a leitura de antes e a TRANSIÇÃO NOVA (o desfecho só depois de a tentativa ser vista andando).
  await caso('EDGE-R2-10 (rodada 3): o desfecho da anterior, na folga ou sem a hora do pedido, não encerra a nova', () => {
    const pedidoEm = '2026-11-29T13:00:00.000Z';
    // (a) resultado gravado 1,5 s antes do pedido (dentro dos 2 s de folga)
    const naFolga = { fase: 'ok', ts: '2026-11-29T09:59:58.5000000-03:00' };
    const pedida = { tentativa: null, pedidoEm, antes: null, viuEmCurso: false };
    assert.equal(S.situacaoDaTentativa(naFolga, pedida), 'aguardando'); // antes: 'ok' — liberava "Instalar agora"
    // (b) servidor antigo (sem pedidoEm) e o `ok` de um dia antes, que a tela tinha na mão ao pedir
    const deOntem = { fase: 'ok', ts: '2026-11-28T10:00:00-03:00' };
    const semHora = { tentativa: null, pedidoEm: null, antes: deOntem, viuEmCurso: false };
    assert.equal(S.situacaoDaTentativa(deOntem, semHora), 'aguardando'); // antes: 'ok' no primeiro segundo
    // Mesmo sem a leitura de antes: o desfecho só vale depois da transição nova.
    assert.equal(S.situacaoDaTentativa(deOntem, { ...semHora, antes: null }), 'aguardando');
    // A transição: vista andando, o desfecho dela vale.
    assert.equal(S.situacaoDaTentativa({ fase: 'instalando', ts: '2026-11-29T10:00:05-03:00' }, semHora), 'em_curso');
    assert.equal(S.situacaoDaTentativa({ fase: 'ok', ts: '2026-11-29T10:02:00-03:00' }, { ...semHora, viuEmCurso: true }), 'ok');
    // Com o id da tentativa (servidor e script novos): só o progresso DELA vale — o de outra, nunca; o dela, na hora.
    const comId = { tentativa: 'T-nova', pedidoEm, antes: null, viuEmCurso: false };
    assert.equal(S.situacaoDaTentativa({ ...naFolga, tentativa: 'T-velha' }, comId), 'aguardando');
    assert.equal(S.situacaoDaTentativa({ fase: 'erro', ts: '2026-11-29T10:00:01-03:00', tentativa: 'T-nova' }, comId), 'erro');
    // A tela marca a transição e o pedido leva o que ela tinha na mão.
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.match(pagina, /if \(p\.viuEmCurso && !acompRef\.current\.viuEmCurso\) setAcomp\(\{ \.\.\.acompRef\.current, viuEmCurso: true \}\)/);
    assert.match(fonte('lib', 'servidor-acompanhamento.ts'), /const viuEmCurso = a\.viuEmCurso \|\| sit === 'em_curso';/);
    assert.match(pagina, /const antes = status\?\.progresso \?\? null;/);
  });

  // EDGE-R2-10 (parcial da rodada 3, corrigido na 4): o atualizador LEGADO (sem id) e uma queda de 60 s durante a instalação; ao
  // reconectar o servidor já dizia o desfecho NOVO; sem ter visto a fase do meio, a tela anunciava "não começou" em 90 s.
  await caso('EDGE-R2-10 (rodada 4): o desfecho novo visto só depois da queda vale (pela versão e pela hora); senão, indeterminado', () => {
    const pedidoEm = '2026-11-30T13:00:00.000Z';
    const pedida = { tentativa: 'T-1', pedidoEm, antes: { fase: 'ok', ts: '2026-11-29T10:00:00-03:00' }, viuEmCurso: false, versaoAntes: '1.30.16', tipo: 'instalar' };
    const okNovo = { fase: 'ok', ts: '2026-11-30T10:01:10.1234567-03:00' }; // gravado DEPOIS do pedido, sem o id (script antigo)
    assert.equal(S.situacaoDaTentativa(okNovo, pedida, '1.30.17'), 'ok'); // antes: 'aguardando' → "não começou" em 90 s
    assert.equal(S.situacaoDaTentativa(okNovo, pedida), 'ok'); // só pela hora (gravado depois do pedido)
    assert.equal(S.situacaoDaTentativa({ fase: 'erro', ts: '2026-11-30T10:01:10-03:00' }, pedida), 'erro');
    // Só pela versão (servidor que não devolve a hora): a versão mudou = começou e terminou.
    const semHora = { ...pedida, pedidoEm: null, tentativa: null };
    assert.equal(S.situacaoDaTentativa(okNovo, semHora, '1.30.17'), 'ok');
    assert.equal(S.situacaoDaTentativa(okNovo, semHora, '1.30.16'), 'aguardando'); // sem versão nova nem hora: a transição
    // O que a rodada 3 barrava continua barrado: o `ok` da anterior 1,5 s ANTES do pedido, com a versão igual.
    assert.equal(S.situacaoDaTentativa({ fase: 'ok', ts: '2026-11-30T09:59:58.5-03:00' }, { ...pedida, antes: null }, '1.30.16'), 'aguardando');
    // A reversão: a versão voltou.
    assert.equal(S.situacaoDaTentativa(null, { ...pedida, tipo: 'reverter' }, '1.30.15'), 'ok');
    // Sem sinal conclusivo: com a conexão caída durante a espera, indeterminado; sem queda, "não começou".
    assert.match(S.mensagemSemSinal(pedida, true), /^Não deu para confirmar como terminou a atualização/);
    assert.match(S.mensagemSemSinal({ ...pedida, tipo: 'reverter' }, false), /^A reversão não começou/);
    assert.match(S.mensagemSemSinal(S.ACOMPANHAR_A_QUE_RODA, false), /^A atualização não começou/);
    const pagina = fonte('app', 'servidor', 'page.tsx');
    // EDGE-R1-128: a queda e a mensagem sem sinal moram no passo puro (`passoDaEspera`); a página mostra a mensagem dele.
    const passo = fonte('lib', 'servidor-acompanhamento.ts');
    assert.match(passo, /\{ \.\.\.e, caiu: true, caidaAgora: true \}/);
    assert.match(passo, /if \(!e\.semResposta\) return mensagemSemSinal\(a, e\.caiu\);/);
    assert.match(pagina, /setMonitorando\(false\);\s*setMsg\(p\.mensagem\);/);
    assert.ok(!pagina.includes("setMsg('A atualização não começou"), 'a mensagem fixa de "não começou" voltou');
    assert.match(pagina, /versaoAntes: typeof status\?\.atual === 'string' \? status\.atual : null/);
    assert.match(pagina, /situacaoDaTentativa\(progresso, acomp, status\?\.atual\)/);
  });

  // EDGE-R4-03: o 409 de "outra acabou de ser pedida" traz a tentativa dela — a tela acompanha ESSA (não o `ok` da anterior).
  await caso('EDGE-R4-03: o 409 de outra instalação/reversão recém-pedida acompanha a tentativa dela (instalar e reverter)', () => {
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.match(pagina, /setAcomp\(d\?\.tentativa \? doPedido\(d, antes, d\?\.tipo === 'reverter' \? 'reverter' : 'instalar'\) : ACOMPANHAR_A_QUE_RODA\)/);
    assert.equal((pagina.match(/acompanharAOutra\(d, antes\)/g) ?? []).length, 2);
  });

  // EDGE-R4-07: a distribuição retirou a versão agendada; o horário ficava e outra versão era instalada por ele.
  await caso('EDGE-R4-07: a versão agendada que saiu do canal é avisada; o cancelar não depende de versão disponível', () => {
    assert.equal(S.avisoDoAgendamento(null), null);
    assert.equal(S.avisoDoAgendamento({ agendadaPara: 'x', agendadaVersao: '1.0.1', disponivel: true, ultima: '1.0.1' }), null);
    assert.match(S.avisoDoAgendamento({ agendadaPara: 'x', agendadaVersao: '1.0.1', disponivel: false, ultima: null }), /A versão 1\.0\.1 não está mais disponível/);
    assert.match(S.avisoDoAgendamento({ agendadaPara: 'x', agendadaVersao: '1.0.1', disponivel: true, ultima: '1.0.2' }), /a disponível agora é a 1\.0\.2/);
    assert.equal(S.avisoDoAgendamento({ agendadaPara: 'x', agendadaVersao: null, disponivel: false }), null); // agendamento antigo
    const pagina = fonte('app', 'servidor', 'page.tsx');
    // O botão fica com o agendamento, haja ou não versão disponível (o servidor processa o cancelamento antes de exigir versão).
    assert.match(pagina, /\{status\?\.agendadaPara && \(/);
    assert.match(pagina, /api\.edgeAplicarAtualizacao\(\{ agendarPara: null \}\)/);
    assert.match(pagina, /const avisoAgenda = avisoDoAgendamento\(status\);/);
    assert.match(pagina, /\{avisoAgenda && \(/);
  });

  // EDGE-R3-07: o agendamento lido e mostrado no fuso DA LOJA (Manaus), não no do navegador (São Paulo).
  await caso('EDGE-R3-07: o horário do agendamento é o da loja, com o fuso escrito', () => {
    assert.equal(S.fusoDaTela('America/Manaus'), 'America/Manaus');
    assert.equal(S.fusoDaTela(undefined), 'America/Sao_Paulo'); // servidor antigo
    assert.equal(S.fusoDaTela('Fuso/Inexistente'), 'America/Sao_Paulo');
    assert.equal(S.nomeDoFuso('America/Manaus'), 'horário de Manaus');
    assert.equal(S.nomeDoFuso('America/Sao_Paulo'), 'horário de São Paulo');
    assert.equal(S.nomeDoFuso('America/Porto_Velho'), 'horário de Porto Velho');
    // 08:00Z = 04:00 em Manaus (UTC−4) e 05:00 em São Paulo (UTC−3): a confirmação diz o da loja.
    assert.equal(S.horaNaLoja('2026-11-30T08:00:00.000Z', 'America/Manaus'), '30/11, 04:00');
    // O valor inicial do campo: 23h30 de hoje NA LOJA — às 00h30Z de 01/12 (20h30 em Manaus, 21h30 em SP) é 30/11 nos dois.
    assert.equal(S.proximoHorarioNaLoja(Date.parse('2026-12-01T00:30:00Z'), 'America/Manaus', 23, 30), '2026-11-30T23:30');
    // Às 04h00Z de 01/12 (00h00 em Manaus): já é 01/12 lá.
    assert.equal(S.proximoHorarioNaLoja(Date.parse('2026-12-01T04:00:00Z'), 'America/Manaus', 23, 30), '2026-12-01T23:30');
    // 23h45 na loja: o 23h30 de hoje já passou → amanhã.
    assert.equal(S.proximoHorarioNaLoja(Date.parse('2026-12-01T03:45:00Z'), 'America/Manaus', 23, 30), '2026-12-01T23:30');
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.match(pagina, /api\.edgeAplicarAtualizacao\(\{ agendarPara: horaAgenda \}\)/); // o horário de parede, sem fuso
    assert.ok(!/paraIso\(|hojeAs\(|formatarHora\(/.test(pagina), 'a conta no fuso do navegador voltou');
    assert.match(pagina, /Instalar em \(\{nomeDoFuso\(fuso\)\}\)/);
    assert.match(pagina, /\{horaNaLoja\(status\.agendadaPara, fuso\)\}<\/strong> \(\{nomeDoFuso\(fuso\)\}\)/);
  });

  // EDGE-R3-08: a presença atrasada (a 1ª, pendente além do intervalo) chegava depois da 2ª, que já informava a recuperação,
  // e a faixa voltava a "sem conexão com a nuvem". Agora só a resposta da MAIS NOVA vale, e cada uma tem prazo.
  await caso('EDGE-R3-08: a resposta de presença de um ciclo anterior não volta a mostrar a falha', async () => {
    const pendentes = [];
    const aplicadas = [];
    const presenca = C.presencaQueSoAplicaAMaisNova(
      () => new Promise((ok) => pendentes.push(ok)),
      (r) => aplicadas.push(r),
      5000,
    );
    const primeira = presenca(); // fica pendente
    const segunda = presenca(); // começa com a 1ª ainda pendente
    pendentes[1]({ nuvem: { semConexaoDesde: null } }); // a 2ª: a nuvem voltou
    assert.equal(await segunda, true);
    pendentes[0]({ nuvem: { semConexaoDesde: '2026-11-30T12:00:00Z' } }); // a 1ª chega DEPOIS
    assert.equal(await primeira, false); // descartada
    assert.deepEqual(aplicadas, [{ nuvem: { semConexaoDesde: null } }]); // antes: a falha de volta por último
    // O prazo: a chamada que não volta é "sem resposta" (nada aplicado).
    const presa = C.presencaQueSoAplicaAMaisNova(() => new Promise(() => {}), (r) => aplicadas.push(r), 30);
    assert.equal(await presa(), false);
    await assert.rejects(C.comPrazo(new Promise(() => {}), 20), /sem resposta em 20 ms/);
    assert.equal(await C.comPrazo(Promise.resolve(7), 20), 7);
    const conexao = fonte('lib', 'conexao-servidor.ts');
    assert.match(conexao, /const presenca = presencaQueSoAplicaAMaisNova\(/);
    assert.ok(!/const r: any = await api\.edgePresenca\(\);/.test(conexao), 'a presença sem prazo e sem a mais nova voltou');
  });

  await caso('EDGE-R2-15: leitura que falhou não é "nenhum servidor instalado"', () => {
    assert.equal(S.textoDoResumo(null), 'Conferindo o servidor…');
    assert.equal(S.textoDoResumo({ lista: [], naoLidas: [] }), 'Nenhum servidor local instalado nesta empresa.');
    const falhou = S.textoDoResumo({ lista: [], naoLidas: ['saúde do servidor', 'atualização', 'restauração'] });
    assert.ok(!/Nenhum servidor/.test(falhou), falhou);
    assert.match(falhou, /^Não deu para conferir o servidor agora/);
    const parcial = S.textoDoResumo({ lista: [{ nome: 'Versão do servidor', cartao: 'atualizacao', atencao: false }], naoLidas: ['saúde do servidor'] });
    assert.match(parcial, /1 de 1 verificações em dia · não deu para ler: saúde do servidor/);
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.ok(!pagina.includes(".catch(() => null),\n        NO_EDGE ? api.edgeAtualizacaoStatus()"), 'a falha da leitura não pode virar null calada');
    assert.match(pagina, /\{textoDoResumo\(resumo\)\}/);
    assert.match(pagina, /onClick=\{tentarDeNovo\}>Tentar de novo/);
  });

  // ===== O PAINEL DO SERVIDOR — auditoria do Edge, rodada 1 do prompt único (04/12/2026), frente F =====
  // `servidor-painel.ts` importa o `soAMaisNova` (`leitura-mais-nova.ts`): os dois vão transpilados para a pasta do teste.
  await carregar(join(src, 'lib', 'leitura-mais-nova.ts'), 'leitura-mais-nova.mjs');
  const P = await (async () => {
    const js = ts
      .transpileModule(readFileSync(join(src, 'lib', 'servidor-painel.ts'), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
      })
      .outputText.replace("from './leitura-mais-nova'", "from './leitura-mais-nova.mjs'");
    writeFileSync(join(tmp, 'servidor-painel.mjs'), js);
    return import(pathToFileURL(join(tmp, 'servidor-painel.mjs')).href);
  })();

  await caso('EDGE-R1-61: com a leitura do estado falhando, "Restaurar agora" fica travado (não li ≠ parada)', () => {
    assert.deepEqual(P.situacaoDaRestauracao(null, true), { liberada: false, rotulo: 'Restaurar agora' }); // a falha
    assert.deepEqual(P.situacaoDaRestauracao(null, false), { liberada: false, rotulo: 'Conferindo…' }); // ainda não veio
    // O que a API antiga devolvia na falha ("parada") só libera com os dois campos lidos; a nova decide em `livre`.
    assert.equal(P.situacaoDaRestauracao({ solicitado: false, restaurando: false, livre: true }, false).liberada, true);
    assert.equal(P.situacaoDaRestauracao({ solicitado: false, restaurando: false, livre: false }, false).liberada, false);
    assert.equal(P.situacaoDaRestauracao({ solicitado: false, restaurando: false }, false).liberada, true); // servidor antigo
    assert.equal(P.situacaoDaRestauracao({}, false).liberada, false); // campos que não vieram
    assert.deepEqual(P.situacaoDaRestauracao({ restaurando: true, solicitado: false }, false), { liberada: false, rotulo: 'Restaurando…' });
    assert.deepEqual(P.situacaoDaRestauracao({ restaurando: false, solicitado: true }, false), { liberada: false, rotulo: 'Na fila…' });
    assert.deepEqual(P.situacaoDaRestauracao({ restaurando: false, solicitado: false, livre: true }, false, true), { liberada: false, rotulo: 'Iniciando…' });
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.match(pagina, /const sit = situacaoDaRestauracao\(status, naoLido, enviando\);/);
    assert.match(pagina, /onClick=\{\(\) => setConfirmando\(true\)\} disabled=\{!sit\.liberada\}/);
    assert.match(pagina, /setStatus\(null\);\s*setNaoLido\(true\);/);
    assert.ok(!pagina.includes('disabled={enviando || emAndamento}'), 'o botão liberado pela leitura que falhou voltou');
  });

  await caso('EDGE-R1-62: a resposta antiga ("em andamento") que chega depois da nova ("concluído") não volta a tela', async () => {
    const pintadas = [];
    const falhas = [];
    const soltar = [];
    const leitura = P.leituraDoCartao(
      () => new Promise((ok, falha) => soltar.push({ ok, falha })),
      (v) => pintadas.push(v),
      (e) => falhas.push(e),
    );
    // Duas consultas simultâneas: a mais nova (concluído) volta ANTES; a mais antiga (em andamento), DEPOIS.
    const antiga = leitura();
    const nova = leitura();
    soltar[1].ok({ fase: 'ok' });
    assert.deepEqual(await nova, { tipo: 'lida', valor: { fase: 'ok' } });
    soltar[0].ok({ fase: 'instalando' });
    assert.deepEqual(await antiga, { tipo: 'descartada' });
    assert.deepEqual(pintadas, [{ fase: 'ok' }]); // antes: [ok, instalando] — de concluído para em andamento
    // Nos erros: o erro de uma antiga que volta depois da nova não pinta "reconectando".
    const a2 = leitura();
    const n2 = leitura();
    soltar[3].ok({ fase: 'ok' });
    await n2;
    soltar[2].falha(new Error('caiu'));
    assert.deepEqual(await a2, { tipo: 'descartada' });
    assert.deepEqual(falhas, []);
    // Depois de um comando: a leitura que saiu antes dele não pinta nada.
    const antesDoComando = leitura();
    leitura.invalidar();
    soltar[4].ok({ fase: 'velha' });
    assert.deepEqual(await antesDoComando, { tipo: 'descartada' });
    // A falha da mais nova vale (não li).
    const ultima = leitura();
    soltar[5].falha(new Error('sem rede'));
    assert.equal((await ultima).tipo, 'falhou');
    assert.equal(falhas.length, 1);
    // O relógio do acompanhamento não começa outra com uma em voo (senão, devagar, todas seriam descartadas).
    let chamadas = 0;
    const lenta = P.leituraDoCartao(() => { chamadas++; return new Promise(() => {}); }, () => {}, () => {}, 30);
    const primeira = lenta({ seLivre: true });
    assert.deepEqual(await lenta({ seLivre: true }), { tipo: 'descartada' });
    assert.equal(chamadas, 1);
    assert.equal((await primeira).tipo, 'falhou'); // e a pendurada vira falha no prazo
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.equal((pagina.match(/leituraDoCartao\(/g) ?? []).length, 3); // restauração, atualização e saúde
    assert.match(pagina, /const r = await carregar\(\{ seLivre: true \}\);\s*if \(r\.tipo === 'descartada'\) return;/);
    assert.ok((pagina.match(/depoisDoComando\(\);/g) ?? []).length >= 5, 'algum comando da atualização sem descartar a leitura de antes');
    assert.match(pagina, /ler\.invalidar\(\); \/\/ a leitura que saiu antes do pedido/);
    assert.ok(!/setStatus\(await api\.edgeRestaurarStatus\(\)\)/.test(pagina), 'a leitura sem a mais nova voltou');
  });

  await caso('EDGE-R1-63: resumo e filtro pela MESMA leitura do cartão — a ida para erro e a volta', () => {
    const esperadas = S.leiturasDoResumo(true, true);
    assert.deepEqual(esperadas, ['saude', 'atualizacao', 'restauracao']);
    const saude = { ok: true, valor: { instalado: true, online: true, backup: { ok: true, horas: 2 }, discoLivreMb: 50000 } };
    const atualizacao = { ok: true, valor: { disponivel: false, versaoAtualRecolhida: false, progresso: null } };
    const restOk = { ok: true, valor: { solicitado: false, restaurando: false, livre: true, erro: null } };
    const restErro = { ok: true, valor: { solicitado: false, restaurando: false, livre: true, erro: 'could not extend file: No space left on device' } };
    const atencao = (r) => r.lista.filter((v) => v.atencao).map((v) => v.cartao); // o filtro "Pede atenção" da página
    // Abriu com as 5 verificações normais.
    const abriu = S.resumoDasLeituras({ saude, atualizacao, restauracao: restOk }, esperadas);
    assert.equal(S.textoDoResumo(abriu), '5 de 5 verificações em dia');
    // O intervalo seguinte do cartão (10 s): a restauração falhou por disco cheio — o topo e o filtro acompanham.
    const falhou = S.resumoDasLeituras({ saude, atualizacao, restauracao: restErro }, esperadas);
    assert.equal(S.textoDoResumo(falhou), '4 de 5 verificações em dia · pede atenção: Restauração'); // antes: 5 de 5
    assert.deepEqual(atencao(falhou), ['restaurar']); // antes: o filtro escondia o cartão
    // E a volta.
    assert.equal(S.textoDoResumo(S.resumoDasLeituras({ saude, atualizacao, restauracao: restOk }, esperadas)), '5 de 5 verificações em dia');
    // A leitura do cartão que falhou entra em "não deu para ler"; faltando uma esperada, ainda "Conferindo".
    assert.match(S.textoDoResumo(S.resumoDasLeituras({ saude, atualizacao, restauracao: { ok: false } }, esperadas)), /não deu para ler: restauração/);
    assert.equal(S.resumoDasLeituras({ saude, atualizacao }, esperadas), null);
    // Quem não é presidente: a restauração não entra (nem lida pelo cartão).
    assert.deepEqual(S.leiturasDoResumo(true, false), ['saude', 'atualizacao']);
    assert.deepEqual(S.leiturasDoResumo(false, true), ['saude']);
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.match(pagina, /resumoDasLeituras\(leituras, leiturasDoResumo\(NO_EDGE, presidente\)\)/);
    assert.match(pagina, /<RestaurarServidor aoLer=\{\(l\) => relatar\('restauracao', l\)\} vez=\{vez\} \/>/);
    assert.match(pagina, /<AtualizacaoServidor aoLer=\{\(l\) => relatar\('atualizacao', l\)\} vez=\{vez\} \/>/);
    assert.equal((pagina.match(/api\.edgeRestaurarStatus\(\)/g) ?? []).length, 1, 'o topo voltou a ler a restauração por conta própria');
    assert.equal((pagina.match(/api\.edgeAtualizacaoStatus\(\)/g) ?? []).length, 1, 'o topo voltou a ler a atualização por conta própria');
    // A saúde também (integração das frentes E e F): o cartão relata a leitura dele — no servidor da loja, a API local; o topo
    // lendo `meuServidor` por conta própria dava 404 no edge ("não deu para ler: saúde do servidor") com o cartão certo.
    assert.match(pagina, /<SaudeServidor aoLer=\{\(l\) => relatar\('saude', l\)\} vez=\{vez\} \/>/);
    assert.equal((pagina.match(/api\.saudeDoServidor\(\)/g) ?? []).length, 1, 'o topo voltou a ler a saúde por conta própria');
    const topo = pagina.slice(pagina.indexOf('function useVerificacoes('), pagina.indexOf('export default function ServidorPage'));
    assert.doesNotMatch(topo, /api\.(meuServidor|saudeDoServidor)\(\)/);
    assert.match(pagina, /aoLerRef\.current\?\.\(\{ ok: true, valor: s \}\)/);
  });

  await caso('EDGE-R1-67: a mensagem do envio diz o tamanho que saiu, os cortados e os que ficaram de fora', () => {
    assert.equal(
      P.textoDoEnvioDeLogs({ ok: true, tamanho: 7950, arquivos: ['regem-api.log', 'regem-sync.log'], cortados: ['regem-api.log'], omitidos: [] }),
      'Log recente enviado para o suporte ✅ — 7.950 caracteres de 2 arquivos. Só o trecho mais recente de: regem-api.log.',
    );
    assert.match(P.textoDoEnvioDeLogs({ ok: true, tamanho: 30, arquivos: ['a.log'], cortados: [], omitidos: ['b.log (vazio)'] }), /de 1 arquivo\. Ficaram de fora: b\.log \(vazio\)\./);
    assert.equal(P.textoDoEnvioDeLogs({ ok: true, tamanho: 10067 }), 'Log recente enviado para o suporte. ✅'); // servidor antigo
    assert.match(P.textoDoEnvioDeLogs({ ok: false, erro: 'a nuvem respondeu HTTP 401' }), /^Não consegui enviar o log agora \(a nuvem respondeu HTTP 401\)/);
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.match(pagina, /setMsg\(textoDoEnvioDeLogs\(r\)\);/);
  });

  await caso('EDGE-R1-68: a consulta do autenticador que falha é "não li" com "Tentar de novo", não "instale o servidor"', () => {
    assert.equal(P.estadoDoAutenticador(false, 'Sem conexão com o servidor.', null), 'nao_li'); // antes: "Instale o servidor"
    assert.equal(P.estadoDoAutenticador(false, '', { instalado: false }), 'sem_servidor');
    assert.equal(P.estadoDoAutenticador(false, '', { instalado: true }), 'pronto');
    assert.equal(P.estadoDoAutenticador(true, 'x', null), 'carregando');
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.match(pagina, /const estado = estadoDoAutenticador\(carregando, erro, srv\);/);
    assert.match(pagina, /estado === 'nao_li' \? \([\s\S]{0,400}Não deu para ver o servidor da loja agora\.[\s\S]{0,200}onClick=\{tentarDeNovo\}>Tentar de novo/);
    assert.match(pagina, /estado === 'sem_servidor' \? \([\s\S]{0,300}Instale o servidor local primeiro/);
    assert.ok(!pagina.includes('try { setSrv(await api.meuServidor()); } catch { setSrv(null); }'), 'a falha calada voltou');
  });

  await caso('EDGE-R2-16: "Testar agora" no meio de uma medição recebe o resultado dela', async () => {
    let chamadas = 0;
    let soltar;
    const medir = C.umaPorVez(() => {
      chamadas++;
      return new Promise((ok) => (soltar = ok));
    });
    const automatica = medir(); // o ping de 8 s em curso
    const doBotao = medir(); // "Testar agora" antes de ela terminar
    assert.equal(chamadas, 1);
    assert.equal(doBotao, automatica);
    soltar({ ok: false, ms: null }); // a medição em curso termina SEM resposta
    assert.deepEqual(await doBotao, { ok: false, ms: null }); // o botão diz "Não respondeu", não "14 ms"
    medir();
    assert.equal(chamadas, 2); // terminada a medição, a próxima mede de novo
    const conexao = fonte('lib', 'conexao-servidor.ts');
    assert.match(conexao, /const medir = umaPorVez\(/);
    assert.ok(!/if \(medindo\) return/.test(conexao), 'o atalho que devolvia o estado antigo voltou');
  });

  await caso('EDGE-R2-17: dispensar vale só para aquela queda', () => {
    const caiu1 = { fase: 'caiu', semRespostaDesde: 1000 };
    assert.equal(C.avisoDeQuedaVisivel(caiu1, null), true);
    assert.equal(C.avisoDeQuedaVisivel(caiu1, 1000), false); // dispensada
    assert.equal(C.avisoDeQuedaVisivel({ fase: 'ok', semRespostaDesde: null }, 1000), false); // voltou
    assert.equal(C.avisoDeQuedaVisivel({ fase: 'caiu', semRespostaDesde: 9000 }, 1000), true); // caiu de novo: avisa
    const aviso = fonte('components', 'ui', 'servidor-offline-aviso.tsx');
    assert.match(aviso, /avisoDeQuedaVisivel\(conexao, dispensadaDe\)/);
    assert.match(aviso, /setDispensadaDe\(conexao\.semRespostaDesde\)/);
    assert.ok(!aviso.includes('setDispensado(true)'));
  });

  await caso('EDGE-R2-14: o console da distribuição também não pinta "disco 0 MB" sem medição', () => {
    const dist = fonte('app', 'distribuicao', 'page.tsx');
    assert.match(dist, /const disco = discoMedido\(l\?\.discoLivreMb\);/);
    assert.ok(!dist.includes('Number(l?.discoLivreMb)'));
    const pagina = fonte('app', 'servidor', 'page.tsx');
    assert.ok(!pagina.includes('Number(srv.discoLivreMb)'));
  });

  // ===== O SERVICE WORKER DO QUIOSQUE (public/sw.js) — auditoria do edge, rodada 4 =====
  // Roda o sw.js de verdade em Node com CacheStorage e fetch falsos (scripts/sw-quiosque-falso.mjs). `SW_DO_TESTE` = outro
  // sw.js (ex.: o antigo, para provar que reprova nele).
  const SWF = await import(pathToFileURL(join(aqui, 'sw-quiosque-falso.mjs')).href);
  const fonteSW = readFileSync(process.env.SW_DO_TESTE || join(aqui, '..', 'public', 'sw.js'), 'utf8');
  const semRede = () => {
    throw new TypeError('Failed to fetch');
  };

  await caso('EDGE-R4-04: o 502 do reinício do Next não troca a cópia offline do KDS (nem a navegação, nem o revalidador)', async () => {
    const kds = SWF.pedido('/kds', { navegacao: true });
    const app = SWF.pedido('/_next/static/chunks/app-kds.js', { destino: 'script' });
    // 1) O KDS aberto com o servidor no ar: o HTML e o JS ficam guardados.
    const sw = SWF.carregarSW(fonteSW, (req) => (req.url.endsWith('.js') ? SWF.js('js v1') : SWF.html('KDS v1')));
    assert.match(await SWF.texto(await SWF.buscar(sw, kds)), /KDS v1/);
    assert.equal(await SWF.texto(await SWF.buscar(sw, app)), 'js v1');
    // 2) Reinício breve do Next: o proxy da loja aceita e responde 502 "App iniciando…".
    sw.rede = () => SWF.proxy502();
    const navNoReinicio = await SWF.buscar(sw, kds);
    assert.equal(navNoReinicio.status, 200, 'a navegação entregou o 502 em vez da cópia boa');
    assert.match(await SWF.texto(navNoReinicio), /KDS v1/);
    assert.equal(await SWF.texto(await SWF.buscar(sw, app)), 'js v1'); // e o revalidador recebeu o 502 em segundo plano
    // 3) A queda seguinte (sem rede): as DUAS leituras ainda são as cópias boas (antes: as duas devolviam o 502).
    sw.rede = semRede;
    const navSemRede = await SWF.buscar(sw, kds);
    assert.equal(navSemRede.status, 200);
    assert.match(await SWF.texto(navSemRede), /KDS v1/);
    const jsSemRede = await SWF.buscar(sw, app);
    assert.equal(jsSemRede.status, 200);
    assert.equal(await SWF.texto(jsSemRede), 'js v1');
    // 4) De volta no ar com a versão nova: a rede primeiro, e a cópia acompanha.
    sw.rede = (req) => (req.url.endsWith('.js') ? SWF.js('js v2') : SWF.html('KDS v2'));
    assert.match(await SWF.texto(await SWF.buscar(sw, kds)), /KDS v2/);
    await SWF.buscar(sw, app); // revalida em segundo plano
    sw.rede = semRede;
    assert.match(await SWF.texto(await SWF.buscar(sw, kds)), /KDS v2/);
    assert.equal(await SWF.texto(await SWF.buscar(sw, app)), 'js v2');
  });

  await caso('EDGE-R4-04: só resposta válida vira cópia; a ruim que a versão anterior gravou sai ao ativar', async () => {
    // 404 da navegação: a resposta de verdade, sem guardar; o estático sem cópia com 502 também não fica guardado.
    const sw = SWF.carregarSW(fonteSW, (req) => (req.url.endsWith('.js') ? SWF.proxy502() : SWF.html('Não encontrada', 404)));
    const r404 = await SWF.buscar(sw, SWF.pedido('/kds/nada', { navegacao: true }));
    assert.equal(r404.status, 404);
    assert.equal((await SWF.buscar(sw, SWF.pedido('/_next/static/x.js', { destino: 'script' }))).status, 502);
    const guardados = [...(sw.armazem.get('regem-shell-v1')?.keys() ?? [])];
    assert.deepEqual(guardados, [], `guardou resposta ruim: ${guardados.join(', ')}`);
    // Uma página no lugar de um script (200 text/html) não vira a cópia do script.
    sw.rede = () => SWF.html('página de erro');
    await SWF.buscar(sw, SWF.pedido('/_next/static/y.js', { destino: 'script' }));
    assert.equal(sw.armazem.get('regem-shell-v1')?.size ?? 0, 0);
    // O cache envenenado pela versão anterior (o 502 gravado no lugar do HTML e do JS): sai na ativação; a cópia boa fica.
    const armazem = new Map([
      [
        'regem-shell-v1',
        new Map([
          [`${SWF.ORIGEM}/kds`, { req: SWF.pedido('/kds', { navegacao: true }), res: SWF.proxy502() }],
          [`${SWF.ORIGEM}/_next/static/a.js`, { req: SWF.pedido('/_next/static/a.js', { destino: 'script' }), res: SWF.proxy502() }],
          [`${SWF.ORIGEM}/terminal/ponto`, { req: SWF.pedido('/terminal/ponto', { navegacao: true }), res: SWF.html('Ponto v1') }],
        ]),
      ],
    ]);
    const novo = SWF.carregarSW(fonteSW, semRede, armazem);
    await SWF.ativar(novo);
    assert.deepEqual([...armazem.get('regem-shell-v1').keys()], [`${SWF.ORIGEM}/terminal/ponto`]);
  });

  await caso('EDGE-R4-10: sem rede, o Ponto nunca abre o KDS (nem o inverso); sem cópia da tela, a página neutra diz qual', async () => {
    // Só o KDS guardado: o Ponto sem rede não é o HTML do KDS.
    const soKds = SWF.carregarSW(fonteSW, () => SWF.html('KDS v1'));
    await SWF.buscar(soKds, SWF.pedido('/kds', { navegacao: true }));
    soKds.rede = semRede;
    const ponto = await SWF.buscar(soKds, SWF.pedido('/terminal/ponto', { navegacao: true }));
    const tPonto = await SWF.texto(ponto);
    assert.ok(!/KDS v1/.test(tPonto), 'abrir o Ponto sem rede mostrou o KDS');
    assert.equal(ponto.status, 503);
    assert.match(ponto.headers.get('content-type'), /text\/html/);
    assert.match(tPonto, /Este aparelho está sem conexão com o servidor da loja/);
    assert.match(tPonto, /Não há cópia de o terminal de ponto guardada/);
    assert.match(tPonto, /location\.reload\(\)/); // fica no mesmo endereço e tenta de novo
    // A página neutra nunca vira cópia offline.
    assert.deepEqual([...soKds.armazem.get('regem-shell-v1').keys()], [`${SWF.ORIGEM}/kds`]);
    // O KDS de alertas (outra tela) também não abre o KDS da cozinha.
    assert.ok(!/KDS v1/.test(await SWF.texto(await SWF.buscar(soKds, SWF.pedido('/kds/alertas', { navegacao: true })))));
    // A MESMA tela com outro parâmetro abre a cópia dela.
    assert.match(await SWF.texto(await SWF.buscar(soKds, SWF.pedido('/kds?estacao=chapa', { navegacao: true }))), /KDS v1/);
    // O inverso: só o Ponto guardado, o KDS sem rede não é o Ponto.
    const soPonto = SWF.carregarSW(fonteSW, () => SWF.html('Ponto v1'));
    await SWF.buscar(soPonto, SWF.pedido('/terminal/ponto', { navegacao: true }));
    soPonto.rede = semRede;
    const kds = await SWF.buscar(soPonto, SWF.pedido('/kds', { navegacao: true }));
    const tKds = await SWF.texto(kds);
    assert.ok(!/Ponto v1/.test(tKds), 'abrir o KDS sem rede mostrou o Ponto');
    assert.match(tKds, /Não há cópia de o KDS da cozinha guardada/);
    // Servidor reiniciando (502) sem cópia: a página neutra diz isso (com a nova tentativa), não o texto cru do proxy.
    soPonto.rede = () => SWF.proxy502();
    const reiniciando = await SWF.texto(await SWF.buscar(soPonto, SWF.pedido('/kds', { navegacao: true })));
    assert.match(reiniciando, /O servidor da loja está reiniciando o app/);
    // O caminho entra escapado na página.
    soPonto.rede = semRede;
    const estranho = await SWF.texto(await SWF.buscar(soPonto, SWF.pedido('/x"><img src=y>', { navegacao: true })));
    assert.ok(!estranho.includes('<img src=y>'));
  });

  // ===== EDGE-R5-13 (rodada 5): a primeira visita guarda a tela e os recursos dela =====
  const G = await carregar(join(src, 'components', 'pwa', 'guardar-tela-offline.ts'), 'guardar-tela-offline.mjs');
  const paginaKds =
    '<!doctype html><html><head><link rel="stylesheet" href="/_next/static/css/kds.css">' +
    '<link rel="manifest" href="/kds.webmanifest"><script src="/_next/static/chunks/app-kds.js?dpl=v1&amp;x=1" async></script>' +
    '</head><body>KDS v1 <a href="/painel">painel</a></body></html>';
  const css = (t) => new Response(t, { status: 200, headers: { 'content-type': 'text/css' } });
  const redeDoKds = (falhaJs = false) => (req) => {
    const u = new URL(req.url);
    if (u.pathname.endsWith('.js')) return falhaJs ? SWF.proxy502() : SWF.js(`js ${u.pathname}${u.search}`);
    if (u.pathname.endsWith('.css')) return css('body{}');
    if (u.pathname.endsWith('.webmanifest')) return new Response('{}', { status: 200, headers: { 'content-type': 'application/manifest+json' } });
    return new Response(paginaKds, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  };
  // O que a página carregou (a medição de recursos do navegador): um bloco do Next carregado depois e a API (outra origem).
  const medicao = {
    getEntriesByType: () => [
      { name: `${SWF.ORIGEM}/_next/static/chunks/webpack-carregado-depois.js` },
      { name: 'https://api.dmsregem.com/api/v1/kds/fila' },
      { name: `${SWF.ORIGEM}/api/v1/qualquer.js` },
    ],
  };

  await caso('EDGE-R5-13: perfil limpo — a 1ª visita (antes do worker) fica guardada; sem rede, o KDS abre com os scripts dele', async () => {
    const sw = SWF.carregarSW(fonteSW, redeDoKds());
    // O navegador baixou o HTML e o JS ANTES de o worker existir: nada passou por ele. Agora ele ativa (cache vazio).
    await SWF.ativar(sw);
    assert.equal(sw.armazem.get('regem-shell-v1')?.size ?? 0, 0);
    // A tela, já com o worker ativo, pede que ele guarde a página aberta e os recursos dela.
    const recursos = G.recursosDaPagina(null, medicao, SWF.ORIGEM);
    assert.deepEqual(recursos, ['/_next/static/chunks/webpack-carregado-depois.js']); // nunca a API (nem a de outra origem)
    const r = await G.guardarTelaOffline(SWF.navegadorFalso(sw), `${SWF.ORIGEM}/kds#topo`, recursos, 2000);
    await sw.esperas;
    // Sem LAN e sem cache HTTP (antes: o cache do worker estava VAZIO e a abertura falhava).
    sw.rede = semRede;
    const nav = await SWF.buscar(sw, SWF.pedido('/kds', { navegacao: true }));
    assert.equal(nav.status, 200, 'sem rede, a primeira visita não abriu offline');
    assert.match(await SWF.texto(nav), /KDS v1/);
    const js = await SWF.buscar(sw, SWF.pedido('/_next/static/chunks/app-kds.js?dpl=v1&x=1', { destino: 'script' }));
    assert.equal(await SWF.texto(js), 'js /_next/static/chunks/app-kds.js?dpl=v1&x=1');
    assert.equal(await SWF.texto(await SWF.buscar(sw, SWF.pedido('/_next/static/css/kds.css', { destino: 'style' }))), 'body{}');
    assert.match(await SWF.texto(await SWF.buscar(sw, SWF.pedido('/_next/static/chunks/webpack-carregado-depois.js', { destino: 'script' }))), /webpack/);
    // "Offline disponível" só com o conjunto conferido.
    assert.equal(r.ok, true);
    assert.equal(r.tela, '/kds');
    assert.deepEqual(r.faltam, []);
    // O worker nunca foi à API nem guardou link de outra tela.
    assert.ok(!sw.buscas.some((u) => u.includes('/api/')), `foi à API: ${sw.buscas.join(', ')}`);
    assert.ok(![...sw.armazem.get('regem-shell-v1').keys()].some((k) => k.endsWith('/painel')));
  });

  await caso('EDGE-R5-13: o que falhou na 1ª vez fica em "faltam" (sem guardar o erro) e o pedido seguinte completa o conjunto', async () => {
    const sw = SWF.carregarSW(fonteSW, redeDoKds(true)); // o Next reiniciando: o JS responde 502
    await SWF.ativar(sw);
    const r1 = await G.guardarTelaOffline(SWF.navegadorFalso(sw), `${SWF.ORIGEM}/kds`, [], 2000);
    await sw.esperas;
    assert.equal(r1.ok, false);
    assert.deepEqual(r1.faltam, ['/_next/static/chunks/app-kds.js?dpl=v1&x=1']);
    assert.ok(![...sw.armazem.get('regem-shell-v1').keys()].some((k) => k.includes('app-kds.js')), 'guardou o 502 no lugar do JS');
    // A nova tentativa (o componente repete) com o servidor de volta: só o que faltava volta à rede.
    sw.rede = redeDoKds();
    const antes = sw.buscas.length;
    const r2 = await G.guardarTelaOffline(SWF.navegadorFalso(sw), `${SWF.ORIGEM}/kds`, [], 2000);
    await sw.esperas;
    assert.equal(r2.ok, true);
    assert.deepEqual(sw.buscas.slice(antes), [`${SWF.ORIGEM}/_next/static/chunks/app-kds.js?dpl=v1&x=1`]);
    sw.rede = semRede;
    assert.equal(await SWF.texto(await SWF.buscar(sw, SWF.pedido('/_next/static/chunks/app-kds.js?dpl=v1&x=1', { destino: 'script' }))), 'js /_next/static/chunks/app-kds.js?dpl=v1&x=1');
    // Página que não é HTML válido (erro da origem) nunca vira a cópia da tela.
    const ruim = SWF.carregarSW(fonteSW, () => SWF.proxy502());
    await SWF.ativar(ruim);
    const r3 = await G.guardarTelaOffline(SWF.navegadorFalso(ruim), `${SWF.ORIGEM}/terminal/ponto`, [], 2000);
    await ruim.esperas;
    assert.equal(r3.ok, false);
    assert.equal(ruim.armazem.get('regem-shell-v1')?.size ?? 0, 0);
    // O registro do quiosque pede isso depois de registrar o worker.
    const reg = fonte('components', 'pwa', 'register-sw.tsx');
    assert.match(reg, /guardarTelaOffline\(/);
    assert.match(reg, /dataset\.offline = 'pronto'/);
  });

  // ===== EDGE-R6-04 (rodada 6): o HTML novo não invalida a cópia offline íntegra — nas duas famílias de quiosque =====
  // O navegador tem a v1 e os scripts dela; na atualização o HTML da v2 responde 200, mas o script novo responde 502; a LAN cai
  // antes de completar a preparação. Antes: offline vinha o HTML da v2 (200) e o script dela com status 0 — a v1 inteira estava
  // no cache.
  const paginaDaVersao = (tela, v) =>
    `<!doctype html><html><head><script src="/_next/static/chunks/app-${tela}-${v}.js" async></script></head><body>${tela} ${v}</body></html>`;
  const redeDaVersao = (tela, v, scriptEm502 = false) => (req) => {
    const u = new URL(req.url);
    if (u.pathname.endsWith('.js')) return scriptEm502 && u.pathname.endsWith(`-${v}.js`) ? SWF.proxy502() : SWF.js(`js ${u.pathname}`);
    return new Response(paginaDaVersao(tela, v), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  };
  for (const [tela, caminho] of [['kds', '/kds'], ['ponto', '/terminal/ponto']]) {
    await caso(`EDGE-R6-04: ${caminho} — o HTML da v2 com o script em 502 e a LAN caindo: offline abre a v1 íntegra; completo, a v2`, async () => {
      const nav = SWF.pedido(caminho, { navegacao: true });
      const jsV1 = SWF.pedido(`/_next/static/chunks/app-${tela}-v1.js`, { destino: 'script' });
      const jsV2 = SWF.pedido(`/_next/static/chunks/app-${tela}-v2.js`, { destino: 'script' });
      // 1) A v1 aberta com o servidor no ar: a página e o script dela guardados (o conjunto conferido).
      const sw = SWF.carregarSW(fonteSW, redeDaVersao(tela, 'v1'));
      await SWF.ativar(sw);
      assert.match(await SWF.texto(await SWF.buscar(sw, nav)), new RegExp(`${tela} v1`));
      assert.equal(await SWF.texto(await SWF.buscar(sw, jsV1)), `js /_next/static/chunks/app-${tela}-v1.js`);
      const r1 = await G.guardarTelaOffline(SWF.navegadorFalso(sw), `${SWF.ORIGEM}${caminho}`, [], 2000);
      await sw.esperas;
      assert.equal(r1.ok, true);
      // 2) A atualização: o HTML da v2 responde 200 (online, a página nova), o script dela responde 502 — a preparação não fecha.
      sw.rede = redeDaVersao(tela, 'v2', true);
      assert.match(await SWF.texto(await SWF.buscar(sw, nav)), new RegExp(`${tela} v2`));
      assert.equal((await SWF.buscar(sw, jsV2)).status, 502);
      const r2 = await G.guardarTelaOffline(SWF.navegadorFalso(sw), `${SWF.ORIGEM}${caminho}`, [], 2000);
      await sw.esperas;
      assert.equal(r2.ok, false);
      assert.deepEqual(r2.faltam, [`/_next/static/chunks/app-${tela}-v2.js`]);
      // 3) A LAN cai antes de completar: abre a última cópia ÍNTEGRA — a v1, com o script dela.
      sw.rede = semRede;
      const off = await SWF.buscar(sw, nav);
      assert.equal(off.status, 200);
      assert.match(await SWF.texto(off), new RegExp(`${tela} v1`), 'sem rede, abriu o HTML da v2 sem o script dela');
      const jsOff = await SWF.buscar(sw, jsV1);
      assert.equal(jsOff.status, 200);
      assert.equal(await SWF.texto(jsOff), `js /_next/static/chunks/app-${tela}-v1.js`);
      // 4) A rede volta e o conjunto novo se completa: só então a v2 vira a cópia offline (o HTML e o script dela).
      sw.rede = redeDaVersao(tela, 'v2');
      const r3 = await G.guardarTelaOffline(SWF.navegadorFalso(sw), `${SWF.ORIGEM}${caminho}`, [], 2000);
      await sw.esperas;
      assert.equal(r3.ok, true);
      sw.rede = semRede;
      assert.match(await SWF.texto(await SWF.buscar(sw, nav)), new RegExp(`${tela} v2`));
      const jsV2Off = await SWF.buscar(sw, jsV2);
      assert.equal(jsV2Off.status, 200);
      assert.equal(await SWF.texto(jsV2Off), `js /_next/static/chunks/app-${tela}-v2.js`);
      // A navegação com rede também prepara sozinha (sem o pedido da tela): a v3 completa já na navegação vira a cópia.
      sw.rede = redeDaVersao(tela, 'v3');
      await SWF.buscar(sw, nav);
      sw.rede = semRede;
      assert.match(await SWF.texto(await SWF.buscar(sw, nav)), new RegExp(`${tela} v3`));
    });
  }

  // ===== Terminal de ponto (rodada 5 do edge): API fora ≠ "PIN inválido" e ≠ "Servidor online" =====
  // `PONTO_DO_TESTE` = outra page.tsx do Ponto (ex.: a antiga, para provar que reprova nela).
  const PP = await carregar(join(src, 'app', 'terminal', 'ponto', 'pin-do-ponto.ts'), 'pin-do-ponto.mjs');
  const paginaPonto = readFileSync(process.env.PONTO_DO_TESTE || join(src, 'app', 'terminal', 'ponto', 'page.tsx'), 'utf8');
  const BASE = 'https://regem.local:3002/api/v1';
  const LOJA = '11111111-1111-4111-8111-111111111111';
  const jsonR = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

  await caso('Ponto: com a API fora (sem resposta, 5xx, proxy, sem sessão no corpo) a tela NÃO diz "PIN inválido" nem "Servidor online"', async () => {
    // A tela do Ponto confere o PIN pela função que separa "não conferido" de "recusado" (antes: catch → "PIN inválido.").
    assert.ok(!paginaPonto.includes('api.pinLogin('), 'a tela ainda confere o PIN pelo req (todo erro vira "PIN inválido" e o 401 leva ao /entrar)');
    assert.ok(!/setErro\('PIN inválido\.'\)/.test(paginaPonto), 'a tela ainda escreve "PIN inválido." para qualquer falha');
    assert.match(paginaPonto, /conferirPin\(apiBase\(\), cfg!\.unidadeId, pin\)/);
    // O indicador do topo vem da MEDIÇÃO da API, não só de navigator.onLine.
    assert.ok(!/online \? 'Servidor online' : 'Servidor offline'/.test(paginaPonto), 'o topo ainda lê só navigator.onLine');
    assert.match(paginaPonto, /estadoDoServidor\(online, servidor\)/);
    assert.match(paginaPonto, /medirServidor\(\)/);
    const semResposta = [
      ['sem rede/recusa da conexão', async () => { throw new TypeError('Failed to fetch'); }],
      ['proxy da loja reiniciando (502 texto)', async () => new Response('App iniciando, tente de novo em instantes.', { status: 502 })],
      ['API com erro interno (500)', async () => jsonR(500, { message: 'Internal server error' })],
      ['indisponível (503)', async () => jsonR(503, { message: 'Service Unavailable' })],
      ['200 sem a sessão (página de um portal)', async () => new Response('<html>login do Wi-Fi</html>', { status: 200, headers: { 'content-type': 'text/html' } })],
      // (o relógio do AbortSignal.timeout não segura o Node aberto: o setTimeout segura até o prazo vencer)
      ['sem resposta no prazo', (_u, o) => new Promise((_ok, erro) => {
        const segura = setTimeout(() => undefined, 5000);
        o.signal.addEventListener('abort', () => { clearTimeout(segura); erro(o.signal.reason); });
      })],
    ];
    for (const [nome, rede] of semResposta) {
      const r = await PP.conferirPin(BASE, LOJA, '1234', rede, 50);
      assert.equal(r.ok, false, nome);
      assert.equal(r.falha.tipo, 'servidor', nome);
      assert.ok(!/PIN inválido/.test(r.falha.mensagem), `${nome}: disse "PIN inválido"`);
      assert.match(r.falha.mensagem, /não foi conferido/, nome);
      // A tela anota "não respondeu" → o topo vira offline e o rodapé avisa.
      assert.deepEqual(PP.estadoDoServidor(true, false), { texto: 'Servidor offline', ok: false, semConexao: true });
    }
    // Antes da primeira medição, o topo não afirma "online" (V153: não medido ≠ ok).
    assert.deepEqual(PP.estadoDoServidor(true, null), { texto: 'Conferindo o servidor…', ok: false, semConexao: false });
    assert.deepEqual(PP.estadoDoServidor(false, true), { texto: 'Servidor offline', ok: false, semConexao: true });
    // A marcação que não chegou (rede/5xx) derruba o "online"; a recusa do servidor (4xx) não.
    assert.equal(PP.falhaDoServidor({ status: 0, message: 'Sem conexão com o servidor. Verifique a internet.' }), true);
    assert.equal(PP.falhaDoServidor({ status: 503 }), true);
    assert.equal(PP.falhaDoServidor(new Error('Sem conexão com o servidor. Verifique a internet.')), true);
    assert.equal(PP.falhaDoServidor({ status: 409, message: 'Marcação repetida' }), false);
  });

  await caso('Ponto (controle): com a API no ar, o PIN certo avança e a recusa do servidor diz o motivo dele', async () => {
    const pedidos = [];
    const certo = await PP.conferirPin(BASE, LOJA, '4321', async (u, o) => {
      pedidos.push({ u, o });
      return jsonR(201, { access_token: 'jwt-do-ponto', nome: 'Ana', matricula: '7' });
    });
    assert.equal(certo.ok, true);
    assert.equal(certo.sessao.nome, 'Ana');
    assert.equal(pedidos[0].u, `${BASE}/auth/pin`);
    assert.equal(pedidos[0].o.method, 'POST');
    assert.equal(pedidos[0].o.credentials, 'omit');
    assert.deepEqual(JSON.parse(pedidos[0].o.body), { unidadeId: LOJA, pin: '4321' });
    assert.equal(PP.estadoDoServidor(true, true).texto, 'Servidor online');
    // PIN errado: o servidor conferiu e recusou (401) — "PIN inválido." e o servidor está no ar.
    const errado = await PP.conferirPin(BASE, LOJA, '0000', async () => jsonR(401, { message: 'PIN inválido', statusCode: 401 }));
    assert.deepEqual(errado, { ok: false, falha: { tipo: 'recusado', mensagem: 'PIN inválido.' } });
    // Bloqueio por tentativas (403): o texto do servidor.
    const bloqueio = await PP.conferirPin(BASE, LOJA, '0000', async () => jsonR(403, { message: 'Muitas tentativas de PIN. Tente novamente em 15 minutos.' }));
    assert.deepEqual(bloqueio, { ok: false, falha: { tipo: 'recusado', mensagem: 'Muitas tentativas de PIN. Tente novamente em 15 minutos.' } });
    // Limite de chamadas (429): nunca o texto cru do Throttler (ERR-514).
    const limite = await PP.conferirPin(BASE, LOJA, '0000', async () => jsonR(429, { message: 'ThrottlerException: Too Many Requests' }));
    assert.equal(limite.falha.tipo, 'limite');
    assert.ok(!/Throttler/.test(limite.falha.mensagem));
  });

  // ===== O backup diário — auditoria do Edge, PDF 345cb252, frente G =====
  const agoraG = Date.parse('2026-12-04T12:00:00.000Z');
  const baseG = { instalado: true, online: true, discoLivreMb: 8192, medicao: { em: '2026-12-04T11:59:30.000Z', desatualizada: false } };
  const paginaG = () => {
    const pagina = fonte('app', 'servidor', 'page.tsx');
    return { pagina, cartao: pagina.slice(pagina.indexOf('function SaudeServidor('), pagina.indexOf('function SuporteServidor()')) };
  };

  await caso('EDGE-R1-122: a data da última tentativa vem à parte da data da última cópia confirmada', () => {
    // A tentativa de hoje falhou (o resultado ficou no pendente, com o marcador ocupado); a última cópia confirmada é a de ontem.
    const falhou = S.situacaoDoBackup(
      { ...baseG, backup: { ok: false, em: '2026-12-03T06:00:00.000Z', horas: 30, mb: 3, problema: 'falhou', tentativaEm: '2026-12-04T06:00:00.000Z' } },
      agoraG,
    );
    assert.equal(falhou.motivo, 'falhou');
    assert.equal(falhou.atencao, true);
    assert.equal(falhou.em, '2026-12-03T06:00:00.000Z');
    assert.equal(falhou.tentativaEm, '2026-12-04T06:00:00.000Z'); // antes: a tela não recebia a data da tentativa
    assert.equal(S.quandoNaLoja(falhou.tentativaEm, 'America/Sao_Paulo', agoraG), 'hoje às 03:00');
    // Na página: "Última tentativa" só quando ela não é a cópia confirmada (falhou, ou a cópia dela não conferiu).
    const { cartao } = paginaG();
    assert.match(cartao, /const tentativaTxt = sit\.motivo && sit\.motivo !== 'velha' && sit\.motivo !== 'nunca' \? quandoNaLoja\(sit\.tentativaEm, fuso, agoraMs\) : null;/);
    assert.match(cartao, /Última tentativa: \{tentativaTxt\}\./);
  });

  await caso('EDGE-R1-86: a cópia corrompida pede atenção; a sem soma fica "sem medição"; a data da conferência à parte', () => {
    // A cópia de ontem confirmada pela soma (conferida às 09:00 UTC); a de hoje com um bit trocado.
    const corrompida = S.situacaoDoBackup(
      { ...baseG, backup: { ok: false, em: '2026-12-03T06:00:00.000Z', horas: 30, mb: 3, problema: 'corrompida', tentativaEm: '2026-12-04T06:00:00.000Z', integridade: 'conferida', verificadaEm: '2026-12-04T09:00:00.000Z' } },
      agoraG,
    );
    assert.equal(corrompida.motivo, 'corrompida'); // antes: 'falhou' (o motivo novo caía no genérico)
    assert.equal(corrompida.atencao, true);
    assert.equal(corrompida.verificadaEm, '2026-12-04T09:00:00.000Z');
    assert.equal(S.desdeNaLoja(corrompida.verificadaEm, 'America/Sao_Paulo', agoraG), 'hoje às 06:00');
    // A cópia sem a soma (feita antes da conferência): não é "em dia" — fica sem medição, no cartão e no topo.
    const semSoma = { ...baseG, backup: { ok: true, em: '2026-12-04T06:00:00.000Z', horas: 6, mb: 3, problema: null, tentativaEm: '2026-12-04T06:00:00.000Z', integridade: 'sem_soma', verificadaEm: null } };
    const v = S.verificacoesDaSaude(semSoma, agoraG, agoraG);
    assert.equal(S.estadoDaVerificacao(v.find((x) => x.nome === 'Backup')), 'sem_medicao');
    assert.equal(S.conclusaoDaSaude(v).tudoEmDia, false);
    // Conferida pela soma: em dia. O servidor antigo (sem o campo) segue como antes.
    const conferida = { ...semSoma, backup: { ...semSoma.backup, integridade: 'conferida', verificadaEm: '2026-12-04T11:00:00.000Z' } };
    assert.equal(S.estadoDaVerificacao(S.verificacoesDaSaude(conferida, agoraG, agoraG).find((x) => x.nome === 'Backup')), 'em_dia');
    const antigo = { ...semSoma, backup: { ok: true, em: '2026-12-04T06:00:00.000Z', horas: 6, mb: 3, problema: null } };
    assert.equal(S.estadoDaVerificacao(S.verificacoesDaSaude(antigo, agoraG, agoraG).find((x) => x.nome === 'Backup')), 'em_dia');
    // Na página: a data da conferência à parte da data da cópia, e a frase do motivo novo.
    const { pagina, cartao } = paginaG();
    assert.match(cartao, /const verificadaTxt = desdeNaLoja\(sit\.verificadaEm, fuso, agoraMs\);/);
    assert.match(cartao, /Integridade conferida \{verificadaTxt\}/);
    assert.match(pagina, /\n  corrompida: '/);
  });

  await caso('EDGE-R1-85: a cópia que o pg_restore não conferiu pede atenção, com a frase dela', () => {
    const naoConferida = S.situacaoDoBackup({ ...baseG, backup: { ok: false, em: null, problema: 'nao_verificada', tentativaEm: '2026-12-04T06:00:00.000Z' } }, agoraG);
    assert.equal(naoConferida.motivo, 'nao_verificada'); // antes: 'falhou' (o motivo novo caía no genérico)
    assert.equal(naoConferida.atencao, true);
    assert.match(paginaG().pagina, /\n  nao_verificada: '/);
  });

  console.log(`check:servidor-local — ${n} casos OK`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
