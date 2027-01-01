import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { padraoPorFotoDisponivel } from '../../common/padrao-por-foto';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { AvisarOGerente } from './camera.nomes';
import { derivarAsCertas } from './derivar-as-certas';
import type { AjustesDasFotosDto } from './dto/fotos.dto';
import { anotarFoto, conflito, ehPresidente, exigirFotos, exigirPresidente, lerAjuste, naVez, type AjusteDaPeca, type Executor } from './foto.comum';
import { gravarAvisarOGerente, lerAvisarOGerente } from './quem-recebe-as-fotos';

const CAMPOS = ['compararFoto', 'pedirOutra', 'quandoAcabando'] as const;
export interface AjustesDasFotosNaTela extends Pick<AjusteDaPeca, (typeof CAMPOS)[number] | 'versao'> {
  /** Quando o Mister avisa o gerente. Mora na regra dos avisos do Mister: não tem a versão desta linha. */
  avisarGerente: AvisarOGerente;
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

  async naTela(u: AuthUser, a: AjusteDaPeca, ex: Executor = this.db): Promise<AjustesDasFotosNaTela> {
    return { compararFoto: a.compararFoto, pedirOutra: a.pedirOutra, quandoAcabando: a.quandoAcabando, avisarGerente: await lerAvisarOGerente(ex, u.tenantId), versao: a.versao, podeMudar: ehPresidente(u) };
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
      if (mudam.length && antes.versao !== d.versao)
        throw conflito('Os ajustes mudaram depois que você abriu. Nada foi gravado: confira de novo.', 'MUDOU', { ajustes: await this.naTela(u, antes, tx) });
      const aviso = d.avisarGerente ? await gravarAvisarOGerente(tx, u, d.avisarGerente) : null;
      const mudouOAviso = !!aviso && aviso.antes !== aviso.vale;
      if (mudam.length) {
        await tx.execute(sql`
          insert into camera_foto_ajuste (tenant_id, comparar_foto, pedir_outra, quando_acabando) values (${u.tenantId}::uuid, ${novo.compararFoto}, ${novo.pedirOutra}, ${novo.quandoAcabando})
          on conflict (tenant_id) do update set comparar_foto = excluded.comparar_foto, pedir_outra = excluded.pedir_outra, quando_acabando = excluded.quando_acabando, versao = camera_foto_ajuste.versao + 1,
            updated_at = clock_timestamp()`);
        await derivarAsCertas(tx, { ligada: padraoPorFotoDisponivel(), tenantId: u.tenantId });
      }
      if (!mudam.length && !mudouOAviso) return;
      const dito = (x: typeof novo, avisarGerente?: AvisarOGerente) => ({ ...Object.fromEntries(mudam.map((k) => [k, x[k]])), ...(mudouOAviso && { avisarGerente }) });
      await anotarFoto(this.auditoria, tx, u, 'ajustes', { de: dito(antes, aviso?.antes), para: dito(novo, aviso?.vale) }, { unidadeId: null, tipo: 'camera_foto_ajuste', id: u.tenantId });
    });
    return this.naTela(u, await lerAjuste(this.db, u.tenantId));
  }
}
