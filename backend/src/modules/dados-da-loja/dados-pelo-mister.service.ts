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
import { CasoInteiro, casosInteiros, lerCasos } from './caso-lido';
import { CasosLeituraService } from './casos-leitura.service';
import { CasosService } from './casos.service';
import {
  VouFazer, aberto, anotado, camerasNaConversa, casoEmFoco, copiaNaConversa, ehOMesmo, folhaNaConversa, lugarNaConversa, osQueBatem, passosDeAgora, pedidosNaConversa, resumoNaConversa,
  vazouNaConversa, vouAbrir, vouAnotar,
} from './dados-na-conversa';
import { conflito, exigirDaLoja, lojaDaEscrita, papelDe, recorteDe, type Loja } from './dados.comum';
import { naLoja } from './dados.frases';
import { DIAS_NA_GERENCIA } from './dados.regras';
import { CasoConferido, PedidoConferido, PerguntaDosDados, casoDitado, pedidoDitado } from './ditado-na-conversa';
import type { NovoCasoDto } from './dto/casos.dto';
import { FolhaService } from './folha.service';
import { lerAjustes } from './os-ajustes';
import { PedidoComConta, lerPedidos, pedidosComConta } from './pedido-lido';
import { PedidosService, conferirOsDias } from './pedidos.service';
import { QuemRecebeService } from './quem-recebe.service';
import { quemOlha } from './vez-do-caso.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const TELA = '/dados-da-loja';

/** `rota`: a parte da tela que o link abre. `ok` falso: `dados.erro` diz por quê. */
export interface NaConversa { ok: boolean; dados: Record<string, unknown>; rota: string | null }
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
      return { ok: true, ...(await this.responder(u, unidade, q, agora)) };
    } catch (e) {
      if (e instanceof HttpException) return { ok: false, dados: { erro: oMotivo(e) }, rota: null };
      throw e;
    }
  }

  private async responder(u: AuthUser, unidade: string | null, q: PerguntaDosDados, agora: Date): Promise<Omit<NaConversa, 'ok'>> {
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
      case 'copia': {
        if (papel !== 'presidente') return { dados: { recusa: SO_DO_PRESIDENTE[q.assunto] }, rota: null };
        const dados = q.assunto === 'guarda' ? folhaNaConversa(await this.folha.semNomes(u, agora)) : copiaNaConversa(await this.folha.copias(u, unidade, agora));
        return { dados, rota: `${TELA}?parte=guarda` };
      }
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
    if (!q.lugar) return camerasNaConversa(await this.cameras.ver(u, unidade, undefined, agora));
    // Com uma loja só, a que já pega a porta aparece aqui: é o que virar hoje.
    const v = await this.camerasSePode(u, unidade, agora);
    const virar = v?.lojas.length === 1 ? (v.loja?.acertar ?? []).filter((a) => a.tipo === 'virei').map((a) => `${deFora(a.titulo, 120)}. ${a.detalhe}`) : [];
    return { ...lugarNaConversa(q.lugar), ...(virar.length ? { aLojaJaTem: virar } : {}) };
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
    return this.naLojaDela(u, unidade, async (loja) => {
      const hoje = dataNoFusoDaLoja(agora, loja.fuso);
      const r = pedidoDitado(ditado, falas, hoje);
      if ('erro' in r) return r;
      conferirOsDias(r.pedido, hoje);
      return { lojaId: loja.id, ditado: r.pedido, ...vouAnotar(r.pedido, loja.nome, hoje) };
    });
  }

  /** O toque. A recusa sobe com o motivo da tela; gravado, a resposta diz o número, também se a leitura de depois falhar. */
  async anotarPedido(u: AuthUser, lojaId: string, d: PedidoConferido, chave: string, endereco: Endereco, agora = new Date()): Promise<string> {
    const { id, numero } = await this.pedidos.criar(u, lojaId, { ...d, chave, lojaId }, agora);
    const papel = papelDe(u);
    const aqui = endereco(papel === 'presidente' ? `${TELA}?pedido=${id}` : `${TELA}?parte=pedidos`);
    return this.contar('o pedido', `Pedido nº ${numero} anotado. Está em Configurações › Dados e câmeras: ${aqui}`, async () => {
      const { folgaDias } = await lerAjustes(this.db, u.tenantId);
      const [p] = await pedidosComConta(this.db, u.tenantId, await lerPedidos(this.db, u.tenantId, sql`p.id = ${id}::uuid`), folgaDias, agora);
      return anotado(p, papel, aqui);
    });
  }

  // ── "Sumiu ou vazou", ditado ──────────────────────────────────────────────────

  async prepararCaso(u: AuthUser, unidade: string | null, ditado: unknown, falas: readonly string[], agora = new Date()): Promise<OuErro<Pronto<CasoConferido>>> {
    return this.naLojaDela(u, unidade, async (loja) => {
      const { dia: hoje, hora } = naLoja(agora, loja.fuso);
      const equipe = (await aEquipeQuePodeVer(this.db, u, loja.id)).map((p) => ({ id: p.id, nome: p.nome, voce: p.id === u.colaboradorId }));
      const r = casoDitado(ditado, falas, { hoje, hora }, equipe);
      if ('erro' in r) return r;
      conferirOsFatos(r.caso.oQue, osFatos(comoNaTela(r.caso, loja.id), fusoValido(loja.fuso)), agora);
      const ja = await this.jaContado(u, loja.id, r.caso, null, agora);
      if (ja) return { erro: `${jaAberto(ja)} Consulte dados_e_cameras com esse número e siga por ele. Se é outro aparelho, a pessoa abre o caso na tela.` };
      return { lojaId: loja.id, ditado: r.caso, ...vouAbrir(r.caso, loja.nome, hoje) };
    });
  }

  async abrirCaso(u: AuthUser, lojaId: string, d: CasoConferido, chave: string, endereco: Endereco, agora = new Date()): Promise<string> {
    const ja = await this.jaContado(u, lojaId, d, chave, agora);
    if (ja) throw conflito(jaAberto(ja), 'JA_ABERTO');
    const { id, numero } = await this.casos.abrir(u, lojaId, { ...comoNaTela(d, lojaId), chave }, agora);
    const aqui = endereco(`${TELA}?caso=${id}`);
    return this.contar('o caso', `Caso nº ${numero} aberto. Os passos estão em Configurações › Dados e câmeras, em Vazou: ${aqui}`, async () => {
      const [x] = await casosInteiros(this.db, u.tenantId, await lerCasos(this.db, u.tenantId, sql`p.id = ${id}::uuid`), agora);
      return aberto(x, quemOlha(u), { endereco: aqui, avisa: await this.recebe.doCaso(u, lojaId) });
    });
  }

  /** O registro não se apaga: o mesmo sumiço, contado por duas pessoas ou duas vezes, não vira dois casos. `chave`: a desta tentativa, que não conta. */
  private async jaContado(u: AuthUser, lojaId: string, d: CasoConferido, chave: string | null, agora: Date): Promise<number | null> {
    const daLoja = await lerCasos(this.db, u.tenantId, sql`p.unidade_id = ${lojaId}::uuid and p.chave is distinct from ${chave}::uuid`);
    return daLoja.find((c) => ehOMesmo(c, d, agora))?.numero ?? null;
  }

  // ── por dentro ────────────────────────────────────────────────────────────────

  /** A loja de que se fala: a escolhida, a da pessoa ou a única. A recusa volta como o que perguntar. */
  private async naLojaDela<T>(u: AuthUser, unidade: string | null, f: (loja: Loja) => Promise<OuErro<T>>): Promise<OuErro<T>> {
    try {
      exigirDaLoja(u);
      return await f(await lojaDaEscrita(this.db, u, unidade, undefined));
    } catch (e) {
      if (e instanceof HttpException) return { erro: oMotivo(e) };
      throw e;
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

const SO_DO_PRESIDENTE = {
  guarda: 'A folha do que a loja guarda é com o presidente. A lista dos dados das pessoas não sai do Regem para ninguém, por conversa.',
  copia: 'A cópia de segurança é com o presidente. Se o computador da loja parou, avise quem cuida dele.',
} as const;
const jaAberto = (numero: number): string => `O caso nº ${numero}, desta loja, já está aberto e parece ser o mesmo.`;

/** O caso como o diálogo da tela o manda. */
const comoNaTela = (c: CasoConferido, lojaId: string): Omit<NovoCasoDto, 'chave'> => ({
  lojaId, oQue: c.oQue, aparelho: c.aparelho ?? undefined, como: c.como ?? undefined, descricao: c.contou ?? undefined, soubeDia: c.soubeDia, soubeHora: c.soubeHora,
  foiDia: c.foiDia ?? undefined, foiHora: c.foiHora ?? undefined, usavaId: c.usava && typeof c.usava === 'object' ? c.usava.id : undefined, whatsappNele: c.whatsappNele ?? undefined,
});

/** O motivo da recusa, como a tela o diz; o que só faz sentido na tela vira o que perguntar. */
function oMotivo(e: HttpException): string {
  const r = e.getResponse() as any;
  if (r?.code === 'ESCOLHA_A_LOJA') return 'Falta saber de qual loja. Pergunte e mande o nome em loja.';
  return deFora((typeof r === 'string' ? r : r?.message) ?? e.message, 260);
}
