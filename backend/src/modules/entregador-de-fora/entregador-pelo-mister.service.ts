import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { entregadorDeForaLigado } from '../../common/entregador-de-fora';
import { misterAutorizacoesLigado } from '../../common/mister-autorizacoes';
import type { AreaPeloMister, FeitoPeloMister, LidoPeloMister, ProntoPeloMister, SemPronto, VistaDoMister } from '../../common/pelo-mister';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerPortao } from '../mister/autorizacoes/portao';
import { lerRecados } from './banco';
import { ChamarDeForaService } from './chamar.service';
import { ehPresidente, exigirLojas, semOsDados, type Loja } from './comum';
import { noMinuto } from './contas';
import { CorridasDeForaService } from './corridas.service';
import { aProposta, FALTA_O_PRECO, naoEDele } from './entregador-a-propor';
import { asCorridas, lerPergunta, oCusto, oPedidoDito, oQuadro, seFazSozinho, SEM_VALORES } from './entregador-na-conversa';
import { aContaMudou, atrasouMais, esperando, numeroDe, oChamado, oPrecoSubiu, pediu, recusado, type ParaChamar, type ParaEsperar, type ParaPedir, type ParaRecusar } from './entregador-proposto';
import { ListaDoDeForaService, type LojaLida } from './lista.service';
import { PrecosDoDeForaService } from './precos.service';
import { QuantoCustaService } from './quanto-custa.service';
import { quandoEntrega } from './reguas';
import { aQuemPerguntar } from './servico-na-conversa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ENTREGADOR DE FORA PELO MISTER (EF4). Lê e faz pelos serviços da tela, com a loja e o perfil de cada um.
//
//  • Chamar é do presidente. Quando `fazer` chega aqui, o PIN já foi conferido na página do Mister com o valor à vista, ou a frase assinada vale para
//    este pedido. O teto do pedido e o do dia são conferidos na gravação, como em qualquer chamado (`chamar.service.ts`).
//  • O gerente pede; o pedido é o mesmo recado da tela. Ninguém é chamado por ele.
//  • A mensagem ao cliente sai pelo serviço da peça, e só a hora que a pessoa viu.

/** O atraso de quem ia levar que ainda é o que a mensagem mostrou. */
const MESMA_HORA_MIN = 5;
const SEM_ACESSO: SemPronto = { erro: 'Este perfil não abre o Delivery no Regem.', porque: 'perfil', quemPode: 'o presidente, ou um gerente com o Delivery no perfil' };

const PERDEU: FeitoPeloMister = { feito: false, texto: 'o seu perfil não faz mais isso. Nada foi feito.' };

@Injectable()
export class EntregadorPeloMisterService implements AreaPeloMister {
  private readonly log = new Logger('EntregadorDeFora');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly lista: ListaDoDeForaService,
    private readonly precos: PrecosDoDeForaService,
    private readonly chamar: ChamarDeForaService,
    private readonly corridas: CorridasDeForaService,
    private readonly quanto: QuantoCustaService,
  ) {}

  async consultar(u: AuthUser, unidade: string | null, pedido: Record<string, unknown>, vista: VistaDoMister, agora = new Date()): Promise<LidoPeloMister | SemPronto> {
    if (!podeVer(u)) return SEM_ACESSO;
    const p = lerPergunta(pedido);
    if ('erro' in p) return p;
    const lojas = await exigirLojas(this.db, u, unidade);
    if (p.assunto === 'corridas') return asCorridas(semReais(await this.corridas.lista(u, unidade, { dias: '7' }, agora), vista), lojas.length === 1);
    if (p.assunto === 'custo') return vista.valores ? oCusto(await this.quanto.ver(u, unidade, { semanas: p.semanas }, agora)) : SEM_VALORES;
    if (p.assunto === 'sozinho') return seFazSozinho(misterAutorizacoesLigado() ? await lerPortao(this.db, u.tenantId, agora) : null, ehPresidente(u));
    const { lidas, naoLidas } = await this.comPrecos(u, unidade, lojas, agora);
    return oQuadro(lidas, naoLidas, { valores: vista.valores, presidente: ehPresidente(u) });
  }

  // ─── Ler ───────────────────────────────────────────────────────────────────

  /** Uma loja que não respondeu não esconde as outras. Nenhuma respondeu: falha, e o Mister diz que não leu. */
  private async ler(u: AuthUser, lojas: readonly Loja[], agora: Date): Promise<{ lidas: LojaLida[]; naoLidas: string[] }> {
    const lidas: LojaLida[] = [], naoLidas: string[] = [];
    let falha: unknown;
    for (const loja of lojas) {
      try {
        lidas.push(await this.lista.daLoja(u.tenantId, loja, agora));
      } catch (e) {
        falha = e;
        naoLidas.push(loja.nome);
      }
    }
    if (!lidas.length && falha) throw falha;
    return { lidas, naoLidas };
  }

  /** Como a tela aberta: o pedido que ninguém leva a tempo ganha o preço de agora de cada serviço, e o dos dois que cabem numa corrida. Quem não responde fica sem preço. */
  private async comPrecos(u: AuthUser, unidade: string | null, lojas: readonly Loja[], agora: Date) {
    const r = await this.ler(u, lojas, agora);
    if (!r.lidas.some((l) => l.pares.length > l.juntos.length || l.pedidos.some((n) => aQuemPerguntar(l, n).length))) return r;
    try {
      await this.precos.pedir(u, unidade, {}, agora);
    } catch (e) {
      this.log.warn(`os preços não foram pedidos para a conversa: ${semOsDados(e)}`);
      return r;
    }
    return this.ler(u, lojas, agora);
  }

  // ─── Preparar ──────────────────────────────────────────────────────────────

  async preparar(u: AuthUser, unidade: string | null, acao: string, pedido: Record<string, unknown>, vista: VistaDoMister, agora = new Date()): Promise<ProntoPeloMister | SemPronto> {
    if (!podeVer(u)) return SEM_ACESSO;
    const naoPode = naoEDele(acao, ehPresidente(u));
    if (naoPode) return naoPode;
    const d = (pedido.doDeFora ?? {}) as Record<string, unknown>;
    const { lidas } = await this.ler(u, await exigirLojas(this.db, u, unidade), agora);
    const a = oPedidoDito(lidas, d.pedido);
    if ('erro' in a) return a;
    const primeira = aProposta(a, acao, d, { valores: vista.valores, agora });
    if (primeira !== FALTA_O_PRECO) return primeira;
    // O preço que a mensagem mostra é o de agora: se ainda não há, é pedido ao serviço.
    await this.precos.pedir(u, a.l.loja.id, { pedidoId: a.n.pedido.id }, agora);
    const l = (await this.ler(u, [a.l.loja], agora)).lidas[0], n = l.pedidos.find((x) => x.pedido.id === a.n.pedido.id);
    const acabou: SemPronto = { erro: `O pedido ${numeroDe(a.n.pedido)} não espera mais entregador.` };
    const segunda = n ? aProposta({ l, n }, acao, d, { valores: vista.valores, agora, perguntei: true }) : acabou;
    return segunda === FALTA_O_PRECO ? acabou : segunda;
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  async fazer(u: AuthUser, acao: string, p: { lojaId: string | null; ditado: Record<string, unknown> }, chave: string, agora = new Date()): Promise<FeitoPeloMister> {
    if (!podeVer(u) || !p.lojaId) return PERDEU;
    const [loja] = await exigirLojas(this.db, u, p.lojaId);
    if (acao === 'fora_chamar') return ehPresidente(u) ? this.chamarUm(u, loja, p.ditado as unknown as ParaChamar, chave, agora) : PERDEU;
    if (acao === 'fora_pedir') {
      const d = p.ditado as unknown as ParaPedir;
      return pediu(d, (await this.chamar.pedir(u, loja.id, { pedidoId: d.pedidoId, precoId: d.precoId }, agora)).jaFoi);
    }
    if (acao === 'fora_recusar') {
      if (!ehPresidente(u)) return PERDEU;
      const d = p.ditado as unknown as ParaRecusar;
      // O recado que a loja pôs no lugar ("Esperar Fulano") não é o que se respondeu.
      const r = (await lerRecados(this.db, u.tenantId, [d.pedidoId])).get(d.pedidoId);
      return recusado(d, r?.tipo !== 'pedir' || (await this.chamar.fecharRecado(u, loja.id, { pedidoId: d.pedidoId })).jaFoi);
    }
    return this.esperarUm(u, loja, p.ditado as unknown as ParaEsperar, agora);
  }

  private async chamarUm(u: AuthUser, loja: Loja, d: ParaChamar, chave: string, agora: Date): Promise<FeitoPeloMister> {
    // Ninguém olhou este pedido: se a casa passou a dar conta dele, ou a hora mudou, a frase não serve.
    if (d.pelaFrase) {
      const n = (await this.lista.daLoja(u.tenantId, loja, agora)).pedidos.find((x) => x.pedido.id === d.pedidoId);
      if (n && n.situacao !== 'fora' && n.situacao !== 'chamada') return aContaMudou(d);
    }
    try {
      const r = await this.chamar.chamarAprovado(
        u, loja.id, { chave: d.pelaFrase ?? chave, pedidoId: d.pedidoId, precoId: d.precoId, centavos: d.centavos }, d.pelaFrase ? 'frase' : 'mister', agora,
      );
      return oChamado(loja, d, r);
    } catch (e) {
      const r: any = e instanceof HttpException ? e.getResponse() : null;
      if (r?.code === 'PRECO_MUDOU' && Number.isFinite(Number(r.details?.centavos))) return oPrecoSubiu(d, Number(r.details.centavos));
      throw e;
    }
  }

  private async esperarUm(u: AuthUser, loja: Loja, d: ParaEsperar, agora: Date): Promise<FeitoPeloMister> {
    const l = await this.lista.daLoja(u.tenantId, loja, agora);
    const n = l.pedidos.find((x) => x.pedido.id === d.pedidoId), e = l.pessoas.find((x) => x.id === d.colaboradorId);
    const chega = n && e && !e.faltou ? quandoEntrega(l, n, e, agora) : null;
    if (chega != null && chega > noMinuto(new Date(d.chega)) + MESMA_HORA_MIN) return atrasouMais(l, d, chega);
    return esperando(loja, d, await this.chamar.esperar(u, loja.id, { pedidoId: d.pedidoId, colaboradorId: d.colaboradorId, avisarCliente: d.avisarCliente }, agora, MESMA_HORA_MIN));
  }
}

const podeVer = (u: AuthUser): boolean => entregadorDeForaLigado() && (ehPresidente(u) || (u.categoria === 'gerente' && podeAcessar(u.permissoes ?? null, 'delivery')));
/** A conversa pode esconder os valores de quem os vê na tela. */
const semReais = <T extends { valores: boolean; corridas: { centavos: number | null; taxa: number | null }[] }>(r: T, vista: VistaDoMister): T =>
  vista.valores ? r : { ...r, valores: false, corridas: r.corridas.map((c) => ({ ...c, centavos: null, taxa: null })) };
