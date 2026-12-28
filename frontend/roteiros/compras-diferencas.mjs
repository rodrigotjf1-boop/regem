// Roteiro de tela — O QUE CHEGOU DIFERENTE (mig 635 — `mockups/regem-compras-e-fornecedores.html`, "Chegou diferente"; CF-10 e CF-11): Estoque ›
// Recebimento › "Diferenças", com a gaveta de cada uma, o que só a pessoa sabe dizer, a prova, a cobrança com "enviar 9" e o PIN, o que o
// fornecedor respondeu e o crédito que sai da conta a pagar. As respostas são as gravadas pela `diferencas-pg.spec.ts` e pela
// `credito-na-conta-pg.spec.ts`; o servidor simulado e os passos comuns estão em `compras-simuladas.mjs`.
//
//  • Em cada largura, com CADA peça ABERTA: a lista, a gaveta das cinco situações e das que falta conferir, a cobrança, a resposta dele, o
//    acerto, o abatimento e o desfazer, com os erros; a lista vazia, a que não carregou e a gaveta que não abriu; e a tela do gerente, sem
//    nenhum valor.
//  • Numa largura: o corpo de cada envio, campo a campo, com a versão que a pessoa viu (V100, V158); a recusa traz como está agora (V141); a
//    resposta que se perdeu não se repete sozinha (V149); a foto que não sobe; o endereço que abre direto; e a chave desligada.
import { umaLinha } from './comum.mjs';
import { fotoDoVisor } from './cozinha.mjs';
import { ate, avisou, botao, painel, semAvisos, sumiu } from './medidas.mjs';
import {
  ABATER, ACERTAR, ARMAZEM, CONFERIR, D, DESFAZER_ABATE, DIFERENCA, DIFERENCAS, DIZ, ENVIAR, F, FALO, FOTO_DA_DIFERENCA, LER_PIN, P, PERM, PIN, PREVIA, REABRIR,
  SEM_VALORES, SUBIR_FOTO, E, campo, daLoja, dasCompras, envios, fraseDe, noPasso, oMandar, oPin, passosDasCompras, quantos, respostas, segurar, servidor, situacao, vezes,
} from './compras-simuladas.mjs';

const CR = respostas('credito');
const DIRETO = '/operacao?aba=recebimento&parte=diferencas';
const TITULO = '#diferencas-titulo';
const LOJA = D.lista.itens[0].loja;
const CINCO = ['refri', 'tomate', 'blend', 'cheddar', 'caixa'];
const POR_CONFERIR = ['Limão', 'Alface', 'Tomate', 'Muçarela', 'Cheddar'];
/** As gavetas de cada diferença, por id: as do presidente, ou as do gerente. */
const gavetas = (nomes, sufixo = '') => new Map(nomes.map((n) => [D[n].id, D[`${n}${sufixo}`] ?? D[n]]));
const DAS_CINCO = CINCO.map((n) => `diferença · ${n}`);
const TOMATE = D['diferença · tomate'];
const REFRI = D['diferença · refri'];
const BLEND = CR['diferença'];
const NOVA_FOTO = `${ARMAZEM}/midia/nova.jpg`;

const doRecebimento = (mudou = {}) =>
  servidor({
    loja: LOJA,
    diferencas: D.lista,
    umaDiferenca: gavetas(DAS_CINCO),
    pin: E.pin,
    previa: D['previa · cobrança'],
    respostas: {
      [LER_PIN]: ({ S }) => S.pin,
      [PREVIA]: ({ S }) => S.previa,
      [ENVIAR]: ({ S }) => {
        S.umaDiferenca.set(TOMATE.id, D['diferença · tomate · cobrada']);
        return D.mandado;
      },
      [SUBIR_FOTO]: { url: NOVA_FOTO, path: 'midia/nova.jpg', mime: 'image/jpeg', tamanho: 1 },
      ...mudou.respostas,
    },
    ...Object.fromEntries(Object.entries(mudou).filter(([k]) => k !== 'respostas')),
  });
const doCredito = (mudou = {}) => doRecebimento({ diferencas: CR.lista, umaDiferenca: new Map([[BLEND.id, BLEND]]), ...mudou });
const nomeDa = (d) => `${d.titulo}, ${d.produto}`;

export default async function roteiroComprasDiferencas({ nav, base, ok, foto, larguras }) {
  const { conferir, esc, mostra, foi, naoDiz, irA, abrir, fim, fotosDe } = passosDasCompras({ nav, base, ok, foto });

  /** A gaveta de uma diferença, já com o que o servidor devolveu. Duas entregas podem trazer a mesma: a que pede mais alguém vem antes. */
  async function abrirDiferenca(page, d) {
    await botao(page.locator('main'), `Abrir: ${nomeDa(d)}`).first().click();
    await painel(page, d.titulo).locator('[data-diferenca]').waitFor({ state: 'visible', timeout: 8000 });
    // O título muda com a conferência: a gaveta se acha pelo que ela é.
    return page.getByRole('dialog').filter({ has: page.locator('[data-diferenca]') });
  }
  const situacaoDe = (g) => g.locator('[data-diferenca]').getAttribute('data-diferenca');
  const naSituacao = (g, qual) => ate(async () => (await situacaoDe(g).catch(() => '')) === qual, 8000);
  /** Quem não vê valores não recebe número nenhum em reais. A frase que explica isso pode ter o cifrão. */
  const semReais = async (loc, rotulo) => {
    const achou = /R\$\s*\d[\d.,]*/.exec(await loc.textContent());
    ok(!achou, `${rotulo}${achou ? ` (apareceu: ${achou[0]})` : ''}`);
  };

  // ── em cada largura, cada peça aberta ──
  for (const w of larguras) {
    const S = doRecebimento();
    const t = await abrir(w, { S, caminho: DIRETO, espera: TITULO });
    const { page, main } = t;
    const tirar = fotosDe(w, page);
    const peca = async (loc, trechos, rotulo) => {
      await mostra(loc, trechos, `${w}: ${rotulo}`);
      await conferir(page, `${w}: ${rotulo}`, loc);
    };
    const naLista = async (trechos, frase, rotulo) => {
      await mostra(main, trechos, `${w}: ${rotulo}`);
      await conferir(page, `${w}: ${rotulo}`, main.getByText(frase, { exact: true }).first(), 'main');
    };
    /** Troca o que o servidor tem e volta à lista. */
    const comOutras = async (mudou, espera = TITULO) => {
      Object.assign(S, mudou);
      await irA(t, DIRETO, espera);
    };

    // a lista e a gaveta de cada situação
    await naLista(
      ['4 diferenças abertas · R$ 380,26', 'É dinheiro que já saiu, ou vai sair', '5 diferenças', '4 em aberto', 'Prometido e não veio', 'Rascunho 9 pronto', 'Confirmado em 11/01', 'Sem resposta há 4 dias', 'Trocaram em 05/01', 'R$ 96,00'],
      'Vieram 2 caixas a menos',
      'a lista das diferenças',
    );
    await tirar('lista', w < 700 ? 2200 : 1100);
    for (const [qual, trechos] of [
      ['refri', ['O crédito veio?', 'Prometido em 23/12. A entrega de 30/12 já chegou, e aqui ninguém anotou o desconto.', '20 fardos, e 2 fardos não servem', 'R$ 75,60', 'Trocar a foto', '"Pode deixar, abato na próxima."', 'Mandar a cobrança', 'Eu falo com ele']],
      ['blend', ['Falta abater na conta', 'Denise confirmou por escrito em 11/01.', '38,2 kg', '1,8 kg', 'Financeiro › Contas a pagar', 'Já acertei']],
      ['cheddar', ['Cobrada em 08/01', 'Sônia ainda não respondeu.', '5 caixas, com validade até 15/01', 'Sem resposta', 'Ligue para ele.', 'Ele respondeu']],
      ['caixa', ['Acertada', 'Trocaram em 05/01.', '1 pacote, de outro item', 'Abrir de novo']],
    ]) {
      const g = await abrirDiferenca(page, D[`diferença · ${qual}`]);
      await peca(g, trechos, `a gaveta: ${qual}`);
      await esc(page, g, null, `${w}: a gaveta: ${qual}`);
    }

    // a que está pronta para cobrar, e a cobrança
    let g = await abrirDiferenca(page, TOMATE);
    await peca(g, ['Crédito a pedir: R$ 96,00', 'A mensagem está no rascunho 9.', 'A nota cobrou 10 caixas', 'Pedido', 'Nota', 'Chegou', '8 caixas', 'Número 4.812', 'Ana, ontem, às 09:41', 'Já acertei'], 'a gaveta: tomate');
    await tirar('cobrar', w < 700 ? 1500 : 1100);
    await botao(g, 'Mudar: Quanto a nota cobrou?').click();
    await peca(g, ['Dito antes: A nota cobrou 10 caixas.', 'Tudo o que pedi: 10 caixas', 'Só o que chegou: 8 caixas', 'Ou escreva o que está na nota', 'Contando em'], 'mudar o que foi dito');
    await botao(g, 'Cancelar').click();
    await botao(g, 'Mandar a cobrança').click();
    await noPasso(page, 'conferir');
    let d = oMandar(page);
    await peca(
      d,
      ['Mandar a cobrança?', 'Marcos, por e-mail', 'R$ 96,00', 'A foto e o número da nota', 'Toda cobrança pede o seu PIN de aprovação.', 'Para mandar, digite enviar 9', 'Digite o seu PIN de aprovação'],
      'mandar a cobrança',
    );
    ok(!(await botao(d, 'Mandar').isEnabled()), `${w}: sem a frase e sem o PIN, a cobrança não sai`);
    await tirar('mandar', w < 700 ? 1300 : 1100);
    await esc(page, d, g, `${w}: mandar a cobrança`);
    await botao(g, 'Já acertei').click();
    d = painel(page, 'Já acertou com ele?');
    await peca(d, ['A diferença sai das abertas. Nada muda na conta a pagar.', 'Como ficou (opcional)'], 'contar que já acertou');
    await esc(page, d, g, `${w}: contar que já acertou`);
    await esc(page, g, null, `${w}: a gaveta do que falta cobrar`);

    // o que ele respondeu: a pessoa lê e diz o que vale
    await comOutras({ diferencas: D['lista · ele respondeu'], umaDiferenca: new Map([...gavetas(DAS_CINCO), [TOMATE.id, D['diferença · tomate · ele respondeu']]]) });
    g = await abrirDiferenca(page, TOMATE);
    await peca(g, ['Ele respondeu em 12/01', 'Leia o que ele escreveu', 'Ele fala de como pagar. Não vale por mensagem: o pagamento segue o cadastro do fornecedor.', 'Ler a resposta'], 'a gaveta com a resposta dele');
    await botao(g, 'Ler a resposta').click();
    d = painel(page, 'Ler a resposta');
    await botao(d, 'Guardar').click();
    await peca(d, ['Antes de acreditar', 'Desconto na conta a pagar', 'Acerto na próxima entrega', 'Diga o que ele combinou.', 'Preço, conta e chave Pix novos nunca valem por mensagem.'], 'dizer o que a resposta vale, com o que falta');
    await tirar('resposta', w < 700 ? 1500 : 1100);
    await d.getByLabel('Outra, que veio por fora do Regem').check();
    await botao(d, 'Guardar').click();
    await peca(d, ['Cole o que ele escreveu', 'Cole o que ele escreveu.', 'O dia em que ele escreveu'], 'a resposta que veio por fora, com o que falta');
    await esc(page, d, g, `${w}: dizer o que a resposta vale`);
    await esc(page, g, null, `${w}: a gaveta com a resposta dele`);

    // o que só a pessoa sabe dizer
    await comOutras({ diferencas: D['lista · por conferir'], umaDiferenca: gavetas(POR_CONFERIR.map((n) => `por conferir · ${n}`)) });
    await naLista(['Em 4, falta dizer o que a nota cobrou.', 'Falta dizer quanto a nota cobrou', 'Falta dizer de quem veio', 'Falta dizer quantas não servem', 'Sem fornecedor', 'Falta dizer'], 'Veio 1 saco a menos do que o pedido', 'a lista com o que falta conferir');
    for (const [qual, trechos, erro] of [
      ['Limão', ['Quanto a nota cobrou?', 'A mesma resposta vale para a outra desta entrega', 'Tudo o que pedi: 2 sacos', 'Só o que chegou: 1 saco', 'Falta dizer'], 'Escreva quantas a nota cobrou.'],
      ['Tomate', ['De quem veio?', 'Sem ele, não há a quem cobrar.', 'O fornecedor', 'Sem pedido', 'Sem número'], 'Escolha o fornecedor.'],
      ['Muçarela', ['Quantas não servem?', 'Sem o número, não há valor para cobrar.', '4 caixas, parte estragada ou amassada', 'Pôr a foto'], 'Escreva quantas não servem. Se todas servem, use 0.'],
      ['Cheddar', ['Quantas não servem?', 'A loja usa 12,6 dos 20 kg até 18/01. Sobram 2 caixas.'], null],
    ]) {
      g = await abrirDiferenca(page, D[`por conferir · ${qual}`]);
      if (erro) await botao(g, 'Guardar').click();
      await peca(g, [...trechos, ...(erro ? [erro] : [])], `falta conferir: ${qual}`);
      if (qual === 'Limão') await tirar('conferir', w < 700 ? 1500 : 1100);
      await esc(page, g, null, `${w}: falta conferir: ${qual}`);
    }

    // o crédito na conta a pagar
    await comOutras({ diferencas: CR.lista, umaDiferenca: new Map([[BLEND.id, BLEND]]) });
    g = await abrirDiferenca(page, BLEND);
    await peca(g, ['Na conta a pagar', 'Miúdos de dezembro', 'Falta pagar R$ 50,00 nesta conta, menos do que o crédito. Escolha outra.', 'Boleto da carne', 'Vence em 05/02', 'Com o crédito, R$ 1.944,34', 'Abater com o PIN'], 'a gaveta com a conta dele');
    await botao(g, 'Abater com o PIN').click();
    d = painel(page, 'Abater R$ 60,66 desta conta?');
    S.recusas[ABATER] = [CR['recusa · PIN errado']];
    await oPin(d).fill(PIN);
    await botao(d, 'Abater com o PIN').click();
    await peca(d, ['Boleto da carne', 'R$ 2.005,00', 'R$ 1.944,34', 'Pode descontar no boleto.', 'Muda só o valor a pagar aqui.', 'PIN incorreto. Restam 4 tentativas.'], 'abater na conta, com o PIN errado');
    await tirar('abater', w < 700 ? 1200 : 1000);
    await esc(page, d, g, `${w}: abater na conta`);
    await esc(page, g, null, `${w}: a gaveta com a conta dele`);
    await comOutras({ diferencas: CR['lista · abatida'], umaDiferenca: new Map([[BLEND.id, CR.abatida]]) });
    await naLista(['Nenhuma diferença aberta', 'O que veio diferente nas últimas entregas já foi acertado.', 'Abatida na conta em 12/01'], 'Nenhuma diferença aberta', 'tudo acertado');
    g = await abrirDiferenca(page, BLEND);
    await botao(g, 'Desfazer').click();
    d = painel(page, 'Desfazer o desconto na conta?');
    await peca(d, ['A conta volta ao valor de antes, com mais R$ 60,66', 'esperando o abatimento', 'Desfazer com o PIN'], 'desfazer o desconto');
    await esc(page, d, g, `${w}: desfazer o desconto`);
    await esc(page, g, null, `${w}: a gaveta da abatida`);

    // nenhuma, a que não carregou e a gaveta que não abriu
    await comOutras({ diferencas: D['lista · vazia'], umaDiferenca: new Map() });
    await naLista(['Nenhuma diferença aberta', 'Nenhuma entrega recebida nos últimos 45 dias.'], 'Nenhuma diferença aberta', 'nenhuma diferença');
    await comOutras({ falhas: { [DIFERENCAS]: 1 } }, 'main [role="alert"]');
    await naLista(['Não consegui carregar as diferenças agora.', 'O recebimento continua guardado.', 'Tentar de novo'], 'Não consegui carregar as diferenças agora.', 'a lista que não carregou');
    S.diferencas = D.lista;
    S.umaDiferenca = gavetas(DAS_CINCO);
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['5 diferenças'], `${w}: tentar de novo traz a lista`);
    S.falhas[DIFERENCA] = 1;
    await botao(main, `Abrir: ${nomeDa(TOMATE)}`).click();
    g = painel(page, 'Diferença');
    await peca(g, ['Não consegui abrir esta diferença agora.', 'Tentar de novo'], 'a gaveta que não abriu');
    await fim(t, `${w}`);

    // a gerente confere e junta a prova, sem ver nenhum valor
    const Sg = doRecebimento({ diferencas: D['lista · gerente'], umaDiferenca: gavetas(DAS_CINCO, ' · gerente') });
    const tg = await abrir(w, { S: Sg, token: daLoja('gerente', SEM_VALORES, LOJA), caminho: DIRETO, espera: TITULO });
    await mostra(tg.main, ['4 diferenças abertas', 'Confira a prova de cada uma: a foto e o número da nota.', 'Quem manda é o presidente: ela leva valor.'], `${w}: a lista da gerente`);
    await naoDiz(tg.main, ['R$', 'Valor'], `${w}: a lista da gerente não tem valor nenhum`);
    await conferir(tg.page, `${w}: a lista da gerente`, tg.main.getByText('Vieram 2 caixas a menos', { exact: true }).first(), 'main');
    for (const [qual, trechos] of [
      ['tomate', ['A cobrança está pronta', 'A nota cobrou 10 caixas', 'Você confere e junta a prova. Quem manda a cobrança e diz que acertou é o presidente.']],
      ['cheddar', ['Cobrada em 08/01', 'Sem resposta', 'Esta mensagem tem valores: quem vê os valores em R$ lê o texto aqui.']],
    ]) {
      g = await abrirDiferenca(tg.page, D[`diferença · ${qual} · gerente`]);
      await mostra(g, trechos, `${w}: a gaveta da gerente (${qual})`);
      await semReais(g, `${w}: a gaveta da gerente (${qual}) não tem valor nenhum`);
      await naoDiz(g, ['Mandar a cobrança', 'Já acertei', 'Eu falo com ele'], `${w}: nem o que é do presidente (${qual})`);
      await conferir(tg.page, `${w}: a gaveta da gerente (${qual})`, g);
      await esc(tg.page, g, null, `${w}: a gaveta da gerente (${qual})`);
    }
    await fim(tg, `${w}, gerente`);
  }

  // ── numa largura, o que cada toque manda ──
  const W = 1280;
  {
    // a lista: a busca, as situações, e o recebido que leva à diferença dele
    const S = doRecebimento({ listas: P.listas.map((l) => (l.nome === 'Verdura de segunda' ? { ...l, id: TOMATE.documento.id } : l)) });
    const t = await abrir(W, { S, caminho: '/operacao?aba=recebimento', espera: '#recebimento-titulo' });
    const { page, main } = t;
    ok(await ate(async () => (await quantos(page.getByRole('group', { name: 'Partes do Recebimento' }).getByRole('button', { name: /^Diferenças/ }))) === 4), 'a parte "Diferenças" diz quantas estão em aberto');
    ok((await main.getByRole('button', { name: /^Ver a diferença/ }).count()) === 1, 'só o recebido com diferença tem o botão');
    await botao(main, 'Ver a diferença: o pedido Verdura de segunda').click();
    let g = painel(page, TOMATE.titulo);
    await mostra(g, ['Crédito a pedir: R$ 96,00'], 'o recebido abre a diferença dele, ali mesmo');
    await esc(page, g, null, 'a diferença aberta pelo recebimento');
    await page.getByRole('group', { name: 'Partes do Recebimento' }).getByRole('button', { name: /^Diferenças/ }).click();
    await mostra(main, ['5 diferenças'], 'a parte abre a lista');
    foi(
      await Promise.all(['Todas', 'A cobrar', 'Prometido e não veio', 'Abater na conta', 'Cobradas', 'Acertadas'].map((s) => quantos(situacao(page, s)))),
      [5, 1, 1, 1, 1, 1],
      'cada situação com a contagem dela',
    );
    await campo(main, 'Buscar').fill('tomate');
    await mostra(main, ['1 de 5 diferenças'], 'a busca acha pelo produto');
    await campo(main, 'Buscar').fill('serra azul');
    ok((await main.getByRole('button', { name: /^Abrir:/ }).count()) === 1 && (await botao(main, `Abrir: ${nomeDa(D['diferença · blend'])}`).count()) === 1, 'e pelo fornecedor');
    await situacao(page, 'A cobrar').click();
    ok(await ate(async () => !(await main.getByRole('button', { name: /^Abrir:/ }).count())), 'a busca e a situação valem juntas');
    await botao(main, 'Limpar filtros').click();
    ok(await ate(async () => (await main.getByRole('button', { name: /^Abrir:/ }).count()) === 5), 'limpar traz todas de volta');
    await fim(t, 'a lista das diferenças');
  }
  {
    // o que só a pessoa sabe dizer: cada resposta, com a versão da tela
    const porConferir = (n) => D[`por conferir · ${n}`];
    const S = doRecebimento({
      diferencas: D['lista · por conferir'],
      umaDiferenca: gavetas(POR_CONFERIR.map((n) => `por conferir · ${n}`)),
      respostas: { [CONFERIR]: ({ id }) => (id === porConferir('Cheddar').id ? D['conferida · Cheddar'] : D['conferida · Alface']) },
    });
    const t = await abrir(W, { S, caminho: DIRETO, espera: TITULO });
    const { page } = t;
    let g = await abrirDiferenca(page, porConferir('Alface'));
    await g.getByLabel('A mesma resposta vale para a outra desta entrega').check();
    const soltar = segurar(S, CONFERIR);
    await botao(g, 'Tudo o que pedi: 3 caixas').click();
    ok(!(await botao(g, 'Só o que chegou: 1 caixa').isEnabled()), 'enquanto guarda, não há segundo toque');
    soltar();
    ok(await avisou(page, 'Anotado.'), 'responder avisa');
    await mostra(g, ['Crédito a pedir: R$ 60,00', 'A nota cobrou 3 caixas', 'Mandar a cobrança'], 'e a cobrança aparece pronta');
    ok(await ate(() => vezes(S, DIFERENCAS) === 2), 'a lista relê');
    await semAvisos(page);
    await botao(g, 'Mudar: Quanto a nota cobrou?').click();
    await campo(g, 'Ou escreva o que está na nota').fill('30');
    await campo(g, 'Contando em').selectOption('unidade');
    await botao(g, 'Guardar').click();
    ok(await ate(() => envios(S, CONFERIR).length === 2), 'mudar o que foi dito manda de novo');
    foi(envios(S, CONFERIR), [{ versao: 1, notaIgual: 'pedido', paraTodas: true }, { versao: 2, nota: { n: 30, em: 'unidade' } }], 'cada resposta vai com a versão da tela, a medida e só o que a pessoa disse');
    await esc(page, g, null, 'a que foi conferida');

    g = await abrirDiferenca(page, porConferir('Cheddar'));
    ok((await campo(g, 'Quantas não servem').inputValue()) === '2', 'a conta da loja já vem escrita');
    await campo(g, 'Quantas não servem').fill('1,5');
    await campo(g, 'Quantas não servem').press('Enter');
    await mostra(g, ['Crédito a pedir: R$ 296,00'], 'o Enter guarda');
    foi(envios(S, CONFERIR).at(-1), { versao: 1, naoServe: { n: 1.5, em: 'embalagem' } }, 'quantas não servem vão com a medida');
    await esc(page, g, null, 'quantas não servem');
    g = await abrirDiferenca(page, porConferir('Tomate'));
    const [primeiro] = P.fornecedores;
    await campo(g, 'O fornecedor').selectOption(primeiro.id);
    S.recusas[CONFERIR] = [{ status: 400, code: 'FORNECEDOR_FORA', message: 'Este fornecedor saiu do cadastro. Escolha outro.' }];
    await botao(g, 'Guardar').click();
    await mostra(g, ['Este fornecedor saiu do cadastro. Escolha outro.'], 'a recusa aparece na gaveta');
    foi(envios(S, CONFERIR).at(-1), { versao: 1, fornecedorId: primeiro.id }, 'de quem veio vai pelo id');
    await fim(t, 'o que só a pessoa sabe');
  }
  {
    // a prova: a foto que não sobe, a que sobe, e a que muda no meio
    const comFoto = { ...TOMATE, versao: 3, foto: NOVA_FOTO };
    const S = doRecebimento({ respostas: { [FOTO_DA_DIFERENCA]: comFoto, [FALO]: D['conversada · Alface'] } });
    const t = await abrir(W, { S, caminho: DIRETO, espera: TITULO });
    const { page } = t;
    const g = await abrirDiferenca(page, TOMATE);
    S.perdidas[SUBIR_FOTO] = 1;
    const escolher = async () => {
      const [fc] = await Promise.all([page.waitForEvent('filechooser'), g.getByText('Trocar a foto', { exact: true }).click()]);
      await fc.setFiles([fotoDoVisor('entrega.png')]);
    };
    await escolher();
    await mostra(g, ['Sem conexão: a foto não foi enviada. A cobrança pode ir sem ela.', 'Trocar a foto'], 'a foto que não subiu é dita, e a de antes continua');
    ok(!envios(S, FOTO_DA_DIFERENCA).length, 'sem a foto no armazém, nada se guarda');
    await escolher();
    ok(await avisou(page, 'Foto guardada.'), 'a foto que subiu se guarda');
    foi(envios(S, FOTO_DA_DIFERENCA), [{ versao: 2, foto: NOVA_FOTO }], 'vai o endereço dela, com a versão da tela');
    await botao(g, 'Ver a foto').click();
    ok(await painel(page, 'Foto').isVisible(), 'a miniatura abre a foto inteira');
    await esc(page, painel(page, 'Foto'), g, 'a foto inteira');
    await semAvisos(page);

    // "Eu falo com ele", com a resposta que se perdeu: não se repete sozinha
    S.perdidas[FALO] = 1;
    await botao(g, 'Eu falo com ele').click();
    await mostra(g, ['A resposta não chegou.', 'Confira como ficou antes de tentar de novo.'], 'a resposta que se perdeu é dita');
    ok(await ate(() => vezes(S, DIFERENCA) === 2), 'e a gaveta lê como está agora');
    foi(envios(S, FALO), [{ versao: 3 }], 'o pedido não sai de novo sozinho');
    await botao(g, 'Eu falo com ele').click();
    ok(await avisou(page, 'Combinado. Pergunto na próxima entrega se o crédito veio.'), 'tocar de novo combina');
    await mostra(g, ['Você ficou de falar com ele', 'Na próxima entrega dele, pergunto se o crédito veio.'], 'e a gaveta diz o que ficou');
    await fim(t, 'a prova e a conversa');
  }
  {
    // a cobrança: a frase, o PIN, e a situação depois
    const S = doRecebimento();
    const t = await abrir(W, { S, caminho: DIRETO, espera: TITULO });
    const { page } = t;
    const g = await abrirDiferenca(page, TOMATE);
    await botao(g, 'Mandar a cobrança').click();
    await noPasso(page, 'conferir');
    const d = oMandar(page);
    foi(envios(S, PREVIA), [{ itens: [{ id: TOMATE.rascunho.id }] }], 'a prévia leva só o rascunho');
    await fraseDe(d, 9).fill('enviar 9');
    ok(!(await botao(d, 'Mandar').isEnabled()), 'a frase sozinha não manda a cobrança');
    await oPin(d).fill(PIN);
    S.recusas[ENVIAR] = [E['recusa · PIN errado']];
    await botao(d, 'Mandar').click();
    await mostra(d, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado é dito no campo');
    await oPin(d).fill(PIN);
    S.recusas[ENVIAR] = [D['recusa · valor mudou']];
    await campo(d, 'A mensagem').fill('Pode dar o crédito de R$ 960,00?');
    await botao(d, 'Mandar').click();
    await mostra(d, ['Deixe R$ 96,00 no texto: o valor sai da conferência, e muda na diferença, não aqui.'], 'o valor não se muda na mensagem');
    ok((await campo(d, 'A mensagem').inputValue()) === 'Pode dar o crédito de R$ 960,00?', 'o que a pessoa escreveu continua lá');
    const texto = `${S.previa.mensagens[0].texto}\nObrigada.`;
    await campo(d, 'A mensagem').fill(texto);
    await oPin(d).fill(PIN);
    await botao(d, 'Mandar').click();
    ok(await avisou(page, 'Mandado: Marcos, por e-mail.'), 'com a frase e o PIN, sai, e o aviso diz para quem');
    const { tentativa, ...corpo } = envios(S, ENVIAR).at(-1);
    foi(corpo, { enviar: 'enviar 9', pin: PIN, itens: [{ id: TOMATE.rascunho.id, versao: 1, canal: 'email', para: 'horti@exemplo.test', texto }] }, 'vão a frase, o PIN, o contato que a pessoa viu e o texto dela');
    ok(!!tentativa, 'com a chave da tentativa');
    ok(await naSituacao(g, 'cobrada'), 'a gaveta passa a "Cobrada"');
    await mostra(g, ['Cobrada em 12/01', 'Esperando a resposta', 'A última mensagem'], 'com a mensagem que saiu');
    await fim(t, 'a cobrança');
  }
  {
    // a resposta dele: a que chegou, a que veio por fora, e o que mudou no meio
    const S = doRecebimento({
      umaDiferenca: new Map([...gavetas(DAS_CINCO), [TOMATE.id, { ...D['diferença · tomate · ele respondeu'], outrasDaResposta: 2 }]]),
      respostas: { [DIZ]: D['diferença · tomate · lida'], [ACERTAR]: D['diferença · tomate · acertada'], [REABRIR]: D['diferença · tomate · aberta de novo'] },
    });
    const t = await abrir(W, { S, caminho: DIRETO, espera: TITULO });
    const { page } = t;
    const g = await abrirDiferenca(page, TOMATE);
    await botao(g, 'Ler a resposta').click();
    let d = painel(page, 'Ler a resposta');
    await d.getByLabel('Vale também para as outras 2 diferenças da mesma cobrança').check();
    await d.getByLabel('Desconto na conta a pagar').check();
    await botao(d, 'Guardar').click();
    ok((await avisou(page, 'Anotado. Falta abater na conta.')) && (await sumiu(d)), 'dizer o que vale avisa e fecha');
    const [chegou] = D['diferença · tomate · ele respondeu'].respostas;
    foi(envios(S, DIZ), [{ versao: 3, diz: 'desconto', em: chegou.em, paraTodas: true }], 'vai qual resposta a pessoa leu, sem o texto de novo');
    await mostra(g, ['Falta abater na conta', 'Lido como desconto na conta a pagar.'], 'e a gaveta diz como foi lida');
    await semAvisos(page);

    await botao(g, 'Ele respondeu de novo').click();
    d = painel(page, 'Ele respondeu de novo');
    // A que já foi lida não volta como nova: o que se conta agora veio por fora.
    await campo(d, 'Cole o que ele escreveu').fill('  Acerto na sexta, sem falta.  ');
    await campo(d, 'O dia em que ele escreveu').fill('2027-01-13');
    await d.getByLabel('Acerto na próxima entrega').check();
    await botao(d, 'Guardar').click();
    ok(!(await campo(d, 'O dia em que ele escreveu').evaluate((el) => el.checkValidity())) && envios(S, DIZ).length === 1, 'um dia que ainda não chegou não vai à porta');
    await campo(d, 'O dia em que ele escreveu').fill('2027-01-12');
    S.recusas[DIZ] = [{ status: 400, code: 'DIA_DA_RESPOSTA', message: 'O dia fica entre o da entrega e hoje.' }, D['recusa · mudou']];
    await botao(d, 'Guardar').click();
    await mostra(d, ['O dia fica entre o da entrega e hoje.'], 'a recusa de um campo aparece no diálogo');
    ok((await campo(d, 'Cole o que ele escreveu').inputValue()).includes('Acerto na sexta'), 'e o que a pessoa escreveu continua lá');
    await botao(d, 'Guardar').click();
    ok(await sumiu(d), 'a diferença que mudou no meio fecha o diálogo');
    await mostra(g, ['Esta diferença mudou enquanto você olhava. Confira de novo.'], 'e diz o porquê');
    foi(envios(S, DIZ).at(-1), { versao: 4, diz: 'proxima', texto: 'Acerto na sexta, sem falta.', dia: '2027-01-12' }, 'a que veio por fora vai com o texto e o dia');

    await botao(g, 'Já acertei').click();
    d = painel(page, 'Já acertou com ele?');
    await botao(d, 'Voltar').click();
    ok((await sumiu(d)) && !envios(S, ACERTAR).length, 'voltar não acerta nada');
    await botao(g, 'Já acertei').click();
    await campo(d, 'Como ficou (opcional)').fill('  Descontou no boleto novo ');
    await botao(d, 'Já acertei').click();
    ok(await avisou(page, 'Anotado como acertada.'), 'acertar avisa');
    foi(envios(S, ACERTAR), [{ versao: D['recusa · mudou'].details.diferenca.versao, texto: 'Descontou no boleto novo' }], 'vai como ficou, com a versão de agora');
    await mostra(g, ['Descontou no boleto novo.'], 'e a gaveta conta como ficou');
    await semAvisos(page);
    await botao(g, 'Abrir de novo').click();
    ok(await avisou(page, 'Aberta de novo.'), 'dá para abrir de novo');
    foi(envios(S, REABRIR), [{ versao: D['diferença · tomate · acertada'].versao }], 'reabrir leva só a versão');
    await fim(t, 'a resposta dele');
  }
  {
    // o crédito: o PIN, a conta que mudou, e desfazer
    const S = doCredito({ respostas: { [ABATER]: CR.abatida, [DESFAZER_ABATE]: CR.desfeita } });
    const t = await abrir(W, { S, caminho: DIRETO, espera: TITULO });
    const { page } = t;
    const g = await abrirDiferenca(page, BLEND);
    const conta = BLEND.contas.itens.find((c) => c.porQueNao === null);
    const abater = async () => {
      await botao(g, 'Abater com o PIN').click();
      const d = painel(page, 'Abater R$ 60,66 desta conta?');
      await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
      return d;
    };
    let d = await abater();
    ok(!(await botao(d, 'Abater com o PIN').isEnabled()), 'sem o PIN, não abate');
    S.recusas[ABATER] = [CR['recusa · a conta mudou']];
    await oPin(d).fill(PIN);
    await botao(d, 'Abater com o PIN').click();
    ok(await sumiu(d), 'a conta que mudou fecha o diálogo');
    await mostra(g, ['Esta conta mudou enquanto você olhava. Veja como ela está agora e tente de novo.'], 'e diz o porquê');
    ok(await ate(() => vezes(S, DIFERENCA) === 2), 'a gaveta lê como está agora');
    d = await abater();
    ok((await oPin(d).inputValue()) === '', 'o PIN nunca volta escrito');
    await oPin(d).fill(PIN);
    await oPin(d).press('Enter');
    ok(await avisou(page, 'Abatido. A conta ficou em R$ 1.944,34.'), 'com o PIN certo, abate e diz quanto ficou');
    foi(envios(S, ABATER), Array(2).fill({ versao: BLEND.versao, contaId: conta.id, contaVersao: conta.versao, pin: PIN }), 'vai a conta que a pessoa viu, com a versão dela');
    await semAvisos(page);
    await botao(g, 'Desfazer').click();
    d = painel(page, 'Desfazer o desconto na conta?');
    await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
    await oPin(d).fill(PIN);
    await botao(d, 'Desfazer com o PIN').click();
    ok(await avisou(page, 'Desfeito. A conta voltou ao valor de antes.'), 'desfazer avisa');
    foi(envios(S, DESFAZER_ABATE), [{ versao: CR.abatida.versao, pin: PIN }], 'desfazer leva a versão e o PIN');
    await fim(t, 'o crédito na conta');

    // sem a conferência das contas: o valor e o caminho, sem o botão
    const semContas = CR['diferença · sem a conferência das contas'];
    const ts = await abrir(W, { S: doCredito({ umaDiferenca: new Map([[BLEND.id, semContas]]) }), caminho: DIRETO, espera: TITULO });
    const gs = await abrirDiferenca(ts.page, BLEND);
    await mostra(gs, ['O desconto é de R$ 60,66. Confira a conta dele em Financeiro › Contas a pagar'], 'sem a conferência das contas, diz o valor e o caminho');
    ok(!(await botao(gs, 'Abater com o PIN').count()) && (await botao(gs, 'Já acertei').count()) === 1, 'sem o botão de abater, e com o de contar que acertou');
    await fim(ts, 'sem a conferência das contas');
  }
  {
    // o endereço de um aviso abre a diferença, e sai da barra
    const t = await abrir(W, { S: doRecebimento(), caminho: `/operacao?aba=recebimento&diferenca=${REFRI.id}`, espera: '[role="dialog"] [data-diferenca]' });
    await mostra(painel(t.page, REFRI.titulo), ['O crédito veio?'], 'o endereço abre a diferença certa');
    ok(await ate(() => t.page.url().endsWith('/operacao?aba=recebimento')), 'e recarregar não abre de novo');
    await fim(t, 'o endereço da diferença');

    // a diferença que já saiu
    const tn = await abrir(W, { S: doRecebimento(), caminho: `/operacao?aba=recebimento&diferenca=${REFRI.id.replace(/.{4}$/, 'ffff')}`, espera: '[role="dialog"] [role="alert"]' });
    await mostra(painel(tn.page, 'Diferença'), ['Diferença não encontrada.'], 'a diferença que não existe mais é dita');
    ok(!(await botao(painel(tn.page, 'Diferença'), 'Tentar de novo').count()), 'e não há o que tentar de novo');
    await fim(tn, 'a diferença que não existe');
  }

  // ── quem vê o quê, e a chave desligada ──
  {
    // o gerente que vê valores lê a mensagem, e quem manda é o presidente
    const Sg = doRecebimento({ umaDiferenca: new Map([[TOMATE.id, D['diferença · tomate · gerente que vê valores']]]), previa: D['previa · cobrança · gerente que vê valores'] });
    const t = await abrir(W, { S: Sg, token: daLoja('gerente', PERM, LOJA), caminho: DIRETO, espera: TITULO });
    const g = await abrirDiferenca(t.page, TOMATE);
    await botao(g, 'Ver a mensagem').click();
    await noPasso(t.page, 'conferir');
    const d = oMandar(t.page);
    await mostra(d, ['A mensagem da cobrança', 'Quem manda a cobrança é o presidente.', 'Pode dar o crédito de R$ 96,00?'], 'o gerente que vê valores lê a mensagem');
    ok(!(await botao(d, 'Mandar').count()) && !(await oPin(d).count()), 'e não tem como mandar');
    await fim(t, 'o gerente que vê valores');
  }
  for (const [rotulo, S] of [
    ['a chave desligada', doRecebimento({ ligado: false })],
    ['a pergunta que falhou', doRecebimento({ falhas: { 'GET /compras-prontas/disponivel': 9 } })],
  ]) {
    const t = await abrir(W, { S, caminho: DIRETO, espera: '#recebimento-titulo' });
    ok(!(await t.page.getByRole('group', { name: 'Partes do Recebimento' }).count()), `${rotulo}: o Recebimento é a lista de sempre`);
    ok(!(await t.main.getByRole('button', { name: /^Ver a diferença/ }).count()), `${rotulo}: sem diferença nenhuma`);
    ok(dasCompras(S).every((x) => x === 'GET /compras-prontas/disponivel'), `${rotulo}: só a pergunta sai (${umaLinha([...new Set(dasCompras(S))].join(', '))})`);
    await fim(t, rotulo);
  }
}
