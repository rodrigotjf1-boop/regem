import { Inject, Injectable } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService, SO_O_PRESIDENTE_LE } from '../auditoria/auditoria.service';
import {
  Autor, DetalheDoEvento, NAO_MUDA_O_PEDIDO, TEXTOS, TipoDoEvento, anotarNoPedido, conflito, lerEventos, linhas, nomeDoAutor, papelDe, type Executor,
} from './dados.comum';
import { AcaoDoPedido, PedidoParaAsAcoes, acoesDoPedido, precisaConferir } from './dados.regras';
import { CadastroDoPedido, cadastrosDosPedidos } from './o-cadastro';
import { PedidoComConta, PedidoLido, pedidosComConta, umPedido } from './pedido-lido';
import { PedidosLeituraService } from './pedidos-leitura.service';

/** O que toda escrita devolve: a tela relê o resto. */
export interface Guardado { id: string; numero: number; versao: number }
export const oGuardado = (p: Pick<PedidoLido, 'id' | 'numero' | 'versao'>): Guardado => ({ id: p.id, numero: p.numero, versao: p.versao });

/** O pedido seguro pela transação, com as contas de agora e o cadastro a que ele se liga. */
export interface NaVez {
  p: PedidoComConta;
  cadastro: CadastroDoPedido | null;
  para: PedidoParaAsAcoes;
}

/** O nome da ação na trilha: "dados.criar", "dados.conferiu"… O detalhe nunca leva o nome nem a fala da pessoa. */
export type AcaoNaTrilha =
  | 'dados.criar' | 'dados.cadastro' | 'dados.codigo' | 'dados.conferiu' | 'dados.nao_conferiu' | 'dados.lembrou' | 'dados.separou' | 'dados.fechou' | 'dados.cashback' | 'dados.apagou'
  | 'dados.copia' | 'dados.gravacao' | 'dados.ajustes' | 'dados.cameras' | 'dados.camera_acertou' | 'dados.camera_conferiu' | 'dados.folha'
  | 'dados.caso_abriu' | 'dados.caso_passo' | 'dados.caso_fotos' | AcaoSoDoPresidente;
/** As perguntas, a decisão e o que saiu num caso de vazamento: a gerência não recebe em resposta nenhuma (CD-13), nem pela tela de auditoria. */
const SO_DO_PRESIDENTE = [
  'dados.caso_respostas', 'dados.caso_corrigiu', 'dados.caso_dms', 'dados.caso_advogado', 'dados.caso_decidiu', 'dados.caso_avisou', 'dados.caso_declarou', 'dados.caso_completou',
] as const;
type AcaoSoDoPresidente = (typeof SO_DO_PRESIDENTE)[number];
/** De que é a linha da trilha, quando não é de um pedido. */
export interface NaTrilha { tipo: 'dados_pedido' | 'dados_camera_loja' | 'dados_folha_conferida' | 'dados_caso'; id: string; lojaId: string | null }

/**
 * A VEZ DO PEDIDO: o que toda escrita divide. A ordem é sempre a mesma: segura a linha, acha a repetição do próprio toque, confere a versão que a
 * pessoa viu (V141), confere se cabe (a mesma conta que a gaveta mostrou — V74) e só então grava, com o evento e a trilha na mesma transação. Rede
 * nenhuma aqui dentro (V167).
 */
@Injectable()
export class VezDoPedidoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly leitura: PedidosLeituraService,
    private readonly auditoria: AuditoriaService,
  ) {}

  naVez<T>(u: AuthUser, unidade: string | null, id: string, agora: Date, fn: (tx: any, v: NaVez) => Promise<T>): Promise<T> {
    return repetirNoImpasse(() => this.db.transaction(async (tx: any) => fn(tx, await this.lido(tx, u, unidade, id, agora, true))));
  }

  /** O mesmo, sem transação: o que dá para recusar antes de pedir o PIN. */
  olhar(u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<NaVez> {
    return this.lido(this.db, u, unidade, id, agora, false);
  }

  private async lido(ex: Executor, u: AuthUser, unidade: string | null, id: string, agora: Date, travar: boolean): Promise<NaVez> {
    const lido = await umPedido(ex, u, unidade, id, { travar });
    const [p] = await pedidosComConta(ex, u.tenantId, [lido], await this.leitura.folga(u.tenantId, ex), agora);
    const cadastro = (await cadastrosDosPedidos(ex, u.tenantId, [p.id])).get(p.id) ?? null;
    return { p, cadastro, para: this.leitura.paraAsAcoes(p, cadastro, null) };
  }

  /** É o pedido como a pessoa viu? */
  conferirVersao(p: PedidoLido, versao: number): void {
    if (p.versao !== versao) throw conflito(TEXTOS.mudou, 'MUDOU', { versao: p.versao });
  }

  /** Isto cabe neste pedido, para esta pessoa, agora? */
  conferirAcao(v: NaVez, u: { categoria: string }, acao: AcaoDoPedido): void {
    if (acoesDoPedido(v.para, papelDe(u)).includes(acao)) return;
    throw this.recusa(v, acao);
  }
  recusa(v: NaVez, acao: AcaoDoPedido) {
    if (v.p.feitoDia) return conflito(TEXTOS.jaFeito, 'JA_FEITO');
    if (acao === 'documento' || acao === 'codigo') return v.p.prova ? conflito(TEXTOS.jaConferido, 'JA_CONFERIDO') : conflito(TEXTOS.naoCabe, 'NAO_CABE');
    if (acao === 'separei' && v.p.separadoDia) return conflito(TEXTOS.jaSeparada, 'JA_SEPARADA');
    if ((acao === 'apagar' || acao === 'copia' || acao === 'corrigi') && precisaConferir(v.p.quer) && !v.p.prova) return conflito(TEXTOS.faltaConferir, 'FALTA_CONFERIR');
    return conflito(TEXTOS.naoCabe, 'NAO_CABE');
  }

  /**
   * É o mesmo toque de novo? O pedido está uma versão à frente da que a pessoa viu, e a última mudança é a dela, com a mesma escolha: a primeira
   * resposta se perdeu no caminho, e a segunda recebe o que já foi feito (V149).
   */
  async jaFoi(tx: Executor, p: PedidoLido, u: { colaboradorId: string }, versao: number, tipo: TipoDoEvento, detalhe: DetalheDoEvento = {}): Promise<boolean> {
    if (p.versao !== versao + 1) return false;
    const e = (await lerEventos(tx, p.tenantId, p.id)).filter((x) => !NAO_MUDA_O_PEDIDO.has(x.tipo)).pop();
    return !!e && e.tipo === tipo && e.porId === u.colaboradorId && Object.entries(detalhe).every(([k, v]) => (e.detalhe[k] ?? null) === v);
  }

  /**
   * Muda as colunas do pedido e sobe a versão; o evento e a trilha vão juntos. A linha já está segura por esta transação, e a versão nova é a que a
   * pessoa viu mais um: o "apagar" passa pela linha duas vezes (a limpeza da pessoa e o fecho), e ela só anda uma.
   */
  async mudar(
    tx: any, p: PedidoLido, quem: Autor, campos: readonly SQL[], evento: { tipo: TipoDoEvento; detalhe?: DetalheDoEvento }, acao: AcaoNaTrilha, detalhe: Record<string, unknown> = {},
  ): Promise<Guardado> {
    const [l] = linhas(
      await tx.execute(sql`
        update dados_pedido set ${sql.join([...campos, sql`versao = ${p.versao + 1}`, sql`atualizado_em = now()`], sql`, `)}
         where id = ${p.id}::uuid and tenant_id = ${p.tenantId}::uuid returning versao`),
    );
    await anotarNoPedido(tx, p.id, quem, evento.tipo, evento.detalhe ?? {});
    await this.trilha(tx, quem, acao, p, { ...evento.detalhe, ...detalhe });
    return { id: p.id, numero: p.numero, versao: Number(l.versao) };
  }

  /** Os trios de quem fez: a pessoa e o nome dela, como estava na hora. */
  quem(coluna: 'prova_por' | 'separado_por' | 'feito_por', q: Autor): SQL {
    return sql`${sql.raw(coluna)} = ${q.colaboradorId}::uuid, ${sql.raw(`${coluna}_nome`)} = ${nomeDoAutor(q)}`;
  }

  /** O código que ainda esperava resposta não vale mais: o pedido andou por outro caminho. */
  async fecharCodigo(tx: Executor, p: PedidoLido): Promise<void> {
    await tx.execute(sql`
      update dados_codigo set encerrado_em = now() where pedido_id = ${p.id}::uuid and tenant_id = ${p.tenantId}::uuid and usado_em is null and encerrado_em is null`);
  }

  trilha(tx: any, quem: Autor, acao: AcaoNaTrilha, p: { id: string; numero: number; lojaId: string | null } | null, detalhe: Record<string, unknown>): Promise<void> {
    return this.trilhaDe(tx, quem, acao, p && { tipo: 'dados_pedido', id: p.id, lojaId: p.lojaId }, p ? { numero: p.numero, ...detalhe } : detalhe);
  }
  async trilhaDe(tx: any, quem: Autor, acao: AcaoNaTrilha, de: NaTrilha | null, detalhe: Record<string, unknown>): Promise<void> {
    const escondida = (SO_DO_PRESIDENTE as readonly string[]).includes(acao);
    await this.auditoria.registrarNaTransacao(tx, {
      tenantId: quem.tenantId, atorId: quem.colaboradorId, atorPerfil: quem.categoria, tipo: 'lgpd', acao: `${escondida ? SO_O_PRESIDENTE_LE : ''}${acao}`, unidadeId: de?.lojaId ?? null,
      ...(de ? { entidadeTipo: de.tipo, entidadeId: de.id } : {}), detalhe, origem: quem.origem ?? 'web',
    });
  }
}
