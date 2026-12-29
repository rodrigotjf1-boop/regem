// Roteiro de tela: "O FISCAL ESTÁ AQUI" (fase QF2, mig 633 — `mockups/regem-quando-o-fiscal-chega.html`, QF-1, QF-2, QF-11 e QF-12), em Vencimentos › Fiscalização: a
// tela que a loja usa com o fiscal ao lado. O servidor é o de `fiscalizacao-visita-simulada.mjs`, com as respostas gravadas da API.
//
//  • Em cada largura, de 320 px em diante: a visita que abre em dois toques; os três momentos, com cada janela e cada gaveta ABERTA; os sete órgãos, sem o servidor
//    responder; a visita de ontem que ninguém fechou; o aviso que não saiu; e a do presidente, com o recado ao advogado. Tudo medido como nos outros roteiros.
//  • Numa largura: a tela nunca em branco, com o que fazer e o que não fazer antes da resposta e sem ela; o aviso ao presidente, só pelo que saiu; o corpo de cada
//    envio e o toque repetido (V149); o que outra pessoa mudou ou acabou no meio (V141); a foto que não foi e espera na tela; os três jeitos de a visita acabar; dois
//    fiscais ao mesmo tempo; e a gerência, que nunca lê nada do papel (QF-11).
import { alerta, ate, avisou, botao, focoEm, painel, semAvisos, sumiu } from './medidas.mjs';
import { ajudantes, CAMINHO, daGerencia, DE_ANTES, FALTA, HOJE, naLista, SEM_RESPOSTA, W } from './fiscalizacao-comum.mjs';
import { CENTRO, consultas, envios, imagem, L, LISTA, MANDAR, NORTE, pdf, R, segurar, semChave, UUID } from './fiscalizacao-simulada.mjs';
import { AVISANDO, avisar, COM_TUDO, COMECAR, CORRIGIR_QUEM, DO_PRESIDENTE, MOSTRAR, NA_VISITA, OUTRO_FISCAL, passoDaVisita, SAIU, servidorDaVisita, V, VISITAS } from './fiscalizacao-visita-simulada.mjs';

const ORGAOS = {
  vigilancia: 'Vigilância Sanitária', procon: 'Procon', trabalho: 'Fiscal do trabalho', bombeiros: 'Bombeiros', prefeitura: 'Prefeitura', balanca: 'Fiscal da balança', outro: 'Outro órgão',
};
const [CHEGOU, OLHANDO, FOI] = ['Chegou', 'Enquanto ele olha', 'Foi embora'];
/** O que fazer em cada momento, seja quem for o fiscal. O texto inteiro de cada linha, o `check:fiscalizacao` compara com o protótipo. */
const FAZER = {
  [CHEGOU]: ['Peça o nome e a matrícula', 'Acompanhe a visita', 'Mostre os papéis'],
  [OLHANDO]: ['Fotografe o que ele olhar', 'Não sabe a resposta?'],
  [FOI]: ['Ele deixou papel?', 'Pediu para você assinar?', 'Arrume o que ele apontou'],
};
const DO_ORGAO = { vigilancia: 'Meça de novo o que ele medir', procon: 'Mostre o preço', trabalho: 'Ele pode entrar em toda a loja', bombeiros: 'Teste a luz de emergência' };
const NAO_FACA = ['Barrar o fiscal ou fazer esperar.', 'Completar planilha ou papel na hora.', 'Oferecer qualquer coisa a ele.', 'Assinar folha em branco.'];
const LIGUE = 'Ligue para o presidente agora e diga quem veio.';
const SEM_OS_PAPEIS = 'Não consegui ver agora como estão os papéis. Mostre os que estão na loja.';
const TITULO = 'fiscal-visita-titulo';

const [FISCAL, PERGUNTA, FOTO, SAIU_AGORA, ORIENTOU, ENGANO] = ['fiscal', 'perguntas', 'fotos', 'saiu', 'orientou', 'engano'].map((x) => `${NA_VISITA}${x}`);
const daFaixa = (f) => [f.titulo, f.texto];
const daMostra = (m) => [m.costuma, ...m.papeis.flatMap((p) => [p.nome, p.sub, p.rotulo]), m.nota];
const doAlto = (l) => l.abertas.flatMap((x) => [x.titulo, x.texto]);
const [AVISADA] = V('avisado');
const [NAO_SAIU] = V('não saiu');
const [FICOU_ABERTA] = V('ficou aberta');

export default async function roteiroDaVisita({ nav, base, ok, foto, larguras }) {
  const { conferir, esc, mostra, foi, semNada, abrir, fim, parte, emCadaLargura, janela, escrever, paginas, abreAba, nadaDoPapel, tirarFotos } = ajudantes({ nav, base, ok, foto });

  const quadro = (main, qual) => main.locator(`section[aria-labelledby="fiscal-visita-${qual}"]`);
  const momento = (main, nome) => botao(main.getByRole('group', { name: 'Momento da visita', exact: true }), nome);
  const noMomento = async (main, nome, rotulo) => ok(await ate(async () => (await momento(main, nome).getAttribute('aria-pressed').catch(() => null)) === 'true', 4000), rotulo);
  async function quemVeio(page) {
    await botao(page, 'O fiscal está aqui').click();
    const g = painel(page, 'Quem veio?');
    await g.waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  /** Dois toques: o botão e quem veio. */
  async function chegou(page, orgao, lojaId) {
    const g = await quemVeio(page);
    if (lojaId) await g.locator('#fiscal-visita-loja').selectOption(lojaId);
    await botao(g, ORGAOS[orgao]).click();
    await sumiu(g);
  }
  /** A visita que o endereço abre: o aviso do Mister chega assim. */
  async function naVisita(w, S, id = S.visitas[0]?.id) {
    const t = await abrir(w, { S, caminho: `${CAMINHO}&visita=${id}`, espera: `#${TITULO}` });
    return t;
  }
  /** A pessoa foi a outra aba e voltou: a tela lê na hora, sem esperar a vez dela. */
  const voltarAAba = (page) =>
    page.evaluate(() => {
      for (const estado of ['hidden', 'visible']) {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
        document.dispatchEvent(new Event('visibilitychange'));
      }
    });
  const fotografar = (main) => main.getByLabel('Foto do que ele olhou', { exact: true }).setInputFiles(imagem('olhou.png'));
  const lidas = (S) => consultas(S, VISITAS).length;

  // ── o servidor simulado é fiel ao gravado: a mesma visita, passo a passo ──
  {
    const S = servidorDaVisita();
    const [id, outro] = [COM_TUDO.id, OUTRO_FISCAL.id];
    const passo = (rota, qual, corpo) => passoDaVisita(S, rota, qual, corpo);
    const igualA = (nome) => foi(S.visitas, V(nome), `a visita refeita aqui, "${nome}", bate com a do servidor`);
    foi(passo(COMECAR, null, { orgao: 'vigilancia', lojaId: NORTE.id }), R.comecar, 'o começo da visita bate com o do servidor');
    igualA('avisando');
    foi(passo(VISITAS), R['visitas · avisando'], 'e a leitura dela também');
    foi(passo(COMECAR, null, { orgao: 'vigilancia', lojaId: NORTE.id }), R['comecar · já estava'], 'o mesmo órgão de novo é a mesma visita');
    avisar(S, 'não saiu');
    igualA('não saiu');
    avisar(S, 'avisado');
    igualA('avisado');
    foi(passo(FISCAL, id, { versao: 1, nome: 'Ana Prado', matricula: 'VS-118' }), R.fiscal, 'quem é o fiscal');
    passo(FOTO, id, {});
    passo(PERGUNTA, id, { texto: COM_TUDO.perguntas[0].texto });
    igualA('olhando');
    passo(COMECAR, null, { orgao: 'procon', lojaId: NORTE.id });
    igualA('dois fiscais');
    foi(passo(CORRIGIR_QUEM, outro, { versao: 1, orgao: 'vigilancia' }), R['recusa · já há uma dele'], 'o órgão que já está na loja');
    foi(passo(CORRIGIR_QUEM, outro, { versao: 1, orgao: 'bombeiros' }), R['corrigir a visita'], 'o órgão corrigido');
    igualA('corrigida');
    passo(ENGANO, outro, { versao: 2 });
    foi(passo(SAIU_AGORA, id, { versao: 1, saiu: true }), R['recusa · a visita mudou'], 'a visita que mudou');
    foi(passo(SAIU_AGORA, id, { versao: 2, saiu: true }), R.saiu, 'a hora em que ele saiu');
    igualA('saiu');
    foi(passo(ORIENTOU, id, { versao: 3 }), R.orientou, 'a visita que acabou sem papel');
    foi(passo(PERGUNTA, id, { texto: 'x' }), R['recusa · a visita acabou'], 'a visita que já acabou');
  }

  // ── em cada largura, cada peça aberta ──
  await emCadaLargura(larguras, async (w) => {
    const tirar = tirarFotos(w);
    const alta = (noCelular, noPc) => (w < 700 ? noCelular : noPc);

    // a gerência, com uma visita de ontem que ninguém fechou: dois toques até a tela da visita
    const t = await abrir(w, { S: servidorDaVisita({ visitas: 'ficou aberta' }) });
    const { page, main } = t;
    const comAberta = R['lista · gerente, ficou aberta'];
    await mostra(main, daGerencia(comAberta), `${w}: a parte da gerência, com a visita que ficou aberta`);
    await conferir(page, `${w}: a lista com a visita que ficou aberta`, main.locator('ul[aria-label="Visitas que ainda não acabaram"]'), 'main');
    let g = await quemVeio(page);
    await mostra(g, [...doAlto(comAberta), 'Toque em quem veio. Na tela seguinte você vê se o presidente já foi avisado.', ...Object.values(ORGAOS)], `${w}: quem veio, num toque`);
    const tamanhos = await g.getByRole('group', { name: 'Quem veio', exact: true }).getByRole('button').evaluateAll((bs) => bs.map((b) => [b.offsetWidth, b.offsetHeight]));
    ok(tamanhos.length === 7 && tamanhos.every(([largura, altura]) => largura >= 130 && altura >= 48), `${w}: os sete órgãos, cada um num botão grande (${tamanhos.map((x) => x.join('×')).join(' ')})`);
    ok((await g.locator('#fiscal-visita-loja').count()) === 0, `${w}: a loja é a dela, e a gaveta não pergunta`);
    await nadaDoPapel(page, `${w}: quem veio`);
    await conferir(page, `${w}: quem veio`, g);
    await tirar(page, 'quem-veio');
    await esc(page, g, null, `${w}: quem veio`);
    await chegou(page, 'vigilancia');
    await mostra(main, ['O fiscal está aqui', `${AVISANDO.nome} · ${AVISANDO.loja}`, ...daFaixa(AVISANDO.faixas.chegou), ...FAZER[CHEGOU], '2 de 5 estão prontos', ...NAO_FACA, ...daMostra(R['mostrar · vigilancia'])], `${w}: chegou, inteiro`);
    await nadaDoPapel(page, `${w}: chegou`);
    await conferir(page, `${w}: chegou`, main.locator(`#${TITULO}`), 'main');
    await tirar(page, 'chegou', alta(2700, 1400));
    let d = await janela(page, quadro(main, 'agora'), 'Anotar', 'Quem é o fiscal');
    await mostra(d, ['Nome', 'Matrícula', 'Peça para ver o crachá. Não precisa de foto dele.'], `${w}: quem é o fiscal`);
    await conferir(page, `${w}: quem é o fiscal`, d);
    await tirar(page, 'quem-e');
    await esc(page, d, null, `${w}: quem é o fiscal`);
    for (const [acao, aviso] of [['Corrigir quem veio', 'Toque no órgão certo. O que já foi anotado continua na visita.'], ['Chegou outro fiscal', 'Toque em quem chegou. A visita de agora continua aberta.']]) {
      g = await janela(page, main, acao);
      await mostra(g, [aviso, ...Object.values(ORGAOS)], `${w}: ${acao}`);
      await conferir(page, `${w}: ${acao}`, g);
      await esc(page, g, null, `${w}: ${acao}`);
    }
    d = await janela(page, main, 'Foi engano', 'Foi engano?', alerta);
    await conferir(page, `${w}: foi engano`, d);
    await esc(page, d, null, `${w}: foi engano`);
    await fim(t, `${w}, o fiscal chegou`);

    // enquanto ele olha, com o que já ficou anotado, e quando ele foi embora
    const o = await naVisita(w, servidorDaVisita({ visitas: 'olhando' }));
    await mostra(
      o.main,
      [...daFaixa(COM_TUDO.faixas.olhando), ...FAZER[OLHANDO], DO_ORGAO.vigilancia, 'O que ficou anotado', 'Ana Prado, matrícula VS-118', 'Fotos do que ele olhou', 'Foto, 10:31', 'Quem fez o curso de manipulação?', 'Pergunta dele, 10:34'],
      `${w}: enquanto ele olha, inteiro`,
    );
    await nadaDoPapel(o.page, `${w}: enquanto ele olha`);
    await conferir(o.page, `${w}: enquanto ele olha`, quadro(o.main, 'anotado'), 'main');
    await tirar(o.page, 'olhando', alta(3000, 1500));
    d = await janela(o.page, quadro(o.main, 'agora'), 'Anotar', 'A pergunta dele');
    await conferir(o.page, `${w}: a pergunta dele`, d);
    await esc(o.page, d, null, `${w}: a pergunta dele`);
    await momento(o.main, FOI).click();
    await mostra(o.main, [...daFaixa(COM_TUDO.faixas.foi), ...FAZER[FOI], 'Ele saiu agora'], `${w}: foi embora, inteiro`);
    await nadaDoPapel(o.page, `${w}: foi embora`);
    await conferir(o.page, `${w}: foi embora`, quadro(o.main, 'agora'), 'main');
    await tirar(o.page, 'foi-embora', alta(3000, 1500));
    d = await janela(o.page, quadro(o.main, 'agora'), 'Não deixou', 'Ele não deixou papel');
    await d.locator('#fiscal-pediu').fill('Trocar o cesto de lixo da cozinha');
    await d.locator('#fiscal-pediu-ate').fill('2027-04-07');
    await mostra(d, ['Anoto a visita. Ela conta como a que só orienta.', 'Uma coisa por linha, até 10. Não pediu nada? Deixe em branco.', 'A data é de hoje em diante.'], `${w}: ele não deixou papel, com a data errada`);
    await conferir(o.page, `${w}: ele não deixou papel`, d);
    await tirar(o.page, 'nao-deixou');
    await esc(o.page, d, null, `${w}: ele não deixou papel`);
    g = await janela(o.page, quadro(o.main, 'agora'), 'Sim, fotografar', 'O papel que ele deixou');
    await botao(g, 'Mandar ao presidente').click();
    await mostra(g, ['Tire a foto do papel, ou escolha o arquivo.', 'O dia certo ajuda quem vai responder.', 'A foto vai direto ao presidente. Ela não fica com você, nem na lista da loja.', FALTA], `${w}: o papel que ele deixou, sem a foto`);
    await nadaDoPapel(o.page, `${w}: o papel que ele deixou`);
    await conferir(o.page, `${w}: o papel que ele deixou`, g);
    await paginas(g, [imagem('pagina-1.png'), imagem('pagina-2.png')]);
    await semNada(g, [FALTA], `${w}: com a foto, nada mais está marcado`);
    await conferir(o.page, `${w}: o papel que ele deixou, com duas páginas`, g);
    await tirar(o.page, 'papel-deixado', alta(1200));
    await fim(o, `${w}, a visita`);

    // sem resposta do servidor: quem veio, o que fazer e o que não fazer, para cada órgão
    const s = await abrir(w, { S: servidorDaVisita({ falhas: { [COMECAR]: 99 } }) });
    for (const orgao of Object.keys(ORGAOS)) {
      await chegou(s.page, orgao);
      const m = R[`mostrar · ${orgao}`];
      await mostra(s.main, [`${ORGAOS[orgao]} · ${NORTE.nome}`, 'A visita não foi anotada', LIGUE, 'Eu continuo tentando.', ...FAZER[CHEGOU], ...NAO_FACA, ...daMostra(m)], `${w}: ${orgao}, sem resposta do servidor`);
      await nadaDoPapel(s.page, `${w}: ${orgao}`, orgao === 'trabalho' ? ['Peça à contabilidade', 'Com a contabilidade'] : []);
      await conferir(s.page, `${w}: ${orgao}, chegou`, quadro(s.main, 'papeis'), 'main');
      if (orgao === 'trabalho') await tirar(s.page, 'sem-resposta', alta(2700, 1400));
      await momento(s.main, OLHANDO).click();
      await mostra(s.main, [...FAZER[OLHANDO], DO_ORGAO[orgao] ?? 'Não sabe a resposta?'], `${w}: ${orgao}, enquanto ele olha`);
      await semNada(quadro(s.main, 'agora'), Object.values(DO_ORGAO).filter((x) => x !== DO_ORGAO[orgao]), `${w}: ${orgao}, sem a linha dos outros`);
      await conferir(s.page, `${w}: ${orgao}, enquanto ele olha`, quadro(s.main, 'agora'), 'main');
      await botao(s.main, 'Voltar à Fiscalização').click();
      await mostra(s.main, ['A sua parte'], `${w}: ${orgao}, a volta`);
    }
    await fim(s, `${w}, sem resposta do servidor`);

    // o aviso que não saiu fica em cada momento, e a visita de ontem pede o fim
    const n = await naVisita(w, servidorDaVisita({ visitas: 'não saiu' }));
    await momento(n.main, FOI).click();
    await mostra(n.main, [...daFaixa(NAO_SAIU.faixas.chegou), ...daFaixa(NAO_SAIU.faixas.foi)], `${w}: o aviso que não saiu`);
    await conferir(n.page, `${w}: o aviso que não saiu`, quadro(n.main, 'agora'), 'main');
    await tirar(n.page, 'nao-saiu');
    await fim(n, `${w}, o aviso que não saiu`);
    const y = await naVisita(w, servidorDaVisita({ visitas: 'ficou aberta' }));
    await mostra(y.main, [...daFaixa(FICOU_ABERTA.faixas.foi), ...FAZER[FOI]], `${w}: a visita que ficou aberta`);
    await conferir(y.page, `${w}: a visita que ficou aberta`, quadro(y.main, 'agora'), 'main');
    await fim(y, `${w}, a visita que ficou aberta`);

    // o presidente: em que loja, quem avisou e o recado ao advogado
    const p = await abrir(w, { S: servidorDaVisita({ nivel: 'presidente', visitas: 'presidente, com o recado' }) });
    const listaDele = R['lista · com a visita'];
    await mostra(p.main, naLista(listaDele), `${w}: a lista do presidente, com a visita no alto`);
    await conferir(p.page, `${w}: a lista do presidente, com a visita`, p.main.locator('ul[aria-label="Visitas que ainda não acabaram"]'), 'main');
    g = await quemVeio(p.page);
    await semNada(g, ['se o presidente já foi avisado'], `${w}: a frase da gerência não é para ele`);
    await botao(g, ORGAOS.procon).click();
    await mostra(g, ['Em que loja', 'Escolha a loja onde ele está.'], `${w}: com duas lojas, a gaveta pergunta em qual`);
    await conferir(p.page, `${w}: quem veio, com a loja`, g);
    await tirar(p.page, 'quem-veio-presidente');
    await botao(g, `Abrir a visita: ${listaDele.abertas[0].titulo}`).click();
    const [dele] = V('presidente, com o recado');
    await mostra(p.main, [...daFaixa(dele.faixas.chegou), 'Avisar o advogado', ...FAZER[CHEGOU], ...daMostra(R['mostrar · presidente'])], `${w}: a visita, para o presidente`);
    await conferir(p.page, `${w}: a visita, para o presidente`, quadro(p.main, 'papeis'), 'main');
    await tirar(p.page, 'presidente', alta(2700, 1400));
    d = await janela(p.page, p.main, 'Avisar o advogado');
    await mostra(d, [dele.advogado.mensagem, 'Quem manda é você'], `${w}: o recado ao advogado`);
    await conferir(p.page, `${w}: o recado ao advogado`, d);
    await esc(p.page, d, null, `${w}: o recado ao advogado`);
    await fim(p, `${w}, o presidente`);
  });

  // ── daqui em diante, numa largura: o que vai em cada envio e o que a tela faz com cada resposta ──

  // o começo: a tela não espera o servidor, e o aviso ao presidente é o que de fato saiu
  const segurada = servidorDaVisita();
  const soltarOComeco = segurar(segurada, COMECAR);
  await parte('a visita começa', () => abrir(W, { S: segurada }), async ({ S, page, main }) => {
    await chegou(page, 'vigilancia');
    await mostra(main, [`${AVISANDO.nome} · ${AVISANDO.loja}`, 'Estou anotando a visita', 'Fique com o fiscal.', ...FAZER[CHEGOU], ...NAO_FACA, ...daMostra(R['mostrar · vigilancia'])], 'a tela abre inteira antes de o servidor responder');
    ok(await focoEm(page, TITULO), 'o foco vai para o título da visita');
    ok(await botao(main, 'Anotar').isDisabled(), 'só os botões esperam a visita existir');
    ok((await botao(main, 'Corrigir quem veio').count()) === 0 && (await botao(main, 'Foi engano').count()) === 0, 'e os que mudam a visita nem aparecem');
    foi(consultas(S, MOSTRAR), [{ orgao: 'vigilancia', lojaId: NORTE.id }], 'os papéis são os deste órgão, nesta loja, numa leitura');
    soltarOComeco();
    await mostra(main, daFaixa(AVISANDO.faixas.chegou), 'a visita anotada diz que o presidente está sendo avisado');
    foi(envios(S, COMECAR).map(semChave), [{ orgao: 'vigilancia', lojaId: NORTE.id }], 'vai quem veio e em que loja, uma vez');
    ok(new RegExp(`^${UUID.source}$`).test(envios(S, COMECAR)[0].chave), 'com a chave do toque');
    await noMomento(main, CHEGOU, 'e a tela está em "Chegou"');
    avisar(S, 'avisado');
    await voltarAAba(page);
    await mostra(main, daFaixa(AVISADA.faixas.chegou), 'o aviso que saiu muda a faixa');
    avisar(S, 'não saiu');
    await voltarAAba(page);
    for (const nome of [CHEGOU, OLHANDO, FOI]) {
      await momento(main, nome).click();
      await mostra(main, daFaixa(NAO_SAIU.faixas.chegou), `o aviso que não saiu aparece em "${nome}"`);
    }
    await nadaDoPapel(page, 'o aviso que não saiu');
    ok(!S.pedidos.some((x) => /\/fiscalizacao\/(casos|ajustes)/.test(x)), 'a tela da gerência nunca pede um papel nem os ajustes');
    await botao(main, 'Voltar à Fiscalização').click();
    await mostra(main, daGerencia(R['lista · gerente, com a visita']), 'e a visita está no alto da lista');
    ok(await focoEm(page, 'fiscal-titulo'), 'com o foco no começo da parte');
  });
  await parte('a visita sem resposta', () => abrir(W, { S: servidorDaVisita({ falhas: { [COMECAR]: 1 }, perdidas: { [COMECAR]: 1 } }) }), async ({ S, page, main }) => {
    await chegou(page, 'vigilancia');
    const semInternet = ['A visita não foi anotada', `Não tive resposta do Regem. ${LIGUE} Eu continuo tentando.`];
    await mostra(main, [...semInternet, ...FAZER[CHEGOU], ...NAO_FACA], 'sem resposta, a tela diz para ligar, e o que fazer continua');
    for (const nome of [OLHANDO, FOI]) {
      await momento(main, nome).click();
      await mostra(main, [...semInternet, ...FAZER[nome]], `sem resposta, em "${nome}"`);
      const soltos = await quadro(main, 'agora').getByRole('button').evaluateAll((bs) => bs.filter((b) => !b.disabled).map((b) => b.textContent));
      foi(soltos, [], `sem a visita, nenhum botão de "${nome}" promete gravar`);
    }
    await botao(main, 'Tentar de novo').click();
    ok(await ate(() => envios(S, COMECAR).length === 2), 'tentar de novo manda outra vez');
    await ate(() => botao(main, 'Tentar de novo').isEnabled());
    await botao(main, 'Tentar de novo').click();
    await momento(main, CHEGOU).click();
    await mostra(main, daFaixa(AVISANDO.faixas.chegou), 'a visita que o servidor já tinha anotado abre');
    const chaves = envios(S, COMECAR).map((c) => c.chave);
    ok(chaves.length === 3 && new Set(chaves).size === 1, 'as três tentativas levam a mesma chave');
    ok((await page.getByText('Já havia uma visita deste órgão aberta').count()) === 0, 'e a tela não diz que era de outra pessoa');
    foi(S.visitas.length, 1, 'uma visita só');
  });
  await parte('a visita recusada', () => abrir(W, { S: servidorDaVisita({ recusas: { [COMECAR]: [R['recusa · desligada']] } }) }), async ({ page, main }) => {
    await chegou(page, 'procon');
    await mostra(main, ['A visita não foi anotada', `${R['recusa · desligada'].message} ${LIGUE}`, ...FAZER[CHEGOU], ...NAO_FACA], 'a recusa diz o motivo, e o que fazer continua');
    await semNada(main, ['Eu continuo tentando.'], 'e a tela não insiste no que foi recusado');
  });
  await parte('a visita que já estava aberta', () => abrir(W, { S: servidorDaVisita({ visitas: 'avisado' }) }), async ({ S, page, main }) => {
    let g = await quemVeio(page);
    await botao(g, ORGAOS.vigilancia).click();
    ok(await avisou(page, 'Já havia uma visita deste órgão aberta. É esta.'), 'o mesmo órgão, tocado por outra pessoa, abre a visita que já estava');
    await mostra(main, daFaixa(AVISADA.faixas.chegou), 'com o que já se sabe dela');
    foi(S.visitas.length, 1, 'e não nasce outra');
    await semAvisos(page);
    await botao(main, 'Voltar à Fiscalização').click();
    g = await quemVeio(page);
    await botao(g, `Abrir a visita: ${R['lista · gerente, com a visita'].abertas[0].titulo}`).click();
    ok(await sumiu(g), 'da gaveta também se volta à visita');
    await mostra(main, daFaixa(AVISADA.faixas.chegou), 'a mesma');
    foi(envios(S, COMECAR).length, 1, 'e voltar não manda nada');
    await botao(main, 'Voltar à Fiscalização').click();
    await botao(main, `Abrir a visita: ${R['lista · gerente, com a visita'].abertas[0].titulo}`).click();
    await mostra(main, daFaixa(AVISADA.faixas.chegou), 'e da lista');
  });

  // o que se anota: quem é, a pergunta e as fotos
  await parte('quem é o fiscal', () => naVisita(W, servidorDaVisita({ visitas: 'avisado' })), async ({ S, page, main }) => {
    const agora = quadro(main, 'agora');
    let d = await janela(page, agora, 'Anotar', 'Quem é o fiscal');
    ok(await focoEm(page, 'fiscal-nome'), 'o campo já vem pronto para escrever');
    ok(await botao(d, 'Guardar').isDisabled(), 'sem escrever nada, não há o que guardar');
    await escrever(d, 'fiscal-nome', ' Ana  Prado ');
    await escrever(d, 'fiscal-matricula', 'VS-118');
    await botao(d, 'Guardar').dblclick();
    ok((await avisou(page, 'Guardado, com a hora.')) && (await sumiu(d)), 'guardado, e a janela fecha');
    foi(envios(S, FISCAL), [{ versao: 1, nome: 'Ana Prado', matricula: 'VS-118' }], 'vai o nome e a matrícula, uma vez');
    await mostra(main, ['Ana Prado, matrícula VS-118', 'O que ficou anotado'], 'e aparecem na tela');
    await semAvisos(page);
    d = await janela(page, agora, 'Corrigir', 'Quem é o fiscal');
    await escrever(d, 'fiscal-matricula', 'VS-119');
    // Outra pessoa mexeu na visita no meio.
    S.visitas = S.visitas.map((v) => ({ ...v, versao: v.versao + 1 }));
    const antes = lidas(S);
    await botao(d, 'Guardar').click();
    await mostra(d, [R['recusa · a visita mudou'].message], 'a visita que mudou no meio');
    ok((await d.locator('#fiscal-matricula').inputValue()) === 'VS-119', 'e o que a pessoa escreveu continua na janela');
    await ate(() => lidas(S) > antes);
    await ate(async () => {
      if (await d.count()) await botao(d, 'Guardar').click({ timeout: 1500 }).catch(() => {});
      return (await d.count()) === 0;
    });
    foi(envios(S, FISCAL).slice(1), [{ versao: 2, matricula: 'VS-119' }, { versao: 3, matricula: 'VS-119' }], 'o toque seguinte vale sobre a de agora, e vai só o que mudou');
    await mostra(main, ['Ana Prado, matrícula VS-119'], 'a matrícula certa');
  });
  await parte('a pergunta dele', () => naVisita(W, servidorDaVisita({ visitas: 'avisado', falhas: { [PERGUNTA]: 1 } })), async ({ S, page, main }) => {
    await momento(main, OLHANDO).click();
    const d = await janela(page, quadro(main, 'agora'), 'Anotar', 'A pergunta dele');
    ok(await focoEm(page, 'fiscal-pergunta'), 'o campo já vem pronto para escrever');
    ok(await botao(d, 'Anotar').isDisabled(), 'sem escrever, não há o que anotar');
    await escrever(d, 'fiscal-pergunta', 'Quem fez o curso de manipulação?');
    await botao(d, 'Anotar').click();
    await mostra(d, [SEM_RESPOSTA], 'sem resposta, a janela continua com a pergunta');
    await botao(d, 'Anotar').dblclick();
    ok((await avisou(page, 'Anotada, com a hora.')) && (await sumiu(d)), 'anotada');
    const mandou = envios(S, PERGUNTA);
    ok(mandou.length === 2 && mandou[0].chave === mandou[1].chave && mandou[1].texto === 'Quem fez o curso de manipulação?', 'o toque repetido leva a mesma chave, e a versão não vai');
    await mostra(quadro(main, 'anotado'), ['Quem fez o curso de manipulação?', 'Pergunta dele, 10:34'], 'a pergunta na tela, com a hora');
  });
  await parte('as fotos', () => naVisita(W, servidorDaVisita({ visitas: 'avisado', falhas: { [FOTO]: 1 } })), async ({ S, page, main }) => {
    await momento(main, OLHANDO).click();
    await fotografar(main);
    await mostra(main, ['Uma foto não foi', 'Confira a internet e mande de novo. Se você sair desta tela, ela se perde.'], 'a foto que não foi espera na tela');
    await momento(main, FOI).click();
    await mostra(main, ['Uma foto não foi'], 'em qualquer momento');
    await botao(main, 'Mandar de novo').click();
    ok(await avisou(page, 'Foto guardada, com a hora.'), 'mandada de novo, ela é guardada');
    await semNada(main, ['Uma foto não foi'], 'e sai do aviso');
    await mostra(quadro(main, 'anotado'), ['Fotos do que ele olhou', 'Foto, 10:31'], 'a foto na tela, com a hora');
    await abreAba(page, () => botao(main, 'Foto, 10:31').click(), 'e abre em outra aba');
    await semAvisos(page);
    S.recusas[FOTO] = [R['recusa · não é foto']];
    await momento(main, OLHANDO).click();
    await fotografar(main);
    ok(await avisou(page, R['recusa · não é foto'].message), 'a foto recusada diz por quê');
    await semNada(main, ['Uma foto não foi'], 'e não pede para mandar de novo');
    foi(envios(S, FOTO), Array(3).fill({ arquivo: 'papel.jpg' }), 'cada foto vai sozinha, já no tamanho de mandar');
  });
  await parte('sem o lembrete e sem a cozinha', () => naVisita(W, servidorDaVisita({ visitas: 'avisado', base: { lembrarFotos: false, medir: [] } })), async ({ main }) => {
    await momento(main, OLHANDO).click();
    await mostra(main, ['Não sabe a resposta?', DO_ORGAO.vigilancia], 'o presidente desligou o lembrete das fotos');
    await semNada(main, ['Fotografe o que ele olhar', 'Fotografar'], 'e nem a linha nem o botão aparecem');
    ok((await main.getByRole('link', { name: /^Medir/ }).count()) === 0, 'a loja que não mede pelo Regem não tem o "Medir"');
  });

  // os papéis para mostrar: cada um abre em outra aba, e a visita fica onde está
  await parte('mostrar os papéis', () => naVisita(W, servidorDaVisita({ visitas: 'dois fiscais' })), async ({ S, page, main }) => {
    for (const p of R['mostrar · vigilancia'].papeis)
      for (const porta of p.portas) {
        const nome = p.portas.length > 1 ? `Mostrar: ${p.nome}, ${porta.nome}` : `Mostrar: ${p.nome}`;
        await abreAba(page, () => botao(main, nome).click(), nome);
      }
    const portas = R['mostrar · vigilancia'].papeis.flatMap((p) => p.portas);
    foi(
      S.pedidos.filter((x) => /\/arquivo$|planilha/.test(x)),
      portas.map((x) => (x.tipo === 'papel' ? `GET /vencimentos/${x.id}/arquivo` : `GET /cozinha/medidas/planilha.pdf?lojaId=${x.lojaId}&mes=${x.mes}`)),
      'cada papel pede o arquivo dele, e a planilha, o mês dela',
    );
    await momento(main, OLHANDO).click();
    const medir = main.getByRole('link', { name: 'Medir: abre a cozinha em outra aba', exact: true });
    ok((await medir.getAttribute('href')) === '/docs?aba=cozinha' && (await medir.getAttribute('target')) === '_blank', 'medir abre a cozinha em outra aba');
  });
  await parte('os papéis do Procon', () => naVisita(W, servidorDaVisita({ visitas: 'dois fiscais' }), OUTRO_FISCAL.id), async ({ main }) => {
    await mostra(main, [`Procon · ${NORTE.nome}`, ...daFaixa(OUTRO_FISCAL.faixas.chegou), ...daMostra(R['mostrar · procon'])], 'o endereço abre a visita certa, com os papéis do órgão dela');
    const notas = main.getByRole('link', { name: 'Mostrar: Notas de compra do mês', exact: true });
    ok((await notas.getAttribute('href')) === '/operacao?aba=recebimento' && (await notas.getAttribute('target')) === '_blank', 'o que é de outra tela abre em outra aba');
  });

  // como a visita acaba: ele saiu, deixou papel, não deixou, ou foi engano
  await parte('ele saiu', () => naVisita(W, servidorDaVisita({ visitas: 'olhando' })), async ({ S, page, main }) => {
    await noMomento(main, OLHANDO, 'quem volta a uma visita com anotação entra em "Enquanto ele olha"');
    await momento(main, FOI).click();
    await botao(main, 'Ele saiu agora').click();
    await mostra(main, daFaixa(SAIU.faixas.foi), 'a hora em que ele saiu');
    ok(await focoEm(page, TITULO), 'o botão trocou, e o foco não se perde');
    await botao(main, 'Ele ainda está aqui').click();
    await mostra(main, daFaixa(AVISANDO.faixas.foi), 'o toque errado se desfaz');
    foi(envios(S, SAIU_AGORA), [{ versao: 2, saiu: true }, { versao: 3, saiu: false }], 'com a versão que a pessoa viu');
  });
  await parte('ele deixou um papel', () => naVisita(W, servidorDaVisita({ visitas: 'saiu' })), async ({ S, page, main }) => {
    await noMomento(main, FOI, 'a visita com a hora da saída abre em "Foi embora"');
    const g = await janela(page, quadro(main, 'agora'), 'Sim, fotografar', 'O papel que ele deixou');
    ok((await g.locator('#fiscal-chegou').inputValue()) === HOJE && (await g.locator('#fiscal-chegou-hora').inputValue()) === SAIU.saiu, 'o papel chegou hoje, até a hora em que ele saiu');
    ok((await g.locator('#fiscal-loja').count()) === 0 && (await g.locator('#fiscal-de-quem').count()) === 0, 'a loja e o órgão são os da visita');
    await paginas(g, [imagem('pagina-1.png'), imagem('pagina-2.png')]);
    await botao(g, 'Mandar ao presidente').dblclick();
    ok((await avisou(page, 'Mandado ao presidente. Quem confere e responde é ele.')) && (await sumiu(g)), 'o papel vai ao presidente');
    foi(envios(S, MANDAR), [{ recebidoDia: HOJE, recebidoHora: SAIU.saiu, visitaId: SAIU.id, fotos: ['papel.jpg', 'papel.jpg'] }], 'com o dia, a hora e a visita, uma vez');
    await mostra(main, daGerencia(R['lista · gerente']), 'a visita acaba, e a parte dela volta');
    ok(await focoEm(page, 'fiscal-titulo'), 'com o foco no começo da parte');
    await nadaDoPapel(page, 'depois de mandar o papel');
  });
  await parte('o papel, com a visita acabada por outra pessoa', () => naVisita(W, servidorDaVisita({ visitas: 'saiu' })), async ({ S, page, main }) => {
    const g = await janela(page, quadro(main, 'agora'), 'Sim, fotografar', 'O papel que ele deixou');
    await paginas(g, [pdf()]);
    Object.assign(S, { visitas: [], lista: R['lista · gerente, depois da visita'] });
    await voltarAAba(page);
    await mostra(main, ['Esta visita já acabou'], 'a tela diz que a visita acabou');
    ok((await g.isVisible()) && (await botao(g, 'Tirar o PDF').count()) === 1, 'e o papel fotografado continua na mão');
    await botao(g, 'Mandar ao presidente').click();
    ok(await avisou(page, 'Mandado ao presidente. Quem confere e responde é ele.'), 'ele vai do mesmo jeito');
    const chegada = { recebidoDia: HOJE, recebidoHora: SAIU.saiu, fotos: ['papel.pdf'] };
    foi(envios(S, MANDAR), [{ ...chegada, visitaId: SAIU.id }, { ...chegada, lojaId: NORTE.id }], 'pela loja, depois que a visita não o recebeu');
    await mostra(main, daGerencia(R['lista · gerente, depois da visita']), 'e a parte dela volta');
  });
  await parte('ele não deixou papel', () => naVisita(W, servidorDaVisita({ visitas: 'saiu' })), async ({ S, page, main }) => {
    const d = await janela(page, quadro(main, 'agora'), 'Não deixou', 'Ele não deixou papel');
    ok(await focoEm(page, 'fiscal-pediu'), 'o campo já vem pronto para escrever');
    ok((await d.locator('#fiscal-pediu-ate').inputValue()) === '2027-05-08', 'até quando: trinta dias depois de hoje na loja');
    await d.locator('#fiscal-pediu').fill('Trocar o cesto de lixo da cozinha');
    await d.locator('#fiscal-pediu-ate').fill('2027-04-07');
    await botao(d, 'Guardar').click();
    foi(envios(S, ORIENTOU), [], 'com a data no passado, nada vai');
    await d.locator('#fiscal-pediu-ate').fill('2027-05-08');
    await botao(d, 'Guardar').dblclick();
    ok(await avisou(page, 'Guardado. O que ele pediu virou tarefa.'), 'o que ele pediu vira tarefa da loja');
    foi(envios(S, ORIENTOU), [{ versao: 3, texto: 'Trocar o cesto de lixo da cozinha', ate: '2027-05-08' }], 'vai o que ele pediu, com a data');
    await mostra(main, daGerencia(R['lista · gerente, depois da visita']), 'a tarefa e a visita na parte dela');
    await nadaDoPapel(page, 'depois da visita');
  });
  await parte('ele não pediu nada', () => naVisita(W, servidorDaVisita({ visitas: 'saiu', falhas: { [ORIENTOU]: 1 } })), async ({ S, page, main }) => {
    const d = await janela(page, quadro(main, 'agora'), 'Não deixou', 'Ele não deixou papel');
    await botao(d, 'Guardar').click();
    await mostra(d, [SEM_RESPOSTA], 'sem resposta, a janela continua');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado. A visita ficou anotada.'), 'a visita fica anotada, sem tarefa');
    foi(envios(S, ORIENTOU), Array(2).fill({ versao: 3 }), 'e nada além da versão vai');
  });
  await parte('foi engano', () => naVisita(W, servidorDaVisita({ visitas: 'avisado' })), async ({ S, page, main }) => {
    const d = await janela(page, main, 'Foi engano', 'Foi engano?', alerta);
    await mostra(d, [`${AVISADA.nome}, ${AVISADA.loja}`, 'Só se nenhum fiscal veio. A visita sai da lista e não conta.', 'O presidente já foi avisado. Diga a ele que foi engano.'], 'o engano diz o que acontece, e quem já foi avisado');
    await botao(d, 'Foi engano').click();
    ok(await avisou(page, 'A visita saiu da lista.'), 'a visita sai da lista');
    foi(envios(S, ENGANO), [{ versao: 1 }], 'com a versão que a pessoa viu');
    await mostra(main, daGerencia(R['lista · gerente']), 'e a parte dela volta');
    ok((await main.locator('ul[aria-label="Visitas que ainda não acabaram"]').count()) === 0, 'sem visita no alto');
  });

  // dois fiscais ao mesmo tempo, e o toque no órgão errado
  await parte('dois fiscais', () => naVisita(W, servidorDaVisita({ visitas: 'avisado' })), async ({ S, page, main }) => {
    let g = await janela(page, main, 'Chegou outro fiscal');
    await botao(g, ORGAOS.procon).click();
    await mostra(main, [`Procon · ${NORTE.nome}`, ...daFaixa(OUTRO_FISCAL.faixas.chegou), ...daMostra(R['mostrar · procon'])], 'a visita do outro fiscal, com os papéis dele');
    foi(envios(S, COMECAR).map(semChave), [{ orgao: 'procon', lojaId: NORTE.id }], 'na mesma loja');
    foi(S.visitas.map((v) => v.orgao), ['vigilancia', 'procon'], 'e a primeira continua aberta');
    ok(await focoEm(page, TITULO), 'o foco vai para o título da visita nova');
    g = await janela(page, main, 'Corrigir quem veio');
    ok((await botao(g, ORGAOS.procon).getAttribute('aria-pressed')) === 'true', 'a gaveta diz qual é o de agora');
    await botao(g, ORGAOS.vigilancia).click();
    await mostra(g, [R['recusa · já há uma dele'].message], 'o órgão que já está na loja é outra visita');
    await botao(g, ORGAOS.bombeiros).click();
    ok((await avisou(page, 'Corrigido.')) && (await sumiu(g)), 'corrigido, e a gaveta fecha');
    foi(envios(S, CORRIGIR_QUEM), [{ versao: 1, orgao: 'vigilancia' }, { versao: 1, orgao: 'bombeiros' }], 'vai o órgão e a versão que a pessoa viu');
    await mostra(main, [`Bombeiros · ${NORTE.nome}`, ...daMostra(R['mostrar · bombeiros'])], 'e os papéis passam a ser os dele');
    await semAvisos(page);
    g = await janela(page, main, 'Corrigir quem veio');
    await botao(g, ORGAOS.bombeiros).click();
    ok((await sumiu(g)) && envios(S, CORRIGIR_QUEM).length === 2, 'o mesmo órgão só fecha a gaveta');
  });

  // o endereço, e o que outra pessoa já disse
  await parte('a visita que ficou aberta', () => naVisita(W, servidorDaVisita({ visitas: 'ficou aberta' })), async ({ main, page }) => {
    await noMomento(main, FOI, 'a visita de ontem abre em "Foi embora"');
    ok((await botao(main, 'Ele saiu agora').count()) === 0, 'sem oferecer a hora de hoje para a saída de ontem');
    const g = await janela(page, quadro(main, 'agora'), 'Sim, fotografar', 'O papel que ele deixou');
    ok((await g.locator('#fiscal-chegou').inputValue()) === '' && (await g.locator('#fiscal-chegou-hora').inputValue()) === '', 'e o dia em que o papel chegou, a pessoa diz');
  });
  await parte('a visita que outra pessoa acabou', () => naVisita(W, servidorDaVisita({ visitas: 'avisado' })), async ({ S, page, main }) => {
    await mostra(main, daFaixa(AVISADA.faixas.chegou), 'a visita aberta');
    S.visitas = [];
    S.lista = R['lista · gerente, depois da visita'];
    await voltarAAba(page);
    await mostra(main, ['Esta visita já acabou', 'Outra pessoa já disse como ela terminou.'], 'a tela diz que ela acabou');
    await semNada(main, [...FAZER[CHEGOU], 'Foi engano'], 'e não oferece mais nada dela');
    await botao(main, 'Voltar à Fiscalização').last().click();
    await mostra(main, daGerencia(R['lista · gerente, depois da visita']), 'a volta mostra como ficou');
  });
  await parte('o endereço torto', () => abrir(W, { S: servidorDaVisita(), caminho: `${CAMINHO}&visita=qualquer` }), async ({ S, main }) => {
    await mostra(main, daGerencia(R['lista · gerente']), 'o endereço torto mostra a parte dela');
    foi(lidas(S), 0, 'e não pede visita nenhuma');
  });
  await parte('a peça desligada', () => abrir(W, { S: servidorDaVisita({ visitas: 'avisado', disponivel: R['recusa · desligada'] }), caminho: `${CAMINHO}&visita=${AVISADA.id}`, espera: 'main' }), async ({ S, main }) => {
    await mostra(main, [L['lista · gerente'].itens[0].nome], 'com a peça desligada, o endereço da visita mostra Vencimentos como sempre foi');
    ok(!(await main.textContent()).includes('O fiscal está aqui') && !S.pedidos.some((x) => /\/fiscalizacao\/(visitas|mostrar|papeis)/.test(x)), 'sem o botão, e sem pedir nada da visita');
  });

  // as leituras que falham: a tela diz, e o que fazer continua
  await parte('a visita que não carregou', () => naVisita(W, servidorDaVisita({ visitas: 'avisado', falhas: { [VISITAS]: 1 } })), async ({ page, main }) => {
    await mostra(
      main,
      ['Não consegui ver a visita agora. O que fazer continua nesta tela. Se o presidente ainda não sabe, ligue para ele e diga quem veio.', ...FAZER[CHEGOU], ...NAO_FACA, SEM_OS_PAPEIS],
      'a visita que não carregou não deixa a tela em branco',
    );
    await semNada(main, ['Esta visita já acabou'], 'e não vira visita acabada');
    await nadaDoPapel(page, 'a visita que não carregou');
    await botao(main, 'Tentar de novo').first().click();
    await mostra(main, [...daFaixa(AVISADA.faixas.chegou), ...daMostra(R['mostrar · vigilancia'])], 'tentar de novo traz a visita e os papéis');
  });
  await parte('os papéis que não carregaram', () => naVisita(W, servidorDaVisita({ visitas: 'avisado', falhas: { [MOSTRAR]: 1 } })), async ({ main }) => {
    await mostra(main, [...daFaixa(AVISADA.faixas.chegou), SEM_OS_PAPEIS, 'A lista está nesta tela'], 'os papéis que não carregaram');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, [...daMostra(R['mostrar · vigilancia']), '2 de 5 estão prontos'], 'tentar de novo traz os papéis');
  });
  await parte('a releitura que falhou', () => naVisita(W, servidorDaVisita({ visitas: 'avisando' })), async ({ S, page, main }) => {
    await mostra(main, daFaixa(AVISANDO.faixas.chegou), 'o aviso ainda não saiu');
    S.falhas[VISITAS] = 1;
    await voltarAAba(page);
    await mostra(main, ['Não sei se o aviso ao presidente saiu', 'Estou sem resposta do Regem. Ligue para ele agora e diga quem veio.'], 'sem resposta, a tela não deixa achar que ele já sabe');
    await semNada(main, [AVISANDO.faixas.chegou.titulo], 'e tira a faixa que não vale mais');
    avisar(S, 'avisado');
    await voltarAAba(page);
    await mostra(main, daFaixa(AVISADA.faixas.chegou), 'a resposta seguinte diz que ele já sabe');
    await semNada(main, ['Não sei se o aviso ao presidente saiu'], 'e tira a dúvida');
    S.falhas[VISITAS] = 1;
    await voltarAAba(page);
    await mostra(main, [DE_ANTES, ...daFaixa(AVISADA.faixas.chegou)], 'com ele já avisado, a tela só diz que é a leitura de antes');
    await botao(main, 'Tentar de novo').click();
    await semNada(main, [DE_ANTES], 'e tentar de novo tira o aviso');
  });

  // o presidente que abre a visita, e a tela que não depende da lista
  await parte('o presidente abre a visita', () => abrir(W, { S: servidorDaVisita({ nivel: 'presidente', falhas: { [LISTA]: 1 } }) }), async ({ S, page, main }) => {
    await mostra(main, ['Não consegui carregar os papéis agora.'], 'a lista não carregou');
    const g = await quemVeio(page);
    await botao(g, ORGAOS.vigilancia).click();
    await mostra(g, ['Escolha a loja onde ele está.'], 'com duas lojas, a gaveta pergunta em qual, mesmo sem a lista');
    ok(await focoEm(page, 'fiscal-visita-loja'), 'e leva até o campo');
    foi(envios(S, COMECAR), [], 'antes de dizer a loja, nada vai');
    await g.locator('#fiscal-visita-loja').selectOption(CENTRO.id);
    await botao(g, ORGAOS.vigilancia).click();
    await mostra(main, [`${DO_PRESIDENTE.nome} · ${DO_PRESIDENTE.loja}`, ...daFaixa(DO_PRESIDENTE.faixas.chegou), 'Nenhum está pronto por aqui. Mostre os da loja', ...daMostra(R['mostrar · nada guardado'])], 'a visita na loja que ele disse');
    foi(envios(S, COMECAR).map(semChave), [{ orgao: 'vigilancia', lojaId: CENTRO.id }], 'e a loja vai junto');
    await semNada(main, ['Ligue para', 'O aviso ao presidente'], 'ninguém manda o presidente ligar para ele mesmo');
    let d = await janela(page, main, 'Avisar o advogado');
    await mostra(d, [DO_PRESIDENTE.advogado.mensagem, 'nada sai antes do seu toque em enviar'], 'o recado ao advogado, pronto');
    ok((await d.getByRole('link', { name: 'Abrir o WhatsApp' }).getAttribute('href')) === DO_PRESIDENTE.advogado.link, 'e quem manda é ele');
    await botao(d, 'Fechar').last().click();
    await momento(main, FOI).click();
    await botao(main, 'Ele saiu agora').click();
    ok(await sumiu(botao(main, 'Avisar o advogado')), 'depois que ele saiu, o recado não vale mais');
    d = await janela(page, main, 'Foi engano', 'Foi engano?', alerta);
    await semNada(d, ['Diga a ele que foi engano'], 'o presidente não precisa avisar a si mesmo');
    await botao(d, 'Voltar').click();
    const papel = await janela(page, quadro(main, 'agora'), 'Sim, fotografar', 'O papel que ele deixou');
    ok((await papel.locator('#fiscal-chegou-hora').inputValue()) === SAIU.saiu, 'o papel, com a hora em que ele saiu');
    await paginas(papel, [pdf()]);
    await botao(papel, 'Guardar').click();
    ok(await avisou(page, 'Guardado. Agora confira o prazo no papel.'), 'o papel guardado');
    foi(envios(S, MANDAR), [{ recebidoDia: HOJE, recebidoHora: SAIU.saiu, visitaId: DO_PRESIDENTE.id, fotos: ['papel.pdf'] }], 'pela visita');
    await painel(page, R['aberto · guardado agora'].titulo).waitFor({ state: 'visible', timeout: 8000 });
    await mostra(main, naLista(R['lista · guardado agora']), 'e a gaveta dele abre para conferir, sobre a lista');
  });
}
