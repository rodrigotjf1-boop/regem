// Roteiro da gorjeta do mês (mig 636; protótipo `mockups/regem-prazos-das-pessoas.html`, aba "Gorjeta"), contra o app buildado, com o servidor
// simulado de `gorjeta-simulada.mjs`: cada resposta é a que a porta devolveu num banco de teste (ERR-1919), e o relógio fica parado no dia dela.
// - sem a regra, a tela só soma: nenhuma parte sugerida, e a pergunta à contabilidade com o PIN;
// - a regra da loja, em gaveta: de onde ela vem, os pontos de cada função, até quanto fica na loja, a que mudou no meio e a que não chegou;
// - o mês: tudo o que o servidor escreveu está na tela, a soma das partes é o total, trocar de mês e de loja, a leitura que falha ou se atrasa;
// - o link do aviso do mês, que já abre na loja e no mês dele; a loja e o mês que saíram da lista; o endereço torto;
// - o fechamento com o PIN (errado, bloqueado, ainda não criado), a conta que mudou no meio, o que já estava fechado e a resposta que se perdeu;
// - depois de fechado: a folha, mandar de novo, baixar, o que mudou depois e reabrir com o motivo;
// - faltando o ponto de alguém: ninguém tem parte, e deixar de fora leva a pessoa na conta, na planilha e no fechamento;
// - as três vistas: o gerente sem um valor em reais e sem um pedido que seja do presidente, e a pessoa, em Meu ponto, só com a parte dela;
// - o layout nas 16 larguras, com cada diálogo aberto e com os maiores valores que uma loja pode ter (V45, ERR-2003, ERR-2031, ERR-347).
// `ROTEIRO_SO=aRegra,oFechamento`: só esses blocos.
import { umaLinha } from './comum.mjs';
import { alerta, ate, avisou, chega, conferencias, focoEm, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';
import { CHAVE, aViradaDaTabela, aparece, botao, campo, dialogo, elo, envios, grupo, levou, osBlocos, paginas, painel, quadro, texto, ultimo } from './pecas-da-tela.mjs';
import { R as DOS_PRAZOS } from './prazos-pessoas-simulada.mjs';
import {
  AGORA, CENTRO, EM_CURSO, GARCONETE, GERENTE, IGOR, MES, MOTIVO, NORTE, PIN, PIN_BLOQUEADO, PLANILHA, PRESIDENTE, R, SEM_TAXA, SUPERVISAO, doGerente, ligarServidor, oQueConfirma, paginaDe, servidor,
} from './gorjeta-simulada.mjs';

const G = '/prazos-pessoas/gorjeta';
const TELA = '/prazos-pessoas?parte=gorjeta';
const TITULO = '#gorjeta-titulo';
const FECHAR = `POST ${G}/fechar`;
const FOTOS = [375, 1280];

const noMain = (page, trechos, prazo) => chega(page.locator('main'), trechos, prazo);
const reais = (centavos) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** As leituras do mês, só com a consulta de cada uma. */
const leituras = (S) => S.pedidos.filter((p) => p.startsWith(`GET ${G}`) && !p.startsWith(`GET ${G}/`)).map((p) => p.slice(`GET ${G}`.length));
const leu = (S, consulta) => ate(() => leituras(S).at(-1) === consulta);
const falhou = (nome) => ({ status: R[`recusa · ${nome}`].status, corpo: { statusCode: R[`recusa · ${nome}`].status, ...R[`recusa · ${nome}`].corpo } });
const SEM_RESPOSTA = 'A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.';

/** Tudo o que o servidor escreveu desta página, do jeito que a tela escreve. */
function escrito(p) {
  const { nome, topo, regra, entrou, divisao, conferir, conferencia, fechamento, envio, historico } = p.loja;
  const valor = (l) => (l ? [l.nome, l.detalhe, reais(l.centavos)] : []);
  return [
    `${nome} · ${p.nomeDoMes.toLocaleLowerCase('pt-BR')}`,
    topo.titulo,
    topo.texto,
    p.semLoja,
    ...(regra ? [regra.texto, regra.detalhe] : []),
    ...(entrou ? [...entrou.formas, entrou.total, entrou.fica, entrou.dividir].flatMap(valor) : []),
    ...(divisao?.linhas ?? []).flatMap((l) => [l.nome, l.funcao, l.nota, l.horas, l.centavos === null ? null : reais(l.centavos)]),
    ...(divisao?.fora ?? []).flatMap((f) => [f.nome, f.funcao, f.porque]),
    divisao?.linhas.length ? divisao.pe : null,
    ...conferir.flatMap((i) => [i.titulo, i.texto, i.onde?.texto, i.fonte?.nome]),
    conferencia?.feita?.texto,
    ...(fechamento?.mudou ?? []),
    ...(envio && !fechamento ? [`Ao fechar: ${envio.texto}`, envio.onde?.texto] : []),
    ...historico.slice(0, 5).map((h) => h.texto),
  ].filter(Boolean);
}
/** A página gravada está inteira na tela. */
async function mostra(page, nome) {
  const t = await noMain(page, escrito(paginaDe(nome)));
  return { ok: t.ok, faltou: umaLinha(t.faltam.join(' | '), 400) };
}
/** A coluna "Parte", em centavos, como está escrita na tabela. */
const partesNaTela = (page) => page.locator('main table tbody tr td:last-child').evaluateAll((els) => els.map((e) => Number((e.textContent ?? '').replace(/\D/g, ''))));
const soma = (partes) => partes.reduce((s, x) => s + x, 0);

const abrirFechar = (page) => dialogo(page, page.locator('main'), 'Fechar com o PIN', 'Fechar a gorjeta de novembro?', '#gorjeta-pin');
async function comOPin(d, toque, pin = PIN, id = '#gorjeta-pin') {
  await d.locator(id).fill(pin);
  await botao(d, toque).click();
}
/** "Baixar a planilha": o nome com que o arquivo chega ao computador da pessoa. */
async function baixar(page) {
  const chegou = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await botao(page.locator('main'), 'Baixar a planilha').click();
  return (await chegou)?.suggestedFilename();
}

// ── sem a regra, o Regem só soma ─────────────────────────────────────────────────────────
async function semARegra({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: servidor({ pagina: 'mês · sem regra', regra: 'regra · primeira vez' }) });
  const { page, S } = a;
  const main = page.locator('main');
  const v = await mostra(page, 'mês · sem regra');
  ok(v.ok, `sem regra: o que entrou, somado, e o que falta — faltou ${v.faltou}`);
  ok(!(await main.locator('#gorjeta-partes').count()) && !(await main.getByText(/centavo que sobra/).count()), 'sem regra: nenhuma parte sugerida a ninguém');
  ok(!(await botao(main, 'Fechar com o PIN').count()) && !(await botao(main, 'Baixar a planilha').count()), 'sem regra: não há o que fechar nem baixar');

  // a pergunta à contabilidade: o PIN errado, o certo, e a conversa que a pessoa abre
  const r = R['recado da regra'];
  const mandar = `POST ${G}/recado`;
  const d = await dialogo(page, main, 'Perguntar à contabilidade', r.titulo, '#recado-pin');
  const t = await chega(d, [`Para: ${r.para}`, r.porQuePin]);
  ok(t.ok && (await d.locator('#recado-texto').inputValue()) === r.texto, `pergunta da regra: a mensagem do servidor, com quem recebe e por que pede o PIN — faltou ${t.faltam.join(' | ')}`);
  await comOPin(d, 'Mandar', '111111', '#recado-pin');
  ok((await chega(d, [R['recusa · PIN errado'].corpo.message])).ok && (await d.isVisible()), 'pergunta da regra: o PIN errado fica no diálogo');
  await comOPin(d, 'Mandar', PIN, '#recado-pin');
  ok(await levou(S, mandar, { assunto: 'regra', loja: CENTRO, texto: r.texto, versao: r.versao, pin: PIN }), `pergunta da regra: vai com a loja e a versão — ${texto(ultimo(S, mandar))}`);
  const mandado = painel(page, 'Recado anotado');
  const conversa = elo(mandado, 'Abrir a conversa no WhatsApp');
  ok((await aparece(conversa)) && (await conversa.getAttribute('href')) === R['recado da regra · mandado'].whatsapp, 'pergunta da regra: a conversa abre pelo toque da pessoa');
  await botao(mandado, 'Fechar').last().click();
  ok((await sumiu(mandado)) && (await chega(quadro(page, 'O que aconteceu'), ['Perguntou à contabilidade qual é a regra'])).ok, 'pergunta da regra: fica no histórico do mês');
  await fim('sem regra', a);

  // sem o contador no cadastro: a mensagem aparece, e não sai
  const b = await abrir(1280, { S: servidor({ pagina: 'mês · sem contador', regra: 'regra · primeira vez', contador: 'sem contador' }) });
  const semContador = R['recado da regra · sem contador'];
  const db = await dialogo(b.page, b.page.locator('main'), 'Perguntar à contabilidade', semContador.titulo);
  const tb = await chega(db, [semContador.falta.titulo, semContador.falta.texto, semContador.texto]);
  ok(tb.ok && !(await db.locator('#recado-pin').count()) && !(await botao(db, 'Mandar').count()), `sem contador: a mensagem pronta e o que falta, sem botão de mandar — faltou ${tb.faltam.join(' | ')}`);
  await fim('sem contador', b);
}

// ── a regra da loja ──────────────────────────────────────────────────────────────────────
const opcao = (g, qual, v) => g.locator(`#regra-${qual}-${v}`);
const pontos = (g, funcao) => campo(g, `Pontos de ${funcao}`);
const abrirRegra = (page, toque, onde = page.locator('main')) => dialogo(page, onde, toque, 'Como a gorjeta se divide, Loja Centro', '#regra-forma-horas');
const REGRA = `POST ${G}/regra`;

async function aRegra({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: servidor({ pagina: 'mês · sem regra', regra: 'regra · primeira vez' }) });
  const { page, S } = a;
  const r = R['regra · primeira vez'];
  const entram = r.funcoes.filter((f) => f.entra);
  const quero = oQueConfirma('regra · primeira vez');
  const g = await abrirRegra(page, 'Dizer como dividir');
  let t = await chega(g, [r.lei.texto, r.lei.fonte.nome, 'A convenção desta loja diz', r.clausula.valor, r.clausula.onde]);
  ok(t.ok, `regra: a lei com a fonte e o que a convenção diz — faltou ${t.faltam.join(' | ')}`);
  ok((await opcao(g, 'forma', 'nenhuma').isChecked()) && !(await opcao(g, 'origem', 'convencao').count()), 'regra: nasce sem nenhuma, e não pergunta o resto');
  ok(await botao(g, 'Confirmar a regra').isDisabled(), 'regra: sem mudar nada, não há o que confirmar');

  // por igual não pede pontos; por horas, pede
  await opcao(g, 'forma', 'igual').check();
  ok((await chega(g, ['Por igual, os pontos e as horas não entram na conta.'])).ok && !(await g.getByRole('textbox').count()), 'regra por igual: não pede pontos');
  await opcao(g, 'forma', 'horas').check();
  t = await chega(g, ['Faltam os pontos', `${entram.map((f) => f.nome).join(', ')}. Dá para confirmar assim`, r.reter.porque]);
  ok(t.ok, `regra por horas: diz de quem faltam os pontos, e por que nada fica na loja — faltou ${t.faltam.join(' | ')}`);
  ok(!(await opcao(g, 'retem', 10).count()), 'regra: sem a cláusula marcada na convenção, não há quanto escolher para a loja');
  const daGerencia = r.funcoes.find((f) => f.gerencia);
  ok((await g.getByRole('switch', { name: `${daGerencia.nome} entra na divisão` }).getAttribute('aria-checked')) === 'false' && !(await pontos(g, daGerencia.nome).count()), 'regra: a gerência nasce fora, sem pontos');

  // de onde vem a regra é obrigatório, e o número tem de servir
  await botao(g, 'Confirmar a regra').click();
  ok((await chega(g, ['Diga de onde vem a regra.'])).ok && (await focoEm(page, 'regra-origem-convencao')) && !S.envios.length, 'regra: sem dizer de onde ela vem, não vai, e o cursor cai na pergunta');
  await opcao(g, 'origem', 'convencao').check();
  ok(await sumiu(g.getByText('Diga de onde vem a regra.')), 'regra: respondida, o aviso sai');
  for (const ruim of ['0', '101', '1,5']) {
    await pontos(g, entram[0].nome).fill(ruim);
    ok((await chega(g, ['De 1 a 100, sem vírgula.'])).ok && (await botao(g, 'Confirmar a regra').isDisabled()), `regra: "${ruim}" não serve de pontos`);
  }
  for (const f of entram) await pontos(g, f.nome).fill(String(quero.funcoes.find((x) => x.id === f.id).pontos));
  ok(await sumiu(g.getByText('Faltam os pontos')), 'regra: com todos os pontos, nada falta');

  // sair com a mudança pergunta antes
  await page.keyboard.press('Escape');
  const sair = alerta(page, 'Sair sem salvar?');
  ok((await chega(sair, ['Ainda não salvei: a regra que você mudou. Se sair agora, isso se perde.'])).ok, 'regra: sair com a mudança pergunta antes');
  await botao(sair, 'Continuar editando').click();
  ok((await sumiu(sair)) && (await pontos(g, entram[0].nome).inputValue()) === '8', 'regra: e continuar guarda o que foi escrito');
  await botao(g, 'Confirmar a regra').click();
  ok(await levou(S, REGRA, quero), `regra: vai a forma, de onde vem, o que fica e as funções — ${umaLinha(JSON.stringify(ultimo(S, REGRA)), 600)}`);
  ok(CHAVE.test(ultimo(S, REGRA)?.pedido ?? ''), 'regra: com a chave do toque');
  ok((await avisou(page, R['regra · confirmada'].mensagem)) && (await sumiu(g)), `regra: "${R['regra · confirmada'].mensagem}"`);
  const v = await mostra(page, 'mês');
  ok(v.ok && (await focoEm(page, 'gorjeta-titulo')), `regra: a conta sai na hora, com o cursor no título — faltou ${v.faltou}`);
  await fim('regra', a);

  // outra pessoa mudou no meio: os campos passam ao que está guardado
  const b = await abrir(1280, { S: servidor({ pagina: 'mês · sem regra', regra: 'regra · primeira vez' }) });
  const gb = await abrirRegra(b.page, 'Dizer como dividir');
  await opcao(gb, 'forma', 'igual').check();
  await opcao(gb, 'origem', 'contrato').check();
  b.S.regra = 'regra';
  await botao(gb, 'Confirmar a regra').click();
  ok((await chega(gb, [R['recusa · regra mudou'].corpo.message, R.regra.confirmada])).ok, 'regra que mudou no meio: diz isso, e que nada foi gravado');
  ok((await opcao(gb, 'forma', 'horas').isChecked()) && (await opcao(gb, 'origem', 'convencao').isChecked()) && (await botao(gb, 'Confirmar a regra').isDisabled()), 'regra que mudou no meio: os campos mostram a de agora');
  await b.page.keyboard.press('Escape');
  ok(await sumiu(gb), 'regra que mudou no meio: sem nada por salvar, fecha direto');
  await fim('regra que mudou no meio', b);

  // a regra que não veio
  const c = await abrir(1280, { S: servidor({ falhas: [{ rota: `GET ${G}/regra`, status: 500 }] }) });
  const gc = await dialogo(c.page, c.page.locator('main'), 'Mudar a regra', 'Como a gorjeta se divide, Loja Centro');
  ok((await chega(gc, ['Não consegui ler a regra agora.'])).ok && (await botao(gc, 'Confirmar a regra').isDisabled()), 'regra que não veio: diz isso, e não deixa confirmar');
  await botao(gc, 'Tentar de novo').click();
  ok((await aparece(opcao(gc, 'forma', 'horas'))) && (await opcao(gc, 'forma', 'horas').isChecked()), 'regra que não veio: a nova tentativa abre com a guardada');
  await fim('regra que não veio', c);
}

// ── o mês ────────────────────────────────────────────────────────────────────────────────
const LOJA_FORA = { rota: `GET ${G}`, status: 404, corpo: { statusCode: 404, code: 'LOJA_NAO_ENCONTRADA', message: 'Esta loja não está aqui. Atualize a tela.' } };
const MES_FORA = { rota: `GET ${G}`, status: 400, corpo: { statusCode: 400, code: 'MES_FORA', message: 'Escolha um mês de dezembro de 2025 a dezembro de 2026.' } };

async function oMes({ abrir, fim, ok }) {
  for (const w of [1280, 375]) {
    const a = await abrir(w);
    const v = await mostra(a.page, 'mês');
    ok(v.ok, `${w}px mês: tudo o que o servidor escreveu está na tela — faltou ${v.faltou}`);
    ok(leituras(a.S).join('|') === '', `${w}px mês: uma leitura só, sem consulta — ${leituras(a.S).join(' | ')}`);
    await fim(`${w}px mês`, a);
  }

  const a = await abrir(1280);
  const { page, S } = a;
  const main = page.locator('main');
  const { loja } = paginaDe('mês');
  await aparece(main.locator('table'));
  const partes = await partesNaTela(page);
  ok(partes.length === loja.divisao.linhas.length && soma(partes) === loja.entrou.dividir.centavos, `mês: a soma das partes escritas é o total, no centavo — ${soma(partes)} de ${loja.entrou.dividir.centavos}`);
  const titulos = (await main.locator('table th').allTextContents()).join('|');
  ok(titulos === 'Pessoa|Pontos|Horas no mês|Parte', `mês: as colunas do desenho — ${titulos}`);
  const lojas = (await page.locator('#gorjeta-loja option').allTextContents()).join('|');
  ok(lojas === paginaDe('mês').lojas.map((l) => `${l.nome} · ${l.rotulo}`).join('|'), `mês: cada loja com a situação dela — ${lojas}`);

  // o mês em curso e o mês sem taxa
  await page.locator('#gorjeta-mes').selectOption(EM_CURSO);
  ok(await leu(S, `?mes=${EM_CURSO}&loja=${CENTRO}`), `mês em curso: lê a mesma loja no outro mês — ${leituras(S).at(-1)}`);
  let v = await mostra(page, 'mês · em curso');
  ok(v.ok && !(await botao(main, 'Fechar com o PIN').count()) && !(await main.locator('#gorjeta-partes').count()), `mês em curso: diz quando dá para fechar, e não divide — faltou ${v.faltou}`);
  ok(await quadro(page, 'Como a gorjeta se divide').isVisible(), 'mês em curso: a regra que vai valer continua à mão');
  await page.locator('#gorjeta-mes').selectOption(SEM_TAXA);
  v = await mostra(page, 'mês · sem taxa');
  ok(v.ok && !(await botao(main, 'Fechar com o PIN').count()), `mês sem taxa: diz que não há o que dividir — faltou ${v.faltou}`);
  await page.locator('#gorjeta-mes').selectOption(MES);
  await mostra(page, 'mês');

  // a outra loja, que ainda não tem regra, e que não existe no outro mês
  await page.locator('#gorjeta-loja').selectOption(NORTE);
  ok(await leu(S, `?mes=${MES}&loja=${NORTE}`), `outra loja: vai ao servidor — ${leituras(S).at(-1)}`);
  v = await mostra(page, 'mês · Loja Norte');
  ok(v.ok, `outra loja: a página dela — faltou ${v.faltou}`);
  S.falhas.push(LOJA_FORA);
  await page.locator('#gorjeta-mes').selectOption(EM_CURSO);
  ok((await leu(S, `?mes=${EM_CURSO}`)) && (await mostra(page, 'mês · em curso')).ok, `loja que não está no outro mês: abre a primeira dele — ${leituras(S).slice(-2).join(' | ')}`);

  // a leitura que falha não troca o que está na tela
  S.falhas.push({ rota: `GET ${G}`, status: 500 });
  await page.locator('#gorjeta-mes').selectOption(MES);
  ok((await noMain(page, ['Não consegui atualizar', 'Não consegui ler a gorjeta agora. O que está aqui é a leitura de antes.'])).ok, 'leitura que falha: diz que é a de antes');
  ok((await page.locator('#gorjeta-mes').inputValue()) === EM_CURSO && (await mostra(page, 'mês · em curso')).ok, 'leitura que falha: o mês escolhido volta ao que está na tela');
  await botao(main, 'Tentar de novo').click();
  ok((await mostra(page, 'mês')).ok && (await sumiu(main.getByText('Não consegui atualizar'))), 'leitura que falha: a nova tentativa abre o mês pedido');

  // a resposta atrasada não passa por cima da mais nova (V64)
  S.atrasos[`GET ${G}`] = 1200;
  await page.locator('#gorjeta-mes').selectOption(EM_CURSO);
  await page.locator('#gorjeta-mes').selectOption(SEM_TAXA);
  ok((await mostra(page, 'mês · sem taxa')).ok, 'leitura atrasada: vale o último mês escolhido');
  await page.waitForTimeout(1500);
  ok((await mostra(page, 'mês · sem taxa')).ok && (await page.locator('#gorjeta-mes').inputValue()) === SEM_TAXA, 'leitura atrasada: a que chega depois não troca a tela');
  ok(!S.envios.length, `mês: olhar não grava nada — ${S.envios.map((e) => e.rota).join(' | ')}`);
  await fim('mês', a);
}

// ── o link do aviso do mês ───────────────────────────────────────────────────────────────
async function oLinkDoAviso({ abrir, fim, ok }) {
  /** [o caso, o endereço, o que o servidor recusa antes, as leituras, a página que fica] */
  const CASOS = [
    ['da loja e do mês dele', `&loja=${NORTE}&mes=${MES}`, [], [`?mes=${MES}&loja=${NORTE}`], 'mês · Loja Norte'],
    ['da loja que fechou', `&loja=${NORTE}&mes=${MES}`, [LOJA_FORA], [`?mes=${MES}&loja=${NORTE}`, `?mes=${MES}`], 'mês'],
    ['do mês que saiu da lista', `&loja=${CENTRO}&mes=2025-10`, [MES_FORA], [`?mes=2025-10&loja=${CENTRO}`, `?loja=${CENTRO}`], 'mês'],
    ['torto', '&loja=centro&mes=2026-13', [], [''], 'mês'],
  ];
  for (const [nome, mais, falhas, esperadas, pagina] of CASOS) {
    const a = await abrir(1280, { S: servidor({ falhas: [...falhas] }), caminho: `${TELA}${mais}` });
    const v = await mostra(a.page, pagina);
    ok(v.ok && leituras(a.S).join(' ') === esperadas.join(' '), `link ${nome}: abre "${pagina}" — leu ${leituras(a.S).join(' e ')}; faltou ${v.faltou}`);
    if (nome === 'da loja e do mês dele') {
      ok(a.page.url().endsWith(TELA), 'link: depois de lido, a loja e o mês saem do endereço');
      await a.page.locator('#gorjeta-loja').selectOption(CENTRO);
      ok((await mostra(a.page, 'mês')).ok, 'link: dali em diante, quem diz a loja e o mês são os seletores');
    }
    await fim(`link ${nome}`, a);
  }
}

// ── fechar com o PIN ─────────────────────────────────────────────────────────────────────
async function oFechamento({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: servidor({ pagina: 'mês · conferido' }) });
  const { page, S } = a;
  const { loja } = paginaDe('mês · conferido');
  ok((await mostra(page, 'mês · conferido')).ok, 'fechar: a tela diz quem conferiu as horas e os pontos');
  const d = await abrirFechar(page);
  const t = await chega(d, [...loja.fechar.linhas.flatMap((l) => [l.nome, l.valor]), loja.fechar.texto, DOS_PRAZOS.pin.frase]);
  ok(t.ok, `fechar: quanto é, quem recebe e a frase secreta da pessoa — faltou ${t.faltam.join(' | ')}`);
  ok(await ate(() => page.evaluate(() => document.activeElement?.hasAttribute('data-foco-inicial') ?? false)), 'fechar: o cursor começa no texto, e não no PIN que chega depois (ERR-2028)');
  ok(await botao(d, 'Fechar o mês').isDisabled(), 'fechar: sem o PIN, não vai');
  await comOPin(d, 'Fechar o mês', '111111');
  ok((await chega(d, [R['recusa · PIN errado'].corpo.message])).ok && (await d.locator('#gorjeta-pin').inputValue()) === '', 'fechar: o PIN errado diz quantas tentativas restam, e o campo se apaga');

  // a resposta que se perdeu: a mesma chave, e um fechamento só
  S.falhas.push({ rota: FECHAR, semRede: true, aplica: true });
  await comOPin(d, 'Fechar o mês');
  ok((await chega(d, [SEM_RESPOSTA])).ok, 'fechar: a resposta que se perdeu não vira "não fechou"');
  await comOPin(d, 'Fechar o mês');
  ok((await avisou(page, R['fechou · o mesmo toque'].mensagem)) && (await sumiu(d)), `fechar: "${R['fechou · o mesmo toque'].mensagem}"`);
  const toques = envios(S, FECHAR).map((e) => e.corpo).slice(1);
  ok(toques.length === 2 && CHAVE.test(toques[0].pedido) && toques[0].pedido === toques[1].pedido, `fechar: as duas tentativas levam a mesma chave — ${toques.map((x) => x.pedido).join(' × ')}`);
  ok(await levou(S, FECHAR, { loja: CENTRO, mes: MES, versao: loja.versao, fora: [], pin: PIN }), `fechar: vai a versão que a pessoa viu — ${texto(ultimo(S, FECHAR))}`);
  const v = await mostra(page, 'fechou');
  ok(v.ok && !(await botao(page.locator('main'), 'Fechar com o PIN').count()), `fechar: a tela mostra o mês fechado — faltou ${v.faltou}`);
  ok(await focoEm(page, 'gorjeta-titulo'), 'fechar: o botão some, e o cursor vai ao título (ERR-1993)');
  await fim('fechar', a);

  // a conta que mudou no meio, e o mês que outra pessoa já fechou
  for (const [nome, agora, recusa] of [['a conta mudou no meio', 'recusa · mês mudou', 'mês mudou'], ['já estava fechado', 'fechou', 'já fechado']]) {
    const b = await abrir(1280);
    const db = await abrirFechar(b.page);
    b.S.pagina = agora;
    await comOPin(db, 'Fechar o mês');
    const { message } = R[`recusa · ${recusa}`].corpo;
    ok((await noMain(b.page, ['A tela foi atualizada', message])).ok && (await sumiu(db)), `fechar, ${nome}: o motivo fica escrito — ${message}`);
    const vb = await mostra(b.page, `recusa · ${recusa}`);
    ok(vb.ok && (await focoEm(b.page, 'gorjeta-titulo')), `fechar, ${nome}: a tela passa à conta de agora — faltou ${vb.faltou}`);
    ok(leituras(b.S).length === 1, `fechar, ${nome}: com a página que veio na recusa, sem ler outra vez — ${leituras(b.S).length}`);
    await fim(nome, b);
  }

  // o PIN bloqueado, e quem ainda não criou o seu
  const c = await abrir(1280, { S: servidor({ falhas: [{ rota: FECHAR, status: 403, corpo: PIN_BLOQUEADO }] }) });
  const dc = await abrirFechar(c.page);
  await comOPin(dc, 'Fechar o mês');
  ok((await chega(dc, [PIN_BLOQUEADO.message])).ok && (await botao(dc, 'Fechar o mês').isDisabled()), 'fechar: o PIN bloqueado diz quando volta, e o botão desliga');
  await fim('PIN bloqueado', c);
  const e = await abrir(1280, { S: servidor({ pin: 'criar' }) });
  const de = await dialogo(e.page, e.page.locator('main'), 'Fechar com o PIN', 'Fechar a gorjeta de novembro?', '[data-crie-o-pin]');
  ok((await chega(de, ['Fechar o mês pede o seu PIN de aprovação, e você ainda não criou.'])).ok && !(await botao(de, 'Fechar o mês').count()), 'sem PIN: diz que falta criar');
  await botao(de, 'Criar o PIN de aprovação').click();
  const criar = painel(e.page, 'Criar o PIN de aprovação');
  for (const [id, valor] of [['senha', 'senha-de-exemplo'], ['pin', PIN], ['de-novo', PIN], ['frase', 'Lua cheia no quintal']]) await criar.locator(`#pa-${id}`).fill(valor);
  await botao(criar, 'Salvar o PIN').click();
  ok((await aparece(painel(e.page, 'Fechar a gorjeta de novembro?').locator('#gorjeta-pin'))) && !envios(e.S, FECHAR).length, 'sem PIN: depois de criar, volta à mesma pergunta, e nada fechou no caminho');
  await fim('sem PIN', e);
}

// ── depois de fechado ────────────────────────────────────────────────────────────────────
async function depoisDeFechado({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const main = page.locator('main');
  await comOPin(await abrirFechar(page), 'Fechar o mês');
  ok(await avisou(page, R.fechou.mensagem), `fechado: "${R.fechou.mensagem}"`);
  await semAvisos(page);
  const { id } = paginaDe('fechou').loja.fechamento;
  const daFolha = `POST ${G}/${id}/folha`;
  const conferir = quadro(page, 'Para conferir');

  const nome = await baixar(page);
  ok(nome === PLANILHA && S.pedidos.includes(`GET ${G}/planilha?loja=${CENTRO}&mes=${MES}`), `fechado: baixa a planilha com o nome dela — ${nome}`);

  // perguntar da folha à contabilidade
  const r = R['recado da folha'];
  const d = await dialogo(page, conferir, 'Perguntar à contabilidade', r.titulo, '#recado-pin');
  ok((await d.locator('#recado-texto').inputValue()) === r.texto, 'folha: a pergunta leva o total e quantas pessoas, sem o nome de ninguém');
  await comOPin(d, 'Mandar', PIN, '#recado-pin');
  ok(await levou(S, `POST ${G}/recado`, { assunto: 'folha', loja: CENTRO, mes: MES, texto: r.texto, versao: r.versao, pin: PIN }), `folha: a pergunta diz a loja e o mês — ${texto(ultimo(S, `POST ${G}/recado`))}`);
  const mandado = painel(page, 'Recado anotado');
  await aparece(mandado);
  await botao(mandado, 'Fechar').last().click();
  ok((await sumiu(mandado)) && (await mostra(page, 'mês · perguntou da folha')).ok, 'folha: a pergunta fica no histórico do mês');

  // ainda não foi, e depois foi
  await botao(conferir, 'Ainda não foi').click();
  ok((await levou(S, daFolha, { foi: false })) && (await avisou(page, R['folha · ainda não'].mensagem)), `folha: "${R['folha · ainda não'].mensagem}"`);
  ok((await mostra(page, 'folha · ainda não')).ok && (await sumiu(botao(conferir, 'Ainda não foi'))), 'folha: anotado, só resta dizer que foi');
  await botao(conferir, 'Foi para a folha').click();
  ok((await levou(S, daFolha, { foi: true })) && (await avisou(page, R['folha · foi'].mensagem)), `folha: "${R['folha · foi'].mensagem}"`);
  ok((await chega(conferir, ['A gorjeta foi para a folha', 'Anotado hoje às 12:00.'])).ok, 'folha: e a tela diz quando foi anotado');
  await semAvisos(page);

  // mandar de novo, e corrigir a resposta da folha
  const { envio } = paginaDe('folha · foi').loja;
  const m = await dialogo(page, main, 'Mandar de novo', 'Mandar a planilha à contabilidade?', '#gorjeta-pin');
  const t = await chega(m, [envio.para, envio.texto, 'Vai o nome, o CPF e a parte de cada pessoa. Por isso pede o PIN.']);
  ok(t.ok, `mandar de novo: diz para quem, que já foi e o que vai — faltou ${t.faltam.join(' | ')}`);
  await comOPin(m, 'Mandar');
  ok(await levou(S, `POST ${G}/${id}/mandar`, { versao: envio.versao, pin: PIN }), `mandar de novo: com a versão e o PIN — ${texto(ultimo(S, `POST ${G}/${id}/mandar`))}`);
  ok((await avisou(page, R['mandou de novo'].mensagem)) && (await mostra(page, 'mês · mandado de novo')).ok, `mandar de novo: "${R['mandou de novo'].mensagem}"`);
  await botao(conferir, 'Corrigir: ainda não foi').click();
  ok((await levou(S, daFolha, { foi: false })) && (await mostra(page, 'folha · corrigida')).ok, 'folha: a resposta errada se corrige');
  await semAvisos(page);

  // a venda e o ponto corrigidos depois: o mês não muda, e a tela diz o que mudaria
  S.pagina = 'mês · mudou depois';
  await page.locator('#gorjeta-mes').selectOption(EM_CURSO);
  await mostra(page, 'mês · em curso');
  await page.locator('#gorjeta-mes').selectOption(MES);
  const v = await mostra(page, 'mês · mudou depois');
  ok(v.ok && (await noMain(page, ['Mudou depois de fechar', 'O mês fechado continua como estava. Se quiser refazer a conta, reabra o mês.'])).ok, `mudou depois: diz o que mudou, e o fechado fica como estava — faltou ${v.faltou}`);
  const historico = quadro(page, 'O que aconteceu');
  const antes = await historico.getByRole('listitem').count();
  await botao(historico, 'Mostrar tudo').click();
  ok((await historico.getByRole('listitem').count()) === paginaDe('mês · mudou depois').loja.historico.length && antes === 5, `histórico: começa com 5, e mostra tudo — ${antes}`);

  // reabrir pede o motivo
  const o = await dialogo(page, main, 'Reabrir o mês', 'Reabrir novembro de 2026?');
  ok((await focoEm(page, 'gorjeta-motivo')) && (await botao(o, 'Reabrir').isDisabled()), 'reabrir: começa no motivo, e sem ele não reabre');
  ok((await chega(o, ['Até você fechar de novo, ninguém vê a própria parte em Meu ponto.', 'O Regem não avisa a contabilidade. Se a planilha já foi, avise você.'])).ok, 'reabrir: diz o que acontece com a parte de cada um e com a contabilidade');
  await o.locator('#gorjeta-motivo').fill(`  ${MOTIVO}  `);
  await botao(o, 'Reabrir').click();
  ok(await levou(S, `POST ${G}/${id}/reabrir`, { motivo: MOTIVO }), `reabrir: vai o motivo — ${texto(ultimo(S, `POST ${G}/${id}/reabrir`))}`);
  const reaberto = await mostra(page, 'reabriu');
  ok((await avisou(page, R.reabriu.mensagem)) && reaberto.ok && (await sumiu(o)), `reabrir: a conta refeita, com o motivo no histórico — faltou ${reaberto.faltou}`);
  ok((await noMain(page, ['Alguma hora ou algum ponto mudou depois disso.'])).ok && (await botao(main, 'Fechar com o PIN').isVisible()), 'reabrir: avisa que mudou depois da conferência, e o mês pode fechar de novo');
  await fim('depois de fechado', a);
}

// ── faltando o ponto de alguém ───────────────────────────────────────────────────────────
async function faltaOPonto({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: servidor({ pagina: 'mês · falta o ponto' }) });
  const { page, S } = a;
  const main = page.locator('main');
  const fora = `?mes=${MES}&loja=${CENTRO}&fora=${IGOR}`;
  let v = await mostra(page, 'mês · falta o ponto');
  ok(v.ok, `falta o ponto: diz de quem e de que dia — faltou ${v.faltou}`);
  ok((await main.getByText('Ainda não saiu', { exact: true }).count()) === 7 && !(await botao(main, 'Fechar com o PIN').count()) && !(await botao(main, 'Baixar a planilha').count()), 'falta o ponto: ninguém tem parte enquanto faltar, e o mês não fecha');

  await botao(main, 'Deixar de fora neste mês').click();
  ok(await leu(S, fora), `deixar de fora: a conta é refeita pelo servidor — ${leituras(S).at(-1)}`);
  v = await mostra(page, 'mês · sem um');
  const partes = await partesNaTela(page);
  ok(v.ok && partes.length === 6 && soma(partes) === paginaDe('mês · sem um').loja.entrou.dividir.centavos, `deixar de fora: o total inteiro, entre os outros seis — ${soma(partes)} (faltou ${v.faltou})`);
  ok(await focoEm(page, 'gorjeta-titulo'), 'deixar de fora: o quadro some, e o cursor vai ao título');
  await botao(main, 'Voltar a incluir: Igor Martins').click();
  ok((await leu(S, `?mes=${MES}&loja=${CENTRO}`)) && (await mostra(page, 'mês · falta o ponto')).ok, 'voltar a incluir: a falta volta');
  ok(await focoEm(page, 'gorjeta-conferir'), 'voltar a incluir: o cursor vai ao que falta conferir');

  await botao(main, 'Deixar de fora neste mês').click();
  await mostra(page, 'mês · sem um');
  const previa = await baixar(page);
  ok(previa === `previa-da-${PLANILHA}` && S.pedidos.includes(`GET ${G}/planilha?loja=${CENTRO}&mes=${MES}&fora=${IGOR}`), `prévia: a planilha de antes de fechar diz que é prévia, e é a sem ele — ${previa}`);

  // a recusa não esquece quem ficou de fora
  let d = await abrirFechar(page);
  S.falhas.push({ rota: FECHAR, ...falhou('mês mudou') });
  await comOPin(d, 'Fechar o mês');
  ok((await noMain(page, ['A tela foi atualizada'])).ok && (await leu(S, fora)) && (await botao(main, 'Voltar a incluir: Igor Martins').isVisible()), 'a conta que mudou no meio: a tela lê de novo, com a mesma pessoa de fora');

  // fechado sem ele, e a planilha que o WhatsApp recusou
  d = await abrirFechar(page);
  ok((await chega(d, ['Quantas pessoas', '6'])).ok, 'fechar sem um: são seis pessoas');
  await comOPin(d, 'Fechar o mês');
  ok(await levou(S, FECHAR, { loja: CENTRO, mes: MES, versao: paginaDe('mês · sem um').loja.versao, fora: [IGOR], pin: PIN }), `fechar sem um: vai quem ficou de fora — ${texto(ultimo(S, FECHAR))}`);
  v = await mostra(page, 'fechou · a planilha não foi');
  ok((await avisou(page, 'Novembro fechado. A planilha não foi.')) && v.ok, `planilha que não foi: o mês fechou, e a tela diz por que ela não saiu — faltou ${v.faltou}`);
  ok(!(await botao(main, 'Voltar a incluir: Igor Martins').count()), 'fechado: quem ficou de fora não volta sem reabrir');
  await semAvisos(page);
  const { id } = paginaDe('fechou · a planilha não foi').loja.fechamento;
  await comOPin(await dialogo(page, main, 'Mandar a planilha', 'Mandar a planilha à contabilidade?', '#gorjeta-pin'), 'Mandar');
  ok((await avisou(page, R.mandou.mensagem)) && (await mostra(page, 'mês · mandado')).ok && envios(S, `POST ${G}/${id}/mandar`).length === 1, `planilha que não foi: "${R.mandou.mensagem}" na nova tentativa`);
  await fim('falta o ponto', a);
}

// ── até 20% na loja ──────────────────────────────────────────────────────────────────────
async function osVinte({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: servidor({ regra: 'regra · com a cláusula' }) });
  const { page, S } = a;
  const r = R['regra · com a cláusula'];
  const g = await abrirRegra(page, 'Mudar a regra');
  const t = await chega(g, ['Fica na loja, para os encargos', 'O que muda na conta do imposto', r.imposto.texto, r.imposto.fonte.nome]);
  ok(t.ok, `20%: a conta de 2027 ao lado da escolha, com a fonte — faltou ${t.faltam.join(' | ')}`);
  ok((await opcao(g, 'retem', 0).isChecked()) && (await opcao(g, 'retem', 10).count()) === 1, '20%: nasce em nada, e só até onde a convenção deixa');
  await opcao(g, 'retem', 20).check();
  S.falhas.push({ rota: REGRA, semRede: true, aplica: true });
  await botao(g, 'Confirmar a regra').click();
  ok((await chega(g, [SEM_RESPOSTA])).ok, '20%: a resposta que se perdeu não vira "não gravou"');
  await botao(g, 'Confirmar a regra').click();
  const toques = envios(S, REGRA).map((e) => e.corpo.pedido);
  ok((await avisou(page, 'Já estava gravado.')) && toques.length === 2 && toques[0] === toques[1], `20%: a nova tentativa leva a mesma chave — ${toques.join(' × ')}`);
  ok(await levou(S, REGRA, oQueConfirma('regra · com a cláusula')), `20%: muda só o que fica na loja — ${umaLinha(JSON.stringify(ultimo(S, REGRA)), 600)}`);

  const v = await mostra(page, 'mês · com 20%');
  const { entrou } = paginaDe('mês · com 20%').loja;
  const partes = await partesNaTela(page);
  ok(v.ok, `20%: o que fica e o que se divide, com o recado do imposto — faltou ${v.faltou}`);
  ok(soma(partes) === entrou.dividir.centavos && soma(partes) - entrou.fica.centavos === entrou.total.centavos, `20%: as partes e o que fica na loja somam o total — ${soma(partes)} e ${-entrou.fica.centavos}`);
  await semAvisos(page);
  const d = await abrirFechar(page);
  ok((await chega(d, ['Fica na loja', 'R$ 1.685,28', 'A planilha fica aqui para baixar: falta cadastrar o contador.'])).ok, '20%: a pergunta de fechar diz quanto fica na loja, e que falta o contador');
  await comOPin(d, 'Fechar o mês');
  ok((await avisou(page, R['fechou · sem contador'].mensagem)) && (await mostra(page, 'fechou · sem contador')).ok, `20%: "${R['fechou · sem contador'].mensagem}"`);
  const main = page.locator('main');
  ok((await elo(main, 'Pessoas › Gerenciamento de ponto › Desligamento de colaborador').getAttribute('href')) === '/pessoas' && !(await main.getByRole('button', { name: /^Mandar/ }).count()), 'sem contador: o caminho do cadastro, e nenhum botão de mandar');
  await fim('20%', a);
}

// ── outros meses ─────────────────────────────────────────────────────────────────────────
async function outrosMeses({ abrir, fim, ok }) {
  // por igual: os pontos e as horas não aparecem
  let a = await abrir(1280, { S: servidor({ pagina: 'mês · por igual' }) });
  let v = await mostra(a.page, 'mês · por igual');
  let partes = await partesNaTela(a.page);
  const titulos = (await a.page.locator('main table th').allTextContents()).join('|');
  ok(v.ok && titulos === 'Pessoa|Parte', `por igual: só a pessoa e a parte — ${titulos} (faltou ${v.faltou})`);
  ok(soma(partes) === 842640 && Math.max(...partes) - Math.min(...partes) === 1, `por igual: a mesma parte, e o centavo que sobra vai para o primeiro — ${partes.join(' ')}`);
  await comOPin(await abrirFechar(a.page), 'Fechar o mês');
  ok((await avisou(a.page, R['fechou · por igual'].mensagem)) && (await mostra(a.page, 'fechou · por igual')).ok, 'por igual: fecha como os outros');
  await fim('por igual', a);

  // com o pacote do contador ligado: não vai duas vezes
  a = await abrir(1280, { S: servidor({ pagina: 'mês · no pacote' }) });
  const main = a.page.locator('main');
  const caminho = elo(main, 'Financeiro › Pacote do contador');
  v = await mostra(a.page, 'mês · no pacote');
  ok(v.ok && (await caminho.getAttribute('href')) === '/financeiro?pacote=mes', `no pacote: diz por onde vai, com o caminho — faltou ${v.faltou}`);
  await comOPin(await abrirFechar(a.page), 'Fechar o mês');
  ok((await avisou(a.page, R['fechou · no pacote'].mensagem)) && (await mostra(a.page, 'fechou · no pacote')).ok, `no pacote: "${R['fechou · no pacote'].mensagem}"`);
  ok(!(await main.getByRole('button', { name: /^Mandar/ }).count()) && (await caminho.isVisible()) && (await botao(main, 'Baixar a planilha').isVisible()), 'no pacote: nenhum botão de mandar por fora, e baixar continua');
  await fim('no pacote', a);

  // a função sem pontos, a pessoa sem função e a taxa sem loja
  a = await abrir(1280, { S: servidor({ pagina: 'mês · faltam os pontos' }) });
  v = await mostra(a.page, 'mês · faltam os pontos');
  ok(v.ok && (await a.page.locator('main').getByText('Falta dizer', { exact: true }).count()) === 4, `faltam os pontos: diz de que função e de quem — faltou ${v.faltou}`);
  const { onde } = paginaDe('mês · faltam os pontos').loja.conferir.find((x) => x.chave === 'funcao');
  ok((await elo(a.page.locator('main'), onde.texto).getAttribute('href')) === onde.rota, `faltam os pontos: a função da pessoa se resolve em ${onde.texto}`);
  const g = await abrirRegra(a.page, 'Mudar a regra', quadro(a.page, 'Para conferir'));
  ok(await g.isVisible(), 'faltam os pontos: "Mudar a regra" abre a gaveta com os pontos');
  await fim('faltam os pontos', a);

  a = await abrir(1280, { S: servidor({ pagina: 'mês · sem ponto' }) });
  v = await mostra(a.page, 'mês · sem ponto');
  ok(v.ok && !(await a.page.locator('main table').count()) && !(await botao(a.page.locator('main'), 'Fechar com o PIN').count()), `ninguém na divisão: diz o que conferir, sem lista vazia — faltou ${v.faltou}`);
  await fim('ninguém na divisão', a);
}

// ── o gerente ────────────────────────────────────────────────────────────────────────────
async function oGerente({ abrir, fim, ok }) {
  const DO_PRESIDENTE = ['Fechar com o PIN', 'Baixar a planilha', 'Mudar a regra', 'Dizer como dividir', 'Perguntar à contabilidade', 'Deixar de fora neste mês', 'Reabrir o mês', 'Mandar de novo', 'Foi para a folha'];
  /** A vista dele: tudo o que veio está na tela, nenhum botão do presidente, e nenhum valor em reais quando ele não vê. */
  const vista = async (page, nome, comValores = false) => {
    const v = await mostra(page, nome);
    ok(v.ok, `gerente, ${nome}: o que o servidor mandou — faltou ${v.faltou}`);
    const achado = (await page.evaluate(() => document.body.innerText)).match(/.{0,30}R\$.{0,30}/);
    ok(comValores ? !!achado : !achado, `gerente, ${nome}: ${comValores ? 'com os valores' : 'nenhum valor em reais'}${achado ? ` — "${umaLinha(achado[0])}"` : ''}`);
    const sobra = [];
    for (const b of DO_PRESIDENTE) if (await botao(page.locator('main'), b).count()) sobra.push(b);
    ok(!sobra.length && !(await page.locator('#gorjeta-loja').count()), `gerente, ${nome}: nenhum botão do presidente, e só a loja dele — ${sobra.join(' | ')}`);
  };

  const a = await abrir(1280, { S: doGerente(), token: GERENTE });
  const { page, S } = a;
  const main = page.locator('main');
  await vista(page, 'mês · gerente');
  ok((await main.getByText('Só o presidente', { exact: true }).count()) === 7, 'gerente: a parte de cada um é só do presidente');
  const { conferencia } = paginaDe('mês · gerente').loja;
  await botao(main, 'Conferi as horas e os pontos').click();
  ok(await levou(S, `POST ${G}/conferi`, { loja: CENTRO, mes: MES, versao: conferencia.versao }), `gerente: confere o que viu — ${texto(ultimo(S, `POST ${G}/conferi`))}`);
  ok((await avisou(page, R.conferiu.mensagem)) && (await mostra(page, 'conferiu')).ok && (await sumiu(botao(main, 'Conferi as horas e os pontos'))), `gerente: "${R.conferiu.mensagem}"`);
  ok(await focoEm(page, 'gorjeta-titulo'), 'gerente: conferido, o cursor vai ao título');
  ok(!S.doPresidente.length, `gerente: nenhum pedido do que é do presidente — ${S.doPresidente.join(' | ')}`);
  await fim('gerente', a);

  // as horas que mudaram no meio
  const b = await abrir(1280, { S: doGerente(), token: GERENTE });
  await mostra(b.page, 'mês · gerente');
  b.S.pagina = 'recusa · as horas mudaram';
  await botao(b.page.locator('main'), 'Conferi as horas e os pontos').click();
  ok((await noMain(b.page, ['A tela foi atualizada', R['recusa · as horas mudaram'].corpo.message])).ok && (await mostra(b.page, 'recusa · as horas mudaram')).ok, 'gerente: se as horas mudaram no meio, a tela mostra as de agora para conferir de novo');
  await fim('gerente, as horas mudaram', b);

  for (const [pagina, comValores] of [['mês · sem regra · gerente', false], ['mês · falta o ponto · gerente', false], ['mês · fechado · gerente', false], ['mês · mudou depois · gerente', false], ['mês · gerente com valores', true]]) {
    const c = await abrir(1280, { S: doGerente({ pagina }), token: GERENTE });
    await vista(c.page, pagina, comValores);
    if (pagina === 'mês · mudou depois · gerente') ok((await noMain(c.page, ['Mudou depois de fechar', 'Quem reabre é o presidente.'])).ok, 'gerente: o que mudou depois, e quem reabre');
    ok(!c.S.doPresidente.length, `gerente, ${pagina}: nenhum pedido do que é do presidente — ${c.S.doPresidente.join(' | ')}`);
    await fim(`gerente, ${pagina}`, c);
  }
}

// ── a pessoa, em Meu ponto ───────────────────────────────────────────────────────────────
async function aPessoa({ abrir, fim, ok }) {
  const meuPonto = (campos, w = 1280) => abrir(w, { S: servidor({ nivel: 'execucao', ...campos }), token: GARCONETE, caminho: '/meu-ponto', espera: 'main' });
  const bloco = (page) => page.locator('[data-minha-gorjeta]');
  const parte = (m) => [`${m.nome}: ${reais(m.centavos)}`, 'Entra no seu contracheque.', 'Total da loja no mês', reais(m.total), 'Para a equipe', reais(m.equipe), 'Os seus pontos', m.pontos, ...(m.horas ? ['As suas horas', m.horas] : [])];
  const outros = paginaDe('fechou').loja.divisao.linhas.map((l) => l.nome).filter((n) => !n.startsWith('Elisa'));

  let a = await meuPonto({});
  let t = await chega(bloco(a.page), [...parte(R.minha.meses[0]), 'Você vê só a sua parte. Algo errado nas horas? Fale com a gerência.']);
  ok(t.ok, `pessoa: a parte dela no mês fechado — faltou ${t.faltam.join(' | ')}`);
  const tela = await a.page.evaluate(() => document.body.innerText);
  ok(!outros.some((n) => tela.includes(n)) && !a.S.pedidos.some((p) => p.includes(G)), 'pessoa: nenhum nome de outra pessoa, e nenhum pedido da tela da gestão');
  ok(!(await a.page.locator('#minha-gorjeta-mes').count()), 'pessoa: com um mês só, não há o que escolher');
  await fim('pessoa', a);

  a = await meuPonto({ minha: 'minha · dois meses' });
  const [novembro, outubro] = R['minha · dois meses'].meses;
  t = await chega(bloco(a.page), parte(novembro));
  ok(t.ok && !(await bloco(a.page).getByText('As suas horas').count()), `pessoa: a divisão por igual não fala de horas — faltou ${t.faltam.join(' | ')}`);
  await a.page.locator('#minha-gorjeta-mes').selectOption({ label: outubro.nome });
  t = await chega(bloco(a.page), parte(outubro));
  ok(t.ok, `pessoa: escolhe o outro mês — faltou ${t.faltam.join(' | ')}`);
  await fim('pessoa, dois meses', a);

  a = await meuPonto({ minha: 'minha · aberta' });
  t = await chega(bloco(a.page), [R['minha · aberta'].aberto.nome, R['minha · aberta'].aberto.texto]);
  ok(t.ok && !/R\$/.test(await bloco(a.page).innerText()), `pessoa: antes de fechar, diz isso, sem valor nenhum — faltou ${t.faltam.join(' | ')}`);
  await fim('pessoa, mês aberto', a);

  // onde não há nada a mostrar, o ponto continua como sempre
  for (const [nome, campos] of [
    ['nada fechado', { minha: 'minha · nada' }],
    ['desligada', { ligada: false }],
    ['a leitura que falha', { falhas: [{ rota: 'GET /minha-gorjeta', status: 500, sempre: true }] }],
    ['um servidor de antes', { falhas: [{ rota: 'GET /minha-gorjeta', status: 200, corpo: [], sempre: true }] }],
  ]) {
    a = await meuPonto(campos);
    ok(await ate(() => a.S.pedidos.includes('GET /minha-gorjeta')), `pessoa, ${nome}: a tela pergunta`);
    await a.page.waitForTimeout(400);
    ok(!(await bloco(a.page).count()) && (await a.page.getByRole('heading', { name: 'Meu ponto' }).first().isVisible()), `pessoa, ${nome}: o bloco não aparece, e o ponto continua ali`);
    await fim(`pessoa, ${nome}`, a);
  }
}

// ── os estados ───────────────────────────────────────────────────────────────────────────
async function osEstados({ abrir, fim, ok }) {
  let a = await abrir(1280, { S: servidor({ atrasos: { [`GET ${G}`]: 1500 }, falhas: [{ rota: `GET ${G}`, status: 500 }] }), espera: 'main' });
  ok((await noMain(a.page, ['Carregando a gorjeta…'])).ok, 'estados: "Carregando a gorjeta…" enquanto o mês não vem');
  ok((await noMain(a.page, ['Não consegui ler a gorjeta agora.'])).ok && !(await a.page.locator(TITULO).count()), 'estados: o mês que não veio diz isso');
  await botao(a.page.locator('main'), 'Tentar de novo').click();
  ok((await mostra(a.page, 'mês')).ok, 'estados: a nova tentativa abre');
  await fim('estados', a);

  a = await abrir(1280, { S: servidor({ ligada: false }), espera: 'main' });
  ok((await noMain(a.page, ['Esta tela não está aberta para você'])).ok && !a.S.pedidos.some((p) => p.includes(G)), 'estados: desligada, nada da gorjeta é pedido');
  await fim('desligada', a);
  a = await abrir(1280, { S: servidor({ nivel: 'supervisao' }), token: SUPERVISAO, espera: 'main' });
  ok((await noMain(a.page, ['Só o presidente e o gerente veem os prazos'])).ok && !a.S.pedidos.some((p) => p.includes(G)), 'estados: a supervisão não vê nem pede');
  await fim('supervisão', a);
}

// ── os ajustes da gorjeta ────────────────────────────────────────────────────────────────
async function osAjustes({ abrir, fim, ok }) {
  const a = await abrir(1280, { caminho: '/prazos-pessoas?parte=ajustes', espera: '#prazos-ajustes-titulo' });
  const { page, S } = a;
  const main = page.locator('main');
  const chave = (nome) => main.getByRole('switch', { name: nome, exact: true });
  const daGerencia = 'A gerência vê a parte de cada um na gorjeta';
  const t = await chega(main, ['Como dividir, e o que fica na loja', ...DOS_PRAZOS.ajustes.gorjeta.flatMap((l) => [l.loja, l.texto]), 'Cada pessoa vê a parte dela', 'Fechar o mês', 'Só você, com o PIN', daGerencia]);
  ok(t.ok, `ajustes: a regra de cada loja, quem vê e quem fecha — faltou ${t.faltam.join(' | ')}`);
  ok((await chave('Cada pessoa vê a parte dela').getAttribute('aria-checked')) === 'true' && (await chave(daGerencia).getAttribute('aria-checked')) === 'false', 'ajustes: a pessoa nasce vendo a dela, e a gerência, sem ver a de ninguém');
  await chave(daGerencia).click();
  await botao(main, 'Salvar alterações').click();
  ok(await levou(S, 'POST /prazos-pessoas/ajustes', { versao: DOS_PRAZOS.ajustes.versao, gorjetaGerenciaVe: true }), `ajustes: vai só o que mudou — ${texto(ultimo(S, 'POST /prazos-pessoas/ajustes'))}`);
  await avisou(page, 'Ajustes salvos.');
  await semAvisos(page);

  // a regra se muda na parte dela, e a mudança por salvar não se perde calada
  await chave('Cada pessoa vê a parte dela').click();
  await botao(main, 'Mudar em Gorjeta').click();
  const d = alerta(page, 'Sair sem salvar?');
  ok(await aparece(d), 'ajustes: ir à Gorjeta com algo por salvar pergunta antes');
  await botao(d, 'Sair sem salvar').click();
  ok((await aparece(page.locator(TITULO))) && page.url().endsWith('?parte=gorjeta'), 'ajustes: "Mudar em Gorjeta" abre a parte dela');
  ok(await ate(() => page.evaluate(() => document.activeElement?.textContent.trim() === 'Gorjeta' && document.activeElement?.getAttribute('aria-pressed') === 'true')), 'ajustes: com o cursor no nome da parte que abriu');
  await fim('ajustes', a);

  // e o caminho de volta: o que se resolve na convenção
  const b = await abrir(1280);
  const g = await abrirRegra(b.page, 'Mudar a regra');
  ok((await elo(g, 'Pessoas › Prazos e sindicato › Sindicato').getAttribute('target')) === '_blank', 'regra: a ficha da convenção abre em outra aba, sem perder o que a pessoa escreveu');
  await b.page.keyboard.press('Escape');
  await sumiu(g);
  await botao(grupo(b.page, 'Partes de Prazos e sindicato'), 'Sindicato').click();
  ok(await aparece(b.page.locator('#sindicato-titulo')), 'partes: Prazos, Sindicato e Gorjeta trocam sem sair da tela');
  await fim('partes', b);
}

// ── a virada da tabela para os cartões, 1 px por vez (ERR-2031) ──────────────────────────
async function aVirada({ abrir, fim, ok }) {
  for (const pagina of ['mês', 'mês · falta o ponto']) {
    const a = await abrir(1720, { S: servidor({ pagina }) });
    await aViradaDaTabela(a.page, ok, pagina);
    await fim(`virada, ${pagina}`, a);
  }
}

// ── o layout, nas 16 larguras ────────────────────────────────────────────────────────────
/** A mesma resposta com os maiores valores que uma loja pode ter: é só para a medida (ERR-2003). */
const DINHEIRO = ['centavos', 'total', 'equipe'];
const comValoresGrandes = (v, campoDele = '') => {
  if (typeof v === 'number') return DINHEIRO.includes(campoDele) ? v * 1234 : v;
  if (typeof v === 'string') return campoDele === 'valor' && v.startsWith('R$') ? 'R$ 11.234.567,89' : v;
  if (Array.isArray(v)) return v.map((x) => comValoresGrandes(x));
  return v && Object.fromEntries(Object.entries(v).map(([k, x]) => [k, comValoresGrandes(x, k)]));
};
R['só para medir'] = comValoresGrandes(R['mês · com 20%']);
R['só para medir · minha'] = comValoresGrandes(R['minha · dois meses']);

async function oLayout({ abrir, fim, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  /** A tela rola por dentro do Shell: com a janela alta, a foto sai com tudo. */
  const guardar = async (page, w, nome) => {
    if (!FOTOS.includes(w)) return;
    const antes = page.viewportSize();
    await page.setViewportSize({ width: w, height: 2000 });
    await page.screenshot({ path: foto(`${nome.replace(/[^\p{L}\d]+/gu, '-')}-${w}.png`) }).catch(() => {});
    await page.setViewportSize(antes);
  };
  const inteira = async (page, w, nome, peca, sel) => {
    await conferir(page, `${w}px ${nome}`, peca, sel);
    const partidos = await valoresPartidos(page, sel ?? '[role="dialog"], [role="alertdialog"]');
    ok(!partidos.length, `${w}px ${nome}: nenhum valor partido em duas linhas ${partidos.join(' | ')}`);
    await guardar(page, w, nome);
  };
  const aTela = async (page, w, nome, pagina) => {
    await mostra(page, pagina);
    await inteira(page, w, nome, page.locator(TITULO), 'main');
  };
  const medirDialogo = async (page, w, toque, titulo, espera, { arrumar, nome = titulo } = {}) => {
    const d = await dialogo(page, page.locator('main'), toque, titulo, espera);
    await arrumar?.(d);
    await inteira(page, w, nome, d);
    return d;
  };
  const eFechar = async (page, w, ...args) => esc(page, await medirDialogo(page, w, ...args), page.locator(TITULO), `${w}px "${args[1]}"`);

  const naLargura = async (w) => {
    const todas = [320, 375, 768, 1280].includes(w);

    // o mês, a regra com a conta do imposto, e fechar
    let a = await abrir(w, { S: servidor({ pagina: 'mês · conferido', regra: 'regra · com a cláusula' }) });
    let { page } = a;
    await aTela(page, w, 'mês', 'mês · conferido');
    const g = await medirDialogo(page, w, 'Mudar a regra', 'Como a gorjeta se divide, Loja Centro', '#regra-forma-horas', {
      nome: 'regra',
      arrumar: async (x) => {
        await opcao(x, 'retem', 20).check();
        await pontos(x, 'Atendente').fill('1,5');
        await pontos(x, 'Caixa').fill('');
        await chega(x, ['De 1 a 100, sem vírgula.', 'Faltam os pontos']);
      },
    });
    await page.keyboard.press('Escape');
    const sair = alerta(page, 'Sair sem salvar?');
    await inteira(page, w, 'sair sem salvar', sair);
    await botao(sair, 'Sair sem salvar').click();
    await sumiu(g);
    await eFechar(page, w, 'Fechar com o PIN', 'Fechar a gorjeta de novembro?', '#gorjeta-pin', { nome: 'fechar' });
    ok(!a.S.envios.length, `${w}px: abrir e fechar as peças não grava nada — ${a.S.envios.map((e) => e.rota).join(' | ')}`);
    await fim(`${w}px mês`, a);

    // depois de fechado, com o que mudou, e os três diálogos de lá
    a = await abrir(w, { S: servidor({ pagina: 'mês · mudou depois' }) });
    ({ page } = a);
    await mostra(page, 'mês · mudou depois');
    await botao(page.locator('main'), 'Mostrar tudo').click();
    await aTela(page, w, 'fechado', 'mês · mudou depois');
    if (todas) {
      await eFechar(page, w, 'Reabrir o mês', 'Reabrir novembro de 2026?', '#gorjeta-motivo', { nome: 'reabrir' });
      await eFechar(page, w, 'Mandar de novo', 'Mandar a planilha à contabilidade?', '#gorjeta-pin', { nome: 'mandar' });
      await eFechar(page, w, 'Perguntar à contabilidade', R['recado da folha'].titulo, '#recado-pin', { nome: 'perguntar' });
    }
    await fim(`${w}px fechado`, a);

    // faltando o ponto, e com a pessoa de fora
    a = await abrir(w, { S: servidor({ pagina: 'mês · falta o ponto' }) });
    await aTela(a.page, w, 'falta o ponto', 'mês · falta o ponto');
    await botao(a.page.locator('main'), 'Deixar de fora neste mês').click();
    await aTela(a.page, w, 'sem um', 'mês · sem um');
    await fim(`${w}px falta o ponto`, a);

    // os maiores valores, na tela e no diálogo
    a = await abrir(w, { S: servidor({ pagina: 'só para medir' }) });
    await aTela(a.page, w, 'valores grandes', 'só para medir');
    await eFechar(a.page, w, 'Fechar com o PIN', 'Fechar a gorjeta de novembro?', '#gorjeta-pin', { nome: 'fechar com valores grandes' });
    await fim(`${w}px valores grandes`, a);

    // o gerente, e a pessoa em Meu ponto
    a = await abrir(w, { S: doGerente(), token: GERENTE });
    await aTela(a.page, w, 'gerente', 'mês · gerente');
    await fim(`${w}px gerente`, a);
    a = await abrir(w, { S: servidor({ nivel: 'execucao', minha: 'só para medir · minha' }), token: GARCONETE, caminho: '/meu-ponto', espera: '[data-minha-gorjeta]' });
    await inteira(a.page, w, 'minha gorjeta', a.page.locator('[data-minha-gorjeta]'), '[data-minha-gorjeta]');
    await fim(`${w}px minha gorjeta`, a);

    if (!todas) return;
    for (const [nome, pagina] of [['sem regra', 'mês · sem regra'], ['faltam os pontos', 'mês · faltam os pontos'], ['ninguém na divisão', 'mês · sem ponto'], ['no pacote', 'fechou · no pacote']]) {
      a = await abrir(w, { S: servidor({ pagina }) });
      await aTela(a.page, w, nome, pagina);
      await fim(`${w}px ${nome}`, a);
    }
  };
  for (const w of larguras) await naLargura(w).catch((e) => ok(false, `${w}px: a largura parou — ${umaLinha(e?.message ?? e, 420)}`));

  // trocar de largura não fecha o que está aberto (ERR-347)
  const a = await abrir(1440, { S: servidor({ regra: 'regra · com a cláusula' }) });
  const g = await abrirRegra(a.page, 'Mudar a regra');
  await pontos(g, 'Caixa').fill('7');
  for (const w of [375, 1440, 320]) {
    await a.page.setViewportSize({ width: w, height: 900 });
    await ate(() => a.page.evaluate((x) => window.innerWidth === x, w));
    await a.page.waitForTimeout(400);
    ok((await g.isVisible()) && (await pontos(g, 'Caixa').inputValue()) === '7', `de 1440 para ${w}px: a gaveta continua aberta, com o que foi escrito`);
  }
  await fim('trocar de largura', a);
}

const BLOCOS = [semARegra, aRegra, oMes, oLinkDoAviso, oFechamento, depoisDeFechado, faltaOPonto, osVinte, outrosMeses, oGerente, aPessoa, osEstados, osAjustes, aVirada, oLayout];
export default async function roteiroDaGorjeta({ nav, base, ok, foto, larguras }) {
  const padrao = { servidor, token: PRESIDENTE, caminho: TELA, espera: TITULO };
  await osBlocos(BLOCOS, { ...paginas({ nav, base, ok, ligar: ligarServidor, loja: CENTRO, agora: AGORA, padrao }), ok, foto, larguras });
}
