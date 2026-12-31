// O SERVIDOR SIMULADO e o palco do roteiro de "Quem teve problema", do registro do mês e dos ajustes da peça (`quem-teve-problema.mjs`; mig 662 —
// `mockups/regem-avaliacoes-e-clientes.html`, fases RC3 e RC4).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `quem-teve-problema-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `avaliacoes-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Um filtro ou uma pessoa que a spec não
// gravou é uma resposta que este servidor não tem, e a parte reprova. Uma gravação só é respondida quando a parte diz com o quê. Nomes, textos,
// lojas e valores são inventados.
import { readFileSync } from 'node:fs';
import { doServidor, palco as oPalco, quemAtende } from './aplicativos-palco.mjs';
import { comALojaEscolhida } from './comum.mjs';
import { relogioEm } from './medidas.mjs';

export { deQuais, envios, segurar, tocar, vezes, voltouAAba } from './aplicativos-palco.mjs';

const gravado = (arquivo) => JSON.parse(readFileSync(new URL(arquivo, import.meta.url), 'utf8'));
export const R = gravado('./quem-teve-problema-respostas.json');
/** As das avaliações, que o registro do mês abre: elas têm o roteiro delas (`avaliacoes-resposta.mjs`). */
const DAS_AVALIACOES = gravado('./avaliacoes-resposta-respostas.json');
/** A falha de dentro do servidor: a frase dela nunca chega à pessoa. */
export const FALHA = { status: 500, corpo: { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' } };
/** O instante em que a spec gravou as respostas. */
const AGORA = Date.parse('2027-01-14T10:00:00-03:00');

const BASE = '/quem-teve-problema';
export const TELA = `GET ${BASE}`;
export const UM = `GET ${BASE}/:id`;
export const BRINDES = `GET ${BASE}/:id/brindes`;
export const O_PIN = `GET ${BASE}/aprovacao`;
export const MANDAR = `POST ${BASE}/:id/mandar`;
export const CONFERIR = `POST ${BASE}/:id/conferir`;
export const PEDIR_FOTO = `POST ${BASE}/:id/pedir-foto`;
export const NAO_MANDAR = `POST ${BASE}/:id/nao-mandar`;
export const VOLTAR_ATRAS = `POST ${BASE}/:id/voltar-atras`;
export const ESPERAR = `POST ${BASE}/:id/esperar`;
export const PEDIR = `POST ${BASE}/:id/pedir-ao-presidente`;
export const CHEGOU = `POST ${BASE}/:id/chegou`;
export const LIMITE = `POST ${BASE}/limite`;
export const MODELO = `POST ${BASE}/modelo`;
const DO_MES = '/reclamacoes-do-mes';
export const REGISTRO = `GET ${DO_MES}`;
export const PDF = `GET ${DO_MES}/lista.pdf`;
export const ANOTADA = `GET ${DO_MES}/anotadas/:id`;
export const ANOTAR = `POST ${DO_MES}/anotadas`;
export const MUDAR = `POST ${DO_MES}/anotadas/:id/mudar`;
export const TIRAR = `POST ${DO_MES}/anotadas/:id/tirar`;
export const AJUSTES = 'GET /avaliacoes-ajustes';
export const SALVAR = 'POST /avaliacoes-ajustes';
export const CRIAR_O_PIN = 'PATCH /mister/pin-de-aprovacao';

/** As pessoas do desenho, na ordem em que a spec as criou. */
export const [HELENA, RAFAEL, PRISCILA, CAMILA, DIEGO, OTAVIO] = [1, 2, 3, 4, 5, 6].map((n) => R.gavetas[n]);
export const A_PARTE = R['à parte'];
export const LOJAS = R.telas[''].lojas;
/** A reclamação que chegou como avaliação do Google: o registro abre a gaveta dela. */
export const AVALIACAO = R['registro · a avaliação'];
export const porId = (gavetas) => Object.fromEntries(Object.values(gavetas).map((g) => [g.id, g]));

/** O filtro como o endereço o leva, sem o limite: "sit=mandar". */
const filtroDe = (consulta) =>
  [...consulta]
    .filter(([campo]) => campo !== 'limite')
    .map((par) => par.join('='))
    .join('&');
/** O que a spec não gravou não se inventa: a parte reprova dizendo o que faltou. */
function ouReprova(resposta, oQue) {
  if (!resposta) throw new Error(`nada gravado para ${oQue}`);
  return resposta;
}
function aTela(S, { consulta }) {
  const [filtro, limite] = [filtroDe(consulta), consulta.get('limite')];
  // O botão do Atendimento só quer a contagem, e a lista comprida existe com dois tamanhos.
  return ouReprova(limite === '100' ? S.maisLinhas[filtro] : S.telas[filtro], `a lista "${filtro}", até ${limite}`);
}

const DE_SEMPRE = {
  [TELA]: aTela,
  [UM]: (S, { id }) => S.gavetas[id] ?? R['recusa · não existe mais'],
  [BRINDES]: (S) => S.brindes,
  [O_PIN]: (S) => S.pin,
  [REGISTRO]: (S, { consulta }) => ouReprova(S.registro[filtroDe(consulta)], `o registro "${filtroDe(consulta)}"`),
  // Para a tela, o que se baixa é um arquivo: o conteúdo do PDF é provado na spec dele.
  [PDF]: () => ({ arquivo: 'a lista do mês' }),
  [ANOTADA]: (S, { id }) => S.anotadas[id] ?? { status: 404, corpo: { statusCode: 404, code: 'RECLAMACAO_NAO_ENCONTRADA', message: 'Não achei esta reclamação. Ela pode ter saído da lista.' } },
  [AJUSTES]: (S) => S.ajustes,
  'GET /avaliacoes': () => DAS_AVALIACOES.telas[''],
  'GET /avaliacoes/:id': (_, { id }) => ouReprova(id === AVALIACAO.id && AVALIACAO, `a avaliação ${id}`),
  'POST /avaliacoes/:id/conferir': (_, { corpo }) => ouReprova(DAS_AVALIACOES['conferido · Google'][corpo.texto], `conferir "${corpo.texto}"`),
};
const PERM = { delivery: true, pedidos: { ver: true, criar: true, editar: true, excluir: true }, loja: { ver: true, criar: true, editar: true, excluir: true } };
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Paula Presidente', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Nara Gerente', uni: LOJAS[1].id, perm: PERM },
  /** Vê as avaliações, e não o Atendimento: do registro do mês, ela não abre quem teve problema. */
  semAtendimento: { cat: 'gerente', perfil: 'gerente', nome: 'Nara Gerente', uni: LOJAS[1].id, perm: { ...PERM, pedidos: undefined } },
};
/** O resto do app, que tem os roteiros dele: só o que cada tela precisa para abrir. */
const DO_APP = {
  'GET /modulos/meus': (S) => S.modulos,
  'GET /delivery/avaliacoes': () => ({ periodo: '7', ajustes: { ativa: true, casoAte: 2, prazoDias: 7 }, kpis: { avaliacoes: 0, media: null, entregues: 0, notas: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } }, lista: [], mais: false }),
  'GET /atendimento/fila': () => ({
    casos: [], contagens: { abertos: 0, comPrazo: 0, naFila: 0, comigo: 0, aguardando: 0, resolvidosHoje: 0 }, eu: 'u1', triagem: { alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2 }, equipe: null,
  }),
  'GET /atendimento/conversas-agora': () => ({ conversas: [], roboResponde: false }),
  [CRIAR_O_PIN]: () => ({ disponivel: true, criadoEm: '2027-01-14T13:00:00Z', trocadoEm: '2027-01-14T13:00:00Z' }),
  'GET /mister/avisos': () => ({ destinos: [{ id: 'presidente', nome: 'WhatsApp do presidente' }], avisos: [] }),
  'GET /mister/relatorios': () => ({ relatorios: [] }),
  // O gerente não tem "Avisos e relatórios": para ele, o Mister abre em "Para você", que cai se a leitura vier sem os campos.
  'GET /mister/para-voce': (S) => ({ nivel: S.quem, nome: PESSOAS[S.quem].nome, lidoEm: new Date().toISOString(), lojas: [], whatsapp: { ligado: true, pausadoEm: null }, contagens: { espera: 0, andamento: 0, feita: 0, guardado: 0, vencida: 0 }, areas: [], itens: [], cortado: false }),
  'GET /mister/para-voce/faz': () => ({ tarefas: [], obrigatorios: [], iaDoMesUsd: 0 }),
  'GET /mister/para-voce/contagem': () => ({ espera: 0 }),
  'GET /mister/conversa': () => ({}),
  'GET /marketing/liame/cartao': () => ({}),
};

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  modulos: { mister: true, avaliacoes_com_resposta: true },
  /** A lista de cada filtro, como a tela pede: "sit=mandar", "busca=helena". */
  telas: R.telas,
  /** filtro → a lista maior, depois do "Mostrar mais". */
  maisLinhas: {},
  /** id → a gaveta. O id que não está aqui não existe mais. */
  gavetas: { ...porId(R.gavetas), ...porId(A_PARTE), [R['registro · o problema'].id]: R['registro · o problema'] },
  brindes: R.brindes,
  pin: R['pin · com o PIN'],
  /** O registro de cada mês e filtro, e as que a equipe anotou. */
  registro: R.registro,
  anotadas: { [R['registro · a anotada'].id]: R['registro · a anotada'] },
  ajustes: R.ajustes,
  /** rota → o que muda neste servidor a cada resposta que dá certo. */
  depois: {},
  ...doServidor(),
  ...mudou,
});
/** O mesmo servidor, com uma lista só: a sem filtro. */
export const comATela = (nome, mudou = {}) => servidor({ telas: { '': R[nome] }, ...mudou });

const atender = quemAtende({
  respostas: R,
  raiz: [BASE, DO_MES, '/avaliacoes'],
  deSempre: DE_SEMPRE,
  doApp: DO_APP,
  daParte: [MANDAR, CONFERIR, PEDIR_FOTO, NAO_MANDAR, VOLTAR_ATRAS, ESPERAR, PEDIR, CHEGOU, LIMITE, MODELO, ANOTAR, MUDAR, TIRAR, SALVAR],
  // O que a gravação devolveu é o que a próxima leitura traz.
  guardar: (S, r, id, rota) => {
    if (r.passos) S.gavetas = { ...S.gavetas, [r.id]: r };
    if (r.anotadaDia) S.anotadas = { ...S.anotadas, [r.id]: r };
    if (rota === SALVAR) S.ajustes = r;
    if (rota === TIRAR) S.anotadas = { ...S.anotadas, [id]: undefined };
    Object.assign(S, S.depois[rota]?.shift());
  },
});

export const TITULO = '#quem-teve-problema-titulo';
export const TITULO_DO_MES = '#registro-do-mes-titulo';
export const palco = (meios) =>
  oPalco(meios, {
    arquivo: 'quem-teve-problema.mjs', atender, pessoas: PESSOAS, servidor, caminho: '/atendimento/problemas', espera: TITULO,
    naPagina: async (page) => {
      await relogioEm(page, AGORA);
      await comALojaEscolhida(page, LOJAS[0].id);
    },
  });
