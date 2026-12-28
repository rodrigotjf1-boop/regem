import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import type { OndeFica } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { AJUSTES_DA_GORJETA, type AjustesDosPrazos } from './ajustes';
import { diaSeguroNosAjustes, type AvisoNosAjustes } from './avisos-dos-prazos';
import { SalvarAjustesDto } from './dto/prazos-pessoas.dto';
import { regraNosAjustes } from './gorjeta/gorjeta-na-tela';
import { lerRegraDeCadaLoja } from './gorjeta/gorjeta.leitura';
import {
  anotar, conflito, empresaEContador, exigirDisponivel, exigirPresidente, lerAjustes, linhas, naVezDaEmpresa, quemFaz, recusa, versaoDe, type Executor,
} from './prazos-pessoas.comum';
import { CADASTRO_DO_CONTADOR } from './textos';

// OS AJUSTES dos prazos das pessoas: um conjunto por empresa, só do presidente. O que não se desliga (o último dia seguro da rescisão e do
// papel das férias, o PIN, quem vê salário e piso) não tem campo.

export interface AjustesNaTela {
  versao: string;
  valores: AjustesDosPrazos;
  /** Quem recebe os recados: o do cadastro da empresa. Aqui só se diz quem é e onde se muda. */
  contador: { nome: string | null; temWhatsapp: boolean; onde: OndeFica };
  /** Como cada loja divide a gorjeta. A regra é por loja e se muda na parte "Gorjeta": aqui só se lê. */
  gorjeta: { id: string; loja: string; texto: string }[];
  /** O aviso do último dia seguro da rescisão e das férias. Liga e desliga no Mister: aqui só se lê. */
  diaSeguro: AvisoNosAjustes;
}

/** Sem escolha da empresa, ele nasce ligado. */
async function diaSeguroLigado(ex: Executor, tenantId: string): Promise<boolean> {
  const [regra] = linhas(await ex.execute(sql`select ligado from mister_aviso_regra where tenant_id = ${tenantId}::uuid and tipo = 'prazo_dia_seguro'`));
  return regra?.ligado !== false;
}

/** Sempre na mesma ordem: a versão é a do que a tela mostrou. */
const versaoDosAjustes = (a: AjustesDosPrazos): string =>
  versaoDe([
    a.avisoDaExperiencia, a.primeiroAvisoDeFerias, a.afastamentoCom, a.lembrarDoReajuste, a.mostrarOsMeses, a.feriasJuntas, a.gerenciaVe, a.prepararRecado,
    a.gorjetaPessoaVe, a.gorjetaGerenciaVe,
  ]);

async function gravarOsDosPrazos(tx: Executor, u: AuthUser, a: AjustesDosPrazos): Promise<void> {
  const quem = quemFaz(u);
  await tx.execute(sql`
    insert into prazo_pessoa_ajuste as x
           (tenant_id, aviso_experiencia, primeiro_aviso_ferias, afastamento_com, lembrar_reajuste, mostrar_meses, ferias_juntas, gerencia_ve, preparar_recado,
            atualizado_por, atualizado_por_nome)
    values (${u.tenantId}::uuid, ${a.avisoDaExperiencia}::smallint, ${a.primeiroAvisoDeFerias}::smallint, ${a.afastamentoCom}::smallint, ${a.lembrarDoReajuste},
            ${a.mostrarOsMeses}, ${a.feriasJuntas}::smallint, ${a.gerenciaVe}, ${a.prepararRecado}, ${quem.id}::uuid, ${quem.nome})
    on conflict (tenant_id) do update
       set aviso_experiencia = excluded.aviso_experiencia, primeiro_aviso_ferias = excluded.primeiro_aviso_ferias, afastamento_com = excluded.afastamento_com,
           lembrar_reajuste = excluded.lembrar_reajuste, mostrar_meses = excluded.mostrar_meses, ferias_juntas = excluded.ferias_juntas,
           gerencia_ve = excluded.gerencia_ve, preparar_recado = excluded.preparar_recado, atualizado_por = excluded.atualizado_por,
           atualizado_por_nome = excluded.atualizado_por_nome, atualizado_em = clock_timestamp()`);
}

async function gravarOsDaGorjeta(tx: Executor, u: AuthUser, a: AjustesDosPrazos): Promise<void> {
  const quem = quemFaz(u);
  await tx.execute(sql`
    insert into gorjeta_ajuste as x (tenant_id, pessoa_ve, gerencia_ve, atualizado_por, atualizado_por_nome)
    values (${u.tenantId}::uuid, ${a.gorjetaPessoaVe}, ${a.gorjetaGerenciaVe}, ${quem.id}::uuid, ${quem.nome})
    on conflict (tenant_id) do update
       set pessoa_ve = excluded.pessoa_ve, gerencia_ve = excluded.gerencia_ve, atualizado_por = excluded.atualizado_por,
           atualizado_por_nome = excluded.atualizado_por_nome, atualizado_em = clock_timestamp()`);
}

@Injectable()
export class PrazosPessoasAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(u: AuthUser): Promise<AjustesNaTela> {
    exigirDisponivel();
    exigirPresidente(u);
    const valores = await lerAjustes(this.db, u.tenantId);
    const { contador } = await empresaEContador(this.db, u.tenantId);
    const lojas = await lerRegraDeCadaLoja(this.db, u.tenantId);
    return {
      versao: versaoDosAjustes(valores), valores,
      contador: { nome: contador?.nome ?? null, temWhatsapp: !!contador?.whatsapp, onde: CADASTRO_DO_CONTADOR },
      gorjeta: lojas.map((l) => ({ id: l.id, loja: l.nome, texto: regraNosAjustes(l.regra) })),
      diaSeguro: diaSeguroNosAjustes(await diaSeguroLigado(this.db, u.tenantId)),
    };
  }

  /** Só o que veio muda. Já está como a pessoa pediu: nada é gravado, e a rede que repete recebe a mesma resposta. */
  async salvar(u: AuthUser, corpo: unknown): Promise<{ feito: true; repetido: boolean; ajustes: AjustesNaTela }> {
    exigirDisponivel();
    exigirPresidente(u);
    const { versao, ...veio } = lerPelaPorta(SalvarAjustesDto, corpo);
    const pedidos = Object.entries(veio).filter(([, v]) => v !== undefined) as Array<[keyof AjustesDosPrazos, number | boolean]>;
    if (!pedidos.length) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');
    const gravou = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const antes = await lerAjustes(tx, u.tenantId);
      const mudou = pedidos.filter(([k, v]) => antes[k] !== v);
      if (!mudou.length) return 'ja_estava' as const;
      if (versaoDosAjustes(antes) !== versao) return 'mudou' as const;
      const a: AjustesDosPrazos = { ...antes, ...Object.fromEntries(mudou) };
      const daGorjeta = mudou.filter(([k]) => AJUSTES_DA_GORJETA.has(k)).length;
      if (daGorjeta) await gravarOsDaGorjeta(tx, u, a);
      if (daGorjeta < mudou.length) await gravarOsDosPrazos(tx, u, a);
      await anotar(this.auditoria, tx, u, 'ajustes', { de: Object.fromEntries(mudou.map(([k]) => [k, antes[k]])), para: Object.fromEntries(mudou) });
      return 'gravou' as const;
    });
    const ajustes = await this.ler(u);
    if (gravou === 'mudou') throw conflito('Os ajustes mudaram depois que você abriu. Nada foi gravado: confira de novo.', 'AJUSTES_MUDARAM', { ajustes });
    return { feito: true, repetido: gravou === 'ja_estava', ajustes };
  }
}
