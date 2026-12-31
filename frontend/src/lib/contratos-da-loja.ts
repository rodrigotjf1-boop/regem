// VENCIMENTOS › CONTRATOS (fases CX3 e CX4; protótipo `mockups/regem-caixa-e-contratos.html`, CX-10 a CX-14; mig 660): o que a porta `/contratos-da-loja` devolve, os
// limites que ela confere e as contas que a tela mostra antes de guardar. As frases, as datas e o que dá para fazer com cada contrato vêm prontas do servidor. Nada daqui
// contrata, assina, renova ou paga. Dinheiro, em centavos inteiros; porcentagem, em centésimos (626 = 6,26%).
import type { EnvioNaTela, PreviaDoEnvio } from './envio-ao-fornecedor';

// ─── O que a porta devolve ───────────────────────────────────────────────────

export type TomDoContrato = 'crit' | 'ouro' | 'warn' | 'info' | 'ok';
export const TOM_DO_SELO = { crit: 'critico', ouro: 'info', warn: 'aviso', info: 'neutro', ok: 'ok' } as const satisfies Record<TomDoContrato, string>;
export const TOM_DA_FAIXA = { crit: 'critico', ouro: 'marca', warn: 'aviso', info: 'info', ok: 'ok' } as const satisfies Record<TomDoContrato, string>;

export type TipoDeContrato = 'aluguel' | 'seguro' | 'servico' | 'emprestado' | 'marca' | 'proposta';
export type RamoDoServico = 'internet' | 'seguranca' | 'pragas' | 'outro';
export type SituacaoDoContrato = 'agora' | 'ler' | 'papel' | 'perto' | 'dia';
export type Garantia = 'fianca' | 'caucao' | 'seguro_fianca' | 'cessao';

export const TIPOS_DE_CONTRATO: readonly { v: TipoDeContrato; rotulo: string; dica: string }[] = [
  { v: 'aluguel', rotulo: 'Aluguel', dica: 'O prazo para garantir a renovação e o reajuste do ano' },
  { v: 'seguro', rotulo: 'Seguro', dica: 'Quando acaba, e o que ele cobre contra o que a loja tem' },
  { v: 'servico', rotulo: 'Serviço', dica: 'Internet, segurança, controle de pragas e outros' },
  { v: 'emprestado', rotulo: 'Emprestado', dica: 'O freezer da marca, a chopeira, a máquina de café' },
  { v: 'marca', rotulo: 'Marca', dica: 'O registro do nome da loja no INPI' },
  { v: 'proposta', rotulo: 'Proposta', dica: 'Exclusividade ou outra condição que espera a sua resposta' },
];
export const RAMOS_DO_SERVICO: readonly { v: RamoDoServico; rotulo: string }[] = [
  { v: 'internet', rotulo: 'Internet' },
  { v: 'seguranca', rotulo: 'Segurança' },
  { v: 'pragas', rotulo: 'Controle de pragas' },
  { v: 'outro', rotulo: 'Outro serviço' },
];
export const GARANTIAS: readonly { v: Garantia; rotulo: string }[] = [
  { v: 'fianca', rotulo: 'Fiador' },
  { v: 'caucao', rotulo: 'Caução' },
  { v: 'seguro_fianca', rotulo: 'Seguro-fiança' },
  { v: 'cessao', rotulo: 'Cotas de fundo' },
];
export const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'] as const;

export interface FaixaDosContratos { tom: TomDoContrato; frase: string; detalhe: string }
export interface ContratoNaLista {
  id: string;
  nome: string;
  tipo: TipoDeContrato;
  tipoNome: string;
  loja: string;
  comQuem: string | null;
  quando: string;
  falta: string | null;
  porMes: string | null;
  situacao: SituacaoDoContrato;
  situacaoNome: string;
  tom: TomDoContrato;
}
export interface ListaDosContratos {
  ligada: true;
  presidente: boolean;
  loja: string;
  faixa: FaixaDosContratos | null;
  pede: { contratoId: string; titulo: string; detalhe: string }[];
  proximas: { contratoId: string; nome: string; quando: string; falta: string }[];
  situacoes: { valor: SituacaoDoContrato; nome: string; quantos: number }[];
  tipos: { valor: TipoDeContrato; nome: string }[];
  contratos: ContratoNaLista[];
  encerrados: number;
}
export type ContratosNaTela = { ligada: false } | ListaDosContratos;
/** Desligada, sem a rota ou numa resposta de outro formato, a parte não aparece. */
export const contratosLigados = (r: unknown): r is ListaDosContratos => !!r && typeof r === 'object' && (r as { ligada?: unknown }).ligada === true && Array.isArray((r as { contratos?: unknown }).contratos);

export type AcaoDoContrato =
  | 'conferir' | 'data' | 'mudar' | 'reajuste' | 'desfazer_reajuste' | 'boleto' | 'pasta' | 'perguntas' | 'conta' | 'responder' | 'certificado' | 'certificado_chegou' | 'queda' | 'quedas' | 'cancelar'
  | 'lembrar' | 'devolver' | 'encerrar' | 'voltar';
export interface ParteDaGaveta {
  titulo: string;
  texto?: string;
  linhas?: { rotulo: string; valor: string; nota?: string; forte?: boolean }[];
  itens?: string[];
  tabela?: { legenda: string; colunas: string[]; linhas: string[][] };
  nota?: string;
}
export interface GavetaDoContrato {
  topo: { tom: TomDoContrato; frase: string; detalhe: string };
  partes: ParteDaGaveta[];
  acoes: { acao: AcaoDoContrato; nome: string; principal?: boolean }[];
}

/** Os recados que saem da gaveta de um contrato. O da compra sai do caixa dos próximos dias. */
export const RECADOS_DO_CONTRATO = ['boleto', 'perguntas', 'certificado', 'quedas', 'cancelar', 'devolver'] as const;
export type RecadoDoContrato = (typeof RECADOS_DO_CONTRATO)[number];
export type QualRecado = RecadoDoContrato | 'compra';
export const ehRecado = (a: AcaoDoContrato): a is RecadoDoContrato => (RECADOS_DO_CONTRATO as readonly string[]).includes(a);

export interface ContaDaProposta { ondeFica: string; vendeOndeFicaCentavos: number; ondeSai: string; vendeOndeSaiCentavos: number; sobraCentesimos: number; em: string }
export interface DadosDoContrato {
  indice?: string;
  mesDoReajuste?: number;
  garantias?: Garantia[];
  naMatricula?: boolean;
  incendioCentavos?: number;
  equipamentosCentavos?: number;
  sobre?: string;
  onde?: string;
  lembrarEm?: string;
  meses?: number;
  menosComissaoCentesimos?: number;
  seSairAntes?: string;
  conta?: ContaDaProposta;
}
export type Resposta = 'nao_aceito' | 'negociar' | 'mais_prazo';
export interface ParaPreencher {
  nome: string;
  ramo: RamoDoServico | null;
  comQuem: string | null;
  fornecedorId: string | null;
  valorCentavos: number | null;
  diaDoMes: number | null;
  comecaEm: string | null;
  acabaEm: string | null;
  dados: DadosDoContrato;
  indice: string | null;
  mesDoReajuste: number | null;
  conferir: { dia: string; outroDia: string | null; onde: string | null; trecho: string | null } | null;
  papel: { id: string; temArquivo: boolean } | null;
  boleto: { mes: string; baseCentavos: number | null; indiceMes: string } | null;
  reajusteId: string | null;
  respostas: { valor: Resposta; nome: string; detalhe: string }[] | null;
}
export interface RecadoDaGaveta { qual: RecadoDoContrato; nome: string; lembroEm: string | null; envio: EnvioNaTela }
export interface PastaQueFoi {
  id: string;
  quando: string;
  dia: string;
  quem: string | null;
  para: string;
  /** Quantos papéis foram. */
  papeis: number;
  frase: string;
  tom: 'ok' | 'info' | 'warn';
  foi: boolean;
  abriu: boolean;
  vale: boolean;
}
export interface QuedaNaTela { id: string; dia: string; das: string; ate: string }
export interface DetalheDoContrato {
  id: string;
  versao: number;
  nome: string;
  tipo: TipoDeContrato;
  loja: string;
  lojaId: string | null;
  hoje: string;
  situacao: SituacaoDoContrato;
  situacaoNome: string;
  encerrado: boolean;
  gaveta: GavetaDoContrato;
  historia: { quando: string; quem: string | null; frase: string }[];
  recados: RecadoDaGaveta[];
  pastas: PastaQueFoi[];
  quedas: QuedaNaTela[];
  /** As que o Regem viu e ninguém anotou ainda. */
  vistas: QuedaNaTela[];
  /** Só do presidente. */
  preencher: ParaPreencher | null;
}
export interface OpcoesDosContratos { lojas: { id: string; nome: string; hoje: string }[]; fornecedores: { id: string; nome: string }[]; caixaLigado: boolean }
export interface GravadoNoContrato { ok: true; id: string; versao: number; repetido?: true }

export type PreviaDoRecado = Omit<PreviaDoEnvio, 'tipo'> & { tipo: 'recado' };
export interface RecadoNaTela {
  qual: QualRecado;
  titulo: string;
  sobre: string;
  comQuem: string | null;
  assunto: string;
  texto: string;
  /** Por que o Regem não manda. Nulo: manda. O texto está sempre aqui, para copiar. */
  naoManda: string | null;
  ultimo: EnvioNaTela | null;
  previa: PreviaDoRecado | null;
}
export interface RecadoFoi { repetido: boolean; envios: EnvioNaTela[]; avisos: string[]; depois: string | null }

export type PecaDaPasta = 'papel' | 'comprovantes' | 'boleto' | 'garantias' | 'matricula' | 'conta';
export interface ItemDaPasta { chave: PecaDaPasta; nome: string; sub: string; porque: string | null }
export interface PastaNaTela {
  contratoId: string;
  nome: string;
  itens: ItemDaPasta[];
  /** O que vai escrito: cada pedaço entra com o item dele; sem item, vai sempre. */
  escrito: { chave: PecaDaPasta | null; texto: string }[];
  para: { id: string; nome: string } | null;
  naoManda: { code: string; frase: string; onde: { texto: string; rota: string } | null } | null;
  visto: string;
  pastas: PastaQueFoi[];
}
export interface PastaMandada { feito: string; pendente: boolean; repetido: boolean; pasta: PastaQueFoi | null }
/** Quantos dias antes sai o primeiro aviso do seguro e dos serviços. */
export const PRIMEIROS_AVISOS = [90, 60, 30] as const;
export interface AjustesDosContratos { primeiroAviso: (typeof PRIMEIROS_AVISOS)[number]; conferirReajuste: boolean; versao: number }

// ─── As recusas ──────────────────────────────────────────────────────────────

/** O contrato, a data ou a pasta já não estão como a pessoa viu: o diálogo fecha e a gaveta lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'CONTRATO_MUDOU', 'CONTRATO_NAO_ENCONTRADO', 'CONTRATOS_DESLIGADOS', 'JA_ENCERRADO', 'NAO_ENCERRADO', 'NAO_CABE', 'DATA_MUDOU', 'JA_TEM_PAPEL', 'CONTA_NAO_ENCONTRADA', 'QUEDA_NAO_ENCONTRADA',
  'PASTA_MUDOU', 'QUEM_RECEBE_MUDOU', 'NAO_DA_PARA_MANDAR', 'PASTA_NAO_ENCONTRADA', 'LINK_PARADO', 'RECADO_MUDOU', 'RECADO_NAO_ENCONTRADO', 'CAIXA_MUDOU',
]);

// ─── Os números que a pessoa digita ──────────────────────────────────────────

export const LETRAS = { nome: 80, comQuem: 120, indice: 40, sobre: 200, onde: 80, seSairAntes: 200, fonte: 120, lugar: 40 } as const;
export const MAIOR_VALOR_CENTAVOS = 100_000_000_000;
export const O_MENOR_DIA = '1950-01-01';
export const O_MAIOR_DIA = '2100-12-31';
export const TEXTO_DO_RECADO = { minimo: 20, maximo: 4000 } as const;

/** Do campo de moeda ("12.34") para centavos. Vazio, ou zero: nulo. */
export const centavosDe = (campo: string): number | null => {
  const n = Math.round(Number(campo) * 100);
  return campo !== '' && Number.isFinite(n) && n > 0 ? n : null;
};
export const noCampo = (centavos: number | null | undefined): string => (centavos ? (centavos / 100).toFixed(2) : '');
/** "6,26" → 626. Com mais de duas casas, letra ou nada escrito: nulo. */
export function centesimosDe(texto: string): number | null {
  const m = /^(-?)(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(texto.trim().replace(/\s*%$/, ''));
  if (!m) return null;
  const n = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0') || 0);
  return m[1] && n ? -n : n;
}
export const emPorcento = (centesimos: number): string => `${(centesimos / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
export const porcentoNoCampo = (centesimos: number | null | undefined): string => (centesimos === null || centesimos === undefined ? '' : (centesimos / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2, useGrouping: false }));
export const emReais = (centavos: number): string => `${centavos < 0 ? '-' : ''}R$\u00a0${(Math.abs(centavos) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const parteDe = (centavos: number, centesimos: number): number => Math.round((centavos * centesimos) / 10_000);
/** O aluguel de antes com o índice dos 12 meses, contra o que veio. A mesma conta do servidor, que recusa se a dele for outra. */
export function contaDoReajuste(o: { baseCentavos: number; indiceCentesimos: number; veioCentavos: number }): { certoCentavos: number; aMaisCentavos: number } {
  const certoCentavos = o.baseCentavos + parteDe(o.baseCentavos, o.indiceCentesimos);
  return { certoCentavos, aMaisCentavos: o.veioCentavos - certoCentavos };
}
/** O que a loja ganha com a comissão menor, contra o que deixa de vender. */
export function contaDaExclusividade(o: { vendeOndeFicaCentavos: number; menosComissaoCentesimos: number; vendeOndeSaiCentavos: number; sobraCentesimos: number }) {
  const economizaCentavos = parteDe(o.vendeOndeFicaCentavos, o.menosComissaoCentesimos);
  const perdeCentavos = parteDe(o.vendeOndeSaiCentavos, o.sobraCentesimos);
  return { economizaCentavos, perdeCentavos, diferencaCentavos: economizaCentavos - perdeCentavos };
}
/** "2027-01" → "janeiro de 2027". */
export const mesEscrito = (mes: string): string => `${MESES[Number(mes.slice(5, 7)) - 1] ?? ''} de ${mes.slice(0, 4)}`;
/** "2027-01-29" → "29/01/2027". */
export const diaBr = (dia: string): string => dia.split('-').reverse().join('/');
export const maisDias = (dia: string, n: number): string => {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ─── O formulário de um contrato ─────────────────────────────────────────────

export type CampoDoForm = 'nome' | 'comQuem' | 'fornecedorId' | 'valor' | 'diaDoMes' | 'comecaEm' | 'acabaEm' | 'indice' | 'mesDoReajuste' | 'garantias' | 'naMatricula' | 'incendio' | 'equipamentos' | 'sobre' | 'onde' | 'meses' | 'menosComissao' | 'seSairAntes';
export interface FormDoContrato {
  nome: string;
  comQuem: string;
  fornecedorId: string;
  valor: string;
  diaDoMes: string;
  comecaEm: string;
  acabaEm: string;
  indice: string;
  mesDoReajuste: string;
  /** Vazia e sem `semGarantia`: a loja não disse. */
  garantias: Garantia[];
  semGarantia: boolean;
  naMatricula: '' | 'sim' | 'nao';
  incendio: string;
  equipamentos: string;
  sobre: string;
  onde: string;
  meses: string;
  menosComissao: string;
  seSairAntes: string;
}
export const FORM_VAZIO: FormDoContrato = {
  nome: '', comQuem: '', fornecedorId: '', valor: '', diaDoMes: '', comecaEm: '', acabaEm: '', indice: '', mesDoReajuste: '', garantias: [], semGarantia: false, naMatricula: '', incendio: '',
  equipamentos: '', sobre: '', onde: '', meses: '', menosComissao: '', seSairAntes: '',
};
export function formDe(p: ParaPreencher): FormDoContrato {
  const d = p.dados;
  return {
    nome: p.nome, comQuem: p.comQuem ?? '', fornecedorId: p.fornecedorId ?? '', valor: noCampo(p.valorCentavos), diaDoMes: p.diaDoMes ? String(p.diaDoMes) : '', comecaEm: p.comecaEm ?? '', acabaEm: p.acabaEm ?? '',
    indice: p.indice ?? '', mesDoReajuste: p.mesDoReajuste ? String(p.mesDoReajuste) : '', garantias: d.garantias ?? [], semGarantia: !!d.garantias && !d.garantias.length,
    naMatricula: d.naMatricula === undefined ? '' : d.naMatricula ? 'sim' : 'nao', incendio: noCampo(d.incendioCentavos), equipamentos: noCampo(d.equipamentosCentavos), sobre: d.sobre ?? '', onde: d.onde ?? '',
    meses: d.meses ? String(d.meses) : '', menosComissao: porcentoNoCampo(d.menosComissaoCentesimos), seSairAntes: d.seSairAntes ?? '',
  };
}

/** Os campos de cada tipo, na ordem da tela, com o nome que a pessoa conhece. */
export interface CampoNaTela { campo: CampoDoForm; rotulo: string; dica?: string }
const COM_FORNECEDOR: CampoNaTela = { campo: 'fornecedorId', rotulo: 'A empresa em Cadastros › Fornecedores', dica: 'É de lá que sai o contato para o Regem mandar os recados. Sem ela, você copia o texto e manda.' };
const POR_MES: CampoNaTela = { campo: 'valor', rotulo: 'Quanto paga por mês' };
const TODO_DIA: CampoNaTela = { campo: 'diaDoMes', rotulo: 'Vence todo dia', dica: 'De 1 a 31.' };
export function camposDo(tipo: TipoDeContrato, ramo: RamoDoServico | null): CampoNaTela[] {
  const nome = (dica: string): CampoNaTela => ({ campo: 'nome', rotulo: 'O nome na lista', dica });
  switch (tipo) {
    case 'aluguel':
      return [
        nome('Por exemplo: Aluguel da Loja Norte.'),
        { campo: 'comQuem', rotulo: 'Com quem é', dica: 'A imobiliária ou o dono do imóvel.' }, COM_FORNECEDOR,
        { campo: 'valor', rotulo: 'Aluguel por mês' }, TODO_DIA,
        { campo: 'comecaEm', rotulo: 'Começou em' }, { campo: 'acabaEm', rotulo: 'Acaba em', dica: 'A data que está no papel.' },
        { campo: 'indice', rotulo: 'O índice do reajuste', dica: 'Como está no contrato: IGP-M, IPCA.' }, { campo: 'mesDoReajuste', rotulo: 'O mês do reajuste' },
        { campo: 'garantias', rotulo: 'A garantia' },
        { campo: 'naMatricula', rotulo: 'Está anotado na matrícula do imóvel?', dica: 'Se não souber, deixe em branco.' },
      ];
    case 'seguro':
      return [
        nome('Por exemplo: Seguro da Loja Centro.'),
        { campo: 'comQuem', rotulo: 'Com quem é', dica: 'O corretor ou a seguradora.' }, COM_FORNECEDOR, POR_MES, TODO_DIA,
        { campo: 'comecaEm', rotulo: 'Começou em' }, { campo: 'acabaEm', rotulo: 'Acaba em', dica: 'A data que está na apólice.' },
        { campo: 'incendio', rotulo: 'Até quanto cobre no incêndio' }, { campo: 'equipamentos', rotulo: 'Quanto valem os equipamentos da loja', dica: 'O estoque eu já sei.' },
      ];
    case 'emprestado':
      return [
        nome('Por exemplo: Freezer de sorvete.'),
        { campo: 'comQuem', rotulo: 'De quem é' }, COM_FORNECEDOR, { campo: 'onde', rotulo: 'Onde está na loja' }, { campo: 'sobre', rotulo: 'Para que foi combinado', dica: 'Por exemplo: só os sorvetes da marca.' },
        { campo: 'comecaEm', rotulo: 'Chegou em' }, { campo: 'acabaEm', rotulo: 'Devolver até', dica: 'Só se combinaram uma data.' },
      ];
    case 'marca':
      return [nome('O nome registrado.'), { campo: 'comQuem', rotulo: 'Onde está registrada', dica: 'Quase sempre, no INPI.' }, { campo: 'comecaEm', rotulo: 'Registrada em' }, { campo: 'acabaEm', rotulo: 'Vale até' }];
    case 'proposta':
      return [
        nome('Por exemplo: Exclusividade com o aplicativo.'),
        { campo: 'comQuem', rotulo: 'De quem é' }, { campo: 'acabaEm', rotulo: 'Responder até' }, { campo: 'meses', rotulo: 'Por quantos meses' },
        { campo: 'menosComissao', rotulo: 'Quantos pontos a menos de comissão', dica: 'Por exemplo: 3. Se não for isso que oferecem, deixe em branco.' },
        { campo: 'seSairAntes', rotulo: 'Se sair antes', dica: 'O que o papel diz da multa.' }, { campo: 'sobre', rotulo: 'O que mais ela diz' },
      ];
    default:
      return [
        nome(ramo === 'internet' ? 'Por exemplo: Internet da Loja Norte.' : ramo === 'seguranca' ? 'Por exemplo: Segurança da porta.' : 'Por exemplo: Controle de pragas.'),
        { campo: 'comQuem', rotulo: 'Com quem é' }, COM_FORNECEDOR, POR_MES, TODO_DIA,
        { campo: 'sobre', rotulo: ramo === 'internet' ? 'O plano' : ramo === 'seguranca' ? 'Quando eles ficam' : 'O que foi combinado' },
        { campo: 'comecaEm', rotulo: 'Começou em' },
        { campo: 'acabaEm', rotulo: ramo === 'internet' ? 'A fidelidade acaba em' : 'Vale até', dica: ramo === 'internet' ? 'Depois dela, trocar não tem multa.' : undefined },
      ];
  }
}

const numeroEntre = (v: string, de: number, ate: number): boolean => /^\d{1,3}$/.test(v) && Number(v) >= de && Number(v) <= ate;
const diaServe = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= O_MENOR_DIA && v <= O_MAIOR_DIA;
/** O que falta ou não serve, campo a campo. Só o nome é obrigatório: o que a pessoa não sabe agora, ela põe depois. */
export function faltaNoForm(f: FormDoContrato, campos: readonly CampoNaTela[]): Partial<Record<CampoDoForm, string>> {
  const tem = (c: CampoDoForm) => campos.some((x) => x.campo === c);
  const e: Partial<Record<CampoDoForm, string>> = {};
  if (!f.nome.trim()) e.nome = 'Dê um nome, para você achar na lista.';
  if (tem('diaDoMes') && f.diaDoMes && !numeroEntre(f.diaDoMes, 1, 31)) e.diaDoMes = 'De 1 a 31.';
  if (tem('meses') && f.meses && !numeroEntre(f.meses, 1, 120)) e.meses = 'De 1 a 120 meses.';
  for (const c of ['comecaEm', 'acabaEm'] as const) if (tem(c) && f[c] && !diaServe(f[c])) e[c] = 'Confira a data.';
  if (!e.comecaEm && !e.acabaEm && f.comecaEm && f.acabaEm && f.comecaEm > f.acabaEm) e.acabaEm = 'O fim está antes do começo.';
  if (tem('menosComissao') && f.menosComissao.trim()) {
    const n = centesimosDe(f.menosComissao);
    if (n === null || n < 0 || n > 10_000) e.menosComissao = 'Escreva só o número, como 3 ou 2,5.';
  }
  for (const c of ['valor', 'incendio', 'equipamentos'] as const) if (tem(c) && (centavosDe(f[c]) ?? 0) > MAIOR_VALOR_CENTAVOS) e[c] = 'Confira o valor.';
  return e;
}

type Corpo = Record<string, unknown>;
/** Cada campo como a porta o quer. Em branco: nulo. */
function valorDoCampo(f: FormDoContrato, c: CampoDoForm): [string, unknown] {
  switch (c) {
    case 'valor': return ['valorCentavos', centavosDe(f.valor)];
    case 'incendio': return ['incendioCentavos', centavosDe(f.incendio)];
    case 'equipamentos': return ['equipamentosCentavos', centavosDe(f.equipamentos)];
    case 'menosComissao': return ['menosComissaoCentesimos', f.menosComissao.trim() ? centesimosDe(f.menosComissao) : null];
    case 'diaDoMes': case 'meses': case 'mesDoReajuste': return [c, f[c] ? Number(f[c]) : null];
    case 'garantias': return [c, f.semGarantia ? [] : f.garantias.length ? f.garantias : null];
    case 'naMatricula': return [c, f.naMatricula ? f.naMatricula === 'sim' : null];
    default: return [c, f[c].trim() || null];
  }
}
/** O contrato novo: vai só o que a pessoa preencheu. */
export function corpoDeGuardar(o: { id: string; tipo: TipoDeContrato; ramo: RamoDoServico | null; lojaId: string | null }, f: FormDoContrato, campos: readonly CampoNaTela[]): Corpo {
  const dados = campos.map((c) => valorDoCampo(f, c.campo)).filter(([, v]) => v !== null);
  return { id: o.id, tipo: o.tipo, ...(o.tipo === 'servico' && o.ramo ? { ramo: o.ramo } : {}), lojaId: o.lojaId, ...Object.fromEntries(dados) };
}
/** "Mudar os dados": vai só o que mudou, e o campo esvaziado vai nulo. O fim se muda em "Corrigir uma data", com o papel. */
export function corpoDeMudar(versao: number, antes: FormDoContrato, agora: FormDoContrato, campos: readonly CampoNaTela[]): Corpo {
  const mudou = campos
    .filter((c) => c.campo !== 'acabaEm')
    .map((c) => ({ de: valorDoCampo(antes, c.campo), para: valorDoCampo(agora, c.campo) }))
    .filter((x) => JSON.stringify(x.de) !== JSON.stringify(x.para))
    .map((x) => x.para);
  return { versao, ...Object.fromEntries(mudou) };
}

// ─── O boleto do reajuste e a conta da proposta ──────────────────────────────

export interface FormDoBoleto { mes: string; base: string; veio: string; indice: string; porcento: string; indiceMes: string; fonte: string }
const MES = /^20\d{2}-(0[1-9]|1[0-2])$/;
export function faltaNoBoleto(f: FormDoBoleto, hoje: string): Partial<Record<keyof FormDoBoleto, string>> {
  const e: Partial<Record<keyof FormDoBoleto, string>> = {};
  const n = centesimosDe(f.porcento);
  if (!MES.test(f.mes)) e.mes = 'Diga o mês do boleto.';
  else if (f.mes > maisDias(`${hoje.slice(0, 7)}-28`, 7).slice(0, 7)) e.mes = 'Esse mês ainda está longe.';
  if (!centavosDe(f.base)) e.base = 'Diga quanto era antes do reajuste.';
  if (!centavosDe(f.veio)) e.veio = 'Diga quanto veio no boleto.';
  if (!f.indice.trim()) e.indice = 'Diga o índice que está no contrato.';
  if (n === null || n < -5000 || n > 10_000) e.porcento = 'Escreva a porcentagem de 12 meses, como 6,26.';
  if (!MES.test(f.indiceMes)) e.indiceMes = 'Diga até que mês vai o índice.';
  else if (!e.mes && f.indiceMes >= f.mes) e.indiceMes = 'O índice tem de ser de um mês antes do boleto.';
  if (!f.fonte.trim()) e.fonte = 'Diga de onde você tirou a porcentagem.';
  return e;
}
/** Os números do boleto, quando já dá para fazer a conta. */
export function contaDoForm(f: FormDoBoleto): { baseCentavos: number; veioCentavos: number; indiceCentesimos: number; certoCentavos: number; aMaisCentavos: number } | null {
  const [baseCentavos, veioCentavos, indiceCentesimos] = [centavosDe(f.base), centavosDe(f.veio), centesimosDe(f.porcento)];
  if (!baseCentavos || !veioCentavos || indiceCentesimos === null) return null;
  return { baseCentavos, veioCentavos, indiceCentesimos, ...contaDoReajuste({ baseCentavos, indiceCentesimos, veioCentavos }) };
}
export const corpoDoBoleto = (id: string, versao: number, f: FormDoBoleto) => {
  const c = contaDoForm(f)!;
  return {
    id, versao, mes: f.mes, indiceMes: f.indiceMes, baseCentavos: c.baseCentavos, veioCentavos: c.veioCentavos, indice: f.indice.trim(), indiceCentesimos: c.indiceCentesimos, fonte: f.fonte.trim(),
    certoCentavos: c.certoCentavos,
  };
};

export interface FormDaConta { ondeFica: string; vendeFica: string; ondeSai: string; vendeSai: string; sobra: string; menos: string }
const zeroOuMais = (campo: string): number | null => (campo === '' ? null : Math.round(Number(campo) * 100));
export function numerosDaConta(f: FormDaConta) {
  const [vendeOndeFicaCentavos, vendeOndeSaiCentavos, sobraCentesimos, menosComissaoCentesimos] = [zeroOuMais(f.vendeFica), zeroOuMais(f.vendeSai), centesimosDe(f.sobra), centesimosDe(f.menos)];
  if (vendeOndeFicaCentavos === null || vendeOndeSaiCentavos === null || sobraCentesimos === null || menosComissaoCentesimos === null) return null;
  return { vendeOndeFicaCentavos, vendeOndeSaiCentavos, sobraCentesimos, menosComissaoCentesimos };
}
export function faltaNaConta(f: FormDaConta): Partial<Record<keyof FormDaConta, string>> {
  const e: Partial<Record<keyof FormDaConta, string>> = {};
  const porcento = (v: string) => { const n = centesimosDe(v); return n !== null && n >= 0 && n <= 10_000; };
  if (!f.ondeFica.trim()) e.ondeFica = 'Diga em qual a loja fica.';
  if (!f.ondeSai.trim()) e.ondeSai = 'Diga de qual a loja sai.';
  if (zeroOuMais(f.vendeFica) === null) e.vendeFica = 'Diga quanto vende por mês.';
  if (zeroOuMais(f.vendeSai) === null) e.vendeSai = 'Diga quanto vende por mês.';
  if (!porcento(f.sobra)) e.sobra = 'De 0 a 100, como 22.';
  if (!porcento(f.menos)) e.menos = 'Escreva só o número, como 3.';
  return e;
}

// ─── A lista, a queda e a pasta ──────────────────────────────────────────────

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** A busca e o tipo; a situação fica por fora, para cada uma contar sobre o que já está filtrado. */
export const comOsFiltros = (L: readonly ContratoNaLista[], f: { busca: string; tipo: string }): ContratoNaLista[] =>
  L.filter((c) => (!f.tipo || c.tipo === f.tipo) && semAcento(`${c.nome} ${c.comQuem ?? ''} ${c.loja}`).includes(semAcento(f.busca.trim())));

export function faltaNaQueda(f: { dia: string; das: string; ate: string }, hoje: string): Partial<Record<'dia' | 'das' | 'ate', string>> {
  const e: Partial<Record<'dia' | 'das' | 'ate', string>> = {};
  if (!f.dia || f.dia > hoje) e.dia = f.dia ? 'Esse dia ainda não chegou.' : 'Diga o dia.';
  else if (f.dia < maisDias(hoje, -365)) e.dia = 'Só dos últimos 12 meses.';
  if (!f.das) e.das = 'Diga a hora em que caiu.';
  if (!f.ate) e.ate = 'Diga a hora em que voltou.';
  else if (f.ate === f.das) e.ate = 'As duas horas são iguais.';
  return e;
}

/** O que vai escrito para o advogado, com o que está marcado agora. */
export const escritoDaPasta = (p: Pick<PastaNaTela, 'escrito'>, marcados: readonly PecaDaPasta[]): string =>
  p.escrito.filter((x) => x.chave === null || marcados.includes(x.chave)).map((x) => x.texto).join('\n\n');
/** Já vem marcado o que dá para mandar. */
export const marcadosDeInicio = (p: Pick<PastaNaTela, 'itens'>): PecaDaPasta[] => p.itens.filter((i) => !i.porque).map((i) => i.chave);

export const ajustesNaTela = (a: AjustesDosContratos) => ({ primeiroAviso: String(a.primeiroAviso), conferirReajuste: a.conferirReajuste });
export function corpoDosAjustes(valores: Record<string, string | number | boolean>, mudaram: readonly string[], versao: number) {
  return {
    versao,
    ...(mudaram.includes('primeiroAviso') ? { primeiroAviso: Number(valores.primeiroAviso) } : {}),
    ...(mudaram.includes('conferirReajuste') ? { conferirReajuste: valores.conferirReajuste === true } : {}),
  };
}
