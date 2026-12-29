// Roteiro de tela — O FORNECEDOR, COM AS COMPRAS LIGADAS (mig 635 — `mockups/regem-compras-e-fornecedores.html`, "Fornecedores"; CF-13 a CF-15):
// Cadastros › Fornecedores com quando cada um entrega, a licença sanitária e a situação, e a gaveta com as últimas entregas, o que veio diferente, a
// licença, por onde ele recebe o pedido e por que a loja compra dele. As respostas são as gravadas pela `fornecedores-pg.spec.ts`; o servidor
// simulado e os passos comuns estão em `compras-simuladas.mjs`.
//
//  • Em cada largura, com CADA peça ABERTA: a lista, as sete gavetas, cada diálogo com os erros dele, os dois recados na frente da pessoa antes de
//    sair, o que já foi pedido, o cadastro em gaveta, a lista que não carregou (a de sempre continua) e a gaveta que não abriu; e a tela do gerente
//    e a da supervisão.
//  • Numa largura: a busca e as situações; o corpo de cada envio, campo a campo (V100, V158); a recusa traz como está agora (V141); a resposta que se
//    perdeu não se repete sozinha (V149); o endereço que abre direto; cadastrar, editar e excluir; "Como ele recebe"; e a chave desligada.
import { umaLinha } from './comum.mjs';
import { fotoDoVisor } from './cozinha.mjs';
import { ate, avisou, botao, painel, semAvisos, sumiu } from './medidas.mjs';
import {
  ARMAZEM, CONTATO, DISPONIVEL, DO_FORNECEDOR, E, ENVIAR, F, FICHA, FORNECEDOR, FORNECEDORES, LER_PIN, LICENCA, PIN, PREVIA, RECADO, SUBIR_FOTO, TIRAR_LICENCA,
  campo, daLoja, dasCompras, envios, focoNaFaixa, fraseDe, noPasso, oMandar, oPin, passosDasCompras, quantos, segurar, servidor, situacao, vezes,
} from './compras-simuladas.mjs';

const CADASTRO = '/cadastros?secao=fornecedor';
const TITULO = '#fornecedores-titulo';
const A_DE_SEMPRE = 'text=Cadastrados (7)';
const SETE = ['horti', 'mesa', 'litoral', 'irmaos', 'serra', 'claro', 'queijos'];
const f = (nome, variante = '') => F[`fornecedor · ${nome}${variante}`];
const [HORTI, MESA, LITORAL, IRMAOS, SERRA, CLARO, QUEIJOS] = SETE.map((n) => f(n));
/** id → a gaveta: a da variante, se ela foi gravada, e por cima as que o roteiro diz. */
const gavetas = (variante = '', outras = {}) => new Map(SETE.map((n) => [f(n).id, outras[n] ?? f(n, variante) ?? f(n)]));
const LER_CADASTRO = 'GET /fornecedores';
const NOVA_FOTO = `${ARMAZEM}/midia/nova.jpg`;

const oCadastro = ({ respostas: porCima, ...mudou } = {}) =>
  servidor({
    cadastro: F.cadastro,
    fornecedores: F.lista,
    gavetas: gavetas(),
    pin: E.pin,
    previa: F['previa · licença'],
    mandado: F['mandado · licença'],
    respostas: {
      [LER_PIN]: ({ S }) => S.pin,
      [PREVIA]: ({ S }) => S.previa,
      [ENVIAR]: ({ S }) => S.mandado,
      [RECADO]: ({ corpo }) => F[`recado · ${corpo.recado === 'hora' ? 'hora' : 'licença'}`],
      [SUBIR_FOTO]: { url: NOVA_FOTO, path: 'midia/nova.jpg', mime: 'image/jpeg', tamanho: 1 },
      ...porCima,
    },
    ...mudou,
  });

export default async function roteiroComprasFornecedores({ nav, base, ok, foto, larguras }) {
  const { conferir, esc, mostra, foi, naoDiz, irA, abrir, fim, abrirFornecedor, fotosDe } = passosDasCompras({ nav, base, ok, foto });
  const quaisAbrir = async (main) => (await main.getByRole('button', { name: /^Abrir:/ }).all()).length;
  /** Escolhe a foto da licença, pelo botão que a pessoa toca. */
  async function escolherAFoto(page, d, rotulo) {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), d.getByText(rotulo, { exact: true }).click()]);
    await fc.setFiles([fotoDoVisor('licenca.png')]);
  }

  // ── em cada largura, cada peça aberta ──
  for (const w of larguras) {
    const S = oCadastro();
    const t = await abrir(w, { S, caminho: CADASTRO, espera: TITULO });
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
      await irA(t, CADASTRO, espera);
    };

    await naLista(
      [
        '7 fornecedores', '3 licenças pedem você', 'A de Distribuidora Boa Mesa vence em 18/01. Não mandaram: Bebidas Litoral e Laticínios Dois Irmãos.', 'Verdura e fruta',
        'Segunda, quarta e sexta, às 08:00', 'Atrasou 4 de 6', 'Vence em 6 dias', 'Não mandou', 'Nunca entregou', 'Novo', 'Costuma atrasar', 'Entrega errado', 'Licença pede você', 'Não é alimento',
      ],
      'Verdura e fruta',
      'a lista dos fornecedores',
    );
    await tirar('lista', w < 700 ? 3000 : 1500);
    for (const [quem, trechos] of [
      [HORTI, ['Atrasou 4 das últimas 6 entregas', 'Em média, 1h40. Só conto o que foi lançado no mesmo dia.', 'Lançada às 09:35', '1h35 depois', 'O combinado é segunda, quarta e sexta, às 08:00.', '30/04/2027', '3550308-470', 'Renata, em 20/11', 'Marcos, por WhatsApp', 'Pedir outra hora']],
      [MESA, ['A licença vence em 18/01', 'Avisa, e não trava a compra.', 'Vence em 6 dias', 'Trocar a licença', 'Tirar esta licença', 'mesa@exemplo.test', 'Pedir a licença nova', 'Mudar o contato']],
      [LITORAL, ['Falta a licença sanitária', 'Não mandou', 'No estado de São Paulo, passa a ser regra em 01/02/2027.', 'Guardar a licença', 'Ninguém escreveu ainda.', 'O nome, o CNPJ e o contato dele só mudam aqui, na tela.', 'Pedir a licença']],
      [IRMAOS, ['Nunca vendeu para você. O primeiro pedido pede o PIN.', 'Ainda não entregou. Combinado: terça e sexta, às 14:00.']],
      [SERRA, ['2 das últimas 6 entregas vieram diferentes da nota', 'Cada uma está em Estoque › Recebimento › Diferenças, com a prova.', 'Veio 1 caixa a menos', 'A cobrar']],
      [CLARO, ['Nada pede você neste fornecedor.', 'O que ele vende não é alimento. A licença não é pedida.', 'Vende alimento', '45 min depois']],
      [QUEIJOS, ['Em dia', 'Nada pede você neste fornecedor.', '30/11/2027']],
    ]) {
      const g = await abrirFornecedor(page, quem.nome);
      await peca(g, [quem.vende, 'Como entrega', 'Por que você compra dele', ...trechos], `a gaveta: ${quem.nome}`);
      if (quem === HORTI) await tirar('gaveta', w < 700 ? 2400 : 1700);
      await esc(page, g, null, `${w}: a gaveta: ${quem.nome}`);
    }

    // a licença que ele nunca mandou: guardar, o critério, e o pedido na frente da pessoa
    let g = await abrirFornecedor(page, LITORAL.nome);
    await botao(g, 'Guardar a licença').click();
    let d = painel(page, 'Guardar a licença');
    await botao(d, 'Guardar').click();
    await peca(
      d,
      ['Pôr a foto da licença', 'Que dê para ler o número e a validade.', 'Ponha a foto da licença.', 'Número, se tiver', 'Diga até quando ela vale, ou marque que ela não tem prazo escrito.', 'Ela não tem validade escrita'],
      'guardar a licença, com o que falta',
    );
    await tirar('licenca');
    await esc(page, d, g, `${w}: guardar a licença`);
    await botao(g, 'Escrever o critério').click();
    d = painel(page, 'Por que você compra dele');
    await peca(d, ['O seu critério, por escrito', 'Ex.: tem a licença em dia, entrega refrigerado e troca o que vem estragado.'], 'escrever o critério');
    await esc(page, d, g, `${w}: escrever o critério`);
    await botao(g, 'Pedir a licença').click();
    await noPasso(page, 'conferir');
    d = oMandar(page);
    await peca(d, ['Pedir a licença a Bebidas Litoral?', 'Caio, por e-mail', 'litoral@exemplo.test', 'Para mandar, digite enviar 5'], 'pedir a licença');
    ok(!(await oPin(d).count()) && !(await botao(d, 'Mandar').isEnabled()), `${w}: o recado não pede o PIN, e sem a frase não sai`);
    await tirar('recado', w < 700 ? 1000 : 900);
    await esc(page, d, g, `${w}: pedir a licença`);
    await esc(page, g, null, `${w}: a gaveta de quem falta a licença`);

    // a licença que está para vencer: trocar, tirar, e o contato
    g = await abrirFornecedor(page, MESA.nome);
    await botao(g, 'Trocar a licença').click();
    d = painel(page, 'Trocar a licença');
    await campo(d, 'Vale até').fill('2026-12-01');
    await peca(d, ['Trocar a foto da licença', 'Esta licença já venceu', 'Dá para guardar, e ela continua pedindo você até chegar uma que valha.'], 'trocar por uma que já venceu');
    await esc(page, d, g, `${w}: trocar a licença`);
    await botao(g, 'Tirar esta licença').click();
    d = painel(page, 'Tirar esta licença?');
    await peca(d, [MESA.nome, '18/01/2027', 'Renata, em 20/11', 'Use quando ela foi guardada por engano. Se havia outra antes desta, a outra volta a valer.'], 'tirar a licença');
    await esc(page, d, g, `${w}: tirar a licença`);
    await botao(g, 'Mudar o contato').click();
    d = painel(page, `Mudar o contato: ${MESA.nome}`);
    await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
    await campo(d, 'E-mail').fill('sonia');
    await campo(d, 'WhatsApp').fill('2198');
    await campo(d, 'Nome').focus();
    await peca(
      d,
      ['É para cá que vão os pedidos. O contato antigo recebe um aviso.', 'Confira o e-mail.', 'Confira o número, com o DDD.', 'Recebeu este contato novo por mensagem?', 'Ligue antes, no número que você já tinha.'],
      'mudar o contato, com o que falta',
    );
    await campo(d, 'E-mail').fill('sonia.prado@exemplo.test');
    await campo(d, 'WhatsApp').fill('21988881234');
    await oPin(d).fill(PIN);
    S.recusas[CONTATO] = [F['recusa · PIN errado']];
    await botao(d, 'Mudar').click();
    await peca(d, ['PIN incorreto. Restam 4 tentativas.'], 'mudar o contato, com o PIN errado');
    await tirar('contato', w < 700 ? 1000 : 900);
    await esc(page, d, g, `${w}: mudar o contato`);
    await esc(page, g, null, `${w}: a gaveta da licença que vence`);

    // outra hora de entrega
    g = await abrirFornecedor(page, HORTI.nome);
    await botao(g, 'Pedir outra hora').click();
    d = painel(page, 'Pedir outra hora');
    await peca(d, ['Combinado hoje', 'segunda, quarta e sexta, às 08:00', 'Que hora você quer', 'Se ele aceitar, quem muda a hora do cadastro é você, em "Quando entrega".'], 'pedir outra hora');
    S.previa = F['previa · hora'];
    await botao(d, 'Ver a mensagem').click();
    await noPasso(page, 'conferir');
    d = oMandar(page);
    await peca(d, ['Pedir outra hora a Hortifrúti Vale Verde?', 'Marcos, por WhatsApp', 'Final 00.', 'Para mandar, digite enviar 6'], 'a mensagem que pede outra hora');
    await esc(page, d, g, `${w}: a mensagem que pede outra hora`);
    await esc(page, g, null, `${w}: a gaveta de quem atrasa`);

    // o cadastro, na gaveta dele
    await botao(main, `Editar: ${MESA.nome}`).click();
    g = painel(page, `Editar: ${MESA.nome}`);
    await peca(g, ['Observações', 'Salvar alterações', 'só o presidente muda, em "Mudar o contato", com o PIN de aprovação.'], 'o cadastro em gaveta');
    ok(!(await campo(g, 'Telefone').count()) && !(await campo(g, 'E-mail').count()), `${w}: o telefone e o e-mail não se mudam por ali`);
    await esc(page, g, null, `${w}: o cadastro em gaveta`);

    // o que já foi pedido a ele
    await comOutras({ fornecedores: F['lista · licença pedida'], gavetas: gavetas('', { litoral: f('litoral', ' · licença pedida'), horti: f('horti', ' · pediu outra hora') }) });
    await mostra(main, ['Pedida em 12/01'], `${w}: a lista diz que a licença foi pedida`);
    for (const [quem, trechos] of [
      [LITORAL, ['Pedida em 12/01', 'Esperando a resposta', 'Se Caio não responder até hoje, às 12:00', 'Pedir a licença de novo']],
      [HORTI, ['Esperando a resposta', 'Se Marcos não responder até hoje, às 12:00', 'Pedir outra hora de novo']],
    ]) {
      g = await abrirFornecedor(page, quem.nome);
      await peca(g, trechos, `o que já foi pedido: ${quem.nome}`);
      await esc(page, g, null, `${w}: o que já foi pedido: ${quem.nome}`);
    }

    // a lista que não carregou, com a de sempre no lugar, e a gaveta que não abriu
    await comOutras({ falhas: { [FORNECEDORES]: 1 } }, A_DE_SEMPRE);
    await naLista(['Não consegui ler as entregas e as licenças dos fornecedores.', 'Tentar de novo', 'Distribuidora Boa Mesa', 'Quando entrega'], 'Cadastrados (7)', 'a lista de sempre, no lugar da que não carregou');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['7 fornecedores', '3 licenças pedem você'], `${w}: tentar de novo traz a lista`);
    S.falhas[DO_FORNECEDOR] = 1;
    await botao(main, `Abrir: ${QUEIJOS.nome}`).click();
    g = painel(page, QUEIJOS.nome);
    await peca(g, ['Não consegui abrir este fornecedor agora.', 'Tentar de novo'], 'a gaveta que não abriu');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, ['Nada pede você neste fornecedor.'], `${w}: tentar de novo abre`);
    await fim(t, `${w}`);

    // o gerente guarda a licença e pede; quem muda o contato é o presidente
    const tg = await abrir(w, { S: oCadastro({ fornecedores: F['lista · gerente'], gavetas: gavetas(' · gerente') }), token: daLoja('gerente'), caminho: CADASTRO, espera: TITULO });
    for (const [quem, tem] of [[HORTI, 'Pedir outra hora'], [MESA, 'Pedir a licença nova']]) {
      g = await abrirFornecedor(tg.page, quem.nome);
      await mostra(g, [quem.topo.titulo, 'Trocar a licença', 'Quando entrega', tem], `${w}: a gaveta do gerente: ${quem.nome}`);
      await naoDiz(g, ['Mudar o contato'], `${w}: o contato não é do gerente: ${quem.nome}`);
      await conferir(tg.page, `${w}: a gaveta do gerente: ${quem.nome}`, g);
      await esc(tg.page, g, null, `${w}: a gaveta do gerente: ${quem.nome}`);
    }
    await fim(tg, `${w}, gerente`);
    // a supervisão só lê
    const ts = await abrir(w, { S: oCadastro({ fornecedores: F['lista · supervisão'], gavetas: gavetas(' · supervisão') }), token: daLoja('supervisao'), caminho: CADASTRO, espera: TITULO });
    g = await abrirFornecedor(ts.page, LITORAL.nome);
    await mostra(g, ['Falta a licença sanitária', 'Lançada às 09:40', 'litoral@exemplo.test'], `${w}: a gaveta da supervisão`);
    ok(espacosDosBotoes(await g.getByRole('button').allInnerTexts()) === 'Fechar', `${w}: na gaveta da supervisão, o único botão é "Fechar"`);
    await conferir(ts.page, `${w}: a gaveta da supervisão`, g);
    await esc(ts.page, g, null, `${w}: a gaveta da supervisão`);
    await fim(ts, `${w}, supervisão`);
  }

  // ── numa largura, o que cada toque manda ──
  const W = 1280;
  {
    // a lista: a busca, as situações, e a leitura que falhou depois de uma boa
    const S = oCadastro({ respostas: { [FICHA]: f('irmaos', ' · não é alimento') } });
    const t = await abrir(W, { S, caminho: CADASTRO, espera: TITULO });
    const { page, main } = t;
    foi(await Promise.all(['Todos', 'Costuma atrasar', 'Entrega errado', 'Licença pede você', 'Em dia'].map((s) => quantos(situacao(page, s)))), [7, 1, 1, 3, 2], 'cada situação com a contagem dela');
    await campo(main, 'Buscar').fill('queijo');
    await mostra(main, ['3 de 7 fornecedores'], 'a busca acha pelo nome e pelo que ele vende');
    await situacao(page, 'Licença pede você').click();
    ok(await ate(async () => (await quaisAbrir(main)) === 2), 'a busca e a situação valem juntas');
    await campo(main, 'Buscar').fill('nada disto');
    ok(await ate(async () => (await quaisAbrir(main)) === 0), 'a busca que não acha nada esvazia a lista');
    await conferir(page, 'a busca sem resultado', botao(main, 'Limpar filtros'), 'main');
    await botao(main, 'Limpar filtros').click();
    ok(await ate(async () => (await quaisAbrir(main)) === 7), 'limpar traz todos de volta');
    // Cada um que veio diferente leva à diferença, em Estoque › Recebimento.
    let g = await abrirFornecedor(page, SERRA.nome);
    const [primeira] = SERRA.diferencas;
    const leva = await g.getByRole('link', { name: `Ver a diferença: ${primeira.titulo}, ${primeira.produto}`, exact: true }).first().getAttribute('href');
    ok(leva === `/operacao?aba=recebimento&diferenca=${primeira.id}`, `o que veio diferente leva à diferença (${leva})`);
    await esc(page, g, null, 'a gaveta de quem entrega errado');
    // O passo valeu, e a lista não releu: aparece a de antes, com o aviso.
    g = await abrirFornecedor(page, IRMAOS.nome);
    S.falhas[FORNECEDORES] = 1;
    await botao(g, 'Não é alimento').click();
    ok(await avisou(page, 'Anotado. A licença dele não pede mais você.'), 'dizer que não é alimento avisa');
    foi(envios(S, FICHA), [{ versao: IRMAOS.ficha.versao, vende: 'outro' }], 'vai o que ele vende, com a versão da ficha');
    await mostra(g, ['Alguém da loja disse que o que ele vende não é alimento.', 'Vende alimento'], 'e a gaveta mostra como ficou');
    ok(await focoNaFaixa(page, 'Em dia'), 'com o foco na situação nova');
    await semAvisos(page);
    await esc(page, g, null, 'a gaveta de quem não vende alimento');
    await mostra(main, ['Não consegui atualizar as entregas e as licenças.', 'Aparecem as da última leitura.', '7 fornecedores'], 'a lista que não releu fica com a última leitura, e diz');
    await conferir(page, 'a lista que não releu', main.getByText('Não consegui atualizar as entregas e as licenças.'), 'main');
    await botao(main, 'Tentar de novo').click();
    ok(await ate(async () => !(await main.getByText('Não consegui atualizar as entregas e as licenças.').count())), 'tentar de novo tira o aviso');
    await fim(t, 'a lista dos fornecedores');
  }
  {
    // pedir a licença: o recado se prepara, a pessoa lê, digita a frase, e a gaveta conta que foi
    const S = oCadastro({
      respostas: {
        [ENVIAR]: ({ S: agora }) => {
          agora.gavetas.set(LITORAL.id, f('litoral', ' · licença pedida'));
          agora.fornecedores = F['lista · licença pedida'];
          return agora.mandado;
        },
      },
    });
    const t = await abrir(W, { S, caminho: CADASTRO, espera: TITULO });
    const { page, main } = t;
    const g = await abrirFornecedor(page, LITORAL.nome);
    S.perdidas[RECADO] = 1;
    await botao(g, 'Pedir a licença').click();
    await mostra(g, ['A resposta não chegou.', 'Confira como ficou antes de tentar de novo.'], 'o recado que se perdeu é dito');
    ok(await ate(() => vezes(S, DO_FORNECEDOR) === 2), 'e a gaveta lê como está agora');
    await botao(g, 'Pedir a licença').click();
    await noPasso(page, 'conferir');
    const d = oMandar(page);
    foi(envios(S, RECADO), Array(2).fill({ recado: 'licenca' }), 'cada toque pede uma vez só');
    foi(envios(S, PREVIA), [{ itens: [{ id: F['recado · licença'].id }] }], 'a prévia leva só o rascunho');
    const [m] = S.previa.mensagens;
    ok((await campo(d, 'A mensagem').inputValue()) === m.texto, 'a mensagem inteira está na frente da pessoa');
    const texto = `${m.texto}\nObrigada.`;
    await campo(d, 'A mensagem').fill(texto);
    await fraseDe(d, 5).fill('enviar 5');
    await botao(d, 'Mandar').click();
    ok(await avisou(page, 'Mandado: Caio, por e-mail. Quando a licença chegar, guarde a foto dela no cadastro dele.'), 'o aviso diz para quem foi e o que fazer depois');
    const { tentativa, ...corpo } = envios(S, ENVIAR)[0];
    foi(corpo, { enviar: 'enviar 5', itens: [{ id: m.rascunhoId, versao: m.versao, canal: 'email', para: 'litoral@exemplo.test', texto }] }, 'vão a frase, o contato que a pessoa viu e o texto dela, sem PIN');
    ok(!!tentativa, 'com a chave da tentativa');
    await mostra(g, ['Pedida em 12/01', 'Esperando a resposta', 'Pedir a licença de novo'], 'a gaveta conta que foi');
    await mostra(main, ['Pedida em 12/01'], 'e a lista também');
    await fim(t, 'pedir a licença');
  }
  {
    // outra hora: a proposta é da conta, a hora é da pessoa
    const S = oCadastro({ previa: F['previa · hora'], mandado: F['mandado · hora'] });
    const t = await abrir(W, { S, caminho: CADASTRO, espera: TITULO });
    const { page } = t;
    const g = await abrirFornecedor(page, HORTI.nome);
    await botao(g, 'Pedir outra hora').click();
    let d = painel(page, 'Pedir outra hora');
    ok((await campo(d, 'Que hora você quer').inputValue()) === HORTI.outraHora.proposta, 'a hora proposta já vem escrita');
    await campo(d, 'Que hora você quer').fill('08:00');
    S.recusas[RECADO] = [{ status: 400, code: 'HORA_IGUAL', message: 'Escolha uma hora diferente da combinada.' }];
    await botao(d, 'Ver a mensagem').click();
    await mostra(d, ['Escolha uma hora diferente da combinada.'], 'a mesma hora é recusada no diálogo');
    await campo(d, 'Que hora você quer').fill('07:30');
    await botao(d, 'Ver a mensagem').click();
    await noPasso(page, 'conferir');
    foi(envios(S, RECADO), [{ recado: 'hora', pede: '08:00' }, { recado: 'hora', pede: '07:30' }], 'vai a hora que a pessoa escolheu');
    d = oMandar(page);
    await fraseDe(d, 6).fill('enviar 6');
    await fraseDe(d, 6).press('Enter');
    ok(await avisou(page, 'Mandado: Marcos, por WhatsApp. Se ele aceitar, a hora do cadastro só muda com você.'), 'o aviso diz que a hora do cadastro não mudou');
    const [m] = S.previa.mensagens;
    const { tentativa: _, ...corpo } = envios(S, ENVIAR)[0];
    foi(corpo, { enviar: 'enviar 6', itens: [{ id: m.rascunhoId, versao: m.versao, canal: 'whatsapp', para: m.para, texto: m.texto }] }, 'e vai pelo WhatsApp que ele aceitou');
    await fim(t, 'pedir outra hora');
  }
  {
    // a licença: a foto que não sobe, a que alguém guardou no meio, a troca e a que se tira
    const guardada = f('litoral', ' · licença guardada');
    const S = oCadastro({ respostas: { [LICENCA]: guardada, [TIRAR_LICENCA]: LITORAL } });
    const t = await abrir(W, { S, caminho: CADASTRO, espera: TITULO });
    const { page } = t;
    const g = await abrirFornecedor(page, LITORAL.nome);
    await botao(g, 'Guardar a licença').click();
    let d = painel(page, 'Guardar a licença');
    S.perdidas[SUBIR_FOTO] = 1;
    await escolherAFoto(page, d, 'Pôr a foto da licença');
    await mostra(d, ['Sem conexão: a foto não foi enviada. Sem a foto, a licença não fica guardada.', 'Pôr a foto da licença'], 'a foto que não subiu é dita');
    await escolherAFoto(page, d, 'Pôr a foto da licença');
    await mostra(d, ['Trocar a foto da licença'], 'a que subiu aparece');
    await campo(d, 'Número, se tiver').fill('  3304557-901 ');
    await campo(d, 'Vale até').fill('2028-01-12');
    S.recusas[LICENCA] = [F['recusa · a licença mudou']];
    await botao(d, 'Guardar').click();
    ok(await sumiu(d), 'a licença que mudou no meio fecha o diálogo');
    await mostra(g, ['Outra pessoa guardou ou tirou uma licença dele enquanto você olhava. Confira a de agora.', '3304557-901', 'Trocar a licença'], 'e a gaveta traz a de agora, com o porquê');
    const daPrimeira = { licencaVista: null, numero: '3304557-901', validade: '2028-01-12', foto: NOVA_FOTO };
    foi(envios(S, LICENCA), [daPrimeira], 'vão a foto, o número, a validade e a licença que a pessoa via');
    await botao(g, 'Trocar a licença').click();
    d = painel(page, 'Trocar a licença');
    ok(!(await botao(d, 'Guardar').isEnabled()), 'sem mudar nada, não há o que guardar');
    ok((await campo(d, 'Número, se tiver').inputValue()) === '3304557-901' && (await campo(d, 'Vale até').inputValue()) === '2028-01-12', 'a guardada já vem escrita');
    await campo(d, 'Número, se tiver').fill('');
    await d.getByLabel('Ela não tem validade escrita').check();
    ok(await ate(async () => !(await campo(d, 'Vale até').count())), 'a que não tem prazo escrito dispensa o dia');
    await botao(d, 'Guardar').click();
    ok((await avisou(page, 'Licença guardada.')) && (await sumiu(d)), 'guardar avisa e fecha');
    const deAntes = guardada.licencaGuardada;
    foi(envios(S, LICENCA).at(-1), { licencaVista: deAntes.id, numero: null, validade: null, foto: deAntes.foto }, 'na troca vai qual licença a pessoa via, e o branco apaga');
    ok(await focoNaFaixa(page, 'Em dia'), 'o foco vai para a situação do fornecedor');
    await botao(g, 'Ver a foto da licença').click();
    ok(await painel(page, 'Foto da licença').isVisible(), 'a miniatura abre a foto inteira');
    await esc(page, painel(page, 'Foto da licença'), g, 'a foto inteira da licença');
    await semAvisos(page);
    await botao(g, 'Tirar esta licença').click();
    d = painel(page, 'Tirar esta licença?');
    await botao(d, 'Voltar').click();
    ok((await sumiu(d)) && !envios(S, TIRAR_LICENCA).length, 'voltar não tira nada');
    await botao(g, 'Tirar esta licença').click();
    await botao(d, 'Tirar').click();
    ok(await avisou(page, 'Licença tirada do cadastro.'), 'tirar avisa');
    foi(envios(S, TIRAR_LICENCA), [{ licencaId: deAntes.id }], 'vai qual licença sai');
    await mostra(g, ['Falta a licença sanitária', 'Guardar a licença'], 'e a gaveta volta a pedir');
    await fim(t, 'a licença sanitária');
  }
  {
    // a ficha: o critério por escrito, e a resposta que se perdeu
    const escrito = { ...f('irmaos', ' · não é alimento'), ficha: { versao: 1, criterio: 'Entrega no domingo.' } };
    const S = oCadastro({ respostas: { [FICHA]: ({ corpo }) => (corpo.criterio === '' ? { ...escrito, ficha: { versao: 2, criterio: null } } : escrito) } });
    const t = await abrir(W, { S, caminho: CADASTRO, espera: TITULO });
    const { page } = t;
    const g = await abrirFornecedor(page, IRMAOS.nome);
    await botao(g, 'Escrever o critério').click();
    let d = painel(page, 'Por que você compra dele');
    ok(!(await botao(d, 'Guardar').isEnabled()), 'sem escrever nada, não há o que guardar');
    await campo(d, 'O seu critério, por escrito').fill('  Entrega no domingo. ');
    S.perdidas[FICHA] = 1;
    await botao(d, 'Guardar').click();
    ok(await sumiu(d), 'a resposta que se perdeu fecha o diálogo');
    await mostra(g, ['A resposta não chegou.', 'Confira como ficou antes de tentar de novo.'], 'e a gaveta diz para conferir');
    ok(await ate(() => vezes(S, DO_FORNECEDOR) === 2), 'depois de ler como está agora');
    ok(envios(S, FICHA).length === 1, 'o pedido não sai de novo sozinho');
    await botao(g, 'Escrever o critério').click();
    await campo(d, 'O seu critério, por escrito').fill('Entrega no domingo.');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Critério guardado.'), 'guardar o critério avisa');
    foi(envios(S, FICHA), Array(2).fill({ versao: 0, criterio: 'Entrega no domingo.' }), 'vai o texto sem as sobras, com a versão da ficha');
    await semAvisos(page);
    await botao(g, 'Mudar o critério').click();
    d = painel(page, 'Por que você compra dele');
    await mostra(d, ['Em branco, apaga.'], 'mudar diz que o branco apaga');
    await campo(d, 'O seu critério, por escrito').fill('');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Critério apagado.'), 'em branco, apaga e avisa');
    foi(envios(S, FICHA).at(-1), { versao: 1, criterio: '' }, 'com a versão que a pessoa viu');
    await fim(t, 'a ficha do fornecedor');
  }
  {
    // o contato: com o PIN, com o aviso ao antigo, e o cadastro que mudou no meio
    const mudado = F['contato · mudado'];
    const S = oCadastro({ respostas: { [CONTATO]: ({ id }) => (id === MESA.id ? mudado : F['contato · sem aviso']) } });
    const t = await abrir(W, { S, caminho: CADASTRO, espera: TITULO });
    const { page } = t;
    let g = await abrirFornecedor(page, MESA.nome);
    await botao(g, 'Mudar o contato').click();
    let d = painel(page, `Mudar o contato: ${MESA.nome}`);
    await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
    await oPin(d).fill(PIN);
    ok(!(await botao(d, 'Mudar').isEnabled()), 'sem mudar nada, não há o que confirmar');
    await campo(d, 'Nome').fill('Sônia Prado');
    await campo(d, 'E-mail').fill('sonia.prado@exemplo.test');
    await campo(d, 'WhatsApp').fill('21988881234');
    ok((await campo(d, 'WhatsApp').inputValue()) === '(21) 98888-1234', 'o número ganha a máscara');
    // Outra pessoa trocou o e-mail com o diálogo aberto: a recusa traz o cadastro de agora.
    const recusa = F['recusa · o cadastro mudou'];
    const deAgora = { ...MESA.contato, versao: recusa.details.fornecedor.contato.versao, email: 'compras@exemplo.test' };
    S.recusas[CONTATO] = [{ ...recusa, details: { fornecedor: { ...recusa.details.fornecedor, contato: deAgora } } }];
    await botao(d, 'Mudar').click();
    ok(await sumiu(d), 'o cadastro que mudou no meio fecha o diálogo');
    await mostra(g, ['O cadastro deste fornecedor mudou enquanto você olhava. Confira como ele está agora e tente de novo.'], 'e a gaveta diz o porquê');
    ok(await ate(() => vezes(S, LER_CADASTRO) === 2), 'o cadastro relê');
    await botao(g, 'Mudar o contato').click();
    d = painel(page, `Mudar o contato: ${MESA.nome}`);
    await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
    ok((await oPin(d).inputValue()) === '', 'o PIN nunca volta escrito');
    ok((await campo(d, 'E-mail').inputValue()) === deAgora.email, 'o diálogo abre com o contato de agora');
    await campo(d, 'Nome').fill('Sônia Prado');
    await campo(d, 'E-mail').fill('sonia.prado@exemplo.test');
    await campo(d, 'WhatsApp').fill('21988881234');
    await oPin(d).fill(PIN);
    await oPin(d).press('Enter');
    ok((await avisou(page, mudado.aviso.texto)) && (await sumiu(d)), 'com o PIN, muda, e diz que o antigo foi avisado');
    const novo = { nome: 'Sônia Prado', telefone: '(21) 98888-1234', email: 'sonia.prado@exemplo.test', pin: PIN };
    foi(envios(S, CONTATO), [{ versao: MESA.contato.versao, ...novo }, { versao: deAgora.versao, ...novo }], 'vai o contato inteiro, com a versão que a pessoa viu');
    await mostra(g, ['Sônia Prado'], 'a gaveta mostra o novo');
    await semAvisos(page);
    await esc(page, g, null, 'a gaveta com o contato novo');

    // Só o nome: ninguém a avisar. E o aviso que não saiu fica dito.
    g = await abrirFornecedor(page, CLARO.nome);
    await botao(g, 'Mudar o contato').click();
    d = painel(page, `Mudar o contato: ${CLARO.nome}`);
    await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
    await campo(d, 'E-mail').fill('');
    await campo(d, 'WhatsApp').fill('');
    await mostra(d, ['Sem e-mail e sem WhatsApp, o pedido não sai pelo Regem para ele.'], 'sem nenhum contato, a tela diz o que acontece');
    await campo(d, 'E-mail').fill('jonas.novo@exemplo.test');
    await campo(d, 'WhatsApp').fill('21900000000');
    await oPin(d).fill(PIN);
    await botao(d, 'Mudar').click();
    ok(await avisou(page, F['contato · sem aviso'].aviso.texto), 'o aviso ao antigo que não saiu manda ligar');
    await fim(t, 'o contato do fornecedor');
  }
  {
    // o endereço de um aviso abre a gaveta, e sai da barra
    const t = await abrir(W, { S: oCadastro(), caminho: `${CADASTRO}&fornecedor=${MESA.id}`, espera: '[role="dialog"] [data-fornecedor]' });
    await mostra(painel(t.page, MESA.nome), ['A licença vence em 18/01'], 'o endereço abre o fornecedor certo');
    ok(await ate(() => t.page.url().endsWith(CADASTRO)), 'e recarregar não abre de novo');
    await fim(t, 'o endereço do fornecedor');

    const tn = await abrir(W, { S: oCadastro(), caminho: `${CADASTRO}&fornecedor=${MESA.id.replace(/.{4}$/, 'ffff')}`, espera: '[role="dialog"] [role="alert"]' });
    await mostra(painel(tn.page, 'Fornecedor'), ['Fornecedor não encontrado.'], 'o fornecedor que não existe mais é dito');
    ok(!(await botao(painel(tn.page, 'Fornecedor'), 'Tentar de novo').count()), 'e não há o que tentar de novo');
    await fim(tn, 'o fornecedor que não existe');
  }
  {
    // cadastrar, editar e excluir seguem como eram: a lista das compras acompanha
    const NOVO = { ...F.cadastro[0], id: '00000000-0000-4000-8000-0000000000f1', nome: 'Padaria Aurora', contato: null, telefone: null, email: null, obs: null };
    const [APAGA, MUDA] = ['DELETE /fornecedores/:id', 'PATCH /fornecedores/:id'];
    const S = oCadastro({
      respostas: {
        [FORNECEDOR]: ({ S: agora }) => {
          agora.cadastro = [...agora.cadastro, NOVO];
          return NOVO;
        },
        [APAGA]: ({ S: agora, id }) => {
          agora.cadastro = agora.cadastro.filter((x) => x.id !== id);
          return { ok: true };
        },
      },
    });
    const t = await abrir(W, { S, caminho: CADASTRO, espera: TITULO });
    const { page, main } = t;
    const soltar = segurar(S, FORNECEDORES);
    await campo(main, 'Nome').fill(NOVO.nome);
    await botao(main, 'Adicionar').click();
    ok(await avisou(page, 'Cadastro salvo.'), 'cadastrar avisa');
    await mostra(main, ['8 fornecedores', NOVO.nome, 'Ainda não li'], 'o novo aparece antes de a leitura das compras voltar');
    soltar();
    const [{ chave, ...corpo }] = envios(S, FORNECEDOR);
    foi(corpo, { nome: NOVO.nome }, 'vai só o que foi escrito');
    ok(!!chave, 'com a chave da intenção');
    await semAvisos(page);

    await botao(main, `Editar: ${MESA.nome}`).click();
    const g = painel(page, `Editar: ${MESA.nome}`);
    await campo(g, 'Observações').fill('Só até as 11:00.');
    await botao(g, 'Salvar alterações').click();
    ok((await avisou(page, 'Alterações salvas.')) && (await sumiu(g)), 'editar avisa e fecha');
    foi(envios(S, MUDA), [{ nome: MESA.nome, contato: MESA.contato.nome, obs: 'Só até as 11:00.' }], 'editar não leva o telefone nem o e-mail');
    await semAvisos(page);

    page.once('dialog', (c) => c.dismiss());
    await botao(main, `Excluir: ${NOVO.nome}`).click();
    ok(!vezes(S, APAGA) && (await botao(main, `Excluir: ${NOVO.nome}`).count()) === 1, 'dizer não à pergunta não exclui');
    let pergunta = '';
    page.once('dialog', (c) => {
      pergunta = c.message();
      return c.accept();
    });
    await botao(main, `Excluir: ${NOVO.nome}`).click();
    ok(await avisou(page, `"${NOVO.nome}" excluído.`), 'excluir avisa');
    ok(pergunta.includes(NOVO.nome), 'depois da pergunta, com o nome dele');
    await mostra(main, ['7 fornecedores'], 'e ele sai da lista');
    ok(vezes(S, APAGA) === 1, 'a exclusão sai uma vez só');
    await fim(t, 'cadastrar, editar e excluir');
  }
  {
    // "Como ele recebe", com a conferência das contas ligada: o contato muda pela porta das compras
    const recebe = {
      id: MESA.id, nome: MESA.nome, versao: '1', sobre: 'Bacon e queijo', contato: { quemAtende: 'Sônia', telefone: MESA.contato.telefone, email: MESA.contato.email },
      recebe: { cnpj: null, conta: null, contaDeAntes: null, pix: null, bancosDosBoletos: [], bancosVistos: [] }, mudouSemPin: [], oQueMudou: [], segurada: null,
      formulario: { cnpj: '', banco: '', agencia: '', conta: '', titular: '', pix: '' }, acoes: ['mudar', 'contato'],
    };
    const comAsContas = (mudou = {}) =>
      oCadastro({ ...mudou, respostas: { 'GET /fornecedores/recebe/pin': E.pin, 'GET /fornecedores/:id/recebe': recebe, [CONTATO]: F['contato · mudado'], ...mudou.respostas } });
    const S = comAsContas();
    const t = await abrir(W, { S, caminho: CADASTRO, espera: TITULO });
    const { page } = t;
    const g = await abrirFornecedor(page, MESA.nome);
    await mostra(g, ['CNPJ, conta e chave Pix mudam em "Como ele recebe", só pelo presidente. Mensagem nenhuma muda isso.'], 'com as contas ligadas, a gaveta diz onde a conta muda');
    await botao(g, 'Como ele recebe').click();
    const r = painel(page, `Como ele recebe: ${MESA.nome}`);
    await r.locator('[data-como-recebe]').waitFor({ state: 'visible', timeout: 8000 });
    await botao(r, 'Mudar o telefone ou o e-mail').click();
    const d = painel(page, `Mudar o contato: ${MESA.nome}`);
    await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
    await conferir(page, 'mudar o contato por "Como ele recebe"', d);
    await campo(d, 'E-mail').fill('sonia.prado@exemplo.test');
    await oPin(d).fill(PIN);
    // A resposta se perdeu: o diálogo lê como está agora e diz para conferir, sem mandar de novo.
    S.perdidas[CONTATO] = 1;
    await botao(d, 'Mudar').click();
    await mostra(d, ['A resposta não chegou. Confira se o contato já mudou antes de tentar de novo.'], 'a resposta que se perdeu é dita no diálogo');
    ok(envios(S, CONTATO).length === 1, 'e o pedido não sai de novo sozinho');
    await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
    await campo(d, 'E-mail').fill('sonia.prado@exemplo.test');
    await oPin(d).fill(PIN);
    await botao(d, 'Mudar').click();
    ok((await avisou(page, 'Contato mudado. O antigo foi avisado.')) && (await sumiu(d)), 'mudar por ali vale o mesmo');
    foi(envios(S, CONTATO).at(-1), { versao: MESA.contato.versao, nome: 'Sônia', telefone: MESA.contato.telefone, email: 'sonia.prado@exemplo.test', pin: PIN }, 'com a versão do cadastro que a pessoa viu');
    ok(!S.pedidos.some((x) => /^PUT .*\/contato$/.test(x)), 'a porta antiga do contato não é chamada');
    await fim(t, '"Como ele recebe" com as compras ligadas');

    const tg = await abrir(W, {
      S: comAsContas({ gavetas: gavetas(' · gerente'), respostas: { 'GET /fornecedores/:id/recebe': { ...recebe, acoes: ['contato'] } } }), token: daLoja('gerente'), caminho: CADASTRO, espera: TITULO,
    });
    const gg = await abrirFornecedor(tg.page, MESA.nome);
    await botao(gg, 'Como ele recebe').click();
    const rg = painel(tg.page, `Como ele recebe: ${MESA.nome}`);
    await rg.locator('[data-como-recebe]').waitFor({ state: 'visible', timeout: 8000 });
    ok(!(await botao(rg, 'Mudar o telefone ou o e-mail').count()), 'com as compras ligadas, o gerente não muda o contato por ali');
    await fim(tg, '"Como ele recebe" do gerente');
  }

  // ── a chave desligada ──
  for (const [rotulo, S] of [
    ['a chave desligada', oCadastro({ ligado: false })],
    ['a pergunta que falhou', oCadastro({ falhas: { [DISPONIVEL]: 9 } })],
  ]) {
    const t = await abrir(W, { S, caminho: CADASTRO, espera: A_DE_SEMPRE });
    ok(!(await t.main.getByRole('button', { name: /^Abrir:/ }).count()) && !(await t.main.getByRole('button', { name: /^Quando entrega/ }).count()), `${rotulo}: a lista é a de sempre`);
    await t.main.getByRole('button', { name: 'Editar', exact: true }).first().click();
    ok(await campo(t.main, 'E-mail').last().isVisible(), `${rotulo}: e o cadastro se edita na linha, com o e-mail`);
    ok(dasCompras(S).every((x) => x === DISPONIVEL), `${rotulo}: só a pergunta sai (${umaLinha([...new Set(dasCompras(S))].join(', '))})`);
    await fim(t, rotulo);
  }
}

const espacosDosBotoes = (textos) => textos.map((x) => x.trim()).filter(Boolean).join(' | ');
