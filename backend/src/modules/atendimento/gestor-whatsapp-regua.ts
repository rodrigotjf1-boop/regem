import { sql, type SQL } from 'drizzle-orm';
import { paraOResponsavelSql } from '../cardapio/assuntos-do-atendente';
import { NIVEIS_DO_GESTOR_WA, TIPOS_DE_DECISAO } from './gestor-whatsapp';
import { inicioDoCasoSql, recadoAtivoSql } from './horario-da-equipe';

// QUANDO UM CASO PEDE UM GESTOR — a régua, num lugar só (PV2c). Quem a usa: a rotina que escolhe os avisos (`gestor-whatsapp.service.ts`) e a
// leitura que o Mister faz pelo mesmo serviço (`casosQuePedemGestor`). Os dois caminhos fazem a mesma pergunta; nenhum tem conta própria.
//
// Os apelidos da consulta: `ch` é o caso, `t` o tipo e o nível do aviso (`SQL_DO_TIPO_DO_AVISO`), `c` a pessoa.

/** Decisão aberta há mais que isto não vai (ligar o ajuste não manda o atrasado do dia). */
export const DECISAO_ATE_HORAS = 2;
/** O "ninguém pegou" que escalou há mais que isto não vai. */
export const NINGUEM_PEGOU_ATE_MIN = 30;

const niveis = sql.join(NIVEIS_DO_GESTOR_WA.map((n) => sql`${n}`), sql`, `);
const tiposDeDecisao = sql.join(TIPOS_DE_DECISAO.map((t) => sql`${t}`), sql`, `);

/** O tipo do aviso (`t.tipo`) e, no "ninguém pegou", o nível da triagem (`t.nivel`, mig 538): um aviso por nível, e o caso que sobe avisa de novo. */
export const SQL_DO_TIPO_DO_AVISO = sql`
            cross join lateral (
              select case when ch.tipo in (${tiposDeDecisao}) then 'decisao' else 'ninguem_pegou' end as tipo,
                     case when ch.tipo in (${tiposDeDecisao}) then null::smallint
                          when (ch.detalhe -> 'escalado' ->> 'nivel') ~ '^[1-5]$' then (ch.detalhe -> 'escalado' ->> 'nivel')::smallint
                     end as nivel) t`;

/** O caso ainda espera: aberto, sem decisão, dentro do prazo da plataforma e, no "ninguém pegou", sem dono e sem "Aguardando". */
export const SQL_DO_CASO_QUE_ESPERA = sql`(ch.status = 'aberto' and ch.decisao is null
             and case t.tipo when 'decisao' then (ch.prazo_em is null or ch.prazo_em > now())
                             else (ch.responsavel_id is null and ch.aguardando_desde is null) end)`;

/**
 * O caso pede um gestor AGORA? `decisoes` e `semDono`: o que liga cada tipo para quem pergunta (as colunas da loja, ou sempre). `vez`: a ordem de
 * quem é chamado no "passei mal", que só existe quando a pergunta é sobre uma pessoa.
 */
export function sqlOCasoPedeUmGestor(o: { decisoes: SQL; semDono: SQL; vez?: SQL }): SQL {
  return sql`${SQL_DO_CASO_QUE_ESPERA}
             and (ch.unidade_id is null
                  or exists (select 1 from unidade u where u.id = ch.unidade_id and u.tenant_id = ch.tenant_id and u.deleted_at is null))
             -- HORÁRIO DA EQUIPE (mig 379): fora do horário ninguém é avisado — o recado que espera a abertura não gera aviso
             -- (o "ninguém pegou" já não teria a marca; a decisão sem prazo, como um cancelamento, também não sai). A
             -- disputa e a 99 têm prazo e nunca nascem como recado. Depois da abertura, a decisão conta da volta da equipe.
             and not ${recadoAtivoSql('ch')}
             -- ASSUNTOS QUE NÃO SÃO PEDIDO (mig 381): o recado para o responsável nunca avisa (não é decisão nem fila).
             and not ${paraOResponsavelSql('ch')}
             and (
                  (t.tipo = 'decisao' and ${o.decisoes}
                     and ${inicioDoCasoSql('ch')} > now() - make_interval(hours => ${DECISAO_ATE_HORAS}))
               or (t.tipo = 'ninguem_pegou' and ${o.semDono}
                     and ch.detalhe -> 'escalado' ->> 'em' is not null
                     and (ch.detalhe -> 'escalado' ->> 'em')::timestamptz > now() - make_interval(mins => ${NINGUEM_PEGOU_ATE_MIN})
                     ${o.vez ?? sql``})
             )`;
}

/** Este gestor recebe este caso? Presidente, de todas as lojas; gerente, da dele (ou sem loja). `categoria` é o nível de agora. */
export const sqlOGestorRecebeOCaso = (categoria: SQL): SQL => sql`(${categoria} in (${niveis})
             and (${categoria} = 'presidente' or c.unidade_id is null or ch.unidade_id is null or c.unidade_id = ch.unidade_id))`;
