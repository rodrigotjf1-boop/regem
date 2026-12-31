import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ClubeService } from '../../clube/clube.service';
import { WhatsappGastoService } from '../../whatsapp/whatsapp-gasto.service';
import { asLojasDe, conflito, diaCurto, diaDe, ehPresidente, exigirDisponivel, exigirQuePublique, horaDe, instante, linhas, naoAchei, naTrilha, quemFaz, veASemLoja, type Executor } from '../avaliacoes.comum';
import { fatosDoPedido } from '../motivo-da-nota';
import { brindesDaLoja, marcaDoBrinde, type Brinde, type OsBrindes } from './brindes';
import { lerAjuste, liberaEm, noLimiteDoClube, oQueJaSaiu, quantosMandou, quemDeu, type Ajuste } from './limite';
import { lerProblemas, type Conferencia, type Dispensa, type OsProblemas, type Problema } from './problemas.leitura';
import {
  costumeDe, DIAS_DOS_PROBLEMAS, DIAS_PARA_VOLTAR, LIMITE_SUGERIDO, naoCabe, NOME_DA_SITUACAO_DO_PROBLEMA, NOME_DO_PROBLEMA, OPCOES_DO_LIMITE, porQuemFechaAntes, prazoDaLei, SITUACOES_DO_PROBLEMA,
  valeuAPena, type JaSaiu, type MotivoDoProblema, type SituacaoDoProblema,
} from './problemas.regras';
import { LETRAS_DA_MENSAGEM, mensagemDe, oQueHouve, oQueReconhece, plural, porQueNaoCabe, topoDoProblema, type Topo } from './problemas.textos';

export interface FiltrosDosProblemas {
  sit?: SituacaoDoProblema;
  motivo?: MotivoDoProblema;
  busca?: string;
  limite?: number;
}
export const PROBLEMAS_NA_LISTA = 50;
export const PROBLEMAS_NO_MAXIMO = 500;
const PARA_PEDIR = 4;
const DIA_MS = 86_400_000;

/** O que a loja dá junto da desculpa, ou por que não vai nada. */
export interface OQueVaiJunto {
  brinde: Brinde | null;
  porQue: string | null;
}
/** O que se lê uma vez e serve a várias linhas da mesma tela. */
export interface Contexto {
  ajuste: Ajuste;
  brindes: Map<string, Promise<OsBrindes>>;
}

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const saiuCerto = (p: Problema): boolean => p.conferencia?.o === 'saiu_certo';
/** O que aconteceu, numa frase. A cozinha disse que saiu certo: quem reclamou continua sendo o cliente. */
export const oQueHouveCom = (p: Problema): string => oQueHouve({ motivo: p.motivo, confirmado: p.confirmado && !saiuCerto(p), atraso: p.atraso, produtos: p.produtos });
/** Não vai mais mensagem, e ninguém disse o que foi feito: a loja ainda pode contar que falou com a pessoa por outro caminho. */
const podeEncerrar = (p: Problema): boolean => p.sit === 'nao' && !p.dispensa && !p.desculpa && p.porQueNao !== 'no_atendimento';
export const nomeOuPedido = (p: Pick<Problema, 'nome' | 'pedido'>): string => p.nome ?? (p.pedido ? `Cliente do pedido ${p.pedido}` : 'Cliente');

/** Quem manda a desculpa nesta empresa. */
export const podeMandarADesculpa = (u: Pick<AuthUser, 'categoria'>, a: Ajuste): boolean => ehPresidente(u) || (u.categoria === 'gerente' && a.quemManda === 'gerente');
/** A mensagem paga sai pelo presidente. O gerente manda quando a loja abriu mão de "só com a conversa aberta". */
export const podeMandarAPaga = (u: Pick<AuthUser, 'categoria'>, a: Ajuste): boolean => ehPresidente(u) || (podeMandarADesculpa(u, a) && !a.soConversaAberta);

/**
 * ATENDIMENTO › QUEM TEVE PROBLEMA (RC3; protótipo `mockups/regem-avaliacoes-e-clientes.html`): a lista, o que pede a pessoa, o limite, quem
 * voltou, a gaveta e as decisões que não mandam mensagem. Do presidente e do gerente da loja. O gerente nunca recebe valor em reais.
 */
@Injectable()
export class ProblemasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly clube: ClubeService,
    private readonly gasto: WhatsappGastoService,
  ) {}

  async tela(u: AuthUser, unidade: string | null, f: FiltrosDosProblemas = {}) {
    exigirDisponivel();
    exigirQuePublique(u);
    const agora = Date.now();
    const lojas = await asLojasDe(this.db, u, unidade);
    const [{ lista: todos, canal, deSaude }, ajuste] = await Promise.all([this.ler(u, unidade, agora), lerAjuste(this.db, u.tenantId)]);
    const busca = semAcento((f.busca ?? '').trim());
    const vistos = todos.filter((p) => (!f.motivo || p.motivo === f.motivo) && (!busca || semAcento(`${p.nome ?? ''} ${p.pedido ?? ''} ${oQueHouveCom(p)}`).includes(busca)));
    const contagem = { todos: vistos.length, ...Object.fromEntries(SITUACOES_DO_PROBLEMA.map((s) => [s, vistos.filter((p) => p.sit === s).length])) } as Record<SituacaoDoProblema | 'todos', number>;
    const lista = f.sit ? vistos.filter((p) => p.sit === f.sit) : vistos;
    const limite = Math.min(Math.max(f.limite ?? PROBLEMAS_NA_LISTA, 1), PROBLEMAS_NO_MAXIMO);
    const itens = lista.slice(0, limite);
    // O pedido do gerente vem na frente: ele já parou ali.
    const pedem = todos.filter((p) => p.sit === 'mandar' || p.sit === 'conferir' || (p.sit === 'fechada' && ((ehPresidente(u) && p.presidente) || this.vesperaDoPrazo(p, agora)))).sort((a, b) => Number(!!b.presidente) - Number(!!a.presidente) || porQuemFechaAntes(a, b));
    const primeiro = pedem.find((p) => p.sit === 'mandar' && p.conversaAte);
    const vao = await this.oQueVaiJunto(u, { ajuste, brindes: new Map() }, itens.filter((p) => p.sit === 'mandar'), agora);
    return {
      hoje: diaDe(agora, null),
      lojas: lojas.map(({ id, nome }) => ({ id, nome })),
      todasAsLojas: lojas.length > 1,
      ehPresidente: ehPresidente(u),
      podeMandar: podeMandarADesculpa(u, ajuste),
      whatsapp: canal.tipo,
      faixa: this.faixa(u, ajuste, primeiro, agora),
      pedem: pedem.slice(0, PARA_PEDIR).map((p) => ({ id: p.id, loja: p.loja, sit: p.sit, ...this.chamada(p, agora) })),
      outrosPedem: Math.max(0, pedem.length - PARA_PEDIR),
      limite: await this.oLimite(u, ajuste, lojas, agora),
      valeu: { dias: DIAS_DOS_PROBLEMAS, ...this.valeu(todos, agora) },
      deSaude,
      contagem,
      total: lista.length,
      itens: itens.map((p) => this.linha(p, agora, vao.get(p.id))),
      mais: lista.length > limite,
    };
  }

  async detalhe(u: AuthUser, unidade: string | null, id: string) {
    exigirDisponivel();
    exigirQuePublique(u);
    const agora = Date.now();
    // A lista inteira, para saber se é a primeira vez desta pessoa.
    const { lista, canal } = await this.ler(u, unidade, agora);
    const p = this.achar(lista, id);
    const ajuste = await lerAjuste(this.db, u.tenantId);
    const valores = ehPresidente(u);
    const podeMandar = podeMandarADesculpa(u, ajuste);
    const podePaga = podeMandarAPaga(u, ajuste);
    const daParaMandar = p.sit === 'mandar' || p.sit === 'fechada';
    const vao = p.sit === 'mandar' ? (await this.oQueVaiJunto(u, { ajuste, brindes: new Map() }, [p], agora)).get(p.id)! : null;
    const quando = (em: number | null) => (em === null ? null : { dia: diaDe(em, p.fuso), hora: horaDe(em, p.fuso) });
    const d = p.desculpa;
    return {
      ...this.linha(p, agora, vao ?? undefined),
      topo: this.topo(p, agora),
      passos: this.passos(p),
      porQue: p.porQue,
      quemConfirmou: p.porQuem,
      nota: p.nota,
      comentario: p.comentario,
      quemE: p.semHistorico ? null : { costume: costumeDe(p.pedidos, p.primeiroPedido, p.ultimoPedido), pedidos: p.pedidos, reclamacoes: this.reclamacoes(p, lista, agora) },
      naoAnalisar: p.semHistorico,
      casoId: p.casoId,
      casoAberto: p.casoAberto,
      prazoDaLei: prazoDaLei(p.dia),
      conferencia: p.conferencia ? { resposta: p.conferencia.o, por: p.conferencia.por, ...quando(p.conferencia.em)! } : null,
      dispensa: p.dispensa ? { motivo: p.dispensa.o, por: p.dispensa.por, ...quando(p.dispensa.em)! } : null,
      fotoPedida: quando(p.fotoPedidaEm),
      esperando: quando(p.esperaEm),
      pediramAoPresidente: p.presidente ? { por: p.presidente.por, ...quando(p.presidente.em)! } : null,
      mensagem: p.sit === 'mandar' ? { texto: mensagemDe({ ...this.houve(p), nome: p.nome }), letras: LETRAS_DA_MENSAGEM } : null,
      junto: vao ? { brinde: vao.brinde && this.brinde(vao.brinde, valores), porQue: vao.porQue } : null,
      paga: p.sit === 'fechada' ? { modelo: canal.modelo, frase: oQueReconhece(this.houve(p)), preco: valores ? await this.precoDaPaga(u.tenantId) : null } : null,
      podeMandar: daParaMandar && (p.sit === 'mandar' ? podeMandar : podePaga),
      podePedirAoPresidente: daParaMandar && !ehPresidente(u) && !(p.sit === 'mandar' ? podeMandar : podePaga),
      podePedirFoto: p.sit === 'conferir' && !p.fotoPedidaEm && p.conversa.como === 'aberta' && !!p.telefone,
      podeEncerrar: podeEncerrar(p),
      podeVoltarAtras: !!p.dispensa && !d && diaDe(agora, p.fuso) <= prazoDaLei(p.dia),
      desculpa: d ? { situacao: d.situacao, texto: d.texto, brinde: d.brinde, valor: valores && d.brinde ? d.valor : null, valeAte: d.valeAte, via: d.via, dia: d.dia, hora: horaDe(d.em, p.fuso), por: d.por } : null,
      naoSaiu: p.falhou && !d ? { ...quando(p.falhou.em)!, motivo: p.falhou.motivo } : null,
      voltou: quando(p.voltouEm),
      versao: p.versao,
    };
  }

  /** "Trocar o brinde": o que cabe hoje para esta pessoa. */
  async trocas(u: AuthUser, unidade: string | null, id: string) {
    exigirDisponivel();
    exigirQuePublique(u);
    const agora = Date.now();
    const p = await this.um(u, unidade, id, agora);
    const ctx: Contexto = { ajuste: await lerAjuste(this.db, u.tenantId), brindes: new Map() };
    if (p.sit !== 'mandar' || !ctx.ajuste.limites || saiuCerto(p)) return { itens: [], passa: null, porQue: (await this.oQueVaiJunto(u, ctx, [p], agora)).get(p.id)!.porQue };
    const { cabem, brindes, porQue } = await this.osQueCabem(u, ctx, p, agora);
    return { itens: cabem.map((b) => this.brinde(b, ehPresidente(u))), passa: brindes.passa, porQue };
  }

  // ─── as decisões ──────────────────────────────────────────────────────

  /** "O que a cozinha disse?" */
  async conferir(u: AuthUser, unidade: string | null, id: string, d: { versao: number; resposta: Conferencia }) {
    return this.decidir(u, unidade, id, d.versao, {
      feito: (p) => p.conferencia?.o === d.resposta,
      pode: (p) => ['conferir', 'mandar', 'fechada'].includes(p.sit),
      muda: (quem, em) => sql`conferencia = ${d.resposta}, conferida_em = ${em}, conferida_por = ${quem.id}::uuid, conferida_por_nome = ${quem.nome}`,
      trilha: ['problema_conferido', { resposta: d.resposta }],
    });
  }

  async naoMandar(u: AuthUser, unidade: string | null, id: string, d: { versao: number; motivo: Dispensa }) {
    return this.decidir(u, unidade, id, d.versao, {
      feito: (p) => p.dispensa?.o === d.motivo,
      pode: (p) => ['conferir', 'mandar', 'fechada'].includes(p.sit) || podeEncerrar(p),
      muda: (quem, em) => sql`dispensa = ${d.motivo}, dispensada_em = ${em}, dispensada_por = ${quem.id}::uuid, dispensada_por_nome = ${quem.nome}`,
      trilha: ['desculpa_dispensada', { motivo: d.motivo }],
    });
  }

  /** Mudou de ideia: a pessoa volta para a lista, se o prazo ainda deixa. */
  async voltarAtras(u: AuthUser, unidade: string | null, id: string, d: { versao: number }) {
    return this.decidir(u, unidade, id, d.versao, {
      feito: (p) => !p.dispensa,
      pode: (p, agora) => !!p.dispensa && !p.desculpa && diaDe(agora, p.fuso) <= prazoDaLei(p.dia),
      muda: () => sql`dispensa = null, dispensada_em = null, dispensada_por = null, dispensada_por_nome = null`,
      trilha: ['desculpa_retomada', {}],
    });
  }

  /** "Esperar a pessoa chamar": a conversa que ela abrir é de graça. Na véspera do prazo, volta a pedir. */
  async esperar(u: AuthUser, unidade: string | null, id: string, d: { versao: number }) {
    return this.decidir(u, unidade, id, d.versao, { feito: (p) => p.esperaEm !== null, pode: (p) => p.sit === 'fechada', muda: (_q, em) => sql`espera_em = ${em}`, trilha: ['desculpa_espera', {}] });
  }

  /** O gerente que não manda pede a quem manda. */
  async pedirAoPresidente(u: AuthUser, unidade: string | null, id: string, d: { versao: number }) {
    return this.decidir(u, unidade, id, d.versao, {
      feito: (p) => p.presidente !== null,
      pode: (p) => !ehPresidente(u) && (p.sit === 'fechada' || p.sit === 'mandar'),
      muda: (quem, em) => sql`presidente_em = ${em}, presidente_por = ${quem.id}::uuid, presidente_por_nome = ${quem.nome}`,
      trilha: ['desculpa_pedida', {}],
    });
  }

  private async decidir(
    u: AuthUser, unidade: string | null, id: string, versao: number,
    o: { feito: (p: Problema) => boolean; pode: (p: Problema, agora: number) => boolean; muda: (quem: ReturnType<typeof quemFaz>, em: SQL) => SQL; trilha: [string, Record<string, unknown>] },
  ) {
    exigirDisponivel();
    exigirQuePublique(u);
    const agora = Date.now();
    const p = await this.um(u, unidade, id, agora);
    // O mesmo toque de novo, pela rede: já está feito.
    if (o.feito(p) && p.versao === versao + 1) return this.detalhe(u, unidade, id);
    if (p.versao !== versao) throw await this.mudou(u, unidade, id);
    if (!o.pode(p, agora)) throw conflito('Isto não se aplica mais a esta pessoa.', 'NAO_SE_APLICA', { problema: await this.detalhe(u, unidade, id) });
    if ((await gravarNoProblema(this.db, u.tenantId, p, versao, o.muda(quemFaz(u), instante(agora)))) === null) throw await this.mudou(u, unidade, id);
    await naTrilha(this.auditoria, u, o.trilha[0], { motivo: p.motivo, ...o.trilha[1] }, { unidadeId: p.lojaId, tipo: 'pedido_externo', id: p.id });
    return this.detalhe(u, unidade, id);
  }

  // ─── o que os outros serviços da peça usam ─────────────────────────────────────

  ler(u: AuthUser, unidade: string | null, agora: number, id?: string): Promise<OsProblemas> {
    return asLojasDe(this.db, u, unidade).then((lojas) => lerProblemas(this.db, { tenantId: u.tenantId, lojas, semLoja: veASemLoja(u, unidade), agora, id }));
  }

  /** Uma pessoa que quem pede alcança. A de outra empresa ou de outra loja não existe para ela. */
  async um(u: AuthUser, unidade: string | null, id: string, agora: number): Promise<Problema> {
    return this.achar((await this.ler(u, unidade, agora, id)).lista, id);
  }
  private achar(lista: readonly Problema[], id: string): Problema {
    const p = lista.find((x) => x.id === id);
    if (!p) throw naoAchei('Não achei este pedido entre os que tiveram problema. Ele pode ser de outra loja, ou ter mais de 90 dias.', 'PROBLEMA_NAO_ENCONTRADO');
    return p;
  }

  /** Mudou enquanto a pessoa lia: a recusa leva como está agora. */
  async mudou(u: AuthUser, unidade: string | null, id: string) {
    return conflito('Isto mudou enquanto você lia. Veja como está agora.', 'PROBLEMA_MUDOU', { problema: await this.detalhe(u, unidade, id) });
  }

  /** Quanto custa a mensagem paga, em centavos (com uma casa): o que a conta da loja pagou, ou a tabela da Meta. */
  async precoDaPaga(tenantId: string): Promise<number> {
    const e = await this.gasto.estimativa({ tenantId }, { mensagens: 1, categoria: 'UTILITY' });
    return e.oficial ? Math.round(e.preco * 1000) / 10 : 0;
  }

  houve(p: Problema) {
    return { motivo: p.motivo, confirmado: p.confirmado, atraso: p.atraso, produtos: p.produtos, saiuCerto: saiuCerto(p) };
  }

  /** Os que cabem para esta pessoa hoje, na ordem em que se oferecem. */
  async osQueCabem(u: AuthUser, ctx: Contexto, p: Problema, agora: number): Promise<{ cabem: Brinde[]; brindes: OsBrindes; porQue: string | null }> {
    const hoje = diaDe(agora, p.fuso);
    const brindes = await this.brindesDe(u, ctx, p.lojaId, hoje);
    const [saiu] = await oQueJaSaiu(this.db, u.tenantId, [{ lojaId: p.lojaId, chave: p.chave, hoje, fuso: p.fuso }]);
    const cheio = await noLimiteDoClube(this.db, u.tenantId, p.chave ? [p.chave] : [], brindes.doClube, agora);
    return { ...this.escolher(u, ctx.ajuste, brindes, saiu, !!p.chave && cheio.has(p.chave), hoje), brindes };
  }

  private escolher(u: AuthUser, a: Ajuste, brindes: OsBrindes, saiu: JaSaiu, clubeCheio: boolean, hoje: string): { cabem: Brinde[]; porQue: string | null } {
    const ofertas = brindes.lista.filter((b) => b.tipo !== 'premio' || !clubeCheio);
    const cabem = ofertas.filter((b) => !naoCabe(a.limites, saiu, b.valor, hoje));
    if (cabem.length) return { cabem, porQue: null };
    if (!ofertas.length && a.limites) return { cabem, porQue: 'Nenhum produto do cardápio cabe no limite por problema.' };
    const menor = Math.min(...ofertas.map((b) => b.valor), a.limites?.caso ?? 1);
    const n = naoCabe(a.limites, saiu, menor, hoje) ?? 'caso';
    return { cabem, porQue: porQueNaoCabe(n, { l: a.limites, valores: ehPresidente(u), liberaEm: a.limites && liberaEm(a.limites, saiu) }) };
  }

  private async oQueVaiJunto(u: AuthUser, ctx: Contexto, l: readonly Problema[], agora: number): Promise<Map<string, OQueVaiJunto>> {
    const vao = new Map<string, OQueVaiJunto>();
    const limites = ctx.ajuste.limites;
    if (!l.length) return vao;
    const de = l.map((p) => ({ lojaId: p.lojaId, chave: p.chave, hoje: diaDe(agora, p.fuso), fuso: p.fuso }));
    const saiu = limites ? await oQueJaSaiu(this.db, u.tenantId, de) : [];
    for (const [i, p] of l.entries()) {
      if (saiuCerto(p)) vao.set(p.id, { brinde: null, porQue: 'O pedido saiu completo: a resposta vai sem brinde.' });
      else if (!limites) vao.set(p.id, { brinde: null, porQue: porQueNaoCabe('sem_limite', { l: null, valores: false }) });
      else {
        const brindes = await this.brindesDe(u, ctx, p.lojaId, de[i].hoje);
        const cheio = await noLimiteDoClube(this.db, u.tenantId, p.chave ? [p.chave] : [], brindes.doClube, agora);
        const { cabem, porQue } = this.escolher(u, ctx.ajuste, brindes, saiu[i], !!p.chave && cheio.has(p.chave), de[i].hoje);
        vao.set(p.id, { brinde: cabem[0] ?? null, porQue });
      }
    }
    return vao;
  }

  private brindesDe(u: AuthUser, ctx: Contexto, lojaId: string | null, hoje: string): Promise<OsBrindes> {
    const chave = lojaId ?? '';
    const ja = ctx.brindes.get(chave) ?? brindesDaLoja(this.db, this.clube, { tenantId: u.tenantId, lojaId, perfil: u.categoria, caso: ctx.ajuste.limites?.caso ?? 0, hoje });
    ctx.brindes.set(chave, ja);
    return ja;
  }

  // ─── as peças da tela ───────────────────────────────────────────────

  private brinde(b: Brinde, valores: boolean) {
    return { chave: b.chave, nome: b.nome, valor: valores ? b.valor : null, valeDias: b.valeDias, marca: marcaDoBrinde(b) };
  }

  private linha(p: Problema, agora: number, vai?: OQueVaiJunto) {
    return {
      id: p.id, nome: nomeOuPedido(p), pedido: p.pedido, lojaId: p.lojaId, loja: p.loja, dia: p.dia, hora: p.hora, motivo: p.motivo, motivoNome: p.motivo ? NOME_DO_PROBLEMA[p.motivo] : 'Reclamação',
      oQue: oQueHouveCom(p), costume: p.semHistorico ? null : costumeDe(p.pedidos, p.primeiroPedido, p.ultimoPedido),
      junto: p.sit === 'mandar' ? (vai?.brinde?.nome ?? 'Só a desculpa') : p.desculpa ? (p.desculpa.brinde ?? 'Só a desculpa') : 'Nada',
      sit: p.sit, situacao: NOME_DA_SITUACAO_DO_PROBLEMA[p.sit], conversaAte: p.sit === 'mandar' || p.sit === 'conferir' ? this.ateQuando(p, agora) : '',
      voltouDia: p.voltouEm === null || p.sit !== 'voltou' ? null : diaDe(p.voltouEm, p.fuso), incerta: p.desculpa?.situacao === 'incerta', pedidoDoGerente: !!p.presidente && !p.desculpa,
    };
  }

  /** "hoje, às 21:20" */
  private ateQuando(p: Problema, agora: number): string {
    if (p.conversaAte === null) return '';
    const dia = diaDe(p.conversaAte, p.fuso);
    return `${dia === diaDe(agora, p.fuso) ? 'hoje' : diaCurto(dia)}, às ${horaDe(p.conversaAte, p.fuso)}`;
  }

  private topo(p: Problema, agora: number): Topo {
    return topoDoProblema({
      sit: p.sit, porQueNao: p.porQueNao, dia: p.dia, conversaAte: this.ateQuando(p, agora), saiuCerto: saiuCerto(p), mandadaDia: p.desculpa?.dia ?? null, voltouDia: p.voltouEm === null ? null : diaDe(p.voltouEm, p.fuso),
      valeAte: p.desculpa?.valeAte ?? null, situacao: p.desculpa?.situacao ?? null, esperando: p.esperaEm !== null,
    });
  }

  private passos(p: Problema): [string, string][] {
    const fatos = fatosDoPedido(p.passos, (ms) => horaDe(ms, p.fuso));
    const disse = p.nota === null ? 'A pessoa reclamou' : `A pessoa deu nota ${String(p.nota).replace('.', ',')}`;
    return [...fatos, [`${p.dia === (p.passos.criadoEm === null ? p.dia : diaDe(p.passos.criadoEm, p.fuso)) ? '' : `${diaCurto(p.dia)}, `}${p.hora}`, disse]];
  }

  private chamada(p: Problema, agora: number): { titulo: string; texto: string } {
    const nome = nomeOuPedido(p);
    const ate = this.ateQuando(p, agora);
    const depois = ate ? `Conversa aberta até ${ate}` : `Responda até ${diaCurto(prazoDaLei(p.dia))}`;
    if (p.presidente && p.sit !== 'conferir') return { titulo: `${p.presidente.por ?? 'O gerente'} pediu que você responda a ${nome}`, texto: `${oQueHouveCom(p)}. ${depois}` };
    return { titulo: p.sit === 'conferir' ? `Conferir o pedido de ${nome}` : saiuCerto(p) ? `Responder a ${nome}` : `Mandar a desculpa para ${nome}`, texto: `${oQueHouveCom(p)}. ${depois}` };
  }

  /** "Pergunto de novo na véspera do prazo", para quem ficou esperando a pessoa chamar. */
  private vesperaDoPrazo(p: Problema, agora: number): boolean {
    return p.esperaEm !== null && diaDe(agora + DIA_MS, p.fuso) >= prazoDaLei(p.dia);
  }

  private faixa(u: AuthUser, a: Ajuste, p: Problema | undefined, agora: number): Topo | null {
    if (!a.limites) return { tom: 'info', titulo: 'Sem limite, sai só a desculpa', texto: ehPresidente(u) ? 'Diga quanto a loja pode dar, e o brinde entra junto.' : 'Quem define quanto a loja pode dar é o presidente.' };
    if (!p) return null;
    const costume = p.semHistorico ? '' : costumeDe(p.pedidos, p.primeiroPedido, p.ultimoPedido);
    return {
      tom: 'warn', titulo: costume === 'Pede toda semana' ? `${nomeOuPedido(p)} pede toda semana e teve um problema` : `${nomeOuPedido(p)} espera uma resposta`,
      texto: `A conversa está aberta até ${this.ateQuando(p, agora)}. Até lá, a mensagem é de graça.`,
    };
  }

  /** O limite como o presidente o vê, para a tela de ajustes. `varias`: a empresa tem mais de uma loja. */
  async limiteDoPresidente(u: AuthUser) {
    const [ajuste, lojas] = await Promise.all([lerAjuste(this.db, u.tenantId), asLojasDe(this.db, u, null)]);
    return { limite: await this.oLimite(u, ajuste, lojas, Date.now()), varias: lojas.length > 1 };
  }

  private async oLimite(u: AuthUser, a: Ajuste, lojas: readonly { id: string; fuso: string | null }[], agora: number) {
    const hoje = diaDe(agora, lojas[0]?.fuso ?? null);
    const base = { definido: !!a.limites, diasPorCliente: a.limites?.diasPorCliente ?? null };
    if (ehPresidente(u)) {
      const [saiu] = await oQueJaSaiu(this.db, u.tenantId, [{ lojaId: null, chave: null, hoje, fuso: null }]);
      return {
        ...base, mes: hoje.slice(0, 7), valores: a.limites && { ...a.limites, saiuNoMes: saiu.mes }, quemDeu: a.limites ? await quemDeu(this.db, u.tenantId, hoje) : [], sugerido: LIMITE_SUGERIDO, opcoes: OPCOES_DO_LIMITE,
        em: a.limiteEm === null ? null : diaDe(a.limiteEm, null), por: a.limitePor, versao: a.versao,
      };
    }
    if (!a.limites) return { ...base, mes: hoje.slice(0, 7) };
    const saidas = await oQueJaSaiu(this.db, u.tenantId, lojas.map((l) => ({ lojaId: l.id, chave: null, hoje, fuso: l.fuso })));
    return {
      ...base, mes: hoje.slice(0, 7), temHoje: saidas.some((s) => s.dia < a.limites!.dia && s.mes < a.limites!.mes), temNoMes: saidas.every((s) => s.mes < a.limites!.mes),
      voceMandou: await quantosMandou(this.db, u.tenantId, quemFaz(u).id, hoje),
    };
  }

  /** Só quem já teve os 30 dias para voltar entra na conta: contar quem reclamou ontem puxaria os dois lados para baixo. */
  valeu(todos: readonly Problema[], agora: number) {
    const jaDeu = todos.filter((p) => !saiuCerto(p) && p.dispensa?.o !== 'nao_foi_erro' && !p.semHistorico && (p.desculpa?.em ?? p.emMs) + DIAS_PARA_VOLTAR * DIA_MS <= agora);
    return valeuAPena(jaDeu.map((p) => ({ confirmado: p.confirmado, desculpa: !!p.desculpa, voltou: p.voltouEm !== null })));
  }

  private reclamacoes(p: Problema, lista: readonly Problema[], agora: number): string {
    const outras = lista.filter((x) => x.id !== p.id && x.emMs < p.emMs && ((!!p.clienteId && x.clienteId === p.clienteId) || (!!p.chave && x.chave === p.chave))).length;
    if (outras) return `${plural(outras, 'outra', 'outras')} em ${DIAS_DOS_PROBLEMAS} dias`;
    return p.primeiroPedido !== null && p.primeiroPedido >= agora - DIAS_DOS_PROBLEMAS * DIA_MS ? 'Nunca tinha reclamado' : `Nenhuma outra em ${DIAS_DOS_PROBLEMAS} dias`;
  }
}

/** Grava a decisão se ninguém mexeu desde a versão que a pessoa leu. Devolve a versão nova, ou nulo quando mudou (V141). */
export async function gravarNoProblema(ex: Executor, tenantId: string, p: Pick<Problema, 'id' | 'lojaId'>, versao: number, muda: SQL): Promise<number | null> {
  // Sem linha ainda (versão 0), ela nasce vazia aqui; quem perde a corrida não acha a versão que leu.
  if (versao === 0)
    await ex.execute(sql`
      insert into avaliacao_problema (tenant_id, unidade_id, pedido_id, versao) values (${tenantId}::uuid, ${p.lojaId}::uuid, ${p.id}::uuid, 0)
      on conflict (tenant_id, pedido_id) do nothing`);
  const [l] = linhas(await ex.execute(sql`
    update avaliacao_problema set ${muda}, versao = versao + 1
     where tenant_id = ${tenantId}::uuid and pedido_id = ${p.id}::uuid and versao = ${versao} returning versao`));
  return l ? Number(l.versao) : null;
}
