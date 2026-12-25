// A CONTA CONFERIDA (FR-8, FR-10) — refaz o IBS e a CBS de cada linha a partir do XML que SAIU e compara com a regra oficial. Função pura.
//
// É uma segunda conta de propósito. Quem monta a nota é `fiscal/ibscbs-simples.ts`, e nada daqui vem de lá: a tabela do Anexo I está escrita
// de novo, a alíquota é refeita em fração, sem arredondar no caminho, e o arredondamento é conferido pela DEFINIÇÃO (o número da nota é o
// mais perto do exato; bem no meio, o de algarismo par), nunca por outra divisão. Conferir a conta com ela mesma não acharia nada.
//
// A regra: a alíquota efetiva da LC 123/2006 (art. 18, § 1º-A), com o Anexo I de 2027 e 2028 e a partilha dele (LC 214/2025, Anexo XVIII:
// a CBS é 15,33% e o IBS 0,17% do que a loja paga, da 1ª à 5ª faixa); o valor de cada linha sobre o que ela cobra, com duas casas e a metade
// para o par, como a calculadora da Receita; e o total igual à soma das linhas (NT 2026.005).
import { DOMParser } from '@xmldom/xmldom';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ─── Os números exatos ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Um número exato: `num / den`, com `den` acima de zero. */
type Fracao = { num: bigint; den: bigint };
const reais = (n: bigint): Fracao => ({ num: n, den: 1n });
const vezes = (a: Fracao, b: Fracao): Fracao => ({ num: a.num * b.num, den: a.den * b.den });
const menos = (a: Fracao, b: Fracao): Fracao => ({ num: a.num * b.den - b.num * a.den, den: a.den * b.den });
const mais = (a: Fracao, b: Fracao): Fracao => ({ num: a.num * b.den + b.num * a.den, den: a.den * b.den });
const dividido = (a: Fracao, b: Fracao): Fracao => ({ num: a.num * b.den, den: a.den * b.num });
const iguais = (a: Fracao, b: Fracao) => a.num * b.den === b.num * a.den;
const CEM: Fracao = reais(100n);

/** O número escrito na nota, exato. Só com o número de casas que o leiaute pede; outro formato é nulo. */
function escrito(texto: string | null, casas: number): Fracao | null {
  return texto && new RegExp(`^\\d+\\.\\d{${casas}}$`).test(texto) ? { num: BigInt(texto.replace('.', '')), den: 10n ** BigInt(casas) } : null;
}

/** O escrito é o arredondamento certo do exato? O mais perto na última casa dele; bem no meio, o de algarismo par. */
function arredonda(n: Fracao, exato: Fracao): boolean {
  const dif = menos(n, exato);
  const dobro = 2n * (dif.num < 0n ? -dif.num : dif.num) * n.den; // a distância em meias unidades da última casa, vezes `dif.den`
  return dobro < dif.den || (dobro === dif.den && n.num % 2n === 0n);
}

// ─── A alíquota ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O Anexo I de 2027 e 2028: até quanto de receita nos 12 meses, a alíquota nominal e a parcela a deduzir (R$). Na 6ª faixa, o IBS e a CBS
 *  não são pagos pelo Simples. */
const ANEXO_I: [ate: bigint, nominal: string, deduzir: bigint][] = [
  [180_000n, '4.00', 0n],
  [360_000n, '7.30', 5_940n],
  [720_000n, '9.50', 13_860n],
  [1_800_000n, '10.70', 22_500n],
  [3_600_000n, '14.30', 87_300n],
];
const PARTE = { cbs: '15.33', ibs: '0.17' };

/** Em porcentagem, sem arredondar: (receita × nominal − parcela) ÷ receita. */
function aliquotaEfetiva(receita: Fracao): Fracao | null {
  const faixa = receita.num > 0n && ANEXO_I.find(([ate]) => menos(receita, reais(ate)).num <= 0n);
  if (!faixa) return null;
  const [, nominal, deduzir] = faixa;
  return vezes(dividido(menos(vezes(receita, dividido(escrito(nominal, 2)!, CEM)), reais(deduzir)), receita), CEM);
}

// ─── O XML ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

const filho = (no: any, nome: string): any =>
  Array.from((no?.childNodes ?? []) as ArrayLike<any>).find((f) => (f.localName ?? f.nodeName) === nome) ?? null;
/** O texto no fim do caminho, ou nulo quando algum degrau não existe. */
const texto = (no: any, ...caminho: string[]): string | null => {
  const alvo = caminho.reduce(filho, no);
  return alvo ? String(alvo.textContent ?? '').trim() : null;
};
const todos = (no: any, nome: string): any[] => Array.from((no?.getElementsByTagNameNS('*', nome) ?? []) as ArrayLike<any>);

function lerXml(xml: string): any {
  try {
    return new DOMParser({ onError: () => undefined }).parseFromString(xml, 'text/xml');
  } catch {
    return null;
  }
}

// ─── A conferência ───────────────────────────────────────────────────────────────────────────────────────────────────────

export type LinhaConferida = { cbsCentavos: number | null; ibsCentavos: number | null; igual: boolean };
export type ContaConferida = {
  igual: boolean;
  linhas: LinhaConferida[];
  total: LinhaConferida;
  /** O que não bateu, com o que estava na nota: é o que o suporte da DMS precisa ler. */
  problemas: string[];
};

const emCentavos = (f: Fracao | null): number | null => (f ? Number(f.num) : null);

/**
 * A nota que saiu contra a regra. `classificacoes`: a de cada produto que foi na nota, na ordem; `receita`: a dos 12 meses que vale no mês da
 * nota, em reais ("1440000.00").
 */
export function conferirAConta(xml: string, esperado: { classificacoes: readonly string[]; receita: string }): ContaConferida {
  const doc = lerXml(xml);
  const problemas: string[] = [];
  const efetiva = aliquotaEfetiva(escrito(esperado.receita, 2) ?? reais(0n));
  const percentual = (parte: string) => efetiva && vezes(efetiva, dividido(escrito(parte, 2)!, CEM));
  const pCbs = percentual(PARTE.cbs);
  const pIbs = percentual(PARTE.ibs);

  const dets = todos(doc, 'det');
  if (dets.length !== esperado.classificacoes.length) problemas.push(`a nota tem ${dets.length} linhas, e foram ${esperado.classificacoes.length} produtos`);
  let somaCbs = reais(0n);
  let somaIbs = reais(0n);
  let soma = reais(0n);

  const linhas = esperado.classificacoes.map((classificacao, i): LinhaConferida => {
    const det = dets[i];
    const grupo = [det, 'imposto', 'IBSCBS'].reduce(filho);
    const conferir = (oQue: string, vale: unknown, lido: string | null) => {
      if (!vale) problemas.push(`linha ${i + 1}: ${oQue} (${lido ?? 'não veio'})`);
      return !!vale;
    };
    const doTributo = (nome: string, grupoDele: string, sigla: string, exato: Fracao | null) => {
      const lidoP = texto(grupo, 'gTribSN', grupoDele, `p${sigla}`);
      const lidoV = texto(grupo, 'gTribSN', grupoDele, `v${sigla}`);
      const p = escrito(lidoP, 4);
      const v = escrito(lidoV, 2);
      const certos = [
        conferir(`o percentual ${nome}`, p && exato && arredonda(p, exato), lidoP),
        conferir(`o valor ${nome}`, p && v && arredonda(v, dividido(vezes(base, p), CEM)), lidoV),
      ];
      return { v, igual: certos.every(Boolean) };
    };

    const campo = (nome: string) => escrito(texto(det, 'prod', nome), 2) ?? reais(0n);
    // O que a linha cobra: o produto, o frete e as outras despesas, menos o desconto.
    const base = menos(mais(mais(mais(campo('vProd'), campo('vFrete')), campo('vSeg')), campo('vOutro')), campo('vDesc'));
    const cbs = doTributo('da CBS', 'gCBSSN', 'CBSSN', pCbs);
    const ibs = doTributo('do IBS', 'gIBSSN', 'IBSSN', pIbs);
    const vItem = escrito(texto(det, 'vItem'), 2);
    const doCadastro = [
      conferir('a atividade do Simples', texto(det, 'prod', 'cAtivSN') === '01', texto(det, 'prod', 'cAtivSN')),
      conferir('a classificação', texto(grupo, 'cClassTrib') === classificacao, texto(grupo, 'cClassTrib')),
      conferir('a situação', texto(grupo, 'CST') === classificacao.slice(0, 3), texto(grupo, 'CST')),
      conferir('o grupo do regime regular, que a nota do Simples não leva', !filho(grupo, 'gIBSCBS'), 'veio'),
      conferir('o valor da linha', vItem && iguais(vItem, base), texto(det, 'vItem')),
    ];
    if (cbs.v) somaCbs = mais(somaCbs, cbs.v);
    if (ibs.v) somaIbs = mais(somaIbs, ibs.v);
    soma = mais(soma, base);
    return { cbsCentavos: emCentavos(cbs.v), ibsCentavos: emCentavos(ibs.v), igual: cbs.igual && ibs.igual && doCadastro.every(Boolean) };
  });

  const [noTotal] = todos(doc, 'total');
  const doTotal = (oQue: string, certo: Fracao, ...caminho: string[]) => {
    const lido = texto(noTotal, ...caminho);
    const v = escrito(lido, 2);
    if (!v || !iguais(v, certo)) problemas.push(`total: ${oQue} (${lido ?? 'não veio'})`);
    return { v, igual: !!v && iguais(v, certo) };
  };
  const cbs = doTotal('a CBS não é a soma das linhas', somaCbs, 'IBSCBSTot', 'gTribSN', 'vCBSSN');
  const ibs = doTotal('o IBS não é a soma das linhas', somaIbs, 'IBSCBSTot', 'gTribSN', 'vIBSSN');
  // Por dentro do DAS, o imposto novo não entra a mais no preço: o total com ele é o da nota.
  const valor = doTotal('o valor da nota não é a soma das linhas', soma, 'ICMSTot', 'vNF');
  const comImposto = doTotal('o valor com os impostos novos não é o da nota', soma, 'vNFTot');

  return {
    igual: !problemas.length,
    linhas,
    total: { cbsCentavos: emCentavos(cbs.v), ibsCentavos: emCentavos(ibs.v), igual: cbs.igual && ibs.igual && valor.igual && comImposto.igual },
    problemas,
  };
}
