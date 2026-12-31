// Roteiro de tela — O QUADRO DAS ÁREAS, "O QUE ELE APRENDEU DE MIM" E OS CASOS DA CENTRAL NO MISTER (mig 657 — PV2a a PV2c de
// `mockups/regem-mister-para-voce.html`). As respostas são as do servidor (`mister-quadro-e-perfil-simulado.mjs`), gravadas num banco de teste.
//
//  • Em cada largura, com CADA peça ABERTA: o quadro do presidente e do gerente, a gaveta da área que pede, da que tem cartão esperando, da que
//    não tem dado, da que está em dia e da que não respondeu; o perfil cheio, com "Dizer uma coisa", "Mudar" e "Apagar tudo"; os textos mais
//    compridos; as três perguntas do primeiro dia; os dois avisos novos com "Mudar"; o caso, os motivos e o PIN.
//  • Numa largura: "não consegui ler" nunca conta como "em dia"; a loja escolhida e a resposta atrasada de outra (V64); a falha de dentro sem a
//    frase dela (V37); cada ação do perfil com o corpo inteiro (V100, V158) e o foco no lugar; a recusa com o que foi escrito guardado; só o ajuste
//    que mudou indo à porta (V16); o gerente sem pedir nada que é do presidente; e o caso respondido com o PIN, do toque ao "Feito".
import { alerta, ate, avisou, botao, chega, focoEm, painel, semAvisos, sumiu } from './medidas.mjs';
import { comOFoco } from './cozinha.mjs';
import {
  APAGAR, APAGAR_TUDO, AREAS, COM_PIN, COMECO, CONTINUA, deQuem, DESFAZER, deu, DIZER, envios, LISTA, MUDAR, palco, PERFIL, QUIETO, R, RESPONDER, SALVAR_AVISOS, SALVAR_CONVERSA, segurar, servidor, TOCAR, tocar, vezes,
} from './mister-quadro-e-perfil-simulado.mjs';

const TODAS = R['quadro · todas'];
const DO_GERENTE = R['quadro · gerente'];
const CHEIO = R['perfil · cheio'];
const FALHA = R['falha · de dentro'];
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;
const RECUSA = { status: 403, corpo: { statusCode: 403, message: 'Sem acesso.' } };
const daArea = (quadro, nome) => quadro.areas.find((a) => a.area === nome);
const quantas = (quadro, ...situacoes) => quadro.areas.filter((a) => situacoes.includes(a.situacao)).length;
const ditaSobre = (p, assunto) => p.disse.find((l) => l.assunto === assunto);
const percebidaSobre = (assunto) => CHEIO.percebi.find((l) => l.assunto === assunto);
const CASO = R['casos · presidente'].itens.find((i) => i.tipo === 'caso_decisao');
const PEDIDO = R['casos · com o pedido do PIN'].itens.find((i) => i.tipo === 'caso_decidir');
const MOTIVOS = R['casos · os motivos'].respostas[0].botoes;
/** Só números, num lugar só: o PIN deste roteiro não abre nada. */
const [PIN_ERRADO, PIN_CERTO] = ['000000', '582731'];

const doGerente = (mais = {}) =>
  servidor({ quem: 'gerente', lista: R['para você · gerente'], quadro: DO_GERENTE, quadroDaLoja: DO_GERENTE, perfil: R['perfil · gerente'], quando: R['quando · qualquer hora'], ...mais });
const comOsCasos = (mais = {}) => servidor({ lista: R['casos · presidente'], ...mais });
const semOEstoque = (mais = {}) => servidor({ quadro: R['quadro · o estoque não respondeu'], ...mais });
const NO_JEITO = { parte: 'jeito', espera: '#t-disse' };
const OS_AVISOS = { parte: 'avisos', espera: '#mister-avisos-titulo' };

export default async function roteiroDoQuadroEDoPerfil({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });
  const bloco = (page, id) => page.locator(`[aria-labelledby="${id}"]`);
  const quadroEm = (page) => bloco(page, 't-areas');
  const cartaoDa = (page, area) => page.locator(`[data-area="${area}"]`);
  const abrirArea = (page, area) => cartaoDa(page, area).getByRole('button').first();
  const quadroLido = async (page) => ate(async () => (await page.locator('[data-area]').count()) > 0, 12000);
  const naLista = (page, id) => page.locator(`[data-cartao="${id}"]`);
  const erroDoCampo = (g) => g.locator('#perfil-erro');

  /** Cada peça aberta e medida, em cada largura. */
  for (const w of larguras) {
    await parte(async () => {
      const t = await abrir(w);
      const { page } = t;
      await quadroLido(page);
      await mostra(quadroEm(page), ['As 17 áreas da loja', 'Todas as lojas juntas', 'Não é atestado', ...TODAS.areas.flatMap((a) => [a.area, a.numero])], `${w} px, o quadro: as 17 áreas com o número de cada uma`);
      await conferir(page, `${w} px, o quadro`, quadroEm(page), '[aria-labelledby="t-areas"]');
      await tirar(page, w, 'quadro', 2200);

      for (const [nome, trechos] of [
        ['Estoque', ['Pede você', 'O que o Regem leu', ...daArea(TODAS, 'Estoque').leu, 'A próxima data', daArea(TODAS, 'Estoque').proxima.texto]],
        ['Tecnologia e dados', ['Esperando você', daArea(TODAS, 'Tecnologia e dados').esperando[0].titulo, 'Sem prazo marcado']],
        ['Marketing', ['Sem dado', 'O que falta', daArea(TODAS, 'Marketing').falta.texto, 'ela nunca aparece como "em dia"', 'Completar agora']],
        ['Segurança dos alimentos', ['Em dia', 'Quer dizer só que o Regem não achou nada pendente']],
      ]) {
        const g = await abrirPainel(page, abrirArea(page, nome), nome, `${w} px, a área ${nome}`, trechos);
        if (nome === 'Tecnologia e dados') await tirar(page, w, 'area');
        await esc(page, g, null, `${w} px, a área ${nome}`);
      }
      await fim(t, `${w} px, o quadro`);
    });

    await parte(async () => {
      const t = await abrir(w, { S: semOEstoque() });
      const { page } = t;
      await quadroLido(page);
      await mostra(cartaoDa(page, 'Estoque'), ['Sem leitura', 'Não consegui ler agora', 'Não quer dizer que está em dia', 'Tentar de novo'], `${w} px, a área que não respondeu diz isso`);
      await conferir(page, `${w} px, o quadro com uma área sem resposta`, botao(page, 'Tentar de novo: Estoque'), '[aria-labelledby="t-areas"]');
      const g = await abrirPainel(page, abrirArea(page, 'Estoque'), 'Estoque', `${w} px, a área sem resposta`, ['Não consegui ler esta área agora. Não quer dizer que está em dia.', 'Tentar de novo', 'Abrir a tela da área']);
      await tirar(page, w, 'area-sem-resposta');
      await esc(page, g, null, `${w} px, a área sem resposta`);
      await fim(t, `${w} px, uma área sem resposta`);
    });

    await parte(async () => {
      const t = await abrir(w, { S: doGerente() });
      const { page } = t;
      await quadroLido(page);
      await mostra(quadroEm(page), ['As 11 áreas da loja que são com você', DO_GERENTE.loja.nome, ...DO_GERENTE.areas.map((a) => a.area)], `${w} px, o gerente: as 11 áreas da loja dele`);
      await conferir(page, `${w} px, o quadro do gerente`, quadroEm(page), '[aria-labelledby="t-areas"]');
      await fim(t, `${w} px, o gerente`);
    });

    await parte(async () => {
      const t = await abrir(w, NO_JEITO);
      const { page } = t;
      await mostra(bloco(page, 't-perfil'), ['Só você vê esta parte', CHEIO.retrato.texto], `${w} px, o perfil em poucas palavras`);
      await mostra(bloco(page, 't-disse'), ['(4)', ...CHEIO.disse.flatMap((l) => [l.assunto, l.ordem]), 'Já faz seis meses. Continua assim?'], `${w} px, você me disse`);
      await mostra(bloco(page, 't-percebi'), ['(2)', ...CHEIO.percebi.flatMap((l) => [l.assunto, l.ordem]), '9 de 11', 'É isso', 'Não é'], `${w} px, eu percebi, com a prova de cada uma`);
      await mostra(bloco(page, 't-assuntos'), ['Compras', 'Melhor hora: 8h', '6 respostas', 'Ainda sem nenhuma resposta sua:'], `${w} px, assunto por assunto`);
      await mostra(bloco(page, 't-hora'), ['Das 22:00 às 08:00'], `${w} px, quando ele pode falar`);
      await mostra(bloco(page, 't-mudou'), CHEIO.mudou.map((m) => m.texto), `${w} px, o que mudou`);
      await conferir(page, `${w} px, o perfil`, bloco(page, 't-disse'), 'main');
      await tirar(page, w, 'perfil', 6000, [bloco(page, 't-perfil'), bloco(page, 't-mudou')]);

      const nova = await abrirPainel(page, botao(page, 'Dizer uma coisa'), 'Dizer uma coisa', `${w} px, dizer uma coisa`, ['Assunto', 'Sobre o quê', 'O que você quer', 'de 160 letras']);
      await tirar(page, w, 'dizer');
      await esc(page, nova, null, `${w} px, dizer uma coisa`);
      const dita = ditaSobre(CHEIO, 'Financeiro');
      const mudar = await abrirPainel(page, botao(page, `Mudar: ${dita.ordem}`), 'Mudar', `${w} px, mudar`, [dita.ordem]);
      await esc(page, mudar, null, `${w} px, mudar`);
      const apagar = await abrirPainel(page, botao(page, 'Apagar tudo o que ele aprendeu de mim'), 'Apagar tudo o que ele aprendeu?', `${w} px, apagar tudo`, ['Não mudam o horário de ficar quieto', 'Não dá para desfazer.'], alerta);
      await tirar(page, w, 'apagar-tudo');
      await esc(page, apagar, null, `${w} px, apagar tudo`);
      await fim(t, `${w} px, o perfil`);
    });

    await parte(async () => {
      const p = R['perfil · textos compridos'];
      const t = await abrir(w, { ...NO_JEITO, S: servidor({ perfil: p }) });
      const { page } = t;
      await mostra(page.locator('main'), [p.retrato.texto, ...p.disse.map((l) => l.ordem), p.percebi[0].ordem], `${w} px, os textos mais compridos: inteiros`);
      await conferir(page, `${w} px, os textos mais compridos`, bloco(page, 't-disse'), 'main');
      const g = await abrirPainel(page, botao(page, `Mudar: ${p.disse[0].ordem}`), 'Mudar', `${w} px, mudar a frase mais comprida`, [p.disse[0].ordem]);
      await esc(page, g, null, `${w} px, mudar a frase mais comprida`);
      await fim(t, `${w} px, os textos mais compridos`);
    });

    await parte(async () => {
      const S = servidor({
        perfil: R['perfil · primeiro dia'],
        quando: R['quando · qualquer hora'],
        proximas: { [COMECO]: [deu('perfil · começo · qualquer hora serve'), deu('perfil · começo · o que preocupa'), deu('perfil · começo · pulou a última')] },
      });
      const t = await abrir(w, { ...NO_JEITO, S });
      const { page } = t;
      const pergunta = bloco(page, 't-comeco');
      await mostra(bloco(page, 't-perfil'), ['Ainda é cedo para dizer.'], `${w} px, o primeiro dia`);
      await mostra(pergunta, ['pergunta 1 de 3', 'Tem alguma hora em que ele não deve mandar mensagem?', 'Pular'], `${w} px, a primeira pergunta`);
      await conferir(page, `${w} px, a primeira pergunta`, pergunta, 'main');
      await tirar(page, w, 'comeco', 6000, [bloco(page, 't-perfil'), pergunta]);
      await tocar(botao(pergunta, 'Qualquer hora serve'));
      await mostra(pergunta, ['pergunta 2 de 3', 'O que mais preocupa você na loja hoje?'], `${w} px, a segunda pergunta`);
      await conferir(page, `${w} px, a segunda pergunta`, pergunta, 'main');
      await pergunta.getByLabel('Área da loja', { exact: true }).selectOption('Estoque');
      await tocar(botao(pergunta, 'Responder'));
      await mostra(pergunta, ['pergunta 3 de 3', 'você quer ver um pouco de tudo, ou só o que pede a sua decisão?'], `${w} px, a terceira pergunta`);
      await conferir(page, `${w} px, a terceira pergunta`, pergunta, 'main');
      await tocar(botao(pergunta, 'Pular'));
      ok(await sumiu(pergunta), `${w} px: respondidas as três, a pergunta sai`);
      await foi(() => envios(S, COMECO), [{ pergunta: 'hora', resposta: 'respondi' }, { pergunta: 'preocupa', resposta: 'Estoque' }, { pergunta: 'mostra', resposta: 'pular' }], `${w} px: uma resposta por pergunta`);
      await fim(t, `${w} px, o primeiro dia`);
    });

    await parte(async () => {
      const t = await abrir(w, OS_AVISOS);
      const { page } = t;
      for (const titulo of ['Caso que pede a sua decisão', 'Caso que ninguém pegou']) {
        const g = await abrirPainel(page, botao(page, `Mudar para onde vai: ${titulo}`), `Para onde vai: ${titulo}`, `${w} px, o aviso "${titulo}"`, ['WhatsApp do presidente', 'WhatsApp do gerente da loja', 'Não tem "se ninguém resolver"']);
        ok(!(await g.getByText('Se ninguém resolver', { exact: true }).isVisible()), `${w} px, "${titulo}": sem a escada, que é da triagem`);
        ok((await g.getByRole('checkbox').count()) >= 2 && (await g.getByText('KDS da cozinha', { exact: true }).count()) === 0, `${w} px, "${titulo}": só vai ao WhatsApp de quem decide`);
        await esc(page, g, null, `${w} px, o aviso "${titulo}"`);
      }
      await fim(t, `${w} px, os dois avisos`);
    });

    await parte(async () => {
      const S = comOsCasos({ proximas: { [TOCAR]: [deu('casos · os motivos'), deu('casos · pede o PIN')] }, depois: { [TOCAR]: [{}, { lista: R['casos · com o pedido do PIN'] }] }, pin: R['pin · falta criar'] });
      const t = await abrir(w, { S });
      const { page } = t;
      await mostra(naLista(page, CASO.id), [CASO.titulo, CASO.semResposta, ...CASO.botoes.map((b) => `${b.titulo}${b.nivel === 'ao_pin' ? '🔒 pede o PIN' : 'um toque'}`)], `${w} px, o caso: a loja, o prazo, as respostas e o que cada uma pede`);
      await conferir(page, `${w} px, os casos na lista`, naLista(page, CASO.id), '[data-cartao]');
      await tirar(page, w, 'caso');
      const g = await abrirPainel(page, naLista(page, CASO.id).getByRole('button', { name: /^Recusar/ }), 'O Mister respondeu', `${w} px, os motivos`, MOTIVOS.map((m) => m.titulo));
      await tirar(page, w, 'motivos');
      await tocar(botao(g, 'Pedido incorreto'));
      await mostra(g, ['confirme no Regem com o seu PIN'], `${w} px, a escolha pede o PIN`);
      await conferir(page, `${w} px, a escolha pede o PIN`, g);
      await tocar(botao(g, 'Fechar').last());
      const conferirOPedido = naLista(page, PEDIDO.id).getByRole('button', { name: /^Conferir e autorizar/ });
      const semPin = await abrirPainel(page, conferirOPedido, 'Crie antes o seu PIN de aprovação', `${w} px, sem o PIN de aprovação`, [PEDIDO.titulo, 'só o PIN de aprovação autoriza', 'Criar o PIN de aprovação']);
      await esc(page, semPin, null, `${w} px, sem o PIN de aprovação`);
      S.pin = R['pin · a conferência'];
      const comPin = await abrirPainel(page, conferirOPedido, 'Confirme com o seu PIN', `${w} px, a conferência`, [PEDIDO.titulo, 'A resposta vai ao iFood, que aceita uma só.', 'Loja Centro', 'Vale até', R['pin · a conferência'].pin.frase]);
      ok(await page.locator('#pv-pin').isVisible(), `${w} px, a conferência: com a frase secreta à vista, o campo do PIN aparece`);
      await tirar(page, w, 'pin');
      await esc(page, comPin, null, `${w} px, a conferência`);
      await fim(t, `${w} px, o caso`);
    });
  }

  const w = larguras.includes(1280) ? 1280 : larguras.at(-1);

  // ── O quadro ────────────────────────────────────────────────────────────────────────────────
  await parte(async () => {
    const S = semOEstoque();
    const t = await abrir(w, { S });
    const { page } = t;
    await quadroLido(page);
    const filtros = page.getByRole('group', { name: 'Filtrar as áreas', exact: true });
    const naTela = () => page.locator('[data-area]').evaluateAll((l) => l.map((x) => x.dataset.situacao));
    await mostra(filtros, [`Todas ${S.quadro.areas.length}`, `Pede você ${quantas(S.quadro, 'pede')}`, `Em dia ${quantas(S.quadro, 'ok')}`, `Sem dado ${quantas(S.quadro, 'sem', 'nao_li')}`], 'cada filtro com a sua conta');
    await filtros.getByRole('button', { name: /^Sem dado/ }).click();
    ok(await ate(async () => (await naTela()).length === quantas(S.quadro, 'sem', 'nao_li')), 'a área que não respondeu fica com as que não têm dado');
    await filtros.getByRole('button', { name: /^Em dia/ }).click();
    ok(await ate(async () => (await naTela()).every((s) => s === 'ok')), '"Em dia" só tem o que está em dia');
    await filtros.getByRole('button', { name: /^Todas/ }).click();

    // A área tentada de novo: ainda sem resposta, e depois de volta. As outras não mudam.
    S.area = R['área · Estoque, ainda sem resposta'];
    const outras = async () => (await page.locator('[data-area]:not([data-area="Estoque"])').allInnerTexts()).join('|');
    const antes = await outras();
    await botao(page, 'Tentar de novo: Estoque').click();
    ok(await avisou(page, 'Estoque ainda não respondeu. Tente daqui a pouco.'), 'continua sem resposta: a tela diz');
    ok(S.pedidos.includes(`${AREAS}?area=Estoque`), 'pede só aquela área');
    S.area = R['área · Estoque, de volta'];
    await abrirArea(page, 'Estoque').click();
    const g = painel(page, 'Estoque');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, ['Pede você', ...S.area.areas[0].leu], 'pela gaveta, a área volta com o que foi lido');
    await page.keyboard.press('Escape');
    ok((await cartaoDa(page, 'Estoque').getAttribute('data-situacao')) === 'pede' && (await outras()) === antes, 'só a linha dela mudou');

    // A falha de passagem guarda o que estava na tela, e diz que é da última leitura.
    S.proximas[AREAS] = [FALHA];
    await botao(quadroEm(page), 'Ler de novo').click();
    await mostra(quadroEm(page), ['Não consegui atualizar as áreas agora. O que você vê é de'], 'a falha não apaga o quadro');
    ok((await page.locator('[data-area]').count()) === 17, 'as 17 continuam na tela');
    await semOTrecho(page.locator('main'), DE_DENTRO, 'a frase de dentro não aparece');
    await botao(quadroEm(page), 'Ler de novo').click();
    ok(await sumiu(quadroEm(page).getByText('Não consegui atualizar', { exact: false })), 'leu: o recado sai');
    await fim(t, 'o quadro');
  });

  await parte(async () => {
    const S = servidor();
    const t = await abrir(w, { S });
    const { page } = t;
    await quadroLido(page);
    // A loja escolhida manda no quadro também, e a resposta atrasada de outra não aparece sob o nome dela (V64).
    const loja = S.lista.lojas.find((l) => l.nome === 'Loja Vila Nova');
    const soltar = segurar(S, AREAS);
    await page.locator('#pv-loja').selectOption(loja.id);
    ok(await ate(() => vezes(S, `${AREAS}?loja=${loja.id}`) === 1), 'escolheu a loja: o quadro pede a dela');
    ok(await ate(async () => (await page.locator('[data-area]').count()) === 0), 'o quadro das outras sai na hora');
    await page.locator('#pv-loja').selectOption('');
    await mostra(quadroEm(page), ['As 17 áreas da loja', 'Todas as lojas juntas'], 'voltou a todas');
    soltar();
    // O nome da loja mora no alto do quadro; nas áreas, ele pode aparecer também com todas juntas.
    ok(!(await ate(async () => (await quadroEm(page).locator('p b').first().textContent()) !== 'Todas as lojas juntas', 900)), 'a resposta atrasada da outra loja não entra');
    await page.locator('#pv-loja').selectOption(loja.id);
    await mostra(quadroEm(page), ['As 17 áreas da loja', 'Loja Vila Nova'], 'o quadro diz de qual loja é');
    await page.locator('#pv-loja').selectOption('');
    await mostra(quadroEm(page), ['Todas as lojas juntas'], 'e volta a todas');

    // Do quadro para o cartão da lista.
    const [espera] = daArea(TODAS, 'Tecnologia e dados').esperando;
    await abrirArea(page, 'Tecnologia e dados').click();
    await painel(page, 'Tecnologia e dados').getByRole('button', { name: espera.titulo }).click();
    ok((await sumiu(page.locator('[role="dialog"]'))) && (await comOFoco(naLista(page, espera.id))), 'o cartão que espera: a gaveta fecha e o foco vai a ele');
    // Fechada, a gaveta devolve o foco ao cartão da área.
    await abrirArea(page, 'Estoque').click();
    await painel(page, 'Estoque').waitFor();
    await page.keyboard.press('Escape');
    ok(await comOFoco(abrirArea(page, 'Estoque')), 'a gaveta fechada devolve o foco');
    await fim(t, 'a loja escolhida');
  });

  await parte(async () => {
    const S = servidor({ proximas: { [AREAS]: [FALHA] } });
    const t = await abrir(w, { S });
    const { page } = t;
    await mostra(quadroEm(page), ['Não consegui ler as áreas agora.', 'Isso não quer dizer que está tudo em dia.'], 'o quadro que falha tem o erro dele');
    await mostra(naLista(page, S.lista.itens[0].id), [S.lista.itens[0].titulo], 'e a lista continua na tela');
    await semOTrecho(page.locator('main'), DE_DENTRO, 'o erro do quadro não mostra a frase de dentro');
    await botao(quadroEm(page), 'Tentar de novo').click();
    ok(await quadroLido(page), '"Tentar de novo" traz o quadro');
    await fim(t, 'o quadro que falhou');

    const s = await abrir(w, { S: servidor({ proximas: { [AREAS]: [RECUSA] } }), espera: '[data-cartao]' });
    ok(await sumiu(quadroEm(s.page)), 'sem acesso ao quadro: ele não aparece, e a lista fica');
    await fim(s, 'sem acesso ao quadro');

    const n = await abrir(w, { S: servidor({ lista: R['para você · empresa nova'], quadro: R['quadro · empresa nova'] }) });
    await quadroLido(n.page);
    await semOTrecho(quadroEm(n.page), 'Todas as lojas juntas', 'com uma loja só, não fala de todas');
    ok((await n.page.locator('[data-situacao="sem"]').count()) === quantas(R['quadro · empresa nova'], 'sem'), 'na empresa nova, o que não tem dado diz que não tem');
    await fim(n, 'a empresa nova');
  });

  // ── O que ele aprendeu de mim ───────────────────────────────────────────────────────────────
  await parte(async () => {
    const S = servidor();
    const t = await abrir(w, { ...NO_JEITO, S });
    const { page } = t;
    /** Um toque: a resposta gravada, o corpo inteiro, de quem é, o recado e o foco. */
    const agir = async (rota, nome, resposta, corpo, alvo, recado, foco) => {
      S.proximas[rota] = [deu(resposta)];
      const antes = envios(S, rota).length;
      await tocar(botao(page, nome));
      await foi(() => envios(S, rota).slice(antes), [corpo], `"${nome}": um envio, com este corpo`);
      ok(deQuem(S, rota) === alvo, `"${nome}": da linha certa`);
      ok(await avisou(page, recado), `"${nome}": ${recado}`);
      ok(await focoEm(page, foco), `"${nome}": o foco vai ao título do bloco`);
      await semAvisos(page);
    };
    const [compras, pessoas] = [percebidaSobre('Compras'), percebidaSobre('Pessoas')];
    await agir(RESPONDER, `É isso: ${compras.ordem}`, 'perfil · é isso', { sim: true }, compras.id, 'Combinado. Passou para "Você me disse".', 't-percebi');
    await mostra(bloco(page, 't-disse'), ['(5)', compras.ordem], 'a confirmada passa para "Você me disse"');
    await agir(RESPONDER, `Não é: ${pessoas.ordem}`, 'perfil · não é', { sim: false }, pessoas.id, 'Certo, não uso isso.', 't-percebi');
    await mostra(bloco(page, 't-percebi'), ['(0)', 'Ainda estou conhecendo você.'], 'sem nada percebido, a tela diz que ainda está conhecendo');
    const estoque = ditaSobre(CHEIO, 'Estoque');
    await agir(CONTINUA, `Continua assim: ${estoque.ordem}`, 'perfil · continua assim', {}, estoque.id, 'Combinado. Continua assim.', 't-disse');
    await semOTrecho(bloco(page, 't-disse'), 'Já faz seis meses', 'confirmada, a pergunta dos seis meses sai');

    // Dizer uma coisa: o que falta é dito no campo, sem ir à porta.
    await botao(page, 'Dizer uma coisa').click();
    const g = painel(page, 'Dizer uma coisa');
    const campo = (nome) => g.getByLabel(nome, { exact: true });
    await botao(g, 'Salvar').click();
    await mostra(erroDoCampo(g), ['Escolha um assunto da lista.'], 'sem o assunto');
    await campo('Assunto').selectOption('Vendas e cardápio');
    await botao(g, 'Salvar').click();
    await mostra(erroDoCampo(g), ['Escreva o que você quer.'], 'sem a frase');
    await foi(() => envios(S, DIZER), [], 'nada foi à porta');
    await campo('O que você quer').pressSequentially('Só quando cair mais de 20%.');
    await campo('Sobre o quê').selectOption('quantidade');
    S.proximas[DIZER] = [deu('perfil · disse')];
    await botao(g, 'Salvar').click();
    await foi(() => envios(S, DIZER), [{ assunto: 'Vendas e cardápio', sobre: 'quantidade', ordem: 'Só quando cair mais de 20%.' }], 'a frase dita, com o assunto e o tipo');
    ok((await avisou(page, 'Salvo. Vale agora na conversa com o Mister.')) && (await sumiu(g)), 'salvou: diz que vale agora, e a gaveta fecha');
    await semAvisos(page);

    // Mudar: a gaveta nasce com o que está gravado.
    const dita = ditaSobre(R['perfil · disse'], 'Vendas e cardápio');
    await tocar(botao(page, `Mudar: ${dita.ordem}`));
    const m = painel(page, 'Mudar');
    ok((await m.getByLabel('Assunto', { exact: true }).inputValue()) === dita.assunto && (await m.getByLabel('Sobre o quê', { exact: true }).inputValue()) === dita.sobre, 'mudar: a gaveta nasce com o que está gravado');
    await m.getByLabel('O que você quer', { exact: true }).fill('Só quando cair mais de 30%.');
    S.proximas[MUDAR] = [deu('perfil · mudou')];
    await botao(m, 'Salvar').click();
    await foi(() => envios(S, MUDAR), [{ assunto: 'Vendas e cardápio', sobre: 'quantidade', ordem: 'Só quando cair mais de 30%.' }], 'a mudança vai inteira');
    ok(deQuem(S, MUDAR) === dita.id && (await sumiu(m)), 'na linha certa');
    await semAvisos(page);

    const trocada = ditaSobre(R['perfil · mudou'], 'Vendas e cardápio');
    await agir(APAGAR, `Apagar: ${trocada.ordem}`, 'perfil · apagou', {}, trocada.id, 'Apagado. Vale agora.', 't-disse');
    const [apagada] = R['perfil · apagou'].mudou;
    await agir(DESFAZER, `Desfazer: ${apagada.texto}`, 'perfil · desfez', {}, apagada.id, 'Desfeito. Voltou a ser como antes.', 't-mudou');
    await mostra(bloco(page, 't-disse'), [trocada.ordem], 'desfeito: a linha volta');

    // Apagar tudo pede a confirmação, com o foco em "Voltar".
    S.proximas[APAGAR_TUDO] = [deu('perfil · apagou tudo')];
    await tocar(botao(page, 'Apagar tudo o que ele aprendeu de mim'));
    const d = alerta(page, 'Apagar tudo o que ele aprendeu?');
    ok(await comOFoco(botao(d, 'Voltar')), 'apagar tudo: o foco nasce em "Voltar"');
    await botao(d, 'Voltar').click();
    await foi(() => envios(S, APAGAR_TUDO), [], '"Voltar" não apaga nada');
    await tocar(botao(page, 'Apagar tudo o que ele aprendeu de mim'));
    await botao(d, 'Apagar tudo').click();
    ok((await avisou(page, 'Apagado.')) && (await sumiu(d)), 'apagado, com o recado');
    await mostra(bloco(page, 't-disse'), ['(0)', 'Você ainda não disse nada.'], 'a tela volta ao começo');
    await mostra(bloco(page, 't-mudou'), ['Nada mudou.'], 'a lista do que mudou também sai');
    await fim(t, 'as ações do perfil');
  });

  await parte(async () => {
    const S = servidor();
    const t = await abrir(w, { ...NO_JEITO, S });
    const { page } = t;
    await botao(page, 'Dizer uma coisa').click();
    const g = painel(page, 'Dizer uma coisa');
    const frase = g.getByLabel('O que você quer', { exact: true });
    await g.getByLabel('Assunto', { exact: true }).selectOption('Financeiro');
    /** A recusa aparece no campo, e o que foi escrito fica. */
    const recusada = async (texto, resposta, trechos, rotulo) => {
      await frase.fill(texto);
      ok(await sumiu(erroDoCampo(g)), `${rotulo}: mexeu na frase, a recusa de antes sai`);
      S.proximas[DIZER] = [resposta];
      await botao(g, 'Salvar').click();
      await mostra(erroDoCampo(g), trechos, `${rotulo}: a recusa no campo`);
      ok((await frase.inputValue()) === texto && (await botao(g, 'Salvar').isEnabled()), `${rotulo}: o que foi escrito fica, e dá para tentar de novo`);
    };
    const [permissao, repetida, horario] = [R['recusa · não é jeito, é permissão'], R['recusa · já está dito'], R['recusa · é o horário']];
    await recusada('Pode pagar os boletos sem me perguntar.', permissao, [permissao.corpo.message], 'pedir permissão');
    ok((await erroDoCampo(g).getByRole('button').count()) === 0, 'só a do horário aponta outro lugar');
    const antes = vezes(S, PERFIL);
    await recusada('Só no domingo à noite.', repetida, [repetida.corpo.message], 'o que já está dito');
    ok(await ate(() => vezes(S, PERFIL) > antes), 'a tela relê por baixo da gaveta');
    await recusada('Uma frase qualquer.', FALHA, ['Não consegui salvar agora. Tente de novo.'], 'a falha de dentro');
    await semOTrecho(g, DE_DENTRO, 'a falha de dentro: sem a frase dela');
    await recusada('Outra frase.', 'queda', [], 'a internet que caiu');
    ok((await erroDoCampo(g).innerText()).trim().length > 10, 'a internet que caiu: a tela diz algo');
    await recusada('Não me mande nada depois das 22h.', horario, [horario.corpo.message, 'Ir para "Quando ele pode falar"'], 'a hora de ficar quieto');
    await botao(g, 'Ir para "Quando ele pode falar"').click();
    ok((await sumiu(g)) && (await focoEm(page, 't-hora')), 'leva a pessoa ao horário');

    // Respondida de outro jeito na conversa: a tela diz e mostra como ficou.
    S.proximas[RESPONDER] = [R['recusa · já respondida']];
    S.perfil = R['perfil · é isso'];
    await tocar(botao(page, `É isso: ${percebidaSobre('Compras').ordem}`));
    ok(await avisou(page, R['recusa · já respondida'].corpo.message), 'mudou por outro caminho: a tela diz');
    await mostra(bloco(page, 't-disse'), ['(5)'], 'e relê sozinha');
    await fim(t, 'as recusas do perfil');
  });

  await parte(async () => {
    const S = servidor({ perfil: R['perfil · sem a conta das respostas'] });
    const t = await abrir(w, { ...NO_JEITO, S });
    const { page } = t;
    await mostra(bloco(page, 't-assuntos'), ['Não consegui contar as suas respostas agora.'], 'a conta que não veio diz que não veio');
    await mostra(bloco(page, 't-disse'), ['(4)'], 'e o resto do perfil continua');
    S.perfil = CHEIO;
    await botao(bloco(page, 't-assuntos'), 'Tentar de novo').click();
    await mostra(bloco(page, 't-assuntos'), ['Melhor hora: 8h'], '"Tentar de novo" traz a conta');
    await fim(t, 'sem a conta das respostas');

    const f = await abrir(w, { parte: 'jeito', espera: '#t-hora', S: servidor({ proximas: { [PERFIL]: [FALHA] } }) });
    await mostra(bloco(f.page, 't-perfil'), ['Não consegui ler o que o Mister aprendeu.', 'Nada foi apagado.'], 'o perfil que não veio');
    await mostra(bloco(f.page, 't-hora'), ['Das 22:00 às 08:00'], 'não esconde o horário');
    await semOTrecho(f.page.locator('main'), DE_DENTRO, 'o perfil que não veio: sem a frase de dentro');
    await botao(bloco(f.page, 't-perfil'), 'Tentar de novo').click();
    await mostra(bloco(f.page, 't-disse'), ['(4)'], 'tentou de novo: leu');
    await fim(f, 'o perfil que não veio');

    for (const [nome, trechos] of [
      ['perfil · a madrugada não terminou', ['não terminou', 'O que está aqui é da madrugada de']],
      ['perfil · desligado depois', ['Ele não muda mais: perceber o seu jeito está desligado nesta empresa.']],
      ['perfil · primeiro dia, desligado', ['O Mister segue só o que você disser.', 'Você liga em "Perceber o meu jeito"']],
    ]) {
      const s = await abrir(w, { ...NO_JEITO, S: servidor({ perfil: R[nome] }) });
      await mostra(bloco(s.page, 't-perfil'), trechos, `${nome.split(' · ')[1]}: a tela diz`);
      await fim(s, nome);
    }
  });

  await parte(async () => {
    // A primeira pergunta leva ao horário; quem escolhe o horário já respondeu a ela.
    const S = servidor({ perfil: R['perfil · primeiro dia'], quando: R['quando · qualquer hora'], conversa: R['conversa · perceber desligado'] });
    const t = await abrir(w, { ...NO_JEITO, S });
    const { page } = t;
    await botao(bloco(page, 't-comeco'), 'Escolher o horário').click();
    ok(await focoEm(page, 't-hora'), '"Escolher o horário" leva ao horário');
    const antes = vezes(S, PERFIL);
    S.proximas[QUIETO] = [deu('quando · ficou quieto')];
    S.depois[QUIETO] = [{ perfil: R['perfil · começo · qualquer hora serve'] }];
    await page.getByRole('switch', { name: /Ficar quieto/ }).click();
    await foi(() => envios(S, QUIETO), [{ ligado: true, ...R['quando · qualquer hora'].sugerido }], 'liga o horário sugerido');
    ok(await ate(() => vezes(S, PERFIL) > antes), 'o perfil relê');
    await mostra(bloco(page, 't-comeco'), ['pergunta 2 de 3'], 'e a pergunta seguinte aparece');

    // "Perceber o meu jeito" nasce desligado, diz o preço, e só ele vai à porta.
    const chave = page.getByRole('switch', { name: /Perceber o meu jeito/ });
    ok((await chave.getAttribute('aria-checked')) === 'false', '"Perceber o meu jeito" nasce desligado');
    ok((await chega(page.locator('main'), ['De madrugada, a IA olha o que cada pessoa respondeu ao Mister', 'US$'])).ok, 'com o preço ao lado');
    await tocar(chave);
    S.proximas[SALVAR_CONVERSA] = [deu('conversa · perceber ligado')];
    await botao(page, 'Salvar alterações').click();
    await foi(() => envios(S, SALVAR_CONVERSA), [{ perceberJeito: true }], 'só o ajuste que mudou vai à porta');
    ok(await ate(async () => (await chave.getAttribute('aria-checked')) === 'true'), 'ligado');
    await fim(t, 'o horário e o ajuste');

    // O gerente vê só o dele: a tela nem pede o jeito da empresa, a memória e os ajustes.
    const g = await abrir(w, { ...NO_JEITO, S: doGerente() });
    await mostra(g.page.locator('main'), ['O que ele aprendeu de mim', 'Você ainda não disse nada.'], 'gerente: o dele');
    await botao(g.page, 'Dizer uma coisa').click();
    const assuntos = await painel(g.page, 'Dizer uma coisa').getByLabel('Assunto', { exact: true }).locator('option').allTextContents();
    ok(assuntos.includes('Estoque') && !['Financeiro', 'Fiscal', 'Marketing'].some((a) => assuntos.includes(a)), 'gerente: só os assuntos da loja');
    await fim(g, 'o gerente em Jeito e memória');
  });

  // ── Uma voz só ──────────────────────────────────────────────────────────────────────────────
  await parte(async () => {
    const S = servidor({ proximas: { [SALVAR_AVISOS]: [deu('avisos · com os dois da Central')] } });
    const t = await abrir(w, { ...OS_AVISOS, S });
    const { page } = t;
    const chave = page.getByRole('switch', { name: /Caso que pede a sua decisão/ });
    ok((await chave.getAttribute('aria-checked')) === 'false', 'o aviso novo nasce desligado');
    await tocar(chave);
    await botao(page, 'Salvar alterações').click();
    const { regra } = R['avisos · de fábrica'].avisos.find((a) => a.tipo === 'caso_decisao');
    await foi(() => envios(S, SALVAR_AVISOS).map((c) => c.regras?.map(({ tipo, ligado, destinos }) => ({ tipo, ligado, destinos }))), [[{ tipo: 'caso_decisao', ligado: true, destinos: regra.destinos }]], 'só a regra que mudou vai à porta');
    ok(await avisou(page, 'Avisos do Mister salvos.'), 'salvo');
    await fim(t, 'ligar o aviso');
  });

  await parte(async () => {
    const S = comOsCasos({
      proximas: { [TOCAR]: [deu('casos · os motivos'), deu('casos · pede o PIN')], [COM_PIN]: [deu('pin · errado'), deu('pin · fazendo')] },
      depois: { [TOCAR]: [{}, { lista: R['casos · com o pedido do PIN'] }], [COM_PIN]: [{}, { pin: R['pin · feito'], lista: R['casos · depois de responder'] }] },
    });
    const t = await abrir(w, { S });
    const { page } = t;
    await quadroLido(page);
    const antes = vezes(S, AREAS);
    await naLista(page, CASO.id).getByRole('button', { name: /^Recusar/ }).click();
    const motivos = painel(page, 'O Mister respondeu');
    const motivo = MOTIVOS.find((m) => m.titulo === 'Pedido incorreto');
    await botao(motivos, motivo.titulo).click();
    await foi(() => envios(S, TOCAR), [{ botao: CASO.botoes.find((b) => b.titulo === 'Recusar').id }, { botao: motivo.id }], 'cada toque leva o botão que a pessoa viu');
    ok(await ate(() => vezes(S, AREAS) > antes), 'depois da resposta, o quadro relê');
    const aberto = motivos.getByRole('link', { name: 'Abrir no Regem', exact: true });
    ok((await ate(async () => (await aberto.count()) === 1)) && (await aberto.getAttribute('rel')) === 'noopener noreferrer', 'o link do PIN abre à parte');
    await botao(motivos, 'Fechar').last().click();

    const d = await abrirPainel(page, naLista(page, PEDIDO.id).getByRole('button', { name: /^Conferir e autorizar/ }), 'Confirme com o seu PIN', 'a conferência do PIN', [PEDIDO.titulo]);
    const pin = page.locator('#pv-pin');
    ok(await comOFoco(pin), 'o foco já está no PIN');
    await pin.pressSequentially(PIN_ERRADO);
    await botao(d, 'Autorizar').click();
    await mostra(d, [R['pin · errado'].erro], 'o PIN errado diz quantas tentativas faltam');
    ok((await pin.inputValue()) === '' && (await comOFoco(pin)), 'e o campo volta vazio, com o foco');
    await pin.pressSequentially(PIN_CERTO);
    await botao(d, 'Autorizar').click();
    const { versao } = R['pin · a conferência'];
    await foi(() => envios(S, COM_PIN), [{ versao, pin: PIN_ERRADO }, { versao: R['pin · errado'].versao, pin: PIN_CERTO }], 'o PIN vai com a versão que a pessoa leu');
    const autorizacao = painel(page, 'Autorização');
    await mostra(autorizacao, [`Feito às ${R['pin · feito'].concluidaHora}`, R['pin · feito'].resultado], 'a tela acompanha até o feito, com o resultado');
    await botao(autorizacao, 'Fechar').last().click();
    ok((await sumiu(naLista(page, PEDIDO.id))) && (await sumiu(naLista(page, CASO.id))), 'respondido, o caso sai da lista');
    await page.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: /^Feitas/ }).click();
    await mostra(naLista(page, PEDIDO.id), [PEDIDO.titulo], 'e fica em "Feitas"');
    ok(S.pedidos.some((p) => p.startsWith(`${LISTA}?`) && p.includes('situacao=feita')), '"Feitas" é lida do servidor');
    await fim(t, 'o caso respondido com o PIN');
  });
}
