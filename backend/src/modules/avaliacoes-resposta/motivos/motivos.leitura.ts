import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import { avisosLigados, regraQueVale } from '../../mister/mister-avisos.regras';
import { pessoaVale } from '../../mister/mister-vinculo.service';
import { diaDe, emMs, linhas, type Executor } from '../avaliacoes.comum';
import type { Lida } from '../avaliacoes.leitura';
import { motivosRepetidos } from '../avaliacoes.regras';
import { NOME_DO_MOTIVO } from '../motivo-da-nota';
import { primeiroNome } from '../problemas/problemas.textos';
import { textosDoMotivo } from '../textos-da-avaliacao';
import { chaveDoMotivo, comoVamosSaber, DIAS_PARA_OLHAR, estadoDoMotivo, type Decidido, type EstadoDoMotivo, type MotivoComIdeia } from './motivos.regras';

/** Até quando uma decisão antiga ainda diz algo: passou disso, o motivo que voltar é outro. */
export const DIAS_DA_DECISAO = 30;

/** A última decisão de cada motivo em cada loja. */
export async function lerDecisoes(ex: Executor, tenantId: string, hoje: string): Promise<Map<string, Decidido>> {
  const l = linhas(await ex.execute(sql`
    select distinct on (unidade_id, motivo) id::text as id, unidade_id::text as "lojaId", motivo, decisao, dia::text as dia, olhar_ate::text as "olharAte", ${emMs(sql`em`)} as "emMs", por_nome as por, recado
      from avaliacao_motivo_decisao where tenant_id = ${tenantId}::uuid and dia >= ${somarDias(hoje, -DIAS_DA_DECISAO)}::date
     order by unidade_id, motivo, em desc, id desc`)) as Decidido[];
  return new Map(l.map((d) => [chaveDoMotivo(d), { ...d, emMs: Number(d.emMs) }]));
}

export interface MotivoNaTela {
  motivo: MotivoComIdeia;
  nome: string;
  lojaId: string | null;
  loja: string | null;
  notas: number;
  titulo: string;
  texto: string;
  podeSer: string;
  ideia: string;
  comoSaber: string;
  estado: EstadoDoMotivo;
  decidido: Pick<Decidido, 'id' | 'decisao' | 'dia' | 'olharAte' | 'por' | 'recado'> | null;
  pedidos: { id: string; lugar: Lida['lugar']; pedido: string | null; dia: string; hora: string; espera: number | null }[];
}

/** O mesmo motivo repetido, com o que já se decidiu dele. A nota do Google fica de fora: a regra dele não deixa somar com a dos outros lugares. */
export function osMotivos(todas: readonly Lida[], decisoes: ReadonlyMap<string, Decidido>, agora: number): MotivoNaTela[] {
  const porId = new Map(todas.map((a) => [a.id, a]));
  const hoje = diaDe(agora, null);
  return motivosRepetidos(todas.filter((a) => a.lugar !== 'google'), hoje).map((m) => {
    const notas = m.ids.map((id) => porId.get(id)!).sort((x, y) => y.emMs - x.emMs || (x.id < y.id ? -1 : 1));
    const d = decisoes.get(chaveDoMotivo(m));
    const estado = estadoDoMotivo(d, notas.map((a) => a.emMs), hoje);
    return {
      motivo: m.motivo as MotivoComIdeia, nome: NOME_DO_MOTIVO[m.motivo], lojaId: m.lojaId, loja: m.loja, notas: m.notas, ...textosDoMotivo(m),
      comoSaber: comoVamosSaber(m.loja, d && estado === 'olhando' ? d.olharAte : somarDias(hoje, DIAS_PARA_OLHAR)), estado,
      decidido: d && estado !== 'pede' ? { id: d.id, decisao: d.decisao, dia: d.dia, olharAte: d.olharAte, por: d.por, recado: d.recado } : null,
      pedidos: notas.map((a) => ({ id: a.id, lugar: a.lugar, pedido: a.pedido, dia: a.dia, hora: a.hora, espera: a.espera })),
    };
  });
}

/** Quem cuida de cada loja e recebe o recado do Mister (com o módulo dele ligado): o primeiro nome de cada gerente. Sem ninguém, a loja não aparece. */
export async function quemRecebeORecado(ex: Executor, tenantId: string): Promise<Map<string, { id: string; nome: string }[]>> {
  const por = new Map<string, { id: string; nome: string }[]>();
  if (!avisosLigados()) return por;
  try {
    const l = linhas(await ex.execute(sql`
      select c.id::text as id, c.nome, c.unidade_id::text as "lojaId", r.ligado, r.destinos
        from mister_vinculo g
        join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
        left join funcao f on f.id = c.funcao_id
        left join perfil_acesso p on p.id = c.perfil_acesso_id
        join empresa emp on emp.id = g.tenant_id
        left join mister_aviso_regra r on r.tenant_id = g.tenant_id and r.tipo = 'avaliacao_motivo'
       where g.tenant_id = ${tenantId}::uuid and g.ligado_em is not null and g.telefone is not null and g.pausado_em is null and c.unidade_id is not null
         and coalesce(p.nivel, f.categoria::text) = 'gerente' and ${pessoaVale()}
       order by g.ligado_em, c.id`));
    if (!l.length) return por;
    const regra = regraQueVale('avaliacao_motivo', l[0].destinos ? { ligado: l[0].ligado, destinos: l[0].destinos } : null);
    if (!regra.ligado || !regra.destinos.includes('gerente')) return por;
    for (const x of l) por.set(x.lojaId, [...(por.get(x.lojaId) ?? []), { id: x.id, nome: primeiroNome(x.nome) || 'a gerência' }]);
    return por;
  } catch (e) {
    const codigo = (e as { code?: string; cause?: { code?: string } } | null)?.code ?? (e as { cause?: { code?: string } } | null)?.cause?.code;
    if (codigo === '42P01') return por; // o banco sem o Mister
    throw e;
  }
}
