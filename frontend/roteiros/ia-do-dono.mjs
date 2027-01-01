// Roteiro de tela — A LOJA NOS ASSISTENTES DE IA, E O REGEM NA IA DO DONO (AG13, fases VI1 e VI3, mig 655 — `mockups/regem-ia-do-dono.html`): o
// cartão "Assistentes de IA" em Delivery › Configurações › Integrações, "A sua IA" em Configurações › Aplicativos conectados e a página de autorizar.
// A porta da IA nasce fechada (`IA_DO_DONO=1`): sem a chave, a tela diz que esta parte ainda não abriu. O cartão não depende dela. Com a loja ligada
// ao Google (fase VI2, mig 669), o cartão mostra o que ele diz ao lado do cadastro, e o presidente corrige um item de cada vez, com o PIN.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: o servidor simulado é o de `ia-do-dono-simulada.mjs`, com `ia-do-dono-respostas.json` gravado e conferido pela
// `ia-do-dono-pg.spec.ts` (V47, ERR-1919). O que a tela mandar com outro corpo reprova no fim da parte, com o corpo dela.
//
//  • Em cada largura, com CADA peça ABERTA: as ligações e a gaveta de cada situação, cada diálogo, o endereço criado, "O que ela leu" com a gaveta de
//    cada situação, os ajustes, nenhuma ligação, sem o PIN, a porta fechada, o gerente, a página de autorizar com cada recado, o cartão dos
//    assistentes, e os nomes mais compridos com os números de uma empresa grande — sem barra para o lado, nada vazando nem esmagado, e o Esc fecha só
//    o de cima.
//  • Numa largura: ligar com o PIN errado, com a resposta que se perdeu e a mesma tentativa repetida (V149), e o endereço que aparece uma vez; mudar,
//    renovar, religar e desligar, cada um com o corpo inteiro; a tela velha, relida (V141); a consulta atrasada do filtro de antes (V64); a falha de
//    dentro sem o texto dela (V37); os ajustes, com o PIN só para a 99; o gerente, que só pede; a página de autorizar, que só segue para onde o servidor
//    manda; o cartão dos assistentes; a correção no Google com o PIN errado, o que mudou no meio e a resposta que se perdeu; a diferença de horário que o
//    presidente deixa assim, e volta a comparar; e quem chega ao cardápio por um deles, contado uma vez.
import { comALojaEscolhida, umaLinha } from './comum.mjs';
import { comOFoco, provas } from './cozinha.mjs';
import { ate, avisou, botao, conferencias, dormir, focoEm, igual, painel, PAINEIS, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';
import {
  AGORA_NAO, AJUSTAR, AUTORIZAR, CENTRO, CONSULTAS, CORRIGIR, CRIAR, DA_MARINA, daLigacao, DEIXAR, deQuais, DESLIGAR, envios, LEEM, LER, LER_CARTAO, LER_PEDIDO, ligarServidor, MUDAR, osMaiores, PEDIDO, PEDIR, PEDIR_ITEM, PESSOAS,
  PIN, PREVIA, Q, R, RELIGAR, RENOVAR, RESPONDER_ITEM, segurar, servidor, vezes, VILA,
} from './ia-do-dono-simulada.mjs';

const LARGURAS_DA_FOTO = [375, 1280];
const alturaDe = (w) => (w < 700 ? 820 : 900);
/** Só números, num lugar só: o PIN deste roteiro não abre nada. */
const PIN_ERRADO = '000000';
const DE_DENTRO = 'Ocorreu um erro interno.';
const LIGACOES = 'ia-do-dono-titulo';
const NAS_LIGACOES = { rota: '/integracoes?parte=ia', espera: `#${LIGACOES}` };
const NO_CARTAO = { rota: '/delivery/configuracoes?aba=integracoes&ver=assistentes', espera: 'button[aria-label="Abrir Assistentes de IA"]' };
const NAO_LIDO = '[aria-label="Assistentes de IA: não deu para ler a situação"]';
const DA_IA = `/autorizar-ia?${new URLSearchParams(PEDIDO)}`;

const data = (dia) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`;
const NOME = { claude: 'Claude', chatgpt: 'ChatGPT' };
const CHIP = { parada: 'parada', vencendo: 'vence logo', ligada: 'ligada', vencida: 'vencida', sem_acesso: 'sem acesso' };
const deQuem = (l) => (l.eu ? `Seu ${NOME[l.ia]}` : `${NOME[l.ia]} de ${l.dono.split(' ')[0]}`);
const daLinha = (l) => `Abrir: ${deQuem(l)}, ${CHIP[l.situacao]}, até ${data(l.ate)}`;
const PELO_LIMITE = daLigacao((l) => l.parou?.por === 'limite');
const PELO_CODIGO = daLigacao((l) => l.parou?.por === 'codigo');
const VENCENDO = daLigacao((l) => l.situacao === 'vencendo');
const VENCIDA = daLigacao((l) => l.situacao === 'vencida');
const SEM_ACESSO = daLigacao((l) => l.situacao === 'sem_acesso');
const DA_ANA = daLigacao((l) => l.situacao === 'ligada' && l.eu);
const EU = Q.pessoas.find((p) => p.eu);
const [PEDIDO_DO_CARLOS] = Q.pedidos;
const TODAS = R['consultas · todas'];
const DEPOIS = 'depois das decisões';
const ENDERECO = R['feito · ligou'].endereco;
/** O cartão com o Google ao lado: a linha de um item, e o que a prévia gravada diz dele. */
const COM_GOOGLE = R['cartão · Google, presidente'];
const noGoogle = (item, loja) => COM_GOOGLE.fatos.find((f) => f.item === item && f.loja === loja.nome);
const daLoja = (f) => `${f.nome}, ${f.loja}`;
/** O id da loja nas respostas do Google: elas foram gravadas noutra empresa, com as mesmas lojas. */
const idNoGoogle = (loja) => COM_GOOGLE.google.find((g) => g.loja === loja.nome).unidadeId;
const [TELEFONE, CERTO, HORARIO, FERIADO] = [noGoogle('telefone', VILA), noGoogle('telefone', CENTRO), noGoogle('horario', CENTRO), noGoogle('feriado', CENTRO)];
const DO_TELEFONE = R['google · prévia, o telefone'];
const DEIXADO = R['cartão · Google, deixado'].fatos.find((f) => f.deixado);
const DEIXE_ASSIM = ['No Google está o horário do balcão, e o do cardápio é o da entrega.', 'Não mostro mais esta diferença, até um dos dois mudar.'];
const TROCA_O_DA_PORTA = 'Isto troca o horário que o Google mostra para a loja inteira.';
const DO_PIN = ['A sua frase secreta', Q.pin.frase, 'Digite o seu PIN de aprovação'];

export default async function roteiroDaIaDoDono({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  const { mostra, semOTrecho, foi, mandou } = provas(ok);

  async function abrir(w, { S = servidor(), rota, espera, sem = false, onde = 'main', antes } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900, permissions: ['clipboard-read', 'clipboard-write'] });
    await comALojaEscolhida(ctx, S.quem === 'gerente' ? VILA.id : CENTRO.id);
    if (!sem) await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), PESSOAS[S.quem]);
    if (antes) await antes(ctx);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await ligarServidor(page, S);
    await page.goto(`${base}${rota}`);
    const main = page.locator(onde);
    if (espera) await page.locator(espera).first().waitFor({ state: 'visible', timeout: 20000 });
    return { ctx, page, erros, S, main };
  }
  /** O fim de cada parte: a tela não caiu, e nada foi pedido fora das rotas nem com outro corpo. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas nem com outro corpo${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 500)})` : ''}`);
    await page.close();
    await ctx.close();
  }
  const tirar = async (page, w, nome, altura) => {
    if (!LARGURAS_DA_FOTO.includes(w)) return;
    if (altura) await page.setViewportSize({ width: w, height: altura });
    await page.screenshot({ path: foto(`${nome}-${w}.png`) });
    if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
  };
  /** Abre um painel pelo botão e devolve o painel já na tela. */
  async function pelo(onde, nome, titulo) {
    const b = typeof nome === 'string' ? botao(onde, nome) : nome;
    await semAvisos(b.page());
    await b.click();
    const p = painel(b.page(), titulo);
    await p.waitFor({ state: 'visible', timeout: 8000 });
    return p;
  }
  /** A peça aberta, com o que diz e medida; e o Esc de volta ao que está embaixo. */
  async function medida(page, p, rotulo, { trechos, deBaixo = null, sair = true } = {}) {
    if (trechos) await mostra(p, trechos, `${rotulo}: o que diz`);
    await conferir(page, rotulo, p);
    if (sair) await esc(page, p, deBaixo, rotulo);
  }
  const aba = (main, nome) => main.locator('[aria-label="Partes dos aplicativos conectados"]').getByRole('button', { name: new RegExp(`^${nome}`) });
  const oPin = (d) => d.getByLabel('Digite o seu PIN de aprovação');
  const digitar = async (d, pin = PIN) => {
    await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
    await oPin(d).fill(pin);
  };
  const consulta = (nome) => R[`consultas · ${nome}`].itens[0];
  const abrirConsulta = (main, c) => main.getByRole('button', { name: `Ver: ${c.titulo}, ` }).first();

  // ── em cada largura, cada peça aberta ────────────────────────────────────────────────────────────────────────
  for (const w of larguras) {
    // 1. as ligações do presidente, com cada gaveta e cada diálogo
    {
      const t = await abrir(w, NAS_LIGACOES);
      const { page, main } = t;
      await mostra(
        main,
        ['Só para consultar.', 'O que pede você', '61 consultas em uma hora.', 'um código de entrada foi usado duas vezes.', 'Vence em 7 dias', PEDIDO_DO_CARLOS.nome, 'pediu para ligar o Claude', 'O que nunca sai do Regem',
          'A venda do iFood. O termo dele não deixa.', `${Q.ligacoes.length} ligações`, ...Q.ligacoes.flatMap((l) => [l.onde, data(l.ate)])],
        `${w}: as ligações, como o servidor as devolve`,
      );
      await conferir(page, `${w}: as ligações`, main, 'main');
      await tirar(page, w, 'ligacoes', w < 700 ? 3600 : 1500);

      const pelasGavetas = [
        [PELO_LIMITE, ['Parei esta ligação', 'O limite era 60.', 'O que pode ser', 'Uma tarefa agendada na sua IA.', 'Ela só leu. Nada mudou na loja.', 'Não fui eu', 'Fui eu, religar']],
        [PELO_CODIGO, ['Pode haver outra pessoa com ele.', 'Alguém copiou o código de entrada.', 'Fui eu, religar']],
        [VENCENDO, ['Vence em 7 dias', 'ela não lê mais nada.', 'Mudar o que ela vê', 'Renovar']],
        [VENCIDA, ['Vencida', `Valia até ${data(VENCIDA.ate)}.`, 'Ligar de novo']],
        [SEM_ACESSO, ['Sem acesso', 'não vê mais no Regem o que esta ligação lia.', 'Desligar']],
        [DA_ANA, ['Ligada', `Vale até ${data(DA_ANA.ate)}.`, 'Nos últimos 7 dias', 'Não respondidas', 'com o PIN', '60 consultas por hora']],
      ];
      for (const [l, trechos] of pelasGavetas) {
        const g = await pelo(main, daLinha(l), deQuem(l));
        if (l === PELO_LIMITE) await tirar(page, w, 'parada', w < 700 ? 1700 : 1200);
        await medida(page, g, `${w}: a gaveta (${CHIP[l.situacao]}, ${deQuem(l)})`, { trechos });
      }

      const limite = await pelo(main, `Ver: ${deQuem(PELO_LIMITE)}`, deQuem(PELO_LIMITE));
      await medida(page, await pelo(limite, 'Fui eu, religar', 'Religar'), `${w}: religar a que passou do limite`, { trechos: ['Por que foram tantas', 'Foi uma pergunta minha', 'Mude o horário ou o tamanho dela.', ...DO_PIN], deBaixo: limite });
      await medida(page, await pelo(limite, 'Não fui eu', 'Desligar'), `${w}: não fui eu`, { trechos: ['O endereço para de funcionar na hora.', 'Troque a senha da sua conta nessa IA.'], deBaixo: limite });
      await esc(page, limite, null, `${w}: a parada`);
      const codigo = await pelo(main, daLinha(PELO_CODIGO), deQuem(PELO_CODIGO));
      const religar = await pelo(codigo, 'Fui eu, religar', 'Religar');
      ok(!(await religar.getByRole('radio').count()), `${w}: a que parou pelo código não pergunta por que foram tantas`);
      await medida(page, religar, `${w}: religar a que parou pelo código`, { trechos: ['a sua IA pede para autorizar de novo', ...DO_PIN], deBaixo: codigo });
      await esc(page, codigo, null, `${w}: a que parou pelo código`);
      await medida(page, await pelo(main, `Renovar: ${deQuem(VENCENDO)}`, 'Renovar'), `${w}: renovar`, { trechos: ['Passa a valer até', VENCENDO.onde, ...DO_PIN] });
      const minha = await pelo(main, daLinha(DA_ANA), deQuem(DA_ANA));
      const mudar = await pelo(minha, 'Mudar o que ela vê', 'O que ela pode ver');
      ok(await botao(mudar, 'Salvar').isDisabled(), `${w}: sem mudar nada, "Salvar" não acende`);
      await medida(page, mudar, `${w}: mudar o que ela vê`, { trechos: ['Contas a pagar', 'Valor, vencimento e situação', ...DO_PIN], deBaixo: minha });
      await medida(page, await pelo(minha, 'Desligar', 'Desligar'), `${w}: desligar`, { trechos: ['O que ela já leu continua na sua IA.'], deBaixo: minha });
      await esc(page, minha, null, `${w}: a ligada`);

      const ligar = await pelo(main, 'Ligar outra IA', 'Ligar uma IA');
      await mostra(ligar, ['Qual', 'De quem', 'O que ela pode ver', 'o que ela ler fica com a empresa da IA, pelas regras dela', ...DO_PIN], `${w}: ligar: o que diz`);
      ok(!(await ligar.locator('#ia-ve-contas').isChecked()) && (await ligar.locator('#ia-ve-vendas').isChecked()), `${w}: contas a pagar nasce desmarcada`);
      await conferir(page, `${w}: ligar uma IA`, ligar);
      await tirar(page, w, 'ligar', w < 700 ? 1500 : 1200);
      await ligar.locator('#ia-entendi').check();
      await digitar(ligar);
      await botao(ligar, 'Criar o endereço').click();
      const criado = painel(page, 'Endereço criado');
      await criado.waitFor({ state: 'visible', timeout: 8000 });
      await mostra(criado, ['Ele aparece só agora.', 'Copiar o endereço', 'No ChatGPT, pelo computador, em Plugins.', 'Já colei'], `${w}: o endereço criado: o que diz`);
      ok((await criado.locator('#ia-endereco').inputValue()) === ENDERECO, `${w}: com o endereço inteiro no campo`);
      await conferir(page, `${w}: o endereço criado`, criado);
      await tirar(page, w, 'endereco');
      await botao(criado, 'Já colei').click();
      ok(await sumiu(criado), `${w}: "Já colei" fecha`);

      // 2. "O que ela leu", com a gaveta de cada situação
      await aba(main, 'O que ela leu').click();
      await mostra(main, ['Nos últimos 7 dias', '34 consultas, e uma ligação parada:', 'O que eu não vejo', 'As consultas', 'Página 1 de 2', TODAS.itens[0].titulo], `${w}: o que ela leu`);
      await conferir(page, `${w}: o que ela leu`, main, 'main');
      await tirar(page, w, 'lidas', w < 700 ? 2600 : 1500);
      const situacao = (nome) => main.locator('[role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome}`) });
      for (const [nome, chip, trechos] of [
        ['parte', 'Uma parte de fora', ['Uma parte ficou de fora', 'A venda do iFood e a venda da 99. A resposta avisou.', 'O que saiu', 'O total completo', 'Relatórios › Relatórios de vendas']],
        ['nao', 'Não respondi', ['Este assunto não está liberado para ela', 'Nada.', 'A pergunta']],
        ['parada', 'Paradas', ['Parei a ligação aqui', 'O limite era 60.']],
        ['falhou', 'Não terminaram', ['O Regem não conseguiu responder. Nada saiu.']],
        ['ok', 'Respondidas', ['Respondida', 'do Regem.']],
      ]) {
        await situacao(chip).click();
        await mostra(main, [`de ${TODAS.total} consultas`, consulta(nome).titulo], `${w}: ${chip}: a lista filtrada`);
        await medida(page, await pelo(main, abrirConsulta(main, consulta(nome)), consulta(nome).titulo), `${w}: a consulta (${chip})`, { trechos: [...trechos, 'Ver a ligação'] });
      }

      // 3. os ajustes
      await aba(main, 'Ajustes').click();
      await mostra(main, ['Ajustes da sua IA', 'Cada ligação vale por', 'Parar sozinha acima de', 'Incluir a venda da 99', 'O que não muda', 'Só o presidente, com o PIN', 'Delivery › Configurações › Integrações'], `${w}: os ajustes`);
      await main.locator('#ia-do-dono-ajustes-venda99').click();
      await mostra(main, ['Salvar alterações'], `${w}: a barra do que mudou`);
      await conferir(page, `${w}: os ajustes`, main, 'main');
      await tirar(page, w, 'ajustes', w < 700 ? 1700 : 1100);
      await medida(page, await pelo(main, 'Salvar alterações', 'Incluir a venda da 99'), `${w}: incluir a 99`, { trechos: ['A do iFood continua de fora.', 'Confira antes se o seu contrato com a 99 deixa.', ...DO_PIN] });
      await fim(t, `${w}: o presidente`);
    }

    // 4. como a tela pode estar
    for (const [rotulo, S, espera, trechos] of [
      ['nenhuma ligação', { quadro: 'nenhuma ainda', consultas: 'nenhuma' }, 'button:has-text("Ligar a primeira")', ['Como ligar', 'Escolha a IA e o que ela pode ver', 'Cole o endereço na sua IA', 'A sua IA nunca vê a senha.']],
      ['sem o PIN', { quadro: 'sem o PIN' }, 'button:has-text("Criar o PIN")', ['Falta o seu PIN de aprovação', 'Sem o PIN, nenhuma entra.']],
      ['a porta fechada', { fechada: true }, 'text=Esta parte ainda não abriu', ['Ela abre depois de um teste de segurança feito por gente de fora.']],
      ['depois das decisões', { quadro: DEPOIS }, `#${LIGACOES}`, [`${R[`quadro · ${DEPOIS}`].ligacoes.length} ligações`]],
    ]) {
      const t = await abrir(w, { S: servidor(S), rota: NAS_LIGACOES.rota, espera });
      await mostra(t.main, trechos, `${w}: ${rotulo}`);
      await conferir(t.page, `${w}: ${rotulo}`, t.main, 'main');
      if (rotulo !== 'depois das decisões') await tirar(t.page, w, rotulo.replace(/\W+/g, '-'), w < 700 ? 1500 : null);
      if (rotulo === 'nenhuma ligação') {
        await aba(t.main, 'O que ela leu').click();
        await mostra(t.main, ['Nenhuma consulta ainda', '"quanto vendi ontem?"'], `${w}: nenhuma consulta`);
        await conferir(t.page, `${w}: nenhuma consulta`, t.main, 'main');
      }
      await fim(t, `${w}: ${rotulo}`);
    }

    // 5. o gerente: o cartão e o pedido
    {
      const t = await abrir(w, { S: servidor({ quem: 'gerente' }), rota: '/integracoes', espera: '#pedir-ligacao-titulo' });
      await mostra(t.main, ['Só o presidente vê esta parte.', `Ela vai ver só a ${R['quadro · gerente, nada pedido'].loja}.`], `${w}: o gerente`);
      await conferir(t.page, `${w}: o gerente`, t.main, 'main');
      await medida(t.page, await pelo(t.main, 'Pedir', 'Pedir uma ligação'), `${w}: pedir uma ligação`, { trechos: ['Qual IA você usa', 'Quem liga é o presidente.'] });
      await fim(t, `${w}: o gerente`);
    }

    // 6. a página de autorizar, com cada recado
    {
      const t = await abrir(w, { rota: DA_IA, espera: '#autorizar-ia-titulo', onde: 'body' });
      await mostra(t.main, ['O Claude quer ler a sua loja no Regem', 'Ana Souza', 'Vendas, pedidos e estoque', R['autorizar · o pedido'].onde, 'claude.ai', 'Ela só consulta.', 'Só autorize se foi você que começou a ligação'], `${w}: autorizar: o que diz`);
      await conferir(t.page, `${w}: autorizar`, t.page.locator('#autorizar-ia-titulo'), 'body');
      await tirar(t.page, w, 'autorizar');
      await fim(t, `${w}: autorizar`);
      for (const [rotulo, S, titulo, trechos] of [
        ['o pedido que não vale', { recusas: { [LER_PEDIDO]: ['o pedido não vale'] } }, 'Este pedido não vale', ['Nada saiu daqui.', 'Ir para o Regem']],
        ['a ligação de outra pessoa', { recusas: { [LER_PEDIDO]: ['a ligação é de outra pessoa'] } }, 'Esta ligação é de outra pessoa', ['Entrar com outra conta']],
        ['a ligação parada', { recusas: { [LER_PEDIDO]: ['a ligação está parada'] } }, 'Esta ligação não lê agora', [R['recusa · a ligação está parada'].corpo.message]],
        ['a porta fechada', { fechada: true }, 'Esta parte ainda não abriu', ['O Regem ainda não aceita a ligação com uma IA.']],
        ['a falha', { falhas: { [LER_PEDIDO]: 1 } }, 'Não deu para abrir o pedido', ['Tentar de novo']],
      ]) {
        const r = await abrir(w, { S: servidor(S), rota: DA_IA, espera: `h1:has-text("${titulo}")`, onde: 'body' });
        await mostra(r.main, trechos, `${w}: autorizar, ${rotulo}`);
        await semOTrecho(r.main, DE_DENTRO, `${w}: autorizar, ${rotulo}: sem o texto de dentro`);
        await conferir(r.page, `${w}: autorizar, ${rotulo}`, r.page.locator('h1'), 'body');
        await fim(r, `${w}: autorizar, ${rotulo}`);
      }
    }

    // 7. o cartão "Assistentes de IA"
    for (const [cartao, quem, trechos] of [
      ['presidente', 'presidente', ['Os gerentes pediram', 'Marina Lopes, da Loja Vila Nova', 'O que eles encontram', 'O Google ainda não está ligado.', 'Quem chegou por um assistente', '7 visitas ao cardápio.', 'Tirar dos assistentes']],
      ['gerente', 'gerente', ['O que eles encontram', 'Quem muda é o presidente.']],
      ['uma loja fora', 'presidente', ['Os assistentes não leem o cardápio (Loja Centro)', 'Ligar de novo']],
      ['ninguém chegou', 'presidente', ['Ninguém nos últimos']],
    ]) {
      const t = await abrir(w, { S: servidor({ quem, cartao }), rota: NO_CARTAO.rota, espera: PAINEIS });
      const g = painel(t.page, 'Assistentes de IA');
      await mostra(g, [...trechos, ...R[`cartão · ${cartao}`].fatos.map((f) => f.nome)], `${w}: o cartão (${cartao})`);
      await conferir(t.page, `${w}: o cartão (${cartao})`, g);
      if (cartao === 'presidente') {
        await tirar(t.page, w, 'assistentes', w < 700 ? 3200 : 2000);
        await medida(t.page, await pelo(g, g.getByRole('button', { name: 'Tirar dos assistentes', exact: true }).first(), 'Tirar o cardápio dos assistentes?'), `${w}: tirar dos assistentes`, { trechos: ['Quem tem o link continua abrindo e pedindo.'], deBaixo: g });
      }
      await esc(t.page, g, null, `${w}: o cartão (${cartao})`);
      await conferir(t.page, `${w}: a grade com o cartão (${cartao})`, t.page.locator(NO_CARTAO.espera), 'main');
      await fim(t, `${w}: o cartão (${cartao})`);
    }

    // 7b. o Google ao lado: como está cada loja, um item de cada jeito e cada diálogo
    for (const [nome, trechos] of [
      ['nenhuma ligada', ['O Google ainda não está ligado.', 'A Loja Centro não está ligada ao Google.', 'Ligar o Google']],
      ['ainda sem leitura', ['A primeira leitura é ainda hoje.']],
      ['esperando', ['O Google ainda não liberou para o Regem', 'O que está no Regem continua valendo.', 'Sem comparação']],
      ['uma caiu', ['O Google não aceita mais o acesso da Loja Centro. Ligue de novo.', 'Ligar o Google']],
      ['depois de corrigir', ['Correção mandada, conferindo.']],
    ]) {
      const t = await abrir(w, { S: servidor({ cartao: `Google, ${nome}` }), rota: NO_CARTAO.rota, espera: PAINEIS });
      const g = painel(t.page, 'Assistentes de IA');
      await mostra(g, trechos, `${w}: o Google, ${nome}`);
      await conferir(t.page, `${w}: o Google, ${nome}`, g);
      await fim(t, `${w}: o Google, ${nome}`);
    }
    {
      const t = await abrir(w, { S: servidor({ cartao: 'Google, presidente' }), rota: NO_CARTAO.rota, espera: PAINEIS });
      const { page } = t;
      const g = painel(page, 'Assistentes de IA');
      await mostra(g, ['Uma vez por mês, e na semana de cada feriado', TELEFONE.google, HORARIO.google, 'Em branco', 'Não se compara', 'As ligações do Google'], `${w}: o Google ao lado`);
      await conferir(page, `${w}: o Google ao lado`, g);
      await tirar(page, w, 'assistentes-google', w < 700 ? 4200 : 2200);
      for (const [f, trechos] of [
        [TELEFONE, ['Este número não é do seu cadastro', 'Eu não liguei.', TELEFONE.noRegem, TELEFONE.google, TELEFONE.nota, 'Vale o do Regem.', 'Conferido em']],
        [CERTO, ['O Google mostra o mesmo que o seu cadastro.', 'Configurações › Loja']],
        [HORARIO, ['O assistente pode dizer o que está no Google.', HORARIO.google, 'O horário comparado é o da entrega.']],
        [FERIADO, ['Em branco no Google', 'O assistente pode mandar cliente com a loja fechada.']],
      ]) {
        const doItem = await pelo(g, `Ver: ${daLoja(f)}`, daLoja(f));
        await medida(page, doItem, `${w}: ${daLoja(f)}`, { trechos, sair: false });
        if (f === TELEFONE) {
          await tirar(page, w, 'google-telefone', w < 700 ? 1400 : 1000);
          const corrigir = await pelo(doItem, 'Corrigir no Google', 'Corrigir no Google');
          await mostra(corrigir, ['Como está', DO_TELEFONE.de, 'Como fica', DO_TELEFONE.para, 'Sai do seu cadastro.', DO_TELEFONE.pin.frase], `${w}: corrigir no Google: o antes e o depois`);
          await tirar(page, w, 'google-corrigir');
          await medida(page, corrigir, `${w}: corrigir no Google`, { deBaixo: doItem });
          await medida(page, await pelo(doItem, 'O Google está certo', 'O Google está certo?'), `${w}: o Google está certo`, { trechos: ['Eu não troco o telefone do cadastro pelo que li numa página.'], deBaixo: doItem });
        }
        if (f === HORARIO) {
          const certo = await pelo(doItem, 'O Google está certo', 'O Google está certo?');
          await mostra(certo, DEIXE_ASSIM, `${w}: deixar assim: o que acontece`);
          await tirar(page, w, 'google-deixar-assim');
          await medida(page, certo, `${w}: deixar assim`, { deBaixo: doItem });
          const corrigir = await pelo(doItem, 'Corrigir no Google', 'Corrigir no Google');
          await mostra(corrigir, [TROCA_O_DA_PORTA, 'Se o balcão fecha em outra hora, deixe como está.'], `${w}: corrigir o horário avisa que é o da loja inteira`);
          await medida(page, corrigir, `${w}: corrigir o horário`, { deBaixo: doItem });
        }
        await esc(page, doItem, g, `${w}: ${daLoja(f)}`);
      }
      await medida(page, await pelo(g, 'Como desligar', 'As ligações do Google'), `${w}: as ligações do Google`, { trechos: ['Desligue "Publicar no perfil em seu nome".'], deBaixo: g });
      await fim(t, `${w}: o Google ao lado`);

      const d = await abrir(w, { S: servidor({ cartao: 'Google, deixado' }), rota: NO_CARTAO.rota, espera: PAINEIS });
      const comDeixado = painel(d.page, 'Assistentes de IA');
      await conferir(d.page, `${w}: o horário deixado assim, na lista`, comDeixado);
      const oDeixado = await pelo(comDeixado, `Ver: ${daLoja(DEIXADO)}`, daLoja(DEIXADO));
      await mostra(oDeixado, ['Deixado assim', DEIXADO.nota, DEIXADO.google, DEIXADO.noRegem], `${w}: o horário deixado assim`);
      await tirar(d.page, w, 'google-deixado');
      await medida(d.page, oDeixado, `${w}: o horário deixado assim`, { deBaixo: comDeixado });
      await fim(d, `${w}: o horário deixado assim`);

      const m = await abrir(w, { S: servidor({ quem: 'gerente', cartao: 'Google, gerente' }), rota: NO_CARTAO.rota, espera: PAINEIS });
      const dele = painel(m.page, 'Assistentes de IA');
      await conferir(m.page, `${w}: o Google, do gerente`, dele);
      await medida(m.page, await pelo(dele, `Ver: ${TELEFONE.nome}`, TELEFONE.nome), `${w}: o telefone, do gerente`, { trechos: ['Pedir ao presidente'], deBaixo: dele });
      await fim(m, `${w}: o Google, do gerente`);

      const grande = await abrir(w, { S: servidor({ cartao: 'Google, não mudou', aoLer: osMaiores }), rota: NO_CARTAO.rota, espera: PAINEIS });
      const comprido = painel(grande.page, 'Assistentes de IA');
      await conferir(grande.page, `${w}: o Google com os nomes compridos`, comprido);
      const f = osMaiores(TELEFONE);
      // Com todas as lojas do mesmo nome, a tela não o repete em cada linha. O telefone com a correção que não pegou é o primeiro: o que pede mais atenção.
      await medida(grande.page, await pelo(comprido, comprido.getByRole('button', { name: `Ver: ${f.nome}`, exact: true }).first(), f.nome), `${w}: o item com os nomes compridos`, { trechos: ['continua mostrando o de antes.'] });
      await fim(grande, `${w}: o Google com os nomes compridos`);
    }

    // 8. os nomes mais compridos, e os números de uma empresa grande
    {
      const t = await abrir(w, { S: servidor({ aoLer: osMaiores }), ...NAS_LIGACOES });
      const { page, main } = t;
      const [marina, minha] = [osMaiores(DA_MARINA), osMaiores(DA_ANA)];
      await mostra(main, ['Maria Fernanda Albuquerque de Vasconcelos', 'Restaurante e Lanchonete Demonstração'], `${w}: os nomes compridos`);
      await conferir(page, `${w}: as ligações com os nomes compridos`, main, 'main');
      await medida(page, await pelo(main, daLinha(marina), deQuem(marina)), `${w}: a gaveta com os nomes compridos`, { trechos: [marina.onde] });
      await medida(page, await pelo(main, daLinha(minha), deQuem(minha)), `${w}: a gaveta com os números grandes`, { trechos: ['123.456 consultas'] });
      await medida(page, await pelo(main, 'Ligar outra IA', 'Ligar uma IA'), `${w}: ligar, com os nomes compridos`);
      await aba(main, 'O que ela leu').click();
      await mostra(main, ['123.456 consultas'], `${w}: os números grandes`);
      await conferir(page, `${w}: o que ela leu, com os números grandes`, main, 'main');
      const parte = osMaiores(consulta('parte'));
      await main.locator('[role="group"][aria-label="Situação"]').getByRole('button', { name: /^Uma parte de fora/ }).click();
      await medida(page, await pelo(main, abrirConsulta(main, parte), parte.titulo), `${w}: a consulta com os números grandes`, { trechos: ['R$ 11.234.567,89'], sair: false });
      let partidos = [];
      await ate(async () => !(partidos = await valoresPartidos(page, `main, ${PAINEIS}`)).length, 3000);
      ok(!partidos.length, `${w}: nenhum valor partido${partidos.length ? ` (${umaLinha(partidos.join('; '), 300)})` : ''}`);
      await fim(t, `${w}: os nomes compridos`);
      const c = await abrir(w, { S: servidor({ aoLer: osMaiores }), rota: NO_CARTAO.rota, espera: PAINEIS });
      await conferir(c.page, `${w}: o cartão com os nomes compridos`, painel(c.page, 'Assistentes de IA'));
      await fim(c, `${w}: o cartão com os nomes compridos`);
    }
  }

  // ── numa largura, o que cada toque faz ───────────────────────────────────────────────────────────────────────
  const W = 1280;

  // 9. ligar: o PIN errado, a resposta que se perdeu, e o endereço que aparece uma vez
  {
    const t = await abrir(W, NAS_LIGACOES);
    const { page, main, S } = t;
    const d = await pelo(main, 'Ligar outra IA', 'Ligar uma IA');
    ok(await comOFoco(d.locator('#ia-qual')), 'ligar: o cursor começa em qual IA');
    await digitar(d, PIN_ERRADO);
    ok(await botao(d, 'Criar o endereço').isDisabled(), 'sem marcar "Entendi", não cria');
    await d.locator('#ia-entendi').check();
    await botao(d, 'Criar o endereço').click();
    await mostra(d, [R['recusa · PIN errado'].corpo.message], 'o PIN errado, com quantas tentativas restam');
    ok(await ate(async () => (await oPin(d).inputValue()) === ''), 'e ele se apaga do campo');
    const corpo = { ia: 'claude', pessoaId: EU.id, assuntos: ['vendas', 'pedidos', 'estoque'], entendi: true };
    const id = await mandou(() => envios(S, CRIAR), { ...corpo, pin: PIN_ERRADO }, 'o corpo inteiro: a IA, a pessoa, os assuntos, o "Entendi", o PIN e a chave');
    // A resposta se perde depois de gravada: repetir é a mesma tentativa, e a ligação é uma só.
    S.perdidas[CRIAR] = 1;
    await digitar(d);
    await botao(d, 'Criar o endereço').click();
    await mostra(d, ['Sem conexão com o servidor.', 'se já valeu, não vale duas vezes'], 'a resposta que se perdeu');
    await semOTrecho(d, 'Failed to fetch', 'sem o texto do navegador');
    await digitar(d);
    await botao(d, 'Criar o endereço').click();
    const ja = painel(page, 'A ligação já estava criada');
    await ja.waitFor({ state: 'visible', timeout: 8000 });
    await mostra(ja, ['O endereço já apareceu uma vez', 'desligue esta ligação e ligue outra'], 'a repetida diz que o endereço não volta');
    ok(!(await ja.locator('#ia-endereco').count()), 'e não mostra endereço nenhum');
    ok(new Set(envios(S, CRIAR).map((c) => c.id)).size === 1 && envios(S, CRIAR)[0].id === id && S.criadas.size === 1, `a mesma tentativa, uma ligação (${envios(S, CRIAR).length} envios, ${S.criadas.size} criada)`);
    await botao(ja, 'Fechar').last().click();
    ok(await comOFoco(botao(main, 'Ligar outra IA')), 'fecha com o foco de volta em quem abriu');

    // Do pedido do gerente: a pessoa e a IA já escolhidas, e só o que ela vê no Regem.
    const doPedido = await pelo(main, `Ligar: ${PEDIDO_DO_CARLOS.nome}, ${NOME[PEDIDO_DO_CARLOS.ia]}`, 'Ligar uma IA');
    ok((await doPedido.locator('#ia-de-quem').inputValue()) === PEDIDO_DO_CARLOS.pessoaId, 'do pedido: a pessoa já vem escolhida');
    const dele = Q.pessoas.find((p) => p.id === PEDIDO_DO_CARLOS.pessoaId);
    ok((await doPedido.locator('[id^="ia-ve-"]').count()) === dele.assuntos.length, `e só o que ela vê no Regem (${dele.assuntos.join(', ')})`);
    await doPedido.locator('#ia-qual').selectOption({ label: 'ChatGPT' });
    await doPedido.locator('#ia-entendi').check();
    await digitar(doPedido);
    await oPin(doPedido).press('Enter');
    const criado = painel(page, 'Endereço criado');
    await criado.waitFor({ state: 'visible', timeout: 8000 });
    await mostra(criado, [`Mande para ${PEDIDO_DO_CARLOS.nome} colar na IA dessa pessoa.`, 'Só a conta dela no Regem autoriza.'], 'criou, com o Enter no PIN');
    await botao(criado, 'Copiar o endereço').click();
    ok(await avisou(page, 'Endereço copiado.'), 'copiou');
    ok((await page.evaluate(() => navigator.clipboard.readText())) === ENDERECO, 'o endereço inteiro');
    const outro = envios(S, CRIAR).at(-1);
    ok(outro.id !== id && outro.ia === 'chatgpt' && outro.pessoaId === dele.id && igual(outro.assuntos, ['vendas', 'pedidos', 'estoque'].filter((a) => dele.assuntos.includes(a))), `outra tentativa, para quem pediu (${umaLinha(JSON.stringify(outro), 260)})`);
    await botao(criado, 'Já colei').click();
    ok(await avisou(page, 'ChatGPT: ligação criada.'), 'e a tela diz até quando vale');
    ok(!(await page.content()).includes(ENDERECO), 'depois de fechar, o endereço não está mais na página');
    await fim(t, 'ligar');
  }

  // 10. mudar, renovar, religar, desligar e "Agora não"
  {
    const t = await abrir(W, NAS_LIGACOES);
    const { page, main, S } = t;
    const g = await pelo(main, daLinha(DA_ANA), deQuem(DA_ANA));
    // Já é outra: fecha a decisão, avisa e lê tudo de novo.
    S.recusas[MUDAR] = ['a tela está velha'];
    const lidas = vezes(S, LER);
    const velha = await pelo(g, 'Mudar o que ela vê', 'O que ela pode ver');
    await velha.locator('#ia-ve-contas').check();
    await digitar(velha);
    await botao(velha, 'Salvar').click();
    ok(await avisou(page, R['recusa · a tela está velha'].corpo.message), 'a que mudou no meio avisa');
    ok((await sumiu(velha)) && (await ate(() => vezes(S, LER) > lidas + 1)), 'fecha a decisão e lê de novo');
    const mudar = await pelo(g, 'Mudar o que ela vê', 'O que ela pode ver');
    await mudar.locator('#ia-ve-vendas').uncheck();
    await digitar(mudar);
    await botao(mudar, 'Salvar').click();
    ok(await avisou(page, 'Vale a partir de agora.'), 'mudou o que ela vê');
    await foi(() => envios(S, MUDAR).at(-1), { assuntos: ['pedidos', 'estoque'], versao: DA_ANA.versao, pin: PIN }, 'mudar: os assuntos que ficam e a versão vista');
    await esc(page, g, null, 'a gaveta');

    const renovar = await pelo(main, `Renovar: ${deQuem(VENCENDO)}`, 'Renovar');
    await digitar(renovar);
    await botao(renovar, 'Renovar').click();
    ok(await avisou(page, `Renovada. Vale até ${data(R['feito · renovou'].ate)}.`), 'renovou, com até quando vale');
    await foi(() => [envios(S, RENOVAR), deQuais(S, RENOVAR)], [[{ versao: VENCENDO.versao, pin: PIN }], [VENCENDO.id]], 'renovar: a ligação e a versão vista');

    const parada = await pelo(main, `Ver: ${deQuem(PELO_LIMITE)}`, deQuem(PELO_LIMITE));
    const religar = await pelo(parada, 'Fui eu, religar', 'Religar');
    await digitar(religar);
    ok(await botao(religar, 'Religar').isDisabled(), 'religar: sem dizer por que foram tantas, não religa');
    await religar.getByLabel('Foi uma tarefa agendada na minha IA').check();
    await botao(religar, 'Religar').click();
    ok(await avisou(page, 'Religada.'), 'religou');
    await foi(() => envios(S, RELIGAR), [{ porque: 'tarefa', versao: PELO_LIMITE.versao, pin: PIN }], 'religar: o motivo, a versão e o PIN');
    await esc(page, parada, null, 'a parada');
    const codigo = await pelo(main, daLinha(PELO_CODIGO), deQuem(PELO_CODIGO));
    const deNovo = await pelo(codigo, 'Fui eu, religar', 'Religar');
    await digitar(deNovo);
    await botao(deNovo, 'Religar').click();
    ok(await avisou(page, 'Agora autorize de novo na sua IA, com o mesmo endereço.'), 'a que parou pelo código diz o próximo passo');
    await foi(() => envios(S, RELIGAR).at(-1), { versao: PELO_CODIGO.versao, pin: PIN }, 'e vai sem motivo');

    // A falha de dentro numa decisão: o que não deu, sem o texto dela, e o diálogo continua.
    S.falhas[DESLIGAR] = 1;
    S.depois[DESLIGAR] = [{ quadro: DEPOIS }];
    const desligar = await pelo(codigo, 'Não fui eu', 'Desligar');
    await botao(desligar, 'Desligar').click();
    await mostra(desligar, ['Não consegui desligar agora.', 'Pode tentar de novo'], 'a decisão que não foi');
    await semOTrecho(desligar, DE_DENTRO, 'sem o texto de dentro');
    await botao(desligar, 'Desligar').click();
    ok(await avisou(page, 'Desligada.'), 'desligou, sem o PIN');
    ok((await sumiu(desligar)) && (await sumiu(codigo)), 'e a gaveta dela fecha junto');
    ok(await focoEm(page, LIGACOES), 'com o foco no título da lista');
    await foi(() => envios(S, DESLIGAR), [{}, {}], 'desligar: nada além de qual');
    await mostra(main, [`${R[`quadro · ${DEPOIS}`].ligacoes.length} ligações`], 'a lista é a de agora');
    await fim(t, 'as decisões');

    const outro = await abrir(W, { S: servidor({ depois: { [AGORA_NAO]: [{ quadro: DEPOIS }] } }), ...NAS_LIGACOES });
    await botao(outro.main, `Agora não: ${PEDIDO_DO_CARLOS.nome}, ${NOME[PEDIDO_DO_CARLOS.ia]}`).click();
    ok(await avisou(outro.page, 'Pedido fechado por agora.'), 'agora não, ao gerente');
    await foi(() => [envios(outro.S, AGORA_NAO), deQuais(outro.S, AGORA_NAO)], [[{}], [PEDIDO_DO_CARLOS.id]], 'com o pedido que estava na tela');
    ok(await sumiu(outro.main.getByRole('button', { name: /^Agora não: / })), 'e o pedido sai');
    await fim(outro, 'agora não');
  }

  // 11. as leituras: a que falhou, a atrasada do filtro de antes, a página e a ligação de uma consulta
  {
    const t = await abrir(W, { S: servidor({ falhas: { [LER]: 1, [CONSULTAS]: 1 } }), rota: NAS_LIGACOES.rota, espera: 'button:has-text("Tentar de novo")' });
    const { page, main, S } = t;
    await mostra(main, ['Não consegui ler as ligações agora. Na dúvida, nenhuma IA recebe resposta.'], 'a leitura que falhou diz o que acontece');
    await semOTrecho(main, DE_DENTRO, 'sem o texto de dentro');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, [`${Q.ligacoes.length} ligações`], 'e tenta de novo');
    const linhas = () => main.getByRole('button', { name: /^(Abrir|Ver): .*, / }).count();
    await page.locator('#ia-do-dono-busca').fill('marina');
    await mostra(main, [`1 de ${Q.ligacoes.length} ligações`], 'a busca acha pela pessoa');
    await page.locator('#ia-do-dono-busca').fill('nada disto');
    await main.getByRole('button', { name: /[Ll]impar/ }).first().click();
    await mostra(main, [`${Q.ligacoes.length} ligações`], 'e limpar mostra todas');

    await aba(main, 'O que ela leu').click();
    await mostra(main, ['Não consegui ler as consultas agora. Elas continuam anotadas.'], 'as consultas que não vieram');
    await semOTrecho(main, DE_DENTRO, 'sem o texto de dentro');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, [TODAS.itens[0].titulo], 'e tenta de novo');
    // A resposta do filtro de antes chega atrasada: ela nunca toma o lugar da de agora.
    const situacao = (nome) => main.locator('[role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome}`) });
    const contadas = (n) => ate(async () => (await page.locator('#consultas-titulo + p').innerText()).trim() === `${n} ${n === 1 ? 'consulta' : 'consultas'}`);
    const soltar = segurar(S, CONSULTAS);
    await situacao('Não respondi').click();
    ok(await ate(() => S.buscas.at(-1)?.busca === '?situacao=nao'), 'a situação vai ao servidor, que conta e filtra tudo');
    await situacao('Paradas').click();
    await mostra(main, [`${R['consultas · parada'].total} de ${TODAS.total} consultas`], 'a situação nova na tela');
    soltar();
    await dormir(400);
    await mostra(main, [`${R['consultas · parada'].total} de ${TODAS.total} consultas`], 'e a resposta atrasada da de antes não a troca');
    // A falha com outro filtro não mostra a lista de antes como se fosse a dele.
    S.falhas[CONSULTAS] = 1;
    await situacao('Respondidas').click();
    await mostra(main, ['Não consegui ler as consultas agora.'], 'a situação que não veio diz');
    ok((await linhas()) === 0, 'sem a lista da situação de antes');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, [`de ${TODAS.total} consultas`], 'e tenta de novo');
    await situacao('Todas').click();
    await mostra(main, ['Página 1 de 2'], 'todas');
    await botao(main, 'Próxima').click();
    await mostra(main, ['Página 2 de 2', R['consultas · a segunda página'].itens[0].titulo], 'a segunda página');
    ok(await botao(main, 'Próxima').isDisabled(), 'e não há terceira');
    await page.locator('#consultas-busca').fill('mais saiu');
    ok(await contadas(R['consultas · busca pelo que mais saiu'].total), 'a busca, contada pelo que achou');
    await mostra(main, [R['consultas · busca pelo que mais saiu'].itens[0].titulo], 'a busca');
    await foi(() => S.buscas.at(-1).busca, '?busca=mais+saiu', 'a busca volta à primeira página, com uma leitura só');
    await page.locator('#consultas-busca').fill('queijo que não existe');
    ok(await ate(async () => (await main.getByRole('button', { name: /[Ll]impar/ }).count()) > 0), 'a busca que não achou oferece limpar');
    await main.getByRole('button', { name: /[Ll]impar/ }).first().click();
    await page.locator('#consultas-ia').selectOption(DA_MARINA.id);
    ok(await contadas(R['consultas · só as da Marina'].total), 'só as de uma IA');
    // De uma consulta à ligação dela, e de volta às consultas dela.
    const c = R['consultas · só as da Marina'].itens[0];
    const g = await pelo(main, abrirConsulta(main, c), c.titulo);
    await botao(g, 'Ver a ligação').click();
    const l = painel(page, deQuem(DA_MARINA));
    await l.waitFor({ state: 'visible', timeout: 8000 });
    await botao(l, 'Ver o que ela leu').click();
    ok(await ate(() => S.buscas.at(-1)?.busca === `?ligacao=${DA_MARINA.id}`), '"Ver o que ela leu" abre só as dela');
    ok(await ate(async () => (await page.locator('#consultas-ia').inputValue()) === DA_MARINA.id), 'e o filtro diz de qual');
    await fim(t, 'as leituras');
  }

  // 12. os ajustes: o PIN só para a 99, a versão que mudou, e a parte que não se troca com alteração por salvar
  {
    const t = await abrir(W, { S: servidor({ falhas: { [AJUSTAR]: 1 } }), ...NAS_LIGACOES });
    const { page, main, S } = t;
    await aba(main, 'Ajustes').click();
    const bloco = main.locator('[aria-labelledby="ia-do-dono-ajustes-titulo"]');
    await page.locator('#ia-do-dono-ajustes-limiteHora').selectOption({ label: '30 consultas por hora' });
    await aba(main, 'A sua IA').click();
    ok(await avisou(page, 'Salve ou descarte as alterações antes de trocar de parte.'), 'com alteração por salvar, a parte não troca');
    await botao(bloco, 'Salvar alterações').click();
    await mostra(bloco, ['Não consegui salvar agora.'], 'o ajuste que não salvou diz');
    await semOTrecho(bloco, DE_DENTRO, 'sem o texto de dentro');
    ok((await page.locator('#ia-do-dono-ajustes-limiteHora').inputValue()) === '30', 'e a escolha continua na tela');
    await botao(bloco, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'salvou, sem o PIN');
    await foi(() => envios(S, AJUSTAR).at(-1), { valeDias: 90, limiteHora: 30, venda99: false, versao: 0 }, 'os três valores, com o número como número e a versão lida');
    ok(await ate(async () => !(await botao(bloco, 'Salvar alterações').count())), 'a barra sai');
    await page.locator('#ia-do-dono-ajustes-venda99').click();
    const da99 = await pelo(bloco, 'Salvar alterações', 'Incluir a venda da 99');
    await digitar(da99);
    await botao(da99, 'Salvar').click();
    ok(await sumiu(da99), 'incluiu a 99, com o PIN');
    await foi(() => envios(S, AJUSTAR).at(-1), { valeDias: 90, limiteHora: 30, venda99: true, versao: 1, pin: PIN }, 'com a versão que a gravação de antes devolveu');
    ok(await ate(async () => !(await botao(bloco, 'Salvar alterações').count())), 'e a barra sai');
    // Tirar não pede o PIN; e o que mudou em outra tela é relido, com a escolha da pessoa guardada.
    S.recusas[AJUSTAR] = ['os ajustes mudaram'];
    await page.locator('#ia-do-dono-ajustes-venda99').click();
    await botao(bloco, 'Salvar alterações').click();
    await mostra(bloco, ['Os ajustes mudaram em outra tela. Confira e salve de novo.'], 'os ajustes que mudaram em outra tela');
    await botao(bloco, 'Salvar alterações').click();
    await foi(() => envios(S, AJUSTAR).at(-1), { valeDias: 90, limiteHora: 30, venda99: false, versao: 2 }, 'tirar a 99 não pede o PIN');
    await fim(t, 'os ajustes');
  }

  // 13. a porta fechada, e o gerente
  {
    const t = await abrir(W, { S: servidor({ fechada: true }), rota: '/integracoes', espera: '[aria-label="Partes dos aplicativos conectados"]' });
    ok(await ate(() => vezes(t.S, LER) === 1), 'a tela pergunta uma vez se a porta abriu');
    const partes = await t.main.locator('[aria-label="Partes dos aplicativos conectados"]').getByRole('button').allInnerTexts();
    ok(igual(partes.map((p) => p.trim()), ['Aplicativos', 'A sua IA']), `a porta fechada: só o que já havia, e a que explica (${partes.join(', ')})`);
    ok(!vezes(t.S, CONSULTAS), 'e as consultas nem são pedidas');
    await fim(t, 'a porta fechada');

    const fechada = await abrir(W, { S: servidor({ quem: 'gerente', fechada: true }), rota: '/integracoes', espera: 'main' });
    ok(await ate(() => vezes(fechada.S, LER) > 0), 'o gerente, com a porta fechada');
    await dormir(400);
    ok(!(await fechada.page.locator('#pedir-ligacao-titulo').count()), 'não vê nada desta parte');
    ok(!(await fechada.page.getByRole('link', { name: 'Aplicativos conectados', exact: true }).count()), 'nem o item do menu');
    await fim(fechada, 'o gerente com a porta fechada');

    const g = await abrir(W, { S: servidor({ quem: 'gerente', depois: { [PEDIR]: [{ quadro: 'gerente, já pediu' }] } }), rota: '/integracoes', espera: '#pedir-ligacao-titulo' });
    ok(await ate(async () => (await g.page.locator('a[href="/integracoes"]').count()) > 0), 'com a porta aberta, o menu do gerente tem o item');
    const pedir = await pelo(g.main, 'Pedir', 'Pedir uma ligação');
    await botao(pedir, 'Pedir').click();
    ok(await avisou(g.page, 'Pedido feito.'), 'o gerente pediu');
    await foi(() => envios(g.S, PEDIR), [{ ia: 'claude' }], 'o pedido: só qual IA');
    await mostra(g.main, ['Você já pediu para ligar o Claude.'], 'e a tela diz que já pediu');
    ok(!vezes(g.S, CONSULTAS), 'nada do que é só do presidente foi pedido');
    await fim(g, 'o gerente');
  }

  // 14. a página de autorizar
  {
    const t = await abrir(W, { S: servidor({ perdidas: { [AUTORIZAR]: 1 } }), rota: DA_IA, espera: '#autorizar-ia-titulo', onde: 'body' });
    const { page, main, S } = t;
    await foi(() => envios(S, LER_PEDIDO).at(-1), PEDIDO, 'o pedido da IA vai inteiro ao servidor, que o confere');
    await botao(main, 'Autorizar').click();
    await mostra(main, ['Sem conexão com o servidor.'], 'a resposta que se perdeu');
    await botao(main, 'Autorizar').click();
    await page.waitForURL((u) => u.hostname === 'claude.ai', { timeout: 10000 }).catch(() => {});
    ok(page.url() === R['autorizar · sim'].irPara, `autorizou: a pessoa volta ao endereço que o servidor mandou (${umaLinha(page.url(), 120)})`);
    await foi(() => envios(S, AUTORIZAR).at(-1), { ...PEDIDO, resposta: 'autorizar' }, 'com o pedido inteiro e a resposta');
    await fim(t, 'autorizar');

    const nao = await abrir(W, { rota: DA_IA, espera: '#autorizar-ia-titulo', onde: 'body' });
    await botao(nao.main, 'Não autorizar').click();
    await nao.page.waitForURL((u) => u.hostname === 'claude.ai', { timeout: 10000 }).catch(() => {});
    ok(nao.page.url() === R['autorizar · não'].irPara, 'não autorizou: a IA recebe o "não", pelo endereço do servidor');
    await fim(nao, 'não autorizar');

    // O parâmetro repetido e o endereço de volta trocado: vão como vieram, e quem recusa é o servidor.
    const torto = await abrir(W, { rota: `${DA_IA}&state=outro`, espera: 'h1:has-text("Este pedido não vale")', onde: 'body' });
    await foi(() => envios(torto.S, LER_PEDIDO).at(-1)?.state, [PEDIDO.state, 'outro'], 'o parâmetro repetido vai como lista');
    ok(!envios(torto.S, AUTORIZAR).length && new URL(torto.page.url()).origin === new URL(base).origin, 'e a pessoa não sai do Regem');
    await fim(torto, 'o pedido torto');

    // Sem sessão: o login primeiro, e o pedido fica guardado para a volta.
    const sem = await abrir(W, { sem: true, rota: DA_IA, onde: 'body' });
    await sem.page.waitForURL(/\/entrar/, { timeout: 15000 }).catch(() => {});
    ok(/\/entrar$/.test(new URL(sem.page.url()).pathname), 'sem sessão: vai ao login');
    ok(!sem.S.pedidos.length, 'sem perguntar nada da porta');
    await mostra(sem.main, ['a sua IA'], 'e o login diz quem espera');
    await fim(sem, 'sem sessão');
  }

  // 15. o cartão "Assistentes de IA": tirar, responder ao gerente, preencher e pedir
  {
    const pedido = R['cartão · presidente'].pedidos[0];
    const t = await abrir(W, { S: servidor({ depois: { [LEEM]: [{ cartao: 'uma loja fora' }], [RESPONDER_ITEM]: [{ cartao: 'ninguém chegou' }] } }), rota: NO_CARTAO.rota, espera: PAINEIS });
    const { page, S } = t;
    const g = painel(page, 'Assistentes de IA');
    const primeira = R['cartão · presidente'].cardapios.find((k) => k.ativo && k.leem);
    const tirarDaqui = await pelo(g, g.getByRole('button', { name: 'Tirar dos assistentes', exact: true }).first(), 'Tirar o cardápio dos assistentes?');
    ok(await comOFoco(botao(tirarDaqui, 'Manter')), 'tirar: o foco começa em "Manter"');
    await botao(tirarDaqui, 'Tirar dos assistentes').click();
    ok(await avisou(page, 'O cardápio saiu dos assistentes.'), 'tirou');
    await foi(() => [envios(S, LEEM), deQuais(S, LEEM)], [[{ leem: false }], [primeira.id]], 'tirar: qual cardápio, e só isso');
    await mostra(g, ['A página está fora das buscas.'], 'e a gaveta relida diz');
    S.cartao = 'presidente';
    await g.getByRole('button', { name: 'Ligar de novo', exact: true }).first().click();
    await foi(() => envios(S, LEEM).at(-1), { leem: true }, 'ligar de novo');
    ok(await ate(async () => (await g.getByRole('button', { name: 'Ligar de novo', exact: true }).count()) === 0), 'e volta');
    await botao(g, `Já acertei: ${pedido.nome}, ${pedido.loja}`).click();
    ok(await avisou(page, 'Pedido resolvido.'), 'o pedido do gerente resolvido');
    await foi(() => [envios(S, RESPONDER_ITEM), deQuais(S, RESPONDER_ITEM)], [[{ situacao: 'feito' }], [pedido.id]], 'com qual pedido, e a resposta');
    ok(await sumiu(g.getByRole('button', { name: /^Já acertei: / })), 'e ele sai');
    // "Preencher" leva à tela em que aquilo se muda, já no que falta.
    await page.locator('#assistentes-busca').fill('descrição');
    await g.getByRole('button', { name: /^Preencher: / }).first().click();
    await page.waitForURL(/\/produtos\?falta=descricao/, { timeout: 15000 }).catch(() => {});
    ok(/\/produtos\?falta=descricao$/.test(page.url()), `"Preencher" a descrição abre o cardápio no que falta (${umaLinha(page.url(), 80)})`);
    await fim(t, 'o cartão do presidente');

    const m = await abrir(W, { S: servidor({ quem: 'gerente', depois: { [PEDIR_ITEM]: [{ cartao: 'gerente, já pediu' }] }, falhas: { [LER_CARTAO]: 1 } }), rota: NO_CARTAO.rota.replace('&ver=assistentes', ''), espera: NAO_LIDO });
    await semOTrecho(m.page.locator(NAO_LIDO), DE_DENTRO, 'o cartão que não leu diz isso, sem o texto de dentro');
    await botao(m.page.locator(NAO_LIDO), 'Tentar de novo').click();
    await m.page.locator(NO_CARTAO.espera).waitFor({ state: 'visible', timeout: 8000 });
    const doGerente = await pelo(m.main, 'Abrir Assistentes de IA', 'Assistentes de IA');
    ok(!(await doGerente.getByRole('button', { name: /Tirar dos assistentes|Ligar de novo/ }).count()), 'o gerente não muda o que os assistentes leem');
    const pedirAoPresidente = doGerente.getByRole('button', { name: /^Pedir ao presidente: / }).first();
    await pedirAoPresidente.click();
    ok(await avisou(m.page, 'Pedido feito ao presidente.'), 'o gerente pediu ao presidente');
    ok(envios(m.S, PEDIR_ITEM).length === 1 && igual(Object.keys(envios(m.S, PEDIR_ITEM)[0]), ['item']), `só o item (${umaLinha(JSON.stringify(envios(m.S, PEDIR_ITEM)), 120)})`);
    await mostra(doGerente, ['O que você pediu ao presidente'], 'e a gaveta mostra o que foi pedido');
    await fim(m, 'o cartão do gerente');
  }

  // 15b. corrigir no Google: o PIN errado, o que mudou no meio, a resposta que se perdeu, a tela velha e o que ele não aceitou
  {
    const t = await abrir(W, { S: servidor({ cartao: 'Google, presidente', depois: { [CORRIGIR]: [{ cartao: 'Google, depois de corrigir' }] } }), rota: NO_CARTAO.rota, espera: PAINEIS });
    const { page, S } = t;
    const g = painel(page, 'Assistentes de IA');
    const doItem = await pelo(g, `Ver: ${daLoja(TELEFONE)}`, daLoja(TELEFONE));
    // A prévia que não veio: o que não deu, sem o texto de dentro, e nada para mandar.
    S.falhas[PREVIA] = 1;
    const d = await pelo(doItem, 'Corrigir no Google', 'Corrigir no Google');
    await semOTrecho(d, DE_DENTRO, 'a prévia que não veio, sem o texto de dentro');
    ok(await botao(d, 'Corrigir').isDisabled(), 'e sem o antes e o depois não manda');
    await botao(d, 'Tentar de novo').click();
    await mostra(d, [DO_TELEFONE.de, DO_TELEFONE.para], 'de novo, o antes e o depois');
    await foi(() => envios(S, PREVIA), Array(2).fill({ unidadeId: idNoGoogle(VILA), item: 'telefone' }), 'a prévia: a loja e o item, e só isso');
    ok(await botao(d, 'Corrigir').isDisabled(), 'sem o PIN, não manda');
    await digitar(d, PIN_ERRADO);
    await botao(d, 'Corrigir').click();
    await mostra(d, [R['recusa · o PIN errado no Google'].corpo.message], 'o PIN errado, com quantas tentativas restam');
    const corpo = { unidadeId: idNoGoogle(VILA), item: 'telefone', marca: DO_TELEFONE.marca };
    await foi(() => envios(S, CORRIGIR).map(({ chave, ...resto }) => resto), [{ ...corpo, pin: PIN_ERRADO }], 'o corpo inteiro: a loja, o item, a marca do que se viu e o PIN');
    // Mudou no meio: o antes e o depois vêm de novo, e a tentativa é outra.
    S.recusas[CORRIGIR] = ['o Google mudou no meio'];
    await digitar(d);
    await botao(d, 'Corrigir').click();
    await mostra(d, ['Mudou desde que você abriu'], 'o que mudou no meio');
    ok(await ate(() => vezes(S, PREVIA) === 3), 'e lê o antes e o depois de novo');
    // A resposta se perde depois de mandada: repetir é a mesma correção.
    S.perdidas[CORRIGIR] = 1;
    await digitar(d);
    await botao(d, 'Corrigir').click();
    await mostra(d, ['Sem conexão com o servidor.', 'se já valeu, não vale duas vezes'], 'a resposta que se perdeu');
    await digitar(d);
    await botao(d, 'Corrigir').click();
    ok(await avisou(page, R['google · mandou'].mensagem), 'mandou, e diz quando confere');
    const chavesIdas = envios(S, CORRIGIR).map((x) => x.chave);
    ok(chavesIdas.length === 4 && chavesIdas[0] === chavesIdas[1] && chavesIdas[2] === chavesIdas[3] && chavesIdas[1] !== chavesIdas[2], `a repetida é a mesma, e a de depois da mudança é outra (${chavesIdas.length} envios)`);
    ok((await sumiu(d)) && (await sumiu(doItem)), 'fecha o diálogo e a gaveta do item');
    await mostra(g, ['Correção mandada, conferindo.'], 'e a lista, relida, diz que está conferindo');

    // A tela velha: o Google já está igual. Avisa, fecha e lê de novo.
    const lidas = vezes(S, LER_CARTAO);
    S.recusas[PREVIA] = ['o Google já está igual'];
    const velho = await pelo(g, `Ver: ${daLoja(HORARIO)}`, daLoja(HORARIO));
    await semAvisos(page);
    await botao(velho, 'Corrigir no Google').click();
    ok(await avisou(page, R['recusa · o Google já está igual'].corpo.message), 'o que já está igual avisa');
    ok((await sumiu(velho)) && (await ate(() => vezes(S, LER_CARTAO) > lidas)), 'fecha e lê de novo');

    // O Google respondeu que não aceita: a tela diz, e não finge que mandou.
    S.google = 'o Google não aceitou';
    const feriado = await pelo(g, `Ver: ${daLoja(FERIADO)}`, daLoja(FERIADO));
    ok(!(await botao(feriado, 'O Google está certo').count()), 'em branco no Google, não há o que copiar de lá');
    const doFeriado = await pelo(feriado, 'Corrigir no Google', 'Corrigir no Google');
    await mostra(doFeriado, ['Em branco', R['google · prévia, o feriado'].para], 'o feriado em branco, e como fica');
    await digitar(doFeriado);
    await oPin(doFeriado).press('Enter');
    ok(await avisou(page, R['google · o Google não aceitou'].mensagem), 'o que o Google não aceitou, com o Enter no PIN');

    // O Google está certo: leva à tela em que se muda no Regem. Nada é copiado.
    const certo = await pelo(g, `Ver: ${daLoja(HORARIO)}`, daLoja(HORARIO));
    const noRegem = await pelo(certo, 'O Google está certo', 'O Google está certo?');
    ok(await comOFoco(botao(noRegem, 'Voltar')), 'o foco começa em "Voltar"');
    const antes = S.envios.length;
    await botao(noRegem, 'Abrir Horários').click();
    ok((await ate(() => page.getByText('Mesmo horário para delivery').isVisible())) && !(await page.locator(PAINEIS).count()) && S.envios.length === antes, 'abre os horários, sem mandar nada');
    await fim(t, 'corrigir no Google');

    // Deixar assim: o corpo inteiro, a lista relida, o que mudou no meio e a volta.
    const a = await abrir(W, { S: servidor({ cartao: 'Google, presidente', depois: { [DEIXAR]: [{ cartao: 'Google, deixado' }, { cartao: 'Google, presidente' }] } }), rota: NO_CARTAO.rota, espera: PAINEIS });
    const lista = painel(a.page, 'Assistentes de IA');
    const oHorario = await pelo(lista, `Ver: ${daLoja(HORARIO)}`, daLoja(HORARIO));
    const qual = await pelo(oHorario, 'O Google está certo', 'O Google está certo?');
    a.S.recusas[DEIXAR] = ['a diferença mudou'];
    await botao(qual, 'Deixar assim').click();
    ok(await avisou(a.page, R['recusa · a diferença mudou'].corpo.message), 'o que mudou no meio avisa');
    ok(await qual.isVisible(), 'e o diálogo continua aberto, com a lista relida');
    await semAvisos(a.page);
    await botao(qual, 'Deixar assim').click();
    ok(await avisou(a.page, 'Deixado assim. Aviso se um dos dois mudar.'), 'deixou assim');
    ok((await sumiu(qual)) && (await sumiu(oHorario)), 'fecha o diálogo e a gaveta do item');
    await mostra(lista, [DEIXADO.nota], 'a lista, relida, diz quando e por quê');
    const doHorario = { unidadeId: idNoGoogle(CENTRO), item: 'horario' };
    await foi(() => envios(a.S, DEIXAR), Array(2).fill({ ...doHorario, deixar: true, marca: HORARIO.marca }), 'o corpo: a loja, o item e a marca do que se viu, sem PIN');
    const volta = await pelo(lista, `Ver: ${daLoja(HORARIO)}`, daLoja(HORARIO));
    ok(!(await volta.getByRole('button', { name: /Corrigir|está certo/ }).count()), 'o deixado assim não oferece corrigir');
    await botao(volta, 'Voltar a comparar').click();
    ok(await avisou(a.page, 'Voltei a comparar.'), 'voltou a comparar');
    await foi(() => envios(a.S, DEIXAR).slice(2), [{ ...doHorario, deixar: false }], 'só a loja e o item');
    ok((await sumiu(volta)) && (await ate(async () => !umaLinha(await lista.innerText(), 9000).includes(umaLinha(DEIXADO.nota)))), 'e a diferença volta à lista');
    await fim(a, 'deixar assim');

    const ligar = await abrir(W, { S: servidor({ cartao: 'Google, nenhuma ligada' }), rota: NO_CARTAO.rota, espera: PAINEIS });
    await botao(painel(ligar.page, 'Assistentes de IA'), 'Ligar o Google').click();
    await ligar.page.waitForURL(/\/delivery\/avaliacoes/, { timeout: 15000 }).catch(() => {});
    ok(/\/delivery\/avaliacoes$/.test(ligar.page.url()), 'ligar o Google leva a Delivery › Avaliações');
    await fim(ligar, 'ligar o Google');

    const m = await abrir(W, { S: servidor({ quem: 'gerente', cartao: 'Google, gerente' }), rota: NO_CARTAO.rota, espera: PAINEIS });
    const dele = await pelo(painel(m.page, 'Assistentes de IA'), `Ver: ${TELEFONE.nome}`, TELEFONE.nome);
    ok(!(await dele.getByRole('button', { name: /Corrigir|está certo/ }).count()), 'o gerente não corrige no Google');
    await botao(dele, 'Pedir ao presidente').click();
    ok(await avisou(m.page, 'Pedido feito ao presidente.'), 'o gerente pede ao presidente');
    await foi(() => envios(m.S, PEDIR_ITEM), [{ item: 'telefone' }], 'só o item');
    await fim(m, 'o Google, do gerente');
  }

  // 16. quem chega ao cardápio por um assistente: contado uma vez, só com o nome dele
  {
    const t = await abrir(W, { rota: '/c/cardapio-de-exemplo?utm_source=chatgpt.com', onde: 'body' });
    const { page, S } = t;
    ok(await ate(() => S.chegadas.length === 1), 'quem chegou pelo ChatGPT é contado');
    await foi(S.chegadas[0], { token: 'cardapio-de-exemplo', corpo: 'assistente=chatgpt', tipo: 'application/x-www-form-urlencoded;charset=UTF-8', referer: null }, 'só o nome do assistente, sem o endereço de onde a pessoa veio');
    await page.reload();
    await dormir(800);
    ok(S.chegadas.length === 1, 'recarregar não conta de novo');
    await fim(t, 'a chegada por um assistente');
    const outra = await abrir(W, { rota: '/c/cardapio-de-exemplo?utm_source=instagram', onde: 'body' });
    await dormir(1200);
    ok(!outra.S.chegadas.length, 'e quem veio de outro lugar não é contado');
    await fim(outra, 'a chegada por outro lugar');
  }
}
