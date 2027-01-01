import { Inject, Injectable, Logger, Optional, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { hojeISO, somarDias } from '../../../common/data';
import { misterAutorizacoesLigado } from '../../../common/mister-autorizacoes';
import { ehServidorLocal } from '../../../common/modo';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AGENTE_MISTER } from '../../agentes/agentes.regras';
import { AgentesService } from '../../agentes/agentes.service';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { EntregadorParaAvisarService } from '../../entregador-de-fora/entregador-para-avisar.service';
import { comoFicouAFrase } from '../../entregador-de-fora/para-a-frase';
import { porEmpresaComLimite } from '../../integracoes/ifood/ifood.poller';
import { ModuloService } from '../../modulo/modulo.service';
import { MisterNumeroService } from '../mister-numero.service';
import { MisterPedidoPlanoService } from '../mister-pedido-plano.service';
import { TEXTOS_DA_PROPOSTA, TEXTOS_DO_REINICIO } from '../mister-procedimentos';
import { MisterPropostasService } from '../mister-propostas.service';
import { MisterTravasService } from '../mister-travas.service';
import { dentroDaJanelaDoWhatsapp } from '../mister-avisos.regras';
import { lerAjustes } from './ajustes';
import { abrirAsFrases, entrouDito } from './boleto';
import { CATALOGO, type Tipo } from './catalogo';
import { daRotina, hojeNa, linhas, listaPg, lojasDaEmpresa, naVezDasAutorizacoes, semOsDados, semTabela, type Executor, type Loja } from './comum';
import { caiPelosUsos, estaViva, type Fim, type SituacaoDoUso } from './contas';
import { encerrar } from './encerrar';
import { fatosDe, PARADA_MIN, type Fato } from './fatos';
import { lerAutorizacoes, lerUsos, lojasDela, type Autorizacao } from './leitura';
import { lojasLigadas, tipoNoAr } from './ligacao';
import { NADA_SAIU, oQueImpede, quemAssinouVale, RESERVA_MAX_MIN, reservar, type Reserva } from './reserva';
import { emFrase } from './tela';
import { botaoNaoEra } from './toques';
import { osAvisados } from './vespera';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O USO DAS AUTORIZAÇÕES (AG12, fase SQ1): do fato ao desfecho.
//
//  1. A rotina lê o registro do Regem e acha os fatos. Nenhuma ferramenta da IA chega aqui.
//  2. `reservar` confere tudo de novo e guarda o lugar no limite, numa transação só.
//  3. O efeito sai pela mesma porta da proposta que a pessoa aprovaria (`MisterPropostasService.executar`), ou pelo pedido do plano. Logo
//     antes, com a linha da autorização travada, `ultimaConferencia` relê a autorização: quem parou entre uma coisa e outra, parou.
//  4. O desfecho fecha o uso. Duas falhas seguidas param a autorização; o que ninguém confirmou não é acerto nem falha, e segura o próximo.
//
// Uma autorização também para sozinha quando quem assinou deixa de ser presidente, a ligação cai ou a ação muda.

const VOLTA_MS = 60_000;
const EMPRESAS_EM_PARALELO = 3;
/** O que ninguém confirmou em um dia não se confirma mais: conta como falha, e a autorização volta a andar. */
const SEM_RESPOSTA_MAX_H = 24;
/** O aviso da impressora espera a vez da frase: os dois minutos do fato e mais uma volta da rotina. */
const ESPERA_A_FRASE_MIN = PARADA_MIN + 1;

type UsoAberto = { id: string; tenantId: string; autorizacaoId: string; tipo: Tipo; unidadeId: string; situacao: SituacaoDoUso; propostaId: string | null; pedidoPlanoId: string | null; dados: any; quem: string; velho: boolean; umDia: boolean };
type UsoFechado = { id: string; autorizacaoId: string; unidadeId: string; tipo: Tipo; oQue: string; situacao: SituacaoDoUso; parou: boolean };
type PropostaDaFrase = { id: string; tenantId: string; unidadeId?: string | null; parametros?: any };
type AvisoParaSair = { tenantId: string; unidadeId: string | null; tipo: string; chave: string; dados?: any };
export interface VoltaDasAutorizacoes {
  usou: number;
  fechou: number;
  parou: number;
}

@Injectable()
export class AutorizacoesUsoService implements OnModuleInit {
  private readonly logger = new Logger('MisterAutorizacoes');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly propostas: MisterPropostasService,
    private readonly plano: MisterPedidoPlanoService,
    private readonly numero: MisterNumeroService,
    private readonly modulos: ModuloService,
    private readonly auditoria: AuditoriaService,
    @Optional() private readonly agentes?: AgentesService,
    @Optional() private readonly travas?: MisterTravasService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.propostas.registrarPelaFrase({
      antes: (p) => this.ultimaConferencia(p.tenantId, String(p.parametros?.usoId ?? ''), p.id),
      depois: (p, feita, resultado) => this.depois(p, feita, resultado),
      voltou: (p) => this.impressoraVoltou(p),
      cuidando: async (a) => (await this.semAsQueCuida([{ ...a, dados: {} }], false)).length === 0,
    });
  }

  // ─── a rotina ──────────────────────────────────────────────────────────────

  // ONDE RODA: só na nuvem (as autorizações e as propostas do Mister são só da nuvem).
  @Interval(VOLTA_MS)
  async rotina(): Promise<void> {
    if (ehServidorLocal() || !misterAutorizacoesLigado() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta();
    } catch (e) {
      if (!semTabela(e)) this.logger.warn(`a volta das autorizações falhou: ${semOsDados(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta: fecha o que já tem desfecho, para as que não podem mais valer, e usa as que valem no que aconteceu. */
  async volta(soEmpresas?: readonly string[], agora: Date | null = null): Promise<VoltaDasAutorizacoes> {
    const r: VoltaDasAutorizacoes = { usou: 0, fechou: 0, parou: 0 };
    if (!misterAutorizacoesLigado()) return r;
    const { ligado } = await this.numero.ler();
    await porEmpresaComLimite(await this.empresas(soEmpresas), EMPRESAS_EM_PARALELO, async ({ tenantId }) => {
      r.fechou += await this.fecharOsAbertos(tenantId, agora);
      r.parou += await this.pararAsQueCairam(tenantId, agora);
      if (!ligado) return;
      const reservas = await this.guardarOsLugares(tenantId, agora);
      r.usou += reservas.length;
      for (const x of reservas) await this.sair(tenantId, x, agora);
    });
    // A frase do boleto por foto, para quem já o tinha entrando sozinho: os 30 dias começam aqui.
    if (tipoNoAr('boleto')) await abrirAsFrases(this.db, hojeISO(), soEmpresas);
    return r;
  }

  /** As que têm uma autorização por acabar, ou um uso sem desfecho. */
  private async empresas(so?: readonly string[]): Promise<{ tenantId: string }[]> {
    const dela = (t: string) => (so ? sql`and ${sql.raw(t)}.tenant_id = any(${listaPg(so)}::uuid[])` : sql``);
    return linhas(
      await this.db.execute(sql`
        select x.tenant_id::text as "tenantId" from (
          select a.tenant_id from mister_autorizacao a where a.fim is null and a.ate >= ${somarDias(hojeISO(), -2)}::date ${dela('a')}
          union
          select u.tenant_id from mister_autorizacao_uso u where u.situacao in ('reservado', 'saindo', 'sem_resposta') ${dela('u')}) x
          join empresa e on e.id = x.tenant_id and e.deleted_at is null
         order by x.tenant_id`),
    );
  }

  /** Os fatos de agora, cada um com o seu lugar guardado. O que não coube, ou não passou na conferência, segue para a pergunta de sempre. */
  private async guardarOsLugares(tenantId: string, agora: Date | null): Promise<Reserva[]> {
    const reservas: Reserva[] = [];
    const quando = agora ?? new Date();
    const vivas = (await lerAutorizacoes(this.db, tenantId, await lojasDaEmpresa(this.db, tenantId), quando, { semFim: true })).filter((a) => estaViva(a.situacao));
    for (const a of vivas) {
      const fatos = a.tipo === 'de_fora' ? await this.pedidosSemQuemLeve(tenantId, lojasDela(a), quando) : await fatosDe(a.tipo, this.db, tenantId, lojasDela(a), agora);
      // O que avisa na véspera só acontece com quem assinou sabendo.
      for (const f of CATALOGO[a.tipo].avisaAntes ? await osAvisados(this.db, tenantId, a.assinadaPor, lojasDela(a), fatos, quando) : fatos) {
        if (await this.agentes?.parado(AGENTE_MISTER, { tenantId, unidadeId: f.unidadeId })) continue;
        const r = await naVezDasAutorizacoes(this.db, tenantId, (tx) => reservar(tx, this.modulos, tenantId, a.id, f, agora));
        if ('nao' in r) continue;
        reservas.push(r);
        await this.auditoria.registrar(daRotina(tenantId, 'mister_autorizacao_usada', { autorizacao: r.tipo, oQue: r.oQue, fato: f.chave, uso: r.usoId, assinadaPor: r.quem }, r.autorizacaoId, r.unidadeId));
      }
    }
    return reservas;
  }

  /** Quem acha é o serviço do entregador de fora: o preço e a hora são os que ele acabou de ler. Falhou: o Mister pergunta, como sempre. */
  private async pedidosSemQuemLeve(tenantId: string, lojas: Loja[], agora: Date): Promise<Fato[]> {
    if (!this.moduleRef || !tipoNoAr('de_fora')) return [];
    try {
      return await this.moduleRef.get(EntregadorParaAvisarService, { strict: false }).fatosDaFrase(tenantId, lojas, agora);
    } catch (e) {
      this.logger.warn(`os pedidos sem quem leve não foram lidos para a autorização: ${semOsDados(e)}`);
      return [];
    }
  }

  // ─── o efeito ──────────────────────────────────────────────────────────────

  private async sair(tenantId: string, r: Pick<Reserva, 'usoId' | 'propostaId' | 'unidadeId' | 'quem'>, agora: Date | null): Promise<void> {
    try {
      if (r.propostaId) await this.propostas.executar(r.propostaId);
      else await this.pedirOPlano(tenantId, r, agora);
    } catch (e) {
      // Fica como está: a volta seguinte lê o que de fato saiu. Nunca se refaz.
      this.logger.warn(`o uso ${r.usoId} de uma autorização não terminou: ${semOsDados(e)}`);
    }
  }

  private async pedirOPlano(tenantId: string, r: Pick<Reserva, 'usoId' | 'unidadeId' | 'quem'>, agora: Date | null): Promise<void> {
    const recusa = await this.ultimaConferencia(tenantId, r.usoId, null, agora);
    if (recusa) return void (await this.fechar(tenantId, r.usoId, 'nao_saiu', recusa, agora));
    const p = await this.plano.pedir({ tenantId, unidadeId: r.unidadeId, colaboradorId: r.quem, avisoId: r.usoId });
    if (!p.criado) return void (await this.fechar(tenantId, r.usoId, 'nao_saiu', p.texto, agora));
    await this.db.execute(sql`update mister_autorizacao_uso set pedido_plano_id = ${p.id}::uuid, updated_at = clock_timestamp() where id = ${r.usoId}::uuid and tenant_id = ${tenantId}::uuid`);
  }

  /**
   * Logo antes do efeito, com a linha da autorização travada: quem parou depois de o lugar ser guardado, parou. Passou, o uso está saindo, e
   * só uma execução passa. Devolve o que dizer quando não sai.
   */
  async ultimaConferencia(tenantId: string, usoId: string, propostaId: string | null, agora: Date | null = null): Promise<string | null> {
    if (!misterAutorizacoesLigado() || !(await this.numero.ler()).ligado) return NADA_SAIU.desligado;
    return naVezDasAutorizacoes(this.db, tenantId, async (tx) => {
      const [u] = linhas(
        await tx.execute(sql`
          select autorizacao_id::text as "autorizacaoId", unidade_id::text as "unidadeId", situacao, proposta_id::text as "propostaId",
                 criado_em < clock_timestamp() - make_interval(mins => ${RESERVA_MAX_MIN}::int) as velho
            from mister_autorizacao_uso where id = ${usoId}::uuid and tenant_id = ${tenantId}::uuid for update`),
      );
      if (!u || u.situacao !== 'reservado' || u.propostaId !== propostaId) return NADA_SAIU.fechado;
      if (u.velho) return NADA_SAIU.demorou;
      const quando = agora ?? new Date();
      const lojas = await lojasDaEmpresa(tx, tenantId);
      const [a] = await lerAutorizacoes(tx, tenantId, lojas, quando, { ids: [u.autorizacaoId], travar: true });
      const impede = await oQueImpede(tx, this.modulos, tenantId, a, lojas.find((l) => l.id === u.unidadeId), quando);
      if (impede) return NADA_SAIU[impede];
      await tx.execute(sql`update mister_autorizacao_uso set situacao = 'saindo', saiu_em = clock_timestamp(), updated_at = clock_timestamp() where id = ${usoId}::uuid`);
      return null;
    });
  }

  // ─── o desfecho ────────────────────────────────────────────────────────────

  /** O que a proposta da frase deu. */
  private async depois(p: PropostaDaFrase, feita: boolean, resultado: string): Promise<void> {
    const usoId = String(p.parametros?.usoId ?? '');
    // O chamado deixa registro: o que deu sai dele, e não da frase que a pessoa lê.
    const comoFoi = p.parametros?.acao === 'fora_chamar' ? await comoFicouAFrase(this.db, p.tenantId, usoId) : feita ? 'feito' : NINGUEM_CONFIRMOU.includes(resultado) ? 'sem_resposta' : 'falhou';
    const u = await this.fechar(p.tenantId, usoId, comoFoi, resultado, null);
    // O chamado que o serviço recusou já tem o aviso da corrida, que chega a quem está na loja e traz o que dá para fazer.
    if (u && u.situacao !== 'nao_saiu' && !(u.tipo === 'de_fora' && u.situacao === 'falhou')) await this.contarNaHora(p.tenantId, u, resultado);
  }

  /** Só quando a empresa escolheu "na hora", no WhatsApp de quem assinou, com o teto e o horário de ficar quieto dele. Nunca lança: a tela conta sempre. */
  private async contarNaHora(tenantId: string, u: UsoFechado, resultado: string): Promise<void> {
    try {
      if ((await lerAjustes(this.db, tenantId)).contar === 'resumo') return;
      const [v] = linhas(
        await this.db.execute(sql`
          select v.colaborador_id::text as quem, v.telefone, v.ultima_entrada_em as "ultimaEntrada", emp.nome as empresa
            from mister_autorizacao a join mister_vinculo v on v.tenant_id = a.tenant_id and v.colaborador_id = a.assinada_por join empresa emp on emp.id = a.tenant_id
           where a.id = ${u.autorizacaoId}::uuid and a.tenant_id = ${tenantId}::uuid and v.ligado_em is not null and v.telefone is not null and v.pausado_em is null`),
      );
      if (!v) return;
      const ultimaEntrada = v.ultimaEntrada ? new Date(v.ultimaEntrada) : null;
      const semJanela = await this.numero.semJanela();
      if (!semJanela && !dentroDaJanelaDoWhatsapp(ultimaEntrada, Date.now())) return;
      const vez = await this.travas?.pedirVez({
        tenantId, unidadeId: u.unidadeId, colaboradorId: v.quem, origem: 'aviso', assunto: 'autorizacao_usada', ref: u.id,
        aviso: { telefone: v.telefone, ultimaEntrada, empresa: v.empresa, presidente: true },
      });
      if (vez && !vez.pode) return;
      // Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que mensagem é.
      const botoes = !semJanela && (u.situacao === 'feito' || u.situacao === 'sem_resposta') ? [botaoNaoEra(u.id)] : [];
      await this.numero.enviar(v.telefone, { texto: `${CATALOGO[u.tipo].fez}: ${u.oQue}. ${u.situacao === 'falhou' ? 'Não deu. ' : ''}${emFrase(resultado)}`, ...(botoes.length ? { botoes } : {}) });
    } catch (e) {
      this.logger.warn(`o que uma autorização fez não foi contado na hora: ${semOsDados(e)}`);
    }
  }

  /**
   * Fecha um uso, uma vez só. O que ainda não tinha saído fica `nao_saiu`, e não conta como falha. Na segunda falha seguida, a autorização
   * para na mesma transação.
   */
  async fechar(tenantId: string, usoId: string, comoFoi: 'feito' | 'falhou' | 'sem_resposta' | 'nao_saiu', resultado: string, agora: Date | null) {
    const r = await naVezDasAutorizacoes(this.db, tenantId, async (tx) => {
      const [u] = linhas(
        await tx.execute(sql`
          update mister_autorizacao_uso
             set situacao = case when situacao = 'reservado' then 'nao_saiu' else ${comoFoi}::text end, resultado = ${curto(resultado)}, fechado_em = clock_timestamp(), updated_at = clock_timestamp()
           where id = ${usoId}::uuid and tenant_id = ${tenantId}::uuid and situacao in ('reservado', 'saindo', 'sem_resposta') and situacao <> ${comoFoi}
          returning id::text as id, autorizacao_id::text as "autorizacaoId", raiz_id::text as "raizId", unidade_id::text as "unidadeId", tipo, o_que as "oQue", situacao`),
      );
      if (!u) return null;
      let parou = false;
      if (u.situacao === 'falhou') {
        const lojas = await lojasDaEmpresa(tx, tenantId);
        const hoje = hojeNa(lojas.find((l) => l.id === u.unidadeId) ?? { fuso: null }, agora ?? new Date());
        const usos = (await lerUsos(tx, tenantId, [u.raizId], hoje)).filter((x) => x.autorizacaoId === u.autorizacaoId);
        parou = caiPelosUsos(usos, hoje) === 'falhas' && (await encerrar(tx, u.autorizacaoId, 'falhas', { por: null }));
      }
      return { ...u, parou } as UsoFechado;
    });
    if (!r) return null;
    await this.auditoria.registrar(daRotina(tenantId, 'mister_autorizacao_desfecho', { autorizacao: r.tipo, oQue: r.oQue, uso: r.id, deu: r.situacao, resultado: curto(resultado) }, r.autorizacaoId, r.unidadeId));
    if (r.parou) await this.auditoria.registrar(daRotina(tenantId, 'mister_autorizacao_caiu', { autorizacao: r.tipo, porque: 'falhas' }, r.autorizacaoId, r.unidadeId));
    return r;
  }

  /** Os que ficaram sem desfecho: o plano que o Liame respondeu, a resposta que chegou depois, o que parou no meio. */
  private async fecharOsAbertos(tenantId: string, agora: Date | null): Promise<number> {
    const abertos: UsoAberto[] = linhas(
      await this.db.execute(sql`
        select u.id::text as id, u.tenant_id::text as "tenantId", u.autorizacao_id::text as "autorizacaoId", u.tipo, u.unidade_id::text as "unidadeId", u.situacao, u.proposta_id::text as "propostaId",
               u.pedido_plano_id::text as "pedidoPlanoId", u.dados, a.assinada_por::text as quem,
               u.criado_em < clock_timestamp() - make_interval(mins => ${RESERVA_MAX_MIN}::int) as velho, u.criado_em < clock_timestamp() - make_interval(hours => ${SEM_RESPOSTA_MAX_H}::int) as "umDia"
          from mister_autorizacao_uso u join mister_autorizacao a on a.id = u.autorizacao_id
         where u.tenant_id = ${tenantId}::uuid and u.situacao in ('reservado', 'saindo', 'sem_resposta') order by u.ordem limit 200`),
    );
    let n = 0;
    for (const u of abertos) {
      if (u.tipo === 'boleto') {
        const d = await this.doBoleto(u);
        if (d && (await this.fechar(tenantId, u.id, d.deu, d.texto, agora))) n++;
        continue;
      }
      // O plano que guardou o lugar e não chegou a sair: o processo parou no meio. Ainda dá tempo.
      if (!u.propostaId && u.situacao === 'reservado') {
        await this.sair(tenantId, { usoId: u.id, propostaId: null, unidadeId: u.unidadeId, quem: u.quem }, agora);
        continue;
      }
      const d = u.propostaId ? await this.daProposta(u) : await this.doPlano(u);
      if (d && (await this.fechar(tenantId, u.id, d.deu, d.texto, agora))) n++;
    }
    return n;
  }

  private async daProposta(u: UsoAberto): Promise<Desfecho | null> {
    if (u.situacao === 'sem_resposta') return (await this.esclareceu(u)) ?? (u.umDia ? { deu: 'falhou', texto: 'Em um dia, ninguém confirmou.' } : null);
    const [p] = linhas(await this.db.execute(sql`select situacao, resultado from mister_proposta where id = ${u.propostaId}::uuid and tenant_id = ${u.tenantId}::uuid`));
    if (u.tipo === 'de_fora') {
      const fechada = p?.situacao === 'feita' || p?.situacao === 'nao_deu';
      return fechada || u.velho ? { deu: await comoFicouAFrase(this.db, u.tenantId, u.id), texto: String((fechada && p.resultado) || TEXTOS_DA_PROPOSTA.naoConfirmou) } : null;
    }
    if (p?.situacao === 'feita') return { deu: 'feito', texto: String(p.resultado ?? '') };
    if (p?.situacao === 'nao_deu') return { deu: NINGUEM_CONFIRMOU.includes(p.resultado) ? 'sem_resposta' : 'falhou', texto: String(p.resultado ?? '') };
    return p || !u.velho ? null : { deu: 'sem_resposta', texto: TEXTOS_DA_PROPOSTA.naoConfirmou };
  }

  /** O que ninguém confirmou na hora aparece depois no registro: a nota com resposta, a impressora de volta, o produto religado. */
  private async esclareceu(u: UsoAberto): Promise<Desfecho | null> {
    const DEPOIS = 'Só confirmou depois.';
    const deu = async (q: ReturnType<typeof sql>): Promise<Desfecho | null> => (linhas(await this.db.execute(q))[0]?.sim === true ? { deu: 'feito', texto: DEPOIS } : null);
    switch (u.tipo) {
      case 'nota':
        return deu(sql`select status <> 'pendente' as sim from nota_fiscal where id = ${u.dados.notaId}::uuid and tenant_id = ${u.tenantId}::uuid`);
      case 'impressao':
        return deu(sql`select situacao = 'recuperado' as sim from vigia_incidente where id = ${u.dados.incidenteId}::uuid and tenant_id = ${u.tenantId}::uuid`);
      case 'religar':
        return deu(sql`select count(*) > 0 and bool_and(situacao <> 'aberto') as sim from aplicativo_achado where tenant_id = ${u.tenantId}::uuid and id = any(${listaPg(u.dados.ids ?? [])}::uuid[])`);
      case 'teste': {
        const [c] = linhas(
          await this.db.execute(sql`
            select status, resultado from edge_comando where tenant_id = ${u.tenantId}::uuid and comando = 'testar_impressora' and dados ->> 'propostaId' = ${u.propostaId} and status in ('executado', 'erro')
             order by executado_em desc nulls last limit 1`),
        );
        return c ? (c.status === 'erro' ? { deu: 'falhou', texto: String(c.resultado ?? 'A via de teste não saiu.') } : { deu: 'feito', texto: DEPOIS }) : null;
      }
      case 'de_fora': {
        const c = await comoFicouAFrase(this.db, u.tenantId, u.id);
        return c === 'feito' ? { deu: c, texto: DEPOIS } : c === 'falhou' ? { deu: c, texto: 'O serviço de entrega não tinha recebido o chamado.' } : null;
      }
      case 'plano':
      case 'boleto':
        return null;
    }
  }

  /** O boleto que guardou o lugar e não disse o que deu: o processo parou no meio. Entrou na lista de contas, ou não entrou. */
  private async doBoleto(u: UsoAberto): Promise<Desfecho | null> {
    const [d] = linhas(
      await this.db.execute(sql`select titulo_id is not null as entrou, to_char(vencimento, 'YYYY-MM-DD') as vence from mister_documento where id = ${u.dados.documentoId}::uuid and tenant_id = ${u.tenantId}::uuid`),
    );
    if (d?.entrou) return { deu: 'feito', texto: entrouDito(d.vence) };
    return u.velho ? { deu: 'nao_saiu', texto: 'Ele não entrou sozinho. Você decide.' } : null;
  }

  /** O pedido do plano fecha com a resposta do Liame. O que saiu e não se sabe do pedido é procurado pelo uso, e nunca pedido de novo. */
  private async doPlano(u: UsoAberto): Promise<Desfecho | null> {
    const [p] = linhas(
      await this.db.execute(sql`
        select id::text as id, situacao from marketing_pedido_plano where tenant_id = ${u.tenantId}::uuid and (id = ${u.pedidoPlanoId}::uuid or aviso_id = ${u.id}::uuid) order by criado_em desc limit 1`),
    );
    if (!p) return u.velho ? { deu: 'falhou', texto: 'O pedido não ficou guardado.' } : null;
    if (!u.pedidoPlanoId) await this.db.execute(sql`update mister_autorizacao_uso set pedido_plano_id = ${p.id}::uuid, updated_at = clock_timestamp() where id = ${u.id}::uuid`);
    if (p.situacao === 'pronto' || p.situacao === 'ja_havia') return { deu: 'feito', texto: 'O rascunho está no Liame.' };
    return ['aguardando', 'buscado'].includes(p.situacao) ? null : { deu: 'falhou', texto: p.situacao === 'vencido' ? 'O Liame não respondeu a tempo.' : 'O Liame não montou o plano.' };
  }

  private async impressoraVoltou(p: PropostaDaFrase): Promise<boolean> {
    const [i] = linhas(await this.db.execute(sql`select situacao from vigia_incidente where id = ${p.parametros?.incidenteId ?? null}::uuid and tenant_id = ${p.tenantId}::uuid`));
    return i?.situacao === 'recuperado';
  }

  // ─── parar sozinha ─────────────────────────────────────────────────────────

  private async pararAsQueCairam(tenantId: string, agora: Date | null): Promise<number> {
    const quando = agora ?? new Date();
    const lojas = await lojasDaEmpresa(this.db, tenantId);
    let n = 0;
    for (const a of (await lerAutorizacoes(this.db, tenantId, lojas, quando, { semFim: true })).filter((x) => estaViva(x.situacao))) {
      if (!(await porQueCai(this.db, tenantId, a, lojas, quando))) continue;
      // Na vez da empresa, de novo: entre a leitura e aqui alguém pode ter assinado, parado ou religado.
      const fim = await naVezDasAutorizacoes(this.db, tenantId, async (tx): Promise<Fim | null> => {
        const porque = await porQueCai(tx, tenantId, a, lojas, quando);
        return porque && (await encerrar(tx, a.id, porque, { por: null })) ? porque : null;
      });
      if (!fim) continue;
      n++;
      await this.auditoria.registrar(daRotina(tenantId, 'mister_autorizacao_caiu', { autorizacao: a.tipo, porque: fim }, a.id, a.lojas.length === 1 ? a.lojas[0].id : null));
    }
    return n;
  }

  // ─── os avisos do Mister ───────────────────────────────────────────────────

  /** Antes de os avisos saírem: o que uma frase resolve não vira pergunta. Nunca lança, e nunca segura os avisos. */
  async antesDosAvisos(soEmpresas?: readonly string[], agora: Date | null = null): Promise<void> {
    if (!misterAutorizacoesLigado()) return;
    try {
      if (!(await this.numero.ler()).ligado) return;
      for (const { tenantId } of await this.empresas(soEmpresas)) for (const r of await this.guardarOsLugares(tenantId, agora)) void this.sair(tenantId, r, agora);
    } catch (e) {
      if (!semTabela(e)) this.logger.warn(`as autorizações não foram lidas antes dos avisos: ${semOsDados(e)}`);
    }
  }

  /**
   * Os avisos, menos os que uma autorização está resolvendo agora. O que já saiu para alguém continua. Não deu para saber: saem todos.
   * `novos`: a leitura é a da volta dos avisos, e o aviso que já está aberto fica.
   */
  async semAsQueCuida<S extends AvisoParaSair>(avisos: S[], novos = true): Promise<S[]> {
    const alvo = misterAutorizacoesLigado() ? avisos.filter((s) => CUIDA.includes(s.tipo)) : [];
    if (!alvo.length) return avisos;
    try {
      const empresas = listaPg([...new Set(alvo.map((s) => s.tenantId))]);
      const [cuidados, abertos] = await Promise.all([
        this.db.execute(sql`
          select u.tenant_id::text as t, case u.tipo when 'nota' then 'nota:' || (u.dados ->> 'notaId') when 'de_fora' then 'fora:' || (u.dados ->> 'pedidoId') end as chave, u.dados -> 'ids' as ids, null::uuid as loja,
                 case when u.tipo = 'de_fora' then 'pedir:' || (u.dados ->> 'recadoId') else 'vigia:impressora_parada:' || i.chave end as outra
            from mister_autorizacao_uso u left join vigia_incidente i on u.tipo = 'impressao' and i.id::text = u.dados ->> 'incidenteId' and i.tenant_id = u.tenant_id
           where u.tenant_id = any(${empresas}::uuid[])
             and (u.situacao in ('reservado', 'saindo')
                  -- O aviso pode ter sido lido antes do chamado que esta mesma volta acabou de fazer.
                  or (u.tipo = 'de_fora' and u.situacao <> 'nao_saiu' and u.fechado_em > clock_timestamp() - interval '10 minutes'))
          union all
          -- A impressora que acabou de parar: antes de perguntar, a frase tem a vez dela.
          select i.tenant_id::text, null, null, i.unidade_id, 'vigia:impressora_parada:' || i.chave
            from vigia_incidente i
           where i.tenant_id = any(${empresas}::uuid[]) and i.regra = 'impressora_parada' and i.situacao = 'aberto' and i.evidencia ->> 'motivo' = 'sem_responder'
             and i.primeira_em > now() - make_interval(mins => ${ESPERA_A_FRASE_MIN}::int)
             and exists (select 1 from mister_autorizacao a where a.tenant_id = i.tenant_id and a.tipo = 'impressao' and a.fim is null and a.ate >= ${hojeISO()}::date
                          and (i.unidade_id is null or i.unidade_id = any(a.lojas))
                          and not exists (select 1 from mister_autorizacao_fora f where f.autorizacao_id = a.id and f.unidade_id = i.unidade_id))`),
        novos
          ? this.db.execute(sql`select tenant_id::text as t, tipo, chave from mister_aviso where tenant_id = any(${empresas}::uuid[]) and situacao = 'aberto' and tipo = any(${listaPg(CUIDA)}::text[])`)
          : { rows: [] },
      ]);
      const chaves = new Set(linhas(cuidados).flatMap((l) => [l.chave && `${l.t} ${l.chave}`, l.outra && `${l.t} ${l.outra}`]).filter(Boolean));
      const produtos = new Set(linhas(cuidados).flatMap((l) => (Array.isArray(l.ids) ? l.ids.map((id: string) => `${l.t} ${id}`) : [])));
      const jaSaiu = new Set(linhas(abertos).map((l) => `${l.t} ${l.tipo} ${l.chave}`));
      return avisos.filter((s) => {
        if (!CUIDA.includes(s.tipo) || jaSaiu.has(`${s.tenantId} ${s.tipo} ${s.chave}`)) return true;
        if (s.tipo !== 'aplicativo_produto') return !chaves.has(`${s.tenantId} ${s.chave}`);
        const ids: unknown[] = Array.isArray(s.dados?.ids) ? s.dados.ids : [];
        return !ids.length || !ids.every((id) => produtos.has(`${s.tenantId} ${id}`));
      });
    } catch (e) {
      if (!semTabela(e)) this.logger.warn(`não deu para ver o que as autorizações resolvem: ${semOsDados(e)}`);
      return avisos;
    }
  }
}

/** Por que ela não pode mais valer sozinha (SQ-8); null = segue. */
async function porQueCai(ex: Executor, tenantId: string, a: Autorizacao, lojas: readonly Loja[], agora: Date): Promise<Fim | null> {
  const dela = lojasDela(a);
  if (a.porta !== CATALOGO[a.tipo].versao) return 'porta';
  if (!(await quemAssinouVale(ex, tenantId, a.assinadaPor, dela))) return 'acesso';
  const hoje = hojeNa(dela[0] ?? lojas[0] ?? { fuso: null }, agora);
  const pelosUsos = caiPelosUsos((await lerUsos(ex, tenantId, [a.raizId], hoje)).filter((u) => u.autorizacaoId === a.id), hoje);
  // O boleto não depende de ligação: o que o faz parar é o fornecedor que mudou, e isso só se vê quando o boleto chega.
  if (pelosUsos || a.tipo === 'boleto' || !tipoNoAr(a.tipo)) return pelosUsos;
  return (await lojasLigadas(a.tipo, ex, tenantId, dela)).length ? null : 'ligacao';
}

type Desfecho = { deu: 'feito' | 'falhou' | 'sem_resposta' | 'nao_saiu'; texto: string };
/** Os avisos que uma frase pode resolver. O do plano que acaba é do Liame, e sai antes da hora de pedir. */
const CUIDA: readonly string[] = ['impressora', 'nota_sem_resposta', 'aplicativo_produto', 'pedido_sem_quem_leve', 'pediram_de_fora'];
/** Foi pedido, e ninguém disse se deu: nem acerto, nem falha. */
const NINGUEM_CONFIRMOU: readonly unknown[] = [TEXTOS_DA_PROPOSTA.naoConfirmou, TEXTOS_DO_REINICIO.servidorNaoPegou];
const curto = (t: string): string => t.replace(/\s+/g, ' ').trim().slice(0, 300);
