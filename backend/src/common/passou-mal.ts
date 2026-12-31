import { sql, type SQL } from 'drizzle-orm';
import { ehServidorLocal } from './modo';
import { segurancaDosAlimentosDisponivel } from './seguranca-dos-alimentos';
import { sqlChaveTelefone, sqlDigitosTelefone } from './telefone-chave';
import type { CodigoDoSinal } from './triagem';

// O CASO DO CLIENTE QUE PASSOU MAL (fase S4 da "Segurança dos alimentos", SA-12), para quem não é do módulo dela: como se reconhece, quem é
// chamado primeiro no WhatsApp e o que as limpezas por prazo não podem levar enquanto ele está aberto.
//
// Quem reconhece a fala, abre o caso e sai da conversa é o atendente, como sempre (`atendimento/fala-delicada.ts`). Nada disso muda aqui.

/** O sinal da triagem que abre o painel "passei mal" no caso do Atendimento. */
export const SINAL_DO_PAINEL: CodigoDoSinal = 'passou_mal';

/**
 * O caso tem o sinal? A coluna `atendimento_chamado.sinais` guarda OBJETOS (`{ codigo, nivel, texto, em }`, ver `common/triagem.ts`),
 * nunca uma lista de textos: a conferência é pelo `codigo` dentro do objeto. É a mesma em toda leitura.
 */
export const sqlTemOSinal = (sinais: SQL): SQL => sql`coalesce(${sinais} @> ${JSON.stringify([{ codigo: SINAL_DO_PAINEL }])}::jsonb, false)`;

// ─── Quem é chamado ──────────────────────────────────────────────────────────

/** O ajuste "Quem é chamado", de Configurações › Cozinha e alimentos. */
export const QUEM_CHAMA = ['gerente', 'presidente', 'os_dois'] as const;
export type QuemChama = (typeof QUEM_CHAMA)[number];
/** Sem ninguém pegar o caso neste tempo, chama o seguinte. */
export const MINUTOS_ATE_O_SEGUINTE = 5;

/**
 * No aviso "ninguém pegou" de um "passei mal", é a vez deste gestor? Primeiro a categoria do ajuste da loja; a outra, cinco minutos depois sem
 * ninguém pegar, ou na mesma hora quando não há ninguém da primeira com o WhatsApp ligado. É o MESMO aviso da triagem, sem um segundo igual: a
 * conta só diz a hora de cada um. Com a peça desligada não acrescenta nada à consulta.
 *
 * Os apelidos são os da consulta do `GestorWhatsappService`: `ch` é o caso, `categoria` é a de quem receberia.
 *
 * `mister` (PV2c): a empresa que recebe estes avisos também pelo Mister. Quem só tem o Mister conta como alguém da primeira categoria, e o número
 * da loja só conta com o ajuste dela ligado.
 */
export function sqlEAVezDesteGestor(categoria: SQL, mister?: { aLojaAvisa: SQL; oMisterAvisa: (nivel: SQL) => SQL }): SQL {
  if (!segurancaDosAlimentosDisponivel()) return sql``;
  const aLoja = sql`coalesce(ch.unidade_id, (select case when count(*) = 1 then (array_agg(u1.id))[1] end from unidade u1 where u1.tenant_id = ch.tenant_id and u1.deleted_at is null))`;
  const primeiro = sql`coalesce((select cfg.quem_chama from alimentos_config cfg where cfg.tenant_id = ch.tenant_id and cfg.unidade_id = ${aLoja}), 'gerente')`;
  const alguemLigado = (tabela: 'gestor_whatsapp' | 'mister_vinculo', mais: SQL): SQL => sql`exists (
              select 1 from ${sql.raw(tabela)} g1
                join colaborador c1 on c1.id = g1.colaborador_id and c1.deleted_at is null and c1.status = 'ativo'
                left join funcao f1 on f1.id = c1.funcao_id
                left join perfil_acesso p1 on p1.id = c1.perfil_acesso_id
               where g1.tenant_id = ch.tenant_id and g1.ligado_em is not null and g1.telefone is not null and g1.pausado_em is null
                 and coalesce(p1.nivel, f1.categoria::text) = ${primeiro}
                 and (${primeiro} = 'presidente' or c1.unidade_id is null or ch.unidade_id is null or c1.unidade_id = ch.unidade_id)${mais})`;
  const alguemDaPrimeira = mister
    ? sql`(${alguemLigado('gestor_whatsapp', sql` and ${mister.aLojaAvisa}`)} or ${alguemLigado('mister_vinculo', sql` and ${mister.oMisterAvisa(primeiro)}`)})`
    : alguemLigado('gestor_whatsapp', sql``);
  return sql`
    and (not ${sqlTemOSinal(sql`ch.sinais`)}
         or ${primeiro} in ('os_dois', ${categoria})
         or (ch.detalhe -> 'escalado' ->> 'em')::timestamptz <= now() - make_interval(mins => ${MINUTOS_ATE_O_SEGUINTE})
         or not ${alguemDaPrimeira})`;
}

// ─── O que fica enquanto o caso está aberto ──────────────────────────────────

/** O pedido vem até três dias antes de a pessoa escrever; o caso continua a receber coisa no dia seguinte. */
const DIAS_ANTES = 4;
const DIAS_DEPOIS = 1;
/** Da conversa fica o que a pessoa escreveu na semana do caso em diante. */
const DIAS_DA_CONVERSA = 7;

/**
 * As limpezas por prazo rodam nos dois lados. Na nuvem, com a peça desligada, nada muda. O servidor da loja não conhece a chave: lá o caso
 * aberto protege sempre, porque a foto que mora no disco dele não teria volta.
 */
const protege = (): boolean => ehServidorLocal() || segurancaDosAlimentosDisponivel();
const casoAberto = (tenant: SQL, mais: SQL): SQL => sql`exists (
  select 1 from atendimento_chamado cx where cx.tenant_id = ${tenant} and cx.status = 'aberto' and ${sqlTemOSinal(sql`cx.sinais`)} and ${mais})`;

/** `and not …`: as fotos da loja nos dias do caso (a tarefa, a vistoria, a perda). A de quem não diz a loja também fica. */
export function sqlForaDoCasoAberto(p: { tenant: SQL; loja: SQL; em: SQL }): SQL {
  if (!protege()) return sql``;
  return sql`and not ${casoAberto(
    p.tenant,
    sql`(cx.unidade_id is null or ${p.loja} is null or cx.unidade_id = ${p.loja})
        and ${p.em} >= cx.criado_em - make_interval(days => ${DIAS_ANTES}) and ${p.em} <= cx.criado_em + make_interval(days => ${DIAS_DEPOIS})`,
  )}`;
}

/** `and not …`: a conversa de quem está num caso aberto, pelo telefone. */
export function sqlForaDaConversaDoCaso(p: { tenant: SQL; telefone: SQL; em: SQL }): SQL {
  if (!protege()) return sql``;
  const [dela, doCaso] = [sqlDigitosTelefone(p.telefone), sqlDigitosTelefone(sql`cx.telefone`)];
  return sql`and not ${casoAberto(
    p.tenant,
    sql`${p.em} >= cx.criado_em - make_interval(days => ${DIAS_DA_CONVERSA}) and right(${doCaso}, 8) = right(${dela}, 8) and ${sqlChaveTelefone(sql`cx.telefone`)} = ${sqlChaveTelefone(p.telefone)}`,
  )}`;
}
