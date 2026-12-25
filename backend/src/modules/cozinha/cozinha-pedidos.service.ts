import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { sqlEdgeAtivo } from '../../common/edge-ativo';
import { ehQuedaDoBanco } from '../../common/errors/pg-error';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { AlertaKdsService } from '../kds/alerta-kds.service';
import { ModuloService } from '../modulo/modulo.service';
import { esfriamentoAberto, lerDecisoes, lerEsfriamentosRecentes, lerRetrato, type RetratoDaCozinha } from './cozinha-dados';
import { avisosDaCozinha, lerRefDoAviso, proximaMudanca, quemRespondeu } from './cozinha-pedidos';
import { acertarRotinas, rotinaMudou } from './cozinha-rotina';
import { type CozinhaMudou, EVENTO_DA_COZINHA, EVENTO_DA_MEDIDA, linhas, type LojaDaCozinha, type MedidaAnotada, travarALoja, UUID } from './cozinha.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

const MINUTO = 60_000;
/** Quanto para trás se lê: a comida que passou do tempo espera a decisão por 7 dias. */
const JANELA = 8 * 24 * 60 * MINUTO;
/** Na nuvem, a loja em que nada muda antes disso é relida a cada 5 minutos (o que veio do servidor dela não avisa ninguém aqui). */
const RELER_A_CADA = 5 * MINUTO;
const EMPRESAS_AO_MESMO_TEMPO = 3;

/**
 * O PEDIDO DA MEDIDA NAS TELAS DA COZINHA. De minuto em minuto, e na hora em que alguém anota, as telas do KDS de cada loja passam a
 * mostrar o que espera alguém agora (`avisosDaCozinha`): o que falta entra, o que foi respondido sai com o nome de quem respondeu, e o que
 * passou da hora sai sem nome. Nada aqui lembra do que já pediu: a volta que se perdeu é refeita pela seguinte.
 *
 * Um lado só cuida de cada loja (V42, V53): o servidor dela; sem ele ligado, a nuvem. Quando um assume o lugar do outro, os avisos abertos
 * mudam de lado com o mesmo id, sem tocar de novo.
 */
@Injectable()
export class CozinhaPedidosService {
  private readonly log = new Logger(CozinhaPedidosService.name);
  private girando = false;
  /** Uma conferência por vez em cada loja. A que chega no meio de outra faz com que ela releia antes de terminar. */
  private readonly emCurso = new Map<string, { volta: Promise<void>; deNovo: boolean }>();
  /** Nuvem: quando a volta de cada minuto olha cada loja de novo. A anotação que acabou de chegar não espera por isto. */
  private readonly olharEm = new Map<string, number>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly avisos: AlertaKdsService,
    private readonly modulos: ModuloService,
  ) {}

  // ONDE RODA: nos DOIS lados, cada LOJA num só (`lojasDesteLado`): o servidor da loja cuida da dele; a nuvem, das que não têm servidor
  // ligado. `soDaEmpresa` é só dos testes, que dividem o banco (V32).
  @Interval(MINUTO)
  async girar(soDaEmpresa?: string): Promise<void> {
    if (this.girando) return;
    this.girando = true;
    try {
      await this.acertarLojas(typeof soDaEmpresa === 'string' ? { tenantId: soDaEmpresa } : {});
    } catch (e) {
      this.falhou(e);
    } finally {
      this.girando = false;
    }
  }

  @OnEvent(EVENTO_DA_MEDIDA)
  aoMedir(m: MedidaAnotada): Promise<void> {
    return this.naHora(m);
  }

  @OnEvent(EVENTO_DA_COZINHA)
  aoMudar(m: CozinhaMudou): Promise<void> {
    return this.naHora(m);
  }

  /** Quem anotou já teve a resposta dele: o que falhar aqui fica para a volta do minuto seguinte, e não derruba nada (V3). */
  private async naHora({ tenantId, unidadeId }: CozinhaMudou): Promise<void> {
    try {
      await this.acertarLojas({ tenantId, unidadeId });
    } catch (e) {
      this.olharEm.delete(unidadeId);
      this.falhou(e);
    }
  }

  private async acertarLojas(so: Partial<CozinhaMudou>): Promise<void> {
    const agora = Date.now();
    const lojas = (await this.lojasDesteLado(so)).filter((l) => !!so.unidadeId || (this.olharEm.get(l.loja.id) ?? 0) <= agora);
    const empresas = [...new Set(lojas.map((l) => l.tenantId))].map((tenantId) => ({ tenantId, lojas: lojas.filter((l) => l.tenantId === tenantId).map((l) => l.loja) }));
    await porEmpresaComLimite(empresas, EMPRESAS_AO_MESMO_TEMPO, async (e) => {
      const comKds = await this.modulos.ativoNasLojas(e.tenantId, e.lojas.map((l) => l.id), 'kds');
      // A loja que falha não segura a seguinte.
      for (const loja of e.lojas) await this.acertar(e.tenantId, loja, comKds.get(loja.id) === true).catch((erro) => this.falhou(erro));
    });
  }

  /** As lojas que este lado cuida: as que medem e as que pararam de medir com um pedido ainda nas telas. */
  private async lojasDesteLado(so: Partial<CozinhaMudou>): Promise<{ tenantId: string; loja: LojaDaCozinha }[]> {
    const daLoja = ehServidorLocal();
    const dele = daLoja ? (process.env.EDGE_UNIDADE_ID ?? '').trim() : '';
    const lidas = linhas(
      await this.db.execute(sql`
        select c.tenant_id::text as empresa, u.id::text as id, u.nome, u.timezone as fuso
          from cozinha_config c
          join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id and u.deleted_at is null
          join empresa e on e.id = c.tenant_id and e.deleted_at is null
         where (c.ligada or exists (
                 select 1 from alerta_kds a
                  where a.tenant_id = c.tenant_id and a.unidade_id = c.unidade_id and a.tipo = 'medida' and a.fica and a.ciente_em is null))
           ${so.tenantId ? sql`and c.tenant_id = ${so.tenantId}::uuid` : sql``}
           ${so.unidadeId ? sql`and c.unidade_id = ${so.unidadeId}::uuid` : sql``}
           ${UUID.test(dele) ? sql`and c.unidade_id = ${dele}::uuid` : sql``}
           ${daLoja ? sql`` : sql`and not ${sqlEdgeAtivo(sql`c.tenant_id`, sql`c.unidade_id`)}`}
         order by c.tenant_id, u.id`),
    );
    return lidas.map((l) => ({ tenantId: String(l.empresa), loja: { id: String(l.id), nome: String(l.nome ?? ''), fuso: l.fuso ?? null } }));
  }

  private acertar(tenantId: string, loja: LojaDaCozinha, temKds: boolean): Promise<void> {
    const andando = this.emCurso.get(loja.id);
    if (andando) {
      andando.deNovo = true;
      return andando.volta;
    }
    const vez = { volta: Promise.resolve(), deNovo: true };
    this.emCurso.set(loja.id, vez);
    vez.volta = (async () => {
      try {
        while (vez.deNovo) {
          vez.deNovo = false;
          await this.umaVolta(tenantId, loja, temKds);
        }
      } finally {
        this.emCurso.delete(loja.id);
      }
    })();
    return vez.volta;
  }

  private async umaVolta(tenantId: string, loja: LojaDaCozinha, temKds: boolean): Promise<void> {
    this.olharEm.delete(loja.id); // se esta volta falhar, a do minuto seguinte olha de novo
    const agora = Date.now();
    const r = await this.retrato(tenantId, loja, agora);
    const recentes = await lerEsfriamentosRecentes(this.db, tenantId, loja.id, agora);
    const esfriando = recentes.filter((x) => esfriamentoAberto(x, agora));
    const decisoes = await lerDecisoes(this.db, tenantId, loja.id, agora - JANELA);
    const quero = temKds ? avisosDaCozinha(r, esfriando, decisoes) : [];
    const nasTelas = await this.avisos.doTipo(tenantId, loja.id, 'medida', quero.map((a) => a.id));

    const vale = new Set(quero.map((a) => a.id));
    await this.avisos.encerrar(
      tenantId,
      nasTelas
        .filter((a) => a.espera && !a.respondido && !vale.has(a.id))
        .map((a) => {
          const ref = lerRefDoAviso(a.ref);
          const resposta = ref && quemRespondeu(ref, r, recentes, decisoes);
          return { id: a.id, em: resposta?.em ?? null, por: resposta?.por ?? null };
        }),
    );
    const lado = AlertaKdsService.lado();
    await this.avisos.retomar(
      tenantId,
      nasTelas.filter((a) => vale.has(a.id) && !a.respondido && (a.lado !== lado || !a.espera)).map((a) => a.id),
    );
    // Vários de uma vez (a rodada das 10:00) tocam uma vez só.
    let som = true;
    for (const a of quero.filter((x) => !nasTelas.some((n) => n.id === x.id))) {
      const { situacao } = await this.avisos.guardarEMostrar({ tenantId, unidadeId: loja.id, tipo: 'medida', fica: true, som, ...a }, { soNovo: true, soGravado: true });
      if (situacao === 'novo') som = false;
    }
    // No servidor da loja, a medida feita de fora desce pelo sync a qualquer momento: ele olha em toda volta.
    if (!ehServidorLocal()) this.olharEm.set(loja.id, Math.min(proximaMudanca(r, esfriando), agora + RELER_A_CADA));
  }

  /** O retrato da loja, com a versão da rotina em dia: quando muda o dia em que a loja abre, as horas de medir mudam junto. */
  private async retrato(tenantId: string, loja: LojaDaCozinha, agora: number): Promise<RetratoDaCozinha> {
    const ler = () => lerRetrato(this.db, tenantId, loja, agora, { de: agora - JANELA, ate: agora + 1, comAsUltimas: true });
    const r = await ler();
    if (!r.ajustes.ligada || !rotinaMudou(r)) return r;
    const novas = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await travarALoja(tx, loja.id);
        return acertarRotinas(tx, { tenantId, lojaId: loja.id, agora, quem: null, soQuemJaTem: true });
      }),
    );
    return novas ? ler() : r;
  }

  /** A volta seguinte tenta de novo. No log fica só o tipo da falha do banco: a mensagem dela traz os valores da consulta. */
  private falhou(e: unknown): void {
    const causa: any = (e as any)?.cause ?? e;
    const oQue = `pedidos de medida no KDS: ${causa?.code ?? `${causa?.name}: ${causa?.message}`} (tento de novo na próxima volta)`;
    if (ehQuedaDoBanco(e)) this.log.warn(oQue);
    else this.log.error(oQue);
  }
}
