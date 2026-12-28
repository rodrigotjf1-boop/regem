// O servidor simulado de "O fiscal está aqui" (`fiscalizacao-visita.mjs`), por cima do da Fiscalização (`fiscalizacao-simulada.mjs`).
//
// A visita é montada só com pedaços do que a API devolveu em cada passo (`visitas · …`, em `fiscalizacao-respostas.json`): o roteiro refaz a visita inteira por aqui e
// confere que ela sai igual à gravada. O que o servidor de verdade não gravou acontecendo (um fiscal da balança que começa a visita, por exemplo) não tem resposta aqui.
import { CENTRO, MANDAR, R, servidor } from './fiscalizacao-simulada.mjs';

export const VISITAS = 'GET /fiscalizacao/visitas';
export const MOSTRAR = 'GET /fiscalizacao/mostrar';
export const COMECAR = 'POST /fiscalizacao/visitas';
export const CORRIGIR_QUEM = 'PUT /fiscalizacao/visitas/:id';
export const NA_VISITA = 'POST /fiscalizacao/visitas/:id/';

/** As visitas abertas naquele passo. */
export const V = (nome) => R[`visitas · ${nome}`].visitas;
export const [AVISANDO] = V('avisando');
export const [COM_TUDO, OUTRO_FISCAL] = V('dois fiscais');
const CORRIGIDA = V('corrigida')[1];
export const [SAIU] = V('saiu');
/** A que o próprio presidente abre, na Loja Centro. */
export const [DO_PRESIDENTE] = V('o presidente abriu');

const NASCE = { gerente: { vigilancia: AVISANDO, procon: OUTRO_FISCAL }, presidente: { vigilancia: DO_PRESIDENTE } };
const O_ORGAO = Object.fromEntries([AVISANDO, OUTRO_FISCAL, CORRIGIDA].map(({ orgao, nome, quem }) => [orgao, { orgao, nome, quem }]));

/** A lista acompanha a visita aberta. */
function acertarALista(S) {
  const [primeira] = S.visitas;
  if (S.nivel === 'gerente') S.lista = R[`lista · gerente${primeira ? (primeira.deHoje ? ', com a visita' : ', ficou aberta') : ''}`];
  else if (primeira?.id === AVISANDO.id) S.lista = R['lista · com a visita'];
}
const trocar = (S, nova) => {
  S.visitas = S.visitas.map((v) => (v.id === nova.id ? nova : v));
};
const mudar = (S, v, campos) => {
  trocar(S, { ...v, ...campos, versao: v.versao + 1 });
  return { id: v.id, versao: v.versao + 1 };
};
const acabar = (S, v) => {
  S.visitas = S.visitas.filter((x) => x.id !== v.id);
  acertarALista(S);
  return { id: v.id, versao: v.versao + 1 };
};
/** Como no servidor: a que saiu da lista já acabou, e quem muda o que viu diz em que versão viu. */
function naVez(S, id, { versao }, fazer) {
  const v = S.visitas.find((x) => x.id === id);
  if (!v) return R['recusa · a visita acabou'];
  if (versao !== undefined && versao !== v.versao) return R['recusa · a visita mudou'];
  return fazer(v);
}

/** rota → (servidor, id, corpo ou consulta) → a resposta; `undefined` deixa o da Fiscalização responder. */
const DA_VISITA = {
  [VISITAS]: (S) => ({ ...S.base, visitas: S.visitas }),
  [MOSTRAR]: (S, id, { orgao, lojaId }) => {
    if (lojaId === CENTRO.id) return orgao === 'vigilancia' ? R['mostrar · nada guardado'] : undefined;
    return R[`mostrar · ${S.nivel === 'presidente' && orgao === 'vigilancia' ? 'presidente' : orgao}`];
  },
  [COMECAR]: (S, id, { orgao, lojaId }) => {
    const ja = S.visitas.find((v) => v.orgao === orgao && v.lojaId === lojaId);
    if (ja) return { ...R['comecar · já estava'], id: ja.id, versao: ja.versao };
    const nova = NASCE[S.nivel][orgao];
    if (nova?.lojaId !== lojaId) return undefined;
    S.visitas = [...S.visitas, nova];
    acertarALista(S);
    return { ...R.comecar, id: nova.id, versao: nova.versao };
  },
  [CORRIGIR_QUEM]: (S, id, corpo) =>
    naVez(S, id, corpo, (v) => {
      if (S.visitas.some((x) => x.id !== id && x.lojaId === v.lojaId && x.orgao === corpo.orgao)) return R['recusa · já há uma dele'];
      return O_ORGAO[corpo.orgao] && mudar(S, v, O_ORGAO[corpo.orgao]);
    }),
  [`${NA_VISITA}fiscal`]: (S, id, { nome, matricula, ...corpo }) =>
    naVez(S, id, corpo, (v) => {
      const antes = v.fiscal ?? { nome: null, matricula: null };
      return mudar(S, v, { fiscal: { nome: nome === undefined ? antes.nome : nome, matricula: matricula === undefined ? antes.matricula : matricula } });
    }),
  // A pergunta e a foto só acrescentam: a versão não muda. A mesma foto de novo é uma só, e a do roteiro é sempre a mesma.
  [`${NA_VISITA}perguntas`]: (S, id, { texto }) =>
    naVez(S, id, {}, (v) => {
      trocar(S, { ...v, perguntas: [...v.perguntas, { texto, quando: COM_TUDO.perguntas[0].quando }] });
      return R.pergunta;
    }),
  [`${NA_VISITA}fotos`]: (S, id) =>
    naVez(S, id, {}, (v) => {
      trocar(S, { ...v, fotos: COM_TUDO.fotos });
      return R['foto da visita'];
    }),
  // Depois que ele saiu, o recado ao advogado não vale mais.
  [`${NA_VISITA}saiu`]: (S, id, { saiu, ...corpo }) =>
    naVez(S, id, corpo, (v) => mudar(S, v, { saiu: saiu ? SAIU.saiu : null, faixas: { ...v.faixas, foi: (saiu ? SAIU : AVISANDO).faixas.foi }, ...(saiu && 'advogado' in v ? { advogado: undefined } : {}) })),
  [`${NA_VISITA}orientou`]: (S, id, corpo) =>
    naVez(S, id, corpo, (v) => {
      const r = acabar(S, v);
      if (S.nivel === 'gerente') S.lista = R['lista · gerente, depois da visita'];
      return r;
    }),
  [`${NA_VISITA}engano`]: (S, id, corpo) => naVez(S, id, corpo, (v) => acabar(S, v)),
  // O papel que ele deixou acaba a visita, e segue o caminho de todo papel.
  [MANDAR]: (S, id, { visitaId }) => {
    if (!visitaId) return undefined;
    const v = S.visitas.find((x) => x.id === visitaId);
    if (!v) return R['recusa · a visita acabou'];
    acabar(S, v);
    return undefined;
  },
};
/** Um passo da visita sem passar pela tela: é como o roteiro confere que este servidor é fiel ao gravado. */
export const passoDaVisita = (S, rota, id, corpo) => DA_VISITA[rota](S, id, corpo);

/** `visitas`: o passo gravado de onde a tela parte. Sem ele, nenhum fiscal está na loja. */
export function servidorDaVisita({ visitas = null, nivel = 'gerente', base = {}, ...mudou } = {}) {
  const S = servidor({ nivel, ...mudou, daVisita: DA_VISITA });
  S.base = { ...R[nivel === 'gerente' ? 'visitas · avisando' : 'visitas · presidente'], ...base };
  S.visitas = visitas ? V(visitas) : [];
  if (visitas && !mudou.lista) acertarALista(S);
  return S;
}
/** O aviso ao presidente anda sozinho, pelo Mister: a visita passa a dizer o que o servidor dizia naquela hora. */
export function avisar(S, nome) {
  const [{ aviso, faixas }] = V(nome);
  S.visitas = S.visitas.map((v, i) => (i ? v : { ...v, aviso, faixas: { ...v.faixas, chegou: faixas.chegou } }));
}
