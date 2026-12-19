import { sql } from 'drizzle-orm';
import { dataDaLoja } from '../../common/data-da-loja';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { FRASE_OFERTA_ENCERRADA, fraseDaResposta, type RespostaDaOferta } from './textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A RESPOSTA AO TURNO OFERECIDO (frente 3 da contratação, fase 6; mig 589). UMA função para as duas portas — o botão do
// WhatsApp (`resposta-pelo-whatsapp.ts`) e a página do trabalhador (`trabalhador-publico.service.ts`) —, como a convocação na
// fase 7 (V169). Quem chama já conferiu QUEM responde (o telefone do WhatsApp ou o código do link): aqui o aviso só é achado
// com o id, a empresa e a pessoa juntos, numa instrução (V79/V130).
//
// A gravação é condicional (`resposta is null`) e a contagem do turno sobe na MESMA transação (V98): dois toques ao mesmo
// tempo gravam um só, e a 2ª resposta é ignorada e devolve a 1ª (V141). O turno que não está mais em aberto (saiu da Escala,
// já tem pessoa ou o dia passou) não grava nada: a pessoa recebe "Este turno não está mais em aberto".

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

export type EstadoDaRespostaDaOferta = 'anotada' | 'ja_respondida' | 'nao_achou' | 'encerrada';

export interface RespostaDaOfertaGravada {
  estado: EstadoDaRespostaDaOferta;
  /** A resposta que vale (a que acabou de ser gravada, ou a 1ª). */
  resposta: RespostaDaOferta | null;
  turno: { data: string; inicio: string; fim: string } | null;
  /** A frase que volta à pessoa (nula quando o aviso não é dela). */
  frase: string | null;
}

export async function responderOferta(
  db: any,
  p: { tenantId: string; colaboradorId: string; avisoId: string; resposta: RespostaDaOferta; origem: 'whatsapp' | 'pagina' },
): Promise<RespostaDaOfertaGravada> {
  return repetirNoImpasse(() =>
    db.transaction(async (tx: any) => {
      const [a] = linhas(
        await tx.execute(sql`
          select av.resposta, o.unidade_id::text as unidade_id,
                 to_char(e.data, 'YYYY-MM-DD') as data,
                 to_char(coalesce(e.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio,
                 to_char(coalesce(e.hora_fim_override, t.hora_fim), 'HH24:MI') as fim,
                 (e.deleted_at is null and e.colaborador_id is null and e.status = 'ativa') as em_aberto
            from turno_oferecido_aviso av
            join turno_oferecido o on o.id = av.turno_oferecido_id and o.tenant_id = av.tenant_id
            join escala_alocacao e on e.id = o.escala_alocacao_id and e.tenant_id = o.tenant_id
            join turno t on t.id = e.turno_id and t.tenant_id = e.tenant_id
           where av.id = ${p.avisoId}::uuid and av.tenant_id = ${p.tenantId}::uuid
             and av.colaborador_id = ${p.colaboradorId}::uuid`),
      );
      if (!a) return { estado: 'nao_achou' as const, resposta: null, turno: null, frase: null };
      const turno = { data: String(a.data), inicio: String(a.inicio), fim: String(a.fim) };
      if (a.resposta)
        return { estado: 'ja_respondida' as const, resposta: a.resposta, turno, frase: fraseDaResposta(a.resposta, turno) };
      // O dia da LOJA (V46): o turno de ontem não recebe mais resposta.
      const hoje = await dataDaLoja(tx, p.tenantId, a.unidade_id);
      if (a.em_aberto !== true || turno.data < hoje)
        return { estado: 'encerrada' as const, resposta: null, turno, frase: FRASE_OFERTA_ENCERRADA };
      const [g] = linhas(
        await tx.execute(sql`
          update turno_oferecido_aviso
             set resposta = ${p.resposta}, respondido_em = clock_timestamp(), respondido_por = ${p.origem}
           where id = ${p.avisoId}::uuid and tenant_id = ${p.tenantId}::uuid
             and colaborador_id = ${p.colaboradorId}::uuid and resposta is null
          returning turno_oferecido_id::text as turno_oferecido_id`),
      );
      if (!g) {
        // O outro toque gravou antes (a gravação esperou a dele e não achou mais `resposta is null`): vale a 1ª.
        const [x] = linhas(
          await tx.execute(sql`
            select resposta from turno_oferecido_aviso
             where id = ${p.avisoId}::uuid and tenant_id = ${p.tenantId}::uuid`),
        );
        const primeira = (x?.resposta ?? null) as RespostaDaOferta | null;
        return { estado: 'ja_respondida' as const, resposta: primeira, turno, frase: primeira ? fraseDaResposta(primeira, turno) : null };
      }
      await tx.execute(sql`
        update turno_oferecido
           set ${p.resposta === 'posso' ? sql`pode = pode + 1` : sql`nao_pode = nao_pode + 1`}
         where id = ${g.turno_oferecido_id}::uuid and tenant_id = ${p.tenantId}::uuid`);
      return { estado: 'anotada' as const, resposta: p.resposta, turno, frase: fraseDaResposta(p.resposta, turno) };
    }),
  );
}
