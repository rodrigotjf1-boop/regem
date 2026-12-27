import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { CardapioPapelService } from '../cardapio-papel/cardapio-papel.service';
import { planilhaDoMes, pontasDoMes, relogioDaLoja } from '../cozinha/cozinha-contas';
import { lerRetrato } from '../cozinha/cozinha-dados';
import { lojasComARotina } from '../cozinha/cozinha.comum';
import { naLoja } from '../dados-da-loja/dados.frases';
import { lojasLigadas } from '../ponto-oficial/dados';
import { CATEGORIAS_RESERVADAS } from '../vencimentos/vencimentos.regras';
import type { MostrarDto } from './dto/fiscalizacao.dto';
import { ehPresidente, emUmaLinha, exigirDaLoja, exigirLigada, linhas, lojaDaEscrita, type Loja } from './fiscalizacao.comum';
import type { Orgao } from './fiscalizacao.regras';
import { lerAjustes } from './os-ajustes';
import { FONTES, ListaParaMostrar, MesDaPlanilha, OQueALojaTem, PapelDaLoja, TIPOS_PARA_MOSTRAR, papeisParaMostrar } from './papeis-para-mostrar';
import { oQueCostumaPedir } from './visita.frases';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS PAPÉIS PARA MOSTRAR (fase QF2), lidos de onde já moram: Vencimentos, a cozinha, o cardápio de papel, o Recebimento e o ponto. Cada órgão lê só o que é dele, e
// nenhum outro cadastro nasce aqui. A leitura que falha vira uma linha que diz isso: com o fiscal ao lado, a tela nunca fica em branco.

const DIA_MS = 24 * 60 * 60_000;
/** Cobrou a taxa de serviço nestes dias: ela é da rotina da loja. */
const DIAS_DA_TAXA = 30;

export interface MostrarNaTela extends ListaParaMostrar {
  orgao: Orgao;
  lojaId: string;
  loja: string;
  /** "A Vigilância costuma pedir:". */
  costuma: string;
}

/** O começo do mês passado: no dia 2, o "mês" que o fiscal pede é o que acabou. */
const desdeOMesPassado = (hoje: string): string => `${somarDias(`${hoje.slice(0, 7)}-01`, -1).slice(0, 7)}-01`;

@Injectable()
export class PapeisParaMostrarService {
  private readonly log = new Logger('Fiscalizacao');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly cardapio: CardapioPapelService,
  ) {}

  async listar(u: AuthUser, unidade: string | null, q: MostrarDto, agora = new Date()): Promise<MostrarNaTela> {
    exigirLigada();
    exigirDaLoja(u);
    const loja = await lojaDaEscrita(this.db, u, unidade, q.lojaId ?? null);
    const presidente = ehPresidente(u);
    const { gerentePapeis } = await lerAjustes(this.db, u.tenantId);
    const tem = await this.oQueALojaTem(u.tenantId, loja, q.orgao, agora);
    return { orgao: q.orgao, lojaId: loja.id, loja: loja.nome, costuma: oQueCostumaPedir(q.orgao), ...papeisParaMostrar(q.orgao, tem, { presidente, abre: presidente || gerentePapeis }) };
  }

  private async oQueALojaTem(tenantId: string, loja: Loja, orgao: Orgao, agora: Date): Promise<OQueALojaTem> {
    const hoje = naLoja(agora, loja.fuso).dia;
    const desde = desdeOMesPassado(hoje);
    const ler = {
      papeis: () => this.papeis(tenantId, loja.id),
      planilha: () => this.planilha(tenantId, loja, hoje, desde, agora),
      cardapio: () => this.oCardapio(tenantId, loja),
      cobraTaxa: () => this.cobraTaxa(tenantId, loja.id, agora),
      notas: () => this.notas(tenantId, loja.id, desde),
      ponto: () => this.ponto(tenantId, loja, desde),
    };
    const tem: OQueALojaTem = { hoje, lojaId: loja.id };
    for (const fonte of FONTES[orgao]) {
      try {
        Object.assign(tem, { [fonte]: await ler[fonte]() });
      } catch (e) {
        this.log.error(`Papéis para mostrar ao fiscal, ${fonte}: ${emUmaLinha(e)}`);
      }
    }
    return tem;
  }

  /** Só os tipos que alguma lista usa. Contrato, seguro, sócio e auto nem são lidos; o papel suspeito também não: não é para mostrar a ninguém. */
  private async papeis(tenantId: string, lojaId: string): Promise<PapelDaLoja[]> {
    const lista = (l: readonly string[]) => sql.join(l.map((x) => sql`${x}`), sql`, `);
    return linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.tipo, p.categoria, p.nome, p.vence_em::text as "venceEm", p.situacao, p.quem_abre as "quemAbre", p.arquivo_bytes is not null as "temArquivo",
               p.andamento_desde is not null as "emAndamento"
          from vencimento_papel p
         where p.tenant_id = ${tenantId}::uuid and p.unidade_id = ${lojaId}::uuid and p.tipo in (${lista(TIPOS_PARA_MOSTRAR)}) and p.categoria not in (${lista(CATEGORIAS_RESERVADAS)})
           and p.apagado_em is null and p.substituido_em is null and p.encerrado_em is null
           and not exists (select 1 from vencimento_ficha x where x.papel_id = p.id and x.suspeito)
         order by p.vence_em desc nulls last, p.id`),
    ).map((l) => ({ ...l, venceEm: l.venceEm ?? null }));
  }

  /** O mês passado e o de agora, pela mesma conta da planilha que se imprime. A loja que nunca mediu pelo Regem: `null`. */
  private async planilha(tenantId: string, loja: Loja, hoje: string, desde: string, agora: Date): Promise<MesDaPlanilha[] | null> {
    const relogio = relogioDaLoja(loja.fuso);
    const [passado, este] = [desde.slice(0, 7), hoje.slice(0, 7)];
    const r = await lerRetrato(this.db, tenantId, loja, agora.getTime(), { de: pontasDoMes(passado, relogio).de - DIA_MS, ate: pontasDoMes(este, relogio).ate + DIA_MS });
    const meses = [passado, este].map((mes) => {
      const p = planilhaDoMes({ mes, agora: r.agora, relogio: r.relogio, dias: r.dias, equipamentos: r.equipamentos });
      return { mes, temMedida: p.pedidas > 0 || p.equipamentos.some((e) => e.dias.some((d) => d.foraDeHora.length > 0)), brancos: p.brancos.length };
    });
    return meses.some((m) => m.temMedida) || (await lojasComARotina(this.db, tenantId, [loja])).length ? meses : null;
  }

  private async oCardapio(tenantId: string, loja: Loja): Promise<OQueALojaTem['cardapio']> {
    const f = await this.cardapio.folhaEmUso(tenantId);
    return f ? { saiuEm: naLoja(new Date(f.saiuEm), loja.fuso).dia, mudou: f.mudou, taxa: f.taxaServico } : null;
  }

  private async cobraTaxa(tenantId: string, lojaId: string, agora: Date): Promise<boolean> {
    const desde = new Date(agora.getTime() - DIAS_DA_TAXA * DIA_MS).toISOString();
    const [l] = linhas(
      await this.db.execute(sql`
        select exists (select 1 from comanda c where c.tenant_id = ${tenantId}::uuid and c.unidade_id = ${lojaId}::uuid and c.status = 'fechada' and c.fechada_em >= ${desde}::timestamptz
                          and c.taxa_servico_pct > 0) as cobra`),
    );
    return l?.cobra === true;
  }

  private async notas(tenantId: string, lojaId: string, desde: string): Promise<{ quantas: number; desde: string }> {
    const [l] = linhas(
      await this.db.execute(sql`
        select count(*)::int as n from recebimento r where r.tenant_id = ${tenantId}::uuid and r.unidade_id = ${lojaId}::uuid and r.deleted_at is null and r.data >= ${desde}::date`),
    );
    return { quantas: Number(l?.n ?? 0), desde };
  }

  private async ponto(tenantId: string, loja: Loja, desde: string): Promise<{ pessoas: number; desde: string; pelaSecullum: boolean }> {
    if ((await lojasLigadas(this.db, tenantId, loja.id)).length) return { pessoas: 0, desde, pelaSecullum: true };
    const de = new Date(relogioDaLoja(loja.fuso).instante(desde, '00:00')).toISOString();
    const [l] = linhas(
      await this.db.execute(sql`
        select count(distinct m.colaborador_id)::int as n from ponto_marcacao m
         where m.tenant_id = ${tenantId}::uuid and m.unidade_id = ${loja.id}::uuid and m.marcado_em >= ${de}::timestamptz`),
    );
    return { pessoas: Number(l?.n ?? 0), desde, pelaSecullum: false };
  }
}
