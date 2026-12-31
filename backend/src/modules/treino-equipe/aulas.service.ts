import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { BaseDoSalaoService, type LojaNoSalao } from '../regras-do-salao/base-do-salao.service';
import {
  aLojaDaGravacao, asLojasDe, conflito, exigirQueGrave, instanteDoApp, linhas, listaPg, mudouNoMeio, naoAchei, naVezDoSalao, pedidoUsado, podeGravar, quemFaz, recusar, type Executor, type LojaVista,
} from '../regras-do-salao/salao.comum';
import {
  diaDaFrase, estaNoAr, falta, lerTreinos, naOrdem, noRelogio, porQueAgora, quandoChega, type AulaDeAgora, type LidoDosTreinos, type QuemRecebe,
} from './aulas.leitura';
import { ERROS, fezAAula, fraseDeQuandoChega, procedimentoDoErro, quantosFizeram, situacaoDeQuem, TIPOS_DE_ERRO, type Erro, type SituacaoDaAula } from './contas-do-treino';
import type { AulaNovaDto, MandarDto, TextoDaAulaDto } from './dto/treino.dto';
import { contarErros } from './erros-repetidos';
import { chaveDoProcedimento, lerProcedimentos, type Origem } from './procedimentos-da-casa';
import { lerATexto, lerOProcedimento, oQueSobrouNaAula, type TextoDaAula } from './so-do-procedimento';
import { anotarTreino, aulaNaoAchada, exigirTreino } from './treino.comum';

export interface AulaNaLista {
  id: string;
  lojaId: string;
  loja: string;
  /** O nome da aula. Sem texto ainda: 'Aula sobre "X"'. */
  nome: string;
  procedimento: string;
  situacao: SituacaoDaAula;
  porQue: string;
  temTexto: boolean;
  escrevendo: boolean;
  feitas: number;
  total: number;
  /** Quem ainda não fez, só depois de mandada. */
  faltam: string[];
}
export interface AbaDosTreinos {
  podeGravar: boolean;
  lojas: { id: string; nome: string; porSemana: number }[];
  aulas: AulaNaLista[];
  /** O erro que se repete e que nenhum procedimento da casa explica: o Regem pede o procedimento, e não inventa a aula. */
  semProcedimento: { lojaId: string; loja: string; erro: Erro; frase: string }[];
}
export interface AulaNaGaveta extends AulaNaLista {
  podeGravar: boolean;
  versao: number;
  texto: TextoDaAula | null;
  escritaPor: 'ia' | 'pessoa' | null;
  mandada: { em: string; por: string | null } | null;
  /** O que a aula diz e o procedimento de agora não diz. */
  sobrou: string[];
  /** Nulo: saiu do ar. */
  deOndeSaiu: { nome: string; origem: Origem; versaoDe: string; marca: string; mudou: boolean } | null;
  quem: { id: string; nome: string; funcao: string; situacao: 'fez' | 'refazer' | 'falta'; quando: string; lembrada: boolean }[];
  /** A equipe da loja, para escolher quem recebe. */
  equipe: { id: string; nome: string; funcao: string; recebe: boolean; jaFez: boolean }[];
  novos: boolean;
}

const nomeDaAula = (a: AulaDeAgora): string => a.aula.texto?.nome ?? `Aula sobre "${a.procedimento?.nome ?? a.aula.procedimento}"`;
/** Dá para mexer no texto: ela espera o gestor. Já mandada e sem mudança, a equipe está lendo aquela. */
const esperaVoce = (a: AulaDeAgora): boolean => a.situacao === 'pedir' || a.situacao === 'refazer';

/**
 * AS AULAS DE 2 MINUTOS (fase ST3): a lista e a gaveta do gestor, o texto, e quem recebe. A aula sai só do procedimento que a casa escreveu, e só
 * vale depois de alguém ler e mandar. O gestor vê quem fez; quem errou a pergunta não está em lugar nenhum daqui.
 */
@Injectable()
export class AulasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async aba(u: AuthUser, unidade: string | null): Promise<AbaDosTreinos> {
    exigirTreino();
    const lojas = await this.base.lojas(this.db, u.tenantId, await asLojasDe(this.db, u, unidade));
    const lido = await lerTreinos(this.db, u.tenantId, lojas, this.base.agora());
    return {
      podeGravar: podeGravar(u), lojas: lojas.map((l) => ({ id: l.id, nome: l.nome, porSemana: lido.config(l.id).porSemana })), aulas: naOrdem(lido.aulas).map((a) => this.naLista(a)),
      semProcedimento: await this.semProcedimento(u.tenantId, lido),
    };
  }

  async uma(u: AuthUser, unidade: string | null, lojaId: string, id: string): Promise<AulaNaGaveta> {
    exigirTreino();
    return this.gaveta(u, await aLojaDaGravacao(this.db, u, unidade, lojaId), id);
  }

  /** Os procedimentos da casa, para "Nova aula": o que já tem uma aula aberta diz qual. */
  async procedimentos(u: AuthUser, unidade: string | null, lojaId: string) {
    exigirTreino();
    const loja = await this.base.uma(this.db, u.tenantId, await aLojaDaGravacao(this.db, u, unidade, lojaId));
    const lidos = await lerProcedimentos(this.db, u.tenantId, { id: loja.id, hoje: loja.hoje, uf: loja.lugar?.uf ?? null });
    const { aulas } = await lerTreinos(this.db, u.tenantId, [loja], this.base.agora());
    const daAula = new Map(aulas.map((a) => [chaveDoProcedimento({ origem: a.aula.origem, id: a.aula.procedimentoId }), a.aula.id]));
    return { lojaId: loja.id, procedimentos: lidos.map((p) => ({ origem: p.origem, id: p.id, nome: p.nome, aulaId: daAula.get(chaveDoProcedimento(p)) ?? null })) };
  }

  // ─── Fazer a aula ────────────────────────────────────────────────────────────

  async nova(u: AuthUser, unidade: string | null, d: AulaNovaDto): Promise<AulaNaGaveta> {
    return this.gravar(u, unidade, d.lojaId, async (tx, loja) => {
      const [ja] = linhas(await tx.execute(sql`select tenant_id::text as t, unidade_id::text as loja, origem, procedimento_id as p, (apagada_em is not null) as apagada from treino_aula where id = ${d.id}::uuid`));
      if (ja) {
        if (ja.t !== u.tenantId || ja.loja !== loja.id || ja.origem !== d.origem || String(ja.p).toLowerCase() !== d.procedimentoId.toLowerCase()) throw pedidoUsado();
        if (ja.apagada) throw aulaNaoAchada();
        return d.id;
      }
      const [p] = await lerProcedimentos(tx, u.tenantId, { id: loja.id, hoje: loja.hoje, uf: loja.lugar?.uf ?? null }, [{ origem: d.origem, id: d.procedimentoId }]);
      if (!p) throw naoAchei('Este procedimento não está mais publicado. Escolha outro.', 'PROCEDIMENTO_NAO_ENCONTRADO');
      const [aberta] = linhas(
        await tx.execute(sql`select id::text as id from treino_aula where tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid and origem = ${p.origem} and lower(procedimento_id) = lower(${p.id}) and apagada_em is null limit 1`),
      );
      if (aberta) throw conflito('Este procedimento já tem uma aula nesta loja.', 'JA_TEM_AULA', { aulaId: aberta.id });
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into treino_aula (id, tenant_id, unidade_id, origem, procedimento_id, procedimento, procedimento_marca, versao_em, motivo, funcoes, criada_por, criada_por_nome)
        values (${d.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${p.origem}, ${p.id}, ${p.nome}, ${p.marca}, ${p.versaoEm}::timestamptz, 'pedido', ${listaPg(p.funcoes)}::uuid[], ${quem.id}::uuid, ${quem.nome})`);
      await anotarTreino(this.auditoria, tx, u, 'aula_criada', { procedimento: p.nome }, { unidadeId: loja.id, id: d.id });
      return d.id;
    });
  }

  /** "Mudar o texto": o que a pessoa escreveu vale como está. O que não sai do procedimento aparece na gaveta, e ela decide ao mandar. */
  async mudarTexto(u: AuthUser, unidade: string | null, id: string, d: TextoDaAulaDto): Promise<AulaNaGaveta> {
    exigirTreino();
    const lida = lerATexto({ nome: d.nome, passos: d.passos, pergunta: d.pergunta, certa: d.certa, erradas: d.erradas, passoCerto: d.passoCerto });
    if ('recusa' in lida) recusar(lida.recusa, 'TEXTO_DA_AULA');
    const { texto } = lida as { texto: TextoDaAula };
    return this.naAula(u, unidade, d.lojaId, id, async (tx, loja, a) => {
      if (a.aula.versao === d.versao + 1 && JSON.stringify(a.aula.texto) === JSON.stringify(texto)) return; // o mesmo toque, de novo
      this.conferir(a, d.versao);
      await gravarTexto(tx, a, texto, 'pessoa');
      await anotarTreino(this.auditoria, tx, u, 'aula_texto', { aula: texto.nome, procedimento: a.procedimento?.nome ?? a.aula.procedimento }, { unidadeId: loja.id, id });
    });
  }

  // ─── Mandar, lembrar e tirar ─────────────────────────────────────────────────

  async mandar(u: AuthUser, unidade: string | null, id: string, d: MandarDto): Promise<AulaNaGaveta> {
    const pedidas = [...new Set(d.pessoas.map((p) => p.toLowerCase()))];
    return this.naAula(u, unidade, d.lojaId, id, async (tx, loja, a, lido) => {
      const noAr = a.situacao === 'noar' || a.situacao === 'feita';
      if (noAr && a.aula.versao === d.versao + 1 && a.aula.novos === d.novos && pedidas.every((p) => a.aula.quem.some((q) => q.id === p))) return; // o mesmo toque, de novo
      this.conferir(a, d.versao);
      const { texto } = a.aula;
      if (!texto) throw conflito('A aula ainda não tem texto. Escreva antes de mandar.', 'FALTA_O_TEXTO');
      const p = a.procedimento;
      if (!p) throw conflito('O procedimento de onde ela saiu não está mais publicado. Publique de novo, ou tire a aula.', 'PROCEDIMENTO_SUMIU');
      if (p.marca !== d.marca) throw conflito('O procedimento mudou depois que você abriu. Confira a aula com o texto de agora.', 'PROCEDIMENTO_MUDOU');
      const equipe = new Map((lido.equipe.get(loja.id) ?? []).map((x) => [x.id, x.nome]));
      if (pedidas.some((x) => !equipe.has(x))) recusar('Uma das pessoas escolhidas não está mais nesta loja. Confira a lista.', 'PESSOA_FORA');
      const sobrou = oQueSobrouNaAula(texto, lerOProcedimento(p.nome, p.texto));
      if (sobrou.length && !d.mesmoAssim) throw conflito('A aula diz o que o procedimento não diz. Confira antes de mandar.', 'FORA_DO_PROCEDIMENTO', { sobrou });

      const agora = instanteDoApp(this.base.agora());
      const mandadaEm = a.conta.versaoEm > agora ? a.conta.versaoEm : agora;
      const quem = quemFaz(u);
      // Quem já fez a de antes continua na lista: é justamente quem precisa ver o que mudou.
      await tx.execute(sql`delete from treino_quem where aula_id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and feito_em is null and not (colaborador_id = any(${listaPg(pedidas)}::uuid[]))`);
      await tx.execute(sql`
        insert into treino_quem (aula_id, colaborador_id, tenant_id) select ${id}::uuid, p, ${u.tenantId}::uuid from unnest(${listaPg(pedidas)}::uuid[]) p on conflict do nothing`);
      await tx.execute(sql`
        update treino_aula set procedimento = ${p.nome}, procedimento_marca = ${p.marca}, versao_em = ${a.conta.versaoEm}::timestamptz, novos = ${d.novos}, versao = versao + 1, updated_at = clock_timestamp(),
               mandada_em = ${mandadaEm}::timestamptz, mandada_por = ${quem.id}::uuid, mandada_por_nome = ${quem.nome}, ia_escrevendo = false
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotarTreino(
        this.auditoria, tx, u, a.aula.mandadaEm ? 'aula_mandada_de_novo' : 'aula_mandada',
        { aula: texto.nome, procedimento: p.nome, pessoas: pedidas.length, novos: d.novos, ...(sobrou.length ? { foraDoProcedimento: sobrou } : {}) }, { unidadeId: loja.id, id },
      );
    });
  }

  /** Quem falta passa a ter esta como a primeira da fila. Ela continua chegando só dentro do turno. */
  async lembrar(u: AuthUser, unidade: string | null, lojaId: string, id: string): Promise<AulaNaGaveta> {
    return this.naAula(u, unidade, lojaId, id, async (tx, loja, a) => {
      if (a.situacao === 'feita') return;
      if (a.situacao !== 'noar' || !estaNoAr(a)) throw conflito('Esta aula espera por você antes de chegar à equipe.', 'NAO_MANDADA');
      const comecouHoje = instanteDoApp(loja.relogio.instante(loja.hoje, '00:00'));
      const lembrar = a.quem.filter((q) => falta(a, q) && !(q.lembradoEm && q.lembradoEm >= comecouHoje));
      if (!lembrar.length) return; // hoje já foi
      await tx.execute(sql`
        update treino_quem set lembrado_em = ${instanteDoApp(this.base.agora())}::timestamptz where aula_id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and colaborador_id = any(${listaPg(lembrar.map((q) => q.id))}::uuid[])`);
      await anotarTreino(this.auditoria, tx, u, 'aula_lembrada', { aula: nomeDaAula(a), pessoas: lembrar.length }, { unidadeId: loja.id, id });
    });
  }

  /** Ela para de chegar, e a que a rotina propôs não volta no mesmo mês. O que cada um já fez fica guardado. */
  async tirar(u: AuthUser, unidade: string | null, lojaId: string, versao: number, id: string): Promise<{ tirada: true }> {
    const { loja } = await this.deQuemGrava(u, unidade, lojaId);
    await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const [l] = linhas(
        await tx.execute(sql`select versao, coalesce(nome, procedimento) as nome, (apagada_em is not null) as apagada from treino_aula where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid`),
      );
      if (!l) throw aulaNaoAchada();
      if (l.apagada) return;
      if (Number(l.versao) !== versao) throw mudouNoMeio();
      const quem = quemFaz(u);
      await tx.execute(sql`
        update treino_aula set apagada_em = clock_timestamp(), apagada_por = ${quem.id}::uuid, apagada_por_nome = ${quem.nome}, versao = versao + 1, updated_at = clock_timestamp() where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotarTreino(this.auditoria, tx, u, 'aula_tirada', { aula: l.nome }, { unidadeId: loja.id, id });
    });
    return { tirada: true };
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────────

  /** O que quem grava pode, e a loja dele. */
  async deQuemGrava(u: AuthUser, unidade: string | null, lojaId: string): Promise<{ loja: LojaVista }> {
    exigirTreino();
    exigirQueGrave(u);
    return { loja: await aLojaDaGravacao(this.db, u, unidade, lojaId) };
  }
  private async gravar(u: AuthUser, unidade: string | null, lojaId: string, fazer: (tx: Executor, loja: LojaNoSalao) => Promise<string>): Promise<AulaNaGaveta> {
    const { loja } = await this.deQuemGrava(u, unidade, lojaId);
    const id = await naVezDoSalao(this.db, u.tenantId, async (tx) => fazer(tx, await this.base.uma(tx, u.tenantId, loja)));
    return this.gaveta(u, loja, id);
  }
  private naAula(u: AuthUser, unidade: string | null, lojaId: string, id: string, fazer: (tx: Executor, loja: LojaNoSalao, a: AulaDeAgora, lido: LidoDosTreinos) => Promise<void>) {
    return this.gravar(u, unidade, lojaId, async (tx, loja) => {
      const lido = await lerTreinos(tx, u.tenantId, [loja], this.base.agora(), { aula: id });
      if (!lido.aulas.length) throw aulaNaoAchada();
      await fazer(tx, loja, lido.aulas[0], lido);
      return id;
    });
  }
  private conferir(a: AulaDeAgora, versao: number): void {
    if (!esperaVoce(a)) throw conflito('Esta aula já foi mandada. A equipe está lendo esta.', 'JA_MANDADA');
    if (a.aula.versao !== versao) throw mudouNoMeio();
  }

  private naLista(a: AulaDeAgora): AulaNaLista {
    return {
      id: a.aula.id, lojaId: a.loja.id, loja: a.loja.nome, nome: nomeDaAula(a), procedimento: a.procedimento?.nome ?? a.aula.procedimento, situacao: a.situacao, porQue: porQueAgora(a), temTexto: !!a.aula.texto,
      escrevendo: a.aula.escrevendo, feitas: quantosFizeram(a.conta), total: a.quem.length, faltam: a.aula.mandadaEm ? a.quem.filter((q) => falta(a, q)).map((q) => q.nome) : [],
    };
  }

  async gaveta(u: AuthUser, vista: LojaVista, id: string, ex: Executor = this.db): Promise<AulaNaGaveta> {
    const agora = this.base.agora();
    const loja = await this.base.uma(ex, u.tenantId, vista);
    // Todas as da loja: a fila de cada pessoa decide em que turno esta chega.
    const { aulas, equipe, config } = await lerTreinos(ex, u.tenantId, [loja], agora);
    const a = aulas.find((x) => x.aula.id === id);
    if (!a) throw aulaNaoAchada();
    const chega = await quandoChega(ex, u.tenantId, loja, aulas, config(loja.id).porSemana, agora);
    const daEquipe = equipe.get(loja.id) ?? [];
    const funcaoDe = new Map(daEquipe.map((p) => [p.id, p.funcao]));
    const recebe = new Set(a.quem.map((q) => q.id));
    const noDia = (instante: string): string => diaDaFrase(loja.relogio.dia(Date.parse(instante)), loja.hoje);
    const quando = (q: QuemRecebe): string => (fezAAula(a.conta, q) ? `Fez em ${noDia(q.feitoEm!)}` : a.procedimento ? fraseDeQuandoChega(chega(id, q.id), noRelogio(loja, agora)) : 'Quando o procedimento voltar');
    return {
      ...this.naLista(a), podeGravar: podeGravar(u), versao: a.aula.versao, texto: a.aula.texto, escritaPor: a.aula.escritaPor, novos: a.aula.novos,
      mandada: a.aula.mandadaEm ? { em: noDia(a.aula.mandadaEm), por: a.aula.mandadaPorNome } : null,
      sobrou: a.aula.texto && a.procedimento ? oQueSobrouNaAula(a.aula.texto, lerOProcedimento(a.procedimento.nome, a.procedimento.texto)) : [],
      deOndeSaiu: a.procedimento ? { nome: a.procedimento.nome, origem: a.procedimento.origem, versaoDe: noDia(a.procedimento.versaoEm), marca: a.procedimento.marca, mudou: a.mudou } : null,
      quem: a.quem.map((q) => ({ id: q.id, nome: q.nome, funcao: funcaoDe.get(q.id) ?? '', situacao: situacaoDeQuem(a.conta, q), quando: quando(q), lembrada: !!q.lembradoEm && falta(a, q) && q.lembradoEm > (a.aula.mandadaEm ?? '') })),
      equipe: daEquipe.map((p) => ({ id: p.id, nome: p.nome, funcao: p.funcao, recebe: recebe.has(p.id), jaFez: !!a.quem.find((q) => q.id === p.id)?.feitoEm })),
    };
  }

  private async semProcedimento(tenantId: string, lido: LidoDosTreinos): Promise<AbaDosTreinos['semProcedimento']> {
    const erros = await contarErros(this.db, tenantId, lido.lojas, this.base.agora());
    const saida: AbaDosTreinos['semProcedimento'] = [];
    for (const loja of lido.lojas) {
      const repetidos = TIPOS_DE_ERRO.filter((e) => (erros.get(loja.id)?.get(e) ?? 0) >= lido.config(loja.id).porErro);
      if (!repetidos.length) continue;
      const daCasa = await lerProcedimentos(this.db, tenantId, { id: loja.id, hoje: loja.hoje, uf: loja.lugar?.uf ?? null });
      for (const erro of repetidos)
        if (!procedimentoDoErro(erro, daCasa)) saida.push({ lojaId: loja.id, loja: loja.nome, erro, frase: ERROS[erro].frase(erros.get(loja.id)!.get(erro)!, diaDaFrase(loja.hoje, loja.hoje)) });
    }
    return saida;
  }
}

/** O texto novo, venha de quem vier. Antes de mandar, ele vale contra o procedimento de agora; depois, só ao mandar de novo. */
export async function gravarTexto(tx: Executor, a: AulaDeAgora, t: TextoDaAula, por: 'ia' | 'pessoa'): Promise<void> {
  const agoraEDele: SQL = !a.aula.mandadaEm && a.procedimento ? sql`, procedimento = ${a.procedimento.nome}, procedimento_marca = ${a.procedimento.marca}, versao_em = ${a.procedimento.versaoEm}::timestamptz` : sql``;
  const lista = (x: readonly string[]): SQL => sql`array(select jsonb_array_elements_text(${JSON.stringify(x)}::jsonb))`;
  await tx.execute(sql`
    update treino_aula set nome = ${t.nome}, passos = ${lista(t.passos)}, passo_certo = ${t.passoCerto}, pergunta = ${t.pergunta}, certa = ${t.certa}, erradas = ${lista(t.erradas)}, escrita_por = ${por}, ia_escrevendo = false,
           versao = versao + 1, updated_at = clock_timestamp()${agoraEDele}
     where id = ${a.aula.id}::uuid`);
}
