// Roteiro de tela — o LUCRO DE CADA PRATO (mig 645 — `mockups/regem-lucro-do-prato-e-taxas.html`, LP-1 a LP-8 e LP-14): Delivery › Gestão do
// catálogo › "Lucro de cada prato", e os ajustes dele em Mister › Avisos e relatórios. As respostas são as do servidor
// (`lucro-do-prato-simulada.mjs`). O dia do desenho é 05/01/2027; quando um preço mudou, e até quando volta, saem das respostas.
//
//  • Em cada largura, com CADA peça ABERTA: a aba do desenho, a gaveta do prato, o preço novo com a prévia, como foi nos aplicativos, a volta, o
//    reajuste do ano, os preços mudados, os ajustes com a barra e o "Sair sem salvar?", a loja com nomes compridos e milhões, a que não tem
//    produto, a que não tem custo e a do gerente — sem barra para o lado, nada fora da janela, nenhum texto vazando, esmagado nem valor partido.
//  • Numa largura: com o recurso desligado, sem resposta ou para quem não vê, a Gestão do catálogo é a de sempre; o corpo de cada envio, campo a
//    campo (V100, V158); só a última conta vale (V64); o preço que mudou no meio, com o de agora; o PIN errado, bloqueado e por criar; a resposta
//    que se perdeu, repetida com a mesma chave (V149); a falha de dentro sem a frase dela (V37); "mudar 3" e "voltar 3"; o que não volta, com o
//    motivo; a lista em duas partes; o totem que segue o balcão; o gerente sem custo, sobra nem taxa; e só o ajuste que mudou indo à porta (V16).
import { PAINEIS, ate, alerta, avisou, botao, chaves, dormir, focoEm, igual, painel, semAvisos, sumiu } from './medidas.mjs';
import { umaLinha } from './comum.mjs';
import {
  AJUSTES, comOsAjustes, CONFERIR, CRIAR_O_PIN, DEIXAR, DO_ESCONDIDINHO, DO_REAJUSTE, DOS_CINCO, envios, LIGADO, LISTA, MUDAR, NO_TOTEM, O_PIN, palco, PREVIA, PREVIA_DA_VOLTA, PRODUTO, R, REAJUSTE, SALVAR,
  segurar, servidor, TAXAS, TELA, tocar, UMA, vezes, VOLTAR,
} from './lucro-do-prato-simulada.mjs';

const PIN = '730951';
const EH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DESENHO = R['tela · presidente'];
const GRANDE = R['tela · milhões, todas as lojas'];
const HOJE = DESENHO.hoje;
const [ESCOND, EXEC, CALDO, PARADO] = ['Escondidinho', 'Executivo de carne', 'Caldo do dia', DESENHO.pratos.find((p) => p.id === DESENHO.pedem.find((x) => x.como === 'parado').prato).nome].map((nome) => DESENHO.pratos.find((p) => p.nome === nome));
const daGrande = (comeco) => GRANDE.pratos.find((p) => p.nome.startsWith(comeco));
const [BANQUETE, COQUETEL, COSTELA, MOQUECA, ACAI] = ['Banquete', 'Coquetel', 'Costela', 'Moqueca', 'Açaí'].map(daGrande);
const FALHA = R['falha · de dentro'];
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;

const reais = (c) => `R$ ${(c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "22/12", com o ano quando não é o de hoje. */
const dia = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7) + (iso.slice(0, 4) === HOJE.slice(0, 4) ? '' : `/${iso.slice(0, 4)}`);
const hora = (em) => new Date(em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const soOsPrecos = (gravar) => gravar.map(({ prato, lugar, de, para }) => ({ prato, lugar, de, para }));
/** Os números que não são da vista do gerente. */
const DINHEIRO = /R\$|\d,\d\d/;

export default async function roteiroDoLucro({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });
  const texto = async (loc) => ((await loc.textContent()) ?? '').replace(/\s+/g, ' ');
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const abrirPrato = (main, p) => botao(main, `Abrir: ${p.nome}`);
  const campoDoPreco = (d) => d.locator('#lucro-preco');
  const campoDoPin = (d) => d.locator('#lucro-pin');
  /** O "Fechar" do rodapé: o outro é o X do alto. */
  const fecharOResultado = (d) => botao(d, 'Fechar').last().click();
  const desligado = (b) => ate(() => b.isDisabled());
  const vazio = (campo) => ate(async () => (await campo.inputValue()) === '');
  /** O envio de número `n` nesta rota: a chave nasce na tela, e o resto do corpo é exatamente este. Devolve a chave. */
  async function mandou(S, rota, esperado, rotulo, n = 1) {
    await ate(() => envios(S, rota).length >= n, 4000);
    const corpos = envios(S, rota);
    const { chave, ...corpo } = corpos.at(-1) ?? {};
    const certo = corpos.length === n && EH_UUID.test(chave ?? '') && igual(corpo, esperado);
    ok(certo, `${rotulo}${certo ? '' : ` (${corpos.length} de ${n}; foi: ${umaLinha(JSON.stringify(corpos.at(-1)), 420)})`}`);
    return chave;
  }
  async function digitarOPin(d) {
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    await campoDoPin(d).fill(PIN);
  }
  /** Da aba até o diálogo do preço, com a conta do preço sugerido na tela. */
  async function ateOPreco({ page, main }, p = ESCOND) {
    await tocar(abrirPrato(main, p));
    await botao(painel(page, p.nome), 'Mudar o preço').click();
    const d = painel(page, 'Mudar o preço');
    await d.waitFor({ timeout: 8000 });
    return d;
  }

  // ───────────────────────────────────────────── o servidor simulado é fiel ao gravado ─────────────
  await foi(comOsAjustes(R.ajustes, { limiteCusto: 5, gerenteVe: true }), R['ajustes · salvos'], 'gravar os ajustes aqui dá o mesmo que o servidor gravou');
  ok(chaves(R['tela · gerente que vê o lucro']) === chaves(DESENHO) && !DINHEIRO.test(JSON.stringify(R['tela · gerente'])), 'o gerente só recebe a conta com o ajuste ligado');

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t, page, main, S, g, d;
    const abrirEm = async (opcoes) => {
      t = await abrir(w, opcoes);
      ({ page, main, S } = t);
    };
    await parte(async () => {
      // a loja do desenho
      await abrirEm();
      await mostra(
        main,
        [
          'Últimos 30 dias, de 07/12/2026 a 05/01 · Loja Centro', 'Escondidinho dá prejuízo no iFood', 'A loja perde R$ 0,62 em cada um. Foram 64 em 30 dias.', 'O que pede você',
          'De R$ 28,90 para R$ 35,90: volta R$ 352,64 por mês, se vender igual.', 'Carne subiu na nota de 29/12/2026. De R$ 36,90 para R$ 40,90: volta R$ 466,20 por mês, se vender igual.', '3 produtos não sobem há um ano',
          'Batata frita grande, Refrigerante lata e Suco de laranja.', 'Quanto sobrou em 30 dias', 'De cada R$ 100,00 vendidos, sobram R$ 31,19', 'R$ 31.888,42', '1 prato ficou fora desta conta: falta o custo.', 'Os pratos',
          'R$ 13,90', 'Menos no iFood', 'Falta o custo de Músculo', 'Vende e sobra bem',
        ],
        `${w}: a aba com quem perde, o que pede você, quanto sobrou e os pratos`,
      );
      let [cartoes, tabela] = [0, 0];
      const umaForma = await ate(async () => {
        cartoes = await main.locator('ul[aria-label^="Os pratos, com o que vendeu"]').count();
        tabela = await main.locator('table caption', { hasText: 'Os pratos, com o que vendeu' }).count();
        return cartoes + tabela === 1;
      }, 3000);
      ok(umaForma && (w >= 640 || cartoes === 1), `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
      await conferir(page, `${w}: a aba`, page.locator('#lucro-titulo'), 'main');
      await tirar(page, w, 'aba', w < 700 ? 5200 : 2400);

      // a gaveta do prato, o preço novo e o que o iFood fez com ele
      g = await abrirPainel(page, botao(main, 'Ver: Escondidinho no iFood'), 'Escondidinho', `${w}: a gaveta do prato`, [
        'Dá prejuízo no iFood', 'Quanto sobra em cada lugar', 'Salão e balcão', 'Sobra', 'R$ 4,83', 'Perde', 'R$ 0,62', 'Embalagem e entrega', 'Custo da ficha hoje: R$ 21,50.', 'O que mudou', 'sexta, 18/12/2026',
        'Carne-seca subiu 11% na nota de 18/12/2026', 'De R$ 20,40 para R$ 21,50', 'O que eu faria', 'Só no iFood, de R$ 28,90 para R$ 35,90', 'R$ 4,89 em cada um', 'Volta R$ 352,64 por mês', 'Não muda', 'Subiu pela última vez em', '06/04/2026',
        '8 meses',
      ]);
      await tirar(page, w, 'gaveta', w < 700 ? 1700 : 1300);
      d = await abrirPainel(page, botao(g, 'Mudar o preço'), 'Mudar o preço', `${w}: o preço novo com a prévia`, [
        'Escondidinho, só no iFood.', 'R$ 28,90, e perde R$ 0,62', 'Passa a deixar', 'R$ 4,89 em cada um', 'Volta R$ 352,64 por mês', 'Nos outros lugares', 'Não muda', 'Dá para voltar ao de antes até 04/02.', R['pin · com o PIN'].frase,
      ]);
      ok((await campoDoPreco(d).inputValue()) === '35,90' && (await focoEm(page, 'lucro-preco')), `${w}: o cursor começa no preço, já com o sugerido`);
      await tirar(page, w, 'preco');
      S.depois[MUDAR] = [{ tela: R['tela · o escondidinho a 35,90'] }];
      await digitarOPin(d);
      await botao(d, 'Mudar').click();
      await mostra(d, ['Mudado.', 'No Regem, já está guardado.', 'No iFood: de R$ 28,90 para R$ 35,90', `Dá para voltar ao preço de antes até ${dia(R['mudança · o escondidinho, indo'].voltaAte)}.`], `${w}: como foi`);
      ok(await focoEm(page, 'lucro-como-foi'), `${w}: o cursor vai para o resultado`);
      await conferir(page, `${w}: como foi`, d.locator('#lucro-como-foi'));
      await fecharOResultado(d);
      await mostra(g, [`O preço mudou por aqui. Dá para voltar até ${dia(R['mudança · o escondidinho, indo'].voltaAte)}.`], `${w}: a gaveta relê e oferece a volta`);
      d = await abrirPainel(page, botao(g, 'Voltar ao preço de antes'), 'Voltar ao preço de antes', `${w}: a volta de um prato`, [
        `O preço mudou em ${hora(R['volta · prévia do escondidinho'].em)}, por Helena Prado.`, 'No iFood: de R$ 35,90 para R$ 28,90', 'Perde R$ 352,64 por mês, se vender igual.',
      ]);
      await esc(page, d, g, `${w}: a volta`);
      await esc(page, g, null, `${w}: a gaveta do prato`);

      // o reajuste do ano
      d = await abrirPainel(page, botao(main, 'Ver: 3 produtos não sobem há um ano'), 'Reajustar os que não sobem há um ano', `${w}: o reajuste do ano`, [
        'Comer fora subiu 6,79% em São Paulo em 12 meses, até novembro de 2026.', 'Batata frita grande', 'No salão, no iFood e na 99: de R$ 22,00 para R$ 23,50', 'Volta R$ 519,50 por mês', '3 produtos marcados. Volta R$ 1.185,95 por mês, se vender igual.',
        'Suco de laranja: o preço no iFood fica só no Regem', 'Para mudar, escreva: mudar 3',
      ]);
      await tirar(page, w, 'reajuste', w < 700 ? 1500 : 1100);
      await esc(page, d, null, `${w}: o reajuste`);

      // os preços mudados por aqui, com o reajuste dentro
      S.lista = R['mudanças · com o reajuste'];
      g = await abrirPainel(page, botao(main, 'Preços mudados por aqui'), 'Preços mudados por aqui', `${w}: os preços mudados`, [
        '3 produtos', `${hora(R['mudança · o reajuste'].em)}, por Helena Prado`, 'Voltar os 3', 'O que não volta: O preço mudou de novo depois.', 'Voltou ao preço de antes', 'Já voltou ao preço de antes.',
      ]);
      await tirar(page, w, 'mudados', w < 700 ? 1500 : 1100);
      d = await abrirPainel(page, botao(g, `Como foi nos aplicativos: 3 produtos, ${hora(R['mudança · o reajuste'].em)}`), 'Como foi nos aplicativos', `${w}: como foi nos aplicativos`, [
        '1 preço novo já está lá.', 'Refrigerante lata. O item está em revisão no iFood.', 'Suco de laranja. O produto está sem o código PDV: o preço fica só no Regem.', 'A 99 não está ligada a nenhuma loja daqui',
      ]);
      await tirar(page, w, 'nos-aplicativos');
      await esc(page, d, g, `${w}: como foi nos aplicativos`);
      d = await abrirPainel(page, botao(g, `Voltar ao preço de antes: 3 produtos, ${hora(R['mudança · o reajuste'].em)}`), 'Voltar ao preço de antes', `${w}: a volta de vários`, [
        'No salão, no iFood e na 99: de R$ 23,50 para R$ 22,00', '1 produto fica como está:', 'Refrigerante lata. O preço mudou de novo depois.', 'Para voltar, escreva: voltar 3',
      ]);
      await tirar(page, w, 'volta', w < 700 ? 1300 : 1100);
      await esc(page, d, g, `${w}: a volta de vários`);
      await esc(page, g, null, `${w}: os preços mudados`);

      // os ajustes, com a barra e a pergunta antes de sair
      g = await abrirPainel(page, botao(main, 'Ajustes'), 'Ajustes', `${w}: os ajustes`, ['Lucro e taxas', 'Avisar quando um prato der prejuízo', 'Inflação de comer fora', 'Só com o seu PIN', 'Por 30 dias', 'Vale e maquininha', 'Só reclamar a partir de', 'Sempre: a DMS lê no dia', 'Luz, água, gás e internet', 'Avisar quando o consumo por dia subir', 'Somar as quedas da internet', 'Só o presidente']);
      await g.locator('#lucro-ajustes-limiteCusto').selectOption('5');
      await mostra(g, ['1 alteração ainda não salva', 'Salvar alterações'], `${w}: a barra dos ajustes`);
      await conferir(page, `${w}: os ajustes com a barra`, botao(g, 'Salvar alterações'));
      await tirar(page, w, 'ajustes', w < 700 ? 1500 : 1100);
      await page.keyboard.press('Escape');
      d = alerta(page, 'Sair sem salvar?');
      await conferir(page, `${w}: a pergunta antes de sair`, d);
      await esc(page, d, g, `${w}: a pergunta antes de sair`);
      await fim(t, `${w}: a loja do desenho`);
    });

    await parte(async () => {
      // nomes compridos, milhões e duas lojas
      await abrirEm({ S: servidor({ tela: GRANDE, lista: R['mudanças · a primeira parte'], comTotem: true, comTv: true }) });
      await mostra(
        main,
        [
          'todas as lojas', `${BANQUETE.nome} dá prejuízo no salão`, 'Mais 5 pratos dão prejuízo: a lista mostra todos.', reais(GRANDE.totais.sobrou), 'prato também pede você: a conta de cada um está na lista abaixo.', 'Confira as taxas desta conta',
          'Loja da Avenida das Palmeiras, esquina com a praça da estação: ninguém salvou as taxas ainda, e a conta usa as de referência.', 'e mais 2: sem a taxa combinada, a conta usa a da maquininha.', 'O que não entrou na conta',
          'Sem preço no Regem: Torta só do iFood.', 'Não estão à venda em nenhum lugar: Caldo verde de inverno.', 'unidades vendidas num aplicativo de que o Regem não tem o preço.', 'É a promoção que tira a sobra', 'O preço teria de subir demais de uma vez',
        ],
        `${w}: a loja grande, com tudo o que fica de fora`,
      );
      await conferir(page, `${w}: a loja grande`, page.locator('#lucro-titulo'), 'main');
      await tirar(page, w, 'grande', w < 700 ? 7200 : 2800);
      g = await abrirPainel(page, abrirPrato(main, BANQUETE), BANQUETE.nome, `${w}: a gaveta do prato de milhões`, [
        'R$ 748.900,00', 'R$ 690.000,00', 'Carnes, peixes e frutos do mar para o serviço de quinhentas pessoas subiu 1.234,5% na nota de 30/12/2026', 'O custo de Bebidas no estoque subiu 7% com a nota de 28/12/2026', 'Sobremesas subiu 3% na nota de 22/12/2026 (já conferida)',
        'No cardápio digital muda junto', 'pelo menos 11/11/2026', '1 mês ou mais',
      ]);
      d = await abrirPainel(page, botao(g, 'Mudar o preço'), 'Mudar o preço', `${w}: o preço de milhões`, [
        'só no salão.', 'R$ 748.900,00, e perde R$ 7.752,10', 'No cardápio digital, de R$ 748.900,00 para R$ 764.518,90', 'O totem e a TV mostram o preço do balcão, e mudam junto.',
      ]);
      await tirar(page, w, 'preco-de-milhoes');
      await esc(page, d, g, `${w}: o preço de milhões`);
      await esc(page, g, null, `${w}: a gaveta do prato de milhões`);
      g = await abrirPainel(page, botao(main, 'Preços mudados por aqui'), 'Preços mudados por aqui', `${w}: os mudados da loja grande`, ['5 produtos', 'Ver os 5 preços', 'Ver mais']);
      await g.locator('summary', { hasText: 'Ver os 5 preços' }).click();
      await mostra(g, ['No cardápio digital: de igual ao balcão para R$ 810.000,00', 'de R$ 949.999,90 para R$ 999.999,90'], `${w}: os cinco preços abertos`);
      await conferir(page, `${w}: os cinco preços abertos`, g.getByText('No cardápio digital: de igual ao balcão'));
      d = await abrirPainel(page, botao(g, `Como foi nos aplicativos: 5 produtos, ${hora(R['mudança · os cinco'].em)}`), 'Como foi nos aplicativos', `${w}: o iFood de duas lojas`, [
        'Loja da Avenida das Palmeiras, esquina com a praça da estação: O item está em revisão no iFood.',
      ]);
      await esc(page, d, g, `${w}: o iFood de duas lojas`);
      d = await abrirPainel(page, botao(g, `Voltar ao preço de antes: 5 produtos, ${hora(R['mudança · os cinco'].em)}`), 'Voltar ao preço de antes', `${w}: a volta de milhões`, [
        'No cardápio digital: de R$ 810.000,00 para igual ao balcão', 'Perde R$ 9.766.', 'Picanha na tábua. O preço mudou de novo depois.', 'Para voltar, escreva: voltar 4',
      ]);
      await tirar(page, w, 'volta-de-milhoes', w < 700 ? 1500 : 1100);
      await esc(page, d, g, `${w}: a volta de milhões`);
      await fim(t, `${w}: a loja grande`);
    });

    await parte(async () => {
      // sem produto, sem custo e o gerente
      t = await abrir(w, { S: servidor({ tela: R['tela · nenhum produto'] }), espera: 'text="Nenhum produto à venda com preço ainda."' });
      await conferir(t.page, `${w}: a loja sem produto`, t.main.getByRole('link', { name: 'Abrir o cardápio', exact: true }), 'main');
      ok(!(await t.main.locator('#lucro-titulo').count()), `${w}: sem produto, sem lista`);
      await fim(t, `${w}: a loja sem produto`);
      t = await abrir(w, { S: servidor({ tela: R['tela · nenhum custo'] }) });
      await mostra(t.main, ['Falta o custo dos pratos', 'Comece pelos 10 que mais vendem.', 'Vendeu 123 unidades em 30 dias.', 'Falta a ficha técnica', 'A ficha técnica está vazia', 'Falta o custo de Carne de sol desfiada'], `${w}: a loja sem custo começa pelos que mais vendem`);
      await semOTrecho(t.main, 'Quanto sobrou em 30 dias', `${w}: sem custo, nenhuma soma`);
      await conferir(t.page, `${w}: a loja sem custo`, t.page.locator('#lucro-titulo'), 'main');
      await fim(t, `${w}: a loja sem custo`);
      t = await abrir(w, { S: servidor({ quem: 'gerente', tela: R['tela · gerente'] }), espera: 'text="O lucro fica com o presidente"' });
      await mostra(t.main, ['Loja Centro', 'Completar a ficha: Caldo do dia', 'Falta o custo de Músculo. Em Estoque › Fichas técnicas.', 'Conferir Carne na nota de 29/12/2026', 'O preço subiu 14% de uma nota para a outra.', 'A nota entrou errada? Corrija em Estoque › Recebimento'], `${w}: a vista do gerente`);
      await conferir(t.page, `${w}: a vista do gerente`, t.main.getByRole('heading', { name: 'O que pede você', exact: true }), 'main');
      await tirar(t.page, w, 'gerente');
      await fim(t, `${w}: a vista do gerente`);
    });
  }

  // ───────────────────────────────────────────── desligado, a tela é a de sempre ─────────────
  for (const [rotulo, mudou, pergunta] of [
    ['com o recurso desligado', { ligado: { ligado: false } }, true],
    ['com a resposta fora do formato', { ligado: [] }, true],
    ['sem resposta', { proximas: { [LIGADO]: [FALHA] } }, true],
    ['para a supervisão', { quem: 'supervisao' }, false],
  ])
    await parte(async () => {
      const t = await abrir(1280, { S: servidor(mudou), espera: 'main >> text=Escondidinho' });
      await dormir(400);
      ok(!(await t.main.getByRole('tab').count()), `${rotulo}: a Gestão do catálogo não ganha abas`);
      ok(!vezes(t.S, TELA) && vezes(t.S, LIGADO) === (pergunta ? 1 : 0), `${rotulo}: nada do lucro é pedido ao servidor`);
      await semOTrecho(t.page.locator('body'), DE_DENTRO, `${rotulo}: nenhuma falha aparece`);
      await fim(t, rotulo);
    });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ comConferencia: true }), caminho: '/catalogo', espera: 'main >> text=Escondidinho' });
    ok(await ate(async () => (await t.main.getByRole('tab').allTextContents()).join('|') === 'Produtos e preços|Conferir com os apps|Lucro de cada prato'), 'ligado, a aba entra depois das que já existem');
    ok(!vezes(t.S, TELA), 'e só pede a conta quando é aberta');
    await t.main.getByRole('tab', { name: 'Lucro de cada prato', exact: true }).click();
    await mostra(t.main, ['Escondidinho dá prejuízo no iFood'], 'a aba aberta pelo toque');
    await fim(t, 'a aba ao lado das outras');
  });

  // ───────────────────────────────────────────── o endereço, a falha e os filtros ─────────────
  await parte(async () => {
    // o aviso do Mister abre a gaveta uma vez só
    let t = await abrir(1280, { caminho: `/catalogo?aba=lucro&prato=${EXEC.id}` });
    await mostra(painel(t.page, EXEC.nome), ['Carne subiu 14% na nota de 29/12/2026', 'Só no iFood, de R$ 36,90 para R$ 40,90'], 'o endereço com o prato abre a gaveta dele');
    ok(new URL(t.page.url()).search === '?aba=lucro', 'e o prato sai do endereço');
    await t.page.reload();
    await mostra(t.main, ['Os pratos'], 'a página recarregada abre a mesma aba');
    ok(!(await t.page.locator(PAINEIS).count()), 'sem a gaveta de volta');
    await fim(t, 'o endereço com o prato');
    t = await abrir(1280, { caminho: `/catalogo?aba=lucro&prato=${DO_ESCONDIDINHO}` });
    ok(await avisou(t.page, 'Esse prato não está mais à venda, e saiu desta conta.'), 'o prato que saiu do cardápio é dito');
    ok(!(await t.page.locator(PAINEIS).count()), 'e nenhuma gaveta abre');
    await fim(t, 'o endereço de um prato que saiu');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [TELA]: [FALHA] } }), espera: 'text="Não consegui fazer a conta agora. Os preços não mudaram."' });
    const { page, main, S } = t;
    await semOTrecho(page.locator('body'), DE_DENTRO, 'a falha de dentro não mostra a frase dela');
    ok(!(await main.locator('#lucro-titulo').count()), 'a conta que não veio não aparece vazia');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['Escondidinho dá prejuízo no iFood'], 'tentar de novo traz a conta');

    // os filtros
    await situacao(main, /^Dá prejuízo/).click();
    ok(await ate(async () => (await main.getByRole('button', { name: /^Abrir: / }).count()) === 1), 'a situação "Dá prejuízo" deixa um prato');
    await situacao(main, /^Todos/).click();
    await main.locator('#lucro-busca').fill('refrigerante');
    ok(await ate(async () => (await main.getByRole('button', { name: /^Abrir: / }).count()) === 1 && (await abrirPrato(main, { nome: 'Refrigerante lata' }).count()) === 1), 'a busca acha o prato pelo nome');
    await main.locator('#lucro-busca').fill('nada disso');
    await mostra(main, ['Nenhum prato com esse filtro'], 'a busca que não acha nada diz');
    await botao(main, 'Limpar filtros').click();
    await main.locator('#lucro-grupo').selectOption({ label: ESCOND.grupo });
    ok(await ate(async () => (await main.getByRole('button', { name: /^Abrir: / }).count()) === DESENHO.pratos.filter((p) => p.grupo === ESCOND.grupo).length), 'o grupo filtra');
    await botao(main, 'Ver quais').click();
    ok((await focoEm(page, 'lucro-titulo')) && (await ate(async () => (await main.getByRole('button', { name: /^Abrir: / }).count()) === 1 && (await abrirPrato(main, CALDO).count()) === 1)), '"Ver quais" leva à lista, só com os que estão sem o custo');

    // sem o custo, a gaveta leva a quem preenche
    await tocar(abrirPrato(main, CALDO));
    const g = painel(page, CALDO.nome);
    await mostra(g, ['Falta o custo de Músculo. Sem o custo, não dá para dizer quanto sobra.', 'Em Estoque › Fichas técnicas.'], 'o prato sem custo diz o que falta');
    ok((await g.getByRole('link', { name: 'Abrir a ficha', exact: true }).getAttribute('href')) === `/fichas?busca=${encodeURIComponent('Caldo do dia')}`, 'com o caminho para a ficha dele');
    ok(!(await botao(g, 'Mudar o preço').count()) && !(await botao(g, 'Deixar assim').count()), 'e sem preço a mudar');
    await fim(t, 'a falha, os filtros e o prato sem custo');
  });

  // ───────────────────────────────────────────── a conta do preço novo ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, S } = t;
    const soltar = segurar(S, PREVIA);
    const d = await ateOPreco(t);
    const mudar = botao(d, 'Mudar');
    await mostra(d, ['Fazendo a conta…'], 'enquanto a conta não volta, a tela diz');
    await campoDoPreco(d).fill('4000');
    await mostra(d, ['R$ 8,12 em cada um', 'Volta R$ 559,36 por mês'], 'a conta acompanha o preço digitado');
    soltar();
    await dormir(400);
    await mostra(d, ['R$ 8,12 em cada um'], 'a conta do preço de antes, que chegou depois, não vale');
    await semOTrecho(d, 'R$ 4,89', 'nem aparece');
    await foi(() => envios(S, PREVIA), [3590, 4000].map((para) => ({ mudancas: [{ prato: ESCOND.id, lugar: 'ifood', para }] })), 'a prévia pede só o prato, o lugar e o preço');
    await digitarOPin(d);
    await campoDoPreco(d).fill('2900');
    ok(await mudar.isDisabled(), 'mudou o preço, o botão espera a conta nova');
    await mostra(d, ['Continua perdendo', 'R$ 0,55 em cada um'], 'o preço que ainda perde é dito');
    await campoDoPreco(d).fill('');
    await mostra(d, ['Escreva o preço, com os centavos.'], 'sem o preço, a tela pede');
    ok(await mudar.isDisabled(), 'e não deixa mudar');
    S.proximas[PREVIA] = [FALHA];
    await campoDoPreco(d).fill('3590');
    await mostra(d, ['Não consegui fazer a conta agora. Mude o preço ou tente de novo.'], 'a conta que falhou é dita');
    await semOTrecho(d, DE_DENTRO, 'sem a frase da falha de dentro');
    ok(await mudar.isDisabled(), 'sem a conta, não muda');
    ok(!envios(S, MUDAR).length, 'e nada foi gravado até aqui');
    S.proximas[PREVIA] = [R['recusa · o prato saiu']];
    const leituras = vezes(S, TELA);
    await campoDoPreco(d).fill('4000');
    await mostra(d, [R['recusa · o prato saiu'].corpo.message], 'o prato que saiu no meio é dito');
    ok(await ate(() => vezes(S, TELA) > leituras), 'e a tela de trás relê');
    await botao(d, 'Voltar').click();
    ok((await sumiu(d)) && (await painel(page, ESCOND.nome).isVisible()), '"Voltar" deixa a gaveta do prato aberta');
    await fim(t, 'a conta do preço novo');
  });

  // ───────────────────────────────────────────── mudar o preço ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, main, S } = t;
    const d = await ateOPreco(t);
    const mudar = botao(d, 'Mudar');
    await mostra(d, ['R$ 4,89 em cada um'], 'a conta do preço sugerido');
    ok(await mudar.isDisabled(), 'sem o PIN, o botão fica desligado');
    const gravar = soOsPrecos(R['prévia · o escondidinho a 35,90'].pratos[0].gravar);

    S.proximas[MUDAR] = [R['recusa · o PIN errado']];
    await digitarOPin(d);
    await campoDoPin(d).press('Enter');
    await mostra(d, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado é dito');
    ok((await vazio(campoDoPin(d))) && (await campoDoPreco(d).inputValue()) === '35,90', 'o PIN se apaga e o preço fica');
    const primeira = await mandou(S, MUDAR, { mudancas: gravar, pin: PIN }, 'o envio leva o preço que a pessoa viu, o novo e o PIN, sem a frase');

    S.proximas[MUDAR] = ['queda'];
    await campoDoPin(d).fill(PIN);
    await mudar.click();
    await mostra(d, ['Não consegui falar com o Regem.', 'Digite o PIN e toque de novo: se o preço já mudou, não muda duas vezes.'], 'a resposta que se perdeu é dita');
    ok(await vazio(campoDoPin(d)), 'e o PIN se apaga');
    S.proximas[MUDAR] = [FALHA];
    await campoDoPin(d).fill(PIN);
    await mudar.click();
    ok(await ate(() => envios(S, MUDAR).length === 3), 'a pessoa toca de novo');
    await mostra(d, ['Não consegui falar com o Regem.'], 'a falha de dentro também não diz se gravou');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'e a frase dela não aparece');

    S.vistas[DO_ESCONDIDINHO] = R['mudança · o escondidinho, indo'];
    S.depois[MUDAR] = [{ tela: R['tela · o escondidinho a 35,90'] }];
    ok(await vazio(campoDoPin(d)), 'o PIN se apaga de novo');
    await campoDoPin(d).fill(PIN);
    await mudar.dblclick();
    await mostra(d, ['Mudado.', 'O preço novo está indo ao iFood.'], 'o preço mudou, e está a caminho do iFood');
    const quarta = await mandou(S, MUDAR, { mudancas: gravar, pin: PIN }, 'dois toques seguidos mandam uma vez só', 4);
    ok(primeira === quarta && new Set(envios(S, MUDAR).map((c) => c.chave)).size === 1, 'a mesma lista repete a mesma chave: o preço nunca muda duas vezes');
    delete S.vistas[DO_ESCONDIDINHO];
    await mostra(d, ['O iFood já tem o preço novo.'], 'a tela acompanha até o iFood confirmar', 12_000);
    const voltas = vezes(S, UMA);
    await dormir(5600);
    ok(vezes(S, UMA) === voltas, 'e para de perguntar');
    await fecharOResultado(d);
    ok(!envios(S, NO_TOTEM).length, 'o preço do iFood não publica nada no totem');

    // a volta de um prato, pela gaveta
    await botao(painel(page, ESCOND.nome), 'Voltar ao preço de antes').click();
    const v = painel(page, 'Voltar ao preço de antes');
    S.depois[VOLTAR] = [{ tela: DESENHO }];
    await digitarOPin(v);
    await semOTrecho(v, 'Para voltar, escreva', 'um prato só não pede a frase');
    await botao(v, 'Voltar o preço').click();
    await mostra(v, ['Voltou ao preço de antes.', 'No iFood: de R$ 35,90 para R$ 28,90', 'O iFood já tem o preço novo.'], 'o preço voltou');
    await foi(() => envios(S, PREVIA_DA_VOLTA), [{ pratos: [ESCOND.id] }], 'a prévia da volta leva só este prato');
    await mandou(S, VOLTAR, { mudancas: soOsPrecos(R['volta · prévia do escondidinho'].pratos[0].gravar), pin: PIN }, 'a volta leva o preço de agora e o de antes');
    await fecharOResultado(v);
    await mostra(main, ['Escondidinho dá prejuízo no iFood'], 'a tela de trás é a de agora');
    await fim(t, 'mudar o preço e voltar');
  });
  await parte(async () => {
    // alguém mudou o preço no meio
    const t = await abrir(1280);
    const { S } = t;
    const d = await ateOPreco(t);
    await mostra(d, ['R$ 4,89 em cada um'], 'a conta do preço de antes');
    S.proximas[MUDAR] = [R['recusa · o preço mudou'], { status: 200, corpo: R['mudança · o escondidinho, indo'] }];
    S.tela = R['tela · o escondidinho a 29,90'];
    await digitarOPin(d);
    await botao(d, 'Mudar').click();
    await mostra(d, [R['recusa · o preço mudou'].corpo.message, 'Escondidinho no iFood: agora R$ 29,90', 'R$ 29,90, e sobra'], 'o preço que mudou no meio: nada foi gravado, e a conta se refaz com o de agora');
    ok(await vazio(campoDoPin(d)), 'e o PIN se apaga');
    await campoDoPin(d).fill(PIN);
    await botao(d, 'Mudar').click();
    const segunda = await mandou(S, MUDAR, { mudancas: soOsPrecos(R['prévia · o escondidinho de 29,90 a 35,90'].pratos[0].gravar), pin: PIN }, 'o novo envio leva o preço de agora', 2);
    ok(segunda !== envios(S, MUDAR)[0].chave, 'com outra chave: é outra lista');
    await fim(t, 'o preço que mudou no meio');
  });
  await parte(async () => {
    // o PIN bloqueado, e quem ainda não criou o dele
    let t = await abrir(1280, { S: servidor({ proximas: { [MUDAR]: [R['recusa · o PIN bloqueado']] } }) });
    let d = await ateOPreco(t);
    await mostra(d, ['R$ 4,89 em cada um'], 'a conta antes do PIN');
    await digitarOPin(d);
    await botao(d, 'Mudar').click();
    await mostra(d, [R['recusa · o PIN bloqueado'].corpo.message], 'o PIN bloqueado é dito');
    ok(await desligado(botao(d, 'Mudar')), 'e o botão fica desligado');
    await fim(t, 'o PIN bloqueado');

    t = await abrir(1280, { S: servidor({ pin: R['pin · sem o PIN'], depois: { [CRIAR_O_PIN]: [{ pin: R['pin · com o PIN'] }] } }) });
    d = await ateOPreco(t);
    await mostra(d, ['Mudar o preço pede o seu PIN de aprovação, e você ainda não criou.'], 'quem não tem o PIN é avisado');
    ok(!(await botao(d, 'Mudar').count()), 'e não tem o botão de mudar');
    await botao(d, 'Criar o PIN de aprovação').click();
    const g = painel(t.page, 'Criar o PIN de aprovação');
    await g.locator('#pa-senha').fill('senha-de-exemplo');
    await g.locator('#pa-pin').fill(PIN);
    await g.locator('#pa-de-novo').fill(PIN);
    await g.locator('#pa-frase').fill('a frase do teste');
    await botao(g, 'Salvar o PIN').click();
    d = painel(t.page, 'Mudar o preço');
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    ok((await campoDoPreco(d).inputValue()) === '35,90' && vezes(t.S, O_PIN) === 2, 'criado o PIN, a pessoa volta ao preço que estava mudando');
    await fim(t, 'criar o PIN no meio');
  });
  await parte(async () => {
    // o preço do salão: o cardápio digital em branco, o totem e a TV seguem
    const t = await abrir(1280, { S: servidor({ tela: GRANDE, comTotem: true, comTv: true }) });
    const d = await ateOPreco(t, BANQUETE);
    await mostra(d, ['O totem e a TV mostram o preço do balcão, e mudam junto.'], 'o aviso do totem e da TV');
    await digitarOPin(d);
    await botao(d, 'Mudar').click();
    await mostra(d, ['Mudado.', 'No salão, já vale.'], 'o preço do salão já vale');
    await foi(() => envios(t.S, NO_TOTEM), [{ produtoIds: [BANQUETE.produtoId] }], 'e o totem é publicado, só com este produto');
    await fim(t, 'o preço do salão');
  });

  // ───────────────────────────────────────────── deixar assim, o destaque e os que não mudam por aqui ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [DEIXAR]: [FALHA] }, depois: { [DEIXAR]: [{ tela: R['tela · o escondidinho deixado assim'] }] } }) });
    const { page, main, S } = t;
    await tocar(abrirPrato(main, ESCOND));
    const g = painel(page, ESCOND.nome);
    await botao(g, 'Deixar assim').click();
    ok(await avisou(page, 'Não consegui guardar agora. Tente de novo.'), 'o "Deixar assim" que falhou é dito');
    await semAvisos(page);
    await botao(g, 'Deixar assim').click();
    ok(await avisou(page, 'Combinado. Escondidinho volta a aparecer aqui em terça, 12/01.'), 'o "Deixar assim" diz quando volta');
    ok(await sumiu(g), 'e a gaveta fecha');
    await foi(() => envios(S, DEIXAR), [{ prato: ESCOND.id }, { prato: ESCOND.id }], 'o envio leva só o prato');
    ok(await sumiu(botao(main, 'Ver: Escondidinho no iFood')), 'o prato sai de "O que pede você"');
    await semOTrecho(main, 'Escondidinho dá prejuízo no iFood', 'e da faixa do alto');
    ok((await abrirPrato(main, ESCOND).count()) === 1, 'e continua na lista');
    await tocar(abrirPrato(main, ESCOND));
    await mostra(g, ['Fica assim até terça, 12/01, e aí volta a aparecer em "O que pede você".'], 'a gaveta diz até quando');
    ok(!(await botao(g, 'Deixar assim').count()), 'sem o botão de novo');

    // ver em Produtos e preços
    await botao(g, 'Ver em Produtos e preços').click();
    ok(await ate(async () => (await main.getByRole('tab', { name: 'Produtos e preços', exact: true }).getAttribute('aria-selected')) === 'true'), '"Ver em Produtos e preços" troca de aba');
    await mostra(main, ['Escondidinho'], 'com o prato na lista');
    await semOTrecho(main, 'Refrigerante lata', 'e só ele');
    await fim(t, 'deixar assim');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ tela: GRANDE }) });
    const { page, main, S } = t;
    await tocar(abrirPrato(main, COQUETEL));
    let g = painel(page, COQUETEL.nome);
    await botao(g, 'Pôr em destaque').click();
    ok(await avisou(page, `Pronto: ${COQUETEL.nome} está em destaque no cardápio digital.`), 'o destaque é dito');
    await foi(() => envios(S, PRODUTO), [{ destaque: true }], 'e muda só o destaque do produto');
    ok(await sumiu(g), 'a gaveta fecha');
    await tocar(abrirPrato(main, COSTELA));
    g = painel(page, COSTELA.nome);
    await mostra(g, ['É a promoção que tira a sobra: reveja o preço dela em Cadastros › Cardápio.'], 'o prato em promoção leva à promoção');
    ok(!(await botao(g, 'Mudar o preço').count()) && (await g.getByRole('link', { name: 'Rever a promoção', exact: true }).getAttribute('href')) === '/produtos', 'e não ao preço cheio');
    await page.keyboard.press('Escape');
    await tocar(abrirPrato(main, ACAI));
    g = painel(page, ACAI.nome);
    await mostra(g, ['O preço de cada variação muda em Cadastros › Cardápio.'], 'a variação diz onde o preço muda');
    ok(!(await botao(g, 'Mudar o preço').count()), 'e não abre o preço por aqui');
    await page.keyboard.press('Escape');
    await tocar(abrirPrato(main, MOQUECA));
    await botao(painel(page, MOQUECA.nome), 'Mudar o preço').click();
    const d = painel(page, 'Mudar o preço');
    await mostra(d, ['Escreva o preço, com os centavos.'], 'o preço que teria de subir demais começa em branco');
    ok((await vazio(campoDoPreco(d))) && !envios(S, PREVIA).length, 'sem sugerir nenhum');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // as taxas, que são por loja
    S.proximas[TAXAS] = [R['recusa · as taxas sem a loja']];
    await botao(main, 'Conferir as taxas').click();
    ok(await avisou(page, 'As taxas são por loja: escolha a loja no topo da tela.'), 'com todas as lojas, a tela pede a loja');
    await botao(main, 'Conferir as taxas').click();
    ok(await ate(() => painel(page, 'Taxas e margem desta loja').isVisible()), 'e com a loja, abre as taxas dela');
    await fim(t, 'o destaque, a promoção, a variação e as taxas');
  });

  // ───────────────────────────────────────────── o reajuste do ano ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [REAJUSTE]: [FALHA] }, depois: { [MUDAR]: [{ tela: R['tela · depois do reajuste'] }] } }) });
    const { page, main, S } = t;
    await tocar(botao(main, 'Ver: 3 produtos não sobem há um ano'));
    const d = painel(page, 'Reajustar os que não sobem há um ano');
    const mudar = botao(d, 'Mudar');
    await mostra(d, ['Não consegui ler o reajuste agora. Nenhum preço mudou.'], 'o reajuste que não abriu é dito');
    await semOTrecho(d, DE_DENTRO, 'sem a frase da falha de dentro');
    await botao(d, 'Tentar de novo').click();
    await mostra(d, ['3 produtos marcados. Volta R$ 1.185,95 por mês, se vender igual.'], 'os três vêm marcados');
    await digitarOPin(d);
    ok(await mudar.isDisabled(), 'sem a frase, o botão fica desligado');
    const marca = (nome) => d.getByRole('checkbox', { name: new RegExp(`^${nome}`) });
    await marca('Refrigerante lata').click();
    await mostra(d, ['2 produtos marcados. Volta R$ 828,15 por mês, se vender igual.', 'escreva: mudar 2'], 'tirar um refaz a soma e a frase');
    await d.locator('#lucro-frase').fill('mudar 3');
    await mostra(d, ['Escreva a palavra e o número, como está acima: mudar 2.'], 'a frase com outro número não passa');
    ok(await mudar.isDisabled(), 'e o botão continua desligado');
    await marca('Refrigerante lata').click();
    await mostra(d, ['escreva: mudar 3'], 'marcar de volta refaz a frase');
    await d.locator('#lucro-frase').fill('  Mudar  3 ');
    ok(await ate(() => mudar.isEnabled()), 'maiúscula e espaço a mais não contam');
    await mudar.click();
    await mostra(d, ['Mudado.', 'No salão, já vale.', '1 preço novo já está lá.', 'Refrigerante lata. O item está em revisão no iFood.', 'Suco de laranja. O produto está sem o código PDV'], 'cada aplicativo diz o que fez');
    await mandou(S, MUDAR, { mudancas: R['reajuste · os três'].pratos.flatMap((p) => soOsPrecos(p.gravar)), frase: 'Mudar  3', pin: PIN }, 'o envio leva os nove preços, a frase e o PIN');
    await conferir(page, 'como foi o reajuste', d.locator('#lucro-como-foi'));
    await fecharOResultado(d);
    ok(await sumiu(botao(main, 'Ver: 3 produtos não sobem há um ano')), 'e o pedido sai da lista');
    await fim(t, 'o reajuste do ano');
  });
  await parte(async () => {
    // todos desmarcados, um só, e sem a inflação
    let t = await abrir(1280);
    await tocar(botao(t.main, 'Ver: 3 produtos não sobem há um ano'));
    let d = painel(t.page, 'Reajustar os que não sobem há um ano');
    await digitarOPin(d);
    for (const nome of ['Batata frita grande', 'Refrigerante lata']) await d.getByRole('checkbox', { name: new RegExp(`^${nome}`) }).click();
    await mostra(d, ['1 produto marcado.'], 'um só marcado');
    await semOTrecho(d, 'Para mudar, escreva', 'não pede a frase');
    ok(await ate(() => botao(d, 'Mudar').isEnabled()), 'e basta o PIN');
    await d.getByRole('checkbox', { name: /^Suco de laranja/ }).click();
    await mostra(d, ['Nenhum produto marcado.'], 'nenhum marcado');
    ok(await desligado(botao(d, 'Mudar')), 'e nada a mudar');
    await fim(t, 'marcar e desmarcar');
    t = await abrir(1280, { S: servidor({ reajuste: R['reajuste · sem a inflação'] }) });
    await tocar(botao(t.main, 'Ver: 3 produtos não sobem há um ano'));
    d = painel(t.page, 'Reajustar os que não sobem há um ano');
    await mostra(d, ['Ainda não li a inflação de comer fora no IBGE. Assim que ela chegar, os preços novos aparecem aqui.'], 'sem a inflação, a tela diz');
    ok(await desligado(botao(d, 'Mudar')), 'e nada a mudar');
    await fim(t, 'sem a inflação');
  });

  // ───────────────────────────────────────────── os preços mudados e a volta de vários ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: R['mudanças · a primeira parte'] }) });
    const { page, main, S } = t;
    await botao(main, 'Preços mudados por aqui').click();
    const g = painel(page, 'Preços mudados por aqui');
    const linhas = () => g.locator('#lucro-mudados > ul > li').count();
    ok(await ate(async () => (await linhas()) === 20), 'a lista abre com as 20 mais novas');
    S.proximas[LISTA] = [FALHA];
    await botao(g, 'Ver mais').click();
    await mostra(g, ['Não consegui ler as outras agora. Tente de novo.'], 'a continuação que falhou é dita');
    ok((await linhas()) === 20, 'e as que já estão na tela ficam');
    await botao(g, 'Ver mais').click();
    ok(await ate(async () => (await linhas()) === 24), 'e a continuação traz as outras');
    ok((await sumiu(botao(g, 'Ver mais'))) && S.pedidos.filter((x) => x.startsWith(LISTA)).at(-1) === `${LISTA}?antes=${R['mudanças · a primeira parte'].mudancas.at(-1).id}`, 'a partir da última que a tela tem');
    await fim(t, 'a lista em duas partes');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: R['mudanças · com o reajuste'], proximas: { [VOLTAR]: ['queda'] } }) });
    const { page, main, S } = t;
    await botao(main, 'Preços mudados por aqui').click();
    const g = painel(page, 'Preços mudados por aqui');
    await botao(g, `Voltar ao preço de antes: 3 produtos, ${hora(R['mudança · o reajuste'].em)}`).click();
    const d = painel(page, 'Voltar ao preço de antes');
    const voltar = botao(d, 'Voltar o preço');
    await digitarOPin(d);
    ok(await voltar.isDisabled(), 'sem a frase, a volta não vai');
    await d.locator('#lucro-frase').fill('voltar 3');
    await voltar.click();
    await mostra(d, ['Não consegui falar com o Regem.'], 'a volta sem resposta é dita');
    await campoDoPin(d).fill(PIN);
    await voltar.click();
    await mostra(d, ['Voltou ao preço de antes.', 'No salão, já vale.'], 'e a segunda conclui');
    const corpo = { mudancas: R['volta · prévia do reajuste'].pratos.flatMap((p) => soOsPrecos(p.gravar)), frase: 'voltar 3', pin: PIN };
    const segunda = await mandou(S, VOLTAR, corpo, 'a volta leva os que ainda voltam, a frase e o PIN', 2);
    ok(envios(S, VOLTAR)[0].chave === segunda, 'com a mesma chave nas duas vezes');
    await foi(() => envios(S, PREVIA_DA_VOLTA)[0], {}, 'a prévia da volta de todos não escolhe prato');
    await fecharOResultado(d);
    ok((await sumiu(d)) && (await g.isVisible()), 'e a gaveta dos mudados continua aberta');
    await fim(t, 'a volta de vários');
  });
  await parte(async () => {
    // nada volta mais, nenhum preço mudado, e a leitura que falhou
    const t = await abrir(1280, { S: servidor({ voltas: { [DO_ESCONDIDINHO]: R['volta · nada volta mais'] }, proximas: { [LISTA]: [FALHA] } }) });
    const { page, main, S } = t;
    await botao(main, 'Preços mudados por aqui').click();
    const g = painel(page, 'Preços mudados por aqui');
    await mostra(g, ['Não consegui ler os preços mudados agora.'], 'os mudados que não abriram são ditos');
    await semOTrecho(g, 'Nenhum preço mudou por aqui', 'e não passam por lista vazia');
    await botao(g, 'Tentar de novo').click();
    await botao(g, `Voltar ao preço de antes: Escondidinho, ${hora(R['mudança · o escondidinho, indo'].em)}`).click();
    const d = painel(page, 'Voltar ao preço de antes');
    await mostra(d, ['Nenhum preço desta mudança volta mais.', 'Escondidinho. Já voltou ao preço de antes.'], 'o que já voltou diz por quê');
    ok(await desligado(botao(d, 'Voltar o preço')), 'e não há o que voltar');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    S.lista = { mudancas: [], haMais: false };
    await botao(main, 'Preços mudados por aqui').click();
    await mostra(g, ['Nenhum preço mudou por aqui nos últimos 30 dias.'], 'sem mudança, a gaveta diz');
    await fim(t, 'o que não volta');
  });

  // ───────────────────────────────────────────── os ajustes ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [AJUSTES]: [FALHA], [SALVAR]: [FALHA] } }) });
    const { page, main, S } = t;
    await botao(main, 'Ajustes').click();
    const g = painel(page, 'Ajustes');
    await mostra(g, ['Não consegui ler os ajustes do lucro agora.'], 'os ajustes que não abriram são ditos');
    await botao(g, 'Tentar de novo').click();
    const limite = g.locator('#lucro-ajustes-limiteCusto');
    await limite.waitFor({ timeout: 8000 });
    await limite.selectOption('5');
    await g.locator('#lucro-ajustes-gerenteVe').click();
    await mostra(g, ['2 alterações ainda não salvas'], 'a barra conta as mudanças');
    await botao(g, 'Salvar alterações').click();
    await mostra(g, ['tente de novo.'], 'a falha ao salvar é dita');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    const [leituras, soltar] = [vezes(S, TELA), segurar(S, SALVAR)];
    await botao(g, 'Salvar alterações').click();
    ok(await ate(() => envios(S, SALVAR).length === 2), 'salvar de novo manda de novo');
    S.tela = R['tela · sem os quatro tipos'];
    await foi(() => envios(S, SALVAR).at(-1), { limiteCusto: 5, gerenteVe: true }, 'e só o que mudou vai à porta');
    soltar();
    ok(await avisou(page, 'Ajustes salvos.'), 'salvos');
    ok((await focoEm(page, 'lucro-ajustes-titulo')) && (await limite.inputValue()) === '5', 'a barra sai, e o cursor vai ao título');
    ok(await ate(() => vezes(S, TELA) > leituras), 'e a conta relê');

    // sair com algo por salvar pergunta
    await limite.selectOption('15');
    await page.keyboard.press('Escape');
    let d = alerta(page, 'Sair sem salvar?');
    await botao(d, 'Continuar editando').click();
    ok((await sumiu(d)) && (await limite.inputValue()) === '15', '"Continuar editando" deixa tudo como estava');
    await page.keyboard.press('Escape');
    d = alerta(page, 'Sair sem salvar?');
    await botao(d, 'Sair sem salvar').click();
    ok((await sumiu(g)) && envios(S, SALVAR).length === 2, '"Sair sem salvar" fecha sem mandar nada');
    // com os quatro tipos desligados, a lista só diz quem perde e quem está sem o custo
    const fichas = await main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button').allTextContents();
    ok(fichas.length === 3 && /^Todos/.test(fichas[0]) && /^Dá prejuízo/.test(fichas[1]) && /^Falta o custo/.test(fichas[2]), `sem os quatro tipos, só três situações (${fichas.join(' | ')})`);
    await mostra(main, ['Sem prejuízo'], 'e o resto é "Sem prejuízo"');
    await fim(t, 'os ajustes');
  });
  for (const [rotulo, mudou, tem] of [
    ['com o recurso ligado', {}, true],
    ['com o recurso desligado', { ligado: { ligado: false } }, false],
    ['para o gerente', { quem: 'gerente' }, false],
  ])
    await parte(async () => {
      const t = await abrir(1280, { S: servidor(mudou), caminho: '/mister?parte=avisos', espera: 'main h2' });
      if (tem) {
        await mostra(t.main, ['Avisos e relatórios', 'Lucro e taxas', 'O gerente vê quanto sobra dos pratos da loja dele'], `Mister, ${rotulo}: os ajustes ficam abaixo dos avisos`);
        await t.main.locator('#lucro-ajustes-mostrarTipos').click();
        await botao(t.main, 'Salvar alterações').click();
        await foi(() => envios(t.S, SALVAR), [{ mostrarTipos: false }], 'e salvam por ali');
      } else {
        await dormir(600);
        await semOTrecho(t.main, 'Lucro e taxas', `Mister, ${rotulo}: a tela é a de sempre`);
        ok(!vezes(t.S, AJUSTES), `Mister, ${rotulo}: e os ajustes nem são pedidos`);
      }
      await fim(t, `Mister, ${rotulo}`);
    });

  // ───────────────────────────────────────────── o gerente ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ quem: 'gerente', tela: R['tela · gerente'], proximas: { [CONFERIR]: [FALHA] } }), espera: 'text="O lucro fica com o presidente"' });
    const { page, main, S } = t;
    const aba = main.locator('#painel-lucro');
    ok(!DINHEIRO.test(await texto(aba)), 'nenhum valor em reais na vista do gerente');
    ok(!(await botao(main, 'Ajustes').count()) && !(await botao(main, 'Preços mudados por aqui').count()) && !(await main.locator('#lucro-titulo').count()), 'nem os ajustes, os preços mudados e a lista');
    const daCarne = botao(main, 'Está certo: Conferir Carne na nota de 29/12/2026');
    await daCarne.click();
    ok(await avisou(page, 'Não consegui guardar agora. Tente de novo.'), 'a conferência que falhou é dita');
    await semAvisos(page);
    S.depois[CONFERIR] = [{ tela: R['tela · gerente, com uma nota conferida'] }];
    await daCarne.click();
    ok(await avisou(page, 'Guardado. O custo dos pratos fica como está.'), 'a nota conferida é dita');
    const { itemId, dia: daNota } = R['tela · gerente'].tarefas.find((x) => x.insumo === 'Carne');
    await foi(() => envios(S, CONFERIR).at(-1), { itemId, dia: daNota }, 'o envio leva o insumo e o dia da nota');
    ok(await sumiu(daCarne), 'e ela sai da lista');
    S.proximas[CONFERIR] = [R['nota · não está mais na lista']];
    S.tela = R['tela · gerente, nada a fazer'];
    await semAvisos(page);
    await botao(main, 'Está certo: Conferir Carne-seca na nota de 18/12/2026').click();
    ok(await avisou(page, R['nota · não está mais na lista'].corpo.message), 'a nota que outra pessoa já conferiu é dita');
    await mostra(aba, ['Nada pede você agora: as fichas estão completas, e nenhuma nota espera conferência.'], 'e a lista relê');
    await fim(t, 'o gerente');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ quem: 'gerente', tela: R['tela · gerente que vê o lucro'] }) });
    const { page, main } = t;
    await mostra(main, ['Escondidinho dá prejuízo no iFood', 'Completar a ficha: Caldo do dia', reais(R['tela · gerente que vê o lucro'].totais.sobrou)], 'com o ajuste ligado, o gerente vê a conta e o que tem para fazer');
    ok(!(await botao(main, 'Ajustes').count()) && !(await botao(main, 'Preços mudados por aqui').count()), 'sem os ajustes nem os preços mudados');
    await tocar(abrirPrato(main, ESCOND));
    const g = painel(page, ESCOND.nome);
    await mostra(g, ['Só no iFood, de R$ 28,90 para R$ 35,90'], 'a gaveta mostra a conta');
    ok(!(await botao(g, 'Mudar o preço').count()) && !(await botao(g, 'Deixar assim').count()), 'e nenhum botão de mudar');
    await fim(t, 'o gerente que vê o lucro');
  });
}
