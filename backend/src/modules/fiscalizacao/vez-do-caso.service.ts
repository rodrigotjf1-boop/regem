import { Inject, Injectable } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService, SO_O_PRESIDENTE_LE } from '../auditoria/auditoria.service';
import { CasoDoBanco, PontoLido, lerCasos } from './casos.leitura';
import {
  Autor, DetalheDoEvento, MUDAM_O_CASO, TEXTOS, TipoDoEvento, UUID, anotar, conflito, lerEventos, linhas, lojasVisiveis, naoAchei, nomeDoAutor, type Executor, type Loja,
} from './fiscalizacao.comum';
import { AcaoDoCaso, acoesDoCaso } from './fiscalizacao.regras';
import { AjustesLidos, lerAjustes } from './os-ajustes';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que se faz na pasta de quem responde (QF3): fica na trilha que só o presidente lê. */
export type AcaoDaPasta = 'pasta_mudou' | 'pasta_cliente' | 'pasta_mandou' | 'pasta_baixou';
/** O que toda escrita devolve: a tela relê o resto. */
export interface Guardado { id: string; versao: number }

/** O caso como está agora, com os ajustes que entraram na conta. */
export interface CasoNaVez {
  c: CasoDoBanco;
  pontos: PontoLido[];
  ajustes: AjustesLidos;
  loja: Loja;
}

/**
 * A VEZ DO CASO: o que toda escrita divide. A ordem é sempre a mesma: segura o papel em Vencimentos, depois o caso (a mesma ordem de quem edita o papel por
 * lá), lê de novo o que ficou, acha a repetição do próprio toque, confere a versão que a pessoa viu (V141), confere se cabe (a mesma conta que a gaveta mostrou,
 * V74) e só então grava, com o evento e a trilha na mesma transação. Rede nenhuma aqui dentro (V167).
 */
@Injectable()
export class VezDoCasoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Um caso das lojas que a pessoa alcança, sem segurar nada. O endereço serve pelo caso, pelo papel ou pelo que esperava na caixa. */
  async umCaso(ex: Executor, u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<CasoNaVez> {
    const lojas = UUID.test(id) ? await lojasVisiveis(ex, u, unidade) : [];
    const ajustes = await lerAjustes(ex, u.tenantId);
    const { casos, pontos } = lojas.length ? await lerCasos(ex, u.tenantId, { lojas, folga: ajustes, agora, id }) : { casos: [], pontos: new Map<string, PontoLido[]>() };
    const c = casos.find((x) => x.id === id) ?? casos[0];
    if (!c) throw naoAchei(TEXTOS.naoAchei, 'PAPEL_NAO_ENCONTRADO');
    return { c, pontos: pontos.get(c.id) ?? [], ajustes, loja: lojas.find((l) => l.id === c.lojaId)! };
  }
  /** O mesmo, fora de transação: o que dá para recusar antes de abrir arquivo. */
  olhar(u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<CasoNaVez> {
    return this.umCaso(this.db, u, unidade, id, agora);
  }

  naVez<T>(u: AuthUser, unidade: string | null, id: string, agora: Date, fn: (tx: any, v: CasoNaVez) => Promise<T>): Promise<T> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await this.segurar(tx, u, (await this.umCaso(tx, u, unidade, id, agora)).c);
        return fn(tx, await this.umCaso(tx, u, unidade, id, agora));
      }),
    );
  }
  /** Segura o papel e o caso. O auto que já estava em Vencimentos ganha a linha dele agora, na versão zero: a que a tela viu. */
  async segurar(tx: any, u: AuthUser, c: CasoDoBanco): Promise<void> {
    if (c.papelId) await tx.execute(sql`select 1 from vencimento_papel where id = ${c.papelId}::uuid and tenant_id = ${u.tenantId}::uuid for update`);
    if (!c.temLinha) {
      await tx.execute(sql`
        insert into fiscalizacao_caso (id, tenant_id, unidade_id, papel_id, mandado_id, versao, criado_por, criado_por_nome)
        values (${c.id}::uuid, ${u.tenantId}::uuid, ${c.lojaId}::uuid, ${c.papelId}::uuid, ${c.mandadoId}::uuid, 0, ${u.colaboradorId}::uuid, ${nomeDoAutor(u)})
        on conflict do nothing`);
    }
    await tx.execute(sql`
      select 1 from fiscalizacao_caso
       where tenant_id = ${u.tenantId}::uuid and (id = ${c.id}::uuid or papel_id = ${c.papelId}::uuid or mandado_id = ${c.mandadoId}::uuid)
       order by id for update`);
  }

  /** É o caso como a pessoa viu? */
  conferirVersao(c: CasoDoBanco, versao: number): void {
    if (c.versao !== versao) throw conflito(TEXTOS.mudou, 'MUDOU', { versao: c.versao });
  }

  /** Isto cabe neste caso, agora? */
  conferirAcao(c: CasoDoBanco, acao: AcaoDoCaso): void {
    if (!acoesDoCaso(c).includes(acao)) throw this.recusa(c, acao);
  }
  private recusa(c: CasoDoBanco, acao: AcaoDoCaso) {
    if (c.papel === 'na_caixa') return conflito(TEXTOS.faltaConferir, 'FALTA_CONFERIR');
    if (acao === 'conferir') return conflito(TEXTOS.jaConferido, 'JA_CONFERIDO');
    if (acao === 'descartar') return conflito(TEXTOS.apagueLa, 'JA_CONFERIDO');
    if (c.papel === 'sem_papel') return conflito(TEXTOS.semPapel, 'SEM_PAPEL');
    if (c.encerradoDia) return conflito(TEXTOS.jaEncerrado, 'JA_ENCERRADO');
    if (acao === 'desfazer') return conflito(TEXTOS.nadaADesfazer, 'NADA_A_DESFAZER');
    if (acao === 'decisao') return conflito(TEXTOS.faltaEntregar, 'FALTA_ENTREGAR');
    return c.entregueDia ? conflito(TEXTOS.jaEntregue, 'JA_ENTREGUE') : conflito(TEXTOS.naoCabe, 'NAO_CABE');
  }

  /**
   * É o mesmo toque de novo? O caso está uma versão à frente da que a pessoa viu, e a última mudança é a dela, com a mesma escolha: a primeira resposta se
   * perdeu no caminho, e a segunda recebe o que já foi feito (V149).
   */
  async jaFoi(ex: Executor, c: CasoDoBanco, u: AuthUser, versao: number, tipo: TipoDoEvento, o: { dia?: string; detalhe?: DetalheDoEvento } = {}): Promise<boolean> {
    if (c.versao !== versao + 1) return false;
    const e = (await lerEventos(ex, u.tenantId, { casoId: c.id })).filter((x) => MUDAM_O_CASO.has(x.tipo)).pop();
    if (!e || e.tipo !== tipo || e.porId !== u.colaboradorId) return false;
    return (o.dia === undefined || e.dia === o.dia) && Object.entries(o.detalhe ?? {}).every(([k, v]) => (e.detalhe[k] ?? null) === (v ?? null));
  }

  /** Muda as colunas do caso e sobe a versão; o evento e a trilha vão juntos. A linha já está segura por esta transação. */
  async mudar(
    tx: any, c: CasoDoBanco, quem: Autor, campos: readonly SQL[], evento: { tipo: TipoDoEvento; dia?: string | null; detalhe?: DetalheDoEvento }, detalhe: Record<string, unknown> = {},
  ): Promise<Guardado> {
    const [l] = linhas(
      await tx.execute(sql`
        update fiscalizacao_caso set ${sql.join([...campos, sql`versao = ${c.versao + 1}`, sql`atualizado_em = clock_timestamp()`], sql`, `)}
         where id = ${c.id}::uuid and tenant_id = ${quem.tenantId}::uuid returning versao`),
    );
    await anotar(tx, quem, { casoId: c.id }, evento.tipo, evento);
    await this.trilha(tx, quem, evento.tipo, { lojaId: c.lojaId, id: c.id }, { ...(evento.dia ? { dia: evento.dia } : {}), ...evento.detalhe, ...detalhe });
    return { id: c.id, versao: Number(l.versao) };
  }

  /**
   * A trilha da empresa, que a gerência também abre, e de todas as lojas. O que fala do papel (o valor, o prazo, a entrega, a decisão) e a visita, que é só da loja
   * dela, levam a marca de "só o presidente lê" (QF-11); o que a loja arruma, não. Nunca leva o que o papel escreve, a pergunta do fiscal nem o nome dele.
   */
  async trilha(
    tx: any, quem: Autor, acao: TipoDoEvento | AcaoDaPasta | 'ajustes', de: { lojaId: string | null; id: string | null; oQue?: 'fiscalizacao_caso' | 'fiscalizacao_ponto' | 'fiscalizacao_visita' },
    detalhe: Record<string, unknown> = {}, quemLe: 'presidente' | 'gerencia' = 'presidente',
  ): Promise<void> {
    await this.auditoria.registrarNaTransacao(tx, {
      tenantId: quem.tenantId, atorId: quem.colaboradorId, atorPerfil: quem.categoria, tipo: 'gestao', acao: `${quemLe === 'presidente' ? SO_O_PRESIDENTE_LE : ''}fiscalizacao_${acao}`,
      unidadeId: de.lojaId, entidadeTipo: de.oQue ?? 'fiscalizacao_caso', entidadeId: de.id, detalhe,
    });
  }
}
