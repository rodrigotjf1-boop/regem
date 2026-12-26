import type { AjustesDaEmpresa, LeituraDasFontes } from './conciliacao.fontes';
import { oQueFaltaParaFechar } from './conciliacao.mes';
import type { Loja } from './conciliacao.montagem';
import { contaDoMes, debitoDe, extratoAte, mesAnterior, mesDe, pedeAPessoa, type Linha, type TipoDaMarca, type Trecho } from './conciliacao.regras';

// O RETRATO DE UMA EMPRESA PARA OS AVISOS DO MISTER (fase CN5): só o que pode virar aviso, tirado das mesmas linhas que a tela mostra.
// Funções puras: quem lê o banco é `conciliacao-mister.service.ts`; quando e como avisar é com o Mister.

/** Quantos meses antes do de hoje ainda se olha: os 80 dias para contestar um Pix devolvido alcançam o terceiro. */
const MESES_ANTES = 3;
/** Os meses que podem virar aviso, do mais antigo ao de hoje. */
export function mesesOlhados(hoje: string): string[] {
  const out = [mesDe(hoje)];
  while (out.length <= MESES_ANTES) out.unshift(mesAnterior(out[0]));
  return out;
}

export type AssuntoDoRecebivel = 'nao_caiu' | 'taxa' | 'golpe' | 'retido';

export interface RecebivelDoAviso {
  assunto: AssuntoDoRecebivel;
  mes: string;
  linha: Linha;
  /** Quanto pesa: o que não caiu, o que cobraram a mais, o que saiu ou o que ficou retido. */
  centavos: number;
  /** Onde se procurou: o final de cada conta da loja com extrato, e até que dia ele vai. */
  contas: string[];
  extratoAte: string | null;
}

/** Um mês em aberto que já acabou e que o extrato cobre inteiro. Sem nada pedindo a pessoa, dá para fechar. */
export interface MesDoAviso {
  mes: string;
  pedem: number;
  recebiveis: number;
  deviaCentavos: number;
  caiuCentavos: number;
  /** Quantas diferenças a pessoa aceitou nele. */
  aceitos: number;
  /** Quantos ficaram fora da conta porque falta o dado de quem paga. */
  semDado: number;
}

export interface RetratoDaConciliacao {
  tenantId: string;
  ajustes: AjustesDaEmpresa;
  recebiveis: RecebivelDoAviso[];
  /** Do mais antigo ao mais novo. */
  meses: MesDoAviso[];
  /** Até onde vai o extrato de cada loja que já importou algum. */
  extratos: { unidadeId: string; loja: string; ate: string }[];
  /** Quantas lojas a empresa tem: o mês fecha em todas. */
  lojas: number;
}

/**
 * O que esta linha avisa. O que a pessoa já respondeu (perguntou, contestou, disse que não reconhece) não avisa de novo. A diferença a
 * explicar, o prazo e o "sem venda" ficam na lista: não vão ao Mister.
 */
export function oQueAvisar(l: Linha): { assunto: AssuntoDoRecebivel; centavos: number } | null {
  const r = l.recebivel;
  const ja = (t: TipoDaMarca) => r.marcas.some((m) => m.tipo === t);
  switch (l.situacao) {
    case 'retido':
      return ja('nao_reconheco') ? null : { assunto: 'retido', centavos: debitoDe(r, 'retido') };
    case 'golpe':
      return ja('contestei') ? null : { assunto: 'golpe', centavos: debitoDe(r, 'golpe') };
    case 'naocaiu':
      return ja('perguntei') ? null : { assunto: 'nao_caiu', centavos: l.informadoCentavos ?? 0 };
    case 'acima':
      return debitoDe(r, 'taxa') && !ja('perguntei') ? { assunto: 'taxa', centavos: debitoDe(r, 'taxa') } : null;
    default:
      return null;
  }
}

export interface Lido {
  tenantId: string;
  hoje: string;
  ajustes: AjustesDaEmpresa;
  lojas: readonly Loja[];
  trechos: ReadonlyMap<string, readonly Trecho[]>;
  contas: LeituraDasFontes['contas'];
  /** Só os meses em aberto, com as linhas de todas as lojas. */
  abertos: readonly { mes: string; linhas: readonly Linha[] }[];
}

export function montarRetrato(x: Lido): RetratoDaConciliacao {
  const ativas = x.lojas.filter((l) => l.ativa);
  const contasDa = (loja: string | null) => [...new Set(x.contas.filter((c) => c.ate && (!loja || c.unidadeId === loja)).map((c) => c.final))];
  const ateDa = (loja: string | null) => extratoAte(x.trechos.get(loja ?? '') ?? []);
  const vistos = new Set<string>();
  const recebiveis: RecebivelDoAviso[] = [];
  for (const { mes, linhas } of x.abertos)
    for (const linha of linhas) {
      const a = oQueAvisar(linha);
      const r = linha.recebivel;
      // Um recebível está num mês só; dois avisos com a mesma chave derrubariam a gravação de todos os outros.
      if (!a || vistos.has(r.chave)) continue;
      vistos.add(r.chave);
      recebiveis.push({ ...a, mes, linha, contas: contasDa(r.unidadeId), extratoAte: ateDa(r.unidadeId) });
    }
  const meses = x.abertos.flatMap(({ mes, linhas }): MesDoAviso[] => {
    const conta = contaDoMes(linhas);
    const falta = oQueFaltaParaFechar(mes, x.hoje, linhas, x.lojas, x.trechos);
    if (!conta.recebiveis || falta.some((f) => f.codigo !== 'FALTA_DECIDIR')) return [];
    const { recebiveis: quantos, deviaCentavos, caiuCentavos } = conta;
    const semDado = linhas.filter((l) => l.situacao === 'faltadado').length;
    return [{ mes, pedem: linhas.filter(pedeAPessoa).length, recebiveis: quantos, deviaCentavos, caiuCentavos, aceitos: aceitosEm(linhas), semDado }];
  });
  const extratos = ativas.flatMap((l) => {
    const ate = ateDa(l.id);
    return ate ? [{ unidadeId: l.id, loja: l.nome, ate }] : [];
  });
  return { tenantId: x.tenantId, ajustes: x.ajustes, recebiveis, meses, extratos, lojas: ativas.length };
}

/** Quantos "Ajustes de conciliação" de pé há nas linhas. */
export const aceitosEm = (linhas: readonly Linha[]): number => linhas.reduce((n, l) => n + l.recebivel.debitos.filter((d) => d.ajusteId).length, 0);
