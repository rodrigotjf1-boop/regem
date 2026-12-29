// OS PRAZOS DAS PESSOAS E O SINDICATO (protótipo `mockups/regem-prazos-das-pessoas.html`; mig 625): as formas do que o servidor devolve e
// os textos fixos das telas. O servidor manda pronta a situação, a frase, o último dia seguro, o porquê do dia que não serve e a conta em
// reais: nada aqui soma dia nem dinheiro. O que não é de quem olha não vem na resposta (o gerente não recebe salário, piso nem custo).
import type { CampoDoCatalogo, Partes } from './api-leitor';

export type Tom = 'crit' | 'warn' | 'ok' | 'info' | 'ouro' | 'neu';
export interface Topo { tom: Tom; titulo: string; texto: string }
/** `lidaEm`: o dia em que a regra foi lida na fonte (AAAA-MM-DD). */
export interface Fonte { nome: string; url: string; lidaEm: string }
/** Uma tela do Regem, pelo caminho do menu e pelo endereço. */
export interface OndeFica { texto: string; rota: string }

// ─── A lista ────────────────────────────────────────────────────────────────

export type SituacaoDoPrazo = 'passou' | 'chegando' | 'falta' | 'emdia';
export type GrupoDePrazo = 'ferias' | 'exper' | 'rescisao' | 'afasta' | 'base' | 'falta';
export type TipoDePrazo = 'falta' | 'exper' | 'rescisao' | 'afasta' | 'pai' | 'piso' | 'ferias' | 'papel' | 'pagar' | 'base';
/** `quando`: "quarta, em 2 dias", pronto do servidor. */
export interface DiaNaTela { dia: string; quando: string }

export interface PrazoNaTela {
  id: string;
  /** O estado que a pessoa viu: vai de volta em toda gravação. */
  versao: string;
  tipo: TipoDePrazo;
  colaboradorId: string | null;
  quem: string;
  meta: string;
  titulo: string;
  sub: string;
  marca: string | null;
  situacao: SituacaoDoPrazo;
  seguro: DiaNaTela | null;
  data: DiaNaTela | null;
  adiadoAte: string | null;
}
export interface ForaDaLista { motivo: 'bloqueado' | 'presidente'; quantos: number; quem: string; texto: string; onde: OndeFica }

export interface ListaDosPrazos {
  hoje: string;
  comValores: boolean;
  podeGravar: boolean;
  lojas: { id: string; nome: string }[];
  pedem: { quantos: number; ate: string; itens: { id: string; quem: string; frase: string }[] };
  proximo: string | null;
  contagem: Record<'todos' | SituacaoDoPrazo, number>;
  linhas: PrazoNaTela[];
  dados: { todos: number; faltam: number };
  foraDaLista: ForaDaLista[];
}

// ─── A gaveta de um prazo ───────────────────────────────────────────────────

export interface DataDaGaveta { nome: string; dia: string; nota: string; quando: string; tom: Tom | null }
export interface ParNaTela { nome: string; valor: string; nota: string | null }
export interface PassoDaRescisao { chave: 'conta' | 'pagamento' | 'exame' | 'papeis'; nome: string; nota: string; feitoEm: string | null }
export interface ParteDaGaveta {
  titulo: string;
  datas: DataDaGaveta[];
  pares: ParNaTela[];
  passos: PassoDaRescisao[];
  periodos: { dias: number; de: string; ate: string }[];
  textos: { nome: string | null; texto: string }[];
}
export interface CampoDeDia { rotulo: string; min: string; max: string; valor: string | null }
export interface DialogoDaAcao { titulo: string; pares: ParNaTela[]; textos: string[]; dia: CampoDeDia | null; confirmar: string }
export interface AcaoDaGaveta { chave: string; rotulo: string; principal: boolean; pin: boolean; rota: string | null; dialogo: DialogoDaAcao | null }
export interface PassoDoHistorico { id: string; texto: string; quem: string; quando: string; em: string; podeDesfazer: boolean }
/** `total`: quantos existem; `itens` traz os últimos. */
export interface Historico { total: number; itens: PassoDoHistorico[] }
export interface GavetaDoPrazo extends PrazoNaTela {
  topo: Topo;
  partes: ParteDaGaveta[];
  fontes: Fonte[];
  acoes: AcaoDaGaveta[];
  comComprovante: boolean;
  historico: Historico;
}
/** `gaveta` nula: o prazo se resolveu e saiu da lista. */
export interface Feito { feito: true; repetido: boolean; evento: { id: string; podeDesfazer: boolean }; gaveta: GavetaDoPrazo | null }
export interface Papel { titulo: string; linhas: { nome: string; valor: string }[]; texto: string[]; assinaturas: string[]; vias: number; aoPe: string }

/** O que o "já fiz" anota sem PIN, cada um com o dia ou sem ele. */
export const ANOTAVEIS: ReadonlySet<string> = new Set([
  'ja_avisei', 'turnos_cobertos', 'salario_certo', 'reajuste_feito', 'papel_entregue', 'ferias_pagas',
  'segue', 'fica', 'virou_normal', 'conta_chegou', 'exame_feito', 'papeis_entregues',
]);
/** As decisões da experiência: só do presidente, com o PIN. */
export const DECISOES: ReadonlySet<string> = new Set(['renovar', 'renovou_a_tempo', 'encerrar']);

// ─── Os três dados de cada pessoa ───────────────────────────────────────────

export type CampoDito = 'admissao' | 'contrato' | 'salario' | 'ferias';
export type Contrato = 'clt' | 'experiencia' | 'intermitente';
export type Origem = 'contratacao' | 'cadastro' | 'informado' | 'planilha' | null;
export interface Dado<T> { valor: T | null; origem: Origem }
export interface PessoaNaTela {
  id: string;
  nome: string;
  funcao: string;
  loja: string;
  versao: string;
  daContratacao: boolean;
  /** O que esta tela deixa mudar nesta pessoa. */
  pode: CampoDito[];
  admissao: Dado<string>;
  contrato: Dado<Contrato>;
  /** Em centavos. Nulo para quem não é o presidente: nem o valor, nem a falta dele. */
  salario: Dado<number> | null;
  ferias: { ultimas: string | null; nuncaTirou: boolean; origem: Origem };
  falta: ('admissao' | 'contrato' | 'salario' | 'ultimas_ferias')[];
  faltaTexto: string;
}
export interface DadosDeTodos {
  hoje: string;
  comValores: boolean;
  contagem: { todos: number; prontos: number; faltam: number };
  pessoas: PessoaNaTela[];
  foraDaLista: ForaDaLista[];
}
/** O que muda numa pessoa: só os campos que a tela mandou; nulo = tirar. */
export interface DadosDaPessoa {
  id: string;
  versao: string;
  admissao?: string | null;
  contrato?: Contrato | null;
  salarioCentavos?: number | null;
  ultimasFerias?: string | null;
  nuncaTirou?: boolean;
}

export interface CampoDaPrevia { campo: CampoDito; de: string | number | null; para: string | number; situacao: 'novo' | 'igual' | 'diferente' | 'do_contrato' }
export interface LinhaCasada {
  linha: number;
  nome: string;
  por: 'cpf' | 'nome';
  pessoa: { id: string; nome: string; funcao: string; loja: string };
  versao: string;
  campos: CampoDaPrevia[];
  /** A coluna e o texto da célula que não deu para entender. */
  naoLidos: { campo: CampoDito | 'cpf'; coluna: string; texto: string }[];
  problema: string | null;
}
export interface PreviaDaPlanilha {
  colunas: Partial<Record<'nome' | 'cpf' | CampoDito, string>>;
  casaram: LinhaCasada[];
  naoCasaram: { linha: number; nome: string; motivo: 'ninguem' | 'dois_iguais' | 'outro_cpf' | 'repetida'; texto: string }[];
  foraDaPlanilha: { id: string; nome: string; faltaTexto: string }[];
  resumo: { linhas: number; casaram: number; naoCasaram: number; comNovidade: number; diferentes: number };
}

/** O que a pessoa digitou e ainda não gravou: só os campos em que mexeu. O dinheiro é o do campo ("1907.62"). */
export interface Rascunho { admissao?: string; contrato?: Contrato | ''; salario?: string; ferias?: string; nuncaTirou?: boolean }

/** O que vai na gravação: só o que ficou diferente do que está guardado. Nulo: nada mudou. Campo esvaziado vai nulo (tirar). */
export function corpoDaPessoa(p: PessoaNaTela, r: Rascunho | undefined): DadosDaPessoa | null {
  if (!r) return null;
  const c: DadosDaPessoa = { id: p.id, versao: p.versao };
  if (r.admissao !== undefined && r.admissao !== (p.admissao.valor ?? '')) c.admissao = r.admissao || null;
  if (r.contrato !== undefined && r.contrato !== (p.contrato.valor ?? '')) c.contrato = r.contrato || null;
  if (p.salario && r.salario !== undefined && centavosDoCampo(r.salario) !== p.salario.valor) c.salarioCentavos = centavosDoCampo(r.salario);
  if (r.ferias !== undefined && r.ferias !== (p.ferias.ultimas ?? '')) c.ultimasFerias = r.ferias || null;
  if (r.nuncaTirou !== undefined && r.nuncaTirou !== p.ferias.nuncaTirou) c.nuncaTirou = r.nuncaTirou;
  return Object.keys(c).length > 2 ? c : null;
}

/** Só o que é novo ou diferente dá para trazer da planilha; o igual já está, e o do contrato feito no Regem não muda por aqui. */
export const daParaTrazer = (c: CampoDaPrevia): boolean => c.situacao === 'novo' || c.situacao === 'diferente';

/** Uma linha da planilha com os campos que a pessoa marcou. Nulo: nenhum. */
export function corpoDaLinha(l: LinhaCasada, marcados: ReadonlySet<CampoDito>): DadosDaPessoa | null {
  const c: DadosDaPessoa = { id: l.pessoa.id, versao: l.versao };
  for (const x of l.campos) {
    if (!marcados.has(x.campo) || !daParaTrazer(x)) continue;
    if (x.campo === 'admissao') c.admissao = String(x.para);
    if (x.campo === 'contrato') c.contrato = x.para as Contrato;
    if (x.campo === 'salario') c.salarioCentavos = Number(x.para);
    if (x.campo === 'ferias') c.ultimasFerias = String(x.para);
  }
  return Object.keys(c).length > 2 ? c : null;
}

/** O valor de um campo da planilha, escrito. */
export function valorDoCampo(campo: CampoDito, valor: string | number | null): string {
  if (valor == null) return 'nada';
  if (campo === 'salario') return reais(Number(valor));
  if (campo === 'contrato') return NOME_DO_CONTRATO[valor as Contrato] ?? String(valor);
  return diaBr(String(valor));
}

// ─── Férias, licença do pai e antes de desligar ─────────────────────────────

export interface CartaoDaPessoa { id: string; nome: string; meta: string }
export interface FeriasNaTela {
  hoje: string;
  comValores: boolean;
  quem: CartaoDaPessoa[];
  pessoa: CartaoDaPessoa;
  semEscolha: { titulo: string; texto: string; onde: OndeFica | null } | null;
  periodo: { inicio: string; fim: string; limite: string; semData: number; partes: { dias: number; de: string; ate: string }[] } | null;
  jeitos: { dias: number; nome: string }[];
  dias: number | null;
  sobreDividir: string | null;
  campo: { min: string; max: string } | null;
  servem: { dia: string; nome: string }[];
  sobreOsDias: string | null;
  comeca: string | null;
  resultado: Topo | null;
  datas: DataDaGaveta[];
  aviso: string | null;
  /** Só quando o dia serve e quem olha pode combinar. */
  dialogo: DialogoDaAcao | null;
  versao: string;
  fontes: Fonte[];
}
export interface FeriasCombinadas { feito: true; repetido: boolean; frase: string; linha: string; gaveta: GavetaDoPrazo | null }
export interface MesesDeMovimento {
  mostrar: boolean;
  sobre: string;
  /** `largura`: a da barra, em %. O número vai escrito ao lado. */
  meses: { mes: string; nome: string; indice: number; largura: number; nota: string | null }[];
  semDado: string | null;
}

export type PessoaDaLicenca = CartaoDaPessoa & { dia: string | null; texto: string | null; versao: string };
export interface LicencasNaTela { hoje: string; campo: CampoDeDia; textos: string[]; pessoas: PessoaDaLicenca[]; fontes: Fonte[] }
export interface LicencaAnotada { feito: true; repetido: boolean; linha: string; gaveta: GavetaDoPrazo | null }

export interface ProtecaoNaTela { ate: string | null; versao: string; dialogo: DialogoDaAcao }
export interface ContaNaTela {
  resumo: string;
  pesa: Topo[];
  itens: { nome: string; nota: string; valor: string }[];
  total: string | null;
  semCusto: string | null;
  rodape: string;
  foraDaConta: string[];
}
export interface SaidaNaTela {
  hoje: string;
  pessoa: CartaoDaPessoa;
  campo: CampoDeDia;
  dia: string | null;
  /** `completar`: o id do prazo que leva ao formulário dos dados. */
  semConta: (Topo & { completar: string | null }) | null;
  conta: ContaNaTela | null;
  comRecado: boolean;
  protecao: ProtecaoNaTela;
  fontes: Fonte[];
}
/** O que a proteção gravada devolve. */
export interface ProtecaoAnotada { feito: true; repetido: boolean; protecao: ProtecaoNaTela }

// ─── O recado à contabilidade e os ajustes ──────────────────────────────────

export type AssuntoDoRecado = 'dados' | 'renovacao' | 'encerramento' | 'rescisao' | 'previdencia' | 'piso' | 'ferias' | 'custo' | 'convencao';
export interface RecadoNaTela {
  assunto: AssuntoDoRecado;
  versao: string;
  titulo: string;
  para: string | null;
  /** Falta o contador ou o WhatsApp dele: a mensagem aparece, e não sai. */
  falta: Topo | null;
  cadastro: OndeFica;
  texto: string;
  porQuePin: string;
  confirmar: string;
}
export interface RecadoMandado { feito: true; repetido: boolean; whatsapp: string; gaveta: GavetaDoPrazo | null }
/** De que assunto, de qual prazo (ou pessoa, ou convenção) e, no custo de desligar, em que dia. */
export interface QualRecado { assunto: AssuntoDoRecado; de?: string; dia?: string }

export interface ValoresDosAjustes {
  avisoDaExperiencia: 15 | 10 | 3;
  primeiroAvisoDeFerias: 120 | 90 | 60;
  afastamentoCom: 10 | 13;
  lembrarDoReajuste: boolean;
  mostrarOsMeses: boolean;
  /** 0 = sem limite. */
  feriasJuntas: 0 | 1 | 2;
  gerenciaVe: boolean;
  prepararRecado: boolean;
  gorjetaPessoaVe: boolean;
  gorjetaGerenciaVe: boolean;
}
export interface AjustesNaTela {
  versao: string;
  valores: ValoresDosAjustes;
  contador: { nome: string | null; temWhatsapp: boolean; onde: OndeFica };
  /** Como cada loja divide a gorjeta, já escrito. Muda na parte "Gorjeta". */
  gorjeta: { id: string; loja: string; texto: string }[];
  /** O aviso do último dia seguro, como está no Mister. Sem `onde`: ninguém o desliga. */
  diaSeguro: { texto: string; onde: OndeFica | null };
}

// ─── O sindicato ────────────────────────────────────────────────────────────

/** `onde`: "Cláusula 4ª, página 2". `trecho`: o que está escrito no papel. */
export interface ItemNaTela { chave: string; nome: string; valor: string; nota: string | null; onde: string | null; pagina: number | null; trecho: string | null; origem: 'papel' | 'digitado' | null }
export interface ItemDigitado { chave: string; partes: Partes; clausula: string | null; pagina: number | null }
export interface PropostaDePiso {
  funcaoId: string;
  frase: string;
  opcoes: { valorMes: number; texto: string; nota: string }[];
  vigenciaInicio: string | null;
  fonte: string;
  lojas: { id: string; nome: string }[];
}
export interface PisoNaTela {
  chave: string;
  funcao: string;
  lojas: string | null;
  piso: string | null;
  nota: string | null;
  quem: string;
  situacao: { tom: Tom; texto: string };
  detalhe: string | null;
  notas: string[];
  proposta: PropostaDePiso | null;
}
export interface ConvencaoNaTela {
  id: string;
  nome: string;
  versao: string;
  lojas: { ids: string[]; texto: string };
  conferida: boolean;
  confirmada: boolean;
  faixas: Topo[];
  ficha: ItemNaTela[];
  datas: DataDaGaveta[];
  /** Nulo para quem não é o presidente. */
  pisos: PisoNaTela[] | null;
  mais: ItemNaTela[];
  papel: { id: string; nome: string; temArquivo: boolean; pdf: boolean } | null;
  paraConferir: ItemNaTela[];
  digitados: ItemDigitado[];
  historico: Historico;
}
export interface PapelDeConvencao { id: string; nome: string; temArquivo: boolean; de: string | null; itens: ItemNaTela[] }
export interface FormularioDaConvencao {
  grupos: { titulo: string; campos: CampoDoCatalogo[] }[];
  lojas: { id: string; nome: string; convencao: { id: string; nome: string } | null }[];
  papeis: PapelDeConvencao[];
}
export interface SindicatoNaTela {
  hoje: string;
  comValores: boolean;
  podeMudar: boolean;
  comRecado: boolean;
  leitorLigado: boolean;
  convencoes: ConvencaoNaTela[];
  semConvencao: { id: string; nome: string }[];
  ondeOsPisos: OndeFica;
  /** Só para quem muda. */
  formulario: FormularioDaConvencao | null;
}
export interface ConvencaoGravada { feito: true; repetido: boolean; id: string; sindicato: SindicatoNaTela }
/** O item como vai: cada caixa é texto, também a página. Quem lê e recusa é o servidor. */
export interface ItemNoCorpo { chave: string; partes: Partes; clausula: string | null; pagina: string | null }
export interface CorpoDaConvencao { nome: string; papelId: string | null; lojas: string[]; itens: ItemNoCorpo[]; pedido: string }

// ─── Os textos fixos das telas ──────────────────────────────────────────────

export const SITUACOES: { situacao: SituacaoDoPrazo; nome: string; tom: Tom }[] = [
  { situacao: 'passou', nome: 'Passou do dia seguro', tom: 'crit' },
  { situacao: 'chegando', nome: 'Chegando', tom: 'warn' },
  { situacao: 'falta', nome: 'Falta o dado', tom: 'ouro' },
  { situacao: 'emdia', nome: 'Em dia', tom: 'ok' },
];
export const NA_SITUACAO = Object.fromEntries(SITUACOES.map((s) => [s.situacao, s])) as Record<SituacaoDoPrazo, (typeof SITUACOES)[number]>;

export const TIPOS: { v: GrupoDePrazo; rotulo: string }[] = [
  { v: 'ferias', rotulo: 'Férias' },
  { v: 'exper', rotulo: 'Experiência' },
  { v: 'rescisao', rotulo: 'Rescisão' },
  { v: 'afasta', rotulo: 'Afastamento e licença' },
  { v: 'base', rotulo: 'Salário e reajuste' },
  { v: 'falta', rotulo: 'Falta o dado' },
];

export const CONTRATOS: { v: Contrato; rotulo: string }[] = [
  { v: 'clt', rotulo: 'CLT, sem prazo' },
  { v: 'experiencia', rotulo: 'CLT, em experiência' },
  { v: 'intermitente', rotulo: 'Intermitente' },
];
export const NOME_DO_CONTRATO = Object.fromEntries(CONTRATOS.map((c) => [c.v, c.rotulo])) as Record<Contrato, string>;

/** O nome de cada campo na prévia da planilha e no formulário. */
export const NOME_DO_CAMPO: Record<CampoDito, string> = { admissao: 'Entrou em', contrato: 'Contrato', salario: 'Salário por mês', ferias: 'Últimas férias' };

// ─── Escrever o dia e o dinheiro (sem conta nenhuma) ────────────────────────

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
/** "2026-12-30" → "30/12/2026". O que não é um dia volta como veio. */
export const diaBr = (iso: string): string => iso.replace(ISO, '$3/$2/$1');
/** "2026-12-30" → "30/12". */
export const diaCurto = (iso: string): string => iso.replace(ISO, '$3/$2');

export const reais = (centavos: number): string => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** O campo de dinheiro guarda "1907.62"; o servidor lê centavos inteiros. */
export const centavosDoCampo = (campo: string): number | null => (campo ? Math.round(Number(campo) * 100) : null);
export const campoDosCentavos = (centavos: number | null): string => (centavos == null ? '' : (centavos / 100).toFixed(2));

/** "1 pessoa", "3 pessoas". */
export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;

/** Só os botões que levam a outra tela do Regem têm `rota`; os outros abrem um diálogo ou uma parte daqui. */
export const assuntoDaAcao = (chave: string): AssuntoDoRecado | null => (chave.startsWith('recado_') ? (chave.slice('recado_'.length) as AssuntoDoRecado) : null);
