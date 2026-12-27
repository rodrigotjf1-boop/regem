import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { exigirPresidente, instante, linhas, mudou, quemFaz, type Executor } from '../governo/governo.comum';
import type { PinDaPagina } from '../mister/mister-aprovacao';
import { AjustesDto } from './dto/pacote.dto';
import { PacotePessoasService, type PessoaNaTela, type Sugestao } from './pacote-pessoas.service';
import { PacotePinService } from './pacote-pin.service';
import { anotar, auditar, exigirDisponivel, naVezDaEmpresa, origemDe } from './pacote.comum';
import { O_QUE_VAI_DE_FABRICA, type OQueVai } from './pacote.partes';
import type { Cobranca } from './pacote.prazos';

// OS AJUSTES DO PACOTE: quando montar, o que vai, por quanto tempo o link vale e a cobrança do recibo. São do presidente e não pedem PIN: nenhum deles
// faz sair alguma coisa. Quem recebe mora em `pacote-pessoas.service.ts`. O que muda aqui vale para o mês que ainda não foi; o que já foi, não muda.

export type Ajustes = OQueVai & { diaDeMontar: number; cobranca: Cobranca; pedirGerencia: boolean; guias: boolean; validade: number };
export type AjustesGravados = Ajustes & { versao: number };
export const AJUSTES_DE_FABRICA: Readonly<Ajustes> = { ...O_QUE_VAI_DE_FABRICA, diaDeMontar: 1, cobranca: '3_e_7', pedirGerencia: true, guias: true, validade: 7 };

/** Cada ajuste e a coluna dele. */
const COLUNA: Readonly<Record<keyof Ajustes, string>> = {
  diaDeMontar: 'dia_de_montar', cobranca: 'cobranca', pedirGerencia: 'pedir_gerencia', compra: 'compra', bebida: 'bebida', extrato: 'extrato', ponto: 'ponto', regime: 'regime',
  validade: 'validade', guias: 'guias',
};
const AJUSTES = Object.keys(COLUNA) as (keyof Ajustes)[];

/** Sem a linha, valem os de fábrica. */
export async function lerAjustes(ex: Executor, tenantId: string, travar = false): Promise<AjustesGravados> {
  const [a] = linhas(await ex.execute(sql`
    select dia_de_montar as "diaDeMontar", cobranca, pedir_gerencia as "pedirGerencia", compra, bebida, extrato, ponto, regime, validade, guias, versao
      from pacote_ajuste where tenant_id = ${tenantId}::uuid ${travar ? sql`for update` : sql``}`));
  return a ? { ...a, diaDeMontar: Number(a.diaDeMontar), validade: Number(a.validade), versao: Number(a.versao) } : { ...AJUSTES_DE_FABRICA, versao: 0 };
}

export type AjustesNaTela = {
  ajustes: AjustesGravados; pessoas: PessoaNaTela[]; sugestao: Sugestao | null; canais: { email: boolean; whatsapp: 'cloud' | 'qr' | 'sem_whatsapp' }; pin: PinDaPagina;
  mudou: { por: string | null; em: string } | null;
};

@Injectable()
export class PacoteAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pessoas: PacotePessoasService,
    private readonly pin: PacotePinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ver(u: AuthUser): Promise<AjustesNaTela> {
    exigirDisponivel();
    exigirPresidente(u);
    const [ajustes, pessoas, sugestao, canais, pin, [ultima]] = await Promise.all([
      lerAjustes(this.db, u.tenantId), this.pessoas.lista(u.tenantId), this.pessoas.sugestao(u.tenantId), this.pessoas.canais(u.tenantId), this.pin.pagina(u),
      this.db.execute(sql`select atualizado_por_nome as por, atualizado_em as em from pacote_ajuste where tenant_id = ${u.tenantId}::uuid`).then(linhas),
    ]);
    return { ajustes, pessoas, sugestao, canais, pin, mudou: ultima ? { por: ultima.por ?? null, em: instante(ultima.em)! } : null };
  }

  /** Só o que mudou vem no corpo; o que não veio fica como está (V16). */
  async mudar(u: AuthUser, corpo: unknown): Promise<AjustesGravados> {
    exigirDisponivel();
    exigirPresidente(u);
    const { versao, ...pedido } = lerPelaPorta(AjustesDto, corpo);
    const quem = quemFaz(u);
    const feito = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const antes = await lerAjustes(tx, u.tenantId, true);
      const mudaram = AJUSTES.filter((k) => pedido[k] !== undefined && pedido[k] !== antes[k]);
      if (!mudaram.length) return { ajustes: antes, mudaram };
      if (antes.versao !== versao) throw mudou(antes);
      const novos: Ajustes = { ...antes, ...Object.fromEntries(mudaram.map((k) => [k, pedido[k]])) };
      const colunas = sql.join(AJUSTES.map((k) => sql.raw(COLUNA[k])), sql`, `);
      const valores = sql.join(AJUSTES.map((k) => sql`${novos[k]}`), sql`, `);
      const [{ versao: gravada }] = linhas(await tx.execute(sql`
        insert into pacote_ajuste (tenant_id, ${colunas}, versao, atualizado_por, atualizado_por_nome)
        values (${u.tenantId}::uuid, ${valores}, 1, ${quem.id}::uuid, ${quem.nome})
        on conflict (tenant_id) do update
           set ${sql.join(AJUSTES.map((k) => sql`${sql.raw(COLUNA[k])} = excluded.${sql.raw(COLUNA[k])}`), sql`, `)}, versao = pacote_ajuste.versao + 1,
               atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome, atualizado_em = clock_timestamp()
        returning versao`));
      await anotar(tx, u.tenantId, quem, { acao: 'ajustes', detalhe: { mudou: Object.fromEntries(mudaram.map((k) => [k, [antes[k], novos[k]]])) } });
      return { ajustes: { ...novos, versao: Number(gravada) }, mudaram };
    });
    if (feito.mudaram.length) await auditar(this.auditoria, u.tenantId, quem, 'ajustes', null, { mudou: feito.mudaram }, origemDe(u));
    return feito.ajustes;
  }
}
