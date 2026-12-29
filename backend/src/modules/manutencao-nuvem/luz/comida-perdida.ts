import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import { type Executor, linhas, listaPg } from '../../manutencao/manutencao.comum';

// A COMIDA PERDIDA NA QUEDA (M3; MT-10): sai do Desperdício da loja, escolhida linha a linha por uma pessoa, com a foto que ela já mandou, e vai
// num texto À PARTE. A norma da distribuidora só cuida do aparelho; por isso a comida nunca entra no pedido dele. Aqui só se lê: a perda, o
// custo e a foto continuam no Desperdício.

/** Do dia da queda até tantos dias depois: a comida estraga depois que a luz cai, e muita gente só joga fora no dia seguinte. */
export const DIAS_DEPOIS_DA_QUEDA = 3;
/** Quantas perdas a tela oferece. As já escolhidas vêm sempre. */
export const PERDAS_NA_TELA = 200;

export interface Perda {
  id: string;
  dia: string;
  nome: string;
  quantidade: number | null;
  unidade: string | null;
  /** Nulo = o desperdício não tem o custo (o que foi anotado sem o produto do estoque). */
  valorCentavos: number | null;
  fotoRef: string | null;
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

interface DaQueda {
  /** O dia em que a luz caiu, e o de hoje, na loja. */
  caiu: string;
  hoje: string;
  /** As que este caso já tinha: ficam, mesmo que a hora da queda tenha mudado. */
  escolhidas?: readonly string[];
}
const ultimoDia = (p: DaQueda): string => {
  const depois = somarDias(p.caiu, DIAS_DEPOIS_DA_QUEDA);
  return depois < p.hoje ? depois : p.hoje;
};

/** As perdas da loja nesses dias, com as que já foram escolhidas na frente. `mais` = há outras além das que a tela mostra. */
export async function lerPerdas(ex: Executor, tenantId: string, lojaId: string, p: DaQueda): Promise<{ perdas: Perda[]; ate: string; mais: boolean }> {
  const ate = ultimoDia(p);
  const escolhidas = listaPg([...(p.escolhidas ?? [])]);
  const lidas = linhas(
    await ex.execute(sql`
      select d.id::text as id, d.data::text as dia, d.descricao as nome, d.quantidade::text as quantidade, d.unidade_medida as unidade, d.foto_ref as "fotoRef",
             round(d.quantidade * d.custo_unitario * 100)::text as "valorCentavos"
        from desperdicio d
       where d.tenant_id = ${tenantId}::uuid and d.unidade_id = ${lojaId}::uuid and d.deleted_at is null
         and (d.data between ${p.caiu}::date and ${ate}::date or d.id = any(${escolhidas}::uuid[]))
       order by (d.id = any(${escolhidas}::uuid[])) desc, d.data, d.created_at, d.id
       limit ${PERDAS_NA_TELA + 1}`),
  );
  return {
    perdas: lidas.slice(0, PERDAS_NA_TELA).map((d) => ({
      id: String(d.id),
      dia: String(d.dia),
      nome: String(d.nome),
      quantidade: num(d.quantidade),
      unidade: d.unidade ? String(d.unidade) : null,
      valorCentavos: num(d.valorCentavos),
      fotoRef: d.fotoRef ? String(d.fotoRef) : null,
    })),
    ate,
    mais: lidas.length > PERDAS_NA_TELA,
  };
}

/** Quantas destas são perdas desta loja, desses dias: as que não são recusam a escolha inteira. */
export async function contarPerdas(ex: Executor, tenantId: string, lojaId: string, p: DaQueda & { ids: readonly string[] }): Promise<number> {
  if (!p.ids.length) return 0;
  const [l] = linhas(
    await ex.execute(sql`
      select count(*)::int as n from desperdicio
       where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and deleted_at is null and id = any(${listaPg(p.ids)}::uuid[])
         and (data between ${p.caiu}::date and ${ultimoDia(p)}::date or id = any(${listaPg(p.escolhidas ?? [])}::uuid[]))`),
  );
  return Number(l?.n ?? 0);
}

export interface ComidaSomada {
  quantas: number;
  totalCentavos: number;
  /** Quantas não têm o custo: o total é sem elas, e a tela diz. */
  semValor: number;
}
/** Quanto se perdeu, em centavos inteiros. O que não tem o custo é contado à parte, nunca como zero. */
export const somarPerdas = (perdas: readonly Pick<Perda, 'valorCentavos'>[]): ComidaSomada => ({
  quantas: perdas.length,
  totalCentavos: perdas.reduce((t, p) => t + (p.valorCentavos ?? 0), 0),
  semValor: perdas.filter((p) => p.valorCentavos === null).length,
});

/** "24 kg", "1,5 kg", "12 un". Nulo = ninguém disse quanto. */
export const quantoDito = (p: Pick<Perda, 'quantidade' | 'unidade'>): string | null =>
  p.quantidade === null ? null : `${p.quantidade.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}${p.unidade ? ` ${p.unidade}` : ''}`;
