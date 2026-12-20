import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { gravarEvento, linhas } from './conta-lida';
import { eventoMulta } from './textos-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MULTA DO DESMARCAR VIRA UMA CONTA A PAGAR (frente 3 da contratação, fase 8; protótipo A:243–251; CLT, art. 452-A §4º: 50% da
// remuneração que seria devida, em até 30 dias). Chamada DENTRO da transação do desmarcar (V118): o desmarcar sem justo motivo e a
// conta entram juntos, ou nenhum. Nasce conferida — o valor foi fixado por quem desmarcou — e segue o mesmo caminho do pagamento:
// o lançamento com o comprovante, o recibo e a confirmação. Sem INSS, FGTS nem imposto de renda [confirmar com a contabilidade].

/** O prazo da multa, em dias corridos do desmarcar (CLT, art. 452-A §4º). */
export const PRAZO_DA_MULTA_DIAS = 30;

export async function registrarMultaNaConta(
  tx: any,
  p: {
    tenantId: string;
    unidadeId: string;
    convocacaoId: string;
    colaboradorId: string;
    data: string;
    multaCentavos: number;
    /** O dia de hoje na loja. */
    hoje: string;
    porId: string | null;
    porNome: string | null;
  },
): Promise<boolean> {
  const versao = createHash('sha256').update(`multa:${p.convocacaoId}:${p.multaCentavos}`).digest('hex');
  const pagarAte = somarDias(p.hoje, PRAZO_DA_MULTA_DIAS);
  const [c] = linhas(
    await tx.execute(sql`
      insert into conta_do_dia (tenant_id, unidade_id, convocacao_id, colaborador_id, tipo, data, situacao, multa_centavos,
                                bruto_centavos, fgts_centavos, versao, calculada_em, conferida_em, conferida_por,
                                conferida_por_nome, conferida_versao, pagar_ate)
      values (${p.tenantId}::uuid, ${p.unidadeId}::uuid, ${p.convocacaoId}::uuid, ${p.colaboradorId}::uuid, 'multa', ${p.data}::date,
              'conferida', ${p.multaCentavos}::int, ${p.multaCentavos}::int, 0, ${versao}, clock_timestamp(), clock_timestamp(),
              ${p.porId}::uuid, ${p.porNome}, ${versao}, ${pagarAte}::date)
      on conflict (convocacao_id) do nothing
      returning id::text as id`),
  );
  if (!c) return false;
  await gravarEvento(tx, {
    tenantId: p.tenantId,
    contaId: String(c.id),
    tipo: 'multa_registrada',
    quem: p.porId,
    quemNome: p.porNome,
    detalhe: eventoMulta(p.porNome, p.multaCentavos, pagarAte),
  });
  return true;
}
