// O SERVIDOR SIMULADO e o palco dos roteiros das regras do salão (`regras-do-salao.mjs`, as telas; `aviso-da-conta.mjs`, o aviso na hora de
// lançar; `treino-da-equipe.mjs`, as aulas, o curso, os recados e o som; migs 649, 658 e 663 — `mockups/regem-salao-e-treino.html`).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `regras-do-salao-respostas.json` e `treino-equipe-respostas.json` guardam o que a API devolveu num banco de
// teste, gravado pelas `salao-roteiro-pg.spec.ts` e `treino-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprovam se um campo mudar (V47,
// ERR-1919). A leitura tem a resposta de sempre; cada GRAVAÇÃO só responde o que a parte do roteiro preparou: uma que ninguém espera reprova.
// Nomes e números são inventados.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, provas } from './cozinha.mjs';
import { ate, conferencias, dormir, painel, PAINEIS, relogioEm, valoresPartidos } from './medidas.mjs';

export const R = JSON.parse(readFileSync(new URL('./regras-do-salao-respostas.json', import.meta.url), 'utf8'));
/** As respostas das aulas de 2 minutos. */
export const T = JSON.parse(readFileSync(new URL('./treino-equipe-respostas.json', import.meta.url), 'utf8'));
/** As respostas gravadas cujo nome começa assim, na ordem em que foram gravadas. */
const gravadas = (comeco) => Object.entries(R).filter(([nome]) => nome.startsWith(comeco)).map(([, r]) => r);
/** O instante em que a spec gravou: 19/01/2027, 10:40 em São Paulo. */
const AGORA = Date.parse('2027-01-19T13:40:00Z');

export const [CENTRO, NORTE] = R['aba · sem show'].lojas;
export const FOTO_NOVA = 'https://midia.exemplo.com/regem/placa-nova.jpg';

const BASE = '/regras-do-salao';
export const ABA = `GET ${BASE}`;
export const RESPOSTAS = `POST ${BASE}/respostas`;
export const PLACA = `GET ${BASE}/placas/:placa`;
export const ARTE = `GET ${BASE}/placas/:placa/arte.pdf`;
export const POR_FOTO = `POST ${BASE}/placas/:placa/foto`;
export const FICOU_VELHA = `POST ${BASE}/fotos/:id/velha`;
export const TIRAR_FOTO = `POST ${BASE}/fotos/:id/tirar`;
export const MARCAR = `POST ${BASE}/noites`;
export const NOITE = `GET ${BASE}/noites/:id`;
export const MUDAR = `POST ${BASE}/noites/:id`;
export const NA_PORTA = `POST ${BASE}/noites/:id/na-porta`;
export const DESMARCAR = `POST ${BASE}/noites/:id/desmarcar`;
export const PESSOA = `GET ${BASE}/pessoas/:id`;
export const CURSO = `POST ${BASE}/pessoas/:id/curso`;
export const DESFAZER_CURSO = `POST ${BASE}/cursos/:id/desfazer`;
export const COBRANCAS = `GET ${BASE}/cobrancas`;
export const DECIDIR = `POST ${BASE}/cobrancas`;
export const DESFAZER_DECISAO = `POST ${BASE}/cobrancas/:id/desfazer`;
export const ITENS = `POST ${BASE}/itens`;
export const AJUSTES = `GET ${BASE}/ajustes`;
export const SALVAR = `POST ${BASE}/ajustes`;
export const ENVIAR_ARQUIVO = 'POST /midia/upload';
export const CARDAPIO = 'GET /produtos';
export const AVISO = 'GET /aviso-da-conta';
export const LANCAR = 'POST /vendas/comandas/:id/itens';
export const VENDER = 'POST /vendas/balcao';
// o curso que a lei pede, os recados a um colega e o som
export const O_CURSO = `GET ${BASE}/curso`;
export const LER_CERTIFICADO = `POST ${BASE}/curso/ler`;
export const AVISAR = `POST ${BASE}/pessoas/:id/avisar`;
export const PREPARAR = `POST ${BASE}/recados`;
export const ENVIAR = `POST ${BASE}/recados/:id/enviar`;
export const PERGUNTAR = `POST ${BASE}/cobrancas/perguntar`;
export const RECADOS_PARA_MIM = `GET ${BASE}/para-mim`;
export const VI = `POST ${BASE}/para-mim/:id/vi`;
export const RECLAMOU = `POST ${BASE}/sons`;
export const BAIXEI = `POST ${BASE}/sons/:id/baixou`;
export const DESFAZER_SOM = `POST ${BASE}/sons/:id/desfazer`;
// as aulas de 2 minutos
const TREINO = '/treino-equipe';
export const AULAS = `GET ${TREINO}`;
export const PROCEDIMENTOS = `GET ${TREINO}/procedimentos`;
export const AULA = `GET ${TREINO}/aulas/:id`;
export const NOVA_AULA = `POST ${TREINO}/aulas`;
export const MUDAR_TEXTO = `POST ${TREINO}/aulas/:id/texto`;
export const ESCREVER = `POST ${TREINO}/aulas/:id/escrever`;
export const MANDAR_AULA = `POST ${TREINO}/aulas/:id/mandar`;
export const LEMBRAR = `POST ${TREINO}/aulas/:id/lembrar`;
export const TIRAR_AULA = `POST ${TREINO}/aulas/:id/tirar`;
export const AJUSTES_DO_TREINO = `GET ${TREINO}/ajustes`;
export const SALVAR_TREINO = `POST ${TREINO}/ajustes`;
export const AULAS_PARA_MIM = `GET ${TREINO}/para-mim`;
export const RESPONDER = `POST ${TREINO}/para-mim/responder`;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
/** Um arquivo de verdade para baixar: o que importa aqui é o pedido e o nome. */
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

/** A gaveta gravada desta placa nesta loja; a da loja com nomes compridos tem a mesma placa, e quem a quer a põe em `S.placas`. */
const placaDe = (S, placa, lojaId) => S.placas[placa] ?? gravadas('placa · ').find((p) => p.placa === placa && p.lojaId === lojaId);
/** O curso de uma pessoa da lista dos treinos: os campos que a gaveta dela tem são os da lista. */
const pessoaDoCurso = (S, id) => {
  const p = S.curso.pessoas.find((x) => x.id === id);
  return p && { id, nome: p.nome, funcao: p.funcao, curso: p.curso, situacao: p.situacao, podeGravar: S.curso.podeGravar };
};
/** As aulas da lista, cada uma como a gaveta a recebe. */
const AS_AULAS = Object.fromEntries(['pedir', 'refazer', 'noar', 'feita', 'nova', 'nomes compridos'].map((nome) => [T[`aula · ${nome}`].id, T[`aula · ${nome}`]]));

// ── As telas de vender: o cardápio, uma comanda, uma mesa e o caixa aberto ──
export const DO_AVISO = R['aviso · os itens'];
export const [COMANDA, MESA] = ['c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002'];
export const NO_CARDAPIO = [
  [DO_AVISO.costela, 'Costela no bafo', 89], [DO_AVISO.couvert, 'Couvert artístico', 12], [DO_AVISO.minima, 'Consumação mínima', 60], [DO_AVISO.multa, 'Multa por comanda perdida', 50],
].map(([id, nome, precoVenda]) => ({ id, nome, precoVenda, codigo: nome.slice(0, 3).toUpperCase(), categoriaId: 'c1', tipo: 'simples', ativo: true, disponivelBalcao: true, imagemRef: null }));
const comanda = { id: COMANDA, mesa: '7', cliente: null, identificador: null, total: 89, itens: [{ id: 'i1', descricao: 'Costela no bafo', quantidade: '1', precoUnitario: '89.00' }] };

/** O que cada leitura responde quando a parte não pede outra coisa. As gravações não têm resposta de sempre. */
const DE_SEMPRE = {
  [ABA]: (S) => S.aba,
  [PLACA]: (S, { placa, consulta }) => placaDe(S, placa, consulta.get('lojaId')),
  [ARTE]: () => PDF,
  [NOITE]: (S, { id }) => S.noites[id] ?? gravadas('noite · ').find((n) => n.id === id),
  [PESSOA]: (S, { id }) => S.pessoas[id] ?? pessoaDoCurso(S, id) ?? gravadas('pessoa · ').find((p) => p.id === id),
  [COBRANCAS]: (S) => S.cobrancas,
  [AJUSTES]: (S, { consulta }) => S.ajustes[consulta.get('lojaId')],
  [ENVIAR_ARQUIVO]: () => ({ url: FOTO_NOVA, path: 'regem/placa-nova.jpg', mime: 'image/jpeg', tamanho: 1 }),
  [CARDAPIO]: (S) => S.cardapio,
  [AVISO]: (S) => S.aviso,
  [LANCAR]: () => ({ id: 'i2' }),
  [VENDER]: () => ({ comandaId: 'cmd-1', senha: 31, senhaPrefixo: 'B', total: 89, taxaServicoPct: 0 }),
  [O_CURSO]: (S) => S.curso,
  [RECADOS_PARA_MIM]: (S) => S.recados,
  [AULAS]: (S) => S.treinos,
  [PROCEDIMENTOS]: (S, { consulta }) => S.procedimentos[consulta.get('lojaId')],
  [AULA]: (S, { id }) => S.aulas[id] ?? AS_AULAS[id],
  [AJUSTES_DO_TREINO]: (S, { consulta }) => S.ajustesDoTreino[consulta.get('lojaId')],
  [AULAS_PARA_MIM]: (S) => S.aulasParaMim,
};
/** O resto do app, que tem os roteiros dele: só o que cada tela precisa para abrir. */
const DO_APP = {
  'GET /modulos/meus': (S) => ({ ...(S.ligado ? { regras_do_salao: true } : {}), ...(S.treino ? { treino_equipe: true } : {}), mesas: S.comMesas }),
  'GET /checklists/sugestoes': () => ({ sugestoes: [] }),
  'GET /documentos/sugestoes': () => ({ sugestoes: [] }),
  'GET /produtos/categorias': () => [{ id: 'c1', nome: 'Cardápio', parentId: null, ordem: 1 }],
  'GET /produtos/:id': (S, { id }) => ({ ...S.cardapio.find((p) => p.id === id), variacoes: [], complementos: [] }),
  'GET /vendas/comandas': () => [{ id: COMANDA, mesa: '7', cliente: null, itens: 1, total: 89 }],
  'GET /vendas/comandas/:id': () => comanda,
  'GET /vendas/mesas': () => [{ id: MESA, numero: '7', modo: 'mesa', comandas: 1, total: 89 }],
  'GET /vendas/mesas/:id': () => ({ id: MESA, numero: '7', modo: 'mesa', comandas: [comanda] }),
  'GET /financeiro/formas-pagamento': () => [{ id: 'f1', nome: 'Dinheiro', tipo: 'dinheiro', ativo: true }, { id: 'f2', nome: 'Pix', tipo: 'pix', ativo: true }],
  'GET /financeiro/caixa': () => ({ id: 'cx-1', status: 'aberta', origem: 'pdv', turnoNumero: 3, abertaEm: new Date(AGORA - 3_600_000).toISOString(), operadorNome: 'Helena Prado', horasAberto: 1 }),
  'GET /financeiro/caixa/pendencias': () => ({ total: 0, pedidos: [] }),
  'GET /tef/config': () => ({ ativo: false }),
  'GET /delivery/totem/aguardando-pagamento': () => ({ ativo: false, pedidos: [] }),
  'GET /colaborador/me/prefs': () => ({}),
  'GET /cardapio/config': () => ({}),
};

const VE_E_MUDA = { ver: true, criar: true, editar: true, excluir: true };
const PERM = { checklist: VE_E_MUDA, pdv: VE_E_MUDA, mesas: VE_E_MUDA, financeiro: VE_E_MUDA };
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: CENTRO.id, perm: PERM },
  /** Quem faz a aula e lê o recado: vê Tarefas e o Mural. */
  equipe: { cat: 'execucao', perfil: 'execucao', nome: 'Téo Ramos', uni: CENTRO.id, perm: { meu_dia: VE_E_MUDA, mural: VE_E_MUDA } },
};

/** Uma resposta gravada, dada com sucesso. */
export const deu = (nome) => ({ status: 200, corpo: R[nome] });

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  /** As regras do salão estão ligadas para a empresa? E as aulas de 2 minutos? */
  ligado: true,
  treino: false,
  aba: R['aba · sem show'],
  /** As gavetas que não são as de sempre: pelo nome da placa, pelo id da noite e pelo da pessoa. */
  placas: {},
  noites: {},
  pessoas: {},
  cobrancas: R['cobranças · presidente'],
  ajustes: { [CENTRO.id]: R['ajustes · centro'], [NORTE.id]: R['ajustes · norte'] },
  curso: R['curso · presidente'],
  recados: R['para mim · nada'],
  treinos: T['aba · presidente'],
  /** As gavetas das aulas que não são as de sempre, pelo id. */
  aulas: {},
  procedimentos: { [CENTRO.id]: T['procedimentos · um com aula'], [NORTE.id]: T['procedimentos · nenhum'] },
  ajustesDoTreino: { [CENTRO.id]: T['ajustes · centro'], [NORTE.id]: T['ajustes · norte'] },
  aulasParaMim: T['para mim · nada'],
  cardapio: NO_CARDAPIO,
  aviso: R['aviso · ligado'],
  comMesas: false,
  /** Cada chamada que chegou, com `:id` e `:placa` no lugar deles; a leitura, com a consulta. */
  pedidos: [],
  /** Cada envio que chegou: a rota, o id (ou a placa) do caminho e o corpo campo a campo. */
  envios: [],
  /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
  desconhecidos: [],
  /** rota → as respostas das próximas chamadas: `{ status, corpo }` gravada, ou 'queda' (a resposta se perde). */
  proximas: {},
  /** rota → o que muda neste servidor a cada chamada que dá certo. */
  depois: {},
  /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
  portoes: {},
  ...mudou,
});
/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}
/** Os corpos mandados nesta rota, na ordem. */
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** De quem era o caminho do último envio desta rota: a foto, a noite, a pessoa ou a placa. */
export const deQuem = (S, rota) => S.envios.findLast((e) => e.rota === rota)?.alvo;
export const vezes = (S, rota) => S.pedidos.filter((r) => r === rota || r.startsWith(`${rota}?`)).length;

async function atender(route, S) {
  const req = route.request();
  const metodo = req.method();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const id = p.match(UUID)?.[0] ?? null;
  const placa = new RegExp(`^${BASE}/placas/([a-z]+)`).exec(p)?.[1] ?? null;
  const rota = `${metodo} ${p.replace(UUID, ':id').replace(/\/placas\/[a-z]+/, '/placas/:placa')}`;
  const deSempre = DE_SEMPRE[rota] ?? DO_APP[rota];
  const preparada = (S.proximas[rota] ?? []).length > 0;
  if (!deSempre && !preparada) {
    // Uma gravação que a parte não espera também não pode passar calada.
    if (p.startsWith(BASE) || p.startsWith(TREINO) || metodo !== 'GET') S.desconhecidos.push(rota);
    return responder(route, metodo === 'GET' ? [] : {});
  }

  S.pedidos.push(`${rota}${metodo === 'GET' ? u.search : ''}`);
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, alvo: id ?? placa, corpo });
  // A resposta é decidida na chegada: a que ficou presa volta como era, também depois de uma leitura mais nova.
  const proxima = S.proximas[rota]?.shift();
  if (!proxima || proxima.status < 400) Object.assign(S, S.depois[rota]?.shift());
  const resposta = proxima ?? { status: 200, corpo: deSempre(S, { id, placa, corpo, consulta: u.searchParams }) };
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (resposta === 'queda') return route.abort('connectionreset');
  if (resposta.corpo === undefined || resposta.corpo === null) {
    S.desconhecidos.push(`${rota}: nada gravado para ${umaLinha(JSON.stringify(corpo ?? u.search), 200)}`);
    return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
  }
  if (Buffer.isBuffer(resposta.corpo)) return route.fulfill({ status: 200, contentType: 'application/pdf', body: resposta.corpo });
  return responder(route, resposta.corpo, resposta.status);
}

/** Abrir a tela, os painéis, a foto e o fim de cada parte. `arquivo`: o roteiro que usa o palco, para dizer a linha em que ele parou. */
export function palco({ nav, base, ok, foto, arquivo }) {
  const { conferir: medida, esc } = conferencias(ok);
  const p = provas(ok);
  const alturaDe = (w) => (w < 700 ? 820 : 900);

  /** `aparelho`: o que já está guardado no navegador antes de abrir (o caixa deste computador). */
  async function abrir(w, { S = servidor(), caminho = '/docs?aba=salao', espera = '#salao-titulo', aparelho = {} } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900, acceptDownloads: true });
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript(
      (guardados) => {
        for (const [chave, valor] of Object.entries(guardados)) if (!localStorage.getItem(chave)) localStorage.setItem(chave, valor);
      },
      { regen_token: tokenFalso(PESSOAS[S.quem]), ...aparelho },
    );
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    // O que a tela diz no console só interessa quando ela não abre.
    const noConsole = [];
    page.on('console', (m) => m.type() === 'error' && noConsole.push(m.text()));
    await page.route('**/socket.io/**', (r) => r.abort());
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await page.goto(base + caminho);
    await page
      .locator(espera)
      .first()
      .waitFor({ state: 'visible', timeout: 20000 })
      .catch(async (e) => {
        const naTela = umaLinha(await page.locator('body').innerText().catch(() => ''), 300);
        const motivos = umaLinha([...erros, ...S.desconhecidos, ...noConsole].join(' | '), 600);
        throw new Error(`a tela não abriu (${caminho}, em ${w} px, esperando ${espera}). Na tela: ${naTela || 'nada'}. Erros: ${motivos || 'nenhum'}.`, { cause: e });
      });
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 400)})` : ''}`);
    await page.close();
    await ctx.close();
  }
  /** Uma parte do roteiro: a que para é uma falha, e as outras seguem. */
  async function parte(fazer) {
    try {
      await fazer();
    } catch (e) {
      const linha = new RegExp(`${arquivo}\\.mjs:(\\d+)`).exec(String(e?.stack))?.[1];
      ok(false, `a parte parou${linha ? ` na linha ${linha}` : ''}: ${umaLinha(e?.message, 900)}`);
      for (const ctx of nav.contexts()) await ctx.close().catch(() => {});
    }
  }
  /** A peça aberta e inteira, e nenhum valor em reais partido em duas linhas. */
  async function conferir(page, rotulo, peca, sel = PAINEIS) {
    await medida(page, rotulo, peca, sel);
    let partidos = [];
    await ate(async () => !(partidos = await valoresPartidos(page, sel)).length, 2000);
    ok(!partidos.length, `${rotulo}: nenhum valor partido${partidos.length ? ` (${umaLinha(partidos.join('; '), 300)})` : ''}`);
  }
  /** Toca no botão, espera o painel com os trechos e mede com ele aberto. */
  async function abrirPainel(page, alvo, nome, rotulo, trechos = [], qual = painel) {
    await tocar(alvo);
    const g = qual(page, nome);
    await p.mostra(g, trechos, `${rotulo}: o que está escrito`);
    await conferir(page, rotulo, g);
    return g;
  }
  /** A foto da tela, no estreito e no largo; `altura` para o que rola. */
  async function tirar(page, w, nome, altura) {
    if (![375, 1280].includes(w)) return;
    if (altura) await page.setViewportSize({ width: w, height: altura });
    await dormir(350); // a peça termina de entrar
    await page.screenshot({ path: foto(`${nome}-${w}.png`) });
    if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
  }
  return { abrir, fim, parte, abrirPainel, tirar, conferir, esc, ...p };
}

/** No celular, a barra de baixo fica por cima do fim da página: a peça vem para o meio, como a pessoa faz, e só então o toque. */
export async function tocar(loc) {
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await loc.click();
}
