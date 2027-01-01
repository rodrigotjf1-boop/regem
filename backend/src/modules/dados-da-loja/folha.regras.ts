import type { Permissoes } from '../../auth/permissoes';
import { diasEntre } from '../perfil-cliente/calendario-regra';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import type { SituacaoDasCameras } from './cameras.regras';
import { Faixa, dataInteira, diaComSemana, junta, maiuscula } from './dados.frases';
import type { LinhaDoMapa } from './mapa-dos-dados';
import { abre } from './quem-abre';

// O QUE A LOJA GUARDA — a folha, em contas puras (fase CD2; protótipo `mockups/regem-dados-da-loja.html`, aba "O que a loja guarda"): que dado,
// para quê, quem vê e até quando. A lei pede isso também da empresa pequena, em versão simples.
//
// NADA É DIGITADO: as linhas saem do MAPA DOS DADOS (`mapa-dos-dados.ts`, cada tabela com dado de pessoa cai numa linha, e uma spec reprova a
// que ficar de fora) e dos prazos que JÁ VALEM na loja: o das conversas, o dos candidatos, o das fotos e o do gravador. Mudou o ajuste, mudou a
// folha. Quem confere é o presidente, uma vez por ano.

export type IdDaLinha = 'clientes' | 'conversas' | 'notas' | 'candidatos' | 'equipe' | 'fotos' | 'cameras' | 'negocio';
export const LINHAS: readonly IdDaLinha[] = ['clientes', 'conversas', 'notas', 'candidatos', 'equipe', 'fotos', 'cameras', 'negocio'];

/** Em que linha da folha a tabela entra. As fotos e as câmeras não são tabela do mapa: a foto é coluna de várias, e da câmera a loja só anota. */
export function linhaDaTabela(l: Pick<LinhaDoMapa, 'tabela' | 'de' | 'parte'>): Exclude<IdDaLinha, 'fotos' | 'cameras'> {
  if (l.de === 'candidato') return 'candidatos';
  if (l.de === 'equipe') return 'equipe';
  if (l.de === 'outros') return 'negocio';
  if (l.parte === 'conversas' || /^(instagram|messenger)_/.test(l.tabela)) return 'conversas';
  return l.parte === 'notas' || l.tabela.startsWith('fiscal_') ? 'notas' : 'clientes';
}

/** O que a loja tem de verdade hoje, lido do banco e dos ajustes. */
export interface FatosDaFolha {
  /** Existe pelo menos um registro? A linha sem nada continua na folha, e diz que não há nada. */
  tem: Record<IdDaLinha, boolean>;
  /** Por quantos dias as conversas ficam, loja a loja; nulo: sem prazo escolhido. */
  conversas: readonly { loja: string; dias: number | null }[];
  /** As conversas que a loja tem e que nenhuma limpeza apaga hoje: "o chat do iFood", "o Instagram". */
  conversasSemPrazo: readonly string[];
  /** Por quantos meses a ficha de quem entrou no banco de talentos fica, loja a loja. */
  candidatos: readonly { loja: string; meses: number }[];
  /** Por quantos dias a ficha que não terminou fica. */
  candidatosSemFim: number;
  fotos: { ponto: number; vistoria: number; tarefa: number };
  cameras: readonly { loja: string; dias: number | null; situacao: SituacaoDasCameras; onde: readonly string[] }[];
  /** Há recorte do balcão do caixa guardado (mig 667)? É a única imagem de câmera que chega aqui, já sem rosto. */
  recorteDoCaixa?: boolean;
  combinado: number;
  /** O nome da contabilidade, quando a loja cadastrou. */
  contador: string | null;
  /** Os perfis da empresa, com o que cada um abre. */
  perfis: readonly { nome: string; nivel: string; permissoes: Permissoes | null }[];
  /** O acesso do suporte da DMS, como o presidente deixou em Acessos & perfis. */
  suporte: AcessoDoSuporte;
}
export type AcessoDoSuporte = 'bloqueado' | 'gerencia' | 'total';

export interface LinhaDaFolha {
  id: IdDaLinha;
  titulo: string;
  oQue: string;
  paraQue: string;
  quemVe: string;
  /** Os perfis da loja que abrem essas telas, pelo nome que a loja deu. */
  perfis: string[];
  ateQuando: string;
  /** Uma frase a mais, quando a linha precisa de explicação. */
  nota: string | null;
  tem: boolean;
}

/** "30 dias", "6 meses", "1 ano": o prazo como a pessoa fala. */
export function tempo(dias: number): string {
  if (dias % 365 === 0) return dias === 365 ? '1 ano' : `${dias / 365} anos`;
  if (dias >= 60 && dias % 30 === 0) return `${dias / 30} meses`;
  return dias === 1 ? '1 dia' : `${dias} dias`;
}


/** O prazo que vale na maior parte das lojas, e as lojas em que é outro: "30 dias. Na Loja Norte, ainda 90". */
function porLoja(l: readonly { loja: string; valor: string }[], outra: (loja: string, valor: string) => string): string {
  if (!l.length) return '';
  const quantas = new Map<string, number>();
  for (const x of l) quantas.set(x.valor, (quantas.get(x.valor) ?? 0) + 1);
  const comum = [...quantas].sort((a, b) => b[1] - a[1])[0][0];
  return [comum, ...l.filter((x) => x.valor !== comum).map((x) => outra(x.loja, x.valor))].join('. ');
}

const SEM_PRAZO = 'Sem prazo. Escolha em Delivery › WhatsApp, no botão Config';
const O_ADVOGADO_VAI_DIZER = 'O advogado ainda vai dizer se elas saem depois que passam.';
const quemEContador = (f: FatosDaFolha): string => (f.contador ? `Você e ${f.contador}, da contabilidade` : 'Você e a contabilidade');

const ateDasConversas = (f: FatosDaFolha): string =>
  porLoja(f.conversas.map((c) => ({ loja: c.loja, valor: c.dias ? `${maiuscula(tempo(c.dias))}. Você escolheu` : SEM_PRAZO })), (loja, valor) =>
    `Na ${loja}, ${valor === SEM_PRAZO ? 'sem prazo' : valor.replace('. Você escolheu', '').toLowerCase()}`) || SEM_PRAZO;

const asSemPrazo = (l: readonly string[]): string | null =>
  l.length ? `${maiuscula(junta(l))} ${l.length === 1 ? 'fica' : 'ficam'} sem prazo: o Regem ainda não apaga sozinho.` : null;

const ateDosCandidatos = (f: FatosDaFolha): string =>
  porLoja(f.candidatos.map((c) => ({ loja: c.loja, valor: `${c.meses} meses` })), (loja, valor) => `Na ${loja}, ${valor}`) || '12 meses';

function ateDasCameras(f: FatosDaFolha): string {
  const com = f.cameras.filter((c) => c.situacao !== 'sem_camera' && c.situacao !== 'sem_resposta');
  if (!com.length) return `${f.combinado} dias, no combinado`;
  const fora = com.filter((c) => c.dias !== null && c.dias > f.combinado).map((c) => `Na ${c.loja}, ainda ${c.dias}`);
  const semSaber = com.filter((c) => c.dias === null).map((c) => `Na ${c.loja}, falta dizer`);
  return [`${f.combinado} dias`, ...fora, ...semSaber].join('. ');
}
function oQueFilma(f: FatosDaFolha): string {
  const onde = [...new Set(f.cameras.flatMap((c) => c.onde))];
  return onde.length ? maiuscula(junta(onde.map((x) => x.toLowerCase()))) : 'As lojas ainda não disseram onde';
}

/** Os perfis que abrem as telas da linha. Quem vê as câmeras não é o perfil: é a lista de cada loja. */
const perfisQueAbrem = (id: IdDaLinha, f: FatosDaFolha): string[] => (id === 'cameras' ? [] : f.perfis.filter((p) => abre(id, p.nivel, p.permissoes)).map((p) => p.nome));

/** A folha inteira, na ordem do protótipo. */
export function montarFolha(f: FatosDaFolha): LinhaDaFolha[] {
  const DA_LEI = '5 anos';
  const linhas: Record<IdDaLinha, Omit<LinhaDaFolha, 'id' | 'perfis' | 'tem'>> = {
    clientes: {
      titulo: 'Clientes', oQue: 'Nome, telefone, endereço e pedidos', paraQue: 'Entregar e cobrar', quemVe: 'Quem atende e quem entrega',
      ateQuando: 'Até a pessoa pedir para apagar', nota: null,
    },
    conversas: {
      titulo: 'Conversas', oQue: 'WhatsApp da loja e chat dos aplicativos', paraQue: 'Atender', quemVe: 'Quem atende', ateQuando: ateDasConversas(f), nota: asSemPrazo(f.conversasSemPrazo),
    },
    notas: {
      titulo: 'Notas fiscais', oQue: 'Com CPF, quando a pessoa pede', paraQue: 'A lei manda', quemVe: quemEContador(f), ateQuando: DA_LEI,
      nota: 'O CPF fica com a nota mesmo quando a pessoa pede para apagar os dados.',
    },
    candidatos: {
      titulo: 'Candidatos', oQue: 'Ficha da vaga e respostas', paraQue: 'Contratar', quemVe: 'Você e o gerente', ateQuando: ateDosCandidatos(f),
      nota: `A ficha que não terminou sai em ${tempo(f.candidatosSemFim)}. A decisão da vaga fica 2 anos.`,
    },
    equipe: {
      titulo: 'Equipe', oQue: 'Contrato, ponto, recibos, férias e salário', paraQue: 'Pagar e provar', quemVe: quemEContador(f), ateQuando: `${DA_LEI}, e mais 2 de quem saiu`,
      nota: `A data da licença e a da proteção também ficam. ${O_ADVOGADO_VAI_DIZER}`,
    },
    fotos: {
      titulo: 'Fotos', oQue: 'Do ponto, da vistoria, do desperdício e das tarefas', paraQue: 'Conferir', quemVe: 'O gerente',
      ateQuando: `A do ponto, ${f.fotos.ponto} dias. A da vistoria e a do desperdício, ${f.fotos.vistoria}. A da tarefa, ${f.fotos.tarefa}`,
      nota: 'A foto do visor na cozinha e a da manutenção ficam com o registro: são a prova do que foi feito.',
    },
    cameras: {
      titulo: 'Imagens das câmeras', oQue: oQueFilma(f), paraQue: 'Segurança', quemVe: 'Quem está em Câmeras', ateQuando: ateDasCameras(f),
      nota: f.recorteDoCaixa
        ? 'O vídeo fica no gravador da loja. Aqui só há o recorte do balcão que o presidente pediu, com os rostos apagados: só ele abre, e sai sozinho em até 90 dias.'
        : 'Ficam no gravador da loja. O Regem não vê, não recebe e não guarda.',
    },
    negocio: {
      titulo: 'Fornecedores e quem ajuda a loja', oQue: 'Nome, telefone e e-mail de fornecedor, contador e advogado', paraQue: 'Comprar, pagar e pedir ajuda',
      quemVe: 'Você e o gerente', ateQuando: 'Enquanto trabalharem com a loja', nota: null,
    },
  };
  return LINHAS.map((id) => ({ id, ...linhas[id], perfis: perfisQueAbrem(id, f), tem: f.tem[id] }));
}

/** Quem não é da loja e também pode abrir: a folha que só fala da equipe não diz tudo. O pacote do suporte é o de `auth/permissoes.ts`. */
const DO_SUPORTE: Record<AcessoDoSuporte, string> = {
  bloqueado: 'O suporte da DMS está bloqueado nesta empresa: não abre nada.',
  gerencia: 'O suporte da DMS, quando entra para ajudar, vê o que um gerente vê, menos candidatos e contratação. Cada entrada fica anotada.',
  total: 'O suporte da DMS, quando entra para ajudar, vê quase tudo, porque o acesso total está liberado. Cada entrada fica anotada.',
};
export const oSuporteVe = (a: AcessoDoSuporte): { texto: string; onde: string } => ({ texto: DO_SUPORTE[a], onde: 'Configurações › Acessos & perfis, em Suporte' });

/** No papel, que outra pessoa vai ler, "você" é o presidente, e o que só serve a quem está na tela não sai. */
export const noPapel = (l: LinhaDaFolha): Pick<LinhaDaFolha, 'quemVe' | 'ateQuando' | 'nota'> => ({
  quemVe: l.id === 'cameras' ? 'Quem cada loja escolheu' : l.quemVe.replace(/^Você /, 'O presidente '),
  ateQuando: l.ateQuando.replace(SEM_PRAZO, 'Sem prazo escolhido').replace('. Você escolheu', ''),
  nota: l.nota?.replace(` ${O_ADVOGADO_VAI_DIZER}`, '') ?? null,
});

/** O que ainda foge do combinado, dito a quem vai conferir. */
export const avisoDaFolha = (f: Pick<FatosDaFolha, 'cameras' | 'combinado'>): string | null =>
  f.cameras.filter((c) => c.dias !== null && c.dias > f.combinado).map((c) => `Na ${c.loja}, as imagens ainda ficam ${c.dias} dias.`).join(' ') || null;

/** O que não sai quando alguém pede para apagar, com as palavras da loja. */
export const O_QUE_NAO_SAI: readonly string[] = [
  'O nome digitado na hora de vender no balcão. Ele fica na venda, sem ligação com cadastro nenhum.',
  'O CPF na nota fiscal. A lei manda guardar.',
  'As cópias de segurança. O que saiu do sistema continua nelas até a cópia antiga ser trocada pela nova.',
];

// ── conferir uma vez por ano ──────────────────────────────────────────────────
export const MESES_DA_FOLHA = 12;
/** Quando a folha pede para ser conferida de novo. */
export const confereDeNovo = (conferidaDia: string): string => somarMeses(conferidaDia, MESES_DA_FOLHA);
export type SituacaoDaFolha = 'nunca' | 'conferir' | 'em_dia';
/** Quinze dias antes a tela já lembra. */
export const LEMBRA_ANTES = 15;
export const situacaoDaFolha = (conferidaDia: string | null, hoje: string): SituacaoDaFolha =>
  !conferidaDia ? 'nunca' : diasEntre(hoje, confereDeNovo(conferidaDia)) <= LEMBRA_ANTES ? 'conferir' : 'em_dia';

/** A faixa do alto da folha: até quando conferir, e a última vez. */
export function faixaDaFolha(conferidaDia: string | null, hoje: string): Faixa {
  if (!conferidaDia) return { tom: 'info', titulo: 'Leia e diga se está certa', texto: 'Ninguém conferiu esta folha ainda.' };
  const dia = confereDeNovo(conferidaDia);
  const ultima = `A última vez foi em ${dataInteira(conferidaDia)}.`;
  if (situacaoDaFolha(conferidaDia, hoje) === 'em_dia') return { tom: 'ok', titulo: `Conferida em ${dataInteira(conferidaDia)}`, texto: `Pergunto de novo em ${diaComSemana(dia, hoje)}.` };
  return dia < hoje ? { tom: 'warn', titulo: 'Confira de novo', texto: `O dia era ${diaComSemana(dia, hoje)}. ${ultima}` } : { tom: 'info', titulo: `Confira até ${diaComSemana(dia, hoje)}`, texto: ultima };
}
