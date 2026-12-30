import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { MisterAvisosConfigService } from '../mister/mister-avisos-config.service';
import { MisterAvisosService } from '../mister/mister-avisos.service';
import { MisterParaVoceService } from '../mister/mister-para-voce.service';
import { ModuloService } from '../modulo/modulo.service';
import type { BancoDaSaude, CenarioDaSaude } from './banco-da-saude.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VOLTA DOS AVISOS DO MISTER nas provas desta área: a de verdade, com uma fonte só e o WhatsApp de mentira.

/** A hora certa na loja (Brasília). */
export const naHoraDaLoja = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);
export type SoEstas = (col: string) => SQL;
export interface Dita {
  /** O apelido de quem recebeu (`ligar`). */
  para: string;
  texto: string;
}

export function voltaDeTeste(banco: BancoDaSaude, fonte: (so: SoEstas, agora: Date) => ReturnType<MisterAvisosService['situacoes']>) {
  const { q, T } = banco;
  const so = (...t: string[]): SoEstas => (col) => sql`and ${sql.raw(col)} in (${sql.join(t.map((x) => sql`${x}::uuid`), sql`, `)})`;
  const ditas: Array<{ para: string; texto: string }> = [];
  const pelosModelos: unknown[] = [];
  const quemE = new Map<string, string>();
  let mister: MisterAvisosService;
  let carimbados: string[] = [];
  const antes = process.env.MISTER_AVISOS_LIGADOS;

  beforeAll(() => {
    process.env.MISTER_AVISOS_LIGADOS = '1';
  });
  afterAll(() => {
    if (antes === undefined) delete process.env.MISTER_AVISOS_LIGADOS;
    else process.env.MISTER_AVISOS_LIGADOS = antes;
  });
  const novoMister = (Classe: typeof MisterAvisosService = MisterAvisosService, db: any = banco.db): MisterAvisosService => {
    const numero: any = {
      semJanela: async () => false,
      ler: async () => ({ ligado: true, provedor: 'oficial' }),
      enviar: async (para: string, m: any) => void ditas.push({ para, texto: m.texto }),
      enviarModelo: async (para: string, modelo: any, partes: unknown) => void pelosModelos.push([quemE.get(para), modelo.nome, partes]),
    };
    return new Classe(db, new MisterAvisosConfigService(banco.db, banco.auditoria), numero, new ModuloService(banco.db, banco.auditoria));
  };
  beforeEach(async () => {
    carimbados = [];
    quemE.clear();
    pelosModelos.length = 0;
    class SoEstaFonte extends MisterAvisosService {
      override situacoes(_so?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
        return fonte(so(T), agora);
      }
      protected override regrasQueSubstituem(): SQL {
        return sql`'[]'::jsonb`;
      }
    }
    mister = novoMister(SoEstaFonte);
    await banco.novo('modulo_ativacao', { tenant_id: T, modulo: 'mister', ativo: true });
  });

  const comNome = (): Dita[] => ditas.map(({ para, texto }) => ({ para: quemE.get(para)!, texto }));
  const ligar = async (u: AuthUser, apelido: string): Promise<AuthUser> => {
    const telefone = `5521900001${String(quemE.size).padStart(3, '0')}`;
    quemE.set(telefone, apelido);
    await banco.novo('mister_vinculo', { tenant_id: T, colaborador_id: u.colaboradorId, telefone, ligado_em: '2026-01-01T12:00:00Z' });
    return u;
  };
  return {
    so, pelosModelos, novoMister, ligar,
    telefoneDe: (apelido: string): string => [...quemE].find(([, a]) => a === apelido)![0],
    /** O presidente e os gerentes das duas lojas, no WhatsApp do Mister. */
    osTres: async (c: Pick<CenarioDaSaude, 'presidente' | 'gerente' | 'gerenteDoNorte'>): Promise<void> => {
      await ligar(c.presidente, 'presidente');
      await ligar(c.gerente, 'centro');
      await ligar(c.gerenteDoNorte, 'norte');
    },
    /** Uma volta inteira naquela hora da loja. Devolve o que saiu, na ordem. `semJanela`: ninguém escreveu nas últimas 24 horas. */
    volta: async (dia: string, hora: string, semJanela = false): Promise<Dita[]> => {
      const agora = naHoraDaLoja(dia, hora);
      jest.setSystemTime(agora);
      ditas.length = 0;
      await q(`update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1`, [T, new Date(agora.getTime() - (semJanela ? 25 * 3_600_000 : 60_000))]);
      await mister.volta([T], agora);
      // O banco carimba a abertura com o relógio dele: o aviso que abriu agora passa a ter a hora desta volta.
      const novos = await q(`update mister_aviso set aberto_em = $2 where tenant_id = $1 and not id = any($3::uuid[]) returning id::text as id`, [T, agora, carimbados]);
      carimbados.push(...novos.map((l) => l.id as string));
      return comNome();
    },
    abertos: (): Promise<any[]> =>
      q(`select id::text as id, tipo, titulo, detalhe, dados, entregas, unidade_id::text as loja, chave from mister_aviso where tenant_id = $1 and situacao = 'aberto' order by titulo, chave`, [T]),
    quantos: async (): Promise<[abertos: number, todos: number]> => {
      const [l] = await q(`select count(*) filter (where situacao = 'aberto')::int as abertos, count(*)::int as todos from mister_aviso where tenant_id = $1`, [T]);
      return [l.abertos, l.todos];
    },
    /** O que esta pessoa vê em "Para você", com o acesso de agora. `presa`: a loja dela, quando ela só vê uma. */
    paraVoce: async (u: AuthUser, { permissoes = u.permissoes, presa = null }: { permissoes?: AuthUser['permissoes']; presa?: string | null } = {}): Promise<any[]> => {
      const caixa = new (MisterParaVoceService as any)(banco.db, null, null, mister, new MisterAvisosConfigService(banco.db, banco.auditoria));
      const agora = await q(`select id::text as id, tipo, chave, unidade_id::text as "unidadeId", titulo, detalhe, true as aberto, dados, entregas from mister_aviso where tenant_id = $1 and situacao = 'aberto' order by titulo`, [T]);
      const e = { tenantId: T, colaboradorId: u.colaboradorId, nivel: u.categoria, permissoes, presa, lojas: [{ id: banco.centro.id, nome: 'Loja Centro' }] };
      return (await caixa.soOsDela(e, agora)).avisos.map((a: any) => caixa.cartaoDoAviso(e, a, { calados: [] }, undefined, undefined, new Date()));
    },
    /** A regra deste aviso em Mister › Avisos e relatórios. */
    regra: (tipo: string, ligado: boolean, destinos: string[]) =>
      q(`insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) values ($1, $2, $3, $4) on conflict (tenant_id, tipo) do update set ligado = excluded.ligado, destinos = excluded.destinos`, [T, tipo, ligado, destinos]),
    /** O toque em "Ver o que fazer", neste telefone. Só acha o aviso que saiu para ele pelo modelo. */
    toque: async (id: string, u: AuthUser, unidadeId: string | null, telefone: string): Promise<{ achou: boolean; ditas: Dita[] }> => {
      ditas.length = 0;
      const achou = await mister.mostrarPeloToque(id, { telefone, vinculos: [{ tenantId: T, colaboradorId: u.colaboradorId, nivel: u.categoria, unidadeId }] } as any);
      return { achou, ditas: comNome() };
    },
  };
}
export type VoltaDeTeste = ReturnType<typeof voltaDeTeste>;
