import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { mesmaPeca } from './contas-da-saude';
import { cadaUma, FuncoesDto, GrupoDeUmaFuncaoDto, GrupoDto } from './dto/saude-trabalho.dto';
import { DE_FABRICA, deQuantoEmQuanto, ehGrupo, GRUPOS, MAQUINAS, type Grupo, type OQueOGrupoPede, type OrigemDoPrazo } from './regras-da-saude';
import { anotar, conflito, exigirDisponivel, exigirPresidente, naoAchei, naVezDaEmpresa, quemFaz, recusa, versaoDe, type Executor } from './saude-trabalho.comum';
import { lerEquipeDaSaude, lerFuncoes, lerOQuePede } from './saude-trabalho.leitura';

// O QUE CADA FUNÇÃO PEDE, para mudar: só do presidente. Uma função aponta para um dos quatro grupos, e a que ninguém apontou aparece como
// "falta dizer o grupo". O grupo diz de quanto em quanto tempo é o exame, quais máquinas ele usa e qual equipamento de proteção recebe: é o
// que está no programa de riscos da loja ou, sem ele, o caminho mais seguro.

type Maquina = (typeof MAQUINAS)[number];

export interface FuncaoNaTela {
  id: string;
  nome: string;
  grupo: Grupo | null;
  /** Quantas pessoas da equipe de hoje estão nela. */
  pessoas: number;
}
export interface GrupoParaMudar {
  grupo: Grupo;
  nome: string;
  meses: number;
  origem: OrigemDoPrazo;
  /** Sem o programa de riscos, o prazo é este ou menos. */
  mesesSemPrograma: number;
  maquinas: Maquina[];
  equipamento: readonly string[];
  versao: string;
}
export interface FuncoesNaTela {
  funcoes: FuncaoNaTela[];
  grupos: GrupoParaMudar[];
}

/** Quantas funções a trilha de uma gravação leva. A contagem é sempre a inteira. */
const FUNCOES_NA_TRILHA = 50;

const maquinasDe = (g: Pick<OQueOGrupoPede, 'treinos'>): Maquina[] => MAQUINAS.filter((m) => g.treinos.includes(m));
const versaoDoGrupo = (g: OQueOGrupoPede): string => versaoDe([g.meses, g.origem, maquinasDe(g), g.equipamento]);

const grupoParaMudar = (grupo: Grupo, g: OQueOGrupoPede): GrupoParaMudar => ({
  grupo, nome: g.nome, meses: g.meses, origem: g.origem, mesesSemPrograma: DE_FABRICA[grupo].meses, maquinas: maquinasDe(g), equipamento: g.equipamento, versao: versaoDoGrupo(g),
});

@Injectable()
export class SaudeTrabalhoGruposService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** As funções do cadastro, as que faltam primeiro, e os quatro grupos. */
  async ler(u: AuthUser, agora = new Date()): Promise<FuncoesNaTela> {
    exigirDisponivel();
    exigirPresidente(u);
    const e = await lerEquipeDaSaude(this.db, { tenantId: u.tenantId, unidade: null, presidente: true }, agora);
    const quantas = (id: string): number => e.pessoas.filter((x) => x.funcaoId === id).length;
    const falta = (f: FuncaoNaTela): number => (f.pessoas ? (f.grupo ? 1 : 0) : 2);
    return {
      // A leitura já vem em ordem de nome, e a ordenação não troca as iguais de lugar.
      funcoes: [...e.funcoes.values()].filter((f) => !f.excluida).map(({ id, nome, grupo }): FuncaoNaTela => ({ id, nome, grupo, pessoas: quantas(id) })).sort((a, b) => falta(a) - falta(b)),
      grupos: GRUPOS.map((g) => grupoParaMudar(g, e.pede[g])),
    };
  }

  /** De que grupo é cada função que veio. As outras ficam como estão. */
  async dizerOGrupo(u: AuthUser, corpo: unknown, agora = new Date()): Promise<{ feito: true; gravadas: number; repetido: boolean } & FuncoesNaTela> {
    exigirDisponivel();
    exigirPresidente(u);
    const ditas = cadaUma(GrupoDeUmaFuncaoDto, 'funcoes', lerPelaPorta(FuncoesDto, corpo).funcoes);
    const gravadas = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const cadastro = await lerFuncoes(tx, u.tenantId);
      const mudam = ditas.flatMap(({ id, grupo }) => {
        const f = cadastro.get(id);
        if (!f || f.excluida) throw naoAchei('Uma destas funções não está mais no cadastro. Abra de novo.', 'FUNCAO_NAO_ENCONTRADA');
        return f.grupo === grupo ? [] : [{ id, nome: f.nome, de: f.grupo, grupo }];
      });
      if (!mudam.length) return 0;
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into sst_funcao_grupo (funcao_id, tenant_id, grupo, atualizado_por, atualizado_por_nome)
        select x.id, ${u.tenantId}::uuid, x.grupo, ${quem.id}::uuid, ${quem.nome}::text
          from jsonb_to_recordset(${JSON.stringify(mudam)}::jsonb) as x(id uuid, grupo text) order by x.id
        on conflict (funcao_id) do update
           set grupo = excluded.grupo, atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome, atualizado_em = clock_timestamp()`);
      const escrito = (g: Grupo): string => DE_FABRICA[g].nome;
      await anotar(this.auditoria, tx, u, 'funcoes', {
        quantas: mudam.length, funcoes: mudam.slice(0, FUNCOES_NA_TRILHA).map((m) => `${m.nome}: ${m.de ? `de ${escrito(m.de)} para ` : ''}${escrito(m.grupo)}`),
      });
      return mudam.length;
    });
    return { feito: true, gravadas, repetido: gravadas === 0, ...(await this.ler(u, agora)) };
  }

  /** O que um grupo pede. A data de cada pessoa não muda: muda até quando ela vale. */
  async mudar(u: AuthUser, grupo: string, corpo: unknown): Promise<{ feito: true; repetido: boolean; grupo: GrupoParaMudar }> {
    exigirDisponivel();
    exigirPresidente(u);
    if (!ehGrupo(grupo)) throw naoAchei('Este grupo não existe.', 'GRUPO_NAO_ENCONTRADO');
    const { versao, ...dito } = lerPelaPorta(GrupoDto, corpo);
    const { nome, meses: semPrograma } = DE_FABRICA[grupo];
    if (dito.origem === 'seguro' && dito.meses > semPrograma)
      throw recusa(
        `Sem o programa de riscos, o exame de ${nome} é ${deQuantoEmQuanto(semPrograma)}, ou antes. Mais tempo que isso, só se o programa disser.`, 'PRAZO_SEM_PROGRAMA',
      );
    const chaves = dito.equipamento.map(mesmaPeca);
    const repetida = dito.equipamento.find((_p, i) => chaves.indexOf(chaves[i]) !== i);
    if (repetida) throw recusa(`"${repetida}" está duas vezes na lista.`, 'PECA_REPETIDA');
    const novo: OQueOGrupoPede = { nome, meses: dito.meses, origem: dito.origem, treinos: ['extintor', ...MAQUINAS.filter((m) => dito.maquinas.includes(m))], equipamento: dito.equipamento };

    const gravou = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const antes = await this.agora(tx, u.tenantId, grupo);
      if (versaoDoGrupo(antes) === versaoDoGrupo(novo)) return 'ja_estava' as const;
      if (versaoDoGrupo(antes) !== versao) return 'mudou' as const;
      const quem = quemFaz(u);
      const lista = (l: readonly string[]) => sql`array(select jsonb_array_elements_text(${JSON.stringify(l)}::jsonb))`;
      await tx.execute(sql`
        insert into sst_grupo (tenant_id, grupo, meses, origem, maquinas, equipamento, atualizado_por, atualizado_por_nome)
        values (${u.tenantId}::uuid, ${grupo}, ${novo.meses}::smallint, ${novo.origem}, ${lista(maquinasDe(novo))}, ${lista(novo.equipamento)}, ${quem.id}::uuid, ${quem.nome})
        on conflict (tenant_id, grupo) do update
           set meses = excluded.meses, origem = excluded.origem, maquinas = excluded.maquinas, equipamento = excluded.equipamento,
               atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome, atualizado_em = clock_timestamp()`);
      const detalhe = (g: OQueOGrupoPede) => ({ meses: g.meses, origem: g.origem, maquinas: maquinasDe(g).join(', '), equipamento: g.equipamento.join(', ') });
      const [de, para] = [detalhe(antes), detalhe(novo)];
      const mudou = (Object.keys(para) as Array<keyof typeof para>).filter((k) => de[k] !== para[k]);
      const so = (g: typeof para) => Object.fromEntries(mudou.map((k) => [k, g[k]]));
      await anotar(this.auditoria, tx, u, 'grupo', { grupo: nome, de: so(de), para: so(para) });
      return 'gravou' as const;
    });
    const agora = grupoParaMudar(grupo, await this.agora(this.db, u.tenantId, grupo));
    if (gravou === 'mudou') throw conflito('O que este grupo pede mudou depois que você abriu. Nada foi gravado: confira de novo.', 'GRUPO_MUDOU', { grupo: agora });
    return { feito: true, repetido: gravou === 'ja_estava', grupo: agora };
  }

  private async agora(ex: Executor, tenantId: string, grupo: Grupo): Promise<OQueOGrupoPede> {
    return (await lerOQuePede(ex, tenantId))[grupo];
  }
}
