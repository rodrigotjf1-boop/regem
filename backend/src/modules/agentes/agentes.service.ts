import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { dentroDaAvaliacao } from '../../common/avaliacao-do-atendente';
import {
  ContasDosAgentes,
  novoRastro,
  pedidoDeUmaIda,
  type CodigoDoPedido,
  type PedidoRegistrado,
  type Produto,
  type QuemComecou,
  type QuemPediu,
} from '../../dms/integracao-dms';
import { agenteAgindo, comoAgente } from './agentes.contexto';
import { AGENTES_DO_REGEM, AGENTE_ATENDENTE, AGENTE_MISTER, AgenteDoRegem, assinaturaDaChamada, desfechoDoErro, microDeDolar } from './agentes.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS DOS AGENTES (fase 3 dos agentes do hub): o dono ÚNICO, neste processo, da `ContasDosAgentes` do pacote comum. Quem
// chama a IA conta o gasto aqui, e todo fluxo do Mister e do atendente pergunta aqui se pode agir ANTES de agir.
//
//  • Só na nuvem (V1, V2): no servidor da loja não há agente nenhum. Lá, `pode` responde sempre sim e o resto não faz nada.
//  • Sem o hub ligado, valem do mesmo jeito: o gasto do dia, a chamada repetida e as recusas param o agente aqui. Com o hub
//    ligado, o `HubDmsService` leva as mesmas contas ao `ClienteHub`, que traz a parada da DMS e o limite escolhido no console.
//  • Nada aqui derruba quem chamou (V3): a falha vai para o log, e a conta que não fechou nunca segura a loja.
//  • A LOJA da conta é a unidade. Quem não sabe a loja (o presidente em "todas as lojas") conta na única loja da empresa ou, se
//    ela tem mais de uma, na própria empresa. A parada com a empresa como alvo vale em todas as lojas dela.
//  • Ao hub só vão números, o código da loja e o nome comercial dela (nunca de pessoa).

/** De que empresa e de que loja é a ação. Sem a loja, `null`. */
export interface OndeAge {
  tenantId: string;
  unidadeId?: string | null;
}

/** O que a tela mostra: só o efeito. `lojas`: as paradas, quando não são todas as que a pessoa está vendo. */
export interface ParadaNaTela {
  parado: boolean;
  lojas: string[] | null;
}

/** As lojas de uma empresa valem este tempo: uma consulta por empresa a cada 5 minutos, no máximo. */
const LOJAS_VALEM_MS = 5 * 60_000;
/** A mesma falha não volta ao log antes disto (a conta roda a cada chamada da IA). */
const SILENCIO_DA_FALHA_MS = 5 * 60_000;

@Injectable()
export class AgentesService {
  private readonly log = new Logger('Agentes');
  private contasDoProcesso: ContasDosAgentes | null = null;
  private readonly lojas = new Map<string, { ate: number; vivas: { id: string; nome: string }[] }>();
  private readonly cardapios = new Map<string, { ate: number; unidadeId: string | null }>();
  /** O nome comercial de cada loja (ou da empresa), para a tela do hub: o pacote o pede de forma síncrona. */
  private readonly nomes = new Map<string, string>();
  private readonly falhas = new Map<string, number>();
  /** Para onde vão os pedidos a outros produtos (fase 4): o `HubDmsService` liga com o hub ligado. */
  private saidaDosPedidos: ((p: PedidoRegistrado) => void) | null = null;
  /** O relógio (o teste troca). */
  relogio: () => number = Date.now;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** As contas deste processo — ou null no servidor da loja. */
  private contas(): ContasDosAgentes | null {
    if (ehServidorLocal()) return null;
    if (!this.contasDoProcesso) {
      this.contasDoProcesso = new ContasDosAgentes({
        produto: 'regem',
        agentes: AGENTES_DO_REGEM,
        relogio: () => this.relogio(),
        nomeDaLoja: (loja) => this.nomes.get(loja) ?? null,
      });
    }
    return this.contasDoProcesso;
  }

  /** As contas que o `HubDmsService` entrega ao `ClienteHub` (null no servidor da loja). */
  doHub(): ContasDosAgentes | null {
    return this.contas();
  }

  // ───────────────────────────── a loja da conta ─────────────────────────────

  /** As lojas vivas da empresa, com o nome (lidas no máximo a cada 5 minutos). Falhou: as da última leitura, ou null. */
  private async lojasVivas(tenantId: string): Promise<{ id: string; nome: string }[] | null> {
    const guardada = this.lojas.get(tenantId);
    const agora = this.relogio();
    if (guardada && guardada.ate > agora) return guardada.vivas;
    try {
      const r: any = await this.db.execute(sql`
        select e.nome as empresa, u.id::text as id, u.nome
          from empresa e
          left join unidade u on u.tenant_id = e.id and u.deleted_at is null
         where e.id = ${tenantId}::uuid
         order by u.nome collate "C", u.id`);
      const linhas = (r?.rows ?? r ?? []) as any[];
      const vivas = linhas.filter((l) => l.id).map((l) => ({ id: String(l.id), nome: String(l.nome ?? '').trim() }));
      this.lojas.set(tenantId, { ate: agora + LOJAS_VALEM_MS, vivas });
      const empresa = String(linhas[0]?.empresa ?? '').trim();
      if (empresa) this.nomes.set(tenantId, empresa);
      for (const v of vivas) this.nomes.set(v.id, v.nome || empresa);
      return vivas;
    } catch (e: any) {
      this.falhou('as lojas da empresa não foram lidas', e);
      return guardada?.vivas ?? null;
    }
  }

  /** O código da loja da conta: a unidade; sem ela, a única loja viva; com mais de uma (ou sem conseguir ler), a empresa. */
  private async loja(onde: OndeAge): Promise<string> {
    const vivas = await this.lojasVivas(onde.tenantId);
    if (onde.unidadeId) return onde.unidadeId;
    return vivas?.length === 1 ? vivas[0].id : onde.tenantId;
  }

  /**
   * A loja do cardápio por onde o cliente escreveu (o atendente conhece o código do cardápio, não a loja). Null: o cardápio é da
   * empresa inteira, ou não deu para ler — a conta vai para a única loja ou para a empresa. Nunca lança.
   */
  async lojaDoCardapio(tenantId: string, token: unknown): Promise<string | null> {
    if (!this.contas() || typeof token !== 'string' || !token) return null;
    const chave = `${tenantId}|${token}`;
    const guardada = this.cardapios.get(chave);
    const agora = this.relogio();
    if (guardada && guardada.ate > agora) return guardada.unidadeId;
    try {
      const r: any = await this.db.execute(sql`select unidade_id::text as "unidadeId" from cardapio_config where tenant_id = ${tenantId}::uuid and token = ${token} limit 1`);
      const unidadeId = ((r?.rows ?? r ?? []) as any[])[0]?.unidadeId ?? null;
      this.cardapios.set(chave, { ate: agora + LOJAS_VALEM_MS, unidadeId });
      return unidadeId;
    } catch (e: any) {
      this.falhou('a loja do cardápio não foi lida', e);
      return guardada?.unidadeId ?? null;
    }
  }

  // ───────────────────────────── antes de agir ─────────────────────────────

  /** O agente pode agir agora, nesta loja? Pergunte ANTES de cada ação. Nunca lança: sem conseguir saber, pode. */
  async pode(agente: AgenteDoRegem, onde: OndeAge): Promise<boolean> {
    try {
      const contas = this.contas();
      if (!contas) return true;
      if (!contas.podeAgir(agente, await this.loja(onde)).pode) return false;
      return contas.podeAgir(agente, onde.tenantId).pode;
    } catch (e: any) {
      this.falhou(`não consegui conferir se o ${agente} pode agir`, e);
      return true;
    }
  }

  /** O agente está parado para esta loja? (o contrário de `pode`, para a leitura ficar clara em quem chama.) */
  async parado(agente: AgenteDoRegem, onde: OndeAge): Promise<boolean> {
    return !(await this.pode(agente, onde));
  }

  // ───────────────────────────── depois de agir ─────────────────────────────

  /** O gasto de uma chamada à IA, em dólares. */
  async gasto(agente: AgenteDoRegem, onde: OndeAge, usd: number): Promise<void> {
    await this.contar('o gasto da IA', onde, (contas, loja) => contas.gasto(agente, loja, microDeDolar(usd)));
  }

  /** A IA (ou a ferramenta) falhou. */
  async erro(agente: AgenteDoRegem, onde: OndeAge): Promise<void> {
    await this.contar('o erro do agente', onde, (contas, loja) => contas.erro(agente, loja));
  }

  /** A porta de outro produto recusou um pedido do agente (403, 409 ou 422). */
  async recusa(agente: AgenteDoRegem, onde: OndeAge): Promise<void> {
    await this.contar('a recusa de outra porta', onde, (contas, loja) => contas.recusa(agente, loja));
  }

  /**
   * Roda uma ação em nome do agente: a recusa da porta de outro produto, lá dentro, vai para a conta dele, e o pedido a outro
   * produto (`pedirAOutro`) sai com o ator e é contado em nome dele.
   */
  emNome<T>(agente: AgenteDoRegem, onde: OndeAge, fazer: () => Promise<T>): Promise<T> {
    return comoAgente(() => void this.recusa(agente, onde), fazer, { agente, tenantId: onde.tenantId, unidadeId: onde.unidadeId ?? null });
  }

  // ───────────────────────────── quem pediu a quem (fase 4) ─────────────────────────────

  /** Liga (ou desliga, com null) a saída dos pedidos para o hub. Quem liga é o `HubDmsService`, quando o hub está ligado. */
  ligarPedidos(saida: ((p: PedidoRegistrado) => void) | null): void {
    this.saidaDosPedidos = saida;
  }

  /**
   * Um pedido a outro produto da DMS, feito por um agente: `fazer` recebe o ator e o rastro (para os cabeçalhos ou o `_meta`
   * da chamada) e, quando termina, o pedido é contado ao hub — o caminho, a hora e o resultado, nunca o conteúdo (AU-7).
   *
   *  • O agente: o de `o.agente` (a rotina diz de quem é) ou o que está agindo neste fluxo (`emNome`). Sem nenhum, a chamada
   *    sai como antes, sem ator e sem registro (a pessoa na tela não é agente).
   *  • O resultado: pela resposta (`statusDe` e o nome do problema em `problemaDe`; sem eles, deu certo) ou pelo erro do
   *    cliente da porta. `fora`: a resposta que não conta como pedido (o boletim do dia que ainda não saiu).
   *  • O registro nunca atrasa nem derruba o pedido (V3): o resultado e o erro de `fazer` passam intactos; a conta sai depois,
   *    só na nuvem, só com o hub ligado e nunca de dentro da avaliação do atendente.
   */
  async pedirAOutro<T>(
    o: { destino: Produto; pedido: CodigoDoPedido; agente?: AgenteDoRegem; comecou?: QuemComecou; statusDe?: (r: T) => number; problemaDe?: (r: T) => string | null; fora?: (r: T) => boolean },
    fazer: (quemPediu: QuemPediu) => Promise<T>,
  ): Promise<T> {
    const agindo = agenteAgindo();
    const agente = o.agente ?? agindo?.agente;
    if (!agente) return fazer({});
    // A loja é a da ação do agente; a rotina (o agente dito por quem chama) não é de loja nenhuma.
    const onde: OndeAge | null = agindo && agindo.agente === agente ? { tenantId: agindo.tenantId, unidadeId: agindo.unidadeId } : null;
    const rastro = novoRastro();
    const ator = { produto: 'regem' as const, agente };
    const inicio = this.relogio();
    const contar = (r: { status: number | null; semResposta?: boolean; problema?: string | null }) =>
      void this.contarPedido({ destino: o.destino, pedido: o.pedido, comecou: o.comecou, agente, onde, rastro, inicio, fim: this.relogio(), ...r });
    let resposta: T;
    try {
      resposta = await fazer({ ator, rastro });
    } catch (e: any) {
      contar(desfechoDoErro(e));
      throw e;
    }
    try {
      if (!o.fora?.(resposta)) contar({ status: o.statusDe ? o.statusDe(resposta) : 200, problema: o.problemaDe?.(resposta) ?? null });
    } catch (e: any) {
      this.falhou('o pedido a outro produto não foi contado', e);
    }
    return resposta;
  }

  /** Monta o registro e o entrega à saída do hub. Nunca rejeita (V3). */
  private async contarPedido(p: {
    destino: Produto;
    pedido: CodigoDoPedido;
    agente: string;
    comecou?: QuemComecou;
    onde: OndeAge | null;
    rastro: string;
    inicio: number;
    fim: number;
    status: number | null;
    semResposta?: boolean;
    problema?: string | null;
  }): Promise<void> {
    try {
      if (!this.saidaDosPedidos || ehServidorLocal() || dentroDaAvaliacao()) return;
      const loja = p.onde ? await this.loja(p.onde) : null;
      const registro = pedidoDeUmaIda({
        rastro: p.rastro,
        ator: { produto: 'regem', agente: p.agente },
        destino: p.destino,
        pedido: p.pedido,
        comecou: p.comecou ?? 'pessoa',
        inicio: p.inicio,
        fim: p.fim,
        status: p.status,
        semResposta: p.semResposta,
        problema: p.problema,
        loja,
        lojaNome: loja ? (this.nomes.get(loja) ?? null) : null,
        conta: 'origem',
      });
      if (registro) this.saidaDosPedidos?.(registro);
      else this.falhou('o pedido a outro produto ficou fora do formato do hub', new Error(`${p.pedido} → ${p.destino}`));
    } catch (e: any) {
      this.falhou('o pedido a outro produto não foi contado', e);
    }
  }

  /** Uma chamada do laço de ferramentas: a mesma, na mesma conversa e com o mesmo resultado, conta como repetida. */
  async chamada(agente: AgenteDoRegem, onde: OndeAge, conversa: string, ferramenta: string, argumentos: unknown, resultado: string): Promise<void> {
    await this.contar('a chamada do agente', onde, (contas, loja) => contas.chamada(agente, loja, assinaturaDaChamada(conversa, ferramenta, argumentos), resultado));
  }

  private async contar(oQue: string, onde: OndeAge, conta: (contas: ContasDosAgentes, loja: string) => void): Promise<void> {
    try {
      const contas = this.contas();
      if (contas) conta(contas, await this.loja(onde));
    } catch (e: any) {
      this.falhou(`${oQue} não foi para a conta`, e);
    }
  }

  // ───────────────────────────── o que a tela da loja mostra ─────────────────────────────

  /**
   * O Mister e o atendente estão parados para o que esta pessoa está vendo? Só o efeito, nunca o porquê. Com uma loja escolhida,
   * a dela; em "todas as lojas", parado se alguma estiver — e, quando são só algumas, o nome delas. Diferente do `pode`, aqui a
   * falha SOBE: a tela não pode ler "não está parado" de uma leitura que não aconteceu.
   */
  async naTela(tenantId: string, unidadeId: string | null): Promise<{ mister: ParadaNaTela; atendente: ParadaNaTela }> {
    const vivas = unidadeId || !this.contas() ? [] : await this.lojasVivas(tenantId);
    if (!vivas) throw new ServiceUnavailableException('Não consegui ler as lojas agora. Tente de novo.');
    return { mister: this.paradaNaTela(AGENTE_MISTER, tenantId, unidadeId, vivas), atendente: this.paradaNaTela(AGENTE_ATENDENTE, tenantId, unidadeId, vivas) };
  }

  private paradaNaTela(agente: AgenteDoRegem, tenantId: string, unidadeId: string | null, vivas: { id: string; nome: string }[]): ParadaNaTela {
    const contas = this.contas();
    if (!contas) return { parado: false, lojas: null };
    if (!contas.podeAgir(agente, tenantId).pode) return { parado: true, lojas: null };
    if (unidadeId) return { parado: !contas.podeAgir(agente, unidadeId).pode, lojas: null };
    const paradas = vivas.filter((v) => !contas.podeAgir(agente, v.id).pode);
    return { parado: paradas.length > 0, lojas: paradas.length && paradas.length < vivas.length ? paradas.map((v) => v.nome) : null };
  }

  private falhou(oQue: string, e: any): void {
    const agora = this.relogio();
    if (agora - (this.falhas.get(oQue) ?? -Infinity) < SILENCIO_DA_FALHA_MS) return;
    this.falhas.set(oQue, agora);
    this.log.warn(`${oQue} — ${String(e?.code ?? e?.message ?? e).slice(0, 160)}`);
  }
}
