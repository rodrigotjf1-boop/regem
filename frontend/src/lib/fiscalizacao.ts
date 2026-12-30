// O PAPEL DE FISCAL na tela (fases QF1 e QF2; protótipo `mockups/regem-quando-o-fiscal-chega.html`, QF-1 a QF-14; mig 633): os formatos que o servidor devolve, as
// listas dos formulários e as contas sem tela. As datas, as frases, a situação e o que dá para fazer em cada papel vêm prontos do servidor, e a tela mostra. O
// `check:fiscalizacao` compara o que está aqui com o servidor.
import type { MensagemPronta } from './api-governo';
import { maisDias, type FaixaDoPedido, type LinhaDeDados, type TomDoServidor } from './dados-da-loja';

export { maisDias } from './dados-da-loja';
export type { FaixaDoPedido, LinhaDeDados, TomDoServidor } from './dados-da-loja';

export type Orgao = 'vigilancia' | 'procon' | 'trabalho' | 'bombeiros' | 'prefeitura' | 'balanca' | 'outro';
export const ORGAOS: readonly { v: Orgao; rotulo: string }[] = [
  { v: 'vigilancia', rotulo: 'Vigilância Sanitária' },
  { v: 'procon', rotulo: 'Procon' },
  { v: 'trabalho', rotulo: 'Fiscal do trabalho' },
  { v: 'bombeiros', rotulo: 'Bombeiros' },
  { v: 'prefeitura', rotulo: 'Prefeitura' },
  { v: 'balanca', rotulo: 'Fiscal da balança' },
  { v: 'outro', rotulo: 'Outro órgão' },
];

export type TipoDoCaso = 'auto' | 'informacao' | 'orientacao';
export const TIPOS_DO_CASO: readonly { v: TipoDoCaso; rotulo: string; dica: string }[] = [
  { v: 'auto', rotulo: 'Auto de infração', dica: 'Diz que a loja errou, e abre prazo para a defesa' },
  { v: 'informacao', rotulo: 'Pedido de informação', dica: 'Quer documentos ou respostas' },
  { v: 'orientacao', rotulo: 'Orientação', dica: 'Só diz o que arrumar' },
];

export type Responde = 'advogado' | 'contadora' | 'loja';
export const RESPONDEM: readonly { v: Responde; rotulo: string }[] = [
  { v: 'advogado', rotulo: 'O advogado' },
  { v: 'contadora', rotulo: 'A contabilidade' },
  { v: 'loja', rotulo: 'A própria loja' },
];

export type Situacao = 'urgente' | 'corre' | 'espera' | 'fim';
export type FiltroDaSituacao = Situacao | 'todos';
/** As situações, na ordem dos filtros. */
export const SITUACOES: readonly { v: Situacao; rotulo: string; tom?: 'aviso' | 'critico' }[] = [
  { v: 'urgente', rotulo: 'Urgente', tom: 'critico' },
  { v: 'corre', rotulo: 'Prazo correndo', tom: 'aviso' },
  { v: 'espera', rotulo: 'Esperando a decisão' },
  { v: 'fim', rotulo: 'Encerrado' },
];

export type ComoVemOPrazo = 'dias' | 'dias_uteis' | 'horas' | 'data' | 'sem';
export const COMO_VEM_O_PRAZO: readonly { v: ComoVemOPrazo; rotulo: string }[] = [
  { v: 'dias', rotulo: 'Dias corridos' },
  { v: 'dias_uteis', rotulo: 'Dias úteis' },
  { v: 'horas', rotulo: 'Horas' },
  { v: 'data', rotulo: 'Uma data' },
  { v: 'sem', rotulo: 'O papel não diz prazo' },
];
/** O maior prazo de cada jeito. Acima disto é engano de digitação. */
export const PRAZO_MAX: Readonly<Record<'dias' | 'dias_uteis' | 'horas', number>> = { dias: 365, dias_uteis: 250, horas: 720 };

/** O papel espera na caixa do presidente, já está guardado, ou o fiscal não deixou nenhum. */
export type EstadoDoPapel = 'na_caixa' | 'papel' | 'sem_papel';

// ── o que o servidor devolve ─────────────────────────────────────────────────

/** `hoje` e `agora`: o dia e a hora na loja. A tela nunca usa o relógio do aparelho. */
export interface LojaNaTela { id: string; nome: string; hoje: string; agora: string }
/** A visita que ainda não acabou. */
export interface VisitaNoAlto { id: string; lojaId: string; titulo: string; texto: string }
export interface PontoNaTela {
  id: string;
  texto: string;
  detalhe: string;
  rotulo: string;
  tom: TomDoServidor;
  feito: boolean;
  /** Feito, sem a foto de como ficou: ainda dá para pôr. */
  semFoto: boolean;
  fotos: { id: string; tipo: 'antes' | 'depois' }[];
}
export interface LinhaDaLista {
  id: string;
  orgao: string;
  que: string;
  lojaId: string;
  loja: string;
  assunto: string | null;
  chegou: string | null;
  ultimo: string;
  seguro: string | null;
  situacao: Situacao;
  nome: string;
  tom: TomDoServidor;
  nota: string;
  papel: EstadoDoPapel;
}
export interface NosProximosDias { id: string; quando: string; texto: string; qual: string; tom: TomDoServidor }
export interface ListaDoPresidente {
  papel: 'presidente';
  hoje: string;
  abertas: VisitaNoAlto[];
  faixa: FaixaDoPedido | null;
  pede: { id: string; titulo: string; texto: string; pasta: ComoEAPasta | null }[];
  proximos: NosProximosDias[];
  contagem: Record<FiltroDaSituacao, number>;
  itens: LinhaDaLista[];
  total: number;
  lojas: LojaNaTela[];
  leitor: boolean;
}
/** O que a gerência recebe: a parte da loja e as visitas. Nada do papel do fiscal chega aqui (QF-11). */
export interface ListaDoGerente {
  papel: 'gerente';
  hoje: string;
  abertas: VisitaNoAlto[];
  faixa: FaixaDoPedido;
  pontos: PontoNaTela[];
  /** Nulo: o presidente desligou esta parte. */
  visitas: { orgao: string; quando: string; soOrientou: boolean }[] | null;
  pedeFoto: boolean;
  lojas: LojaNaTela[];
}
export type ListaDosPapeis = ListaDoPresidente | ListaDoGerente;

/** O que vale agora em cada campo, venha da pessoa ou do papel. */
export interface CamposDoCaso {
  orgao: Orgao;
  orgaoNome: string | null;
  tipo: TipoDoCaso;
  responde: Responde;
  assunto: string | null;
  numero: string | null;
  recebidoDia: string | null;
  recebidoHora: string | null;
  caixaDia: string | null;
  prazoComo: ComoVemOPrazo | null;
  prazoQuantos: number | null;
  prazoAte: string | null;
  /** Em centavos. */
  multa: number | null;
}
export interface Fonte { lei: string; link: string }
export interface Argumento { titulo: string; detalhe: string; rotulo: string; tom: TomDoServidor; fonte: Fonte | null }
export type AcaoDoCaso = 'conferir' | 'editar' | 'ponto' | 'protocolo' | 'decisao' | 'desfazer' | 'descartar';
/** A pasta vai a quem responde, ou a loja responde e o que sai é o texto para assinar. */
export type ComoEAPasta = 'mandar' | 'texto';
export interface CasoAberto {
  id: string;
  versao: number;
  papel: EstadoDoPapel;
  papelId: string | null;
  mandadoId: string | null;
  titulo: string;
  sub: string;
  lojaId: string;
  loja: string;
  situacao: Situacao;
  nome: string;
  tom: TomDoServidor;
  topo: FaixaDoPedido;
  diz: { titulo: string; linhas: LinhaDeDados[] };
  prazo: LinhaDeDados[];
  lei: { frase: string; lei: string; link: string; lidaEm: string } | null;
  antesDePagar: { itens: Argumento[]; dica: string } | null;
  caixa: string | null;
  pontos: PontoNaTela[];
  historia: { quando: string; texto: string }[];
  fotos: { id: string; nome: string }[];
  acoes: AcaoDoCaso[];
  /** Nulo: ainda não há papel guardado, ou o fiscal não deixou nenhum. */
  pasta: ComoEAPasta | null;
  temArquivo: boolean;
  campos: CamposDoCaso;
  recado: MensagemPronta | null;
  agora: { dia: string; hora: string };
  dias: { chegou: string | null; entregue: string | null };
  sai: 'defesa' | 'resposta';
  quem: { responde: Responde; nome: string }[];
  pedeFoto: boolean;
  leitor: boolean;
}

export interface Guardado { id: string; versao: number }
/** `id`: só para quem abre o papel. */
export interface Mandado { ok: true; jaEstava: boolean; id?: string }

// ── o papel na mão: "Conferir" e "Corrigir" ──────────────────────────────────

export const LETRAS = { busca: 80, orgaoNome: 80, assunto: 160, numero: 80, protocolo: 60, ponto: 200, pergunta: 300, fiscal: 120, matricula: 40 } as const;
/** Quantas coisas entram na lista da loja de uma vez, uma por linha. */
export const COISAS_POR_VEZ = 10;
const DIAS_PARA_TRAS = 5 * 365;

/** O dia mais antigo que os formulários aceitam: antes dele é engano de digitação. */
export const primeiroDia = (hoje: string): string => maisDias(hoje, -DIAS_PARA_TRAS);

export interface OPrazoNaTela { prazoComo: ComoVemOPrazo | ''; prazoQuantos: string; prazoAte: string }
export interface FormDoCaso extends OPrazoNaTela {
  orgao: Orgao;
  orgaoNome: string;
  tipo: TipoDoCaso;
  responde: Responde;
  assunto: string;
  numero: string;
  recebidoDia: string;
  recebidoHora: string;
  caixaDia: string;
  /** Em reais, como o campo de moeda devolve: "5284.30". */
  multa: string;
}
export type CampoDoForm = 'orgaoNome' | 'recebidoDia' | 'caixaDia' | 'prazoComo' | 'prazoQuantos' | 'prazoAte';

export const SEM_PRAZO: OPrazoNaTela = { prazoComo: '', prazoQuantos: '', prazoAte: '' };
export const formDoCaso = (c: CamposDoCaso): FormDoCaso => ({
  orgao: c.orgao,
  orgaoNome: c.orgaoNome ?? '',
  tipo: c.tipo,
  responde: c.responde,
  assunto: c.assunto ?? '',
  numero: c.numero ?? '',
  recebidoDia: c.recebidoDia ?? '',
  recebidoHora: c.recebidoHora ?? '',
  caixaDia: c.caixaDia ?? '',
  prazoComo: c.prazoComo ?? '',
  prazoQuantos: c.prazoQuantos === null ? '' : String(c.prazoQuantos),
  prazoAte: c.prazoAte ?? '',
  multa: c.multa === null ? '' : (c.multa / 100).toFixed(2),
});

const emUmaLinha = (t: string): string => t.replace(/\s+/g, ' ').trim();
/** "5284.30" → 528430. Vazio, `null`. */
export const emCentavos = (reais: string): number | null => (reais.trim() && Number.isFinite(Number(reais)) ? Math.round(Number(reais) * 100) : null);
export const soNumeros = (t: string, quantos: number): string => t.replace(/\D+/g, '').slice(0, quantos);
export const ehContado = (como: ComoVemOPrazo | ''): como is 'dias' | 'dias_uteis' | 'horas' => como === 'dias' || como === 'dias_uteis' || como === 'horas';

/** O que falta no prazo. `obrigatorio`: a pessoa precisa dizer o prazo, ou que o papel não diz. `desde`: o dia em que o papel chegou. */
export function faltaNoPrazo(p: OPrazoNaTela, o: { obrigatorio: boolean; desde: string }): Partial<Record<'prazoComo' | 'prazoQuantos' | 'prazoAte', string>> {
  if (!p.prazoComo) return o.obrigatorio ? { prazoComo: 'Diga o prazo que está escrito, ou que o papel não diz.' } : {};
  if (ehContado(p.prazoComo)) {
    const n = Number(p.prazoQuantos);
    if (!p.prazoQuantos || n < 1) return { prazoQuantos: 'Escreva o número que está no papel.' };
    return n > PRAZO_MAX[p.prazoComo] ? { prazoQuantos: `Vai até ${PRAZO_MAX[p.prazoComo]}. Confira o número.` } : {};
  }
  if (p.prazoComo === 'data' && !p.prazoAte) return { prazoAte: 'Diga a data que está escrita.' };
  if (p.prazoComo === 'data' && o.desde && p.prazoAte < o.desde) return { prazoAte: 'O último dia não pode ser antes de o papel chegar.' };
  return {};
}
/** Os campos do prazo que vão ao servidor: só os que valem para o jeito escolhido. */
export const oPrazoQueVai = (p: OPrazoNaTela): { prazoComo?: ComoVemOPrazo; prazoQuantos?: number; prazoAte?: string } =>
  !p.prazoComo ? {} : { prazoComo: p.prazoComo, ...(ehContado(p.prazoComo) ? { prazoQuantos: Number(p.prazoQuantos) } : p.prazoComo === 'data' ? { prazoAte: p.prazoAte } : {}) };

/** Quando chegou. A hora quem confere é o servidor: a que a tela conhece é a de quando ela leu. */
export function faltaNaChegada(f: Pick<FormDoCaso, 'recebidoDia' | 'recebidoHora'>, hoje: string, obrigatorio: boolean): { recebidoDia?: string } {
  if (!f.recebidoDia) return obrigatorio || f.recebidoHora ? { recebidoDia: 'Diga em que dia o papel chegou.' } : {};
  return f.recebidoDia > hoje || f.recebidoDia < primeiroDia(hoje) ? { recebidoDia: 'Confira o dia: ele vai até hoje.' } : {};
}

/** O que falta no formulário, campo a campo, pela regra que o servidor confere de novo. */
export function faltaNoCaso(f: FormDoCaso, o: { hoje: string; papel: EstadoDoPapel; conferindo: boolean }): Partial<Record<CampoDoForm, string>> {
  const e: Partial<Record<CampoDoForm, string>> = {};
  if (f.orgao === 'outro' && !emUmaLinha(f.orgaoNome)) e.orgaoNome = 'Escreva o nome do órgão.';
  if (o.papel === 'sem_papel') return e;
  Object.assign(e, faltaNaChegada(f, o.hoje, ehContado(f.prazoComo) && !f.caixaDia), faltaNoPrazo(f, { obrigatorio: o.conferindo, desde: f.recebidoDia }));
  if (f.orgao === 'trabalho' && f.caixaDia) {
    if (f.caixaDia > o.hoje || f.caixaDia < primeiroDia(o.hoje)) e.caixaDia = 'Confira o dia: ele vai até hoje.';
    else if (f.recebidoDia && f.caixaDia > f.recebidoDia) e.caixaDia = 'O aviso entrou na caixa antes de a loja abrir.';
  }
  return e;
}

/** O corpo do "Guardar": só o que a pessoa mudou, com a versão que ela viu. O campo esvaziado vai `null`, e volta a valer o que está no papel. */
export function corpoDoCaso(f: FormDoCaso, antes: CamposDoCaso, versao: number, papel: EstadoDoPapel) {
  const era = formDoCaso(antes);
  const texto = (t: string): string | null => emUmaLinha(t) || null;
  const mudouONome = f.orgao === 'outro' && emUmaLinha(f.orgaoNome) !== era.orgaoNome;
  const daVisita = {
    versao,
    ...(f.orgao !== era.orgao || mudouONome ? { orgao: f.orgao, ...(f.orgao === 'outro' ? { orgaoNome: emUmaLinha(f.orgaoNome) } : {}) } : {}),
    ...(texto(f.assunto) !== antes.assunto ? { assunto: texto(f.assunto) } : {}),
  };
  if (papel === 'sem_papel') return daVisita;
  const prazo = (p: OPrazoNaTela) => JSON.stringify(oPrazoQueVai(p));
  const multa = f.tipo === 'auto' ? emCentavos(f.multa) : null;
  return {
    ...daVisita,
    ...(f.tipo !== era.tipo ? { tipo: f.tipo } : {}),
    ...(f.responde !== era.responde ? { responde: f.responde } : {}),
    ...(texto(f.numero) !== antes.numero ? { numero: texto(f.numero) } : {}),
    ...(f.recebidoDia !== era.recebidoDia ? { recebidoDia: f.recebidoDia || null } : {}),
    ...(f.recebidoHora !== era.recebidoHora ? { recebidoHora: f.recebidoHora || null } : {}),
    ...(f.orgao === 'trabalho' && f.caixaDia !== era.caixaDia ? { caixaDia: f.caixaDia || null } : {}),
    ...(prazo(f) !== prazo(era) ? { prazoComo: f.prazoComo || null, ...oPrazoQueVai(f) } : {}),
    ...((f.tipo === 'auto' || f.tipo !== era.tipo) && multa !== antes.multa ? { multa } : {}),
  };
}
export type CorpoDoCaso = ReturnType<typeof corpoDoCaso>;
/** Há o que guardar? A versão, sozinha, não é mudança. */
export const mudouAlgo = (corpo: CorpoDoCaso): boolean => Object.keys(corpo).length > 1;

// ── a entrega e a decisão ────────────────────────────────────────────────────

export type ComoEntregou = 'defesa' | 'multa';
export type ComoDecidiu = 'aceita' | 'multa' | 'mais_papeis';
/** O auto tem defesa e multa; o pedido de informação, só a resposta que foi aceita. */
export const comoDecidiu = (sai: CasoAberto['sai']): readonly { v: ComoDecidiu; rotulo: string; dica: string }[] => [
  { v: 'aceita', rotulo: `A ${sai} foi aceita`, dica: 'O caso encerra' },
  ...(sai === 'defesa' ? [{ v: 'multa' as const, rotulo: 'A multa ficou', dica: 'O prazo para recorrer vem escrito no papel' }] : []),
  { v: 'mais_papeis', rotulo: 'Pediram mais papéis', dica: 'Abre um prazo novo' },
];

// ── o que a loja arruma ──────────────────────────────────────────────────────

const linhasDe = (texto: string): string[] => texto.split('\n').map(emUmaLinha).filter(Boolean);
/** O que falta no "uma coisa por linha", ou vazio. */
export function faltaNasCoisas(texto: string): string {
  const l = linhasDe(texto);
  if (!l.length) return 'Escreva o que é para arrumar, uma coisa por linha.';
  if (l.length > COISAS_POR_VEZ) return `Ponha até ${COISAS_POR_VEZ} coisas por vez.`;
  return l.some((x) => x.length > LETRAS.ponto) ? `Cada linha tem até ${LETRAS.ponto} letras. Escreva mais curto, ou separe em duas.` : '';
}

// ── os ajustes ───────────────────────────────────────────────────────────────

export const FOLGAS_DO_ADVOGADO: readonly number[] = [3, 5, 7];
export const FOLGAS_DA_CONTADORA: readonly number[] = [2, 3, 5];
/** Como está um aviso que se liga no Mister: `em_parte` = só de algumas lojas; `nao_chega` = ligado, e nenhum presidente recebe. */
export type ComoEstaOAviso = 'sempre' | 'ligado' | 'em_parte' | 'nao_chega' | 'desligado';
export interface AjustesDaFiscalizacao {
  advogado: number;
  contadora: number;
  avisarAdvogado: boolean;
  gerentePapeis: boolean;
  lembrarFotos: boolean;
  gerenteVisitas: boolean;
  versao: number;
  quem: string | null;
  quando: string | null;
  avisos: { chegada: ComoEstaOAviso; diaSeguro: ComoEstaOAviso };
}
/** Os ajustes como a tela edita: a lista mostra texto, e o servidor recebe o número. */
export const ajustesNaTela = (a: AjustesDaFiscalizacao) => ({
  avisarAdvogado: a.avisarAdvogado,
  gerentePapeis: a.gerentePapeis,
  lembrarFotos: a.lembrarFotos,
  advogado: String(a.advogado),
  contadora: String(a.contadora),
  gerenteVisitas: a.gerenteVisitas,
});
/** Vai só o que a pessoa mudou, com a versão que ela viu. */
export function corpoDosAjustes(valores: Record<string, string | number | boolean>, mudaram: readonly string[], versao: number) {
  const chave = (k: 'avisarAdvogado' | 'gerentePapeis' | 'lembrarFotos' | 'gerenteVisitas') => (mudaram.includes(k) ? { [k]: valores[k] === true } : {});
  const dias = (k: 'advogado' | 'contadora') => (mudaram.includes(k) ? { [k]: Number(valores[k]) } : {});
  return { versao, ...chave('avisarAdvogado'), ...chave('gerentePapeis'), ...chave('lembrarFotos'), ...dias('advogado'), ...dias('contadora'), ...chave('gerenteVisitas') };
}

/** Nos formulários de Vencimentos, no lugar de "Quantos dias antes" do auto de infração. */
export const A_FOLGA_FICA_LA = 'Os dias de folga deste papel ficam em Fiscalização › Ajustes.';

// ── as recusas ───────────────────────────────────────────────────────────────

/** As recusas em que o papel ou a visita já não está como a pessoa viu: a tela lê de novo e diz como ficou. */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'MUDOU', 'JA_CONFERIDO', 'FALTA_CONFERIR', 'JA_ENTREGUE', 'FALTA_ENTREGAR', 'JA_ENCERRADO', 'NADA_A_DESFAZER', 'NAO_CABE', 'SEM_PAPEL', 'PAPEL_NAO_ENCONTRADO', 'JA_FEITO', 'PONTO_NAO_ENCONTRADO',
  'VISITA_ACABOU', 'VISITA_NAO_ENCONTRADA',
  // A pasta: entrou coisa nova, quem recebe é outro, ou a linha tocada já saiu.
  'PASTA_MUDOU', 'QUEM_RECEBE_MUDOU', 'NADA_NOVO', 'CHAVE_USADA', 'NAO_ESTA_NA_PASTA', 'COMPRA_NAO_ENCONTRADA', 'ENVIO_NAO_ENCONTRADO', 'SEM_ADVOGADO', 'SEM_QUEM_RECEBA', 'PACOTE_INDISPONIVEL',
  'A_LOJA_RESPONDE', 'FALTA_LIBERAR',
]);
