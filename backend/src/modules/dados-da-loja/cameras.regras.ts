import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { GUARDA_MAX, GUARDA_PADRAO } from './dados.regras';

// AS CÂMERAS DA LOJA — as contas puras da fase CD2 (protótipo `mockups/regem-dados-da-loja.html`, aba "Câmeras", CD-8 e CD-9). A tela, a
// gravação e o aviso do Mister leem daqui, para nunca dizerem coisas diferentes (V74). A prova é o próprio script do protótipo.
//
// ESTA PEÇA NÃO VÊ, NÃO RECEBE E NÃO GUARDA IMAGEM DE CÂMERA. Aqui só existe o que a loja COMBINOU: onde tem câmera, a placa, quem vê, por
// quantos dias o gravador guarda e o som. Não há endereço de câmera, vídeo nem senha de gravador em lugar nenhum desta peça (uma spec varre).
// A única imagem que chega ao Regem é o recorte do balcão do caixa (mig 667), de outra peça: `modules/camera-e-foto/recortes.service.ts`.
//
// Câmera em banheiro, vestiário ou provador não se cadastra: o servidor recusa, com o motivo. A que fica no corredor e PEGA A PORTA de um
// deles se cadastra, porque existe de verdade, e entra no alto do "Para acertar" até alguém virar.

// ── onde tem câmera ───────────────────────────────────────────────────────────
export type Lugar =
  | 'entrada' | 'salao' | 'caixa' | 'cozinha' | 'corredor' | 'estoque' | 'fundos' | 'escritorio' | 'refeitorio' | 'estacionamento' | 'outro';
export const LUGARES: readonly Lugar[] = [
  'entrada', 'salao', 'caixa', 'cozinha', 'corredor', 'estoque', 'fundos', 'escritorio', 'refeitorio', 'estacionamento', 'outro',
];
/** O nome na lista, e como ele entra no meio da frase ("a câmera do corredor", "a placa na porta dos fundos"). */
const DIZ: Record<Exclude<Lugar, 'outro'>, [nome: string, do_: string, no: string]> = {
  entrada: ['Entrada', 'da entrada', 'na entrada'],
  salao: ['Salão', 'do salão', 'no salão'],
  caixa: ['Caixa', 'do caixa', 'no caixa'],
  cozinha: ['Cozinha', 'da cozinha', 'na cozinha'],
  corredor: ['Corredor', 'do corredor', 'no corredor'],
  estoque: ['Estoque', 'do estoque', 'no estoque'],
  fundos: ['Porta dos fundos', 'da porta dos fundos', 'na porta dos fundos'],
  escritorio: ['Escritório', 'do escritório', 'no escritório'],
  refeitorio: ['Refeitório', 'do refeitório', 'no refeitório'],
  estacionamento: ['Estacionamento', 'do estacionamento', 'no estacionamento'],
};
export const NOME_DO_LUGAR: Record<Lugar, string> = {
  ...(Object.fromEntries(Object.entries(DIZ).map(([k, v]) => [k, v[0]])) as Record<Exclude<Lugar, 'outro'>, string>),
  outro: 'Outro lugar',
};
/** O nome da câmera: o do lugar, ou o que a loja escreveu ("Salão de cima", "Varanda"). */
export const nomeDaCamera = (c: Pick<CameraDaLoja, 'lugar' | 'nome'>): string => c.nome || NOME_DO_LUGAR[c.lugar];
/** "na porta dos fundos". */
export const noLugar = (l: Exclude<Lugar, 'outro'>): string => DIZ[l][2];
const aCamera = (c: Pick<CameraDaLoja, 'lugar' | 'nome'>): string =>
  c.nome || c.lugar === 'outro' ? `a câmera "${nomeDaCamera(c)}"` : `a câmera ${DIZ[c.lugar][1]}`;

// ── onde câmera nunca fica ────────────────────────────────────────────────────
export type LugarIntimo = 'banheiro' | 'vestiario' | 'provador' | 'dormitorio';
export const NOME_DO_INTIMO: Record<LugarIntimo, string> = { banheiro: 'banheiro', vestiario: 'vestiário', provador: 'provador', dormitorio: 'dormitório' };
const INTIMOS: readonly [LugarIntimo, RegExp][] = [
  ['banheiro', /\b(banheir\w*|lavabos?|toalet\w*|toilet\w*|sanitarios?|wc|privadas?|mictorios?|chuveiros?|duchas?|fraldarios?)\b/],
  ['vestiario', /\b(vestiari\w*|vestuarios?|trocador\w*|troca de roupas?)\b/],
  ['provador', /\b(provador\w*)\b/],
  ['dormitorio', /\b(dormitorios?|alojamentos?)\b/],
];
const semAcento = (t: unknown): string => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/w\.\s*c\b\.?/g, 'wc');
/** O lugar íntimo escrito no texto, ou nulo. Escrito com ou sem acento, no singular ou no plural. */
export function lugarIntimo(texto: unknown): LugarIntimo | null {
  const t = semAcento(texto);
  return INTIMOS.find(([, padrao]) => padrao.test(t))?.[0] ?? null;
}
/**
 * O que a loja escreveu em "O que ela pega". A câmera que pega a PORTA de um deles existe de verdade: entra, e fica marcada para virar. A que diz
 * pegar o lugar, sem falar da porta, é uma câmera lá dentro: não entra.
 */
export function oQueElaPega(texto: unknown): { pegaPorta: boolean; recusa: LugarIntimo | null } {
  const [onde, t] = [lugarIntimo(texto), semAcento(texto)];
  if (!onde || /\b(nao|nunca|sem)\s+(pega|mostra|aparec|filma|ve)\w*/.test(t)) return { pegaPorta: false, recusa: null };
  const soAPorta = /\b(portas?|entradas?|acessos?|frente)\b/.test(t) && !/\bdentro\b/.test(t);
  return soAPorta ? { pegaPorta: true, recusa: null } : { pegaPorta: false, recusa: onde };
}

/** O endereço de uma câmera ou a senha de entrar nela, escritos em qualquer texto daqui. O Regem não vê a imagem, e também não guarda por onde se chega nela. */
const ENDERECO = /\b(rtsp|rtmp|https?|onvif):|\bwww\.|\b\d{1,3}(\.\d{1,3}){3}\b|\.(com|net|org|tv)\b/;
/** Na loja, "senha" é também a de chamar o pedido: a TV e o painel dela são um lugar como outro, e saem do texto antes da conferência. */
const CHAMA_O_PEDIDO = /\b(tv|televisao|telao|tela|painel|monitor|visor|totem|fila)\s+d[ae]s?\s+senhas?\b/g;
/** A de entrar vem com o valor junto ("senha: 1234", "senha 1234abc") ou diz de que ela é ("senha do gravador"). */
const SENHA_DE_ENTRAR =
  /\b(password|pwd)\b|\bsenhas?\s*[:=]|\bsenhas?\s+(e\s+)?((?=\S{3})\S*\d|admin\b)|\bsenhas?\s+d[aeo]s?\s+(gravador|camera|dvr|nvr|app|aplicativo|wi-?\s?fi|internet|rede|roteador|acesso)/;
/** "senha é…" só se conhece pelo acento: "chama a senha e entrega" é outra coisa, e "a senha é chamada ali" também. */
const A_SENHA_E = /\bsenhas?\s+é\s+(?!chamad|mostrad|entreg|retirad)/;
export function temEnderecoOuSenha(texto: unknown): boolean {
  const t = semAcento(texto);
  return ENDERECO.test(t) || SENHA_DE_ENTRAR.test(t.replace(CHAMA_O_PEDIDO, ' ')) || A_SENHA_E.test(String(texto ?? '').normalize('NFC').toLowerCase());
}

/** Por que a câmera não entra. A lei de Minas fala do banheiro, do vestiário e do provador; do dormitório, não. */
export const porQueNaoPode = (onde: LugarIntimo): string =>
  `Câmera em ${NOME_DO_INTIMO[onde]} não pode, nem para achar quem pegou alguma coisa. A Justiça do Trabalho condena quem filma a equipe ali${onde === 'dormitorio' ? '' : ', e em Minas Gerais a lei proíbe'}.`;
/** O motivo e, na tela, o que fazer quando ela só pega a porta. */
export const recusaDaCamera = (onde: LugarIntimo): string =>
  `${porQueNaoPode(onde)} Se ela fica em outro lugar e pega a porta, escolha esse lugar e marque que ela pega a porta: eu lembro de virar.`;

// ── o que a loja combinou ─────────────────────────────────────────────────────
/** Os dias que o presidente pode combinar (CD-9), e de quantos em quantos meses a pergunta volta. */
export const GUARDAS_DO_COMBINADO: readonly number[] = [15, 30, 60];
export const GUARDA_COMBINADA = GUARDA_PADRAO;
export const guardaCombinada = (v: unknown): number => (GUARDAS_DO_COMBINADO.includes(Number(v)) ? Number(v) : GUARDA_COMBINADA);
export const MESES_DE_NOVO: readonly number[] = [3, 6, 12];
export const MESES_DE_NOVO_PADRAO = 6;
export const mesesDeNovo = (v: unknown): number => (MESES_DE_NOVO.includes(Number(v)) ? Number(v) : MESES_DE_NOVO_PADRAO);
/** Os dias que o gravador guarda de verdade: um número inteiro, até um ano. */
export const guardaDoGravador = (v: unknown): number | null => (Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= GUARDA_MAX ? Number(v) : null);

export interface CameraDaLoja {
  id: string;
  lugar: Lugar;
  /** Só quando o nome do lugar não basta. */
  nome: string | null;
  /** O que ela pega, com as palavras da loja: "Mesas e entrada". Nunca a imagem. */
  mostra: string | null;
  /** Pega a porta do banheiro, do vestiário ou do provador: tem de virar. */
  pegaPorta: boolean;
}
/** Quem vê as imagens: alguém da equipe, quem instalou (e devia ter saído) ou a empresa que vigia. */
export type PapelDeQuemVe = 'equipe' | 'instalou' | 'empresa';
export const PAPEIS_DE_QUEM_VE: readonly PapelDeQuemVe[] = ['equipe', 'instalou', 'empresa'];
/** `saiu`: não trabalha mais na loja, e segue na lista de quem vê. */
export interface QuemVe { id: string; papel: PapelDeQuemVe; nome: string | null; colaboradorId: string | null; saiu?: boolean }
/** A placa fica num lugar da lista; "outro lugar" não diz a ninguém onde ela está. */
export type LugarDaPlaca = Exclude<Lugar, 'outro'>;
export const LUGARES_DA_PLACA = LUGARES.filter((l): l is LugarDaPlaca => l !== 'outro');
export interface PlacaDaLoja { lugar: LugarDaPlaca; postaEm: string | null }

export interface AsCameras {
  /** A loja tem câmera? Nulo: ninguém respondeu ainda, e nada se supõe (V37). */
  tem: boolean | null;
  cameras: readonly CameraDaLoja[];
  quem: readonly QuemVe[];
  placas: readonly PlacaDaLoja[];
  guardaDias: number | null;
  som: boolean | null;
  /** O dia em que alguém conferiu tudo pela última vez. */
  conferidaEm: string | null;
}

// ── para acertar ──────────────────────────────────────────────────────────────
/** O que está errado (e tem o botão "Já virei"), e o que ninguém disse ainda (e abre a gaveta de preencher). */
export type TipoDeAcerto = 'virei' | 'acesso' | 'gravador' | 'som' | 'placa';
export const TIPOS_DE_ACERTO: readonly TipoDeAcerto[] = ['virei', 'acesso', 'gravador', 'som', 'placa'];
export type FaltaDizer = 'dizer_onde' | 'dizer_quem' | 'dizer_guarda' | 'dizer_som';
export interface Acerto {
  tipo: TipoDeAcerto | FaltaDizer;
  /** A câmera, a pessoa ou o lugar da placa. */
  alvo: string | null;
  titulo: string;
  detalhe: string;
  botao: string;
  /** O nome do lugar da foto no diálogo; nulo quando não há o que fotografar. */
  foto: string | null;
  /** A frase do diálogo. */
  ajuda: string;
  /** No acerto do gravador, os dias combinados: a tela os devolve, para o servidor saber o que a pessoa viu no botão. */
  dias?: number;
}

const POR_ONDE_SE_ENTRA: Partial<Record<LugarDaPlaca, string>> = {
  entrada: 'É por onde o cliente entra',
  fundos: 'É por onde a equipe entra',
  estacionamento: 'É por onde o carro entra',
};
/** A porta que ela pega, tirada do que a loja escreveu; sem dizer qual, as três. */
export function portaQuePega(c: Pick<CameraDaLoja, 'mostra'>): string {
  const qual = lugarIntimo(c.mostra);
  return `Ela pega a porta do ${qual ? NOME_DO_INTIMO[qual] : 'banheiro ou do vestiário'}`;
}

/** Os lugares em que a placa é esperada: a entrada, sempre; a porta dos fundos e o estacionamento, quando têm câmera; e os que a loja pôs. */
export function placasDaLoja(c: Pick<AsCameras, 'cameras' | 'placas'>): PlacaDaLoja[] {
  const pedidas: LugarDaPlaca[] = ['entrada', ...(['fundos', 'estacionamento'] as const).filter((l) => c.cameras.some((x) => x.lugar === l))];
  const lugares = LUGARES_DA_PLACA.filter((l) => pedidas.includes(l) || c.placas.some((p) => p.lugar === l));
  return lugares.map((lugar) => ({ lugar, postaEm: c.placas.find((p) => p.lugar === lugar)?.postaEm ?? null }));
}

/**
 * O que falta acertar nesta loja, o mais grave primeiro: virar a câmera, tirar quem não devia ver, os dias, o som e as placas. Depois, o que
 * ninguém disse. Loja sem câmera, ou que ainda não respondeu, não tem o que acertar: a tela pergunta.
 */
export function paraAcertar(c: AsCameras, combinado: number): Acerto[] {
  if (c.tem !== true) return [];
  const l: Acerto[] = [];
  for (const cam of c.cameras.filter((x) => x.pegaPorta)) {
    l.push({
      tipo: 'virei', alvo: cam.id, titulo: `Virar ${aCamera(cam)}`, detalhe: portaQuePega(cam), botao: 'Já virei',
      foto: 'Foto da câmera no teto', ajuda: 'A foto é da câmera, não da imagem dela.',
    });
  }
  for (const q of c.quem.filter((x) => x.papel === 'instalou' || x.saiu)) {
    const quem = q.nome ? `de ${q.nome}` : q.papel === 'instalou' ? 'do técnico' : 'de quem saiu';
    l.push({
      tipo: 'acesso', alvo: q.id, titulo: `Tirar o acesso ${quem}`,
      detalhe: q.saiu ? 'Saiu da loja e ainda está na lista' : q.nome ? 'Quem instalou ainda vê tudo' : 'Ele instalou e ainda vê tudo',
      botao: 'Já tirei', foto: null, ajuda: 'Troque também a senha do gravador.',
    });
  }
  if (c.guardaDias !== null && c.guardaDias > combinado) {
    l.push({
      tipo: 'gravador', alvo: null, titulo: `Guardar ${combinado} dias, e não ${c.guardaDias}`, detalhe: 'Muda no gravador', botao: 'Já mudei', foto: null,
      ajuda: 'O gravador apaga sozinho o que passar disso.', dias: combinado,
    });
  }
  if (c.som === true) {
    l.push({
      tipo: 'som', alvo: null, titulo: 'Desligar o som', detalhe: 'O gravador está gravando conversa', botao: 'Já desliguei', foto: null,
      ajuda: 'Fica desligado até o advogado responder.',
    });
  }
  if (c.cameras.length) {
    for (const p of placasDaLoja(c).filter((x) => !x.postaEm)) {
      l.push({
        tipo: 'placa', alvo: p.lugar, titulo: `Pôr a placa ${noLugar(p.lugar)}`, detalhe: POR_ONDE_SE_ENTRA[p.lugar] ?? 'Ela precisa ser vista', botao: 'Já pus',
        foto: 'Foto da placa na parede', ajuda: 'Ela precisa aparecer antes de a pessoa entrar.',
      });
    }
  }
  const falta = (tipo: FaltaDizer, titulo: string, detalhe: string): void => void l.push({ tipo, alvo: null, titulo, detalhe, botao: 'Dizer', foto: null, ajuda: '' });
  if (!c.cameras.length) falta('dizer_onde', 'Dizer onde tem câmera', 'Um lugar por câmera, com o que ela pega');
  if (!c.quem.length) falta('dizer_quem', 'Dizer quem vê as imagens', 'E tirar quem não precisa');
  if (c.guardaDias === null) falta('dizer_guarda', 'Dizer por quantos dias o gravador guarda', 'Está no menu do gravador');
  if (c.som === null) falta('dizer_som', 'Dizer se o gravador grava o som', 'Está no menu do gravador');
  return l;
}

/** O acerto como vai a uma conversa. O título de tirar um acesso leva o nome de quem vê, e nome de pessoa não sai da tela. */
export const acertoSemNome = (a: Pick<Acerto, 'tipo' | 'alvo' | 'titulo'>, quem: readonly Pick<QuemVe, 'id' | 'papel'>[]): string =>
  a.tipo !== 'acesso' ? a.titulo : quem.find((q) => q.id === a.alvo)?.papel === 'instalou' ? 'Tirar o acesso de quem instalou' : 'Tirar o acesso de quem saiu da loja';

/** Onde a loja está: ninguém respondeu, não tem câmera, tem o que acertar, está na hora de perguntar de novo, ou certa. */
export type SituacaoDasCameras = 'sem_resposta' | 'sem_camera' | 'acertar' | 'perguntar' | 'certa';

/** O dia em que a pergunta volta: tantos meses depois da última vez (31/08 + 6 meses = 28/02). */
export const perguntoDeNovo = (conferidaEm: string, meses: number): string => somarMeses(conferidaEm, mesesDeNovo(meses));

export function situacaoDasCameras(c: AsCameras, combinado: number, meses: number, hoje: string): SituacaoDasCameras {
  if (c.tem === null) return 'sem_resposta';
  if (paraAcertar(c, combinado).length) return 'acertar';
  if (!c.conferidaEm || perguntoDeNovo(c.conferidaEm, meses) <= hoje) return 'perguntar';
  return c.tem ? 'certa' : 'sem_camera';
}

// ── a placa: onde é lei ───────────────────────────────────────────────────────
/** O texto que a cidade de São Paulo manda escrever; é o que vai em toda placa (CD-8). */
export const TEXTO_DA_PLACA = 'O ambiente está sendo filmado. As imagens gravadas são confidenciais e protegidas, nos termos da lei.';
export const LADO_DA_PLACA_CM = 30;

export interface LeiDaPlaca {
  /** 'lei': a cidade ou o estado manda. 'confirmar': ninguém confirmou ainda. 'sem_cidade': a loja não disse onde fica. */
  situacao: 'lei' | 'confirmar' | 'sem_cidade';
  /** Como a tela cita, e o que ela manda. */
  nome: string | null;
  texto: string;
  /** Onde está o texto oficial (só texto: o servidor nunca abre — V68), e o dia em que ele foi lido. */
  endereco: string | null;
  lidaEm: string | null;
}

const SAO_PAULO = 3550308;
const EM_MINAS = 'MG';
const LEI_DE_SAO_PAULO: LeiDaPlaca = {
  situacao: 'lei',
  nome: 'Lei 13.541/2003 e Decreto 43.236/2003, da cidade de São Paulo',
  texto: 'A placa é obrigatória na entrada e na saída, com letra preta em fundo amarelo e pelo menos 30 por 30 centímetros.',
  endereco: 'https://legislacao.prefeitura.sp.gov.br/leis/lei-13541-de-24-de-marco-de-2003',
  lidaEm: '2026-12-27',
};
const LEI_DE_MINAS: LeiDaPlaca = {
  situacao: 'lei',
  nome: 'Lei 15.435/2005, de Minas Gerais',
  texto: 'O aviso é obrigatório em todo lugar com câmera. E a lei proíbe câmera em banheiro, vestiário e provador.',
  endereco: 'https://www.almg.gov.br/legislacao-mineira/texto/LEI/15435/2005/',
  lidaEm: '2026-12-27',
};
const EM_QUALQUER_LUGAR = 'A lei de dados pede um aviso claro em qualquer lugar, e a placa resolve.';

/**
 * Se a placa é lei na cidade da loja. Só diz "é lei" o que alguém leu no texto oficial, com a data. No Rio, em Campinas e nas outras cidades
 * ninguém achou a lei ainda: a tela diz isso, sem inventar número.
 */
export function leiDaPlaca(lugar: { uf: string; codigoMunicipio: number | null; municipio: string | null } | null): LeiDaPlaca {
  if (!lugar) {
    return { situacao: 'sem_cidade', nome: null, texto: `Não sei em que cidade esta loja fica: escreva o endereço em Configurações › Loja. ${EM_QUALQUER_LUGAR}`, endereco: null, lidaEm: null };
  }
  if (lugar.codigoMunicipio === SAO_PAULO) return LEI_DE_SAO_PAULO;
  if (lugar.uf === EM_MINAS) return LEI_DE_MINAS;
  const cidade = lugar.municipio ? `Cidade da loja: ${lugar.municipio}. Ainda não confirmei se ela tem lei da placa.` : 'Ainda não confirmei se esta cidade tem lei da placa.';
  return { situacao: 'confirmar', nome: null, texto: `${cidade} ${EM_QUALQUER_LUGAR}`, endereco: null, lidaEm: null };
}
/** As cidades com regra própria: por elas, a cidade escrita só com o nome acha o código (`lugaresDasLojas`). */
export const CIDADES_DA_PLACA = [{ abrangencia: 'cidade' as const, uf: 'SP', codigoMunicipio: SAO_PAULO, municipio: 'São Paulo' }];
