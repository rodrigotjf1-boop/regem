import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { noFuso, noPeriodoDeDias } from '../../common/fuso-sql';
import { vendasQueContam } from '../../common/vendas-que-contam';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import type { DialogoDaAcao } from './dialogos-da-gaveta';
import { CombinarFeriasDto, EscolhaDasFeriasDto } from './dto/prazos-pessoas.dto';
import { avisoDeFeriasJuntas, dialogoDeCombinar, escolherAsFerias, semEscolha, type EscolhaDasFerias, type JeitoDasFerias, type SemEscolha } from './escolha-das-ferias';
import { doMesmoToque, pedidoUsado } from './eventos.gravacao';
import { combinarFerias, escalaDaChave } from './ferias.gravacao';
import { diasDas } from './ferias-em-aberto';
import type { DataDaGaveta, Topo } from './gaveta-do-prazo';
import type { EventoGravado } from './historico-dos-prazos';
import { janelaDoMovimento, mesesDeMovimento, SEM_MESES, type Janela, type MesesDeMovimento, type VendaDosMeses } from './movimento-dos-meses';
import {
  anotar, conflito, ehPresidente, exigirDisponivel, exigirQueGrave, idDaPessoa, linhas, naoAchei, naVezDaEmpresa, oQueVe, podeGravar, podeMexer, proibido, versaoDe,
  type Executor, type Visao,
} from './prazos-pessoas.comum';
import type { PessoaLida } from './prazos-pessoas.leitura';
import { lerODia, PrazosPessoasService, type GavetaDoPrazo, type ODia } from './prazos-pessoas.service';
import { FONTES, type Fonte } from './regras-dos-prazos';
import { diaBr, plural, primeiroNome } from './textos';

// ESCOLHER E COMBINAR AS FÉRIAS. A tela e a gravação passam pela mesma conta (`escolherAsFerias`), com a versão que a pessoa viu. O
// calendário da loja, a folga e as férias que já existem são lidos de novo na hora de gravar, com a vez da empresa.

interface NaTela {
  id: string;
  nome: string;
  meta: string;
}
export interface FeriasNaTela {
  hoje: string;
  comValores: boolean;
  /** Quem tem férias para marcar: o seletor da tela, sempre com a pessoa aberta. */
  quem: NaTela[];
  pessoa: NaTela;
  /** Por que não há data para escolher agora. Quando vem, o resto da escolha vem vazio. */
  semEscolha: SemEscolha | null;
  periodo: { inicio: string; fim: string; limite: string; semData: number; partes: Array<{ dias: number; de: string; ate: string }> } | null;
  jeitos: JeitoDasFerias[];
  dias: number | null;
  sobreDividir: string | null;
  campo: { min: string; max: string } | null;
  servem: Array<{ dia: string; nome: string }>;
  sobreOsDias: string | null;
  comeca: string | null;
  resultado: Topo | null;
  datas: DataDaGaveta[];
  /** Quem mais da loja está fora nesses dias, quando passa do ajuste. */
  aviso: string | null;
  /** Dá para combinar esta data: o diálogo que confirma. */
  dialogo: DialogoDaAcao | null;
  versao: string;
  fontes: Fonte[];
}

export interface FeriasCombinadas {
  feito: true;
  /** A rede repetiu o mesmo toque: nada novo foi gravado. */
  repetido: boolean;
  frase: string;
  /** O prazo do papel do aviso destas férias, para a tela abrir a gaveta dele. */
  linha: string;
  /** Nula: as férias já começaram ou foram desfeitas depois. */
  gaveta: GavetaDoPrazo | null;
}

interface Aberta {
  visao: Visao;
  dia: ODia;
  x: PessoaLida;
  mexe: boolean;
  sem: SemEscolha | null;
  e: EscolhaDasFerias | null;
  versao: string;
}
type Dito = { comeca: string | null; dias: number | null };

/** O que a pessoa viu já não é o que existe: quem trata põe na resposta a tela de agora. */
class FeriasMudaram extends Error {
  constructor(message: string, readonly code: 'FERIAS_MUDARAM' | 'DATA_NAO_SERVE' = 'FERIAS_MUDARAM') {
    super(message);
  }
}

const DIVIDIR = 'Dividir precisa do acordo da pessoa: uma parte de 14 dias ou mais, nenhuma menor que 5.';

@Injectable()
export class PrazosPessoasFeriasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly prazos: PrazosPessoasService,
  ) {}

  /** A escolha da data: os dias que servem, e o que acontece com o dia escolhido. Não grava nada. */
  async ver(u: AuthUser, unidade: string | null, pessoa: string, consulta: unknown, agora = new Date()): Promise<FeriasNaTela> {
    exigirDisponivel();
    const { comeca, dias } = lerPelaPorta(EscolhaDasFeriasDto, consulta);
    return this.naTela(u, unidade, idDaPessoa(pessoa), { comeca: comeca ?? null, dias: dias === undefined ? null : Number(dias) }, agora);
  }

  /** O movimento dos meses em que elas ainda podem começar. À parte: soma um ano de venda, e a escolha não espera por isso. */
  async meses(u: AuthUser, unidade: string | null, pessoa: string, agora = new Date()): Promise<MesesDeMovimento> {
    exigirDisponivel();
    const a = await this.abrir(this.db, u, unidade, idDaPessoa(pessoa), { comeca: null, dias: null }, agora, true);
    if (!a.visao.ajustes.mostrarOsMeses || !a.e) return SEM_MESES;
    const janela = janelaDoMovimento(a.x.loja.hoje);
    return mesesDeMovimento(await lerVendaDosMeses(this.db, u.tenantId, a.x.loja.id ?? unidade, janela), janela, a.e.cabem);
  }

  /** "Combinei": a pessoa sai da Escala, e nascem o papel e o pagamento. Só depois da conversa com ela. */
  async combinar(u: AuthUser, unidade: string | null, pessoa: string, corpo: unknown, agora = new Date()): Promise<FeriasCombinadas> {
    exigirDisponivel();
    exigirQueGrave(u);
    const id = idDaPessoa(pessoa);
    const { comeca, dias, versao, pedido } = lerPelaPorta(CombinarFeriasDto, corpo);
    try {
      const { escala, termina, nome, turnos } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
        const e = await this.oMesmoToque(tx, u, id, { comeca, dias, pedido });
        const a = await this.abrir(tx, u, unidade, id, { comeca, dias }, agora, true);
        const { nome } = a.x.p;
        if (e) return { escala: await escalaDaChave(tx, u.tenantId, e.chave), termina: e.ate!, nome, turnos: null };
        const escolha = exigirQueDe(a, { comeca, dias }, versao);
        const feitas = await combinarFerias(tx, u, a.x, escolha.f, { comeca, dias, pedido });
        await anotar(
          this.auditoria, tx, u, 'combinou_ferias',
          { quem: nome, de: comeca, ate: feitas.termina, dias, turnosSemGente: feitas.turnos, ...(escolha.emDobro ? { diasEmDobro: escolha.emDobro } : {}) },
          { colaboradorId: id, unidadeId: a.x.loja.id },
        );
        return { escala: feitas.diaEspecial, termina: feitas.termina, nome, turnos: feitas.turnos };
      });
      const linha = `papel_${escala}`;
      return {
        feito: true, repetido: turnos === null, linha,
        frase: `Combinado: ${primeiroNome(nome)} sai da Escala de ${diaBr(comeca)} a ${diaBr(termina)}.${turnos ? ` ${plural(turnos, 'turno ficou', 'turnos ficaram')} sem gente.` : ''}`,
        gaveta: await this.prazos.gavetaOuNada(u, unidade, linha, agora),
      };
    } catch (erro) {
      if (!(erro instanceof FeriasMudaram)) throw erro;
      throw conflito(erro.message, erro.code, { ferias: await this.naTela(u, unidade, id, { comeca, dias }, agora) });
    }
  }

  // ─── Por dentro ────────────────────────────────────────────────────────────────

  private async abrir(ex: Executor, u: AuthUser, unidade: string | null, id: string, dito: Dito, agora: Date, soDela: boolean): Promise<Aberta> {
    const visao = await oQueVe(ex, u, unidade);
    const dia = await lerODia(ex, visao, agora, soDela ? [id] : undefined);
    const x = dia.equipe.pessoas.find((y) => y.p.id === id);
    if (!x) throw naoAchei('Esta pessoa não está na equipe de hoje.', 'PESSOA_NAO_ENCONTRADA');
    const mexe = podeGravar(u) && podeMexer(u, { id, nivel: x.nivel });
    const sem = semEscolha(x.p, x.loja);
    const e = sem ? null : escolherAsFerias(x.p, x.loja, dito, { comValores: visao.comValores, ehPresidente: ehPresidente(u), mexe });
    // O dia escolhido não entra: ele é conferido de novo. Entram o período e as férias que ela já tem.
    const versao = versaoDe([id, e && [e.f.inicio, e.f.limite, e.f.semData], x.p.naEscala.map((m) => [m.id, m.comeca, m.termina])]);
    return { visao, dia, x, mexe, sem, e, versao };
  }

  private async naTela(u: AuthUser, unidade: string | null, id: string, dito: Dito, agora: Date): Promise<FeriasNaTela> {
    const { visao, dia, x, mexe, sem, e, versao } = await this.abrir(this.db, u, unidade, id, dito, agora, false);
    const comLinha = new Set(dia.linhas.filter((l) => l.tipo === 'ferias').map((l) => l.colaboradorId));
    const quem = dia.equipe.pessoas.filter((y) => comLinha.has(y.p.id) || y.p.id === id);
    const tela = {
      hoje: x.loja.hoje, comValores: visao.comValores, quem: quem.map(cartao), pessoa: cartao(x), semEscolha: sem, versao,
      fontes: [FONTES.clt, FONTES.inicioDasFerias, FONTES.feriasEmDobro],
    };
    if (!e)
      return { ...tela, periodo: null, jeitos: [], dias: null, sobreDividir: null, campo: null, servem: [], sobreOsDias: null, comeca: null, resultado: null, datas: [], aviso: null, dialogo: null };
    const outras = dia.equipe.pessoas
      .filter((y) => y.p.id !== id && y.loja.id === x.loja.id && !y.p.saiuEm)
      .flatMap((y) => y.p.naEscala.map((m) => ({ nome: primeiroNome(y.p.nome), comeca: m.comeca, termina: m.termina })));
    // O dia que não serve não tem datas, nem o que avisar.
    const aviso = e.datas.length ? avisoDeFeriasJuntas(e.comeca!, e.dias, outras, visao.ajustes.feriasJuntas) : null;
    return {
      ...tela,
      periodo: { inicio: e.f.inicio, fim: e.f.fim, limite: e.f.limite, semData: e.f.semData, partes: e.f.partes.map((m) => ({ dias: diasDas(m), de: m.comeca, ate: m.termina })) },
      jeitos: e.jeitos, dias: e.dias, sobreDividir: e.jeitos.length > 1 ? DIVIDIR : null, campo: e.campo, servem: e.servem, sobreOsDias: e.sobreOsDias, comeca: e.comeca,
      resultado: mexe ? e.resultado : { ...e.resultado, texto: `${e.resultado.texto} Quem combina as férias de ${primeiroNome(x.p.nome)} é o presidente.` },
      datas: e.datas, aviso, dialogo: e.pode ? dialogoDeCombinar(x.p, x.loja, e, await turnosNosDias(this.db, u.tenantId, id, e), aviso) : null,
    };
  }

  /** O que este mesmo toque já combinou. O mesmo código com outra pessoa ou outras datas é recusado. */
  private async oMesmoToque(tx: Executor, u: AuthUser, id: string, q: { comeca: string; dias: number; pedido: string }): Promise<EventoGravado | null> {
    const e = await doMesmoToque(tx, u, q.pedido);
    if (!e) return null;
    const asMesmas = e.acao === 'combinou' && e.chave.startsWith(`ferias:${id}:`) && e.dia === q.comeca && e.ate !== null && diasDas({ comeca: e.dia, termina: e.ate }) === q.dias;
    if (!asMesmas) throw pedidoUsado();
    return e;
  }
}

const cartao = ({ p, loja }: PessoaLida): NaTela => ({ id: p.id, nome: p.nome, meta: [p.funcao, loja.nome].filter(Boolean).join(' · ') });

/** Só passa a data que a tela ofereceria agora a esta pessoa, com a versão que ela viu. */
function exigirQueDe(a: Aberta, q: { comeca: string; dias: number }, versao: string): EscolhaDasFerias {
  const { e, x, mexe } = a;
  if (!mexe) throw proibido(`As férias de ${x.p.nome} são com o presidente.`, 'NIVEL');
  if (a.versao !== versao || !e) throw new FeriasMudaram('As férias desta pessoa mudaram depois que você abriu. Nada foi gravado: confira de novo.');
  if (e.dias !== q.dias) throw new FeriasMudaram('Esse jeito de dividir não cabe. Escolha um dos que a tela mostra.', 'DATA_NAO_SERVE');
  if (e.emDobro && !e.pode) throw proibido('Com dia em dobro, quem combina é o presidente.', 'SO_PRESIDENTE');
  if (!e.pode) throw new FeriasMudaram(`${e.resultado.titulo}. ${e.resultado.texto}`, 'DATA_NAO_SERVE');
  return e;
}

/** Quantos turnos ela já tem nesses dias: são os que ficam sem gente quando as férias entram na Escala. */
async function turnosNosDias(ex: Executor, tenantId: string, pessoa: string, e: EscolhaDasFerias): Promise<number> {
  const [n] = linhas(
    await ex.execute(sql`
      select count(*)::int as n from escala_alocacao a
       where a.tenant_id = ${tenantId}::uuid and a.colaborador_id = ${pessoa}::uuid and a.deleted_at is null
         and a.data >= ${e.comeca}::date and a.data < ${e.comeca}::date + ${e.dias}::int`),
  );
  return Number(n?.n ?? 0);
}

/** A venda de cada mês pela régua dos relatórios, no relógio da operação. */
async function lerVendaDosMeses(ex: Executor, tenantId: string, unidade: string | null, janela: Janela): Promise<VendaDosMeses> {
  const vendas = vendasQueContam({ tenantId, unidade, periodo: (coluna) => noPeriodoDeDias(sql.raw(coluna), janela.de, janela.ate) });
  const lidos = linhas(
    await ex.execute(sql`
      select to_char(${noFuso('v.quando')}, 'YYYY-MM') as mes, sum(v.fat)::float8 as total, to_char(min(${noFuso('v.quando')}), 'YYYY-MM-DD') as primeiro
        from (${vendas}) v group by 1 order by 1`),
  );
  return { porMes: new Map(lidos.map((l) => [String(l.mes), Number(l.total)])), primeiroDia: lidos[0]?.primeiro ?? null };
}
