import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { aberturasDoDia, especiaisDoTipo, somarDias } from '../../common/horario-da-data';
import { ateDoCardapio, canalSeguePausado, pausaVigenteDoCanal, type CanalDaPausa } from '../../common/pausa-do-canal';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { PausaDoCanalService } from '../delivery/pausa-do-canal.service';
import { APLICATIVOS, junta, NO, NOME, O, type Aplicativo } from './achado';
import { estaVivo, lerVivos, type Vivo } from './achados-guardados';
import { AchadosService } from './achados.service';
import { lerAjuste } from './ajustes.service';
import { andamentoDaLinha, type Envios } from './andamento';
import { ehPresidente, exigirLigado, exigirLojas, linhas, semOsDados, uuids, type Loja } from './comum';
import { lerEnviosDaLoja, lerRelogio, lerUso, vendasGuardadas, type Relogio } from './fatos-da-loja';
import { LeituraDosAplicativosService } from './leitura-dos-aplicativos.service';
import { lerLeituras, lojaNoApp, type Leituras } from './leituras-guardadas';
import { aberturaAgora, APPS_DE_ENTREGA, DIAS_ANTES_DO_FERIADO, ESPERA_DA_ABERTURA_MIN, TV_CALADA_HORAS, type Ajuste, type AppDeEntrega } from './perceber';
import { DIAS_DO_PEDIDO, O_QUE_SE_PEDE } from './linha-do-achado';
import { PresidenteRecebeService } from './presidente-recebe.service';
import { montarQuadro, type Entrada, type LeituraNoQuadro, type LojaNoQuadro, type NoLugar, type PausaNoQuadro, type Quadro, type SemLeitura } from './quadro';

const MIN = 60_000;
/** Quantas lojas se olham ao mesmo tempo quando a pessoa abre a tela. */
const LOJAS_JUNTAS = 4;
/** "Olhar agora" espera os aplicativos até aqui: o que passar disto termina sozinho, e entra na próxima vez que a tela for lida. */
const ESPERA_MAXIMA_MS = 25_000;
/** A leitura boa que já tem mais que isto, com a de agora falhando, não diz mais se a loja está aberta. */
const LEITURA_VELHA_MS = 30 * MIN;
/** O totem lê o Regem de 5 em 5 minutos: sem ler há mais que isto, não se sabe se ele está ligado. */
const TOTEM_CALADO_MS = 15 * MIN;
/** O canal da pausa de cada aplicativo, com o nome que ela usa. */
export const CANAL_DA_PAUSA: Readonly<Record<AppDeEntrega, CanalDaPausa>> = { ifood: 'ifood', '99food': 'food99' };

type DaLoja = { noQuadro: LojaNoQuadro; relogio: Relogio; leituras: LeituraNoQuadro[]; semLeitura: SemLeitura[]; envios: Envios; vendas: ReturnType<typeof vendasGuardadas>; na99: boolean };

/** A ABA INTEIRA, de uma loja ou de todas as que a pessoa vê, pelo que está guardado. Quem chama aplicativo é só o "Olhar agora". */
@Injectable()
export class QuadroService {
  private readonly log = new Logger('LojasNosAplicativos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly achados: AchadosService,
    private readonly leitura: LeituraDosAplicativosService,
    private readonly conferencia: ConferenciaService,
    private readonly pausa: PausaDoCanalService,
    private readonly doPresidente: PresidenteRecebeService,
  ) {}

  async ler(u: AuthUser, unidade: string | null, agora = new Date()): Promise<Quadro> {
    exigirLigado();
    const lojas = await exigirLojas(this.db, u, unidade);
    await emGrupos(lojas, (l) => this.revisar(u.tenantId, l, agora));
    return this.montar(u, unidade, agora);
  }

  /** "Olhar agora" e "Tentar de novo": lê os aplicativos das lojas à vista. O que não responde vira aviso, com a hora da última leitura. */
  async reler(u: AuthUser, unidade: string | null, agora = new Date()): Promise<Quadro> {
    exigirLigado();
    const lojas = await exigirLojas(this.db, u, unidade);
    let desistiu: NodeJS.Timeout | undefined;
    const lendo = Promise.all(lojas.map((l) => this.lerTudo(u.tenantId, l, agora)));
    await Promise.race([lendo, new Promise((ok) => (desistiu = setTimeout(ok, ESPERA_MAXIMA_MS)))]).finally(() => clearTimeout(desistiu));
    await emGrupos(lojas, (l) => this.revisar(u.tenantId, l, agora));
    return this.montar(u, unidade, agora);
  }
  /** Nunca rejeita: uma leitura que cai não impede as outras. */
  private async lerTudo(tenantId: string, { id }: Loja, agora: Date): Promise<void> {
    const le = (oQue: string, p: Promise<unknown>): Promise<unknown> => p.catch((e) => this.log.warn(`não deu para ler ${oQue} (loja ${id}): ${semOsDados(e)}`));
    const ligados = await this.leitura.ligados(tenantId, id);
    await Promise.all(
      APPS_DE_ENTREGA.filter((app) => ligados[app] === true).flatMap((app) => [
        le(`a loja ${NO[app]}`, this.leitura.lerLoja(tenantId, id, app, agora)),
        le(`o cardápio ${NO[app]}`, this.leitura.lerCardapio(tenantId, id, app)),
        ...(app === 'ifood' ? [le('o horário no iFood', this.leitura.lerHorario(tenantId, id, agora))] : []),
      ]),
    );
  }
  /** Sem conseguir comparar agora, a tela mostra o que já estava guardado. */
  private async revisar(tenantId: string, { id }: Loja, agora: Date): Promise<void> {
    await this.achados.rever(tenantId, id, agora).catch((e) => this.log.warn(`não deu para rever a loja ${id} ao abrir a tela: ${semOsDados(e)}`));
  }

  async montar(u: AuthUser, unidade: string | null, agora = new Date()): Promise<Quadro> {
    return montarQuadro(await this.guardado(u, unidade, agora));
  }

  /** O que está guardado das lojas que a pessoa vê, antes de virar tela. O Mister lê daqui: a frase dele e a da tela saem da mesma conta. */
  async guardado(u: AuthUser, unidade: string | null, agora = new Date()): Promise<Entrada> {
    const t = u.tenantId;
    const presidente = ehPresidente(u);
    const lojas = await exigirLojas(this.db, u, unidade);
    const ids = lojas.map((l) => l.id);
    const [ajuste, leituras, todos] = [await lerAjuste(this.db, t), await lerLeituras(this.db, t, ids), await lerVivos(this.db, t, ids)];
    const vivos = todos.filter((a) => a.situacao === 'aberto' || a.situacao === 'proposito');
    const comFoto = await this.comFoto(t, vivos);
    const das = new Map<string, DaLoja>();
    await emGrupos(lojas, async (l) => void das.set(l.id, await this.umaLoja(t, l, leituras(l.id), ajuste, agora)));
    const lidas = lojas.map((l) => das.get(l.id)!);
    const quem = new Map(vivos.map((a) => [a.id, a.quemDisse]));
    const pedidos = new Map(
      vivos.filter((a) => a.pedidoEm && agora.getTime() - Date.parse(a.pedidoEm) < DIAS_DO_PEDIDO * 24 * 60 * MIN).map((a) => [a.id, { ...a.quemPediu, em: a.pedidoEm! }]),
    );
    const chegaAoPresidente = presidente ? new Set<string>() : await this.ondeDaParaPedir(t, vivos);
    return {
      lojas: lidas.map((d) => d.noQuadro),
      achados: vivos,
      leituras: lidas.flatMap((d) => d.leituras),
      semLeitura: lidas.flatMap((d) => d.semLeitura),
      pausa: lojas.length === 1 ? await this.pausaDaLoja(t, lojas[0], lidas[0], presidente, agora) : null,
      contexto: {
        agora, presidente, colaboradorId: u.colaboradorId ?? null,
        vendas: (lojaId, produtoId) => das.get(lojaId)?.vendas.get(produtoId) ?? null,
        andamento: (g) => andamentoDaLinha((g as readonly Vivo[]).filter(estaVivo), das.get(g[0].lojaId)!.envios, !presidente),
        quemDisse: (id) => quem.get(id) ?? null,
        temFoto: (id) => comFoto.has(id),
        pedido: { pode: (lojaId) => chegaAoPresidente.has(lojaId), de: (id) => pedidos.get(id) ?? null },
        proximaAbertura: (lojaId, dia) => proximaAbertura(das.get(lojaId)?.relogio, dia),
      },
    };
  }

  /** As lojas em que o "Pedir ao presidente" chega a alguém: sem ninguém para receber, a tela não o oferece. */
  private async ondeDaParaPedir(tenantId: string, vivos: readonly Vivo[]): Promise<Set<string>> {
    const lojas = [...new Set(vivos.filter((a) => a.situacao === 'aberto' && O_QUE_SE_PEDE.includes(a.assunto)).map((a) => a.lojaId))];
    const sim = await Promise.all(lojas.map((l) => this.doPresidente.recebe(tenantId, l, 'aplicativo_diferenca')));
    return new Set(lojas.filter((_, i) => sim[i]));
  }

  private async comFoto(tenantId: string, vivos: readonly Vivo[]): Promise<Set<string>> {
    const ids = [...new Set(vivos.filter((a) => a.assunto === 'foto' && a.produtoId).map((a) => a.produtoId!))];
    if (!ids.length) return new Set();
    const r = await this.db.execute(sql`select id::text as id from produto where tenant_id = ${tenantId}::uuid and id in (${uuids(ids)}) and coalesce(btrim(imagem_ref), '') <> ''`);
    return new Set(linhas(r).map((l) => l.id));
  }

  private async umaLoja(t: string, loja: Loja, l: Leituras, ajuste: Ajuste, agora: Date): Promise<DaLoja> {
    const [ligados, relogio, cardapios, envios] = [
      await this.leitura.ligados(t, loja.id), await lerRelogio(this.db, t, loja.id, agora), await this.conferencia.itensGuardados(t, loja.id, false), await lerEnviosDaLoja(this.db, t, loja.id),
    ];
    const aberta = aberturaAgora(relogio, agora);
    const abriuEm = aberta ? agora.getTime() - aberta.ha * MIN : null;

    const lugares: NoLugar[] = [];
    for (const app of APPS_DE_ENTREGA) {
      if (ligados[app] === false) continue;
      const lida = l.de(app, 'loja');
      const vale = lojaNoApp(lida, relogio.pausaAcabou[app]);
      const em = vale ? Date.parse(vale.em) : Number.NEGATIVE_INFINITY;
      const naoSei = ligados[app] === null || relogio.pausados.has(app) || !vale || (abriuEm !== null && em < abriuEm) || (lida.falhou && agora.getTime() - em > LEITURA_VELHA_MS);
      if (relogio.pausaAte[app]) lugares.push({ lugar: app, situacao: 'pausado', ate: relogio.pausaAte[app] });
      else if (naoSei) lugares.push({ lugar: app, situacao: 'nao_li', ...(lida.falhou || ligados[app] === null ? { falhou: true } : {}) });
      else lugares.push({ lugar: app, situacao: vale!.situacao === 'aberta' ? 'aberto' : 'fechado' });
    }
    const digital = await this.noCardapioDigital(t, loja.id, agora);
    if (digital) lugares.push(digital);
    for (const [app, vale] of [['gogem', TOTEM_CALADO_MS], ['regemboard', TV_CALADA_HORAS * 60 * MIN]] as const) {
      const em = ligados[app] === true ? await lerUso(this.db, t, loja.id, app) : null;
      if (em && agora.getTime() - Date.parse(em) <= vale) lugares.push({ lugar: app, situacao: 'aberto' });
    }

    const leituras: LeituraNoQuadro[] = [];
    const semLeitura: SemLeitura[] = [];
    const semCardapio: AppDeEntrega[] = [];
    for (const app of APPS_DE_ENTREGA) {
      if (ligados[app] === false) continue;
      const lida = l.de(app, 'loja');
      if (ligados[app] === null) leituras.push({ lojaId: loja.id, lugar: app, oQue: 'loja', lidoEm: lida.lidoEm, falhou: true });
      else if (aberta && ajuste.lojaFechada && !relogio.pausados.has(app)) leituras.push({ lojaId: loja.id, lugar: app, oQue: 'loja', lidoEm: lida.lidoEm, falhou: lida.falhou });
      const c = cardapios[app];
      if (ligados[app] && c.ligado) leituras.push({ lojaId: loja.id, lugar: app, oQue: 'cardapio', lidoEm: c.lidoEm, falhou: !!c.falhouEm });
      else if (ligados[app] && c.motivo) semLeitura.push({ lojaId: loja.id, lugar: app, motivo: c.motivo });
      else if (ligados[app]) semCardapio.push(app);
    }
    if (semCardapio.length)
      semLeitura.push({
        lojaId: loja.id, lugar: semCardapio[0], motivo: `Não leio o cardápio ${junta(semCardapio.map((a) => NO[a]))} nesta empresa: preço, pausa e foto ficam sem conferir. Peça ao suporte para ligar "Conferir com os apps".`,
      });
    if (ligados.da99SemLoja) semLeitura.push({ lojaId: loja.id, lugar: '99food', motivo: 'A 99 está ligada sem dizer de qual loja é, e eu não sei com qual comparar.' });
    if (ligados.ifood && ajuste.horario && relogio.semana.length) {
      const h = l.de('ifood', 'horario');
      leituras.push({ lojaId: loja.id, lugar: 'ifood', oQue: 'horario', lidoEm: h.lidoEm, falhou: h.falhou });
    }
    return {
      noQuadro: {
        id: loja.id, nome: loja.nome, fuso: loja.fuso, naHora: relogio.semana.length ? !!aberta : null, semConferir: !ajuste.lojaFechada, abriuAgora: aberta && aberta.ha < ESPERA_DA_ABERTURA_MIN + 1 ? aberta.abre : null,
        lugares, ligados: APLICATIVOS.filter((a) => ligados[a] !== false),
      },
      relogio, leituras, semLeitura, envios, vendas: vendasGuardadas(l.de('regem', 'vendas').dados), na99: ligados['99food'] === true,
    };
  }

  /** O cardápio digital é do Regem: não precisa ler nada de fora. Nulo: esta loja não tem um no ar. */
  private async noCardapioDigital(t: string, lojaId: string, agora: Date): Promise<NoLugar | null> {
    const [c] = linhas(
      await this.db.execute(sql`
        select ativo, aberto from cardapio_config where tenant_id = ${t}::uuid and (unidade_id = ${lojaId}::uuid or unidade_id is null) order by (unidade_id is null), id limit 1`),
    );
    if (!c?.ativo) return null;
    const pausa = await pausaVigenteDoCanal(this.db, t, lojaId, 'cardapio', agora);
    if (pausa) return { lugar: 'cardapio', situacao: 'pausado', ate: pausa.ate };
    return { lugar: 'cardapio', situacao: c.aberto === false ? 'fechado' : 'aberto' };
  }

  /** Pausar a loja inteira só faz sentido com ela aberta; reabrir, enquanto a pausa do Regem estiver valendo. */
  private async pausaDaLoja(t: string, loja: Loja, d: DaLoja, presidente: boolean, agora: Date): Promise<PausaNoQuadro | null> {
    const e = await this.pausa.estado(t, loja.id, agora).catch((x) => {
      this.log.warn(`não deu para ler as pausas da loja ${loja.id}: ${semOsDados(x)}`);
      return null;
    });
    if (!e) return null;
    const aberta = aberturaAgora(d.relogio, agora);
    const canais = APPS_DE_ENTREGA.map((aplicativo) => ({ aplicativo, nome: NOME[aplicativo as Aplicativo], canal: e.canais.find((c) => c.canal === CANAL_DA_PAUSA[aplicativo])! }));
    return {
      lojaId: loja.id,
      pausaveis: presidente && aberta ? canais.filter((c) => c.canal.disponivel && !canalSeguePausado(c.canal.pausa) && (c.aplicativo !== '99food' || d.na99)).map(({ aplicativo, nome }) => ({ aplicativo, nome })) : [],
      pausados: canais.filter((c) => canalSeguePausado(c.canal.pausa)).map(({ aplicativo, nome, canal: { pausa } }) => {
        const la = pausa!.externo;
        return { aplicativo, nome, ate: pausa!.ate, situacao: la?.situacao === 'aplicada' ? ('feita' as const) : la?.situacao === 'erro' ? ('recusada' as const) : ('pedida' as const), motivo: la?.erro ?? null };
      }),
      motivos: e.motivos.map(({ motivo, rotulo }) => ({ motivo, rotulo })),
      motivoTextoMax: e.motivoTextoMax,
      fecha: aberta && ateDoCardapio({ ate: aberta.fecha }, agora).ok ? aberta.fecha : null,
    };
  }
}

/** Uma loja que falha derruba a tela: quem não pode falhar trata antes. */
async function emGrupos<T>(lista: readonly T[], fn: (x: T) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < lista.length; i += LOJAS_JUNTAS) await Promise.all(lista.slice(i, i + LOJAS_JUNTAS).map(fn));
}

function proximaAbertura(r: Relogio | undefined, depoisDe: string): { dia: string; abre: string } | null {
  if (!r) return null;
  const especiais = especiaisDoTipo(r.especiais, 'entrega');
  for (let n = 1; n <= DIAS_ANTES_DO_FERIADO; n++) {
    const dia = somarDias(depoisDe, n);
    const a = aberturasDoDia(r.semana as any[], especiais, dia);
    if (a !== 'dia_inteiro' && a.length) return { dia, abre: a[0].abre };
  }
  return null;
}
