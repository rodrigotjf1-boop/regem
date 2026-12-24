import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { cortar, ehPresidente, exigirLigada, exigirPresidente, garantirDeTodoMes, inteiro, linhas, lojaDaEscrita, lojasVisiveis, naoAchei, quemFaz, recusar, UUID, type QuemFaz } from './contas.comum';
import { ContasLeituraService } from './contas-leitura.service';
import { categoriaDe, diaAprendido, soDoPresidente, TIPOS_DE_TODO_MES } from './contas.regras';
import { ContaDeTodoMesDto } from './dto/contas-a-pagar.dto';
import { GravacaoDasContas } from './gravacao-das-contas.service';
import { normalizarNome } from './quem-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS DE TODO MÊS (CB-8; Financeiro › Contas a pagar › Ajustes) — luz, água, gás e internet já nascem em cada loja
// (`garantirDeTodoMes`); o presidente inclui as outras e diz o dia, e quem vê "não chegou" pode dizer que ela não vem mais. Sem PIN: aqui
// não se diz quem recebe nem se lança nada, só o que o Regem espera chegar. Quem calcula o dia de cada uma e o que falta é a leitura
// (`contas-leitura.service.ts`), a mesma da tela e do Mister.

@Injectable()
export class ContasDeTodoMesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly leitura: ContasLeituraService,
    private readonly gravacao: GravacaoDasContas,
    private readonly auditoria: AuditoriaService,
  ) {}

  async listar(user: AuthUser, unidade: string | null) {
    exigirLigada();
    exigirPresidente(user);
    const lojas = await lojasVisiveis(this.db, user, unidade);
    const mensais = await this.leitura.deTodoMes(user.tenantId, lojas.map((l) => l.id));
    const { dias, repetem } = await this.leitura.chegadasDeTodoMes(user.tenantId, lojas, mensais);
    const ordemDaLoja = new Map(lojas.map((l, i) => [l.id, i]));
    const vez = (m: (typeof mensais)[number]) => TIPOS_DE_TODO_MES.indexOf(m.tipo);
    return {
      lojas: lojas.map((l) => ({ id: l.id, nome: l.nome })),
      contas: [...mensais]
        .sort((a, b) => vez(a) - vez(b) || (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : 0) || (ordemDaLoja.get(a.unidadeId) ?? 0) - (ordemDaLoja.get(b.unidadeId) ?? 0) || (a.id < b.id ? -1 : 1))
        .map((m) => {
          const dia = m.dia ?? diaAprendido(dias.get(m.id) ?? []);
          return {
            id: m.id,
            nome: m.nome,
            empresa: m.empresa,
            lojaId: m.unidadeId,
            loja: lojas[ordemDaLoja.get(m.unidadeId) ?? -1]?.nome ?? null,
            // O dia que a pessoa disse volta no formulário; o aprendido é só texto.
            dia: m.dia,
            quando: repetem.has(m.id) ? 'Lançada à mão, repete todo mês' : dia ? `Dia ${dia}` : 'Ainda não sei: aprendo com as contas que chegarem',
            corta: m.corta,
            deFabrica: m.deFabrica,
          };
        }),
    };
  }

  /**
   * "＋ Incluir conta de todo mês". A conta é o nome dela naquela loja: incluir a que já está na lista muda o dia e o corte dela, e
   * incluir a que não vinha mais faz o Regem esperar por ela de novo, a partir de agora.
   */
  async incluir(user: AuthUser, unidade: string | null, corpo: unknown): Promise<{ ok: true; id: string; jaEstava?: true; repetido?: true }> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(ContaDeTodoMesDto, corpo);
    const nome = cortar(d.nome, 60);
    const comparado = normalizarNome(nome);
    if (comparado.replace(/ /g, '').length < 2) recusar('nome: de 2 a 60 letras.', 'CORPO_INVALIDO');
    const loja = await lojaDaEscrita(this.db, user, unidade, d.lojaId);
    const quem = quemFaz(user);
    const dia = d.dia ?? null;
    return this.gravacao.emTransacao(async (tx, depois) => {
      // As de fora da fábrica não têm índice único pelo nome: quem inclui na mesma loja espera a vez.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`conta-de-todo-mes|${loja.id}`}, 0))`);
      await garantirDeTodoMes(tx, user.tenantId, loja.id);
      const daLoja = linhas(
        await tx.execute(sql`
          select id::text as id, nome, dia, corta, tirada_em is not null as tirada from conta_todo_mes
           where tenant_id = ${user.tenantId}::uuid and unidade_id = ${loja.id}::uuid
           order by (tirada_em is null) desc, de_fabrica desc, criado_em, id for update`),
      );
      const ja = daLoja.find((l) => normalizarNome(l.nome) === comparado);
      if (ja && !ja.tirada && inteiro(ja.dia) === dia && ja.corta === d.corta) return { ok: true as const, id: String(ja.id), repetido: true as const };
      const [gravada] = linhas(
        ja
          ? await tx.execute(sql`
              update conta_todo_mes set dia = ${dia}::int, corta = ${d.corta}::boolean, updated_at = clock_timestamp()
                     ${ja.tirada ? sql`, tirada_em = null, tirada_por = null, tirada_por_nome = null, criado_em = clock_timestamp()` : sql``}
               where id = ${ja.id}::uuid and tenant_id = ${user.tenantId}::uuid returning id::text as id`)
          : await tx.execute(sql`
              insert into conta_todo_mes (tenant_id, unidade_id, tipo, nome, dia, corta, criado_por, criado_por_nome)
              values (${user.tenantId}::uuid, ${loja.id}::uuid, 'outra', ${nome}, ${dia}::int, ${d.corta}::boolean, ${quem.colaboradorId}::uuid, ${nomeDe(quem)})
              returning id::text as id`),
      );
      depois(() => this.auditar(quem, ja && !ja.tirada ? 'conta_todo_mes_mudou' : 'conta_todo_mes_incluida', gravada.id, loja.id, { nome: ja?.nome ?? nome, dia, corta: d.corta }));
      return { ok: true as const, id: String(gravada.id), ...(ja && !ja.tirada ? { jaEstava: true as const } : {}) };
    });
  }

  /** "Não vem mais": o Regem para de esperar por ela. O gerente diz isso das contas da loja dele (aluguel e seguro são do presidente). */
  async naoVemMais(user: AuthUser, unidade: string | null, id: string): Promise<{ ok: true; id: string; repetido?: true }> {
    exigirLigada();
    const lojas = await lojasVisiveis(this.db, user, unidade);
    const [m] = UUID.test(id)
      ? linhas(await this.db.execute(sql`select id::text as id, nome, unidade_id::text as "lojaId" from conta_todo_mes where id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid`))
      : [];
    if (!m || !lojas.some((l) => l.id === m.lojaId) || (!ehPresidente(user) && soDoPresidente(categoriaDe(m.nome)))) throw naoAchei('Conta de todo mês não encontrada.', 'CONTA_NAO_ENCONTRADA');
    const quem = quemFaz(user);
    const tirou = linhas(
      await this.db.execute(sql`
        update conta_todo_mes set tirada_em = clock_timestamp(), tirada_por = ${quem.colaboradorId}::uuid, tirada_por_nome = ${nomeDe(quem)}, updated_at = clock_timestamp()
         where id = ${m.id}::uuid and tenant_id = ${user.tenantId}::uuid and tirada_em is null returning id`),
    );
    if (!tirou.length) return { ok: true, id: m.id, repetido: true };
    await this.auditar(quem, 'conta_todo_mes_tirada', m.id, m.lojaId, { nome: m.nome });
    return { ok: true, id: m.id };
  }

  private auditar(quem: QuemFaz, acao: string, id: string, lojaId: string, detalhe: Record<string, unknown>): Promise<unknown> {
    return this.auditoria.registrar({
      tenantId: quem.tenantId, atorId: quem.colaboradorId, atorPerfil: quem.categoria, tipo: 'financeiro', acao, entidadeTipo: 'conta_todo_mes', entidadeId: id, unidadeId: lojaId, detalhe,
    } as any);
  }
}

const nomeDe = (q: QuemFaz) => sql`coalesce(${q.nome}::text, (select nome from colaborador where id = ${q.colaboradorId}::uuid and tenant_id = ${q.tenantId}::uuid))`;
