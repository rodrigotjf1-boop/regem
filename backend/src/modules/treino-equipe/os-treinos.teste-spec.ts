import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { onde, type BancoDoSalao } from '../regras-do-salao/banco-do-salao.teste-spec';
import { AjustesDoTreinoService } from './ajustes.service';
import { AulasService } from './aulas.service';
import { EscreverAulaService } from './escrever-aula.service';
import { AulaParaMimController } from './para-mim.controller';
import { AulaParaMimService } from './para-mim.service';
import type { TextoDaAula } from './so-do-procedimento';
import { TreinoController } from './treino.controller';
import { TreinoRotina } from './treino.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS dos treinos com Postgres (não roda sozinho: o jest pega só `.spec.ts`): os serviços de verdade em cima do banco do salão, a IA
// de mentira e os procedimentos do desenho escritos nas tabelas de onde o Regem os lê. Tudo aqui é inventado.

/** A IA que devolve o que a prova gravou, na ordem, e guarda o que lhe pediram. Nenhuma chamada sai. */
export class IaDeMentira {
  acesso = true;
  respostas: any[] = [];
  pedidos: any[] = [];
  /** O que acontece enquanto ela escreve. */
  noMeio: (() => Promise<unknown>) | null = null;
  temAcesso = async (): Promise<boolean> => this.acesso;
  pedir = async (_tenantId: string, o: any): Promise<any> => {
    this.pedidos.push(o);
    await this.noMeio?.();
    const r = this.respostas.shift();
    if (r === undefined || r instanceof Error) throw r ?? new Error('sem resposta gravada');
    return { recusou: false, parou: 'end_turn', texto: typeof r === 'string' ? r : JSON.stringify(r), ...(r.__cru ?? {}) };
  };
}

export const MONTAGEM = {
  titulo: 'Montagem dos lanches',
  passos: ['O pão vai na chapa com o corte para baixo, por 40 segundos.', 'Vire a carne uma vez só. O queijo entra logo depois de virar.', 'Monte o lanche de baixo para cima: molho, salada e as duas carnes.'],
};
/** A aula do desenho, que sai inteira da Montagem dos lanches. */
export const AULA: TextoDaAula = {
  nome: 'Montar o lanche de duas carnes', passos: ['Pão na chapa, corte para baixo, por 40 segundos', 'Vire a carne uma vez só. O queijo entra logo depois', 'Monte de baixo para cima: molho, salada, as duas carnes'],
  pergunta: 'Quando entra o queijo?', certa: 'Depois de virar a carne', erradas: ['Na hora de montar', 'Junto com o molho'], passoCerto: 1,
};
export const CONTA = { titulo: 'Fechamento da conta', texto: 'Avise antes de fechar que os 10% são opcionais. No balcão a taxa fica desmarcada: quem pega e leva não paga. Se o cliente não quiser pagar, tire da conta e não pergunte o motivo.' };
export const SACOLA = { titulo: 'Conferência da sacola', texto: 'Leia a via em voz baixa, item por item. O molho e o talher entram por último. Só depois feche e cole o lacre.' };

export class OsTreinos {
  readonly ia = new IaDeMentira();
  aulas!: AulasService;
  escrever!: EscreverAulaService;
  paraMim!: AulaParaMimService;
  rotina!: TreinoRotina;
  /** As duas portas de verdade: tudo o que a tela pede passa por elas, com a conferência do corpo. */
  porta!: TreinoController;
  portaDela!: AulaParaMimController;

  constructor(readonly banco: BancoDoSalao) {}

  ligar(): void {
    const { db, base, auditoria } = this.banco;
    this.aulas = new AulasService(db, base, auditoria);
    this.escrever = new EscreverAulaService(db, this.ia as any, base, this.aulas);
    this.paraMim = new AulaParaMimService(db, base, auditoria);
    this.rotina = new TreinoRotina(db, base, this.escrever, this.ia as any, auditoria);
    this.porta = new TreinoController(this.aulas, this.escrever, new AjustesDoTreinoService(db, auditoria));
    this.portaDela = new AulaParaMimController(this.paraMim);
  }
  /** Os mesmos serviços com a trilha que falha: ou as duas gravações, ou nenhuma. */
  semATrilha(): { porta: TreinoController; portaDela: AulaParaMimController } {
    const { db, base, semTrilha } = this.banco;
    const aulas = new AulasService(db, base, semTrilha);
    return {
      porta: new TreinoController(aulas, new EscreverAulaService(db, this.ia as any, base, aulas), new AjustesDoTreinoService(db, semTrilha)), portaDela: new AulaParaMimController(new AulaParaMimService(db, base, semTrilha)),
    };
  }
  limpar(): void {
    this.ia.acesso = true;
    this.ia.respostas = [];
    this.ia.pedidos = [];
    this.ia.noMeio = null;
  }

  // ─── Os procedimentos, onde a casa os escreve ────────────────────────────────────────

  /** POP & Guias, com os passos dele. */
  async guia(o: { titulo: string; passos: string[]; funcao?: string | null; loja?: string | null; estado?: string; t?: string; em?: string } = MONTAGEM): Promise<string> {
    const t = o.t ?? this.banco.T;
    const id = await this.banco.novo('guia', { tenant_id: t, unidade_id: o.loja ?? null, titulo: o.titulo, funcao_id: o.funcao ?? null, estado: o.estado ?? 'ativo', updated_at: o.em ?? '2027-01-04T12:00:00Z' });
    await this.passos(id, o.passos, t);
    return id;
  }
  /** Troca os passos do guia sem mexer no guia: a data dele continua a de antes. */
  async passos(guia: string, passos: string[], t: string = this.banco.T): Promise<void> {
    await this.banco.q(`delete from guia_passo where guia_id = $1`, [guia]);
    for (const [i, descricao] of passos.entries()) await this.banco.novo('guia_passo', { tenant_id: t, guia_id: guia, ordem: i + 1, descricao });
  }
  documento = (o: { titulo: string; texto: string }, mais: Record<string, unknown> = {}): Promise<string> =>
    this.banco.novo('documento_controlado', { tenant_id: this.banco.T, tipo: 'treinamento', titulo: o.titulo, estado: 'vigente', conteudo: JSON.stringify({ texto: o.texto }), publicado_em: '2027-01-05T12:00:00Z', ...mais });

  // ─── A aula, pela porta ─────────────────────────────────────────────────────────────

  aba = (u: AuthUser): Promise<any> => this.porta.aba(u, onde(u), {});
  gaveta = (u: AuthUser, id: string, lojaId = this.banco.centro.id): Promise<any> => this.porta.uma(u, onde(u), id, { lojaId });
  async nova(u: AuthUser, origem: string, procedimentoId: string, o: Record<string, unknown> = {}): Promise<any> {
    return this.porta.nova(u, onde(u), { lojaId: this.banco.centro.id, id: randomUUID(), origem, procedimentoId, ...o });
  }
  texto = (u: AuthUser, a: any, t: Partial<TextoDaAula> = {}): Promise<any> => this.porta.texto(u, onde(u), a.id, { lojaId: a.lojaId, versao: a.versao, ...AULA, ...t });
  mandar = (u: AuthUser, a: any, pessoas: string[], o: Record<string, unknown> = {}): Promise<any> =>
    this.porta.mandar(u, onde(u), a.id, { lojaId: a.lojaId, versao: a.versao, marca: a.deOndeSaiu?.marca ?? 'a'.repeat(40), pessoas, novos: true, ...o });
  /** A aula pronta e mandada, num passo só. */
  async noAr(u: AuthUser, origem: string, procedimentoId: string, pessoas: string[], o: { texto?: Partial<TextoDaAula>; novos?: boolean; lojaId?: string } = {}): Promise<any> {
    const nova = await this.nova(u, origem, procedimentoId, o.lojaId ? { lojaId: o.lojaId } : {});
    return this.mandar(u, await this.texto(u, nova, o.texto), pessoas, { novos: o.novos ?? true });
  }

  // ─── No celular dela ────────────────────────────────────────────────────────────────

  sessao = (id: string, loja: { id: string } | null = this.banco.centro, t: string = this.banco.T): AuthUser => this.banco.quemE(id, loja, t);
  dela = async (id: string): Promise<any[]> => (await this.portaDela.ver(this.sessao(id), {})).aulas;
  responder = (id: string, aulaId: string, resposta: string): Promise<any> => this.portaDela.responder(this.sessao(id), { aulaId, resposta });
  quemFez = async (aula: string): Promise<string[]> =>
    (await this.banco.q(`select c.nome from treino_quem q join colaborador c on c.id = q.colaborador_id where q.aula_id = $1 and q.feito_em is not null order by c.nome`, [aula])).map((l) => l.nome);

  /** O que a trilha guardou dos treinos neste teste, inteiro: para procurar o que não pode estar lá. */
  naTrilha = (): Promise<any[]> => this.banco.q(`select acao, detalhe, actor_id::text as quem from audit_log where tenant_id = $1 and tipo = 'treino_equipe' and seq > $2 order by seq desc`, [this.banco.T, this.banco.trilhaAte]);
}
