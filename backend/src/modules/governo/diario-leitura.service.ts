import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso, somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { diasEntre } from '../vencimento-regras/vencimento-regras';
import { DiarioFonte, DiarioNaoLido, type FalhaDoDiario } from './diario.fonte';
import {
  nomeAchado, nomeParaComparar, nomesParaProcurar, proximaLeitura, trechoDaPublicacao, type NomeParaProcurar, type NomesLidos, type PublicacaoDaFonte,
} from './diario.regras';
import { linhas, listaPg, naVezDaEmpresa, type Executor } from './governo.comum';
import { lerAjustes, type Ajustes } from './governo-ajustes.service';

/** Quantos dias para trás um nome novo olha. */
const PRIMEIRA_VEZ_DIAS = 30;
/** A cada leitura, os últimos dias de novo: a publicação pode entrar atrasada. */
const DE_NOVO_DIAS = 2;
/** Depois de muito tempo sem ler, não se volta mais que isto. */
const PARA_TRAS_DIAS = 365;
/** Acima disto em 30 dias, o nome é comum demais: a lista encheria de gente que não tem nada com a empresa. */
const NOME_COMUM = 500;
/** Não leu: tenta de novo daqui a pouco, e não a cada minuto. */
const DE_NOVO_EM_MS = 3_600_000;

type Leitura = { tenantId: string; vez: string; lidos: NomesLidos };
export type ResultadoDaLeitura = { tenantId: string; novas: number; falha: FalhaDoDiario | null };

/** Os nomes que o presidente confirmou, como a busca os usa. Sem nenhum, nada se procura. */
export const nomesDosAjustes = (a: Ajustes): NomeParaProcurar[] =>
  nomesParaProcurar({ razaoSocial: a.razaoSocial, fantasia: a.fantasia, outro: a.outroNome });

/**
 * A LEITURA DO DIÁRIO DA JUSTIÇA (CG-9), uma empresa por vez. A hora de cada uma está gravada (`proxima_em`): o deploy não recomeça a
 * espera (V104). A fonte é chamada fora de transação; o que um nome trouxe entra de uma vez, junto com até onde ele foi lido, e só quem
 * está com a vez grava. O que não deu para ler fica escrito: nunca vira "nada achado".
 */
@Injectable()
export class DiarioLeituraService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly fonte: DiarioFonte,
  ) {}

  /** `null` = nenhuma empresa na hora. `soDaEmpresa` e `agora` são só dos testes (V32). */
  async lerAProxima(so: { soDaEmpresa?: string; agora?: Date } = {}): Promise<ResultadoDaLeitura | null> {
    const quando = sql`coalesce(${so.agora?.toISOString() ?? null}::timestamptz, now())`;
    const l = await this.pegar(quando, so.soDaEmpresa);
    if (!l) return null;

    const hoje = dataNoFuso(so.agora ?? new Date());
    const procurados = new Set<string>();
    let novas = 0;
    let falha: FalhaDoDiario | null = null;
    try {
      for (const nome of nomesDosAjustes((await lerAjustes(this.db, l.tenantId)).valores)) {
        const chave = nomeParaComparar(nome.termo);
        procurados.add(chave);
        // O nome comum demais não se procura de novo: só outro nome resolve, e a tela diz isso.
        if (l.lidos[chave]?.comum) continue;
        const lida = await this.lerNome(nome, l.lidos[chave]?.ate ?? null, hoje);
        const gravadas = await this.guardar(l, nome, chave, lida, hoje);
        if (gravadas === null) return { tenantId: l.tenantId, novas, falha };
        novas += gravadas;
      }
    } catch (e) {
      if (!(e instanceof DiarioNaoLido)) throw e;
      falha = e.falha;
    }
    await this.fechar(l, procurados, falha, quando, so.agora);
    return { tenantId: l.tenantId, novas, falha };
  }

  /** Pega a empresa que espera há mais tempo. A próxima tentativa já fica marcada: se o processo cair no meio, outra leitura vem. */
  private async pegar(quando: SQL, soDaEmpresa?: string): Promise<Leitura | null> {
    const vez = randomUUID();
    const [l] = linhas(await this.db.execute(sql`
      update diario_leitura l set vez = ${vez}::uuid, tentativa_em = ${quando}, proxima_em = ${quando} + interval '1 hour'
       where l.tenant_id = (
         select x.tenant_id from diario_leitura x
           join empresa e on e.id = x.tenant_id and e.deleted_at is null
           join governo_ajuste a on a.tenant_id = x.tenant_id and a.diario_ligado
            and coalesce(a.nome_razao_social, a.nome_fantasia, a.nome_outro) is not null
          where x.proxima_em <= ${quando} ${soDaEmpresa ? sql`and x.tenant_id = ${soDaEmpresa}::uuid` : sql``}
          order by x.proxima_em, x.tenant_id
          for update of x skip locked limit 1)
      returning l.tenant_id::text as id, l.nomes`));
    return l ? { tenantId: String(l.id), vez, lidos: l.nomes ?? {} } : null;
  }

  private async lerNome(nome: NomeParaProcurar, lidoAte: string | null, hoje: string): Promise<{ comum: boolean; publicacoes: PublicacaoDaFonte[] }> {
    const maisAntigo = somarDias(hoje, -PARA_TRAS_DIAS);
    const deNovo = lidoAte ? somarDias(lidoAte, -DE_NOVO_DIAS) : somarDias(hoje, -PRIMEIRA_VEZ_DIAS);
    const de = deNovo > maisAntigo ? deNovo : maisAntigo;
    // Depois de meses sem ler, o período maior não faz de um nome próprio um nome comum.
    const demais = NOME_COMUM * Math.max(1, diasEntre(de, hoje) / PRIMEIRA_VEZ_DIAS);
    const publicacoes: PublicacaoDaFonte[] = [];
    let vieram = 0;
    for (let n = 1; ; n++) {
      const pagina = await this.fonte.pagina(nome.termo, de, hoje, n);
      if (pagina.total > demais) return { comum: true, publicacoes: [] };
      publicacoes.push(...pagina.publicacoes);
      vieram += pagina.vieram;
      if (vieram >= pagina.total) return { comum: false, publicacoes };
      // Faltam publicações e a página veio vazia: a fonte não entregou o que disse que tinha.
      if (!pagina.vieram) throw new DiarioNaoLido('resposta_estranha');
    }
  }

  /** O que um nome trouxe. `null` = a vez já é de outra leitura, e nada foi gravado. */
  private guardar(l: Leitura, nome: NomeParaProcurar, chave: string, lida: { comum: boolean; publicacoes: PublicacaoDaFonte[] }, hoje: string): Promise<number | null> {
    return naVezDaEmpresa(this.db, l.tenantId, async (tx) => {
      if (!(await this.minhaVez(tx, l))) return null;
      // Ele pode ter desligado, ou tirado este nome, enquanto a fonte respondia.
      const { valores } = await lerAjustes(tx, l.tenantId);
      if (!valores.diarioLigado || !nomesDosAjustes(valores).some((n) => nomeParaComparar(n.termo) === chave)) return 0;
      const novas = await this.inserir(tx, l.tenantId, nome, lida.publicacoes);
      await tx.execute(sql`
        update diario_leitura set nomes = nomes || jsonb_build_object(${chave}::text, ${JSON.stringify({ ate: hoje, comum: lida.comum })}::jsonb)
         where tenant_id = ${l.tenantId}::uuid`);
      return novas;
    });
  }

  private async minhaVez(tx: Executor, l: Leitura): Promise<boolean> {
    return linhas(await tx.execute(sql`select 1 from diario_leitura where tenant_id = ${l.tenantId}::uuid and vez = ${l.vez}::uuid for update`)).length > 0;
  }

  /**
   * Cada publicação entra uma vez só (o número dela na fonte). Do processo que a pessoa já disse que não é da empresa, ela não é
   * perguntada de novo; do que é, a publicação nova vem marcada.
   */
  private async inserir(tx: Executor, tenantId: string, nome: NomeParaProcurar, publicacoes: PublicacaoDaFonte[]): Promise<number> {
    const porNumero = new Map(publicacoes.map((p) => [p.fonteId, p]));
    if (!porNumero.size) return 0;
    const processos = [...new Set(publicacoes.flatMap((p) => (p.processo ? [p.processo] : [])))];
    const decididos = new Map(
      linhas(await tx.execute(sql`
        select distinct on (processo) processo, situacao, motivo, decidida_por_nome as quem from diario_publicacao
         where tenant_id = ${tenantId}::uuid and processo = any(${listaPg(processos)}::text[]) and decidida_em is not null
         order by processo, decidida_em desc, id`)).map((d) => [String(d.processo), d]),
    );
    const novas = [...porNumero.values()].map((p) => {
      const achado = nomeAchado(p, nome);
      const antes = p.processo ? decididos.get(p.processo) : undefined;
      const naoE = antes?.situacao === 'nao_e';
      return {
        fonte_id: p.fonteId, codigo: p.codigo, dia: p.dia, tribunal: p.tribunal, orgao: p.orgao, tipo: p.tipo, classe: p.classe, processo: p.processo,
        nome_achado: achado.nome, nome_procurado: nome.qual, igual: achado.porque.igual, porque: achado.porque.frase,
        trecho: trechoDaPublicacao(p.texto, achado.nome), situacao: naoE ? 'nao_e' : 'a_confirmar', conhecida: !!antes, herdada: naoE,
        motivo: naoE ? antes.motivo : null, decidida_por_nome: naoE ? antes.quem : null,
      };
    });
    return linhas(await tx.execute(sql`
      insert into diario_publicacao (tenant_id, fonte_id, codigo, dia, tribunal, orgao, tipo, classe, processo, nome_achado, nome_procurado, igual,
                                     porque, trecho, situacao, conhecida, herdada, motivo, decidida_em, decidida_por_nome)
      select ${tenantId}::uuid, x.fonte_id, x.codigo, x.dia, x.tribunal, x.orgao, x.tipo, x.classe, x.processo, x.nome_achado, x.nome_procurado, x.igual,
             x.porque, x.trecho, x.situacao, x.conhecida, x.herdada, x.motivo, case when x.herdada then clock_timestamp() end, x.decidida_por_nome
        from jsonb_to_recordset(${JSON.stringify(novas)}::jsonb)
          as x(fonte_id bigint, codigo text, dia date, tribunal text, orgao text, tipo text, classe text, processo text, nome_achado text,
               nome_procurado text, igual boolean, porque text, trecho text, situacao text, conhecida boolean, herdada boolean, motivo text,
               decidida_por_nome text)
      on conflict (tenant_id, fonte_id) do nothing
      returning id`)).length;
  }

  /** O fim, para quem ainda está com a vez: completa, ou por que não. */
  private async fechar(l: Leitura, procurados: ReadonlySet<string>, falha: FalhaDoDiario | null, quando: SQL, agoraDoTeste?: Date): Promise<void> {
    const agora = agoraDoTeste ?? new Date();
    await naVezDaEmpresa(this.db, l.tenantId, async (tx) => {
      if (!(await this.minhaVez(tx, l))) return;
      // Um nome confirmado enquanto esta leitura corria ainda não foi procurado: a próxima sai já.
      const falta = nomesDosAjustes((await lerAjustes(tx, l.tenantId)).valores).some((n) => !procurados.has(nomeParaComparar(n.termo)));
      const proxima = falha ? new Date(agora.getTime() + DE_NOVO_EM_MS) : falta ? agora : proximaLeitura(agora);
      await tx.execute(sql`
        update diario_leitura
           set vez = null, falha = ${falha}, proxima_em = ${proxima.toISOString()}::timestamptz
               ${falha ? sql`` : sql`, completa_em = ${quando}, lida_ate = ${dataNoFuso(agora)}::date`}
         where tenant_id = ${l.tenantId}::uuid`);
    });
  }
}
