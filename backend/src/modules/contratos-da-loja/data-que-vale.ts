import { oQueVale, type OQueVale, type PapelDoConjunto } from '../vencimentos/leitor/aditivo';
import type { CampoLido, Partes } from '../vencimentos/leitor/ficha';
import type { ContratoNaConta, RamoDoServico, TipoDeContrato } from './contratos.regras';

// O CONTRATO COMO ELE VALE HOJE: o que a pessoa guardou aqui mais o que o papel de Vencimentos diz, com os aditivos dele por cima. A data do fim só
// vale conferida por uma pessoa: a que ela conferiu aqui, enquanto o papel disser a mesma; chegou um aditivo ou um papel renovado com outra, vale a
// de lá. Nada se copia do papel para cá: apagado o aditivo, volta o que era. Puro.

// ─── O que só um tipo tem ──────────────────────────────────────────────────────────────

export const GARANTIAS = ['fianca', 'caucao', 'seguro_fianca', 'cessao'] as const;
export type Garantia = (typeof GARANTIAS)[number];
export const NOME_DA_GARANTIA: Record<Garantia, string> = { fianca: 'Fiador', caucao: 'Caução', seguro_fianca: 'Seguro-fiança', cessao: 'Cotas de fundo' };

export interface ContaGuardada {
  ondeFica: string;
  vendeOndeFicaCentavos: number;
  ondeSai: string;
  vendeOndeSaiCentavos: number;
  sobraCentesimos: number;
  /** O dia em que a pessoa fez a conta. */
  em: string;
}
/** `contrato_loja.dados`: o que a pessoa escreveu e só um tipo tem. O que falta é "não informado", nunca um padrão. */
export interface DadosDoContrato {
  /** Do aluguel. */
  indice?: string;
  mesDoReajuste?: number;
  garantias?: Garantia[];
  /** O contrato está anotado na matrícula do imóvel? */
  naMatricula?: boolean;
  /** Do seguro: o que ele cobre no incêndio, e o que valem os equipamentos da loja. */
  incendioCentavos?: number;
  equipamentosCentavos?: number;
  /** Dos serviços, do emprestado e da proposta: "500 mega", "Aos sábados, à noite", "Só os sorvetes da marca". */
  sobre?: string;
  /** Do emprestado: onde ele está. */
  onde?: string;
  /** Da marca: o dia em que a pessoa pediu para ser lembrada. Não vira tarefa da loja: a lista de lá, o gerente vê. */
  lembrarEm?: string;
  /** Da proposta: por quantos meses, o desconto na comissão (3 pontos = 300) e o que acontece com quem sai antes. */
  meses?: number;
  menosComissaoCentesimos?: number;
  seSairAntes?: string;
  conta?: ContaGuardada;
}

// ─── A linha e o papel, como o banco os traz ───────────────────────────────────────────

export interface LinhaDoContrato {
  id: string;
  lojaId: string | null;
  tipo: TipoDeContrato;
  ramo: RamoDoServico | null;
  nome: string;
  comQuem: string | null;
  papelId: string | null;
  fornecedorId: string | null;
  valorCentavos: number | null;
  diaDoMes: number | null;
  comecaEm: string | null;
  acabaEm: string | null;
  conferidoEm: string | null;
  conferidoPorNome: string | null;
  papelFim: string | null;
  certificadoAte: string | null;
  dados: DadosDoContrato;
  versao: number;
  encerradoEm: string | null;
}

/** Um papel do conjunto, com o que esta conta olha a mais. */
export type PapelNaConta = PapelDoConjunto & { temFicha: boolean; suspeito: boolean };
/** O papel de Vencimentos em uso (o mais novo, quando foi renovado), com os aditivos dele. */
export interface PapelLigado {
  id: string;
  tipo: string;
  nome: string;
  lojaId: string;
  temArquivo: boolean;
  /** O dia em que foi guardado, e por quem. */
  guardadoEm: string;
  guardadoPor: string | null;
  conjunto: readonly PapelNaConta[];
}

// ─── O que o papel diz ─────────────────────────────────────────────────────────────────

export interface FimNoPapel {
  dia: string;
  /** O outro dia, quando as duas leituras não bateram: quem diz qual é o certo é a pessoa. */
  outroDia: string | null;
  /** "Página 3". Nulo: a data foi digitada em Vencimentos. */
  onde: string | null;
  trecho: string | null;
  /** Uma pessoa já viu esta data com o papel ao lado. */
  conferida: boolean;
}
export interface Cobertura {
  chave: string;
  nome: string;
  texto: string;
  limiteCentavos: number;
}
/** Os fatos do papel que a gaveta e as contas usam. Vazio: o papel não foi lido, ou não diz. */
export interface FatosDoPapel {
  lido: boolean;
  suspeito: boolean;
  fim: FimNoPapel | null;
  comecaEm: string | null;
  comQuem: string | null;
  valorCentavos: number | null;
  diaDoMes: number | null;
  indice: string | null;
  mesDoReajuste: number | null;
  /** O reajuste como o papel escreve ("Todo ano, em janeiro, pelo IGP-M"). */
  reajuste: string | null;
  /** Vazia com `garantiasLidas`: o papel foi lido, e não há garantia escrita. */
  garantias: Garantia[];
  garantiasLidas: boolean;
  /** O papel diz que a loja abre mão da renovação. */
  abreMao: boolean;
  multa: string | null;
  coberturas: Cobertura[];
  /** Do seguro: o dia da última parcela. */
  pagaAte: string | null;
}

export const SEM_PAPEL: FatosDoPapel = {
  lido: false, suspeito: false, fim: null, comecaEm: null, comQuem: null, valorCentavos: null, diaDoMes: null, indice: null, mesDoReajuste: null, reajuste: null, garantias: [],
  garantiasLidas: false, abreMao: false, multa: null, coberturas: [], pagaAte: null,
};
const texto = (v: Partes[string] | undefined): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const numero = (v: Partes[string] | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const emCentavos = (v: Partes[string] | undefined): number | null => {
  const n = numero(v);
  return n === null ? null : Math.round(n * 100);
};

/** O campo de onde sai a data do fim, em cada tipo de papel que o leitor lê. */
const CAMPO_DO_FIM: Readonly<Record<string, string>> = { aluguel: 'prazo', seguro: 'vig' };

function fimNoPapel(p: PapelLigado, vale: OQueVale): FimNoPapel | null {
  const manda = (vale.manda ? p.conjunto.find((x) => x.id === vale.manda!.id) : undefined) ?? p.conjunto[0];
  const campo = CAMPO_DO_FIM[p.tipo];
  // Sem a leitura, a data é a que uma pessoa pôs em Vencimentos.
  if (!campo || !manda.temFicha) return vale.venceEm ? { dia: vale.venceEm, outroDia: null, onde: null, trecho: null, conferida: !manda.suspeito } : null;
  // A pergunta que ficou aberta sobre o prazo é a data que ninguém conferiu: as duas leituras não bateram, ou o trecho não foi achado.
  const aberta = vale.perguntas.find((q) => q.chave === campo);
  if (aberta) {
    const [dia, outroDia] = [...new Set(aberta.leituras.map((l) => texto(l.partes.fim)).filter((d): d is string => !!d))];
    return dia ? { dia, outroDia: outroDia ?? null, onde: aberta.onde, trecho: null, conferida: false } : null;
  }
  const dia = vale.datas.find((d) => d.chave === 'fim')?.dia ?? null;
  if (!dia) return null;
  const lido = vale.campos.find((c) => c.chave === campo);
  return { dia, outroDia: null, onde: lido?.onde ?? null, trecho: lido?.trecho ?? null, conferida: !!lido && !p.conjunto.some((x) => x.suspeito) };
}

export function fatosDoPapel(p: PapelLigado): FatosDoPapel {
  const vale = oQueVale(p.tipo, p.conjunto);
  const campos = new Map<string, CampoLido>(vale.campos.map((c) => [c.chave, c]));
  const partes = (chave: string): Partes => campos.get(chave)?.partes ?? {};
  const base: FatosDoPapel = { ...SEM_PAPEL, lido: p.conjunto.some((x) => x.temFicha), suspeito: p.conjunto.some((x) => x.suspeito), fim: fimNoPapel(p, vale) };
  if (p.tipo === 'aluguel') {
    const g = partes('garant');
    return {
      ...base,
      comecaEm: texto(partes('prazo').inicio),
      comQuem: texto(partes('partes').quem),
      valorCentavos: emCentavos(partes('valor').valor),
      diaDoMes: numero(partes('valor').diaDoMes),
      indice: texto(partes('reaj').indice),
      mesDoReajuste: numero(partes('reaj').mes),
      reajuste: campos.get('reaj')?.texto ?? null,
      garantias: [g.fianca ? 'fianca' : null, g.caucao ? 'caucao' : null, g.seguroFianca ? 'seguro_fianca' : null, g.cessao ? 'cessao' : null].filter((x): x is Garantia => x !== null),
      garantiasLidas: campos.has('garant'),
      abreMao: partes('renova').abreMao === true,
      multa: campos.get('multa')?.texto ?? null,
    };
  }
  if (p.tipo === 'seguro') {
    const pagaAte = texto(partes('par').ultima);
    return {
      ...base,
      comecaEm: texto(partes('vig').inicio),
      comQuem: texto(partes('seg').nome),
      valorCentavos: emCentavos(partes('par').valor),
      pagaAte,
      // As parcelas vencem no dia da última.
      diaDoMes: pagaAte ? Number(pagaAte.slice(8, 10)) : null,
      coberturas: vale.campos.filter((c) => c.chave.startsWith('cob_')).map((c) => ({ chave: c.chave.slice(4), nome: c.rotulo, texto: c.texto, limiteCentavos: emCentavos(c.partes.limite) ?? 0 })),
    };
  }
  return base;
}

// ─── O contrato ────────────────────────────────────────────────────────────────────────

export type DeOndeVeioAData = 'pessoa' | 'papel';
export interface Contrato extends ContratoNaConta {
  id: string;
  nome: string;
  /** Nula: vale para todas as lojas. */
  lojaId: string | null;
  /** "Loja Norte", ou "Todas as lojas". */
  loja: string;
  /** O dia de hoje na loja do contrato. */
  hoje: string;
  comQuem: string | null;
  fornecedorId: string | null;
  valorCentavos: number | null;
  diaDoMes: number | null;
  /** Depois deste dia não há mais parcela. Só do seguro. */
  pagaAte: string | null;
  comecaEm: string | null;
  deOndeAData: DeOndeVeioAData | null;
  /** Quem conferiu a data aqui. Nulo com a data valendo: ela foi conferida em Vencimentos. */
  conferidoPor: string | null;
  indice: string | null;
  mesDoReajuste: number | null;
  garantias: Garantia[];
  /** Alguém disse, ou o papel diz, que garantias há. */
  garantiasDitas: boolean;
  papel: PapelLigado | null;
  doPapel: FatosDoPapel;
  dados: DadosDoContrato;
  /** 0: ainda só existe em Vencimentos, e a primeira gravação cria a linha daqui. */
  versao: number;
  encerradoEm: string | null;
}

/** A data do fim que vale, de quem ela é e se já pode decidir alguma coisa. */
export function dataQueVale(l: Pick<LinhaDoContrato, 'acabaEm' | 'conferidoEm' | 'papelFim'> | null, papel: FimNoPapel | null): { dia: string | null; conferido: boolean; deOnde: DeOndeVeioAData | null } {
  const minha = l?.acabaEm ? { dia: l.acabaEm, conferido: !!l.conferidoEm, deOnde: 'pessoa' as const } : null;
  if (!papel) return minha ?? { dia: null, conferido: false, deOnde: null };
  // O papel continua dizendo o que dizia quando a pessoa conferiu: vale a dela, também a que ela corrigiu.
  if (minha && l!.papelFim === papel.dia) return minha;
  return { dia: papel.dia, conferido: papel.conferida, deOnde: 'papel' };
}

const NOME_PELO_PAPEL: Readonly<Record<string, string>> = { aluguel: 'Aluguel', seguro: 'Seguro' };
/** "da Loja Norte", "de Vila Nova": o nome da loja depois de uma palavra. */
export const daLoja = (loja: string): string => (/^loja\b/i.test(loja) ? `da ${loja}` : `de ${loja}`);
/** "na Loja Norte", "em Vila Nova": onde está, no meio de uma frase. */
export const naLoja = (loja: string): string => (/^loja\b/i.test(loja) ? `na ${loja}` : `em ${loja}`);
/** "Aluguel da Loja Norte": o papel guardado sem nome próprio ganha o nome da loja. */
const nomeDoPapel = (p: PapelLigado, tipo: TipoDeContrato, loja: string): string => {
  const generico = ['Contrato do aluguel', 'Seguro'].includes(p.nome);
  return (generico ? `${NOME_PELO_PAPEL[tipo]} ${daLoja(loja)}` : p.nome).slice(0, 80);
};

/** A linha daqui com o papel dela; sem linha, o aluguel ou o seguro que só existe em Vencimentos. */
export function montarContrato(l: LinhaDoContrato | null, papel: PapelLigado | null, onde: { loja: string; hoje: string }): Contrato {
  const f = papel ? fatosDoPapel(papel) : SEM_PAPEL;
  const data = dataQueVale(l, f.fim);
  const tipo = l?.tipo ?? (papel!.tipo as TipoDeContrato);
  const dados = l?.dados ?? {};
  const garantias = dados.garantias ?? f.garantias;
  return {
    id: l?.id ?? papel!.id,
    tipo,
    ramo: l?.ramo ?? null,
    nome: l?.nome ?? nomeDoPapel(papel!, tipo, onde.loja),
    lojaId: l ? l.lojaId : papel!.lojaId,
    loja: onde.loja,
    hoje: onde.hoje,
    comQuem: l?.comQuem ?? f.comQuem,
    fornecedorId: l?.fornecedorId ?? null,
    valorCentavos: l?.valorCentavos ?? f.valorCentavos,
    diaDoMes: l?.diaDoMes ?? f.diaDoMes,
    pagaAte: f.pagaAte,
    comecaEm: l?.comecaEm ?? f.comecaEm,
    acabaEm: data.dia,
    conferido: data.conferido,
    deOndeAData: data.deOnde,
    conferidoPor: data.deOnde === 'pessoa' && l?.conferidoEm ? l.conferidoPorNome : null,
    certificadoAte: l?.certificadoAte ?? null,
    indice: dados.indice ?? f.indice,
    mesDoReajuste: dados.mesDoReajuste ?? f.mesDoReajuste,
    garantias,
    garantiasDitas: dados.garantias !== undefined || f.garantiasLidas,
    papel,
    doPapel: f,
    dados,
    versao: l?.versao ?? 0,
    encerradoEm: l?.encerradoEm ?? null,
  };
}
