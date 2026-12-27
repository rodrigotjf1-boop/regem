import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { idConfigDaLoja } from '../../common/id-deterministico';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { plural } from '../cozinha/cozinha-textos';
import { semAcento, sqlSemAcento } from '../whatsapp/conversa-na-tela';
import { type AjustesDaManutencaoDto, type LojaDto, type ProcurarTarefaDto, TAREFAS_ATE } from './dto/manutencao.dto';
import { FOLGAS_DA_EQUIPE } from './manutencao-contas';
import { type AjustesDaManutencao, DIAS_DA_TAREFA, lerAjustes, lerAparelhos, lerServicos, type PrazoCurto } from './manutencao-dados';
import { anotarNaTrilha, conflito, cortar, type Executor, linhas, type Loja, lojaDaEscrita, lojaDaTela, lojasVisiveis, proibido, recusar, TEXTOS, travarALoja } from './manutencao.comum';

/** Quantas tarefas a busca mostra. */
const ACHADAS = 30;
const CAMPOS = ['lembrar', 'folgaEquipe', 'prazoCurto', 'gerenteVeValor', 'tarefas'] as const satisfies readonly (keyof AjustesDaManutencao)[];

const O_PRAZO_CURTO: readonly { id: PrazoCurto; nome: string }[] = [
  { id: 'propor', nome: 'Propor um prazo menor' },
  { id: 'avisar', nome: 'Só avisar' },
];

/** As tarefas que apareceram na loja nos últimos dias, uma por nome. A tarefa nasce de novo a cada dia: o que se repete é o nome. */
const tarefasDaLoja = (tenantId: string, lojaId: string, hoje: string): SQL => sql`
  select min(btrim(d.titulo)) as nome, lower(btrim(d.titulo)) as chave, count(distinct i.data)::int as dias
    from tarefa_instancia i join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id
   where i.tenant_id = ${tenantId}::uuid and i.unidade_id = ${lojaId}::uuid and i.data > ${somarDias(hoje, -DIAS_DA_TAREFA)}::date and i.data <= ${hoje}::date and i.deleted_at is null
     and char_length(btrim(d.titulo)) between 2 and 120
   group by lower(btrim(d.titulo))`;

/**
 * CONFIGURAÇÕES › MANUTENÇÃO, por loja e só do presidente: o lembrete (nasce desligado), com quantos dias a equipe é avisada, o que fazer
 * quando o prazo não está dando, se o gerente vê quanto custou e as tarefas de todo dia que a agenda mostra.
 */
@Injectable()
export class ManutencaoAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  private exigirOPresidente(u: AuthUser): void {
    if (u.categoria !== 'presidente') throw proibido(TEXTOS.soOPresidente, 'SEM_ACESSO');
  }

  async ler(u: AuthUser, unidade: string | null, q: LojaDto) {
    this.exigirOPresidente(u);
    const lojas = await lojasVisiveis(this.db, u, unidade);
    return this.estado(u, lojas, lojaDaTela(lojas, q.lojaId));
  }

  private async estado(u: AuthUser, lojas: readonly Loja[], loja: Loja) {
    const a = (await lerAjustes(this.db, u.tenantId, [loja.id])).get(loja.id)!;
    const relogio = relogioDaLoja(loja.fuso);
    return {
      loja: { id: loja.id, nome: loja.nome },
      lojas: lojas.map(({ id, nome }) => ({ id, nome })),
      ajustes: { versao: a.versao, lembrar: a.lembrar, folgaEquipe: a.folgaEquipe, prazoCurto: a.prazoCurto, gerenteVeValor: a.gerenteVeValor, tarefas: a.tarefas },
      mudado: a.mudadoEm === null ? null : { por: a.mudadoPor, dia: relogio.dia(a.mudadoEm), hora: relogio.hora(a.mudadoEm) },
      opcoes: {
        folgas: FOLGAS_DA_EQUIPE.map((dias) => ({ dias, nome: plural(dias, 'dia antes', 'dias antes') })),
        prazoCurto: O_PRAZO_CURTO,
        tarefasAte: TAREFAS_ATE,
      },
      /** Sem nada cadastrado, o lembrete não liga: não há do que lembrar. */
      temDoQueLembrar: await this.temDoQueLembrar(this.db, u.tenantId, loja.id),
    };
  }

  private async temDoQueLembrar(ex: Executor, tenantId: string, lojaId: string): Promise<boolean> {
    if ((await lerServicos(ex, tenantId, [lojaId])).length) return true;
    return (await lerAparelhos(ex, tenantId, [lojaId])).some((a) => a.emUso);
  }

  /** O que a tela procura para marcar em "Todo dia". */
  async procurar(u: AuthUser, unidade: string | null, q: ProcurarTarefaDto, agora = Date.now()) {
    this.exigirOPresidente(u);
    const loja = lojaDaTela(await lojasVisiveis(this.db, u, unidade), q.lojaId);
    // A busca é texto: o que a pessoa digita nunca vira curinga.
    const texto = `%${semAcento(cortar(q.busca, 60)).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const achadas = linhas(
      await this.db.execute(sql`
        select t.nome, t.dias from (${tarefasDaLoja(u.tenantId, loja.id, relogioDaLoja(loja.fuso).dia(agora))}) t
         where ${sqlSemAcento(sql`t.nome`)} ilike ${texto} order by t.dias desc, t.chave collate "C" limit ${ACHADAS + 1}`),
    );
    return {
      itens: achadas.slice(0, ACHADAS).map((t) => ({ nome: String(t.nome), nota: `Apareceu em ${plural(Number(t.dias), 'dia', 'dias')}, dos últimos ${DIAS_DA_TAREFA}` })),
      temMais: achadas.length > ACHADAS,
    };
  }

  async mudar(u: AuthUser, unidade: string | null, dto: AjustesDaManutencaoDto, agora = Date.now()) {
    this.exigirOPresidente(u);
    if (CAMPOS.every((c) => dto[c] === undefined)) recusar('Nada mudou nos ajustes.', 'NADA_MUDOU');
    const loja = await lojaDaEscrita(this.db, u, unidade, dto.lojaId);
    const id = idConfigDaLoja('manutencao_config', u.tenantId, loja.id);
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await travarALoja(tx, loja.id);
        const antes = (await lerAjustes(tx, u.tenantId, [loja.id], true)).get(loja.id)!;
        if (antes.versao !== dto.versao) throw conflito('Alguém mudou estes ajustes enquanto você olhava. Confira como estão agora e salve de novo.', 'AJUSTES_MUDARAM');
        const depois: AjustesDaManutencao = {
          ...antes,
          lembrar: dto.lembrar ?? antes.lembrar,
          folgaEquipe: dto.folgaEquipe ?? antes.folgaEquipe,
          prazoCurto: dto.prazoCurto ?? antes.prazoCurto,
          gerenteVeValor: dto.gerenteVeValor ?? antes.gerenteVeValor,
          tarefas: dto.tarefas ? dto.tarefas.map((t) => cortar(t, 120)) : antes.tarefas,
        };
        if (depois.lembrar && !antes.lembrar && !(await this.temDoQueLembrar(tx, u.tenantId, loja.id)))
          throw conflito('Cadastre o primeiro aparelho, ou a primeira manutenção, antes de ligar.', 'SEM_APARELHO');
        const novas = depois.tarefas.filter((t) => !antes.tarefas.includes(t));
        if (novas.length) await this.conferirTarefas(tx, u.tenantId, loja, novas, agora);
        await tx.execute(sql`
          insert into manutencao_config (id, tenant_id, unidade_id, lembrar, folga_equipe, prazo_curto, gerente_ve_valor, tarefas, mudado_por, mudado_por_nome)
          values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${depois.lembrar}, ${depois.folgaEquipe}, ${depois.prazoCurto}, ${depois.gerenteVeValor}, ${JSON.stringify(depois.tarefas)}::jsonb,
                  ${u.colaboradorId}::uuid, ${u.nome ?? null}::text)
          on conflict (tenant_id, unidade_id) do update set
            lembrar = excluded.lembrar, folga_equipe = excluded.folga_equipe, prazo_curto = excluded.prazo_curto, gerente_ve_valor = excluded.gerente_ve_valor, tarefas = excluded.tarefas,
            mudado_por = excluded.mudado_por, mudado_por_nome = excluded.mudado_por_nome, updated_at = now()`);
        await anotarNaTrilha(this.auditoria, tx, u, {
          lojaId: loja.id,
          entidade: 'manutencao_config',
          id,
          acao: 'mudou_ajustes_da_manutencao',
          detalhe: Object.fromEntries(CAMPOS.filter((c) => dto[c] !== undefined).map((c) => [c, { antes: antes[c], depois: depois[c] }])),
        });
      }),
    );
    return this.estado(u, await lojasVisiveis(this.db, u, unidade), loja);
  }

  /** A tarefa marcada tem de existir na loja; a que já estava marcada e sumiu não trava quem está salvando outra coisa. */
  private async conferirTarefas(tx: Executor, tenantId: string, loja: Loja, novas: readonly string[], agora: number): Promise<void> {
    const [falta] = linhas(
      await tx.execute(sql`
        select n.nome from jsonb_array_elements_text(${JSON.stringify(novas)}::jsonb) as n(nome)
         where not exists (select 1 from (${tarefasDaLoja(tenantId, loja.id, relogioDaLoja(loja.fuso).dia(agora))}) t where t.chave = lower(btrim(n.nome))) limit 1`),
    );
    if (falta) recusar(`"${cortar(falta.nome, 60)}" não aparece em Tarefas há ${DIAS_DA_TAREFA} dias, nesta loja.`, 'TAREFA_INVALIDA');
  }
}
