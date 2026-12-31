// O SERVIDOR SIMULADO e o palco do roteiro de "Cancelamentos para contestar" (`cancelamentos-para-contestar.mjs`; mig 661 —
// `mockups/regem-lojas-nos-aplicativos.html`, AP-8 a AP-11 e AP-15).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `cancelamentos-para-contestar-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `cancelamentos-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Cada passo guarda a resposta
// dele e o quadro que a leitura seguinte devolve. Os números, as lojas e os valores são inventados.
import { readFileSync } from 'node:fs';
import { doServidor, palco as oPalco, quemAtende } from './aplicativos-palco.mjs';
import { historicoDoCaso, pedidoDoCaso } from './comum.mjs';

export { deQuais, envios, segurar, tocar, vezes, voltouAAba } from './aplicativos-palco.mjs';

export const R = JSON.parse(readFileSync(new URL('./cancelamentos-para-contestar-respostas.json', import.meta.url), 'utf8'));

const BASE = '/lojas-nos-aplicativos/cancelamentos';
export const LIGADO = `GET ${BASE}/disponivel`;
export const QUADRO = `GET ${BASE}`;
export const ABRIR = `GET ${BASE}/:id`;
export const CONTESTEI = `POST ${BASE}/:id/contestei`;
export const RESPONDEU = `POST ${BASE}/:id/respondeu`;
export const VOLTOU = `POST ${BASE}/:id/voltou`;
export const LARGAR = `POST ${BASE}/:id/largar`;
export const MOTIVO = `POST ${BASE}/:id/motivo`;
export const DESFAZER = `POST ${BASE}/:id/desfazer`;

const DESENHO = R['quadro · presidente'];
export const daLinha = (numero, q = DESENHO) => q.linhas.find((l) => l.numero === numero);
/** A gaveta de cada pedido do desenho, pelo id que a tela pede. */
const asGavetas = () => Object.fromEntries(DESENHO.linhas.map((l) => [l.id, R[`gaveta · ${l.numero}`]]));

// ── Atendimento: a disputa do iFood que chegou agora ──────────────────────────────────────────────────────────────
const emMin = (min) => new Date(Date.now() + min * 60_000).toISOString();
/** O caso como a fila o devolve (`ifood-disputa.ts`). `acao`: de parte do pedido, ou o cancelamento inteiro. */
const casoDaDisputa = (acao) => ({
  id: 'c-disputa', tipo: 'disputa', canal: 'ifood', telefone: null, cliente: 'Joana R.', mensagem: 'O cliente abriu uma disputa no iFood.', prioridade: 'urgente', status: 'aberto',
  pedidoId: 'p-4871', pedidoNumero: '4871', pedidoNaPlataforma: '4871', pedidoStatus: 'entregue', responsavelId: null, responsavelNome: null, pegoEm: null, aguardandoDesde: null, prazoEm: emMin(12), situacao: 'fila',
  detalhe: {
    disputa: {
      id: 'd-1', pedidoExterno: 'ped-ifood-4871', acao, tipo: 'AFTER_DELIVERY', mensagem: 'O refrigerante não veio.', expiraEm: emMin(12), acaoAutomatica: 'ACCEPT_CANCELLATION',
      alternativas: [{ id: 'alt-1', tipo: 'REFUND', maxCentavos: 1290, minutos: [], motivos: [] }], motivosParaAceitar: [], fotos: [], itens: [{ nome: 'Refrigerante lata', codigo: 'P7', quantidade: 1, centavos: 690, motivo: null }], criadaEm: emMin(-1),
    },
  },
  criadoEm: emMin(-1), posicao: 1,
  triagem: { nivel: 1, nome: 'Imediato', base: 1, ia: null, sinais: [], subiuPelaEspera: 0, alvoEm: null, manual: null, porque: 'Disputa do iFood', historico: [] },
});
const aFila = (S) => ({
  casos: S.disputa ? [casoDaDisputa(S.disputa)] : [],
  contagens: { abertos: S.disputa ? 1 : 0, comPrazo: S.disputa ? 1 : 0, naFila: S.disputa ? 1 : 0, comigo: 0, aguardando: 0, resolvidosHoje: 0 },
  eu: 'u1', triagem: { alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2 }, equipe: null,
});

const PERM = { delivery: true, pedidos: { ver: true, criar: true, editar: true, excluir: true }, loja: { ver: true, editar: true } };
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: 'loja-centro', perm: PERM },
  /** Quem só atende: vê a disputa, e não tem a parte. */
  equipe: { cat: 'execucao', perfil: 'execucao', nome: 'Rafael Nunes', uni: 'loja-centro', perm: PERM },
};

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  /** O que `GET disponivel` devolve. */
  ligado: R['disponível · presidente'],
  quadro: DESENHO,
  /** id → a gaveta. O id que não está aqui não existe para esta pessoa. */
  gavetas: asGavetas(),
  /** A disputa aberta em Atendimento: a ação que o cliente pediu, ou nenhuma. */
  disputa: null,
  ...doServidor(),
  ...mudou,
});

const atender = quemAtende({
  respostas: R,
  raiz: BASE,
  deSempre: {
    [LIGADO]: (S) => S.ligado,
    [QUADRO]: (S) => S.quadro,
    [ABRIR]: (S, { id }) => S.gavetas[id] ?? R['recusa · não existe'],
  },
  doApp: {
    'GET /modulos/meus': () => ({ mister: true }),
    'GET /atendimento/fila': aFila,
    'GET /atendimento/conversas-agora': () => ({ conversas: [], roboResponde: false }),
    'GET /atendimento/c-disputa/pedido': () => ({ pedido: pedidoDoCaso() }),
    'GET /atendimento/c-disputa/historico': () => historicoDoCaso(),
    'GET /atendimento/c-disputa/entregador': () => ({ entregador: null, appLigado: false, podeAvisar: false, porQueNao: null, motivos: [], avisos: [] }),
    'GET /atendimento/c-disputa/chat': () => ({ disponivel: false, canal: 'ifood', ponte: { ligada: false, responde: false }, mensagens: [] }),
    'GET /mister/para-voce/contagem': () => ({ espera: 0 }),
  },
  daParte: [CONTESTEI, RESPONDEU, VOLTOU, LARGAR, MOTIVO, DESFAZER],
  corpoDe: (r) => r.resposta ?? r,
  // O passo muda a gaveta daquele pedido e a lista: é o que as leituras seguintes mostram.
  guardar: (S, r, id) => {
    if (!r.resposta) return;
    S.quadro = r.quadro;
    S.gavetas = { ...S.gavetas, [id]: r.resposta.gaveta };
  },
});

export const palco = (meios) =>
  oPalco(meios, { arquivo: 'cancelamentos-para-contestar.mjs', atender, pessoas: PESSOAS, servidor, caminho: '/atendimento/cancelamentos', espera: '#cancelamentos-titulo' });
