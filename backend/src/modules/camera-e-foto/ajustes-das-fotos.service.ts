import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { padraoPorFotoDisponivel } from '../../common/padrao-por-foto';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { derivarAsCertas } from './derivar-as-certas';
import type { AjustesDasFotosDto } from './dto/fotos.dto';
import { anotarFoto, conflito, ehPresidente, exigirFotos, exigirPresidente, lerAjuste, naVez, type AjusteDaPeca } from './foto.comum';

const CAMPOS = ['compararFoto', 'pedirOutra', 'quandoAcabando'] as const;
export interface AjustesDasFotosNaTela extends Pick<AjusteDaPeca, (typeof CAMPOS)[number] | 'versao'> {
  /** Só o presidente muda. */
  podeMudar: boolean;
}

/** OS AJUSTES DAS FOTOS, um conjunto por empresa. Os do caixa moram na mesma linha e nunca saem por aqui: o gerente lê estes. */
@Injectable()
export class AjustesDasFotosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  naTela(u: AuthUser, a: AjusteDaPeca): AjustesDasFotosNaTela {
    return { compararFoto: a.compararFoto, pedirOutra: a.pedirOutra, quandoAcabando: a.quandoAcabando, versao: a.versao, podeMudar: ehPresidente(u) };
  }
  async ler(u: AuthUser): Promise<AjustesDasFotosNaTela> {
    exigirFotos();
    return this.naTela(u, await lerAjuste(this.db, u.tenantId));
  }

  /** Só o que veio muda; o resto fica como está. O que a loja precisa saber desce na mesma gravação. */
  async mudar(u: AuthUser, d: AjustesDasFotosDto): Promise<AjustesDasFotosNaTela> {
    exigirFotos();
    exigirPresidente(u);
    await naVez(this.db, 'foto', u.tenantId, async (tx) => {
      const antes = await lerAjuste(tx, u.tenantId);
      const novo = { compararFoto: d.compararFoto ?? antes.compararFoto, pedirOutra: d.pedirOutra ?? antes.pedirOutra, quandoAcabando: d.quandoAcabando ?? antes.quandoAcabando };
      const mudam = CAMPOS.filter((k) => novo[k] !== antes[k]);
      if (!mudam.length) return;
      if (antes.versao !== d.versao) throw conflito('Os ajustes mudaram depois que você abriu. Nada foi gravado: confira de novo.', 'MUDOU', { ajustes: this.naTela(u, antes) });
      await tx.execute(sql`
        insert into camera_foto_ajuste (tenant_id, comparar_foto, pedir_outra, quando_acabando) values (${u.tenantId}::uuid, ${novo.compararFoto}, ${novo.pedirOutra}, ${novo.quandoAcabando})
        on conflict (tenant_id) do update set comparar_foto = excluded.comparar_foto, pedir_outra = excluded.pedir_outra, quando_acabando = excluded.quando_acabando, versao = camera_foto_ajuste.versao + 1,
          updated_at = clock_timestamp()`);
      await derivarAsCertas(tx, { ligada: padraoPorFotoDisponivel(), tenantId: u.tenantId });
      const dito = (x: typeof novo) => Object.fromEntries(mudam.map((k) => [k, x[k]]));
      await anotarFoto(this.auditoria, tx, u, 'ajustes', { de: dito(antes), para: dito(novo) }, { unidadeId: null, tipo: 'camera_foto_ajuste', id: u.tenantId });
    });
    return this.naTela(u, await lerAjuste(this.db, u.tenantId));
  }
}
