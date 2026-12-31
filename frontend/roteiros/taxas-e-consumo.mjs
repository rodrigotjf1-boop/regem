// Roteiro de tela — "VALE E MAQUININHA" e "CONTAS DE CONSUMO" (mig 659 — `mockups/regem-lucro-do-prato-e-taxas.html`, LP-9 a LP-13): Financeiro ›
// Formas de pagamento › Taxas do mês, e Financeiro › Contas de consumo. As respostas são as do servidor (`taxas-e-consumo-simulada.mjs`). O dia do
// desenho é 05/01/2027.
//
//  • Em cada largura, com CADA peça ABERTA: os vales, a gaveta da operadora, a mensagem para mandar com o PIN, a mandada, a que espera a leitura da
//    norma, a para copiar, a antecipação e as propostas; as contas, a da luz com a iluminação e a tarifa branca, a da água, a do gás, a internet, o
//    relógio da água do pedido à noite medida, e a vista do gerente; e as duas telas com nomes compridos e milhões.
//  • Numa largura: a mensagem só sai com "enviar 1" e o PIN, uma vez (V149); o PIN errado, os números que mudaram, a já mandada e a que não se sabe
//    se foi; o que a pessoa conta depois; mandar por fora; o mês sem relatório, a conferência desligada, sem a conciliação e sem a leitura da norma;
//    o gerente sem taxa e sem nenhum valor em reais; a falha dita (V37); a planilha; o corpo de cada envio, campo a campo (V100, V158); a foto que
//    só propõe o número; a tela que abre pelo endereço de um aviso; só o ajuste que mudou indo à porta (V16); e, desligado, tudo como sempre foi.
import { readFile } from 'node:fs/promises';
import { ate, avisou, botao, espacos, painel, semAvisos, sumiu } from './medidas.mjs';
import { umaLinha } from './comum.mjs';
import * as CONCILIACAO from './conciliacao-simulada.mjs';
import { fotoDoVisor } from './cozinha.mjs';
import {
  ABRIU, CANCELAR, CENTRO, CONSUMO, consultas, DESFECHO, ENVIAR, envios, FECHOU, FOTO, ILUMINACAO, INTERNET, LIGADO, NAS_TAXAS, NO_CONSUMO, NORTE, palco, PEDIR, POR_FORA, PREVIA, PROVA, R, RESOLVER, RESOLVI, SALVAR, servidor, TAXAS,
  tocar,
} from './taxas-e-consumo-simulada.mjs';

const PIN = '730951';
const EH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MANDAR = R['prévia · para mandar'];
const DE_AGORA = R['prévia · com os números de agora'];
const COPIAR = R['prévia · Vale Verde, para copiar'];
const PEDIDO = R['relógio · pedido'];
const OPERADORA_COMPRIDA = R['vale · milhões'].vales[0].operadora;
const [LOJA_COMPRIDA] = R['vale · milhões'].vales.map((v) => v.loja).sort((a, b) => b.length - a.length);
/** A loja dos vales: a spec das taxas roda noutra empresa de teste, com outro id. */
const CENTRO_DO_VALE = R.vale.vales[0].unidadeId;
/** A noite do pedido do relógio, e a manhã seguinte. */
const NA_NOITE = new Date(PEDIDO.pedidoEm);
const DE_MANHA = new Date('2027-01-05T09:00:00-03:00');
/** O que não é da vista do gerente. */
const DINHEIRO = /R\$/;

export default async function roteiroDasTaxasEDoConsumo({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi, mandou } = palco({ nav, base, ok, foto });
  const texto = async (loc) => espacos(await loc.textContent());
  const situacao = (loc, nome) => loc.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const oVale = (main) => main.locator('[data-parte="vale-e-maquininha"]');
  const oConsumo = (main) => main.locator('[data-parte="contas-de-consumo"]');
  const veioDe = async (loc, rotulo) => ok(await ate(() => loc.isVisible(), 8000), rotulo);
  /** O diálogo de mandar, em qualquer passo: o título só tem o nome da operadora enquanto a pessoa confere. */
  const mandarPara = (page) => page.locator('[role="dialog"]').filter({ has: page.locator('[data-mandar]') }).last();
  /** Do pedido até o diálogo de mandar, com a mensagem pronta e a frase secreta do PIN na tela. */
  async function ateMandar({ page, main }) {
    await tocar(botao(oVale(main), 'Ver: Reclamar com a Vale Sol, Loja Centro'));
    const d = mandarPara(page);
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    return d;
  }
  async function assinar(d, { frase = 'enviar 1', pin = PIN } = {}) {
    await d.getByLabel('Para mandar, digite enviar 1').fill(frase);
    await d.getByLabel('Digite o seu PIN de aprovação').fill(pin);
  }
  const DO_ENVIO = { enviar: 'enviar 1', itens: [{ id: MANDAR.mensagens[0].rascunhoId, versao: 1, canal: 'email', para: 'valesol@operadora.test', texto: MANDAR.mensagens[0].texto }], pin: PIN };
  /** Os corpos mandados, sem a tentativa, que nasce na tela. Devolve as tentativas. */
  async function enviou(S, esperado, rotulo) {
    await ate(() => envios(S, ENVIAR).length >= esperado.length, 9000);
    const corpos = envios(S, ENVIAR).map(({ tentativa, ...corpo }) => ({ tentativa, corpo }));
    await foi(corpos.map((c) => c.corpo), esperado, rotulo);
    ok(corpos.every((c) => EH_UUID.test(c.tentativa ?? '')), `${rotulo}: cada um com a tentativa dele`);
    return corpos.map((c) => c.tentativa);
  }
  /** O campo da iluminação da rua de um mês, e o botão dele. */
  const daIluminacao = (g, mes) => ({ campo: g.getByLabel(`${mes}, em reais`), salvar: botao(g, `Salvar a iluminação da rua de ${mes.toLowerCase()}`) });
  const abrirConta = async (page, main, nome, loja) => {
    await tocar(botao(main, `Abrir: ${nome}, ${loja}`));
    const g = painel(page, nome === 'Internet' ? 'Internet' : `Conta de ${nome.toLowerCase()}`);
    await g.waitFor({ timeout: 8000 });
    return g;
  };
  /** As partes de "Por que mudou", com o valor de cada uma. */
  const asPartes = async (g) => (await g.locator('li[data-parte]').allTextContents()).map(espacos);

  // ───────────────────────────────────────────── o vale e a maquininha, em cada largura ─────────────
  for (const w of larguras) {
    let t, page, main, S, g, d;
    const abrirEm = async (opcoes) => {
      t = await abrir(w, opcoes);
      ({ page, main, S } = t);
    };
    await parte(async () => {
      await abrirEm();
      await mostra(
        oVale(main),
        [
          'A Vale Sol cobrou R$ 156,20 a mais em dezembro, Loja Centro', 'A taxa foi de 5,1%, e o limite é 3,6%. Veio também: Anuidade, R$ 29,90.', 'O que pede você', 'Reclamar com a Vale Verde, Loja Centro', 'Levou 22 dias para pagar.',
          'Custou R$ 391,44 em dezembro.', 'A regra do vale vale hoje?', 'Vale, para todas as operadoras', 'Taxa de até 3,6%, sem outra cobrança, e o dinheiro em até 15 dias corridos', '05/01/2027', 'Os vales de dezembro', 'R$ 8.420,00',
          'Mais outra cobrança', '22 dias', 'Pagou atrasado', 'Vale Lua', 'Certo', 'A antecipação ligada', 'R$ 18.640,00', 'Desliga até 11/01', 'A maquininha e a média do mercado', 'Acima da média', 'a diferença para a média deu R$ 182,67',
          'A média conta redes grandes, que pagam menos.',
        ],
        `${w}: quem cobrou a mais, o que pede você, a regra, os vales, a antecipação e a maquininha`,
      );
      await conferir(page, `${w}: o vale e a maquininha`, page.locator('#vale-e-maquininha'), 'main');
      await tirar(page, w, 'vale', w < 700 ? 9000 : 4200);

      // a operadora, a mensagem com o PIN e o que se sabe dela depois
      g = await abrirPainel(page, botao(main, 'Abrir: Vale Sol'), 'Vale Sol', `${w}: a gaveta da operadora`, [
        'Dezembro de 2026, Loja Centro', 'Cobrou R$ 156,20 a mais', 'A DMS leu a norma em 05/01.', 'A conta de dezembro de 2026', 'R$ 8.420,00', '96 vendas', 'Taxa de 5,1%', 'Anuidade', 'Já está no que ela cobrou', 'O limite dá', '3,6%, sem outra cobrança', 'O prazo',
        '15 dias corridos', 'A prova', 'As 96 vendas', 'Sem dado de cliente.', 'Se não resolverem', 'Realizar denúncia trabalhista',
      ]);
      await tirar(page, w, 'operadora', w < 700 ? 1900 : 1400);
      d = await abrirPainel(page, botao(g, 'Ver a reclamação'), 'Mandar a pergunta para Vale Sol?', `${w}: a mensagem para mandar`, [
        'valesol@operadora.test', 'O PIN entra porque é a primeira mensagem à Vale Sol. Confira se o contato é o do contrato.', 'Para mandar, digite enviar 1', R.pin.frase,
      ]);
      ok(espacos(await d.getByLabel('A mensagem', { exact: true }).inputValue()) === espacos(MANDAR.mensagens[0].texto) && (await botao(d, 'Mandar').isDisabled()), `${w}: a mensagem inteira à vista, e nada sai antes da frase e do PIN`);
      await tirar(page, w, 'mandar', w < 700 ? 1500 : 1200);
      await assinar(d);
      await botao(d, 'Mandar').click();
      ok(await avisou(page, 'Mandado: Vale Sol, por e-mail. Quando a operadora responder, diga no vale dela, em Taxas do mês, se resolveu.'), `${w}: o aviso diz para quem foi`);
      await semAvisos(page);
      await mostra(g, ['A mensagem à Vale Sol', 'Mandada por Paulo. Espere a resposta até 12/01/2027.', 'Mandada', 'A resposta vai para o e-mail de Paulo. Quando ela chegar, diga aqui se resolveu.', 'Resolveu', 'Não resolveu'], `${w}: a gaveta diz o que se sabe da mensagem`);
      ok(!(await botao(g, 'Ver a reclamação').count()), `${w}: e a mesma mensagem não se manda de novo`);
      await g.getByText('Ver a mensagem', { exact: true }).click();
      await conferir(page, `${w}: a mensagem mandada`, g.locator('[data-envio="mandado"]'));
      await tirar(page, w, 'mandada', w < 700 ? 2300 : 1700);
      await esc(page, g, null, `${w}: a gaveta da operadora`);

      // a que espera a leitura da norma, e a que a pessoa manda por fora
      d = await abrirPainel(page, botao(main, 'Ver: Reclamar com a Vale Verde, Loja Centro'), 'Reclamar com a Vale Verde', `${w}: esperando a leitura da norma`, [
        'A mensagem ainda não pode sair', 'A mensagem só fica pronta no dia em que alguém da DMS lê a norma.', 'O pedido de leitura já foi feito', 'Última leitura', '04/01',
      ]);
      await tirar(page, w, 'espera');
      await esc(page, d, null, `${w}: a que espera a leitura`);
      S.previas['Vale Verde'] = 'prévia · Vale Verde, para copiar';
      d = await abrirPainel(page, botao(main, 'Ver: Reclamar com a Vale Verde, Loja Centro'), 'Reclamar com a Vale Verde', `${w}: a mensagem para copiar`, [
        'Esta, você manda', 'A Vale Verde não está em Cadastros › Fornecedores.', COPIAR.assunto, 'Nenhum dado de cliente vai na mensagem.', 'Já mandei por fora', 'Copiar o texto',
      ]);
      await tirar(page, w, 'copiar');
      await esc(page, d, null, `${w}: a mensagem para copiar`);

      // a antecipação e as propostas: o texto é da pessoa
      d = await abrirPainel(page, botao(main, 'Ver como desligar a antecipação, Loja Norte'), 'Desligar a antecipação', `${w}: desligar a antecipação`, [
        'Quem pede é você, no aplicativo ou no telefone da maquininha. Pedindo hoje, desliga até 11/01. O caixa da loja Norte fica alguns dias mais curto no começo.', 'Copiar o texto',
      ]);
      await tirar(page, w, 'antecipacao');
      await esc(page, d, null, `${w}: a antecipação`);
      d = await abrirPainel(page, botao(main, 'Pedir duas propostas'), 'Pedir duas propostas', `${w}: as duas propostas`, ['Copie e mande às empresas que você escolher. Compare sempre no mesmo prazo de recebimento.']);
      await esc(page, d, null, `${w}: as propostas`);
      await fim(t, `${w}: o vale`);
    });
    await parte(async () => {
      // nomes compridos e milhões
      S = servidor({ vale: 'vale · milhões', prova: 'prova · uma a uma', previas: { [OPERADORA_COMPRIDA]: 'prévia · milhões, para copiar' } });
      await abrirEm({ S });
      await mostra(oVale(main), ['As operadoras do vale cobraram R$ 1.245.689,76 a mais em dezembro', 'R$ 11.234.567,89', '12.345 vendas', 'R$ 162.271,60', 'O relatório não diz'], `${w}: o vale com milhões`);
      await conferir(page, `${w}: o vale com milhões`, page.locator('#vales-titulo'), 'main');
      await tirar(page, w, 'vale-milhoes', w < 700 ? 12000 : 5200);
      g = await abrirPainel(page, botao(main, `Abrir: ${OPERADORA_COMPRIDA}, ${LOJA_COMPRIDA}`), OPERADORA_COMPRIDA, `${w}: a gaveta com milhões`, ['Cobrou R$ 618.344,88 a mais', 'E levou 58 dias para pagar.', 'Anuidade do credenciamento e da manutenção do terminal', 'R$ 12.345,67', '58 dias, no mais demorado']);
      d = await abrirPainel(page, botao(g, 'Ver a reclamação'), `Reclamar com a ${OPERADORA_COMPRIDA}`, `${w}: a mensagem com milhões`, ['Esta, você manda']);
      await esc(page, d, g, `${w}: a mensagem com milhões`);
      await esc(page, g, null, `${w}: a gaveta com milhões`);
      await fim(t, `${w}: o vale com milhões`);
    });

    // ─────────────────────────────────────────── as contas de consumo, em cada largura ─────────────
    await parte(async () => {
      await abrirEm({ caminho: NO_CONSUMO });
      await mostra(
        oConsumo(main),
        [
          'A água gastou 43,6% a mais por dia, Loja Centro', 'Vale olhar torneira, descarga e vazamento.', 'O que pede você', 'Freezer horizontal: parou depois da falta de luz. Os prazos estão em Manutenção.', 'A conta de luz não chegou, Loja Norte',
          'Decidir sobre a internet, Loja Norte', 'Luz, água, gás e internet', '6 contas', '4.820 kWh em 31 dias', 'R$ 4.979,98', 'Subiu R$ 591,08 desde dezembro de 2025. Falta a iluminação da rua para eu dizer o que pesou.', '46 m³ em 31 dias',
          'Gastou mais', 'Caiu R$ 185,00 desde novembro de 2026. O que mais pesou foi o consumo.', 'Não chegou', 'Costuma chegar até 28/12/2026.', '3 quedas em dezembro de 2026, 6h40 no total.', 'O relógio da água', 'Nenhuma noite medida ainda.', 'No radar',
          'Tarifa branca', 'Pode a partir de 25/11/2027.',
        ],
        `${w}: a faixa, o que pede você, as contas, o relógio e o que vem aí`,
      );
      await conferir(page, `${w}: as contas de consumo`, page.locator('#consumo-titulo'), 'main');
      await tirar(page, w, 'consumo', w < 700 ? 5200 : 2400);

      // a luz: a iluminação da rua separa o reajuste do consumo, e abre a simulação da tarifa branca
      g = await abrirPainel(page, botao(main, 'Abrir: Luz, Loja Centro'), 'Conta de luz', `${w}: a conta de luz`, [
        'Loja Centro, dezembro de 2026', 'Subiu R$ 591,08', 'O consumo por dia subiu 1,2%. Contra dezembro de 2025.', 'Por que mudou', 'Bandeira', 'Não deu para separar', 'R$ 462,86', 'Falta a iluminação da rua dos dois meses.', 'Iluminação da rua', 'A conta', 'Falta dizer',
        'O que dá para fazer', 'Copie da conta a iluminação da rua, aqui em cima.',
      ]);
      for (const [mes, valor] of [['Dezembro de 2025', '70,02'], ['Dezembro de 2026', '75,00']]) {
        const { campo, salvar } = daIluminacao(g, mes);
        await campo.fill(valor);
        await salvar.click();
        ok(await avisou(page, 'Guardado. Refiz a conta.'), `${w}: a iluminação de ${mes.toLowerCase()} guardada`);
        await semAvisos(page);
      }
      await mostra(g, ['Reajuste da distribuidora', 'R$ 265,10', 'R$ 192,78', 'R$ 128,22', 'R$ 4,98', 'Nada com o reajuste nem com a bandeira: valem para todos.', 'A tarifa branca'], `${w}: com os dois valores, as partes aparecem separadas`);
      await botao(g, 'Fazer a conta da tarifa branca').click();
      await mostra(g, ['R$ 4.689,86', 'R$ 5.032,22', 'R$ 342,36 a mais por mês', 'Para esta loja, não vale: o jantar cai no horário caro.', 'É uma simulação'], `${w}: a simulação da tarifa branca`);
      await conferir(page, `${w}: a conta de luz aberta inteira`, g.locator('[data-conta]'));
      await tirar(page, w, 'luz', w < 700 ? 2900 : 2100);
      await esc(page, g, null, `${w}: a conta de luz`);

      // a água, o gás e a internet
      g = await abrirPainel(page, botao(main, 'Abrir: Água, Loja Centro'), 'Conta de água', `${w}: a conta de água`, [
        'Subiu R$ 518,30', 'O consumo por dia subiu 43,6%.', 'R$ 420,10', 'O preço de cada metro muda com a faixa de consumo, e a conta lida não diz quanto.', 'Nenhuma noite medida ainda. Duas fotos mostram se há vazamento.', 'Feche o registro ao sair hoje. Se o relógio parar, é na loja.',
      ]);
      await tirar(page, w, 'agua', w < 700 ? 1700 : 1300);
      await esc(page, g, null, `${w}: a conta de água`);
      g = await abrirPainel(page, botao(main, 'Abrir: Gás, Loja Norte'), 'Conta de gás', `${w}: a conta de gás`, ['Caiu R$ 185,00', 'Consumo', '180 kg']);
      await esc(page, g, null, `${w}: a conta de gás`);
      g = await abrirPainel(page, botao(main, 'Abrir: Internet, Loja Norte'), 'Internet', `${w}: a internet`, [
        'Tem desconto a receber', 'Ele vem sozinho, em até dois meses.', 'As quedas de dezembro de 2026', '6h40, em 3 quedas', 'R$ 1,70', 'Quando é o computador que desliga, eu não conto como queda da internet.', 'A fidelidade acaba em 06/03. Peça duas propostas agora: as quedas ajudam a negociar.', 'O contrato',
        'Guardado: R$ 189,90 por mês, fidelidade até 06/03.',
      ]);
      await tirar(page, w, 'internet', w < 700 ? 1900 : 1400);
      d = await abrirPainel(page, botao(g, 'Pedir duas propostas'), 'Pedir duas propostas', `${w}: a proposta da internet`, ['Copie e mande às empresas que atendem a rua da loja.']);
      await esc(page, d, g, `${w}: a proposta da internet`);
      await esc(page, g, null, `${w}: a internet`);
      await fim(t, `${w}: as contas de consumo`);
    });
    await parte(async () => {
      // o relógio da água: o presidente pede, a gerente manda as duas fotos, e o presidente vê a noite medida
      await abrirEm({ S: servidor({ consumo: 'relógio · antes do pedido' }), caminho: NO_CONSUMO, agora: NA_NOITE });
      g = await abrirPainel(page, botao(main, 'Pedir as duas fotos do relógio, Loja Centro'), 'O relógio da água', `${w}: o relógio sem nenhuma noite`, ['Nenhuma noite medida ainda', 'Uma foto do relógio ao fechar e outra ao abrir']);
      await botao(g, 'Pedir as duas fotos').click();
      await mostra(g, ['Falta a foto de hoje, ao fechar', 'Tirar a foto do relógio', 'O número do relógio, em m³', 'Paulo pediu', 'Não precisa mais das fotos'], `${w}: o pedido feito`);
      await semAvisos(page);
      await conferir(page, `${w}: o relógio pedido`, g.locator('[data-relogio="fechar"]'));
      await fim(t, `${w}: o pedido do relógio`);

      await abrirEm({ S: servidor({ quem: 'gerente', consumo: 'relógio · a gerente com o pedido' }), caminho: NO_CONSUMO, agora: NA_NOITE });
      await mostra(main, ['Uma hoje, ao fechar. A outra amanhã, ao abrir, antes de usar a água.', 'Por dia, 43,6% a mais que em novembro de 2026.'], `${w}: a gerente vê o pedido e o consumo`);
      await conferir(page, `${w}: as contas da gerente`, oConsumo(main), 'main');
      await tirar(page, w, 'gerente', w < 700 ? 2600 : 1500);
      g = await abrirPainel(page, botao(main, 'Mandar as fotos: As duas fotos do relógio da água'), 'O relógio da água', `${w}: a primeira foto`, ['Hoje, ao fechar', 'A foto serve só para ler o número, e não fica guardada.']);
      await g.locator('input[type="file"]').first().setInputFiles(fotoDoVisor());
      await mostra(g, ['Li 1.284,60. É isso?'], `${w}: o número lido da foto`);
      ok((await g.getByLabel('O número do relógio, em m³').inputValue()) === '1.284,60', `${w}: o número vai para o campo, e a pessoa confere`);
      await conferir(page, `${w}: a foto lida`, botao(g, 'É isso, guardar'));
      await tirar(page, w, 'relogio-foto', w < 700 ? 1300 : 1000);
      await botao(g, 'É isso, guardar').click();
      await mostra(g, ['Falta a foto de amanhã cedo', 'As duas fotos', '1.284,60 m³', 'Marina', 'Ao abrir, antes de usar a água'], `${w}: falta a de amanhã`);
      await semAvisos(page);
      await conferir(page, `${w}: à espera de amanhã`, g.locator('[data-relogio="abrir"]'));
      await fim(t, `${w}: as fotos da gerente`);

      await abrirEm({ S: servidor({ consumo: 'relógio · a tela com a noite medida' }), caminho: NO_CONSUMO, agora: DE_MANHA });
      g = await abrirPainel(page, botao(main, 'Ver: Chamar o encanador, Loja Centro'), 'O relógio da água', `${w}: a noite medida`, [
        'Correu água com a loja fechada', 'Foram 820 litros. Pode ser vazamento, descarga ou máquina de gelo. Quem confirma é o encanador.', '1.285,42 m³', 'Passou', 'Enquanto isso', 'Abrir pedido em Manutenção', 'Medir outra noite', 'Já resolvi',
      ]);
      await tirar(page, w, 'relogio-noite', w < 700 ? 1300 : 1000);
      await esc(page, g, null, `${w}: a noite medida`);
      await fim(t, `${w}: a noite medida`);
    });
    await parte(async () => {
      await abrirEm({ S: servidor({ consumo: 'consumo · milhões' }), caminho: NO_CONSUMO });
      await mostra(oConsumo(main), ['Foram 1.234.560 litros numa noite, pelas duas fotos do relógio.', '1.948.200 kWh em 33 dias', 'R$ 11.234.567,89', 'Subiu R$ 3.000.000,00 desde dezembro de 2025.', 'Conta antiga', '30h30 no total.'], `${w}: o consumo com milhões`);
      await conferir(page, `${w}: o consumo com milhões`, page.locator('#consumo-titulo'), 'main');
      await tirar(page, w, 'consumo-milhoes', w < 700 ? 9000 : 3600);
      g = await abrirPainel(page, botao(main, `Abrir: Luz, ${LOJA_COMPRIDA}`), 'Conta de luz', `${w}: a luz com milhões`, ['Subiu R$ 3.000.000,00', 'R$ 7.090.399,26', '−R$ 5.078.053,58', 'R$ 987.654,32']);
      await botao(g, 'Fazer a conta da tarifa branca').click();
      await mostra(g, ['R$ 10.981.691,36', 'R$ 747.123,46 a mais por mês'], `${w}: a tarifa branca com milhões`);
      await conferir(page, `${w}: a tarifa branca com milhões`, g.locator('[data-conta]'));
      await esc(page, g, null, `${w}: a luz com milhões`);
      g = await abrirPainel(page, botao(main, `Abrir: Internet, ${LOJA_COMPRIDA}`), 'Internet', `${w}: a internet com muitas quedas`, ['30h30, em 4 quedas', 'Mais uma vez a loja ficou sem sinal, e não entrou na conta: foi o computador, ou não deu para saber.']);
      await esc(page, g, null, `${w}: a internet com muitas quedas`);
      g = await abrirPainel(page, botao(main, `Ver o relógio da água, ${LOJA_COMPRIDA}`), 'O relógio da água', `${w}: o relógio com milhões`, ['Foram 1.234.560 litros.']);
      await esc(page, g, null, `${w}: o relógio com milhões`);
      await fim(t, `${w}: o consumo com milhões`);
    });
  }

  // ───────────────────────────────────────────── a mensagem à operadora ─────────────
  const W = 1280;
  await parte(async () => {
    const t = await abrir(W);
    const { page, main, S } = t;
    await foi(() => consultas(S, TAXAS), [{ mes: CONCILIACAO.DEZEMBRO }], 'o vale lê uma vez, no mês que a tela está mostrando');
    await tocar(botao(main, 'Abrir: Vale Sol'));
    const g = painel(page, 'Vale Sol');
    await botao(g, 'Ver a reclamação').click();
    const d = mandarPara(page);
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    await mandou(S, PREVIA, [{ loja: CENTRO_DO_VALE, mes: '2026-12', operadora: 'Vale Sol' }], 'ver a mensagem pede a prévia desta operadora, nesta loja e neste mês, uma vez');
    await assinar(d, { frase: 'enviar 2' });
    ok(await botao(d, 'Mandar').isDisabled(), 'com outro número, nada sai');
    await assinar(d);
    S.proximas[ENVIAR] = [R['recusa · o PIN errado']];
    await botao(d, 'Mandar').click();
    await mostra(d, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado é dito, com quantas restam');
    ok((await d.getByLabel('Digite o seu PIN de aprovação').inputValue()) === '' && (await botao(d, 'Mandar').isDisabled()), 'o campo do PIN esvazia, e nada foi mandado');
    await enviou(S, [DO_ENVIO], 'foi a mensagem que estava na tela, para o contato que estava na tela');

    // A resposta se perde: a tela repete o MESMO envio, com a mesma tentativa.
    S.proximas[ENVIAR] = ['queda'];
    await assinar(d);
    await botao(d, 'Mandar').click();
    await mostra(d, ['Mandando…'], 'enquanto manda, a tela diz');
    ok(await avisou(page, 'Mandado: Vale Sol, por e-mail.'), 'a resposta que se perdeu se resolve sozinha');
    const vezes = await enviou(S, [DO_ENVIO, DO_ENVIO, DO_ENVIO], 'os três envios têm o mesmo corpo');
    ok(vezes[1] === vezes[2] && vezes[0] !== vezes[1], 'a repetição leva a mesma tentativa, e a de depois do PIN errado é outra');
    ok(await sumiu(d), 'o diálogo fecha quando a mensagem foi');
    await semAvisos(page);

    // no que deu: a pessoa conta, e pode desfazer
    await botao(g, 'Resolveu').click();
    ok(await avisou(page, 'Resolveu, segundo Paulo.'), 'resolveu, e quem disse');
    await veioDe(botao(g, 'Desfazer'), 'dá para desfazer');
    await semOTrecho(g, 'Quando ela chegar', 'com a resposta contada, não há mais o que esperar');
    await semAvisos(page);
    await botao(g, 'Desfazer').click();
    ok(await avisou(page, 'Desfeito.'), 'desfeito');
    await semAvisos(page);
    await botao(g, 'Não resolveu').click();
    await mostra(g, ['Não resolveu. A denúncia é no Ministério do Trabalho, e quem faz é você, com a prova daqui.'], 'não resolveu, e o caminho que sobra é da pessoa');
    await mandou(S, DESFECHO, [{ desfecho: 'resolveu' }, { desfecho: null }, { desfecho: 'nao_resolveu' }], 'cada toque manda só o que ela disse');
    await semAvisos(page);
    S.proximas[DESFECHO] = [R['falha · de dentro']];
    await botao(g, 'Desfazer').click();
    await mostra(g, ['Não consegui guardar agora. Tente de novo.', 'Não resolveu. A denúncia'], 'a falha é dita, e o que estava guardado continua na tela');
    ok((await g.getByRole('link', { name: 'Abrir o site do gov.br' }).getAttribute('href')) === 'https://www.gov.br/pt-br/servicos/realizar-denuncia-trabalhista', 'a denúncia abre no site do governo');
    await fim(t, 'a mensagem à operadora');
  });
  await parte(async () => {
    // Os números mudaram no meio: a mensagem velha não sai, e a nova pede a confirmação de novo.
    const t = await abrir(W);
    const { page, main, S } = t;
    let d = await ateMandar(t);
    await assinar(d);
    Object.assign(S, { enviada: 'enviar · não sei se foi' });
    S.previas['Vale Sol'] = 'prévia · com os números de agora';
    S.proximas[ENVIAR] = [R['recusa · os números mudaram']];
    await botao(d, 'Mandar').click();
    await mostra(d, ['Os números mudaram enquanto você olhava. Confira a mensagem antes de mandar.'], 'os números mudaram: a tela diz');
    const caixa = d.getByLabel('A mensagem', { exact: true });
    ok(await ate(async () => (await caixa.inputValue()).includes('5,2%')), 'e mostra a mensagem com os de agora');
    ok((await d.getByLabel('Para mandar, digite enviar 1').inputValue()) === '' && (await botao(d, 'Mandar').isDisabled()), 'a frase se digita de novo');
    await assinar(d);
    await botao(d, 'Mandar').click();
    await mostra(d, ['Não sei se foi', 'Confira com a operadora antes de mandar de novo.', 'Ela recebeu', 'Não chegou'], 'o que não se sabe é dito, e nada sai de novo sozinho');
    await enviou(S, [DO_ENVIO, { ...DO_ENVIO, itens: [{ ...DO_ENVIO.itens[0], id: DE_AGORA.mensagens[0].rascunhoId, versao: 2, texto: DE_AGORA.mensagens[0].texto }] }], 'a segunda é a mensagem de agora, com a versão dela');
    await conferir(page, 'não sei se foi', d.locator('[data-envio="nao_sei"]'));
    await tirar(page, W, 'nao-sei');
    await botao(d, 'Não chegou').click();
    await mostra(d, ['Paulo conferiu com a operadora: não chegou.'], 'a pessoa conferiu, e fica escrito');
    await mandou(S, RESOLVER, [{ envioId: R['enviar · não sei se foi'].envios[0].id, recebeu: false }], 'a conferência diz de que envio é');
    await botao(d, 'Fechar').last().click();
    await mostra(oVale(main), ['Cobrou R$ 164,62 a mais em dezembro. Paulo conferiu com a operadora: não chegou.'], 'e a mensagem volta para o que pede você');

    // Outra pessoa já tinha mandado.
    S.previas['Vale Sol'] = 'prévia · para mandar';
    S.proximas[ENVIAR] = [R['recusa · já mandada']];
    d = await ateMandar(t);
    await assinar(d);
    await botao(d, 'Mandar').click();
    await mostra(d, ['Já tinha sido mandado. Nada saiu de novo.', 'Mandada', 'valesol@operadora.test'], 'a que já foi não sai duas vezes, e a tela mostra a primeira');
    await fim(t, 'os números que mudaram');

    // Uma semana depois, sem resposta.
    const e = await abrir(W, { S: servidor({ vale: 'vale · sem resposta' }), agora: new Date('2027-01-13T12:00:00-03:00') });
    await tocar(botao(e.main, 'Ver: Ver a resposta da Vale Sol, Loja Centro'));
    const g = painel(e.page, 'Vale Sol');
    await mostra(g, ['Era para responder até 12/01/2027. Ligue para a operadora.', 'Resolveu', 'Não resolveu'], 'passou o prazo: a tela manda ligar, e a pessoa conta no que deu');
    await fim(e, 'sem resposta');
  });
  await parte(async () => {
    // A pessoa manda por fora: o texto copiado, e o prazo da resposta começa a contar.
    const S = servidor({ previas: { 'Vale Verde': 'prévia · Vale Verde, para copiar' } });
    const t = await abrir(W, { S });
    const { page, main } = t;
    await tocar(botao(main, 'Ver: Reclamar com a Vale Verde, Loja Centro'));
    const d = painel(page, 'Reclamar com a Vale Verde');
    ok((await d.locator('#pergunta-texto').inputValue()) === COPIAR.texto, 'o texto inteiro à vista');
    await botao(d, 'Copiar o texto').click();
    ok(await ate(async () => (await page.evaluate(() => window.copiado)) === COPIAR.texto), 'copiado como está na tela');
    S.proximas[POR_FORA] = [R['falha · de dentro']];
    await botao(d, 'Já mandei por fora').click();
    ok((await avisou(page, 'Não consegui guardar agora. Tente de novo.')) && (await d.isVisible()), 'a falha é dita, e a mensagem continua aberta');
    await semAvisos(page);
    await botao(d, 'Já mandei por fora').click();
    ok(await avisou(page, 'Mandada por Paulo. Espere a resposta até 12/01/2027.'), 'mandada por fora, com o prazo');
    await mandou(S, POR_FORA, [{}, {}], 'sem inventar nada no corpo');
    ok(await sumiu(botao(main, 'Ver: Reclamar com a Vale Verde, Loja Centro')), 'e sai do que pede você');
    await semAvisos(page);
    await tocar(botao(main, 'Abrir: Vale Verde'));
    const g = painel(page, 'Vale Verde');
    await mostra(g, ['Pagou depois do prazo', 'Mandada por Paulo. Espere a resposta até 12/01/2027.', 'Resolveu', 'Não resolveu'], 'a gaveta conta o mesmo');
    ok(!(await g.locator('[data-envio]').count()), 'sem fingir que foi o Regem que mandou');
    await fim(t, 'mandada por fora');
  });

  // ───────────────────────────────────────────── a lista, o mês, a loja e a planilha ─────────────
  await parte(async () => {
    const t = await abrir(W);
    const { page, main, S } = t;
    const bloco = oVale(main);
    await situacao(bloco, /^Pagou atrasado/).click();
    ok(await sumiu(botao(bloco, 'Abrir: Vale Sol')), 'a situação filtra');
    await bloco.locator('#vales-busca').fill('lua');
    await mostra(bloco, ['Nenhuma operadora com esse filtro'], 'busca e situação juntas');
    await botao(bloco, 'Limpar os filtros').click();
    await bloco.locator('#vales-busca').fill('VERDE');
    await mostra(bloco, ['1 de 3 operadoras'], 'a busca acha sem ligar para maiúscula, e a contagem acompanha');
    ok(!(await botao(bloco, 'Abrir: Vale Lua').count()), 'só a procurada');
    await bloco.locator('#vales-busca').fill('');

    await tocar(botao(bloco, 'Abrir: Vale Sol'));
    let g = painel(page, 'Vale Sol');
    let [baixado] = await Promise.all([page.waitForEvent('download'), botao(g, 'Baixar as vendas da Vale Sol').click()]);
    ok(baixado.suggestedFilename() === 'vale-vale-sol-2026-12.csv', `a planilha tem o nome da operadora e o mês (${baixado.suggestedFilename()})`);
    let linhas = (await readFile(await baixado.path(), 'utf8')).replace(/^\ufeff/, '').trim().split(/\r?\n/);
    ok(linhas.length === 2 && linhas[0].includes('Vendas de') && linhas[1].includes('01/12/2026') && linhas[1].includes('8420,00') && linhas[1].includes('429,42'), `o relatório por lote diz os dias, o valor e a taxa (${umaLinha(linhas.join(' | '), 200)})`);
    await foi(() => consultas(S, PROVA), [{ loja: CENTRO_DO_VALE, mes: '2026-12', operadora: 'Vale Sol' }], 'a planilha é desta operadora, nesta loja e neste mês');
    S.prova = 'prova · uma a uma';
    [baixado] = await Promise.all([page.waitForEvent('download'), botao(g, 'Baixar as vendas da Vale Sol').click()]);
    linhas = (await readFile(await baixado.path(), 'utf8')).replace(/^\ufeff/, '').trim().split(/\r?\n/);
    ok(linhas.length === 3 && linhas[0].includes('Nº da venda') && linhas[1].includes('P-1001'), `com as vendas uma a uma, cada uma numa linha (${umaLinha(linhas.join(' | '), 200)})`);
    S.proximas[PROVA] = [R['falha · de dentro']];
    await botao(g, 'Baixar as vendas da Vale Sol').click();
    ok(await avisou(page, 'Não consegui montar a planilha agora. Tente de novo.'), 'a planilha que não saiu é dita');
    await semAvisos(page);
    await esc(page, g, null, 'a gaveta da operadora');

    // o mês e a loja são os da tela de cima
    await main.locator('#taxas-mes').selectOption('2026-11');
    await mostra(oVale(main), ['Nenhum relatório de vale em novembro', 'O último que chegou é o de dezembro de 2026.'], 'o mês sem relatório diz qual foi o último');
    await botao(oVale(main), 'Ver dezembro de 2026').click();
    await mostra(oVale(main), ['Os vales de dezembro'], 'e leva até ele');
    ok((await main.locator('#taxas-mes').inputValue()) === '2026-12', 'com o mês da tela junto');
    await main.locator('#taxas-loja').selectOption(CONCILIACAO.NORTE);
    await mostra(oVale(main), ['Ver a antecipação da maquininha', 'Nenhum relatório de vale em dezembro', 'Quando o relatório da operadora entrar na conciliação'], 'a loja escolhida filtra o vale também');
    await foi(() => consultas(S, TAXAS).at(-1), { mes: '2026-12', loja: CONCILIACAO.NORTE }, 'a leitura leva o mês e a loja');
    await fim(t, 'a lista dos vales');

    // o texto que a pessoa copia
    const c = await abrir(W);
    await tocar(botao(c.main, 'Ver: Ver a antecipação da Loja Norte'));
    const d = painel(c.page, 'Desligar a antecipação');
    await botao(d, 'Copiar o texto').click();
    ok(await ate(async () => espacos(await c.page.evaluate(() => window.copiado ?? '')) === espacos(R.vale.antecipacoes[0].texto)), 'o pedido para desligar é copiado inteiro');
    ok(!envios(c.S, PREVIA).length && !c.S.envios.length, 'e o Regem não desliga nada');
    await fim(c, 'a antecipação');
  });

  // ───────────────────────────────────────────── o que falta, o que falhou e o gerente ─────────────
  await parte(async () => {
    for (const [vale, trechos, rotulo] of [
      ['vale · a norma sem leitura', ['Ainda não dá para comparar com o limite', 'A DMS ainda não leu a norma', 'Sem comparar', 'Vale Sol'], 'sem a leitura da norma, mostra o que cobrou e não compara'],
      ['vale · a norma desligada', ['A comparação com o limite está desligada', 'A DMS parou de usar este limite', 'Se a regra voltar, a comparação volta sozinha.'], 'com a norma desligada na DMS, também'],
      ['vale · a conferência desligada', ['A conferência do vale está desligada', 'Para ligar, abra "Ajustes", aqui em cima.', 'A antecipação ligada'], 'com a conferência desligada, o resto continua'],
    ]) {
      const t = await abrir(W, { S: servidor({ vale }) });
      await mostra(oVale(t.main), trechos, rotulo);
      ok(!(await botao(t.main, 'Ver: Reclamar com a Vale Sol, Loja Centro').count()), `${rotulo}: e nada de reclamação`);
      await fim(t, rotulo);
    }
    // Sem a conciliação: a aba existe só para o presidente, e diz o que falta ligar, sem número.
    const s = await abrir(W, { S: servidor({ conciliacao: false, vale: 'vale · sem a conciliação' }) });
    await mostra(oVale(s.main), ['Falta ligar a conciliação', 'É ela que lê o relatório da operadora do vale e o da maquininha.'], 'sem a conciliação, a tela diz o que falta');
    const semNada = await texto(oVale(s.main));
    ok(!/\d+,\d|R\$|%/.test(semNada), `e nenhum número aparece (${umaLinha(semNada, 200)})`);
    ok(!s.B.pedidos.some((x) => x.startsWith('GET /conciliacao/taxas')), 'e a conciliação nem é lida');
    await fim(s, 'sem a conciliação');
  });
  await parte(async () => {
    const S = servidor();
    S.proximas[TAXAS] = [R['falha · de dentro']];
    const t = await abrir(W, { S });
    await mostra(oVale(t.main), ['Não consegui ler o vale e a maquininha agora.'], 'a falha é dita, sem o texto de dentro');
    await botao(oVale(t.main), 'Tentar de novo').click();
    await mostra(oVale(t.main), ['Os vales de dezembro'], 'e tentar de novo traz a tela');
    // A releitura que falha guarda o que já estava na tela.
    S.previas['Vale Verde'] = 'prévia · esperando a leitura';
    await tocar(botao(t.main, 'Ver: Reclamar com a Vale Verde, Loja Centro'));
    const d = painel(t.page, 'Reclamar com a Vale Verde');
    await mostra(d, ['A mensagem ainda não pode sair'], 'a que espera a leitura');
    S.proximas[TAXAS] = ['queda'];
    await botao(d, 'Fechar').last().click();
    await mostra(oVale(t.main), ['O que está aqui é da leitura de antes.', 'Os vales de dezembro'], 'a leitura que caiu não apaga a tela');
    await botao(oVale(t.main), 'Tentar de novo').click();
    await mostra(oVale(t.main), ['A DMS precisa ler a norma hoje antes de a mensagem sair. O pedido já foi feito.'], 'a leitura nova diz que o pedido foi feito');
    // A prévia que falhou: nada foi mandado, e dá para tentar de novo.
    S.proximas[PREVIA] = [R['falha · de dentro']];
    S.previas['Vale Verde'] = 'prévia · Vale Verde, para copiar';
    await tocar(botao(t.main, 'Ver: Reclamar com a Vale Verde, Loja Centro'));
    const m = painel(t.page, 'Reclamar com a Vale Verde');
    await mostra(m, ['Não consegui preparar a mensagem agora. Nada foi mandado.'], 'a mensagem que não ficou pronta é dita');
    await botao(m, 'Tentar de novo').click();
    await mostra(m, ['Esta, você manda'], 'e tentar de novo a traz');
    await fim(t, 'as falhas do vale');
  });
  await parte(async () => {
    const g = await abrir(W, { S: servidor({ quem: 'gerente' }) });
    await mostra(oVale(g.main), ['As taxas ficam com o presidente. Se um cliente reclamar que o vale não passou, anote a operadora e a hora.'], 'o gerente sabe o que fazer, e não vê taxa nenhuma');
    ok(!(await oVale(g.main).getByRole('button').count()), 'nem ajuste, nem botão');
    await fim(g, 'o gerente nas taxas');
    const d = await abrir(W, { S: servidor({ ligado: false }), espera: '#taxas-lista' });
    await ate(() => consultas(d.S, LIGADO).length > 0, 3000);
    ok(!(await oVale(d.main).count()) && !consultas(d.S, TAXAS).length, 'desligado, "Taxas do mês" é a de sempre, e nada do vale é pedido');
    await fim(d, 'desligado, nas taxas');
    // Com os dois desligados, a aba nem existe.
    const n = await abrir(W, { S: servidor({ ligado: false, conciliacao: false }), espera: 'h1' });
    await ate(() => consultas(n.S, LIGADO).length > 0, 3000);
    ok(!(await botao(n.main, 'Taxas do mês').count()), 'sem a conciliação e sem o lucro, Formas de pagamento é a de sempre');
    await fim(n, 'os dois desligados');
  });

  // ───────────────────────────────────────────── a luz e a internet ─────────────
  await parte(async () => {
    const t = await abrir(W, { caminho: NO_CONSUMO });
    const { page, main, S } = t;
    let g = await abrirConta(page, main, 'Luz', 'Loja Centro');
    const antes = await asPartes(g);
    ok(antes.length === 2 && antes[0].includes('R$ 128,22') && antes[1].includes('Não deu para separar') && antes[1].includes('R$ 462,86'), `o que não deu para separar aparece com esse nome (${umaLinha(antes.join(' | '), 300)})`);
    const agora = daIluminacao(g, 'Dezembro de 2026');
    ok(await agora.salvar.isDisabled(), 'sem mudar nada, não há o que salvar');
    await agora.campo.fill('abc');
    await agora.salvar.click();
    await mostra(g, ['Escreva o valor em reais, ou deixe vazio.'], 'o que não é valor é dito no campo');
    ok(!envios(S, ILUMINACAO).length, 'e nada foi mandado');
    S.proximas[ILUMINACAO] = [R['recusa · a iluminação maior que a conta']];
    await agora.campo.fill('5.000,00');
    await agora.salvar.click();
    await mostra(g, ['A iluminação da rua não pode ser maior que a conta. Confira o valor.'], 'a recusa do servidor aparece no campo');
    ok((await agora.campo.inputValue()) === '5.000,00', 'com o que a pessoa escreveu');
    const deAntes = daIluminacao(g, 'Dezembro de 2025');
    await deAntes.campo.fill('70,02');
    await deAntes.salvar.click();
    ok(await avisou(page, 'Guardado. Refiz a conta.'), 'guardada a de antes');
    ok((await agora.campo.inputValue()) === '5.000,00', 'a releitura não apaga o que está escrito no outro campo');
    await agora.campo.fill('75');
    await agora.salvar.click();
    ok(await ate(async () => (await asPartes(g)).length === 4), 'com as duas, a diferença se separa em quatro');
    const partes = R['consumo · com a iluminação'].contas[0].porQue;
    ok(partes.partes.reduce((s, p) => s + p.centavos, 0) === partes.diferencaCentavos, 'e as partes somam a diferença, no centavo');
    await mandou(
      S, ILUMINACAO,
      [{ loja: CENTRO, mes: '2026-12', centavos: 500000 }, { loja: CENTRO, mes: '2025-12', centavos: 7002 }, { loja: CENTRO, mes: '2026-12', centavos: 7500 }],
      'cada um com a loja, o mês e os centavos',
    );
    await semAvisos(page);
    S.proximas[ILUMINACAO] = [{ status: 201, corpo: { loja: CENTRO, mes: '2026-12', centavos: null } }];
    await agora.campo.fill('');
    await agora.salvar.click();
    ok(await avisou(page, 'Valor apagado.'), 'vazio apaga o que foi dito');
    ok(envios(S, ILUMINACAO).at(-1).centavos === null, 'e vai como vazio, nunca como zero');
    ok((await g.getByRole('link', { name: 'Ver a conta guardada' }).getAttribute('href')) === `/vencimentos?papel=${R.consumo.contas[0].papelId}`, 'a conta guardada abre em Vencimentos');
    await esc(page, g, null, 'a conta de luz');
    await semAvisos(page);
    await tocar(botao(main, 'Ver a conta'));
    await veioDe(painel(page, 'Conta de luz'), '"No radar" leva à conta com a simulação');
    await esc(page, painel(page, 'Conta de luz'), null, 'a conta de luz, pelo radar');

    // o contrato da internet
    g = await abrirConta(page, main, 'Internet', 'Loja Norte');
    const [porMes, fidelidade, salvar] = [g.getByLabel('Por mês, em reais'), g.getByLabel('Fidelidade até'), botao(g, 'Salvar o contrato')];
    ok((await porMes.inputValue()) === '189,90' && (await fidelidade.inputValue()) === '2027-03-06' && (await salvar.isDisabled()), 'o contrato vem com o que está guardado');
    await porMes.fill('0');
    await salvar.click();
    await mostra(g, ['Escreva quanto você paga por mês, ou deixe vazio.'], 'zero não é um contrato');
    S.proximas[INTERNET] = [R['recusa · o contrato mudou']];
    await porMes.fill('209,90');
    await fidelidade.fill('2027-09-30');
    await salvar.click();
    await mostra(g, ['Alguém mudou estes dados enquanto você olhava. Confira como estão agora e tente de novo.'], 'se outra pessoa mudou no meio, a tela diz');
    ok((await porMes.inputValue()) === '209,90' && (await fidelidade.inputValue()) === '2027-09-30', 'e o que a pessoa escreveu continua nos campos');
    await salvar.click();
    ok(await avisou(page, 'Contrato guardado.'), 'guardado na segunda');
    const contrato = { loja: NORTE, mensalCentavos: 20990, fidelidadeAte: '2027-09-30', versao: 1 };
    await mandou(S, INTERNET, [contrato, contrato], 'com a loja, os centavos, o dia e a versão que a tela mostrou');
    await mostra(g, ['Eu aviso em 01/08, 60 dias antes de a fidelidade acabar.', 'Guardado por Paulo: R$ 209,90 por mês, fidelidade até 30/09.'], 'a gaveta relê e diz quando avisa');
    ok(!(await main.getByText('Decidir sobre a internet, Loja Norte').count()), 'e o pedido sai da lista');
    await fim(t, 'a luz e a internet');
  });

  // ───────────────────────────────────────────── o relógio da água ─────────────
  await parte(async () => {
    const t = await abrir(W, { S: servidor({ quem: 'gerente', consumo: 'relógio · a gerente com o pedido', foto: 'foto · sem o número' }), caminho: NO_CONSUMO, agora: NA_NOITE });
    const { page, main, S } = t;
    await tocar(botao(main, 'Mandar as fotos: As duas fotos do relógio da água'));
    const g = painel(page, 'O relógio da água');
    const campo = g.getByLabel('O número do relógio, em m³');
    ok(!(await botao(g, 'Não precisa mais das fotos').count()) && !(await botao(g, 'Pedir as duas fotos').count()), 'quem pede e quem desiste é o presidente');
    await botao(g, 'É isso, guardar').click();
    await mostra(g, ['Escreva o número que está no relógio, ou tire a foto.'], 'sem número, nada vai');
    ok(!envios(S, FECHOU).length, 'e nada foi mandado');
    await g.locator('input[type="file"]').first().setInputFiles(fotoDoVisor());
    await mostra(g, ['Não deu para ter certeza do número nesta foto. Escreva o que está no relógio.'], 'a foto sem número pede para escrever');
    ok((await campo.inputValue()) === '', 'e o campo não ganha um chute');
    S.foto = 'foto · lida';
    await g.locator('input[type="file"]').first().setInputFiles(fotoDoVisor());
    ok(await ate(async () => (await campo.inputValue()) === '1.284,60'), 'a foto boa propõe o número');
    await foi(() => S.envios.filter((e) => e.rota === FOTO).map((e) => [e.id, Object.keys(e.corpo)]), [[PEDIDO.id, ['file']], [PEDIDO.id, ['file']]], 'a foto vai sozinha, no pedido certo');
    await botao(g, 'É isso, guardar').click();
    ok(await avisou(page, 'Guardado. Falta a foto de amanhã cedo.'), 'guardada a primeira');
    await mandou(S, FECHOU, [{ numero: '1.284,60', versao: 1 }], 'vai o número que a pessoa confirmou, e a versão do pedido');
    await semAvisos(page);
    await veioDe(g.locator('[data-relogio="abrir"]'), 'a gaveta passa para a de amanhã');
    ok((await campo.inputValue()) === '', 'com o campo vazio');
    for (const [recusa, numero, dito] of [
      ['recusa · a segunda foto cedo', '1.285,42', 'A primeira foto tem menos de 2 horas.'],
      ['recusa · o número para trás', '1.284,10', 'o relógio não anda para trás. Confira os dois.'],
    ]) {
      S.proximas[ABRIU] = [R[recusa]];
      await campo.fill(numero);
      await botao(g, 'É isso, guardar').click();
      await mostra(g, [dito], `a recusa é dita: ${dito}`);
      ok((await campo.inputValue()) === numero, 'e o número continua no campo, para conferir');
    }
    await campo.fill('1.285,42');
    await botao(g, 'É isso, guardar').click();
    ok(await avisou(page, 'Guardado. A noite está medida.'), 'a segunda foto fecha a noite');
    await mostra(g, ['Correu água com a loja fechada', 'Foram 820 litros.', '1.285,42 m³'], 'com quantos litros passaram');
    ok(!(await botao(g, 'Já resolvi').count()), 'quem diz que resolveu é o presidente');
    await foi(() => envios(S, ABRIU).at(-1), { numero: '1.285,42', versao: 2 }, 'com a versão de depois da primeira');
    await fim(t, 'as duas fotos');
  });
  await parte(async () => {
    // o presidente pede, encontra um pedido aberto, desiste e diz que resolveu
    const t = await abrir(W, { S: servidor({ consumo: 'relógio · antes do pedido' }), caminho: NO_CONSUMO, agora: NA_NOITE });
    const { page, main, S } = t;
    await tocar(botao(main, 'Abrir: Água, Loja Centro'));
    await botao(painel(page, 'Conta de água'), 'Ver o relógio').click();
    let g = painel(page, 'O relógio da água');
    await botao(g, 'Pedir as duas fotos').click();
    ok(await avisou(page, 'Pedido feito. O gerente vê aqui e em Contas de consumo.'), 'pedido feito');
    await mandou(S, PEDIR, [{ loja: PEDIDO.unidadeId }], 'para esta loja');
    await semAvisos(page);
    await botao(g, 'Não precisa mais das fotos').click();
    ok((await avisou(page, 'Pedido cancelado.')) && (await sumiu(g)), 'a pessoa desiste, e a gaveta fecha');
    await mandou(S, CANCELAR, [{ versao: 1 }], 'com a versão do pedido');
    await semAvisos(page);
    S.jaPedido = true;
    await tocar(botao(main, 'Pedir as duas fotos do relógio, Loja Centro'));
    await botao(g, 'Pedir as duas fotos').click();
    ok(await avisou(page, 'Já havia um pedido aberto nesta loja.'), 'o segundo pedido não faz outro');
    await fim(t, 'o pedido do relógio');

    const r = await abrir(W, { S: servidor({ consumo: 'relógio · a tela com a noite medida' }), caminho: NO_CONSUMO, agora: DE_MANHA });
    await mostra(r.main, ['A água correu com a loja fechada, Loja Centro', 'Foram 820 litros numa noite, pelas duas fotos do relógio.'], 'a noite medida vai para o alto da tela');
    await tocar(botao(r.main, 'Ver: Chamar o encanador, Loja Centro'));
    g = painel(r.page, 'O relógio da água');
    ok((await g.getByRole('link', { name: 'Abrir pedido em Manutenção' }).getAttribute('href')) === '/manutencao', 'o pedido de conserto é em Manutenção');
    await botao(g, 'Já resolvi').click();
    await mostra(g, ['Passaram 820 litros, e já foi resolvido', 'Para ter certeza, meça outra noite.'], 'resolvido, com quem disse');
    await mandou(r.S, RESOLVI, [{ versao: 3 }], 'com a versão da noite');
    ok(await sumiu(botao(r.main, 'Ver: Chamar o encanador, Loja Centro')), 'e sai do que pede você');
    await fim(r, 'a noite resolvida');
  });

  // ───────────────────────────────────────────── os endereços, as lojas e os ajustes ─────────────
  await parte(async () => {
    const t = await abrir(W, { caminho: NO_CONSUMO });
    const { page, main, S } = t;
    const guardar = main.getByRole('link', { name: 'Guardar a conta: A conta de luz não chegou, Loja Norte', exact: true });
    const emManutencao = main.getByRole('link', { name: 'Ver em Manutenção: Seguir o pedido à distribuidora, Loja Norte', exact: true });
    const [aConta, oCaso] = [await guardar.getAttribute('href'), await emManutencao.getAttribute('href')];
    ok(aConta === '/vencimentos' && oCaso === `/manutencao?parte=luz&abrir=${R.consumo.pede[0].alvo}`, `cada pedido leva ao lugar dele (${aConta}, ${oCaso})`);
    await tocar(botao(main, 'Ver: Decidir sobre a internet, Loja Norte'));
    await veioDe(painel(page, 'Internet'), 'a fidelidade abre a internet da loja');
    await esc(page, painel(page, 'Internet'), null, 'a internet');
    await main.locator('#consumo-loja').selectOption(NORTE);
    await mostra(oConsumo(main), ['Nenhuma conta fora do normal', '3 contas'], 'a loja filtra tudo');
    ok(!(await botao(main, 'Abrir: Água, Loja Centro').count()), 'e a conta da outra loja sai da tela');
    await foi(() => consultas(S, CONSUMO), [{}, { loja: NORTE }], 'uma leitura por escolha');

    // só o ajuste que mudou vai à porta, e a tela relê
    await tocar(botao(main, 'Ajustes'));
    const g = painel(page, 'Ajustes');
    await g.locator('#lucro-ajustes-consumoAcima').selectOption('30');
    await g.locator('#lucro-ajustes-aguaSemanal').click();
    await botao(g, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes salvos');
    await mandou(S, SALVAR, [{ consumoAcima: 30, aguaSemanal: true }], 'só os dois que mudaram');
    ok(await ate(() => consultas(S, CONSUMO).length === 3), 'e a tela lê de novo');
    await fim(t, 'os lugares e os ajustes');

    // o endereço de um aviso: a loja dele, já na gaveta
    for (const [q, nome, trecho] of [
      [`agua&loja=${CENTRO}`, 'Conta de água', 'Loja Centro'],
      [`internet&loja=${NORTE}`, 'Internet', 'Loja Norte'],
      ['luz', 'Conta de luz', 'Loja Centro'],
    ]) {
      const e = await abrir(W, { caminho: `/financeiro?consumo=${q}` });
      const aberta = painel(e.page, nome);
      await mostra(aberta, [trecho], `o endereço ?consumo=${q.split('&')[0]} abre a gaveta`);
      ok(!e.page.url().includes('loja='), 'e a loja sai do endereço');
      await fim(e, `o endereço ?consumo=${q.split('&')[0]}`);
    }
    const r = await abrir(W, { S: servidor({ consumo: 'relógio · a tela com a noite medida' }), caminho: '/financeiro?consumo=relogio', agora: DE_MANHA });
    await mostra(painel(r.page, 'O relógio da água'), ['Correu água com a loja fechada'], 'e o do relógio também');
    await fim(r, 'o endereço do relógio');
  });

  // ───────────────────────────────────────────── a gerente, o que falta e o desligado ─────────────
  await parte(async () => {
    const t = await abrir(W, { S: servidor({ quem: 'gerente', comFinanceiro: false, consumo: 'consumo · da gerente', noMenu: true }), caminho: NO_CONSUMO, espera: 'section[aria-labelledby="contas-de-consumo"]' });
    const { page, main } = t;
    await mostra(main, ['Contas de consumo', 'A água gastou 43,6% a mais por dia', 'Por dia, 1,2% a mais que em dezembro de 2025.'], 'a gerente vê o consumo da loja dela');
    const doBloco = main.locator('section[aria-labelledby="contas-de-consumo"]');
    ok(!DINHEIRO.test(await texto(doBloco)), 'e nenhum valor em reais');
    ok(!(await botao(doBloco, 'Ajustes').count()) && !(await doBloco.getByText('No radar', { exact: true }).count()) && !(await doBloco.getByText('Valor', { exact: true }).count()), 'sem os ajustes, sem o que é do presidente e sem a coluna do valor');
    await tocar(botao(main, 'Ver: A água gastou 43,6% a mais por dia'));
    let g = painel(page, 'Conta de água');
    await mostra(g, ['O consumo por dia subiu 43,6%', 'A conta', '46 m³'], 'a gaveta da conta diz o consumo');
    ok(!DINHEIRO.test(await texto(g)), 'também sem reais');
    await esc(page, g, null, 'a conta da gerente');
    await tocar(botao(main, 'Abrir: Luz'));
    g = painel(page, 'Conta de luz');
    ok(!(await g.getByLabel('Dezembro de 2026, em reais').count()) && !DINHEIRO.test(await texto(g)), 'e na luz ela não informa a iluminação da rua');
    await esc(page, g, null, 'a luz da gerente');
    const item = page.getByRole('link', { name: 'Contas de consumo', exact: true });
    ok((await item.count()) > 0 && (await item.first().getAttribute('href')) === '/financeiro?consumo=contas', 'o menu dela tem o item próprio');
    await fim(t, 'a gerente');

    const n = await abrir(W, { S: servidor({ quem: 'gerente', consumo: 'relógio · o gerente com a noite perdida' }), caminho: NO_CONSUMO, agora: DE_MANHA });
    await tocar(botao(n.main, 'Mandar as fotos: As duas fotos do relógio da água'));
    await mostra(painel(n.page, 'O relógio da água'), ['A primeira foto já passou da noite dela', 'Tire outra hoje, ao fechar.', 'Hoje, ao fechar'], 'a noite perdida começa de novo');
    await fim(n, 'a noite perdida');
  });
  await parte(async () => {
    for (const [consumo, trechos, rotulo] of [
      ['consumo · nenhuma conta', ['Nenhuma conta lida ainda', 'Guarde a conta de luz, de água ou de gás em Vencimentos.', 'Nada pede você agora.', 'Esta loja não tem o servidor do Regem. É por ele que eu vejo as quedas.'], 'sem nenhuma conta lida'],
      ['consumo · sem o leitor', ['Falta ligar o leitor de documentos', 'É ele que lê o consumo de cada conta.'], 'sem o leitor de documentos'],
    ]) {
      const t = await abrir(W, { S: servidor({ consumo }), caminho: NO_CONSUMO });
      await mostra(oConsumo(t.main), trechos, rotulo);
      await fim(t, rotulo);
    }
    const S = servidor();
    S.proximas[CONSUMO] = [R['falha · de dentro']];
    const f = await abrir(W, { S, caminho: NO_CONSUMO, espera: 'text=Não consegui ler as contas de consumo agora.' });
    await botao(f.main, 'Tentar de novo').click();
    await veioDe(oConsumo(f.main), 'a falha é dita, e tentar de novo traz a tela');
    await fim(f, 'a falha do consumo');

    // desligado: a aba não existe, e o endereço cai em "A pagar"
    const d = await abrir(W, { S: servidor({ ligado: false }), caminho: NO_CONSUMO, espera: 'h1' });
    const abas = d.main.getByRole('group', { name: 'Partes do Financeiro', exact: true });
    ok(await ate(async () => (await botao(abas, 'A pagar').getAttribute('aria-pressed').catch(() => null)) === 'true', 8000), 'desligado, o endereço cai em "A pagar"');
    ok(!(await botao(abas, 'Contas de consumo').count()) && !consultas(d.S, CONSUMO).length, 'sem a aba, e sem pedir nada');
    await fim(d, 'desligado, no Financeiro');
    const l = await abrir(W, { caminho: '/financeiro', espera: '[role="group"][aria-label="Partes do Financeiro"]' });
    const aba = botao(l.main.getByRole('group', { name: 'Partes do Financeiro', exact: true }), 'Contas de consumo');
    await veioDe(aba, 'ligado, a aba está entre as partes do Financeiro');
    ok(!consultas(l.S, CONSUMO).length, 'e só lê quando é aberta');
    await aba.click();
    await veioDe(oConsumo(l.main), 'e abre pelo toque');

    await fim(l, 'a aba do consumo');
  });
}
