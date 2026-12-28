import { sql, type SQL } from 'drizzle-orm';
import { lerDivergencia, type Divergencia } from '../../../common/divergencia';
import { micros } from '../../contas-a-pagar/conta-agora';
import { linhas, listaPg, sqlInstante, type Executor } from '../compras-prontas.comum';
import type { SituacaoGravada } from '../envio/envio';
import type { Entrega } from '../quanto-pedir';
import type { Recado } from './diferencas.banco';

// O FORNECEDOR DO CADASTRO com o que as compras guardam dele (os dias, a licença, o critério), o que veio diferente e os recados que já foram. Só lê:
// a conta é de `fornecedor.ts`, e quem monta a tela é `fornecedores.telas.ts`.

export type LicencaGuardada = {
  id: string;
  numero: string | null;
  /** Nula: a licença não tem prazo escrito. */
  validade: string | null;
  fotoRef: string;
  /** Quando e por quem foi guardada. */
  em: string;
  quem: string | null;
};

export type FornecedorLido = {
  id: string;
  nome: string;
  contato: string | null;
  email: string | null;
  telefone: string | null;
  /** A do cadastro: muda com qualquer mudança nele. É a que a troca do contato confere. */
  versao: string;
  /** Nulo: ninguém disse os dias. */
  entrega: Entrega | null;
  /** O instante em que a hora combinada mudou: as entregas de antes não se medem por ela. */
  entregaDesde: string | null;
  /** O que a pessoa respondeu. Nulo: a conta olha o que ele vende. */
  alimento: 'sim' | 'nao' | null;
  criterio: string | null;
  fichaVersao: number;
  licenca: LicencaGuardada | null;
  /** Já entregou alguma coisa a esta empresa. A mesma regra de `lerQuemRecebe`, que pede o PIN no primeiro pedido. */
  vendeu: boolean;
};

/** Os da empresa, ou só este. `travar`: a linha do cadastro, até o fim da transação. */
export async function lerFornecedores(ex: Executor, tenantId: string, so?: string, travar = false): Promise<FornecedorLido[]> {
  const deles = (tabela: SQL): SQL => sql`${tabela}.tenant_id = ${tenantId}::uuid and ${tabela}.deleted_at is null ${so ? sql`and ${tabela}.fornecedor_id = ${so}::uuid` : sql``}`;
  const lidos = linhas(
    await ex.execute(sql`
      with entregaram as (
        select r.fornecedor_id as id from recebimento r where ${deles(sql`r`)} and r.status = 'conferido'
        union
        select l.fornecedor_id from compra_lista l where ${deles(sql`l`)} and l.status = 'recebida'
      )
      select f.id::text as id, f.nome, f.contato, f.email, f.telefone, ${micros(sql`f.updated_at`)} as versao,
             coalesce(c.dias, '{}'::smallint[]) as dias, to_char(c.entrega_as, 'HH24:MI') as entrega_as, to_char(c.pede_ate, 'HH24:MI') as pede_ate,
             ${sqlInstante(sql`c.entrega_as_desde`)} as desde, c.vende, c.criterio, coalesce(c.ficha_versao, 0) as ficha_versao,
             l.id::text as licenca, l.numero, to_char(l.validade, 'YYYY-MM-DD') as validade, l.foto_ref, ${sqlInstante(sql`l.guardada_em`)} as guardada_em,
             (select q.nome from colaborador q where q.id = l.guardada_por and q.tenant_id = f.tenant_id) as guardou,
             exists (select 1 from entregaram e where e.id = f.id) as vendeu
        from fornecedor f
        left join compra_fornecedor c on c.fornecedor_id = f.id and c.tenant_id = f.tenant_id
        left join lateral (
          select x.* from compra_licenca x
           where x.fornecedor_id = f.id and x.tenant_id = f.tenant_id and x.tirada_em is null
           order by x.guardada_em desc, x.id desc limit 1
        ) l on true
       where f.tenant_id = ${tenantId}::uuid and f.deleted_at is null ${so ? sql`and f.id = ${so}::uuid` : sql``}
       order by lower(f.nome), f.id ${travar ? sql`for no key update of f` : sql``}`),
  );
  return lidos.map((f) => {
    const dias = (f.dias as unknown[]).map(Number);
    return {
      id: f.id,
      nome: String(f.nome ?? ''),
      contato: f.contato ?? null,
      email: f.email ?? null,
      telefone: f.telefone ?? null,
      versao: String(f.versao),
      entrega: dias.length ? { dias, entregaAs: f.entrega_as ?? null, pedeAte: f.pede_ate ?? null } : null,
      entregaDesde: f.desde ?? null,
      alimento: f.vende === 'alimento' ? 'sim' : f.vende === 'outro' ? 'nao' : null,
      criterio: f.criterio ?? null,
      fichaVersao: Number(f.ficha_versao),
      licenca: f.licenca
        ? { id: f.licenca, numero: f.numero ?? null, validade: f.validade ?? null, fotoRef: f.foto_ref, em: f.guardada_em, quem: f.guardou ?? null }
        : null,
      vendeu: !!f.vendeu,
    };
  });
}

/** Uma diferença, só com o que a conta das entregas erradas precisa. */
export type Diferente = {
  fornecedorId: string;
  origem: 'compra' | 'recebimento';
  documentoId: string;
  motivo: Divergencia;
  quantidade: number | null;
  soOQueChegou: boolean;
};
export async function lerAsDiferentes(ex: Executor, tenantId: string, lojas: readonly string[], desde: string, so?: string): Promise<Diferente[]> {
  if (!lojas.length) return [];
  return linhas(
    await ex.execute(sql`
      select d.fornecedor_id::text as fornecedor, d.origem, d.documento_id::text as documento, d.motivo, d.quantidade::float8 as quantidade,
             coalesce(d.acertada_como = 'so_o_que_chegou', false) as so_o_que_chegou
        from compra_diferenca d
       where d.tenant_id = ${tenantId}::uuid and d.unidade_id = any(${listaPg(lojas)}::uuid[]) and d.dia >= ${desde}::date and d.fornecedor_id is not null
         ${so ? sql`and d.fornecedor_id = ${so}::uuid` : sql``}`),
  ).map((d) => ({
    fornecedorId: d.fornecedor, origem: d.origem, documentoId: d.documento, motivo: lerDivergencia(d.motivo),
    quantidade: d.quantidade === null ? null : Number(d.quantidade), soOQueChegou: !!d.so_o_que_chegou,
  }));
}

export type RecadoMandado = { fornecedorId: string; recado: Recado; envioId: string; lojaId: string; situacao: SituacaoGravada; em: string };
/**
 * O último recado de cada tipo a cada fornecedor, em qualquer loja: a licença é uma só para a empresa inteira, e a loja que pede de novo o que a outra
 * já pediu cansa quem responde.
 */
export async function lerRecados(ex: Executor, tenantId: string, so?: string): Promise<RecadoMandado[]> {
  return linhas(
    await ex.execute(sql`
      select distinct on (r.fornecedor_id, r.dados->>'recado')
             r.fornecedor_id::text as fornecedor, r.dados->>'recado' as recado, e.id::text as envio, r.unidade_id::text as loja, e.situacao,
             ${sqlInstante(sql`e.reservado_em`)} as em
        from compra_rascunho r join compra_envio e on e.rascunho_id = r.id and e.tenant_id = r.tenant_id
       where r.tenant_id = ${tenantId}::uuid and r.tipo = 'licenca' ${so ? sql`and r.fornecedor_id = ${so}::uuid` : sql``}
       order by r.fornecedor_id, r.dados->>'recado', e.reservado_em desc, e.id`),
  ).map((r) => ({ fornecedorId: r.fornecedor, recado: r.recado, envioId: r.envio, lojaId: r.loja, situacao: r.situacao, em: r.em }));
}
