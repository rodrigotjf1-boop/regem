import { sql } from 'drizzle-orm';
import { chaveDoPedido, primeiroNome } from '../mister/mister-avisos-notas-compra';
import { regraQueVale } from '../mister/mister-avisos.regras';
import type { AnotacaoDaNota, RespostaAnotada } from './notas-compra.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A LOJA DIZ DA NOTA E O RECADO AO PRESIDENTE (NS-3 e NS-5; protótipo `mockups/regem-notas-de-compra-sefaz.html`). Dois
// caminhos fazem a MESMA coisa: a gaveta da tela (`NotasCompraService.anotar` e `avisarPresidente`) e os botões do aviso no Mister
// (`mister-notas-compra.service.ts`). A anotação mora na nota, e é dela que os avisos saem (`mister-avisos-notas-compra.ts`): a
// pergunta respondida na tela fecha sozinha na volta seguinte dos avisos. Nada daqui vai à SEFAZ.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

/** A versão da nota que a pessoa viu (V141): o `updated_at` em microssegundos, em texto (V66 — o µs do banco). A nota é `n`. */
export const VERSAO_SQL = sql`(extract(epoch from n.updated_at) * 1000000)::bigint::text`;

/** O que se diz a quem anotou ou pediu para avisar — na tela e na conversa. */
export const TEXTOS_DA_ANOTACAO = {
  chegou: 'Anotado: chegou tudo e a contagem do recebimento ficou errada. Corrija o recebimento em Estoque › Recebimento para a nota bater com o que chegou.',
  faltouGerente: 'Anotado: parte da nota não chegou. Aviso o presidente para falar com o fornecedor antes de responder à SEFAZ.',
  /** O presidente não recebe esse aviso: dizer "avisei" seria mentira. */
  faltouSemAviso: 'Anotado: parte da nota não chegou. O presidente não recebe esse aviso pelo Mister: combine com ele antes de ele responder à SEFAZ.',
  faltouPresidente: 'Anotado. Fale com o fornecedor antes de confirmar: depois de confirmar, ele não consegue mais cancelar a nota.',
  avisar: (nota: string) => `Combinado: aviso o presidente que a ${nota} está pronta para responder.`,
  chamar: (nota: string) => `Combinado: peço ao presidente para ver a ${nota}.`,
  jaAvisado: (nota: string) => `O presidente já vai receber o aviso da ${nota}.`,
  naoRecebe: (nota: string) => `O presidente não recebe esse aviso pelo Mister. Conte a ele que a ${nota} espera a resposta dele.`,
} as const;

/**
 * Grava a anotação na nota que ainda pede resposta (a última vale) e anda a versão dela: quem ia responder pelo que viu antes lê de
 * novo. O "Conheço" não passa por cima do que a loja já disse do que chegou. Null = não gravou: a nota foi respondida, cancelada ou
 * mudou depois da `versao` que a tela mostrou.
 */
export async function anotarNaNota(
  db: any,
  a: { tenantId: string; notaId: string; resposta: RespostaAnotada; por: string; porNome: string | null; nivel: string; versao?: string },
): Promise<{ anotacao: AnotacaoDaNota; versao: string } | null> {
  const [l] = linhas(
    await db.execute(sql`
      update nota_compra n
         set anotacao = jsonb_build_object('resposta', ${a.resposta}::text, 'por', ${a.por}::text, 'porNome', ${a.porNome}::text, 'nivel', ${a.nivel}::text,
                                           'em', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
             updated_at = clock_timestamp()
       where n.id = ${a.notaId}::uuid and n.tenant_id = ${a.tenantId}::uuid and n.resposta is null and n.cancelada_em is null
             ${a.resposta === 'conheco' ? sql`and n.anotacao is null` : sql``}
             ${a.versao === undefined ? sql`` : sql`and ${VERSAO_SQL} = ${a.versao}`}
      returning n.anotacao, ${VERSAO_SQL} as versao`),
  );
  return l ? { anotacao: l.anotacao as AnotacaoDaNota, versao: String(l.versao) } : null;
}

/**
 * "Avisar o presidente": a marca fechada `pedido:<nota>` (uma por nota a cada 7 dias — a repetida não duplica), de onde a volta dos
 * avisos tira o recado: a nota que bateu vai pronta para confirmar; a outra, com o que falta nela. True = marcou agora.
 */
export async function marcarPedidoAoPresidente(
  db: any,
  m: { tenantId: string; unidadeId: string; notaId: string; nome: string; por: string; porNome: string | null },
): Promise<boolean> {
  const quem = primeiroNome(m.porNome) || 'O gerente';
  const dados = JSON.stringify({ pedido: true, notaId: m.notaId, por: m.por, porNome: quem });
  const [marca] = linhas(
    await db.execute(sql`
      insert into mister_aviso (tenant_id, unidade_id, tipo, chave, situacao, titulo, dados, resolvido_em)
      select ${m.tenantId}::uuid, ${m.unidadeId}::uuid, 'nota_compra_prontas', ${chaveDoPedido(m.notaId)}, 'resolvido',
             ${`${quem} pediu para avisar o presidente da ${m.nome}`}, ${dados}::jsonb, clock_timestamp()
       where not exists (
         select 1 from mister_aviso
          where tenant_id = ${m.tenantId}::uuid and tipo = 'nota_compra_prontas' and chave = ${chaveDoPedido(m.notaId)}
            and aberto_em > clock_timestamp() - interval '7 days')
      returning id::text as id`),
  );
  return !!marca;
}

/** O presidente recebe este aviso? Ele pode ter desligado em Mister › Avisos e relatórios — e aí não se diz "avisei". */
export async function presidenteRecebeOAviso(db: any, tenantId: string, tipo: 'nota_compra_faltou' | 'nota_compra_prontas'): Promise<boolean> {
  const [l] = linhas(await db.execute(sql`select ligado, destinos from mister_aviso_regra where tenant_id = ${tenantId}::uuid and tipo = ${tipo}`));
  const r = regraQueVale(tipo, l ? { ligado: l.ligado, destinos: l.destinos } : null);
  return r.ligado && r.destinos.includes('presidente');
}
