// A AGENDA DE IMPOSTOS E OBRIGAÇÕES (protótipo `mockups/regem-agenda-obrigacoes.html`, AO-1 a AO-16; servidor em
// `backend/src/modules/agenda-obrigacoes`). As regras puras da tela, sem React e sem rede: os tons, os botões da gaveta, o que falta em
// cada formulário e os corpos que vão à porta — só os campos que ela lê.
//
// A data, a situação, a regra, a conferência da guia e todas as frases saem do SERVIDOR: aqui não se decide de novo o que ele já decidiu,
// e nenhuma data é calculada. Conferidas contra a porta por `npm run check:agenda-obrigacoes`.
import { emReais, limparLinha, numerosDaLinha, problemaDaLinha, type Tom } from './contas-a-pagar';
import { dataHoraNaLoja } from './hoje-na-loja';

// ─────────────────────────────── a lista ───────────────────────────────

/** Na ordem das situações da lista (a mesma da porta). A `fechada` é a janela de escolha que passou, e só aparece no mês dela. */
export const SITUACOES = ['atrasada', 'semguia', 'lancada', 'vencelogo', 'prevista', 'paga', 'confirmada', 'entregue', 'fechada'] as const;
export type Situacao = (typeof SITUACOES)[number];
export const TOM_DA_SITUACAO: Record<Situacao, Tom> = {
  atrasada: 'critico', semguia: 'aviso', lancada: 'info', vencelogo: 'aviso', prevista: 'neutro', paga: 'ok', confirmada: 'ok', entregue: 'ok', fechada: 'neutro',
};
/** As que puxam o olho no filtro, quando há alguma. */
export const TOM_DO_FILTRO: Partial<Record<Situacao, 'aviso' | 'critico'>> = { atrasada: 'critico', semguia: 'aviso', vencelogo: 'aviso' };

export type TipoDoChip = 'janela' | 'pode_vir_maior' | 'guia_para_lancar' | 'guia_segurada';
export interface Chip { tipo: TipoDoChip; nome: string }
export const TOM_DO_CHIP: Record<TipoDoChip, Tom> = { janela: 'info', pode_vir_maior: 'aviso', guia_para_lancar: 'info', guia_segurada: 'critico' };

export type SemValor = 'declaracao' | 'oculto' | 'falta';
export type QuemFaz = 'loja' | 'contador' | 'janela';
export interface Opcao { valor: string; nome: string }
export interface Onde { texto: string; rota: string }
export interface Fonte { id: string; nome: string; url: string; lidaEm: string }

export interface ObrigacaoNaLista {
  id: string;
  nome: string;
  sub: string;
  escopo: string;
  lojaId: string | null;
  situacao: Situacao;
  rotulo: string;
  chips: Chip[];
  valorCentavos: number | null;
  estimado: boolean;
  semValor: SemValor | null;
  abre: string | null;
  vence: string;
  quando: string;
  quemFaz: QuemFaz;
  quemCurto: string;
}

/** O que falta para a agenda saber: onde se resolve, ou em que obrigação se informa. Sem os dois, é nos ajustes daqui. */
export interface Falta { oQue: 'regime' | 'cnpj' | 'taxa' | 'equipe' | 'contador' | 'folha' | 'extrato'; texto: string; onde: Onde | null; obrigacaoId?: string }

export interface PerguntaDaAgenda {
  lugar: string;
  escopo: string;
  pergunta: string;
  texto: string;
  aoContador: string;
  explica: string;
  opcoes: Opcao[];
  resposta: string | null;
  contadorConfirmou: boolean;
}

export interface OQuePede { id: string; nome: string; escopo: string; situacao: Situacao; valorCentavos: number | null; estimado: boolean; porque: string }
export interface ComGuia { id: string; nome: string; escopo: string }

export interface ListaDaAgenda {
  ligada: true;
  hoje: string;
  comecouEm: string;
  presidente: boolean;
  veValores: boolean;
  cabecalho: string[];
  pede: { frase: string; itens: OQuePede[] };
  filtros: { situacao: Situacao | 'todas'; nome: string; n: number }[];
  legenda: { situacao: Situacao; nome: string; texto: string }[];
  periodos: Opcao[];
  quem: Opcao[];
  lojas: Opcao[];
  itens: ObrigacaoNaLista[];
  total: number;
  pagina: number;
  porPagina: number;
  perguntas: PerguntaDaAgenda[];
  comGuia: ComGuia[];
  faltam: Falta[];
  mesParaOContador: { mes: string; nome: string } | null;
}
export type RespostaDaAgenda = { ligada: false } | ListaDaAgenda;
/** Só a resposta inteira abre a aba: a de um servidor que ainda não conhece a rota não pode acender nada. */
export const agendaLigada = (r: unknown): r is ListaDaAgenda =>
  !!r && typeof r === 'object' && (r as { ligada?: unknown }).ligada === true && Array.isArray((r as { itens?: unknown }).itens);

export interface FiltroDaAgenda { busca: string; periodo: string; quem: string; loja: string; situacao: string; pagina: number }
export const SEM_FILTRO: FiltroDaAgenda = { busca: '', periodo: '', quem: '', loja: '', situacao: 'todas', pagina: 1 };
export const filtrou = (f: FiltroDaAgenda): boolean => !!(f.busca || f.periodo || f.quem || f.loja) || f.situacao !== 'todas';

/** O valor numa linha: o estimado leva o sinal, e a falta dele diz por quê. */
export function valorEscrito(o: { valorCentavos: number | null; estimado: boolean; semValor?: SemValor | null }): string {
  if (o.valorCentavos !== null) return `${o.estimado ? '≈ ' : ''}${emReais(o.valorCentavos)}`;
  return o.semValor === 'declaracao' ? 'sem valor' : o.semValor === 'oculto' ? 'oculto' : o.semValor === 'falta' ? 'falta o valor' : '';
}
/** O endereço que abre a aba já nos ajustes, para quem vem de outra tela. */
export const ENDERECO_DOS_AJUSTES = '/financeiro?impostos=ajustes';
/** "DAS de novembro (Empresa toda)": como a linha se chama para quem ouve a tela. */
export const nomeComEscopo = (o: { nome: string; escopo: string }): string => `${o.nome} (${o.escopo})`;

// ─────────────────────────────── a gaveta ───────────────────────────────

export type AcaoDaObrigacao =
  | 'enviar_guia' | 'informar_folha' | 'dar_baixa' | 'desfazer_baixa' | 'juntar_recibo' | 'desfazer_recibo' | 'perguntar' | 'ver_em_contas' | 'avisar_presidente';
export type AcaoDaGuia = 'lancar' | 'lancar_com_o_contador' | 'descartar' | 'ver_em_contas';
export type TomDaFaixa = 'critico' | 'atencao' | 'info' | 'ouro' | 'ok';
/** O amarelo da casa é um só: o "ouro" e o "atenção" do protótipo caem nele. */
export const TOM_DA_FAIXA: Record<TomDaFaixa, Tom> = { critico: 'critico', atencao: 'aviso', info: 'info', ouro: 'aviso', ok: 'ok' };
export interface FaixaDaTela { tom: TomDaFaixa; titulo: string; texto: string }

export type Confere = 'sim' | 'perto' | 'nao' | 'sem_dado';
export const TOM_DO_CONFERE: Record<Confere, Tom> = { sim: 'ok', perto: 'aviso', nao: 'critico', sem_dado: 'neutro' };
export interface LinhaDaComparacao { oQue: string; titulo: string; naGuia: string; naAgenda: string; confere: Confere; resposta: string }
export interface QuemFezEm { nome: string | null; em: string }
/** "por Paulo, em 25/12/2026": o dia é o da loja, e não o do relógio deste computador. */
export const quemEQuando = (q: QuemFezEm): string =>
  [q.nome ? `por ${q.nome}` : '', `em ${dataHoraNaLoja(q.em, { day: '2-digit', month: '2-digit', year: 'numeric' })}`].filter(Boolean).join(', ');

export interface GuiaNaTela {
  /** Nulos na que só foi conferida: a que não tem lugar na agenda não fica guardada. */
  id: string | null;
  versao: string | null;
  situacao: 'chegou' | 'segurada_nas_contas' | 'lancada' | 'paga';
  confere: 'confere' | 'segurada' | 'nunca';
  titulo: string;
  /** Já diz cada motivo por extenso: `motivos` são só os códigos deles. */
  texto: string;
  motivos: string[];
  comparacao: LinhaDaComparacao[];
  valorCentavos: number | null;
  vencimento: string | null;
  quemRecebe: string | null;
  temCodigo: boolean;
  temPix: boolean;
  paraPagar: { linhaDigitavel: string | null; pixCopiaECola: string | null } | null;
  origem: string;
  fotoRef: string | null;
  mandada: QuemFezEm | null;
  confirmada: QuemFezEm | null;
  contaId: string | null;
  acoes: AcaoDaGuia[];
}
/** A cor da faixa: antes de lançada, a da conferência; depois, a de onde ela está. */
export const tomDaGuia = (g: Pick<GuiaNaTela, 'situacao' | 'confere'>): Tom =>
  g.situacao === 'paga' ? 'ok' : g.situacao === 'lancada' ? 'info' : g.situacao === 'segurada_nas_contas' || g.confere === 'nunca' ? 'critico' : g.confere === 'segurada' ? 'aviso' : 'ok';
export function comoPagarAGuia(g: Pick<GuiaNaTela, 'temCodigo' | 'temPix'>, soPix: boolean): string {
  if (soPix) return g.temPix ? 'Só por Pix. O código copia e cola veio nela.' : 'Só por Pix. O copia e cola não veio: ele está na guia.';
  if (g.temCodigo && g.temPix) return 'Pelo código de barras ou pelo Pix. Os dígitos conferem.';
  if (g.temCodigo) return 'Pelo código de barras. Os dígitos conferem.';
  return g.temPix ? 'Pelo Pix copia e cola.' : 'O código não veio: ele está na guia.';
}
export const deOndeVeioAGuia = (g: Pick<GuiaNaTela, 'origem' | 'mandada'>): string => {
  const de = g.origem === 'arquivo' ? 'Do PDF' : g.origem === 'foto' ? 'Da foto' : g.origem === 'email' ? 'Do e-mail' : 'Digitada à mão';
  return g.mandada ? `${de}, mandada ${quemEQuando(g.mandada)}` : de;
};
/** O FGTS só se paga por Pix (AO-13). */
export const soPorPix = (idDaObrigacao: string): boolean => idDaObrigacao.startsWith('fgts.');
export type EstadoDoContato = 'falta' | 'nao_confirmado' | 'confirmado' | 'mudou';

export interface ObrigacaoAberta extends ObrigacaoNaLista {
  versao: string;
  hoje: string;
  presidente: boolean;
  veValores: boolean;
  faixa: FaixaDaTela;
  oQueE: string;
  quem: string;
  data: { regra: string; destaVez: string | null; contadorDisse: string | null; ultimoDiaSeguro: { dia: string; texto: string } | null; confirmar: string | null };
  quanto: { valorCentavos: number | null; estimado: boolean; semValor: SemValor | null; de: string } | null;
  folha: { liquidaCentavos: number | null; brutaCentavos: number | null; soOTotal: boolean } | null;
  guia: { texto: string; guias: GuiaNaTela[] } | null;
  pagamento: { titulo: string; valor: string; detalhe: string | null }[] | null;
  extras: { titulo: string; textos: string[] }[];
  seAtrasar: { texto: string; fontes: Fonte[] } | null;
  deOnde: { texto: string | null; fontes: Fonte[]; contador: { texto: string; detalhe: string | null } | null };
  /** A conta da guia não aparece daqui: Contas a pagar mostra as da loja escolhida no alto. `loja` nula: a conta não tem loja aberta. */
  contaEm: { loja: string | null } | null;
  comprovanteRef: string | null;
  reciboRef: string | null;
  /** `peloRegem`: dá para o Regem mandar, pelo WhatsApp da loja. `marca`: qual contato a pessoa está vendo; vai junto, e só ele recebe. */
  pergunta: { texto: string; para: string | null; numero: string | null; contato: EstadoDoContato; marca: string; peloRegem: boolean } | null;
  oQueAconteceu: { em: string; texto: string }[];
  acoes: AcaoDaObrigacao[];
}
/** `obrigacao` nula: a ação valeu, e a agenda não tem mais esta linha. */
export interface SaidaDaAgenda { ok: true; repetido?: boolean; obrigacao: ObrigacaoAberta | null }

export interface BotaoDaObrigacao { acao: AcaoDaObrigacao; rotulo: string; tom: 'principal' | 'normal' | 'perigo' }
/**
 * O pé da gaveta: só o que o servidor deixou fazer agora, com um botão em destaque. A conta que falta o valor pede primeiro a folha; a que
 * já venceu, a baixa.
 */
export function botoesDaObrigacao(o: Pick<ObrigacaoAberta, 'acoes' | 'situacao' | 'quemFaz' | 'folha' | 'valorCentavos'>): BotaoDaObrigacao[] {
  const semFolha = !!o.folha && o.folha.liquidaCentavos === null && o.folha.brutaCentavos === null;
  const nomes: Record<AcaoDaObrigacao, string> = {
    enviar_guia: 'Enviar a guia',
    informar_folha: semFolha ? 'Informar o total da folha' : 'Mudar o total da folha',
    dar_baixa: o.situacao === 'atrasada' ? 'Já foi paga: dar baixa' : 'Dar baixa',
    juntar_recibo: 'Juntar o recibo',
    perguntar: o.quemFaz === 'janela' ? 'As perguntas para o contador' : 'Perguntar ao contador',
    ver_em_contas: 'Ver em Contas a pagar',
    avisar_presidente: 'Avisar o presidente',
    desfazer_baixa: 'Desfazer a baixa',
    desfazer_recibo: 'Tirar o recibo',
  };
  const ordem: AcaoDaObrigacao[] = [
    'ver_em_contas', 'enviar_guia', 'juntar_recibo',
    ...(o.situacao === 'atrasada' || !semFolha ? (['dar_baixa', 'informar_folha'] as const) : (['informar_folha', 'dar_baixa'] as const)),
    'perguntar', 'avisar_presidente', 'desfazer_baixa', 'desfazer_recibo',
  ];
  const perigo = (a: AcaoDaObrigacao): boolean => a === 'desfazer_baixa' || a === 'desfazer_recibo';
  return ordem.filter((a) => o.acoes.includes(a)).map((acao, i) => ({ acao, rotulo: nomes[acao], tom: perigo(acao) ? 'perigo' : i === 0 ? 'principal' : 'normal' }));
}

/** O que o servidor recusa porque a tela está velha: ela fecha o diálogo e lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'OBRIGACAO_MUDOU', 'OBRIGACAO_NAO_ENCONTRADA', 'GUIA_MUDOU', 'GUIA_NAO_ENCONTRADA', 'GUIA_SEGURADA', 'CONTA_SEGURADA', 'CONTA_DE_OUTRA_GUIA', 'NAS_CONTAS', 'NAO_DA_AGORA',
  'JA_PAGA', 'JA_ENTREGUE', 'AGENDA_DESLIGADA', 'CONFIRA_O_CONTATO',
]);

// ─────────────────────────────── a conta da janela, o 13º e o caixa ───────────────────────────────

export type ContaDaJanela =
  | {
    situacao: 'pronta';
    quem: string;
    periodo: string;
    dentroCentavos: number;
    fora: { credito: string; nome: string; centavos: number }[];
    titulo: string;
    texto: string;
    naoSabe: string[];
    fontes: { id: string; nome: string; url: string | null }[];
    onde: Onde;
  }
  | { situacao: 'falta_receita' | 'escolher_loja' | 'sem_venda' | 'nao_se_aplica'; titulo: string; texto: string; onde: Onde | null };

export interface DecimoTerceiro {
  hoje: string;
  ano: number;
  conta: {
    frase: string; ano: number; folhaCentavos: number; fgtsCentavos: number; totalCentavos: number; porMesCentavos: number; de: string; ate: string; refeita: boolean;
    linhas: { titulo: string; centavos: number; detalhe: string | null }[];
  } | null;
  folhas: { lojaId: string; loja: string; centavos: number; de: string }[];
  faltam: Falta[];
  /** O de todo dia 5, que é um dos avisos dos ajustes. `chega`: algum presidente recebe este aviso pelo Mister hoje. */
  lembrete: { ligado: boolean; chega: boolean; versao: string };
}

export interface SaidaDoDia { nome: string; centavos: number; estimado: boolean; ids: string[]; folha: boolean; detalhe: string | null }
export interface DiaDoCaixa { dia: string; quando: string; entraCentavos: number; saiCentavos: number; saldoCentavos: number; saem: SaidaDoDia[] }
export interface Caixa {
  hoje: string;
  ate: string;
  faltam: Falta[];
  dica: string;
  conta: {
    faixa: FaixaDaTela;
    saldo: { centavos: number; texto: string; contas: { lojaId: string | null; loja: string | null; centavos: number; em: string }[] };
    dias: DiaDoCaixa[];
    menor: { dia: string; centavos: number };
    falta: { dia: string; centavos: number; folha: boolean } | null;
    naoCobre: string[];
    semValor: { obrigacaoId: string; nome: string; vence: string }[];
    avisos: string[];
  } | null;
}

// ─────────────────────────────── a guia ───────────────────────────────

export interface CamposLidos {
  mes: string | null;
  documento: string | null;
  quemRecebe: string | null;
  vencimento: string | null;
  valorCentavos: number | null;
  linhaDigitavel: string | null;
  pixCopiaECola: string | null;
}
export interface GuiaLida {
  ok: true;
  especie: 'guia' | 'recibo' | 'comprovante' | 'saude' | 'outro' | 'sem_leitura';
  titulo: string;
  texto: string;
  campos: CamposLidos | null;
  avisos: string[];
  obrigacao: ComGuia | null;
}
export interface GuiaMandada { ok: true; guardada: boolean; jaEstava: boolean; guia: GuiaNaTela; pertenceA: { id: string; nome: string } | null; obrigacao: ObrigacaoAberta | null }

/** O que a pessoa confere ou digita da guia. `valor` como o campo de moeda guarda ("1234.56"). */
export interface FormularioDaGuia { obrigacaoId: string; mes: string; documento: string; quemRecebe: string; vencimento: string; valor: string; linha: string; pix: string }
export const GUIA_EM_BRANCO: FormularioDaGuia = { obrigacaoId: '', mes: '', documento: '', quemRecebe: '', vencimento: '', valor: '', linha: '', pix: '' };

export const reaisParaCentavos = (valor: string): number => (Number.isFinite(Number(valor)) && valor.trim() ? Math.round(Number(valor) * 100) : 0);
const centavosParaCampo = (centavos: number | null): string => (centavos ? (centavos / 100).toFixed(2) : '');

/** O que a leitura trouxe entra nos campos em branco e nos que ela leu; a obrigação que a pessoa já escolheu fica. */
export function formularioDaLeitura(l: Pick<GuiaLida, 'campos' | 'obrigacao'>, antes: FormularioDaGuia): FormularioDaGuia {
  const c = l.campos;
  return {
    obrigacaoId: antes.obrigacaoId || l.obrigacao?.id || '',
    mes: c?.mes ?? antes.mes,
    documento: c?.documento ?? antes.documento,
    quemRecebe: c?.quemRecebe ?? antes.quemRecebe,
    vencimento: c?.vencimento ?? antes.vencimento,
    valor: centavosParaCampo(c?.valorCentavos ?? null) || antes.valor,
    linha: c?.linhaDigitavel ?? antes.linha,
    pix: c?.pixCopiaECola ?? antes.pix,
  };
}
export { limparLinha };
/** O copia e cola sem as quebras de linha que a cópia do aplicativo traz. O espaço no meio do nome de quem recebe faz parte dele. */
export const limparPix = (texto: string): string => texto.replace(/[\r\n\t]+/g, '').slice(0, 700);
/** Só o começo do que o servidor exige: o código inteiro (dígitos, prefixo e soma) é conferido lá. */
export const problemaDoPix = (pix: string): string | null => (!pix.trim() ? null : pix.trim().length < 30 ? 'O código copia e cola está curto demais. Copie ele inteiro.' : null);

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const mesEscrito = (mes: string): string => (mes.length === 4 ? `${mes} (o ano todo)` : `${MESES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`);
/** "O mês que a guia diz": do mês que vem aos 14 de antes, e o ano, que é como vêm a taxa da prefeitura e a guia do 13º. */
export function mesesDaGuia(hoje: string, lido = ''): { v: string; rotulo: string }[] {
  const [ano, mes] = [Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7))];
  const meses = Array.from({ length: 16 }, (_, i) => {
    const n = ano * 12 + mes - i;
    return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
  });
  const todos = [...meses, String(ano + 1), String(ano), String(ano - 1)];
  return (lido && !todos.includes(lido) ? [lido, ...todos] : todos).map((v) => ({ v, rotulo: mesEscrito(v) }));
}

/** O que impede de mandar, na ordem dos campos. O resto quem confere é o servidor, com a agenda na mão. */
export function faltaNaGuia(f: FormularioDaGuia): string | null {
  if (!f.obrigacaoId) return 'Diga de qual obrigação é a guia.';
  if (f.documento.trim() && ![11, 14].includes(f.documento.replace(/[^\dA-Za-z]/g, '').length)) return 'O CNPJ está incompleto. Confira na guia, ou deixe em branco.';
  if (!reaisParaCentavos(f.valor) && !numerosDaLinha(f.linha) && !f.pix.trim()) return 'Diga o valor da guia, ou copie o código de barras ou o Pix dela.';
  return problemaDaLinha(f.linha) ?? problemaDoPix(f.pix);
}

/** Só o que foi preenchido. O mês vai como a guia escreve: "2026-11" ou, na taxa de uma vez por ano, "2027". */
export function corpoDaGuia(f: FormularioDaGuia, fotoRef: string | null) {
  const limpo = (v: string): string | undefined => v.trim() || undefined;
  const corpo = {
    obrigacaoId: f.obrigacaoId, mes: limpo(f.mes), documento: limpo(f.documento), quemRecebe: limpo(f.quemRecebe), vencimento: limpo(f.vencimento),
    valorCentavos: reaisParaCentavos(f.valor) || undefined, linhaDigitavel: numerosDaLinha(f.linha) ? limpo(f.linha) : undefined, pixCopiaECola: limpo(f.pix), fotoRef: fotoRef ?? undefined,
  };
  return Object.fromEntries(Object.entries(corpo).filter(([, v]) => v !== undefined)) as { obrigacaoId: string } & Partial<typeof corpo>;
}

/** As frases do diálogo "Lançar a guia?". */
export const frasesDeLancar = (ultimoDiaSeguro: string | null): string[] => [
  'Entra em Contas a pagar, com os avisos de vencimento.',
  ultimoDiaSeguro ? `O Mister avisa no último dia seguro, ${ultimoDiaSeguro.split('. ')[0]}, e no dia.` : 'O Mister avisa no dia do vencimento.',
  'Lançar não paga: quem paga é você, no aplicativo do banco.',
];

// ─────────────────────────────── a folha, a baixa, o recibo e a pergunta ───────────────────────────────

export interface FormularioDaFolha { bruta: string; liquida: string }
/** O total que o contador manda. No 13º de duas parcelas, só o que a loja paga (`soOTotal`). */
export function faltaNaFolha(f: FormularioDaFolha, soOTotal: boolean): string | null {
  const [bruta, liquida] = [reaisParaCentavos(f.bruta), reaisParaCentavos(f.liquida)];
  if (!bruta && !liquida) return soOTotal ? 'Diga o total que a loja paga.' : 'Diga o total da folha: o bruto, o que cai na conta das pessoas ou os dois.';
  if (bruta && liquida && liquida > bruta) return 'O que cai na conta das pessoas não pode passar do total bruto.';
  return null;
}
/** Só o que mudou vai; o campo esvaziado vai nulo, que tira o valor de antes. */
export function corpoDaFolha(f: FormularioDaFolha, antes: { liquidaCentavos: number | null; brutaCentavos: number | null }, versao: string) {
  const mudou = (campo: string, de: number | null): number | null | undefined => {
    const para = reaisParaCentavos(campo) || null;
    return para === de ? undefined : para;
  };
  const [liquidaCentavos, brutaCentavos] = [mudou(f.liquida, antes.liquidaCentavos), mudou(f.bruta, antes.brutaCentavos)];
  return { versao, ...(liquidaCentavos !== undefined ? { liquidaCentavos } : {}), ...(brutaCentavos !== undefined ? { brutaCentavos } : {}) };
}
export const formularioDaFolha = (f: { liquidaCentavos: number | null; brutaCentavos: number | null }): FormularioDaFolha => ({
  bruta: centavosParaCampo(f.brutaCentavos), liquida: centavosParaCampo(f.liquidaCentavos),
});

export const corpoDaBaixa = (f: { pagoEm: string; valor: string; comprovanteRef: string | null }, versao: string, pin: string) => ({
  pagoEm: f.pagoEm, versao, pin,
  ...(reaisParaCentavos(f.valor) ? { valorCentavos: reaisParaCentavos(f.valor) } : {}), ...(f.comprovanteRef ? { comprovanteRef: f.comprovanteRef } : {}),
});
export const LETRAS_DO_RECIBO = 60;
export const corpoDoRecibo = (f: { entregueEm: string; recibo: string; reciboRef: string | null }, versao: string) => ({
  entregueEm: f.entregueEm, versao, ...(f.recibo.trim() ? { recibo: f.recibo.trim() } : {}), ...(f.reciboRef ? { reciboRef: f.reciboRef } : {}),
});
export const LETRAS_DA_PERGUNTA = 600;

// ─────────────────────────────── os ajustes, o contador e o mês ───────────────────────────────

export interface AvisoDaAgenda { chave: string; nome: string; explica: string; valor: string | number | boolean; opcoes: { valor: string | number | boolean; nome: string }[] }
export interface ContadorNaTela {
  versao: string;
  nome: string | null;
  quem: string | null;
  numero: string | null;
  email: string | null;
  contato: EstadoDoContato;
  texto: string;
  antes: { numero: string | null; email: string | null } | null;
}
export interface AjustesDaAgenda {
  hoje: string;
  versao: string;
  contador: ContadorNaTela;
  regime: { lugar: string; escopo: string; frase: string; cobre: boolean; pede: string | null; confirmadoEm: string | null }[];
  diaDaGuia: number;
  diasDaGuia: number[];
  conferirComContador: boolean;
  misterPergunta: boolean;
  meses: { mes: string; nome: string; texto: string; mandada: QuemFezEm | null; conferida: QuemFezEm | null; faltam: number }[];
  avisos: AvisoDaAgenda[];
  feriados: { lojaId: string; loja: string; dias: string[] }[];
  taxa: { onde: Onde; lojas: { lojaId: string; loja: string; datas: string[]; papel: string | null; falta: string | null }[] };
  perguntas: PerguntaDaAgenda[];
  oQueAconteceu: { em: string; texto: string }[];
}

/** O contato, como a pessoa digita: a mudança do telefone ou do e-mail pede o PIN, e a de quem atende não. */
export interface FormularioDoContador { nome: string; quem: string; whatsapp: string; email: string }
export const formularioDoContador = (c: ContadorNaTela): FormularioDoContador => ({ nome: c.nome ?? '', quem: c.quem ?? '', whatsapp: c.numero ?? '', email: c.email ?? '' });
export const CAMPOS_DO_CONTADOR = ['nome', 'quem', 'whatsapp', 'email'] as const;
const soNumeros = (v: string): string => v.replace(/\D/g, '');
const mesmoContato = (f: FormularioDoContador, c: { numero: string | null; email: string | null }): boolean =>
  soNumeros(f.whatsapp) === soNumeros(c.numero ?? '') && f.email.trim().toLowerCase() === (c.email ?? '').toLowerCase();
/** A primeira confirmação também pede: a pessoa diz que o número é dele. Voltar ao que já estava confirmado, não. */
export const contadorPedePin = (c: ContadorNaTela, f: FormularioDoContador): boolean => (c.contato === 'confirmado' ? !mesmoContato(f, c) : !(c.antes && mesmoContato(f, c.antes)));
/** A recusa de cada campo do contato, embaixo dele. */
export function errosDoContador(f: FormularioDoContador): Partial<Record<(typeof CAMPOS_DO_CONTADOR)[number], string>> {
  return {
    ...(f.nome.trim() ? {} : { nome: 'Diga o nome do escritório.' }),
    ...([10, 11].includes(soNumeros(f.whatsapp).length) ? {} : { whatsapp: 'Diga o WhatsApp do contador com o DDD.' }),
    ...(f.email.trim() && !/^\S+@\S+\.\S+$/.test(f.email.trim()) ? { email: 'O e-mail do contador está incompleto.' } : {}),
  };
}
export const corpoDoContador = (f: FormularioDoContador, versao: string, pin: string | null) => ({
  nome: f.nome.trim(), quem: f.quem.trim(), whatsapp: f.whatsapp.trim(), email: f.email.trim(), versao, ...(pin ? { pin } : {}),
});

/** Os avisos vão com o prefixo na chave da tela, para não se misturar com os outros ajustes. */
export const DO_AVISO = 'aviso-';
export type ValorDoAjuste = string | number | boolean;
/** Como está gravado, no formato dos campos da tela (a escolha é texto; o que liga e desliga, verdadeiro ou falso). */
export const valoresDosAjustes = (a: AjustesDaAgenda): Record<string, ValorDoAjuste> => ({
  ...formularioDoContador(a.contador), misterPergunta: a.misterPergunta, conferirComContador: a.conferirComContador, diaDaGuia: String(a.diaDaGuia),
  ...Object.fromEntries(a.avisos.map((v) => [DO_AVISO + v.chave, typeof v.valor === 'boolean' ? v.valor : String(v.valor)])),
});
/** Só o que mudou, com o valor que a porta conhece. Nulo: nada disto mudou (o contato vai por outra porta). */
export function corpoDosAjustes(a: AjustesDaAgenda, valores: Record<string, ValorDoAjuste>, mudaram: readonly string[]): ({ versao: string } & Record<string, unknown>) | null {
  const avisos = a.avisos.filter((v) => mudaram.includes(DO_AVISO + v.chave)).map((v) => [v.chave, v.opcoes.find((o) => String(o.valor) === String(valores[DO_AVISO + v.chave]))?.valor ?? v.valor]);
  const corpo = {
    ...(mudaram.includes('diaDaGuia') ? { diaDaGuia: Number(valores.diaDaGuia) } : {}),
    ...(mudaram.includes('conferirComContador') ? { conferirComContador: !!valores.conferirComContador } : {}),
    ...(mudaram.includes('misterPergunta') ? { misterPergunta: !!valores.misterPergunta } : {}),
    ...(avisos.length ? { avisos: Object.fromEntries(avisos) } : {}),
  };
  return Object.keys(corpo).length ? { versao: a.versao, ...corpo } : null;
}

export type Disse = 'confere' | 'outra_data' | 'nao_tem';
export const RESPOSTAS_DO_CONTADOR: readonly { v: Disse; rotulo: string }[] = [
  { v: 'confere', rotulo: 'Confere' }, { v: 'outra_data', rotulo: 'É outra data' }, { v: 'nao_tem', rotulo: 'A empresa não tem' },
];
export interface ItemDoMes {
  id: string;
  nome: string;
  sub: string;
  escopo: string;
  abre: string | null;
  vence: string;
  quando: string;
  porque: string | null;
  disse: Disse | null;
  data: string | null;
  /** Quem anotou a resposta dele. */
  contador: QuemFezEm | null;
}
export interface MesDoContador {
  mes: string;
  nome: string;
  hoje: string;
  versao: string;
  mandada: QuemFezEm | null;
  conferida: QuemFezEm | null;
  faltam: number;
  texto: string;
  itens: ItemDoMes[];
  perguntas: PerguntaDaAgenda[];
  mensagem: string;
  para: string | null;
  numero: string | null;
  contato: EstadoDoContato;
  link: string | null;
}
export type RespostasDoMes = Record<string, { disse: Disse | ''; data: string }>;
export const respostasDoServidor = (itens: readonly ItemDoMes[]): RespostasDoMes => Object.fromEntries(itens.map((i) => [i.id, { disse: i.disse ?? '', data: i.data ?? '' }]));
/** Só as respostas novas ou mudadas: o que já está gravado não vai de novo. */
export function respostasNovas(itens: readonly ItemDoMes[], r: RespostasDoMes): { id: string; disse: Disse; data?: string }[] {
  return itens.flatMap((i) => {
    const { disse, data } = r[i.id] ?? { disse: '', data: '' };
    if (!disse || (disse === i.disse && (disse !== 'outra_data' || data === (i.data ?? '')))) return [];
    return [{ id: i.id, disse, ...(disse === 'outra_data' ? { data } : {}) }];
  });
}
export const faltaNasRespostas = (novas: readonly { disse: Disse; data?: string }[]): string | null =>
  novas.some((n) => n.disse === 'outra_data' && !n.data) ? 'Diga a data que o contador passou.' : null;

/** O contato que ainda não foi confirmado aparece por extenso antes de abrir o WhatsApp; o que mudou por fora não recebe nada. */
export function avisoDoContato(contato: EstadoDoContato): { tom: Tom; titulo: string; texto: string } | null {
  if (contato === 'nao_confirmado')
    return { tom: 'aviso', titulo: 'Confira o número antes de mandar', texto: 'Ninguém confirmou este contato ainda. Se for mesmo o do contador, confirme com o PIN nos ajustes, e o aviso sai daqui.' };
  if (contato === 'mudou')
    return { tom: 'critico', titulo: 'O contato do contador mudou', texto: 'O número ou o e-mail mudou fora da agenda depois de confirmado. Nada sai para ele até você confirmar de novo, com o PIN, nos ajustes.' };
  if (contato === 'falta') return { tom: 'aviso', titulo: 'Falta o WhatsApp do contador', texto: 'Informe o contato nos ajustes da agenda, com o PIN.' };
  return null;
}
