import { ConflictException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { hojeISO, somarDias } from '../../common/data';
import { FUSO_SQL } from '../../common/fuso-sql';
import { ehPrestador, MODELO_DO_PRESTADOR, MSG_SEM_NFSE } from '../../common/prestador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAGAMENTO DO MEI PRESTADOR (frente 5 da contratação, CI-10; mig 594): só por entrega e só com a NFS-e anexada. As regras e as
// leituras que o `EntregadorService` (fechamento, pagamento, ganhos, relatório) e a gaveta da NFS-e dividem — um arquivo sem
// serviço, para nenhum dos dois depender do outro e a conta ser uma só (V74).

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const listaDeIds = (ids: string[]): SQL => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);

export interface PerfilDePagamento {
  modelo: string;
  diariaCentavos: number;
  taxaEntregaCentavos: number;
  taxaFixaCentavos: number;
  baseTaxa?: string;
  periodicidade?: string;
}

/**
 * O perfil que VALE: o do MEI é só por entrega, com a base e a taxa do perfil dele (ou do padrão da loja) — a diária e o valor fixo
 * são de quem tem jornada, e nunca entram na conta dele, nem pelo padrão. Dos outros vínculos, o gravado.
 */
export function perfilQueVale<T extends PerfilDePagamento>(cfg: T, vinculo: string | null | undefined): T {
  if (!ehPrestador(vinculo)) return cfg;
  return { ...cfg, modelo: MODELO_DO_PRESTADOR, diariaCentavos: 0, taxaFixaCentavos: 0 };
}

// ── A janela do pagamento ──

/** Até quantos dias para trás uma entrega sem acerto do MEI ainda entra no pagamento [proposta]. */
export const DIAS_EM_ABERTO = 35;

export interface Janela {
  inicio: string;
  fim: string;
}

/**
 * A janela do MEI começa na entrega mais antiga ainda sem acerto [proposta]: a nota de serviço dele vem DEPOIS da entrega (no
 * protótipo, a de sábado é paga na segunda), e a janela de sempre — o dia, a semana ou a quinzena de hoje — deixaria a entrega de
 * fora quando o período vira. Nunca antes de `DIAS_EM_ABERTO` dias nem do último dia que o último acerto SEM nota cobriu (o de quando
 * ele era empregado: o que ficou para trás ali não volta). O período dele pode terminar depois do pagamento (a semana, a quinzena):
 * vale o que vier antes. O acerto COM nota não corta nada: ele pagou as entregas que a nota cobre, uma a uma, e a que continua sem
 * acerto — a de domingo, ou a antiga que a loja sem internet mandou depois — é da próxima nota. Devolve só quem tem entrega na
 * janela. `soConferidas`: o pagamento conta as concluídas; o app do entregador mostra também as entregues que esperam a conferência.
 */
export async function inicioDoAberto(
  exec: any,
  tenantId: string,
  ids: string[],
  soConferidas: boolean,
): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  if (!ids.length) return mapa;
  const quando = soConferidas ? sql`p.concluido_em` : sql`coalesce(p.concluido_em, p.entregue_em)`;
  const r = await exec.execute(sql`
    with ultimo as (
      select f.colaborador_id, max(least(coalesce(f.periodo_fim, (f.criado_em at time zone ${FUSO_SQL})::date),
                                         (f.criado_em at time zone ${FUSO_SQL})::date)) as dia
        from entregador_fechamento f
       where f.tenant_id = ${tenantId}::uuid and f.colaborador_id in (${listaDeIds(ids)})
         and not exists (select 1 from entregador_nfse n where n.fechamento_id = f.id and n.tenant_id = f.tenant_id)
       group by f.colaborador_id)
    select p.entregador_id::text as id, to_char(min((${quando} at time zone ${FUSO_SQL})::date), 'YYYY-MM-DD') as dia
      from pedido_externo p
      left join ultimo u on u.colaborador_id = p.entregador_id
     where p.tenant_id = ${tenantId}::uuid and p.entregador_id in (${listaDeIds(ids)}) and p.entregador_fechamento_id is null
       and ${soConferidas ? sql`p.status = 'concluido'` : sql`p.status in ('entregue', 'concluido')`}
       and ${quando} >= (${somarDias(hojeISO(), -DIAS_EM_ABERTO)}::date::timestamp at time zone ${FUSO_SQL})
       and (u.dia is null or (${quando} at time zone ${FUSO_SQL})::date >= u.dia)
     group by p.entregador_id`);
  for (const x of linhas(r)) mapa.set(String(x.id), String(x.dia));
  return mapa;
}

// ── As entregas da conta ──

/** De quem são as entregas: as da janela e as que a nota anexada cobre, de quando forem (sem janela, só as cobertas). */
export interface Alvo {
  id: string;
  inicio: string | null;
  fim: string | null;
  cobertas?: string[];
}

export interface Soma {
  entregas: number;
  taxasReaisCentavos: number;
  /** O dia da primeira e o da última. */
  inicio: string;
  fim: string;
}

const DIA = sql`(p.concluido_em at time zone ${FUSO_SQL})::date`;
const CENTAVOS = sql`round(coalesce(p.taxa_entrega, 0) * 100)`;
const listaUuid = (ids: string[] = []): SQL => (ids.length ? sql`array[${listaDeIds(ids)}]` : sql`'{}'::uuid[]`);

/** As entregas concluídas e sem acerto dos alvos: a MESMA seleção na soma da tela, na nota e no pagamento (V74). */
const semAcerto = (tenantId: string, alvos: Alvo[]): SQL => sql`
      from (values ${sql.join(
        alvos.map((a) => sql`(${a.id}::uuid, ${a.inicio}::date, ${a.fim}::date, ${listaUuid(a.cobertas)})`),
        sql`, `,
      )}) j(id, inicio, fim, cobertas)
      join pedido_externo p on p.tenant_id = ${tenantId}::uuid and p.entregador_id = j.id
     where p.status = 'concluido' and p.entregador_fechamento_id is null
       and (p.id = any(j.cobertas) or ${DIA} between j.inicio and j.fim)`;

/** A soma de cada um: o que a nota anexada cobre e o resto. Uma consulta para todos; quem não tem entrega não vem. */
export async function entregasSemAcerto(
  exec: any,
  tenantId: string,
  alvos: Alvo[],
): Promise<Map<string, { daNota?: Soma; resto?: Soma }>> {
  const mapa = new Map<string, { daNota?: Soma; resto?: Soma }>();
  if (!alvos.length) return mapa;
  const r = await exec.execute(sql`
    select p.entregador_id::text as id, p.id = any(j.cobertas) as da_nota, count(*)::int as entregas, sum(${CENTAVOS})::bigint as taxas_centavos,
           to_char(min(${DIA}), 'YYYY-MM-DD') as inicio, to_char(max(${DIA}), 'YYYY-MM-DD') as fim
           ${semAcerto(tenantId, alvos)}
     group by 1, 2`);
  for (const x of linhas(r)) {
    const soma = { entregas: Number(x.entregas), taxasReaisCentavos: Number(x.taxas_centavos), inicio: String(x.inicio), fim: String(x.fim) };
    mapa.set(String(x.id), { ...mapa.get(String(x.id)), [x.da_nota === true ? 'daNota' : 'resto']: soma });
  }
  return mapa;
}

export interface EntregaAPagar {
  id: string;
  unidadeId: string | null;
  dia: string;
  taxaCentavos: number;
}

/** As mesmas entregas de uma pessoa, uma a uma, da mais antiga à mais nova. `travar`: ninguém as muda até o fim da transação. */
export async function entregasUmaAUma(exec: any, tenantId: string, alvo: Alvo, travar = false): Promise<EntregaAPagar[]> {
  const r = await exec.execute(sql`
    select p.id::text as id, p.unidade_id::text as unidade_id, to_char(${DIA}, 'YYYY-MM-DD') as dia, ${CENTAVOS}::bigint as taxa_centavos
           ${semAcerto(tenantId, [alvo])}
     order by p.concluido_em, p.id ${travar ? sql`for update of p` : sql``}`);
  return linhas(r).map((x) => ({ id: String(x.id), unidadeId: x.unidade_id ?? null, dia: String(x.dia), taxaCentavos: Number(x.taxa_centavos) }));
}

// ── A NFS-e do pagamento ──

/**
 * Quantas entregas a nota cobre: o MAIOR começo da lista, da mais antiga em diante, cuja conta dá exatamente o valor dela; 0 = nenhum
 * dá. A entrega feita depois de o MEI emitir a nota fica para a próxima; a de taxa zero logo depois das cobertas entra junto, senão
 * ficaria em aberto sem nada a pagar. `total` = a conta do perfil que vale.
 */
export function quantasANotaCobre(
  taxasCentavos: number[],
  valorCentavos: number,
  total: (entregas: number, taxasReaisCentavos: number) => number,
): number {
  let cobre = 0;
  let taxas = 0;
  taxasCentavos.forEach((taxa, i) => {
    taxas += taxa;
    if (total(i + 1, taxas) === valorCentavos) cobre = i + 1;
  });
  return cobre;
}

/** As entregas que a nota à espera do pagamento cobre, de cada MEI que tem uma. Sem MEI, nem consulta. */
export async function notasEmEspera(exec: any, tenantId: string, ids: string[]): Promise<Map<string, string[]>> {
  if (!ids.length) return new Map();
  const r = await exec.execute(sql`
    select colaborador_id::text as id, pedidos::text[] as pedidos from entregador_nfse
     where tenant_id = ${tenantId}::uuid and colaborador_id in (${listaDeIds(ids)}) and fechamento_id is null and retirada_em is null`);
  return new Map(linhas(r).map((x) => [String(x.id), (x.pedidos ?? []) as string[]]));
}

const reais = (centavos: number) =>
  `R$ ${(centavos / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

export const CODIGO_SEM_NFSE = 'NFSE_FALTA';
export const CODIGO_NFSE_CNPJ = 'NFSE_CNPJ';
export const CODIGO_NFSE_VALOR = 'NFSE_VALOR';
/** [proposta] */
export const MSG_NFSE_DE_OUTRO_CNPJ =
  'A NFS-e anexada não é do CNPJ que está no cadastro dele. Tire a nota e anexe a do CNPJ certo.';
/** [proposta] As entregas que a nota cobre mudaram depois de ela entrar. */
export function msgNfseDeOutroValor(notaCentavos: number, aPagarCentavos: number): string {
  return notaCentavos === aPagarCentavos
    ? 'Uma entrega que esta NFS-e cobre foi cancelada ou já foi acertada. Tire a nota e anexe de novo.'
    : `A NFS-e anexada é de ${reais(notaCentavos)} e as entregas que ela cobre somam ${reais(aPagarCentavos)} agora. Tire a nota e anexe a do valor certo.`;
}

export const semNfse = () => new ConflictException({ code: CODIGO_SEM_NFSE, message: MSG_SEM_NFSE });

export interface NotaDoPagamento {
  id: string;
  valorCentavos: number;
  pedidos: string[];
}

/** A nota à espera do pagamento, travada até o fim da transação (chamar com a pessoa já travada). Nulo = não há. */
export async function notaDoPagamento(tx: any, tenantId: string, colaboradorId: string): Promise<NotaDoPagamento | null> {
  const [n] = linhas(
    await tx.execute(sql`
      select n.id::text as id, n.valor_centavos, n.cnpj_emissor, n.pedidos::text[] as pedidos, ec.cnpj
        from entregador_nfse n
        left join entregador_cadastro ec on ec.colaborador_id = n.colaborador_id and ec.tenant_id = n.tenant_id
       where n.tenant_id = ${tenantId}::uuid and n.colaborador_id = ${colaboradorId}::uuid
         and n.fechamento_id is null and n.retirada_em is null
         for update of n`),
  );
  if (!n) return null;
  if (n.cnpj !== n.cnpj_emissor) throw new ConflictException({ code: CODIGO_NFSE_CNPJ, message: MSG_NFSE_DE_OUTRO_CNPJ });
  return { id: String(n.id), valorCentavos: Number(n.valor_centavos), pedidos: (n.pedidos ?? []) as string[] };
}

/** A nota paga exatamente o que cobre: faltou uma entrega, ou a conta mudou, e o pagamento não sai (V169). */
export function conferirNota(nota: NotaDoPagamento, entregas: number, aPagarCentavos: number): void {
  if (entregas === nota.pedidos.length && aPagarCentavos === nota.valorCentavos) return;
  throw new ConflictException({
    code: CODIGO_NFSE_VALOR,
    message: msgNfseDeOutroValor(nota.valorCentavos, aPagarCentavos),
    aPagarCentavos,
    notaCentavos: nota.valorCentavos,
  });
}

/** A nota passa a ser a deste pagamento, na mesma transação: a partir daqui ela não sai mais nem paga outro. */
export async function ligarNotaAoPagamento(tx: any, tenantId: string, notaId: string, fechamentoId: string): Promise<void> {
  const [n] = linhas(
    await tx.execute(sql`
      update entregador_nfse set fechamento_id = ${fechamentoId}::uuid
       where id = ${notaId}::uuid and tenant_id = ${tenantId}::uuid and fechamento_id is null and retirada_em is null
      returning id`),
  );
  if (!n) throw semNfse();
}
