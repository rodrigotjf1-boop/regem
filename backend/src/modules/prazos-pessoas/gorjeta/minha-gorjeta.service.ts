import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { idDoAutor } from '../../../common/autor-da-acao';
import { dataNoFuso } from '../../../common/data';
import { gorjetaComanda, gorjetaPedido } from '../../../common/faturamento';
import { comandaDaLojaConta, pedidoDoCanalConta, type RecorteDasVendas } from '../../../common/vendas-que-contam';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { VINCULOS_DE_EMPREGADO } from '../../colaborador/vinculo';
import { horasEscritas } from '../../mister/mister-ponto-do-mes';
import { inteiro, noMes } from '../../pacote-contador/fontes/comum';
import { mesFechado, mesSeguinte, primeiroDiaDoMes, ultimoDiaDoMes } from '../../pacote-contador/pacote.prazos';
import { mesComAno, mesEscrito } from '../../pacote-contador/pacote.textos';
import { lerAjustes, linhas, prazosDasPessoasDisponivel, type Executor } from '../prazos-pessoas.comum';
import { mesDe, MESES_PARA_TRAS } from './gorjeta-na-tela';
import { DA_GERENCIA } from './gorjeta.leitura';
import { DA_EQUIPE } from './taxa-do-mes.leitura';

// MINHA GORJETA, em Meu ponto: a parte da própria pessoa, e só depois de fechado o mês. Quem é ela sai da sessão, nunca do endereço: não há como
// pedir a de outra. Quem ficou de fora da divisão não vê nada, nem o porquê: isso é conversa com a gerência.

/** Com menos gente que isto na divisão, o total menos a minha parte já diria a da colega. */
export const PARA_MOSTRAR_O_TOTAL = 3;

export interface MinhaParte {
  mes: string;
  /** "Novembro de 2026". */
  nome: string;
  loja: string;
  centavos: number;
  /** Quanto a loja teve de taxa, e quanto foi para a equipe. Nulos com menos de três pessoas na divisão. */
  total: number | null;
  equipe: number | null;
  /** "182 h". Nula: a divisão foi por igual. */
  horas: string | null;
  /** "10, da função de garçonete", ou "A divisão foi por igual". */
  pontos: string;
}
export interface MinhaGorjeta {
  /** O mês que acabou, em que ela trabalhou, e a loja ainda não fechou. */
  aberto: { mes: string; nome: string; texto: string } | null;
  /** Do mais novo ao mais velho. */
  meses: MinhaParte[];
}
const NADA: MinhaGorjeta = { aberto: null, meses: [] };

@Injectable()
export class MinhaGorjetaService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Com a frente desligada, com o ajuste desligado ou para o suporte da DMS, nada aparece. */
  async ver(u: AuthUser, agora = new Date()): Promise<MinhaGorjeta> {
    const ela = idDoAutor(u);
    if (!prazosDasPessoasDisponivel() || !ela) return NADA;
    if (!(await lerAjustes(this.db, u.tenantId)).gorjetaPessoaVe) return NADA;
    const hoje = dataNoFuso(agora);
    const meses = await lerMinhasPartes(this.db, u.tenantId, ela, mesSeguinte(mesDe(hoje), -MESES_PARA_TRAS));
    const mes = mesFechado(hoje);
    const espera = !meses.some((m) => m.mes === mes) && (await esperaFechar(this.db, u.tenantId, ela, mes));
    const nome = mesEscrito(mes);
    return { aberto: espera ? { mes, nome: mesComAno(mes), texto: `Ainda não fechou. A sua parte de ${nome} aparece aqui depois que a loja fechar o mês.` } : null, meses };
  }
}

async function lerMinhasPartes(ex: Executor, tenantId: string, ela: string, desde: string): Promise<MinhaParte[]> {
  return linhas(await ex.execute(sql`
    select f.mes, f.forma, f.total, f.dividido, f.pessoas, u.nome as loja, p.centavos, p.minutos, p.pontos, p.funcao
      from gorjeta_parte p
      join gorjeta_fechamento f on f.id = p.fechamento_id and f.tenant_id = p.tenant_id and f.reaberto_em is null
      left join unidade u on u.id = f.unidade_id and u.tenant_id = f.tenant_id
     where p.tenant_id = ${tenantId}::uuid and p.colaborador_id = ${ela}::uuid and p.centavos is not null and f.mes >= ${desde}
     order by f.mes desc, f.fechado_em desc, f.id`)).map((l): MinhaParte => {
    const comTotal = inteiro(l.pessoas) >= PARA_MOSTRAR_O_TOTAL;
    return {
      mes: l.mes, nome: mesComAno(l.mes), loja: String(l.loja ?? 'Loja').trim(), centavos: inteiro(l.centavos),
      total: comTotal ? inteiro(l.total) : null, equipe: comTotal ? inteiro(l.dividido) : null,
      horas: l.minutos === null ? null : horasEscritas(inteiro(l.minutos)),
      pontos: l.pontos === null ? 'A divisão foi por igual' : `${inteiro(l.pontos)}, da função de ${String(l.funcao).toLocaleLowerCase('pt-BR')}`,
    };
  });
}

/** A loja dela já disse a regra, houve taxa no mês, ela trabalhou nele e a função dela entra: falta só fechar. Tudo barato, porque Meu ponto abre muito. */
async function esperaFechar(ex: Executor, tenantId: string, ela: string, mes: string): Promise<boolean> {
  const [c] = linhas(await ex.execute(sql`
    select l.id::text as loja, l.unica
      from colaborador c
      left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
      left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
      join lateral (select u.id, n.unica from unidade u
                     cross join (select count(*) = 1 as unica from unidade x where x.tenant_id = c.tenant_id and x.deleted_at is null) n
                     where u.tenant_id = c.tenant_id and u.deleted_at is null and (u.id = c.unidade_id or (c.unidade_id is null and n.unica))) l on true
      join gorjeta_regra r on r.unidade_id = l.id and r.tenant_id = c.tenant_id and r.forma is not null
      left join gorjeta_funcao g on g.unidade_id = l.id and g.funcao_id = c.funcao_id and g.tenant_id = c.tenant_id
     where c.tenant_id = ${tenantId}::uuid and c.id = ${ela}::uuid and c.deleted_at is null and c.vinculo::text = any(${`{${VINCULOS_DE_EMPREGADO.join(',')}}`}::text[])
       and coalesce(pa.nivel::text, f.categoria::text, 'execucao') <> 'presidente'
       and coalesce(g.entra, coalesce(f.categoria::text, '') <> all(${`{${DA_GERENCIA.join(',')}}`}::text[]))
       and not exists (select 1 from gorjeta_fechamento x where x.tenant_id = c.tenant_id and x.unidade_id = l.id and x.mes = ${mes} and x.reaberto_em is null)
       and (exists (select 1 from ponto_marcacao m where m.tenant_id = c.tenant_id and m.colaborador_id = c.id and ${noMes('m.marcado_em', mes)})
         or exists (select 1 from escala_alocacao ea where ea.tenant_id = c.tenant_id and ea.colaborador_id = c.id and ea.deleted_at is null and ea.status = 'ativa'
                       and ea.data between ${primeiroDiaDoMes(mes)}::date and ${ultimoDiaDoMes(mes)}::date))`));
  if (!c) return false;
  // Na empresa de uma loja só, a venda gravada sem loja também é dela.
  const r: RecorteDasVendas = { tenantId, unidade: c.unica ? null : c.loja, periodo: (coluna) => noMes(coluna, mes) };
  const [t] = linhas(await ex.execute(sql`
    select exists (select 1 from comanda c where ${comandaDaLojaConta(r)} and ${gorjetaComanda('c')} > 0)
        or exists (select 1 from pedido_externo pe where ${pedidoDoCanalConta(r)} and ${DA_EQUIPE} and ${gorjetaPedido('pe')} > 0) as tem`));
  return t?.tem === true;
}
