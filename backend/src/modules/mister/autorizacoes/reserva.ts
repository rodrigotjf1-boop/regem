import { randomUUID } from 'crypto';
import { sql } from 'drizzle-orm';
import { aindaPrecisaDoDeFora, type DoPedidoDeFora } from '../../entregador-de-fora/para-a-frase';
import type { ModuloService } from '../../modulo/modulo.service';
import { pessoaVale } from '../mister-vinculo.service';
import { CATALOGO, type Tipo } from './catalogo';
import { hojeNa, linhas, listaPg, lojasDaEmpresa, turnosAbertos, type Executor, type Loja } from './comum';
import { aindaVale, cabeNoLimite, caiPelosUsos, esperaResposta, estaViva } from './contas';
import { fatosDe, type Fato } from './fatos';
import { lerAutorizacoes, lerUsos, lojasDela, type Autorizacao } from './leitura';
import { lojasLigadas } from './ligacao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONFERÊNCIA NA HORA DE USAR (AG12, fase SQ1; SQ-4), dentro da transação que guarda o lugar no limite. Tudo é lido de novo, com a linha da
// autorização travada: ela vale nesta loja, quem assinou ainda é presidente da empresa, o módulo e a ligação estão de pé, o fato continua
// verdadeiro no registro, e o limite cabe. Falhou uma, nada é guardado: o Mister pergunta, como sempre perguntou.

/** Entre guardar o lugar e o efeito sair não passa disto: depois, o fato pode já ser outro. */
export const RESERVA_MAX_MIN = 10;

export type Impede = 'parou' | 'venceu' | 'loja' | 'porta' | 'acesso' | 'modulo' | 'ligacao';
/** O que se diz do uso que guardou o lugar e não saiu. */
export const NADA_SAIU: Readonly<Record<Impede | 'demorou' | 'desligado' | 'fechado' | 'parado', string>> = {
  parou: 'A autorização foi parada antes. Nada foi feito.',
  venceu: 'A autorização acabou antes. Nada foi feito.',
  loja: 'A autorização não vale mais nesta loja. Nada foi feito.',
  porta: 'O que esta ação faz mudou no Regem. Nada foi feito: assine de novo.',
  acesso: 'Quem assinou não é mais presidente. Nada foi feito.',
  modulo: 'O Mister está desligado nesta loja. Nada foi feito.',
  ligacao: 'A ligação de que isto depende caiu. Nada foi feito.',
  demorou: 'Passou tempo demais entre a conferência e a ação. Nada foi feito.',
  desligado: 'O Mister está desligado agora. Nada foi feito.',
  parado: 'O Mister está parado. Nada foi feito.',
  fechado: 'Este uso já tinha acabado. Nada foi feito.',
};

/** Quem assinou ainda é presidente desta empresa, e ainda alcança estas lojas? Pela régua de sempre do Mister, na mesma transação. */
export async function quemAssinouVale(ex: Executor, tenantId: string, quem: string, lojas: readonly Loja[]): Promise<boolean> {
  const [p] = linhas(
    await ex.execute(sql`
      select coalesce(p.nivel, f.categoria::text) as nivel, c.unidade_id::text as loja
        from colaborador c left join funcao f on f.id = c.funcao_id left join perfil_acesso p on p.id = c.perfil_acesso_id join empresa emp on emp.id = c.tenant_id
       where c.tenant_id = ${tenantId}::uuid and c.id = ${quem}::uuid and ${pessoaVale()}`),
  );
  return p?.nivel === 'presidente' && (!p.loja || lojas.every((l) => p.loja === l.id || l.sozinha));
}

/** O que impede de usar esta autorização nesta loja, agora. null = nada. A mesma conta ao guardar o lugar e logo antes do efeito. */
export async function oQueImpede(tx: any, modulos: Pick<ModuloService, 'ativo'>, tenantId: string, a: Autorizacao | undefined, loja: Loja | undefined, agora: Date): Promise<Impede | null> {
  if (!a) return 'parou';
  if (a.fim) return 'parou';
  if (!loja || !lojasDela(a).some((l) => l.id === loja.id)) return 'loja';
  const turno = (await turnosAbertos(tx, tenantId, [loja])).get(loja.id) ?? null;
  if (!estaViva(a.situacao) || !aindaVale(a.ate, hojeNa(loja, agora), turno)) return 'venceu';
  if (a.porta !== CATALOGO[a.tipo].versao) return 'porta';
  if (!(await quemAssinouVale(tx, tenantId, a.assinadaPor, [loja]))) return 'acesso';
  if (!(await modulos.ativo(tenantId, loja.id, 'mister', tx))) return 'modulo';
  return (await lojasLigadas(a.tipo, tx, tenantId, [loja])).length ? null : 'ligacao';
}

/** O lugar guardado: o que falta é sair. */
export interface Reserva {
  usoId: string;
  autorizacaoId: string;
  tipo: Tipo;
  unidadeId: string;
  oQue: string;
  /** A proposta já autorizada pela frase. O pedido do plano não passa por proposta. */
  propostaId: string | null;
  quem: string;
}
export type NaoReservou = { nao: Impede | 'fato' | 'perguntado' | 'espera' | 'usos' | 'limite' | 'usado' };

/**
 * Guarda o lugar de UM fato no limite, e grava a proposta já autorizada pela frase. Roda dentro da vez da empresa
 * (`naVezDasAutorizacoes`): dois fatos disputando a última vez do dia passam um de cada vez, e o segundo lê o primeiro.
 */
export async function reservar(
  tx: any, modulos: Pick<ModuloService, 'ativo'>, tenantId: string, autorizacaoId: string, visto: Pick<Fato, 'chave' | 'unidadeId'> & Partial<Fato>, agora: Date | null,
): Promise<Reserva | NaoReservou> {
  const quando = agora ?? new Date();
  const todas = await lojasDaEmpresa(tx, tenantId);
  const loja = todas.find((l) => l.id === visto.unidadeId);
  const [a] = await lerAutorizacoes(tx, tenantId, todas, quando, { ids: [autorizacaoId], semFim: true, travar: true });
  const impede = await oQueImpede(tx, modulos, tenantId, a, loja, quando);
  if (impede) return { nao: impede };

  const f = a.tipo === 'de_fora' ? await oDeFora(tx, tenantId, loja!, visto, quando) : (await fatosDe(a.tipo, tx, tenantId, [loja!], agora)).find((x) => x.chave === visto.chave);
  if (!f) return { nao: 'fato' };
  if (await jaPerguntado(tx, tenantId, a, f)) return { nao: 'perguntado' };

  const hoje = hojeNa(loja!, quando);
  const usos = await lerUsos(tx, tenantId, [a.raizId], hoje);
  if (usos.some((u) => u.fato === f.chave)) return { nao: 'usado' };
  if (esperaResposta(usos)) return { nao: 'espera' };
  if (caiPelosUsos(usos.filter((u) => u.autorizacaoId === a.id), hoje)) return { nao: 'usos' };
  if (!cabeNoLimite(a.tipo, a, usos, hoje, Number(f.dados.centavos ?? 0))) return { nao: 'limite' };

  const usoId = randomUUID();
  const [novo] = linhas(
    await tx.execute(sql`
      insert into mister_autorizacao_uso (id, tenant_id, autorizacao_id, raiz_id, tipo, unidade_id, fato, fato_em, dia, o_que, dados)
      values (${usoId}::uuid, ${tenantId}::uuid, ${a.id}::uuid, ${a.raizId}::uuid, ${a.tipo}, ${f.unidadeId}::uuid, ${f.chave}, ${f.em}::timestamptz, ${hoje}::date, ${f.oQue}, ${JSON.stringify(f.dados)}::jsonb)
      on conflict (tenant_id, tipo, fato) do nothing returning id::text as id`),
  );
  if (!novo) return { nao: 'usado' };
  const base = { usoId, autorizacaoId: a.id, tipo: a.tipo, unidadeId: f.unidadeId, oQue: f.oQue, quem: a.assinadaPor };
  const porta = CATALOGO[a.tipo].porta;
  if (porta === 'pedido_de_plano') return { ...base, propostaId: null };
  const [p] = linhas(
    await tx.execute(sql`
      insert into mister_proposta (tenant_id, unidade_id, aviso_id, procedimento, parametros, nivel, situacao, autorizada_por, respondida_em, vence_em)
      values (${tenantId}::uuid, ${f.unidadeId}::uuid, ${usoId}::uuid, ${porta}, ${JSON.stringify({ ...parametrosDe(a.tipo, f, usoId), colaboradorId: a.assinadaPor, autorizacaoId: a.id, usoId })}::jsonb,
              'botao', 'autorizada', ${a.assinadaPor}::uuid, clock_timestamp(), clock_timestamp() + make_interval(mins => ${RESERVA_MAX_MIN}::int))
      returning id::text as id`),
  );
  await tx.execute(sql`update mister_autorizacao_uso set proposta_id = ${p.id}::uuid, updated_at = clock_timestamp() where id = ${usoId}::uuid`);
  return { ...base, propostaId: p.id };
}

/** O fato do entregador de fora chega lido, com o preço que o serviço de entrega deu: aqui nada vai à rede. Confere-se que ele continua de pé. */
const oDeFora = async (tx: Executor, tenantId: string, loja: Loja, visto: Partial<Fato>, agora: Date): Promise<Fato | null> =>
  visto.dados && (await aindaPrecisaDoDeFora(tx, tenantId, loja, visto.dados as unknown as DoPedidoDeFora, agora)) ? (visto as Fato) : null;

/** Os mesmos parâmetros da proposta que a pessoa aprovaria. */
function parametrosDe(tipo: Tipo, f: Fato, usoId: string): Record<string, unknown> {
  const d = f.dados;
  switch (tipo) {
    case 'religar':
      return {
        acao: 'aplicativo_arrumar', titulo: `Religar ${f.oQue}`, linhas: [], nivel: 'presidente',
        ditado: { faz: 'arrumar', oQue: 'arrumar', ids: d.ids, lojaId: f.unidadeId },
      };
    case 'nota':
      return { notaId: d.notaId };
    case 'impressao':
    case 'teste':
      return { servidorId: d.servidorId, impressoraId: d.impressoraId, incidenteId: d.incidenteId };
    case 'de_fora': {
      const { pedidoId, precoId, servico, centavos, numero, quemPediu: q } = d as unknown as DoPedidoDeFora;
      return {
        acao: 'fora_chamar', titulo: `Chamar um entregador de fora para o pedido ${numero}`, linhas: [], lojaId: f.unidadeId, nivel: 'presidente', ditado: { pedidoId, precoId, servico, centavos, numero, pelaFrase: usoId },
        ...(q ? { pedidaPor: q.id, pedidaPorNome: q.nome, resumoDoPedido: q.oQue } : {}),
      };
    }
    case 'plano':
    case 'boleto':
      return {};
  }
}

/**
 * O Mister já perguntou isto a alguém, e a pergunta espera resposta, está sendo feita, ou ouviu "não": é da pessoa. Na impressora, também o
 * que ela já mandou fazer neste mesmo episódio. No entregador de fora, a pergunta é pelo pedido, venha do aviso ou da conversa.
 */
async function jaPerguntado(tx: Executor, tenantId: string, a: Autorizacao, f: Fato): Promise<boolean> {
  if (!f.aviso) return false;
  const daMesma = a.tipo === 'de_fora'
    ? sql`p.procedimento = 'fora_chamar' and p.criada_em > now() - interval '1 day' and p.parametros -> 'ditado' ->> 'pedidoId' = ${f.dados.pedidoId}`
    : f.aviso.ids
    ? sql`p.procedimento = 'aplicativo_arrumar' and p.criada_em > now() - interval '1 day' and (p.parametros -> 'ditado' -> 'ids') ?| ${listaPg(f.aviso.ids)}::text[]`
    : sql`exists (select 1 from mister_aviso v where v.id = p.aviso_id and v.tenant_id = p.tenant_id and v.tipo = ${f.aviso.tipo} and v.chave = ${f.aviso.chave} and v.situacao = 'aberto')`;
  const [r] = linhas(
    await tx.execute(sql`
      select exists (
        select 1 from mister_proposta p
         where p.tenant_id = ${tenantId}::uuid and not p.parametros ? 'autorizacaoId' and ${daMesma}
           and ((p.situacao = 'proposta' and p.vence_em > now()) or p.situacao in ('autorizada', 'executando')
                or (p.situacao = 'recusada' and p.respondida_em > ${a.assinadaEm}::timestamptz)
                or (${a.tipo === 'impressao'} and p.situacao in ('feita', 'nao_deu')))) as ja`),
  );
  return r.ja === true;
}
