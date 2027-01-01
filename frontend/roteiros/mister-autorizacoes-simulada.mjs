// O SERVIDOR SIMULADO do roteiro `mister-autorizacoes.mjs`: Mister › Autorizações (AG12, fases SQ1 e SQ2, mig 651 —
// `mockups/regem-mister-autorizacoes.html`).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `mister-autorizacoes-respostas.json` guarda o que os serviços devolveram num banco de teste, gravado e conferido
// pela `autorizacoes-pg.spec.ts` (GRAVAR_RESPOSTAS=1; V47, ERR-1919). Cada gravação só é aceita com o corpo que a porta lê e, quando pede o PIN, com
// a impressão da frase que a tela mostrou. O que muda na tela depois dela é o que a parte do roteiro disser. Nomes e números são inventados.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { chaves, igual } from './medidas.mjs';

export const R = JSON.parse(readFileSync(new URL('./mister-autorizacoes-respostas.json', import.meta.url), 'utf8'));
/** Meio minuto depois da última leitura gravada: a tela só mostra o que chega, e o relógio do navegador acompanha. */
export const AGORA = Math.max(...Object.keys(R).filter((k) => k.startsWith('tela')).map((k) => Date.parse(R[k].lidoEm))) + 30_000;
export const PIN = '482615';
export const [CENTRO, VILA] = R['tela · presidente'].lojas;

const BASE = '/mister/autorizacoes';
export const LER = `GET ${BASE}`;
export const DAR = `GET ${BASE}/dar`;
export const FRASE = `GET ${BASE}/frase`;
export const SOZINHO = `GET ${BASE}/sozinho`;
export const UMA = `GET ${BASE}/:id`;
export const AJUSTES = `GET ${BASE}/ajustes`;
export const SALVAR = `PATCH ${BASE}/ajustes`;
export const ASSINAR = `POST ${BASE}`;
export const PARAR = `POST ${BASE}/:id/parar`;
export const PARAR_TODAS = `POST ${BASE}/parar-todas`;
export const DESTA = `POST ${BASE}/:id/nao-desta-vez`;
export const NAO_ERA = `POST ${BASE}/usos/:id/nao-era`;
export const PEDIR = `POST ${BASE}/pedir`;
export const AGORA_NAO = `POST ${BASE}/agora-nao`;
export const DO_ATENDIMENTO = 'PUT /atendimento/ajustes';
const rotaDe = (metodo, p) => `${metodo} ${p.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/, ':id')}`;

export const PESSOAS = {
  presidente: tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Ana Souza', sub: 'c1', colaboradorId: 'c1', perm: { delivery: true } }),
  gerente: tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Carlos Lima', sub: 'c2', colaboradorId: 'c2', uni: VILA.id, perm: { delivery: true } }),
};

/** As autorizações do desenho, pelo nome da resposta gravada. */
export const ID = Object.fromEntries(['valendo', 'parou sozinha', 'acaba logo', 'a próxima vez', 'parada', 'venceu', 'mudou o limite', 'boleto'].map((nome) => [nome, R[`gaveta · ${nome}`].id]));
const doNome = (nome) => ({ autorizacaoId: ID[nome], versao: R[`gaveta · ${nome}`].versao });
const nova = (o) => ({ acao: 'nova', tipo: 'teste', limite: 3, dias: 90, ...o });
const DUAS = R['dar · presidente'].todasAsLojas.ids;
/** O boleto por foto é de outra empresa de teste: a que já o usava antes das autorizações. */
export const DO_BOLETO = { acao: 'nova', tipo: 'boleto', lojas: R['dar · o boleto espera'].todasAsLojas.ids, limite: 10, valor: 200_000, dias: 90 };
/** A escolha que cada frase gravada responde. */
const FRASES = [
  ['nova, nas duas', nova({ lojas: DUAS })], ['nova, nas duas, até 5', nova({ lojas: DUAS, limite: 5 })], ['nova, nas duas, até 5 por 30 dias', nova({ lojas: DUAS, limite: 5, dias: 30 })],
  ['nova, numa loja', nova({ lojas: [CENTRO.id] })], ['a que o gerente pediu', nova({ tipo: 'impressao', lojas: [VILA.id], limite: 2 })],
  ['mudar', { acao: 'mudar', ...doNome('valendo'), limite: 5, dias: 90 }], ['mudar para 2', { acao: 'mudar', ...doNome('valendo'), limite: 2, dias: 90 }],
  ['renovar', { acao: 'renovar', ...doNome('acaba logo') }], ['voltar', { acao: 'voltar', ...doNome('parou sozinha') }],
  ['boleto', DO_BOLETO], ['boleto, até R$ 500 cada', { ...DO_BOLETO, valor: 50_000 }],
  ['boleto, mudar', { acao: 'mudar', ...doNome('boleto'), limite: 10, valor: 200_000, dias: 90 }], ['boleto, mudar o valor', { acao: 'mudar', ...doNome('boleto'), limite: 10, valor: 50_000, dias: 90 }],
];
const fraseDe = (escolha) => FRASES.find(([, e]) => igual(e, escolha))?.[0];
/** O que o servidor responde a quem assina cada uma. */
const ASSINADAS = { 'nova, nas duas': 'assinou', 'nova, numa loja': 'assinou', 'a que o gerente pediu': 'assinou', 'mudar para 2': 'mudou o limite', renovar: 'renovou', voltar: 'renovou', boleto: 'assinou', 'boleto, até R$ 500 cada': 'assinou', 'boleto, mudar o valor': 'assinou' };

/** A falha de dentro, como o servidor a manda: com o código e o texto de sempre, que a tela nunca mostra. */
const DE_DENTRO = [{ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500];

/** Um servidor novo, no dia do desenho. `campos` muda o que o caso pede. */
export function servidor(campos = {}) {
  return {
    /** `MISTER_AUTORIZACOES=1`, o que `/modulos/meus` diz. */
    ligada: true, quem: 'presidente',
    /** O nome da resposta gravada que cada leitura devolve agora; sem ele, o de quem está na tela. */
    tela: null, dar: null, sozinho: null,
    /** Que resposta gravada cada autorização devolve, quando não é a dela. */
    gavetas: {},
    ajustes: R['ajustes · presidente'],
    /** O limite de cancelamentos do atendente (SQ-12). `undefined`: o servidor de antes, que não o conhece. */
    cancelaPorDia: null,
    /** O que muda em toda resposta de leitura (os valores e os nomes maiores que uma loja pode ter). */
    aoLer: (x) => x,
    /** rota → o que muda neste servidor a cada gravação que dá certo. */
    depois: {},
    /** Quantas vezes cada rota ainda falha por dentro; a que grava e perde a resposta; a que recusa, pelo nome da gravada; a que espera. */
    falhas: {}, perdidas: {}, recusas: {}, portoes: {},
    assinadas: new Map(), pedidos: [], envios: [], desconhecidos: [],
    ...campos,
  };
}
/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
export const vezes = (S, rota) => S.pedidos.filter((x) => x === rota).length;

/** A do gerente é a gravada com ele: a tela dele nunca se prova com a do presidente. */
const aGaveta = (S, id) => {
  const nome = S.gavetas[id] ?? Object.keys(ID).find((k) => ID[k] === id);
  return nome && R[`gaveta · ${S.quem === 'gerente' ? `gerente, ${nome}` : nome}`];
};
/** A consulta da frase, com o tipo que o serviço dá a cada campo. */
const daConsulta = (q) => Object.fromEntries([...q].map(([k, v]) => [k, k === 'lojas' ? v.split(',') : ['versao', 'limite', 'valor', 'dias'].includes(k) ? Number(v) : v]));
function ler(S, rota, { id, q }) {
  if (rota === LER) return R[`tela · ${S.tela ?? S.quem}`];
  if (rota === DAR) return R[`dar · ${S.dar ?? S.quem}`];
  if (rota === SOZINHO) return R[`sozinho · ${S.sozinho ?? S.quem}`];
  if (rota === AJUSTES) return S.quem === 'gerente' ? R['ajustes · gerente'] : S.ajustes;
  if (rota === UMA) return aGaveta(S, id);
  if (rota === FRASE && S.quem === 'presidente') return R[`frase · ${fraseDe(daConsulta(q))}`];
  return undefined;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** O que cada gravação responde. `{ recusa }` é a recusa gravada; sem nada, o corpo não é o que a porta lê. */
function gravar(S, rota, id, corpo) {
  const tem = (...campos) => chaves(corpo) === campos.sort().join(',');
  const comMotivo = tem() || (tem('motivo') && corpo.motivo.trim() === corpo.motivo && corpo.motivo);
  if (rota === PARAR && comMotivo && aGaveta(S, id)) return R['feito · parou uma'];
  if (rota === PARAR_TODAS && comMotivo) return R['feito · parou todas'];
  if (rota === NAO_ERA && (tem('porque') || (tem('porque', 'pausar') && corpo.pausar === true)) && ['estoque_errado', 'nao_queria', 'outro'].includes(corpo.porque)) return R['feito · não era para fazer'];
  if (S.quem === 'gerente') {
    const pode = R['tela · gerente'].pedir.some((o) => o.tipo === corpo.tipo && o.lojas.some((l) => l.id === corpo.loja));
    return rota === PEDIR && pode && (tem('tipo', 'loja') || tem('tipo', 'loja', 'porque')) ? R['feito · o gerente pediu'] : undefined;
  }
  if (rota === ASSINAR && UUID.test(corpo.id ?? '')) {
    const { id: chave, marca, pin, ...escolha } = corpo;
    const nome = fraseDe(escolha);
    if (!nome || typeof marca !== 'string') return undefined;
    // O mesmo toque outra vez: já assinou, e a resposta é a de antes.
    if (S.assinadas.has(chave)) return S.assinadas.get(chave);
    if (marca !== R[`frase · ${nome}`].marca) return { recusa: 'a frase mudou' };
    if (pin !== PIN) return { recusa: 'PIN errado' };
    const feito = R[`feito · ${ASSINADAS[nome]}`];
    // Depois de mudar, a tela abre a nova. A do boleto com outro valor não está gravada: abre a dele.
    const r = nome === 'boleto, mudar o valor' ? { ...feito, id: ID.boleto } : feito;
    S.assinadas.set(chave, r);
    return r;
  }
  if (rota === DESTA && tem() && id === ID['a próxima vez']) return R['feito · não desta vez'];
  // Só a frase do boleto é da empresa inteira, e vai sem a loja.
  if (rota === AGORA_NAO && tem('de', 'tipo', 'quando') && corpo.de === 'mister' && corpo.tipo === 'boleto') return R['feito · agora não, ao boleto'];
  if (rota === AGORA_NAO && corpo.tipo !== 'boleto' && tem('de', 'tipo', 'loja', 'quando')) return R[corpo.de === 'gerente' ? 'feito · agora não, ao gerente' : 'feito · agora não'];
  if (rota === SALVAR && chaves(corpo)) return (S.ajustes = { ...S.ajustes, valores: { ...S.ajustes.valores, ...corpo } });
  return undefined;
}

const tirarUm = (lista, rota) => {
  if (!lista[rota]) return false;
  lista[rota]--;
  return true;
};
const doAtendimento = (S) => ({
  ajuste99: null, conectado99: false, conectadoIfood: false, horasPermitidas: [1, 2, 4], minutosDoAviso: [1, 2, 3], fila: { avisarGerenteMin: 0, dizerPosicao: false },
  alterado: { som: 'curto', roboMuda: true, clienteCancela: true, ...(S.cancelaPorDia === undefined ? {} : { cancelaPorDia: S.cancelaPorDia, cancelaPorDiaOpcoes: [3, 5, 10] }) },
});
/** O resto do app, que tem os roteiros dele: só o que cada tela precisa para abrir. */
const LISTAS = ['/financeiro/formas-pagamento', '/delivery/entregadores', '/atendimento', '/delivery/integracoes'];
function doResto(S, metodo, p, corpo) {
  if (p === '/modulos/meus') return { mister: true, ...(S.ligada ? { mister_autorizacoes: true } : {}) };
  if (p === '/unidades') return [{ ...CENTRO, tipo: 'matriz' }, { ...VILA, tipo: 'filial' }];
  if (p === '/mister/avisos/abertos') return { avisos: [] };
  if (p === '/mister/para-voce/contagem') return { espera: 0 };
  if (p === '/atendimento/ajustes') {
    if (metodo === 'PUT') S.cancelaPorDia = corpo.alterado?.cancelaPorDia;
    return doAtendimento(S);
  }
  if (p === '/cardapio/config') return { ativo: true, roboAtivo: false };
  return LISTAS.includes(p) ? [] : {};
}

async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = decodeURIComponent(u.pathname.replace(/^.*\/api\/v1/, ''));
  const metodo = req.method();
  const rota = rotaDe(metodo, p);
  const corpo = metodo === 'GET' ? null : (req.postDataJSON() ?? {});
  if (corpo && !p.startsWith('/telemetria')) S.envios.push({ rota, corpo });
  if (p !== BASE && !p.startsWith(`${BASE}/`)) {
    // As outras peças de "Avisos e relatórios" têm os roteiros delas: sem resposta, cada uma diz que não leu.
    if (p.startsWith('/mister/') && !['/mister/avisos/abertos', '/mister/para-voce/contagem'].includes(p)) return responder(route, ...DE_DENTRO);
    return responder(route, doResto(S, metodo, p, corpo));
  }
  S.pedidos.push(rota);
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (tirarUm(S.falhas, rota)) return responder(route, ...DE_DENTRO);
  const recusar = (nome) => responder(route, R[`recusa · ${nome}`].corpo, R[`recusa · ${nome}`].status);
  if (S.recusas[rota]?.length) return recusar(S.recusas[rota].shift());
  const id = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec(p)?.[0];
  const r = corpo ? gravar(S, rota, id, corpo) : ler(S, rota, { id, q: u.searchParams });
  if (r?.recusa) return recusar(r.recusa);
  if (r) {
    if (!corpo) return responder(route, S.aoLer(structuredClone(r)));
    Object.assign(S, S.depois[rota]?.shift());
    return tirarUm(S.perdidas, rota) ? route.abort('connectionreset') : responder(route, r);
  }
  S.desconhecidos.push(`${metodo} ${p}${decodeURIComponent(u.search)}${corpo ? ` ${JSON.stringify(corpo)}` : ''}`);
  return responder(route, { statusCode: 404, message: 'Ninguém gravou esta chamada.' }, 404);
}

/** Um erro aqui dentro deixaria a tela esperando: ele aparece no fim da parte. */
export async function ligarServidor(page, S) {
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/v1/**', (route) =>
    atender(route, S).catch((e) => {
      if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 160));
    }),
  );
}

// ── o maior que uma loja pode ter ──
const LOJA_COMPRIDA = 'Restaurante e Lanchonete Demonstração do Aeroporto Internacional';
const PRODUTO_COMPRIDO = 'Hambúrguer artesanal duplo com queijo, bacon, cebola caramelizada e molho da casa';
/** Os mesmos textos, com o nome de loja e o de produto mais compridos e os números de uma empresa grande. */
export function osMaiores(v, campo = '') {
  if (typeof v === 'string') return v.replaceAll(CENTRO.nome, LOJA_COMPRIDA).replaceAll('Batata grande', PRODUTO_COMPRIDO);
  if (typeof v === 'number') return campo === 'centavos' ? 1_123_456_789 : campo === 'mes' ? 123_456 : campo === 'hoje' ? 12_345 : ['cliente', 'dinheiro', 'nota', 'assinada'].includes(campo) ? 234_567 : v;
  if (Array.isArray(v)) return v.map((x) => osMaiores(x, campo));
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, osMaiores(x, k)])) : v;
}
