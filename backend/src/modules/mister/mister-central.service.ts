import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { horaNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { linkDoCaso } from '../atendimento/gestor-whatsapp';
import { passoDepoisDe } from '../atendimento/gestor-whatsapp-decisao';
import type { AvisoPelaVoz, OndeAVozFala, PegouPelaVoz, SaidaPelaVoz, VozDoGestor } from '../atendimento/gestor-whatsapp-voz';
import { GestorWhatsappService, type CasoParaAVoz } from '../atendimento/gestor-whatsapp.service';
import { codigoDoErro } from '../governo/governo.comum';
import { ModuloService } from '../modulo/modulo.service';
import {
  DESTINOS_DA_CENTRAL, PREFIXO_DO_CASO, PROCEDIMENTO_DO_CASO, TEXTOS_DO_CASO as T, TIPOS_DA_CENTRAL, casoDaChave, chaveDoCaso, comoNaCentral, comoNoMister, lerBotaoDoCaso,
  minutosParaOPin, type PedidoDoCaso, type TipoDaCentral,
} from './mister-avisos-da-central';
import { avisosLigados, dentroDaJanelaDoWhatsapp, type Situacao } from './mister-avisos.regras';
import type { Entrega, Fase } from './mister-avisos.service';
import { escolhaTocada, mensagemDoCaso, pedidoDoCaso, perguntaDoPasso, rascunhoDoPedido, situacaoDoCaso } from './mister-casos';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas } from './mister-governo.comum';
import { MODELO_DO_AVISO, parametrosDoAviso } from './mister-modelos';
import { FalhaDoEnvioDoMister, MisterNumeroService, numeroDisponivel } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';
import { MOTIVO_NA_TRILHA } from './mister-travas';
import { MisterTravasService } from './mister-travas.service';
import type { Resposta } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CASOS DA CENTRAL PELO MISTER (PV2c, "uma voz só"). A Central decide que caso pede um gestor e guarda a marca do que já saiu; este serviço é a
// voz: fala com a pessoa pelo número do Mister, mostra o caso em Mister › Para você e leva a resposta dela, com o PIN, ao mesmo núcleo da Central.
//
//  • Desligado de fábrica: sem a empresa ligar um dos dois avisos, `ondeFala` é vazio e a Central trabalha como sempre.
//  • Quem manda é só `avisar`, chamado pela Central. A volta dos avisos do Mister abre, renova e fecha o cartão, e nunca manda por ele.
//  • `guardado` é ordem da pessoa (horário de ficar quieto, "não me mande isso", limite de mensagens, PARAR AVISOS): o caso fica em Para você. O
//    Mister sem número, parado ou sem ligação viva é `nao_pode`: vai pelo número da loja.
//  • A empresa, a loja, a pessoa, o ajuste e o caso são conferidos de novo no toque e na hora de executar.

/** Uma ordem da pessoa: o caso conta como entregue, e está na tela. */
const GUARDADO = ['pausou_os_avisos', MOTIVO_NA_TRILHA.silencio, MOTIVO_NA_TRILHA.calado, MOTIVO_NA_TRILHA.teto_hora];
type EntregaDoCaso = Entrega & { marca?: string };
type NivelDoGestor = (typeof DESTINOS_DA_CENTRAL)[number];
interface Ligado {
  telefone: string;
  ultimaEntrada: Date | null;
  pausado: boolean;
}
interface AvisoAberto {
  tenantId: string;
  unidadeId: string | null;
  tipo: string;
  chave: string;
}

@Injectable()
export class MisterCentralService implements OnModuleInit, VozDoGestor {
  private readonly logger = new Logger('MisterCentral');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly gestor: GestorWhatsappService,
    private readonly numero: MisterNumeroService,
    private readonly modulos: ModuloService,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly travas?: MisterTravasService,
  ) {}

  onModuleInit(): void {
    this.gestor.registrarVoz(this);
    this.entrada?.registrarBotao(PREFIXO_DO_CASO, (id, quem) => this.tocou(id, quem));
    this.propostas.registrarCasos((p) => this.executar(p));
  }

  // ───────────────────────────── a voz da Central ─────────────────────────────

  async ondeFala(soEmpresas?: string[]): Promise<OndeAVozFala[]> {
    if (ehServidorLocal() || !avisosLigados()) return [];
    try {
      const regras = await this.regrasLigadas(soEmpresas);
      if (!regras.length || !numeroDisponivel(await this.numero.ler())) return [];
      const ativas = new Map<string, boolean>();
      for (const t of new Set(regras.map((r) => r.tenantId))) ativas.set(t, await this.modulos.ativo(t, null, 'mister'));
      return regras.filter((r) => ativas.get(r.tenantId)).map((r) => ({ tenantId: r.tenantId, tipo: comoNaCentral(r.tipo), niveis: r.niveis }));
    } catch (e) {
      if (!semTabela(e)) this.logger.warn(`não li em que empresas o Mister leva os casos da Central (${codigoDoErro(e)}): eles seguem pelo número da loja`);
      return [];
    }
  }

  async avisar(p: AvisoPelaVoz): Promise<SaidaPelaVoz> {
    try {
      return await this.falarDoCaso(p, new Date());
    } catch (e) {
      this.logger.error(`o caso ${p.caso.id} não saiu pelo Mister (${codigoDoErro(e)}): vai pelo número da loja, a quem o tem`);
      return 'nao_pode';
    }
  }

  private async falarDoCaso(p: AvisoPelaVoz, agora: Date): Promise<SaidaPelaVoz> {
    const pessoa = { tenantId: p.tenantId, colaboradorId: p.colaboradorId };
    const e = await this.escopoNaLoja(pessoa, p.unidadeId);
    const v = e && (await this.ligado(pessoa));
    if (!e || !v || (await this.travas?.misterParado(p))) return 'nao_pode';

    const loja = e.lojas.find((l) => l.id === p.unidadeId)?.nome ?? e.empresa;
    const c: CasoParaAVoz = { tenantId: p.tenantId, unidadeId: p.unidadeId, loja, caso: p.caso, tipo: p.tipo, limite: p.limite, encerrado: null };
    const s = situacaoDoCaso(c, agora);
    const aviso = await this.abrir(s);
    // A marca da Central já está nesta trilha: a resposta anterior se perdeu depois de sair.
    const antes = aviso.entregas.find((x) => x.marca === p.marca && (x.ok || GUARDADO.includes(String(x.motivo))));
    if (antes) return antes.ok ? 'saiu' : 'guardado';

    const trilha = (x: Partial<EntregaDoCaso> & { ok: boolean }): EntregaDoCaso => ({
      destino: e.nivel as NivelDoGestor, fase: 'abriu', em: agora.toISOString(), final: v.telefone.slice(-4), colaboradorId: p.colaboradorId, marca: p.marca, ...x,
    });
    const vez = this.daVez(p, comoNoMister(p.tipo), aviso.id, 'abriu');
    if (v.pausado) {
      await this.travas?.anotarPausa(vez);
      await this.anotar(aviso.id, trilha({ ok: false, motivo: 'pausou_os_avisos' }));
      return 'guardado';
    }
    const r = await this.travas?.pedirVez({ ...vez, aviso: { telefone: v.telefone, ultimaEntrada: v.ultimaEntrada, empresa: e.empresa, presidente: e.nivel === 'presidente' } }, agora);
    if (r && !r.pode) {
      if (r.motivo === 'parado') return 'nao_pode';
      await this.anotar(aviso.id, trilha({ ok: false, motivo: MOTIVO_NA_TRILHA[r.motivo] }));
      return 'guardado';
    }

    // A cópia guardada, que uma resposta cita, fica só com o título: a mensagem traz o que o cliente escreveu.
    const guardar = { tenantId: p.tenantId, unidadeId: p.unidadeId, colaboradorId: p.colaboradorId, tipo: 'aviso' as const, texto: `Aviso do Mister: ${s.titulo}` };
    let via: 'modelo' | undefined;
    try {
      const semJanela = await this.numero.semJanela();
      if (semJanela || dentroDaJanelaDoWhatsapp(v.ultimaEntrada, agora.getTime()))
        await this.numero.enviar(v.telefone, mensagemDoCaso(c, agora, { comBotoes: !semJanela, dizerALoja: e.lojas.length > 1 }), guardar);
      else {
        await this.numero.enviarModelo(v.telefone, MODELO_DO_AVISO, parametrosDoAviso(s.titulo, e.empresa), { tipo: 'aviso', id: aviso.id }, guardar);
        via = 'modelo';
      }
    } catch (err) {
      const motivo = err instanceof FalhaDoEnvioDoMister ? err.motivo : 'erro';
      this.logger.warn(`o caso ${p.caso.id} não saiu pelo número do Mister (${motivo})`);
      await this.anotar(aviso.id, trilha({ ok: false, motivo: motivo === 'modelo_nao_aprovado' ? 'fora_da_janela_e_sem_modelo' : motivo }));
      return 'nao_pode';
    }
    await this.anotar(aviso.id, trilha({ ok: true, ...(via ? { via } : {}) }));
    return 'saiu';
  }

  /** "Bruno pegou o caso": a quem soube dele pelo Mister. */
  async pegou(p: PegouPelaVoz): Promise<SaidaPelaVoz> {
    try {
      const [a] = linhas(
        await this.db.execute(sql`
          select id::text as id, entregas from mister_aviso
           where tenant_id = ${p.tenantId}::uuid and tipo = 'caso_sem_dono' and chave = ${chaveDoCaso(p.chamadoId)}
           order by aberto_em desc limit 1`),
      );
      const dela = ((a?.entregas ?? []) as EntregaDoCaso[]).filter((x) => x.colaboradorId === p.colaboradorId && x.fase !== 'resolveu');
      if (!dela.some((x) => x.ok || GUARDADO.includes(String(x.motivo)))) return 'nao_pode';
      // Não chegou a ela: o cartão some da tela, e não há o que contar.
      if (!dela.some((x) => x.ok)) return 'guardado';
      const agora = new Date();
      const pessoa = { tenantId: p.tenantId, colaboradorId: p.colaboradorId };
      const v = (await this.escopoNaLoja(pessoa, p.unidadeId)) && (await this.ligado(pessoa));
      if (!v) return 'nao_pode';
      const semJanela = await this.numero.semJanela();
      if (v.pausado || (!semJanela && !dentroDaJanelaDoWhatsapp(v.ultimaEntrada, agora.getTime()))) return 'guardado';
      const r = await this.travas?.pedirVez(this.daVez(p, 'caso_sem_dono', a.id, 'resolveu'), agora);
      if (r && !r.pode) return r.motivo === 'parado' ? 'nao_pode' : 'guardado';
      await this.numero.enviar(v.telefone, { texto: p.texto });
      return 'saiu';
    } catch (e) {
      this.logger.warn(`o "pegou o caso" não saiu pelo Mister (${e instanceof FalhaDoEnvioDoMister ? e.motivo : codigoDoErro(e)})`);
      return 'nao_pode';
    }
  }

  // ───────────────────────────── a volta dos avisos do Mister ─────────────────────────────

  /** Os casos que pedem um gestor nas empresas que ligaram, e os que têm um aviso aberto. */
  async situacoes(soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    let abertos: (AvisoAberto & Situacao)[] = [];
    try {
      const so = soEmpresas?.length ? sql`and tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
      abertos = linhas(
        await this.db.execute(sql`
          select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe, dados from mister_aviso
           where situacao = 'aberto' and tipo in (${sql.join(TIPOS_DA_CENTRAL.map((t) => sql`${t}`), sql`, `)}) ${so}`),
      );
      // A empresa que desligou continua na leitura enquanto houver aviso aberto: é a volta que o fecha.
      const onde = new Map([...(await this.regrasLigadas(soEmpresas)), ...abertos].map((x) => [`${x.tenantId}|${x.tipo}`, { tenantId: x.tenantId, tipo: comoNaCentral(x.tipo as TipoDaCentral) }]));
      if (!onde.size) return [];
      const comAviso = abertos.flatMap((a) => (casoDaChave(a.chave) ? [{ tenantId: a.tenantId, chamadoId: casoDaChave(a.chave)! }] : []));
      return (await this.gestor.casosQuePedemGestor({ onde: [...onde.values()], comAviso })).filter((c) => !c.encerrado).map((c) => situacaoDoCaso(c, agora));
    } catch (e) {
      if (!semTabela(e)) this.logger.error(`não li os casos da Central (${codigoDoErro(e)}): os avisos abertos ficam como estão`);
      return abertos;
    }
  }

  /** O aviso que a volta não viu foi aberto por `avisar` no meio dela, ou o caso acabou mesmo? Na dúvida, fica para a próxima. */
  async aindaEspera(a: AvisoAberto): Promise<boolean> {
    const chamadoId = casoDaChave(a.chave);
    if (!chamadoId) return false;
    try {
      const c = await this.gestor.casosQuePedemGestor({ onde: [{ tenantId: a.tenantId, tipo: comoNaCentral(a.tipo as TipoDaCentral) }], comAviso: [{ tenantId: a.tenantId, chamadoId }] });
      return c.some((x) => x.caso.id === chamadoId && !x.encerrado);
    } catch (e) {
      this.logger.warn(`não conferi se o caso ${chamadoId} ainda espera (${codigoDoErro(e)})`);
      return true;
    }
  }

  // ───────────────────────────── a pessoa no aviso ─────────────────────────────

  /** O toque em "Ver o que fazer", do modelo: o caso como está agora. */
  async mostrar(a: { tenantId: string; tipo: string; chave: string }, quem: QuemTocou): Promise<boolean> {
    const chamadoId = casoDaChave(a.chave);
    const c = chamadoId ? await this.gestor.casoParaAVoz({ tenantId: a.tenantId, chamadoId }) : null;
    if (!c) return false;
    if (await this.travas?.misterParado(c)) return true;
    const e = await this.podeResponder(c, quem);
    if (typeof e === 'string') return this.dizer(quem, c, this.recusa(c, e));
    return this.dizer(quem, c, c.encerrado ? { texto: c.encerrado } : await this.mensagem(c, e));
  }

  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDoCaso(botaoId);
    if (!b) return false;
    let c: CasoParaAVoz | null = null;
    try {
      for (const v of quem.vinculos) c ??= await this.gestor.casoParaAVoz({ tenantId: v.tenantId, chamadoId: b.chamadoId });
      if (!c) return false;
      const e = await this.podeResponder(c, quem);
      if (typeof e === 'string') return await this.dizer(quem, c, this.recusa(c, e));
      if (c.encerrado) {
        await this.fechar(c, false);
        return await this.dizer(quem, c, { texto: c.encerrado });
      }
      if (b.ver) return await this.dizer(quem, c, { texto: T.ver, link: this.link(c) });
      if (c.tipo !== 'decisao') return await this.dizer(quem, c, { texto: T.soPeloRegem, link: this.link(c) });
      const r = escolhaTocada(c, b.escolha);
      const passo = r && passoDepoisDe(c.caso, r, c.limite);
      // O motivo que saiu da lista, ou o limite que mudou depois da mensagem.
      if (!r || !passo) {
        const m = await this.mensagem(c, e);
        return await this.dizer(quem, c, { ...m, texto: `${T.mudou}\n\n${m.texto}` });
      }
      if (passo.passo !== 'confirmar') return await this.dizer(quem, c, perguntaDoPasso(c, r, passo));
      return await this.pedirOPin(c, e, pedidoDoCaso(c, r, { colaboradorId: e.colaboradorId, nivel: e.nivel, variasLojas: e.lojas.length > 1 }), quem);
    } catch (err) {
      this.logger.error(`o botão do caso ${b.chamadoId} não foi tratado (${codigoDoErro(err)})`);
      return this.dizer(quem, c, { texto: T.falhou });
    }
  }

  /** Nada sai antes do PIN: o botão só mostra o que vai ser respondido. */
  private async pedirOPin(c: CasoParaAVoz, e: EscopoDoMister, p: PedidoDoCaso, quem: QuemTocou): Promise<true> {
    const chave = uuidDeChave('mister:caso_decidir:', c.tenantId, ':', c.caso.id, ':', e.colaboradorId);
    const g = await this.propostas.gravarDaConversa(c.tenantId, c.unidadeId, chave, PROCEDIMENTO_DO_CASO, 'pin', { ...p }, minutosParaOPin(c.caso.prazoEm, new Date()));
    if (!g) return this.dizer(quem, c, { texto: T.andando });
    await this.propostas.enviarLink(g.id, e.colaboradorId, quem.telefone, T.pedeOPin(p, horaNoFuso(new Date(g.venceEm))));
    return true;
  }

  /** A resposta confirmada com o PIN, pelo mesmo núcleo do número da loja. */
  async executar(p: { id: string; tenantId: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }): Promise<{ feita: boolean; texto: string }> {
    const nao = (texto: string) => ({ feita: false, texto });
    const x = p.parametros as PedidoDoCaso;
    if (p.nivel !== 'pin' || !p.autorizadaPor || p.autorizadaPor !== x?.colaboradorId) return nao(T.soQuemPediu);
    const c = await this.gestor.casoParaAVoz({ tenantId: p.tenantId, chamadoId: x.chamadoId });
    if (!c) return nao(T.naoAchei);
    const pessoa = { tenantId: p.tenantId, colaboradorId: p.autorizadaPor };
    const e = await this.escopoNaLoja(pessoa, c.unidadeId);
    const v = e && (await this.ligado(pessoa));
    if (!e || !v) return nao(T.semAcesso);
    if (!(await this.recebe(p.tenantId, 'caso_decisao', e.nivel))) return nao(T.avisoDesligado);
    const d = await this.gestor.decidirPelaVoz({ ...pessoa, chamadoId: x.chamadoId, telefone: v.telefone, rascunho: rascunhoDoPedido(x), valorVisto: x.valorCentavos });
    if (d.como === 'acima_do_limite') return nao(T.acimaDoLimite);
    if (d.como === 'outra_vez') return nao(T.outraVez);
    if (d.como !== 'feito') return nao(`${d.motivo.charAt(0).toLowerCase()}${d.motivo.slice(1)}${d.como === 'conflito' ? ' Nada foi enviado de novo.' : ' Confira o caso em Atendimento antes de responder de novo.'}`);
    await this.fechar(c, true).catch((err) => this.logger.warn(`o aviso do caso ${x.chamadoId} fecha na próxima volta (${codigoDoErro(err)})`));
    return { feita: true, texto: `${d.texto.charAt(0).toUpperCase()}${d.texto.slice(1)}` };
  }

  // ───────────────────────────── as peças ─────────────────────────────

  /** As empresas vivas com um dos dois avisos ligado, e a que níveis ele vai. */
  private async regrasLigadas(soEmpresas?: string[], tipo?: TipoDaCentral): Promise<{ tenantId: string; tipo: TipoDaCentral; niveis: NivelDoGestor[] }[]> {
    const so = soEmpresas?.length ? sql`and r.tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
    const tipos = tipo ? [tipo] : [...TIPOS_DA_CENTRAL];
    return linhas(
      await this.db.execute(sql`
        select r.tenant_id::text as "tenantId", r.tipo, r.destinos from mister_aviso_regra r
          join empresa emp on emp.id = r.tenant_id and emp.deleted_at is null
         where r.ligado and r.tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)}) ${so}
         order by r.tenant_id, r.tipo`),
    )
      .map((r) => ({ tenantId: r.tenantId, tipo: r.tipo as TipoDaCentral, niveis: DESTINOS_DA_CENTRAL.filter((d) => (r.destinos ?? []).includes(d)) }))
      .filter((r) => r.niveis.length);
  }

  private async recebe(tenantId: string, tipo: TipoDaCentral, nivel: string): Promise<boolean> {
    return (await this.regrasLigadas([tenantId], tipo)).some((r) => (r.niveis as string[]).includes(nivel));
  }

  /** O acesso de agora: a pessoa viva, o módulo ligado e a loja do caso entre as dela. */
  private async escopoNaLoja(pessoa: { tenantId: string; colaboradorId: string }, unidadeId: string | null): Promise<EscopoDoMister | null> {
    const e = await this.ferramentas.escopoDaTela(pessoa.tenantId, pessoa.colaboradorId);
    if (!e || e.semLoja || (unidadeId && !e.lojas.some((l) => l.id === unidadeId))) return null;
    return (await this.modulos.ativo(pessoa.tenantId, unidadeId, 'mister')) ? e : null;
  }

  private async ligado(pessoa: { tenantId: string; colaboradorId: string }): Promise<Ligado | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        select telefone, ultima_entrada_em as "ultimaEntrada", pausado_em is not null as pausado from mister_vinculo
         where tenant_id = ${pessoa.tenantId}::uuid and colaborador_id = ${pessoa.colaboradorId}::uuid and ligado_em is not null and telefone is not null`),
    );
    return l ? { telefone: String(l.telefone), ultimaEntrada: l.ultimaEntrada ? new Date(l.ultimaEntrada) : null, pausado: l.pausado === true } : null;
  }

  /** Quem tocou ainda pode responder este caso? Se não, a frase do porquê. */
  private async podeResponder(c: CasoParaAVoz, quem: QuemTocou): Promise<EscopoDoMister | string> {
    const v = quem.vinculos.find((x) => x.tenantId === c.tenantId);
    const e = v ? await this.escopoNaLoja({ tenantId: c.tenantId, colaboradorId: v.colaboradorId }, c.unidadeId) : null;
    if (!e) return T.naoESeu;
    return (await this.recebe(c.tenantId, comoNoMister(c.tipo), e.nivel)) ? e : T.desligado;
  }

  private async mensagem(c: CasoParaAVoz, e: EscopoDoMister): Promise<Resposta> {
    return mensagemDoCaso(c, new Date(), { comBotoes: !(await this.numero.semJanela()), dizerALoja: e.lojas.length > 1 });
  }

  private link = (c: CasoParaAVoz) => ({ titulo: 'Ver o caso', url: linkDoCaso(c.caso.id) });
  /** O aviso desligado leva ao caso, que a pessoa ainda pode responder no Regem; a quem perdeu o acesso, só a frase. */
  private recusa = (c: CasoParaAVoz, texto: string): Resposta => ({ texto, ...(texto === T.desligado ? { link: this.link(c) } : {}) });

  private daVez(p: { tenantId: string; unidadeId: string | null; colaboradorId: string }, tipo: TipoDaCentral, ref: string, fase: Fase) {
    return { tenantId: p.tenantId, unidadeId: p.unidadeId, colaboradorId: p.colaboradorId, origem: 'aviso' as const, assunto: tipo, ref, fase };
  }

  /** O cartão do caso, aberto ou renovado: é onde fica a trilha de quem soube. */
  private async abrir(s: Situacao): Promise<{ id: string; entregas: EntregaDoCaso[] }> {
    const [a] = linhas(
      await this.db.execute(sql`
        insert into mister_aviso (tenant_id, unidade_id, tipo, chave, titulo, detalhe, dados)
        values (${s.tenantId}::uuid, ${s.unidadeId}::uuid, ${s.tipo}, ${s.chave}, ${s.titulo}, ${s.detalhe ?? null}, ${JSON.stringify(s.dados ?? {})}::jsonb)
        on conflict (tenant_id, tipo, chave) where situacao = 'aberto'
        do update set visto_em = clock_timestamp(), titulo = excluded.titulo, detalhe = excluded.detalhe, dados = coalesce(mister_aviso.dados, '{}'::jsonb) || excluded.dados
        returning id::text as id, entregas`),
    );
    return { id: a.id, entregas: Array.isArray(a.entregas) ? a.entregas : [] };
  }

  /** A mensagem já saiu (ou não): a trilha que falha não muda isso, e a marca da Central segura a repetição. */
  private async anotar(avisoId: string, x: EntregaDoCaso): Promise<void> {
    await this.db
      .execute(sql`update mister_aviso set entregas = coalesce(entregas, '[]'::jsonb) || ${JSON.stringify([x])}::jsonb where id = ${avisoId}::uuid`)
      .catch((e: unknown) => this.logger.warn(`a trilha do aviso ${avisoId} não foi gravada (${codigoDoErro(e)})`));
  }

  /** O caso acabou: o cartão sai da tela agora, sem esperar a volta. `respondido`: foi por aqui, e ele não abre de novo. */
  private async fechar(c: CasoParaAVoz, respondido: boolean): Promise<void> {
    const dados = respondido ? { fechou: 'respondido', respondidoEm: new Date().toISOString() } : { fechou: 'resolvido' };
    await this.db.execute(sql`
      update mister_aviso set situacao = 'resolvido', resolvido_em = clock_timestamp(), dados = coalesce(dados, '{}'::jsonb) || ${JSON.stringify(dados)}::jsonb
       where tenant_id = ${c.tenantId}::uuid and tipo = ${comoNoMister(c.tipo)} and chave = ${chaveDoCaso(c.caso.id)} and situacao = 'aberto'`);
  }

  private async dizer(quem: QuemTocou, c: CasoParaAVoz | null, r: Resposta): Promise<true> {
    const v = c && quem.vinculos.find((x) => x.tenantId === c.tenantId);
    // A cópia guardada nunca leva o que o cliente escreveu.
    const guardar = c && v ? { tenantId: c.tenantId, unidadeId: c.unidadeId, colaboradorId: v.colaboradorId, tipo: 'resposta' as const, texto: 'Sobre um caso do Atendimento.' } : null;
    await this.numero.enviar(quem.telefone, r, guardar).catch((e: unknown) => this.logger.warn(`a resposta sobre um caso não saiu (${e instanceof FalhaDoEnvioDoMister ? e.motivo : codigoDoErro(e)})`));
    return true;
  }
}
