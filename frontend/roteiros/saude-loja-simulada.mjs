// O servidor simulado das partes Loja e Acidentes da saúde e segurança do trabalho (mig 642), por cima do da equipe
// (`saude-trabalho-simulada.mjs`). Cada resposta é a que a porta da API devolveu num banco de teste (`saude-loja-respostas.json`, gravada por
// `backend/src/modules/saude-trabalho/saude-trabalho-pg.spec.ts` com GRAVAR_RESPOSTAS=1; ERR-1919), e cada gravação só é aceita com o corpo que
// a porta recebeu: outro corpo fica em `desconhecidos`, e o roteiro reprova. As versões e o PIN são conferidos aqui, como lá. Nada é de verdade:
// nem as lojas, nem as pessoas, nem o acidente.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { semAcento } from './medidas.mjs';
import { CENTRO, NORTE, Recusa, servidor as servidorDaEquipe } from './saude-trabalho-simulada.mjs';

export const R = JSON.parse(readFileSync(new URL('./saude-loja-respostas.json', import.meta.url), 'utf8'));
export const PIN = '482913';
/** A loja sem nada anotado, e o caso de cada pessoa do exemplo. */
export const NOVA = R['loja · primeira vez'].loja.id;
export const CASO = {
  bia: R['feito · abrir'].caso.id, nilo: R['caso · prazo passado'].id, dora: R['caso · aberto por engano'].id, rafael: R['caso · aberto por engano na loja'].id,
};
/** O id de cada pessoa: na parte Loja e nos acidentes são duas gravações, e cada uma tem os seus. */
export const NA_LOJA = Object.fromEntries([...R.loja.dialogos.pessoas, ...R['loja · norte'].dialogos.pessoas].map((p) => [p.nome, p.id]));
export const NO_CASO = Object.fromEntries(R['quem · norte'].pessoas.map((p) => [p.nome, p.id]));

const recusa = (nome, details) => new Recusa(R[`recusa · ${nome}`], details);
const copia = (v) => structuredClone(v);

/** O filtro do serviço: a loja e a busca (nome, função e loja, sem acento) decidem a contagem; a situação, as linhas. O aberto por engano só aparece na dele. */
export function filtrarCasos({ linhas, ...lista }, { situacao, loja, busca } = {}) {
  const daLoja = lista.lojas.find((l) => l.id === loja)?.nome;
  const texto = semAcento(busca);
  const ficam = linhas.filter((l) => (!daLoja || l.sub.endsWith(` · ${daLoja}`)) && (!texto || semAcento(`${l.nome} ${l.sub}`).includes(texto)));
  const contagem = { todos: 0, comunicar: 0, com_contador: 0, comunicado: 0, desfeito: 0 };
  for (const l of ficam) {
    contagem[l.situacao]++;
    if (l.situacao !== 'desfeito') contagem.todos++;
  }
  // Quem não é o presidente nem fica sabendo que houve um aberto por engano.
  if (!lista.presidente) delete contagem.desfeito;
  const doFiltro = ficam.filter((l) => (situacao ? l.situacao === situacao : l.situacao !== 'desfeito'));
  return { ...lista, contagem, linhas: doFiltro, total: doFiltro.length };
}
/** Todos os casos do exemplo, com o que foi aberto por engano. */
export const TODOS_OS_CASOS = { ...R.acidentes[''], linhas: [...R.acidentes[''].linhas, ...R.acidentes['situacao=desfeito'].linhas] };

/**
 * O estado do servidor. Um texto em `lojas` (por loja), `casos` (por caso), `acidentes`, `pin` ou nos campos da equipe é o nome da resposta
 * gravada. `comContador: false`: ninguém no escritório do contador recebe. `fechados`: o presidente deixou os acidentes só com ele.
 */
export function servidor(campos = {}) {
  const gerente = campos.nivel === 'gerente';
  const gravada = (v) => (typeof v === 'string' ? (R[v].loja?.itens ? R[v].loja : R[v].caso ?? R[v]) : v);
  const cada = (o) => Object.fromEntries(Object.entries(o).map(([id, v]) => [id, copia(gravada(v))]));
  const S = servidorDaEquipe({
    pin: 'pin', comContador: true, fechados: false, pendente: false,
    acidentes: gerente ? R['acidentes · gerente'] : TODOS_OS_CASOS,
    ...campos,
    lista: gravada(campos.lista ?? 'equipe · com o acidente'),
    ajustes: gravada(campos.ajustes ?? 'ajustes'),
    ajustesSalvos: R['ajustes · salvos'],
    minha: gravada(campos.minha ?? { itens: [] }),
    pagina: gravada(campos.pagina ?? { itens: [] }),
    lojas: cada(campos.lojas ?? (gerente ? { [CENTRO]: 'loja · gerente' } : { [CENTRO]: 'loja', [NORTE]: 'loja · norte' })),
    casos: cada(campos.casos ?? { [CASO.bia]: gerente ? 'caso · gerente' : 'caso · depois da ação', [CASO.nilo]: 'caso · prazo passado', [CASO.dora]: 'caso · aberto por engano' }),
  });
  for (const parte of ['acidentes', 'pin']) S[parte] = copia(gravada(S[parte]));
  S.daParte = daParte;
  return S;
}

// ── as leituras ──────────────────────────────────────────────────────────────────────────
function ler(S, parte, id, resto, q) {
  if (parte === 'loja') {
    if (id === 'pin') return S.pin;
    if (id) return undefined;
    const loja = S.lojas[q.loja ?? Object.keys(S.lojas)[0]];
    if (!loja) throw recusa('loja de outra');
    return loja;
  }
  if (S.fechados) throw recusa('acidentes fechados');
  if (!id) return filtrarCasos(S.acidentes, q);
  if (id === 'quem') return R[S.nivel === 'gerente' ? 'quem · gerente' : q.loja === NORTE ? 'quem · norte' : 'quem'];
  if (!S.casos[id]) throw recusa('caso que não existe');
  if (resto[0] === 'papeis') return S.casos[id].papeis.some((p) => p.chave === resto[1]) ? R['papel do caso'] : undefined;
  return resto.length ? undefined : S.casos[id];
}

// ── as gravações ─────────────────────────────────────────────────────────────────────────
const SEM_COMPARAR = ['versao', 'pedido', 'pin'];
/** Uma lista de ids vale em qualquer ordem. */
const emOrdem = (v) => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? [...v].sort() : v);
const oQueVale = (corpo) => Object.fromEntries(Object.entries(corpo).filter(([k]) => !SEM_COMPARAR.includes(k)).map(([k, v]) => [k, emOrdem(v)]));
/** As que vão em partes, com um arquivo ou sem ele. */
const EM_PARTES = /^\/(loja\/[^/]+\/(programa|acoes\/[^/]+\/feita)|acidentes\/[^/]+\/foto)$/;
/** Os nomes das respostas gravadas para este mesmo envio. */
function gravadasPara(S, caminho, corpo) {
  const foi = oQueVale({ ...corpo, ...(EM_PARTES.test(caminho) && S.arquivo && { arquivo: true }) });
  return Object.entries(R.chamadas).filter(([, c]) => c.rota === `POST /saude-trabalho${caminho}` && isDeepStrictEqual(oQueVale(c.corpo), foi)).map(([nome]) => nome);
}
const DA_VERSAO = ['recusa · loja mudou', 'recusa · caso mudou'];

function gravar(S, caminho, parte, id, corpo) {
  if (parte === 'loja' && !S.lojas[id]) throw recusa('loja de outra');
  if (parte === 'acidentes' && S.fechados) throw recusa('acidentes fechados');
  if (parte === 'acidentes' && id && !S.casos[id]) throw recusa('caso que não existe');
  // O que se via não é mais assim: a resposta traz o de agora, sem a lista de lojas.
  if ('versao' in corpo && parte === 'loja' && corpo.versao !== S.lojas[id].versao) throw recusa('loja mudou', { loja: { ...S.lojas[id], lojas: [] } });
  if ('versao' in corpo && parte === 'acidentes' && corpo.versao !== S.casos[id].versao) throw recusa('caso mudou', { caso: S.casos[id] });

  const nomes = gravadasPara(S, caminho, corpo).filter((n) => !DA_VERSAO.includes(n));
  const pinErrado = nomes.find((n) => n.startsWith('recusa · PIN errado'));
  if (pinErrado && corpo.pin !== PIN) throw new Recusa(R[pinErrado]);
  const nome = nomes.includes('recusa · já aberto') ? (S.casos[CASO.bia] ? 'recusa · já aberto' : 'feito · abrir') : nomes.find((n) => n !== pinErrado);
  if (!nome) return undefined;
  if (nome === 'recusa · quem recebe mudou') S.casos[id].dialogos.mandar.pessoas = copia(R[nome].corpo.details.pessoas);
  if (R[nome].corpo) throw new Recusa(R[nome]);

  const r = copia(R[nome]);
  if (r.loja) S.lojas[r.loja.loja.id] = r.loja;
  // Quem anotou o treino pela máquina não recebe a loja: a tela a lê de novo.
  if (nome === 'feito · treino da máquina') S.lojas[CENTRO] = copia(R['loja · depois do treino']);
  if (nome === 'feito · ação do caso') S.casos[CASO.bia] = copia(R['caso · depois da ação']);
  if (nome.startsWith('feito · perguntas')) {
    // Gravado duas vezes, sem e com quem receba no escritório: a segunda respondeu que já estava assim.
    r.feito = R['feito · perguntas, sem quem receba'].feito;
    r.repetido = false;
    r.caso = copia(R[S.comContador ? 'feito · perguntas' : 'feito · perguntas, sem quem receba'].caso);
  }
  if (nome === 'feito · abrir') S.acidentes = copia(TODOS_OS_CASOS);
  if (nome === 'feito · mandado' && S.pendente) r.pendente = true;
  if (r.caso) S.casos[r.caso.id] = r.caso;
  if (nome.startsWith('feito · caso tirado') && !r.caso) delete S.casos[id];
  return r;
}

/** O que é das partes Loja e Acidentes. `undefined`: a da equipe responde, ou fica em `desconhecidos`. */
function daParte(S, metodo, caminho, q, corpo) {
  const [, parte, id, ...resto] = caminho.split('/');
  if (metodo === 'GET') return ['loja', 'acidentes'].includes(parte) ? ler(S, parte, id, resto, q) : undefined;
  return ['loja', 'acidentes', 'pessoas'].includes(parte) ? gravar(S, caminho, parte, id, corpo) : undefined;
}
