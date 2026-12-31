// O SERVIDOR SIMULADO e o palco do roteiro de "Arrumar nos aplicativos" (`lojas-nos-aplicativos.mjs`; mig 646 —
// `mockups/regem-lojas-nos-aplicativos.html`, AP-1 a AP-6, AP-14 e AP-15).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `lojas-nos-aplicativos-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `aplicativos-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Aqui nada decide o que um
// aplicativo respondeu: cada parte diz quais respostas gravadas vêm, na ordem, e o quadro da resposta passa a ser o que a leitura devolve.
// Nomes, números e horários são inventados.
import { readFileSync } from 'node:fs';
import { doServidor, palco as oPalco, quemAtende } from './aplicativos-palco.mjs';
import { fotoDoVisor } from './cozinha.mjs';

export { envios, segurar, tocar, vezes, voltouAAba } from './aplicativos-palco.mjs';

export const R = JSON.parse(readFileSync(new URL('./lojas-nos-aplicativos-respostas.json', import.meta.url), 'utf8'));

const BASE = '/lojas-nos-aplicativos';
export const LIGADO = `GET ${BASE}/disponivel`;
export const QUADRO = `GET ${BASE}`;
export const RELER = `POST ${BASE}/reler`;
export const ARRUMAR = `POST ${BASE}/arrumar`;
export const ACOMPANHAR = `POST ${BASE}/acompanhar`;
export const ACERTAR = `POST ${BASE}/acertar`;
export const FOTO = `POST ${BASE}/foto`;
export const DE_PROPOSITO = `POST ${BASE}/de-proposito`;
export const VOLTAR_A_AVISAR = `POST ${BASE}/voltar-a-avisar`;
export const HOJE_NAO_ABRE = `POST ${BASE}/hoje-nao-abre`;
export const JA_MUDEI = `POST ${BASE}/ja-mudei`;
export const PEDIR = `POST ${BASE}/pedir`;
export const PAUSAR_A_LOJA = `POST ${BASE}/pausar-loja`;
export const REABRIR = `POST ${BASE}/reabrir-loja`;
export const O_PIN = `GET ${BASE}/pin`;
export const AJUSTES = `GET ${BASE}/ajustes`;
export const SALVAR = `PUT ${BASE}/ajustes`;
export const CRIAR_O_PIN = 'PATCH /mister/pin-de-aprovacao';
/** As que só respondem com o que a parte mandou responder. */
const DA_PARTE = [ARRUMAR, ACERTAR, FOTO, DE_PROPOSITO, VOLTAR_A_AVISAR, HOJE_NAO_ABRE, JA_MUDEI, PEDIR, PAUSAR_A_LOJA, REABRIR];

/** A foto que "subiu": no armazenamento do Regem, com o endereço que a tela sabe ler. */
export const FOTO_GUARDADA = 'https://exemplo.supabase.co/storage/v1/object/public/fotos/prato.png';
export const A_FOTO = fotoDoVisor('prato.png');

/** O aplicativo ainda não respondeu: a tela pergunta de novo pelos mesmos. */
const aindaIndo = (ids) => ({ ...R['abrir · ainda indo'], resultado: { ...R['abrir · ainda indo'].resultado, acompanhar: ids } });
const comOsAjustes = (antes, corpo) => ({ ...antes, valores: { ...antes.valores, ...corpo } });

/** O que cada rota responde quando a parte não pede outra coisa. */
const DE_SEMPRE = {
  [LIGADO]: (S) => S.ligado,
  [QUADRO]: (S) => S.quadro,
  [RELER]: (S) => S.quadro,
  [ACOMPANHAR]: (_, { corpo }) => aindaIndo(corpo.ids),
  [O_PIN]: (S) => S.pin,
  [AJUSTES]: (S) => S.ajustes,
  [SALVAR]: (S, { corpo }) => (S.ajustes = comOsAjustes(S.ajustes, corpo)),
};
/** O resto da Gestão do catálogo e do Mister, que têm os roteiros deles: só o que a tela precisa para abrir. */
const DO_APP = {
  'GET /modulos/meus': () => ({ mister: true }),
  'GET /integracoes/publicar/canais': () => ({ totem: false, tv: false, semConexao: false }),
  'GET /produtos': (S) => produtosDe(S),
  'GET /produtos/categorias': () => [],
  'GET /produtos/ifood-pelo-orzuni': () => ({ ligado: true }),
  'GET /produtos/precos-na-99': () => ({ ligado: true }),
  'GET /catalogo/conferencia/ligada': (S) => ({ ligada: S.comAsOutras }),
  'GET /lucro-do-prato/disponivel': (S) => ({ ligado: S.comAsOutras }),
  'POST /midia/upload': (S) => {
    S.fotoDoCadastro = FOTO_GUARDADA;
    return { url: FOTO_GUARDADA, path: 'fotos/prato.png' };
  },
  [CRIAR_O_PIN]: () => ({ disponivel: true, criadoEm: '2026-12-30T12:00:00Z', trocadoEm: '2026-12-30T12:00:00Z' }),
  'GET /mister/avisos': () => ({ destinos: [{ id: 'presidente', nome: 'WhatsApp do presidente' }], avisos: [] }),
  'GET /mister/relatorios': () => ({ relatorios: [] }),
  // O gerente não tem "Avisos e relatórios": para ele, o Mister abre em "Para você", que cai se a leitura vier sem os campos.
  'GET /mister/para-voce': (S) => ({ nivel: S.quem, nome: PESSOAS[S.quem].nome, lidoEm: new Date().toISOString(), lojas: [], whatsapp: { ligado: true, pausadoEm: null }, contagens: { espera: 0, andamento: 0, feita: 0, guardado: 0, vencida: 0 }, areas: [], itens: [], cortado: false }),
  'GET /mister/para-voce/faz': () => ({ tarefas: [], obrigatorios: [], iaDoMesUsd: 0 }),
  'GET /mister/para-voce/contagem': () => ({ espera: 0 }),
  'GET /mister/conversa': () => ({}),
  'GET /marketing/liame/cartao': () => ({}),
};
/** Os produtos do cadastro, pelas linhas do quadro da loja do desenho. A foto só o pernil ganha, e só depois que ela sobe. */
const produtosDe = (S) =>
  R['quadro · presidente'].linhas
    .filter((l) => l.produtoId)
    .map((l, i) => ({
      id: l.produtoId, nome: l.nome, codigo: `P${i + 1}`, categoriaId: null, tipo: 'simples', precoVenda: '29.90', precoIfood: '29.90', preco99: '29.90', noIfood: true, na99: true, canaisPausados: [],
      disponivelBalcao: true, disponivelCardapio: true, ativo: true, pausadoEstoque: false, destaque: false, imagemRef: l.assunto === 'foto' ? S.fotoDoCadastro : null,
    }));

const PERM = { delivery: true, loja: { ver: true, criar: true, editar: true, excluir: true } };
const A_LOJA = R['quadro · presidente'].agora[0].id;
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: A_LOJA, perm: PERM },
  supervisao: { cat: 'supervisao', perfil: 'supervisao', nome: 'Rafael Nunes', uni: A_LOJA, perm: PERM },
};

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  /** O que `GET disponivel` devolve. */
  ligado: R['disponível'],
  quadro: R['quadro · presidente'],
  pin: R['pin · com o PIN'],
  ajustes: R.ajustes,
  /** As abas "Conferir com os apps" e "Lucro de cada prato" também ligadas. */
  comAsOutras: false,
  fotoDoCadastro: null,
  ...doServidor(),
  ...mudou,
});
const atender = quemAtende({
  respostas: R, raiz: BASE, deSempre: DE_SEMPRE, doApp: DO_APP, daParte: DA_PARTE,
  // O que a gravação devolveu é o que a leitura seguinte mostra.
  guardar: (S, r) => {
    const novo = r.quadro ?? (r.linhas ? r : null);
    if (novo) S.quadro = novo;
  },
  semRota: (rota) => (rota.startsWith('GET /catalogo/conferencia/') ? { status: 404, corpo: { message: 'sem conferência' } } : undefined),
});

/** Abrir a aba "Arrumar nos aplicativos" da Gestão do catálogo, com a foto que "subiu" ao armazenamento. */
export const palco = (meios) =>
  oPalco(meios, {
    arquivo: 'lojas-nos-aplicativos.mjs', atender, pessoas: PESSOAS, servidor, caminho: '/catalogo?aba=aplicativos', espera: '#aplicativos-titulo',
    naPagina: (page) => page.route(FOTO_GUARDADA, (r) => r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: A_FOTO.buffer })),
  });
