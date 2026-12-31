// O servidor do caixa dos próximos dias, simulado para o roteiro de tela (`caixa-dos-dias.mjs`). As respostas são as que os serviços devolveram
// num banco de teste (`caixa-dos-dias-respostas.json`, gravado e conferido pela `caixa-respostas-pg.spec.ts`; gravar de novo:
// `GRAVAR_RESPOSTAS=1`): a tela só mostra o que chega (ERR-1919). Aqui se escolhe a resposta de cada pedido, e cada gravação só é aceita com o
// corpo que a porta aceitou. O resto do Financeiro é o de `contas-simuladas.mjs`, que passa antes por aqui.
// Nada é de verdade: loja, pessoa, banco e valor são de exemplo.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { igual } from './medidas.mjs';
import { atender as atenderContratos, ehDosContratos } from './contratos-da-loja-simulada.mjs';

export const R = JSON.parse(readFileSync(new URL('./caixa-dos-dias-respostas.json', import.meta.url), 'utf8'));
export const HOJE = R.hoje;
export const AGORA = new Date(`${HOJE}T10:30:00-03:00`);
export const LOJAS = R.lojas;
export const CENTRO = LOJAS.find((l) => l.nome === 'Loja Centro').id;

const doFinanceiro = { financeiro: { ver: true, criar: true, editar: true }, ver_financeiro: true };
export const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Paulo', perm: { ...doFinanceiro, cadastros: { ver: true, criar: true, editar: true, excluir: true } } });
/** O gerente que tem a permissão do Financeiro e vê valores em R$: é quem abre a mesma página. */
export const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Gil Exemplo', uni: CENTRO, perm: doFinanceiro });

const BASE = '/caixa-90-dias';
export const LER = `GET ${BASE}`;
export const APOIO = `GET ${BASE}/apoio`;
export const PREVISAO = `GET ${BASE}/previsao`;
export const DINHEIRO = `GET ${BASE}/credito`;
export const AJUSTES = `GET ${BASE}/ajustes`;
export const SALVAR = `PUT ${BASE}/ajustes`;
export const SALDO = `POST ${BASE}/saldo`;
export const MUDAR = `POST ${BASE}/mudancas`;
export const VOLTAR = `POST ${BASE}/mudancas/:id/desfazer`;
export const PROPOR = `POST ${BASE}/propostas`;
export const TIRAR = `POST ${BASE}/propostas/:id/tirar`;
export const RETIRADA = `POST ${BASE}/retiradas/:id`;
export const LEMBRETE = `POST ${BASE}/lembretes`;
/** "POST /caixa-90-dias/propostas/<id>/tirar" → "POST /caixa-90-dias/propostas/:id/tirar". */
const rotaDe = (metodo, p) => `${metodo} ${p.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/, ':id')}`;

/** A falha de dentro, como o servidor a manda: com o código e o texto de sempre, que a tela nunca mostra. */
export const DE_DENTRO = { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' };

/** Um servidor novo, com o caixa do desenho. `campos` muda o que o caso pede. */
export function servidor(campos = {}) {
  return {
    /** `CAIXA_90_DIAS=1`. */
    ligada: true, gerente: false,
    /** O servidor simulado dos contratos (`CONTRATOS_DA_LOJA=1`), que manda o recado da compra. Sem ele, estão desligados. */
    contratos: null,
    /** O nome da resposta gravada que cada leitura devolve agora. */
    caixa: 'caixa', previsao: 'previsao · o mês inteiro', dinheiro: 'dinheiro', ajustes: 'ajustes', anotadas: new Set(), lembrados: new Set(),
    /** O que muda em toda resposta de leitura (os valores de milhões). */
    aoLer: (x) => x,
    /** Quantas vezes cada rota ainda falha por dentro; a que grava e perde a resposta; a que recusa, pelo nome da gravada; a que espera. */
    falhas: {}, perdidas: {}, recusas: {}, portoes: {},
    feitos: new Map(), pedidos: [], envios: [], desconhecidos: [],
    ...campos,
  };
}

/** As retiradas: cada uma como estava ou como o serviço a deixou. O resumo só chega quando as duas estão ditas. */
function oApoio(S) {
  const [antes, depois] = [R.apoio, R['apoio · as duas anotadas']];
  const todas = antes.socios.retiradas.every((r) => S.anotadas.has(r.id));
  if (todas) return depois;
  const retiradas = antes.socios.retiradas.map((r) => (S.anotadas.has(r.id) ? depois.socios.retiradas.find((x) => x.id === r.id) : r));
  return { ...antes, socios: { ...antes.socios, retiradas } };
}
function oDinheiro(S) {
  const r = R[S.dinheiro];
  const feitos = R['dinheiro · tirada e lembretes'].noNome;
  return { ...r, noNome: r.noNome.map((x) => (S.lembrados.has(x.qual) ? feitos.find((f) => f.qual === x.qual) : x)) };
}
function ler(S, rota, q) {
  if (rota === APOIO) return oApoio(S);
  if (rota === PREVISAO) return R[S.previsao];
  if (rota === DINHEIRO) return oDinheiro(S);
  if (rota === AJUSTES) return R[S.ajustes];
  const se = q.get('se');
  if (!se) return R[S.caixa];
  // O "E se…" só foi gravado para o caixa do desenho.
  return S.caixa === 'caixa' ? R[`caixa · e se ${se}`] : undefined;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** O corpo é o que o serviço aceitou, com o `id` que nasceu na tela. */
const como = (corpo, gravado) => {
  const { id, ...resto } = corpo;
  const { id: _doGravado, ...aceito } = R[gravado].corpo;
  return UUID.test(id ?? '') && igual(resto, aceito);
};
/** O que cada gravação muda. Devolve a resposta da porta, ou nada quando ninguém gravou esse corpo. */
function gravar(S, rota, alvo, corpo) {
  const FEITO = { ok: true };
  if (rota === SALDO && como(corpo, 'saldo · dizer')) return (S.caixa = 'caixa · saldo dito'), FEITO;
  if (rota === MUDAR) {
    // Só a mudança que a conta de agora oferece: a chave, o dia e o valor que vieram na leitura.
    const m = R[S.caixa].conta?.opcoes.find((o) => o.chave === corpo.opcao)?.mudanca;
    const { id, opcao: _o, ...resto } = corpo;
    if (!m || !UUID.test(id ?? '') || !igual(resto, { chave: m.chave, para: m.para, centavos: m.centavos })) return undefined;
    return (S.caixa = 'caixa · com a data mudada'), FEITO;
  }
  if (rota === VOLTAR && R[S.caixa].combinadas.some((c) => c.id === alvo) && igual(corpo, {})) return (S.caixa = 'caixa'), R['data · voltar'];
  if (rota === PROPOR) {
    if (como(corpo, 'proposta · pôr')) return (S.dinheiro = 'dinheiro · tirada e lembretes'), FEITO;
    if (como(corpo, 'proposta · pôr a outra')) return (S.dinheiro = 'dinheiro · com propostas'), FEITO;
  }
  if (rota === TIRAR && oDinheiro(S).propostas.linhas.some((x) => x.id === alvo) && igual(corpo, {})) return (S.dinheiro = 'dinheiro · tirada e lembretes'), R['proposta · tirar'];
  if (rota === RETIRADA && ['retirada · dizer', 'retirada · dizer a do presidente'].some((nome) => igual(corpo, R[nome].corpo))) return S.anotadas.add(alvo), FEITO;
  if (rota === LEMBRETE && ['registrato', 'protege'].some((q) => igual(corpo, R[`lembrete · ${q}`].corpo))) return S.lembrados.add(corpo.qual), FEITO;
  if (rota === SALVAR && igual(corpo, R['ajustes · salvar'].corpo)) return (S.ajustes = 'ajustes · salvos'), (S.caixa = 'caixa · em 30 dias'), R['ajustes · salvar'].resposta;
  return undefined;
}

const recusar = (route, nome) => {
  const { status, ...corpo } = R[`recusa · ${nome}`].resposta ?? R[`recusa · ${nome}`];
  return responder(route, { statusCode: status, ...corpo }, status);
};
const tirarUm = (lista, rota) => {
  if (!lista[rota]) return false;
  lista[rota]--;
  return true;
};
async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = decodeURIComponent(u.pathname.replace(/^.*\/api\/v1/, ''));
  if (p === '/unidades') return responder(route, LOJAS.map((l) => ({ ...l, cidade: null, endereco: null })));
  if (p === '/financeiro/fluxo') return responder(route, O_FLUXO_DE_30_DIAS);
  // Quem diz se o Regem manda o recado da compra são os contratos: desligados, a pessoa copia e manda.
  if (ehDosContratos(p)) return S.contratos ? atenderContratos(route, S.contratos) : responder(route, { ligada: false });
  if (p !== BASE && !p.startsWith(`${BASE}/`)) return route.fallback();
  const metodo = req.method();
  const rota = rotaDe(metodo, p);
  S.pedidos.push(`${metodo} ${p}${u.search}`);
  const corpo = metodo === 'GET' ? null : (req.postDataJSON() ?? {});
  if (corpo) S.envios.push({ rota, p, corpo });
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (tirarUm(S.falhas, rota)) return responder(route, DE_DENTRO, 500);
  if (!S.ligada) return rota === LER ? responder(route, R['caixa · desligado']) : recusar(route, 'desligado');
  if (S.gerente) return recusar(route, 'só o presidente');
  if (S.recusas[rota]?.length) return recusar(route, S.recusas[rota].shift());
  if (!corpo) {
    const r = [LER, APOIO, PREVISAO, DINHEIRO, AJUSTES].includes(rota) ? ler(S, rota, u.searchParams) : undefined;
    if (r) return responder(route, S.aoLer(structuredClone(r)));
  } else {
    // A mesma chave outra vez: já foi feito, e nada se grava de novo.
    const feito = corpo.id && S.feitos.get(corpo.id);
    const r = feito ? { ...feito, repetido: true } : gravar(S, rota, p.split('/')[3], corpo);
    if (r) {
      if (corpo.id) S.feitos.set(corpo.id, r);
      return tirarUm(S.perdidas, rota) ? route.abort('connectionreset') : responder(route, r);
    }
  }
  S.desconhecidos.push(`${metodo} ${p}${u.search}${corpo ? ` ${JSON.stringify(corpo)}` : ''}`);
  return responder(route, { statusCode: 404, message: 'Ninguém gravou esta chamada.' }, 404);
}

/** O fluxo de 30 dias que a página sempre teve (`financeiro.service.ts` › `fluxoCaixa`), para ver que ele continua quando o caixa está desligado. */
const O_FLUXO_DE_30_DIAS = {
  saldoAtual: 5120.4, horizonteDias: 30, totalAPagar: 6350.9, totalAReceber: 480, saldoFinal: -750.5,
  projecao: [
    { data: '2027-02-02', aPagar: 0, aReceber: 480, saldoProjetado: 5600.4, atraso: false, negativo: false },
    { data: '2027-02-05', aPagar: 6350.9, aReceber: 0, saldoProjetado: -750.5, atraso: false, negativo: true },
  ],
};

/** Liga o caixa por cima do servidor das contas. Um erro aqui dentro deixaria a tela esperando: ele aparece no fim da parte. */
export const ligarOCaixa = (page, S) =>
  page.route('**/api/v1/**', (route) =>
    atender(route, S).catch((e) => {
      if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 160));
    }),
  );

/** Os mesmos textos e contas, com os valores de uma empresa grande: é a letra que a caixa tem de aguentar. */
export const GRANDE = 1_123_456_789;
const GRANDE_ESCRITO = 'R$ 11.234.567,89';
export function emMilhoes(v, campo = '') {
  if (typeof v === 'number') return (/centavos$/i.test(campo) && campo !== 'valorCentavos') || campo === 'custos' ? Math.sign(v) * GRANDE : v;
  if (typeof v === 'string') return v.replace(/R\$\s?[\d.]+,\d\d/g, GRANDE_ESCRITO);
  if (Array.isArray(v)) return v.map((x) => emMilhoes(x, campo));
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, emMilhoes(x, k)])) : v;
}
