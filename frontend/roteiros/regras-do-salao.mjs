// Roteiro de tela — AS REGRAS DO SALÃO (migs 649, 658 e 663 — `mockups/regem-salao-e-treino.html`, ST-1 a ST-8): Checklist & registros › Salão,
// com "Placas e noites" e "Cobranças da conta". As respostas são as do servidor (`regras-do-salao-simulada.mjs`), gravadas em 19/01/2027. O aviso
// na hora de lançar tem o roteiro dele (`aviso-da-conta.mjs`), e os treinos, a lista da noite e a reclamação do som, o deles (`treino-da-equipe.mjs`).
//
//  • Em cada largura, com CADA peça ABERTA: a aba com e sem show, a placa, a arte, a foto, o papel velho, a foto apagada, a noite, a troca, a
//    porta, o curso, marcar, mudar e desmarcar o show, as respostas da loja, os ajustes com a barra e o "Sair sem salvar?", as cobranças, a
//    decisão, os itens do cardápio, os nomes compridos, a primeira vez, a loja sem cidade, tudo no lugar e a vista do gerente.
//  • Numa largura: com a peça desligada, a tela é a de sempre; a falha de dentro sem a frase dela (V37); o corpo de cada envio, campo a campo
//    (V100, V158); a versão vista e o que mudou no meio (V141); a resposta que se perdeu, repetida com a mesma chave (V149); a foto que sobe antes
//    de guardar; o PDF; a busca, as situações e a loja do endereço; e só o ajuste que mudou indo à porta (V16).
import { alerta, ate, avisou, botao, focoEm, igual, painel, semAvisos, sumiu } from './medidas.mjs';
import { umaLinha } from './comum.mjs';
import { fotoDoVisor } from './cozinha.mjs';
import {
  ABA, AJUSTES, ARTE, CARDAPIO, CENTRO, COBRANCAS, CURSO, DECIDIR, deQuem, DESFAZER_CURSO, DESFAZER_DECISAO, DESMARCAR, deu, ENVIAR_ARQUIVO, envios, FICOU_VELHA, FOTO_NOVA, ITENS, MARCAR, MUDAR, NA_PORTA,
  NOITE, NORTE, palco, PLACA, POR_FOTO, R, RESPOSTAS, SALVAR, segurar, servidor, TIRAR_FOTO, tocar, vezes,
} from './regras-do-salao-simulada.mjs';

const EH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEM_SHOW = R['aba · sem show'];
const COM_SHOW = R['aba · show amanhã'];
const AMANHA = R['noite · amanhã'];
const DO_PRESIDENTE = R['cobranças · presidente'];
const COMPRIDA = R['aba · nomes compridos'];
const NOME_COMPRIDO = COMPRIDA.lojas[0].nome;
const FALHA = R['falha · de dentro'];
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;
const SEM_RESPOSTA = 'A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.';
const MUDOU = 'Alguém mudou isto enquanto você olhava. Confira como está agora e tente de novo.';
const COBRANCAS_NO_ENDERECO = '/docs?aba=salao&parte=cobrancas';
const FALTA_O_CURSO = AMANHA.faltam.find((f) => f.tipo === 'curso').nome;
const pessoaDe = (nome) => AMANHA.podem.find((p) => p.nome === nome).id;
const [CAIO, EVA] = [pessoaDe('Caio'), pessoaDe('Eva')];
const cobranca = (tipo, lojaId = CENTRO.id, aba = DO_PRESIDENTE) => aba.cobrancas.find((c) => c.tipo === tipo && c.lojaId === lojaId);
/** O dia da decisão gravada, no fuso da loja: quem carimba é o banco, e o dia muda a cada gravação das respostas. */
const DECIDIDA = new Date(cobranca('couvert', CENTRO.id, R['cobranças · o couvert não era erro']).decisao.em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
/** O show de amanhã: a noite, com a placa do couvert já podendo ter arte. */
const comShow = (mais = {}) => servidor({ aba: COM_SHOW, placas: { couvert: R['placa · couvert, com o show'] }, ...mais });
const comNomesCompridos = () =>
  servidor({
    aba: COMPRIDA,
    placas: { couvert: R['placa · couvert, nomes compridos'], mulher: R['placa · mulher, nomes compridos'] },
    cobrancas: R['cobranças · nomes compridos'],
    ajustes: { [CENTRO.id]: R['ajustes · nomes compridos'], [NORTE.id]: R['ajustes · norte'] },
  });

export default async function roteiroDoSalao({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto, arquivo: 'regras-do-salao' });
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const marca = (d, nome) => d.getByRole('checkbox', { name: nome, exact: true });
  const campo = (d, rotulo) => d.getByLabel(rotulo, { exact: true });
  const desligado = (b) => ate(() => b.isDisabled());
  /** As linhas da lista: em tabela ou em cartões, cada uma tem o seu "Abrir". */
  const naLista = (main) => main.getByRole('button', { name: /^Abrir: / });
  const fechar = (g) => botao(g, 'Fechar').last();
  /** O envio de número `n` nesta rota: o id nasce na tela, e o resto do corpo é exatamente este. Devolve o id. */
  async function mandou(S, rota, esperado, rotulo, n = 1) {
    await ate(() => envios(S, rota).length >= n, 4000);
    const corpos = envios(S, rota);
    const { id, ...corpo } = corpos.at(-1) ?? {};
    const certo = corpos.length === n && EH_UUID.test(id ?? '') && igual(corpo, esperado);
    ok(certo, `${rotulo}${certo ? '' : ` (${corpos.length} de ${n}; foi: ${umaLinha(JSON.stringify(corpos.at(-1)), 420)})`}`);
    return id;
  }
  /** Abre a gaveta de uma placa pela lista, e a deixa lida. */
  async function abrirPlaca({ page, main }, nome, loja = CENTRO.nome) {
    await tocar(botao(main, `Abrir: ${nome}, ${loja}`));
    const g = painel(page, nome);
    await g.locator('#salao-placa').waitFor({ timeout: 8000 });
    return g;
  }
  async function abrirANoite({ page, main }) {
    await tocar(botao(main, 'Ver a noite'));
    const g = painel(page, 'O show de amanhã');
    await g.locator('#salao-noite').waitFor({ timeout: 8000 });
    return g;
  }
  async function abrirCobranca({ page, main }, c) {
    await tocar(botao(main, `Abrir: ${c.nome}, ${c.loja}`));
    const g = painel(page, c.nome);
    await g.locator('#salao-cobranca').waitFor({ timeout: 8000 });
    return g;
  }

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t, page, main, S, g, d;
    const abrirEm = async (opcoes) => {
      t = await abrir(w, opcoes);
      ({ page, main, S } = t);
    };
    const AS_COBRANCAS = { caminho: COBRANCAS_NO_ENDERECO, espera: '#salao-cobrancas-titulo' };

    await parte(async () => {
      // a véspera do show
      await abrirEm({ S: comShow() });
      await mostra(
        main,
        [
          'As placas e os avisos que a lei pede na sua cidade, com a foto de cada loja.', 'São Paulo, SP e Rio de Janeiro, RJ · 2 lojas', 'Amanhã tem show na Loja Centro, e faltam três coisas',
          'Placa do couvert na entrada; alguém com o curso, das 22:00 à 01:00; quem conta as pessoas na porta.', 'O que pede você', 'Valor do couvert, Loja Centro', 'O próximo show', 'Amanhã, 20/01', 'Das 18:00 à 01:00',
          'Das 20:00 às 23:00', '120 pessoas', 'R$ 12,00 por pessoa', 'Os outros marcados', 'Sábado, 23/01, Loja Norte', 'As placas e os avisos', 'Do lado de fora, na entrada', 'A DMS está conferindo a regra',
          'O que não vale para vocês', 'Só para quem vende comida a quilo', 'Não vale aqui',
        ],
        `${w}: a aba na véspera do show`,
      );
      let [cartoes, tabela] = [0, 0];
      const umaForma = await ate(async () => {
        cartoes = await main.locator('ul[aria-label^="As placas e os avisos que a lei pede"]').count();
        tabela = await main.locator('table caption', { hasText: 'As placas e os avisos que a lei pede' }).count();
        return cartoes + tabela === 1;
      }, 3000);
      ok(umaForma && (w >= 640 || cartoes === 1), `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
      await main.getByText('Os dos últimos 30 dias (2)', { exact: true }).click();
      await mostra(main, ['Sábado, 16/01, Loja Centro', 'Teve show', 'Sábado, 09/01, Loja Norte', 'Não teve show'], `${w}: os shows que já passaram`);
      ok((await botao(main, 'Ver: Sábado, 16/01, Loja Centro').count()) === 1 && !(await botao(main, 'Ver: Sábado, 09/01, Loja Norte').count()), `${w}: o que não teve show não abre`);
      await conferir(page, `${w}: a aba na véspera do show`, page.locator('#salao-titulo'), 'main');
      await tirar(page, w, 'vespera', w < 700 ? 6800 : 2600);

      // a noite, com cada coisa que falta
      g = await abrirPainel(page, botao(main, 'Ver a noite'), 'O show de amanhã', `${w}: a noite`, [
        'Loja Centro, amanhã, 20/01', 'Faltam três coisas', 'Dá tempo de resolver hoje.', 'O que falta', 'Sem o valor avisado antes, o cliente pode não pagar', 'Trocar Ana com Caio resolve', 'A licença diz 120 pessoas',
        'Quem está treinado', '18:00 às 22:00', 'Curso até 10/08/2027', 'Com o curso', '22:00 às 01:00', 'Sem o curso anotado', 'Sem o curso', 'Lei paulista 17.635/2023, art. 1º', 'R$ 12,00 por pessoa, só das 20:00 às 23:00',
        '22:00, o combinado da loja', 'Recolher a varanda', '00:45', 'Ninguém escolhido', 'A licença permite 120 pessoas', 'A lista da noite', 'Ninguém recebeu ainda',
        'Anote a hora e baixe o som. Não discuta com o vizinho, e não anote quem reclamou.',
      ]);
      await tirar(page, w, 'noite', w < 700 ? 2300 : 1900);
      d = await abrirPainel(page, botao(g, `Ver a troca: ${FALTA_O_CURSO}`), 'Trocar dois turnos', `${w}: a troca de turno`, [
        'Está das 18:00 às 22:00. Passa para 22:00 às 01:00', 'Está das 22:00 às 01:00. Passa para 18:00 às 22:00', 'É só uma sugestão: nada mudou na escala.',
      ]);
      ok((await d.getByRole('link', { name: 'Abrir Escalas', exact: true }).getAttribute('href')) === '/escala', `${w}: a troca leva a Escalas`);
      await esc(page, d, g, `${w}: a troca`);
      d = await abrirPainel(page, botao(g, 'Escolher: Quem conta as pessoas na porta'), 'Quem conta na porta', `${w}: quem conta na porta`, ['Ana, na escala desta noite', 'e avisa você perto de 120', 'Combine com ela, ou mande a lista da noite: o nome vai nela.']);
      await esc(page, d, g, `${w}: a porta`);
      d = await abrirPainel(page, botao(g, 'O curso: Bia'), 'O curso', `${w}: o curso de uma pessoa`, ['Bia', 'Vence logo', 'Fez em', '05/02/2026', 'Vale até', '05/02/2027', 'Sem a foto', 'Gil Gerente', 'Desfazer esta anotação', 'Fotografar o certificado', 'vale por um ano']);
      await tirar(page, w, 'curso');
      await esc(page, d, g, `${w}: o curso`);
      d = await abrirPainel(page, botao(g, 'Mudar'), 'Mudar o show', `${w}: mudar o show`, ['O dia não muda por aqui.', 'A loja abre às', 'A música termina às', 'A loja cobra couvert nesta noite', 'O mesmo valor que vai na placa da entrada.']);
      await esc(page, d, g, `${w}: mudar o show`);
      d = await abrirPainel(page, botao(g, 'Desmarcar'), 'Desmarcar o show', `${w}: desmarcar o show`, ['A noite sai da lista. Se o couvert for cobrado nesse dia, quem lança vê o aviso.']);
      await esc(page, d, g, `${w}: desmarcar o show`);
      // a placa que falta, aberta por cima da noite, com a arte
      d = await abrirPainel(page, botao(g, 'Ver a placa: Placa do couvert na entrada'), 'Valor do couvert', `${w}: a placa por cima da noite`, [
        'Nenhuma foto ainda.', 'O que a lei diz', 'Lei paulista 17.832/2023, art. 103', 'Na entrada e no cardápio.', 'A cada 3 meses, e depois de pintura ou reforma.',
      ]);
      const arte = await abrirPainel(page, botao(d, 'Ver a arte'), 'A arte para imprimir', `${w}: a arte`, [
        'Couvert artístico: R$ 12,00 por pessoa', 'Só com música ao vivo, das 20:00 às 23:00', 'A4, em preto e branco', 'Depois de colar, mande a foto.', 'A placa também mostra o valor do ingresso, quando houver.', 'Baixar o PDF',
      ]);
      await tirar(page, w, 'arte');
      await esc(page, arte, d, `${w}: a arte`);
      await esc(page, d, g, `${w}: a placa por cima da noite`);
      await esc(page, g, null, `${w}: a noite`);
      // a noite que passou, e marcar um show
      g = await abrirPainel(page, botao(main, 'Ver: Sábado, 16/01, Loja Centro'), 'O show de 16/01', `${w}: a noite que passou`, [
        'Esta noite já passou', 'Se a banda não veio, diga aqui', 'Ninguém está na escala desta noite ainda.',
      ]);
      await semOTrecho(g, 'O que falta', `${w}: na noite que passou, nada falta`);
      d = await abrirPainel(page, botao(g, 'Não teve show'), 'Não teve show', `${w}: não teve show`, ['O show estava marcado e não aconteceu.', 'passam a aparecer em "Cobranças da conta"']);
      await esc(page, d, g, `${w}: não teve show`);
      await esc(page, g, null, `${w}: a noite que passou`);
      d = await abrirPainel(page, botao(main, 'Marcar um show'), 'Marcar um show', `${w}: marcar um show`, ['Loja Norte', 'O dia do show', 'Vale também para um show que já aconteceu, até 30 dias atrás.', 'Couvert, por pessoa']);
      ok((await campo(d, 'A música começa às').inputValue()) === '20:00' && (await campo(d, 'Couvert, por pessoa').inputValue()) === '12,00', `${w}: começa pelas horas do próximo show da loja`);
      await tirar(page, w, 'marcar');
      await esc(page, d, null, `${w}: marcar um show`);
      await fim(t, `${w}, a véspera do show`);
    });

    await parte(async () => {
      // as placas, com o papel velho, a foto por refazer e a regra que a DMS confere
      await abrirEm({ S: servidor() });
      const faltam = SEM_SHOW.placas.filter((p) => p.situacao === 'falta').length;
      await mostra(
        main,
        [
          `Faltam ${faltam} avisos, em 2 lojas`, 'E 2 papéis estão velhos, na Loja Centro.', 'Nenhum show marcado.', 'Quando houver, o que falta para a noite aparece aqui.', 'O papel rasgou na pintura do banheiro',
          'O papel está com um preço antigo', 'Passou de 3 meses', 'A próxima é em 04/04', 'Só para quem vende comida a quilo',
        ],
        `${w}: a aba das placas`,
      );
      await conferir(page, `${w}: a aba das placas`, page.locator('#salao-titulo'), 'main');
      await tirar(page, w, 'placas', w < 700 ? 6200 : 2400);
      g = await abrirPainel(page, botao(main, 'Abrir: Ajuda à mulher em risco, Loja Centro'), 'Ajuda à mulher em risco', `${w}: o papel velho`, [
        'Está velha', 'O papel rasgou na pintura do banheiro.', 'num lugar fácil de ver e dentro de todo banheiro feminino', 'Foto de 15/12/2026, Gil Gerente', 'Ficou velha: O papel rasgou na pintura do banheiro',
      ]);
      ok(!(await botao(g, 'Ficou velha: 15/12/2026').count()), `${w}: o papel que já ficou velho não pergunta de novo`);
      await tirar(page, w, 'papel-velho');
      d = await abrirPainel(page, botao(g, 'Mandar a foto'), 'Mandar a foto', `${w}: mandar a foto`, ['Ajuda à mulher em risco, Loja Centro.', 'Tirar a foto', 'Sem cliente na foto: se aparecer alguém, tire outra.']);
      await d.locator('input[type="file"]').setInputFiles(fotoDoVisor());
      await mostra(d, ['Tirar outra foto', 'A foto chegou. Falta guardar.'], `${w}: a foto que chegou`);
      await conferir(page, `${w}: a foto que chegou`, botao(d, 'Guardar'));
      await esc(page, d, g, `${w}: mandar a foto`);
      d = await abrirPainel(page, botao(g, 'Tirar daqui: 15/12/2026'), 'Tirar a foto daqui', `${w}: tirar a foto`, ['A foto de 15/12/2026 é apagada e não volta.', 'Apagar a foto']);
      await esc(page, d, g, `${w}: tirar a foto`);
      await esc(page, g, null, `${w}: o papel velho`);
      g = await abrirPainel(page, botao(main, 'Abrir: Código do Consumidor, Loja Centro'), 'Código do Consumidor', `${w}: a placa em dia`, ['Em dia', 'A próxima é em 10/04.', 'É a que conta agora.']);
      d = await abrirPainel(page, botao(g, 'Ficou velha: 10/01/2027'), 'O papel ficou velho', `${w}: o papel ficou velho`, ['O que mudou', 'A placa volta para a lista do que trocar, até a foto nova chegar.']);
      await esc(page, d, g, `${w}: o papel ficou velho`);
      await esc(page, g, null, `${w}: a placa em dia`);
      g = await abrirPainel(page, botao(main, 'Abrir: Lista de preços da porta, Loja Centro'), 'Lista de preços da porta', `${w}: a lista da porta`, [
        'O papel está com um preço antigo.', 'E toda vez que um preço mudar.', 'O papel sai de Cadastros › Cardápio, no botão “Cardápio de papel”.',
      ]);
      ok((await g.getByRole('link', { name: 'Abrir o cardápio de papel', exact: true }).getAttribute('href')) === '/produtos', `${w}: a lista da porta leva ao Cardápio de papel`);
      await esc(page, g, null, `${w}: a lista da porta`);
      g = await abrirPainel(page, botao(main, 'Abrir: Proibido fumar, Loja Centro'), 'Proibido fumar', `${w}: a regra que a DMS confere`, [
        'Enquanto isso, esta placa não conta como falta.', 'A DMS está lendo esta regra na fonte. Quando terminar, ela aparece aqui.', 'Nenhuma foto ainda.',
      ]);
      await esc(page, g, null, `${w}: a regra que a DMS confere`);

      // o que a loja faz, e os ajustes
      d = await abrirPainel(page, botao(main, 'O que a loja faz'), 'O que a loja faz', `${w}: o que a loja faz`, [
        'Vende bebida alcoólica', 'Tem varanda ou mesa na calçada', 'Vende ingresso', 'Quantas pessoas a licença permite', 'A última pintura ou reforma', 'Eu monto a lista pela sua cidade e por estas respostas.',
      ]);
      ok((await marca(d, 'Tem música ao vivo').isChecked()) && (await campo(d, 'Quantas pessoas a licença permite').inputValue()) === '120', `${w}: vem com o que a loja já disse`);
      await tirar(page, w, 'respostas');
      await esc(page, d, null, `${w}: o que a loja faz`);
      g = await abrirPainel(page, botao(main, 'Ajustes'), 'Ajustes', `${w}: os ajustes`, [
        'As placas', 'Pedir foto nova', 'Avisar quando o preço mudar', 'A conta do cliente', 'Quem lança vê o aviso. A venda não trava.', 'Mandar o resumo', 'Mexer na conta do cliente', 'Nunca', 'A noite de show', 'Mostrar o que falta para o show',
        'O combinado da loja. A regra do barulho muda de rua para rua.', 'Recolher a varanda', 'O curso que a lei pede', 'Avisar antes de vencer', 'Conferir a escala',
      ]);
      await g.locator('#salao-ajustes-baixarSom').selectOption('21:00');
      await mostra(g, ['1 alteração ainda não salva', 'Salvar alterações'], `${w}: a barra dos ajustes`);
      await conferir(page, `${w}: os ajustes com a barra`, botao(g, 'Salvar alterações'));
      await tirar(page, w, 'ajustes', w < 700 ? 1900 : 1400);
      await page.keyboard.press('Escape');
      d = alerta(page, 'Sair sem salvar?');
      await mostra(d, ['O que você mudou nos ajustes ainda não foi salvo. Se sair agora, se perde.'], `${w}: pergunta antes de sair`);
      await conferir(page, `${w}: a pergunta antes de sair`, d);
      await botao(d, 'Continuar editando').click();
      ok((await sumiu(d)) && (await g.locator('#salao-ajustes-baixarSom').inputValue()) === '21:00', `${w}: continuar editando guarda o que mudou`);
      await page.keyboard.press('Escape');
      await botao(d, 'Sair sem salvar').click();
      ok(await sumiu(g), `${w}: sair sem salvar fecha os ajustes`);
      await foi(envios(S, SALVAR), [], `${w}: e nada foi mandado`);
      await fim(t, `${w}, as placas`);
    });

    await parte(async () => {
      // as cobranças
      await abrirEm({ S: servidor(), ...AS_COBRANCAS });
      await mostra(
        main,
        [
          'O que saiu na conta do cliente sem a regra deixar.', '2 lojas · últimos 30 dias', 'R$ 170,40 cobrados sem a regra deixar', 'Em 7 contas. Loja Centro: R$ 158,40. Loja Norte: R$ 12,00. Se o cliente reclamar, pode voltar em dobro.',
          'Diga o que é cada item', '2 itens do cardápio parecem couvert, consumação ou multa, na Loja Norte.', 'Na hora, na comanda', 'Hoje não tem show marcado', 'As cobranças', 'Couvert em noite sem show', 'R$ 36,00', 'R$ 100,00',
          'Os 10% em venda de balcão', 'Depende da resposta', 'Perguntar à equipe', '19 de 20 mesas', 'Mandar a quem resolve', '5 casos, sem os valores.',
        ],
        `${w}: a aba das cobranças`,
      );
      await conferir(page, `${w}: a aba das cobranças`, page.locator('#salao-cobrancas-titulo'), 'main');
      await tirar(page, w, 'cobrancas', w < 700 ? 4600 : 1900);
      g = await abrirPainel(page, botao(main, 'Abrir: Couvert em noite sem show, Loja Centro'), 'Couvert em noite sem show', `${w}: a cobrança`, [
        'Loja Centro, 16/01', 'A regra não deixa', 'O couvert artístico só vale com música ao vivo e com o valor avisado antes.', 'Não havia show marcado, e 2 contas saíram com o couvert, de 3 pessoas.', 'Cobrado a mais', 'R$ 36,00',
        // a conta das 00:10 é da noite de sábado e do dia seguinte no calendário
        '16/01, às 23:40, mesa 4', '17/01, às 00:10, mesa 7', 'A devolução é na tela da conta, com a senha.', 'A conta se acha em PDV · Balcão › Cupons, pelo dia e pela hora.', 'Não tiro nem ponho nada na conta do cliente.', 'Quem sabe o que aconteceu',
      ]);
      ok((await g.getByRole('link', { name: 'Abrir as contas', exact: true }).getAttribute('href')) === '/cupons', `${w}: as contas ficam em Cupons`);
      await tirar(page, w, 'cobranca', w < 700 ? 1500 : 1100);
      d = await abrirPainel(page, botao(g, 'Não era erro'), 'Não era erro', `${w}: não era erro`, ['O que aconteceu', 'Fica anotado com o seu nome. Eu paro de avisar deste caso. Se uma conta nova sair com a mesma cobrança, ela aparece de novo.']);
      ok(await desligado(botao(d, 'Guardar')), `${w}: sem o motivo, não guarda`);
      await esc(page, d, g, `${w}: não era erro`);
      d = await abrirPainel(page, botao(g, 'Já resolvi'), 'Já resolvi', `${w}: já resolvi`, ['O que você fez (se quiser anotar)', 'Sai da lista do que conferir.']);
      await esc(page, d, g, `${w}: já resolvi`);
      await esc(page, g, null, `${w}: a cobrança`);
      const precos = cobranca('precos');
      g = await abrirPainel(page, botao(main, `Abrir: ${precos.nome}, Loja Centro`), precos.nome, `${w}: dois preços`, ['Na porta', 'R$ 79,00', 'Na conta', 'R$ 89,00', 'Com dois preços para o mesmo item, vale o menor.', 'Abrir o cardápio de papel']);
      await esc(page, g, null, `${w}: dois preços`);
      const semPedir = cobranca('sem_pedir', NORTE.id);
      g = await abrirPainel(page, botao(main, `Abrir: ${semPedir.nome}, Loja Norte`), semPedir.nome, `${w}: o que chega sem pedir`, ['Pode ser que esteja certo', 'O que chega à mesa sem o cliente pedir é de graça.', 'Pergunte à equipe como o item chega à mesa.']);
      await semOTrecho(g, 'Cobrado a mais', `${w}: o que depende da resposta não tem valor`);
      await esc(page, g, null, `${w}: o que chega sem pedir`);
      d = await abrirPainel(page, botao(main, 'Dizer: o que é cada item'), 'O que é cada item', `${w}: o que é cada item`, [
        'Diga qual item é o couvert, a consumação mínima ou a multa.', 'Ainda não disse. Parece consumação mínima', 'Ainda não disse. Parece multa de comanda', 'Isto não muda o item, nem o preço dele.',
      ]);
      await botao(d, 'Procurar outro item do cardápio').click();
      await campo(d, 'Procurar no cardápio').fill('coste');
      await mostra(d, ['Pôr na lista: Costela no bafo'], `${w}: a procura no cardápio`);
      await conferir(page, `${w}: a procura no cardápio`, botao(d, 'Pôr na lista: Costela no bafo'));
      await tirar(page, w, 'itens');
      await esc(page, d, null, `${w}: o que é cada item`);
      await fim(t, `${w}, as cobranças`);
      // o que já foi decidido
      await abrirEm({ S: servidor({ cobrancas: R['cobranças · o couvert não era erro'] }), ...AS_COBRANCAS });
      g = await abrirPainel(page, botao(main, 'Abrir: Couvert em noite sem show, Loja Centro'), 'Couvert em noite sem show', `${w}: a cobrança decidida`, ['O que foi decidido', `Paula Presidente, em ${DECIDIDA}`, 'Desfazer a decisão']);
      ok(!(await botao(g, 'Já resolvi').count()), `${w}: a decidida só se desfaz`);
      await esc(page, g, null, `${w}: a cobrança decidida`);
      await fim(t, `${w}, a decidida`);
    });

    await parte(async () => {
      // os nomes compridos e os números grandes
      await abrirEm({ S: comNomesCompridos() });
      await mostra(
        main,
        [`Amanhã tem show na ${NOME_COMPRIDO}, e faltam duas coisas`, '48.500 pessoas', 'R$ 10.000,00 por pessoa', 'E mais ', 'A tinta da parede descolou o papel do banheiro feminino', 'A loja passou por reforma em 20/12'],
        `${w}: a aba com nomes compridos`,
      );
      await conferir(page, `${w}: a aba com nomes compridos`, page.locator('#salao-titulo'), 'main');
      await tirar(page, w, 'compridos', w < 700 ? 9000 : 3600);
      g = await abrirPainel(page, botao(main, 'Ver a noite'), 'O show de amanhã', `${w}: a noite com nomes compridos`, ['João Guilherme Figueiredo de Vasconcellos Neto', 'A licença permite 48.500 pessoas', 'Das 20:00 às 03:30']);
      d = await abrirPainel(page, botao(g, 'Ver a troca: Alguém com o curso, das 22:30 às 04:00'), 'Trocar dois turnos', `${w}: a troca com nomes compridos`, ['João Guilherme Figueiredo de Vasconcellos Neto', 'Está das 18:00 às 22:30.']);
      await esc(page, d, g, `${w}: a troca com nomes compridos`);
      d = await abrirPainel(page, botao(g, 'Trocar: quem conta na porta'), 'Quem conta na porta', `${w}: a porta com nomes compridos`, ['Francisca das Chagas Rodrigues do Nascimento']);
      await esc(page, d, g, `${w}: a porta com nomes compridos`);
      d = await abrirPainel(page, botao(g, 'O curso: Maria Aparecida dos Santos Albuquerque Cavalcanti'), 'O curso', `${w}: o curso com nome comprido`, ['Maria Aparecida dos Santos Albuquerque Cavalcanti', '10/08/2027']);
      await esc(page, d, g, `${w}: o curso com nome comprido`);
      await esc(page, g, null, `${w}: a noite com nomes compridos`);
      g = await abrirPainel(page, botao(main, `Abrir: Valor do couvert, ${NOME_COMPRIDO}`), 'Valor do couvert', `${w}: a placa da loja comprida`, [NOME_COMPRIDO]);
      d = await abrirPainel(page, botao(g, 'Ver a arte'), 'A arte para imprimir', `${w}: a arte com o valor grande`, ['Couvert artístico: R$ 10.000,00 por pessoa']);
      await esc(page, d, g, `${w}: a arte com o valor grande`);
      await esc(page, g, null, `${w}: a placa da loja comprida`);
      g = await abrirPainel(page, botao(main, `Abrir: Ajuda à mulher em risco, ${NOME_COMPRIDO}`), 'Ajuda à mulher em risco', `${w}: o motivo comprido`, ['e quem limpa jogou fora sem avisar ninguém da gerência da casa']);
      await esc(page, g, null, `${w}: o motivo comprido`);
      g = await abrirPainel(page, botao(main, 'Ajustes'), 'Ajustes', `${w}: os ajustes da loja comprida`, [NOME_COMPRIDO]);
      await esc(page, g, null, `${w}: os ajustes da loja comprida`);
      await botao(main, 'Cobranças da conta').click();
      await mostra(main, ['R$ 41.975.308,26 cobrados sem a regra deixar', '34 contas', 'Multa por comanda perdida'], `${w}: as cobranças com milhões`);
      await conferir(page, `${w}: as cobranças com milhões`, page.locator('#salao-cobrancas-titulo'), 'main');
      await tirar(page, w, 'milhoes', w < 700 ? 3000 : 1600);
      g = await abrirPainel(page, botao(main, `Abrir: Multa por comanda perdida, ${NOME_COMPRIDO}`), 'Multa por comanda perdida', `${w}: a cobrança com muitas contas`, ['mesa Varanda dos fundos 33', 'E mais 4 contas.', 'R$ 41.975.308,26', 'Abrir o cardápio']);
      await esc(page, g, null, `${w}: a cobrança com muitas contas`);
      d = await abrirPainel(page, botao(main, 'Dizer: o que é cada item'), 'O que é cada item', `${w}: os itens de nome comprido`, ['Multa por comanda perdida, extraviada ou rasgada dentro do estabelecimento']);
      await esc(page, d, null, `${w}: os itens de nome comprido`);
      await fim(t, `${w}, os nomes compridos`);
    });

    await parte(async () => {
      // a primeira vez, a loja sem cidade, tudo no lugar e a vista do gerente
      await abrirEm({ S: servidor({ aba: R['aba · primeira vez'], cobrancas: R['cobranças · primeira vez'] }) });
      await mostra(main, ['Nenhuma placa ainda', 'Conte o que a loja faz, e eu monto a lista da sua cidade.'], `${w}: a primeira vez`);
      ok(!(await botao(main, 'O que a loja faz').count()), `${w}: na primeira vez, um botão só para contar`);
      await conferir(page, `${w}: a primeira vez`, botao(main, 'Contar'), 'main');
      await tirar(page, w, 'primeira-vez');
      d = await abrirPainel(page, botao(main, 'Contar'), 'O que a loja faz', `${w}: contar pela primeira vez`, ['Montar a lista', 'Pode deixar em branco e dizer depois.']);
      await esc(page, d, null, `${w}: contar pela primeira vez`);
      await fim(t, `${w}, a primeira vez`);

      await abrirEm({ S: servidor({ aba: R['aba · sem a cidade'] }) });
      await mostra(main, ['Loja Norte', 'O Regem não sabe a cidade desta loja', 'Financeiro › Configuração', 'Nenhuma placa na lista ainda', 'Quando o Regem souber a cidade da loja, as placas dela aparecem aqui.'], `${w}: a loja sem cidade`);
      await semOTrecho(main, 'Tudo no lugar', `${w}: sem a cidade, nada está "no lugar"`);
      await conferir(page, `${w}: a loja sem cidade`, page.locator('#salao-titulo'), 'main');
      await fim(t, `${w}, sem a cidade`);

      await abrirEm({ S: servidor({ aba: R['aba · tudo no lugar'], cobrancas: R['cobranças · primeira vez'] }) });
      await mostra(main, ['Tudo no lugar', 'Cada placa tem a foto em dia.', 'Nenhuma placa pede nada agora.'], `${w}: tudo no lugar`);
      await conferir(page, `${w}: tudo no lugar`, page.locator('#salao-titulo'), 'main');
      await botao(main, 'Cobranças da conta').click();
      await mostra(main, ['Nada para conferir', 'Olhei as contas dos últimos 30 dias, e nenhuma cobrança fugiu da regra.', 'Nenhuma cobrança pede você agora.'], `${w}: nenhuma cobrança`);
      await conferir(page, `${w}: nenhuma cobrança`, page.locator('#salao-cobrancas-titulo'), 'main');
      await fim(t, `${w}, tudo no lugar`);

      await abrirEm({ S: servidor({ quem: 'gerente', aba: R['aba · show amanhã, gerente'], cobrancas: R['cobranças · gerente'], ajustes: { [CENTRO.id]: R['ajustes · gerente'] } }) });
      await mostra(main, ['São Paulo, SP · Loja Centro', 'Amanhã tem show, e faltam três coisas'], `${w}: a loja do gerente`);
      await semOTrecho(main, 'Loja Norte', `${w}: o gerente não vê a outra loja`);
      await conferir(page, `${w}: a loja do gerente`, page.locator('#salao-titulo'), 'main');
      g = await abrirPainel(page, botao(main, 'Ajustes'), 'Ajustes', `${w}: os ajustes para o gerente`, ['Estes ajustes são do presidente.']);
      ok(await g.locator('#salao-ajustes-fotoMeses').isDisabled(), `${w}: o gerente só vê os ajustes`);
      await esc(page, g, null, `${w}: os ajustes do gerente`);
      await botao(main, 'Cobranças da conta').click();
      await mostra(main, ['5 cobranças para conferir na Loja Centro', 'O valor quem vê é o presidente.', 'Só o presidente vê'], `${w}: as cobranças para o gerente`);
      ok(!/R\$/.test((await main.textContent()) ?? ''), `${w}: o gerente não vê valor nenhum`);
      await conferir(page, `${w}: as cobranças para o gerente`, page.locator('#salao-cobrancas-titulo'), 'main');
      g = await abrirPainel(page, botao(main, 'Abrir: Couvert em noite sem show, Loja Centro'), 'Couvert em noite sem show', `${w}: a cobrança para o gerente`, ['2 contas', 'O valor quem vê é o presidente.']);
      ok(!/R\$/.test((await g.textContent()) ?? ''), `${w}: nem na gaveta`);
      await esc(page, g, null, `${w}: a cobrança do gerente`);
      await fim(t, `${w}, o gerente`);
    });
  }

  // ───────────────────────────────────────────── numa largura: a porta ─────────────
  let t, page, main, S, g, d;
  const abrirEm = async (S0, opcoes = {}) => {
    t = await abrir(1280, { S: S0, ...opcoes });
    ({ page, main, S } = t);
  };
  await parte(async () => {
    // desligada, a tela é a de sempre
    await abrirEm(servidor({ ligado: false }), { espera: 'nav[aria-label="Partes de Checklist & registros"], [aria-label="Partes de Checklist & registros"]' });
    await mostra(main, ['Checklists e documentos', 'Cozinha'], 'desligada: as partes de sempre');
    ok(!(await botao(main, 'Salão').count()) && !(await botao(main, 'Treinos').count()) && !vezes(S, ABA) && !(await page.locator('#salao-titulo').count()), 'desligada: nem a aba, nem o pedido');
    await fim(t, 'desligada');

    // a falha de dentro nunca mostra a frase dela, e "Tentar de novo" abre
    await abrirEm(servidor({ proximas: { [ABA]: [FALHA], [COBRANCAS]: [FALHA] } }), { espera: 'main [role="alert"]' });
    await mostra(main, ['Não consegui abrir as placas agora. As fotos estão guardadas.'], 'a aba que não abriu é dita');
    await semOTrecho(main, DE_DENTRO, 'sem a frase de dentro');
    await botao(main, 'Tentar de novo').click();
    await main.locator('#salao-titulo').waitFor();
    await botao(main, 'Cobranças da conta').click();
    await mostra(main, ['Não consegui ler as contas agora. Nada mudou nelas.'], 'as cobranças que não abriram são ditas');
    await semOTrecho(main, DE_DENTRO, 'também sem a frase de dentro');
    await botao(main, 'Tentar de novo').click();
    await main.locator('#salao-cobrancas-titulo').waitFor();
    ok(page.url().endsWith(COBRANCAS_NO_ENDERECO), 'o endereço guarda a parte aberta');
    // uma gaveta que não abriu
    S.proximas[PLACA] = [FALHA];
    await botao(main, 'Placas e noites').click();
    await tocar(botao(main, 'Abrir: Código do Consumidor, Loja Centro'));
    g = painel(page, 'Código do Consumidor');
    await mostra(g, ['Não consegui abrir esta placa agora. As fotos estão guardadas.'], 'a placa que não abriu é dita');
    await semOTrecho(g, DE_DENTRO, 'a gaveta também sem a frase de dentro');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, ['É a que conta agora.'], 'e tenta de novo na própria gaveta');
    await fim(t, 'as falhas');
  });

  await parte(async () => {
    // a busca, as situações e a loja, nas duas listas
    await abrirEm(servidor(), { caminho: `/docs?aba=salao&loja=${NORTE.id}` });
    const doNorte = SEM_SHOW.placas.filter((p) => p.lojaId === NORTE.id).length;

    ok((await main.locator('#salao-loja').inputValue()) === NORTE.id && (await ate(async () => (await naLista(main).count()) === doNorte)), 'a loja do endereço vem escolhida');
    await main.locator('#salao-loja').selectOption('');
    await main.locator('#salao-busca').fill('código');
    ok(await ate(async () => (await naLista(main).count()) === 2), 'a busca acha sem olhar o acento');
    await main.locator('#salao-busca').fill('codigo zzz');
    await mostra(main, ['Nenhuma placa com esse filtro'], 'o filtro que não achou diz');
    await botao(main, 'Limpar filtros').click();
    ok(await ate(async () => (await naLista(main).count()) === SEM_SHOW.placas.length), 'limpar mostra todas');
    await situacao(main, /^Trocar/).click();
    ok(await ate(async () => (await naLista(main).count()) === 2), 'a situação filtra');
    await fim(t, 'os filtros das placas');

    await abrirEm(servidor(), { caminho: COBRANCAS_NO_ENDERECO, espera: '#salao-cobrancas-titulo' });
    await situacao(main, /^Perguntar à equipe/).click();
    ok(await ate(async () => (await naLista(main).count()) === 1), 'nas cobranças, a situação também filtra');
    await situacao(main, /^Todas/).click();
    await main.locator('#salao-cobrancas-loja').selectOption(NORTE.id);
    ok(await ate(async () => (await naLista(main).count()) === 2), 'e a loja também');
    await main.locator('#salao-cobrancas-busca').fill('zzz');
    await botao(main, 'Limpar filtros').click();
    ok(await ate(async () => (await naLista(main).count()) === DO_PRESIDENTE.cobrancas.length), 'limpar mostra todas as cobranças');
    await fim(t, 'os filtros das cobranças');
  });

  await parte(async () => {
    // contar o que a loja faz
    await abrirEm(servidor({ aba: R['aba · primeira vez'] }));
    await botao(main, 'Contar').click();
    d = painel(page, 'O que a loja faz');
    for (const x of ['Vende bebida alcoólica', 'Tem música ao vivo', 'Tem varanda ou mesa na calçada']) await marca(d, x).check();
    await campo(d, 'Quantas pessoas a licença permite').fill('0');
    await mostra(d, ['Escreva um número de 1 a 50.000, sem ponto.'], 'a lotação que não serve é dita');
    ok(await desligado(botao(d, 'Montar a lista')), 'e não deixa mandar');
    await campo(d, 'Quantas pessoas a licença permite').fill('120');
    await campo(d, 'A última pintura ou reforma').fill('2027-01-20');
    await mostra(d, ['o dia não pode ser depois de hoje'], 'a reforma no futuro é dita');
    ok(await desligado(botao(d, 'Montar a lista')), 'e também não deixa mandar');
    await campo(d, 'A última pintura ou reforma').fill('');
    // a resposta se perde: a tela não diz que gravou, e a nova tentativa manda o mesmo
    const CORPO = { lojaId: CENTRO.id, bebida: true, musica: true, varanda: true, quilo: false, ingresso: false, lotacao: 120, reformaEm: null, versao: 0 };
    S.proximas[RESPOSTAS] = ['queda', deu('respostas · a Loja Centro contou')];
    await botao(d, 'Montar a lista').click();
    await mostra(d, [SEM_RESPOSTA], 'a resposta que se perdeu é dita');
    S.aba = R['respostas · a Loja Centro contou'];
    await botao(d, 'Montar a lista').click();
    ok(await avisou(page, 'Montada. Agora faltam as fotos.'), 'montada: diz o que falta');
    await foi(envios(S, RESPOSTAS), [CORPO, CORPO], 'o corpo das respostas, com a versão vista');
    await mostra(main, ['Faltam ', 'Conte o que a loja faz, para eu montar a lista dela.'], 'a lista já é a da loja, e a outra ainda pede');
    // com alguém mudando no meio
    await semAvisos(page);
    S.proximas[RESPOSTAS] = [R['recusa · as respostas mudaram']];
    await botao(main, 'O que a loja faz').click();
    d = painel(page, 'O que a loja faz');
    ok((await d.getByLabel('Loja', { exact: true }).inputValue()) === NORTE.id, 'a loja que ainda não contou vem escolhida');
    await d.getByLabel('Loja', { exact: true }).selectOption(CENTRO.id);
    const antes = vezes(S, ABA);
    await marca(d, 'Vende ingresso').check();
    await botao(d, 'Guardar').click();
    ok((await avisou(page, MUDOU)) && (await sumiu(d)) && (await ate(() => vezes(S, ABA) > antes)), 'alguém mudou no meio: diz, fecha e relê');
    await foi(envios(S, RESPOSTAS).at(-1), { ...CORPO, ingresso: true, versao: 1 }, 'e a versão que foi é a que a tela mostrava');
    await fim(t, 'o que a loja faz');
  });

  await parte(async () => {
    // a foto: sobe, guarda, repete com a mesma chave, fica velha e sai
    await abrirEm(servidor());
    g = await abrirPlaca(t, 'Cardápio em braile');
    await botao(g, 'Mandar a foto').click();
    d = painel(page, 'Mandar a foto');
    ok(await desligado(botao(d, 'Guardar')), 'sem a foto, não guarda');
    S.proximas[ENVIAR_ARQUIVO] = [FALHA];
    await d.locator('input[type="file"]').setInputFiles(fotoDoVisor());
    await mostra(d, ['A foto não foi enviada agora. Tente de novo daqui a pouco.'], 'a foto que não subiu é dita');
    ok(await desligado(botao(d, 'Guardar')), 'e continua sem guardar');
    await d.locator('input[type="file"]').setInputFiles(fotoDoVisor());
    await mostra(d, ['A foto chegou. Falta guardar.'], 'a segunda sobe');
    S.proximas[POR_FOTO] = ['queda', deu('foto · do braile')];
    S.depois[POR_FOTO] = [{ aba: R['aba · depois das fotos'] }];
    await botao(d, 'Guardar').click();
    await mostra(d, [SEM_RESPOSTA], 'a resposta da foto que se perdeu é dita');
    const chave = await mandou(S, POR_FOTO, { lojaId: CENTRO.id, fotoRef: FOTO_NOVA }, 'a foto vai com o endereço dela e a loja');
    const antes = vezes(S, ABA);
    await botao(d, 'Guardar').click();
    ok((await avisou(page, 'Guardada. A próxima é daqui a 3 meses.')) && (await sumiu(d)), 'guardada: diz quando é a próxima');
    ok((await mandou(S, POR_FOTO, { lojaId: CENTRO.id, fotoRef: FOTO_NOVA }, 'a nova tentativa é a mesma', 2)) === chave && deQuem(S, POR_FOTO) === 'braile', 'com a mesma chave, na mesma placa');
    await mostra(g, ['Em dia', 'Foto de 19/01/2027, Paula Presidente'], 'a gaveta já é a nova');
    ok(await ate(() => vezes(S, ABA) > antes), 'e a lista conta de novo');
    await semAvisos(page);
    await fechar(g).click();

    g = await abrirPlaca(t, 'Código do Consumidor');
    const doCodigo = R['placa · codigo · centro'].fotos[0].id;
    await botao(g, 'Ficou velha: 10/01/2027').click();
    d = painel(page, 'O papel ficou velho');
    await campo(d, 'O que mudou').fill(' ab ');
    ok(await desligado(botao(d, 'Guardar')), 'o motivo de duas letras não serve');
    await campo(d, 'O que mudou').fill(' A parede foi pintada ');
    S.proximas[FICOU_VELHA] = [R['recusa · a foto mudou']];
    await botao(d, 'Guardar').click();
    ok((await avisou(page, MUDOU)) && (await sumiu(d)) && (await g.isVisible()), 'a foto que mudou no meio: diz, fecha o diálogo e relê a placa');
    await foi(envios(S, FICOU_VELHA), [{ lojaId: CENTRO.id, motivo: 'A parede foi pintada' }], 'o motivo vai sem os espaços');
    ok(deQuem(S, FICOU_VELHA) === doCodigo, 'na foto certa');
    await semAvisos(page);
    S.proximas[FICOU_VELHA] = [deu('foto · do código, velha')];
    await botao(g, 'Ficou velha: 10/01/2027').click();
    await campo(d, 'O que mudou').fill('A parede foi pintada');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Anotado. Falta a foto nova.'), 'o papel velho fica anotado');
    await mostra(g, ['Está velha', 'Ficou velha: A parede foi pintada'], 'e a placa pede outra foto');
    await semAvisos(page);
    S.proximas[TIRAR_FOTO] = [deu('foto · do código, tirada')];
    await botao(g, 'Tirar daqui: 10/01/2027').click();
    d = painel(page, 'Tirar a foto daqui');
    await botao(d, 'Apagar a foto').click();
    ok(await avisou(page, 'Foto apagada.'), 'a foto sai');
    await foi(envios(S, TIRAR_FOTO), [{ lojaId: CENTRO.id }], 'só com a loja');
    ok(deQuem(S, TIRAR_FOTO) === doCodigo, 'e é a foto que a tela mostrou');
    await mostra(g, ['Esta foto foi tirada daqui.', 'Nenhuma foto ainda'], 'e a placa volta a faltar');
    ok(!(await botao(g, 'Ver a foto: 10/01/2027').count()) && !(await botao(g, 'Ficou velha: 10/01/2027').count()), 'a foto tirada não abre nem fica velha');
    await fim(t, 'as fotos');
  });

  await parte(async () => {
    // a arte: o PDF, a que não saiu, a que falta alguma coisa e a que a loja imprime de outro lugar
    await abrirEm(servidor());
    g = await abrirPlaca(t, 'Lotação máxima');
    await botao(g, 'Ver a arte').click();
    d = painel(page, 'A arte para imprimir');
    const [baixou] = await Promise.all([page.waitForEvent('download'), botao(d, 'Baixar o PDF').click()]);
    ok(baixou.suggestedFilename() === 'placa-lotacao.pdf' && (await avisou(page, 'Baixado. Depois de colar, mande a foto.')), `o PDF desce com o nome da placa (${baixou.suggestedFilename()})`);
    ok(S.pedidos.includes(`${ARTE}?lojaId=${CENTRO.id}`), 'da loja certa');
    await semAvisos(page);
    S.proximas[ARTE] = [FALHA];
    await botao(d, 'Baixar o PDF').click();
    ok((await avisou(page, 'Não consegui montar a arte agora.')) && !(await avisou(page, DE_DENTRO).catch(() => false)), 'a arte que não saiu é dita, sem a frase de dentro');
    await esc(page, d, g, 'a arte');
    await fechar(g).click();
    for (const [nome, loja, frase] of [
      ['Lotação máxima', NORTE.nome, 'Diga primeiro quantas pessoas a licença permite, em "O que a loja faz".'],
      ['Valor do couvert', CENTRO.nome, 'Marque primeiro o show, com o valor do couvert.'],
      ['Bebida só para maiores de 18', CENTRO.nome, 'O modelo do aviso está no anexo do decreto.'],
    ]) {
      g = await abrirPlaca(t, nome, loja);
      await botao(g, 'Ver a arte').click();
      d = painel(page, 'A arte para imprimir');
      await mostra(d, [frase], `${nome}: diz o que falta para a arte`);
      ok(!(await botao(d, 'Baixar o PDF').count()), `${nome}: e não oferece o arquivo`);
      await esc(page, d, g, nome);
      await fechar(g).click();
    }
    await fim(t, 'a arte');
  });

  await parte(async () => {
    // a noite de show: quem conta na porta, o curso, a placa por cima e as horas
    await abrirEm(comShow());
    g = await abrirANoite(t);
    await botao(g, `O curso: Caio`).click();
    d = painel(page, 'O curso');
    await mostra(d, ['Nunca fez'], 'quem nunca fez o curso');
    const guardar = botao(d, 'Guardar');
    ok(await desligado(guardar), 'sem o dia, não guarda');
    await campo(d, 'O dia que está no certificado').fill('2027-01-20');
    ok(await desligado(guardar), 'o certificado de amanhã não serve');
    await campo(d, 'O dia que está no certificado').fill('2027-01-18');
    S.proximas[CURSO] = [deu('pessoa · Caio, com o curso')];
    S.depois[CURSO] = [{ noites: { [AMANHA.id]: R['noite · com o curso do Caio'] }, pessoas: { [CAIO]: R['pessoa · Caio, com o curso'] } }];
    await guardar.click();
    ok(await avisou(page, 'Curso anotado.'), 'o curso anotado');
    const doCurso = await mandou(S, CURSO, { lojaId: CENTRO.id, dia: '2027-01-18' }, 'o dia do certificado e a loja');
    ok(!!doCurso && deQuem(S, CURSO) === CAIO, 'na pessoa certa');
    await mostra(d, ['Em dia', '18/01/2028'], 'e vale por um ano');
    S.proximas[DESFAZER_CURSO] = [deu('pessoa · Caio, desfeito')];
    S.depois[DESFAZER_CURSO] = [{ noites: {}, pessoas: {} }];
    await botao(d, 'Desfazer esta anotação').click();
    ok((await avisou(page, 'Desfeito.')) && deQuem(S, DESFAZER_CURSO) === R['pessoa · Caio, com o curso'].curso.id, 'desfazer é na anotação que a tela mostrou');
    await mostra(d, ['Nunca fez'], 'e volta a faltar');
    await semAvisos(page);
    await fechar(d).click();
    await mostra(g, ['Faltam três coisas'], 'a noite releu');

    await botao(g, 'Escolher: Quem conta as pessoas na porta').click();
    d = painel(page, 'Quem conta na porta');
    ok(await desligado(botao(d, 'Escolher')), 'sem escolher, não grava');
    await campo(d, 'Pessoa').selectOption(EVA);
    S.proximas[NA_PORTA] = [deu('noite · com quem conta na porta')];
    S.depois[NA_PORTA] = [{ noites: { [AMANHA.id]: R['noite · com quem conta na porta'] } }];
    await botao(d, 'Escolher').click();
    ok(await avisou(page, 'Guardado.'), 'quem conta na porta guardado');
    await foi(envios(S, NA_PORTA), [{ lojaId: CENTRO.id, pessoaId: EVA, versao: 1 }], 'a pessoa, a loja e a versão vista');
    await mostra(g, ['Falta uma coisa', 'Eva'], 'a noite já é a nova');

    // a foto da placa por cima: a noite confere de novo
    await botao(g, 'Ver a placa: Placa do couvert na entrada').click();
    const placa = painel(page, 'Valor do couvert');
    await placa.locator('#salao-placa').waitFor();
    await botao(placa, 'Mandar a foto').click();
    d = painel(page, 'Mandar a foto');
    await d.locator('input[type="file"]').setInputFiles(fotoDoVisor());
    await mostra(d, ['A foto chegou. Falta guardar.'], 'a foto do couvert sobe');
    S.proximas[POR_FOTO] = [deu('foto · do braile')];
    S.depois[POR_FOTO] = [{ noites: { [AMANHA.id]: R['noite · pronta'] }, aba: R['aba · a noite pronta'] }];
    await botao(d, 'Guardar').click();
    await sumiu(d);
    await semAvisos(page);
    await fechar(placa).click();
    await mostra(g, ['Está tudo pronto', 'A placa, o curso e quem conta na porta.'], 'com a foto, a noite fica pronta');

    // mudar as horas: a recusa fica no diálogo, e a versão que foi é a de agora
    await botao(g, 'Mudar').click();
    d = painel(page, 'Mudar o show');
    await campo(d, 'A música começa às').fill('21:00');
    await campo(d, 'A música termina às').fill('23:30');
    await campo(d, 'Couvert, por pessoa').fill('15,00');
    S.proximas[MUDAR] = [R['recusa · o show fora do horário'], deu('noite · mudada')];
    await botao(d, 'Guardar').click();
    await mostra(d, ['A música fica fora do horário aberto, das 18:00 à 01:00. Confira as horas.'], 'a recusa das horas fica no diálogo');
    await botao(d, 'Guardar').click();
    ok((await avisou(page, 'Guardado.')) && (await sumiu(d)), 'o show mudado');
    const MUDADA = { lojaId: CENTRO.id, tocaDe: '21:00', tocaAte: '23:30', abre: '18:00', fecha: '01:00', couvert: 1500, versao: 2 };
    await foi(envios(S, MUDAR), [MUDADA, MUDADA], 'as quatro horas, o couvert em centavos e a versão vista');
    await mostra(g, ['Das 21:00 às 23:30', 'R$ 15,00 por pessoa'], 'a noite mudada na tela');
    // sem couvert: o valor vai nulo
    await semAvisos(page);
    await botao(g, 'Mudar').click();
    await marca(d, 'A loja cobra couvert nesta noite').uncheck();
    ok(!(await campo(d, 'Couvert, por pessoa').count()), 'sem couvert, o valor some');
    S.proximas[MUDAR] = [R['recusa · a noite mudou']];
    await botao(d, 'Guardar').click();
    ok((await avisou(page, MUDOU)) && (await sumiu(d)), 'a noite que mudou no meio é dita');
    await foi(envios(S, MUDAR).at(-1), { ...MUDADA, couvert: null, versao: 3 }, 'e o couvert foi nulo');

    // desmarcar: a noite sai da lista
    await semAvisos(page);
    S.proximas[DESMARCAR] = [deu('noite · desmarcada')];
    S.depois[DESMARCAR] = [{ aba: R['aba · sem o show de amanhã'] }];
    await botao(g, 'Desmarcar').click();
    d = painel(page, 'Desmarcar o show');
    await botao(d, 'Desmarcar').click();
    ok((await avisou(page, 'Show desmarcado.')) && (await sumiu(g)), 'desmarcado, a gaveta fecha');
    ok(await focoEm(page, 'salao-titulo'), 'o cursor vai ao título da lista');
    ok(envios(S, DESMARCAR).length === 1 && envios(S, DESMARCAR)[0].naoTeve === false && deQuem(S, DESMARCAR) === AMANHA.id, 'desmarcar não é "não teve show"');
    await fim(t, 'a noite de show');
  });

  await parte(async () => {
    // a noite que alguém desmarcou, a que não teve show e o show novo
    await abrirEm(comShow());
    S.proximas[NOITE] = [R['recusa · a noite não está mais marcada']];
    await botao(main, 'Ver a noite').click();
    g = painel(page, 'O show de amanhã');
    await mostra(g, ['Esta noite não está mais marcada.'], 'a noite que saiu da lista é dita');
    await fechar(g).click();

    await main.getByText('Os dos últimos 30 dias (2)', { exact: true }).click();
    await botao(main, 'Ver: Sábado, 16/01, Loja Centro').click();
    g = painel(page, 'O show de 16/01');
    await g.locator('#salao-noite').waitFor();
    await botao(g, 'Não teve show').click();
    d = painel(page, 'Não teve show');
    S.proximas[DESMARCAR] = [deu('noite · não teve show')];
    S.depois[DESMARCAR] = [{ aba: R['aba · não teve show'] }];
    await botao(d, 'Não teve show').click();
    ok(await avisou(page, 'Anotado: não teve show.'), 'não teve show: anotado');
    await foi(envios(S, DESMARCAR), [{ lojaId: CENTRO.id, naoTeve: true, versao: 1 }], 'com a loja e a versão vista');
    await semAvisos(page);

    await botao(main, 'Marcar um show').click();
    d = painel(page, 'Marcar um show');
    await d.locator('#salao-show-loja').selectOption(CENTRO.id);
    const marcar = botao(d, 'Marcar');
    ok(await desligado(marcar), 'sem o dia, não marca');
    await campo(d, 'O dia do show').fill('2027-01-29');
    await campo(d, 'A loja abre às').fill('18:00');
    await campo(d, 'A loja fecha às').fill('01:00');
    await campo(d, 'A música começa às').fill('21:00');
    await campo(d, 'A música termina às').fill('23:30');
    await campo(d, 'Couvert, por pessoa').fill('15,00');
    const CORPO = { lojaId: CENTRO.id, dia: '2027-01-29', tocaDe: '21:00', tocaAte: '23:30', abre: '18:00', fecha: '01:00', couvert: 1500 };
    S.proximas[MARCAR] = [R['recusa · já tem show nesse dia'], 'queda', deu('noite · marcada')];
    await marcar.click();
    await mostra(d, ['Já há um show marcado neste dia, nesta loja.'], 'o dia repetido é dito no diálogo');
    const recusada = await mandou(S, MARCAR, CORPO, 'o show vai com o dia, as horas e o couvert em centavos');
    await marcar.click();
    await mostra(d, [SEM_RESPOSTA], 'a resposta do show que se perdeu é dita');
    const perdida = await mandou(S, MARCAR, CORPO, 'outra tentativa', 2);
    S.aba = R['aba · com o show novo'];
    await marcar.click();
    ok(await avisou(page, 'Show marcado.'), 'marcado');
    const repetida = await mandou(S, MARCAR, CORPO, 'a última', 3);
    ok(recusada !== perdida && perdida === repetida, 'a chave é a mesma só quando a resposta se perdeu');
    g = painel(page, 'O show de 29/01');
    await mostra(g, ['Loja Centro, sexta, 29/01', 'Faltam duas coisas'], 'e a noite marcada já abre');
    await fim(t, 'marcar e desmarcar');
  });

  await parte(async () => {
    // as cobranças: resolver, dizer que não era erro, desfazer e o que mudou no meio
    await abrirEm(servidor(), { caminho: COBRANCAS_NO_ENDERECO, espera: '#salao-cobrancas-titulo' });
    const multa = cobranca('multa');
    g = await abrirCobranca(t, multa);
    await botao(g, 'Já resolvi').click();
    d = painel(page, 'Já resolvi');
    S.proximas[DECIDIR] = [deu('cobranças · a multa resolvida')];
    await botao(d, 'Guardar').click();
    ok((await avisou(page, 'Guardado.')) && (await sumiu(g)), 'resolvida: fecha a gaveta');
    await mandou(S, DECIDIR, { lojaId: CENTRO.id, tipo: 'multa', chave: multa.chave, ate: multa.ate, situacao: 'resolvida' }, 'até a última conta que a tela mostrou, sem motivo');
    await mostra(situacao(main, /^Resolvidas/), ['1'], 'e entra nas resolvidas');
    await semAvisos(page);

    const couvert = cobranca('couvert');
    g = await abrirCobranca(t, couvert);
    await botao(g, 'Não era erro').click();
    d = painel(page, 'Não era erro');
    await campo(d, 'O que aconteceu').fill('Os clientes estavam desde o show');
    S.proximas[DECIDIR] = [deu('cobranças · o couvert não era erro')];
    await botao(d, 'Guardar').click();
    await sumiu(g);
    await mandou(S, DECIDIR, { lojaId: CENTRO.id, tipo: 'couvert', chave: couvert.chave, ate: couvert.ate, situacao: 'naoera', motivo: 'Os clientes estavam desde o show' }, 'o motivo vai junto', 2);
    await semAvisos(page);
    const decidida = R['cobranças · o couvert não era erro'].cobrancas.find((c) => c.situacao === 'naoera');
    g = await abrirCobranca(t, decidida);
    S.proximas[DESFAZER_DECISAO] = [deu('cobranças · a decisão desfeita')];
    await botao(g, 'Desfazer a decisão').click();
    ok(await avisou(page, 'Desfeito. A cobrança voltou para a lista.'), 'desfeita');
    await foi(envios(S, DESFAZER_DECISAO), [{ lojaId: CENTRO.id }], 'desfazer leva a loja');
    ok(deQuem(S, DESFAZER_DECISAO) === decidida.id, 'e a decisão certa');
    await semAvisos(page);

    // no meio, alguém decidiu: fecha, relê e diz
    g = await abrirCobranca(t, cobranca('balcao'));
    await botao(g, 'Já resolvi').click();
    d = painel(page, 'Já resolvi');
    S.proximas[DECIDIR] = [FALHA, R['recusa · a cobrança mudou']];
    await botao(d, 'Guardar').click();
    await mostra(d, [SEM_RESPOSTA], 'a falha de dentro não diz que gravou');
    await semOTrecho(d, DE_DENTRO, 'nem mostra a frase dela');
    const antes = vezes(S, COBRANCAS);
    await botao(d, 'Guardar').click();
    ok((await avisou(page, MUDOU)) && (await sumiu(g)) && (await ate(() => vezes(S, COBRANCAS) > antes)), 'a que mudou no meio: diz, fecha e relê');
    const [primeira, segunda] = envios(S, DECIDIR).slice(-2);
    ok(!!primeira.id && primeira.id === segunda.id, 'depois da falha sem resposta, a chave é a mesma');
    await fim(t, 'as decisões');
  });

  await parte(async () => {
    // o que é cada item: só o que mudou, o item achado na procura e o que mudou no meio
    await abrirEm(servidor(), { caminho: COBRANCAS_NO_ENDERECO, espera: '#salao-cobrancas-titulo' });
    const abrirItens = async () => {
      await botao(main, 'Dizer: o que é cada item').click();
      d = painel(page, 'O que é cada item');
      await d.getByLabel('Consumação mínima', { exact: true }).waitFor();
    };
    await abrirItens();
    const [doCentro, doNorte] = DO_PRESIDENTE.lojas;
    ok((await d.getByLabel('Loja', { exact: true }).inputValue()) === doNorte.id && (await desligado(botao(d, 'Guardar'))), 'abre na loja que tem dúvida, sem nada para guardar');
    await botao(d, 'Procurar outro item do cardápio').click();
    await campo(d, 'Procurar no cardápio').fill('couvert');
    await mostra(d, ['Nenhum item com esse nome fora da lista.'], 'o que já está na lista não volta na procura');
    await campo(d, 'Procurar no cardápio').fill('costela');
    await botao(d, 'Pôr na lista: Costela no bafo').click();
    ok(vezes(S, CARDAPIO) === 1, 'o cardápio só é lido quando a pessoa procura');
    const [minima, multa] = doNorte.parecem;
    await d.getByLabel('Consumação mínima', { exact: true }).selectOption('minima');
    await d.getByLabel('Multa por comanda perdida', { exact: true }).selectOption('nada');
    // a Costela foi posta na lista e ficou sem dizer: não vai
    S.proximas[ITENS] = [R['recusa · os itens mudaram']];
    const antes = vezes(S, COBRANCAS);
    await botao(d, 'Guardar').click();
    ok((await avisou(page, MUDOU)) && (await sumiu(d)) && (await ate(() => vezes(S, COBRANCAS) > antes)), 'os itens que mudaram no meio: diz, fecha e relê');
    await foi(envios(S, ITENS), [{ lojaId: doNorte.id, versao: doNorte.versao, itens: [{ id: minima.id, tipo: 'minima' }, { id: multa.id, tipo: 'nada' }] }], 'só os itens que mudaram, com a versão vista');
    await semAvisos(page);
    await abrirItens();
    await d.getByLabel('Loja', { exact: true }).selectOption(doCentro.id);
    await d.getByLabel('Multa por comanda perdida', { exact: true }).selectOption('');
    S.proximas[ITENS] = [R['recusa · o item saiu do cardápio'], deu('cobranças · itens ditos')];
    await botao(d, 'Guardar').click();
    await mostra(d, ['Um destes itens não está mais no cardápio da loja. Abra a lista de novo.'], 'o item que saiu do cardápio é dito no diálogo');
    await botao(d, 'Guardar').click();
    ok((await avisou(page, 'Guardado.')) && (await sumiu(d)), 'guardado');
    const daMulta = doCentro.itens.find((i) => i.tipo === 'multa').id;
    await foi(envios(S, ITENS).at(-1), { lojaId: doCentro.id, versao: doCentro.versao, itens: [{ id: daMulta, tipo: null }] }, 'tirar o que foi dito vai como nulo');
    await fim(t, 'os itens');
  });

  await parte(async () => {
    // os ajustes: só o que mudou, o que outro presidente salvou no meio, a troca de loja e o que se muda enquanto salva
    await abrirEm(servidor({ proximas: { [AJUSTES]: [FALHA] } }));
    await botao(main, 'Ajustes').click();
    g = painel(page, 'Ajustes');
    await mostra(g, ['Não consegui ler os ajustes agora.'], 'os ajustes que não abriram são ditos');
    await semOTrecho(g, DE_DENTRO, 'sem a frase de dentro');
    await botao(g, 'Tentar de novo').click();
    const meses = g.locator('#salao-ajustes-fotoMeses');
    await meses.selectOption('6');
    await g.locator('#salao-ajustes-avisarNaComanda').click();
    await mostra(g, ['2 alterações ainda não salvas'], 'a barra conta as mudanças');
    S.proximas[SALVAR] = [FALHA, deu('ajustes · salvos')];
    await botao(g, 'Salvar alterações').click();
    await mostra(g, ['Não foi possível salvar: tente de novo.', '2 alterações ainda não salvas'], 'a falha guarda o que a pessoa mudou');
    const antes = vezes(S, ABA);
    // o que muda enquanto salva continua por salvar
    const soltar = segurar(S, SALVAR);
    await botao(g, 'Salvar alterações').click();
    await ate(() => envios(S, SALVAR).length === 2);
    await g.locator('#salao-ajustes-listaDaNoite').selectOption('dois_dias');
    soltar();
    ok(await avisou(page, 'Ajustes salvos.'), 'salvos');
    await mostra(g, ['1 alteração ainda não salva'], 'o que mudou enquanto salvava continua na tela');
    ok((await g.locator('#salao-ajustes-listaDaNoite').inputValue()) === 'dois_dias' && (await meses.inputValue()) === '6', 'com o valor novo');
    const CORPO = { lojaId: CENTRO.id, versao: 1, fotoMeses: 6, avisarNaComanda: false };
    await foi(envios(S, SALVAR), [CORPO, CORPO], 'só os dois ajustes que mudaram, com a versão vista');
    ok(await ate(() => vezes(S, ABA) > antes), 'e a tela lê de novo');
    // trocar de loja com algo por salvar pergunta antes
    await semAvisos(page);
    await g.locator('#salao-ajustes-loja').selectOption(NORTE.id);
    d = alerta(page, 'Sair sem salvar?');
    await botao(d, 'Sair sem salvar').click();
    await mostra(g, ['Na loja com servidor, o aviso aparece depois da versão 1.30.26 do Regem nele.'], 'a outra loja diz a versão que falta no servidor dela');
    ok(!(await g.locator('#salao-ajustes-recolherVaranda').count()), 'e, sem varanda, não pergunta dela');
    // outro presidente salvou antes
    await g.locator('#salao-ajustes-loja').selectOption(CENTRO.id);
    await g.locator('#salao-ajustes-baixarSom').selectOption('23:00');
    S.proximas[SALVAR] = [R['recusa · os ajustes mudaram']];
    await botao(g, 'Salvar alterações').click();
    await mostra(g, ['Os ajustes mudaram depois que você abriu. Nada foi gravado: confira de novo.', '1 alteração ainda não salva'], 'o que mudou no meio é dito');
    ok((await meses.inputValue()) === '6' && (await g.locator('#salao-ajustes-baixarSom').inputValue()) === '23:00', 'entra o que o outro salvou, e o da pessoa continua por salvar');
    // "O que a loja faz" pelos ajustes, com algo por salvar
    await botao(g, 'Mudar').click();
    await botao(d, 'Sair sem salvar').click();
    await mostra(painel(page, 'O que a loja faz'), ['Vende bebida alcoólica'], 'os ajustes levam a "O que a loja faz"');
    await fim(t, 'os ajustes');
  });
}
