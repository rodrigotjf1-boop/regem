import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { EMPRESAS_EM_PARALELO, porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { CLIENTE_DO_LIAME } from '../mister/mister-marketing';
import { aPropostaNoAviso, aVerbaNoAviso, type NoAviso } from './campanhas-na-conversa';
import { asLojasDe, diaDe, emMs, instante, linhas, listaPg, oErro } from './campanhas.comum';
import { PropostasService } from './propostas.service';
import { ResultadosService } from './resultados.service';

// O QUE AS CAMPANHAS TÊM PARA AVISAR AO PRESIDENTE (CV5): a proposta que espera por ele e o anúncio cuja verba acaba antes. Só leitura, sem conhecer as
// regras dos avisos: a hora e para quem vai são delas. Só das empresas com alguém ligado ao Mister.

const MIN = 60_000;
/** A volta dos avisos é de minuto em minuto: a proposta que não pode sair não se conta de novo a cada uma. */
const GUARDA_A_PROPOSTA = 15 * MIN;
/** O Liame manda o resumo uma vez por dia. */
const GUARDA_A_VERBA = 30 * MIN;
const DIAS_DO_RESUMO = 10;

export interface PropostaQueEspera {
  tenantId: string;
  id: string;
  numero: number;
  versao: number;
  lojaId: string | null;
  fuso: string | null;
  /** O dia em que ela sai: depois dele, não há mais o que responder. */
  dia: string;
}
export interface VerbaQueAcaba extends NoAviso {
  tenantId: string;
  lojaId: string;
  fuso: string | null;
  /** O mesmo anúncio, na mesma loja: um aviso só. */
  chave: string;
  link: string | null;
  /** O dia em que ela acaba. */
  dia: string;
}
export interface VerbasLidas {
  verbas: VerbaQueAcaba[];
  /** O que não deu para ler agora: a empresa inteira (`lojaId` nulo) ou a loja do resumo velho demais. O aviso aberto fica como está. */
  naoLidas: { tenantId: string; lojaId: string | null }[];
}

const comAlguemLigado = (empresa: ReturnType<typeof sql>) => sql`exists (select 1 from mister_vinculo g where g.tenant_id = ${empresa} and g.ligado_em is not null and g.telefone is not null)`;

@Injectable()
export class CampanhasParaAvisarService {
  private readonly log = new Logger('CampanhasComTeto');
  private readonly propostasLidas = new Map<string, { ate: number; diz: NoAviso | null }>();
  private readonly verbasLidas = new Map<string, { ate: number; lidas: VerbasLidas }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly propostas: PropostasService,
    private readonly resultados: ResultadosService,
  ) {}

  /** As que esperam o presidente e ainda têm hora de sair. A que ele mesmo escreveu, ele já conhece. */
  async queEsperam(empresas: readonly string[] | null, agora: Date): Promise<PropostaQueEspera[]> {
    return linhas(await this.db.execute(sql`
      select p.tenant_id::text as "tenantId", p.id::text as id, p.numero::int as numero, p.versao::int as versao, p.unidade_id::text as "lojaId", ${emMs(sql`p.sai_em`)} as sai,
             coalesce(u.timezone, (select l.timezone from unidade l where l.tenant_id = p.tenant_id and l.deleted_at is null order by l.nome, l.id limit 1)) as fuso
        from campanha_proposta p
        join campanha_teto t on t.tenant_id = p.tenant_id and t.teto_centavos is not null
        join empresa e on e.id = p.tenant_id and e.deleted_at is null
        left join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id
       where p.situacao = 'esperando' and p.motivo <> 'escrita' and p.sai_em > ${instante(agora.getTime())} and ${comAlguemLigado(sql`p.tenant_id`)}
             ${empresas ? sql`and p.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
       order by p.tenant_id, p.numero`)).map(({ sai, ...p }) => ({ ...p, lojaId: p.lojaId ?? null, fuso: p.fuso ?? null, dia: diaDe(Number(sai), p.fuso ?? null) }));
  }

  /** O que dizer desta, com os números de agora. Nulo: ela não pode sair. */
  async aProposta(p: Pick<PropostaQueEspera, 'tenantId' | 'id' | 'versao'>, agora: Date): Promise<NoAviso | null> {
    const chave = `${p.id}:${p.versao}`;
    const quando = agora.getTime();
    for (const [k, v] of this.propostasLidas) if (v.ate <= quando) this.propostasLidas.delete(k);
    const guardada = this.propostasLidas.get(chave);
    if (guardada) return guardada.diz;
    const u = { tenantId: p.tenantId, categoria: 'presidente' } as AuthUser;
    const [t, a] = [await this.propostas.tela(u, null, quando), await this.propostas.uma(u, null, p.id, quando)];
    const diz = aPropostaNoAviso(a, t);
    this.propostasLidas.set(chave, { ate: quando + GUARDA_A_PROPOSTA, diz });
    return diz;
  }

  /** Os anúncios que o Liame mostrou acabando antes do dia marcado. */
  async asVerbas(empresas: readonly string[] | null, agora: Date): Promise<VerbasLidas> {
    const quando = agora.getTime();
    const chave = empresas ? [...empresas].sort().join(',') : '*';
    const guardadas = this.verbasLidas.get(chave);
    if (guardadas && guardadas.ate > quando) return guardadas.lidas;
    const donos: { tenantId: string }[] = linhas(await this.db.execute(sql`
      select distinct r.tenant_id::text as "tenantId" from marketing_resumo r join empresa e on e.id = r.tenant_id and e.deleted_at is null
       where r.gerado_em > ${instante(quando - DIAS_DO_RESUMO * 1440 * MIN)} and r.cliente = ${CLIENTE_DO_LIAME} and r.tipo in ('semana', 'dia') and ${comAlguemLigado(sql`r.tenant_id`)}
             ${empresas ? sql`and r.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
       order by 1`));
    const lidas: VerbasLidas = { verbas: [], naoLidas: [] };
    await porEmpresaComLimite(donos, EMPRESAS_EM_PARALELO, async ({ tenantId }) => {
      try {
        const dela = await this.daEmpresa(tenantId, quando);
        lidas.verbas.push(...dela.verbas);
        lidas.naoLidas.push(...dela.naoLidas);
      } catch (e) {
        this.log.warn(`a verba dos anúncios não foi lida (empresa ${tenantId.slice(0, 8)}): ${oErro(e)}`);
        lidas.naoLidas.push({ tenantId, lojaId: null });
      }
    });
    this.verbasLidas.clear();
    this.verbasLidas.set(chave, { ate: quando + GUARDA_A_VERBA, lidas });
    return lidas;
  }

  private async daEmpresa(tenantId: string, quando: number): Promise<VerbasLidas> {
    const lojas = await asLojasDe(this.db, { tenantId, categoria: 'presidente' } as AuthUser, null);
    const r = await this.resultados.soOAnuncio(tenantId, lojas, quando);
    if (r.naoLi) return { verbas: [], naoLidas: [{ tenantId, lojaId: null }] };
    const fora: VerbasLidas = { verbas: [], naoLidas: [] };
    for (const l of r.lojas) {
      if (l.velho) fora.naoLidas.push({ tenantId, lojaId: l.id });
      const fuso = lojas.find((x) => x.id === l.id)?.fuso ?? null;
      for (const a of l.anuncios) {
        const diz = aVerbaNoAviso(a, r.deixa, diaDe(quando, fuso), lojas.length > 1 ? l.nome : null);
        if (diz) fora.verbas.push({ ...diz, tenantId, lojaId: l.id, fuso, chave: uuidDeChave('campanhas:verba:', l.id, ':', a.nome, ':', a.desde), link: a.link, dia: a.acabaEm! });
      }
    }
    return fora;
  }
}
