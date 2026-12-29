import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { cadaUma } from '../saude-trabalho/dto/saude-trabalho.dto';
import {
  aLojaDaTela, anotar, conflito, ehPresidente, exigirDisponivel, exigirPresidente, instante, linhas, naoAchei, naVezDaEmpresa, oErro, quemFaz, versaoDoQueViu, type Executor,
  type LojaDaCozinha,
} from './alimentos.comum';
import { AnvisaRotina } from './anvisa.rotina';
import { NOME_DE_QUEM_CHAMA, type QuemChama } from './caso-contas';
import { FuncaoRespondidaDto, type AjustesDaLojaDto, type FuncoesDto } from './dto/equipe.dto';
import type { MesesDoTreino } from './equipe-contas';
import { lerAjustesDaLoja, lerCandidatos, type AjustesDaLoja, type Candidato } from './equipe.leitura';
import { enderecoDoCurso } from './equipe.service';

export interface AjustesNaTela {
  loja: { id: string; nome: string };
  /** Com mais de uma, a tela mostra o seletor. */
  lojas: { id: string; nome: string }[];
  podeMudar: boolean;
  /** Quem responde pela cozinha. Nulo também quando quem respondia saiu da equipe. */
  responsavelId: string | null;
  saiu: boolean;
  candidatos: Candidato[];
  repetir: MesesDoTreino;
  cursoOnde: string | null;
  lerAnvisa: boolean;
  quemChama: QuemChama;
  versao: string;
}
export interface FuncaoNaTela {
  id: string;
  nome: string;
  /** Nulo: ninguém disse. */
  mexe: boolean | null;
  /** Quantas pessoas da equipe estão nela. */
  pessoas: number;
}
type Campos = Omit<AjustesDaLoja, 'versao'>;

/** Quantas funções a trilha de uma gravação leva. A contagem é sempre a inteira. */
const FUNCOES_NA_TRILHA = 50;

/**
 * OS AJUSTES DA SEGURANÇA DOS ALIMENTOS (Configurações › Cozinha e alimentos) e "que função mexe com a comida" (mig 637). Só o presidente
 * muda; o gerente vê os da loja dele. As medidas, as horas e a frase do pacote são de outro grupo da mesma tela, da cozinha (mig 622).
 *
 * As funções são da empresa, e valem em todas as lojas. O Regem não dá palpite pelo nome da função: a que ninguém respondeu aparece na aba.
 */
@Injectable()
export class AjustesDosAlimentosService {
  private readonly log = new Logger(AjustesDosAlimentosService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly anvisa: AnvisaRotina,
  ) {}

  async ler(u: AuthUser, unidade: string | null, lojaId?: string, agora = new Date()): Promise<AjustesNaTela> {
    exigirDisponivel();
    const { loja, lojas } = await aLojaDaTela(this.db, u, unidade, lojaId);
    return this.estado(this.db, u, loja, lojas, agora);
  }

  /** Só o que veio muda; o resto fica como está. */
  async mudar(u: AuthUser, unidade: string | null, d: AjustesDaLojaDto, agora = new Date()): Promise<{ feito: string; repetido: boolean; ajustes: AjustesNaTela }> {
    exigirDisponivel();
    exigirPresidente(u);
    const onde = d.cursoOnde ? enderecoDoCurso(d.cursoOnde) : d.cursoOnde;
    const { loja, lojas } = await aLojaDaTela(this.db, u, unidade, d.lojaId);
    let ligou = false;
    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const { versao: _versao, ...antes } = await lerAjustesDaLoja(tx, u.tenantId, loja.id);
      const novo: Campos = {
        responsavelId: d.responsavelId === undefined ? antes.responsavelId : (d.responsavelId?.toLowerCase() ?? null), repetir: d.repetir ?? antes.repetir,
        cursoOnde: onde === undefined ? antes.cursoOnde : onde, lerAnvisa: d.lerAnvisa ?? antes.lerAnvisa, quemChama: d.quemChama ?? antes.quemChama,
      };
      const mudam = (Object.keys(novo) as (keyof Campos)[]).filter((k) => novo[k] !== antes[k]);
      if (!mudam.length) return true;
      const agoraMesmo = await this.estado(tx, u, loja, lojas, agora);
      if (agoraMesmo.versao !== d.versao) throw conflito('Os ajustes mudaram depois que você abriu. Nada foi gravado: confira de novo.', 'MUDOU', { ajustes: agoraMesmo });
      const { candidatos } = agoraMesmo;
      if (mudam.includes('responsavelId') && novo.responsavelId && !candidatos.some((c) => c.id === novo.responsavelId))
        throw naoAchei('Esta pessoa não está mais na equipe da loja. Escolha outra.', 'PESSOA_NAO_ENCONTRADA');
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into alimentos_config (unidade_id, tenant_id, responsavel_id, repetir_meses, curso_onde, ler_anvisa, quem_chama, atualizado_em, atualizado_por, atualizado_por_nome)
        values (${loja.id}::uuid, ${u.tenantId}::uuid, ${novo.responsavelId}::uuid, ${novo.repetir}::smallint, ${novo.cursoOnde}, ${novo.lerAnvisa}, ${novo.quemChama}, ${instante(Date.now())},
                ${quem.id}::uuid, ${quem.nome})
        on conflict (unidade_id) do update set responsavel_id = excluded.responsavel_id, repetir_meses = excluded.repetir_meses, curso_onde = excluded.curso_onde, ler_anvisa = excluded.ler_anvisa,
               quem_chama = excluded.quem_chama, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome
         where alimentos_config.tenant_id = excluded.tenant_id`);
      // Esta loja ficou de fora da última comparação: até a próxima, a tela diz que falta comparar, e não que nada foi recolhido.
      ligou = novo.lerAnvisa && !antes.lerAnvisa;
      if (ligou) await tx.execute(sql`delete from alimentos_cruzamento where tenant_id = ${u.tenantId}::uuid`);
      const dito = (x: Campos): Record<string, unknown> => {
        const nomes: Record<keyof Campos, unknown> = {
          responsavelId: x.responsavelId ? (candidatos.find((c) => c.id === x.responsavelId)?.nome ?? 'quem saiu da equipe') : 'ninguém', repetir: `${x.repetir} meses`, cursoOnde: x.cursoOnde ?? 'nenhum',
          lerAnvisa: x.lerAnvisa, quemChama: NOME_DE_QUEM_CHAMA[x.quemChama],
        };
        return Object.fromEntries(mudam.map((k) => [k, nomes[k]]));
      };
      await anotar(this.auditoria, tx, u, 'ajustes', { de: dito(antes), para: dito(novo) }, { unidadeId: loja.id, tipo: 'unidade', id: loja.id });
      return false;
    });
    // Quem salvou não espera a lista: se falhar, a volta da hora seguinte compara.
    if (ligou) this.anvisa.tentarDeNovo(u.tenantId).catch((e) => this.log.warn(`A lista da Anvisa não foi comparada ao ligar a leitura: ${oErro(e)}`));
    return { feito: repetido ? 'Já estava assim.' : 'Ajustes salvos.', repetido, ajustes: await this.estado(this.db, u, loja, lojas, agora) };
  }

  /** As funções do cadastro, as que faltam primeiro. */
  async funcoes(u: AuthUser): Promise<{ funcoes: FuncaoNaTela[] }> {
    exigirDisponivel();
    exigirPresidente(u);
    const falta = (f: FuncaoNaTela): number => (f.pessoas ? (f.mexe === null ? 0 : 1) : 2);
    // A leitura já vem em ordem de nome, e a ordenação não troca as iguais de lugar.
    return { funcoes: (await lerFuncoes(this.db, u.tenantId)).sort((a, b) => falta(a) - falta(b)) };
  }

  /** Se cada função que veio mexe com a comida. As outras ficam como estão. */
  async responderFuncoes(u: AuthUser, d: FuncoesDto): Promise<{ feito: string; repetido: boolean; funcoes: FuncaoNaTela[] }> {
    exigirDisponivel();
    exigirPresidente(u);
    const ditas = cadaUma(FuncaoRespondidaDto, 'funcoes', d.funcoes).map((x) => ({ id: x.id, mexe: x.mexe === 'sim' }));
    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const cadastro = new Map((await lerFuncoes(tx, u.tenantId)).map((f) => [f.id, f]));
      const mudam = ditas.flatMap(({ id, mexe }) => {
        const f = cadastro.get(id);
        if (!f) throw naoAchei('Uma destas funções não está mais no cadastro. Abra de novo.', 'FUNCAO_NAO_ENCONTRADA');
        return f.mexe === mexe ? [] : [{ id, mexe, nome: f.nome }];
      });
      if (!mudam.length) return true;
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into alimentos_funcao (funcao_id, tenant_id, mexe, atualizado_em, atualizado_por, atualizado_por_nome)
        select x.id, ${u.tenantId}::uuid, x.mexe, ${instante(Date.now())}, ${quem.id}::uuid, ${quem.nome}::text
          from jsonb_to_recordset(${JSON.stringify(mudam)}::jsonb) as x(id uuid, mexe boolean) order by x.id
        on conflict (funcao_id) do update set mexe = excluded.mexe, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome
         where alimentos_funcao.tenant_id = excluded.tenant_id`);
      await anotar(this.auditoria, tx, u, 'funcoes', {
        quantas: mudam.length, funcoes: mudam.slice(0, FUNCOES_NA_TRILHA).map((m) => `${m.nome}: ${m.mexe ? 'mexe com a comida' : 'não mexe com a comida'}`),
      });
      return false;
    });
    return { feito: repetido ? 'Já estava assim.' : 'Guardado. Vale para todas as lojas.', repetido, ...(await this.funcoes(u)) };
  }

  private async estado(ex: Executor, u: AuthUser, loja: LojaDaCozinha, lojas: readonly LojaDaCozinha[], agora: Date): Promise<AjustesNaTela> {
    const a = await lerAjustesDaLoja(ex, u.tenantId, loja.id);
    const candidatos = await lerCandidatos(ex, u.tenantId, loja.id, dataNoFusoDaLoja(agora, loja.fuso));
    const naEquipe = candidatos.some((c) => c.id === a.responsavelId);
    return {
      loja: { id: loja.id, nome: loja.nome }, lojas: lojas.map(({ id, nome }) => ({ id, nome })), podeMudar: ehPresidente(u), responsavelId: naEquipe ? a.responsavelId : null,
      saiu: a.responsavelId !== null && !naEquipe, candidatos, repetir: a.repetir, cursoOnde: a.cursoOnde, lerAnvisa: a.lerAnvisa, quemChama: a.quemChama, versao: versaoDoQueViu(a),
    };
  }
}

async function lerFuncoes(ex: Executor, tenantId: string): Promise<FuncaoNaTela[]> {
  return linhas(
    await ex.execute(sql`
      select f.id::text as id, btrim(f.nome) as nome, r.mexe,
             (select count(*)::int from colaborador c where c.tenant_id = f.tenant_id and c.funcao_id = f.id and c.deleted_at is null and c.status = 'ativo') as pessoas
        from funcao f left join alimentos_funcao r on r.funcao_id = f.id and r.tenant_id = f.tenant_id
       where f.tenant_id = ${tenantId}::uuid and f.deleted_at is null order by lower(f.nome) collate "C", f.id`),
  ).map((l) => ({ id: String(l.id), nome: String(l.nome ?? ''), mexe: l.mexe ?? null, pessoas: Number(l.pessoas) }));
}
