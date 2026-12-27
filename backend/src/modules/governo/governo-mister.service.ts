import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { CaixasService } from './caixas.service';
import { CertidoesService } from './certidoes.service';
import { DiarioService } from './diario.service';
import { codigoDoErro, governoDisponivel, linhas, listaPg } from './governo.comum';
import { lerPublicacoesSemResposta, lerRetrato, type PublicacaoNoRetrato, type RetratoDoGoverno } from './governo.retrato';
import { GovernoTarefasService } from './governo-tarefas.service';
import { RelatorioLeituraService } from './relatorio-leitura.service';

/** Quantas empresas são lidas de novo a cada volta. As outras esperam a seguinte: a volta é de um minuto. */
export const EMPRESAS_POR_VOLTA = 20;
/** A empresa cuja leitura falhou espera isto antes de tentar outra vez. */
export const ESPERA_DA_FALHA_MS = 10 * 60_000;

type Guardado = { impressao: string; retrato: RetratoDoGoverno };

/**
 * A PORTA DO MISTER para as certidões, as caixas do governo e o Diário (fase G3). Ele acha este serviço na hora, pelo `ModuleRef`: o módulo
 * é só da nuvem e nenhum outro o importa. O que a conversa lê e grava é o que a tela lê e grava, pelos mesmos serviços.
 *
 * ⚠️ Aqui não existe função que abra mensagem do governo, tire certidão ou responda a um órgão. Quem abre é a pessoa.
 */
@Injectable()
export class GovernoMisterService {
  private readonly logger = new Logger('Governo');
  /** Memória deste processo: some no reinício, e a volta seguinte lê de novo. */
  private readonly retratos = new Map<string, Guardado>();
  /** A fila: quando cada empresa foi tentada por último, da mais antiga à mais nova, e se deu certo. */
  private readonly tentativas = new Map<string, { em: number; falhou: boolean }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    readonly certidoes: CertidoesService,
    readonly caixas: CaixasService,
    readonly diario: DiarioService,
    readonly tarefas: GovernoTarefasService,
    readonly relatorio: RelatorioLeituraService,
  ) {}

  /** Uma empresa, agora: para a conversa. */
  retrato(tenantId: string, agora: Date): Promise<RetratoDoGoverno> {
    return lerRetrato(this.db, tenantId, agora);
  }

  /** A publicação do Diário que ainda pergunta "é a sua empresa?"; `null` = já foi respondida, ou não é desta empresa. */
  async publicacao(tenantId: string, id: string): Promise<PublicacaoNoRetrato | null> {
    return (await lerPublicacoesSemResposta(this.db, tenantId, id))[0] ?? null;
  }

  /**
   * O que a volta dos avisos precisa de cada empresa que usa esta parte e tem alguém ligado ao Mister. A cada minuto, uma consulta só diz
   * se algo mudou; o resto só se lê de novo na empresa que mudou, e uma vez por dia. `naoLidas`: não deu para ler agora, e os avisos dela
   * ficam como estão (V37).
   */
  async paraOMister(soEmpresas: string[] | undefined, agora: Date): Promise<{ retratos: RetratoDoGoverno[]; naoLidas: string[] }> {
    if (!governoDisponivel()) return { retratos: [], naoLidas: [] };
    const empresas = await this.impressoes(soEmpresas, dataNoFuso(agora));
    if (!soEmpresas) for (const memoria of [this.retratos, this.tentativas]) for (const id of memoria.keys()) if (!empresas.some((e) => e.id === id)) memoria.delete(id);

    const emDia = (e: { id: string; impressao: string }): boolean => this.retratos.get(e.id)?.impressao === e.impressao;
    const esperando = (id: string): boolean => {
      const t = this.tentativas.get(id);
      return !!t?.falhou && agora.getTime() - t.em < ESPERA_DA_FALHA_MS;
    };
    // Quem nunca foi tentada, ou foi há mais tempo, primeiro: nem a empresa que muda toda hora nem a que falha sempre segura as outras (V84).
    const ordem = [...this.tentativas.keys()];
    const aLer = empresas.filter((e) => !emDia(e) && !esperando(e.id)).sort((a, b) => ordem.indexOf(a.id) - ordem.indexOf(b.id)).slice(0, EMPRESAS_POR_VOLTA);
    for (const e of aLer) {
      let falhou = false;
      try {
        this.retratos.set(e.id, { impressao: e.impressao, retrato: await this.retrato(e.id, agora) });
      } catch (erro) {
        falhou = true;
        this.logger.warn(`as certidões e as caixas da empresa ${e.id} não foram lidas para os avisos — ${codigoDoErro(erro)}`);
      }
      this.tentativas.delete(e.id);
      this.tentativas.set(e.id, { em: agora.getTime(), falhou });
    }
    return {
      retratos: empresas.filter(emDia).map((e) => this.retratos.get(e.id)!.retrato),
      naoLidas: empresas.filter((e) => !emDia(e)).map((e) => e.id),
    };
  }

  /** Os avisos desta empresa saem? Só os de quem já usou esta parte: sem isso, não há como prometer um. */
  async olha(tenantId: string): Promise<boolean> {
    return (await this.queUsam([tenantId])).length > 0;
  }

  /** Das empresas dadas (ou de todas), as que usam esta parte e têm alguém ligado ao Mister. */
  async queUsam(soEmpresas: string[] | undefined): Promise<string[]> {
    return governoDisponivel() ? (await this.impressoes(soEmpresas, '')).map((e) => e.id) : [];
  }

  /**
   * O que muda o retrato, num resumo só. Tudo o que a pessoa faz aqui deixa uma linha em `governo_evento`, na mesma transação; o que entra
   * sozinho é a publicação do Diário. Quem nunca fez nada nesta parte fica de fora: a chave é da nuvem inteira, e ligar não pode virar uma
   * lista de "falta guardar" para quem nunca abriu a tela.
   */
  private async impressoes(soEmpresas: string[] | undefined, dia: string): Promise<{ id: string; impressao: string }[]> {
    return linhas(
      await this.db.execute(sql`
        select e.id::text as id,
               md5(concat_ws('|', ${dia}::text, e.nome,
                 (select max(x.ordem) from governo_evento x where x.tenant_id = e.id),
                 (select concat_ws(':', count(*), max(x.criado_em)) from diario_publicacao x where x.tenant_id = e.id),
                 (select string_agg(concat_ws(':', x.id, x.nome, x.timezone, x.deleted_at is null), ',' order by x.id) from unidade x where x.tenant_id = e.id),
                 (select string_agg(concat_ws(':', x.id, x.nome, x.ativo), ',' order by x.id) from contador x where x.tenant_id = e.id))) as impressao
          from empresa e
         where e.deleted_at is null
           and exists (select 1 from governo_evento x where x.tenant_id = e.id)
           and exists (select 1 from mister_vinculo g where g.tenant_id = e.id and g.ligado_em is not null and g.telefone is not null)
           ${soEmpresas ? sql`and e.id = any(${listaPg(soEmpresas)}::uuid[])` : sql``}
         order by e.id`),
    ) as { id: string; impressao: string }[];
  }
}
