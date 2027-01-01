// Roteiro de tela — CAIXA E CÂMERA (mig 654 — `mockups/regem-camera-e-foto.html`, OL-1 a OL-8): Relatórios › Cancelamentos de itens, a parte que só o
// presidente vê, com os turnos que fugiram do comum já sem o que o próprio caixa explica. As respostas são as do servidor
// (`camera-e-foto-simulada.mjs`), gravadas em 12/07/2027. As fotos têm o roteiro delas (`padrao-por-foto.mjs`).
//
//  • Em cada largura, com CADA peça ABERTA: a parte com os casos, as quatro situações da gaveta, "O que aconteceu?" de um e de quatro registros,
//    "Falei com a equipe", os ajustes com a barra e o "Sair sem salvar?", "Antes de ligar" nas quatro etapas, o aviso à equipe (o texto e o
//    documento), o relatório de impacto, "Ligar", o mês sem nada, a desligada com casos e os nomes compridos com valor de milhões.
//  • Numa largura: sem a chave, a tela é a de sempre, também pelo endereço da parte; o gerente não vê nem pergunta (OL-1); nada diz quem estava no
//    turno (OL-2); a falha de dentro sem a frase dela (V37); o corpo de cada envio, campo a campo (V100, V158); a versão vista e o que mudou no
//    meio (V141); a resposta que se perdeu, repetida com a mesma chave (V149); o toque em dobro; a busca, as situações e o foco (ERR-2157).
import { umaLinha } from './comum.mjs';
import {
  ABA_DO_CAIXA, AJUSTES_DO_CAIXA, AVISAR_A_EQUIPE, C, CASO, CENTRO, CONVERSAR, DE_DENTRO, deQuem, deu, doGerente, envios, EXPLICAR, FALHA, GUARDAR_O_IMPACTO, NORTE, palco, RETIRADAS, SALVAR_O_CAIXA, segurar,
  servidor, tocar, vezes,
} from './camera-e-foto-simulada.mjs';
import { alerta, ate, avisou, botao, dormir, focoEm, painel, semAvisos, sumiu } from './medidas.mjs';
import { aViradaDaTabela } from './pecas-da-tela.mjs';

const ABA = C['aba · presidente'];
const [OLHAR, ACOMPANHA, SANGRIA, EXPLICADO] = ABA.casos;
const QUATRO = C['caso · quatro para olhar'];
const [COMPRIDO] = C['aba · nomes compridos'].casos;
const O_AVISO = C['ajustes · nada pronto'].aviso;
const SEM_RESPOSTA = 'A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.';
const SO_EU = 'Só o presidente vê esta parte';
const NA_PARTE = '/vendas/remocoes?parte=caixa';
const doCaso = (id) => `${NA_PARTE}&caso=${id}`;
const DE_SEMPRE = { caminho: '/vendas/remocoes', espera: '#itens-titulo' };
const RELATORIO = { name: 'relatorio.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') };

const quantos = (c) => (c.tipo === 'sangria' ? `${c.quantos} sangria sem o tipo` : `${c.quantos} cancelamentos`);
const oCaixa = (c) => (/^caixa(\s|$)/i.test(c.caixa) ? c.caixa.charAt(0).toLowerCase() + c.caixa.slice(1) : c.caixa);
const aLinha = (c) => `${quantos(c)}, ${c.loja}, ${oCaixa(c)}, ${c.quando}`;
/** As abas de "Antes de ligar", com os ajustes da mesma hora. */
const antes = (aba, ajustes = aba) => servidor({ caixa: C[`aba · ${aba}`], ajustesDoCaixa: C[`ajustes · ${ajustes}`] });

/** Todos os nomes de campo de uma resposta, em qualquer nível. */
const campos = (v) => (Array.isArray(v) ? v.flatMap(campos) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...campos(x)]) : []);

export default async function roteiroDoCaixa({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, fechar, tirar, conferir, esc, mostra, semOTrecho, foi, mandou } = palco({ nav, base, ok, foto, arquivo: 'caixa-conferido', caminho: NA_PARTE, espera: '#caixa-alto' });
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const escolha = (d, nome) => d.getByRole('radio', { name: nome });
  const linha = (d, l) => d.locator(`[id="caixa-linha-${l.id}"]`);
  const naLista = (main) => main.getByRole('button', { name: /^Abrir: / });
  const partes = (page) => page.getByRole('group', { name: 'Partes de Cancelamentos de itens', exact: true });
  /** Abre um caso pela lista, e o deixa lido. */
  async function abrirCaso({ page, main }, c) {
    await tocar(botao(main, `Abrir: ${aLinha(c)}`));
    const g = painel(page, quantos(c));
    await g.locator('#caixa-um').waitFor({ timeout: 8000 });
    return g;
  }

  // ── as respostas gravadas ──
  const comDono = campos(C).filter((k) => /ator|operador|colaborador|pessoa|usuario|funcionario|quem|pin/i.test(k));
  ok(!comDono.length, `nenhuma resposta do caixa tem um campo que diga quem estava no turno${comDono.length ? ` (${[...new Set(comDono)].join(', ')})` : ''}`);

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t, page, main, g, d;
    const abrirEm = async (S, opcoes) => {
      t = await abrir(w, { S, ...opcoes });
      ({ page, main } = t);
    };

    await parte(async () => {
      await abrirEm();
      await mostra(
        main,
        [
          'O que fugiu do comum no caixa, já sem o que o próprio caixa explica.', SO_EU, 'O gerente também fica no caixa.', 'O que pede você', '1 cancelamento, Loja Centro', 'Sábado, 10/07, às 23:46, no caixa 2. R$ 83,40.',
          'Este quadro não mostra quem estava no turno.', 'Nos últimos 30 dias', '4 turnos fugiram do comum, com 16 registros:', 'O caixa explicou', 'Refeito, mesa, reclamação', 'Os turnos que fugiram do comum', '6 cancelamentos',
          'Loja Centro, caixa 2', '1 por sábado', '1 de 6', 'De novo neste caixa', '1 sangria sem o tipo', 'Sempre com o tipo dito', 'Nada',
        ],
        `${w}: a parte com os casos`,
      );
      let [cartoes, tabela] = [0, 0];
      const umaForma = await ate(async () => {
        cartoes = await main.locator('ul[aria-label^="Os turnos com cancelamento ou sangria"]').count();
        tabela = await main.locator('table caption', { hasText: 'Os turnos com cancelamento ou sangria' }).count();
        return cartoes + tabela === 1;
      }, 3000);
      ok(umaForma && (w >= 640 || cartoes === 1), `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
      ok((await naLista(main).count()) === 4, `${w}: os quatro turnos, cada um com o seu "Abrir"`);
      await conferir(page, `${w}: a parte com os casos`, main.locator('#caixa-casos'), 'main');
      await tirar(page, w, 'casos', w < 700 ? 2600 : 1300);

      // as quatro situações da gaveta
      g = await abrirPainel(page, botao(main, `Abrir: ${aLinha(OLHAR)}`), '6 cancelamentos', `${w}: o caso com um para olhar`, [
        'Loja Centro, caixa 2, sábado, 10/07', '1 para olhar', 'O comum de sábado é 1. Este turno teve 6. Aconteceu de novo num caixa que você acompanha.', 'Falta explicar', 'Às 23:46', 'Pedido 231, R$ 83,40. Nenhum pedido igual depois.',
        'Você explicou', 'Pedido 224, R$ 74,50. O cliente devolveu. A loja fez outro.', 'O caixa explica', 'Pedido 212, R$ 48,90. Refeito: o pedido 213 é igual, 2 minutos depois', 'Prato do pedido 215, do pedido 215, R$ 32,00. Passou para a mesa 7',
        'O que pode ser', 'O cliente desistiu ou trocou o pedido.', 'Antes de concluir', 'Ouça quem estava no turno. Este caso não prova nada sozinho.', 'Lá, procure sábado, 10/07, no caixa 2.',
        'Fica aqui até você fechar, no máximo por 90 dias.',
      ]);
      ok((await g.getByRole('link', { name: 'Ver o turno', exact: true }).getAttribute('href')) === '/caixa/fechamentos', `${w}: o caso leva a Turnos`);
      await tirar(page, w, 'caso', w < 700 ? 1700 : 1500);
      d = await abrirPainel(page, botao(g, 'Tem explicação'), 'O que aconteceu?', `${w}: o que aconteceu, de um registro`, [
        'Às 23:46: Pedido 231, R$ 83,40', 'O cliente devolveu', 'A loja fez outro ou devolveu o dinheiro.', 'Foi lançado errado', 'O cliente desistiu', 'Outro motivo', 'Mais alguma coisa (opcional)', 'Não escreva o nome de ninguém.',
      ]);
      ok(await botao(d, 'Anotar').isDisabled(), `${w}: sem o motivo, "Anotar" não abre`);
      await tirar(page, w, 'o-que-aconteceu');
      await esc(page, d, g, `${w}: o que aconteceu`);
      d = await abrirPainel(page, botao(g, 'Falei com a equipe'), 'Falei com a equipe', `${w}: a conversa`, [
        'Ficou explicado', 'O caso fecha.', 'Vou acompanhar', 'Se acontecer de novo em 30 dias, eu marco aqui.', 'O que você quer lembrar (opcional)', 'Só você lê esta anotação.',
      ]);
      await esc(page, d, g, `${w}: a conversa`);
      await esc(page, g, null, `${w}: o caso`);
      g = await abrirPainel(page, botao(main, `Abrir: ${aLinha(ACOMPANHA)}`), '4 cancelamentos', `${w}: o caso acompanhado`, [
        'Desde 05/07, até 04/08: "Conversei com o gerente. Vou acompanhar até o fim de julho."', 'Pedido 158, R$ 55,60', 'Passou para a mesa 3', 'Tem explicação',
      ]);
      ok(!(await botao(g, 'Falei com a equipe').count()), `${w}: a conversa de quem já acompanha não se repete`);
      await esc(page, g, null, `${w}: o caso acompanhado`);
      g = await abrirPainel(page, botao(main, `Abrir: ${aLinha(EXPLICADO)}`), '5 cancelamentos', `${w}: o que o caixa explica`, ['Explicado', 'O próprio caixa explica os 5.', 'A impressora parou das 20:10 às 20:41, e foi lançado de novo', 'Fica guardado até 07/10. Depois, só a contagem do mês.']);
      ok(!(await botao(g, 'Tem explicação').count()) && !(await g.getByRole('link', { name: 'Ver o turno', exact: true }).count()), `${w}: o caso explicado só se lê`);
      await esc(page, g, null, `${w}: o que o caixa explica`);
      g = await abrirPainel(page, botao(main, `Abrir: ${aLinha(SANGRIA)}`), '1 sangria sem o tipo', `${w}: a sangria explicada`, ['Você explicou', 'Sangria, R$ 300,00. Era o pagamento do gelo.']);
      await esc(page, g, null, `${w}: a sangria explicada`);

      // os ajustes, com a barra e o "Sair sem salvar?"
      g = await abrirPainel(page, botao(main, 'Ajustes'), 'Ajustes', `${w}: os ajustes`, [
        'Conferir o caixa', 'Só liga com a ciência da equipe e o relatório de impacto.', 'Vira caso a partir de', 'E só se passar do triplo do comum.', 'O que não muda', 'Só o presidente', 'Não existe', 'Nunca aparece aqui', 'No máximo 90 dias',
      ]);
      await g.locator('#caixa-ajustes-aPartirDe').selectOption('6');
      await mostra(g, ['1 alteração ainda não salva', 'Salvar alterações'], `${w}: a barra dos ajustes`);
      await conferir(page, `${w}: os ajustes com a barra`, botao(g, 'Salvar alterações'));
      await tirar(page, w, 'ajustes', w < 700 ? 1300 : undefined);
      await page.keyboard.press('Escape');
      d = alerta(page, 'Sair sem salvar?');
      await mostra(d, ['O que você mudou nos ajustes ainda não foi salvo. Se sair agora, se perde.'], `${w}: pergunta antes de sair`);
      await conferir(page, `${w}: pergunta antes de sair`, d);
      await botao(d, 'Continuar editando').click();
      ok((await sumiu(d)) && (await g.locator('#caixa-ajustes-aPartirDe').inputValue()) === '6', `${w}: continuar editando guarda o que mudou`);
      await page.keyboard.press('Escape');
      await botao(alerta(page, 'Sair sem salvar?'), 'Sair sem salvar').click();
      ok(await sumiu(g), `${w}: sair sem salvar fecha os ajustes`);
      await fim(t, `${w}: os casos`);
    });

    await parte(async () => {
      // quatro registros no mesmo caso
      await abrirEm(servidor({ caixa: C['aba · quatro para olhar'] }));
      await mostra(main, ['4 cancelamentos, Loja Centro', 'das 20:31 às 22:05, no caixa 2. R$ 98,70, e 1 sem o valor.'], `${w}: quatro para olhar`);
      await tocar(botao(main, `Ver: 4 cancelamentos, Loja Centro, ${QUATRO.quando}`));
      g = painel(page, '4 cancelamentos');
      await mostra(g, ['4 para olhar', 'Batata, do pedido 180, sem o valor gravado. Não passou para outra comanda.'], `${w}: o caso com quatro para olhar`);
      d = await abrirPainel(page, botao(g, 'Tem explicação'), 'O que aconteceu?', `${w}: o que aconteceu, de quatro registros`, ['De quais você sabe', 'Todos os 4', 'Às 20:31: Batata, do pedido 180, sem o valor gravado', 'Às 22:05: Pedido 192, R$ 33,90']);
      await d.locator('#caixa-todas').check();
      ok((await d.getByRole('checkbox', { checked: true }).count()) === 5, `${w}: "Todos os 4" marca os quatro`);
      await linha(d, QUATRO.faltam[0]).uncheck();
      ok(!(await d.locator('#caixa-todas').isChecked()) && (await d.getByRole('checkbox', { checked: true }).count()) === 3, `${w}: tirar um tira o "Todos"`);
      await tirar(page, w, 'quatro-registros', w < 700 ? 1100 : undefined);
      await esc(page, d, g, `${w}: quatro registros`);
      await fim(t, `${w}: quatro para olhar`);

      // antes de ligar: nada pronto, sete de nove, falta uma parte e tudo pronto
      await abrirEm(antes('antes de ligar', 'nada pronto'));
      await mostra(main, ['Antes de ligar', 'A ciência da equipe', 'Diga à equipe o que é olhado, antes de começar.', 'O relatório de impacto', 'O botão abre quando as 2 partes estiverem prontas. Faltam 2.'], `${w}: nada pronto`);
      ok(await botao(main, 'Ligar').isDisabled(), `${w}: sem as duas partes, "Ligar" não abre`);
      ok(!(await main.locator('#caixa-casos').count()), `${w}: sem nenhum caso, sem lista`);
      await conferir(page, `${w}: nada pronto`, botao(main, 'Ligar'), 'main');
      d = await abrirPainel(page, botao(main, 'Escrever o aviso: A ciência da equipe'), 'O aviso à equipe', `${w}: o aviso à equipe`, [O_AVISO.titulo, 'Vale para todas as lojas. Leia antes de publicar.']);
      ok((await d.locator('#caixa-aviso').inputValue()) === O_AVISO.texto, `${w}: o aviso já vem escrito`);
      await tirar(page, w, 'aviso-a-equipe');
      await esc(page, d, null, `${w}: o aviso à equipe`);
      d = await abrirPainel(page, botao(main, 'Guardar o relatório: O relatório de impacto'), 'O relatório de impacto', `${w}: o relatório de impacto`, [
        'Quem escreve é a empresa, com o advogado.', 'artigo 38', 'Que dados são olhados', 'Que cuidados a loja toma', 'PDF ou foto, até 8 MB.', 'Ele não lê nem confere o que está escrito.',
      ]);
      await d.locator('#caixa-relatorio').setInputFiles({ ...RELATORIO, name: 'Relatório de impacto à proteção de dados da conferência do caixa, versão assinada pela empresa.pdf' });
      await mostra(d, ['Relatório de impacto à proteção de dados'], `${w}: o arquivo escolhido`);
      await conferir(page, `${w}: o relatório com o arquivo escolhido`, botao(d, 'Guardar'));
      await tirar(page, w, 'relatorio-de-impacto');
      await esc(page, d, null, `${w}: o relatório de impacto`);
      await fim(t, `${w}: nada pronto`);

      await abrirEm(antes('sete de nove'));
      await mostra(main, ['7 de 9 pessoas leram o aviso.', 'Loja Centro: 5 de 6. Loja Norte: 2 de 3.', 'Cada pessoa abre "A conferência do caixa" em Checklist & registros e toca em "Dar ciência".', 'Trocar o aviso'], `${w}: sete de nove`);
      await conferir(page, `${w}: sete de nove`, botao(main, 'Trocar o aviso: A ciência da equipe'), 'main');
      await tirar(page, w, 'sete-de-nove');
      await fim(t, `${w}: sete de nove`);

      await abrirEm(antes('falta uma parte'));
      await mostra(main, ['Guardado em 12/07/2027: Relatório de impacto.pdf.', 'Falta 1.'], `${w}: falta uma parte`);
      ok((await main.getByRole('link', { name: 'Abrir o relatório de impacto', exact: true }).count()) === 1, `${w}: o relatório guardado abre`);
      g = await abrirPainel(page, botao(main, 'Ajustes'), 'Ajustes', `${w}: os ajustes antes de ligar`, ['Ainda falta 1 parte. Veja em "Antes de ligar".']);
      ok(await g.locator('#caixa-ajustes-ligado').isDisabled(), `${w}: e por ali também não liga`);
      await esc(page, g, null, `${w}: os ajustes antes de ligar`);
      await fim(t, `${w}: falta uma parte`);

      await abrirEm(antes('tudo pronto'));
      await mostra(main, ['9 de 9 pessoas leram o aviso.', 'As 2 partes estão prontas.'], `${w}: tudo pronto`);
      d = await abrirPainel(page, botao(main, 'Ligar'), 'Ligar a conferência do caixa', `${w}: ligar`, ['O que já passou não entra.', 'com menos de 4 turnos no mesmo dia da semana ainda não entra', 'Só você vê os casos. Nenhum diz quem estava no turno.']);
      await tirar(page, w, 'ligar');
      await esc(page, d, null, `${w}: ligar`);
      await fim(t, `${w}: tudo pronto`);
    });

    await parte(async () => {
      // o documento que a equipe já tem, no lugar do texto
      await abrirEm(antes('antes de ligar', 'com documentos para escolher'));
      d = await abrirPainel(page, botao(main, 'Escrever o aviso: A ciência da equipe'), 'O aviso à equipe', `${w}: o aviso, com documentos para escolher`, ['Publicar um texto novo', 'Usar um documento que a equipe já tem', 'Quem já deu ciência dele conta na hora.']);
      await escolha(d, /^Usar um documento/).check();
      ok((await d.locator('#caixa-documento').isVisible()) && (await botao(d, 'Usar este').isDisabled()), `${w}: falta escolher o documento`);
      await d.locator('#caixa-documento').selectOption({ label: 'Regras da casa para quem fica no caixa' });
      await conferir(page, `${w}: o documento escolhido`, botao(d, 'Usar este'));
      await esc(page, d, null, `${w}: o documento escolhido`);
      await fim(t, `${w}: o documento da equipe`);

      await abrirEm(servidor({ caixa: C['aba · nada fora do comum'] }));
      await mostra(main, [SO_EU, 'Nada fora do comum nos últimos 30 dias', 'Nenhum turno passou do triplo do comum.'], `${w}: o mês sem nada`);
      await conferir(page, `${w}: o mês sem nada`, main.getByRole('heading', { name: 'Nada fora do comum nos últimos 30 dias', exact: true }), 'main');
      await tirar(page, w, 'nada');
      await fim(t, `${w}: o mês sem nada`);

      await abrirEm(servidor({ caixa: C['aba · desligada, com casos'], ajustesDoCaixa: C['ajustes · desligado'] }));
      await mostra(main, ['Antes de ligar', 'As 2 partes estão prontas.', 'O que pede você', 'Nada agora.', 'Os turnos que fugiram do comum'], `${w}: desligada, os casos continuam`);
      await conferir(page, `${w}: desligada, com casos`, main.locator('#caixa-casos'), 'main');
      await fim(t, `${w}: desligada, com casos`);

      // nomes compridos, com o valor na casa dos milhões
      await abrirEm(servidor({ caixa: C['aba · nomes compridos'] }));
      await mostra(main, ['2 pessoas ainda não leram o aviso à equipe.', 'A conferência continua.', '10 cancelamentos, Loja da Avenida das Palmeiras, esquina com a praça da estação', 'R$ 11.234.567,88', '10 de 10'], `${w}: nomes compridos`);
      await conferir(page, `${w}: nomes compridos`, main.locator('#caixa-casos'), 'main');
      await tirar(page, w, 'nomes-compridos', w < 700 ? 2100 : 1100);
      g = await abrirPainel(page, botao(main, `Abrir: ${aLinha(COMPRIDO)}`), '10 cancelamentos', `${w}: o caso de nome comprido`, ['caixa do balcão da entrada principal, 01', 'Hambúrguer artesanal da casa', 'do pedido 98765, R$ 1.234.567,89', 'Pedido 98770, R$ 1.111.111,11']);
      d = await abrirPainel(page, botao(g, 'Tem explicação'), 'O que aconteceu?', `${w}: o que aconteceu, de nome comprido`, ['Todos os 10', 'Hambúrguer artesanal da casa']);
      await esc(page, d, g, `${w}: o que aconteceu, de nome comprido`);
      await fim(t, `${w}: nomes compridos`);
    });
  }

  // ───────────────────────────────────────────── numa largura, o que cada peça faz ─────────────
  const W = 1280;
  let t, page, main, S, g, d;
  const abrirEm = async (servico, opcoes) => {
    t = await abrir(W, { S: servico, ...opcoes });
    ({ page, main, S } = t);
  };

  await parte(async () => {
    // sem a chave, a tela é a de sempre, também para quem vem pelo endereço da parte
    const antesDaPeca = {};
    for (const [quem, caminho, S1] of [
      ['o presidente sem a chave', DE_SEMPRE.caminho, servidor({ modulos: {} })],
      ['o endereço da parte, sem a chave', NA_PARTE, servidor({ modulos: {} })],
      ['a chave só das fotos', NA_PARTE, servidor({ modulos: { padrao_por_foto: true } })],
      ['o gerente', DE_SEMPRE.caminho, doGerente()],
      // o servidor não manda a chave ao gerente; e, se um dia mandasse, a tela também não mostraria
      ['o gerente, pelo endereço da parte', NA_PARTE, doGerente({ modulos: { caixa_conferido: true } })],
    ]) {
      await abrirEm(S1, { ...DE_SEMPRE, caminho });
      await mostra(main, ['Itens retirados de comandas de mesa', 'Batata média'], `${quem}: a lista de sempre`);
      await ate(() => vezes(S, 'GET /modulos/meus') > 0);
      ok(!(await partes(page).count()) && !(await page.locator('#caixa-alto').count()), `${quem}: nenhuma faixa de partes`);
      await semOTrecho(page.locator('body'), 'Caixa e câmera', `${quem}: nenhuma palavra sobre a parte`);
      ok(!S.pedidos.some((p) => p.includes('/camera-e-foto/')), `${quem}: nada foi perguntado sobre o caixa`);
      antesDaPeca[quem] = umaLinha(await main.innerText(), 4000).replace(/Atualizado às [\d:]+/g, '');
      await fim(t, quem);
    }
    ok(antesDaPeca['o presidente sem a chave'] === antesDaPeca['o endereço da parte, sem a chave'], 'sem a chave, os dois endereços dão a mesma tela');

    // com a chave: a lista de sempre, com a faixa por cima, e a parte ao lado
    await abrirEm(servidor(), DE_SEMPRE);
    await mostra(partes(page), ['Itens retirados', 'Caixa e câmera'], 'com a chave, as duas partes');
    await mostra(main, ['Itens retirados de comandas de mesa', 'Batata média'], 'com a chave, a lista de sempre continua a primeira');
    ok(vezes(S, ABA_DO_CAIXA) === 0, 'a parte só é lida quando abre');
    await botao(partes(page), 'Caixa e câmera').click();
    await mostra(main, [SO_EU, 'Os turnos que fugiram do comum'], 'a parte abre pela faixa');
    ok(page.url().endsWith(NA_PARTE) && (await botao(partes(page), 'Caixa e câmera').getAttribute('aria-pressed')) === 'true', 'o endereço e a faixa dizem a parte');
    await botao(partes(page), 'Itens retirados').click();
    await mostra(main, ['Batata média'], 'e volta à lista');
    ok(page.url().endsWith('/vendas/remocoes') && !(await page.locator('#caixa-alto').count()), 'com o endereço dela');
    ok(vezes(S, RETIRADAS) > 0, 'a lista de sempre é a do servidor');
    await fim(t, 'as duas partes');

    // sem saber dos módulos: a lista de sempre; pelo endereço, a própria parte tenta, e o servidor decide
    await abrirEm(servidor({ proximas: { 'GET /modulos/meus': [FALHA, FALHA, FALHA, FALHA] } }), DE_SEMPRE);
    await mostra(main, ['Batata média'], 'sem a resposta dos módulos, a lista de sempre');
    ok(!(await partes(page).count()), 'e sem a faixa');
    await fim(t, 'sem a resposta dos módulos');
    await abrirEm(servidor({ proximas: { 'GET /modulos/meus': [FALHA, FALHA, FALHA, FALHA] } }));
    await mostra(main, [SO_EU], 'pelo endereço, a própria parte tenta');
    await fim(t, 'pelo endereço, sem a resposta dos módulos');
  });

  await parte(async () => {
    // "Ver o recorte", na conversa com o Mister: o endereço traz o caso, e ele abre sozinho, uma vez
    const NAO_ESTA = 'Este turno não está nesta lista';
    await abrirEm(servidor(), { caminho: doCaso(OLHAR.id) });
    g = painel(page, quantos(OLHAR));
    await g.locator('#caixa-um').waitFor({ timeout: 8000 });
    await mostra(g, ['1 para olhar'], 'pelo endereço, o caso abre sozinho');
    ok(vezes(S, CASO) === 1, 'lido uma vez só');
    await semOTrecho(main, NAO_ESTA, 'e sem o recado de que não achei');
    ok(page.url().endsWith(NA_PARTE), `o endereço volta a ser o da parte — ${page.url()}`);
    await fechar(g, 'o caso do endereço');
    await page.reload();
    await mostra(main, [SO_EU, 'Os turnos que fugiram do comum'], 'recarregada, a tela é a da parte');
    await dormir(400);
    ok(!(await page.locator('#caixa-um').count()), 'e o caso não abre de novo');
    await fim(t, 'o endereço com o caso');

    // a primeira leitura que falha não perde o caso
    await abrirEm(servidor({ proximas: { [ABA_DO_CAIXA]: [FALHA] } }), { caminho: doCaso(OLHAR.id), espera: 'main [role="alert"], main button:has-text("Tentar de novo")' });
    await botao(main, 'Tentar de novo').click();
    g = painel(page, quantos(OLHAR));
    await mostra(g, ['1 para olhar'], 'depois de "Tentar de novo", o caso do endereço abre');
    await fim(t, 'o endereço com o caso, depois da falha');

    // o caso de outra loja, ou que já saiu da lista
    await abrirEm(servidor(), { caminho: doCaso('00000000-0000-4000-8000-0000000000ff') });
    await mostra(main, [NAO_ESTA, 'Se ele é de outra loja, troque a loja.', 'Os turnos que fugiram do comum'], 'o caso que não está na lista é dito, e a parte continua');
    ok(vezes(S, CASO) === 0 && !(await page.locator('#caixa-um').count()), 'nada é pedido nem aberto por ele');
    await fim(t, 'o endereço com um caso que não está aqui');

    // sem a chave, e para o gerente, o endereço não abre nem conta nada
    for (const [quem, S1] of [['sem a chave', servidor({ modulos: {} })], ['o gerente', doGerente({ modulos: { caixa_conferido: true } })]]) {
      await abrirEm(S1, { ...DE_SEMPRE, caminho: doCaso(OLHAR.id) });
      await mostra(main, ['Itens retirados de comandas de mesa'], `${quem}, com o endereço do caso: a lista de sempre`);
      await ate(() => vezes(S, 'GET /modulos/meus') > 0);
      for (const nada of ['Caixa e câmera', NAO_ESTA]) await semOTrecho(page.locator('body'), nada, `${quem}: nenhuma palavra sobre o caso`);
      ok(!S.pedidos.some((p) => p.includes('/camera-e-foto/')), `${quem}: nada foi perguntado sobre o caixa`);
      await fim(t, `${quem}, com o endereço do caso`);
    }
  });

  await parte(async () => {
    // a leitura que falha, a que volta e a releitura que falha
    await abrirEm(servidor({ proximas: { [ABA_DO_CAIXA]: [FALHA] } }), { espera: 'main [role="alert"], main button:has-text("Tentar de novo")' });
    await mostra(main, ['Não consegui conferir o caixa agora. Os cancelamentos continuam em Relatórios.'], 'a leitura que falhou é dita');
    await semOTrecho(main, DE_DENTRO, 'sem a frase de dentro do servidor');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['Os turnos que fugiram do comum'], '"Tentar de novo" lê a parte');

    S.proximas[CASO] = [FALHA];
    await tocar(botao(main, `Abrir: ${aLinha(OLHAR)}`));
    g = painel(page, '6 cancelamentos');
    await mostra(g, ['Não consegui abrir este caso agora. Ele continua guardado.'], 'o caso que não abriu é dito');
    ok(!(await botao(g, 'Tem explicação').count()), 'sem o caso lido, nada para anotar');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, ['1 para olhar'], '"Tentar de novo" lê o caso');

    // explicar o que faltava: a resposta que se perde, a falha de dentro e a que grava, com a parte relida
    await botao(g, 'Tem explicação').click();
    d = painel(page, 'O que aconteceu?');
    ok(await ate(() => escolha(d, /^O cliente devolveu/).evaluate((el) => el === document.activeElement)), 'o foco começa na primeira escolha');
    await escolha(d, /^O cliente desistiu/).check();
    await d.locator('#caixa-texto').fill('  Pediu e foi embora antes de pagar.  ');
    S.proximas[EXPLICAR] = ['queda', FALHA, deu(C['feito · explicado'])];
    S.depois[EXPLICAR] = [{ caixa: C['aba · depois de explicar'] }];
    const corpo = { versao: OLHAR.versao, linhas: [C['caso · falta olhar'].faltam[0].id], motivo: 'desistiu', texto: 'Pediu e foi embora antes de pagar.' };
    await botao(d, 'Anotar').click();
    await mostra(d, [SEM_RESPOSTA], 'a resposta que se perdeu é dita');
    const chave = await mandou(() => envios(S, EXPLICAR), corpo, 'explicar manda a versão vista, o registro, o motivo e o texto aparado');
    await botao(d, 'Anotar').click();
    ok((await mandou(() => envios(S, EXPLICAR), corpo, 'a segunda tentativa leva o mesmo corpo', 2)) === chave, 'com a mesma chave');
    await mostra(d, [SEM_RESPOSTA], 'a falha de dentro também não diz se gravou');
    await semOTrecho(d, DE_DENTRO, 'nem a frase de dentro');
    const lidas = vezes(S, ABA_DO_CAIXA);
    await botao(d, 'Anotar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Anotado. Nada mais falta olhar neste turno.')), 'anotado: o quadro fecha, e o aviso diz que acabou');
    ok((await mandou(() => envios(S, EXPLICAR), corpo, 'a terceira também', 3)) === chave && deQuem(S, EXPLICAR) === OLHAR.id, 'a mesma chave, no caso certo');
    await mostra(g, ['Explicado', 'Nada falta olhar.', 'O cliente desistiu', 'Fica guardado até 10/10.'], 'a gaveta mostra o caso como ficou');
    ok(!(await botao(g, 'Tem explicação').count()) && !(await botao(g, 'Falei com a equipe').count()), 'e só se lê');
    ok((await ate(() => vezes(S, ABA_DO_CAIXA) === lidas + 1)) && vezes(S, CASO) === 2, 'a parte é lida de novo, e o caso não precisa');
    await fechar(g, 'o caso explicado');
    await mostra(main, ['Nada agora.', 'Os turnos que fugiram do comum'], 'a parte relida não pede mais nada');
    await fim(t, 'explicar');

    // a releitura que falha deixa a de antes na tela, e diz
    await abrirEm(servidor());
    g = await abrirCaso(t, OLHAR);
    await botao(g, 'Falei com a equipe').click();
    d = painel(page, 'Falei com a equipe');
    await escolha(d, /^Ficou explicado/).check();
    S.proximas[CONVERSAR] = [deu(C['feito · explicado'])];
    S.proximas[ABA_DO_CAIXA] = [FALHA];
    await botao(d, 'Anotar').click();
    ok(await avisou(page, 'Anotado.'), 'a conversa é anotada');
    await mandou(() => envios(S, CONVERSAR), { versao: OLHAR.versao, resultado: 'explicado' }, 'a conversa sem texto não manda texto');
    await fechar(g, 'o caso da conversa');
    await mostra(main, ['Não consegui conferir o caixa agora.', 'O que está aqui é da leitura de antes.', '6 cancelamentos'], 'a releitura que falhou é dita, com a lista de antes');
    await semOTrecho(main, DE_DENTRO, 'a releitura também sem a frase de dentro');
    await fim(t, 'a releitura que falha');
  });

  await parte(async () => {
    // um de quatro, o que mudou no meio, "vou acompanhar" e o caso que já fechou
    await abrirEm(servidor({ caixa: C['aba · quatro para olhar'] }));
    g = await abrirCaso(t, QUATRO);
    await botao(g, 'Tem explicação').click();
    d = painel(page, 'O que aconteceu?');
    await escolha(d, /^Foi lançado errado/).check();
    ok(await botao(d, 'Anotar').isDisabled(), 'sem dizer de quais, "Anotar" não abre');
    await linha(d, QUATRO.faltam[1]).check();
    const soltar = segurar(S, EXPLICAR);
    S.proximas[EXPLICAR] = [deu(C['feito · uma das quatro'])];
    S.depois[EXPLICAR] = [{ caixa: C['aba · uma das quatro'], casos: { [QUATRO.id]: C['feito · uma das quatro'] } }];
    await botao(d, 'Anotar').click();
    ok(await ate(async () => (await botao(d, 'Um instante…').count()) === 1 && (await botao(d, 'Um instante…').isDisabled())), 'enquanto grava, o botão espera');
    soltar();
    ok((await sumiu(d)) && (await avisou(page, 'Anotado. Faltam olhar 3 neste turno.')), 'o aviso diz quantos faltam');
    await mandou(() => envios(S, EXPLICAR), { versao: 1, linhas: [QUATRO.faltam[1].id], motivo: 'errado' }, 'um toque, um envio, só do registro marcado');
    await mostra(g, ['3 para olhar', 'Você explicou', 'Pedido 190, R$ 31,90. Foi lançado errado'], 'o explicado muda de lugar');
    await semAvisos(page);

    // alguém anotou no meio: o quadro fecha, o recado diz, e o caso é relido
    await botao(g, 'Tem explicação').click();
    d = painel(page, 'O que aconteceu?');
    await d.locator('#caixa-todas').check();
    await escolha(d, /^Outro motivo/).check();
    S.proximas[EXPLICAR] = [C['recusa · mudou no meio']];
    const lidos = vezes(S, CASO);
    await botao(d, 'Anotar').click();
    ok((await sumiu(d)) && (await avisou(page, C['recusa · mudou no meio'].corpo.message)), 'o que mudou no meio é dito');
    ok(await ate(() => vezes(S, CASO) === lidos + 1), 'e o caso é lido de novo');
    await mostra(g, ['3 para olhar'], 'com o que está gravado agora');
    await semAvisos(page);

    await botao(g, 'Falei com a equipe').click();
    d = painel(page, 'Falei com a equipe');
    ok(await botao(d, 'Anotar').isDisabled(), 'sem dizer como ficou, "Anotar" não abre');
    await escolha(d, /^Vou acompanhar/).check();
    await d.locator('#caixa-conversa').fill('O gerente vai olhar os próximos turnos comigo.');
    S.proximas[CONVERSAR] = [deu(C['feito · vou acompanhar'])];
    S.depois[CONVERSAR] = [{ caixa: C['aba · acompanhando'], casos: { [QUATRO.id]: C['feito · vou acompanhar'] } }];
    await botao(d, 'Anotar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Anotado.')), '"Vou acompanhar" é anotado');
    await mandou(() => envios(S, CONVERSAR), { versao: 2, resultado: 'acompanha', texto: 'O gerente vai olhar os próximos turnos comigo.' }, 'a conversa vai com a versão nova');
    await mostra(g, ['Acompanhando', 'Desde 12/07, até 11/08: "O gerente vai olhar os próximos turnos comigo."'], 'a gaveta mostra até quando');
    await semAvisos(page);

    // o caso que outra pessoa fechou enquanto o quadro estava aberto
    await botao(g, 'Tem explicação').click();
    d = painel(page, 'O que aconteceu?');
    await d.locator('#caixa-todas').check();
    await escolha(d, /^O cliente devolveu/).check();
    S.proximas[EXPLICAR] = [C['recusa · caso fechado']];
    S.casos = { [QUATRO.id]: C['feito · ficou explicado'] };
    await botao(d, 'Anotar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Este caso já está fechado.')), 'o caso que já fechou é dito');
    await mostra(g, ['Explicado', 'Você falou com a equipe em 12/07.', 'Explicado na conversa'], 'e aparece fechado');
    await fechar(g, 'o caso fechado no meio');
    await fim(t, 'o caso de quatro registros');

    // o caso que saiu da lista enquanto a tela estava aberta
    const SAIU = 'Este caso não está mais aqui. Atualize a tela.';
    await abrirEm(servidor({ proximas: { [CASO]: [{ status: 404, corpo: { statusCode: 404, code: 'CASO_NAO_ENCONTRADO', message: SAIU } }] } }));
    await tocar(botao(main, `Abrir: ${aLinha(OLHAR)}`));
    g = painel(page, '6 cancelamentos');
    await mostra(g, [SAIU], 'o caso que saiu é dito');
    ok(!(await botao(g, 'Tentar de novo').count()) && !(await botao(g, 'Tem explicação').count()), 'e não há o que tentar nem anotar');
    await fim(t, 'o caso que saiu');
  });

  await parte(async () => {
    // a sangria: só os dois motivos que cabem nela
    await abrirEm(servidor({ casos: { [SANGRIA.id]: C['caso · sangria'] } }));
    g = await abrirCaso(t, SANGRIA);
    await mostra(g, ['O comum é dizer o tipo. Este turno teve 1 sem ele.', 'Ninguém disse o tipo.'], 'a sangria sem o tipo');
    await botao(g, 'Tem explicação').click();
    d = painel(page, 'O que aconteceu?');
    await mostra(d, ['Foi lançado errado', 'Outro motivo'], 'os motivos da sangria');
    ok((await d.getByRole('radio').count()) === 2, 'só os dois que cabem numa sangria');
    await escolha(d, /^Outro motivo/).check();
    await d.locator('#caixa-texto').fill('Era o pagamento do gelo.');
    S.proximas[EXPLICAR] = [deu(C['caso · sangria explicada'])];
    await botao(d, 'Anotar').click();
    ok(await sumiu(d), 'a sangria é explicada');
    await mandou(() => envios(S, EXPLICAR), { versao: 1, linhas: [C['caso · sangria'].faltam[0].id], motivo: 'outro', texto: 'Era o pagamento do gelo.' }, 'com a frase do presidente');
    await mostra(g, ['Era o pagamento do gelo.'], 'que aparece no caso');
    // o Esc volta ao botão que abriu
    await page.keyboard.press('Escape');
    ok((await sumiu(g)) && (await ate(() => botao(main, `Abrir: ${aLinha(SANGRIA)}`).evaluate((el) => el === document.activeElement))), 'ao fechar, o foco volta ao "Abrir" do caso');

    // a busca e as situações
    await main.locator('#caixa-busca').fill('norte');
    ok(await ate(async () => (await naLista(main).count()) === 1), 'a busca acha pela loja');
    await main.locator('#caixa-busca').fill('sangria');
    ok(await ate(async () => (await naLista(main).count()) === 1), 'e pelo tipo');
    await situacao(main, /^Falta olhar/).click();
    await mostra(main, ['Nenhum caso com esse filtro'], 'o filtro sem nada é dito');
    await botao(main, 'Limpar filtros').click();
    ok(await ate(async () => (await naLista(main).count()) === 4), '"Limpar filtros" traz todos de volta');
    for (const [nome, n] of [[/^Falta olhar/, 1], [/^Acompanhando/, 1], [/^Explicados/, 2], [/^Todos/, 4]]) {
      await situacao(main, nome).click();
      ok(await ate(async () => (await naLista(main).count()) === n), `a situação ${nome} mostra ${n}`);
    }
    await aViradaDaTabela(page, ok, 'os turnos');
    await fim(t, 'a sangria, a busca e as situações');
  });

  await parte(async () => {
    // publicar o aviso: o texto curto, o que outra pessoa mudou no meio, e a volta do foco
    await abrirEm(antes('antes de ligar', 'nada pronto'));
    await tocar(botao(main, 'Escrever o aviso: A ciência da equipe'));
    d = painel(page, 'O aviso à equipe');
    const texto = d.locator('#caixa-aviso');
    await texto.fill('Vamos olhar o caixa.');
    await mostra(d, ['O texto está curto. Diga o que muda, o que é olhado e por quanto tempo fica.'], 'o texto curto é dito');
    ok(await botao(d, 'Publicar').isDisabled(), 'e não publica');
    const novo = `${O_AVISO.texto}\n\nQualquer dúvida, me chame.`;
    await texto.fill(novo);
    S.proximas[AVISAR_A_EQUIPE] = [C['recusa · os ajustes mudaram'], deu(C['ajustes · aviso publicado'])];
    S.depois[AVISAR_A_EQUIPE] = [{ caixa: C['aba · sete de nove'] }];
    await botao(d, 'Publicar').click();
    await mostra(d, [C['recusa · os ajustes mudaram'].corpo.message], 'os ajustes que mudaram no meio são ditos');
    ok((await texto.inputValue()) === novo, 'e o que foi escrito continua ali');
    await mandou(() => envios(S, AVISAR_A_EQUIPE), { versao: 0, texto: novo }, 'publicar manda a versão vista e o texto');
    await botao(d, 'Publicar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Aviso publicado para a equipe de todas as lojas.')), 'o aviso é publicado');
    await mandou(() => envios(S, AVISAR_A_EQUIPE), { versao: 1, texto: novo }, 'o segundo toque leva a versão de agora', 2);
    await mostra(main, ['7 de 9 pessoas leram o aviso.'], 'a parte é lida de novo');
    ok(await ate(() => botao(main, 'Trocar o aviso: A ciência da equipe').evaluate((el) => el === document.activeElement)), 'o foco volta ao mesmo botão, agora "Trocar o aviso"');
    await fim(t, 'publicar o aviso');

    // o documento que a equipe já tem
    await abrirEm(antes('antes de ligar', 'com documentos para escolher'));
    await tocar(botao(main, 'Escrever o aviso: A ciência da equipe'));
    d = painel(page, 'O aviso à equipe');
    await escolha(d, /^Usar um documento/).check();
    const [escolhido] = C['ajustes · com documentos para escolher'].documentos;
    await d.locator('#caixa-documento').selectOption(escolhido.id);
    S.proximas[AVISAR_A_EQUIPE] = [deu(C['ajustes · documento escolhido'])];
    await botao(d, 'Usar este').click();
    ok((await sumiu(d)) && (await avisou(page, 'Este é o aviso agora.')), 'o documento da equipe vira o aviso');
    await foi(() => envios(S, AVISAR_A_EQUIPE), [{ versao: 0, documentoId: escolhido.id }], 'com a versão vista e o documento, sem texto');
    await fim(t, 'o documento da equipe');

    // a leitura dos ajustes que falha dentro do quadro
    await abrirEm(Object.assign(antes('antes de ligar', 'nada pronto'), { proximas: { [AJUSTES_DO_CAIXA]: [FALHA] } }));
    await tocar(botao(main, 'Escrever o aviso: A ciência da equipe'));
    d = painel(page, 'O aviso à equipe');
    await mostra(d, ['Não consegui ler o aviso agora.'], 'o aviso que não abriu é dito');
    await botao(d, 'Tentar de novo').click();
    ok(await ate(async () => (await d.locator('#caixa-aviso').count()) === 1), 'e "Tentar de novo" o traz');
    await fim(t, 'o aviso que não abriu');
  });

  await parte(async () => {
    // o relatório de impacto: o que a tela recusa antes de mandar, e o que ela manda
    await abrirEm(antes('sete de nove'));
    await tocar(botao(main, 'Guardar o relatório: O relatório de impacto'));
    d = painel(page, 'O relatório de impacto');
    ok(await botao(d, 'Guardar').isDisabled(), 'sem o arquivo, "Guardar" não abre');
    await d.locator('#caixa-relatorio').setInputFiles({ ...RELATORIO, buffer: Buffer.alloc(8 * 1024 * 1024 + 1) });
    await mostra(d, ['O arquivo passa de 8 MB.'], 'o arquivo grande demais é recusado na hora');
    ok((await botao(d, 'Guardar').isDisabled()) && !envios(S, GUARDAR_O_IMPACTO).length, 'e nada sai da tela');
    await d.locator('#caixa-relatorio').setInputFiles(RELATORIO);
    S.proximas[GUARDAR_O_IMPACTO] = [deu(C['ajustes · falta uma parte'])];
    S.depois[GUARDAR_O_IMPACTO] = [{ caixa: C['aba · falta uma parte'] }];
    await botao(d, 'Guardar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Relatório guardado.')), 'o relatório é guardado');
    await foi(() => envios(S, GUARDAR_O_IMPACTO), [{ arquivo: 'relatorio.pdf' }], 'só o arquivo, no campo que a porta espera');
    await mostra(main, ['Guardado em 12/07/2027', 'Falta 1.'], 'a parte é lida de novo');
    await fim(t, 'o relatório de impacto');

    // ligar: o que deixou de estar pronto no meio, e a ligada
    await abrirEm(antes('tudo pronto'));
    await tocar(botao(main, 'Ligar'));
    d = painel(page, 'Ligar a conferência do caixa');
    S.proximas[SALVAR_O_CAIXA] = [C['recusa · falta para ligar'], deu(C['ajustes · acabou de ligar'])];
    const lidas = vezes(S, ABA_DO_CAIXA);
    await botao(d, 'Ligar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Ainda não dá para ligar. Veja o que falta.')), 'o servidor confere de novo, e diz');
    ok(await ate(() => vezes(S, ABA_DO_CAIXA) === lidas + 1), 'a parte é lida de novo');
    await semAvisos(page);
    S.depois[SALVAR_O_CAIXA] = [{ caixa: C['aba · nada fora do comum'] }];
    await tocar(botao(main, 'Ligar'));
    await botao(painel(page, 'Ligar a conferência do caixa'), 'Ligar').click();
    ok(await avisou(page, 'Ligada. Confiro os turnos que fecharem daqui em diante.'), 'ligada');
    await foi(() => envios(S, SALVAR_O_CAIXA), [{ versao: 2, ligado: true }, { versao: 2, ligado: true }], 'ligar manda a versão vista e só isso');
    await mostra(main, ['Nada fora do comum nos últimos 30 dias'], 'e a parte passa a ser a ligada');
    ok(!(await main.getByText('Antes de ligar', { exact: true }).count()) && (await focoEm(page, 'caixa-alto')), 'sem o "Antes de ligar", e com o foco no alto');
    await fim(t, 'ligar');
  });

  await parte(async () => {
    // os ajustes: só o que mudou, o que outra pessoa salvou no meio, e desligar
    await abrirEm(servidor({ proximas: { [AJUSTES_DO_CAIXA]: [FALHA] } }));
    await botao(main, 'Ajustes').click();
    g = painel(page, 'Ajustes');
    await mostra(g, ['Não consegui ler os ajustes agora.'], 'os ajustes que não abriram são ditos');
    await botao(g, 'Tentar de novo').click();
    const aPartirDe = g.locator('#caixa-ajustes-aPartirDe');
    await aPartirDe.waitFor();
    ok((await aPartirDe.inputValue()) === '4' && (await aPartirDe.locator('option').count()) === 4, 'de 3 a 6, e começa em 4');
    await aPartirDe.selectOption('6');
    S.proximas[SALVAR_O_CAIXA] = [FALHA, deu(C['ajustes · de seis em diante']), deu(C['ajustes · desligado'])];
    await botao(g, 'Salvar alterações').click();
    await mostra(g, ['Não consegui salvar agora. Tente de novo.', '1 alteração ainda não salva'], 'a falha é dita, e a mudança continua por salvar');
    await semOTrecho(g, DE_DENTRO, 'sem a frase de dentro');
    await botao(g, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes são salvos');
    await foi(() => envios(S, SALVAR_O_CAIXA), [{ versao: 1, aPartirDe: 6 }, { versao: 1, aPartirDe: 6 }], 'só o ajuste que mudou, com a versão vista');
    ok(await focoEm(page, 'caixa-ajustes-titulo'), 'o foco volta ao título dos ajustes');
    await semAvisos(page);
    await g.locator('#caixa-ajustes-ligado').click();
    await botao(g, 'Salvar alterações').click();
    await foi(() => envios(S, SALVAR_O_CAIXA).at(-1), { versao: 2, ligado: false }, 'desligar leva só isso, com a versão nova');
    // O pedido sai antes de a resposta chegar: enquanto grava, a gaveta não fecha.
    ok(await avisou(page, 'Ajustes salvos.'), 'e o segundo salvar também é dito');
    await semAvisos(page);
    await page.keyboard.press('Escape');
    ok(await sumiu(g), 'sem nada por salvar, fecha sem perguntar');
    await fim(t, 'os ajustes');

    await abrirEm(antes('tudo pronto'));
    await botao(main, 'Ajustes').click();
    g = painel(page, 'Ajustes');
    await g.locator('#caixa-ajustes-aPartirDe').selectOption('5');
    S.proximas[SALVAR_O_CAIXA] = [C['recusa · os ajustes mudaram']];
    await botao(g, 'Salvar alterações').click();
    await mostra(g, [C['recusa · os ajustes mudaram'].corpo.message, '1 alteração ainda não salva'], 'o que outra pessoa salvou no meio é dito');
    ok((await g.locator('#caixa-ajustes-aPartirDe').inputValue()) === '5', 'e a escolha da pessoa continua por salvar');
    await fim(t, 'os ajustes que mudaram no meio');

    // quem entrou depois, e o aviso que saiu do ar
    const semOAviso = structuredClone(C['aba · nomes compridos']);
    semOAviso.ligar.ciencia = { ...semOAviso.ligar.ciencia, titulo: null, confirmaram: 0, de: 0, lojas: [] };
    await abrirEm(servidor({ caixa: semOAviso, ajustesDoCaixa: C['ajustes · nada pronto'] }));
    await mostra(main, ['O aviso à equipe saiu do ar. Publique outro.', 'A conferência continua.'], 'o aviso que saiu do ar é dito');
    await tocar(botao(main, 'Escrever o aviso'));
    await mostra(painel(page, 'O aviso à equipe'), [O_AVISO.titulo], 'e o botão abre o quadro do aviso');
    await fim(t, 'o aviso que saiu do ar');

    ok([CENTRO, NORTE].every((l) => ABA.lojas.some((x) => x.nome === l.nome)), 'as duas lojas do exemplo');
  });
}
