import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehDia } from '../../common/regras-escala';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { ehHora, minuscula, minutosDe } from '../cozinha/cozinha-contas';
import { deFora } from '../governo/governo.textos';
import { escrito, temLetras } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import type { LinkDaTela } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { acharPeloNome, limpo } from '../manutencao-nuvem/mister/na-conversa';
import { semanaDe } from '../treino-equipe/contas-do-treino';
import { BaseDoSalaoService, type LojaNoSalao } from './base-do-salao.service';
import { CobrancasService, type CobrancaNaTela } from './cobrancas.service';
import { juntar, type TipoDeCobranca } from './contas-do-salao';
import { CursoService } from './curso.service';
import { NoiteService } from './noite.service';
import { PlacasService } from './placas.service';
import { RecadosService, type RecadoNaTela } from './recados.service';
import { diaDito, sobreANoite, sobreASemana } from './recados.textos';
import { asLojasDe, conflito, emMicros, exigirDisponivel, linhas, listaPg } from './salao.comum';
import {
  type AbaDasCobrancas, type AbaDasPlacas, CONSELHO_DO_SOM, cobrancasAbertas, cobrancasNaConversa, type ContaAberta, contasAbertasNaConversa, cursoNaConversa, type GavetaDaNoite, COMO_SE_DIZ, NOME_DA_COBRANCA, NOME_DO_RECADO_DO_SALAO, oCombinado,
  ONDE_FICA_O_SALAO, ONDE_FICAM_AS_COBRANCAS, ONDE_FICAM_OS_TREINOS, type PerguntaDoSalao, placasNaConversa, podeCobrarNaConversa, showsNaConversa, somNaConversa, tudoDoSalaoNaConversa, vezDita,
} from './salao-na-conversa';
import { lerSons, type SomNaTela, SomService } from './som.service';

/** `ok` falso: `dados.erro` diz por quê. */
export interface RespostaDoSalao {
  ok: boolean;
  dados: Record<string, unknown>;
  links: LinkDaTela[];
}
/** O que a pessoa pediu para gravar, já conferido: a mensagem mostra as linhas, e o toque grava o ditado. */
export interface ProntoDoSalao<T = unknown> {
  titulo: string;
  linhas: string[];
  ditado: T;
  alvo: string;
  lojaId: string;
}
export type OuErro<T> = T | { erro: string };
/** O recado pronto, com o número, e o que dizer dele. */
export interface RecadoPreparado {
  recado: RecadoNaTela;
  lojaId: string;
  loja: string;
  oQue: string;
  /** A mesma coisa já tinha ido para esta pessoa. */
  jaTinhaIdo: boolean;
}

export interface NaPorta { noiteId: string; pessoaId: string; versao: number; nome: string }
export interface Reclamou { hora: string | null }
export interface Baixou { id: string }
export interface Perguntar { tipo: TipoDeCobranca; chave: string; paraId: string; para: string; texto: string }

const AS_PLACAS: LinkDaTela = { rotulo: ONDE_FICA_O_SALAO, rota: '/docs?aba=salao' };
const AS_COBRANCAS: LinkDaTela = { rotulo: ONDE_FICAM_AS_COBRANCAS, rota: '/docs?aba=salao&parte=cobrancas' };
const OS_TREINOS: LinkDaTela = { rotulo: ONDE_FICAM_OS_TREINOS, rota: '/docs?aba=treinos' };
const ESCALAS: LinkDaTela = { rotulo: 'Escalas', rota: '/escala' };
const erro = (porque: string): { erro: string } => ({ erro: porque });
const sim = (dados: Record<string, unknown>, ...links: LinkDaTela[]): RespostaDoSalao => ({ ok: true, dados, links });

/** Quantas noites que chegam vão inteiras. */
const NOITES_INTEIRAS = 3;
const NOMES_DITOS = 15;
const nomes = (l: readonly { nome: string }[]): string => `${l.slice(0, NOMES_DITOS).map((x) => x.nome).join(', ')}${l.length > NOMES_DITOS ? ` e mais ${l.length - NOMES_DITOS}` : ''}`;
/** Quantas vezes a mesma lista pode ser mandada de novo à mesma pessoa. */
const DE_NOVO_NO_MAXIMO = 8;

/** Uma pessoa pelo nome dito. O erro diz quem existe, para a pessoa escolher. */
export function umaPessoa<P extends { nome: string }>(lista: readonly P[], dito: string, para: string): OuErro<P> {
  if (!lista.length) return erro('Esta loja ainda não tem ninguém na equipe cadastrada.');
  if (!dito) return erro(`Falta dizer ${para}. Quem está na equipe: ${nomes(lista)}.`);
  const achadas = acharPeloNome(lista, dito, (p) => [p.nome]);
  if (achadas.length === 1) return achadas[0];
  return erro(achadas.length ? `Há mais de uma pessoa com este nome: ${nomes(achadas)}. Pergunte qual é.` : `Não achei "${deFora(dito, 60)}" na equipe desta loja. Quem está: ${nomes(lista)}.`);
}

/**
 * AS REGRAS DO SALÃO NA CONVERSA COM O MISTER (fase ST5): a única porta dele para esta área. Lê e grava pelos serviços das telas, com a pessoa que está
 * falando, a loja dela e as mesmas recusas. Não mexe na conta de ninguém, não devolve dinheiro, não muda a escala e não diz de quem foi o erro. A lista
 * da noite e as cobranças só saem depois de a pessoa digitar "enviar" e o número.
 */
@Injectable()
export class SalaoPeloMisterService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly placas: PlacasService,
    private readonly noites: NoiteService,
    private readonly cobrancas: CobrancasService,
    private readonly curso: CursoService,
    private readonly recados: RecadosService,
    private readonly som: SomService,
  ) {}

  // ─── A consulta ──────────────────────────────────────────────────────────────

  /** `valores`: a pessoa vê dinheiro. `contas`: ela vê as mesas e as comandas. */
  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDoSalao, o: { valores: boolean; contas: boolean }): Promise<RespostaDoSalao> {
    exigirDisponivel();
    switch (q.assunto) {
      case 'show': {
        const aba = await this.placas.aba(u, unidade);
        const abertas = await this.asQueChegam(u, unidade, aba);
        return sim(showsNaConversa(aba, abertas, o.valores), AS_PLACAS, ...(abertas.some((g) => g.troca) ? [ESCALAS] : []));
      }
      case 'placas': return sim(placasNaConversa(await this.placas.aba(u, unidade)), AS_PLACAS);
      case 'cobrancas': {
        const aba = await this.cobrancas.aba(u, unidade);
        return sim(cobrancasNaConversa(aba, await this.hojeDe(u, unidade)), AS_COBRANCAS);
      }
      case 'pode_cobrar': {
        if (!q.oQueCobrar) return { ok: false, dados: { erro: 'Diga em oQueCobrar o que a pessoa quer cobrar.' }, links: [] };
        return sim(podeCobrarNaConversa(await this.lojas(u, unidade), await this.cobrancas.aba(u, unidade), q.oQueCobrar), AS_COBRANCAS);
      }
      case 'comanda':
        if (!o.contas) return { ok: false, dados: { erro: 'Este perfil não vê as mesas e as comandas abertas. Diga para procurar com quem está no caixa, pela hora, pela mesa e pelos itens. A multa não se cobra: o controle é da loja.' }, links: [] };
        return sim(contasAbertasNaConversa(await this.contasAbertas(u, await this.lojas(u, unidade)), q.hora), { rotulo: 'Mesas', rota: '/mesas' });
      case 'curso': {
        const t = await this.curso.aba(u, unidade);
        return sim(cursoNaConversa(t), OS_TREINOS, ...(t.lojas.some((l) => l.descobertas.some((d) => d.troca)) ? [ESCALAS] : []));
      }
      case 'som': {
        const lojas = await this.lojas(u, unidade);
        return sim(somNaConversa(await lerSons(this.db, u.tenantId, lojas), lojas), AS_PLACAS);
      }
      default:
        return sim(tudoDoSalaoNaConversa({ placas: await this.placas.aba(u, unidade), cobrancas: await this.cobrancas.aba(u, unidade), curso: await this.curso.aba(u, unidade) }), AS_PLACAS);
    }
  }

  private lojas = async (u: AuthUser, unidade: string | null): Promise<LojaNoSalao[]> => this.base.lojas(this.db, u.tenantId, await asLojasDe(this.db, u, unidade));
  private hojeDe = async (u: AuthUser, unidade: string | null): Promise<ReadonlyMap<string, string>> => new Map((await this.lojas(u, unidade)).map((l) => [l.id, l.hoje]));

  /** As noites que estão chegando; sem nenhuma, a próxima. */
  private async asQueChegam(u: AuthUser, unidade: string | null, aba: AbaDasPlacas): Promise<GavetaDaNoite[]> {
    const chegando = aba.noites.filter((n) => n.chegando);
    const abertas: GavetaDaNoite[] = [];
    for (const n of (chegando.length ? chegando : aba.noites.slice(0, 1)).slice(0, NOITES_INTEIRAS)) abertas.push(await this.noites.uma(u, unidade, n.lojaId, n.id));
    return abertas;
  }

  /** As contas abertas agora, com o que foi lançado. O nome do cliente nem é lido. */
  private async contasAbertas(u: AuthUser, lojas: readonly LojaNoSalao[]): Promise<ContaAberta[]> {
    if (!lojas.length) return [];
    const daLoja = new Map(lojas.map((l) => [l.id, l]));
    const lidas = linhas(
      await this.db.execute(sql`
        with unica as (select case when count(*) = 1 then (array_agg(x.id))[1] end as id from unidade x where x.tenant_id = ${u.tenantId}::uuid and x.deleted_at is null)
        select coalesce(c.unidade_id, unica.id)::text as loja, coalesce(nullif(btrim(m.nome), ''), m.numero::text, nullif(btrim(coalesce(c.mesa, '')), '')) as mesa, c.senha, ${emMicros(sql`coalesce(m.aberta_em, c.aberta_em)`)} as em,
               coalesce((select jsonb_agg(jsonb_build_object('nome', x.nome, 'quantas', x.quantas) order by x.primeiro, x.nome collate "C")
                           from (select i.descricao as nome, sum(i.quantidade)::float8 as quantas, min(i.created_at) as primeiro from comanda_item i where i.comanda_id = c.id and i.tenant_id = c.tenant_id group by i.descricao) x), '[]'::jsonb) as itens
          from comanda c cross join unica left join mesa m on m.id = c.mesa_id and m.tenant_id = c.tenant_id
         where c.tenant_id = ${u.tenantId}::uuid and c.status = 'aberta' and coalesce(c.unidade_id, unica.id) = any(${listaPg(lojas.map((l) => l.id))}::uuid[])
         order by coalesce(m.aberta_em, c.aberta_em), c.id limit 200`),
    );
    return lidas.map((c) => {
      const l = daLoja.get(String(c.loja))!;
      return {
        loja: l.nome, mesa: c.mesa === null ? null : String(c.mesa), senha: c.senha === null ? null : Number(c.senha), hora: l.relogio.hora(Date.parse(String(c.em))),
        itens: (c.itens as { nome: string; quantas: number }[]).map((i) => ({ nome: String(i.nome), quantas: Number(i.quantas) })),
      };
    });
  }

  // ─── A lista da noite e as cobranças, para um colega ──────────────────────────

  /** O recado de agora, com o número. Nada sai daqui. */
  async prepararRecado(u: AuthUser, unidade: string | null, d: { qual: 'lista' | 'cobrancas'; paraQuem: string; dia: string }): Promise<OuErro<RecadoPreparado>> {
    exigirDisponivel();
    if (d.qual === 'lista') {
      const noite = await this.aNoite(u, unidade, d.dia);
      if ('erro' in noite) return noite;
      const para = umaPessoa(noite.podem, d.paraQuem, 'para quem vai a lista');
      if ('erro' in para) return para;
      return this.comONumero(u, unidade, { tipo: 'lista', lojaId: noite.lojaId, loja: noite.loja, noiteId: noite.id, sobre: sobreANoite(noite.id), paraId: para.id, oQue: `A lista da noite de ${diaDito(noite.dia, noite.hoje)}` });
    }
    const aba = await this.cobrancas.aba(u, unidade);
    const loja = cobrancasDeUmaLoja(aba);
    if ('erro' in loja) return loja;
    const para = umaPessoa(loja.equipe, d.paraQuem, 'para quem vão as cobranças');
    if ('erro' in para) return para;
    const hoje = (await this.hojeDe(u, unidade)).get(loja.id)!;
    return this.comONumero(u, unidade, { tipo: 'cobrancas', lojaId: loja.id, loja: loja.nome, noiteId: null, sobre: sobreASemana(semanaDe(hoje)), paraId: para.id, oQue: 'As cobranças para conferir' });
  }

  /** O mesmo pedido é o mesmo número, até ele sair. Mandado, outro pedido é outro recado. */
  private async comONumero(
    u: AuthUser, unidade: string | null, d: { tipo: 'lista' | 'cobrancas'; lojaId: string; loja: string; noiteId: string | null; sobre: string; paraId: string; oQue: string },
  ): Promise<OuErro<RecadoPreparado>> {
    let antes = '';
    for (let i = 0; i < DE_NOVO_NO_MAXIMO; i++) {
      const id = uuidDeChave('mister:salao:', u.tenantId, ':', String(u.colaboradorId), ':', d.lojaId, ':', d.tipo, ':', d.sobre, ':', d.paraId, ':', antes);
      const recado = await this.recados.preparar(u, unidade, { lojaId: d.lojaId, id, tipo: d.tipo, noiteId: d.noiteId, paraId: d.paraId });
      if (!recado.mandadoEm) return { recado, lojaId: d.lojaId, loja: d.loja, oQue: d.oQue, jaTinhaIdo: !!antes };
      antes = recado.mandadoEm;
    }
    return erro(`${NOME_DO_RECADO_DO_SALAO[d.tipo]} já foi muitas vezes para esta pessoa. Fale com ela, ou mande pela tela, em ${ONDE_FICA_O_SALAO}.`);
  }

  /** De quem é este número. Nulo: não é um recado do salão que esta pessoa pode mandar. */
  async peloNumero(u: AuthUser, unidade: string | null, numeros: readonly number[]): Promise<(RecadoNaTela & { lojaId: string })[]> {
    return (await this.recados.pelosNumeros(u, unidade, numeros)).filter((r) => r.tipo === 'lista' || r.tipo === 'cobrancas');
  }
  mandar(u: AuthUser, r: { id: string; lojaId: string }, digitado: string): Promise<RecadoNaTela> {
    return this.recados.enviar(u, r.lojaId, r.id, { lojaId: r.lojaId, escrito: digitado });
  }

  // ─── Quem conta na porta ─────────────────────────────────────────────────────

  async prepararPorta(u: AuthUser, unidade: string | null, en: Record<string, unknown>): Promise<OuErro<ProntoDoSalao<NaPorta>>> {
    const g = await this.aNoite(u, unidade, escrito(en.diaDoShow, 10));
    return 'erro' in g ? g : aPortaDita(g, escrito(en.quem, 80));
  }
  async anotarPorta(u: AuthUser, lojaId: string, d: NaPorta): Promise<string> {
    const g = await this.noites.naPorta(u, lojaId, d.noiteId, { lojaId, pessoaId: d.pessoaId, versao: d.versao });
    const falta = g.faltam.map((f) => minuscula(f.nome));
    return `Anotado: ${d.nome} conta na porta, de hora em hora. Para o show de ${diaDito(g.dia, g.hoje)}, ${falta.length ? `ainda falta: ${juntar(falta)}` : 'não falta mais nada'}.`;
  }

  // ─── O vizinho reclamou ──────────────────────────────────────────────────────

  async prepararSom(u: AuthUser, unidade: string | null, en: Record<string, unknown>): Promise<OuErro<ProntoDoSalao<Reclamou>>> {
    const loja = await this.umaLoja(u, unidade);
    if ('erro' in loja) return loja;
    const h = aHoraDita(escrito(en.hora, 5), loja.relogio.hora(this.base.agora()));
    return 'erro' in h ? h : oSomDito(loja, h.hora, (await lerSons(this.db, u.tenantId, [loja])).length + 1);
  }
  async anotarSom(u: AuthUser, lojaId: string, d: Reclamou, chave: string): Promise<string> {
    const sons = await this.som.reclamou(u, lojaId, { lojaId, id: chave, ...(d.hora ? { hora: d.hora } : {}) });
    const este = sons.find((s) => s.id === chave);
    return `Anotei: ${este?.hora ?? d.hora}${este ? `, ${vezDita(este.vez)}` : ''}. ${CONSELHO_DO_SOM} Quando baixar, me diga "baixei".`;
  }

  async prepararBaixou(u: AuthUser, unidade: string | null): Promise<OuErro<ProntoDoSalao<Baixou>>> {
    const lojas = await this.lojas(u, unidade);
    const noite = new Map(lojas.map((l) => [l.id, l.noite]));
    return oSomQueBaixou((await lerSons(this.db, u.tenantId, lojas)).filter((s) => !s.baixouAs && s.dia === noite.get(s.lojaId)));
  }
  /** A hora é a do toque. */
  async anotarBaixou(u: AuthUser, lojaId: string, d: Baixou): Promise<string> {
    const s = (await this.som.baixou(u, lojaId, lojaId, d.id)).find((x) => x.id === d.id);
    return `Anotado: o som baixou às ${s?.baixouAs ?? '--:--'}.`;
  }

  // ─── A pergunta a um colega ──────────────────────────────────────────────────

  async prepararPergunta(u: AuthUser, unidade: string | null, en: Record<string, unknown>): Promise<OuErro<ProntoDoSalao<Perguntar>>> {
    return aPerguntaDita(await this.cobrancas.aba(u, unidade), en);
  }
  async perguntar(u: AuthUser, lojaId: string, d: Perguntar, chave: string): Promise<string> {
    const { para } = await this.recados.perguntar(u, lojaId, { lojaId, id: chave, tipo: d.tipo, chave: d.chave, paraId: d.paraId, texto: d.texto });
    return `Perguntei a ${para.nome}. Aparece em Tarefas. A resposta é na conversa de vocês: o Regem só mostra se a pessoa já viu.`;
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────────

  /** A noite do dia dito; sem o dia, a que chega primeiro. */
  private async aNoite(u: AuthUser, unidade: string | null, dia: string): Promise<OuErro<GavetaDaNoite>> {
    const n = aNoiteDita(await this.placas.aba(u, unidade), dia);
    return 'erro' in n ? n : this.noites.uma(u, unidade, n.lojaId, n.id);
  }
  private async umaLoja(u: AuthUser, unidade: string | null): Promise<OuErro<LojaNoSalao>> {
    const lojas = await this.lojas(u, unidade);
    if (!lojas.length) throw conflito('Não há loja para anotar.', 'SEM_LOJA');
    return lojas.length === 1 ? lojas[0] : erro(`De qual loja? ${nomes(lojas)}.`);
  }
}

// ─── O que a pessoa disse, sobre o que a tela mostra. Puras: a avaliação do Mister passa por aqui também ───

/** A noite do dia dito; sem o dia, a que chega primeiro. */
export function aNoiteDita(aba: Pick<AbaDasPlacas, 'noites' | 'lojas'>, dia: string): OuErro<AbaDasPlacas['noites'][number]> {
  if (!aba.noites.length) return erro(`Não há show marcado. Marcar é na tela, em ${ONDE_FICA_O_SALAO}.`);
  if (dia && !ehDia(dia)) return erro('Não entendi o dia do show. Diga o dia no formato AAAA-MM-DD, ou deixe vazio para o próximo.');
  const hoje = new Map(aba.lojas.map((l) => [l.id, l.hoje]));
  const ditas = (l: AbaDasPlacas['noites']): string => l.slice(0, 6).map((n) => `${diaDito(n.dia, hoje.get(n.lojaId) ?? n.dia)}, na ${n.loja}`).join('; ');
  const doDia = aba.noites.filter((n) => n.dia === (dia || aba.noites[0].dia));
  if (!doDia.length) return erro(`Não há show marcado neste dia. Os marcados: ${ditas(aba.noites)}.`);
  return doDia.length > 1 ? erro(`Há show em mais de uma loja: ${ditas(doDia)}. Pergunte de qual.`) : doDia[0];
}
/** De qual loja são as cobranças para conferir. O recado é de uma loja só. */
export function cobrancasDeUmaLoja(aba: AbaDasCobrancas): OuErro<AbaDasCobrancas['lojas'][number]> {
  const comCaso = aba.lojas.filter((l) => cobrancasAbertas(aba).some((c) => c.lojaId === l.id));
  if (!comCaso.length) return erro('Agora não há cobrança para conferir: não há o que mandar.');
  return comCaso.length === 1 ? comCaso[0] : erro(`Há cobranças para conferir em mais de uma loja: ${nomes(comCaso)}. O recado é de uma loja só: pergunte de qual.`);
}
export function aPortaDita(g: GavetaDaNoite, quem: string): OuErro<ProntoDoSalao<NaPorta>> {
  const p = umaPessoa(g.podem, quem, 'quem conta as pessoas na porta');
  if ('erro' in p) return p;
  const quando = diaDito(g.dia, g.hoje);
  if (g.naPorta?.id === p.id) return erro(`Já está anotado que ${p.nome} conta na porta no show de ${quando}. Não há o que gravar.`);
  return {
    titulo: `Quem conta as pessoas na porta, ${quando} (${g.loja})`,
    linhas: [
      `${p.nome}, de hora em hora.`,
      ...(g.lotacao ? [`A licença permite ${g.lotacao.toLocaleString('pt-BR')} pessoas.`] : []),
      ...(g.naPorta ? [`Antes era ${g.naPorta.nome}.`] : []),
      ...(p.naNoite ? [] : [`Atenção: ${p.nome} não está na escala desta noite.`]),
    ],
    ditado: { noiteId: g.id, pessoaId: p.id, versao: g.versao, nome: p.nome }, alvo: `${g.id}:${p.id}`, lojaId: g.lojaId,
  };
}
/** Os minutos desde as 05:00, quando o turno começa: a 01:00 vem depois das 23:00. */
const noTurno = (hora: string): number => (minutosDe(hora) - 300 + 1440) % 1440;
/** A hora em que o vizinho reclamou; vazia, a de agora. A que ainda não chegou é engano. */
export function aHoraDita(dita: string, agora: string): OuErro<{ hora: string }> {
  const hora = dita ? dita.padStart(5, '0') : agora;
  if (!ehHora(hora)) return erro('Não entendi a hora. Pergunte a que horas o vizinho reclamou.');
  return noTurno(hora) > noTurno(agora) ? erro('Esta hora ainda não chegou. Pergunte de novo a que horas foi.') : { hora };
}
export const oSomDito = (loja: { id: string; nome: string; config: Pick<LojaNoSalao['config'], 'baixarSom'> }, hora: string, vez: number): ProntoDoSalao<Reclamou> => ({
  titulo: `O vizinho reclamou do som às ${hora} (${loja.nome})`, linhas: [`É ${vezDita(vez)}. ${oCombinado(loja.config.baixarSom)}`, CONSELHO_DO_SOM], ditado: { hora }, alvo: `${loja.id}:${hora}`, lojaId: loja.id,
});
/** `abertos`: as reclamações desta noite em que ninguém disse que o som baixou, da mais nova à mais velha. */
export function oSomQueBaixou(abertos: readonly SomNaTela[]): OuErro<ProntoDoSalao<Baixou>> {
  if (!abertos.length) return erro('Não há reclamação de som desta noite esperando. Se o vizinho reclamou agora, anote primeiro a reclamação (salao_som).');
  const [s] = abertos;
  if (abertos.some((x) => x.lojaId !== s.lojaId)) return erro(`Há reclamação aberta em mais de uma loja: ${[...new Set(abertos.map((x) => x.loja))].join(', ')}. Pergunte de qual.`);
  return { titulo: `O som baixou agora (${s.loja})`, linhas: [`A reclamação foi às ${s.hora}.`], ditado: { id: s.id }, alvo: s.id, lojaId: s.lojaId };
}
export function aPerguntaDita(aba: AbaDasCobrancas, en: Record<string, unknown>): OuErro<ProntoDoSalao<Perguntar>> {
  const abertas = cobrancasAbertas(aba);
  if (!abertas.length) return erro('Agora não há cobrança para conferir: não há o que perguntar.');
  const c = umaCobranca(abertas, escrito(en.qualCobranca, 120));
  if ('erro' in c) return c;
  const p = umaPessoa(aba.lojas.find((l) => l.id === c.lojaId)!.equipe, escrito(en.quem, 80), 'a quem perguntar');
  if ('erro' in p) return p;
  const dito = typeof en.pergunta === 'string' ? escrito(en.pergunta, 600) : '';
  if (dito && !temLetras(dito)) return erro('Não entendi a pergunta. Peça de novo, com as palavras da pessoa.');
  const texto = dito || `${p.nome.split(' ')[0]}, ${c.pergunta}`;
  return {
    titulo: `Perguntar a ${p.nome} (${c.loja})`, linhas: [`"${texto}"`, `Sobre: ${minuscula(deFora(c.nome, 120))}. Aparece em Tarefas, só para quem recebe.`, ...(c.perguntada ? [`${c.perguntada.para} já recebeu uma pergunta sobre isto.`] : [])],
    ditado: { tipo: c.tipo, chave: c.chave, paraId: p.id, para: p.nome, texto }, alvo: `${c.tipo}:${c.chave}:${p.id}`, lojaId: c.lojaId,
  };
}

/** A cobrança pelo que a pessoa disse: o tipo, ou o nome que a lista mostra. Sem dizer, só vale quando há uma. */
export function umaCobranca(abertas: readonly CobrancaNaTela[], dito: string): OuErro<CobrancaNaTela> {
  const quais = (l: readonly CobrancaNaTela[]): string => l.slice(0, 8).map((c) => `${deFora(c.nome, 100)} (${c.loja})`).join('; ');
  const achadas = dito ? acharPeloNome(abertas, dito, (c) => [c.nome, NOME_DA_COBRANCA[c.tipo], COMO_SE_DIZ[c.tipo], ...(c.item ? [c.item.nome] : [])]) : [...abertas];
  if (achadas.length === 1) return achadas[0];
  return erro(achadas.length ? `De qual cobrança? ${quais(achadas)}.` : `Não achei esta cobrança. As que estão para conferir: ${quais(abertas)}.`);
}
export const dadosDoRecado = (r: RecadoPreparado): Record<string, unknown> =>
  limpo({
    mostrei: `${r.oQue}, da ${r.loja}, para ${r.recado.para.nome}, vai numa mensagem só dela logo depois da sua resposta, com o número ${r.recado.numero}. Não repita o texto.`,
    paraSair: `Só sai quando a pessoa digitar "${r.recado.frase}". "Pode mandar", "sim" e áudio não mandam. Não diga que mandou.`,
    atencao: r.jaTinhaIdo ? `Isto já tinha ido para ${r.recado.para.nome}. Diga isso.` : null,
  });
