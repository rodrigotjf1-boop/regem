// Roteiro da tarefa da máquina sem o treino (SST-8, mig 642), contra o app buildado: "Nova tarefa" e a tarefa aberta, em Tarefas e no Painel.
// Cada resposta é a que o serviço devolveu num banco de teste (`tarefa-da-maquina-respostas.json`, gravada por
// `backend/src/modules/saude-trabalho/tarefa-da-maquina-pg.teste-spec.ts` com GRAVAR_RESPOSTAS=1; ERR-1919).
// - ao criar: a tarefa que nasceu sem dono mostra a frase do servidor e um "Passar para" por pessoa que pode; passar, deixar sem dono, ninguém
//   com o treino, a passagem que falha e a que o servidor recusa porque o treino mudou; a lista de trás já mostra a tarefa;
// - na tarefa aberta: o motivo, com e sem os botões (quem não pode mudar a tarefa só lê), e a edição recusada, que guarda o que foi digitado;
// - sem a peça ligada: a mesma criação, a mesma lista e a mesma edição de antes, sem uma palavra sobre treino;
// - o layout: a peça aberta em cada largura, com nomes compridos, sem vazar, sem espremer e com alvo de 44 px.
// `ROTEIRO_SO=aNova,aTarefaAberta`: só esses blocos (para acertar uma tela).
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { tokenFalso, umaLinha } from './comum.mjs';
import { ate, avisou, camposCortados, chega, esmagados, semAvisos, sumiu } from './medidas.mjs';
import { abertura, aparece, botao, campo, emCadaLargura, envios, levou, limpo, osNomes, rodarBlocos } from './saude-comum.mjs';
import { Recusa, servidor as servidorDaSaude } from './saude-trabalho-simulada.mjs';

const R = JSON.parse(readFileSync(new URL('./tarefa-da-maquina-respostas.json', import.meta.url), 'utf8'));
const pessoa = (cat, nome) => {
  const tudo = { ver: true, criar: true, editar: true };
  return tokenFalso({ cat, perfil: cat, nome, uni: null, perm: { meu_dia: tudo, checklist: tudo, dashboard: tudo } });
};
const PRESIDENTE = pessoa('presidente', 'Paula Exemplo');
const SUPERVISAO = pessoa('supervisao', 'Sol Exemplo');

const MOER = 'Moer a carne no moedor';
const daLista = (titulo) => R.lista.find((t) => t.titulo === titulo);
const SEM_DONO = daLista(MOER);
const COM_O_TEO = daLista('Moer a carne do jantar no moedor');
const DA_CHAPA = daLista('Limpar a chapa');
const NA_SERRA = daLista('Cortar a costela na serra de fita');
const [ANA, RAFAEL] = R['criada · duas pessoas no turno'].treino.quem;
const [TEO] = R.responsaveis;

const CRIAR = 'POST /tarefas-instancias/instanciar';
const mudar = (t) => `PATCH /tarefas-instancias/${t.id}`;
const NAO_PASSOU = 'Não consegui passar a tarefa agora. Tente de novo.';
const O_CAMINHO = 'Para dar a tarefa a alguém, ponha no turno quem tem o treino, em Escalas, ou anote o treino em Pessoas › Saúde e segurança.';

/** As rotas de Tarefas e do Painel. `criada` e `lista`: o nome da resposta gravada; a tarefa nova entra na lista quando é criada. */
function dasTarefas(S, metodo, caminho, corpo) {
  if (metodo === 'PATCH' && caminho.startsWith('/tarefas-instancias/')) {
    if (corpo.colaboradorResolvidoId === TEO.id && !S.semAPeca) throw new Recusa(R['recusa · sem o treino']);
    S.lista = structuredClone(R['lista · passadas']);
    return R.passada;
  }
  switch (`${metodo} ${caminho}`) {
    case 'GET /unidades': return R.unidades;
    case 'GET /setores': return R.setores;
    case 'GET /funcoes': return R.funcoes;
    case 'GET /tarefas-instancias/responsaveis': return R.responsaveis;
    case 'GET /tarefas-instancias/politica-foto': return R.foto;
    case 'GET /dashboard': return R.painel;
    case 'GET /dashboard/timeline': return R['painel · linha do tempo'];
    case 'GET /tarefas-instancias': return S.lista;
    case 'POST /tarefas': return R.definida;
    case CRIAR:
      S.lista = structuredClone(R[S.semAPeca ? 'sem a peça · lista' : 'lista']);
      return R[S.criada];
    default: return undefined;
  }
}
/** O servidor simulado da saúde, com as rotas destas telas por cima. */
function servidor({ lista = R.lista, ...campos } = {}) {
  const S = servidorDaSaude({ criada: 'criada · sem dono', ...campos });
  return Object.assign(S, { deOutraTela: dasTarefas, lista: structuredClone(lista) });
}
const antesDeCriar = R.lista.filter((t) => t.id !== SEM_DONO.id);

const TELAS = [
  ['Tarefas', '/meu-dia', 1280],
  ['Painel', '/painel', 375],
];
const peca = (page) => page.locator('[data-treino-da-maquina]');
const leituras = (S) => S.pedidos.filter((p) => p.startsWith('GET /tarefas-instancias?')).length;
const falaDoTreino = async (page) => /treino|Passar para/i.test(await page.locator('main').innerText());

/** Preenche "Nova tarefa" e toca em "Criar tarefa". */
async function criar(page, { titulo = MOER, quem = TEO.nome } = {}) {
  await botao(page, 'Nova tarefa').first().click();
  const f = page.locator('form').filter({ has: campo(page, 'Título da tarefa') });
  await campo(f, 'Título da tarefa').fill(titulo);
  await campo(f, 'Função').selectOption({ label: 'Chapeiro' });
  if (quem) await campo(f, 'Responsável (opcional)').selectOption({ label: quem });
  await botao(f, 'Criar tarefa').click();
  return f;
}
/** Abre uma tarefa da lista: a linha em Tarefas, o botão do cartão no Painel. `de`: com quem ela já tem de aparecer. */
async function abrirTarefa(page, titulo, de = '') {
  await page.getByRole('button').filter({ hasText: titulo }).filter({ hasText: de }).first().click();
  const m = page.locator('div.fixed').filter({ has: page.getByRole('heading', { name: titulo, exact: true }) });
  await aparece(m);
  return m;
}
const osBotoes = async (loc) => (await osNomes(loc.locator('button'))).join(' | ');

// ── as respostas gravadas ────────────────────────────────────────────────────────────────
async function asRespostas({ ok }) {
  const semOTreino = R.lista.map(({ treino, ...t }) => t);
  ok(isDeepStrictEqual(semOTreino, R['sem a peça · lista']), 'respostas: sem a peça, a lista é a mesma, sem o motivo');
  ok(!JSON.stringify([R['sem a peça · lista'], R['sem a peça · criada']]).includes('treino'), 'respostas: sem a peça, nada fala do treino');
  ok(R.lista.filter((t) => t.treino).length === 3 && SEM_DONO.treino && COM_O_TEO.treino && NA_SERRA.treino, 'respostas: três tarefas da lista esperam quem tem o treino');
}

// ── ao criar ────────────────────────────────────────────────────────────────────
async function aNova({ abrir, fim, ok }) {
  const { treino } = R['criada · sem dono'];
  for (const [onde, caminho, w] of TELAS) {
    const r = `${onde}, ao criar`;
    const a = await abrir(w, { S: servidor({ lista: antesDeCriar }), caminho });
    const { page, S } = a;
    const f = await criar(page);
    const t = await chega(peca(page), ['Tarefa criada, sem dono', treino.porque]);
    ok(t.ok && (await sumiu(f)), `${r}: no lugar do formulário, a frase do servidor — faltou ${t.faltam?.join(' | ')}`);
    ok((await osBotoes(peca(page))) === `Passar para ${ANA.nome} | Deixar sem dono`, `${r}: um botão para quem pode, e o de deixar como está`);
    ok(await ate(() => page.evaluate(() => document.activeElement?.textContent === 'Tarefa criada, sem dono')), `${r}: o foco vai para a frase`);
    const [enviada] = envios(S, CRIAR);
    ok(enviada?.corpo.tarefaDefId === R.definida.id && enviada.corpo.colaboradorResolvidoId === TEO.id && envios(S, CRIAR).length === 1, `${r}: a tarefa é criada uma vez, com quem foi escolhido`);
    ok((await ate(() => leituras(S) === 2)) && (await aparece(page.getByRole('button').filter({ hasText: MOER }))), `${r}: a lista de trás já mostra a tarefa`);
    await botao(peca(page), `Passar para ${ANA.nome}`).click();
    ok((await levou(S, mudar(R['criada · sem dono']), { colaboradorResolvidoId: ANA.id })) && (await avisou(page, `Tarefa passada para ${ANA.nome}.`)), `${r}: "Passar para" grava só a pessoa, e avisa`);
    ok((await sumiu(peca(page))) && (await ate(() => leituras(S) === 3)), `${r}: a pergunta fecha, e a lista é lida de novo`);
    await fim(r, a);
  }

  // deixar sem dono: nada muda na tarefa
  const b = await abrir(375, { S: servidor({ criada: 'criada · duas pessoas no turno' }) });
  await criar(b.page, { quem: null });
  await aparece(peca(b.page));
  ok((await osBotoes(peca(b.page))) === `Passar para ${ANA.nome} | Passar para ${RAFAEL.nome} | Deixar sem dono`, 'duas pessoas no turno: um botão para cada uma');
  ok(!('colaboradorResolvidoId' in envios(b.S, CRIAR)[0].corpo), 'em aberto: a criação não manda ninguém');
  await botao(peca(b.page), 'Deixar sem dono').click();
  ok((await sumiu(peca(b.page))) && !b.S.envios.some((e) => e.rota.startsWith('PATCH')), '"Deixar sem dono" fecha sem mudar a tarefa');
  await fim('deixar sem dono', b);

  // ninguém da loja tem o treino: a frase, o caminho e nenhum nome
  const c = await abrir(375, { S: servidor({ criada: 'criada · ninguém tem o treino' }) });
  await criar(c.page, { titulo: NA_SERRA.titulo });
  const semNinguem = await chega(peca(c.page), [R['criada · ninguém tem o treino'].treino.porque, O_CAMINHO]);
  ok(semNinguem.ok && (await osBotoes(peca(c.page))) === 'Deixar sem dono', `ninguém com o treino: o motivo e o caminho, sem nome nenhum — faltou ${semNinguem.faltam?.join(' | ')}`);
  await fim('ninguém com o treino', c);
}

// ── a passagem que não deu ────────────────────────────────────────────────────────────────
async function oQueFalha({ abrir, fim, ok }) {
  const rota = mudar(R['criada · sem dono']);
  const a = await abrir(375, { S: servidor({ falhas: [{ rota, status: 500 }] }) });
  const { page, S } = a;
  await criar(page);
  await aparece(peca(page));
  const passar = botao(peca(page), `Passar para ${ANA.nome}`);
  await passar.click();
  ok((await avisou(page, NAO_PASSOU)) && (await ate(() => passar.isEnabled())) && (await peca(page).isVisible()), 'a passagem que falhou: diz o que não deu, com a pergunta ainda na tela');
  await semAvisos(page);
  // o treino mudou enquanto a pessoa lia: vale o motivo de agora
  const agora = R['recusa · ninguém tem o treino'];
  S.falhas.push({ rota, status: agora.status, corpo: agora.corpo });
  await passar.click();
  const t = await chega(peca(page), [agora.corpo.message, O_CAMINHO]);
  ok(t.ok && (await ate(async () => (await osBotoes(peca(page))) === 'Deixar sem dono')), `o treino mudou no meio: a frase de agora no lugar da outra — faltou ${t.faltam?.join(' | ')}`);
  await fim('a passagem que não deu', a);

  // ao criar e ao editar, a falha de dentro do servidor não vai crua à tela
  const b = await abrir(375, { S: servidor({ falhas: [{ rota: CRIAR, status: 500 }, { rota: mudar(DA_CHAPA), status: 500 }] }) });
  const f = await criar(b.page);
  ok((await chega(f.getByRole('alert'), ['Não consegui salvar a tarefa agora. Tente de novo.'])).ok, 'ao criar, a falha diz o que não deu, com o formulário na tela');
  await botao(f, 'Cancelar').click();
  const m = await abrirTarefa(b.page, DA_CHAPA.titulo);
  await botao(m, 'Editar').click();
  await botao(m, 'Salvar').click();
  ok((await avisou(b.page, 'Não consegui salvar a tarefa agora. Tente de novo.')) && !(await peca(b.page).count()), 'ao editar, também, e nada se diz do treino');
  await fim('as falhas de dentro', b);
}

// ── a tarefa aberta ─────────────────────────────────────────────────────────────────
async function aTarefaAberta({ abrir, fim, ok }) {
  for (const [onde, caminho, w] of TELAS) {
    const r = `${onde}, a tarefa aberta`;
    const a = await abrir(w, { S: servidor(), caminho });
    const { page, S } = a;
    const m = await abrirTarefa(page, MOER);
    const t = await chega(peca(m), ['Esta tarefa está sem dono', SEM_DONO.treino.porque]);
    ok(t.ok && (await osBotoes(peca(m))) === `Passar para ${ANA.nome}`, `${r}: o motivo e a quem dá para passar — faltou ${t.faltam?.join(' | ')}`);
    await botao(m, `Passar para ${ANA.nome}`).click();
    ok((await levou(S, mudar(SEM_DONO), { colaboradorResolvidoId: ANA.id })) && (await sumiu(m)) && (await ate(() => leituras(S) === 2)), `${r}: passa, fecha e lê a lista de novo`);
    const passada = await abrirTarefa(page, MOER, ANA.nome);
    ok(!(await peca(passada).count()) && (await chega(passada, [ANA.nome])).ok, `${r}: já com ${ANA.nome}, nada mais a dizer`);
    await fim(r, a);
  }

  // quem está com ela sem o treino, a que ninguém pode fazer, e a que não é de máquina
  const b = await abrir(1280, { S: servidor() });
  const comOTeo = await abrirTarefa(b.page, COM_O_TEO.titulo);
  ok((await chega(peca(comOTeo), ['Quem está com ela não tem o treino em dia', COM_O_TEO.treino.porque])).ok, 'com quem não tem o treino: diz quem é e quem pode');
  await b.page.mouse.click(5, 5);
  await sumiu(comOTeo);
  const daSerra = await abrirTarefa(b.page, NA_SERRA.titulo);
  ok((await chega(peca(daSerra), [NA_SERRA.treino.porque, O_CAMINHO])).ok && !(await peca(daSerra).locator('button').count()), 'a que ninguém pode fazer: o motivo e o caminho');
  await b.page.mouse.click(5, 5);
  await sumiu(daSerra);
  ok(!(await peca(await abrirTarefa(b.page, DA_CHAPA.titulo)).count()), 'a que não é de máquina: a tarefa de sempre');
  await fim('as outras tarefas', b);

  // a supervisão não muda a tarefa que o gerente criou: lê o motivo, e só
  const c = await abrir(375, { S: servidor(), token: SUPERVISAO });
  const dela = await abrirTarefa(c.page, MOER);
  ok((await chega(peca(dela), [SEM_DONO.treino.porque])).ok && !(await peca(dela).locator('button').count()) && !(await botao(dela, 'Editar').count()), 'quem não pode mudar a tarefa: só o motivo');
  await fim('a supervisão', c);
}

// ── a edição recusada ─────────────────────────────────────────────────────────────────
async function aEdicao({ abrir, fim, ok }) {
  const recusa = R['recusa · sem o treino'].corpo;
  const a = await abrir(375, { S: servidor() });
  const { page, S } = a;
  const m = await abrirTarefa(page, MOER);
  await botao(m, 'Editar').click();
  await campo(m, 'Horário inicial').fill('11:00');
  await campo(m, 'Responsável').selectOption({ label: TEO.nome });
  await botao(m, 'Salvar').click();
  const t = await chega(m.getByRole('alert'), ['A tarefa não mudou', recusa.message]);
  ok(t.ok && (await osBotoes(peca(m))) === `Passar para ${ANA.nome}`, `a edição recusada: por quê, e a quem dá para passar — faltou ${t.faltam?.join(' | ')}`);
  ok((await campo(m, 'Horário inicial').inputValue()) === '11:00' && (await campo(m, 'Responsável').inputValue()) === TEO.id, 'a edição recusada: o que foi digitado continua no formulário');
  await campo(m, 'Responsável').selectOption('');
  ok(await sumiu(peca(m)), 'escolher outra pessoa tira o aviso da tela');
  await campo(m, 'Responsável').selectOption({ label: TEO.nome });
  await botao(m, 'Salvar').click();
  await aparece(peca(m));
  await botao(m, `Passar para ${ANA.nome}`).click();
  const inteira = { titulo: MOER, horario: '11:00', horarioFim: null, prioridade: null, setorId: null, funcaoId: SEM_DONO.funcaoId, colaboradorResolvidoId: ANA.id };
  ok((await levou(S, mudar(SEM_DONO), inteira)) && (await sumiu(m)), '"Passar para" salva a mesma edição com quem tem o treino');
  // quem ficou com ela é de outra função, e o campo diz o nome
  const depois = await abrirTarefa(page, MOER, ANA.nome);
  await botao(depois, 'Editar').click();
  ok(await ate(async () => (await campo(depois, 'Responsável').locator('option:checked').textContent()) === ANA.nome), 'ao editar de novo, o responsável aparece pelo nome, mesmo de outra função');
  await fim('a edição recusada', a);
}

// ── sem a peça ligada ─────────────────────────────────────────────────────────────────
async function semAPeca({ abrir, fim, ok }) {
  for (const [onde, caminho, w] of TELAS) {
    const r = `sem a peça, ${onde}`;
    const S = servidor({ semAPeca: true, ligada: false, criada: 'sem a peça · criada', lista: R['sem a peça · lista'] });
    const a = await abrir(w, { S, caminho });
    const { page } = a;
    const f = await criar(page);
    ok((await sumiu(f)) && (await ate(() => leituras(S) === 2)), `${r}: a tarefa é criada e o formulário fecha na hora, com uma leitura da lista`);
    ok(envios(S, CRIAR)[0]?.corpo.colaboradorResolvidoId === TEO.id && !S.envios.some((e) => e.rota.startsWith('PATCH')), `${r}: fica com quem foi escolhido`);
    const m = await abrirTarefa(page, MOER);
    const botoes = (await osBotoes(m)).split(' | ').map(limpo).join(' | ');
    ok(botoes === 'Concluída | Parcial | Não concluída | Editar | Excluir' && !(await peca(page).count()), `${r}: a tarefa aberta tem só os botões de sempre (${botoes})`);
    await botao(m, 'Editar').click();
    await campo(m, 'Responsável').selectOption({ label: TEO.nome });
    await botao(m, 'Salvar').click();
    ok((await avisou(page, 'Tarefa atualizada.')) && (await sumiu(m)), `${r}: a edição salva como antes`);
    ok(!(await falaDoTreino(page)), `${r}: nenhuma palavra sobre treino na tela`);
    await fim(r, a);
  }

  // o motivo que chega fora do formato some, e a tela das tarefas continua (ERR-2062)
  const torta = structuredClone(R.lista).map((t) => (t.treino ? { ...t, treino: t.id === SEM_DONO.id ? { porque: 3 } : 'x' } : t));
  const b = await abrir(375, { S: servidor({ lista: torta }) });
  const m = await abrirTarefa(b.page, MOER);
  ok(!(await peca(m).count()) && (await botao(m, 'Editar').isVisible()), 'o motivo fora do formato: a tarefa abre sem ele');
  await fim('fora do formato', b);
}

// ── o layout ────────────────────────────────────────────────────────────────────
/** Dentro da peça: nada passa da janela, nada vaza da caixa, e todo botão tem 44 px. A tabela de Tarefas, atrás, não é desta tela. */
const medirDentro = (loc) =>
  loc.evaluate((raiz) => {
    const achados = [];
    for (const el of [raiz, ...raiz.querySelectorAll('*')]) {
      if (!el.getClientRects().length || el.classList.contains('sr-only') || getComputedStyle(el).display === 'inline') continue;
      const r = el.getBoundingClientRect();
      const nome = `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}"`;
      if (r.width > 1 && (r.right > window.innerWidth + 1 || r.left < -1)) achados.push(`passa ${nome}`);
      if (!/^(INPUT|SELECT|OPTION)$/.test(el.tagName) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) achados.push(`vaza ${nome} ${el.scrollWidth}>${el.clientWidth}`);
      if (el.tagName === 'BUTTON' && r.height < 44) achados.push(`baixo ${nome} ${Math.round(r.height)}`);
    }
    return [...new Set(achados)];
  });
const COMPRIDOS = {
  [`"nome":"${ANA.nome}"`]: '"nome":"Maria Antonieta Albuquerque Vasconcelos"',
  [`"nome":"${RAFAEL.nome}"`]: '"nome":"Constantinopolitano Wanderley"',
  [`turno: ${ANA.nome}`]: 'turno: Maria Antonieta Albuquerque Vasconcelos',
};

async function oLayout({ abrir, fim, ok, foto, larguras }) {
  const inteira = async (page, loc, seletor, r) => {
    let achados = ['não abriu'];
    await ate(async () => {
      if (!(await loc.isVisible())) return false;
      achados = [...(await medirDentro(loc)), ...(await esmagados(page, seletor)), ...(await camposCortados(page, seletor))];
      return !achados.length;
    }, 4000);
    ok(!achados.length, `${r}: aberta e inteira (${umaLinha(achados.join('; '), 420)})`);
  };
  const guardar = (page, w, nome) => [375, 1280].includes(w) && page.screenshot({ path: foto(`${nome}-${w}.png`) }).catch(() => {});
  await emCadaLargura(ok, larguras, async (w) => {
    for (const [como, trocas] of [['', {}], [', nomes compridos', COMPRIDOS]]) {
      const S = servidor({ criada: 'criada · duas pessoas no turno', trocas });
      const a = await abrir(w, { S });
      const { page } = a;
      await criar(page);
      await aparece(peca(page));
      await inteira(page, peca(page), '[data-treino-da-maquina]', `${w}px ao criar${como}`);
      if (!como) await guardar(page, w, 'ao-criar');
      await botao(page, 'Deixar sem dono').click();
      await sumiu(peca(page));

      const m = await abrirTarefa(page, MOER);
      await inteira(page, m, 'div.fixed', `${w}px a tarefa aberta${como}`);
      if (!como) await guardar(page, w, 'aberta');
      await botao(m, 'Editar').click();
      await campo(m, 'Responsável').selectOption({ label: TEO.nome });
      await botao(m, 'Salvar').click();
      await peca(m).scrollIntoViewIfNeeded();
      await inteira(page, peca(m), '[data-treino-da-maquina]', `${w}px a edição recusada${como}`);
      if (!como) await guardar(page, w, 'recusada');
      await fim(`${w}px${como}`, a);
    }
  });
}

export default async function roteiroDaTarefaDaMaquina({ nav, base, ok, foto, larguras }) {
  const { abrir, fim } = abertura({ nav, base, ok }, { servidor, caminho: '/meu-dia', espera: 'main' });
  const comToken = (w, o = {}) => abrir(w, { token: PRESIDENTE, ...o });
  await rodarBlocos([asRespostas, aNova, oQueFalha, aTarefaAberta, aEdicao, semAPeca, oLayout], { abrir: comToken, fim, ok, foto, larguras });
}
