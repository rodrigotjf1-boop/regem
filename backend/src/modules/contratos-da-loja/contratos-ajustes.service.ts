import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { transacaoComDepois } from '../../common/transacao-com-depois';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService, SO_O_PRESIDENTE_LE } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { type AjusteDosContratos, conflito, exigirLigada, exigirPresidente, lerAjuste, linhas, nomeDoAutor, pegarAVez, recusar, TEXTOS } from './contratos.comum';
import { autorDe } from './contratos-gravacao.service';
import { AjustesDto } from './dto/contratos-da-loja.dto';

export type AjustesNaTela = AjusteDosContratos & { versao: number };

/** Os dois ajustes dos contratos, da empresa inteira. Só o presidente vê e muda. */
@Injectable()
export class ContratosAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(user: AuthUser): Promise<AjustesNaTela> {
    exigirLigada();
    exigirPresidente(user);
    const { ajuste, versao } = await lerAjuste(this.db, user.tenantId);
    return { ...ajuste, versao };
  }

  /** Só os que mudaram viajam. O mesmo pedido outra vez não grava de novo; outra pessoa mudou no meio: recusa com o que ficou. */
  async mudar(user: AuthUser, corpo: unknown): Promise<AjustesNaTela & { ok: true; repetido?: true }> {
    exigirLigada();
    exigirPresidente(user);
    const { versao, ...veio } = lerPelaPorta(AjustesDto, corpo);
    const pedido = Object.entries(veio).filter(([, v]) => v !== undefined && v !== null);
    if (!pedido.length) recusar('Diga qual ajuste mudou.', 'CORPO_INVALIDO');
    const autor = autorDe(user);
    return transacaoComDepois(this.db, async (tx, depois) => {
      await pegarAVez(tx, user.tenantId, 'ajustes');
      const antes = await lerAjuste(tx, user.tenantId);
      const mudou = pedido.filter(([k, v]) => (antes.ajuste as Record<string, unknown>)[k] !== v).map(([k]) => k);
      if (!mudou.length) return { ok: true, repetido: true, ...antes.ajuste, versao: antes.versao };
      if (antes.versao !== versao) throw conflito(TEXTOS.ajustesMudaram, 'AJUSTES_MUDARAM', { ...antes.ajuste, versao: antes.versao });
      const novo = { ...antes.ajuste, ...Object.fromEntries(pedido) } as AjusteDosContratos;
      const [l] = linhas(
        await tx.execute(sql`
          insert into contrato_loja_ajuste (tenant_id, primeiro_aviso, conferir_reajuste, mudado_por, mudado_por_nome)
          values (${user.tenantId}::uuid, ${novo.primeiroAviso}, ${novo.conferirReajuste}, ${user.colaboradorId}::uuid, ${nomeDoAutor(autor)})
          on conflict (tenant_id) do update set primeiro_aviso = excluded.primeiro_aviso, conferir_reajuste = excluded.conferir_reajuste, versao = contrato_loja_ajuste.versao + 1,
                 mudado_por = excluded.mudado_por, mudado_por_nome = excluded.mudado_por_nome, updated_at = clock_timestamp()
          returning versao`),
      );
      depois(() =>
        this.auditoria.registrar({
          tenantId: user.tenantId, atorId: user.colaboradorId, atorPerfil: user.categoria, tipo: 'gestao', acao: `${SO_O_PRESIDENTE_LE}contrato_ajustes`, detalhe: { mudou }, unidadeId: null,
          entidadeTipo: 'contrato_loja_ajuste', entidadeId: null,
        }),
      );
      return { ok: true, ...novo, versao: Number(l.versao) };
    });
  }
}
