import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerCandidatos } from '../seguranca-alimentos/equipe.leitura';
import { BaseDoSalaoService, type LojaNoSalao } from './base-do-salao.service';
import { faixaDasHoras, fraseDaFaixa, PRIMEIRO_DIA_DO_CURSO, situacaoDaPlaca, situacaoDoCurso, venceOCurso, type SituacaoDoCurso } from './contas-do-salao';
import { trocaNaTela } from './curso.leitura';
import type { CursoDto, DesmarcarDto, NaPortaDto, NoiteMudadaDto, NoiteNovaDto } from './dto/salao.dto';
import { NaContaService } from './na-conta.service';
import { contarANoite, cursosDe, escalaDasNoites, turnosNaTela, umaNoite, type NoiteGuardada } from './noite.leitura';
import { lerPlacas } from './placas.leitura';
import { NOITES_ATRAS } from './placas.service';
import { ultimosRecados } from './recados.leitura';
import { sobreANoite } from './recados.textos';
import { ehCerta } from './regra-daqui';
import {
  aLojaDaGravacao, anotar, conflito, exigirDisponivel, exigirQueGrave, fotoDaEmpresa, linhas, mudouNoMeio, naoAchei, naVezDoSalao, pedidoUsado, podeGravar, quemFaz, recusar, type Executor, type LojaVista, type Quem,
} from './salao.comum';

const noiteNaoAchada = () => naoAchei('Esta noite não está mais marcada.', 'NOITE_NAO_ENCONTRADA');
const jaHaUma = () => conflito('Já há um show marcado neste dia, nesta loja.', 'NOITE_REPETIDA');

export interface PessoaDoSalao {
  id: string;
  nome: string;
  funcao: string;
  curso: { id: string; dia: string; vence: string; foto: string | null; porNome: string | null } | null;
  situacao: SituacaoDoCurso;
  podeGravar: boolean;
}

/**
 * A NOITE DE SHOW E O CURSO DE QUEM TRABALHA NELA (fase ST1). A noite é uma marca da casa: o show na cidade, da previsão de movimento, é outra
 * coisa. A Escala é só lida, e a troca de turno que resolve é uma sugestão com o caminho para a tela dela.
 */
@Injectable()
export class NoiteService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly naConta: NaContaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async uma(u: AuthUser, unidade: string | null, lojaId: string, id: string) {
    exigirDisponivel();
    const vista = await aLojaDaGravacao(this.db, u, unidade, lojaId);
    return this.gaveta(u, vista, id);
  }

  async marcar(u: AuthUser, unidade: string | null, d: NoiteNovaDto) {
    return this.gravar(u, unidade, d.lojaId, async (tx, loja, quem) => {
      const [ja] = linhas(
        await tx.execute(sql`select tenant_id::text as t, unidade_id::text as loja, to_char(dia, 'YYYY-MM-DD') as dia, toca_de as "tocaDe", toca_ate as "tocaAte", couvert_centavos as couvert from salao_noite where id = ${d.id}::uuid`),
      );
      if (ja) {
        if (ja.t !== u.tenantId || ja.loja !== loja.id || ja.dia !== d.dia || ja.tocaDe !== d.tocaDe || ja.tocaAte !== d.tocaAte || (ja.couvert === null ? null : Number(ja.couvert)) !== d.couvert)
          throw pedidoUsado();
        return d.id;
      }
      if (!loja.config.respostas?.musica) recusar('Conte primeiro, em "O que a loja faz", que a loja tem música ao vivo.', 'SEM_MUSICA');
      if (d.dia < somarDias(loja.noite, -NOITES_ATRAS) || d.dia > somarDias(loja.noite, 366)) recusar('Escolha um dia dos últimos 30 dias até daqui a um ano.', 'DIA_FORA');
      this.conferirAsHoras(d);
      const [nova] = linhas(
        await tx.execute(sql`
          insert into salao_noite (id, tenant_id, unidade_id, dia, toca_de, toca_ate, abre, fecha, couvert_centavos, criado_por, criado_por_nome)
          values (${d.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${d.dia}::date, ${d.tocaDe}, ${d.tocaAte}, ${d.abre}, ${d.fecha}, ${d.couvert}, ${quem.id}::uuid, ${quem.nome})
          on conflict do nothing returning id::text as id`),
      );
      if (!nova) throw jaHaUma();
      await this.naConta.derivar(tx, u.tenantId, [this.vista(loja)]);
      await anotar(this.auditoria, tx, u, 'noite_marcada', { dia: d.dia, couvert: d.couvert }, { unidadeId: loja.id, tipo: 'salao_noite', id: d.id });
      return d.id;
    });
  }

  async mudar(u: AuthUser, unidade: string | null, id: string, d: NoiteMudadaDto) {
    return this.naNoite(u, unidade, d.lojaId, id, async (tx, loja, noite) => {
      const novo = [d.tocaDe, d.tocaAte, d.abre, d.fecha, d.couvert];
      if (JSON.stringify([noite.tocaDe, noite.tocaAte, noite.abre, noite.fecha, noite.couvert]) === JSON.stringify(novo)) return;
      this.conferirAVersao(noite, d.versao);
      this.conferirAsHoras(d);
      await tx.execute(sql`
        update salao_noite set toca_de = ${d.tocaDe}, toca_ate = ${d.tocaAte}, abre = ${d.abre}, fecha = ${d.fecha}, couvert_centavos = ${d.couvert}, versao = versao + 1, updated_at = clock_timestamp()
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'noite_mudada', { dia: noite.dia, couvert: d.couvert }, { unidadeId: loja.id, tipo: 'salao_noite', id });
    });
  }

  /** "Desmarcar" (o show não vai haver) e "Não teve show" (estava marcado, e a banda não veio): a conta do couvert muda nos dois. */
  async desmarcar(u: AuthUser, unidade: string | null, id: string, d: DesmarcarDto): Promise<{ feito: true }> {
    const vista = await this.lojaDeQuemGrava(u, unidade, d.lojaId);
    await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const loja = await this.base.uma(tx, u.tenantId, vista);
      const noite = await umaNoite(tx, u.tenantId, loja.id, id);
      if (!noite) throw noiteNaoAchada();
      if (noite.desmarcada) {
        if (noite.naoTeve !== d.naoTeve) throw mudouNoMeio();
        return;
      }
      this.conferirAVersao(noite, d.versao);
      if (d.naoTeve && noite.dia > loja.noite) recusar('Esta noite ainda não chegou. Se o show caiu, desmarque.', 'NOITE_NO_FUTURO');
      const quem = quemFaz(u);
      await tx.execute(sql`
        update salao_noite set desmarcada_em = clock_timestamp(), desmarcada_por = ${quem.id}::uuid, desmarcada_por_nome = ${quem.nome}, nao_teve = ${d.naoTeve}, versao = versao + 1, updated_at = clock_timestamp()
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await this.naConta.derivar(tx, u.tenantId, [vista]);
      await anotar(this.auditoria, tx, u, d.naoTeve ? 'noite_sem_show' : 'noite_desmarcada', { dia: noite.dia }, { unidadeId: loja.id, tipo: 'salao_noite', id });
    });
    return { feito: true };
  }

  async naPorta(u: AuthUser, unidade: string | null, id: string, d: NaPortaDto) {
    const pessoaId = d.pessoaId?.toLowerCase() ?? null;
    return this.naNoite(u, unidade, d.lojaId, id, async (tx, loja, noite) => {
      if (noite.naPortaId === pessoaId) return;
      this.conferirAVersao(noite, d.versao);
      const pessoa = pessoaId ? await this.aPessoa(tx, u.tenantId, loja, pessoaId) : null;
      await tx.execute(sql`update salao_noite set na_porta_id = ${pessoaId}::uuid, versao = versao + 1, updated_at = clock_timestamp() where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'noite_na_porta', { dia: noite.dia, pessoa: pessoa?.nome ?? null }, { unidadeId: loja.id, tipo: 'salao_noite', id });
    });
  }

  // ─── O curso ─────────────────────────────────────────────────────────────────

  async pessoa(u: AuthUser, unidade: string | null, lojaId: string, id: string): Promise<PessoaDoSalao> {
    exigirDisponivel();
    const loja = await this.base.uma(this.db, u.tenantId, await aLojaDaGravacao(this.db, u, unidade, lojaId));
    const p = await this.aPessoa(this.db, u.tenantId, loja, id);
    const c = (await cursosDe(this.db, u.tenantId, [p.id])).get(p.id);
    return {
      ...p, curso: c ? { id: c.id, dia: c.dia, vence: venceOCurso(c.dia), foto: c.foto, porNome: c.porNome } : null, situacao: situacaoDoCurso(c?.dia, loja.hoje), podeGravar: podeGravar(u),
    };
  }

  /**
   * O curso da ajuda à mulher em risco, com a foto do certificado quando a pessoa manda. O de boas práticas da cozinha e os treinos de máquina são
   * outros, e um nunca vale pelo outro. A foto nova do mesmo dia é uma anotação nova: a de antes sai, e o arquivo dela, com a rotina.
   */
  async anotarCurso(u: AuthUser, unidade: string | null, pessoaId: string, d: CursoDto): Promise<PessoaDoSalao> {
    const vista = await this.lojaDeQuemGrava(u, unidade, d.lojaId);
    const foto = d.fotoRef === undefined ? null : fotoDaEmpresa(d.fotoRef, u.tenantId);
    if (d.fotoRef !== undefined && !foto) recusar('Tire a foto do certificado de novo.', 'SEM_FOTO');
    await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const loja = await this.base.uma(tx, u.tenantId, vista);
      const p = await this.aPessoa(tx, u.tenantId, loja, pessoaId);
      const [ja] = linhas(
        await tx.execute(sql`select tenant_id::text as t, colaborador_id::text as pessoa, to_char(dia, 'YYYY-MM-DD') as dia, foto_ref as foto from salao_curso where id = ${d.id}::uuid`),
      );
      if (ja) {
        if (ja.t !== u.tenantId || ja.pessoa !== p.id || ja.dia !== d.dia || (foto && ja.foto && ja.foto !== foto)) throw pedidoUsado();
        return;
      }
      if (d.dia > loja.hoje || d.dia < PRIMEIRO_DIA_DO_CURSO) recusar('Escolha um dia até hoje.', 'DIA_FORA');
      const deAntes = (await cursosDe(tx, u.tenantId, [p.id])).get(p.id);
      if (deAntes?.dia === d.dia && (!foto || deAntes.foto === foto)) return;
      const quem = quemFaz(u);
      if (deAntes?.dia === d.dia)
        await tx.execute(sql`update salao_curso set desfeito_em = clock_timestamp(), desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome} where id = ${deAntes.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      const [novo] = linhas(
        await tx.execute(sql`
          insert into salao_curso (id, tenant_id, colaborador_id, dia, foto_ref, por, por_nome) values (${d.id}::uuid, ${u.tenantId}::uuid, ${p.id}::uuid, ${d.dia}::date, ${foto}, ${quem.id}::uuid, ${quem.nome})
          on conflict do nothing returning id::text as id`),
      );
      if (!novo) throw pedidoUsado();
      await anotar(this.auditoria, tx, u, 'curso', { pessoa: p.nome, dia: d.dia, ...(foto ? { foto: true } : {}) }, { unidadeId: loja.id, tipo: 'colaborador', id: p.id });
    });
    return this.pessoa(u, unidade, d.lojaId, pessoaId);
  }

  async desfazerCurso(u: AuthUser, unidade: string | null, lojaId: string, id: string): Promise<PessoaDoSalao> {
    const vista = await this.lojaDeQuemGrava(u, unidade, lojaId);
    const pessoaId = await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const [c] = linhas(await tx.execute(sql`select colaborador_id::text as pessoa, to_char(dia, 'YYYY-MM-DD') as dia, (desfeito_em is not null) as desfeito from salao_curso where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`));
      if (!c) throw naoAchei('Este curso não está anotado.', 'CURSO_NAO_ENCONTRADO');
      const p = await this.aPessoa(tx, u.tenantId, await this.base.uma(tx, u.tenantId, vista), String(c.pessoa));
      if (c.desfeito) return p.id;
      const quem = quemFaz(u);
      await tx.execute(sql`update salao_curso set desfeito_em = clock_timestamp(), desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome} where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'curso_desfeito', { pessoa: p.nome, dia: c.dia }, { unidadeId: vista.id, tipo: 'colaborador', id: p.id });
      return p.id;
    });
    return this.pessoa(u, unidade, lojaId, pessoaId);
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────────

  private vista = (l: LojaNoSalao): LojaVista => ({ id: l.id, nome: l.nome, fuso: l.relogio.fuso });

  private async lojaDeQuemGrava(u: AuthUser, unidade: string | null, lojaId: string): Promise<LojaVista> {
    exigirDisponivel();
    exigirQueGrave(u);
    return aLojaDaGravacao(this.db, u, unidade, lojaId);
  }
  private async gravar(u: AuthUser, unidade: string | null, lojaId: string, fazer: (tx: Executor, loja: LojaNoSalao, quem: Quem) => Promise<string>) {
    const vista = await this.lojaDeQuemGrava(u, unidade, lojaId);
    const id = await naVezDoSalao(this.db, u.tenantId, async (tx) => fazer(tx, await this.base.uma(tx, u.tenantId, vista), quemFaz(u)));
    return this.gaveta(u, vista, id);
  }
  private naNoite(u: AuthUser, unidade: string | null, lojaId: string, id: string, fazer: (tx: Executor, loja: LojaNoSalao, noite: NoiteGuardada) => Promise<void>) {
    return this.gravar(u, unidade, lojaId, async (tx, loja) => {
      const noite = await umaNoite(tx, u.tenantId, loja.id, id);
      if (!noite || noite.desmarcada) throw noiteNaoAchada();
      await fazer(tx, loja, noite);
      return id;
    });
  }
  private conferirAVersao(noite: NoiteGuardada, versao: number): void {
    if (noite.versao !== versao) throw mudouNoMeio();
  }
  /** A música cabe no horário aberto: das 19:00 à 01:00, o show das 20:00 às 23:00. */
  private conferirAsHoras(d: { tocaDe: string; tocaAte: string; abre: string; fecha: string }): void {
    const aberto = faixaDasHoras(d.abre, d.fecha);
    let toca = faixaDasHoras(d.tocaDe, d.tocaAte);
    if (toca.de < aberto.de) toca = { de: toca.de + 1440, ate: toca.ate + 1440 };
    if (toca.de < aberto.de || toca.ate > aberto.ate) recusar(`A música fica fora do horário aberto, ${fraseDaFaixa(aberto)}. Confira as horas.`, 'HORAS_NAO_BATEM');
  }

  /** Da loja, sem loja no cadastro, ou escalada nela há pouco: o freelancer de outra loja também conta. */
  private async aPessoa(ex: Executor, tenantId: string, loja: LojaNoSalao, id: string): Promise<{ id: string; nome: string; funcao: string }> {
    const [p] = linhas(
      await ex.execute(sql`
        select c.id::text as id, btrim(c.nome) as nome, coalesce(btrim(f.nome), '') as funcao
          from colaborador c left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.id = ${id}::uuid and c.deleted_at is null
           and (c.unidade_id = ${loja.id}::uuid or c.unidade_id is null or exists (
             select 1 from escala_alocacao e where e.tenant_id = c.tenant_id and e.colaborador_id = c.id and e.unidade_id = ${loja.id}::uuid and e.data >= ${somarDias(loja.hoje, -NOITES_ATRAS)}::date
                and e.status = 'ativa' and e.deleted_at is null))`),
    );
    if (!p) throw naoAchei('Pessoa não encontrada nesta loja.', 'PESSOA_NAO_ENCONTRADA');
    return { id: String(p.id), nome: String(p.nome), funcao: String(p.funcao) };
  }

  private async gaveta(u: AuthUser, vista: LojaVista, id: string) {
    const loja = await this.base.uma(this.db, u.tenantId, vista);
    const noite = await umaNoite(this.db, u.tenantId, loja.id, id);
    if (!noite || noite.desmarcada) throw noiteNaoAchada();
    const turnos = (await escalaDasNoites(this.db, u.tenantId, [noite])).get(noite.id)!;
    const cursos = await cursosDe(this.db, u.tenantId, turnos.map((t) => t.pessoaId));
    const placa = (await lerPlacas(this.db, u.tenantId, [loja])).find((x) => x.p.id === 'couvert');
    const c = contarANoite(noite, loja, turnos, cursos, placa ? situacaoDaPlaca(placa.naLoja, loja.hoje) : null);
    const [curso, varanda] = [loja.regra('salao_curso'), loja.regra('salao_varanda')];
    const daCasa = await lerCandidatos(this.db, u.tenantId, loja.id, loja.hoje);
    const naNoite = new Set(turnos.map((t) => t.pessoaId));
    const podem = [
      ...[...new Map(turnos.map((t) => [t.pessoaId, { id: t.pessoaId, nome: t.nome, naNoite: true }])).values()],
      ...daCasa.filter((p) => !naNoite.has(p.id)).map((p) => ({ id: p.id, nome: p.nome, naNoite: false })),
    ];
    const naPorta = noite.naPortaId ? podem.find((p) => p.id === noite.naPortaId) : undefined;
    return {
      id: noite.id, lojaId: loja.id, loja: loja.nome, dia: noite.dia, hoje: loja.hoje, passou: noite.dia < loja.noite, podeGravar: podeGravar(u), versao: noite.versao,
      tocaDe: noite.tocaDe, tocaAte: noite.tocaAte, abre: noite.abre, fecha: noite.fecha, couvert: noite.couvert, lotacao: loja.config.lotacao,
      faltam: c.faltam,
      naPorta: noite.naPortaId ? { id: noite.naPortaId, nome: naPorta?.nome ?? 'Quem já saiu da loja' } : null,
      podem,
      turnos: turnosNaTela(c, cursos),
      troca: c.troca ? trocaNaTela(c.troca) : null,
      /** A última lista mandada a alguém, para a pessoa não mandar duas vezes. */
      lista: (await ultimosRecados(this.db, u.tenantId, [loja.id], 'lista')).get(loja.id, sobreANoite(noite.id)),
      // Nula: o lugar da loja não pede o curso. Em conferência: a tela diz que a DMS está conferindo, e nada disto conta como falta.
      curso: ehCerta(curso) ? { lei: curso.lei, norma: curso.norma, normaUrl: curso.normaUrl } : curso ? 'conferindo' : null,
      baixarSom: loja.config.baixarSom,
      varanda: loja.config.respostas?.varanda ? { recolher: loja.config.recolherVaranda, lei: ehCerta(varanda) ? varanda.lei : null } : null,
    };
  }
}
