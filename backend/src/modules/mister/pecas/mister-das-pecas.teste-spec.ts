import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { AuthUser } from '../../../auth/auth-user';
import { perfilPadrao } from '../../../auth/permissoes';
import * as schema from '../../../db/schema';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import type { BancoDaNuvem } from '../../dados-da-loja/banco-da-nuvem.teste-spec';
import { type AreaDaProva, type Dita, MisterDaSaude, type Passo } from '../mister-da-saude.teste-spec';
import { MisterAvisosService } from '../mister-avisos.service';
import { MisterPropostasService } from '../mister-propostas.service';
import { MisterPecasAvisosService } from './mister-pecas-avisos.service';
import { MisterPecasService } from './mister-pecas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS: as peças da AG13 no Mister, com o banco de verdade (todas as migrations, no modo da nuvem) e a conversa inteira, da mensagem que
// chega à que sai. De mentira, só o que é de fora: o WhatsApp, a IA (segue o roteiro da prova) e o DMS Graph. Cada peça traz os serviços dela.

export const SO_O_RELOGIO: any[] = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'];

export interface BancoDasPecas {
  db: any;
  auditoria: AuditoriaService;
  pool: Pool;
  q: (texto: string, valores?: unknown[]) => Promise<any[]>;
  /** A empresa da prova. */
  T: string;
}
export function ligarAoBanco(banco: BancoDaNuvem, quem: string): BancoDasPecas {
  const pool = new Pool({ connectionString: banco.url, max: 8, application_name: quem });
  const db = drizzle(pool, { schema }) as any;
  return { db, auditoria: new AuditoriaService(db), pool, T: '', q: async (texto, valores = []) => (await pool.query(texto, valores as any[])).rows };
}

export class MisterDasPecas extends MisterDaSaude {
  constructor(
    readonly b: BancoDasPecas,
    /** Os serviços da área, por valor. */
    private readonly servicos: Array<[any, unknown]>,
  ) {
    super(b as any);
  }
  /** O WhatsApp corta a mensagem com botão, ou com link, em 1.024 letras: nenhuma prova das peças passa disso. */
  protected override async dizendo(roteiro: Passo[], fazer: () => Promise<unknown>): Promise<Dita[]> {
    const ditas = await super.dizendo(roteiro, fazer);
    const cortada = ditas.find((d) => (d.botoes?.length || d.link) && d.texto.length > 1_024);
    if (cortada) throw new Error(`a mensagem com botão tem ${cortada.texto.length} letras, e seria cortada: ${cortada.texto}`);
    return ditas;
  }
  protected override daArea(): AreaDaProva {
    return {
      prontos: this.servicos,
      doMister: [MisterPecasService, MisterPecasAvisosService],
      situacoes: (agora) => {
        const avisos = this.um(MisterAvisosService) as any;
        return this.um(MisterPecasAvisosService).situacoes((empresas, tipo) => avisos.comOAvisoLigado(empresas, tipo), [this.b.T], agora) as ReturnType<AreaDaProva['situacoes']>;
      },
    };
  }
  /** Sem ninguém ligado, sem nada dito e sem nada gravado do Mister nesta empresa. */
  async zerar(): Promise<void> {
    this.denovo();
    for (const t of ['mister_proposta', 'mister_aviso', 'mister_aviso_regra', 'mister_pergunta', 'mister_vinculo']) await this.b.q(`delete from ${t} where tenant_id = $1`, [this.b.T]);
  }
  /** Só estes avisos ligados, para estes destinos. */
  async soOsAvisos(todos: readonly string[], ficam: readonly string[], destinos = '{presidente,gerente}'): Promise<void> {
    for (const tipo of todos)
      await this.b.q(
        `insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) values ($1, $2, $3, $4) on conflict (tenant_id, tipo) do update set ligado = excluded.ligado, destinos = excluded.destinos`,
        [this.b.T, tipo, ficam.includes(tipo), destinos],
      );
  }
  avisos = (): Promise<Array<{ id: string; tipo: string; chave: string; aberto: boolean }>> =>
    this.b.q(`select id::text as id, tipo, chave, resolvido_em is null as aberto from mister_aviso where tenant_id = $1 order by aberto_em, tipo, chave`, [this.b.T]);
  propostas = (): Promise<Array<{ id: string; procedimento: string; situacao: string; parametros: any; resultado: any; loja: string | null }>> =>
    this.b.q(`select id::text as id, procedimento, situacao, parametros, resultado, unidade_id::text as loja from mister_proposta where tenant_id = $1 order by criada_em, id`, [this.b.T]);
  /** Tira (ou põe) uma área do perfil desta pessoa. */
  async comPerfil(u: AuthUser, areas: Record<string, boolean>): Promise<void> {
    const [{ id }] = await this.b.q(
      `insert into perfil_acesso (tenant_id, nome, nivel, permissoes) values ($1, $2, $3, $4) on conflict (tenant_id, nivel) do update set permissoes = excluded.permissoes returning id`,
      [u.tenantId, `Perfil de ${u.categoria}`, u.categoria, JSON.stringify({ ...perfilPadrao(u.categoria as any).permissoes, ...areas })],
    );
    await this.b.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [u.colaboradorId, id]);
  }
  async semPerfilProprio(): Promise<void> {
    await this.b.q(`update colaborador set perfil_acesso_id = null where tenant_id = $1 and perfil_acesso_id is not null`, [this.b.T]);
    await this.b.q(`delete from perfil_acesso where tenant_id = $1`, [this.b.T]);
  }
  /** A página compara o prazo com o relógio do Regem, que aqui está parado noutro dia, e a gravação, com o do banco: vale o mais tarde dos dois. */
  digitaOPin = async (d: Dita, pin: string): Promise<Dita[]> => {
    const codigo = d.link?.url.split('/m/')[1];
    if (!codigo) throw new Error(`sem o link do PIN: ${d.texto}`);
    await this.b.q(`update mister_proposta set vence_em = greatest(now(), $2::timestamptz) + interval '20 minutes' where tenant_id = $1 and situacao = 'proposta' and vence_em > now()`, [this.b.T, new Date()]);
    return this.dizendo([], () => this.um(MisterPropostasService).autorizarPeloLink(codigo, pin));
  };
  /** As ferramentas e as ações que foram oferecidas à IA no último pedido. */
  oferecidas = (): string[] => (this.pedidos[this.pedidos.length - 1]?.tools ?? []).map((t: any) => t.name as string);
  acoesOferecidas = (): string[] => (this.pedidos[this.pedidos.length - 1]?.tools ?? []).find((t: any) => t.name === 'propor_acao')?.input_schema.properties.acao.enum ?? [];
}

export const diz = (frase: string): Passo => ({ diz: frase });
export const usa = (ferramenta: string, com: Record<string, unknown> = {}): Passo => ({ usa: ferramenta, com });
export const propoe = (acao: string, com: Record<string, unknown> = {}): Passo => ({ usa: 'propor_acao', com: { acao, ...com } });
export const semNbsp = (s: string): string => s.replace(/\u00a0/g, ' ');
export const textos = (l: readonly Dita[]): string[] => l.map((d) => semNbsp(d.texto));
/** O que saiu para esta pessoa. */
export const para = (l: readonly Dita[], quem: string): Dita[] => l.filter((d) => d.para === quem);
