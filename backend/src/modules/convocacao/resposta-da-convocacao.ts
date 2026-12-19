import { sql } from 'drizzle-orm';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import {
  eventoAceita,
  eventoNaoAceita,
  FRASE_CONVOCACAO_DESMARCADA,
  FRASE_PRAZO_TERMINOU,
  fraseDaRespostaDaConvocacao,
  type RespostaDaConvocacao,
} from './textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A RESPOSTA À CONVOCAÇÃO (frente 3 da contratação, fase 7; mig 589). UMA função para as duas portas — o botão do WhatsApp
// (`resposta-pelo-whatsapp.ts`) e a página do trabalhador (`trabalhador-publico.service.ts`) —, V169. Quem chama já conferiu
// QUEM responde (o telefone do WhatsApp ou o código do link): aqui a convocação só é achada com o id, a empresa e a pessoa
// VIVA juntos, numa instrução (V79/V130) — quem saiu da loja não aceita por porta nenhuma.
//
// Uma transação: a convocação TRAVADA (`for update`), a gravação condicional (`situacao` ainda em aberto e o prazo pela hora do
// BANCO — V144) e, no "Aceito", a alocação da Escala ocupada só se ainda vaga e viva (`colaborador_id is null`, pelo `tx` —
// V136). Sem a alocação (excluída, ou alguém pegou o turno): a convocação fica aceita com o evento "O turno não estava mais em
// aberto na Escala" [confirmar com o dono]. O evento e a auditoria (quem = a pessoa; sem telefone) na mesma transação. A 2ª
// resposta não grava nada e devolve a frase da 1ª (V141); o prazo que passou e o turno desmarcado devolvem a frase deles.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

export type EstadoDaRespostaDaConvocacao = 'anotada' | 'ja_respondida' | 'prazo_passou' | 'desmarcada' | 'nao_achou';

export interface RespostaDaConvocacaoGravada {
  estado: EstadoDaRespostaDaConvocacao;
  /** A situação que vale depois (a que acabou de ser gravada, ou a de antes). */
  situacao: string | null;
  /** O "Aceito" ocupou a alocação da Escala. */
  ocupou: boolean;
  /** A frase que volta à pessoa (nula quando a convocação não é dela). */
  frase: string | null;
}

export async function responderConvocacao(
  db: any,
  p: {
    tenantId: string;
    colaboradorId: string;
    convocacaoId: string;
    resposta: RespostaDaConvocacao;
    origem: 'whatsapp' | 'pagina';
    auditoria?: Pick<AuditoriaService, 'registrarNaTransacao'> | null;
  },
): Promise<RespostaDaConvocacaoGravada> {
  return repetirNoImpasse(() =>
    db.transaction(async (tx: any) => {
      const [c] = linhas(
        await tx.execute(sql`
          select c.id::text as id, c.unidade_id::text as unidade_id, c.escala_alocacao_id::text as alocacao_id, c.situacao,
                 to_char(c.data, 'YYYY-MM-DD') as data, to_char(c.hora_inicio, 'HH24:MI') as inicio,
                 to_char(c.hora_fim, 'HH24:MI') as fim, (c.prazo_resposta_em > now()) as no_prazo,
                 coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome, dp.sexo,
                 (select ad.vt_quer from admissao ad where ad.id = c.admissao_id and ad.tenant_id = c.tenant_id) as vt_quer
            from convocacao c
            join colaborador col on col.id = c.colaborador_id and col.tenant_id = c.tenant_id and col.deleted_at is null
            left join colaborador_dados_pessoais dp on dp.colaborador_id = c.colaborador_id and dp.tenant_id = c.tenant_id
           where c.id = ${p.convocacaoId}::uuid and c.tenant_id = ${p.tenantId}::uuid
             and c.colaborador_id = ${p.colaboradorId}::uuid
           for update of c`),
      );
      if (!c) return { estado: 'nao_achou' as const, situacao: null, ocupou: false, frase: null };
      const turno = { data: String(c.data), inicio: String(c.inicio), fim: String(c.fim), vtQuer: c.vt_quer === true };
      if (c.situacao === 'aceita' || c.situacao === 'nao_aceita')
        return {
          estado: 'ja_respondida' as const,
          situacao: String(c.situacao),
          ocupou: false,
          frase: fraseDaRespostaDaConvocacao(c.situacao === 'aceita' ? 'aceito' : 'nao_aceito', turno),
        };
      if (c.situacao === 'desmarcada')
        return { estado: 'desmarcada' as const, situacao: 'desmarcada', ocupou: false, frase: FRASE_CONVOCACAO_DESMARCADA };
      if (c.situacao === 'sem_resposta' || c.no_prazo !== true)
        return { estado: 'prazo_passou' as const, situacao: 'sem_resposta', ocupou: false, frase: FRASE_PRAZO_TERMINOU };

      const nova = p.resposta === 'aceito' ? 'aceita' : 'nao_aceita';
      const [g] = linhas(
        await tx.execute(sql`
          update convocacao set situacao = ${nova}, respondida_em = clock_timestamp(), respondida_por = ${p.origem}
           where id = ${c.id}::uuid and tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid
             and situacao in ('enviando', 'esperando') and prazo_resposta_em > now()
          returning id`),
      );
      // A linha está travada desde a leitura: sem gravação, só o relógio do banco passou do prazo entre as duas instruções.
      if (!g) return { estado: 'prazo_passou' as const, situacao: 'sem_resposta', ocupou: false, frase: FRASE_PRAZO_TERMINOU };

      let ocupou = false;
      // O "Não aceito" com o turno que não está mais em aberto (excluído da Escala, ou com outra pessoa): o histórico não diz
      // que ele "volta a ficar em aberto".
      let turnoEmAberto = false;
      if (nova === 'aceita' && c.alocacao_id) {
        const [a] = linhas(
          await tx.execute(sql`
            update escala_alocacao set colaborador_id = ${p.colaboradorId}::uuid, updated_at = now()
             where id = ${c.alocacao_id}::uuid and tenant_id = ${p.tenantId}::uuid
               and colaborador_id is null and deleted_at is null and status = 'ativa'
            returning id`),
        );
        ocupou = !!a;
      } else if (nova === 'nao_aceita' && c.alocacao_id) {
        const [a] = linhas(
          await tx.execute(sql`
            select 1 as ok from escala_alocacao
             where id = ${c.alocacao_id}::uuid and tenant_id = ${p.tenantId}::uuid
               and colaborador_id is null and deleted_at is null and status = 'ativa'`),
        );
        turnoEmAberto = !!a;
      }
      await tx.execute(sql`
        insert into convocacao_evento (tenant_id, convocacao_id, tipo, quem, quem_nome, detalhe)
        values (${p.tenantId}::uuid, ${c.id}::uuid, ${nova}, ${p.colaboradorId}::uuid, ${String(c.nome ?? '').trim() || null},
                ${nova === 'aceita' ? eventoAceita(p.origem, c.nome, c.sexo, ocupou) : eventoNaoAceita(p.origem, turnoEmAberto)})`);
      if (p.auditoria)
        await p.auditoria.registrarNaTransacao(tx, {
          tenantId: p.tenantId,
          unidadeId: c.unidade_id ?? null,
          atorId: p.colaboradorId,
          atorPerfil: null,
          atorTipo: 'colaborador',
          tipo: 'pessoas',
          acao: 'convocacao.responder',
          entidadeTipo: 'convocacao',
          entidadeId: String(c.id),
          detalhe: { resposta: p.resposta, data: turno.data, ocupouOTurno: nova === 'aceita' ? ocupou : undefined },
          origem: p.origem,
        });
      return { estado: 'anotada' as const, situacao: nova, ocupou, frase: fraseDaRespostaDaConvocacao(p.resposta, turno) };
    }),
  );
}
