import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { treinoDaEquipeDisponivel } from '../../common/treino-da-equipe';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { BaseDoSalaoService } from '../regras-do-salao/base-do-salao.service';
import { conflito, instanteDoApp, linhas, naVezDoSalao, type Executor, type LojaVista } from '../regras-do-salao/salao.comum';
import { filaDe, lerTreinos, noRelogio, quandoChega, type AulaDeAgora } from './aulas.leitura';
import { chegouNoTurno } from './contas-do-treino';
import type { ResponderDto } from './dto/treino.dto';
import { anotarTreino, aulaNaoAchada, exigirTreino } from './treino.comum';

export interface AulaParaMim {
  id: string;
  loja: string;
  nome: string;
  passos: string[];
  pergunta: string;
  /** As três respostas, fora de ordem e sem dizer qual é a certa. */
  opcoes: string[];
}
export interface ParaMim {
  aulas: AulaParaMim[];
}
export interface Respondida extends ParaMim {
  certa: boolean;
  frase: string;
}

const NADA: ParaMim = { aulas: [] };
const mesma = (a: string, b: string): boolean => a.trim() === b.trim();

/** A mesma ordem a cada vez que a pessoa abre, e outra para cada colega: a posição não entrega a resposta. */
const embaralhadas = (a: AulaDeAgora, pessoa: string): string[] => {
  const { certa, erradas } = a.aula.texto!;
  const sorte = (t: string): string => createHash('sha256').update(`${a.aula.id}|${pessoa}|${t}`).digest('hex');
  return [certa, ...erradas].sort((x, y) => (sorte(x) < sorte(y) ? -1 : 1));
};

/**
 * A AULA NO CELULAR DE QUEM TRABALHA (fase ST3), em Tarefas e no Mural. Qualquer perfil: cada um só vê e só responde a dele, e a pessoa sai da
 * sessão, nunca do endereço. Ela chega cinco minutos depois de o turno começar e some quando ele acaba.
 *
 * QUEM ERRA LÊ O PASSO CERTO E TENTA DE NOVO, e isso não é gravado em lugar nenhum: nem na aula, nem na trilha, nem no log. Só quem acerta fica
 * com a data.
 */
@Injectable()
export class AulaParaMimService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Com a peça desligada, ou para o suporte da DMS, nada aparece e nada é lido. */
  async ler(u: AuthUser): Promise<ParaMim> {
    const eu = idDoAutor(u);
    if (!treinoDaEquipeDisponivel() || !eu) return NADA;
    return { aulas: (await this.minhas(this.db, u.tenantId, eu)).map((a) => ({ id: a.aula.id, loja: a.loja.nome, nome: a.aula.texto!.nome, passos: a.aula.texto!.passos, pergunta: a.aula.texto!.pergunta, opcoes: embaralhadas(a, eu) })) };
  }

  async responder(u: AuthUser, d: ResponderDto): Promise<Respondida> {
    exigirTreino();
    const eu = idDoAutor(u);
    if (!eu) throw aulaNaoAchada();
    const id = d.aulaId.toLowerCase();
    const r = await naVezDoSalao(this.db, u.tenantId, async (tx): Promise<{ certa: boolean; frase: string }> => {
      const a = (await this.minhas(tx, u.tenantId, eu)).find((x) => x.aula.id === id);
      if (!a) {
        const [l] = linhas(
          await tx.execute(sql`
            select (q.feito_em >= a.versao_em) as fez from treino_quem q join treino_aula a on a.id = q.aula_id and a.tenant_id = q.tenant_id and a.apagada_em is null
             where q.aula_id = ${id}::uuid and q.colaborador_id = ${eu}::uuid and q.tenant_id = ${u.tenantId}::uuid`),
        );
        if (l?.fez) return { certa: true, frase: 'Esta você já fez. Bom turno!' };
        throw l ? conflito('Esta aula é para dentro do seu turno. Ela volta quando ele começar.', 'FORA_DO_TURNO') : aulaNaoAchada();
      }
      const t = a.aula.texto!;
      if (![t.certa, ...t.erradas].some((x) => mesma(x, d.resposta))) throw conflito('A aula mudou depois que você abriu. Leia de novo.', 'MUDOU');
      if (!mesma(t.certa, d.resposta)) return { certa: false, frase: `Quase. ${comPonto(t.passos[t.passoCerto])} Tente de novo.` };
      const agora = instanteDoApp(this.base.agora());
      const feitoEm = agora > a.aula.versaoEm ? agora : a.aula.versaoEm;
      await tx.execute(sql`update treino_quem set feito_em = ${feitoEm}::timestamptz where aula_id = ${id}::uuid and colaborador_id = ${eu}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotarTreino(this.auditoria, tx, u, 'aula_feita', { aula: t.nome }, { unidadeId: a.loja.id, id });
      return { certa: true, frase: 'Isso. Bom turno!' };
    });
    return { ...r, ...(await this.ler(u)) };
  }

  /** As que chegam neste turno, na ordem da fila dela. A loja e a pessoa têm de estar vivas: a sessão de quem saiu não abre nada. */
  private async minhas(ex: Executor, tenantId: string, eu: string): Promise<AulaDeAgora[]> {
    const lojas = linhas(
      await ex.execute(sql`
        select l.id::text as id, l.nome, l.timezone as fuso from unidade l
         where l.tenant_id = ${tenantId}::uuid and l.deleted_at is null
           and exists (select 1 from colaborador c where c.id = ${eu}::uuid and c.tenant_id = l.tenant_id and c.deleted_at is null)
           and exists (select 1 from treino_quem q join treino_aula a on a.id = q.aula_id and a.tenant_id = q.tenant_id
                        where q.colaborador_id = ${eu}::uuid and q.tenant_id = l.tenant_id and a.unidade_id = l.id and a.mandada_em is not null and a.apagada_em is null and (q.feito_em is null or q.feito_em < a.versao_em))
         order by l.id`),
    ).map((l): LojaVista => ({ id: String(l.id), nome: String(l.nome ?? ''), fuso: l.fuso ?? null }));
    if (!lojas.length) return [];
    const agora = this.base.agora();
    const lido = await lerTreinos(ex, tenantId, await this.base.lojas(ex, tenantId, lojas), agora, { pessoa: eu });
    const saida: AulaDeAgora[] = [];
    for (const loja of lido.lojas) {
      const fila = filaDe(eu, lido.aulas.filter((a) => a.loja.id === loja.id));
      if (!fila.length) continue;
      const chega = await quandoChega(ex, tenantId, loja, fila, lido.config(loja.id).porSemana, agora);
      saida.push(...fila.filter((a) => chegouAgora(chega(a.aula.id, eu), noRelogio(loja, agora))));
    }
    return saida;
  }
}

const chegouAgora = (t: Parameters<typeof chegouNoTurno>[0] | null, agora: Parameters<typeof chegouNoTurno>[1]): boolean => !!t && chegouNoTurno(t, agora);
const comPonto = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);
