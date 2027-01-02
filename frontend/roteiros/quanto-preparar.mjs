// Roteiro de tela — QUANTO PREPARAR (mig 653 — `mockups/regem-quanto-preparar.html`, QP-1 a QP-7): Tarefas › Pedidos de produção, com as
// partes "Preparo de hoje", "Previsto e real" e "Ajustes". As respostas são as do servidor (`quanto-preparar-simulada.mjs`). O dia do desenho
// é sexta, 11/06/2027.
//
//  • Em cada largura, com CADA peça ABERTA: a lista do desenho, as ordens para abrir, a gaveta da conta e a do acerto, a quantidade da pessoa,
//    o que já tem, a data para contar, o freezer, o previsto com o real, o que houve num dia, os ajustes com a barra e o "Sair sem salvar?", a
//    loja que acabou de começar, a fechada, a sem item, a que não respondeu, a de nomes compridos e milhares, a do gerente e a da cozinha — sem
//    barra para o lado, nada fora da janela, nenhum texto vazando nem esmagado.
//  • Numa largura: com o recurso desligado, sem resposta ou para quem não vê, Pedidos de produção é a de sempre; o corpo de cada envio, campo a
//    campo (V100, V158); dois toques, um envio, e a resposta que se perdeu repetida igual (V149); a lista que mudou, com a de agora e o que a
//    pessoa já escreveu (V64, V141); a ordem que não abriu, por nome (V39); o item que só mostra, sem ordem pela lista; a falha de dentro sem a
//    frase dela (V37); e só o ajuste que mudou indo à porta (V16).
import { umaLinha } from './comum.mjs';
import { comOFoco } from './cozinha.mjs';
import { alerta, ate, avisou, botao, dormir, focoEm, painel, PAINEIS, semAvisos, sumiu } from './medidas.mjs';
import {
  ABRIR, ABRIR_UMA, AJUSTES, AJUSTES_DO_LIXO, CENTRO, comOsAjustes, daLista, DESFAZER, DIA, DO_LIXO, envios, ITEM, LIGADO, LISTA, MUDAR, NORTE, ordemDe, ordensDe, ORDENS, palco, PREVISTO, R, SALVAR, SALVAR_O_LIXO,
  segurar, servidor, TEM, tocar, vezes, visto,
} from './quanto-preparar-simulada.mjs';

const DESENHO = R['lista · presidente'];
const GRANDE = R['lista · grande'];
const FALHA = R['falha · de dentro'];
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;
const [BURGER, CEBOLA, BROWNIE, COSTELA] = ['Hambúrguer', 'Cebola', 'Brownie', 'Costela'].map((n) => daLista(n, CENTRO));
const BROWNIE_NORTE = daLista('Brownie', NORTE);
const [, PALMEIRAS] = GRANDE.lojas;
const [BURGER_G, MOLHO_G, FEIJAO_G] = [daLista('Hambúrguer', PALMEIRAS, GRANDE), daLista('Molho', GRANDE.lojas[0], GRANDE), daLista('Feijão', PALMEIRAS, GRANDE)];
const CARNE = CENTRO.freezer.find((f) => f.nome === 'Carne moída');

const naLoja = (l, lista = DESENHO) => `${l.nome}, ${lista.lojas.find((x) => x.id === l.loja).nome}`;
const chave = (l) => `${l.item}|${l.loja}`;
/** O que a tela manda ao abrir as ordens de uma lista: a conta de cada uma e a quantidade, que a pessoa pode ter mudado. */
const doToque = (lista, { fora = [], mudou = {} } = {}) => ({
  itens: lista.itens.filter((i) => i.situacao === 'abrir' && !fora.includes(chave(i))).map((i) => ({ loja: i.loja, item: i.item, fazer: i.fazer, quantidade: mudou[chave(i)] ?? i.fazer })),
});
const gravada = (corpo) => ({ status: 200, corpo });

export default async function roteiroDoPreparo({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });
  const partes = (main) => main.locator('[aria-label="Partes de Ordens de produção"] button');
  const irPara = (main, nome) => tocar(partes(main).filter({ hasText: new RegExp(`^${nome}`) }));
  const verAConta = (main, l, lista) => botao(main, `Ver a conta: ${naLoja(l, lista)}`);
  const quanto = (d, l, em, lista) => d.getByRole('textbox', { name: `Quanto fazer de ${naLoja(l, lista)}, em ${em}`, exact: true });
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const linhas = (main, acao = 'Ver a conta') => main.getByRole('button', { name: new RegExp(`^${acao}: `) });
  /** O diálogo da quantidade tem o nome do item, como a gaveta de baixo: é o que pergunta o motivo. */
  const aQuantidade = (page, nome) => painel(page, nome).filter({ has: page.getByLabel('Por quê', { exact: true }) });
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
  await foi(ordensDe({ lista: DESENHO }, doToque(DESENHO)), R['ordens · abertas'], 'abrir as ordens aqui dá o mesmo que o servidor gravou');
  await foi(ordemDe({ lista: DESENHO }, { loja: BROWNIE_NORTE.loja, item: BROWNIE_NORTE.item, quantidade: 16, motivo: 'Grupo ou excursão', soHoje: true }), R['ordem · o brownie'], 'e abrir uma, também');
  await foi({ valores: comOsAjustes(R['ajustes · presidente'], { folga: 15, prontaAs: '11:00' }).valores }, R['ajustes · salvos'], 'gravar os ajustes, também');
  await foi({ valores: comOsAjustes(DO_LIXO['ajustes · presidente'], { diasAntes: 3, naLoja: true }).valores }, DO_LIXO['ajustes · salvos'], 'e os do lixo');
  ok(!/R\$|custoUnitario|valorTotal/.test(JSON.stringify(R)), 'nenhuma resposta leva valor em reais');
  ok(R['lista · gerente'].lojas.length === 1 && R['lista · gerente'].itens.every((i) => i.loja === NORTE.id), 'o gerente só recebe a loja dele');

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t, page, main, S, g, d;
    const abrirEm = async (opcoes) => {
      t = await abrir(w, opcoes);
      ({ page, main, S } = t);
    };
    await parte(async () => {
      // o preparo de hoje, do desenho
      await abrirEm();
      await mostra(
        main,
        [
          '2 lojas, sexta, 11/06', '7 ordens para abrir', 'A primeira começa às 16:15: Hambúrguer de 150 g, Loja Centro.', 'Abrir as 7', 'O que pesa hoje', 'É sexta', 'Olho as últimas 8. Sem feriado, festa nem chuva, valem 5.',
          'Loja Centro: vende 10% a menos nesses dias. Medi 11 vezes. Loja Norte: vende 8% a mais nesses dias. Medi 11 vezes.', 'Amanhã, Dia dos Namorados', 'só vi 1, e preciso de 3. Naquele dia, a loja vendeu 31% a mais.', 'Contar mesmo assim',
          'Tirar do freezer, para amanhã', '11 pacotes de 2 kg. Já descongelado: 3 kg.', 'Até as 22:00, para a geladeira. Nunca em cima da pia.', 'O que preparar', '115 unidades', 'Pronto às 17:30', 'Já tem 12 unidades', 'Falta abrir', 'Só mostra',
          'Não sei', 'Na sexta, 04/06, saíram 7,3 kg', 'Já tem pronto', 'Ordem aberta',
        ],
        `${w}: o preparo de hoje`,
      );
      await listaNumaFormaSo(main, 'O que preparar hoje', `${w}: o preparo`, w);
      await conferir(page, `${w}: o preparo de hoje`, page.locator('#preparo-titulo'), 'main');
      await tirar(page, w, 'preparo', w < 700 ? 5600 : 2100);

      // as ordens para abrir
      d = await abrirPainel(page, botao(main, 'Abrir as 7'), 'Abrir as ordens', `${w}: abrir as ordens`, ['Hambúrguer de 150 g, Loja Centro', 'Começa às 16:15', 'Vão para a parte "Ordens". Quem faz é quem está na escala.', 'Abrir 7 ordens']);
      ok((await d.getByRole('checkbox').count()) === 7 && (await quanto(d, BURGER, 'unidades').inputValue()) === '115' && (await quanto(d, CEBOLA, 'kg').inputValue()) === '4,5', `${w}: as sete marcadas, com a quantidade da conta`);
      await tirar(page, w, 'abrir', w < 700 ? 1100 : 1000);
      await esc(page, d, null, `${w}: abrir as ordens`);
      ok(await comOFoco(botao(main, 'Abrir as 7')), `${w}: sem abrir, o cursor volta para o botão`);

      // a conta de um item, a quantidade da pessoa, o que já tem e o acerto
      g = await abrirPainel(page, verAConta(main, BURGER), BURGER.nome, `${w}: a conta`, [
        'Fazer 115 unidades', 'Começa às 16:15, para ficar pronto às 17:30.', 'A média das sextas', '5 dias parecidos', '134 unidades', 'A loja vende 10% a menos. Medi 11 vezes', '−14 unidades', 'Folga de 5%', 'Se sobrar, custa caro', 'De 5 em 5 unidades',
        'Sextas que contaram', 'Acabou às 21:40, com 108 unidades', 'Em 14/05, até as 21:40 costuma sair 88% do dia. Completei o resto.', 'De fora: 28/05 (Emenda do feriado), 30/04 (Tinha previsão de chuva) e 23/04 (São Jorge).', 'Quem usa', 'Duplo da Praça',
        'Demora para ficar pronta', '1 hora e 12 minutos para esta quantidade. Medi em 3 ordens.', 'A folga', 'A sugerida é 5%, pela validade e pelo custo.', 'Nos últimos 60 dias, 10%. Repetir a semana passada erra 14%.',
      ]);
      await tirar(page, w, 'conta', w < 700 ? 2500 : 2000);
      d = await abrirPainel(page, botao(g, 'Mudar a quantidade'), BURGER.nome, `${w}: a quantidade`, ['Quanto fazer, em unidades', 'A conta diz 115 unidades. Na sexta, 04/06, saíram 149 unidades.', 'É só hoje', 'Se for só hoje, este dia não entra na conta das próximas sextas.'], aQuantidade);
      await tirar(page, w, 'quantidade');
      await esc(page, d, g, `${w}: a quantidade`);
      d = await abrirPainel(page, botao(g, 'O que já tem'), 'O que já tem pronto', `${w}: o que já tem`, ['Hambúrguer de 150 g, em unidades', 'Só o que está dentro da validade da etiqueta. O que venceu vai para o lixo.']);
      await esc(page, d, g, `${w}: o que já tem`);
      d = await abrirPainel(page, botao(g, 'Abrir a ordem'), 'Abrir a ordem', `${w}: a ordem de um item`, ['Hambúrguer de 150 g: 115 unidades, às 16:15.', 'Vai para a parte "Ordens".']);
      await esc(page, d, g, `${w}: a ordem de um item`);
      await tocar(botao(g, 'Ver o previsto e o real'));
      await mostra(g, ['Oferece a ordem', 'Errou menos que repetir a semana passada nos 60 dias refeitos e nos 14 ao vivo.', 'Os dois erros', 'Os últimos 7 dias', 'Quinta, 10/06', 'Previ 103 unidades, e a loja precisou de 142 unidades.', '+28%'], `${w}: o acerto do item`);
      await conferir(page, `${w}: o acerto do item`, botao(g, 'Ver a conta de hoje'));
      await esc(page, g, null, `${w}: a gaveta do item`);

      // o item que só mostra, o que ainda não dá e o que já tem ordem
      for (const [l, trechos] of [
        [BROWNIE_NORTE, ['Só mostro', 'Neste item, repetir a semana passada erra menos do que esta conta. Decida você.', 'A sexta passada', 'Saíram 17 unidades. Neste item, é o número que menos erra.', 'Abrir uma ordem']],
        [COSTELA, ['Ainda não dá', 'A primeira saída que vi foi em 31/05. Preciso de 3 sextas sem feriado, festa nem chuva, e só vi 1.', 'O que eu tenho', 'Um dia só não é conta.']],
        [daLista('Batata', CENTRO), ['Foi aberta às', 'São 24 kg, a partir das 16:45.', 'Nas ordens de hoje', 'Ir para as ordens']],
      ]) {
        g = await abrirPainel(page, verAConta(main, l), l.nome, `${w}: ${naLoja(l)}`, trechos);
        ok(!(await botao(g, 'Abrir a ordem').count()), `${w}: ${naLoja(l)}: sem a ordem pela conta`);
        await esc(page, g, null, `${w}: ${naLoja(l)}`);
      }

      // a data que a loja viveu uma vez, e o que já descongelou
      d = await abrirPainel(page, botao(main, 'Contar mesmo assim').first(), 'Contar Dia dos Namorados?', `${w}: contar a data`, [
        'Naquele dia, a loja vendeu 31% a mais, e é isso que passa a valer para amanhã. Hambúrguer de 150 g, Loja Centro: de 153 unidades para 200 unidades.', 'Foi uma vez só. Pode ser acaso, e a escolha é sua.', 'Vale só para Loja Centro.',
      ]);
      await tirar(page, w, 'data');
      await esc(page, d, null, `${w}: contar a data`);
      d = await abrirPainel(page, botao(main, 'O que já tem: Carne moída, Loja Centro'), 'O que já está descongelado', `${w}: o descongelado`, ['Carne moída, em kg', 'Apagar o que foi dito']);
      await esc(page, d, null, `${w}: o descongelado`);

      // o previsto com o real
      await irPara(main, 'Previsto e real');
      await mostra(
        main,
        [
          'Errei até 10% em 5 de 12 itens. Fugiram da conta:', 'Batata cortada, Loja Centro', '+14%', 'Previ 15,8 kg, e a loja precisou de 18,3 kg. Acabou às 22:20.', 'E mais 3 itens. Veja cada um na lista abaixo.', 'Nos últimos 60 dias', 'Esta conta', '10%',
          'Repetir a semana passada', '13%', 'É o erro médio. A conta erra menos em 11 de 12 itens. Cada dia foi refeito só com o que se sabia na véspera.', 'Os dias em que mais errei', 'Domingo, 09/05, Loja Centro', 'Dia das Mães', 'Item por item',
          'Oferece a ordem', 'Em teste', 'Até 17/06', 'Ainda não medi', 'A primeira saída que vi foi em 31/05',
        ],
        `${w}: o previsto e o real`,
      );
      await listaNumaFormaSo(main, 'O erro da conta e o erro de repetir', `${w}: o acerto`, w);
      await conferir(page, `${w}: o previsto e o real`, page.locator('#acerto-titulo'), 'main');
      await tirar(page, w, 'previsto', w < 700 ? 5200 : 2100);
      d = await abrirPainel(page, botao(main, 'Contar o que houve'), 'O que houve ontem?', `${w}: o que houve ontem`, ['Loja', 'Festa ou show perto', 'Promoção', 'Faltou outro produto', 'A venda foi para este.', 'Com o motivo, este dia não atrapalha a conta das próximas quintas.']);
      await d.getByRole('radio', { name: /^Acabou antes de fechar/ }).check();
      await mostra(d, ['O que acabou', 'A que horas', 'Com a hora, a conta completa o que faltou vender naquele dia.'], `${w}: o que acabou pede o item e a hora`);
      await conferir(page, `${w}: o que acabou`, d);
      await tirar(page, w, 'o-que-houve', w < 700 ? 1000 : undefined);
      await esc(page, d, null, `${w}: o que houve ontem`);
      g = await abrirPainel(page, botao(main, `Abrir: ${naLoja(BROWNIE_NORTE)}`), 'Brownie', `${w}: o acerto que só mostra`, [
        'Repetir a semana passada errou menos. Por isso não ofereço a ordem.', 'Por que ela erra aqui', 'Este item vem crescendo: perto de 12/04 saíam 12 unidades por dia, e agora saem 15 unidades. A média de 8 semanas fica para trás.',
        'Olhando só 4 semanas, ela erraria 12%. Melhora, e ainda perde.', 'Por dia, a conta erra',
      ]);
      await tirar(page, w, 'acerto', w < 700 ? 1500 : 1300);
      await esc(page, g, null, `${w}: o acerto que só mostra`);

      // os ajustes, com a barra e a pergunta antes de sair
      await irPara(main, 'Ajustes');
      await mostra(main, ['Pronta às', 'Contar com a chuva e as datas', 'De cada item', 'Mostrar o que tirar do freezer', 'O tamanho do pacote congelado', 'Carne moída, Loja Centro', 'O lixo', 'Perguntar no fechamento o que sobrou', 'Avisar o que vence antes de ser usado', 'Oferecer a doação', 'Também no computador do Regem na loja', 'Quem recebe', 'O gerente de cada loja', 'Aviso por aviso, você escolhe em Mister › Avisos e relatórios.', 'O que não muda', 'Sempre uma pessoa', 'Ele diz "ainda não dá"'], `${w}: os ajustes`);
      await main.locator('#preparo-ajustes-folga').selectOption('15');
      await mostra(main, ['1 alteração ainda não salva', 'Salvar alterações'], `${w}: a barra dos ajustes`);
      await conferir(page, `${w}: os ajustes com a barra`, botao(main, 'Salvar alterações'), 'main');
      await tirar(page, w, 'ajustes', w < 700 ? 2600 : 1500);
      await irPara(main, 'Ordens');
      d = alerta(page, 'Sair sem salvar?');
      await conferir(page, `${w}: a pergunta antes de sair`, d);
      await esc(page, d, null, `${w}: a pergunta antes de sair`);
      ok((await main.locator('#preparo-ajustes-folga').inputValue()) === '15', `${w}: ficou, com o que estava por salvar`);
      await fim(t, `${w}: a loja do desenho`);
    });

    await parte(async () => {
      // a loja que acabou de começar, a fechada, a sem item, a que não respondeu e o dia com tudo aberto
      await abrirEm({ S: servidor({ lista: R['lista · loja nova'], previsto: R['previsto · loja nova'] }) });
      await mostra(
        main,
        ['Hoje ainda não dá', 'Comecei a contar nesta loja em 31/05, e preciso de 3 sextas sem feriado, festa nem chuva. Só vi 1.', 'O que já sei desta loja', 'Segundas', 'Vi 2. Vale a partir de 21/06.', 'Falta 1', 'Faltam 2', 'Na sexta, 04/06, saíram 67 unidades', 'Não sei'],
        `${w}: a loja nova`,
      );
      await conferir(page, `${w}: a loja nova`, page.locator('#preparo-titulo'), 'main');
      await tirar(page, w, 'loja-nova', w < 700 ? 1900 : undefined);
      const DA_NOVA = R['item · loja nova'].linha;
      g = await abrirPainel(page, botao(main, `Ver a conta: ${DA_NOVA.nome}`), DA_NOVA.nome, `${w}: o item da loja nova`, ['Ainda não dá', 'Ainda não medi. Preciso de 3 ordens deste item iniciadas e concluídas na tela.', 'Na sexta, 04/06, saíram 67 unidades.']);
      await esc(page, g, null, `${w}: o item da loja nova`);
      await irPara(main, 'Previsto e real');
      await mostra(main, ['Ontem não deu para comparar', 'Ainda não dá para dizer. Preciso de 14 dias medidos de pelo menos um item.', 'Ainda não medi'], `${w}: a loja nova, no previsto`);
      await conferir(page, `${w}: a loja nova, no previsto`, page.locator('#acerto-titulo'), 'main');
      await fim(t, `${w}: a loja nova`);

      for (const [nome, lista, espera, trechos, nada] of [
        ['fechada hoje', 'lista · fechada hoje', 'text="Loja Sul: nada para preparar hoje"', ['Os horários dizem que a loja não abre hoje.'], 'ordens para abrir'],
        ['sem item', 'lista · nenhum item', 'text="Nenhum item para preparar ainda"', ['Feito na loja', 'Estoque › Produtos'], 'O que preparar'],
        ['uma loja sem resposta', 'lista · uma loja sem resposta', '#preparo-titulo', ['Não consegui fazer a conta de hoje na Loja Norte. As ordens que já estão abertas continuam valendo.', 'Tentar de novo', 'O que preparar'], ', Loja Norte'],
        ['tudo aberto', 'lista · com as ordens', '#preparo-titulo', ['Ordem aberta', '115 unidades'], 'para abrir'],
        ['sem a chuva e as datas', 'lista · sem chuva, datas e freezer', '#preparo-titulo', ['Os ajustes não contam com elas. O dia de feriado ou festa segue fora da média.', 'Sem feriado nem festa, valem 6.'], 'Contar mesmo assim'],
      ]) {
        await abrirEm({ S: servidor({ lista: R[lista] }), espera });
        await mostra(main, trechos, `${w}: ${nome}`);
        await semOTrecho(main, nada, `${w}: ${nome}, sem "${nada}"`);
        await conferir(page, `${w}: ${nome}`, page.locator(espera).first(), 'main');
        await tirar(page, w, nome.replace(/ /g, '-'));
        await fim(t, `${w}: ${nome}`);
      }
    });

    await parte(async () => {
      // nomes compridos e milhares
      await abrirEm({ S: servidor({ lista: GRANDE, previsto: R['previsto · grande'], ajustes: R['ajustes · grande'] }) });
      await mostra(
        main,
        ['Hoje, Festival de inverno na praça central, com show de encerramento', '95.070 unidades', '13.580,5 kg', 'A receita rende noutra unidade', 'Loja da Avenida das Palmeiras, esquina com a praça da estação', '1.350 pacotes de 12,5 kg.', '16.875 kg'],
        `${w}: a loja grande`,
      );
      await conferir(page, `${w}: a loja grande`, page.locator('#preparo-titulo'), 'main');
      await tirar(page, w, 'grande', w < 700 ? 5200 : 2300);
      d = await abrirPainel(page, botao(main, 'Abrir as 4'), 'Abrir as ordens', `${w}: as ordens da loja grande`, [naLoja(BURGER_G, GRANDE), 'Abrir 4 ordens']);
      await tirar(page, w, 'abrir-grande', w < 700 ? 1100 : undefined);
      await esc(page, d, null, `${w}: as ordens da loja grande`);
      for (const [l, trechos] of [
        [BURGER_G, ['Fazer 95.070 unidades', 'De 10 em 10 unidades', 'O que já tem pronto', 'Não sei. Se tiver, diga em "O que já tem"']],
        [MOLHO_G, ['Fazer 13.580,5 kg', 'Diga abaixo até que horas precisa ficar pronto.']],
        [FEIJAO_G, ['Só mostro', 'A receita rende em porções, e o estoque deste item é em kg. Abra a ordem em "Ordens", no botão "Nova ordem".', 'Ir para as ordens']],
      ]) {
        g = await abrirPainel(page, verAConta(main, l, GRANDE), l.nome, `${w}: a conta de ${l.nome.split(' ')[0]}`, trechos);
        if (l === BURGER_G) await tirar(page, w, 'conta-grande', w < 700 ? 2500 : 2000);
        await esc(page, g, null, `${w}: a conta de ${l.nome.split(' ')[0]}`);
      }
      await irPara(main, 'Previsto e real');
      await mostra(main, ['Previ 86.420 unidades, e a loja precisou de 77.778 unidades.', 'E mais 2 itens.', 'Sem motivo anotado', 'Contar o que houve'], `${w}: o previsto da loja grande`);
      await conferir(page, `${w}: o previsto da loja grande`, page.locator('#acerto-titulo'), 'main');
      await tirar(page, w, 'previsto-grande', w < 700 ? 4200 : 1900);
      d = await abrirPainel(page, main.getByRole('button', { name: /^Contar o que houve: Domingo, 23\/05, Loja da Avenida/ }), 'O que houve no domingo, 23/05?', `${w}: o que houve num domingo`, ['Festa ou show perto', 'dos próximos domingos.']);
      await esc(page, d, null, `${w}: o que houve num domingo`);
      await irPara(main, 'Ajustes');
      await mostra(main, ['Costela bovina desossada e congelada, em peças inteiras de fornecedor certificado, Loja da Avenida das Palmeiras, esquina com a praça da estação'], `${w}: os ajustes da loja grande`);
      await conferir(page, `${w}: os ajustes da loja grande`, page.locator('#preparo-ajustes-titulo'), 'main');
      await fim(t, `${w}: a loja grande`);
    });

    await parte(async () => {
      // o gerente e a cozinha, cada um com a loja dele
      for (const quem of ['gerente', 'cozinha']) {
        await abrirEm({ S: visto(quem) });
        await mostra(main, ['Loja Norte, sexta, 11/06', '4 ordens para abrir', 'A primeira começa às 16:15: Molho da casa.', 'Vende 8% a mais nesses dias. Medi 11 vezes.'], `${w}: a lista, para ${quem}`);
        await semOTrecho(main, 'Loja Centro', `${w}: ${quem} só vê a loja em que está`);
        await conferir(page, `${w}: a lista, para ${quem}`, page.locator('#preparo-titulo'), 'main');
        await tirar(page, w, quem);
        const gestao = quem === 'gerente';
        ok((await botao(main, 'Contar mesmo assim').count()) === (gestao ? 1 : 0), `${w}: ${quem} ${gestao ? '' : 'não '}decide contar a data`);
        g = await abrirPainel(page, botao(main, 'Ver a conta: Molho da casa'), 'Molho da casa', `${w}: a conta, para ${quem}`, ['Fazer 7 kg']);
        await mostra(g, [gestao ? 'Até que horas precisa ficar pronto' : 'Precisa ficar pronto às 17:00.'], `${w}: ${quem} ${gestao ? 'diz' : 'vê'} a hora de ficar pronto`);
        ok(!(await botao(g, 'Salvar: Folga deste item, em %').count()), `${w}: ${quem} não muda a folga`);
        await esc(page, g, null, `${w}: a conta, para ${quem}`);
        await irPara(main, 'Previsto e real');
        await mostra(main, ['Errei até 10% em 5 de 6 itens.'], `${w}: o previsto, para ${quem}`);
        ok((await botao(main, 'Contar o que houve').count()) === (gestao ? 1 : 0), `${w}: ${quem} ${gestao ? '' : 'não '}conta o que houve`);
        ok((await partes(main).filter({ hasText: 'Ajustes' }).count()) === (gestao ? 1 : 0), `${w}: ${quem} ${gestao ? '' : 'não '}tem os ajustes`);
        if (gestao) {
          await irPara(main, 'Ajustes');
          await mostra(main, ['Estes ajustes são do presidente', 'Você usa a lista, muda as quantidades, conta o que houve em cada dia e anota o que sobrou.'], `${w}: os ajustes, para o gerente`);
          await conferir(page, `${w}: os ajustes, para o gerente`, main.getByText('Estes ajustes são do presidente'), 'main');
        }
        await fim(t, `${w}: ${quem}`);
      }
    });
  }

  // ───────────────────────────────────────────── desligado, a tela é a de sempre ─────────────
  for (const [rotulo, mudou, pergunta] of [
    ['com o recurso desligado', { ligado: R.desligado }, true],
    ['com a resposta fora do formato', { ligado: [] }, true],
    ['sem resposta', { proximas: { [LIGADO]: [FALHA] } }, true],
    ['para quem não vê Pedidos de produção', { quem: 'deFora' }, false],
  ])
    await parte(async () => {
      const t = await abrir(1280, { S: servidor(mudou), espera: '#ordens-titulo' });
      await dormir(400);
      ok((await partes(t.main).allTextContents()).map((x) => x.replace(/[\d\s]+$/, '')).join('|') === 'Ordens|Quadro|Relatório', `${rotulo}: as três partes de sempre`);
      ok(![LISTA, ITEM, PREVISTO, AJUSTES].some((r) => vezes(t.S, r)) && vezes(t.S, LIGADO) === (pergunta ? 1 : 0), `${rotulo}: nada do preparo é pedido ao servidor`);
      await semOTrecho(t.page.locator('body'), DE_DENTRO, `${rotulo}: nenhuma falha aparece`);
      await fim(t, rotulo);
    });
  await parte(async () => {
    // desligado, a falha das ordens toma a página inteira, como sempre
    const t = await abrir(1280, { S: servidor({ ligado: R.desligado, proximas: { [ORDENS]: [FALHA, FALHA, FALHA, FALHA] } }), espera: 'main >> text="Tentar de novo"' });
    ok(!(await partes(t.main).count()), 'desligado, sem as ordens a página é só a falha');
    await fim(t, 'a falha das ordens, desligado');
  });
  await parte(async () => {
    const t = await abrir(1280, { caminho: '/ordens-producao', espera: '#ordens-titulo' });
    const { main, S } = t;
    ok(await ate(async () => (await partes(main).allTextContents()).map((x) => x.replace(/[\d\s]+$/, '')).join('|') === 'Preparo de hoje|Ordens|Quadro|Relatório|Previsto e real|Ajustes'), 'ligado, as três partes novas entram em volta das de sempre');
    ok(!vezes(S, LISTA) && !vezes(S, PREVISTO), 'e a conta só é pedida quando a parte é aberta');
    await irPara(main, 'Preparo de hoje');
    await mostra(main, ['7 ordens para abrir'], 'a parte aberta pelo toque');
    await fim(t, 'a página ligada');
  });
  await parte(async () => {
    // as ordens que não leram não escondem o preparo
    const t = await abrir(1280, { S: servidor({ proximas: { [ORDENS]: [FALHA, FALHA, FALHA, FALHA] } }) });
    await mostra(t.main, ['7 ordens para abrir'], 'sem as ordens, o preparo aparece');
    await irPara(t.main, 'Ordens');
    await mostra(t.main, ['Tentar de novo'], 'e a parte "Ordens" diz que não leu');
    await fim(t, 'a falha das ordens, ligado');
  });

  // ───────────────────────────────────────────── a falha, a releitura e os filtros ─────────────
  await parte(async () => {
    const NAO_DEU = 'Não consegui fazer a conta de hoje. As ordens que já estão abertas continuam valendo.';
    const t = await abrir(1280, { S: servidor({ proximas: { [LISTA]: [FALHA] } }), espera: `text="${NAO_DEU}"` });
    const { page, main, S } = t;
    await semOTrecho(page.locator('body'), DE_DENTRO, 'a falha de dentro não mostra a frase dela');
    ok(!(await main.locator('#preparo-titulo').count()), 'a conta que não veio não aparece vazia');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['7 ordens para abrir'], 'tentar de novo traz a conta');

    await situacao(main, /^Falta abrir/).click();
    ok(await ate(async () => (await linhas(main).count()) === 7), 'a situação "Falta abrir" deixa sete');
    await situacao(main, /^Todos/).click();
    await main.locator('#preparo-titulo-busca').fill('hamburguer norte');
    await mostra(main, ['Nada com esse filtro'], 'a busca que não acha nada diz');
    await botao(main, 'Limpar filtros').click();
    await main.locator('#preparo-titulo-busca').fill('hamburguer');
    ok(await ate(async () => (await linhas(main).count()) === 2), 'a busca acha o item sem o acento');
    await main.locator('#preparo-titulo-busca').fill('');

    // a releitura que falha guarda o que já estava na tela
    S.proximas[LISTA] = [FALHA];
    await tocar(botao(main, 'O que já tem: Carne moída, Loja Centro'));
    const d = painel(page, 'O que já está descongelado');
    await d.getByRole('textbox').fill('5');
    await botao(d, 'Salvar').click();
    ok(await avisou(page, 'Conta refeita.'), 'o que já descongelou foi guardado');
    await foi(() => envios(S, TEM), [{ loja: CENTRO.id, item: CARNE.item, quanto: 5 }], 'com a loja, o insumo e a quantidade');
    await mostra(main, [`${NAO_DEU} A lista abaixo é a da leitura de antes.`, '7 ordens para abrir'], 'a releitura que falhou é dita, e a lista de antes continua');
    await botao(main, 'Tentar de novo').click();
    ok(await sumiu(main.getByText('A lista abaixo é a da leitura de antes.')), 'e some quando a leitura volta');
    await fim(t, 'a falha, os filtros e a releitura');
  });

  // ───────────────────────────────────────────── abrir as ordens ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, main, S } = t;
    const antes = vezes(S, ORDENS);
    await botao(main, 'Abrir as 7').click();
    const d = painel(page, 'Abrir as ordens');
    await quanto(d, BURGER, 'unidades').fill('12,5');
    ok((await desligado(botao(d, 'Abrir 7 ordens'))) && (await quanto(d, BURGER, 'unidades').getAttribute('aria-invalid')) === 'true', 'meio hambúrguer não vale');
    await quanto(d, BURGER, 'unidades').fill('0');
    await mostra(d, ['Escreva mais que zero.'], 'zero também não');
    await quanto(d, BURGER, 'unidades').fill('120');
    await d.getByRole('checkbox', { name: new RegExp(`^${naLoja(BROWNIE)}`) }).uncheck();
    ok(await quanto(d, BROWNIE, 'unidades').isDisabled(), 'a que a pessoa desmarcou não pede quantidade');
    const soltar = segurar(S, ABRIR);
    await botao(d, 'Abrir 6 ordens').click();
    ok(await desligado(botao(d, 'Um instante…')), 'enquanto abre, o botão espera');
    await quanto(d, BURGER, 'unidades').press('Enter');
    await dormir(300);
    S.lista = R['lista · tudo aberto'];
    soltar();
    ok(await avisou(page, '6 ordens abertas.'), 'a tela diz quantas abriram');
    await foi(() => envios(S, ABRIR), [doToque(DESENHO, { fora: [chave(BROWNIE)], mudou: { [chave(BURGER)]: 120 } })], 'um envio só, com a conta e a quantidade de cada uma, sem a desmarcada');
    ok(await sumiu(d), 'o diálogo fecha');
    ok((await focoEm(page, 'preparo-titulo')) && (await sumiu(botao(main, 'Abrir as 7'))), 'o cursor vai para a lista, e a faixa sai');
    ok(await ate(() => vezes(S, ORDENS) > antes), 'a parte "Ordens" relê');
    await fim(t, 'abrir as ordens');
  });
  await parte(async () => {
    // a resposta que se perdeu: de novo, igual, e nada abre duas vezes
    const t = await abrir(1280, { S: servidor({ proximas: { [ABRIR]: ['queda', FALHA, gravada(R['ordens · já estavam'])] } }) });
    const { page, main, S } = t;
    await botao(main, 'Abrir as 7').click();
    const d = painel(page, 'Abrir as ordens');
    await botao(d, 'Abrir 7 ordens').click();
    ok(await ate(async () => (await d.getByRole('alert').count()) > 0), 'a queda é dita, e o diálogo fica');
    await botao(d, 'Abrir 7 ordens').click();
    await mostra(d, ['Não consegui abrir as ordens agora. Tente de novo: o que já abriu não abre outra vez.'], 'a falha de dentro, com a frase da tela');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'e sem a dela');
    S.lista = R['lista · tudo aberto'];
    await botao(d, 'Abrir 7 ordens').click();
    ok(await avisou(page, 'Já estavam abertas: Hambúrguer de 150 g, Loja Centro (115 unidades), Molho da casa, Loja Norte (7 kg)'), 'as que já estavam abertas são ditas, com a loja e a quantidade');
    await foi(() => envios(S, ABRIR), [1, 2, 3].map(() => doToque(DESENHO)), 'as três vezes, o mesmo pedido');
    ok(await sumiu(d), 'e o diálogo fecha');
    await fim(t, 'a resposta que se perdeu');
  });
  await parte(async () => {
    // a lista mudou entre abrir a tela e tocar: a de agora entra, e o que a pessoa escreveu e desmarcou fica
    const AGORA = R['recusa · a lista mudou'].corpo.details.lista;
    const t = await abrir(1280, { S: servidor({ proximas: { [ABRIR]: [R['recusa · a lista mudou']] } }) });
    const { page, main, S } = t;
    await botao(main, 'Abrir as 7').click();
    const d = painel(page, 'Abrir as ordens');
    await quanto(d, BURGER, 'unidades').fill('120');
    await d.getByRole('checkbox', { name: new RegExp(`^${naLoja(BROWNIE)}`) }).uncheck();
    S.lista = AGORA;
    await botao(d, 'Abrir 6 ordens').click();
    await mostra(d, ['A lista mudou desde que você a abriu. Confira e abra de novo.'], 'a lista velha é recusada, e a tela diz');
    ok(await ate(async () => (await quanto(d, CEBOLA, 'kg').inputValue()) === '3,5'), 'a quantidade que mudou é a de agora');
    ok((await quanto(d, BURGER, 'unidades').inputValue()) === '120' && (await quanto(d, BROWNIE, 'unidades').isDisabled()), 'o que a pessoa escreveu e desmarcou fica');
    await botao(d, 'Abrir 6 ordens').click();
    ok(await avisou(page, '6 ordens abertas.'), 'de novo, abre');
    await foi(() => envios(S, ABRIR).at(-1), doToque(AGORA, { fora: [chave(BROWNIE)], mudou: { [chave(BURGER)]: 120 } }), 'com a conta de agora');
    await fim(t, 'a lista que mudou');
  });
  await parte(async () => {
    // uma não abriu: fica no diálogo, com o motivo, e só ela vai de novo
    const FALTA = R['lista · falta a cebola'];
    const [NAO] = R['ordens · uma não abriu'].naoAbriu;
    const t = await abrir(1280, { S: servidor({ proximas: { [ABRIR]: [gravada(R['ordens · uma não abriu'])] } }) });
    const { page, main, S } = t;
    await botao(main, 'Abrir as 7').click();
    const d = painel(page, 'Abrir as ordens');
    S.lista = FALTA;
    await botao(d, 'Abrir 7 ordens').click();
    await mostra(d, ['Não abriram', `${naLoja(CEBOLA)}: ${NAO.motivo}`], 'a que não abriu fica à vista, com o motivo');
    ok(await avisou(page, '6 ordens abertas.'), 'e as outras seis abriram');
    await conferir(page, 'a que não abriu', d);
    await semAvisos(page);
    S.depois[ABRIR] = [{ lista: R['lista · tudo aberto'] }];
    await botao(d, 'Abrir 1 ordem').click();
    ok((await avisou(page, 'Ordem aberta.')) && (await sumiu(d)), 'de novo, só ela, e o diálogo fecha');
    await foi(() => envios(S, ABRIR).at(-1), doToque(FALTA), 'o envio leva só a que faltava');
    await fim(t, 'a que não abriu');
  });

  // ───────────────────────────────────────────── pela gaveta de um item ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, main, S } = t;
    await verAConta(main, BURGER).click();
    const g = painel(page, BURGER.nome).first();
    await botao(g, 'Abrir a ordem').click();
    S.depois[ABRIR] = [{ lista: R['lista · tudo aberto'], vistas: { [chave(BURGER)]: R['item · burger-c, aberta'] } }];
    await botao(painel(page, 'Abrir a ordem'), 'Abrir').click();
    ok(await avisou(page, 'Ordem aberta.'), 'a ordem de um item só');
    await foi(() => envios(S, ABRIR), [{ itens: [{ loja: BURGER.loja, item: BURGER.item, fazer: 115, quantidade: 115 }] }], 'com a quantidade da conta');
    await mostra(g, ['Ordem aberta', `Foi aberta às ${R['item · burger-c, aberta'].linha.ordem.abertaAs}. São 115 unidades, a partir das 16:15.`, 'Ainda vai ficar pronto'], 'a gaveta relê');
    ok(!(await botao(g, 'Abrir a ordem').count()) && !(await botao(g, 'Mudar a quantidade').count()), 'e não oferece outra');
    await botao(g, 'Ir para as ordens').click();
    ok((await main.locator('#ordens-titulo').waitFor({ timeout: 5000 }).then(() => true, () => false)) && !(await page.locator(PAINEIS).count()), '"Ir para as ordens" leva à parte "Ordens", sem a gaveta');
    await fim(t, 'a ordem pela gaveta');
  });
  await parte(async () => {
    // a quantidade da pessoa
    const t = await abrir(1280);
    const { page, main, S } = t;
    await verAConta(main, BURGER).click();
    const g = painel(page, BURGER.nome).first();
    const abrirAQuantidade = async (nome) => {
      await botao(g, nome).click();
      const d = aQuantidade(page, BURGER.nome);
      await d.waitFor({ timeout: 5000 });
      return d;
    };
    let d = await abrirAQuantidade('Mudar a quantidade');
    const quantos = d.getByRole('textbox', { name: 'Quanto fazer, em unidades', exact: true });
    ok((await quantos.inputValue()) === '115' && (await comOFoco(quantos)), 'o cursor começa na quantidade, com a da conta');
    ok(await botao(d, 'Abrir a ordem').isDisabled(), 'sem o motivo, não abre');
    await d.getByLabel('Por quê', { exact: true }).selectOption('Grupo ou excursão');
    ok(await d.getByRole('checkbox', { name: 'É só hoje' }).isChecked(), 'a excursão é só hoje');
    await d.getByLabel('Por quê', { exact: true }).selectOption('Outro motivo');
    ok(!(await d.getByRole('checkbox', { name: 'É só hoje' }).isChecked()), 'outro motivo, a pessoa diz');
    await d.getByLabel('Por quê', { exact: true }).selectOption('A loja vai fechar mais cedo');
    await quantos.fill('90');
    await botao(d, 'Abrir a ordem').click();
    ok(await avisou(page, 'Ordem aberta com a sua quantidade.'), 'a ordem abre com a quantidade dela');
    await foi(() => envios(S, ABRIR_UMA), [{ loja: BURGER.loja, item: BURGER.item, quantidade: 90, motivo: 'A loja vai fechar mais cedo', soHoje: true }], 'o motivo e o "só hoje" vão junto');
    // a ordem abriu, e a anotação do dia não
    S.proximas[ABRIR_UMA] = [gravada({ ...R['ordem · o brownie'], anotado: false })];
    d = await abrirAQuantidade('Mudar a quantidade');
    await d.getByLabel('Por quê', { exact: true }).selectOption('Grupo ou excursão');
    await botao(d, 'Abrir a ordem').click();
    ok(await avisou(page, 'A ordem está aberta. Só não consegui anotar que o dia de hoje fica fora da conta.'), 'o que não foi anotado é dito');
    await fim(t, 'a quantidade da pessoa');
  });
  await parte(async () => {
    // o item que só mostra: a pessoa pode fazer, com o número dela
    const t = await abrir(1280, { S: servidor({ proximas: { [ABRIR_UMA]: [R['recusa · já aberta']] } }) });
    const { page, main, S } = t;
    await verAConta(main, BROWNIE_NORTE).click();
    const g = painel(page, 'Brownie').first();
    await botao(g, 'Abrir uma ordem').click();
    const d = aQuantidade(page, 'Brownie');
    await mostra(d, ['A conta diz 20 unidades. Na sexta, 04/06, saíram 17 unidades.'], 'com a conta e o que saiu na semana passada');
    ok((await d.getByRole('textbox').inputValue()) === '17' && (await d.getByLabel('Por quê', { exact: true }).inputValue()) === 'Outro motivo', 'começa com o que saiu na semana passada');
    await d.getByRole('textbox').fill('16');
    const leituras = vezes(S, LISTA);
    await botao(d, 'Abrir a ordem').click();
    ok(await avisou(page, 'Brownie: a ordem de hoje já está aberta.'), 'se outra pessoa já abriu, a tela diz');
    ok((await sumiu(d)) && (await ate(() => vezes(S, LISTA) > leituras)), 'fecha e relê');
    await foi(() => envios(S, ABRIR_UMA), [{ loja: NORTE.id, item: BROWNIE_NORTE.item, quantidade: 16, motivo: 'Outro motivo', soHoje: false }], 'o corpo do envio');
    await fim(t, 'o item que só mostra');
  });
  await parte(async () => {
    // o que já tem pronto
    const t = await abrir(1280);
    const { page, main, S } = t;
    await verAConta(main, CEBOLA).click();
    const g = painel(page, CEBOLA.nome);
    await botao(g, 'O que já tem').click();
    let d = painel(page, 'O que já tem pronto');
    const campo = d.getByRole('textbox', { name: 'Cebola caramelizada, em kg', exact: true });
    ok((await campo.inputValue()) === '1' && !(await botao(d, 'Apagar o que foi dito').count()), 'começa com o do estoque, que ninguém disse');
    await campo.fill('');
    ok(await botao(d, 'Salvar').isDisabled(), 'vazio não vale');
    await campo.fill('0');
    ok(!(await botao(d, 'Salvar').isDisabled()), 'nada pronto é uma resposta');
    await campo.fill('2');
    S.depois[TEM] = [{ lista: R['lista · a cebola contada'], vistas: { [chave(CEBOLA)]: R['item · cebola-c, contada'] } }];
    await botao(d, 'Salvar').click();
    ok(await avisou(page, 'Conta refeita.'), 'a conta se refaz');
    await mostra(g, ['Fazer 3,5 kg', 'Alguém da loja contou hoje', '−2 kg'], 'com o que a pessoa contou');
    await semAvisos(page);
    await botao(g, 'O que já tem').click();
    d = painel(page, 'O que já tem pronto');
    await mostra(d, ['Este número foi dito por alguém da loja hoje, e vale no lugar do estoque.'], 'a contagem diz de quem é');
    S.depois[TEM] = [{ lista: DESENHO, vistas: {} }];
    await botao(d, 'Apagar o que foi dito').click();
    await mostra(g, ['Fazer 4,5 kg', 'No estoque, dentro da validade'], 'apagada, volta a do estoque');
    await foi(() => envios(S, TEM), [2, null].map((q) => ({ loja: CEBOLA.loja, item: CEBOLA.item, quanto: q })), 'os dois envios');
    await fim(t, 'o que já tem pronto');
  });
  await parte(async () => {
    // a hora e a folga, que se salvam sozinhas
    const t = await abrir(1280);
    const { page, main, S } = t;
    await verAConta(main, BURGER).click();
    const g = painel(page, BURGER.nome);
    const [hora, folga] = ['Até que horas precisa ficar pronto', 'Folga deste item, em %'].map((n) => g.getByLabel(n, { exact: true }));
    ok((await hora.inputValue()) === '17:30' && (await folga.inputValue()) === '' && (await botao(g, 'Salvar: Folga deste item, em %').isDisabled()), 'a hora de hoje, a folga sem nada dito, e nada para salvar');
    await folga.fill('60');
    await mostra(g, ['De 0 a 50, sem vírgula.'], 'folga demais não vale');
    ok(await botao(g, 'Salvar: Folga deste item, em %').isDisabled(), 'nem se salva');
    await folga.fill('20');
    await hora.fill('18:00');
    S.depois[MUDAR] = [{ vistas: { [chave(BURGER)]: R['item · burger-c, às 18h'] } }, { vistas: { [chave(BURGER)]: R['item · burger-c, folga de 20'] } }];
    await botao(g, 'Salvar: Até que horas precisa ficar pronto').click();
    ok(await avisou(page, 'Hora guardada.'), 'a hora se guarda');
    await mostra(g, ['Começa às 16:45, para ficar pronto às 18:00.'], 'e a hora de começar muda');
    ok((await folga.inputValue()) === '20', 'a folga escrita e ainda não salva continua no campo');
    await botao(g, 'Salvar: Folga deste item, em %').click();
    await mostra(g, ['Fazer 135 unidades', 'Folga de 20%', '+24 unidades'], 'a folga entra na conta');
    await foi(() => envios(S, MUDAR), [{ prontoAte: '18:00' }, { folga: 20 }].map((m) => ({ loja: BURGER.loja, item: BURGER.item, ...m })), 'cada envio leva só o que mudou');
    S.proximas[MUDAR] = [FALHA];
    await folga.fill('30');
    await botao(g, 'Salvar: Folga deste item, em %').click();
    await mostra(g, ['Não consegui salvar agora. Tente de novo.'], 'a falha aparece no campo');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    ok((await folga.inputValue()) === '30', 'e o que foi escrito fica');
    await fim(t, 'a hora e a folga');
  });

  // ───────────────────────────────────────────── a data e o que houve num dia ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, main, S } = t;
    S.depois[DIA] = [{ lista: R['lista · com a data de amanhã'] }];
    await botao(main, 'Contar mesmo assim').first().click();
    await botao(painel(page, 'Contar Dia dos Namorados?'), 'Contar').click();
    ok(await avisou(page, 'A conta de amanhã mudou.'), 'contar a data');
    await foi(() => envios(S, DIA), [{ loja: CENTRO.id, dia: '2027-06-12', tipo: 'contar' }], 'com a loja e o dia');
    await mostra(main, ['Conto porque alguém da loja pediu.'], 'a lista diz por que ela conta');
    const mandou = R['lista · com a data de amanhã'].lojas[0].dataDeAmanha.mandou;
    S.depois[DESFAZER] = [{ lista: DESENHO }];
    await botao(main, 'Desfazer: Amanhã, Dia dos Namorados').click();
    ok(await avisou(page, 'A data saiu da conta.'), 'desfazer');
    ok(await focoEm(page, 'preparo-titulo'), 'o botão tocado saiu da tela, e o cursor vai para a lista');
    await foi(() => S.envios.filter((e) => e.rota === DESFAZER).map((e) => e.id), [mandou], 'só a anotação dela');
    // a data que deixou de ter o que contar: a recusa é dita, e a tela relê
    S.proximas[DIA] = [R['recusa · a data sem conta']];
    const leituras = vezes(S, LISTA);
    await ate(async () => (await botao(main, 'Contar mesmo assim').count()) === 2);
    await botao(main, 'Contar mesmo assim').first().click();
    await botao(painel(page, 'Contar Dia dos Namorados?'), 'Contar').click();
    ok(await avisou(page, 'Esta data não tem o que contar'), 'a recusa é dita');
    ok((await sumiu(page.locator(PAINEIS))) && (await ate(() => vezes(S, LISTA) > leituras)), 'fecha e relê');
    await fim(t, 'contar a data');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({}), caminho: '/ordens-producao?aba=previsto', espera: '#acerto-titulo' });
    const { page, main, S } = t;
    const ontem = R['previsto · presidente'].lojas[0].ontem;
    await botao(main, 'Contar o que houve').click();
    let d = painel(page, 'O que houve ontem?');
    ok(await botao(d, 'Salvar').isDisabled(), 'sem dizer o que houve, não salva');
    S.depois[DIA] = [{ previsto: R['previsto · com o motivo'] }];
    await d.getByRole('radio', { name: 'Festa ou show perto' }).check();
    await botao(d, 'Salvar').click();
    ok(await avisou(page, 'Anotado.'), 'o motivo do dia se anota');
    await mostra(main, ['O motivo na Loja Centro: Festa ou show perto. O dia ficou fora da conta.'], 'e aparece no quadro de ontem');
    S.depois[DESFAZER] = [{ previsto: R['previsto · presidente'] }];
    await botao(main, 'Desfazer o motivo na Loja Centro').click();
    ok(await avisou(page, 'O dia voltou para a conta.'), 'desfazer o motivo');
    ok(await focoEm(page, 'acerto-titulo'), 'e o cursor vai para a lista do acerto');
    await foi(() => S.envios.filter((e) => e.rota === DESFAZER).map((e) => e.id), [R['dia · anotado'].id], 'só o dele');
    // o que acabou antes de fechar, na outra loja
    await botao(main, 'Contar o que houve').click();
    d = painel(page, 'O que houve ontem?');
    await d.getByLabel('Loja', { exact: true }).selectOption({ label: 'Loja Norte' });
    await d.getByRole('radio', { name: /^Acabou antes de fechar/ }).check();
    ok(await botao(d, 'Salvar').isDisabled(), 'o que acabou pede o item e a hora');
    await d.getByLabel('O que acabou', { exact: true }).selectOption({ label: 'Brownie' });
    await d.getByLabel('A que horas', { exact: true }).fill('21:15');
    await botao(d, 'Salvar').click();
    await foi(
      () => envios(S, DIA),
      [{ loja: CENTRO.id, dia: ontem, tipo: 'fora', motivo: 'Festa ou show perto' }, { loja: NORTE.id, dia: ontem, tipo: 'acabou', item: BROWNIE_NORTE.item, hora: '21:15' }],
      'cada envio leva só o que é dele',
    );
    await situacao(main, /^Só mostra/).click();
    ok(await ate(async () => (await linhas(main, 'Abrir').count()) === 1), 'a situação filtra o acerto');
    await fim(t, 'o que houve num dia');
  });

  // ───────────────────────────────────────────── os ajustes ─────────────
  await parte(async () => {
    const t = await abrir(1280, { caminho: '/ordens-producao?aba=ajustes', espera: '#preparo-ajustes-titulo' });
    const { page, main, S } = t;
    const chaveDo = (nome) => main.getByRole('switch', { name: nome, exact: true });
    await main.locator('#preparo-ajustes-prontaAs').selectOption('11:00');
    const soltar = segurar(S, SALVAR);
    await botao(main, 'Salvar alterações').click();
    await chaveDo('Mostrar o que tirar do freezer').click();
    soltar();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes se salvam');
    await foi(() => envios(S, SALVAR), [{ prontaAs: '11:00' }], 'só o que mudou vai à porta');
    await mostra(main, ['1 alteração ainda não salva'], 'o que mudou enquanto salvava continua por salvar');
    // o pacote se salva sozinho, e a releitura não desfaz o que está por salvar
    const semACarne = R['ajustes · sem o pacote da carne'];
    S.depois[MUDAR] = [{ ajustes: { ...semACarne, valores: { ...semACarne.valores, prontaAs: '11:00' } } }];
    await main.getByLabel('Carne moída, Loja Centro', { exact: true }).fill('');
    await botao(main, 'Salvar: Carne moída, Loja Centro').click();
    ok(await avisou(page, 'Fora da lista do freezer.'), 'sem o pacote, o insumo sai do freezer');
    // quem recebe: a chave do gerente e as três escolhas de quem é o presidente
    const voce = main.locator('#preparo-ajustes-presidenteRecebe');
    const escolhas = await voce.locator('option').allTextContents();
    ok(escolhas.join(' | ') === 'O resumo da semana | A lista todo dia | Nada', `o que o presidente recebe (${escolhas.join(' | ')})`);
    ok((await voce.inputValue()) === 'semana' && (await chaveDo('O gerente de cada loja').getAttribute('aria-checked')) === 'true', 'como nasce: o gerente recebe, e o presidente, o resumo da semana');
    await chaveDo('O gerente de cada loja').click();
    await voce.selectOption('lista');
    await mostra(main, ['3 alterações ainda não salvas'], 'quem recebe entra na barra');
    await foi(() => envios(S, MUDAR), [{ loja: CENTRO.id, item: CARNE.item, pacote: null }], 'o corpo do pacote');
    await mostra(main, ['ainda não salva'], 'o que estava por salvar continua');
    S.proximas[SALVAR] = [FALHA];
    await botao(main, 'Salvar alterações').click();
    await mostra(main, ['Não foi possível salvar: tente de novo.'], 'a falha ao salvar é dita na barra');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    ok(JSON.stringify(envios(S, SALVAR)[1]) === JSON.stringify({ freezer: false, gerenteRecebe: false, presidenteRecebe: 'lista' }), `quem recebe vai à porta com o que mudou (${umaLinha(JSON.stringify(envios(S, SALVAR)[1]), 200)})`);
    // sair com ajuste por salvar pergunta
    await irPara(main, 'Preparo de hoje');
    await botao(alerta(page, 'Sair sem salvar?'), 'Sair sem salvar').click();
    await mostra(main, ['7 ordens para abrir'], 'sair sem salvar leva à outra parte');
    ok(envios(S, SALVAR).length === 2, 'sem gravar nada');
    await fim(t, 'os ajustes');
  });
  await parte(async () => {
    // o grupo "O lixo": outra porta, a mesma barra, e o que uma grava não se perde se a outra falhar
    const t = await abrir(1280, { S: servidor({ proximas: { [SALVAR_O_LIXO]: [FALHA] } }), caminho: '/ordens-producao?aba=ajustes', espera: '#preparo-ajustes-titulo' });
    const { page, main, S } = t;
    const chaveDo = (nome) => main.getByRole('switch', { name: nome, exact: true });
    const dias = main.locator('#preparo-ajustes-lixoDiasAntes');
    ok((await dias.locator('option').allTextContents()).join(' | ') === '1 dia antes | 2 dias antes | 3 dias antes' && (await dias.inputValue()) === '2', 'com quantos dias antes: três escolhas, e 2 de fábrica');
    ok((await chaveDo('Também no computador do Regem na loja').getAttribute('aria-checked')) === 'false', 'no computador da loja, nasce desligado');
    await dias.selectOption('3');
    await chaveDo('Também no computador do Regem na loja').click();
    await main.locator('#preparo-ajustes-folga').selectOption('15');
    await mostra(main, ['3 alterações ainda não salvas'], 'as duas portas na mesma barra');
    await botao(main, 'Salvar alterações').click();
    await mostra(main, ['Não foi possível salvar: tente de novo.', '2 alterações ainda não salvas'], 'a do lixo falhou: a do preparo está gravada, e só as duas ficam por salvar');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    await botao(main, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'de novo, salva');
    await foi(() => [envios(S, SALVAR), envios(S, SALVAR_O_LIXO)], [[{ folga: 15 }], [{ diasAntes: 3, naLoja: true }, { diasAntes: 3, naLoja: true }]], 'cada porta recebe só o que é dela, e a do preparo uma vez só');
    await fim(t, 'os ajustes do lixo');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [AJUSTES_DO_LIXO]: [FALHA] } }), caminho: '/ordens-producao?aba=ajustes', espera: '#preparo-ajustes-titulo' });
    const { page, main } = t;
    await mostra(main, ['Não consegui ler os ajustes do lixo agora.', 'Pronta às', 'Quem recebe'], 'sem os do lixo, os do preparo continuam');
    await semOTrecho(main, 'Perguntar no fechamento o que sobrou', 'e o grupo que não leu não aparece com valor inventado');
    await main.locator('#preparo-ajustes-folga').selectOption('15');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['Perguntar no fechamento o que sobrou', '1 alteração ainda não salva'], 'de novo, o grupo entra, e o que estava por salvar fica');
    await conferir(page, 'os ajustes com o grupo que chegou depois', main.locator('#preparo-ajustes-lixoDiasAntes'), 'main');
    await fim(t, 'os ajustes do lixo sem resposta');
  });
  await parte(async () => {
    // o endereço da parte que a pessoa não tem abre a de sempre
    const t = await abrir(1280, { S: visto('cozinha'), caminho: '/ordens-producao?aba=ajustes', espera: '#ordens-titulo' });
    await dormir(400);
    ok(!vezes(t.S, AJUSTES) && (await t.main.locator('#ordens-titulo').isVisible()), `a cozinha não abre os ajustes pelo endereço (${umaLinha(t.S.pedidos.join(', '), 200)})`);
    await fim(t, 'os ajustes pelo endereço, para a cozinha');
  });
}
