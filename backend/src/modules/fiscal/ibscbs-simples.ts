// O IBS E A CBS NA NFC-e DA LOJA DO SIMPLES NACIONAL (CRT 1, sem o regime regular) — a conta e as regras, sem banco.
//
// O que a nota leva (NT 2026.005 v1.01, tabela 2.3, "CRT = 1 — sem opção pelo regime regular"):
//   • `cAtivSN` em cada item (a atividade do Simples; o restaurante = "01", venda de mercadorias, Anexo I);
//   • o grupo `IBSCBS` do item com `CST`, `cClassTrib` e o `gTribSN` (`gIBSSN` e `gCBSSN`, percentual e valor);
//   • NUNCA o `gIBSCBS` (o do regime regular) nem o `tpRegimeIBSCBS` no emitente;
//   • no total, `IBSCBSTot/gTribSN` com a SOMA dos valores dos itens (regras W59h/i/j, rejeições 1275–1284).
// A loja do MEI (CRT 4) não leva grupo nenhum; a do regime normal (CRT 3) segue como estava.
//
// A ALÍQUOTA (LC 123, art. 18, com o Anexo XVIII da LC 214 para 2027 e 2028): efetiva = (RBT12 × nominal − parcela a deduzir)
// ÷ RBT12; da efetiva, a CBS é 15,33% e o IBS 0,17% nas faixas 1 a 5 (na 1ª faixa: pCBSSN 0,6132 e pIBSSN 0,0068). A 6ª faixa
// (RBT12 acima de R$ 3,6 milhões) não se emite pelo Simples: a recusa diz o motivo.
//
// O VALOR do item (a calculadora oficial do Simples, v0.0.6): (vProd + vFrete + vSeg + vOutro − vDesc) × fator (1, `tpRBSN`) ×
// percentual ÷ 100 — 8 casas por dentro, arredondamento bancário (HALF_EVEN), 2 casas na nota. Tudo em inteiros (BigInt): a
// conta em ponto flutuante erra o centavo do meio (V157).
//
// A DATA: a nota da loja do Simples passa a ter o grupo em PRODUÇÃO a partir de 01/03/2027, no fuso da UF do emitente; antes
// disso, em produção, a nota sai como sempre saiu. Em HOMOLOGAÇÃO o grupo vai sempre que o cadastro estiver completo — é o
// ensaio. Em produção depois da data, sem o cadastro completo, a nota é RECUSADA antes de gastar número (fail-closed).

import { hojeNaUf } from './ibpt/ibpt-tabela';
import { CCLASSTRIB_ACEITOS } from './ibscbs-classificacao';

/** O primeiro dia em que a nota de produção da loja do Simples tem de levar o grupo (no fuso da UF). */
export const DATA_OBRIGACAO_SIMPLES = '2027-03-01';

/** Os regimes do IBS/CBS que a loja do Simples escolhe. Só o primeiro é emitido pelo Regem. */
export const REGIMES_IBSCBS = ['sn_sem_regular', 'sn_com_regular'] as const;
export type RegimeIbsCbs = (typeof REGIMES_IBSCBS)[number];

/**
 * O `cAtivSN` aceito na configuração (o leiaute 010i, `prod/cAtivSN`): "01" = revenda de mercadorias e venda de mercadorias
 * industrializadas pelo contribuinte, Anexo I — o restaurante. Os outros do leiaute ("02" demais bens sem ICMS, "03"/"04" Zona
 * Franca no Anexo II, "90" não tributável) mudam a partilha da alíquota e ficam de fora até a regra deles entrar no Regem:
 * a lista fechada recusa (fail-closed).
 */
export const ATIVIDADES_SN = ['01'] as const;

// A classificação do produto (a lista e a sugestão pela família) mora num arquivo sem importações, que a tela confere.
export {
  CCLASSTRIB_ACEITOS,
  cClassTribDoProduto,
  cstDoCClassTrib,
  sugestaoCClassTrib,
} from './ibscbs-classificacao';
export type { CClassTribAceito } from './ibscbs-classificacao';

// ─── Inteiros decimais (BigInt) ────────────────────────────────────────────────────────────────────────────────────────────

/** Divide arredondando para o par mais próximo (HALF_EVEN). `den` > 0. */
export function dividirHalfEven(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new Error('divisor inválido');
  const neg = num < 0n;
  const a = neg ? -num : num;
  let q = a / den;
  const r = a % den;
  const dobro = r * 2n;
  if (dobro > den || (dobro === den && q % 2n === 1n)) q += 1n;
  return neg ? -q : q;
}

/** "1234.56" / "1234,56" / 1234.5 → inteiro na escala dada (recusa mais casas do que a escala). */
export function paraInteiro(v: string | number, escala: number): bigint {
  const txt = typeof v === 'number' ? v.toFixed(escala) : String(v).trim().replace(',', '.');
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(txt);
  if (!m) throw new Error(`número inválido: ${txt}`);
  const frac = m[3] ?? '';
  if (frac.length > escala && /[1-9]/.test(frac.slice(escala))) throw new Error(`mais de ${escala} casas: ${txt}`);
  const inteiro = BigInt(m[2] + frac.slice(0, escala).padEnd(escala, '0'));
  return m[1] === '-' ? -inteiro : inteiro;
}

/** Inteiro na escala → texto com as casas ("0.6132", "12.34"). */
export function deInteiro(v: bigint, escala: number): string {
  const neg = v < 0n;
  const s = (neg ? -v : v).toString().padStart(escala + 1, '0');
  const corpo = escala ? `${s.slice(0, -escala)}.${s.slice(-escala)}` : s;
  return neg ? `-${corpo}` : corpo;
}

// ─── A alíquota pela RBT12 ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Anexo I (comércio) para 2027 e 2028 — o Anexo XVIII da LC 214/2025 (art. 18 da LC 123 com a redação de 2027): limite da
 * faixa (R$), alíquota nominal (% × 100) e parcela a deduzir (R$). A 6ª faixa existe na tabela, mas a loja nela não recolhe
 * o IBS/CBS pelo Simples — a conta recusa.
 */
const ANEXO_I_2027_2028 = [
  { faixa: 1, ate: 180_000n, nominal: 400n, deduzir: 0n },
  { faixa: 2, ate: 360_000n, nominal: 730n, deduzir: 5_940n },
  { faixa: 3, ate: 720_000n, nominal: 950n, deduzir: 13_860n },
  { faixa: 4, ate: 1_800_000n, nominal: 1_070n, deduzir: 22_500n },
  { faixa: 5, ate: 3_600_000n, nominal: 1_430n, deduzir: 87_300n },
  { faixa: 6, ate: 4_800_000n, nominal: 1_890n, deduzir: 378_000n },
] as const;

/** Parte da efetiva que é CBS e IBS nas faixas 1 a 5 (% × 100: 15,33% e 0,17%). */
export const PARTE_CBS = 1_533n;
export const PARTE_IBS = 17n;
/** As duas juntas (% × 100: 15,50%) — a fatia do DAS que até 2026 é o PIS e a Cofins. */
export const PARTE_CBS_E_IBS = PARTE_CBS + PARTE_IBS;

/** A última competência coberta pela tabela (o Anexo XVIII vale para 2027 e 2028). */
export const ULTIMA_COMPETENCIA_DA_TABELA = '2028-12';

export class AliquotaSimplesIndisponivel extends Error {}

export type AliquotaSimples = {
  faixa: number;
  /** A alíquota efetiva do Simples, em %, com 4 casas (só para mostrar). */
  efetiva: string;
  /** Os percentuais da nota (TDec_0302_04: até 4 casas). */
  pIBSSN: string;
  pCBSSN: string;
};

/**
 * A alíquota do Simples pela RBT12 (receita bruta dos 12 meses antes da competência, em reais). Recusa com o motivo: RBT12
 * zerada ou negativa, 6ª faixa e acima do teto do Simples. Os percentuais saem da conta EXATA (fração), arredondados uma vez
 * a 4 casas (HALF_EVEN) — "a confirmar" com a Receita como o PGDAS-D arredonda.
 */
export function aliquotaSimples(rbt12: string | number): AliquotaSimples {
  const rc = paraInteiro(rbt12, 2); // em centavos
  if (rc <= 0n)
    throw new AliquotaSimplesIndisponivel('A receita dos últimos 12 meses (RBT12) está zerada — informe a do PGDAS-D.');
  const faixa = ANEXO_I_2027_2028.find((f) => rc <= f.ate * 100n);
  if (!faixa)
    throw new AliquotaSimplesIndisponivel(
      'A receita dos últimos 12 meses passa de R$ 4,8 milhões, o teto do Simples Nacional — a nota não sai pelo Simples.',
    );
  if (faixa.faixa === 6)
    throw new AliquotaSimplesIndisponivel(
      'A receita dos últimos 12 meses passa de R$ 3,6 milhões (6ª faixa): o IBS e a CBS não são recolhidos pelo Simples ' +
        'nessa faixa e o Regem ainda não emite a nota assim. Fale com o contador.',
    );
  // efetiva (%) = nominal/100 − 10000·PD/Rc  =  (nominal·Rc − 10^6·PD) / (100·Rc)
  const numerador = faixa.nominal * rc - 1_000_000n * faixa.deduzir;
  const den = 100n * rc;
  const efetiva = dividirHalfEven(numerador * 10_000n, den);
  const pCBS = dividirHalfEven(numerador * PARTE_CBS, den);
  const pIBS = dividirHalfEven(numerador * PARTE_IBS, den);
  return { faixa: faixa.faixa, efetiva: deInteiro(efetiva, 4), pIBSSN: deInteiro(pIBS, 4), pCBSSN: deInteiro(pCBS, 4) };
}

/** O valor do tributo do item: base (centavos) × percentual (4 casas) ÷ 100 → 8 casas exatas → 2 casas HALF_EVEN. */
export function valorDoItem(baseCentavos: bigint, percentual: string): bigint {
  const p4 = paraInteiro(percentual, 4);
  // base(2 casas) × p(4 casas) = 6 casas de "reais × %"; ÷ 100 = reais com 8 casas — o mesmo inteiro. Para 2 casas: ÷ 10^6.
  return dividirHalfEven(baseCentavos * p4, 1_000_000n);
}

// ─── A foto da alíquota do mês (o que a nuvem grava em `fiscal_config.ibscbs_aliquota`) ─────────────────────────────────

/**
 * A alíquota de UMA competência, calculada na nuvem e descida ao servidor da loja pelo sync (a configuração fiscal desce).
 * `motivo` preenchido = não há alíquota para esta competência (e por quê); a nota de produção depois de 01/03/2027 é recusada.
 */
export type FotoAliquotaSimples = {
  competencia: string; // AAAA-MM, no fuso da UF
  origem: 'pgdas' | 'regem' | null;
  rbt12: string | null;
  faixa: number | null;
  efetiva: string | null;
  pIBSSN: string | null;
  pCBSSN: string | null;
  motivo: string | null;
  calculadaEm: string;
};

/** A competência (AAAA-MM) do instante, no fuso da UF. */
export function competenciaNaUf(agora: Date, uf?: string | null): string {
  return hojeNaUf(uf, agora).slice(0, 7);
}

/** A competência anterior ("2027-03" → "2027-02"). */
export function competenciaAnterior(c: string): string {
  const [a, m] = c.split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
}

/** A janela da RBT12 de uma competência: do 1º dia 12 meses antes (inclusive) ao 1º dia da competência (exclusivo). */
export function janelaDaRbt12(competencia: string): { inicio: string; fimExclusivo: string } {
  const [a, m] = competencia.split('-').map(Number);
  return { inicio: `${a - 1}-${String(m).padStart(2, '0')}-01`, fimExclusivo: `${competencia}-01` };
}

/** Texto AAAA-MM de competência válido. */
export function ehCompetencia(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return false;
  const ano = Number(v.slice(0, 4));
  return ano >= 2020 && ano <= 2100;
}

/**
 * Monta a foto da competência: a RBT12 do PGDAS-D informada para a MESMA competência vence; senão a do Regem (quando ela cobre
 * os 12 meses); senão o motivo. Competência fora da tabela (depois de 2028) também vira motivo.
 */
export function fotoDaCompetencia(p: {
  competencia: string;
  rbt12Pgdas: string | number | null;
  rbt12PgdasCompetencia: string | null;
  rbt12Regem: { valor: string | null; motivo: string | null };
  agora: Date;
}): FotoAliquotaSimples {
  const base = {
    competencia: p.competencia,
    calculadaEm: p.agora.toISOString(),
  };
  const vazia = (motivo: string, origem: FotoAliquotaSimples['origem'] = null, rbt12: string | null = null) => ({
    ...base, origem, rbt12, faixa: null, efetiva: null, pIBSSN: null, pCBSSN: null, motivo,
  });
  if (p.competencia > ULTIMA_COMPETENCIA_DA_TABELA)
    return vazia('A tabela do Simples de 2029 em diante ainda não está no Regem — a nota com o IBS e a CBS não sai.');
  let origem: 'pgdas' | 'regem';
  let rbt12: string;
  if (p.rbt12Pgdas != null && p.rbt12PgdasCompetencia === p.competencia) {
    origem = 'pgdas';
    rbt12 = deInteiro(paraInteiro(p.rbt12Pgdas, 2), 2);
  } else if (p.rbt12Regem.valor != null) {
    origem = 'regem';
    rbt12 = p.rbt12Regem.valor;
  } else {
    return vazia(
      p.rbt12Regem.motivo ??
        `Falta a receita dos últimos 12 meses (RBT12) da competência ${p.competencia}: informe a do PGDAS-D na Configuração fiscal.`,
    );
  }
  try {
    const a = aliquotaSimples(rbt12);
    return { ...base, origem, rbt12, faixa: a.faixa, efetiva: a.efetiva, pIBSSN: a.pIBSSN, pCBSSN: a.pCBSSN, motivo: null };
  } catch (e) {
    if (e instanceof AliquotaSimplesIndisponivel) return vazia(e.message, origem, rbt12);
    throw e;
  }
}

// ─── A decisão da emissão ──────────────────────────────────────────────────────────────────────────────────────────────────

/** O grupo da nota: o anexo e os percentuais (os mesmos para todos os itens). */
export type IbsCbsDaNota = { cAtivSN: string; pIBSSN: string; pCBSSN: string };

/** A nota de produção depois de 01/03/2027 sem o que o grupo precisa: a emissão para antes do número. */
export class IbsCbsSimplesBloqueado extends Error {}

/**
 * Decide se a nota leva o grupo do Simples e com quais percentuais. `null` = a nota sai como sempre saiu (outro CRT, produção
 * antes da data, ou homologação sem o cadastro completo). Lança `IbsCbsSimplesBloqueado` na produção depois da data com algo
 * faltando — a lista inteira do que falta, numa mensagem só. `exigir`: a nota de teste com os impostos novos cobra o mesmo que a
 * produção vai cobrar, em qualquer dia e ambiente — sem o grupo, ela não provaria nada.
 */
export function decidirIbsCbsSimples(p: {
  config: any;
  agora: Date;
  itens: { descricao: string; cClassTrib?: string | null }[];
  exigir?: boolean;
}): IbsCbsDaNota | null {
  const c = p.config ?? {};
  const crt = Number(c.crt) || 1;
  if (crt !== 1) return null; // MEI (4): sem grupo; regime normal (3): como estava; CRT 2: ainda não (pendência)
  const producao = String(c.ambiente ?? '2') === '1';
  const hoje = hojeNaUf(c.uf, p.agora);
  const obrigatorio = !!p.exigir || (producao && hoje >= DATA_OBRIGACAO_SIMPLES);
  if (producao && !obrigatorio) return null;

  const faltas: string[] = [];
  const regime = String(c.ibscbsRegime ?? c.ibscbs_regime ?? 'sn_sem_regular');
  if (regime !== 'sn_sem_regular')
    faltas.push('a loja optou pelo regime regular do IBS/CBS, que o Regem ainda não emite no Simples');
  const cAtivSN = String(c.ibscbsAtivSn ?? c.ibscbs_ativ_sn ?? '01');
  if (!(ATIVIDADES_SN as readonly string[]).includes(cAtivSN)) faltas.push('a atividade do Simples (anexo) não é válida');

  const competencia = competenciaNaUf(p.agora, c.uf);
  const foto: Partial<FotoAliquotaSimples> | null = lerFoto(c.ibscbsAliquota ?? c.ibscbs_aliquota);
  if (!foto) faltas.push(`a alíquota do Simples da competência ${competencia} ainda não foi calculada`);
  else if (foto.competencia !== competencia)
    faltas.push(`a alíquota do Simples da competência ${competencia} ainda não chegou (a guardada é de ${foto.competencia ?? '—'})`);
  else if (foto.motivo || !foto.pIBSSN || !foto.pCBSSN) faltas.push(foto.motivo ?? 'a alíquota do Simples está incompleta');

  const semClasse = p.itens
    .filter((it) => !(CCLASSTRIB_ACEITOS as readonly string[]).includes(String(it.cClassTrib ?? '')))
    .map((it) => it.descricao);
  if (semClasse.length)
    faltas.push(`sem a classificação do IBS/CBS (cClassTrib): ${semClasse.slice(0, 3).join(', ')}${semClasse.length > 3 ? '…' : ''}`);

  if (faltas.length) {
    if (!obrigatorio) return null; // homologação: o ensaio sai sem o grupo
    throw new IbsCbsSimplesBloqueado(
      `A partir de 01/03/2027 a NFC-e do Simples leva o IBS e a CBS, e falta: ${faltas.join('; ')}. Nenhuma nota foi emitida.`,
    );
  }
  return { cAtivSN, pIBSSN: String(foto!.pIBSSN), pCBSSN: String(foto!.pCBSSN) };
}

/** A foto gravada (jsonb do Drizzle já vem objeto; texto vindo de SQL cru é lido). */
export function lerFoto(v: unknown): Partial<FotoAliquotaSimples> | null {
  if (v == null) return null;
  if (typeof v === 'object') return v as Partial<FotoAliquotaSimples>;
  try {
    const o = JSON.parse(String(v));
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}
