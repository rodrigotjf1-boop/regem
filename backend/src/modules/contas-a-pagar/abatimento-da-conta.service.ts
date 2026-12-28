import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { reais } from '../../common/documento-por-foto';
import type { DrizzleDB } from '../../db/drizzle.module';
import { exigirVersao, lerConta, lojaOuUnica, STATUS_DO_TITULO, type ContaAgora } from './conta-agora';
import { anotar, conflito, linhas, naoAchei, TEXTOS_DAS_CONTAS, type Executor, type QuemFaz } from './contas.comum';
import { GravacaoDasContas } from './gravacao-das-contas.service';

// O CRÉDITO QUE O FORNECEDOR CONFIRMOU, ABATIDO NA CONTA DELE (CF-11; protótipo `mockups/regem-compras-e-fornecedores.html`). Muda só o valor a
// pagar aqui, nas duas tabelas juntas e com a trilha: nada é pago, e o boleto novo quem manda é ele. Quem chama (as diferenças da entrega) já
// conferiu a chave, o papel, a confirmação escrita e o PIN; aqui se confere a CONTA, travada, e o desconto nunca passa do que falta pagar.

/** De que recebimento a diferença é: a conta que nasceu dele é a desta entrega. */
export type DocumentoDaEntrega = { origem: 'compra' | 'recebimento'; id: string };
export type DeQuemEOnde = { lojaId: string; fornecedorId: string; documento: DocumentoDaEntrega };
export type ContaDoFornecedor = ContaAgora & { desta: boolean };

export interface Abater extends DeQuemEOnde {
  id: string;
  /** A que a pessoa viu. */
  versao: string;
  creditoCentavos: number;
  /** Refaz, com a conta travada, a conferência de quem chama: a frase da recusa, ou nulo. */
  porQueNao: (conta: ContaDoFornecedor) => Promise<string | null>;
  detalhe: Record<string, unknown>;
}

/** Quantas contas dele a tela oferece: a desta entrega primeiro, depois as que vencem antes. */
const MAXIMO = 8;

/** Por que não se abate nesta conta; nulo: pode. */
export function porQueNaoAbate(c: Pick<ContaAgora, 'base' | 'recorrencia' | 'saldoCentavos'>, creditoCentavos: number): string | null {
  if (c.base === 'segurada') return 'Esta cobrança está segurada por suspeita. Confira antes em Financeiro › Contas a pagar.';
  if (c.base === 'conferir') return 'Falta o PIN para esta conta entrar nas contas a pagar. Confira antes em Financeiro › Contas a pagar.';
  if (c.base === 'esperando') return 'Você já marcou esta conta como paga. O crédito fica para a próxima.';
  if (c.base === 'paga') return 'Esta conta já foi paga. O crédito fica para a próxima.';
  if (c.base === 'fora') return 'Esta conta não está mais na lista.';
  if (c.recorrencia !== 'nenhuma') return 'Esta conta se repete, e o desconto valeria para todas. Escolha outra.';
  const falta = c.saldoCentavos ?? 0;
  if (creditoCentavos > falta) return `Falta pagar R$ ${reais(falta)} nesta conta, menos do que o crédito. Escolha outra.`;
  if (creditoCentavos === falta) return 'O crédito é igual ao que falta pagar nesta conta: combine com ele e descarte a conta em Financeiro › Contas a pagar.';
  return null;
}

/** Por que o desconto não volta para a conta; nulo: volta. */
export function porQueNaoVolta(c: Pick<ContaAgora, 'base'>): string | null {
  if (c.base === 'paga' || c.base === 'esperando') return 'Esta conta já foi paga com o desconto, e ele não volta mais para ela.';
  if (c.base === 'segurada' || c.base === 'conferir') return 'Esta conta mudou depois do desconto. Confira antes em Financeiro › Contas a pagar.';
  return null;
}

@Injectable()
export class AbatimentoDaContaService {
  constructor(private readonly gravacao: GravacaoDasContas) {}

  /** As contas em aberto deste fornecedor na loja. Com `id`, só esta. */
  async doFornecedor(ex: Executor, tenantId: string, o: DeQuemEOnde & { id?: string }): Promise<ContaDoFornecedor[]> {
    const daLoja = (coluna: SQL): SQL => sql`${lojaOuUnica(coluna, tenantId)} = ${o.lojaId}::uuid`;
    const achadas = linhas(
      await ex.execute(sql`
        select x.id, x.desta
          from (
            select coalesce(c.id, t.id)::text as id, t.vencimento, coalesce(t.origem = ${o.documento.origem} and t.origem_id = ${o.documento.id}::uuid, false) as desta
              from titulo_financeiro t
              left join conta_pagar c on c.titulo_id = t.id and c.tenant_id = t.tenant_id
             where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and ${STATUS_DO_TITULO} = 'aberto'
               and coalesce(c.fornecedor_id, t.fornecedor_id) = ${o.fornecedorId}::uuid and ${daLoja(sql`coalesce(c.unidade_id, t.unidade_id)`)}
            union all
            select c.id::text, c.vencimento, false
              from conta_pagar c
             where c.tenant_id = ${tenantId}::uuid and c.titulo_id is null and c.situacao in ('segurada', 'conferir')
               and c.fornecedor_id = ${o.fornecedorId}::uuid and ${daLoja(sql`c.unidade_id`)}
          ) x
         ${o.id ? sql`where x.id = ${o.id}` : sql``}
         order by x.desta desc, x.vencimento nulls last, x.id
         limit ${MAXIMO}`),
    );
    const contas: ContaDoFornecedor[] = [];
    for (const a of achadas) {
      const c = await lerConta(ex, tenantId, a.id);
      if (c && c.base !== 'fora') contas.push({ ...c, desta: !!a.desta });
    }
    return contas;
  }

  /** O mesmo id da cobrança ou do título, e a cobrança em que ele deu: a conta sem a conferência ganha a linha dela na hora de abater. */
  async qualE(ex: Executor, tenantId: string, id: string): Promise<string | null> {
    return (await lerConta(ex, tenantId, id))?.contaId ?? null;
  }

  /** A conta que a pessoa escolheu serve? Antes do PIN, por fora da transação; e de novo com ela travada. */
  async exigirQueServe(ex: Executor, tenantId: string, o: Abater): Promise<ContaDoFornecedor> {
    // O id é o que a tela mostrou, e a conta pode ter ganhado a linha da conferência no meio.
    const agora = await lerConta(ex, tenantId, o.id);
    if (!agora) throw naoAchei(TEXTOS_DAS_CONTAS.naoAchei, 'CONTA_NAO_ENCONTRADA');
    const [c] = await this.doFornecedor(ex, tenantId, { ...o, id: agora.id });
    // Existe, e não é uma conta aberta deste fornecedor nesta loja: paga, descartada, ou de outro.
    if (!c) throw conflito(porQueNaoAbate(agora, o.creditoCentavos) ?? 'Esta conta não é deste fornecedor nesta loja.', 'CONTA_NAO_SERVE', { situacao: agora.base });
    exigirVersao(c, o.versao);
    const porque = porQueNaoAbate(c, o.creditoCentavos) ?? (await o.porQueNao(c));
    if (porque) throw conflito(porque, 'CONTA_NAO_SERVE', { situacao: c.base });
    return c;
  }

  /** Dentro da transação de quem chama, com o que ela travou. Devolve a cobrança em que o desconto ficou, e o valor de antes e de agora. */
  async abater(tx: DrizzleDB, quem: QuemFaz, o: Abater): Promise<{ contaId: string; deCentavos: number; paraCentavos: number }> {
    const { tenantId } = quem;
    const vista = await lerConta(tx, tenantId, o.id);
    if (!vista) throw naoAchei(TEXTOS_DAS_CONTAS.naoAchei, 'CONTA_NAO_ENCONTRADA');
    await this.gravacao.travar(tx, tenantId, vista);
    const c = await this.exigirQueServe(tx, tenantId, o);
    // A linha da conferência nasce com o valor de antes: a mudança fica na trilha dela.
    const contaId = c.contaId ?? (await this.gravacao.adotar(tx, tenantId, c));
    const deCentavos = c.valorCentavos ?? 0;
    await this.somarNoValor(tx, tenantId, contaId, c.tituloId as string, -o.creditoCentavos);
    const paraCentavos = deCentavos - o.creditoCentavos;
    await anotar(tx, contaId, quem, 'abateu', { ...o.detalhe, deCentavos, paraCentavos });
    return { contaId, deCentavos, paraCentavos };
  }

  /** O desconto volta para a conta. `null`: ela saiu da lista, e não há para onde voltar. */
  async desfazer(
    tx: DrizzleDB, quem: QuemFaz, o: { contaId: string; creditoCentavos: number; detalhe: Record<string, unknown> },
  ): Promise<{ deCentavos: number; paraCentavos: number } | null> {
    const { tenantId } = quem;
    const vista = await lerConta(tx, tenantId, o.contaId);
    const c = vista && (await this.gravacao.travar(tx, tenantId, vista));
    if (!c?.tituloId || !c.contaId || c.base === 'fora') return null;
    const porque = porQueNaoVolta(c);
    if (porque) throw conflito(porque, 'DESCONTO_NAO_VOLTA', { situacao: c.base });
    const deCentavos = c.valorCentavos ?? 0;
    await this.somarNoValor(tx, tenantId, c.contaId, c.tituloId, o.creditoCentavos);
    const paraCentavos = deCentavos + o.creditoCentavos;
    await anotar(tx, c.contaId, quem, 'desfez_abatimento', { ...o.detalhe, deCentavos, paraCentavos });
    return { deCentavos, paraCentavos };
  }

  /** Antes do PIN: o desconto ainda volta para esta conta? */
  async exigirQueVolta(ex: Executor, tenantId: string, contaId: string): Promise<void> {
    const c = await lerConta(ex, tenantId, contaId);
    const porque = c && porQueNaoVolta(c);
    if (porque) throw conflito(porque, 'DESCONTO_NAO_VOLTA', { situacao: c.base });
  }

  /** O título e a cobrança, juntos: um sem o outro pareceria mudança feita no computador da loja. */
  private async somarNoValor(tx: Executor, tenantId: string, contaId: string, tituloId: string, centavos: number): Promise<void> {
    await tx.execute(sql`update titulo_financeiro set valor = valor + ${centavos}::bigint / 100.0 where id = ${tituloId}::uuid and tenant_id = ${tenantId}::uuid`);
    await this.gravacao.mudar(tx, tenantId, contaId, {
      valor_centavos: sql`(select round(t.valor * 100)::bigint from titulo_financeiro t where t.id = ${tituloId}::uuid and t.tenant_id = ${tenantId}::uuid)`,
    });
  }
}
