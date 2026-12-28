import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso, dataNoFusoDaLoja, somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { codigoDoErro } from '../governo/governo.comum';
import { deFora } from '../governo/governo.textos';
import { aEquipeQuePodeVer } from './cameras-lidas';
import { CamerasNaTela, CamerasService } from './cameras.service';
import { conferirOsFatos, osFatos } from './caso-fatos';
import { CasoInteiro, CasoLido, casosInteiros, lerCasos } from './caso-lido';
import { CasosLeituraService } from './casos-leitura.service';
import { CasosService } from './casos.service';
import {
  SO_COM_O_PRESIDENTE, VouFazer, aberto, anotado, camerasNaConversa, casoEmFoco, copiaNaConversa, ehOMesmo, folhaNaConversa, lugarNaConversa, lugarNaLoja, osQueBatem, passosDeAgora,
  pedidosNaConversa, resumoNaConversa, vazouNaConversa, vouAbrir, vouAnotar,
} from './dados-na-conversa';
import { conflito, exigirDaLoja, lojaDaEscrita, papelDe, recorteDe, type Loja } from './dados.comum';
import { naLoja } from './dados.frases';
import { DIAS_NA_GERENCIA, ONDE_FICAM } from './dados.regras';
import { CasoConferido, DaEquipe, PedidoConferido, PerguntaDosDados, casoDitado, pedidoDitado } from './ditado-na-conversa';
import type { NovoCasoDto } from './dto/casos.dto';
import { FolhaService } from './folha.service';
import { lerAjustes } from './os-ajustes';
import { PedidoComConta, lerPedidos, pedidosComConta } from './pedido-lido';
import { PedidosService, conferirOsDias } from './pedidos.service';
import { QuemRecebeService } from './quem-recebe.service';
import { quemOlha } from './vez-do-caso.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const TELA = '/dados-da-loja';

/** `rota`: a parte da tela que o link abre. `ok` falso: `dados.erro` diz por quê, e `quemPode`, de quem é. */
export interface NaConversa { ok: boolean; dados: Record<string, unknown>; rota: string | null; quemPode?: string }
const doPresidente = (erro: string): NaConversa => ({ ok: false, dados: { erro }, rota: null, quemPode: 'o presidente' });
/** O que se vai fazer, conferido: o que a mensagem mostra e o que o toque grava (`ditado`, com o que é da pessoa). */
export type Pronto<T> = VouFazer & { lojaId: string; ditado: T };
type OuErro<T> = T | { erro: string };
/** Põe o endereço do Regem na frente da rota. */
type Endereco = (rota: string) => string;

/**
 * OS DADOS E AS CÂMERAS NA CONVERSA COM O MISTER (fase CD4). É a única porta dele para esta área: lê pelas contas da tela e grava pelos serviços dela, com a
 * pessoa que está falando, a loja dela e as mesmas recusas. Não apaga, não entrega, não marca passo e não decide: isso é só na tela.
 *
 * Nenhuma resposta leva nome de pessoa, nem diz se quem pediu tem cadastro ou o que a loja tem dela.
 */
@Injectable()
export class DadosPeloMisterService {
  private readonly log = new Logger('DadosPeloMister');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pedidos: PedidosService,
    private readonly cameras: CamerasService,
    private readonly casos: CasosService,
    private readonly casosLeitura: CasosLeituraService,
    private readonly folha: FolhaService,
    private readonly recebe: QuemRecebeService,
  ) {}

  // ── a pergunta ────────────────────────────────────────────────────────────────

  /** O que não é dado de ninguém: os passos de quem perdeu um aparelho e onde câmera não fica. Responde também antes do PIN da sessão. */
  semDados(q: PerguntaDosDados): NaConversa | null {
    if (q.assunto === 'vazou' && q.oQueHouve) return { ok: true, dados: passosDeAgora(q.oQueHouve), rota: `${TELA}?parte=vazou` };
    return q.assunto === 'cameras' && q.lugar ? { ok: true, dados: lugarNaConversa(q.lugar), rota: `${TELA}?parte=cameras` } : null;
  }

  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDosDados, agora = new Date()): Promise<NaConversa> {
    try {
      exigirDaLoja(u);
      if ((q.assunto === 'guarda' || q.assunto === 'copia') && papelDe(u) !== 'presidente') return doPresidente(SO_COM_O_PRESIDENTE[q.assunto]);
      return { ok: true, ...(await this.responder(u, unidade, q, agora)) };
    } catch (e) {
      const { erro } = aRecusa(e);
      const codigo = ((e as HttpException).getResponse() as any)?.code;
      return codigo === 'CAMERAS_DO_PRESIDENTE' ? doPresidente(erro) : { ok: false, dados: { erro }, rota: null };
    }
  }

  private async responder(u: AuthUser, unidade: string | null, q: PerguntaDosDados, agora: Date): Promise<{ dados: Record<string, unknown>; rota: string }> {
    const papel = papelDe(u);
    switch (q.assunto) {
      case 'pedidos': {
        const l = await this.osPedidos(u, unidade, agora, papel === 'presidente' ? q.numero : null);
        const [um, outro] = q.numero !== null || q.nome ? osQueBatem(l, q, papel) : [];
        // Só o presidente abre o pedido inteiro; a gerência tem a lista da parte dela.
        return { dados: pedidosNaConversa(l, q, papel), rota: um && !outro && papel === 'presidente' ? `${TELA}?pedido=${um.id}` : `${TELA}?parte=pedidos` };
      }
      case 'cameras':
        return { dados: await this.asCameras(u, unidade, q, agora), rota: `${TELA}?parte=cameras` };
      case 'vazou': {
        const casos = await this.osCasos(u, unidade, agora);
        const x = casoEmFoco(casos, q, papel, agora);
        const foco = x && {
          x, meio: papel === 'presidente' ? await this.casosLeitura.meioTempo(x) : { mudancas: null }, sabe: papel === 'gerente' ? await this.recebe.presidenteSabe(x.c) : null,
        };
        return { dados: vazouNaConversa(casos, foco, q, quemOlha(u), agora), rota: x ? `${TELA}?caso=${x.c.id}` : `${TELA}?parte=vazou` };
      }
      case 'guarda':
        return { dados: folhaNaConversa(await this.folha.semNomes(u, agora)), rota: `${TELA}?parte=guarda` };
      case 'copia':
        return { dados: copiaNaConversa(await this.folha.copias(u, unidade, agora)), rota: `${TELA}?parte=guarda` };
      default: {
        const pedidos = await this.osPedidos(u, unidade, agora, null);
        const casos = await this.osCasos(u, unidade, agora);
        return { dados: resumoNaConversa({ pedidos, casos, cameras: await this.camerasSePode(u, unidade, agora) }, quemOlha(u)), rota: TELA };
      }
    }
  }

  /** Os abertos e os que acabaram há pouco; o do número que o presidente disse, de quando for. */
  private async osPedidos(u: AuthUser, unidade: string | null, agora: Date, numero: number | null): Promise<PedidoComConta[]> {
    const { onde } = await recorteDe(this.db, u, unidade);
    const { folgaDias } = await lerAjustes(this.db, u.tenantId);
    const desde = somarDias(dataNoFuso(agora), -DIAS_NA_GERENCIA);
    const oDele = numero === null ? sql`false` : sql`p.numero = ${numero}`;
    return pedidosComConta(this.db, u.tenantId, await lerPedidos(this.db, u.tenantId, sql`${onde} and (p.feito_em is null or p.feito_dia >= ${desde}::date or ${oDele})`), folgaDias, agora);
  }

  private async osCasos(u: AuthUser, unidade: string | null, agora: Date): Promise<CasoInteiro[]> {
    return this.casosLeitura.osQueVe(u, (await recorteDe(this.db, u, unidade)).onde, agora);
  }

  private async asCameras(u: AuthUser, unidade: string | null, q: PerguntaDosDados, agora: Date): Promise<Record<string, unknown>> {
    return q.lugar ? lugarNaLoja(q.lugar, await this.camerasSePode(u, unidade, agora)) : camerasNaConversa(await this.cameras.ver(u, unidade, undefined, agora));
  }

  /** Nulo: nesta empresa, quem cuida das câmeras é o presidente. */
  private async camerasSePode(u: AuthUser, unidade: string | null, agora: Date): Promise<CamerasNaTela | null> {
    try {
      return await this.cameras.ver(u, unidade, undefined, agora);
    } catch (e) {
      if (e instanceof HttpException) return null;
      throw e;
    }
  }

  // ── "Alguém pediu", ditado ────────────────────────────────────────────────────

  async prepararPedido(u: AuthUser, unidade: string | null, ditado: unknown, falas: readonly string[], agora = new Date()): Promise<OuErro<Pronto<PedidoConferido>>> {
    return this.naLojaDela(u, unidade, async (loja) => pedidoPronto(ditado, falas, loja, agora));
  }

  /** O toque. A recusa sobe com o motivo da tela; gravado, a resposta diz o número, também se a leitura de depois falhar. */
  async anotarPedido(u: AuthUser, lojaId: string, d: PedidoConferido, chave: string, endereco: Endereco, agora = new Date()): Promise<string> {
    const { id, numero } = await this.pedidos.criar(u, lojaId, { ...d, chave, lojaId }, agora);
    const papel = papelDe(u);
    const aqui = endereco(papel === 'presidente' ? `${TELA}?pedido=${id}` : `${TELA}?parte=pedidos`);
    return this.contar('o pedido', `Pedido nº ${numero} anotado. Está em ${ONDE_FICAM}: ${aqui}`, async () => {
      const { folgaDias } = await lerAjustes(this.db, u.tenantId);
      const [p] = await pedidosComConta(this.db, u.tenantId, await lerPedidos(this.db, u.tenantId, sql`p.id = ${id}::uuid`), folgaDias, agora);
      return anotado(p, papel, aqui);
    });
  }

  // ── "Sumiu ou vazou", ditado ──────────────────────────────────────────────────

  async prepararCaso(u: AuthUser, unidade: string | null, ditado: unknown, falas: readonly string[], agora = new Date()): Promise<OuErro<Pronto<CasoConferido>>> {
    return this.naLojaDela(u, unidade, async (loja) => {
      const equipe = (await aEquipeQuePodeVer(this.db, u, loja.id)).map((p) => ({ id: p.id, nome: p.nome, voce: p.id === u.colaboradorId }));
      return casoPronto(ditado, falas, loja, equipe, await this.casosDaLoja(u, loja.id, null), agora);
    });
  }

  async abrirCaso(u: AuthUser, lojaId: string, d: CasoConferido, chave: string, endereco: Endereco, agora = new Date()): Promise<string> {
    const ja = oMesmoCaso(await this.casosDaLoja(u, lojaId, chave), d, agora);
    if (ja) throw conflito(jaAberto(ja), 'JA_ABERTO');
    const { id, numero } = await this.casos.abrir(u, lojaId, { ...comoNaTela(d, lojaId), chave }, agora);
    const aqui = endereco(`${TELA}?caso=${id}`);
    return this.contar('o caso', `Caso nº ${numero} aberto. Os passos estão em ${ONDE_FICAM}, em Vazou: ${aqui}`, async () => {
      const [x] = await casosInteiros(this.db, u.tenantId, await lerCasos(this.db, u.tenantId, sql`p.id = ${id}::uuid`), agora);
      return aberto(x, quemOlha(u), { endereco: aqui, avisa: await this.recebe.doCaso(u, lojaId) });
    });
  }

  /** `chave`: a desta tentativa, que não conta. */
  private casosDaLoja(u: AuthUser, lojaId: string, chave: string | null): Promise<CasoLido[]> {
    return lerCasos(this.db, u.tenantId, sql`p.unidade_id = ${lojaId}::uuid and p.chave is distinct from ${chave}::uuid`);
  }

  // ── por dentro ────────────────────────────────────────────────────────────────

  /** A loja de que se fala: a escolhida, a da pessoa ou a única. A recusa volta como o que perguntar. */
  private async naLojaDela<T>(u: AuthUser, unidade: string | null, f: (loja: Loja) => Promise<OuErro<T>>): Promise<OuErro<T>> {
    try {
      exigirDaLoja(u);
      return await f(await lojaDaEscrita(this.db, u, unidade, undefined));
    } catch (e) {
      return aRecusa(e);
    }
  }

  /** Já está gravado: se a leitura de depois falhar, a pessoa ouve o número, e nunca que "não deu". */
  private async contar(oQue: string, senao: string, f: () => Promise<string>): Promise<string> {
    try {
      return await f();
    } catch (e) {
      this.log.warn(`${oQue} foi gravado, mas não deu para ler como ficou (${codigoDoErro(e)})`);
      return senao;
    }
  }
}

// ── o que foi ditado, conferido inteiro ───────────────────────────────────────
// Sem banco: a loja de verdade e a inventada da avaliação do Mister passam pelas mesmas duas funções (ERR-639).

export function pedidoPronto(ditado: unknown, falas: readonly string[], loja: Loja, agora: Date): OuErro<Pronto<PedidoConferido>> {
  try {
    const hoje = dataNoFusoDaLoja(agora, loja.fuso);
    const r = pedidoDitado(ditado, falas, hoje);
    if ('erro' in r) return r;
    conferirOsDias(r.pedido, hoje);
    return { lojaId: loja.id, ditado: r.pedido, ...vouAnotar(r.pedido, loja.nome, hoje) };
  } catch (e) {
    return aRecusa(e);
  }
}

export function casoPronto(ditado: unknown, falas: readonly string[], loja: Loja, equipe: readonly DaEquipe[], casosDaLoja: readonly CasoLido[], agora: Date): OuErro<Pronto<CasoConferido>> {
  try {
    const { dia: hoje, hora } = naLoja(agora, loja.fuso);
    const r = casoDitado(ditado, falas, { hoje, hora }, equipe);
    if ('erro' in r) return r;
    conferirOsFatos(r.caso.oQue, osFatos(comoNaTela(r.caso, loja.id), fusoValido(loja.fuso)), agora);
    const ja = oMesmoCaso(casosDaLoja, r.caso, agora);
    if (ja) return { erro: `${jaAberto(ja)} Consulte dados_e_cameras com esse número e siga por ele. Se é outro aparelho, a pessoa abre o caso na tela.` };
    return { lojaId: loja.id, ditado: r.caso, ...vouAbrir(r.caso, loja.nome, hoje) };
  } catch (e) {
    return aRecusa(e);
  }
}

/** O registro não se apaga: o mesmo sumiço, contado por duas pessoas ou duas vezes, não vira dois casos. */
const oMesmoCaso = (casosDaLoja: readonly CasoLido[], d: CasoConferido, agora: Date): number | null => casosDaLoja.find((c) => ehOMesmo(c, d, agora))?.numero ?? null;
const jaAberto = (numero: number): string => `O caso nº ${numero}, desta loja, já está aberto e parece ser o mesmo.`;

/** O caso como o diálogo da tela o manda. */
const comoNaTela = (c: CasoConferido, lojaId: string): Omit<NovoCasoDto, 'chave'> => ({
  lojaId, oQue: c.oQue, aparelho: c.aparelho ?? undefined, como: c.como ?? undefined, descricao: c.contou ?? undefined, soubeDia: c.soubeDia, soubeHora: c.soubeHora,
  foiDia: c.foiDia ?? undefined, foiHora: c.foiHora ?? undefined, usavaId: c.usava && typeof c.usava === 'object' ? c.usava.id : undefined, whatsappNele: c.whatsappNele ?? undefined,
});

/** A recusa volta com o motivo; a falha de verdade sobe. */
function aRecusa(e: unknown): { erro: string } {
  if (e instanceof HttpException) return { erro: oMotivo(e) };
  throw e;
}
/** O motivo da recusa, como a tela o diz; o que só faz sentido na tela vira o que perguntar. */
function oMotivo(e: HttpException): string {
  const r = e.getResponse() as any;
  if (r?.code === 'ESCOLHA_A_LOJA') return 'Falta saber de qual loja. Pergunte e mande o nome em loja.';
  return deFora((typeof r === 'string' ? r : r?.message) ?? e.message, 260);
}
