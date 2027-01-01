// O servidor simulado do roteiro `cameras-e-vazamento`: as câmeras, o caso de vazamento, a folha e os ajustes, com as respostas que os serviços
// devolveram num banco de teste (`cameras-e-vazamento-respostas.json`, gravado e conferido pela `dados-da-loja-pg.spec.ts` com GRAVAR_RESPOSTAS=1).
// Cada ação leva a loja ou o caso à resposta gravada seguinte; só a lista de lojas das câmeras é montada aqui, e o roteiro prova que ela bate com a
// gravada. Nomes e números são inventados.
import { readFileSync } from 'node:fs';
import { responder } from './comum.mjs';
import { antes, arquivoPdf, corpoDo, devolver, imagem, UUID } from './dados-da-loja.mjs';

export const R = JSON.parse(readFileSync(new URL('./cameras-e-vazamento-respostas.json', import.meta.url), 'utf8'));
export const [CENTRO, NORTE] = R.casos.lojas;
/** As câmeras de uma loja, o caso e a folha como foram gravados. */
export const L = (nome) => R[`cameras · ${nome}`].loja;
export const C = (nome) => R[`caso · ${nome}`];
export const F = (nome) => R[`folha · ${nome}`];
const DE_INICIO = ['aberto, com quem ajuda', 'whatsapp, com os envios', 'outro', 'errada', 'servidor'];
const DA_GERENCIA = ['gerente', 'gerente, é dela'];
export const ID = {
  aparelho: C('aberto').id, whatsapp: C('whatsapp').id, outro: C('outro').id, errada: C('errada').id, servidor: C('servidor').id, gerente: C('gerente').id, dela: C('gerente, é dela').id,
};

export const CAMERAS = 'GET /dados-da-loja/cameras';
export const MUDAR = 'PUT /dados-da-loja/cameras';
export const ACERTO = 'POST /dados-da-loja/cameras/acerto';
export const CONFERI = 'POST /dados-da-loja/cameras/conferi';
export const FOTO = 'GET /dados-da-loja/cameras/fotos/:id';
export const PLACA = 'GET /dados-da-loja/placa';
export const FOLHA = 'GET /dados-da-loja/folha';
export const CONFERI_FOLHA = 'POST /dados-da-loja/folha/conferi';
export const PDF_DA_FOLHA = 'GET /dados-da-loja/folha/pdf';
export const CASOS = 'GET /dados-da-loja/casos';
export const ABRIR = 'POST /dados-da-loja/casos';
export const OPCOES = 'GET /dados-da-loja/casos/opcoes';
export const CASO = 'GET /dados-da-loja/casos/:id';
export const REGISTRO = 'GET /dados-da-loja/casos/:id/registro';
export const CONTATO = 'GET /dados-da-loja/advogado';
export const MUDAR_CONTATO = 'PUT /dados-da-loja/advogado';
export const AJUSTES = 'GET /dados-da-loja/ajustes';
export const SALVAR = 'PUT /dados-da-loja/ajustes';
/** Uma ação no caso: `doCaso('passo')`. */
export const doCaso = (acao) => `POST /dados-da-loja/casos/:id/${acao}`;

/** Um acerto feito → as câmeras da loja como passam a ficar. */
const DEPOIS_DO_ACERTO = {
  norte: 'norte, virada', 'norte, virada': 'norte, sem o técnico', 'norte, sem o técnico': 'norte, 30 dias', 'norte, 30 dias': 'norte, certa', centro: 'centro, certa', gerente: 'centro, certa',
};
/** ação → o caso de agora → [a resposta gravada, o caso que a tela passa a mostrar]. */
const PASSOS = {
  sessoes: {
    aberto: ['guardado', 'sem o Regem'], 'aberto, com quem ajuda': ['guardado', 'sem o Regem'], 'gerente, é dela': ['sessoes · quem tocou usava', 'gerente, é dela'],
  },
  aparelho: { 'sem o Regem': ['guardado', 'aparelho desligado'], gerente: ['guardado', 'gerente, aparelho desligado'], servidor: ['guardado', 'servidor'] },
  pins: { 'aparelho desligado': ['guardado', 'PIN trocado'] },
  // Depois do boletim, faltam dois passos: a gravação seguinte já traz os dois feitos.
  passo: {
    'PIN trocado': ['guardado', 'WhatsApp tirado'], 'WhatsApp tirado': ['guardado', 'chip bloqueado'], 'chip desmarcado': ['guardado', 'boletim feito'], 'boletim feito': ['guardado', 'passos feitos'],
    'gerente, aparelho desligado': ['guardado', 'gerente, boletim feito'], 'gerente, boletim feito': ['guardado', 'gerente, passos feitos'],
  },
  desmarcar: { 'chip bloqueado': ['guardado', 'chip desmarcado'] },
  fotos: { 'passos feitos': ['guardado', 'com foto de cliente'] },
  respostas: { 'com foto de cliente': ['guardado', 'respondido'] },
  dms: { respondido: ['dms · mandado', 'DMS avisada'] },
  advogado: { 'DMS avisada': ['advogado · mandado', 'com o advogado'], whatsapp: ['advogado · aberto', 'whatsapp, com os envios'] },
  corrigir: { 'com o advogado': ['guardado', 'corrigido'] },
  avisei: { corrigido: ['guardado', 'pessoas avisadas'], 'pessoas avisadas': ['guardado', 'ANPD avisada'], 'outro, não avisar': ['guardado', 'outro, avisou depois'] },
  'nao-avisar': { outro: ['guardado', 'outro, não avisar'] },
  declarei: { 'ANPD avisada': ['guardado', 'declarado'] },
  completei: { declarado: ['guardado', 'guardado'] },
};
/** O que houve → o caso que nasce. */
const NASCE = { aparelho: 'aberto', whatsapp: 'whatsapp', pessoa_errada: 'errada', outro: 'outro' };

export function servidor(mudou = {}) {
  const gerente = mudou.nivel === 'gerente';
  return {
    nivel: 'presidente',
    /** Cada chamada, com a consulta: "GET /dados-da-loja/cameras?lojaId=…". */
    pedidos: [],
    /** Cada envio: a rota (com `:id`), de quem é e o corpo, campo a campo. */
    envios: [],
    /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
    desconhecidos: [],
    /** A loja → as câmeras gravadas que ela mostra agora; `abre`: a que aparece sem escolha. */
    cameras: gerente ? { [CENTRO.id]: 'gerente' } : { [CENTRO.id]: 'centro', [NORTE.id]: 'norte' },
    abre: gerente ? CENTRO.id : NORTE.id,
    folha: 'nunca',
    casos: gerente ? R['casos · gerente'] : R.casos,
    /** O caso → como ele está agora. */
    visao: Object.fromEntries((gerente ? DA_GERENCIA : DE_INICIO).map((nome) => [C(nome).id, nome])),
    lista: gerente ? R['lista · gerente'] : R.lista,
    /** A loja → quem trabalha nela e os aparelhos dela. */
    opcoes: gerente ? { [CENTRO.id]: 'gerente' } : { [CENTRO.id]: 'centro', [NORTE.id]: 'norte' },
    ajustes: R.ajustes,
    advogado: 'advogado',
    pin: 'pin',
    /** ação → o passo que vale no lugar do da tabela. */
    passos: {},
    /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
    portoes: {},
    /** rota → quantas vezes ainda responde 500. */
    falhas: {},
    /** rota → as recusas gravadas que as próximas chamadas devolvem. */
    recusas: {},
    ...mudou,
  };
}

/** A loja que a pessoa escolheu, ou a que mais precisa, com o que cada uma pede ao lado do nome. */
export function asCameras(S, pedida) {
  const lojas = Object.values(S.cameras)
    .map(L)
    .map((l) => ({ id: l.id, nome: l.nome, hoje: l.hoje, situacao: l.situacao, acertos: l.acertar.length }));
  const id = lojas.some((l) => l.id === pedida) ? pedida : S.abre;
  return { papel: S.nivel, lojas, loja: lojas.length ? L(S.cameras[id]) : null };
}

/** As câmeras mudaram: a loja passa a outra gravação, e a resposta leva a versão dela. */
function mudaram(route, S, lojaId, seguinte, resposta) {
  S.cameras = { ...S.cameras, [lojaId]: seguinte };
  return responder(route, { ...R[resposta], versao: L(seguinte).versao });
}
/** Uma ação no caso: a versão tem de ser a que está valendo, e a resposta é a gravada, com o número e a versão deste caso. */
function agir(route, S, id, acao, corpo) {
  const agora = S.visao[id];
  const passo = S.passos[acao] ?? PASSOS[acao]?.[agora];
  if (!agora || !passo) return null;
  if (Number(corpo.versao) !== C(agora).versao) return devolver(route, R['recusa · mudou']);
  const [resposta, seguinte] = passo;
  S.visao = { ...S.visao, [id]: seguinte };
  return responder(route, { ...R[resposta], id, numero: C(seguinte).numero, versao: C(seguinte).versao });
}

export async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  S.pedidos.push(`${metodo} ${p}${u.search}`);
  // Sem a conferência pela câmera na empresa, a porta das câmeras diz que não existe, e a tela é a de sempre (`recorte-do-balcao.mjs` tem as outras).
  if (p === '/camera-e-foto/cameras') return responder(route, { statusCode: 404, code: 'NAO_ENCONTRADO', message: 'Não encontrado.' }, 404);
  if (!p.startsWith('/dados-da-loja/')) return responder(route, p === '/modulos/meus' || metodo !== 'GET' ? {} : []);

  const id = p.match(UUID)?.[0];
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, id, corpo });
  if (await antes(route, S, rota)) return undefined;

  if (metodo === 'POST' && id) {
    const feito = agir(route, S, id, p.split('/').pop(), corpo);
    if (feito) return feito;
  }
  const lojaId = corpo?.lojaId;
  const outraVersao = lojaId && 'versao' in corpo && S.cameras[lojaId] && corpo.versao !== L(S.cameras[lojaId]).versao;
  switch (rota) {
    case CAMERAS:
      return responder(route, asCameras(S, u.searchParams.get('lojaId')));
    case MUDAR:
      if (outraVersao) return devolver(route, R['recusa · câmeras mudaram']);
      return mudaram(route, S, lojaId, corpo.tem ? (lojaId === NORTE.id ? 'norte, falta dizer' : 'centro, mudada') : 'centro, sem câmera', 'mudar');
    case ACERTO:
      return mudaram(route, S, lojaId, DEPOIS_DO_ACERTO[S.cameras[lojaId]], 'acerto');
    case CONFERI:
      if (outraVersao) return devolver(route, R['recusa · câmeras mudaram']);
      return mudaram(route, S, lojaId, 'centro, conferida', 'conferi');
    case FOTO:
      return route.fulfill({ status: 200, contentType: 'image/png', body: imagem().buffer });
    case PLACA:
    case PDF_DA_FOLHA:
    case REGISTRO:
    case 'GET /dados-da-loja/casos/:id/anexos/:id':
      return arquivoPdf(route);
    case FOLHA:
      return responder(route, F(S.folha));
    case CONFERI_FOLHA:
      if (corpo.visto !== F(S.folha).visto) return devolver(route, R['recusa · folha mudou']);
      S.folha = 'conferida';
      return responder(route, R['conferi da folha']);
    case CASOS:
      return responder(route, S.casos);
    case OPCOES:
      return responder(route, R[`opcoes · ${S.opcoes[u.searchParams.get('lojaId')]}`]);
    case ABRIR: {
      const nasce = S.nivel === 'gerente' ? 'gerente' : NASCE[corpo.oQue];
      S.visao = { ...S.visao, [C(nasce).id]: nasce };
      return responder(route, { ...R.abrir, id: C(nasce).id, numero: C(nasce).numero, versao: C(nasce).versao });
    }
    case CASO:
      return S.visao[id] ? responder(route, C(S.visao[id])) : devolver(route, R['recusa · caso não encontrado']);
    case CONTATO:
      return responder(route, R[S.advogado]);
    case MUDAR_CONTATO:
      S.advogado = 'advogado';
      if (S.visao[ID.aparelho] === 'aberto') S.visao = { ...S.visao, [ID.aparelho]: 'aberto, com quem ajuda' };
      return responder(route, R.advogado);
    case AJUSTES:
      return responder(route, S.ajustes);
    case SALVAR: {
      const { versao, ...campos } = corpo;
      S.ajustes = { ...S.ajustes, ...campos, versao: versao + 1 };
      return responder(route, S.ajustes);
    }
    case 'GET /dados-da-loja/pin':
      return responder(route, R[S.pin]);
    case 'GET /dados-da-loja/pedidos':
      return responder(route, S.lista);
  }
  S.desconhecidos.push(rota);
  return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
}

/** Os corpos que a tela mandou para uma rota, em ordem. */
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** Quantas vezes a tela pediu este endereço, com ou sem consulta. */
export const lidas = (S, rota) => S.pedidos.filter((x) => x === rota || x.startsWith(`${rota}?`)).length;

// ── tudo o que o servidor mandou: a tela tem de mostrar cada pedaço ──
const daLinha = (x) => [x.titulo, x.texto, x.marca];
const doPar = (x) => [x.rotulo, x.valor, x.nota];
const doPasso = (p) => [p.titulo, p.texto, p.marca, p.botao];
/** Só o que tem texto. */
const juntos = (...t) => t.flat(2).filter(Boolean);

export const textosDasCameras = (l) =>
  juntos(
    l.onde, l.faixa.titulo, l.faixa.texto,
    l.tem ? juntos(l.acertar.map((a) => [a.titulo, a.detalhe, a.botao]), l.cameras.map(daLinha), l.placas.map(daLinha), l.lei.nome, l.lei.texto, l.lei.lidaEm && `Lida em ${l.lei.lidaEm}.`, l.combinado.map(doPar)) : [],
  );
export const textosDoCaso = (c) =>
  juntos(
    c.titulo, c.cabeca, c.faixa.titulo, c.faixa.texto, c.passos.map(doPasso), c.anexos.map((a) => a.quando),
    c.papel === 'gerente'
      ? []
      : juntos(
          c.prazos.map(daLinha), c.dica, c.tinha.titulo, c.tinha.itens.map(daLinha),
          c.acoes.includes('responder') ? juntos(c.perguntas.map(daLinha), c.dicaDasPerguntas) : [],
          c.decisao.map(doPar), c.aconteceu.map((e) => [e.quando, e.texto]), c.envios.map((e) => e.quando),
        ),
  );
export const textosDaFolha = (f) =>
  juntos(
    f.faixa.titulo, f.faixa.texto, f.linhas.map((l) => [l.titulo, l.oQue, l.paraQue, l.quemVe, l.ateQuando, l.nota, ...l.perfis]), f.suporte.texto, f.suporte.onde, f.naoSai,
    f.copias?.map(daLinha) ?? [], f.notas?.map(daLinha) ?? [], f.conferida && `Conferida em ${f.conferida.dia}, por ${f.conferida.quem}.`,
  );
export const textosDosPedidos = (d) =>
  d.papel === 'gerente'
    ? juntos(d.casos.map((c) => [c.nome, c.texto]), d.partes.map((p) => [p.titulo, p.texto]), d.cameras.map((c) => [c.titulo, c.texto, c.botao]), d.pedidos.map((p) => [p.titulo, p.texto]))
    : juntos(d.casos.faixa && [d.casos.faixa.titulo, d.casos.faixa.texto], d.casos.pede.map((c) => [c.nome, c.texto]), d.dias.map((x) => [x.dia, x.texto, x.qual]), d.itens.map((i) => [i.nome, i.quem, i.quer]));
