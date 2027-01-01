// Roteiro de tela — O PADRÃO POR FOTO (mig 654 — `mockups/regem-camera-e-foto.html`, OL-9 a OL-12): Checklist & registros › Fotos, a tarefa que
// recebe a foto de outro dia e o aviso com a foto certa na tela da cozinha. As respostas são as do servidor (`camera-e-foto-simulada.mjs`),
// gravadas em 12/07/2027. O caixa tem o roteiro dele (`caixa-conferido.mjs`).
//
//  • Em cada largura, com CADA peça ABERTA: a aba do presidente e a do gerente, a gaveta das seis situações, a foto inteira, "Mandar a foto certa",
//    "Pedir outra foto", "Está certo assim" com os pontos, a foto certa nova, trocar, copiar e parar, os ajustes, a primeira vez, a leitura que
//    não está ligada, as fotos do mês no fim e os nomes compridos; a tarefa com a foto repetida; e, no KDS, o quadro da foto nos dois temas.
//  • Numa largura: sem a chave, Checklist & registros, a tarefa e a tela da cozinha são as de sempre; a foto com gente nunca aparece; a falha de
//    dentro sem a frase dela (V37); o corpo de cada envio (V100, V158); o que mudou no meio (V141); a resposta que se perdeu, com a mesma chave
//    (V149); o ponto que fala de uma pessoa; a busca, as situações, a lista que cresce e o foco (ERR-2157).
import { umaLinha } from './comum.mjs';
import {
  ABA_DAS_FOTOS, AJUSTES_DAS_FOTOS, AVISOS_DO_KDS, avisosDoKds, CENTRO, CIENTE, CONCLUIR, COPIAR, DE_DENTRO, deQuem, deu, doGerente, ENVIAR_ARQUIVO, envios, ESTA_CERTO, F, FALHA, FOTO, FOTO_NOVA, GUARDAR,
  MANDAR, NORTE, palco, PARAR, PEDIR_OUTRA, SALVAR_AS_FOTOS, segurar, servidor, TAREFA, TAREFAS, tocar, UMA_FOTO, vezes,
} from './camera-e-foto-simulada.mjs';
import { medir as medirOKds } from './kds.mjs';
import { semContraste } from './kds-medidas.mjs';
import { alerta, ate, avisou, botao, camposCortados, esmagados, focoEm, igual, painel, semAvisos, sumiu } from './medidas.mjs';
import { aViradaDaTabela } from './pecas-da-tela.mjs';

const ABA = F['aba · presidente'];
const DIFERENTE = F['foto · diferente'];
const REPETIDA = F['foto · repetida'];
const ESCURA = F['foto · escura'];
const IGUAL = F['foto · igual'];
const COM_GENTE = F['foto · com gente'];
const DO_GERENTE = F['foto · diferente do gerente'];
const ESPERANDO = F['foto · esperando'];
const COMPRIDA = F['foto · nomes compridos'];
const [MANDAR_DA_CASA, , OUTRA_BANCADA] = ABA.pede;
const [BURGER, VITRINE] = F['tarefas · centro'];
const [DO_NORTE] = F['tarefas · norte'];
/** A foto certa pelo nome e pela loja. */
const certaDe = (nome, loja) => ABA.certas.find((c) => c.nome === nome && c.lojaId === loja.id);
const SEM_RESPOSTA = 'A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.';
const MUDOU = F['recusa · mudou no meio'];
const NAS_FOTOS = '/docs?aba=fotos';
const POR_VEZ = 50;

const aLinha = (f) => `${f.nome}, ${f.loja}, ${f.quando}, às ${f.hora}`;
/** A janela da tarefa, que não é um painel da casa. */
const A_JANELA = '[class*="z-[60]"]';
const comNomesCompridos = () => servidor({ fotos: F['aba · nomes compridos'], tarefas: { [CENTRO.id]: F['tarefas · nomes compridos'], [NORTE.id]: F['tarefas · norte'] } });
/** A tarefa cuja foto o servidor da loja, ou o da nuvem, vai comparar: o envio devolve a impressão do arquivo. */
const A_REPETIDA = F['recusa · foto repetida'];
const O_ARQUIVO = 'a'.repeat(64);
const daTarefa = (mudou = {}) => servidor({ quem: 'equipe', modulos: {}, envio: { url: A_REPETIDA.corpo.details.fotos[0], path: 'regem/repetida.jpg', mime: 'image/jpeg', tamanho: 1, arquivo: O_ARQUIVO }, ...mudou });
/** Dentro da janela da tarefa: nada passa dela, nada vaza da caixa. A tabela de Tarefas, atrás, não é desta tela. */
const medirAJanela = (page) =>
  page.locator(A_JANELA).evaluate((raiz) => {
    const achados = [];
    for (const el of raiz.querySelectorAll('*')) {
      if (!el.getClientRects().length || el.classList.contains('sr-only') || getComputedStyle(el).display === 'inline') continue;
      const r = el.getBoundingClientRect();
      const nome = `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}"`;
      if (r.width > 1 && (r.right > window.innerWidth + 1 || r.left < -1)) achados.push(`passa ${nome}`);
      // Só a peça que tem texto: o "tirar a foto" fica de propósito meio para fora da miniatura, com a área do toque maior que ele.
      const temTexto = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (temTexto && !/^(SELECT|OPTION)$/.test(el.tagName) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) achados.push(`vaza ${nome} ${el.scrollWidth}>${el.clientWidth}`);
    }
    return [...new Set(achados)];
  });
const noAparelho = (tema, escala) => ({ 'kds-equip': 'k1', 'kds-canal': 'todos', 'kds-tema': tema, 'kds-ver': 'pedido', 'kds-view': JSON.stringify({ escala, agregar: false, uso: 'toque' }) });

export default async function roteiroDasFotos({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, fechar, tirar, conferir, esc, mostra, semOTrecho, foi, mandou } = palco({ nav, base, ok, foto, arquivo: 'padrao-por-foto', caminho: NAS_FOTOS, espera: '#fotos-titulo' });
  const partes = (page) => page.getByRole('group', { name: 'Partes de Checklist & registros', exact: true });
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const naLista = (main) => main.getByRole('button', { name: /^Abrir: / });
  const escolha = (d, nome) => d.getByRole('radio', { name: nome });
  const campo = (d, nome) => d.getByLabel(nome, { exact: true });
  const aFotoDo = (d) => d.locator('input[type="file"]');
  /** Abre uma foto pela lista, e a deixa lida. */
  async function abrirFoto({ page, main }, naLinha, nome = naLinha.nome) {
    await tocar(botao(main, `Abrir: ${aLinha(naLinha)}`));
    const g = painel(page, nome);
    await g.locator('#fotos-uma').waitFor({ timeout: 8000 });
    return g;
  }
  /** Escolhe a foto do aparelho, e espera ela chegar. */
  async function porFoto(d, rotulo) {
    await aFotoDo(d).setInputFiles(UMA_FOTO);
    await mostra(d, ['A foto chegou. Falta salvar.'], rotulo);
  }
  const noKds = (w, S, tema = 'claro', escala = 1) => abrir(w, { S, caminho: '/kds', espera: '.k-card', aoVivo: true, aparelho: noAparelho(tema, escala) });
  /** A tarefa aberta em Meu dia, na hora de concluir. */
  async function abrirTarefa({ page, main }) {
    await main.locator('tr', { hasText: TAREFA.titulo }).first().click();
    const j = page.locator(A_JANELA);
    await j.getByRole('heading', { name: TAREFA.titulo, exact: true }).waitFor({ timeout: 8000 });
    await botao(j, 'Concluída').click();
    return j;
  }
  const aVaga = (page, i = 0) => page.locator(`[id="tarefa-foto-${TAREFA.id}-${i}"]`);
  const EM_TAREFAS = { caminho: '/meu-dia', espera: 'main tbody tr' };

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
          'A foto que a equipe já tira no checklist, ao lado da foto certa da casa.', 'O que pede você', 'Da Casa, Loja Norte', 'Molho à vista: diferente em 3 fotos. Pão tostado: diferente em 1 foto.',
          'Na de domingo, 11/07, não deu para ver.', 'Ninguém é apontado.', 'Semana a semana', 'Quantas fotos ficaram iguais à certa:', '90%', '19 de 21 nesta semana', '68%', '13 de 19 nesta semana',
          'A Loja Norte cai há 3 semanas: 90%, 85%, 75% e 68%.', 'As fotos deste mês', '214 de 500', 'Nesse ritmo, acabam em 26/07. Até o mês virar, confiro só prato e vitrine.', 'As fotos', 'Preço na frente de cada doce',
        ],
        `${w}: a aba do presidente`,
      );
      let [cartoes, tabela] = [0, 0];
      const umaForma = await ate(async () => {
        cartoes = await main.locator('ul[aria-label^="As fotos dos checklists"]').count();
        tabela = await main.locator('table caption', { hasText: 'As fotos dos checklists' }).count();
        return cartoes + tabela === 1;
      }, 3000);
      ok(umaForma && (w >= 640 || cartoes === 1), `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
      ok((await naLista(main).count()) === POR_VEZ, `${w}: ${POR_VEZ} fotos de cada vez`);
      await conferir(page, `${w}: a aba do presidente`, main.locator('#fotos-titulo'), 'main');
      await tirar(page, w, 'aba', w < 700 ? 2600 : 1500);

      // a que não bate, com tudo o que dá para fazer
      g = await abrirPainel(page, botao(main, `Abrir: ${aLinha(DIFERENTE)}`), 'Vitrine de doces', `${w}: a foto diferente`, [
        'Loja Norte, segunda, 12/07, às 09:30', 'Diferente da certa', 'Não bate: preço na frente de cada doce.', 'Lado a lado', 'A certa, de 02/06', 'A de hoje', 'Ponto por ponto', 'Três fileiras cheias', 'Igual', 'Diferente',
        'Foto da vitrine de doces', 'Está no checklist, e não aqui',
      ]);
      ok((await g.getByRole('img').count()) === 2, `${w}: a certa e a da tarefa, lado a lado`);
      await tirar(page, w, 'diferente', w < 700 ? 1200 : undefined);
      d = await abrirPainel(page, botao(g, 'Abrir a foto: A certa, de 02/06'), 'A certa, de 02/06', `${w}: a foto inteira`);
      ok((await d.getByRole('img').count()) === 1, `${w}: a foto abre inteira`);
      await esc(page, d, g, `${w}: a foto inteira`);
      d = await abrirPainel(page, botao(g, 'Mandar a certa'), 'Mandar a foto certa', `${w}: mandar a certa`, [
        'O que conferir', 'Preço na frente de cada doce', 'Quando aparece na tela da cozinha', 'Agora', 'Ninguém está na Escala até amanhã: por isso, só dá para mandar agora.', 'Não digo de quem eram as fotos.',
      ]);
      await tirar(page, w, 'mandar-a-certa');
      await esc(page, d, g, `${w}: mandar a certa`);
      d = await abrirPainel(page, botao(g, 'Está certo assim'), 'Está certo assim', `${w}: está certo assim`, ['Por quê', 'Ele leu errado', 'Não aviso desta foto.', 'O jeito mudou', 'Esta vira a foto certa.']);
      ok(await botao(d, 'Salvar').isDisabled(), `${w}: sem o motivo, "Salvar" não abre`);
      await escolha(d, /^O jeito mudou/).check();
      await mostra(d, ['Confira os pontos: as próximas fotos são comparadas com esta.', 'Até 5 pontos. Escreva o que dá para ver na foto.'], `${w}: o jeito mudou pede os pontos`);
      ok((await campo(d, 'Ponto 1').inputValue()) === 'Três fileiras cheias' && (await campo(d, 'Ponto 3 (opcional)').inputValue()) === 'Vidro limpo', `${w}: com os de hoje já escritos`);
      await conferir(page, `${w}: os pontos do jeito novo`, botao(d, 'Mais um ponto'));
      await tirar(page, w, 'o-jeito-mudou', w < 700 ? 1000 : undefined);
      await esc(page, d, g, `${w}: está certo assim`);
      await esc(page, g, null, `${w}: a foto diferente`);

      // a repetida, a escura, a igual e a que tinha gente
      g = await abrirPainel(page, botao(main, `Abrir: ${aLinha(REPETIDA)}`), 'Bancada de montagem', `${w}: a foto repetida`, ['Foto repetida', 'É a mesma de sexta, 09/07.', 'Ainda não sei se tem gente nesta foto. Por isso, ela não aparece aqui.']);
      d = await abrirPainel(page, botao(g, 'Pedir outra'), 'Pedir outra foto', `${w}: pedir outra`, ['Bancada de montagem', 'Quem está no turno recebe o pedido na tarefa.']);
      await esc(page, d, g, `${w}: pedir outra`);
      await esc(page, g, null, `${w}: a foto repetida`);
      g = await abrirPainel(page, botao(main, `Abrir: ${aLinha(ESCURA)}`), 'Bancada de montagem', `${w}: a que não dá para ver`, ['Não deu para ver nenhum ponto. Não digo que está certo nem errado.', 'Não dá para ver', 'A de 11/07', 'Pedir outra']);
      ok(!(await botao(g, 'Está certo assim').count()) && !(await botao(g, 'Mandar a certa').count()), `${w}: sem ver, nada para mandar nem para corrigir`);
      await esc(page, g, null, `${w}: a que não dá para ver`);
      g = await abrirPainel(page, botao(main, `Abrir: ${aLinha(IGUAL)}`), 'Vitrine de doces', `${w}: a igual`, ['Igual à certa', 'Nos 3 pontos.', 'Trocar a foto certa']);
      d = await abrirPainel(page, botao(g, 'Trocar a foto certa'), 'Trocar a foto certa', `${w}: trocar a certa`, ['Foto da vitrine de doces, Loja Centro.', 'O que é', 'Tipo', 'Sem foto nova, vale a que está aqui.', 'As fotos de antes continuam comparadas com a certa da época.']);
      await esc(page, d, g, `${w}: trocar a certa`);
      await esc(page, g, null, `${w}: a igual`);
      g = await abrirPainel(page, botao(main, `Abrir: ${aLinha(COM_GENTE)}`), 'Salão pronto', `${w}: a que tinha gente`, ['Tinha gente na foto. Por isso, ela não aparece aqui.', 'Nos 2 pontos.']);
      ok((await g.getByRole('img').count()) === 1, `${w}: só a certa aparece`);
      await tirar(page, w, 'com-gente', w < 700 ? 1000 : undefined);
      await esc(page, g, null, `${w}: a que tinha gente`);
      await fim(t, `${w}: as fotos do presidente`);
    });

    await parte(async () => {
      // as fotos certas da casa, a nova e os ajustes
      await abrirEm();
      g = await abrirPainel(page, botao(main, 'As fotos certas'), 'As fotos certas', `${w}: as fotos certas`, ['Cada uma é de uma tarefa, naquela loja.', 'Bancada de montagem', 'Limpeza, Loja Norte, na tarefa "Foto da bancada no fechamento"', 'De 02/06', 'Facas no suporte', 'Alface embaixo da carne']);
      ok((await g.getByRole('listitem').filter({ has: page.getByRole('button', { name: /^Trocar: / }) }).count()) === ABA.certas.length, `${w}: as ${ABA.certas.length} certas`);
      await tirar(page, w, 'as-fotos-certas', w < 700 ? 1500 : 1300);
      d = await abrirPainel(page, botao(g, 'Copiar para outra loja: Da Casa, Loja Centro'), 'Copiar para outra loja', `${w}: copiar`, ['Da Casa, de Loja Centro.', 'Para qual loja', 'De qual tarefa', 'Vai a mesma foto, com os mesmos pontos. Depois, cada loja muda a sua.']);
      ok(await botao(d, 'Copiar').isDisabled(), `${w}: sem a tarefa, "Copiar" não abre`);
      await esc(page, d, g, `${w}: copiar`);
      d = await abrirPainel(page, botao(g, 'Parar de conferir: Da Casa, Loja Centro'), 'Parar de conferir', `${w}: parar de conferir`, ['As próximas fotos de “Da Casa”, Loja Centro, não são mais comparadas. As já conferidas ficam aqui até 30 dias.']);
      await esc(page, d, g, `${w}: parar de conferir`);
      await esc(page, g, null, `${w}: as fotos certas`);

      d = await abrirPainel(page, botao(main, 'Nova foto certa'), 'A foto certa', `${w}: a foto certa nova`, ['Loja', 'De qual tarefa', 'A foto que chega nesta tarefa é comparada com a certa.', 'O que é', 'Tirar a foto', 'Sem gente na foto.', 'Ponto 1', 'Ponto 2 (opcional)']);
      await porFoto(d, `${w}: a foto chega`);
      for (let i = 0; i < 3; i++) await botao(d, 'Mais um ponto').click();
      ok((await campo(d, 'Ponto 5 (opcional)').count()) === 1 && !(await botao(d, 'Mais um ponto').count()), `${w}: até 5 pontos`);
      await campo(d, 'O que é').fill('Hambúrguer artesanal da casa com queijo, molho e batata frita');
      await conferir(page, `${w}: a foto certa preenchida`, botao(d, 'Salvar'));
      await tirar(page, w, 'a-foto-certa', w < 700 ? 1400 : 1300);
      await esc(page, d, null, `${w}: a foto certa nova`);

      g = await abrirPainel(page, botao(main, 'Ajustes'), 'Ajustes', `${w}: os ajustes`, [
        'Padrão por foto', 'Comparar com a foto certa', 'Pedir outra quando a foto é repetida', 'Avisar o gerente', 'Quando as fotos do mês estiverem acabando', 'O que não muda', 'Nunca reconhece', 'Não aparece aqui', 'Não existe', 'Ele não diz',
      ]);
      await g.locator('#fotos-ajustes-quandoAcabando').selectOption('parar');
      await mostra(g, ['1 alteração ainda não salva'], `${w}: a barra dos ajustes`);
      await conferir(page, `${w}: os ajustes com a barra`, botao(g, 'Salvar alterações'));
      await tirar(page, w, 'ajustes', w < 700 ? 1300 : undefined);
      await page.keyboard.press('Escape');
      await botao(alerta(page, 'Sair sem salvar?'), 'Sair sem salvar').click();
      ok(await sumiu(g), `${w}: sair sem salvar fecha os ajustes`);
      await fim(t, `${w}: as certas e os ajustes`);

      // a primeira vez, a do gerente e a leitura que não está pronta
      for (const [nome, S, trechos] of [
        ['primeira-vez', servidor({ fotos: F['aba · primeira vez'] }), ['Ainda não tem foto certa', 'Depois, marque até 5 pontos para conferir.', 'Tirar a primeira']],
        ['so-a-certa', doGerente({ fotos: F['aba · só a certa'] }), ['Nenhuma foto comparada ainda', 'Nova foto certa', 'Nada agora.']],
        ['gerente', doGerente(), ['O que pede você', 'Nada agora.', '19 de 21 nesta semana', '214 de 500']],
        ['sem-o-graph', servidor({ fotos: F['aba · sem o Graph'] }), ['As fotos ainda não são comparadas', 'A leitura usa o DMS Graph. Ligue em Delivery › Configurações › Integrações.', 'Esperando a leitura', 'Ainda não foi lida']],
        ['sem-o-graph-gerente', doGerente({ fotos: F['aba · sem o Graph, gerente'] }), ['Quem liga é o presidente, em Delivery › Configurações › Integrações.']],
        ['a-leitura-nao-chegou', servidor({ fotos: F['aba · a leitura não chegou'] }), ['A leitura ainda não chegou aqui', 'A foto repetida já é vista, antes de a tarefa fechar.']],
        ['no-fim-do-mes', servidor({ fotos: F['aba · só prato e vitrine'] }), ['330 de 500', 'Nesse ritmo, acabam em 17/07. Até o mês virar, confiro só prato e vitrine.', 'Sem leitura']],
        ['as-fotos-acabaram', servidor({ fotos: F['aba · as fotos acabaram'] }), ['500 de 500', 'Acabaram. Volto a conferir no mês que vem. A foto repetida continua sendo vista.']],
      ]) {
        await abrirEm(S);
        await mostra(main, trechos, `${w}: ${nome}`);
        await conferir(page, `${w}: ${nome}`, main.locator('#fotos-titulo'), 'main');
        await tirar(page, w, nome);
        await fim(t, `${w}: ${nome}`);
      }
    });

    await parte(async () => {
      // nomes compridos em cada peça
      await abrirEm(comNomesCompridos());
      await mostra(main, [COMPRIDA.nome, COMPRIDA.loja, '12.345 de 100.000', 'Nesse ritmo, chegam até o fim do mês.', '0 de 1 nesta semana'], `${w}: nomes compridos`);
      await conferir(page, `${w}: nomes compridos`, main.locator('#fotos-titulo'), 'main');
      await tirar(page, w, 'nomes-compridos', w < 700 ? 1900 : undefined);
      g = await abrirPainel(page, botao(main, `Abrir: ${aLinha(COMPRIDA)}`), COMPRIDA.nome, `${w}: a foto de nome comprido`, [COMPRIDA.oQue[0].ponto, COMPRIDA.tarefa]);
      await tirar(page, w, 'foto-de-nome-comprido', w < 700 ? 1500 : undefined);
      d = await abrirPainel(page, botao(g, 'Mandar a certa'), 'Mandar a foto certa', `${w}: mandar a de nome comprido`, [`${COMPRIDA.nome}, a certa`, COMPRIDA.oQue[1].ponto]);
      await esc(page, d, g, `${w}: mandar a de nome comprido`);
      await esc(page, g, null, `${w}: a foto de nome comprido`);
      g = await abrirPainel(page, botao(main, 'As fotos certas'), 'As fotos certas', `${w}: as certas de nome comprido`, [COMPRIDA.nome]);
      const daComprida = F['aba · nomes compridos'].certas.find((c) => c.nome === COMPRIDA.nome);
      d = await abrirPainel(page, botao(g, `Trocar: ${daComprida.nome}, ${daComprida.loja}`), 'Trocar a foto certa', `${w}: trocar a de nome comprido`, [`${daComprida.tarefa}, ${daComprida.loja}.`]);
      await esc(page, d, g, `${w}: trocar a de nome comprido`);
      await esc(page, g, null, `${w}: as certas de nome comprido`);
      d = await abrirPainel(page, botao(main, 'Nova foto certa'), 'A foto certa', `${w}: a nova, com tarefas de nome comprido`, ['De qual tarefa']);
      await campo(d, 'De qual tarefa').selectOption({ index: 1 });
      await conferir(page, `${w}: a tarefa de nome comprido escolhida`, botao(d, 'Salvar'));
      await esc(page, d, null, `${w}: a nova, com tarefas de nome comprido`);
      await fim(t, `${w}: nomes compridos`);
    });

    await parte(async () => {
      // a tarefa com a foto de outro dia
      await abrirEm(daTarefa({ proximas: { [CONCLUIR]: [A_REPETIDA] } }), EM_TAREFAS);
      const j = await abrirTarefa(t);
      await aVaga(page).setInputFiles(UMA_FOTO);
      await j.getByRole('img', { name: 'Comprovação' }).waitFor({ timeout: 8000 });
      await botao(j, 'Marcar concluída').click();
      const aviso = j.locator('[data-foto-repetida]');
      await mostra(aviso, ['Esta foto é a mesma de sexta, 09/07. Tire outra agora, ou diga que é esta mesmo.', 'Tirar outra', 'É esta mesmo'], `${w}: a foto repetida, na tarefa`);
      ok(!(await botao(j, 'Marcar concluída').count()), `${w}: a pessoa escolhe entre as duas`);
      let naJanela = ['não abriu'];
      await ate(async () => {
        naJanela = (await aviso.isVisible()) ? [...(await medirAJanela(page)), ...(await esmagados(page, A_JANELA)), ...(await camposCortados(page, A_JANELA))] : ['não abriu'];
        return !naJanela.length;
      }, 4000);
      ok(!naJanela.length, `${w}: a foto repetida, na tarefa: aberta e inteira (${umaLinha(naJanela.join('; '), 420)})`);
      await tirar(page, w, 'tarefa-foto-repetida');
      await fim(t, `${w}: a tarefa com a foto repetida`);

      // a foto certa na tela da cozinha, nos dois temas
      for (const [tema, escala] of [['claro', 1], ['escuro', 1.5]]) {
        for (const nome of ['cozinha · avisos', 'cozinha · avisos compridos']) {
          const [aviso1] = avisosDoKds(nome);
          const onde = `${w} no KDS, ${tema}, ${nome}`;
          t = await noKds(w, servidor({ modulos: {}, avisos: [aviso1] }), tema, escala);
          ({ page } = t);
          await botao(page.locator('.k-rodape'), `Ver a foto: ${aviso1.titulo.replace('Foto certa: ', '')}`).click();
          const q = painel(page, aviso1.titulo);
          await mostra(q, [aviso1.detalhe, 'Fechar', 'Ciente'], `${onde}: a foto e o que conferir`);
          ok(await ate(() => q.getByRole('img').evaluate((el) => el.complete && el.naturalWidth > 0)), `${onde}: a foto abre`);
          await conferir(page, onde, q, '.k-medida');
          const { achados, pequenos } = await medirOKds(page);
          const juntos = [...achados, ...pequenos.map((x) => `toque ${x}`), ...(await semContraste(page))];
          ok(!juntos.length, `${onde}: nada cortado, toque de 48 px e texto que se lê${juntos.length ? ` (${umaLinha(juntos.join('; '), 420)})` : ''}`);
          await tirar(page, w, `kds-${tema}${nome.endsWith('compridos') ? '-comprido' : ''}`);
          await fim(t, onde);
        }
      }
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
    // sem a chave, Checklist & registros é o de sempre, também para quem vem pelo endereço da parte
    const antesDaPeca = {};
    for (const [quem, caminho, modulos] of [
      ['sem a chave', '/docs', {}],
      ['o endereço da parte, sem a chave', NAS_FOTOS, {}],
      ['a chave só do caixa', NAS_FOTOS, { caixa_conferido: true }],
    ]) {
      await abrirEm(servidor({ modulos }), { caminho, espera: 'main' });
      await mostra(partes(page), ['Checklists e documentos', 'Cozinha'], `${quem}: as partes de sempre`);
      await ate(() => vezes(S, 'GET /modulos/meus') > 0 && main.locator('h2, h3').count().then((n) => n > 0));
      ok(!(await botao(partes(page), 'Fotos').count()) && !(await page.locator('#fotos-titulo').count()), `${quem}: nenhuma aba de fotos`);
      ok(!S.pedidos.some((p) => p.includes('/camera-e-foto/')), `${quem}: nada foi perguntado sobre as fotos`);
      ok(await ate(async () => (antesDaPeca[quem] = umaLinha(await main.innerText(), 4000)).length > 60), `${quem}: a tela de sempre abriu`);
      await fim(t, quem);
    }
    ok(new Set(Object.values(antesDaPeca)).size === 1, 'sem a chave, os endereços dão a mesma tela');

    await abrirEm(servidor(), { caminho: '/docs', espera: 'main' });
    await botao(partes(page), 'Fotos').click();
    await mostra(main, ['O que pede você', 'As fotos'], 'com a chave, a aba abre pela faixa');
    ok(page.url().endsWith(NAS_FOTOS) && vezes(S, ABA_DAS_FOTOS) === 1, 'e o endereço diz a parte');
    await botao(partes(page), 'Checklists e documentos').click();
    ok((await ate(() => page.url().endsWith('/docs'))) && !(await page.locator('#fotos-titulo').count()), 'e volta para a de sempre');
    await fim(t, 'as partes de Checklist & registros');

    await abrirEm(servidor({ proximas: { 'GET /modulos/meus': [FALHA, FALHA, FALHA, FALHA] } }));
    await mostra(main, ['O que pede você'], 'sem a resposta dos módulos, a própria parte tenta');
    await fim(t, 'sem a resposta dos módulos');

    // a loja que veio no endereço já chega escolhida; o gerente não tem o que escolher
    await abrirEm(servidor(), { caminho: `${NAS_FOTOS}&loja=${NORTE.id}` });
    ok((await main.locator('#fotos-loja').inputValue()) === NORTE.id, 'a loja do endereço já vem no filtro');
    await fim(t, 'a loja do endereço');
    await abrirEm(doGerente());
    ok(!(await main.locator('#fotos-loja').count()), 'o gerente só tem a loja dele: sem o filtro');
    await semOTrecho(main, 'Loja Norte', 'e nenhuma palavra sobre a outra');
    await fim(t, 'o gerente');
  });

  await parte(async () => {
    // a leitura que falha, a foto que não abre e a releitura que falha
    await abrirEm(servidor({ proximas: { [ABA_DAS_FOTOS]: [FALHA] } }), { espera: 'main button:has-text("Tentar de novo")' });
    await mostra(main, ['Não consegui ler as fotos agora. Elas continuam guardadas no checklist.'], 'a leitura que falhou é dita');
    await semOTrecho(main, DE_DENTRO, 'sem a frase de dentro do servidor');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['O que pede você'], '"Tentar de novo" lê a aba');
    S.proximas[FOTO] = [FALHA];
    await tocar(botao(main, `Abrir: ${aLinha(DIFERENTE)}`));
    g = painel(page, 'Vitrine de doces');
    await mostra(g, ['Não consegui abrir esta foto agora. Ela continua guardada no checklist.'], 'a foto que não abriu é dita');
    ok(!(await botao(g, 'Mandar a certa').count()), 'sem ela lida, nada para fazer');
    S.semFotos = true;
    await botao(g, 'Tentar de novo').click();
    await mostra(g, ['Diferente da certa', 'Não consegui abrir a foto agora.'], 'o armazém sem resposta não esconde o resto');
    ok(S.pedidos.some((p) => p === `${FOTO}?lojaId=${NORTE.id}`), 'a foto é pedida com a loja dela');
    S.semFotos = false;

    // está certo assim: ele leu errado
    await botao(g, 'Está certo assim').click();
    d = painel(page, 'Está certo assim');
    await escolha(d, /^Ele leu errado/).check();
    S.proximas[ESTA_CERTO] = [FALHA, deu(F['feito · leu errado'])];
    S.proximas[ABA_DAS_FOTOS] = [FALHA];
    await botao(d, 'Salvar').click();
    await mostra(d, [SEM_RESPOSTA], 'a falha de dentro não diz se gravou');
    await semOTrecho(d, DE_DENTRO, 'nem a frase de dentro');
    S.umas[DIFERENTE.id] = { ...F['foto · fora da conta'], id: DIFERENTE.id };
    await botao(d, 'Salvar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Anotado. Esta foto saiu da conta.')), 'a leitura errada é anotada');
    await foi(() => envios(S, ESTA_CERTO), Array(2).fill({ lojaId: NORTE.id, porque: 'leu_errado' }), 'com a loja e o porquê, e nada mais');
    ok(deQuem(S, ESTA_CERTO) === DIFERENTE.id, 'na foto certa');
    await mostra(painel(page, 'Da Casa'), ['Fora da conta', 'Alguém conferiu e disse que está certo assim.'], 'a gaveta mostra como ficou');
    await fechar(painel(page, 'Da Casa'), 'a foto fora da conta');
    await mostra(main, ['O que está aqui é da leitura de antes.', 'O que pede você'], 'a releitura que falhou é dita, com a lista de antes');
    await semOTrecho(main, DE_DENTRO, 'a releitura também sem a frase de dentro');
    await fim(t, 'a leitura que falha');
  });

  await parte(async () => {
    // mandar a certa pelo quadro: a resposta que se perde, a mesma chave, e o foco no alto
    await abrirEm();
    await tocar(botao(main, `Mandar a certa: ${MANDAR_DA_CASA.nome}`));
    d = painel(page, 'Mandar a foto certa');
    await mostra(d, ['Molho à vista', 'Pão tostado', 'Ninguém está na Escala até amanhã'], 'os pontos que faltam, e só eles');
    await semOTrecho(d, 'Queijo até a borda', 'o ponto que bate não vai');
    S.proximas[MANDAR] = ['queda', deu(F['feito · mandada agora'])];
    S.depois[MANDAR] = [{ fotos: F['aba · depois de mandar e pedir'] }];
    const agora = { lojaId: NORTE.id, quando: 'agora', pontos: [0, 2] };
    await botao(d, 'Mandar').click();
    await mostra(d, [SEM_RESPOSTA], 'a resposta que se perdeu é dita');
    const chave = await mandou(() => envios(S, MANDAR), agora, 'mandar leva a loja, quando e a posição dos pontos');
    await botao(d, 'Mandar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Mandei a foto certa para a tela da cozinha.')), 'a certa foi mandada');
    ok((await mandou(() => envios(S, MANDAR), agora, 'a segunda tentativa leva o mesmo corpo', 2)) === chave && deQuem(S, MANDAR) === MANDAR_DA_CASA.id, 'com a mesma chave, na certa daquela loja');
    ok((await ate(async () => !(await botao(main, `Mandar a certa: ${MANDAR_DA_CASA.nome}`).count()))) && (await focoEm(page, 'fotos-titulo')), 'o que foi feito sai do quadro, e o foco vai ao título');
    await fim(t, 'mandar a certa');

    // pedir outra pelo quadro, com dois toques
    await abrirEm();
    await tocar(botao(main, `Pedir outra: ${OUTRA_BANCADA.nome}`));
    d = painel(page, 'Pedir outra foto');
    const soltar = segurar(S, PEDIR_OUTRA);
    S.proximas[PEDIR_OUTRA] = [deu(F['feito · pedida outra'])];
    await botao(d, 'Pedir').click();
    ok(await ate(async () => (await botao(d, 'Um instante…').count()) === 1 && (await botao(d, 'Um instante…').isDisabled())), 'enquanto grava, o botão espera');
    soltar();
    ok((await sumiu(d)) && (await avisou(page, 'Pedi outra foto. Ela está em Tarefas, em aberto: dê a alguém.')), 'a outra foi pedida');
    await foi(() => envios(S, PEDIR_OUTRA), [{ lojaId: NORTE.id }], 'um toque, um envio');
    ok(deQuem(S, PEDIR_OUTRA) === OUTRA_BANCADA.id, 'da foto do quadro');
    await semAvisos(page);

    // pela gaveta: depois de pedida, o botão sai
    g = await abrirFoto(t, REPETIDA);
    await botao(g, 'Pedir outra').click();
    S.proximas[PEDIR_OUTRA] = [deu(F['feito · pedida outra'])];
    S.umas[REPETIDA.id] = { ...F['foto · já pediram outra'], id: REPETIDA.id };
    await botao(painel(page, 'Pedir outra foto'), 'Pedir').click();
    await mostra(g, ['Outra já está pedida em Tarefas.'], 'a gaveta diz que já pediram');
    ok(!(await botao(g, 'Pedir outra').count()), 'e não pede duas vezes');
    await fim(t, 'pedir outra');
  });

  await parte(async () => {
    // o gerente manda antes do próximo turno; a escala que mudou no meio; e o jeito que mudou
    const [naLinha] = F['aba · gerente'].fotos;
    await abrirEm(doGerente({ umas: { [naLinha.id]: { ...DO_GERENTE, id: naLinha.id } } }));
    g = await abrirFoto(t, naLinha);
    await botao(g, 'Mandar a certa').click();
    d = painel(page, 'Mandar a foto certa');
    await mostra(d, ['Antes do próximo turno', 'Hoje, às 17:45.', 'Agora'], 'com a escala montada, as duas horas');
    ok(await escolha(d, /^Antes do próximo turno/).isChecked(), 'e a do turno já marcada');
    S.proximas[MANDAR] = [F['recusa · sem turno'], deu(F['feito · mandada antes do turno'])];
    await botao(d, 'Mandar').click();
    await mostra(d, ['Ninguém está na Escala até amanhã. Mande agora, ou monte a escala.'], 'a escala que mudou é dita, e o quadro continua');
    await botao(d, 'Mandar').click();
    ok((await sumiu(d)) && (await avisou(page, 'A foto certa aparece na tela da cozinha hoje, às 17:45.')), 'e a hora sai do servidor');
    ok(envios(S, MANDAR).every(({ id, ...c }) => igual(c, { lojaId: CENTRO.id, quando: 'turno', pontos: DO_GERENTE.faltam })) && deQuem(S, MANDAR) === DO_GERENTE.agora.id, 'o corpo diz "turno", e a certa é a de agora');
    await semAvisos(page);

    await botao(g, 'Está certo assim').click();
    d = painel(page, 'Está certo assim');
    await escolha(d, /^O jeito mudou/).check();
    await campo(d, 'Ponto 2 (opcional)').fill('O molho que a Marina coloca');
    S.proximas[ESTA_CERTO] = [F['recusa · o ponto fala de pessoa'], deu(F['feito · o jeito mudou'])];
    await botao(d, 'Salvar').click();
    await mostra(d, ['O ponto 2 fala de uma pessoa. Escreva o que dá para ver na comida ou no lugar.'], 'o ponto que fala de uma pessoa é recusado');
    ok((await campo(d, 'Ponto 2 (opcional)').inputValue()) === 'O molho que a Marina coloca', 'e o texto continua ali para arrumar');
    await campo(d, 'Ponto 2 (opcional)').fill('  Molho   por cima da carne ');
    await campo(d, 'Ponto 4 (opcional)').fill('');
    await botao(d, 'Salvar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Esta é a foto certa agora. As próximas se comparam com ela.')), 'o jeito mudou');
    const [, p2] = envios(S, ESTA_CERTO);
    await mandou(() => envios(S, ESTA_CERTO), { lojaId: CENTRO.id, porque: 'mudou', pontos: ['Molho à vista', 'Molho por cima da carne', 'Pão tostado'], versao: DO_GERENTE.agora.versao }, 'com os pontos aparados, sem o vazio, e a versão vista', 2);
    ok(p2.id !== envios(S, ESTA_CERTO)[0].id, 'os pontos mudaram: é outro pedido');
    await fim(t, 'o gerente');

    // alguém trocou a certa no meio
    await abrirEm();
    g = await abrirFoto(t, DIFERENTE);
    await botao(g, 'Mandar a certa').click();
    S.proximas[MANDAR] = [MUDOU];
    const lidas = vezes(S, FOTO);
    await botao(painel(page, 'Mandar a foto certa'), 'Mandar').click();
    ok((await sumiu(painel(page, 'Mandar a foto certa'))) && (await avisou(page, MUDOU.corpo.message)), 'a certa que mudou no meio é dita');
    ok(await ate(() => vezes(S, FOTO) === lidas + 1 && vezes(S, ABA_DAS_FOTOS) === 2), 'e tudo é lido de novo');
    await fim(t, 'a certa que mudou no meio');
  });

  await parte(async () => {
    // a primeira foto certa: a loja, a tarefa, a foto e os pontos
    await abrirEm(servidor({ fotos: F['aba · primeira vez'], proximas: { [TAREFAS]: [FALHA] } }));
    await botao(main, 'Tirar a primeira').click();
    d = painel(page, 'A foto certa');
    await mostra(d, ['Não consegui ler as tarefas desta loja agora.'], 'as tarefas que não vieram são ditas');
    await semOTrecho(d, DE_DENTRO, 'sem a frase de dentro');
    await botao(d, 'Tentar de novo').click();
    await campo(d, 'De qual tarefa').waitFor();
    ok(igual((await campo(d, 'De qual tarefa').locator('option').allTextContents()).slice(1), ['Foto do burger na passagem, 1 foto em 30 dias', 'Foto da vitrine de doces, ainda sem foto']), 'cada tarefa diz quantas fotos tem');
    S.tarefas[NORTE.id] = F['tarefas · nenhuma'];
    await campo(d, 'Loja').selectOption(NORTE.id);
    await mostra(d, ['Esta loja ainda não tem tarefa. Crie uma em Tarefas, e a foto dela entra aqui.'], 'a loja sem tarefa diz o que fazer');
    await campo(d, 'Loja').selectOption(CENTRO.id);
    await campo(d, 'De qual tarefa').selectOption(BURGER.id);
    await campo(d, 'O que é').fill(' Burger da Casa ');
    await campo(d, 'Tipo').selectOption('prato');
    await campo(d, 'Ponto 1').fill('Molho à vista');
    ok(await botao(d, 'Salvar').isDisabled(), 'sem a foto, "Salvar" não abre');
    // a foto que não subiu, e a que subiu
    S.proximas[ENVIAR_ARQUIVO] = [FALHA];
    await aFotoDo(d).setInputFiles(UMA_FOTO);
    ok(await ate(async () => vezes(S, ENVIAR_ARQUIVO) === 1), 'a foto é enviada');
    await semOTrecho(d, DE_DENTRO, 'a foto que não subiu também sem a frase de dentro');
    ok(await botao(d, 'Salvar').isDisabled(), 'e continua sem salvar');
    await porFoto(d, 'a segunda tentativa chega');
    S.proximas[GUARDAR] = ['queda', deu(F['feito · a certa guardada'])];
    S.depois[GUARDAR] = [{ fotos: ABA }];
    const nova = { lojaId: CENTRO.id, tarefaId: BURGER.id, nome: 'Burger da Casa', tipo: 'prato', fotoRef: FOTO_NOVA, pontos: ['Molho à vista'], versao: 0 };
    await botao(d, 'Salvar').click();
    await mostra(d, [SEM_RESPOSTA], 'a resposta que se perdeu é dita');
    const chave = await mandou(() => envios(S, GUARDAR), nova, 'a certa nova vai com a loja, a tarefa, a foto e os pontos');
    await botao(d, 'Salvar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Foto certa guardada.')), 'a primeira foto certa é guardada');
    ok((await mandou(() => envios(S, GUARDAR), nova, 'a segunda tentativa leva o mesmo corpo', 2)) === chave, 'com a mesma chave');
    await mostra(main, ['O que pede você', 'As fotos deste mês'], 'a aba é lida de novo');
    ok(await focoEm(page, 'fotos-titulo'), 'e o foco vai ao título');
    await semAvisos(page);

    // a tarefa que já tem certa: salvar troca a dela, com a versão que a lista disse
    S.tarefas[CENTRO.id] = F['tarefas · uma com foto certa'];
    await botao(main, 'Nova foto certa').click();
    d = painel(page, 'A foto certa');
    await campo(d, 'De qual tarefa').selectOption({ label: 'Foto do burger na passagem, já tem foto certa' });
    await campo(d, 'O que é').fill('Burger da Casa');
    await campo(d, 'Ponto 1').fill('Batata até a borda');
    await porFoto(d, 'a foto da troca chega');
    S.proximas[GUARDAR] = [MUDOU];
    await botao(d, 'Salvar').click();
    ok((await sumiu(d)) && (await avisou(page, MUDOU.corpo.message)), 'alguém trocou antes: a tela diz, e relê');
    await foi(() => envios(S, GUARDAR).at(-1).versao, 1, 'a versão vista foi junto');
    ok(VITRINE.id !== BURGER.id, 'as duas tarefas da loja são outras');
    await fim(t, 'a primeira foto certa');
  });

  await parte(async () => {
    // trocar só um ponto, copiar para a outra loja e parar de conferir
    await abrirEm();
    await botao(main, 'As fotos certas').click();
    g = painel(page, 'As fotos certas');
    const daCasa = certaDe('Da Casa', CENTRO);
    await tocar(botao(g, 'Trocar: Da Casa, Loja Centro'));
    d = painel(page, 'Trocar a foto certa');
    await campo(d, 'Ponto 3 (opcional)').fill('Pão tostado dos dois lados');
    S.proximas[GUARDAR] = [deu(F['feito · a certa guardada'])];
    await botao(d, 'Salvar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Foto certa guardada.')), 'a certa é trocada');
    await mandou(
      () => envios(S, GUARDAR),
      { lojaId: CENTRO.id, tarefaId: daCasa.tarefaId, nome: 'Da Casa', tipo: 'prato', fotoRef: daCasa.url, pontos: ['Molho à vista', 'Queijo até a borda', 'Pão tostado dos dois lados', 'Alface embaixo da carne'], versao: daCasa.versao },
      'só o ponto mudou: a foto é a mesma',
    );
    ok(vezes(S, ENVIAR_ARQUIVO) === 0, 'e nenhuma foto subiu');
    await semAvisos(page);

    await tocar(botao(g, 'Copiar para outra loja: Da Casa, Loja Centro'));
    d = painel(page, 'Copiar para outra loja');
    ok(igual(await campo(d, 'Para qual loja').locator('option').allTextContents(), ['Loja Norte']), 'só as outras lojas');
    await campo(d, 'De qual tarefa').selectOption(DO_NORTE.id);
    S.proximas[COPIAR] = [deu(F['feito · copiada para o Norte'])];
    await botao(d, 'Copiar').click();
    ok(await sumiu(d), 'a certa é copiada');
    await mandou(() => envios(S, COPIAR), { lojaId: CENTRO.id, paraLojaId: NORTE.id, paraTarefaId: DO_NORTE.id, versao: 0 }, 'da loja de cá para a tarefa de lá');
    ok(deQuem(S, COPIAR) === daCasa.id && S.pedidos.includes(`${TAREFAS}?lojaId=${NORTE.id}`), 'com as tarefas da outra loja');
    await semAvisos(page);

    await tocar(botao(g, 'Parar de conferir: Da Casa, Loja Centro'));
    S.proximas[PARAR] = [deu(F['feito · parou de conferir'])];
    S.depois[PARAR] = [{ fotos: { ...ABA, certas: ABA.certas.filter((c) => c.id !== daCasa.id) } }];
    await botao(painel(page, 'Parar de conferir'), 'Parar').click();
    ok(await avisou(page, 'Parei de conferir "Burger da Casa".'), 'parou de conferir');
    await foi(() => envios(S, PARAR), [{ lojaId: CENTRO.id }], 'só com a loja');
    ok((await ate(async () => !(await botao(g, 'Trocar: Da Casa, Loja Centro').count()))) && (await botao(g, 'Trocar: Da Casa, Loja Norte').count()) === 1, 'ela sai da gaveta, e a da outra loja fica');
    await fechar(g, 'as fotos certas');
    await fim(t, 'as fotos certas');
  });

  await parte(async () => {
    // os ajustes: só o que mudou, o que outra pessoa salvou no meio, e o gerente que só vê
    await abrirEm(servidor({ proximas: { [AJUSTES_DAS_FOTOS]: [FALHA] } }));
    await botao(main, 'Ajustes').click();
    g = painel(page, 'Ajustes');
    await mostra(g, ['Não consegui ler os ajustes agora.'], 'os ajustes que não abriram são ditos');
    await botao(g, 'Tentar de novo').click();
    const quando = g.locator('#fotos-ajustes-quandoAcabando');
    await quando.waitFor();
    await quando.selectOption('parar');
    S.proximas[SALVAR_AS_FOTOS] = [FALHA, deu(F['ajustes · salvos'])];
    await botao(g, 'Salvar alterações').click();
    await mostra(g, ['Não consegui salvar agora. Tente de novo.', '1 alteração ainda não salva'], 'a falha é dita, e a mudança continua por salvar');
    await semOTrecho(g, DE_DENTRO, 'sem a frase de dentro');
    await botao(g, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes são salvos');
    await foi(() => envios(S, SALVAR_AS_FOTOS), Array(2).fill({ versao: 0, quandoAcabando: 'parar' }), 'só o ajuste que mudou, com a versão vista');
    await semAvisos(page);
    await g.locator('#fotos-ajustes-compararFoto').click();
    S.proximas[SALVAR_AS_FOTOS] = [{ ...F['recusa · os ajustes mudaram'] }];
    await botao(g, 'Salvar alterações').click();
    await mostra(g, [F['recusa · os ajustes mudaram'].corpo.message, '1 alteração ainda não salva'], 'o que outra pessoa salvou no meio é dito');
    await foi(() => envios(S, SALVAR_AS_FOTOS).at(-1), { versao: 1, compararFoto: false }, 'desligar leva só isso, com a versão nova');
    await semAvisos(page);
    await botao(g, 'Descartar').click();
    await g.locator('#fotos-ajustes-avisarGerente').selectOption('semana');
    S.proximas[SALVAR_AS_FOTOS] = [deu(F['ajustes · só no resumo'])];
    await botao(g, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'quando avisar o gerente também se salva');
    await foi(() => envios(S, SALVAR_AS_FOTOS).at(-1), { versao: 1, avisarGerente: 'semana' }, 'só a escolha do gerente');
    ok((await g.locator('#fotos-ajustes-avisarGerente').inputValue()) === 'semana', 'e ela fica na tela');
    await fim(t, 'os ajustes');

    const desligada = { ...ABA, ajustes: { ...ABA.ajustes, compararFoto: false } };
    await abrirEm(servidor({ fotos: desligada }));
    await mostra(main, ['A comparação está desligada', 'As fotos continuam no checklist, sem ser comparadas.', 'As fotos'], 'desligada, as já lidas continuam ali');
    await fim(t, 'a comparação desligada');

    await abrirEm(doGerente());
    await botao(main, 'Ajustes').click();
    g = painel(page, 'Ajustes');
    await mostra(g, ['Estes ajustes são do presidente. Você confere as fotos da sua loja.'], 'o gerente só vê os ajustes');
    ok((await g.locator('#fotos-ajustes-quandoAcabando').isDisabled()) && (await g.locator('#fotos-ajustes-compararFoto').isDisabled()), 'e não muda nenhum');
    await fim(t, 'os ajustes do gerente');
  });

  await parte(async () => {
    // a lista: a busca, a loja, as situações e as 50 de cada vez
    await abrirEm();
    const mostra50 = (n) => Math.min(n, POR_VEZ);
    const quantas = (filtro) => ABA.fotos.filter(filtro).length;
    const tem = async (n, rotulo) => ok(await ate(async () => (await naLista(main).count()) === mostra50(n)), `${rotulo}: ${mostra50(n)}`);
    for (const [nome, sit] of [[/^Diferentes/, 'diferente'], [/^Repetidas/, 'repetida'], [/^Não dá para ver/, 'escura'], [/^Iguais/, 'igual']]) {
      await situacao(main, nome).click();
      await tem(quantas((f) => f.situacao === sit), `a situação "${sit}"`);
    }
    ok(!(await situacao(main, /^Esperando a leitura/).count()) && !(await situacao(main, /^Sem leitura/).count()), 'a situação sem nenhuma foto não aparece');
    await situacao(main, /^Todas/).click();
    for (const falta of [50, 50, 13]) {
      await botao(main, `Mostrar mais ${falta}`).click();
    }
    ok((await ate(async () => (await naLista(main).count()) === ABA.fotos.length)) && !(await main.getByRole('button', { name: /^Mostrar mais/ }).count()), 'a lista cresce até a última');
    await main.locator('#fotos-loja').selectOption(NORTE.id);
    await situacao(main, /^Diferentes/).click();
    await tem(quantas((f) => f.lojaId === NORTE.id && f.situacao === 'diferente'), 'a loja e a situação juntas');
    await main.locator('#fotos-busca').fill('salao');
    await mostra(main, ['Nenhuma foto com esse filtro'], 'o filtro sem nada é dito');
    await botao(main, 'Limpar filtros').click();
    ok(await ate(async () => (await main.locator('#fotos-loja').inputValue()) === '' && (await main.locator('#fotos-busca').inputValue()) === ''), '"Limpar filtros" limpa os três');
    await main.locator('#fotos-busca').fill('salao pronto');
    ok(await ate(async () => (await naLista(main).count()) === quantas((f) => f.nome === 'Salão pronto')), 'a busca não liga para o acento');
    await main.locator('#fotos-busca').fill('');
    // o Esc volta ao botão que abriu
    g = await abrirFoto(t, DIFERENTE);
    await page.keyboard.press('Escape');
    ok((await sumiu(g)) && (await ate(() => botao(main, `Abrir: ${aLinha(DIFERENTE)}`).evaluate((el) => el === document.activeElement))), 'ao fechar, o foco volta ao "Abrir" da foto');
    await aViradaDaTabela(page, ok, 'as fotos');
    await fim(t, 'a lista');

    // a que espera a leitura e a que ficou sem ela
    await abrirEm(servidor({ fotos: F['aba · sem o Graph'] }));
    g = await abrirFoto(t, ESPERANDO);
    await mostra(g, ['Esperando a leitura', 'A leitura usa o DMS Graph, e ele não está ligado.'], 'a que espera diz por quê');
    ok(!(await g.getByText('Ponto por ponto', { exact: true }).count()) && !(await botao(g, 'Pedir outra').count()), 'sem leitura, nenhum ponto, e nada para pedir ainda');
    ok((await g.getByRole('img').count()) === 1, 'e a foto não aparece: não se sabe se tem gente');
    await fim(t, 'a que espera a leitura');
    const [naoLida] = F['aba · as fotos acabaram'].fotos;
    await abrirEm(servidor({ fotos: F['aba · as fotos acabaram'], umas: { [naoLida.id]: F['foto · sem leitura'] } }));
    g = await abrirFoto(t, naoLida);
    await mostra(g, ['Sem leitura', 'A leitura não respondeu.', 'Pedir outra'], 'a que ficou sem leitura diz por quê, e dá para pedir outra');
    await fim(t, 'a que ficou sem leitura');
  });

  await parte(async () => {
    // a tarefa com a foto de outro dia: tirar outra, dizer que é esta mesmo, e a loja sem a peça
    await abrirEm(daTarefa({ proximas: { [CONCLUIR]: [A_REPETIDA, deu({})] } }), EM_TAREFAS);
    let j = await abrirTarefa(t);
    await aVaga(page).setInputFiles(UMA_FOTO);
    await j.getByRole('img', { name: 'Comprovação' }).waitFor({ timeout: 8000 });
    await botao(j, 'Marcar concluída').click();
    const aviso = j.locator('[data-foto-repetida]');
    await aviso.waitFor({ timeout: 8000 });
    const primeira = envios(S, CONCLUIR)[0];
    const [marca] = primeira.marcas ?? [];
    ok(/^[0-9a-f]{64}$/.test(marca?.imagem ?? '') && igual({ ...marca, imagem: '' }, { foto: S.envio.url, arquivo: O_ARQUIVO, imagem: '' }), 'a impressão da imagem sai do aparelho, com a do arquivo');
    ok(igual({ ...primeira, marcas: [] }, { estado: 'feita', fotos: [S.envio.url], marcas: [] }), 'e a tarefa vai como sempre foi');
    const seletor = page.waitForEvent('filechooser');
    await botao(aviso, 'Tirar outra').click();
    S.envio = { ...S.envio, url: FOTO_NOVA, arquivo: 'b'.repeat(64) };
    await (await seletor).setFiles(UMA_FOTO);
    ok((await sumiu(aviso)) && (await ate(async () => (await j.getByRole('img', { name: 'Comprovação' }).getAttribute('src')) === FOTO_NOVA)), 'a outra entra no lugar da repetida');
    await botao(j, 'Marcar concluída').click();
    ok((await sumiu(j)) && (await avisou(page, 'Status atualizado.')), 'a tarefa fecha');
    await foi(() => envios(S, CONCLUIR).at(-1).fotos, [FOTO_NOVA], 'só com a foto nova');
    ok(envios(S, CONCLUIR).at(-1).marcas.length === 1 && !('mesmaFoto' in envios(S, CONCLUIR).at(-1)), 'e só a impressão dela');
    await fim(t, 'tirar outra');

    await abrirEm(daTarefa({ proximas: { [CONCLUIR]: [A_REPETIDA, deu({})] } }), EM_TAREFAS);
    j = await abrirTarefa(t);
    await aVaga(page).setInputFiles(UMA_FOTO);
    await j.getByRole('img', { name: 'Comprovação' }).waitFor({ timeout: 8000 });
    await botao(j, 'Marcar concluída').click();
    await botao(j, 'É esta mesmo').click();
    ok((await sumiu(j)) && (await avisou(page, 'Status atualizado.')), '"É esta mesmo" fecha a tarefa');
    ok(igual(envios(S, CONCLUIR)[1], { ...envios(S, CONCLUIR)[0], mesmaFoto: true }), 'o mesmo envio, dizendo que é a mesma foto');
    await fim(t, 'é esta mesmo');

    // sem foto certa na tarefa, ou sem a chave, o envio não devolve a impressão do arquivo
    await abrirEm(daTarefa({ envio: { url: FOTO_NOVA, path: 'regem/foto-nova.jpg', mime: 'image/jpeg', tamanho: 1 }, proximas: { [CONCLUIR]: [deu({})] } }), EM_TAREFAS);
    j = await abrirTarefa(t);
    await aVaga(page).setInputFiles(UMA_FOTO);
    await j.getByRole('img', { name: 'Comprovação' }).waitFor({ timeout: 8000 });
    await botao(j, 'Marcar concluída').click();
    ok(await sumiu(j), 'sem a peça, a tarefa fecha no primeiro toque');
    await foi(() => envios(S, CONCLUIR), [{ estado: 'feita', fotos: [FOTO_NOVA] }], 'com o corpo de sempre');
    await fim(t, 'a tarefa de sempre');
  });

  await parte(async () => {
    // a tela da cozinha: o "Ciente" do quadro, a foto que não abre e a fechada sem responder
    const [aviso] = avisosDoKds('cozinha · avisos');
    t = await noKds(W, servidor({ modulos: {}, avisos: [aviso], proximas: { [CIENTE]: [deu({ ok: true })] }, depois: { [CIENTE]: [{ avisos: [] }] } }));
    ({ page, S } = t);
    const abrirQuadro = () => botao(page.locator('.k-rodape'), 'Ver a foto: Da Casa').click();
    await mostra(page.locator('.k-rodape'), ['Foto certa: Da Casa', 'Confira: molho à vista e pão tostado.'], 'o aviso já diz o que conferir');
    await abrirQuadro();
    let q = painel(page, aviso.titulo);
    await botao(q, 'Fechar').click();
    ok((await sumiu(q)) && !envios(S, CIENTE).length, '"Fechar" não responde o aviso');
    ok(await ate(() => botao(page.locator('.k-rodape'), 'Ver a foto: Da Casa').evaluate((el) => el === document.activeElement)), 'e o foco volta ao botão');
    await abrirQuadro();
    q = painel(page, aviso.titulo);
    await page.keyboard.press('Escape');
    ok(await sumiu(q), 'o Esc também fecha');
    await abrirQuadro();
    await botao(painel(page, aviso.titulo), 'Ciente').click();
    ok(await ate(() => vezes(S, CIENTE) === 1), 'o "Ciente" do quadro responde o aviso');
    ok(await ate(async () => !(await botao(page.locator('.k-rodape'), 'Ver a foto: Da Casa').count())), 'e ele sai do rodapé');
    ok(vezes(S, AVISOS_DO_KDS) > 0, 'os avisos são os do servidor');
    await fim(t, 'o aviso da foto certa');

    t = await noKds(W, servidor({ modulos: {}, avisos: [aviso], semFotos: true }), 'escuro');
    ({ page } = t);
    await botao(page.locator('.k-rodape'), 'Ver a foto: Da Casa').click();
    q = painel(page, aviso.titulo);
    await mostra(q, ['A foto não abriu agora. Confira pelo texto.', 'Confira: molho à vista e pão tostado.', 'Ciente'], 'a foto que não abre deixa o texto');
    await conferir(page, 'a foto que não abre, no KDS', q, '.k-medida');
    ok(!(await semContraste(page)).length, 'e o recado se lê no escuro');
    await fim(t, 'a foto que não abre');

    // o servidor da loja que não conhece este aviso não manda a foto: ele é um aviso comum
    t = await noKds(W, servidor({ modulos: {}, avisos: [{ ...aviso, ref: null }] }));
    ({ page } = t);
    ok((await botao(page.locator('.k-rodape'), 'Ciente').count()) === 1 && !(await page.getByRole('button', { name: /^Ver a foto/ }).count()), 'sem a foto, o aviso é o de sempre');
    await fim(t, 'o aviso sem a foto');
  });
}
