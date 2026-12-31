import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { servidoresAtrasados } from '../../common/servidores-da-empresa';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lojaDaTela } from '../cozinha/cozinha.comum';
import { BaseDoSalaoService, type ConfigDoSalao } from './base-do-salao.service';
import type { AjustesDoSalaoDto } from './dto/salao.dto';
import { NaContaService } from './na-conta.service';
import { anotar, asLojasDe, conflito, ehPresidente, exigirDisponivel, exigirPresidente, naVezDoSalao, quemFaz, type Executor, type LojaVista } from './salao.comum';

/**
 * A primeira versão do servidor da loja que mostra o aviso na comanda. ⚠️ Se a próxima release sair sem ele, este número sobe junto (o
 * `RELEASES.md` registra a dependência).
 */
export const VERSAO_DA_LOJA_QUE_AVISA = '1.30.26';

const CAMPOS = ['fotoMeses', 'avisarPreco', 'avisarNaComanda', 'listaDaNoite', 'baixarSom', 'recolherVaranda', 'avisarCobrancas', 'cursoDias', 'conferirEscala'] as const;
type Ajustes = Pick<ConfigDoSalao, (typeof CAMPOS)[number]>;
export interface AjustesDoSalaoNaTela extends Ajustes {
  loja: { id: string; nome: string };
  /** Com mais de uma, a tela mostra o seletor. */
  lojas: { id: string; nome: string }[];
  /** Só o presidente muda: o gerente vê os da loja dele. */
  podeMudar: boolean;
  temVaranda: boolean;
  /** O servidor desta loja ainda não mostra o aviso na comanda: a versão que falta. Nula: não há servidor, ou ele já mostra. */
  lojaSemAviso: string | null;
  versao: number;
}

/** OS AJUSTES DO SALÃO, um conjunto por loja. "Mexer na conta do cliente" não é ajuste: o Regem nunca mexe. */
@Injectable()
export class AjustesDoSalaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly naConta: NaContaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(u: AuthUser, unidade: string | null, lojaId?: string): Promise<AjustesDoSalaoNaTela> {
    exigirDisponivel();
    const lojas = await asLojasDe(this.db, u, unidade);
    return this.estado(this.db, u, lojaDaTela(lojas, lojaId), lojas);
  }

  /** Só o que veio muda; o resto fica como está. */
  async mudar(u: AuthUser, unidade: string | null, d: AjustesDoSalaoDto): Promise<AjustesDoSalaoNaTela> {
    exigirDisponivel();
    exigirPresidente(u);
    const lojas = await asLojasDe(this.db, u, unidade);
    const loja = lojaDaTela(lojas, d.lojaId);
    await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const { config: antes } = await this.base.uma(tx, u.tenantId, loja);
      const novo = Object.fromEntries(CAMPOS.map((k) => [k, d[k] ?? antes[k]])) as unknown as Ajustes;
      const mudam = CAMPOS.filter((k) => novo[k] !== antes[k]);
      if (!mudam.length) return;
      if (antes.versao !== d.versao) throw conflito('Os ajustes mudaram depois que você abriu. Nada foi gravado: confira de novo.', 'MUDOU', { ajustes: await this.estado(tx, u, loja, lojas) });
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into salao_config (unidade_id, tenant_id, foto_meses, avisar_preco, avisar_na_comanda, lista_da_noite, baixar_som, recolher_varanda, avisar_cobrancas, curso_dias, conferir_escala, mudado_por, mudado_por_nome)
        values (${loja.id}::uuid, ${u.tenantId}::uuid, ${novo.fotoMeses}::smallint, ${novo.avisarPreco}, ${novo.avisarNaComanda}, ${novo.listaDaNoite}, ${novo.baixarSom}, ${novo.recolherVaranda}, ${novo.avisarCobrancas},
                ${novo.cursoDias}::smallint, ${novo.conferirEscala}, ${quem.id}::uuid, ${quem.nome})
        on conflict (unidade_id) do update set foto_meses = excluded.foto_meses, avisar_preco = excluded.avisar_preco, avisar_na_comanda = excluded.avisar_na_comanda, lista_da_noite = excluded.lista_da_noite,
          baixar_som = excluded.baixar_som, recolher_varanda = excluded.recolher_varanda, avisar_cobrancas = excluded.avisar_cobrancas, curso_dias = excluded.curso_dias, conferir_escala = excluded.conferir_escala, versao = salao_config.versao + 1, mudado_por = excluded.mudado_por, mudado_por_nome = excluded.mudado_por_nome,
          updated_at = clock_timestamp()`);
      await this.naConta.derivar(tx, u.tenantId, [loja]);
      const dito = (x: Ajustes) => Object.fromEntries(mudam.map((k) => [k, x[k]]));
      await anotar(this.auditoria, tx, u, 'ajustes', { de: dito(antes), para: dito(novo) }, { unidadeId: loja.id, tipo: 'salao_config', id: loja.id });
    });
    return this.estado(this.db, u, loja, lojas);
  }

  private async estado(ex: Executor, u: AuthUser, loja: LojaVista, lojas: readonly LojaVista[]): Promise<AjustesDoSalaoNaTela> {
    const { config } = await this.base.uma(ex, u.tenantId, loja);
    const [velho] = await servidoresAtrasados(ex, u.tenantId, VERSAO_DA_LOJA_QUE_AVISA, loja.id);
    return {
      loja: { id: loja.id, nome: loja.nome }, lojas: lojas.map((l) => ({ id: l.id, nome: l.nome })), podeMudar: ehPresidente(u), temVaranda: config.respostas?.varanda === true,
      lojaSemAviso: velho ? VERSAO_DA_LOJA_QUE_AVISA : null,
      ...(Object.fromEntries(CAMPOS.map((k) => [k, config[k]])) as unknown as Ajustes), versao: config.versao,
    };
  }
}
