import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { misterAutorizacoesLigado } from '../../../common/mister-autorizacoes';
import type { DrizzleDB } from '../../../db/drizzle.module';
import { plural } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import { comoEsta } from '../mister-avisos-fiscal';
import { naHoraDeAvisar } from '../mister-avisos-saude';
import type { Situacao } from '../mister-avisos.regras';
import { avisosVistos, type VistoDaEmpresa } from '../mister-fiscal-avisos.service';
import type { EscopoDoMister } from '../mister-ferramentas.service';
import { lerAjustes } from './ajustes';
import { CATALOGO, ehTipo, lojasDitas, type Tipo } from './catalogo';
import { linhas, listaPg, semOsDados, semTabela } from './comum';
import { CAIU_SOZINHA, type Fim } from './contas';
import { situacoesDasPerguntas } from './perguntas.leitura';
import { porqueParou } from './tela';

// O que as autorizações levam para fora da tela delas: o aviso de que uma parou sozinha, as perguntas (`perguntas.leitura.ts`) e a linha do resumo do
// dia. Só leitura. O que não deu para ler agora fica como está: não fecha nem lembra (V37).

const logger = new Logger('MisterAvisos');
/** Passou uma semana e ninguém a quis de volta: o aviso sai, e a tela continua mostrando. */
const DIAS_AVISANDO = 7;

export async function situacoesDasAutorizacoes(db: DrizzleDB, soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
  if (!misterAutorizacoesLigado()) return []; // desligado: o que estava aberto fecha calado
  const paradas = await asQuePararam(db, soEmpresas, agora);
  try {
    return [...paradas, ...(await situacoesDasPerguntas(db, soEmpresas, agora))];
  } catch (e) {
    if (!semTabela(e)) logger.warn(`o que as autorizações perguntam não foi lido nesta volta: ${semOsDados(e)}`);
    return paradas;
  }
}

async function asQuePararam(db: DrizzleDB, soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
  let vistos: VistoDaEmpresa[] = [];
  try {
    vistos = await avisosVistos(db, ['autorizacao_parou'], soEmpresas);
    const paradas = linhas(
      await db.execute(sql`
        select a.id::text as id, a.tenant_id::text as "tenantId", a.tipo, a.fim, l.nomes, l.uma::text as "unidadeId", l.fuso, l.quantas
          from mister_autorizacao a
          join empresa e on e.id = a.tenant_id and e.deleted_at is null
          cross join lateral (
            select array_agg(u.nome order by u.nome, u.id) as nomes, (array_agg(u.id order by u.nome, u.id))[1] as uma, (array_agg(u.timezone order by u.nome, u.id))[1] as fuso, count(*)::int as quantas
              from unidade u where u.tenant_id = a.tenant_id and u.id = any(a.lojas) and u.deleted_at is null) l
         where a.fim = any(${listaPg(CAIU_SOZINHA)}::text[]) and a.fim_em > now() - make_interval(days => ${DIAS_AVISANDO}::int) and l.quantas > 0
           ${soEmpresas?.length ? sql`and a.tenant_id = any(${listaPg(soEmpresas)}::uuid[])` : sql``}
           -- Voltou, ou alguém deu outra no lugar.
           and not exists (select 1 from mister_autorizacao n where n.tenant_id = a.tenant_id and n.tipo = a.tipo and n.assinada_em > a.fim_em and n.lojas && a.lojas)
         order by a.tenant_id, a.fim_em, a.id limit 500`),
    );
    return paradas.flatMap((p) => {
      const chave = `autorizacao:${p.id}`;
      if (!ehTipo(p.tipo)) return [];
      // De madrugada nada se abre: a que parou à noite fala de manhã. O que já está aberto continua.
      if (!vistos.some((v) => v.tenantId === p.tenantId && v.aberto && v.chave === chave) && !naHoraDeAvisar(agora, p.fuso ?? null)) return [];
      return [{
        tenantId: p.tenantId, unidadeId: p.quantas === 1 ? p.unidadeId : null, tipo: 'autorizacao_parou', chave,
        titulo: `Uma autorização parou: ${CATALOGO[p.tipo as Tipo].nome}, ${lojasDitas((p.nomes as string[]).map((nome) => ({ id: nome, nome })))}`,
        detalhe: `Ela parou sozinha, ${porqueParou(p.fim as Fim, p.tipo)}. Daqui para a frente, eu pergunto toda vez.\n\nPara ela voltar, só com o seu PIN, em Mister › Autorizações.`,
        dados: { marco: chave, soPresidente: true, semResolvido: true, autorizacaoId: p.id },
      } satisfies Situacao];
    });
  } catch (e) {
    if (semTabela(e)) return []; // o banco sem a 651 ainda
    logger.warn(`as autorizações que pararam: não li nesta volta — ${semOsDados(e)}`);
    return vistos.filter((v) => v.aberto).map((v) => comoEsta(v.tenantId, v));
  }
}

const FIZ: Readonly<Record<Tipo, (n: number) => string>> = {
  religar: (n) => `religuei ${plural(n, 'produto', 'produtos')}`,
  plano: (n) => (n === 1 ? 'pedi o próximo plano de postagens' : `pedi ${n} planos de postagens`),
  impressao: (n) => `reiniciei a impressão ${plural(n, 'vez', 'vezes')}`,
  teste: (n) => `mandei ${plural(n, 'via de teste', 'vias de teste')}`,
  nota: (n) => `perguntei ${plural(n, 'vez', 'vezes')} à SEFAZ`,
  boleto: (n) => `anotei ${plural(n, 'boleto', 'boletos')} nas contas a pagar`,
  de_fora: (n) => `chamei o entregador de fora ${plural(n, 'vez', 'vezes')}`,
};
/** "Sem perguntar, com a autorização assinada: reiniciei a impressão 2 vezes e religuei 1 produto. 1 não deu certo." */
export function linhaDoResumo(quantas: ReadonlyArray<{ tipo: Tipo; feitas: number; falhas: number; semResposta: number }>): string | null {
  const feito = quantas.filter((q) => q.feitas > 0).map((q) => FIZ[q.tipo](q.feitas));
  const soma = (k: 'falhas' | 'semResposta') => quantas.reduce((n, q) => n + q[k], 0);
  const ditos = [
    ...(feito.length ? [`${feito.length === 1 ? feito[0] : `${feito.slice(0, -1).join(', ')} e ${feito[feito.length - 1]}`}.`] : []),
    ...(soma('falhas') ? [`${plural(soma('falhas'), 'tentativa não deu', 'tentativas não deram')} certo.`] : []),
    ...(soma('semResposta') ? [`${plural(soma('semResposta'), 'ficou', 'ficaram')} sem confirmação.`] : []),
  ];
  return ditos.length ? `Sem perguntar, com a autorização assinada: ${ditos.join(' ')}` : null;
}

/** O que a frase fez nas lojas da pessoa no dia do resumo. A empresa que escolheu "só na hora" não tem a linha, e o gerente não lê as que são só do presidente. */
export async function doDiaNoResumo(db: DrizzleDB, e: Pick<EscopoDoMister, 'tenantId' | 'lojas' | 'nivel'>, dia: string): Promise<string | null> {
  if (!misterAutorizacoesLigado() || !e.lojas.length || (await lerAjustes(db, e.tenantId)).contar === 'hora') return null;
  const r = linhas(
    await db.execute(sql`
      select tipo, count(*) filter (where situacao = 'feito')::int as feitas, count(*) filter (where situacao = 'falhou')::int as falhas,
             count(*) filter (where situacao = 'sem_resposta')::int as "semResposta"
        from mister_autorizacao_uso
       where tenant_id = ${e.tenantId}::uuid and dia = ${dia}::date and unidade_id = any(${listaPg(e.lojas.map((l) => l.id))}::uuid[])
       group by tipo order by min(ordem)`),
  );
  return linhaDoResumo(r.filter((l) => ehTipo(l.tipo) && (e.nivel === 'presidente' || !CATALOGO[l.tipo].soPresidente)) as any);
}
