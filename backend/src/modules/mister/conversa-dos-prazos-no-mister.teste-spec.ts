import type { AuthUser } from '../../auth/auth-user';
import { titulos, type Dita, type MisterDosPrazos } from './banco-dos-prazos-no-mister.teste-spec';
import { MisterAcoesService } from './mister-acoes.service';
import type { NivelDoMister } from './mister-agente.regras';
import type { QuemMandou, QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { MisterMidiaService } from './mister-midia.service';
import { MisterPrazosToquesService } from './mister-prazos-toques.service';
import { MisterPrazosService } from './mister-prazos.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS — a conversa dos prazos das pessoas com o Mister, sobre o banco dos avisos. As ferramentas, as propostas, os toques, o link do PIN
// e a leitura do arquivo que chega são os de verdade; de mentira, só o WhatsApp (guarda o que sairia) e a IA (responde a leitura que o teste diz).

export const botaoDe = (d: Dita, titulo: string): string => {
  const achado = d.botoes?.find((b) => b.titulo === titulo);
  if (!achado) throw new Error(`a mensagem não tem o botão "${titulo}": ${titulos(d).join(', ') || 'nenhum'}`);
  return achado.id;
};
/** O código do link que pede o PIN. */
export const codigoDe = (d: Pick<Dita, 'link'>): string => String(d.link?.url).split('/m/')[1] ?? '';

export class ConversaDosPrazos {
  /** O que a IA lê do próximo arquivo. Nulo: não conseguiu. */
  leitura: string | null = null;
  /** A empresa tem o DMS Graph: sem ele, nenhum arquivo é lido. */
  comGraph = true;
  ferramentas!: MisterFerramentasService;
  propostas!: MisterPropostasService;
  prazos!: MisterPrazosService;
  private midia!: MisterMidiaService;
  private readonly donos = new Map<string, (id: string, quem: QuemTocou) => Promise<boolean>>();
  /** O que a proposta autorizada ainda faz depois da resposta ao toque. */
  private readonly executando = new Set<Promise<unknown>>();
  private vezes = 0;

  constructor(readonly mister: MisterDosPrazos) {}

  montar(): void {
    const { banco: { db }, numero, modulos, moduleRef, auditoria } = this.mister;
    const entrada: any = {
      registrarBotao: (prefixo: string, f: (id: string, quem: QuemTocou) => Promise<boolean>) => void this.donos.set(prefixo, f),
      registrarDocumento: () => undefined, registrarMidia: () => undefined, registrarToque: () => undefined, dizerFotosParadas: async () => undefined, misterParado: async () => false,
    };
    const ia: any = { temAcesso: async () => true, pedir: async () => ({ texto: this.leitura ?? '', parou: 'end_turn', recusou: false }) };
    const graph: any = { ligacaoParaFoto: async () => (this.comGraph ? {} : null), analisar: async () => null };
    this.ferramentas = new (MisterFerramentasService as any)(db, modulos, ...Array(9).fill({}));
    this.propostas = new MisterPropostasService(db, numero, entrada, undefined, auditoria, modulos);
    const executar = this.propostas.executar.bind(this.propostas);
    this.propostas.executar = (id) => {
      const tarefa = executar(id);
      this.executando.add(tarefa);
      void tarefa.catch(() => undefined).finally(() => this.executando.delete(tarefa));
      return tarefa;
    };
    this.prazos = new MisterPrazosService(db, this.ferramentas, numero, moduleRef);
    const toques = new MisterPrazosToquesService(db, this.ferramentas, this.propostas, numero, this.prazos, entrada, new MisterPreferenciaService(db), moduleRef);
    // As peças que esta parte usa: nas ações, os prazos são a última; na mídia, quem espera o comprovante.
    const acoes: MisterAcoesService = new (MisterAcoesService as any)(db, this.ferramentas, this.propostas, numero, undefined, undefined, auditoria, ...Array(21).fill(undefined), this.prazos);
    this.midia = new (MisterMidiaService as any)(numero, ia, entrada, graph, ...Array(6).fill(undefined), toques);
    for (const s of [this.propostas, this.prazos, toques, acoes]) s.onModuleInit();
  }
  denovo(): void {
    [this.leitura, this.comGraph] = [null, true];
  }

  /** O que o Mister disse enquanto `fazer` corria, e o que ele disse até acabar o que começou. */
  private async dizendo(fazer: () => Promise<unknown>): Promise<Dita[]> {
    const { todas } = this.mister;
    const antes = todas.length;
    await fazer();
    while (this.executando.size) await Promise.allSettled([...this.executando]);
    return todas.slice(antes);
  }

  // ─── O que a IA chama ──────────────────────────────────────────────────────

  async escopo(u: AuthUser): Promise<EscopoDoMister> {
    return (await this.ferramentas.escopo(u.tenantId, u.colaboradorId!, this.mister.telefoneDe(u)))!;
  }
  private async chama(u: AuthUser, ferramenta: string, en: Record<string, unknown>): Promise<any> {
    return this.ferramentas.executar(await this.escopo(u), ferramenta as any, { loja: '', ...en, __origem: { resultados: [], falas: [] } });
  }
  consulta = (u: AuthUser, en: Record<string, unknown> = {}): Promise<any> => this.chama(u, 'prazos_das_pessoas', en);
  propor = (u: AuthUser, en: Record<string, unknown>): Promise<any> => this.chama(u, 'propor_acao', en);
  /** A proposta que pede o toque: a mensagem que sai com os botões. */
  async pergunta(u: AuthUser, en: Record<string, unknown>): Promise<Dita> {
    const r = await this.propor(u, en);
    if (!r.ok || r.mensagens?.length !== 1) throw new Error(`a proposta não veio: ${JSON.stringify(r.dados)}`);
    return r.mensagens[0];
  }
  /** A proposta que pede o PIN: a mensagem que o agente manda, com o link. */
  async comLink(u: AuthUser, en: Record<string, unknown>): Promise<Dita> {
    const r = await this.propor(u, en);
    if (!r.ok || r.proposta?.nivel !== 'pin') throw new Error(`a proposta não veio: ${JSON.stringify(r.dados)}`);
    const [d] = await this.dizendo(() => this.propostas.enviarLink(r.proposta.id, u.colaboradorId!, this.mister.telefoneDe(u), r.proposta.pergunta));
    return d;
  }

  // ─── O que a pessoa faz ────────────────────────────────────────────────────

  toca(u: AuthUser, d: Dita, titulo: string): Promise<Dita[]> {
    const id = botaoDe(d, titulo);
    return this.dizendo(async () => {
      const dono = [...this.donos.entries()].find(([prefixo]) => id.startsWith(prefixo))?.[1];
      const quem: QuemTocou = {
        telefone: this.mister.telefoneDe(u), wamid: `wamid.toque-${++this.vezes}`,
        vinculos: [{ tenantId: u.tenantId, colaboradorId: u.colaboradorId!, unidadeId: u.unidadeId ?? null, nivel: u.categoria as NivelDoMister, empresa: 'Exemplo Alimentos' }],
      };
      if (!(await dono?.(id, quem))) throw new Error(`ninguém cuidou do botão "${titulo}"`);
    });
  }
  /** O PIN digitado na página do link. */
  autoriza(d: Pick<Dita, 'link'>, pin: string): Promise<Dita[]> {
    return this.dizendo(() => this.propostas.autorizarPeloLink(codigoDe(d), pin));
  }
  /** Um arquivo que chega na conversa: o que o leitor devolveu (o que segue à IA) e o que o Mister disse. */
  async manda(u: AuthUser, arquivo: Buffer, o: { leitura?: string | null; legenda?: string } = {}): Promise<{ id: string; fim: any; ditas: Dita[] }> {
    const id = `midia-${++this.vezes}`;
    this.mister.midias.set(id, arquivo);
    this.leitura = o.leitura ?? null;
    const quem: QuemMandou = { telefone: this.mister.telefoneDe(u), tenantId: u.tenantId, colaboradorId: u.colaboradorId!, unidadeId: u.unidadeId ?? null, nivel: u.categoria as NivelDoMister, nome: 'Pessoa' };
    let fim: unknown;
    const ditas = await this.dizendo(async () => {
      fim = await this.midia.olhar(quem, { tipo: 'documento', id, mime: 'application/pdf', legenda: o.legenda ?? null, encaminhada: false } as any, `wamid.${id}`);
    });
    return { id, fim, ditas };
  }
}
