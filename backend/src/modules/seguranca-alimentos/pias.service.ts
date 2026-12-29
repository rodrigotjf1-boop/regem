import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import {
  aLojaDaGravacao, anotar, conflito, exigirDisponivel, exigirQueGrave, fotoDaEmpresa, instante, linhas, naoAchei, naVezDaEmpresa, quemFaz, recusar, type Executor, type LojaDaCozinha, type Quem,
} from './alimentos.comum';
import type { ComVersaoDto, FotoDaPiaDto, PiaMudadaDto, PiaNovaDto } from './dto/equipe.dto';
import { lerPias, piasNaTela, type PiaLida, type PiasNaTela } from './pias.leitura';

export interface PiaGravada {
  feito: string;
  repetido: boolean;
  pias: PiasNaTela;
}
/** Mais do que isto é engano: nenhuma cozinha tem tantas pias só de lavar as mãos. */
const PIAS_NO_MAXIMO = 30;

/**
 * AS PIAS DE LAVAR AS MÃOS (fase S3; SA-7; mig 637): a lista da loja e a foto do cartaz colado em cada uma. A foto sobe pela rota de mídia de
 * sempre, e aqui só se guarda o endereço dela, conferido: o de outra empresa não entra.
 */
@Injectable()
export class PiasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async incluir(u: AuthUser, unidade: string | null, d: PiaNovaDto): Promise<PiaGravada> {
    return this.gravar(u, unidade, d.lojaId, async (tx, loja, quem) => {
      const pias = await lerPias(tx, u.tenantId, loja.id);
      if (pias.some((p) => mesmoNome(p.nome, d.nome))) return { feito: 'Esta pia já está na lista.', repetido: true };
      if (pias.length >= PIAS_NO_MAXIMO) recusar(`Uma loja tem até ${PIAS_NO_MAXIMO} pias na lista.`, 'PIAS_DEMAIS');
      const quando = instante(Date.now());
      const [nova] = linhas(
        await tx.execute(sql`
          insert into alimentos_pia (tenant_id, unidade_id, nome, criada_por, criada_por_nome, criada_em, atualizado_em)
          values (${u.tenantId}::uuid, ${loja.id}::uuid, ${d.nome}, ${quem.id}::uuid, ${quem.nome}, ${quando}, ${quando}) returning id::text as id`),
      );
      await anotar(this.auditoria, tx, u, 'pia', { pia: d.nome }, { unidadeId: loja.id, tipo: 'alimentos_pia', id: String(nova.id) });
      return { feito: 'Guardado. Falta a foto do cartaz colado.' };
    });
  }

  async mudarNome(u: AuthUser, unidade: string | null, id: string, d: PiaMudadaDto): Promise<PiaGravada> {
    return this.naPia(u, unidade, id, d, async (tx, loja, quem, pia, conferir) => {
      if (pia.nome === d.nome) return { feito: 'Já estava assim.', repetido: true };
      conferir();
      const outra = (await lerPias(tx, u.tenantId, loja.id)).find((p) => p.id !== id && mesmoNome(p.nome, d.nome));
      if (outra) throw conflito(`Já existe uma pia com o nome "${outra.nome}".`, 'NOME_REPETIDO');
      await this.mudar(tx, u, id, sql`nome = ${d.nome}`);
      await anotar(this.auditoria, tx, u, 'pia_mudada', { pia: d.nome, de: pia.nome }, { unidadeId: loja.id, tipo: 'alimentos_pia', id });
      return { feito: 'Guardado.' };
    });
  }

  async porFoto(u: AuthUser, unidade: string | null, id: string, d: FotoDaPiaDto): Promise<PiaGravada> {
    const ref = fotoDaEmpresa(d.fotoRef, u.tenantId);
    return this.naPia(u, unidade, id, d, async (tx, loja, quem, pia, conferir) => {
      if (pia.fotoRef === ref) return { feito: 'Foto guardada.', repetido: true };
      conferir();
      await this.mudar(tx, u, id, sql`foto_ref = ${ref}, foto_em = ${instante(Date.now())}, foto_por = ${quem.id}::uuid, foto_por_nome = ${quem.nome}`);
      await anotar(this.auditoria, tx, u, 'pia_foto', { pia: pia.nome }, { unidadeId: loja.id, tipo: 'alimentos_pia', id });
      return { feito: 'Foto guardada.' };
    });
  }

  async tirar(u: AuthUser, unidade: string | null, id: string, d: ComVersaoDto): Promise<PiaGravada> {
    return this.naPia(u, unidade, id, d, async (tx, loja, quem, pia, conferir) => {
      conferir();
      await this.mudar(tx, u, id, sql`tirada_em = ${instante(Date.now())}, tirada_por = ${quem.id}::uuid, tirada_por_nome = ${quem.nome}`);
      await anotar(this.auditoria, tx, u, 'pia_tirada', { pia: pia.nome }, { unidadeId: loja.id, tipo: 'alimentos_pia', id });
      return { feito: `"${pia.nome}" saiu da lista.` };
    });
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────────

  private async mudar(tx: Executor, u: AuthUser, id: string, o: SQL): Promise<void> {
    await tx.execute(sql`update alimentos_pia set ${o}, atualizado_em = ${instante(Date.now())} where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and tirada_em is null`);
  }

  private async gravar(
    u: AuthUser, unidade: string | null, lojaId: string, fazer: (tx: Executor, loja: LojaDaCozinha, quem: Quem) => Promise<{ feito: string; repetido?: boolean }>,
  ): Promise<PiaGravada> {
    exigirDisponivel();
    exigirQueGrave(u);
    const loja = await aLojaDaGravacao(this.db, u, unidade, lojaId);
    const { feito, repetido = false } = await naVezDaEmpresa(this.db, u.tenantId, (tx) => fazer(tx, loja, quemFaz(u)));
    return { feito, repetido, pias: await this.daLoja(this.db, u, loja) };
  }

  /** `conferir` compara a versão que a tela mostrou: quem chama decide antes se já estava assim. */
  private naPia(
    u: AuthUser, unidade: string | null, id: string, d: ComVersaoDto,
    fazer: (tx: Executor, loja: LojaDaCozinha, quem: Quem, pia: PiaLida, conferir: () => void) => Promise<{ feito: string; repetido?: boolean }>,
  ): Promise<PiaGravada> {
    return this.gravar(u, unidade, d.lojaId, async (tx, loja, quem) => {
      const [pia] = await lerPias(tx, u.tenantId, loja.id, id);
      if (!pia) throw naoAchei('Esta pia não está mais na lista.', 'PIA_NAO_ENCONTRADA');
      const agora = await this.daLoja(tx, u, loja);
      return fazer(tx, loja, quem, pia, () => {
        if (pia.versao !== d.versao) throw conflito('Esta pia mudou depois que você abriu. Nada foi gravado: confira de novo.', 'MUDOU', { pias: agora });
      });
    });
  }

  private async daLoja(ex: Executor, u: AuthUser, loja: LojaDaCozinha): Promise<PiasNaTela> {
    return piasNaTela(await lerPias(ex, u.tenantId, loja.id), relogioDaLoja(loja.fuso));
  }
}

const mesmoNome = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
