import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO, somarDias } from '../../common/data';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { DeixarDto } from './dto/lucro.dto';
import { lerAdiados, lerCustosQueMudaram, porPrato } from './lucro-guardado.leitura';
import { lerAjuste, type Ajuste } from './lucro-ajustes.service';
import { LucroPrecoService } from './lucro-preco.service';
import { LucroReajusteService } from './lucro-reajuste.service';
import { ehPresidente, exigirLigado, exigirLojas, exigirPresidente, linhas, naAuditoria, naoAchei, proibido, veValores } from './lucro.comum';
import { DIAS_DO_LUCRO } from './lucro.leitura';
import { QuadroDoLucroService } from './quadro-do-lucro.service';
import { fichasQueFaltam, notasAConferir, telaDoLucro, type TelaDoGerente, type TelaDoLucro } from './tela-do-lucro';

/** Quantos dias "Deixar assim" segura um prato. */
export const DIAS_DO_DEIXAR = 7;

/** Quem vê custo, sobra e taxa: o presidente e, quando ele liga, o gerente que vê os valores em R$ (LP-14). */
export const veOLucro = (u: Pick<AuthUser, 'categoria' | 'permissoes'>, ajuste: Pick<Ajuste, 'gerenteVe'>): boolean =>
  ehPresidente(u) || (u.categoria === 'gerente' && ajuste.gerenteVe && veValores(u));

/** A TELA "LUCRO DE CADA PRATO" (LP-1): o quadro inteiro para quem vê o lucro, e só o que falta fazer para o gerente. */
@Injectable()
export class LucroDoPratoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly quadro: QuadroDoLucroService,
    private readonly preco: LucroPrecoService,
    private readonly auditoria: AuditoriaService,
    private readonly reajuste: LucroReajusteService,
  ) {}

  /** Sem banco: a tela pergunta antes de mostrar a aba. */
  disponivel(): { ligado: boolean } {
    return { ligado: lucroDoPratoLigado() };
  }

  async ler(u: AuthUser, unidade: string | null, hoje: string = hojeISO()): Promise<TelaDoLucro | TelaDoGerente> {
    exigirLigado();
    if (!ehPresidente(u) && u.categoria !== 'gerente') throw proibido('O lucro de cada prato é do presidente e do gerente.', 'SO_GESTAO');
    const { tenantId } = u;
    const lojas = await exigirLojas(this.db, u, unidade);
    const [ajuste, q, mudaram] = await Promise.all([
      lerAjuste(this.db, tenantId), this.quadro.ler(tenantId, lojas, hoje), lerCustosQueMudaram(this.db, tenantId, lojas.map((l) => l.id), somarDias(hoje, 1 - DIAS_DO_LUCRO)),
    ]);
    const tarefas = () => [...fichasQueFaltam(q), ...notasAConferir(q, mudaram)];
    if (!veOLucro(u, ajuste)) return { vista: 'gerente', hoje, loja: lojas.map((l) => l.nome).join(', '), tarefas: tarefas() };

    // Só o presidente muda preço, adia e volta: para o gerente que vê o lucro, o que pede uma decisão são as tarefas dele.
    const muda = ehPresidente(u);
    const [doAno, adiados, voltam] = await Promise.all([
      this.reajuste.doQuadro(tenantId, lojas, q, ajuste.inflacao), muda ? lerAdiados(this.db, tenantId, hoje) : new Map<string, string>(), muda ? this.preco.queVoltam(tenantId) : new Map(),
    ]);
    const lado = { mostrarTipos: ajuste.mostrarTipos, adiados, mudaram: porPrato(mudaram), voltam, noReajuste: new Set(doAno.pratos.map((p) => p.prato)) };
    return { ...telaDoLucro(q, lojas, lado, { quantos: doAno.pratos.length, nomes: doAno.pratos.map((p) => p.nome) }, muda), tarefas: muda ? null : tarefas() };
  }

  /** "Deixar assim": o prato sai do que pede uma decisão por uma semana. Nada muda no preço nem na lista. */
  async deixar(u: AuthUser, corpo: unknown, hoje: string = hojeISO()): Promise<{ prato: string; ate: string }> {
    exigirLigado();
    exigirPresidente(u);
    const { prato } = lerPelaPorta(DeixarDto, corpo);
    const [produto, variacao] = prato.split(':');
    const [achado] = linhas(await this.db.execute(sql`
      select p.nome || coalesce(', ' || v.nome, '') as nome from produto p
        left join produto_variacao v on v.id = ${variacao ?? null}::uuid and v.produto_id = p.id and v.tenant_id = p.tenant_id and v.deleted_at is null
       where p.id = ${produto}::uuid and p.tenant_id = ${u.tenantId}::uuid and p.deleted_at is null ${variacao ? sql`and v.id is not null` : sql``}`));
    if (!achado) throw naoAchei('Este prato não está mais no cardápio. Abra a tela de novo.', 'PRATO_NAO_ENCONTRADO');
    const ate = somarDias(hoje, DIAS_DO_DEIXAR);
    await this.db.execute(sql`
      insert into lucro_adiado as a (tenant_id, prato, ate, quem_id, quem_nome) values (${u.tenantId}::uuid, ${prato}, ${ate}::date, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
      on conflict (tenant_id, prato) do update set ate = excluded.ate, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, em = clock_timestamp()`);
    await this.auditoria.registrar(naAuditoria(u, 'adiou_prato_no_lucro', { nome: achado.nome, ate }, 'produto', produto));
    return { prato, ate };
  }
}
