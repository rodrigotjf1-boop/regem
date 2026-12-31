import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { dataNoFuso } from '../../../common/data';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { idDaRota } from '../../cozinha/dto/cozinha.dto';
import { LeituraDoRelogioDto, PedirRelogioDto, VersaoDoRelogioDto } from '../dto/consumo.dto';
import { conflito, ehPresidente, exigirLigado, exigirLojas, exigirPresidente, linhas, naAuditoria, naoAchei, proibido, recusa, type Executor, type Loja } from '../lucro.comum';
import { conferirALeitura, HORAS_ENTRE_AS_FOTOS, lerNumeroDoRelogio, numeroDoRelogio, type ProblemaDaLeitura } from '../relogio-da-agua';
import { daEscolhida } from '../taxas/taxas.service';
import { COLUNAS_DO_RELOGIO, lerRelogio, montarRelogio } from './relogio.leitura';
import { relogioNaTela, type RelogioLido, type RelogioNaTela } from './tela-do-consumo';

const PROBLEMA: Readonly<Record<ProblemaDaLeitura, { code: string; frase: (fechou: string) => string }>> = {
  para_tras: { code: 'LEITURA_PARA_TRAS', frase: (n) => `O número de agora é menor que o de ontem (${n}), e o relógio não anda para trás. Confira os dois. Se o de ontem saiu errado, comece de novo hoje, ao fechar.` },
  cedo: { code: 'LEITURA_CEDO', frase: () => `A primeira foto tem menos de ${HORAS_ENTRE_AS_FOTOS.menos} horas. A segunda é a de amanhã, ao abrir, antes de usar a água.` },
  tarde: { code: 'LEITURA_TARDE', frase: () => 'A primeira foto já passou da noite dela: a loja abriu no meio. Comece de novo hoje, ao fechar.' },
};

/**
 * AS DUAS FOTOS DO RELÓGIO DA ÁGUA (LP-13): o pedido, o número ao fechar e o número ao abrir. Vale o que a PESSOA conferiu, com a hora em que ela
 * mandou; a foto só propõe (`relogio-foto.service.ts`) e não fica guardada. O gerente manda as da loja dele; pedir, cancelar e dizer que
 * resolveu são do presidente. O Regem conta os litros e mais nada: quem confirma o que é, é o encanador.
 *
 * Um pedido aberto por loja (índice único). A ação leva a versão que a tela mostrou: a repetição do mesmo toque devolve o que já foi gravado, e
 * quem chega com a tela velha recebe 409 e vê como está agora (V141, V149).
 */
@Injectable()
export class RelogioService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O presidente quer ver, mesmo sem a conta ter subido. Já há um pedido aberto na loja: é ele que volta. */
  async pedir(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<RelogioNaTela & { repetido: boolean }> {
    exigirLigado();
    exigirPresidente(u);
    const [loja] = daEscolhida(await exigirLojas(this.db, u, unidade), lerPelaPorta(PedirRelogioDto, corpo).loja);
    const { r, novo } = await this.naVez(async (tx) => {
      const [nova] = linhas(
        await tx.execute(sql`
          insert into lucro_relogio as r (tenant_id, unidade_id, motivo, dia, pedido_por, pedido_por_nome, pedido_em)
          values (${u.tenantId}::uuid, ${loja.id}::uuid, 'pessoa', ${dataNoFuso(agora)}::date, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}, ${agora.toISOString()}::timestamptz)
          on conflict (unidade_id) where situacao = 'aberto' do nothing returning ${COLUNAS_DO_RELOGIO}`),
      );
      if (nova) return { r: montarRelogio(nova), novo: true };
      const [aberto] = linhas(await tx.execute(sql`select ${COLUNAS_DO_RELOGIO} from lucro_relogio r where r.tenant_id = ${u.tenantId}::uuid and r.unidade_id = ${loja.id}::uuid and r.situacao = 'aberto'`));
      if (!aberto) throw conflito('O pedido desta loja acabou de mudar. Tente de novo.', 'RELOGIO_MUDOU');
      return { r: montarRelogio(aberto), novo: false };
    });
    if (novo) await this.auditoria.registrar({ ...naAuditoria(u, 'pediu_as_fotos_do_relogio', { loja: loja.nome }, 'lucro_relogio', r.id), unidadeId: loja.id });
    return { ...relogioNaTela(r, loja.nome, agora), repetido: !novo };
  }

  /** O pedido em aberto, para a leitura da foto: quem não vê a loja, ou chegou depois do fim, não gasta uma leitura. */
  async aberto(u: AuthUser, unidade: string | null, id: string): Promise<{ r: RelogioLido; loja: Loja }> {
    this.exigirQuemManda(u);
    const lojas = await exigirLojas(this.db, u, unidade);
    const r = await lerRelogio(this.db, u.tenantId, lojas.map((l) => l.id), idDaRota(id));
    if (!r) throw naoAchei('Pedido não encontrado.', 'RELOGIO_NAO_ENCONTRADO');
    this.exigirAberto(r);
    return { r, loja: lojas.find((l) => l.id === r.unidadeId)! };
  }

  /** O número ao fechar. Enquanto a segunda não vem, dá para mandar outra vez: a noite que passou não vale mais. */
  async fechou(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<RelogioNaTela> {
    this.exigirQuemManda(u);
    const { numero, versao } = lerPelaPorta(LeituraDoRelogioDto, corpo);
    const centesimos = this.exigirNumero(numero);
    return this.mudar(u, unidade, id, versao, agora, {
      acao: 'mandou_a_primeira_foto_do_relogio',
      jaFoi: (r) => r.fechouCentesimos === centesimos && r.abriuCentesimos === null,
      fazer: (r) => {
        this.exigirAberto(r);
        return sql`fechou_centesimos = ${centesimos}, fechou_em = ${agora.toISOString()}::timestamptz, fechou_por = ${u.colaboradorId ?? null}::uuid, fechou_por_nome = ${u.nome ?? null}`;
      },
    });
  }

  /** O número ao abrir: com ele, a noite está medida e o pedido fecha. */
  async abriu(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<RelogioNaTela> {
    this.exigirQuemManda(u);
    const { numero, versao } = lerPelaPorta(LeituraDoRelogioDto, corpo);
    const centesimos = this.exigirNumero(numero);
    return this.mudar(u, unidade, id, versao, agora, {
      acao: 'mandou_a_segunda_foto_do_relogio',
      jaFoi: (r) => r.situacao === 'feito' && r.abriuCentesimos === centesimos,
      fazer: (r) => {
        this.exigirAberto(r);
        if (r.fechouCentesimos === null) throw conflito('Falta a primeira foto, a de ao fechar.', 'FALTA_A_PRIMEIRA');
        const problema = conferirALeitura({ centesimos: r.fechouCentesimos, em: new Date(r.fechouEm!) }, { centesimos, em: agora });
        if (problema) throw conflito(PROBLEMA[problema].frase(numeroDoRelogio(r.fechouCentesimos)), PROBLEMA[problema].code);
        return sql`abriu_centesimos = ${centesimos}, abriu_em = ${agora.toISOString()}::timestamptz, abriu_por = ${u.colaboradorId ?? null}::uuid, abriu_por_nome = ${u.nome ?? null}, situacao = 'feito'`;
      },
    });
  }

  cancelar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<RelogioNaTela> {
    exigirLigado();
    exigirPresidente(u);
    return this.mudar(u, unidade, id, lerPelaPorta(VersaoDoRelogioDto, corpo).versao, agora, {
      acao: 'cancelou_as_fotos_do_relogio',
      jaFoi: (r) => r.situacao === 'cancelado',
      fazer: (r) => {
        this.exigirAberto(r);
        return sql`situacao = 'cancelado'`;
      },
    });
  }

  /** O encanador veio, ou o presidente já sabe o que era: a noite sai de "O que pede você" e continua na gaveta. */
  resolver(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<RelogioNaTela> {
    exigirLigado();
    exigirPresidente(u);
    return this.mudar(u, unidade, id, lerPelaPorta(VersaoDoRelogioDto, corpo).versao, agora, {
      acao: 'resolveu_a_agua_da_noite',
      jaFoi: (r) => r.resolvidoEm !== null,
      fazer: (r) => {
        if (r.situacao !== 'feito') throw conflito('Ainda faltam as duas fotos desta noite.', 'FALTAM_AS_FOTOS');
        return sql`resolvido_em = ${agora.toISOString()}::timestamptz, resolvido_por = ${u.colaboradorId ?? null}::uuid, resolvido_por_nome = ${u.nome ?? null}`;
      },
    });
  }

  // ───────────────────────────────────────────── as peças ──────────────────────────────────────────

  private async mudar(
    u: AuthUser, unidade: string | null, id: string, versao: number, agora: Date, x: { acao: string; jaFoi: (r: RelogioLido) => boolean; fazer: (r: RelogioLido) => SQL },
  ): Promise<RelogioNaTela> {
    const alvo = idDaRota(id);
    const lojas = await exigirLojas(this.db, u, unidade);
    const { r, mudou } = await this.naVez(async (tx) => {
      const antes = await lerRelogio(tx, u.tenantId, lojas.map((l) => l.id), alvo, true);
      if (!antes) throw naoAchei('Pedido não encontrado.', 'RELOGIO_NAO_ENCONTRADO');
      if (antes.versao !== versao) {
        // O mesmo toque que chegou duas vezes: a resposta é a de antes, sem gravar de novo.
        if (antes.versao === versao + 1 && x.jaFoi(antes)) return { r: antes, mudou: false };
        throw conflito('Este pedido mudou enquanto você olhava. Confira como está agora e tente de novo.', 'RELOGIO_MUDOU');
      }
      const [l] = linhas(await tx.execute(sql`update lucro_relogio r set ${x.fazer(antes)}, versao = r.versao + 1 where r.id = ${alvo}::uuid and r.tenant_id = ${u.tenantId}::uuid returning ${COLUNAS_DO_RELOGIO}`));
      return { r: montarRelogio(l), mudou: true };
    });
    const loja = lojas.find((l) => l.id === r.unidadeId)!.nome;
    const naTela = relogioNaTela(r, loja, agora);
    if (mudou)
      await this.auditoria.registrar({
        ...naAuditoria(u, x.acao, { loja, ...(naTela.fechou ? { fechou: naTela.fechou.numero } : {}), ...(naTela.abriu ? { abriu: naTela.abriu.numero, litros: naTela.agua!.litros } : {}) }, 'lucro_relogio', r.id),
        unidadeId: r.unidadeId,
      });
    return naTela;
  }

  private exigirQuemManda(u: AuthUser): void {
    exigirLigado();
    if (!ehPresidente(u) && u.categoria !== 'gerente') throw proibido('Quem manda as fotos do relógio é o gerente da loja.', 'SO_GESTAO');
  }
  private exigirNumero(v: string): number {
    const n = lerNumeroDoRelogio(v);
    if (n === null) throw recusa('Escreva o número como está no relógio, com a vírgula. Exemplo: 1.284,60.', 'NUMERO_INVALIDO');
    return n;
  }
  private exigirAberto(r: RelogioLido): void {
    if (r.situacao !== 'aberto') throw conflito(r.situacao === 'feito' ? 'As duas fotos desta noite já foram mandadas.' : 'Este pedido foi cancelado.', 'RELOGIO_FECHADO');
  }
  private naVez<T>(fn: (tx: Executor) => Promise<T>): Promise<T> {
    return repetirNoImpasse(() => this.db.transaction((tx) => fn(tx as unknown as Executor)));
  }
}
