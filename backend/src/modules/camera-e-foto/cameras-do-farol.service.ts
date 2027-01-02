import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerCameras, type CamerasLidas } from '../dados-da-loja/cameras-lidas';
import { ehPresidente, exigirDaLoja, proibido, TEXTOS } from '../dados-da-loja/dados.comum';
import { lerAjustes } from '../dados-da-loja/os-ajustes';
import { lojaLigadaAoCliente } from '../integracao-api/validar-token-integracao';
import { aCameraNaTela, asCamerasQueVieram, comecoDaParada, comOComecoDaParada, comOComecoSemGravar, ORDEM_DAS_CAMERAS, pedidoDaCamera, type CameraNaTela } from './cameras-do-farol';
import { brs } from './contas-das-fotos';
import { configuracaoDoRecorte, FarolRecorteCliente } from './farol-recorte.cliente';
import { asLojasDe, exigirCaixa, instante, linhas, lojaDaTela, RelogioDaPeca, type Executor } from './foto.comum';
import { naHoraDela, type LojaNaFoto } from './fotos.leitura';
import { lerLeitura, type LeituraGuardada } from './recortes.leitura';

/** Duas telas abertas, ou alguém atualizando: o Farol é perguntado no máximo uma vez por minuto em cada loja. */
const LEITURA_VALE = 60_000;

/** `sem_ligacao`: a loja não está ligada ao Farol. `velho`: ele ainda não tem esta porta. `fora`: não respondeu agora. */
export type ComoEstaOFarol = 'pronto' | 'sem_ligacao' | 'velho' | 'fora';
export interface AsCamerasNaTela {
  loja: { id: string; nome: string };
  farol: ComoEstaOFarol;
  /** Quando o Farol respondeu por último. Nulo: nunca. */
  lidoEm: string | null;
  /** O que está na tela é a leitura de antes. */
  deAntes: boolean;
  /** O programa do Farol no computador da loja. */
  programa: { ligado: boolean; visto: string | null } | null;
  cameras: (CameraNaTela & { manutencao: { id: string; titulo: string; descricao: string; equipamentoRef: string; prioridade: 'alta'; pedida: boolean } | null })[];
  /** Por quantos dias o gravador guarda, pelo que a loja respondeu em Câmeras. */
  guardaDias: number | null;
}
/** Uma parada que ainda não se viu acabar. `vista` falso: o Farol deixou de ver a câmera, ou não respondeu agora, e não se sabe se ela voltou. */
export interface ParadaDaCamera {
  cameraId: string;
  /** O id do pedido de manutenção desta parada, venha de onde vier. */
  pedidoId: string;
  em: number | null;
  pedida: boolean;
  vista: boolean;
}

/**
 * AS CÂMERAS, PELO QUE O FAROL VIU (fase OL3): com ou sem imagem, o relógio do gravador e a placa da área. Aparece em Configurações › Dados e câmeras ›
 * Câmeras, para o presidente e para o gerente da loja, pela mesma régua de lá. Nenhuma imagem passa por aqui, e quem não é presidente não recebe nada do
 * que é do caixa: nem qual câmera o vê.
 */
@Injectable()
export class CamerasDoFarolService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly farol: FarolRecorteCliente,
  ) {}

  async ver(u: AuthUser, unidade: string | null, lojaId: string | undefined): Promise<AsCamerasNaTela> {
    exigirCaixa();
    exigirDaLoja(u);
    // Só o presidente e, quando ele deixa, o gerente: a porta já diz, e aqui é a segunda tranca.
    if (!ehPresidente(u) && (u.categoria !== 'gerente' || !(await lerAjustes(this.db, u.tenantId)).gerenteCameras)) throw proibido(TEXTOS.camerasDoPresidente, 'CAMERAS_DO_PRESIDENTE');
    const agora = this.relogio.agora();
    const loja = lojaDaTela(naHoraDela(await asLojasDe(this.db, u, unidade), agora), lojaId);
    return this.montar(u.tenantId, loja, ehPresidente(u), agora);
  }

  /**
   * As câmeras de uma loja, já nas frases da tela. É também a leitura que a frente do Mister chama: `presidente` falso tira o que é do caixa.
   */
  async montar(tenantId: string, loja: LojaNaFoto, presidente: boolean, agora = this.relogio.agora()): Promise<AsCamerasNaTela> {
    return (await this.comAsParadas(tenantId, loja, presidente, agora)).tela;
  }
  /** A tela e cada parada: quem avisa precisa saber também da câmera que o Farol deixou de ver. */
  async comAsParadas(tenantId: string, loja: LojaNaFoto, presidente: boolean, agora = this.relogio.agora()): Promise<{ tela: AsCamerasNaTela; paradas: ParadaDaCamera[] }> {
    const ligada = configuracaoDoRecorte() !== null && (await lojaLigadaAoCliente(this.db, 'farol', loja.id))?.tenantId === tenantId;
    const leitura = ligada ? await this.atualizar(tenantId, loja.id, agora) : null;
    const daLoja = (await lerCameras(this.db, tenantId, [loja.id])).get(loja.id) as CamerasLidas;
    const quando = (ms: number | null): string | null => (ms === null ? null : `${loja.relogio.dia(ms) === loja.hoje ? 'hoje' : brs(loja.relogio.dia(ms), loja.hoje)}, às ${loja.relogio.hora(ms)}`);
    const cameras = (leitura?.cameras ?? [])
      .map((c) => ({ c, na: aCameraNaTela(c, { daLoja, relogio: loja.relogio, hoje: loja.hoje, agora, presidente }) }))
      .sort((a, b) => ORDEM_DAS_CAMERAS[a.na.situacao] - ORDEM_DAS_CAMERAS[b.na.situacao] || (a.c.canal ?? 9999) - (b.c.canal ?? 9999) || (a.c.id < b.c.id ? -1 : 1));
    const pedidos = new Map(cameras.filter((x) => x.na.parada || comecoDaParada(x.c) !== null).map((x) => [x.c.id, uuidDeChave('camera-parada', loja.id, x.c.id, String(comecoDaParada(x.c) ?? ''))]));
    const semGravar = new Map(cameras.filter((x) => x.na.situacao === 'nao_grava').map((x) => [x.c.id, uuidDeChave('camera-sem-gravar', loja.id, x.c.id, String(x.c.semGravarEm ?? ''))]));
    const abertos = await this.osQueJaForamPedidos(this.db, tenantId, [...pedidos.values(), ...semGravar.values()]);
    const tela: AsCamerasNaTela = {
      loja: { id: loja.id, nome: loja.nome }, farol: !ligada ? 'sem_ligacao' : leitura?.falha === 'farol_velho' ? 'velho' : leitura?.falha ? 'fora' : 'pronto', lidoEm: quando(leitura?.lidoEm ?? null),
      deAntes: !!leitura?.falha && leitura.lidoEm !== null, programa: leitura && leitura.programaLigado !== null ? { ligado: leitura.programaLigado, visto: quando(leitura.programaVistoEm) } : null,
      cameras: cameras.map(({ c, na }) => {
        const id = na.parada ? pedidos.get(c.id) : semGravar.get(c.id);
        return { ...na, manutencao: id ? { id, ...pedidoDaCamera(c, na), pedida: abertos.has(id) } : null };
      }),
      guardaDias: daLoja.tem === true ? daLoja.guardaDias : null,
    };
    const paradas = cameras.flatMap(({ c, na }): ParadaDaCamera[] => {
      const pedidoId = pedidos.get(c.id);
      return pedidoId ? [{ cameraId: c.id, pedidoId, em: comecoDaParada(c), pedida: abertos.has(pedidoId), vista: na.parada !== null && tela.farol === 'pronto' }] : [];
    });
    return { tela, paradas };
  }

  /** A leitura desta loja, refeita se já passou um minuto. Quem não respondeu deixa a de antes valendo, com a hora dela. */
  private async atualizar(tenantId: string, lojaId: string, agora: number): Promise<LeituraGuardada | null> {
    const antes = await lerLeitura(this.db, tenantId, lojaId);
    if (antes && agora - antes.tentouEm < LEITURA_VALE && agora >= antes.tentouEm) return antes;
    const veio = await this.farol.cameras(lojaId);
    const veioCerto = veio.ok ? asCamerasQueVieram(veio.corpo) : null;
    const lida = veioCerto && { ...veioCerto, cameras: comOComecoSemGravar(antes?.cameras ?? [], comOComecoDaParada(antes?.cameras ?? [], veioCerto.cameras)) };
    const falha = veio.ok ? (lida ? null : 'resposta_torta') : veio.falha;
    await this.db.execute(
      lida
        ? sql`
      insert into camera_leitura (unidade_id, tenant_id, lido_em, cameras, programa_ligado, programa_visto_em, manda_recorte, falha, tentou_em)
      values (${lojaId}::uuid, ${tenantId}::uuid, ${instante(agora)}, ${JSON.stringify(lida.cameras)}::jsonb, ${lida.programa.ligado}, ${lida.programa.vistoEm === null ? null : instante(lida.programa.vistoEm)},
              ${lida.programa.mandaRecorte}, null, ${instante(agora)})
      on conflict (unidade_id) do update set lido_em = excluded.lido_em, cameras = excluded.cameras, programa_ligado = excluded.programa_ligado, programa_visto_em = excluded.programa_visto_em,
             manda_recorte = excluded.manda_recorte, falha = null, tentou_em = excluded.tentou_em where camera_leitura.tentou_em <= excluded.tentou_em`
        : sql`
      insert into camera_leitura (unidade_id, tenant_id, falha, tentou_em) values (${lojaId}::uuid, ${tenantId}::uuid, ${falha}, ${instante(agora)})
      on conflict (unidade_id) do update set falha = excluded.falha, tentou_em = excluded.tentou_em where camera_leitura.tentou_em <= excluded.tentou_em`,
    );
    return lerLeitura(this.db, tenantId, lojaId);
  }
  private async osQueJaForamPedidos(ex: Executor, tenantId: string, ids: readonly string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    return new Set(linhas(await ex.execute(sql`select id::text as id from pedido_manutencao where tenant_id = ${tenantId}::uuid and id = any(${`{${ids.join(',')}}`}::uuid[])`)).map((l) => String(l.id)));
  }
}
