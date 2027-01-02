// Roteiro de tela — O QUE VAI PARA O LIXO, E O QUE AINDA DÁ PARA SALVAR (mig 673 — `mockups/regem-quanto-preparar.html`, aba "O lixo", QP-8 a
// QP-12): Estoque › Desperdício, com a pergunta "O que sobrou hoje?" no alto e as partes "O que vai para o lixo", "Registros" e "Doações". As
// respostas são as do servidor (`o-lixo-simulada.mjs`). O grupo "O lixo" dos ajustes está no roteiro `quanto-preparar`, que é a tela dele.
//
//  • Em cada largura, com CADA peça ABERTA: o mês com os quatro quadros e a lista, a gaveta de quem se repete, a do que vence, a da mudança em
//    teste, testar, contar o motivo, avisar a cozinha, o prato do dia, a doação por um lote e pelo produto, a pergunta na hora e depois de
//    respondida, as doações, a loja em que ninguém anotou, a que não respondeu, a de nomes compridos e milhares, a do gerente e a da cozinha — sem
//    barra para o lado, nada fora da janela, nenhum texto vazando nem esmagado.
//  • Numa largura: desligado ou sem resposta, o Desperdício é o de sempre; no computador do Regem na loja, só a pergunta e a doação; o corpo de
//    cada envio, campo a campo (V100, V158); dois toques, um envio; a doação que ficou sem resposta vai de novo com a MESMA chave (V149); a conta
//    que mudou, o que já foi anotado e o dia que virou, com a releitura (V64); cada leitura que falha, sozinha, sem levar as outras (V37); e
//    a análise nunca diz quem anotou (QP-10): só a lista de sempre, em "Registros", continua como era.
import { umaLinha } from './comum.mjs';
import { ate, avisou, botao, dormir, painel, semAvisos, sumiu } from './medidas.mjs';
import {
  AJUSTES, CENTRO, comAResposta, comOsAjustes, daPergunta, DECIDIR, DOACOES, DOAR, doLote, doMes, envios, ITEM, LOTES, MES, MODULOS, MOTIVO, NADA, nadaDaPeca, NORTE, palco, PRIMEIRO, R, REGISTRAR, REGISTROS, respostaDe,
  RESPONDER, segurar, servidor, SOBRA, TESTAR, tocar, VENCE, vezes, visto,
} from './o-lixo-simulada.mjs';

const DESENHO = R['mes · presidente'];
const GRANDE = R['mes · grande'];
const [, PALMEIRAS] = GRANDE.lojas;
const NA_HORA = R['sobra · na hora'];
const FALHA = R['falha · de dentro'];
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;
const [ALFACE, BROWNIE] = ['Alface', 'Brownie'].map((n) => doMes(n, CENTRO));
const MOLHO = doMes('Molho', NORTE);
const [FRANGO, QUEIJO, BATATA] = ['Filé', 'Queijo', 'Batata'].map((n) => doLote(n));
const [DA_BATATA, DO_BROWNIE, DO_BURGER] = ['Batata', 'Brownie', 'Hambúrguer'].map((n) => daPergunta(n));
const DIA = NA_HORA.lojas[0].dia;
const MUDANCA = DESENHO.emTeste[0];
const TESTE = R['item · molho-n, em teste'];

const naLoja = (l, lojas = DESENHO.lojas) => (lojas.length > 1 ? `${l.nome}, ${lojas.find((x) => x.id === l.loja).nome}` : l.nome);
const gravada = (corpo) => ({ status: 200, corpo });
const chave = (l) => `${l.item}|${l.loja}`;

export default async function roteiroDoLixo({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });
  const partes = (main) => main.locator('[aria-label="Partes do Desperdício"] button');
  const irPara = (main, nome) => tocar(partes(main).filter({ hasText: new RegExp(`^${nome}`) }));
  const nomesDasPartes = async (main) => (await partes(main).allTextContents()).map((x) => x.trim()).join('|');
  /** O "Ver" da lista; o do quadro "O que se repete" tem o mesmo nome, e vem antes. */
  const ver = (main, l, lojas) => botao(main, `Ver: ${naLoja(l, lojas)}`).last();
  const doLoteNaTela = (main, l, acao, lojas) => botao(main.getByRole('group', { name: `O que fazer com ${naLoja(l, lojas)}`, exact: true }), acao);
  const quadro = (main, titulo) => main.getByRole('region', { name: titulo, exact: true });
  const daSobra = (loc, i) => loc.getByRole('group', { name: `O que foi feito com o que sobrou de ${i.nome}`, exact: true });
  const quantoSobrou = (loc, i) => loc.getByRole('textbox', { name: new RegExp(`^Quanto sobrou de ${i.nome}`) });
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const desligado = (b) => ate(() => b.isDisabled());
  const listaNumaFormaSo = async (main, legenda, rotulo, w) => {
    let [cartoes, tabela] = [0, 0];
    const uma = await ate(async () => {
      cartoes = await main.locator(`ul[aria-label^="${legenda}"]`).count();
      tabela = await main.locator('table caption', { hasText: legenda }).count();
      return cartoes + tabela === 1;
    }, 3000);
    ok(uma && (w >= 640 || cartoes === 1), `${rotulo}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
  };

  // ───────────────────────────────────────────── o servidor simulado é fiel ao gravado ─────────────
  let passo = NA_HORA;
  for (const [nome, corpo, resposta] of [
    ['a batata guardada', { item: DA_BATATA.item, fim: 'guardado', quanto: 3 }, 'guardado'],
    ['o hambúrguer no lixo', { item: DO_BURGER.item, fim: 'lixo', quanto: 10 }, 'lixo'],
    ['a Centro respondida', { item: DO_BROWNIE.item, fim: 'nada' }, 'nada'],
  ]) {
    passo = comAResposta(passo, { loja: CENTRO.id, dia: DIA, ...corpo });
    await foi(passo, R[`sobra · ${nome}`], `responder aqui dá o mesmo que o servidor gravou: ${nome}`);
    await foi(respostaDe(corpo), R[`respondeu · ${resposta}`], `e a resposta do toque, também: ${resposta}`);
  }
  await foi({ valores: comOsAjustes(R['ajustes · presidente'], { diasAntes: 3, naLoja: true }).valores }, R['ajustes · salvos'], 'gravar os ajustes, também');
  ok(!/zuleide/i.test(JSON.stringify(R)), 'nenhuma resposta diz quem anotou');
  ok(!/"\w*[cC]entavos":\d/.test(JSON.stringify([R['mes · gerente'], R['vence · gerente'], R['doacoes · gerente']])), 'e o gerente sem valores não recebe nenhum');

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t, page, main, S, g, d;
    const abrirEm = async (opcoes) => {
      t = await abrir(w, opcoes);
      ({ page, main, S } = t);
    };
    await parte(async () => {
      // o mês do desenho, com os quatro quadros e a lista
      await abrirEm();
      await mostra(
        main,
        [
          'O que sobrou hoje? Loja Centro', 'O que sobrou hoje? Loja Norte', 'Sexta, 11/06.', 'Pergunto a partir das 14:00, perto de fechar.', 'Anotar o que sobrou', 'Quanto foi, o que se repete e o que ainda dá para salvar hoje.',
          'Em junho, até ontem', 'R$ 477,15', 'Em maio ninguém anotou nada nesse período. Não dá para comparar.', 'Sobra do dia', 'R$ 248,34', 'Loja Norte: 6 dias sem nenhuma anotação. Isso não quer dizer que não teve lixo.', 'Registrar desperdício',
          'Vence antes de ser usado', 'Filé de frango marinado, Loja Centro', 'Vence amanhã. Tem 12 kg, e devem sobrar 4 kg.', 'Lote F-20', 'Tem 6 kg. Ainda não sei em que ritmo sai.', 'Vence em 2 dias.', 'O que já passou da data vai para o lixo. Cara e cheiro bons não garantem.',
          'O que se repete', 'Alface americana, Loja Centro', '5 vezes em 30 dias. Validade.', 'Toda terça, 3 seguidas. Sobra do dia.', 'Falo do item, do dia e do motivo. Nunca de quem anotou.',
          'Valeu a mudança?', 'Desde 17/05, 4 unidades a menos nas segundas.', '4 semanas, no lixo, 3 sem anotação', 'Pelo que foi anotado, foi para o lixo a mesma quantidade.', 'Em 3 dessas datas ninguém anotou nada, e não sei se sobrou.', 'Deixar assim', 'Voltar como era',
          'O que foi para o lixo em junho', 'Se repete', 'Mudança em teste', 'Poucas vezes', 'R$ 72,09',
        ],
        `${w}: o mês`,
      );
      await semOTrecho(main, 'Téo Ramos', `${w}: a análise não diz quem anotou`);
      await listaNumaFormaSo(main, 'O que foi para o lixo no mês', `${w}: o mês`, w);
      await conferir(page, `${w}: o mês`, page.locator('#lixo-titulo'), 'main');
      await tirar(page, w, 'mes', w < 700 ? 6600 : 2500);

      // quem se repete e dá para testar: a gaveta, o teste e o motivo
      g = await abrirPainel(page, ver(main, MOLHO), MOLHO.nome, `${w}: a gaveta do molho`, [
        'Loja Norte', 'Se repete', 'Sobra toda terça, há 3 semanas.', 'O que eu acho', 'A loja faz 12 kg toda terça. Pela conta, na terça, bastavam 10,1 kg.', 'A mudança', 'Fazer 1,5 kg a menos nas próximas 3 terças: 15/06, 22/06 e 29/06.', 'Evita R$ 88,80 em 4 semanas.',
        'Semana a semana, no lixo', 'Quando foi', 'Terça, 08/06', 'Sobra do dia', 'R$ 26,64',
      ]);
      await tirar(page, w, 'gaveta', w < 700 ? 1500 : 1300);
      d = await abrirPainel(page, botao(g, 'Testar'), 'Testar a mudança', `${w}: testar`, ['Molho da casa. Fazer 1,5 kg a menos', 'Evita R$ 88,80 em 4 semanas.', 'Depois da terceira, mostro quanto deixou de ir para o lixo e se faltou.', 'Testar por 3 semanas']);
      await tirar(page, w, 'testar');
      await esc(page, d, g, `${w}: testar`);
      d = await abrirPainel(page, botao(g, 'Já sei o motivo'), 'Já sei o motivo', `${w}: o motivo`, ['O que aconteceu', 'Fale do que houve, e não de quem foi.', 'Paro de avisar deste item por 30 dias. O que for para o lixo continua na conta.']);
      await esc(page, d, g, `${w}: o motivo`);
      await esc(page, g, null, `${w}: a gaveta do molho`);

      // quem vence porque chega demais, e a mudança que já está em teste
      for (const [l, trechos, botoes] of [
        [ALFACE, ['5 vezes em 30 dias, sempre por validade.', 'Chega mais do que a loja usa até vencer. Duas entregas menores na semana resolvem melhor do que correr para usar.', 'Quarta, 09/06', '2,6 kg'], ['Já sei o motivo', 'Mudar o pedido']],
        [BROWNIE, ['Mudança em teste', 'A mudança em teste', 'Antes, 10/05', 'Depois, 17/05', 'Ninguém anotou nada nesse dia', 'Não sei', 'Não vi faltar nenhuma vez.', 'Voltar como era'], ['Deixar assim: Brownie']],
      ]) {
        g = await abrirPainel(page, ver(main, l), l.nome, `${w}: a gaveta de ${l.nome}`, trechos);
        for (const b of botoes) ok((await botao(g, b).count()) === 1, `${w}: ${l.nome} tem "${b}"`);
        ok(!(await botao(g, 'Testar').count()), `${w}: ${l.nome} não oferece outra mudança`);
        if (l === BROWNIE) await tirar(page, w, 'gaveta-em-teste', w < 700 ? 1700 : 1400);
        await esc(page, g, null, `${w}: a gaveta de ${l.nome}`);
      }

      // as três saídas do que vai vencer, na ordem: usar primeiro, prato do dia e doar
      const acoes = main.getByRole('group', { name: `O que fazer com ${naLoja(FRANGO)}`, exact: true }).getByRole('button');
      ok((await acoes.allTextContents()).join('|') === 'Usar primeiro|Prato do dia|Doar', `${w}: as três saídas, nesta ordem`);
      d = await abrirPainel(page, doLoteNaTela(main, FRANGO, 'Usar primeiro'), 'Usar primeiro', `${w}: usar primeiro`, [
        'A cozinha vê este lote no topo até acabar: Filé de frango marinado, lote F-20, 12 kg, até 12/06.', 'No ritmo de hoje, devem sobrar 4 kg.', 'Não preparar mais enquanto ele não acabar', 'Depois da data da etiqueta, vai para o lixo.', 'Avisar a cozinha',
      ]);
      await tirar(page, w, 'usar-primeiro');
      await esc(page, d, null, `${w}: usar primeiro`);
      d = await abrirPainel(page, doLoteNaTela(main, FRANGO, 'Prato do dia'), 'Prato do dia', `${w}: o prato do dia`, [
        'devem sobrar 4 kg. Vence amanhã, 12/06.', 'Frango crocante', 'Dá para 28 pratos de 140 g.', 'Balde de frango da festa', 'não dá para um prato inteiro.', 'Abrir no cardápio', 'Nada muda de preço sozinho.',
      ]);
      await tirar(page, w, 'prato-do-dia', w < 700 ? 900 : undefined);
      await esc(page, d, null, `${w}: o prato do dia`);
      d = await abrirPainel(page, doLoteNaTela(main, QUEIJO, 'Prato do dia'), 'Prato do dia', `${w}: o produto sem prato`, ['Nenhum prato do cardápio leva este produto, pela ficha técnica.', 'Abrir o cardápio']);
      await esc(page, d, null, `${w}: o produto sem prato`);
      d = await abrirPainel(page, doLoteNaTela(main, FRANGO, 'Doar'), 'Doar', `${w}: doar o lote`, ['Filé de frango marinado', 'Quanto, em kg', 'Quem levou', 'O banco de alimentos ou a entidade. Não precisa de documento nem de telefone.', 'Está dentro da validade da etiqueta', 'Ficou guardado na temperatura certa', 'Vencido não se doa.']);
      ok((await d.getByLabel('Quanto, em kg', { exact: true }).inputValue()) === '4' && (await d.getByRole('checkbox', { checked: true }).count()) === 0, `${w}: a quantidade é a que deve sobrar, e as duas confirmações nascem em branco`);
      await tirar(page, w, 'doar', w < 700 ? 1000 : undefined);
      await esc(page, d, null, `${w}: doar o lote`);

      // as doações, e a doação pelo produto
      await irPara(main, 'Doações');
      await mostra(main, ['Doações', 'últimos 90 dias', 'Registrar doação', 'Casa de apoio do bairro', 'Banco de alimentos', '3,9 kg', 'R$ 93,21', 'Sem custo no cadastro', 'A doação sai do estoque e não entra na conta do que foi para o lixo.'], `${w}: as doações`);
      await listaNumaFormaSo(main, 'Doações de alimento registradas', `${w}: as doações`, w);
      await conferir(page, `${w}: as doações`, page.locator('#doacoes-titulo'), 'main');
      await tirar(page, w, 'doacoes', w < 700 ? 1900 : undefined);
      d = await abrirPainel(page, botao(main, 'Registrar doação'), 'Doar', `${w}: a doação pelo produto`, ['Loja', 'O que foi doado', 'Escolha a loja antes']);
      await d.getByLabel('Loja', { exact: true }).selectOption(CENTRO.id);
      await d.getByLabel('O que foi doado', { exact: true }).selectOption(FRANGO.item);
      await mostra(d, ['De qual lote', 'Lote F-20, até 12/06. Restam 12 kg.', 'Vencido não se doa', '1,5 kg deste produto já venceram, e não aparecem acima.'], `${w}: o lote vencido é dito, e não se oferece`);
      await conferir(page, `${w}: a doação pelo produto, com o lote`, d);
      await tirar(page, w, 'doar-pelo-produto', w < 700 ? 1300 : 1050);
      await esc(page, d, null, `${w}: a doação pelo produto`);

      // os registros de sempre, com a sobra do dia pelo nome dela
      await irPara(main, 'Registros');
      await mostra(main, ['Desperdício', 'Molho da casa', 'Sobra do dia', 'Alface americana'], `${w}: os registros`);
      await conferir(page, `${w}: os registros`, page.locator('#desperdicio-titulo'), 'main');
      await tirar(page, w, 'registros', w < 700 ? 2300 : 1100);
      await fim(t, `${w}: as duas lojas do desenho`);
    });

    await parte(async () => {
      // a pergunta na hora: aberta sozinha, com o palpite
      await abrirEm({ S: servidor({ sobra: NA_HORA }) });
      await mostra(
        main,
        ['3 itens faltam.', '2 itens faltam.', 'Batata cortada', 'Feito hoje: 24 kg', 'Guardei com etiqueta', 'Foi para o lixo', 'Não sobrou', 'Foto (opcional)', 'Não sobrou nada', 'Anotar outro produto', 'O palpite é o que foi feito menos o que saiu. Se não for isso, mude o número.'],
        `${w}: a pergunta na hora`,
      );
      ok((await quantoSobrou(main, DA_BATATA).inputValue()) === '3,5' && (await quantoSobrou(main, DO_BURGER).inputValue()) === '10' && (await quantoSobrou(main, DO_BROWNIE).inputValue()) === '0', `${w}: o palpite vem preenchido`);
      ok((await botao(daSobra(main, DO_BROWNIE), 'Guardei com etiqueta').isDisabled()) && (await botao(daSobra(main, DO_BROWNIE), 'Não sobrou').isEnabled()), `${w}: com zero, só cabe "Não sobrou"`);
      await tocar(botao(main, 'Juntar uma foto: Batata cortada'));
      await mostra(main, ['A foto vai só com o que foi para o lixo.'], `${w}: a foto é opcional`);
      await conferir(page, `${w}: a pergunta na hora`, daSobra(main, DA_BATATA), 'main');
      await tirar(page, w, 'sobra', w < 700 ? 2600 : 1700);
      await fim(t, `${w}: a pergunta na hora`);

      // depois de respondida: fechada, e quem quiser abre
      await abrirEm({ S: servidor({ sobra: R['sobra · nada na Norte'], vence: R['vence · a cozinha já sabe'], mes: R['mes · o brownie ficou'] }) });
      await mostra(main, ['Hoje já foi respondido.', 'Hoje já foi respondido: não sobrou nada.', 'A cozinha já sabe', 'Voltar atrás', 'Ficou. Desde 17/05, 4 unidades a menos nas segundas.'], `${w}: já respondida, e o lote que a cozinha já conhece`);
      await tocar(botao(main, 'Ver o que foi anotado').first());
      await mostra(main, ['Guardado: 3 kg', 'Foi para o lixo: 10 unidades', 'Não sobrou'], `${w}: o que foi anotado`);
      ok(!(await botao(main, 'Mudar: Hambúrguer de 150 g').count()) && (await botao(main, 'Mudar: Batata cortada').count()) === 1, `${w}: o que foi para o lixo já saiu do estoque, e não volta por aqui`);
      await conferir(page, `${w}: já respondida`, botao(main, 'Mudar: Batata cortada'), 'main');
      await tirar(page, w, 'respondida', w < 700 ? 1500 : 1300);
      await fim(t, `${w}: já respondida`);
    });

    await parte(async () => {
      // a loja em que ninguém anotou, a que não leu os lotes de uma loja e o item com o motivo já contado
      await abrirEm({ S: servidor({ mes: R['mes · ninguém anotou'], vence: R['vence · nada'], sobra: R['sobra · nada preparado'], doacoes: R['doacoes · nenhuma'] }) });
      await mostra(
        main,
        ['Ninguém anotou nada neste mês', 'Isso não quer dizer que não teve lixo. A pergunta do fechamento leva um minuto.', 'Nenhum lote que vence nos próximos 2 dias deve sobrar.', 'Não vi nada se repetir nos últimos 30 dias.', 'Nenhuma mudança em teste na sua loja.', 'Nada anotado', 'A loja não preparou nada hoje pelas ordens.'],
        `${w}: ninguém anotou`,
      );
      await semOTrecho(main, 'R$', `${w}: sem anotação, nenhum valor em reais`);
      await conferir(page, `${w}: ninguém anotou`, page.locator('#lixo-titulo'), 'main');
      await tirar(page, w, 'ninguem-anotou', w < 700 ? 2300 : 1300);
      await irPara(main, 'Doações');
      await mostra(main, ['Nenhuma doação registrada nos últimos 90 dias.'], `${w}: nenhuma doação`);
      await conferir(page, `${w}: nenhuma doação`, page.locator('#doacoes-titulo'), 'main');
      await fim(t, `${w}: ninguém anotou`);

      await abrirEm({ S: servidor({ vence: R['vence · uma loja sem resposta'], mes: R['mes · com o motivo da alface'], vistas: { [chave(ALFACE)]: R['item · alface-c, com o motivo'] } }) });
      await mostra(main, ['Não consegui ver os lotes na Loja Norte.', 'Tentar de novo', 'Filé de frango marinado', 'Já sabem o motivo, até 11/07'], `${w}: uma loja sem resposta`);
      g = await abrirPainel(page, ver(main, ALFACE), ALFACE.nome, `${w}: o motivo já contado`, ['O que alguém já contou', 'A geladeira da entrada ficou sem gelar', 'Não aviso deste item até 11/07.']);
      ok(!(await botao(g, 'Já sei o motivo').count()), `${w}: com o motivo contado, não pergunta de novo`);
      await esc(page, g, null, `${w}: o motivo já contado`);
      await fim(t, `${w}: uma loja sem resposta`);
    });

    await parte(async () => {
      // nomes compridos e milhares
      await abrirEm({ S: servidor({ mes: GRANDE, vence: R['vence · grande'], sobra: R['sobra · grande'], doacoes: R['doacoes · grande'], pratos: { [doLote('Costela', R['vence · grande']).item]: R['pratos · grande'] }, lotes: {} }) });
      await mostra(main, ['O que sobrou hoje? Loja da Avenida das Palmeiras, esquina com a praça da estação', 'Anotado sem escolher o produto', 'Sem loja', '86.420 unidades', 'Lote COSTELA-2027-06-LOTE-00123', 'Guardado: 12.345,5 kg'], `${w}: a loja grande`);
      await conferir(page, `${w}: a loja grande`, page.locator('#lixo-titulo'), 'main');
      await tirar(page, w, 'grande', w < 700 ? 8200 : 3300);
      for (const nome of ['Molho', 'Costela', 'Hambúrguer']) {
        const l = doMes(nome, PALMEIRAS, GRANDE);
        g = await abrirPainel(page, ver(main, l, GRANDE.lojas), l.nome, `${w}: a gaveta de ${nome}`, ['Quando foi']);
        await tirar(page, w, `gaveta-grande-${nome.toLowerCase()}`, w < 700 ? 1900 : 1500);
        await esc(page, g, null, `${w}: a gaveta de ${nome}`);
      }
      const COSTELA = doLote('Costela', R['vence · grande']);
      d = await abrirPainel(page, doLoteNaTela(main, COSTELA, 'Usar primeiro', GRANDE.lojas), 'Usar primeiro', `${w}: usar primeiro, na grande`, ['lote COSTELA-2027-06-LOTE-00123, 12.345,5 kg']);
      await esc(page, d, null, `${w}: usar primeiro, na grande`);
      d = await abrirPainel(page, doLoteNaTela(main, COSTELA, 'Prato do dia', GRANDE.lojas), 'Prato do dia', `${w}: o prato do dia, na grande`, ['Dá para 9364 pratos de 1,25 kg.']);
      await tirar(page, w, 'prato-grande');
      await esc(page, d, null, `${w}: o prato do dia, na grande`);
      d = await abrirPainel(page, doLoteNaTela(main, COSTELA, 'Doar', GRANDE.lojas), 'Doar', `${w}: doar, na grande`, ['Costela bovina desossada']);
      await esc(page, d, null, `${w}: doar, na grande`);
      await irPara(main, 'Doações');
      await mostra(main, ['11.705,5 kg', 'R$ 736.275,95', 'Associação beneficente das cozinhas comunitárias da zona norte e do centro'], `${w}: as doações da loja grande`);
      await conferir(page, `${w}: as doações da loja grande`, page.locator('#doacoes-titulo'), 'main');
      await tirar(page, w, 'doacoes-grande', w < 700 ? 1500 : undefined);
      await fim(t, `${w}: a loja grande`);
    });

    await parte(async () => {
      // o gerente, só com a loja dele e sem valores; a cozinha, só com a pergunta, os registros e as doações
      await abrirEm({ S: visto('gerente') });
      await mostra(main, ['O que sobrou hoje?', '5 anotações', '4 vezes', '6 dias sem nenhuma anotação.', 'Molho da casa', 'Toda terça, 3 seguidas.'], `${w}: o mês, para o gerente`);
      await semOTrecho(main, 'R$', `${w}: o gerente sem valores não vê nenhum`);
      await semOTrecho(main, 'Loja Centro', `${w}: e só vê a loja dele`);
      await conferir(page, `${w}: o mês, para o gerente`, page.locator('#lixo-titulo'), 'main');
      await tirar(page, w, 'gerente', w < 700 ? 3600 : 1700);
      g = await abrirPainel(page, ver(main, MOLHO, R['mes · gerente'].lojas), MOLHO.nome, `${w}: a gaveta, para o gerente`, ['Sobra toda terça, há 3 semanas.']);
      await esc(page, g, null, `${w}: a gaveta, para o gerente`);
      await fim(t, `${w}: o gerente`);

      await abrirEm({ S: visto('cozinha'), espera: '#desperdicio-titulo' });
      await mostra(main, ['O que sobrou hoje?', '3 itens faltam.', 'Batata cortada', 'Registrar desperdício'], `${w}: a pergunta, para a cozinha`);
      ok((await nomesDasPartes(main)) === 'Registros|Doações', `${w}: a cozinha não tem a análise (${await nomesDasPartes(main)})`);
      ok(![MES, ITEM, VENCE].some((r) => vezes(S, r)), `${w}: e nada dela é pedido ao servidor`);
      await conferir(page, `${w}: a pergunta, para a cozinha`, page.locator('#desperdicio-titulo'), 'main');
      await tirar(page, w, 'cozinha', w < 700 ? 2900 : 1600);
      await fim(t, `${w}: a cozinha`);
    });
  }

  // ───────────────────────────────────────────── desligado, a tela é a de sempre ─────────────
  for (const [rotulo, mudou] of [
    ['com o recurso desligado', { modulos: {} }],
    ['sem resposta', { proximas: { [MODULOS]: [FALHA, FALHA, FALHA, FALHA] } }],
    ['com a análise e sem a pergunta', { modulos: { o_lixo: true } }],
  ])
    await parte(async () => {
      const t = await abrir(1280, { S: servidor(mudou), espera: '#desperdicio-titulo' });
      await dormir(400);
      ok(!(await partes(t.main).count()) && nadaDaPeca(t.S), `${rotulo}: o Desperdício de sempre, e nada da peça é pedido (${umaLinha(t.S.pedidos.join(', '), 200)})`);
      await semOTrecho(t.main, 'O que sobrou hoje?', `${rotulo}: sem a pergunta`);
      await semOTrecho(t.page.locator('body'), DE_DENTRO, `${rotulo}: nenhuma falha aparece`);
      await fim(t, rotulo);
    });
  await parte(async () => {
    // no computador do Regem na loja, pelo ajuste da empresa: a pergunta e a doação, sem a análise
    const t = await abrir(1280, { S: servidor({ modulos: { sobra_do_dia: true }, sobra: NA_HORA }), espera: '#desperdicio-titulo' });
    ok((await nomesDasPartes(t.main)) === 'Registros|Doações', 'na loja, a pergunta, os registros e as doações');
    await mostra(t.main, ['O que sobrou hoje? Loja Centro', '3 itens faltam.'], 'na loja, a pergunta aparece');
    await irPara(t.main, 'Doações');
    await mostra(t.main, ['Registrar doação', 'Banco de alimentos'], 'e a doação também');
    ok(![MES, VENCE, AJUSTES].some((r) => vezes(t.S, r)), 'sem pedir nada do que só a nuvem tem');
    await fim(t, 'na loja');
  });
  await parte(async () => {
    // sem a doação nos ajustes, a parte e o botão não existem
    const t = await abrir(1280, { S: servidor({ sobra: R['sobra · sem a doação'], vence: R['vence · sem a doação'] }) });
    ok((await nomesDasPartes(t.main)) === 'O que vai para o lixo|Registros', 'sem a doação, a parte dela não aparece');
    await mostra(t.main, ['Usar primeiro', 'Prato do dia'], 'as outras duas saídas continuam');
    ok(!(await doLoteNaTela(t.main, FRANGO, 'Doar').count()), 'e o lote não oferece doar');
    await fim(t, 'sem a doação');
  });
  await parte(async () => {
    // o endereço dos avisos abre a parte; a que a pessoa não tem abre a primeira dela
    let t = await abrir(1280, { caminho: '/operacao?aba=desperdicio&parte=doacoes', espera: '#doacoes-titulo' });
    await irPara(t.main, 'O que vai para o lixo');
    ok(await ate(() => t.page.url().endsWith('/operacao?aba=desperdicio&parte=lixo')), 'a parte escolhida fica no endereço');
    await fim(t, 'o endereço das doações');
    t = await abrir(1280, { S: visto('cozinha'), caminho: '/operacao?aba=desperdicio&parte=lixo', espera: '#desperdicio-titulo' });
    ok(!vezes(t.S, MES), 'a cozinha não abre a análise pelo endereço');
    await fim(t, 'o endereço da análise, para a cozinha');
  });

  // ───────────────────────────────────────────── cada leitura falha sozinha ─────────────
  await parte(async () => {
    const NAO_DEU = 'Não consegui somar o desperdício agora. O que foi anotado continua guardado.';
    const t = await abrir(1280, { S: servidor({ proximas: { [MES]: [FALHA], [SOBRA]: [FALHA] } }), espera: `text="${NAO_DEU}"` });
    const { page, main } = t;
    await mostra(main, ['Vence antes de ser usado', 'Vence amanhã. Tem 12 kg, e devem sobrar 4 kg.', 'Não consegui ler a pergunta do fim do dia agora. O que já foi anotado continua guardado.'], 'sem a soma do mês, o que vence hoje continua à vista');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'a falha de dentro não mostra a frase dela');
    const deNovo = botao(main, 'Tentar de novo');
    for (let faltam = 2; faltam > 0; faltam--) {
      await deNovo.first().click();
      await ate(async () => (await deNovo.count()) < faltam);
    }
    await mostra(main, ['O que sobrou hoje? Loja Centro', 'R$ 477,15'], 'tentar de novo traz as duas');
    await fim(t, 'a soma e a pergunta sem resposta');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [VENCE]: [FALHA] } }) });
    await mostra(t.main, ['Não consegui ver o que está para vencer agora. Os lotes estão em Estoque › Validades.', 'R$ 477,15', 'O que se repete'], 'sem os lotes, o resto da análise aparece');
    await semOTrecho(t.main, 'deve sobrar.', 'e a tela não diz que nada vence');
    await botao(quadro(t.main, 'Vence antes de ser usado'), 'Tentar de novo').click();
    await mostra(t.main, ['Lote F-20'], 'de novo, os lotes chegam');
    await fim(t, 'os lotes sem resposta');
  });
  await parte(async () => {
    // os filtros, e a releitura que falha guarda o que já estava
    const t = await abrir(1280);
    const { page, main, S } = t;
    const nalista = () => main.locator('table').getByRole('button', { name: /^Ver: / }).count();
    await situacao(main, /^Se repete/).click();
    ok(await ate(async () => (await nalista()) === 2), 'a situação "Se repete" deixa dois');
    await situacao(main, /^Todos/).click();
    await main.locator('#lixo-busca').fill('file norte');
    await mostra(main, ['Nada com esse filtro'], 'a busca que não acha nada diz');
    await botao(main, 'Limpar filtros').click();
    await main.locator('#lixo-busca').fill('batata');
    ok(await ate(async () => (await nalista()) === 2), 'a busca acha o item nas duas lojas');
    await main.locator('#lixo-busca').fill('');
    S.proximas[MES] = [FALHA];
    await doLoteNaTela(main, QUEIJO, 'Usar primeiro').click();
    await botao(painel(page, 'Usar primeiro'), 'Avisar a cozinha').click();
    await mostra(main, ['O que está abaixo é da leitura de antes.', 'R$ 477,15'], 'a releitura que falhou é dita, e a soma de antes continua');
    await fim(t, 'os filtros e a releitura');
  });

  // ───────────────────────────────────────────── testar, decidir e contar o motivo ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ depois: { [TESTAR]: [{ mes: R['mes · com o molho em teste'], vistas: { [chave(MOLHO)]: TESTE } }] } }) });
    const { page, main, S } = t;
    await ver(main, MOLHO).click();
    const g = painel(page, MOLHO.nome);
    await botao(g, 'Testar').click();
    const d = painel(page, 'Testar a mudança');
    const soltar = segurar(S, TESTAR);
    await botao(d, 'Testar por 3 semanas').click();
    ok(await desligado(d.getByRole('button', { name: 'Um instante…' })), 'enquanto guarda, o botão espera');
    await page.keyboard.press('Enter');
    await dormir(300);
    soltar();
    ok(await avisou(page, 'Mudança em teste. A lista do preparo já conta com ela.'), 'a mudança entra em teste');
    await foi(() => envios(S, TESTAR), [{ loja: MOLHO.loja, item: MOLHO.item, menos: 1.5 }], 'um envio só, com a loja, o item e quanto a gaveta propôs');
    await mostra(g, ['A mudança em teste', 'A partir de 15/06, 1,5 kg a menos nas terças.', 'A primeira data ainda não passou.'], 'a gaveta mostra a mudança');
    ok(!(await botao(g, 'Testar').count()) && !(await botao(g, 'Deixar assim: Molho da casa').count()), 'sem oferecer outra, nem "Deixar assim" antes da primeira data');
    await fim(t, 'testar a mudança');
  });
  await parte(async () => {
    // a conta mudou entre abrir e tocar: a de agora aparece, e o segundo toque leva a de agora
    const NOVO = { ...R['item · molho-n'], proposta: { ...R['item · molho-n'].proposta, menos: 2, dita: 'Fazer 2 kg a menos nas próximas 3 terças: 15/06, 22/06 e 29/06.' } };
    const t = await abrir(1280, { S: servidor({ proximas: { [TESTAR]: [R['recusa · a conta mudou'], FALHA] } }) });
    const { page, main, S } = t;
    await ver(main, MOLHO).click();
    await botao(painel(page, MOLHO.nome), 'Testar').click();
    const d = painel(page, 'Testar a mudança');
    S.vistas[chave(MOLHO)] = NOVO;
    await botao(d, 'Testar por 3 semanas').click();
    await mostra(d, ['A conta mudou desde que você abriu. Confira a de agora.', 'Fazer 2 kg a menos'], 'a conta velha é recusada, e a de agora entra no diálogo');
    await botao(d, 'Testar por 3 semanas').click();
    await mostra(d, ['Não consegui guardar o teste agora. Tente de novo.'], 'a falha de dentro, com a frase da tela');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'e sem a dela');
    await foi(() => envios(S, TESTAR).map((c) => c.menos), [1.5, 2], 'o segundo toque leva a conta de agora');
    await fim(t, 'a conta que mudou');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ depois: { [DECIDIR]: [{ mes: R['mes · o brownie ficou'] }, { mes: R['mes · o brownie voltou'] }] } }) });
    const { page, main, S } = t;
    const q = quadro(main, 'Valeu a mudança?');
    await botao(q, 'Deixar assim: Brownie').click();
    ok(await avisou(page, 'A quantidade menor ficou, neste dia da semana.'), 'a mudança fica');
    await mostra(q, ['Ficou. Desde 17/05'], 'e o quadro diz');
    await botao(q, 'Voltar como era: Brownie').click();
    ok(await avisou(page, 'Voltou como era.'), 'e volta');
    await mostra(q, ['Nenhuma mudança em teste nas suas lojas.'], 'o quadro esvazia');
    await foi(() => S.envios.filter((e) => e.rota === DECIDIR).map(({ id, corpo }) => ({ id, ...corpo })), [{ id: MUDANCA.id, fim: 'ficou', versao: 1 }, { id: MUDANCA.id, fim: 'voltou', versao: 2 }], 'com a mudança e a versão que a tela mostrava');
    await fim(t, 'deixar assim e voltar');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [DECIDIR]: [R['recusa · já decidida']] } }) });
    const { main, S } = t;
    const antes = vezes(S, MES);
    await botao(quadro(main, 'Valeu a mudança?'), 'Voltar como era: Brownie').click();
    ok(await avisou(t.page, 'Alguém já decidiu esta mudança. Atualize e confira como ficou.'), 'outra pessoa decidiu antes, e a tela diz');
    ok(await ate(() => vezes(S, MES) > antes), 'e relê');
    await fim(t, 'a mudança já decidida');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ depois: { [MOTIVO]: [{ mes: R['mes · com o motivo da alface'], vistas: { [chave(ALFACE)]: R['item · alface-c, com o motivo'] } }] } }) });
    const { page, main, S } = t;
    await ver(main, ALFACE).click();
    const g = painel(page, ALFACE.nome);
    await botao(g, 'Já sei o motivo').click();
    const d = painel(page, 'Já sei o motivo');
    ok(await desligado(botao(d, 'Salvar')), 'sem escrever, não salva');
    await d.getByLabel('O que aconteceu', { exact: true }).fill('  A geladeira da entrada ficou sem gelar ');
    await botao(d, 'Salvar').click();
    ok(await avisou(page, 'Anotado. Paro de avisar deste item até 11/07.'), 'o motivo é guardado, com a data');
    await foi(() => envios(S, MOTIVO), [{ loja: ALFACE.loja, item: ALFACE.item, texto: 'A geladeira da entrada ficou sem gelar' }], 'com a loja, o item e o texto sem os espaços de sobra');
    await mostra(g, ['O que alguém já contou'], 'e a gaveta mostra');
    await botao(g, 'Mudar o pedido').click();
    await mostra(main, ['Pedidos'], 'mudar o pedido leva a Estoque › Pedidos');
    ok(await sumiu(page.locator('#lixo-titulo')), 'saindo do Desperdício');
    await fim(t, 'já sei o motivo');
  });

  // ───────────────────────────────────────────── usar primeiro ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ depois: { [PRIMEIRO]: [{ vence: R['vence · a cozinha já sabe'] }, { vence: R['vence · presidente'] }] } }) });
    const { page, main, S } = t;
    await doLoteNaTela(main, FRANGO, 'Usar primeiro').click();
    await botao(painel(page, 'Usar primeiro'), 'Avisar a cozinha').click();
    ok(await avisou(page, 'A cozinha já sabe.'), 'a cozinha recebe o recado');
    await semAvisos(page);
    await doLoteNaTela(main, FRANGO, 'Voltar atrás').click();
    ok(await avisou(page, 'Voltou atrás. A lista do preparo volta a pedir o de sempre.'), 'e dá para voltar atrás');
    await semAvisos(page);
    // sem a marca de não preparar, e o produto que a loja não faz, em que ela nem aparece
    await doLoteNaTela(main, BATATA, 'Usar primeiro').click();
    let d = painel(page, 'Usar primeiro');
    await semOTrecho(d, 'No ritmo de hoje', 'sem saber o ritmo, o diálogo não diz quanto sobra');
    await d.getByRole('checkbox').uncheck();
    await botao(d, 'Avisar a cozinha').click();
    await sumiu(d);
    S.proximas[PRIMEIRO] = [gravada(R['primeiro · sem o recado'])];
    await doLoteNaTela(main, QUEIJO, 'Usar primeiro').click();
    d = painel(page, 'Usar primeiro');
    ok(!(await d.getByRole('checkbox').count()), 'o que a loja não prepara não pede para parar de preparar');
    await botao(d, 'Avisar a cozinha').click();
    ok(await avisou(page, 'Ficou marcado, mas o recado não chegou à tela da cozinha. Avise quem está lá.'), 'o recado que não chegou é dito, e não vira "a cozinha já sabe"');
    await foi(
      () => envios(S, PRIMEIRO),
      [[FRANGO, true, true], [FRANGO, false, false], [BATATA, false, true], [QUEIJO, false, true]].map(([l, naoPreparar, vale]) => ({ loja: l.loja, lote: l.id, naoPreparar, vale })),
      'os quatro envios, campo a campo',
    );
    await fim(t, 'usar primeiro');
  });

  // ───────────────────────────────────────────── a pergunta do fim do dia ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ sobra: NA_HORA, modulos: { sobra_do_dia: true } }), espera: '#desperdicio-titulo' });
    const { page, main, S } = t;
    const daBatata = daSobra(main, DA_BATATA);
    await quantoSobrou(main, DA_BATATA).fill('abc');
    ok((await desligado(botao(daBatata, 'Guardei com etiqueta'))) && (await quantoSobrou(main, DA_BATATA).getAttribute('aria-invalid')) === 'true', 'o que não é número não vai');
    await quantoSobrou(main, DA_BATATA).fill('3');
    const soltar = segurar(S, RESPONDER);
    await botao(daBatata, 'Guardei com etiqueta').click();
    ok(await desligado(botao(daSobra(main, DO_BURGER), 'Foi para o lixo')), 'enquanto anota um, os outros esperam');
    soltar();
    ok(await avisou(page, 'Anotado. Desconto da lista de amanhã, enquanto a etiqueta estiver valendo.'), 'o que foi guardado');
    await mostra(main, ['Guardado: 3 kg', '2 itens faltam.'], 'a linha mostra a resposta, e a conta do que falta anda');
    await semAvisos(page);
    const [itensAntes, registrosAntes] = [vezes(S, 'GET /estoque/itens'), vezes(S, REGISTROS)];
    await botao(daSobra(main, DO_BURGER), 'Foi para o lixo').click();
    ok(await avisou(page, 'Anotado, e baixado do estoque.'), 'o que foi para o lixo');
    ok(await ate(() => vezes(S, 'GET /estoque/itens') > itensAntes && vezes(S, REGISTROS) > registrosAntes), 'e o saldo e os registros são lidos de novo');
    await botao(daSobra(main, DO_BROWNIE), 'Não sobrou').click();
    await mostra(main, ['Hoje já foi respondido.'], 'respondidos os três, a pergunta fecha');
    await foi(
      () => envios(S, RESPONDER),
      [{ item: DA_BATATA.item, fim: 'guardado', quanto: 3 }, { item: DO_BURGER.item, fim: 'lixo', quanto: 10 }, { item: DO_BROWNIE.item, fim: 'nada' }].map((c) => ({ loja: CENTRO.id, dia: DIA, ...c })),
      'cada envio, campo a campo: o "não sobrou" vai sem quantidade',
    );
    // mudar o que foi guardado
    await botao(main, 'Ver o que foi anotado').click();
    await botao(main, 'Mudar: Batata cortada').click();
    await quantoSobrou(main, DA_BATATA).fill('2,5');
    await botao(daSobra(main, DA_BATATA), 'Guardei com etiqueta').click();
    await mostra(main, ['Guardado: 2,5 kg'], 'o guardado se corrige');
    // a outra loja, de uma vez
    await botao(main, 'Não sobrou nada').click();
    ok(await avisou(page, 'Anotado: não sobrou.'), '"não sobrou nada" também é um registro');
    await foi(() => envios(S, NADA), [{ loja: NORTE.id, dia: DIA }], 'com a loja e o dia da pergunta');
    await mostra(main, ['Hoje já foi respondido: não sobrou nada.'], 'e a pergunta da outra loja fecha');
    await botao(main, 'Registrar desperdício').click();
    ok(await painel(page, 'Registrar desperdício').isVisible(), 'e o registro de sempre continua onde estava');
    ok(!vezes(S, REGISTRAR), 'sem gravar nada por conta própria');
    await fim(t, 'a pergunta do fim do dia');
  });
  await parte(async () => {
    // o que outra pessoa já anotou, o dia que virou e a falha: a tela diz e relê
    const t = await abrir(1280, { S: servidor({ sobra: NA_HORA, modulos: { sobra_do_dia: true }, proximas: { [RESPONDER]: [R['recusa · já anotado'], 'queda', FALHA, R['recusa · o dia virou']] } }), espera: '#desperdicio-titulo' });
    const { page, main, S } = t;
    S.sobra = R['sobra · o hambúrguer no lixo'];
    await botao(daSobra(main, DO_BURGER), 'Guardei com etiqueta').click();
    await mostra(main, ['Hambúrguer de 150 g já foi anotado hoje. Para anotar mais, use "Registrar desperdício".', 'Foi para o lixo: 10 unidades'], 'o que outra pessoa anotou é dito, e a linha mostra a resposta dela');
    for (const [i, rotulo] of ['sem internet, a tela diz que pode tocar de novo', 'a falha de dentro, com a mesma frase'].entries()) {
      await botao(daSobra(main, DO_BROWNIE), 'Não sobrou').click();
      await ate(() => envios(S, RESPONDER).length === i + 2);
      await ate(() => botao(daSobra(main, DO_BROWNIE), 'Não sobrou').isEnabled());
      await mostra(main, ['Não consegui anotar agora. Tente de novo: o que já foi anotado não se repete.'], rotulo);
    }
    await semOTrecho(page.locator('body'), DE_DENTRO, 'e sem a dela');
    S.sobra = R['sobra · no dia seguinte'];
    await botao(daSobra(main, DO_BROWNIE), 'Não sobrou').click();
    await mostra(main, ['Sábado, 12/06.'], 'o dia virou: a pergunta passa a ser a do dia novo');
    ok(!(await daSobra(main, DO_BROWNIE).count()), 'e os itens de ontem saem');
    await fim(t, 'já anotado, falha e dia que virou');
  });
  await parte(async () => {
    // responder o resto de uma vez
    const t = await abrir(1280, { S: servidor({ sobra: R['sobra · a batata guardada'] }) });
    const { page, main } = t;
    await botao(main, 'Não sobrou mais nada').click();
    ok(await avisou(page, 'Anotado: não sobrou.'), 'com um respondido, o botão diz "mais nada"');
    await botao(main, 'Ver o que foi anotado').click();
    await mostra(main, ['Guardado: 3 kg', 'Não sobrou'], 'e o que já tinha resposta continua com ela');
    await fim(t, 'não sobrou mais nada');
  });

  // ───────────────────────────────────────────── a doação ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [DOAR]: ['queda', R['recusa · passa do lote']] }, depois: { [DOAR]: [{ vence: R['vence · depois da doação'] }] } }) });
    const { page, main, S } = t;
    await doLoteNaTela(main, FRANGO, 'Doar').click();
    const d = painel(page, 'Doar');
    const registrar = botao(d, 'Registrar a doação');
    await d.getByLabel('Quem levou', { exact: true }).fill(' Banco de alimentos ');
    await d.getByLabel('Está dentro da validade da etiqueta', { exact: true }).check();
    ok(await desligado(registrar), 'sem as duas confirmações, não registra');
    await d.getByLabel('Ficou guardado na temperatura certa', { exact: true }).check();
    await registrar.click();
    await mostra(d, ['Confira a internet e toque de novo: a mesma doação não entra duas vezes.'], 'sem resposta, a tela diz o que fazer');
    await registrar.click();
    await mostra(d, ['O lote tem menos do que isso. Confira a quantidade.'], 'passou do lote: a recusa é dita');
    await d.getByLabel('Quanto, em kg', { exact: true }).fill('3,9');
    await registrar.click();
    ok((await avisou(page, 'Doação registrada.')) && (await sumiu(d)), 'a doação entra, e a gaveta fecha');
    const mandados = envios(S, DOAR);
    await foi(
      mandados.map(({ chave: _, ...c }) => c),
      [4, 4, 3.9].map((quanto) => ({ loja: CENTRO.id, item: FRANGO.item, lote: FRANGO.id, quanto, quemLevou: 'Banco de alimentos', naValidade: true, naTemperatura: true })),
      'os três envios, campo a campo',
    );
    ok(mandados[0].chave === mandados[1].chave && mandados[1].chave !== mandados[2].chave, 'a que ficou sem resposta vai com a mesma chave; depois da recusa, é outra doação');
    await mostra(main, ['Tem 8,1 kg, e devem sobrar 0,1 kg.'], 'e o lote mostra o que restou');
    await fim(t, 'a doação por um lote');
  });
  await parte(async () => {
    // pelo produto: o lote, o que não tem lote e a leitura que falha
    const t = await abrir(1280, { S: servidor({ proximas: { [LOTES]: [FALHA] } }), caminho: '/operacao?aba=desperdicio&parte=doacoes', espera: '#doacoes-titulo' });
    const { page, main, S } = t;
    await main.locator('#doacoes-busca').fill('apoio');
    ok(await ate(async () => (await main.locator('table tbody tr').count()) === 1), 'a busca acha por quem levou');
    await main.locator('#doacoes-busca').fill('');
    await botao(main, 'Registrar doação').click();
    const d = painel(page, 'Doar');
    await d.getByLabel('Loja', { exact: true }).selectOption(CENTRO.id);
    const item = d.getByLabel('O que foi doado', { exact: true });
    ok(!(await item.locator('option').allTextContents()).includes('Farinha da Norte'), 'o produto que é só da outra loja não aparece');
    await item.selectOption(FRANGO.item);
    await mostra(d, ['Não consegui ler os lotes deste produto agora.'], 'sem os lotes, a tela diz');
    await d.getByLabel('Quanto', { exact: true }).fill('2');
    await d.getByLabel('Quem levou', { exact: true }).fill('Banco de alimentos');
    for (const nome of ['Está dentro da validade da etiqueta', 'Ficou guardado na temperatura certa']) await d.getByLabel(nome, { exact: true }).check();
    ok(await desligado(botao(d, 'Registrar a doação')), 'e não registra sem saber de qual lote saiu');
    await botao(d, 'Tentar de novo').click();
    await mostra(d, ['Lote F-20, até 12/06. Restam 12 kg.'], 'de novo, o lote aparece');
    await d.getByLabel('Loja', { exact: true }).selectOption(NORTE.id);
    await item.selectOption(daPergunta('Cebola').item);
    ok(await ate(() => botao(d, 'Registrar a doação').isEnabled()), 'o produto sem nenhum lote também se doa');
    await botao(d, 'Registrar a doação').click();
    ok(await avisou(page, 'Doação registrada.'), 'a doação sem lote entra');
    await foi(() => envios(S, DOAR).map(({ chave: _, ...c }) => c), [{ loja: NORTE.id, item: daPergunta('Cebola').item, quanto: 2, quemLevou: 'Banco de alimentos', naValidade: true, naTemperatura: true }], 'sem o lote no corpo');
    ok(await ate(() => vezes(S, DOACOES) > 1), 'e a lista é lida de novo');
    await fim(t, 'a doação pelo produto');
  });
}
