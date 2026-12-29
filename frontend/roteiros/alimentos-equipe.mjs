// Roteiro de tela da EQUIPE DA COZINHA E DOS PROCEDIMENTOS (fase S3 da "Segurança dos alimentos", mig 637;
// `mockups/regem-seguranca-dos-alimentos.html`, aba "Equipe e papéis", SA-10 a SA-14), contra o app buildado, com o servidor simulado de
// `alimentos-simulados.mjs`: cada resposta é a que a porta devolveu num banco de teste (ERR-1919).
// - Checklist & registros › Equipe e procedimentos: a faixa, o que falta para a regra nova, cada pessoa com o curso e o exame, as situações
//   contadas, os procedimentos, o cartaz e a pasta, uma loja por vez; carregando, erro, releitura que falha, primeira vez e desligada;
// - a gaveta de CADA pessoa e de CADA procedimento, com os textos e os botões que o servidor mandou, e cada botão no seu diálogo, com o corpo
//   exato: o curso (com a foto lida, pela metade, papel de saúde e a leitura que falhou), mandar para Tarefas, desfazer, a data do exame, longe
//   da comida hoje SEM lugar para o motivo, responder, mudar o texto, assinar com o PIN, mandar para quem falta, as pias e a foto do cartaz;
//   o que mudou no meio e a resposta que se perdeu;
// - o cartaz e a pasta em PDF; as funções; os ajustes de Configurações › Cozinha e alimentos, do presidente e do gerente; o bloco de Tarefas;
// - o layout: nas 16 larguras, o que muda de arranjo; em quatro, CADA gaveta e CADA diálogo aberto, também com nomes compridos (V45); trocar
//   de largura não fecha o diálogo (ERR-347); em volta da largura em que a tabela vira cartões, 1 px por vez, nenhuma barra (ERR-2031).
// `ROTEIRO_SO=oCurso,osProcedimentos`: só esses blocos (para acertar uma tela).
import { isDeepStrictEqual } from 'node:util';
import { umaLinha } from './comum.mjs';
import { alerta, ate, avisou, chega, focoEm, semAvisos, sumiu } from './medidas.mjs';
import {
  CENTRO, CHAVE, CURSO_ONDE, DA_REDE, HOJE, NORTE, O_CURSO, PESSOA, PIN, R, RESPOSTAS, UMA_FOTO, aparece, botao, campo, desligado, dialogo, elo, envios,
  escolha, gravarAjustes, inteiro, leituras, levou, limpo, osNomes, painel, palco, porOPin, servidor, texto, ultimo,
} from './alimentos-simulados.mjs';

const TELA = '/docs?aba=equipe';
const DO_NORTE = `${TELA}&loja=${NORTE.id}`;
const AJUSTES = '/config/cozinha';
const TITULO = '#equipe-pessoas';
const P = '/seguranca-alimentos';
const ABA = `GET ${P}/equipe`;

const daPessoa = (apelido, acao) => `POST ${P}/pessoas/${PESSOA[apelido]}/${acao}`;
const daPeca = (peca, acao) => `POST ${P}/procedimentos/${peca}/${acao}`;
const resumo = (page) => page.locator(TITULO).locator('xpath=ancestor-or-self::*[contains(., "pessoa")][1]');
const NOME_DA_SITUACAO = { falta: 'Falta algo', vence: 'Vence logo', ok: 'Em dia' };
const naTela = async (page) => (await page.locator('main [role="group"][aria-label="Situação"] button').allTextContents()).map(limpo).join('|');
const contagemDe = (aba) =>
  [`Todos ${aba.pessoas.length}`, ...Object.entries(NOME_DA_SITUACAO).flatMap(([s, n]) => (aba.pessoas.some((p) => p.situacao === s) ? [`${n} ${aba.pessoas.filter((p) => p.situacao === s).length}`] : []))].join('|');
const linhaDa = (page, nome) => page.locator('main').locator('tr, li').filter({ has: botao(page, `Abrir: ${nome}`) }).last();
/** Abre a gaveta de uma pessoa ou de um procedimento pela lista. */
async function abrirGaveta(page, nome, corpo) {
  await botao(page.locator('main'), `Abrir: ${nome}`).first().click();
  const g = painel(page, nome);
  await g.locator(corpo).waitFor();
  return g;
}
const abrirPessoa = (page, apelido, nome = R.gavetas[apelido].nome) => abrirGaveta(page, nome, '#equipe-pessoa');
const abrirPeca = (page, nome) => abrirGaveta(page, nome, '#equipe-procedimento');
async function abrirPias(page) {
  await botao(page.locator('main'), 'Abrir: o cartaz e as pias').click();
  const g = painel(page, 'Cartaz de lavar as mãos');
  await g.locator('#equipe-pias').waitFor();
  return g;
}
const daLoja = (aba) => [aba.procedimentos.manual, ...aba.procedimentos.lista];
const LIMPEZA = R['procedimentos · centro'].limpeza;

// ── a simulação grava como o serviço ─────────────────────────────────────────────────────
async function aSimulacao({ ok }) {
  const S = servidor();
  const antes = S.ajustes[CENTRO.id];
  const veio = gravarAjustes(S, { lojaId: CENTRO.id, versao: antes.versao, responsavelId: PESSOA.rafael, repetir: 24, cursoOnde: 'https://outro.exemplo.org.br/curso', lerAnvisa: false, quemChama: 'os_dois' });
  const semVersao = ({ versao, ...resto }) => resto;
  ok(isDeepStrictEqual(semVersao(veio.ajustes), semVersao(R['feito · ajustes'].ajustes)), 'simulação: os ajustes gravados são os que o serviço devolveu');
  ok(veio.ajustes.versao !== antes.versao && veio.ajustes.versao.length === antes.versao.length, 'simulação: e a versão anda');
}

// ── a aba ────────────────────────────────────────────────────────────────────────────────
async function aAba({ abrir, fim, ok }) {
  for (const w of [1280, 375]) {
    const a = await abrir(w, { caminho: TELA, espera: TITULO });
    const { page, S, main } = a;
    for (const [loja, aba] of [[CENTRO, R.abas.centro], [NORTE, R.abas.norte]]) {
      const r = `${w}px ${loja.nome}`;
      if (loja === NORTE) {
        await main.getByRole('combobox', { name: /Loja/ }).selectOption(NORTE.id);
        ok(await ate(() => leituras(S, ABA).at(-1) === `${ABA}?lojaId=${NORTE.id}`), `${r}: trocar de loja lê a outra — ${leituras(S, ABA).at(-1)}`);
      } else ok(leituras(S, ABA)[0] === ABA, `${r}: a 1ª leitura é a da loja do alto da tela — ${leituras(S, ABA).join(' | ')}`);
      let t = await chega(main, [aba.faixa.titulo, aba.faixa.texto, `Quem responde pela cozinha: ${aba.responde}.`, 'A pasta do fiscal']);
      ok(t.ok, `${r}: a faixa do servidor e quem responde pela cozinha — faltou ${t.faltam.join(' | ')}`);
      ok(await ate(async () => (await naTela(page)) === contagemDe(aba)), `${r}: as situações contadas — ${await naTela(page)}`);
      const faltou = [];
      for (const p of aba.pessoas) {
        const v = await chega(linhaDa(page, p.nome), [p.nome, p.funcao, p.curso, p.exame, NOME_DA_SITUACAO[p.situacao]], 2500);
        if (!v.ok) faltou.push(`${p.nome}: ${v.faltam.join(', ')}`);
      }
      ok(!faltou.length, `${r}: cada pessoa com o curso, o exame e a situação — ${faltou.join(' | ')}`);
      const nomes = (await osNomes(main.getByRole('button', { name: /^Abrir: / }))).map((n) => n.replace('Abrir: ', ''));
      ok(isDeepStrictEqual(nomes, [...aba.pessoas.map((p) => p.nome), ...daLoja(aba).map((p) => p.nome), 'o cartaz e as pias']), `${r}: as pessoas e os procedimentos, na ordem do servidor — ${nomes.join(' | ')}`);
      t = await chega(main, daLoja(aba).flatMap((p) => [p.nome, p.texto, p.chip]).concat(aba.pias.texto, aba.pias.chip, aba.pasta.flatMap((p) => [p.nome, p.texto])));
      ok(t.ok, `${r}: cada procedimento, o cartaz e cada parte da pasta com a frase — faltou ${t.faltam.join(' | ')}`);
      const elos = await main.getByRole('link', { name: /^Ver: / }).evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')} ${e.getAttribute('href')}`));
      if (!aba.falta) ok(!elos.length && !(await main.getByText('O que falta para').count()), `${r}: sem regra do estado, não há "o que falta"`);
      else {
        t = await chega(main, [aba.falta.titulo, ...aba.falta.linhas.flatMap((l) => [l.titulo, l.detalhe])]);
        ok(t.ok, `${r}: o que falta para a regra nova, linha por linha — faltou ${t.faltam.join(' | ')}`);
        const doCardapio = aba.falta.linhas.filter((l) => ['pratos', 'etiquetas', 'pacote'].includes(l.chave));
        ok(doCardapio.length > 0 && isDeepStrictEqual(elos, doCardapio.map((l) => `Ver: ${l.titulo} /produtos?aba=avisos`)), `${r}: o que é do cardápio leva a Avisos ao cliente — ${elos.join(' | ')}`);
      }
    }
    // a situação filtra só as pessoas, e a loja nova começa em "Todos"
    const vence = R.abas.norte.pessoas.filter((p) => p.situacao === 'falta');
    await main.getByRole('button', { name: /^Falta algo \d+$/ }).click();
    ok(await ate(async () => (await main.getByRole('button', { name: /^Abrir: / }).count()) === vence.length + daLoja(R.abas.norte).length + 1), `${w}px: a situação mostra só quem falta`);
    ok((await chega(resumo(page), [`${vence.length} de ${R.abas.norte.pessoas.length} pessoas`])).ok, `${w}px: e o título diz quantas são — ${limpo(await resumo(page).textContent()).slice(0, 80)}`);
    await main.getByRole('combobox', { name: /Loja/ }).selectOption(CENTRO.id);
    ok(await ate(async () => (await naTela(page)) === contagemDe(R.abas.centro)) && (await main.getByRole('button', { name: /^Todos/ }).getAttribute('aria-pressed')) === 'true', `${w}px: a outra loja começa em "Todos"`);
    ok((await elo(main, 'Ajustes').getAttribute('href')) === `/config/cozinha?loja=${CENTRO.id}`, `${w}px: "Ajustes" leva a loja que está aberta`);
    ok(!S.envios.length, `${w}px: ver não grava nada`);
    await fim(`${w}px aba`, a);
  }
  // o gerente: só a loja dele, sem os ajustes e sem o leitor de fotos
  const g = await abrir(1280, { S: servidor({ quem: 'gerente' }), caminho: TELA, espera: TITULO });
  ok((await chega(g.main, [CENTRO.nome])).ok && !(await g.main.getByRole('combobox', { name: /Loja/ }).count()) && !(await elo(g.main, 'Ajustes').count()), 'gerente: só a loja dele, sem escolher loja nem ajustes');
  const m = await abrirPessoa(g.page, 'ana');
  const d = await dialogo(g.page, m, 'Anotar o curso: Ana', 'Anotar o curso');
  ok(!(await d.locator('input[type="file"]').count()) && (await focoEm(g.page, (await campo(d, 'Quando foi feito').getAttribute('id')) ?? '?')), 'gerente: sem o leitor de fotos, o diálogo começa pelo dia');
  await fim('gerente', g);
}

// ── os estados ───────────────────────────────────────────────────────────────────────────
async function osEstados({ abrir, fim, ok }) {
  const NAO = 'Não consegui carregar a equipe agora.';
  let soltar;
  const presa = new Promise((r) => (soltar = r));
  const a = await abrir(1280, { S: servidor({ atrasos: { [ABA]: presa }, falhas: [{ rota: ABA, status: 500, sempre: true }] }), caminho: TELA, espera: 'section[aria-label="Equipe e procedimentos"]' });
  const { page, S, main } = a;
  ok((await chega(main, ['Carregando a equipe'])).ok, 'estados: carregando');
  soltar();
  ok((await chega(main, [NAO])).ok, 'estados: a leitura que falhou diz isso');
  // O topo do app remonta a parte quando a loja em uso chega: a leitura pode ir duas vezes, e a falha vale para as duas.
  S.falhas.length = 0;
  await botao(main, 'Tentar de novo').click();
  ok(await aparece(page.locator(TITULO)), 'estados: "Tentar de novo" traz a aba');
  // a releitura que falha guarda a de antes, com o aviso
  S.falhas.push({ rota: ABA, status: 503 });
  const g = await abrirPessoa(page, 'rafael');
  await botao(g, 'Tirar da comida hoje: Rafael').click();
  await avisou(page, R['feito · fora da comida'].feito);
  ok((await chega(main, ['O que está aqui é da leitura de antes.'])).ok && (await page.locator(TITULO).count()) === 1, 'estados: a releitura que falhou guarda a tela, com o aviso');
  await page.keyboard.press('Escape');
  await sumiu(g);
  await botao(main, 'Tentar de novo').click();
  ok((await chega(linhaDa(page, 'Rafael'), ['Hoje, longe da comida'])).ok, 'estados: e a nova leitura mostra quem saiu da comida');
  // a gaveta que não abriu, e a de quem não está mais na lista
  S.falhas.push({ rota: `GET ${P}/pessoas/${PESSOA.ana}`, status: 500 });
  await botao(main, 'Abrir: Ana').click();
  const v = painel(page, 'Pessoa');
  ok((await chega(v, ['Não consegui abrir esta pessoa agora. Nada mudou.'])).ok, 'estados: a gaveta que não abriu diz isso');
  await botao(v, 'Tentar de novo').click();
  ok(await aparece(painel(page, 'Ana').locator('#equipe-pessoa')), 'estados: e a nova tentativa abre');
  await page.keyboard.press('Escape');
  S.falhas.push({ rota: `GET ${P}/pessoas/${PESSOA.bia}`, status: 404, corpo: { statusCode: 404, message: 'Esta pessoa não está mais na equipe desta loja.' } });
  await botao(main, 'Abrir: Bia').click();
  ok((await chega(v, ['Esta pessoa não está mais na equipe desta loja.'])).ok && !(await botao(v, 'Tentar de novo').count()), 'estados: quem saiu da lista: diz isso, sem prometer nova tentativa');
  await fim('estados', a);

  for (const [quem, nome, tem, naoTem] of [
    ['presidente', 'primeira vez', ['Primeiro, diga que funções mexem com a comida', 'Escolher as funções'], ['Quem diz é o presidente.']],
    ['gerente', 'primeira vez · gerente', ['Primeiro, diga que funções mexem com a comida', 'Quem diz é o presidente.'], ['Escolher as funções']],
  ]) {
    const v1 = await abrir(1280, { S: servidor({ quem, aba: nome }), caminho: TELA, espera: TITULO });
    const t = await chega(v1.main, [...tem, ...R[nome].semResposta.map((f) => `${f.nome}: ${f.pessoas.join(', ')}`)]);
    ok(t.ok, `${nome}: diz o que falta escolher, com quem está em cada função — faltou ${t.faltam.join(' | ')}`);
    ok(!(await v1.main.getByText(naoTem[0]).count()), `${nome}: e não mostra "${naoTem[0]}"`);
    await fim(nome, v1);
  }
  // desligada, ou de quem não é da gestão: a parte não existe, e nada é pedido
  for (const [nome, S1] of [['desligada', servidor({ ligada: false })], ['supervisão', servidor({ quem: 'supervisao' })]]) {
    const v2 = await abrir(1280, { S: S1, caminho: TELA });
    await ate(() => S1.pedidos.some((p) => p.startsWith('GET /modulos/meus')));
    await v2.page.waitForTimeout(500);
    ok(!(await v2.page.getByText('Equipe e procedimentos').count()) && !leituras(S1, ABA).length, `${nome}: sem a parte no menu das partes, e nenhuma leitura dela`);
    await fim(nome, v2);
  }
  // sem saber se existe aqui, a própria parte pergunta, e o servidor decide
  const semSaber = [{ rota: 'GET /modulos/meus', status: 500, sempre: true }];
  const b = await abrir(1280, { S: servidor({ ligada: false, falhas: semSaber }), caminho: TELA });
  ok((await chega(b.main, [R['recusa · desligada'].corpo.message])).ok, 'sem saber se existe: a recusa do servidor aparece como ela é');
  await fim('sem saber, desligada', b);
  const c = await abrir(1280, { S: servidor({ falhas: semSaber }), caminho: TELA, espera: TITULO });
  ok((await naTela(c.page)) === contagemDe(R.abas.centro), 'sem saber se existe: com a peça ligada, a aba abre');
  await fim('sem saber, ligada', c);
}

// ── a gaveta de cada pessoa ──────────────────────────────────────────────────────────────
const textosDaPessoa = (g) =>
  [
    `${g.funcao} · ${g.loja.nome}`, g.topo.titulo, g.topo.texto, !g.pode.anotar && g.pode.porque, g.curso.feitoEm, g.curso.horas, g.curso.papel, g.curso.pede, g.curso.fonte, g.curso.mandado,
    ...g.curso.todos.map((c) => `${c.dia}, ${c.horas}`), g.exame.ultimo, g.exame.ate, g.exame.pede, g.exame.fonte, g.exame.aviso, g.hoje.fora?.frase, g.hoje.fonte,
    'O curso pode ser a distância. Quem escolhe é você. O certificado quem dá é a escola.', !g.hoje.fora && 'Eu anoto só o dia, sem o motivo.',
  ].filter(Boolean);
const botoesDaPessoa = (g) =>
  [
    'Fechar', g.pode.anotar && `Anotar o curso: ${g.nome}`, g.pode.mandar && g.acao !== 'curso' && `Mandar o curso: ${g.nome}`,
    ...(g.pode.anotar ? g.curso.todos.map((c) => `Desfazer: o curso de ${c.dia}`) : []), !g.pode.exameNao && g.acao !== 'exame' && `Anotar a data do exame: ${g.nome}`,
    g.pode.mandar && `${g.hoje.fora ? 'Voltou para a comida' : 'Tirar da comida hoje'}: ${g.nome}`, 'Fechar', g.acao === 'curso' && g.pode.mandar && 'Mandar o curso',
    g.acao === 'exame' && !g.pode.exameNao && 'Anotar a data do exame',
  ].filter(Boolean);
async function asGavetas({ abrir, fim, ok }) {
  const conferir = async (page, g, r) => {
    const p = await abrirGaveta(page, g.nome, '#equipe-pessoa');
    const t = await chega(p, textosDaPessoa(g), 3000);
    const tem = await osNomes(p.getByRole('button'));
    ok(t.ok && isDeepStrictEqual(tem, botoesDaPessoa(g)), `${r}: os textos e os botões do servidor — faltou ${t.faltam.join(' | ')}; botões ${isDeepStrictEqual(tem, botoesDaPessoa(g)) ? 'certos' : tem.join(' | ')}`);
    ok(!(await p.locator('input, textarea, select').count()), `${r}: nada para escrever na gaveta`);
    await page.keyboard.press('Escape');
    await sumiu(p);
  };
  for (const [caminho, aba] of [[TELA, R.abas.centro], [DO_NORTE, R.abas.norte]]) {
    const a = await abrir(1280, { caminho, espera: TITULO });
    ok((await botao(a.main, `Abrir: ${aba.pessoas[0].nome}`).count()) === 1, `o endereço com a loja abre a ${aba.loja.nome}`);
    for (const l of aba.pessoas) await conferir(a.page, Object.values(R.gavetas).find((g) => g.id === l.id), `gaveta de ${l.nome}`);
    await fim(`gavetas da ${aba.loja.nome}`, a);
  }
  // de quem é do nível dele, o gerente só lê
  const daMarina = R['gaveta · gerente, de quem é do nível dele'];
  const S = servidor({ quem: 'gerente' });
  S.gavetas[PESSOA.marina] = structuredClone(daMarina);
  const a = await abrir(1280, { S, caminho: TELA, espera: TITULO });
  await conferir(a.page, daMarina, 'gerente, de quem é do nível dele');
  await fim('gerente, gaveta', a);
}

// ── o curso ──────────────────────────────────────────────────────────────────────────────
async function oCurso({ abrir, fim, ok }) {
  const a = await abrir(1280, { caminho: DO_NORTE, espera: TITULO });
  const { page, S } = a;
  const rota = daPessoa('diego', 'curso');
  const g = await abrirPessoa(page, 'diego');
  let d = await dialogo(page, g, 'Anotar o curso: Diego', 'Anotar o curso');
  ok((await chega(d, ['Diego'])).ok, 'curso: diz de quem é');
  const certificado = d.locator('input[type="file"]');
  const valores = async () => [await campo(d, 'Quando foi feito').inputValue(), await campo(d, 'Quantas horas').inputValue(), await campo(d, 'Que escola deu (opcional)').inputValue()];
  ok((await chega(d, ['A regra pede: 8 horas, com o certificado', 'A foto não fica guardada.'])).ok && (await desligado(botao(d, 'Guardar'))), 'curso: diz o que a regra pede, e vazio não dá para guardar');

  // a foto que é papel de saúde, a que não deu e a lida pela metade: nenhuma preenche o que não leu
  for (const [nome, depois] of [['certificado · papel de saúde', ['', '', '']], ['certificado · não leu', ['', '', '']], ['certificado · pela metade', ['', '8', '']]]) {
    S.certificado = nome;
    await certificado.setInputFiles(UMA_FOTO);
    ok((await chega(d.getByRole('status'), [R[nome].aviso])).ok && isDeepStrictEqual(await valores(), depois), `curso, ${nome}: o aviso da leitura, e só o que ela leu — ${texto(await valores())}`);
  }
  ok(envios(S, `POST ${P}/cursos/ler`).every((e) => isDeepStrictEqual(e.corpo, { lojaId: NORTE.id })) && S.arquivo, 'curso: a foto vai com a loja, e mais nada');
  // a lida inteira não passa por cima do que a pessoa já escreveu
  await campo(d, 'Quantas horas').fill('4');
  S.certificado = 'certificado · lido';
  await certificado.setInputFiles({ ...UMA_FOTO, name: 'outra.jpg' });
  ok((await chega(d.getByRole('status'), [R['certificado · lido'].aviso])).ok && isDeepStrictEqual(await valores(), [O_CURSO.dia, '4', O_CURSO.escola]), `curso: a leitura preenche o que falta, e o que a pessoa escreveu fica — ${texto(await valores())}`);
  ok(await escolha(d, 'Sim, está com a loja').isChecked(), 'curso: a foto do certificado diz que ele está com a loja');
  await campo(d, 'Quantas horas').fill('oito');
  ok((await chega(d, ['Escreva só o número, com uma casa se precisar: 2,5.'])).ok && (await desligado(botao(d, 'Guardar'))), 'curso: as horas em letras não servem');
  await campo(d, 'Quantas horas').fill('8');
  await campo(d, 'Quando foi feito').fill('2027-01-20');
  ok(await desligado(botao(d, 'Guardar')), 'curso: um dia que ainda não chegou não serve');
  await campo(d, 'Quando foi feito').fill(O_CURSO.dia);
  const lidas = leituras(S, ABA).length;
  await botao(d, 'Guardar').click();
  ok(await levou(S, rota, { lojaId: NORTE.id, ...O_CURSO, versao: R.gavetas.diego.versao }), `curso: vai o dia, as horas, o certificado e a escola — ${texto(ultimo(S, rota))}`);
  ok(CHAVE.test(ultimo(S, rota)?.pedido), 'curso: com a chave do toque');
  ok((await avisou(page, R['feito · curso'].feito)) && (await sumiu(d)) && (await chega(g, [R['feito · curso'].gaveta.topo.titulo, '12/01/2027, 8 horas'])).ok, 'curso: diz que anotou, e a gaveta mostra o de agora');
  ok(await ate(() => leituras(S, ABA).length > lidas), 'curso: e a lista é lida de novo');
  await semAvisos(page);

  // desfazer: a anotação certa, e tudo volta
  const { gaveta } = R['feito · curso'];
  await botao(g, 'Desfazer: o curso de 12/01/2027').click();
  const desfazer = `POST ${P}/cursos/${gaveta.curso.todos[0].id}/desfazer`;
  ok(await levou(S, desfazer, { lojaId: NORTE.id, versao: gaveta.versao }), `curso: desfazer leva a anotação certa — ${texto(ultimo(S, desfazer))}`);
  ok((await avisou(page, R['desfeito · curso'].feito)) && (await chega(g, [R.gavetas.diego.curso.feitoEm])).ok, 'curso: e volta ao que era');
  await semAvisos(page);

  // alguém mudou no meio: nada é gravado por cima
  const mudou = R['recusa · pessoa mudou'].corpo;
  d = await dialogo(page, g, 'Anotar o curso: Diego', 'Anotar o curso');
  S.gavetas[PESSOA.diego] = structuredClone(mudou.details.gaveta);
  await campo(d, 'Quando foi feito').fill('2027-01-11');
  await campo(d, 'Quantas horas').fill('8');
  await escolha(d, 'Ainda não chegou').check();
  await botao(d, 'Guardar').click();
  ok((await avisou(page, mudou.message)) && (await sumiu(d)) && (await chega(g, ['12/01/2027, 8 horas'])).ok, 'curso: o que mudou no meio aparece, e nada é gravado por cima');
  ok(!('escola' in ultimo(S, rota)) && ultimo(S, rota).certificado === 'nao', `curso: sem a escola, o campo não vai — ${texto(ultimo(S, rota))}`);
  await fim('curso', a);

  // a resposta que se perdeu: tocar de novo leva a mesma chave
  const b = await abrir(1280, { S: servidor({ falhas: [{ rota, semRede: true, aplica: true }] }), caminho: DO_NORTE, espera: TITULO });
  const g2 = await abrirPessoa(b.page, 'diego');
  d = await dialogo(b.page, g2, 'Anotar o curso: Diego', 'Anotar o curso');
  await campo(d, 'Quando foi feito').fill(O_CURSO.dia);
  await campo(d, 'Quantas horas').fill('8');
  await escolha(d, 'Sim, está com a loja').check();
  await campo(d, 'Que escola deu (opcional)').fill(O_CURSO.escola);
  await botao(d, 'Guardar').click();
  ok((await chega(d.getByRole('alert'), [DA_REDE])).ok, 'curso: sem resposta, o diálogo fica aberto e diz que pode tocar de novo');
  await botao(d, 'Guardar').click();
  ok(await sumiu(d), 'curso: e o segundo toque resolve');
  const toques = envios(b.S, rota).map((e) => e.corpo);
  ok(toques.length === 2 && isDeepStrictEqual(toques[0], toques[1]), `curso: com a mesma chave e o mesmo corpo — ${texto(toques)}`);
  await fim('curso, resposta perdida', b);
}

// ── mandar o curso para Tarefas, e quem sai da comida hoje ───────────────────────────────
async function mandarOCurso({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: servidor({ falhas: [{ rota: `GET ${P}/ajustes`, status: 500 }] }), caminho: DO_NORTE, espera: TITULO });
  const { page, S } = a;
  const rota = `POST ${P}/cursos/mandar`;
  const g = await abrirPessoa(page, 'diego');
  let d = await dialogo(page, g, 'Mandar o curso');
  const onde = campo(d, 'O endereço do curso');
  ok((await chega(d, ['Não consegui ler o endereço guardado. Cole o endereço aqui.'])).ok && (await desligado(botao(d, 'Mandar'))), 'mandar o curso: sem o endereço guardado, pede para colar, e vazio não vai');
  ok((await campo(d, 'Terminar até').inputValue()) === '2027-01-29', 'mandar o curso: sugere dez dias');
  await onde.fill('curso.exemplo.org.br');
  ok((await chega(d, ['Cole o endereço inteiro, começando por https://.'])).ok && (await desligado(botao(d, 'Mandar'))), 'mandar o curso: o endereço pela metade não vai');
  await page.keyboard.press('Escape');
  if (await alerta(page, 'Sair sem salvar?').count()) await botao(alerta(page, 'Sair sem salvar?'), 'Sair sem salvar').click();
  await sumiu(d);

  d = await dialogo(page, g, 'Mandar o curso');
  ok(await ate(async () => (await campo(d, 'O endereço do curso').inputValue()) === CURSO_ONDE), 'mandar o curso: com o endereço que a loja escolheu nos ajustes');
  ok(leituras(S, `GET ${P}/ajustes`).at(-1) === `GET ${P}/ajustes?lojaId=${NORTE.id}`, 'mandar o curso: o da loja que está aberta');
  await campo(d, 'O endereço do curso').fill('https://localhost/x');
  if (!(await desligado(botao(d, 'Mandar')))) {
    await botao(d, 'Mandar').click();
    ok((await chega(d.getByRole('alert'), [R['recusa · endereço do curso'].corpo.message])).ok, 'mandar o curso: a recusa do servidor fica escrita no diálogo');
  } else ok(true, 'mandar o curso: um endereço desta máquina não vai');
  await campo(d, 'O endereço do curso').fill(CURSO_ONDE);
  await botao(d, 'Mandar').click();
  ok(await levou(S, rota, { lojaId: NORTE.id, pessoas: [PESSOA.diego], onde: CURSO_ONDE, prazo: '2027-01-29' }), `mandar o curso: para quem, onde e até quando — ${texto(ultimo(S, rota))}`);
  ok((await avisou(page, R['feito · curso mandado'].feito)) && (await sumiu(d)) && (await chega(g, [R['gaveta · curso mandado'].curso.mandado])).ok, 'mandar o curso: diz que mandou, e a gaveta mostra');
  await fim('mandar o curso', a);
}
async function longeDaComida({ abrir, fim, ok }) {
  const a = await abrir(1280, { caminho: TELA, espera: TITULO });
  const { page, S } = a;
  const g = await abrirPessoa(page, 'rafael');
  const rota = daPessoa('rafael', 'fora-da-comida');
  await botao(g, 'Tirar da comida hoje: Rafael').click();
  ok(await levou(S, rota, { lojaId: CENTRO.id }), `longe da comida: vai só a loja, sem lugar para o motivo — ${texto(ultimo(S, rota))}`);
  ok(CHAVE.test(ultimo(S, rota)?.pedido) && !(await page.locator('[role="dialog"] textarea, [role="dialog"] input').count()), 'longe da comida: um toque, sem pergunta nenhuma');
  const { feito, gaveta } = R['feito · fora da comida'];
  ok((await avisou(page, feito)) && (await chega(g, [gaveta.hoje.fora.frase])).ok, 'longe da comida: diz que vale só para hoje, e quem anotou');
  ok((await chega(linhaDa(page, 'Rafael'), ['Hoje, longe da comida'])).ok, 'longe da comida: e a lista mostra');
  await semAvisos(page);
  await botao(g, 'Voltou para a comida: Rafael').click();
  const voltou = daPessoa('rafael', 'voltou');
  ok(await levou(S, voltou, { lojaId: CENTRO.id, fora: gaveta.hoje.fora.id }), `longe da comida: voltar leva a anotação de hoje — ${texto(ultimo(S, voltou))}`);
  ok((await avisou(page, R['feito · voltou'].feito)) && (await sumiu(page.getByText('Hoje, longe da comida'))), 'longe da comida: e a marca sai');
  await fim('longe da comida', a);
}

// ── a data do exame é a da Saúde e segurança ─────────────────────────────────────────────
async function aDataDoExame({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: servidor({ falhas: [{ rota: `GET /saude-trabalho/pessoas/${PESSOA.bruna}`, status: 500 }] }), caminho: DO_NORTE, espera: TITULO });
  const { page, S } = a;
  const g = await abrirPessoa(page, 'bruna');
  const erro = await dialogo(page, g, 'Anotar a data do exame', 'A data do exame');
  ok((await chega(erro, ['Não consegui abrir a data do exame agora.'])).ok, 'exame: a leitura que falhou diz isso');
  await botao(erro, 'Tentar de novo').click();
  const d = painel(page, 'Anotar o exame');
  ok(await aparece(d), 'exame: e a nova tentativa abre o diálogo da Saúde e segurança');
  ok(!(await d.locator('input[type="file"], input[type="text"], input:not([type]), textarea').count()), 'exame: não há onde escrever o resultado nem mandar a foto');
  await escolha(d, 'Pode trabalhar na função').check();
  await botao(d, 'Guardar').click();
  const rota = `POST /saude-trabalho/pessoas/${PESSOA.bruna}/exame`;
  ok(await ate(() => ultimo(S, rota)?.dia === HOJE) && isDeepStrictEqual(Object.keys(ultimo(S, rota)).sort(), ['dia', 'pedido', 'pode', 'tipo', 'versao']), `exame: vai só o dia, qual foi e o que o papel diz — ${texto(ultimo(S, rota))}`);
  ok((await sumiu(d)) && leituras(S, `GET ${P}/pessoas/${PESSOA.bruna}`).length === 2, 'exame: e a gaveta lê de novo');
  await fim('exame', a);
}

// ── os procedimentos ─────────────────────────────────────────────────────────────────────
const DO_PE = { responder: 'Responder', assinar: 'Ler e assinar', mandar: 'Mandar para quem falta' };
const textosDaPeca = (g) =>
  [
    g.loja.nome, g.chip, g.topo.titulo, g.topo.texto, g.assinado && `Versão ${g.assinado.versao}, assinada em ${g.assinado.em}`, g.leitura?.texto, g.leitura?.faltam.length && `Falta: ${g.leitura.faltam.join(', ')}.`,
    ...g.perguntas.flatMap((q) => [q.texto, q.resposta || 'Sem resposta ainda.']), ...(g.texto ?? []).flatMap((s) => [s.titulo, ...s.itens]), g.regra.texto, g.regra.fonte,
  ].filter(Boolean);
const botoesDaPeca = (g) =>
  ['Fechar', g.perguntas.length && g.acao !== 'responder' && `Mudar as respostas: ${g.nome}`, g.texto && `Mudar o texto: ${g.nome}`, 'Fechar', DO_PE[g.acao]].filter(Boolean);
async function osProcedimentos({ abrir, fim, ok }) {
  const conferir = async (p, g, r) => {
    const t = await chega(p, textosDaPeca(g), 4000);
    const tem = await osNomes(p.getByRole('button'));
    ok(t.ok && isDeepStrictEqual(tem, botoesDaPeca(g)), `${r}: os textos e os botões do servidor — faltou ${t.faltam.slice(0, 3).join(' | ')}; botões ${isDeepStrictEqual(tem, botoesDaPeca(g)) ? 'certos' : tem.join(' | ')}`);
  };
  for (const [caminho, quais] of [[TELA, 'procedimentos · centro'], [DO_NORTE, 'procedimentos · norte']]) {
    const a = await abrir(1280, { caminho, espera: TITULO });
    for (const g of Object.values(R[quais])) {
      const p = await abrirPeca(a.page, g.nome);
      await conferir(p, g, `procedimento "${g.nome}", ${g.loja.nome}`);
      await a.page.keyboard.press('Escape');
      await sumiu(p);
    }
    await fim(quais, a);
  }

  const a = await abrir(1280, { caminho: TELA, espera: TITULO });
  const { page, S } = a;
  const { nome } = LIMPEZA;
  const g = await abrirPeca(page, nome);
  const guardou = async (rotulo, resposta, d) => {
    ok((await avisou(page, resposta.feito)) && (await sumiu(d)), `${rotulo}: "${resposta.feito}"`);
    await conferir(g, resposta.gaveta, rotulo);
    await semAvisos(page);
  };
  // responder uma parte, e o resto depois
  let d = await dialogo(page, g, 'Responder');
  const perguntas = Object.fromEntries(LIMPEZA.perguntas.map((q) => [q.chave, q.texto]));
  ok(await desligado(botao(d, 'Guardar')), 'responder: sem mudar nada, não há o que guardar');
  await campo(d, perguntas.quem).fill(` ${RESPOSTAS.quem} `);
  await botao(d, 'Guardar').click();
  const respostas = daPeca('limpeza', 'respostas');
  const vazias = Object.fromEntries(Object.keys(perguntas).map((k) => [k, '']));
  ok(await levou(S, respostas, { lojaId: CENTRO.id, versao: LIMPEZA.versao, respostas: { ...vazias, quem: RESPOSTAS.quem } }), `responder: vai o que foi escrito, sem os espaços — ${texto(ultimo(S, respostas))}`);
  await guardou('responder uma', R['feito · respondeu uma'], d);
  d = await dialogo(page, g, 'Responder');
  ok((await campo(d, perguntas.quem).inputValue()) === RESPOSTAS.quem, 'responder: o que já foi respondido está lá');
  for (const [chave, pergunta] of Object.entries(perguntas)) await campo(d, pergunta).fill(RESPOSTAS[chave]);
  await botao(d, 'Guardar').click();
  await guardou('responder tudo', R['feito · respondeu tudo'], d);

  // o texto que a loja escreve, e a volta ao pronto
  const pronto = R['feito · respondeu tudo'].gaveta;
  const mudado = R['feito · texto mudado'].gaveta;
  d = await dialogo(page, g, `Mudar o texto: ${nome}`, 'Mudar o texto');
  ok(await desligado(botao(d, 'Guardar o texto')), 'mudar o texto: sem mudar nada, não há o que guardar');
  await campo(d, mudado.texto[2].titulo).fill(mudado.texto[2].itens.join('\n\n'));
  await botao(d, 'Guardar o texto').click();
  const doTexto = daPeca('limpeza', 'texto');
  ok(await levou(S, doTexto, { lojaId: CENTRO.id, versao: pronto.versao, texto: mudado.texto }), `mudar o texto: uma linha para cada coisa, e a linha em branco não vai — ${texto(ultimo(S, doTexto))}`);
  await guardou('texto da loja', R['feito · texto mudado'], d);
  ok((await chega(g, ['Este é o texto que a loja escreveu, no lugar do pronto.'])).ok, 'texto da loja: a gaveta diz de quem é o texto');
  d = await dialogo(page, g, `Mudar o texto: ${nome}`, 'Mudar o texto');
  await botao(d, 'Voltar ao texto pronto').click();
  ok(await levou(S, doTexto, { lojaId: CENTRO.id, versao: mudado.versao, texto: null }), 'mudar o texto: voltar ao pronto manda o texto vazio');
  await guardou('texto pronto', R['feito · texto pronto'], d);

  // assinar: só com o PIN, e com o texto que está na tela
  const rascunho = R['feito · texto pronto'].gaveta;
  d = await dialogo(page, g, 'Ler e assinar', 'Assinar');
  ok((await chega(d, ['Você leu o rascunho e a loja faz assim?', rascunho.assinar.valeDesde, rascunho.assinar.quemLe, R.pin.frase])).ok && (await desligado(botao(d, 'Assinar'))), 'assinar: desde quando vale, quem lê e a frase secreta; sem o PIN, não assina');
  ok(!(await d.locator('input[type="password"]').count()), 'assinar: o navegador não oferece guardar o PIN');
  await porOPin(d, '000000');
  await botao(d, 'Assinar').click();
  ok((await chega(d, [R['recusa · PIN errado'].corpo.message])).ok && (await d.locator('input[inputmode="numeric"]').first().inputValue()) === '', 'assinar: o PIN errado diz quantas restam, e o campo se apaga');
  await porOPin(d);
  await botao(d, 'Assinar').click();
  const assinar = daPeca('limpeza', 'assinar');
  ok(await levou(S, assinar, { lojaId: CENTRO.id, versao: rascunho.versao, pin: PIN }), 'assinar: vai a versão que a pessoa leu, com o PIN');
  ok(CHAVE.test(ultimo(S, assinar)?.pedido), 'assinar: com a chave do toque');
  await guardou('assinado', R['feito · assinou'], d);
  await botao(g, 'Mandar para quem falta').click();
  ok(await levou(S, daPeca('limpeza', 'mandar'), { lojaId: CENTRO.id }), 'mandar para quem falta: a loja, e mais nada');
  ok((await avisou(page, R['feito · mandou para quem falta'].feito)) && (await chega(g, [R['feito · mandou para quem falta'].gaveta.topo.texto])).ok, 'mandar para quem falta: diz a quantas pessoas');
  await page.keyboard.press('Escape');
  await sumiu(g);
  const depois = R['aba · depois de assinar'].procedimentos.lista.find((p) => p.peca === 'limpeza');
  ok((await chega(a.main, [depois.texto, depois.chip])).ok, 'assinado: a lista mostra que está assinado');
  await fim('procedimentos', a);

  // outra pessoa mudou o texto enquanto esta lia: não se assina o que não se leu
  const S2 = servidor();
  S2.procedimentos[CENTRO.id].limpeza = structuredClone(rascunho);
  const b = await abrir(1280, { S: S2, caminho: TELA, espera: TITULO });
  const g2 = await abrirPeca(b.page, nome);
  d = await dialogo(b.page, g2, 'Ler e assinar', 'Assinar');
  S2.procedimentos[CENTRO.id].limpeza = structuredClone(mudado);
  await porOPin(d);
  await botao(d, 'Assinar').click();
  ok((await avisou(b.page, R['recusa · procedimento mudou'].corpo.message)) && (await sumiu(d)) && (await chega(g2, ['Este é o texto que a loja escreveu, no lugar do pronto.'])).ok, 'assinar: o texto que mudou no meio não é assinado, e a gaveta mostra o de agora');
  await fim('procedimento que mudou', b);

  // quem ainda não criou o PIN: diz como criar, e não assina
  const S3 = servidor({ pin: 'pin · sem' });
  S3.procedimentos[CENTRO.id].limpeza = structuredClone(rascunho);
  const c = await abrir(1280, { S: S3, caminho: TELA, espera: TITULO });
  d = await dialogo(c.page, await abrirPeca(c.page, nome), 'Ler e assinar', 'Assinar');
  ok((await chega(d, ['Assinar pede o seu PIN de aprovação, e você ainda não criou.'])).ok && !(await d.locator('input[inputmode="numeric"]').count()), 'assinar: sem o PIN criado, diz o que falta');
  await fim('sem o PIN', c);
}

// ── as pias e o cartaz ───────────────────────────────────────────────────────────────────
async function asPias({ abrir, fim, ok }) {
  const a = await abrir(1280, { caminho: TELA, espera: TITULO });
  const { page, S } = a;
  const g = await abrirPias(page);
  ok((await chega(g, [R.abas.centro.pias.texto, 'Diga quais são as pias da loja, uma por uma.'])).ok, 'pias: sem nenhuma, pede para dizer quais são');
  const pia = async (rotulo, nome, resposta) => {
    const d = await dialogo(page, g, 'Outra pia');
    await campo(d, 'Onde fica a pia').fill(nome);
    await botao(d, 'Guardar').click();
    ok(await levou(S, `POST ${P}/pias`, { lojaId: CENTRO.id, nome }), `${rotulo}: vai o nome — ${texto(ultimo(S, `POST ${P}/pias`))}`);
    ok((await avisou(page, resposta.feito)) && (await sumiu(d)) && (await chega(g, resposta.pias.lista.flatMap((x) => [x.nome, x.texto]).concat(resposta.pias.texto))).ok, `${rotulo}: a gaveta mostra — ${resposta.pias.texto}`);
    await semAvisos(page);
  };
  await pia('pia', 'Cozinha', R['feito · pia']);
  await pia('outra pia', 'Banheiro da equipe', R['feito · outra pia']);
  const [cozinha, banheiro] = R['feito · outra pia'].pias.lista;
  let d = await dialogo(page, g, `Mudar o nome: ${banheiro.nome}`, 'Mudar o nome');
  ok(await desligado(botao(d, 'Guardar')), 'nome da pia: o mesmo nome não vai');
  await campo(d, 'Onde fica a pia').fill('Cozinha');
  await botao(d, 'Guardar').click();
  ok((await chega(d.getByRole('alert'), [R['recusa · nome da pia repetido'].corpo.message])).ok, 'nome da pia: o repetido fica escrito no diálogo');
  await campo(d, 'Onde fica a pia').fill('Vestiário');
  await botao(d, 'Guardar').click();
  ok(await levou(S, `POST ${P}/pias/${banheiro.id}`, { lojaId: CENTRO.id, nome: 'Vestiário', versao: banheiro.versao }), 'nome da pia: vai o nome novo, com a versão');
  ok((await sumiu(d)) && (await chega(g, ['Vestiário'])).ok, 'nome da pia: e a gaveta mostra');
  await semAvisos(page);
  // a foto sobe primeiro, e só fica com o "Guardar a foto"
  d = await dialogo(page, g, 'Tirar a foto: Cozinha', 'A foto do cartaz');
  ok((await chega(d, ['Sem gente na foto.'])).ok && (await desligado(botao(d, 'Guardar a foto'))), 'foto do cartaz: sem a foto, não há o que guardar');
  await d.locator('input[type="file"]').first().setInputFiles(UMA_FOTO);
  ok((await chega(d, ['A foto chegou. Falta guardar.'])).ok, 'foto do cartaz: chegou, e falta guardar');
  await botao(d, 'Guardar a foto').click();
  const daFoto = `POST ${P}/pias/${cozinha.id}/foto`;
  const versaoDaCozinha = R['feito · nome da pia'].pias.lista.find((x) => x.id === cozinha.id).versao;
  ok(await levou(S, daFoto, { lojaId: CENTRO.id, fotoRef: R['feito · foto da pia'].pias.lista[0].foto, versao: versaoDaCozinha }), `foto do cartaz: vai o endereço da foto que subiu — ${texto(ultimo(S, daFoto))}`);
  ok((await sumiu(d)) && (await aparece(botao(g, 'Trocar a foto: Cozinha'))), 'foto do cartaz: e a pia passa a ter a foto');
  await semAvisos(page);
  await botao(g, 'Ver a foto: Cozinha').click();
  d = painel(page, 'O cartaz: Cozinha');
  ok(await aparece(d.locator('img')), 'foto do cartaz: "Ver a foto" abre a foto');
  await page.keyboard.press('Escape');
  await sumiu(d);
  // outra pessoa mudou a pia: a gaveta mostra as de agora
  S.abas[CENTRO.id].pias.lista[1].versao = 'f'.repeat(24);
  await botao(g, 'Tirar da lista: Vestiário').click();
  ok(await avisou(page, R['recusa · pia mudou'].corpo.message), 'tirar a pia: a que mudou no meio não sai');
  await semAvisos(page);
  await botao(g, 'Tirar da lista: Vestiário').click();
  ok((await sumiu(botao(g, 'Tirar da lista: Vestiário'))) && (await chega(g, [R['feito · pia tirada'].pias.texto])).ok, 'tirar a pia: com a de agora, sai da lista');
  await fim('pias', a);
}
/** O cartaz e a pasta descem como arquivo, e a pasta abre também com o que falta (SA-14). */
async function osPdfs({ abrir, fim, ok }) {
  const cartaz = `GET ${P}/cartaz.pdf`;
  const a = await abrir(1280, { S: servidor({ falhas: [{ rota: cartaz, status: 500 }] }), caminho: DO_NORTE, espera: TITULO });
  const { page, S, main } = a;
  await botao(main, 'Imprimir: cartaz de lavar as mãos').click();
  ok(await avisou(page, 'Não consegui montar o cartaz agora.'), 'cartaz: o que não saiu diz isso');
  await semAvisos(page);
  const baixou = async (rotulo, toque, rota, nome) => {
    const [arquivo] = await Promise.all([page.waitForEvent('download', { timeout: 10_000 }).catch(() => null), toque.click()]);
    ok(arquivo?.suggestedFilename() === nome && leituras(S, rota).at(-1) === `${rota}?lojaId=${NORTE.id}`, `${rotulo}: desce o arquivo da loja aberta — ${arquivo?.suggestedFilename()} ${leituras(S, rota).at(-1)}`);
  };
  await baixou('cartaz', botao(main, 'Imprimir: cartaz de lavar as mãos'), cartaz, 'cartaz.pdf');
  ok(R.abas.norte.pasta.some((p) => !p.ok), 'pasta: a do exemplo está incompleta');
  await baixou('pasta incompleta', botao(main, 'Abrir a pasta'), `GET ${P}/pasta.pdf`, 'pasta.pdf');
  await fim('PDFs', a);
}

// ── as funções ───────────────────────────────────────────────────────────────────────────
async function asFuncoes({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: servidor({ aba: 'primeira vez', falhas: [{ rota: `GET ${P}/funcoes`, status: 500 }] }), caminho: TELA, espera: TITULO });
  const { page, S, main } = a;
  const d = await dialogo(page, main, 'Escolher as funções', 'Que funções mexem com a comida?');
  ok((await chega(d, ['Não consegui ler as funções do cadastro agora.'])).ok, 'funções: a leitura que falhou diz isso');
  await botao(d, 'Tentar de novo').click();
  const { funcoes } = R.funcoes;
  ok((await chega(d, funcoes.map((f) => f.nome))).ok && (await desligado(botao(d, 'Guardar'))), 'funções: as do cadastro, e sem mudar nada não vai');
  const da = (f) => d.getByRole('group', { name: new RegExp(`^${f.nome}`) }).or(d.locator('fieldset').filter({ hasText: f.nome })).first();
  const [sem, com] = [funcoes.find((f) => f.mexe === null), funcoes.find((f) => f.mexe === true)];
  ok(!(await da(sem).getByRole('radio', { checked: true }).count()), 'funções: a que ninguém respondeu nasce sem escolha');
  await escolha(da(com), 'Não mexe').check();
  await escolha(da(com), 'Mexe').check();
  ok(await desligado(botao(d, 'Guardar')), 'funções: mudar e voltar é não mudar');
  await escolha(da(sem), 'Mexe').check();
  await botao(d, 'Guardar').click();
  const rota = `POST ${P}/funcoes`;
  ok(await levou(S, rota, { funcoes: [{ id: sem.id, mexe: 'sim' }] }), `funções: vai só a que mudou — ${texto(ultimo(S, rota))}`);
  ok((await avisou(page, R['feito · funções'].feito)) && (await sumiu(d)) && leituras(S, ABA).length > 1, 'funções: guarda, e a aba lê de novo');
  await fim('funções', a);
}

// ── Configurações › Cozinha e alimentos ──────────────────────────────────────────────────
const doAjuste = (main, rotulo) => main.getByLabel(rotulo, { exact: true });
async function osAjustes({ abrir, fim, ok }) {
  const a = await abrir(1280, { caminho: AJUSTES, espera: 'text=Quem responde pela cozinha' });
  const { page, S, main } = a;
  const { centro } = R.ajustes;
  const rota = `POST ${P}/ajustes`;
  ok((await doAjuste(main, 'Quem responde pela cozinha').inputValue()) === centro.responsavelId && (await doAjuste(main, 'O endereço do curso').inputValue()) === centro.cursoOnde, 'ajustes: os da loja');
  ok((await chega(main, ['Equipe e procedimentos', 'Recolhidos e "passei mal"', 'Sai sempre'])).ok, 'ajustes: os dois grupos da peça, na mesma tela das medidas');
  await doAjuste(main, 'O endereço do curso').fill('curso.exemplo.org.br');
  ok((await chega(main, ['Cole o endereço inteiro, começando por https://.'])).ok, 'ajustes: o endereço pela metade diz o que falta');
  ok(await desligado(botao(main, 'Salvar alterações')), 'ajustes: e não vai');
  await doAjuste(main, 'O endereço do curso').fill('https://outro.exemplo.org.br/curso');
  await doAjuste(main, 'Quem responde pela cozinha').selectOption(PESSOA.rafael);
  await doAjuste(main, 'Refazer o curso a cada').selectOption('24');
  await main.getByRole('switch', { name: 'Ler a lista da Anvisa todo dia' }).click();
  await doAjuste(main, '"Passei mal": quem é chamado').selectOption('os_dois');
  ok((await chega(main, ['5 alterações ainda não salvas'])).ok, 'ajustes: a barra conta as cinco');
  await botao(main, 'Salvar alterações').click();
  ok(
    await levou(S, rota, { lojaId: CENTRO.id, versao: centro.versao, responsavelId: PESSOA.rafael, repetir: 24, cursoOnde: 'https://outro.exemplo.org.br/curso', lerAnvisa: false, quemChama: 'os_dois' }),
    `ajustes: vai só o que mudou, com a versão — ${texto(ultimo(S, rota))}`,
  );
  ok(!S.envios.some((e) => e.rota.startsWith('PUT /cozinha')), 'ajustes: os das medidas não vão junto, porque não mudaram');
  ok(await sumiu(main.getByText(/altera(ção|ções) ainda não salva/)), 'ajustes: e a barra some');
  // outra pessoa salvou no meio
  await semAvisos(page);
  await doAjuste(main, 'Refazer o curso a cada').selectOption('6');
  S.ajustes[CENTRO.id] = { ...S.ajustes[CENTRO.id], repetir: 12, versao: 'e'.repeat(24) };
  await botao(main, 'Salvar alterações').click();
  ok((await chega(main, ['alguém mudou os ajustes enquanto você estava aqui. O que você mexeu continua na tela: confira e salve de novo.'])).ok, 'ajustes: o que mudou no meio não é gravado por cima');
  // as funções são gravadas na hora, fora da barra
  const d = await dialogo(page, main, 'Escolher as funções', 'Que funções mexem com a comida?');
  ok((await chega(d, [R.funcoes.funcoes[0].nome])).ok, 'ajustes: as funções abrem a mesma escolha');
  await fim('ajustes', a);

  const g = await abrir(1280, { S: servidor({ quem: 'gerente' }), caminho: AJUSTES, espera: 'text=Quem responde pela cozinha' });
  ok((await doAjuste(g.main, 'Quem responde pela cozinha').isDisabled()) && (await g.main.getByRole('switch', { name: 'Ler a lista da Anvisa todo dia' }).isDisabled()), 'ajustes, gerente: vê os da loja dele, sem mudar');
  ok((await g.main.getByText('Só o presidente muda.').count()) === 5 && !(await botao(g.main, 'Escolher as funções').count()), `ajustes, gerente: cada um diz de quem é (${await g.main.getByText('Só o presidente muda.').count()})`);
  await fim('ajustes, gerente', g);
  // a leitura desta peça não derruba os ajustes das medidas, nem a que falhou nem a que veio fora do formato (ERR-2062); desligada, ela não aparece
  for (const [qual, falha] of [
    ['que falhou', { status: 500 }],
    ['fora do formato', { status: 200, corpo: [] }],
  ]) {
    const f = await abrir(1280, { S: servidor({ falhas: [{ rota: `GET ${P}/ajustes`, ...falha }] }), caminho: AJUSTES, espera: 'text=Não consegui ler os ajustes da equipe' });
    ok((await f.main.locator('select, input[type="text"], [role="switch"]').count()) > 3 && !(await f.main.getByText('Quem responde pela cozinha').count()), `ajustes: a leitura ${qual} não tira os das medidas da tela`);
    await botao(f.main, 'Tentar de novo').first().click();
    ok(await aparece(f.main.getByText('Quem responde pela cozinha')), `ajustes: depois da ${qual}, "Tentar de novo" traz os da equipe`);
    await fim(`ajustes, leitura ${qual}`, f);
  }
  const s = await abrir(1280, { S: servidor({ ligada: false }), caminho: AJUSTES, espera: 'main select, main [role="switch"]' });
  await ate(() => s.S.pedidos.some((p) => p.startsWith(`GET ${P}/ajustes`)));
  await s.page.waitForTimeout(400);
  ok(!(await s.main.getByText(/Quem responde pela cozinha|Recolhidos e|Não consegui ler/).count()), 'ajustes, desligada: a tela é a de antes, sem falar em falha');
  await fim('ajustes, desligada', s);
}

// ── Tarefas, de cada pessoa ──────────────────────────────────────────────────────────────
const oBloco = (page) => page.locator('[data-cozinha-para-ler]');
async function emTarefas({ abrir, fim, ok }) {
  const para = R['para mim'];
  const [leitura] = para.leituras;
  const rota = `POST ${P}/para-mim/li`;
  const a = await abrir(375, { S: servidor({ quem: 'execucao', paraMim: 'para mim' }), caminho: '/meu-dia', espera: '[data-cozinha-para-ler]' });
  const { page, S } = a;
  const b = oBloco(page);
  ok((await chega(b, ['Da cozinha, para você', 'Curso de manipulação de alimentos', para.curso.texto, leitura.nome, leitura.loja])).ok, 'Tarefas: o curso e o procedimento que esperam a pessoa');
  ok((await elo(b, 'Abrir o curso').getAttribute('href')) === para.curso.onde && (await elo(b, 'Abrir o curso').getAttribute('target')) === '_blank', 'Tarefas: o curso abre no endereço que a loja escolheu');
  let d = await dialogo(page, b, `Ler: ${leitura.nome}`, leitura.nome);
  ok((await chega(d, leitura.texto.flatMap((s) => [s.titulo, ...s.itens]).concat('Se alguma coisa não é assim na loja, não confirme e avise o gerente.'))).ok, 'Tarefas: o texto inteiro, para ler ali');
  S.falhas.push({ rota, status: 500 });
  await botao(d, 'Li e entendi').click();
  ok((await chega(d.getByRole('alert'), ['Não consegui confirmar agora. Tente de novo.'])).ok, 'Tarefas: o que não gravou diz isso, com o texto aberto');
  await botao(d, 'Li e entendi').click();
  ok(await levou(S, rota, { documento: leitura.documento, versao: leitura.versao }), `Tarefas: confirma a versão que leu — ${texto(ultimo(S, rota))}`);
  ok((await sumiu(d)) && (await chega(b.getByRole('status'), [leitura.nome])).ok && (await focoEm(page, 'cozinha-para-ler-recado')), 'Tarefas: e o recado diz que ficou, com o foco nele');
  ok(!(await botao(b, `Ler: ${leitura.nome}`).count()), 'Tarefas: e o procedimento sai da lista');
  await fim('Tarefas', a);

  for (const [nome, campos] of [
    ['sem nada', {}],
    ['desligada', { ligada: false }],
    ['com a leitura que falha', { falhas: [{ rota: `GET ${P}/para-mim`, status: 500, sempre: true }] }],
    ['com outra coisa no lugar', { falhas: [{ rota: `GET ${P}/para-mim`, status: 200, corpo: [], sempre: true }] }],
  ]) {
    const v = await abrir(375, { S: servidor({ quem: 'execucao', ...campos }), caminho: '/meu-dia', espera: 'main' });
    await ate(() => v.S.pedidos.includes(`GET ${P}/para-mim`));
    await v.page.waitForTimeout(400);
    ok(!(await oBloco(v.page).count()) && (await v.page.getByRole('heading', { name: /Tarefas/ }).count()) > 0, `Tarefas, ${nome}: o bloco não aparece, e a tela está inteira`);
    await fim(`Tarefas, ${nome}`, v);
  }
}

// ── o layout ─────────────────────────────────────────────────────────────────────────────
const COMPRIDOS = {
  Rafael: 'Wanderleia Albuquerque de Figueiredo', Diego: 'Maria Aparecida da Conceição Vasconcelos', Cozinheiro: 'Cozinheiro responsável pela chapa e pela fritadeira',
  'Loja Centro': 'Loja Centro, Rua Marechal Deodoro', 'Loja Norte': 'Loja Norte, Avenida Bernardino de Campos',
  'Cozinha"': 'Cozinha dos fundos, ao lado da câmara fria"', 'Escola de Teste': 'Escola Técnica de Alimentação Nossa Senhora da Conceição',
};
async function oLayout({ abrir, fim, ok, aTela, aGaveta, medirDialogo, conferir, fechar, larguras }) {
  /** O que muda de arranjo, em todas as larguras. */
  const emTodas = async (w) => {
    const a = await abrir(w, { caminho: DO_NORTE, espera: TITULO });
    const { page, S } = a;
    await chega(a.main, [R.abas.norte.falta.titulo]);
    await aTela(page, w, 'a aba', page.locator(TITULO), 'equipe-aba');
    let g = await abrirPessoa(page, 'diego');
    await aGaveta(page, w, 'gaveta de Diego', g, 'equipe-pessoa');
    await medirDialogo(page, w, g, g, 'Anotar o curso: Diego', 'Anotar o curso', { nome: 'equipe-curso' });
    await fechar(page, g);
    g = await abrirPeca(page, R['procedimentos · norte'].chegada.nome);
    await aGaveta(page, w, 'gaveta de um procedimento', g, 'equipe-procedimento');
    await fechar(page, g);
    ok(!S.envios.length, `${w}px: abrir e fechar as peças não grava nada — ${S.envios.map((e) => e.rota).join(' | ')}`);
    await fim(`${w}px`, a);
    const b = await abrir(w, { caminho: AJUSTES, espera: 'text=Quem responde pela cozinha' });
    await doAjuste(b.main, 'Refazer o curso a cada').selectOption('24');
    await chega(b.main, ['1 alteração ainda não salva']);
    await aTela(b.page, w, 'ajustes', b.main.getByText('Quem responde pela cozinha').first(), 'equipe-ajustes');
    await fim(`${w}px ajustes`, b);
  };

  /** Cada gaveta e cada diálogo aberto, com nomes compridos. */
  const cadaPeca = async (w) => {
    const longo = (t) => Object.entries(COMPRIDOS).reduce((x, [de, para]) => x.replaceAll(de, para), t);
    for (const [caminho, aba] of [[TELA, R.abas.centro], [DO_NORTE, R.abas.norte]]) {
      const S = servidor({ trocas: COMPRIDOS });
      if (aba === R.abas.centro) {
        S.abas[CENTRO.id] = structuredClone(R['aba · com alguém fora']);
        S.gavetas[PESSOA.rafael] = structuredClone(R['feito · fora da comida'].gaveta);
        S.procedimentos[CENTRO.id].limpeza = structuredClone(R['feito · texto mudado'].gaveta);
      } else S.gavetas[PESSOA.diego] = structuredClone(R['gaveta · curso mandado']);
      const a = await abrir(w, { S, caminho, espera: TITULO });
      const { page } = a;
      await aTela(page, w, `${aba.loja.nome}, nomes compridos`, page.locator(TITULO));
      for (const p of aba.pessoas) {
        const g = await abrirGaveta(page, longo(p.nome), '#equipe-pessoa');
        await aGaveta(page, w, `gaveta de ${p.nome}, nomes compridos`, g);
        if (p.nome === 'Rafael' || p.nome === 'Luana') {
          const nome = longo(p.nome);
          await medirDialogo(page, w, g, g, p.nome === 'Luana' ? 'Mandar o curso' : `Mandar o curso: ${nome}`, 'Mandar o curso', { arrumar: (d) => campo(d, 'O endereço do curso').waitFor() });
        }
        if (p.nome === 'Bruna') await medirDialogo(page, w, g, g, 'Anotar a data do exame', 'Anotar o exame');
        await fechar(page, g);
      }
      for (const p of daLoja(aba)) {
        const g = await abrirPeca(page, p.nome);
        await aGaveta(page, w, `procedimento "${p.nome}"`, g);
        const s = S.procedimentos[aba.loja.id][p.peca];
        if (s.acao === 'responder') await medirDialogo(page, w, g, g, 'Responder');
        if (s.texto) await medirDialogo(page, w, g, g, `Mudar o texto: ${p.nome}`, 'Mudar o texto', { nome: p.peca === 'limpeza' ? 'equipe-texto' : undefined });
        if (s.acao === 'assinar')
          await medirDialogo(page, w, g, g, 'Ler e assinar', 'Assinar', { espera: 'input[inputmode="numeric"]', arrumar: (d) => d.locator('summary').click(), nome: p.peca === 'limpeza' ? 'equipe-assinar' : undefined });
        await fechar(page, g);
      }
      await fim(`${w}px ${aba.loja.nome}, nomes compridos`, a);
    }

    // as pias, com a foto e sem ela
    const S = servidor({ trocas: COMPRIDOS });
    S.abas[CENTRO.id].pias = structuredClone(R['feito · foto da pia'].pias);
    let a = await abrir(w, { S, caminho: TELA, espera: TITULO });
    const g = await abrirPias(a.page);
    const nome = 'Cozinha dos fundos, ao lado da câmara fria';
    await aGaveta(a.page, w, 'as pias', g, 'equipe-pias');
    await medirDialogo(a.page, w, g, g, 'Outra pia', undefined, { arrumar: (d) => campo(d, 'Onde fica a pia').fill(nome.slice(0, 5)).then(() => campo(d, 'Onde fica a pia').fill('')) });
    await medirDialogo(a.page, w, g, g, `Trocar a foto: ${nome}`, 'A foto do cartaz');
    await medirDialogo(a.page, w, g, g, `Ver a foto: ${nome}`, `O cartaz: ${nome}`, { espera: 'img' });
    await fim(`${w}px pias`, a);

    // a primeira vez, com a escolha das funções; o gerente; Tarefas com o texto aberto; a falha
    a = await abrir(w, { S: servidor({ aba: 'primeira vez' }), caminho: TELA, espera: TITULO });
    await aTela(a.page, w, 'primeira vez', a.page.locator(TITULO), 'equipe-primeira-vez');
    await medirDialogo(a.page, w, a.main, a.page.locator(TITULO), 'Escolher as funções', 'Que funções mexem com a comida?', { espera: 'fieldset', nome: 'equipe-funcoes' });
    await fim(`${w}px primeira vez`, a);
    a = await abrir(w, { S: servidor({ quem: 'execucao', paraMim: 'para mim', trocas: COMPRIDOS }), caminho: '/meu-dia', espera: '[data-cozinha-para-ler]' });
    await aTela(a.page, w, 'Tarefas', oBloco(a.page), 'equipe-tarefas');
    await medirDialogo(a.page, w, oBloco(a.page), oBloco(a.page), `Ler: ${R['para mim'].leituras[0].nome}`, R['para mim'].leituras[0].nome, { nome: 'equipe-ler' });
    await fim(`${w}px Tarefas`, a);
    a = await abrir(w, { S: servidor({ falhas: [{ rota: ABA, status: 500, sempre: true }] }), caminho: TELA, espera: 'text=Não consegui carregar a equipe agora.' });
    await aTela(a.page, w, 'com erro', a.main.getByText('Não consegui carregar a equipe agora.'));
    await fim(`${w}px com erro`, a);
    a = await abrir(w, { S: servidor({ quem: 'gerente' }), caminho: AJUSTES, espera: 'text=Quem responde pela cozinha' });
    await aTela(a.page, w, 'ajustes do gerente', a.main.getByText('Quem responde pela cozinha').first());
    await fim(`${w}px ajustes do gerente`, a);
  };
  for (const w of larguras) {
    await emTodas(w).catch((e) => ok(false, `${w}px: a largura parou — ${umaLinha(e?.message ?? e, 420)}`));
    if ([320, 375, 768, 1280].includes(w)) await cadaPeca(w).catch((e) => ok(false, `${w}px, cada peça: a largura parou — ${umaLinha(e?.message ?? e, 420)}`));
  }

  // trocar de largura com o diálogo aberto não o fecha (ERR-347)
  const a = await abrir(1440, { caminho: DO_NORTE, espera: TITULO });
  const g = await abrirPessoa(a.page, 'diego');
  const d = await dialogo(a.page, g, 'Anotar o curso: Diego', 'Anotar o curso');
  await campo(d, 'Quantas horas').fill('6');
  for (const w of [375, 1440, 320]) {
    await a.page.setViewportSize({ width: w, height: 900 });
    await ate(() => a.page.evaluate((x) => window.innerWidth === x, w));
    await a.page.waitForTimeout(400);
    ok((await d.isVisible()) && (await campo(d, 'Quantas horas').inputValue()) === '6', `de 1440 para ${w}px: o diálogo continua aberto, com o que foi digitado`);
  }
  await conferir(a.page, 'de 1440 para 320px', d);
  await fim('trocar de largura', a);
}

/** A virada da tabela para os cartões, 1 px por vez (ERR-2031). */
const aVirada = ({ virada }) => virada(DO_NORTE, TITULO);

export default async function roteiroDaEquipeDaCozinha({ nav, base, ok, foto, larguras }) {
  const pecas = { ...palco({ nav, base, ok, foto }), ok, larguras };
  const so = (process.env.ROTEIRO_SO ?? '').split(',').filter(Boolean);
  // O bloco que para vira falha dele e não esconde os outros.
  for (const bloco of [aSimulacao, aAba, osEstados, asGavetas, oCurso, mandarOCurso, longeDaComida, aDataDoExame, osProcedimentos, asPias, osPdfs, asFuncoes, osAjustes, emTarefas, aVirada, oLayout]) {
    if (so.length && !so.includes(bloco.name)) continue;
    await bloco(pecas).catch((e) => ok(false, `${bloco.name}: o bloco parou — ${umaLinha(e?.message ?? e, 420)}`));
  }
}
