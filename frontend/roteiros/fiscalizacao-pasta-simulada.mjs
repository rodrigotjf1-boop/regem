// O servidor simulado da PASTA de um papel do fiscal (`fiscalizacao-pasta.mjs`), por cima do da Fiscalização (`fiscalizacao-simulada.mjs`).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `fiscalizacao-pasta-respostas.json` guarda a pasta de cada papel depois de cada passo, na ordem em que o serviço de verdade os deu num
// banco de teste (`do-roteiro-da-pasta-pg.teste-spec.ts`, GRAVAR_RESPOSTAS=1). Aqui só se diz de que passo a pasta sai e para qual ela vai. O que o servidor não gravou
// acontecendo não tem resposta aqui, e o pedido aparece no fim da parte como "fora das rotas".
import { readFileSync } from 'node:fs';
import { responder } from './comum.mjs';
import { igual } from './medidas.mjs';
import { CENTRO, ID, NORTE, servidor } from './fiscalizacao-simulada.mjs';

/** Os papéis e as lojas são os mesmos do roteiro dos papéis; os outros ids mudam de faixa. */
export const P = (() => {
  const daqui = readFileSync(new URL('./fiscalizacao-pasta-respostas.json', import.meta.url), 'utf8').replaceAll('-8000-', '-b000-');
  const { ids, lojas } = JSON.parse(daqui);
  const trocas = [...Object.entries(ids).map(([nome, id]) => [id, ID[nome]]), [lojas.centro, CENTRO.id], [lojas.norte, NORTE.id]];
  return JSON.parse(trocas.reduce((t, [de, para]) => t.replaceAll(de, para), daqui));
})();
/** A pasta como o servidor a deu naquele passo. */
export const pasta = (passo) => P[`pasta · ${passo}`];
export const PIN = '730951';
/** A compra sem nota: pedir para tirá-la da conta vira pergunta. */
export const COMPRA = P['gaveta · procon, notas'].partes.flatMap((x) => x.linhas).find((l) => l.pediu !== null);
/** O texto como o Regem escreve e o que a pessoa pôs no fim dele. */
export const TEXTO = { doRegem: pasta('procon').texto, daPessoa: pasta('procon, com o texto da pessoa').texto };
export const LIBEROU = pasta('procon, com dado de cliente').liberado;

const CASO = '/fiscalizacao/casos/:id/pasta';
export const VER = `GET ${CASO}`;
export const MUDAR = `PUT ${CASO}`;
export const BAIXAR = `GET ${CASO}/arquivo`;
export const PREPARO = `POST ${CASO}/preparo`;
export const SAIDA = `POST ${CASO}/saida`;
export const CLIENTE = `POST ${CASO}/cliente`;
export const NO_PAPEL = `GET ${CASO}/papeis/`;
export const NO_ENVIO = `GET ${CASO}/envios/:id`;

/** De onde → o que a pessoa fez → como a pasta fica, na ordem da gravação. */
const PASSOS = [
  ['procon', { tirar: 'fornecedores' }, 'procon, sem os fornecedores'],
  ['procon, sem os fornecedores', { por: 'fornecedores' }, 'procon, de volta'],
  ['procon, de volta', { por: 'curso' }, 'procon, com o que não tem registro'],
  ['procon, com o que não tem registro', { tirar: 'curso' }, 'procon, sem ele'],
  ['procon, sem ele', { de: '2027-03-01', ate: '2027-03-31' }, 'procon, só março'],
  ['procon, só março', { de: null, ate: null }, 'procon, os dias do papel'],
  ['procon, os dias do papel', { perguntar: COMPRA.id }, 'procon, com a pergunta'],
  ['procon, com a pergunta', { naoPerguntar: COMPRA.id }, 'procon, sem a pergunta'],
  ['procon, sem a pergunta', { texto: TEXTO.daPessoa.texto, textoDe: TEXTO.doRegem.marca }, 'procon, com o texto da pessoa'],
  ['procon, com o texto da pessoa', { texto: null }, 'procon, com o texto do Regem'],
  ['procon, tudo mandado', { tirar: 'clientes' }, 'procon, sem o dado de cliente'],
];
/** O que sai → a resposta e como a pasta fica. */
const SAIDAS = {
  'procon, com o texto da pessoa': ['saida', 'procon, mandada'],
  'procon, com dado de cliente': ['saida · só o novo', 'procon, tudo mandado'],
  trab: ['saida · não saiu', 'trab, não saiu'],
};
const doPapel = (passo) => passo.split(',')[0];

/** Um passo na pasta: a recusa do servidor, ou como ela ficou. `undefined`: ninguém gravou isto. */
export function passoNaPasta(S, rota, papel, corpo) {
  const agora = S.pastas[papel];
  const p = pasta(agora);
  const vai = (para, r) => {
    S.pastas[papel] = para;
    return { ...r, versao: pasta(para).versao };
  };
  if (rota === PREPARO) {
    const r = corpo.para === 'cliente' ? P['preparo · cliente'] : P[`preparo · ${S.semPin ? 'sem PIN' : papel}`];
    return r && { ...r, versao: p.versao };
  }
  if (S.feitos.has(corpo.chave)) return { ...S.feitos.get(corpo.chave), repetido: true };
  if (corpo.versao !== p.versao) return P['recusa · mudou'];
  if (rota === MUDAR) {
    const { versao: _versao, ...mudanca } = corpo;
    const passo = PASSOS.find(([de, oQue]) => de === agora && igual(oQue, mudanca));
    return passo && vai(passo[2], P.mudar);
  }
  if (rota === SAIDA && corpo.visto !== p.visto) return P['recusa · a pasta mudou'];
  if (corpo.pin !== PIN) return P['recusa · PIN errado'];
  const guardar = (r) => {
    S.feitos.set(corpo.chave, r);
    return r;
  };
  if (rota === CLIENTE) return agora === 'procon, mandada' ? guardar(vai('procon, com dado de cliente', P.cliente)) : undefined;
  if (corpo.escrito !== P[`preparo · ${papel}`]?.frase || !igual(corpo.pessoas, p.envio.pessoas.map((x) => x.id))) return undefined;
  if (p.envio.jaFoi && !p.mudouDepois.length && !corpo.tudo) return P['recusa · nada novo'];
  const saida = SAIDAS[agora];
  if (!saida) return undefined;
  S.pastas[papel] = saida[1];
  return guardar(P[saida[0]]);
}

class Arquivo {
  constructor(nome, tipo) {
    Object.assign(this, { nome, tipo });
  }
}
const [PDF, ZIP] = ['application/pdf', 'application/zip'];
/** O que o endereço lê: a pasta, a gaveta de um papel, a cópia de um envio e os arquivos. */
function lerDaPasta(S, rota, papel, envio) {
  const p = pasta(S.pastas[papel]);
  if (rota === VER) return p;
  if (rota === BAIXAR) return new Arquivo(`Pasta, ${p.titulo.replace(' · ', ', ')}.zip`, ZIP);
  if (rota.startsWith(NO_PAPEL)) {
    const [chave, arquivo] = rota.slice(NO_PAPEL.length).split('/').map(decodeURIComponent);
    // A planilha baixa; o resto o navegador mostra.
    if (arquivo) return new Arquivo(`${chave.split(':')[0]}.${chave === 'vendas' ? 'xlsx' : 'pdf'}`, chave === 'vendas' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : PDF);
    if (!p.vai.some((x) => x.abre === chave)) return P['recusa · não está na pasta'];
    return P[`gaveta · ${papel}, ${chave}${chave === 'notas' && S.pastas[papel] === 'procon, com a pergunta' ? ' com a pergunta' : ''}`];
  }
  const copia = Object.entries(P).find(([nome, v]) => nome.startsWith('envio · ') && v.id === envio)?.[1];
  if (rota === NO_ENVIO) return copia;
  if (rota === `${NO_ENVIO}/arquivo`) return copia && new Arquivo(copia.arquivo.nome, ZIP);
  return undefined;
}

/** Responde o que é da pasta, e diz se respondeu. */
async function atenderAPasta(route, S, { rota, id, p, corpo }) {
  if (!rota.includes('/casos/:id/pasta')) return false;
  const papel = Object.keys(S.pastas).find((nome) => ID[nome] === id);
  // A gerência nunca chama nada daqui: o pedido dela aparece no fim da parte.
  const r = S.nivel !== 'presidente' ? undefined : !papel ? P['recusa · sem papel'] : corpo ? passoNaPasta(S, rota, papel, corpo) : lerDaPasta(S, rota, papel, p.split('/')[6]);
  if (r === undefined) {
    S.desconhecidos.push(`${rota} ${JSON.stringify(corpo ?? '')} em "${S.pastas[papel]}"`);
    await responder(route, { statusCode: 404, code: 'NAO_ENCONTRADO', message: 'Ninguém gravou esta resposta.' }, 404);
  } else if (corpo && !r.status && S.perdidas[rota] > 0) {
    S.perdidas[rota]--;
    await route.abort('failed');
  } else if (r instanceof Arquivo) {
    await route.fulfill({ status: 200, headers: { 'content-type': r.tipo, 'content-disposition': `attachment; filename="${r.nome.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(r.nome)}`, 'access-control-expose-headers': 'Content-Disposition' }, body: Buffer.from('%PDF-1.4 exemplo') });
  } else if (r.code && r.status) {
    const { status, ...recusa } = r;
    await responder(route, { statusCode: status, ...recusa }, status);
  } else await responder(route, S.trocar(structuredClone(r)));
  return true;
}

/** `pastas`: o papel → o passo gravado de onde a tela parte. `semPin`: quem está na tela ainda não criou o PIN de aprovação. */
export function servidorDaPasta({ pastas = {}, semPin = false, trocar = (r) => r, ...mudou } = {}) {
  const S = servidor(mudou);
  Object.assign(S, { pastas: { ...Object.fromEntries(['procon', 'vigi', 'trab', 'bomb', 'dez'].map((nome) => [nome, nome])), ...pastas }, semPin, trocar, feitos: new Map(), daPasta: atenderAPasta });
  for (const [papel, passo] of Object.entries(S.pastas)) if (!pasta(passo) || doPapel(passo) !== papel) throw new Error(`a pasta de ${papel} não tem o passo "${passo}"`);
  return S;
}

// ── o que cada resposta põe na tela ──────────────────────────────────────────────────────────
/** Tudo o que o servidor mandou da pasta: a tela tem de mostrar cada pedaço, também o que falta. */
export const daPasta = (p) =>
  [
    p.titulo, p.topo.titulo, p.topo.texto, 'O que vai', ...p.vai.flatMap((x) => [x.nome, x.sub]), ...p.postos.map((x) => x.nome), `De que dias: ${p.dias.dito}.`,
    ...p.so.flatMap((x) => [x.nome, x.sub, x.rotulo]), 'O que fica de fora', ...p.fora, p.envio?.impede?.frase, ...p.envios.flatMap((e) => [e.quando, `para ${e.nomes}. Por ${e.quem}.`, ...e.links.flatMap((l) => [l.rotulo, l.texto])]),
    ...p.historia.flatMap((h) => [h.quando, h.texto]),
  ].filter(Boolean);
export const daGaveta = (g) =>
  [
    g.titulo, g.sub, g.topo.titulo, g.topo.texto,
    ...g.partes.flatMap((x) => [x.titulo, x.texto, x.dica, ...x.frases, ...x.linhas.flatMap((l) => [l.nome, l.sub, l.chip?.texto]), ...(x.tabela?.linhas.flatMap((l) => l.celulas) ?? [])]),
    g.baixar,
  ].filter(Boolean);
