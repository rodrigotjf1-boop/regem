// FINANCEIRO › CONTAS A PAGAR › CAIXA DOS PRÓXIMOS DIAS e QUANTO CUSTA O DINHEIRO (protótipo `mockups/regem-caixa-e-contratos.html`, CX-1 a CX-9;
// mig 648): o que o servidor manda, o que a tela devolve e as contas pequenas dela. O dinheiro vem em centavos inteiros, os dias e as frases já
// vêm escritos, e "hoje" é o do servidor. Nada daqui paga, antecipa nem contrata: a tela mostra, anota e refaz a previsão.
import { somarDias } from './dia-especial';
import type { Tom } from './contas-a-pagar';
import type { Valor, Valores } from '@/components/ui/ajustes';

export interface FaixaDoCaixa { tom: 'critico' | 'atencao' | 'ok'; titulo: string; texto: string }
export const TOM_DA_FAIXA_DO_CAIXA: Record<FaixaDoCaixa['tom'], Tom> = { critico: 'critico', atencao: 'aviso', ok: 'ok' };

// ─── O caixa ──────────────────────────────────────────────────────────────────────────

export type SituacaoDaSemana = 'falta' | 'aperta' | 'folga';
export const SITUACAO_DA_SEMANA: Record<SituacaoDaSemana, { nome: string; tom: Tom }> = {
  falta: { nome: 'Falta dinheiro', tom: 'critico' },
  aperta: { nome: 'Aperta', tom: 'aviso' },
  folga: { nome: 'Com folga', tom: 'ok' },
};
export interface DiaDoCaixa { dia: string; quando: string; fechado: string | null; entraCentavos: number; saiCentavos: number; ficaCentavos: number }
export interface SaidaDoCaixa { chave: string; quando: string; nome: string; centavos: number; previsao: boolean; deOnde: string; mudouDe: string | null }
export interface SemanaDoCaixa {
  id: string;
  nome: string;
  marca: string | null;
  entraCentavos: number;
  saiCentavos: number;
  menor: { quando: string; naSemana: string; centavos: number };
  situacao: SituacaoDaSemana;
  topo: FaixaDoCaixa;
  dias: DiaDoCaixa[];
  saem: SaidaDoCaixa[];
  deOnde: { titulo: string; centavos: number }[];
}
export type ChaveDaSaida = 'compra-1' | 'compra-2' | 'retirada' | 'juntas' | 'cartao' | 'limite';
export interface MudancaDeData {
  chave: string;
  para: string;
  centavos: number;
  nome: string;
  ficaNoDia: { quando: string; centavos: number } | null;
  vaiPara: { quando: string; centavos: number };
  fornecedorId: string | null;
}
export interface OpcaoDoCaixa {
  chave: ChaveDaSaida;
  nome: string;
  noSeletor: string;
  topo: FaixaDoCaixa;
  oQueMuda: { titulo: string; valor: string; detalhe: string | null }[];
  comoFaz: string[];
  passos: { titulo: string; texto: string }[];
  recado: string | null;
  frase: string;
  resolve: boolean;
  naLista: boolean;
  noESe: boolean;
  mudanca: MudancaDeData | null;
  telefone: string | null;
}
export interface ContaDoCaixa {
  se: ChaveDaSaida | '';
  seMudou: string | null;
  faixa: FaixaDoCaixa;
  semanas: SemanaDoCaixa[];
  opcoes: OpcaoDoCaixa[];
  porque: string[];
}
export interface FaltaDoCaixa { oQue: 'saldo' | 'folha' | 'venda'; texto: string; obrigacaoId?: string }
export interface Caixa90Dias {
  ligada: true;
  hoje: string;
  ate: string;
  saldo: { centavos: number; de: 'extrato' | 'digitado'; texto: string } | null;
  faltam: FaltaDoCaixa[];
  avisos: string[];
  conta: ContaDoCaixa | null;
  combinadas: { id: string; nome: string; texto: string }[];
  ajuste: { dias: number; minimoCentavos: number };
}
export type RespostaDoCaixa = { ligada: false } | Caixa90Dias;
/** Só o que o servidor diz que está ligado: qualquer outra resposta deixa a tela como sempre foi. */
export const caixaLigado = (r: unknown): r is Caixa90Dias =>
  !!r && typeof r === 'object' && (r as { ligada?: unknown }).ligada === true && Array.isArray((r as { faltam?: unknown }).faltam);

/** O que falta para a conta começar, no título. */
export function tituloDoQueFalta(faltam: readonly FaltaDoCaixa[]): string {
  if (faltam.some((f) => f.oQue === 'saldo')) return 'Falta o saldo de hoje';
  if (faltam.some((f) => f.oQue === 'folha')) return 'Falta a folha';
  return 'Falta a venda';
}

/** "Mostrar" 30 dias: as semanas que começam até lá. A conta é a mesma. */
export const prazosDaTela = (dias: number): number[] => (dias > 30 ? [dias, 30] : [dias]);
export const semanasAte = (semanas: readonly SemanaDoCaixa[], hoje: string, dias: number): SemanaDoCaixa[] => {
  const ate = somarDias(hoje, dias);
  return semanas.filter((s) => s.id <= ate);
};
/** O que a busca olha: as contas da semana, o nome dela e o feriado. */
export const textoDaSemana = (s: SemanaDoCaixa): string => [s.nome, s.marca ?? '', ...s.saem.map((x) => x.nome)].join(' ');

/** A conversa com o fornecedor aberta no WhatsApp de quem toca, com o texto escrito. Quem envia é a pessoa. */
export const linkDoRecado = (telefone: string, texto: string): string => `https://wa.me/${telefone}?text=${encodeURIComponent(texto.trim())}`;

// ─── Os sócios e a reserva ────────────────────────────────────────────────────────────────

export type OQueERetirada = 'pro_labore' | 'lucro' | 'adiantamento' | 'conta_da_empresa';
export interface RetiradaDoSocio {
  id: string;
  titulo: string;
  texto: string;
  anotada: boolean;
  centavos: number;
  quando: string;
  quemId: string | null;
  quem: string | null;
  oQueE: OQueERetirada | null;
  versao: number;
}
export interface SociosDoCaixa {
  retiradas: RetiradaDoSocio[];
  resumo: string | null;
  passaram: string | null;
  dica: string;
  pessoas: { id: string; nome: string }[];
  opcoes: { valor: OQueERetirada; nome: string; explica: string }[];
}
export interface ApoioDoCaixa {
  hoje: string;
  reserva: { linhas: { titulo: string; centavos: number | null; falta: string | null }[]; porMes: { titulo: string; centavos: number } | null; dica: string };
  /** Nulo: "Perguntar o que é cada retirada" está desligado. */
  socios: SociosDoCaixa | null;
}
/** O que a conta disse e o que o extrato mostrou depois. Sem `disse`, nenhum dia guardado apareceu no extrato ainda. */
export interface ProvaDoCaixa {
  completas: number;
  acertaramODia: number;
  faixa: FaixaDoCaixa | null;
  disse: { quando: string; centavos: number } | null;
  mostrou: { quando: string; centavos: number } | null;
  erroMedioCentavos: number | null;
  placar: string | null;
  dica: string;
}
/** O sócio que não tem cadastro no Regem: vale o nome escrito. */
export const OUTRO_SOCIO = 'outro';
export const LETRAS_DO_SOCIO = 80;
/** Quem estava anotado, na escolha: o do cadastro, o nome escrito ou ninguém. */
export const quemEscolhido = (r: Pick<RetiradaDoSocio, 'quemId' | 'quem'>, pessoas: readonly { id: string }[]): string =>
  r.quemId && pessoas.some((p) => p.id === r.quemId) ? r.quemId : r.quem ? OUTRO_SOCIO : pessoas.length === 1 ? pessoas[0].id : '';
export function corpoDaRetirada(o: { quem: string; nome: string; oQueE: OQueERetirada; versao: number }): { oQueE: OQueERetirada; versao: number; quemId?: string; quem?: string } {
  return { oQueE: o.oQueE, versao: o.versao, ...(o.quem === OUTRO_SOCIO ? { quem: o.nome.trim() } : { quemId: o.quem }) };
}

// ─── O custo do dinheiro ──────────────────────────────────────────────────────────────────

export interface LinkDoCaixa { rotulo: string; rota: string }
export interface PropostaNaTela {
  id: string;
  nome: string;
  etiqueta: string | null;
  emprestam: string;
  juroMes: string;
  parcelaCentavos: number;
  alemDoJuroCentavos: number;
  totalCentavos: number;
  porAno: string | null;
  falta: string | null;
}
export interface NoNomeDaEmpresa { qual: 'registrato' | 'protege'; titulo: string; texto: string; feitoEm: string | null; estaNaHora: boolean; onde: LinkDoCaixa | null }
export interface CustoDoDinheiro {
  hoje: string;
  bolso: {
    topo: string;
    tipos: { tipo: string; nome: string; porAno: string | null; semana: string | null }[];
    contas: { valorCentavos: number; dias: number; custos: (number | null)[] }[];
    dica: string;
  };
  propostas: { frase: string | null; linhas: PropostaNaTela[] };
  pronampe: { linhas: { titulo: string; centavos: number }[]; falta: string | null; dicas: string[] };
  noNome: NoNomeDaEmpresa[];
  semVer: { titulo: string; texto: string; onde: LinkDoCaixa }[];
}
/** "R$ 5 mil": o valor redondo do seletor. */
export const emMil = (centavos: number): string => `R$ ${(centavos / 100_000).toLocaleString('pt-BR')} mil`;

const JURO = /^\d{1,3}(?:[.,]\d{1,3})?$/;
/** O juro do mês como vem na proposta ("1,85"), em milésimos de ponto. Nulo: em branco. NaN: não é um juro. */
export function lerJuroDoMes(texto: string): number | null {
  const t = texto.replace(/%/g, '').trim();
  if (!t) return null;
  if (!JURO.test(t)) return NaN;
  const milesimos = Math.round(Number(t.replace(',', '.')) * 1000);
  return milesimos <= 100_000 ? milesimos : NaN;
}

export interface FormularioDaProposta { deQuem: string; valor: string; juro: string; vezes: string; seguro: string; tarifa: string; imposto: string }
export const PROPOSTA_VAZIA: FormularioDaProposta = { deQuem: '', valor: '', juro: '', vezes: '', seguro: '', tarifa: '', imposto: '' };
export const LETRAS_DE_QUEM = 60;
/** O campo de dinheiro da tela devolve "1234.50"; vazio, nulo. */
export const emCentavos = (campo: string): number | null => (campo === '' ? null : Math.round(Number(campo) * 100));

/** O que falta ou não serve, campo por campo. Vazio: dá para comparar. */
export function errosDaProposta(f: FormularioDaProposta): Partial<Record<keyof FormularioDaProposta, string>> {
  const e: Partial<Record<keyof FormularioDaProposta, string>> = {};
  if (!f.deQuem.trim()) e.deQuem = 'Diga de quem é.';
  if (!emCentavos(f.valor)) e.valor = 'Diga quanto emprestam.';
  const juro = lerJuroDoMes(f.juro);
  if (juro === null) e.juro = 'Diga o juro por mês. Sem juro, ponha 0.';
  else if (Number.isNaN(juro)) e.juro = 'Escreva só o número, como 1,85.';
  if (!/^\d{1,3}$/.test(f.vezes.trim()) || Number(f.vezes) < 1 || Number(f.vezes) > 120) e.vezes = 'De 1 a 120 vezes.';
  return e;
}
export function corpoDaProposta(id: string, f: FormularioDaProposta) {
  return {
    id,
    deQuem: f.deQuem.trim(),
    valorCentavos: emCentavos(f.valor) ?? 0,
    vezes: Number(f.vezes),
    juroMesMilesimos: lerJuroDoMes(f.juro) ?? 0,
    // Em branco é "não veio na proposta", e a comparação diz que falta. Zero é "não tem".
    seguroCentavos: emCentavos(f.seguro),
    tarifaCentavos: emCentavos(f.tarifa),
    impostoCentavos: emCentavos(f.imposto),
  };
}

// ─── Os ajustes ────────────────────────────────────────────────────────────────────────

export interface AjustesDoCaixa {
  dias: number;
  avisarAntes: number;
  minimoCentavos: number;
  soSeFaltarCentavos: number;
  costume: boolean;
  perguntarRetirada: boolean;
  avisarJuro: boolean;
  lembrarRegistrato: boolean;
  versao: number;
  opcoes: { dias: number[]; avisarAntes: number[]; soSeFaltarCentavos: number[] };
  registratoNoGoverno: boolean;
}
/** O maior mínimo que a porta aceita, em centavos. */
export const MAIOR_MINIMO = 100_000_000;
export const AJUSTES_DO_CAIXA = ['dias', 'avisarAntes', 'minimoCentavos', 'soSeFaltarCentavos', 'costume', 'perguntarRetirada', 'avisarJuro', 'lembrarRegistrato'] as const;
export type AjusteDoCaixa = (typeof AJUSTES_DO_CAIXA)[number];
/** Os ajustes como a tela os guarda: o mínimo em reais, como o campo de dinheiro escreve. */
export function valoresDosAjustes(a: AjustesDoCaixa): Valores {
  return {
    dias: String(a.dias),
    avisarAntes: String(a.avisarAntes),
    minimoCentavos: (a.minimoCentavos / 100).toFixed(2),
    soSeFaltarCentavos: String(a.soSeFaltarCentavos),
    costume: a.costume,
    perguntarRetirada: a.perguntarRetirada,
    avisarJuro: a.avisarJuro,
    lembrarRegistrato: a.lembrarRegistrato,
  };
}
const valorDoAjuste = (chave: AjusteDoCaixa, v: Valor): number | boolean =>
  typeof v === 'boolean' ? v : chave === 'minimoCentavos' ? (emCentavos(String(v)) ?? 0) : Number(v);
/** Só o que a pessoa mudou, com a versão que ela viu. */
export function corpoDosAjustes(versao: number, valores: Valores, mudaram: readonly string[]): { versao: number } & Partial<Record<AjusteDoCaixa, number | boolean>> {
  const corpo: { versao: number } & Partial<Record<AjusteDoCaixa, number | boolean>> = { versao };
  for (const chave of AJUSTES_DO_CAIXA) if (mudaram.includes(chave)) corpo[chave] = valorDoAjuste(chave, valores[chave]);
  return corpo;
}
