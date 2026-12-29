import { sql } from 'drizzle-orm';
import { fusoValido } from '../../common/dia-util';
import { diaInteiro } from '../cozinha/cozinha-textos';
import type { LinhaDela } from '../saude-trabalho/o-que-e-dela';
import { linhas, type Executor } from './alimentos.comum';
import { horasDitas } from './equipe-contas';
import { ehPeca, nomeDaPeca } from './procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A COZINHA TEM DE UMA PESSOA, em frases ditas a ela: vai na cópia dos dados que ela mesma pede (`dados-da-loja/copia-da-equipe.ts`), ao
// lado do que a Saúde e segurança tem. O curso desfeito não valeu, e o nome de quem anotou e de quem mandou é de outra pessoa: não vai.

export interface OQueACozinhaTemDela {
  /** Entram junto dos treinos. */
  cursos: LinhaDela[];
  /** Os dias em que ela não mexeu com a comida. Só o dia: o motivo não existe em lugar nenhum. */
  fora: LinhaDela[];
  mandados: LinhaDela[];
}

export async function lerDaCozinha(ex: Executor, tenantId: string, colaboradorId: string, fuso: string | null): Promise<OQueACozinhaTemDela> {
  const [t, z] = [sql`${tenantId}::uuid`, fusoValido(fuso)];
  const dela = sql`x.tenant_id = ${t} and x.colaborador_id = ${colaboradorId}::uuid`;
  const ler = async (consulta: ReturnType<typeof sql>): Promise<any[]> => linhas(await ex.execute(consulta));

  const cursos = await ler(sql`
    select to_char(x.dia, 'YYYY-MM-DD') as dia, x.horas::float8 as horas, x.certificado, x.escola from sst_curso x where ${dela} and x.desfeito_em is null order by x.dia, x.ordem`);
  const fora = await ler(sql`
    select to_char(x.dia, 'YYYY-MM-DD') as dia, to_char(max(x.voltou_em) at time zone ${z}, 'HH24:MI') as voltou, bool_or(x.voltou_em is null) as aberto
      from alimentos_fora_da_comida x where ${dela} group by x.dia order by x.dia`);
  const mandados = await ler(sql`
    select to_char(x.mandado_em at time zone ${z}, 'YYYY-MM-DD') as dia, x.o_que as peca, x.versao, to_char(x.prazo, 'YYYY-MM-DD') as prazo, a.regra
      from alimentos_mandado x left join alimentos_assinatura a on a.tenant_id = x.tenant_id and a.unidade_id = x.unidade_id and a.peca = x.o_que and a.versao = x.versao
     where ${dela} order by x.ordem`);

  return {
    cursos: cursos.map((x) => ({
      forte: diaInteiro(x.dia), texto: `Curso de manipulação de alimentos, ${horasDitas(Number(x.horas))}. ${x.certificado ? 'Com' : 'Sem'} o certificado${x.escola ? `, ${x.escola}` : ''}.`,
    })),
    fora: fora.map((x) => ({ forte: diaInteiro(x.dia), texto: `Fora da comida neste dia${x.voltou && !x.aberto ? `, até as ${x.voltou}` : ''}. O Regem não guarda o motivo.` })),
    mandados: mandados.map((x) => ({
      forte: diaInteiro(x.dia),
      texto: ehPeca(x.peca) ? `Para ler: ${nomeDaPeca(x.peca, x.regra === 'sp' ? 'sp' : 'br')}, versão ${x.versao}.` : `O curso${x.prazo ? `, para terminar até ${diaInteiro(x.prazo)}` : ''}.`,
    })),
  };
}
