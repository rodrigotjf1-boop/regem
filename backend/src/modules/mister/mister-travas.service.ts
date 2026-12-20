import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { dentroDaJanelaDoWhatsapp } from './mister-avisos.regras';
import { MODELO_DO_AVISO } from './mister-modelos';
import { MisterEntradaService, QuemTocou } from './mister-entrada.service';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { Barrou, DIARIO_GUARDA_DIAS, HORAS_DO_EPISODIO, OrigemDoEnvio, tetoQueBarra, TEXTOS_DAS_TRAVAS } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TETO CONTRA ENXURRADA e o DIÁRIO do Mister (mig 592; as regras em `mister-travas.ts`). Toda mensagem que o Mister manda
// POR CONTA PRÓPRIA pede a vez aqui antes de sair: o aviso, a regra da pessoa, o lembrete, o relatório, a sugestão e o pedido
// do gerente ao presidente. A resposta ao que a pessoa perguntou ou tocou não passa por aqui.
//
//  • A vez é reservada na MESMA transação que confere o teto, com a trava da pessoa (V98): duas rotinas ao mesmo tempo não
//    passam da conta. A linha vale mesmo se o envio falhar depois — o teto existe para o defeito, e defeito também falha.
//  • Sem a tabela (a migration ainda não entrou) ou com o banco recusando a conta, a mensagem SAI: a trava protege do excesso,
//    e nunca pode ser o motivo de um aviso não chegar. Fica no log.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any): boolean => e?.code === '42P01' || e?.cause?.code === '42P01';

export interface PedidoDaVez {
  tenantId: string;
  unidadeId?: string | null;
  colaboradorId: string;
  origem: OrigemDoEnvio;
  /** O tipo dentro da origem: impressora, resumo_dia… */
  assunto: string;
  ref?: string | null;
  fase?: string | null;
  /** O aviso obrigatório: sai sempre, e não conta no teto. */
  obrigatorio?: boolean;
  /** O lembrete que a própria pessoa marcou: conta, mas nunca é segurado. */
  nuncaSegura?: boolean;
  /** Para dizer "segurei os próximos", uma vez por episódio. Sem isto, segura calado (a tela continua mostrando). */
  aviso?: { telefone: string; ultimaEntrada: Date | string | null; empresa: string; presidente: boolean };
}

export type Vez = { pode: true } | { pode: false; motivo: Exclude<Barrou, 'pausa'> };

@Injectable()
export class MisterTravasService implements OnModuleInit {
  private readonly logger = new Logger('MisterTravas');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly entrada?: MisterEntradaService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarToque('trava', (id, quem) => this.mostrarPeloToque(id, quem));
  }

  /** Pede a vez de mandar uma mensagem a uma pessoa. Nunca lança. */
  async pedirVez(p: PedidoDaVez): Promise<Vez> {
    let r: { barrou: Exclude<Barrou, 'pausa'> | null; id: string; avisar: boolean };
    try {
      r = await this.reservar(p);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.error(`a vez de ${p.origem}/${p.assunto} não foi conferida (a mensagem sai) — ${e?.message ?? e}`);
      return { pode: true };
    }
    if (!r.barrou) return { pode: true };
    this.logger.warn(`enxurrada: ${p.origem}/${p.assunto} segurado para uma pessoa da empresa ${p.tenantId} (${r.barrou})`);
    if (r.avisar && p.aviso) await this.dizerQueSegurou(r.id, p, p.aviso);
    return { pode: false, motivo: r.barrou };
  }

  private async reservar(p: PedidoDaVez): Promise<{ barrou: Exclude<Barrou, 'pausa'> | null; id: string; avisar: boolean }> {
    return this.db.transaction(async (tx) => {
      let barrou: Exclude<Barrou, 'pausa'> | null = null;
      let avisar = false;
      if (!p.obrigatorio) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`mister-teto:${p.tenantId}:${p.colaboradorId}`}, 0))`);
        const [c] = linhas(
          await tx.execute(sql`
            select count(*) filter (where decisao = 'agora' and not obrigatorio and em > clock_timestamp() - interval '1 hour')::int as "naHora",
                   count(*) filter (where decisao = 'agora' and not obrigatorio)::int as "noDia",
                   coalesce(bool_or(avisou and em > clock_timestamp() - make_interval(hours => ${HORAS_DO_EPISODIO}::int)), false) as "jaAvisou"
              from mister_diario
             where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.colaboradorId}::uuid and em > clock_timestamp() - interval '24 hours'`),
        );
        if (!p.nuncaSegura) barrou = tetoQueBarra({ naHora: Number(c?.naHora) || 0, noDia: Number(c?.noDia) || 0 });
        avisar = !!barrou && !!p.aviso && !c?.jaAvisou;
      }
      const [l] = linhas(
        await tx.execute(sql`
          insert into mister_diario (tenant_id, unidade_id, colaborador_id, origem, assunto, ref, fase, obrigatorio, decisao, barrou, avisou)
          values (${p.tenantId}::uuid, ${p.unidadeId ?? null}::uuid, ${p.colaboradorId}::uuid, ${p.origem}, ${p.assunto.slice(0, 60)},
                  ${p.ref ?? null}, ${p.fase ?? null}, ${!!p.obrigatorio}, ${barrou ? 'segurado' : 'agora'}, ${barrou}, ${avisar})
          returning id::text as id`),
      );
      return { barrou, id: String(l.id), avisar };
    });
  }

  /** Anota que a pessoa não recebeu porque respondeu PARAR AVISOS. Nunca lança (o diário não segura o aviso dos outros). */
  async anotarPausa(p: Omit<PedidoDaVez, 'aviso' | 'nuncaSegura'>): Promise<void> {
    try {
      await this.db.execute(sql`
        insert into mister_diario (tenant_id, unidade_id, colaborador_id, origem, assunto, ref, fase, obrigatorio, decisao, barrou)
        values (${p.tenantId}::uuid, ${p.unidadeId ?? null}::uuid, ${p.colaboradorId}::uuid, ${p.origem}, ${p.assunto.slice(0, 60)},
                ${p.ref ?? null}, ${p.fase ?? null}, ${!!p.obrigatorio}, 'segurado', 'pausa')`);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a pausa não foi anotada no diário (${p.origem}/${p.assunto}) — ${e?.message ?? e}`);
    }
  }

  /** A única mensagem do episódio: dentro das 24 horas (ou pela conexão por QR Code), o texto; fora, o modelo do aviso. */
  private async dizerQueSegurou(id: string, p: PedidoDaVez, a: NonNullable<PedidoDaVez['aviso']>): Promise<void> {
    const guardar = { tenantId: p.tenantId, unidadeId: p.unidadeId ?? null, colaboradorId: p.colaboradorId, tipo: 'aviso' as const };
    try {
      if ((await this.numero.semJanela()) || dentroDaJanelaDoWhatsapp(a.ultimaEntrada ? new Date(a.ultimaEntrada) : null, Date.now()))
        await this.numero.enviar(a.telefone, { texto: TEXTOS_DAS_TRAVAS.segurei(a.presidente) }, guardar);
      else await this.numero.enviarModelo(a.telefone, MODELO_DO_AVISO, [a.empresa.slice(0, 60), TEXTOS_DAS_TRAVAS.segureiNoModelo], { tipo: 'trava', id });
    } catch (e: any) {
      this.logger.warn(`o "segurei os próximos" não saiu — ${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)}`);
    }
  }

  /** O toque em "Ver o que fazer" no modelo do "segurei os próximos": só a pessoa da linha, e só a que avisou. */
  async mostrarPeloToque(id: string, quem: QuemTocou): Promise<boolean> {
    const [l] = linhas(
      await this.db.execute(sql`
        select tenant_id::text as "tenantId", colaborador_id::text as "colaboradorId" from mister_diario where id = ${id}::uuid and avisou`),
    );
    const v = l && quem.vinculos.find((x) => x.tenantId === l.tenantId && x.colaboradorId === l.colaboradorId);
    if (!v) return false;
    await this.numero
      .enviar(quem.telefone, { texto: TEXTOS_DAS_TRAVAS.segurei(v.nivel === 'presidente') })
      .catch((e: any) => this.logger.warn(`o "segurei os próximos" não saiu no toque — ${e?.motivo ?? e?.message ?? e}`));
    return true;
  }

  /** A limpeza do dia: o diário guarda 180 dias. */
  @Cron('55 4 * * *')
  async limpar(): Promise<number> {
    if (ehServidorLocal()) return 0;
    try {
      return linhas(
        await this.db.execute(sql`delete from mister_diario where em < clock_timestamp() - make_interval(days => ${DIARIO_GUARDA_DIAS}::int) returning id`),
      ).length;
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a limpeza do diário falhou — ${e?.message ?? e}`);
      return 0;
    }
  }
}
