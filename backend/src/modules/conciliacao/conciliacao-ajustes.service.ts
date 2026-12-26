import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CADASTRO_DO_CONTADOR, type OndeFica } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { ConciliacaoPinService } from './conciliacao-pin.service';
import { conflito, exigirDisponivel, exigirPresidente, recusa } from './conciliacao.comum';
import { AJUSTES_DE_FABRICA, lerAjustes, lerContador, lerResumoVaiPara, type AjustesDaEmpresa } from './conciliacao.fontes';
import type { SalvarAjustesDto } from './dto/conciliacao.dto';

/** Onde cada ajuste fica: o nome dele na tela e a coluna de `conciliacao_config`. */
const COLUNAS: Record<keyof AjustesDaEmpresa, string> = {
  diasDeEspera: 'dias_de_espera',
  avisoMinimoCentavos: 'aviso_minimo_centavos',
  lembrarExtrato: 'lembrar_extrato',
  avisarNaoCaiu: 'avisar_nao_caiu',
  avisarTaxa: 'avisar_taxa',
  avisarGolpe: 'avisar_golpe',
  avisarMesBateu: 'avisar_mes_bateu',
  resumoContadora: 'resumo_contadora',
  lembrarFecharDia: 'lembrar_fechar_dia',
};
const AJUSTES = Object.keys(COLUNAS) as (keyof AjustesDaEmpresa)[];

/** Quem recebe o resumo do mês fechado: o cadastro de agora, onde ele se muda e, com o resumo ligado, o endereço que vale. */
export interface ContadorDosAjustes {
  nome: string | null;
  email: string | null;
  onde: OndeFica;
  resumoVaiPara: string | null;
}
export interface AjustesDaTela {
  ajustes: AjustesDaEmpresa;
  deFabrica: AjustesDaEmpresa;
  contador: ContadorDosAjustes;
}

/**
 * OS AJUSTES DA CONCILIAÇÃO, da empresa inteira e só do presidente. O repasse retido avisa sempre e não tem ajuste. Ligar o resumo do mês
 * fechado à contabilidade pede o PIN (CN-18): é o único dado daqui que sai para outra pessoa, e só com os totais. O gerente também muda o
 * cadastro do contador: por isso o endereço que vale é o que o presidente viu e confirmou, e não o do cadastro no dia do envio. Com o
 * resumo já ligado, trocar o endereço é a mesma confirmação; até lá, o resumo continua indo ao de antes.
 */
@Injectable()
export class ConciliacaoAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pins: ConciliacaoPinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(user: AuthUser): Promise<AjustesDaTela> {
    exigirDisponivel();
    exigirPresidente(user);
    return this.daTela(user.tenantId);
  }

  private async daTela(tenantId: string): Promise<AjustesDaTela> {
    const [ajustes, contador, resumoVaiPara] = await Promise.all([lerAjustes(this.db, tenantId), lerContador(this.db, tenantId), lerResumoVaiPara(this.db, tenantId)]);
    return { ajustes, deFabrica: { ...AJUSTES_DE_FABRICA }, contador: { nome: contador?.nome ?? null, email: contador?.email ?? null, onde: CADASTRO_DO_CONTADOR, resumoVaiPara } };
  }

  /** Grava só o que veio (V16). O PIN só é pedido, e só é conferido, para dizer a quem o resumo vai: ao ligar e ao trocar o endereço. */
  async salvar(user: AuthUser, c: SalvarAjustesDto): Promise<AjustesDaTela & { feito: string }> {
    exigirDisponivel();
    exigirPresidente(user);
    const { tenantId } = user;
    const vieram = AJUSTES.filter((k) => c[k] !== undefined);
    if (c.resumoPara !== undefined && c.resumoContadora !== true) throw recusa('resumoPara: vai só com o resumo à contabilidade ligado.', 'CORPO_INVALIDO');
    if (!vieram.length) throw recusa('Nenhum ajuste veio para salvar.', 'NADA_A_SALVAR');

    const [antes, iaPara] = await Promise.all([lerAjustes(this.db, tenantId), lerResumoVaiPara(this.db, tenantId)]);
    const mudam = vieram.filter((k) => c[k] !== antes[k]);
    const confirma = c.resumoContadora === true && (!antes.resumoContadora || (c.resumoPara !== undefined && c.resumoPara !== iaPara));
    if (confirma) {
      const email = (await lerContador(this.db, tenantId))?.email ?? null;
      if (!email) throw recusa(`Falta o e-mail da contabilidade. Cadastre em ${CADASTRO_DO_CONTADOR.texto}.`, 'SEM_EMAIL_DO_CONTADOR');
      if (c.resumoPara !== email) throw conflito('O e-mail da contabilidade mudou desde que você abriu. Confira o endereço de novo.', 'MUDOU');
      if (c.pin === undefined) throw recusa('Para mandar o resumo à contabilidade, digite o seu PIN de aprovação.', 'PIN_NECESSARIO');
      await this.pins.conferir(user, 'resumo', c.pin);
    }
    if (mudam.length || confirma) {
      await this.gravar(user, mudam, c, confirma);
      await this.auditoria.registrar({
        tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'financeiro',
        acao: 'conciliacao_ajustes',
        entidadeTipo: 'conciliacao',
        detalhe: { mudou: Object.fromEntries(mudam.map((k) => [k, { de: antes[k], para: c[k] }])), ...(confirma ? { resumoPara: { de: iaPara, para: c.resumoPara } } : {}) },
      });
    }
    return { ...(await this.daTela(tenantId)), feito: confirma ? 'Salvo com o PIN.' : 'Salvo.' };
  }

  /**
   * Uma instrução só: a coluna que não veio fica como está, mesmo que outra pessoa a tenha mudado agora. O endereço confirmado vai junto do
   * "ligado", também quando ele já estava ligado: se alguém desligou no meio, vale o que esta pessoa confirmou com o PIN.
   */
  private async gravar(user: AuthUser, mudam: readonly (keyof AjustesDaEmpresa)[], c: SalvarAjustesDto, confirma: boolean): Promise<void> {
    const chaves = confirma ? [...new Set([...mudam, 'resumoContadora' as const])] : mudam;
    const campos: { coluna: SQL; valor: SQL }[] = chaves.map((k) => ({ coluna: sql.raw(COLUNAS[k]), valor: sql`${c[k] as string | number | boolean | null}` }));
    if (confirma)
      campos.push(
        { coluna: sql.raw('resumo_email'), valor: sql`${c.resumoPara!}` },
        { coluna: sql.raw('resumo_ligado_por'), valor: sql`${user.colaboradorId}::uuid` },
        { coluna: sql.raw('resumo_ligado_em'), valor: sql`clock_timestamp()` },
      );
    campos.push({ coluna: sql.raw('atualizado_por'), valor: sql`${user.colaboradorId}::uuid` }, { coluna: sql.raw('atualizado_em'), valor: sql`clock_timestamp()` });
    const [colunas, valores] = [campos.map((x) => x.coluna), campos.map((x) => x.valor)].map((xs) => sql.join(xs, sql`, `));
    const trocas = sql.join(campos.map((x) => sql`${x.coluna} = excluded.${x.coluna}`), sql`, `);
    await this.db.execute(sql`
      insert into conciliacao_config (tenant_id, ${colunas}) values (${user.tenantId}::uuid, ${valores})
      on conflict (tenant_id) do update set ${trocas}`);
    // O resumo que ainda não saiu recomeça as tentativas, no endereço que a pessoa acabou de confirmar.
    if (confirma)
      await this.db.execute(sql`
        update conciliacao_fechamento set resumo_tentativas = 0, resumo_tentado_em = null
         where tenant_id = ${user.tenantId} and resumo_para is not null and resumo_em is null and reaberto_em is null`);
  }
}
