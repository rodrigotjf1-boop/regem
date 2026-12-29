import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { tipoPelosBytes } from '../admissao/arquivo-da-admissao';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { codigoDoErro } from '../governo/governo.comum';
import { MisterVinculoService } from '../mister/mister-vinculo.service';
import { Cifrado, cifrarArquivo } from './arquivo-guardado';
import { abreOsAparelhos, medirAlcance, quemUsava, resumoDoPin, umAparelho } from './caso-alcance';
import { Fatos, FOLGA_DO_RELOGIO_MS, QuemEOQue, colunasDosFatos, conferirOsFatos, limpo, noRelogioDaLoja, oQueMudou, osFatos, osMesmosFatos } from './caso-fatos';
import { AnexoDoCaso, CasoInteiro, CasoLido, lerCasos, oQueTem } from './caso-lido';
import { perguntasDoCaso } from './caso.frases';
import { osRascunhos } from './caso-textos';
import { TEXTOS, conflito, exigirDaLoja, exigirPresidente, linhas, lojaDaEscrita, nomeDoAutor, proibido, recusar, type Executor } from './dados.comum';
import { deQuemFala } from './de-quem-fala';
import type {
  CompleteiDto, CorrigirCasoDto, DeclareiDto, DesligarAparelhoDto, DesmarcarPassoDto, FotosDoAparelhoDto, JaAviseiDto, NaoAvisarDto, NovoCasoDto, PassoFeitoDto, ResponderDto, SoAVersaoDto,
} from './dto/casos.dto';
import { PinDosDadosService } from './pin-dos-dados.service';
import { EventoNovo, VezDoCasoService } from './vez-do-caso.service';
import { Guardado, oGuardado } from './vez-do-pedido.service';
import { PassoDoRegem, Respostas, marcaDaLoja, valeParaOCaso } from './vazamento.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O arquivo como o multer entrega. */
export interface Enviado { buffer?: Buffer }
/** `voce`: a própria pessoa saiu de todos os aparelhos, e deste também. */
export interface DepoisDoPasso extends Guardado { voce?: boolean }

/** O nome digitado bate com o do computador? Maiúscula e espaço a mais não atrapalham: a mesma régua da tela de aparelhos (ERR-236). */
const mesmoNome = (a: string | null | undefined, b: string | null): boolean => {
  const n = (t: string | null | undefined): string => (t ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  return !!n(b) && n(a) === n(b);
};

/**
 * SE VAZAR (fase CD3; CD-11 e CD-12): o que se grava num caso. O presidente (e o C&O) e o gerente da loja abrem o caso e fazem os passos; as
 * perguntas, a decisão, a correção e o que se avisou são só do presidente.
 *
 * Nada acontece sem o toque de alguém. Os três passos do Regem passam pelos serviços que já existem ("Perdi o celular", do Mister, e o desligar do
 * aparelho) e só aparecem como feitos pelo que o BANCO mostra depois (V142): se a linha do registro não entrar, o passo aparece feito do mesmo jeito.
 */
@Injectable()
export class CasosService {
  private readonly log = new Logger('DadosCasos');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoCasoService,
    private readonly pin: PinDosDadosService,
    private readonly equipamentos: EquipamentoService,
    private readonly modulos: ModuleRef,
  ) {}

  // ── abrir ───────────────────────────────────────────────────────────────────────────

  /**
   * "Sumiu ou vazou": o caso nasce com o que a loja contou e com quantos de cada dado o acesso mostrava. A mesma tentativa é procurada ANTES de
   * conferir o resto (a pessoa da lista pode ter saído entre um toque e outro), e de novo com a fila da empresa na mão (V149).
   */
  async abrir(u: AuthUser, unidade: string | null, d: NovoCasoDto, agora = new Date()): Promise<Guardado> {
    exigirDaLoja(u);
    const loja = await lojaDaEscrita(this.db, u, unidade, d.lojaId);
    const f = osFatos(d, fusoValido(loja.fuso));
    const ja = await this.daChave(this.db, u, loja.id, d, f);
    if (ja) return ja;
    if (d.oQue === 'aparelho' && !(d.aparelho && d.como)) recusar(TEXTOS.qualAparelho, 'QUAL_APARELHO');
    if (d.oQue !== 'aparelho' && (d.aparelho || d.como)) recusar(TEXTOS.soEmAparelho, 'NAO_CABE');
    conferirOsFatos(d.oQue, f, agora);
    const quem = f.usavaId ? await quemUsava(this.db, u, loja.id, f.usavaId) : null;
    const aparelho = f.equipamentoId ? await this.oAparelho(u, loja.id, f.equipamentoId) : null;
    const alcance = await medirAlcance(
      this.db, u.tenantId, { oQue: d.oQue, lojaId: loja.id, quem, aparelho, whatsappNele: f.whatsappNele, dados: f.dados, quantas: f.quantas }, dataNoFusoDaLoja(agora, loja.fuso),
    );
    const colunas = colunasDosFatos(f, { quem, aparelho }, alcance);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any): Promise<Guardado> => {
        // Um contador só para o pedido e o caso: o número diz qual é, sem dizer do que se trata.
        await tx.execute(sql`insert into dados_ajuste (tenant_id) values (${u.tenantId}::uuid) on conflict (tenant_id) do nothing`);
        const [{ proximo_numero: numero }] = linhas(await tx.execute(sql`select proximo_numero from dados_ajuste where tenant_id = ${u.tenantId}::uuid for update`));
        const agoraJa = await this.daChave(tx, u, loja.id, d, f);
        if (agoraJa) return agoraJa;
        const [l] = linhas(
          await tx.execute(sql`
            insert into dados_caso (tenant_id, unidade_id, loja_nome, numero, chave, o_que, aparelho, como, criado_por, criado_por_nome, ${sql.join(colunas.map(([nome]) => sql.raw(nome)), sql`, `)})
            values (${u.tenantId}::uuid, ${loja.id}::uuid, ${loja.nome}, ${Number(numero)}, ${d.chave}::uuid, ${d.oQue}, ${d.aparelho ?? null}, ${d.como ?? null}, ${u.colaboradorId}::uuid, ${nomeDoAutor(u)},
                    ${sql.join(colunas.map(([, valor]) => valor), sql`, `)})
            returning id::text as id, numero, versao`),
        );
        await tx.execute(sql`update dados_ajuste set proximo_numero = proximo_numero + 1 where tenant_id = ${u.tenantId}::uuid`);
        const novo: Guardado = { id: l.id, numero: Number(l.numero), versao: Number(l.versao) };
        await this.vez.anotar(tx, { id: novo.id, tenantId: u.tenantId }, u, { tipo: 'abriu' });
        await this.vez.trilha(tx, { ...novo, lojaId: loja.id }, u, 'dados.caso_abriu', { oQue: d.oQue });
        return novo;
      }),
    );
  }

  /** A mesma tentativa devolve o caso que já nasceu; com outros fatos, ou de outra loja, é outro diálogo. */
  private async daChave(ex: Executor, u: AuthUser, lojaId: string, d: NovoCasoDto, f: Fatos): Promise<Guardado | null> {
    const [c] = await lerCasos(ex, u.tenantId, sql`p.chave = ${d.chave}::uuid`);
    if (!c) return null;
    const igual = c.lojaId === lojaId && c.criadoPor === u.colaboradorId && c.oQue === d.oQue && c.aparelho === (d.aparelho ?? null) && c.como === (d.como ?? null) && osMesmosFatos(c, f);
    if (!igual) throw conflito(TEXTOS.casoJaAberto, 'CHAVE_USADA');
    return oGuardado(c);
  }

  /** Só quem abre "Servidor local" escolhe um aparelho da lista: é a permissão dela. */
  private async oAparelho(u: AuthUser, lojaId: string | null, id: string): Promise<{ id: string; nome: string; tipo: string }> {
    if (!abreOsAparelhos(u)) throw proibido(TEXTOS.passoDosAparelhos, 'SEM_APARELHOS');
    return umAparelho(this.db, u.tenantId, lojaId, id);
  }

  // ── os passos da loja ────────────────────────────────────────────────────────────────

  /** "Já fiz": o dia e a hora são a prova. No boletim, também o número e a foto, se a pessoa quiser. */
  async passo(u: AuthUser, unidade: string | null, id: string, d: PassoFeitoDto, arquivo?: Enviado, agora = new Date()): Promise<Guardado> {
    exigirDaLoja(u);
    const doNumero = limpo(d.numero);
    if (d.passo !== 'boletim' && (doNumero || arquivo)) recusar(TEXTOS.soNoBoletim, 'NAO_CABE');
    const foto = this.oArquivo(arquivo);
    return this.vez.naVez(u, unidade, id, agora, async (tx, x) => {
      const em = noRelogioDaLoja(d.dia, d.hora, fusoValido(x.c.fuso));
      const detalhe = { passo: d.passo, em: em.toISOString(), ...(doNumero ? { numero: doNumero } : {}) };
      const ja = this.vez.repetiu(x, u, d.versao, 'passo', (e) => e.passo === detalhe.passo && e.em === detalhe.em && (e.numero ?? null) === doNumero);
      if (ja) return ja;
      this.vez.conferirPasso(x, u, d.passo);
      if (em.getTime() > agora.getTime() + FOLGA_DO_RELOGIO_MS || !valeParaOCaso(em, x.c)) recusar(TEXTOS.horaDoPasso, 'HORA_INVALIDA');
      if (foto) await this.guardarArquivo(tx, x.c, u, 'boletim', foto);
      return this.vez.mudar(tx, x.c, u, [], [{ tipo: 'passo', detalhe }], 'dados.caso_passo', { passo: d.passo });
    });
  }

  /** Marcou sem querer. O que se anotou antes continua no registro: desmarcar é linha nova. */
  desmarcar(u: AuthUser, unidade: string | null, id: string, d: DesmarcarPassoDto, agora = new Date()): Promise<Guardado> {
    exigirDaLoja(u);
    return this.vez.naVez(u, unidade, id, agora, async (tx, x) => {
      const ja = this.vez.repetiu(x, u, d.versao, 'desmarcou', (e) => e.passo === d.passo);
      if (ja) return ja;
      if (!marcaDaLoja(oQueTem(x.c), d.passo) || !x.feitos[d.passo]) throw conflito(TEXTOS.passoNaoFeito, 'NAO_CABE');
      return this.vez.mudar(tx, x.c, u, [], [{ tipo: 'desmarcou', detalhe: { passo: d.passo } }], 'dados.caso_passo', { passo: d.passo, desmarcou: true });
    });
  }

  /** "Tinha foto de cliente nele?": o Regem não sabe, e só quem usava responde. */
  fotos(u: AuthUser, unidade: string | null, id: string, d: FotosDoAparelhoDto, agora = new Date()): Promise<Guardado> {
    exigirDaLoja(u);
    return this.vez.naVez(u, unidade, id, agora, async (tx, x) => {
      const ja = this.vez.repetiu(x, u, d.versao, 'fotos', (e) => e.tem === d.tem);
      if (ja) return ja;
      if (x.c.oQue !== 'aparelho') throw conflito(TEXTOS.casoNaoCabe, 'NAO_CABE');
      if (x.c.fotosNele === d.tem) return oGuardado(x.c);
      return this.vez.mudar(tx, x.c, u, [sql`fotos_nele = ${d.tem}`], [{ tipo: 'fotos', detalhe: { tem: d.tem } }], 'dados.caso_fotos');
    });
  }

  // ── os passos do Regem ──────────────────────────────────────────────────────────────

  /** "Perdi o celular": o mesmo de Mister › Pessoas. Tira o Regem e o Mister de todos os aparelhos em que a pessoa entrou. */
  async sessoes(u: AuthUser, unidade: string | null, id: string, d: SoAVersaoDto, agora = new Date()): Promise<DepoisDoPasso> {
    const x = await this.podeFazer(u, unidade, id, d.versao, 'sessoes', agora);
    if ('versao' in x) return x;
    const quem = x.c.usavaId as string;
    const feito = await this.vinculo().perdiOCelular(u, quem);
    return { ...(await this.registrar(u, unidade, x.c, { tipo: 'sessoes', detalhe: { de: x.c.usavaNome } }, 'sessoes', agora)), ...(feito.voce ? { voce: true } : {}) };
  }

  /** Desliga o aparelho pareado: ele só volta com um código novo. O computador do servidor deixa de conversar com a nuvem, e a tela pede o nome dele. */
  async aparelho(u: AuthUser, unidade: string | null, id: string, d: DesligarAparelhoDto, agora = new Date()): Promise<DepoisDoPasso> {
    const x = await this.podeFazer(u, unidade, id, d.versao, 'aparelho', agora);
    if ('versao' in x) return x;
    if (x.c.equipamentoTipo === 'servidor_local' && !mesmoNome(d.nome, x.c.equipamentoNome)) throw conflito(TEXTOS.escrevaONome, 'ESCREVA_O_NOME', { nome: x.c.equipamentoNome });
    await this.equipamentos.revogar(u.tenantId, x.c.equipamentoId as string, u.colaboradorId, u.categoria);
    return this.registrar(u, unidade, x.c, { tipo: 'aparelho', detalhe: { nome: x.c.equipamentoNome } }, 'aparelho', agora);
  }

  /** "Já troquei" o PIN: só vale se ele mudou mesmo desde que o caso abriu. O Regem compara os resumos, e nunca vê o número. */
  async pins(u: AuthUser, unidade: string | null, id: string, d: SoAVersaoDto, agora = new Date()): Promise<Guardado> {
    exigirDaLoja(u);
    return this.vez.naVez(u, unidade, id, agora, async (tx, x) => {
      const ja = this.vez.repetiu(x, u, d.versao, 'pins');
      if (ja) return ja;
      this.vez.conferirPasso(x, u, 'pins');
      const [l] = linhas(await tx.execute(sql`select pin_hash from colaborador where id = ${x.c.usavaId}::uuid and tenant_id = ${u.tenantId}::uuid`));
      if (l && resumoDoPin(l.pin_hash) === x.c.usavaPin) throw conflito(TEXTOS.pinIgual, 'PIN_IGUAL');
      return this.vez.mudar(tx, x.c, u, [], [{ tipo: 'pins' }], 'dados.caso_passo', { passo: 'pins' });
    });
  }

  /** O que se confere antes de chamar o serviço que faz: a versão, se o passo é desta pessoa e se ainda falta. */
  private async podeFazer(u: AuthUser, unidade: string | null, id: string, versao: number, passo: Exclude<PassoDoRegem, 'pins'>, agora: Date): Promise<CasoInteiro | Guardado> {
    exigirDaLoja(u);
    const x = await this.vez.olhar(u, unidade, id, agora);
    const ja = this.vez.repetiu(x, u, versao, passo);
    if (ja) return ja;
    this.vez.conferirPasso(x, u, passo);
    return x;
  }
  /** A linha do registro, depois do efeito. Se ela não entrar, o passo aparece feito do mesmo jeito: quem diz é o banco. */
  private async registrar(u: AuthUser, unidade: string | null, c: CasoLido, e: EventoNovo, passo: PassoDoRegem, agora: Date): Promise<Guardado> {
    try {
      return await this.vez.naVez(u, unidade, c.id, agora, (tx, x) => this.vez.mudar(tx, x.c, u, [], [e], 'dados.caso_passo', { passo }));
    } catch (erro) {
      this.log.error(`o passo "${passo}" foi feito e a linha do registro não entrou: ${codigoDoErro(erro)}`);
      return oGuardado(c);
    }
  }
  private vinculo(): MisterVinculoService {
    try {
      return this.modulos.get(MisterVinculoService, { strict: false });
    } catch {
      throw new ServiceUnavailableException({ message: TEXTOS.naoDesligou, code: 'SEM_SERVICO' });
    }
  }

  // ── o presidente ──────────────────────────────────────────────────────────────────────

  /** As perguntas da lei: quem responde é ele. Só o que mudou vem, e o nulo tira a resposta. */
  async responder(u: AuthUser, unidade: string | null, id: string, d: ResponderDto, agora = new Date()): Promise<Guardado> {
    exigirPresidente(u);
    return this.vez.naVez(u, unidade, id, agora, async (tx, x) => {
      const veio = Object.entries(d.respostas) as [keyof Respostas, 'sim' | 'nao' | null][];
      const ja = this.vez.repetiu(x, u, d.versao, 'respostas', (e) => veio.every(([k, r]) => (e.respostas?.[k] ?? null) === r));
      if (ja) return ja;
      this.vez.conferirAcao(x, 'responder');
      if (veio.some(([k]) => !perguntasDoCaso(x.c).includes(k))) throw conflito(TEXTOS.casoNaoCabe, 'NAO_CABE');
      const mudam = veio.filter(([k, r]) => (x.c.respostas[k] ?? null) !== r);
      if (!mudam.length) return oGuardado(x.c);
      const novas = Object.fromEntries(Object.entries({ ...x.c.respostas, ...Object.fromEntries(mudam) }).filter(([, r]) => r));
      return this.vez.mudar(
        tx, x.c, u, [sql`respostas = ${JSON.stringify(novas)}::jsonb`], [{ tipo: 'respostas', detalhe: { respostas: Object.fromEntries(mudam) } }], 'dados.caso_respostas',
      );
    });
  }

  /** Os fatos estavam errados: entram os certos, o alcance é contado de novo, e o registro ganha uma linha com o antes e o agora. */
  async corrigir(u: AuthUser, unidade: string | null, id: string, d: CorrigirCasoDto, agora = new Date()): Promise<Guardado> {
    exigirPresidente(u);
    const { c } = await this.vez.olhar(u, unidade, id, agora);
    const f = osFatos(d, fusoValido(c.fuso));
    const parado = c.versao === d.versao + 1 && osMesmosFatos(c, f);
    if (!parado && c.versao !== d.versao) throw conflito(TEXTOS.casoMudou, 'MUDOU', { versao: c.versao });
    if (parado || osMesmosFatos(c, f)) return oGuardado(c);
    conferirOsFatos(c.oQue, f, agora);
    this.conferirAsDatas(c, f);
    // Quem o caso já tinha não passa pela lista de novo: pode ter saído da loja, e o fato continua sendo dele.
    const quemMudou = f.usavaId !== c.usavaId;
    const quem = f.usavaId ? await quemUsava(this.db, u, c.lojaId, f.usavaId, !quemMudou) : null;
    const qual = f.equipamentoId && f.equipamentoId !== c.equipamentoId ? await this.oAparelho(u, c.lojaId, f.equipamentoId) : null;
    const q: QuemEOQue = {
      quem: quemMudou ? quem : { id: c.usavaId, nome: c.usavaNome, pin: c.usavaPin },
      aparelho: f.equipamentoId !== c.equipamentoId ? qual : { id: c.equipamentoId, nome: c.equipamentoNome, tipo: c.equipamentoTipo },
    };
    const alcance = await medirAlcance(
      this.db, u.tenantId,
      { oQue: c.oQue, lojaId: c.lojaId, quem, aparelho: q.aparelho?.tipo ? { tipo: q.aparelho.tipo } : null, whatsappNele: f.whatsappNele, dados: f.dados, quantas: f.quantas },
      dataNoFusoDaLoja(agora, c.fuso),
    );
    const campos = oQueMudou(c, f, q);
    return this.vez.naVez(u, unidade, id, agora, async (tx, x) => {
      // A contagem foi feita fora daqui: se o caso andou no meio, a pessoa olha de novo.
      if (x.c.versao !== c.versao) {
        if (x.c.versao === d.versao + 1 && osMesmosFatos(x.c, f)) return oGuardado(x.c);
        throw conflito(TEXTOS.casoMudou, 'MUDOU', { versao: x.c.versao });
      }
      return this.vez.mudar(
        tx, x.c, u, colunasDosFatos(f, q, alcance).map(([nome, valor]) => sql`${sql.raw(nome)} = ${valor}`),
        [{ tipo: 'corrigiu', detalhe: { campos, ...(quemMudou ? { trocouQuemUsava: true } : {}) } }], 'dados.caso_corrigiu', { campos: campos.map((k) => k.campo) },
      );
    });
  }
  /** O que já se marcou veio depois de a loja saber: a correção não pode pôr o "soube" depois do aviso. */
  private conferirAsDatas(c: CasoLido, f: Fatos): void {
    const dias = [c.avisouPessoasDia, c.avisouAnpdDia, c.decididoDia, c.declarouDia, c.completouDia].filter((x): x is string => !!x).sort();
    if (dias.length && f.soubeDia > dias[0]) recusar(TEXTOS.soubeDepoisDoAviso, 'HORA_INVALIDA');
  }

  /** "Já avisei": as pessoas, a ANPD ou as duas. Quem avisou, decidiu avisar. O registro guarda o texto que o Regem mostrava na hora. */
  async avisei(u: AuthUser, unidade: string | null, id: string, d: JaAviseiDto, arquivo?: Enviado, agora = new Date()): Promise<Guardado> {
    exigirPresidente(u);
    if (!d.pessoas && !d.anpd) recusar(TEXTOS.avisouQuem, 'AVISOU_QUEM');
    const numero = limpo(d.numero);
    if (numero && !d.anpd) recusar(TEXTOS.numeroSoDaAnpd, 'NAO_CABE');
    if (!d.pessoas && (d.receberam !== undefined || d.porOnde !== undefined)) recusar(TEXTOS.receberamSoDasPessoas, 'NAO_CABE');
    const prova = this.oArquivo(arquivo);
    const [receberam, porOnde] = [d.receberam ?? null, d.porOnde ?? null];
    return this.vez.naVez(u, unidade, id, agora, async (tx, x) => {
      const { c } = x;
      const detalhe = { pessoas: d.pessoas, anpd: d.anpd, dia: d.dia, ...(numero ? { numero } : {}), ...(receberam === null ? {} : { receberam }), ...(porOnde ? { porOnde } : {}) };
      const ja = this.vez.repetiu(
        x, u, d.versao, 'avisou',
        (e) => e.pessoas === d.pessoas && e.anpd === d.anpd && e.dia === d.dia && (e.numero ?? null) === numero && (e.receberam ?? null) === receberam && (e.porOnde ?? null) === porOnde,
      );
      if (ja) return ja;
      if ((d.pessoas && c.avisouPessoasDia) || (d.anpd && c.avisouAnpdDia)) throw conflito(TEXTOS.jaAvisado, 'JA_AVISADO');
      this.vez.conferirAcao(x, 'avisei');
      if (d.dia < c.soubeDia || d.dia > c.hoje) recusar(TEXTOS.diaDoAviso, 'DIA_INVALIDO');
      if (prova) await this.guardarArquivo(tx, c, u, 'aviso', prova);
      const decidiu = c.decisao !== 'avisar';
      // Vindo do "não avisar", o motivo de antes continua no registro, na linha daquela decisão.
      const daDecisao = decidiu
        ? [sql`decisao = 'avisar'`, sql`decidido_dia = ${d.dia}::date`, sql`decidido_em = now()`, sql`decidido_por = ${u.colaboradorId}::uuid`, sql`decidido_por_nome = ${nomeDoAutor(u)}`, sql`motivo = null`, sql`quem_ajudou = null`]
        : [];
      const comODia = d.pessoas ? { ...c, avisouPessoasDia: d.dia } : c;
      const textos = osRascunhos(comODia, x.feitos, await deQuemFala(tx, u, c.lojaId)).filter((r) => (r.id === 'anpd' ? d.anpd : d.pessoas));
      return this.vez.mudar(
        tx, c, u,
        [
          ...daDecisao,
          ...(d.pessoas ? [sql`avisou_pessoas_dia = ${d.dia}::date`, sql`receberam = ${receberam}::int`, sql`avisou_por = ${porOnde}::text`] : []),
          ...(d.anpd ? [sql`avisou_anpd_dia = ${d.dia}::date`, sql`anpd_numero = ${numero}::text`] : []),
        ],
        [...(decidiu ? [{ tipo: 'decidiu' as const, detalhe: { decisao: 'avisar' } }] : []), { tipo: 'avisou', detalhe: { ...detalhe, textos: textos.map(({ para, texto }) => ({ para, texto })) } }],
        'dados.caso_avisou', { pessoas: d.pessoas, anpd: d.anpd, dia: d.dia, comProva: !!prova },
      );
    });
  }

  /** "Não vou avisar": com o motivo escrito e o PIN. O Regem não diz se está certo; guarda quem decidiu e por quê. */
  async naoAvisar(u: AuthUser, unidade: string | null, id: string, d: NaoAvisarDto, agora = new Date()): Promise<Guardado> {
    exigirPresidente(u);
    const motivo = limpo(d.motivo);
    if (!motivo || motivo.length < 10) recusar(TEXTOS.dizOMotivo, 'FALTA_O_MOTIVO');
    const quemAjudou = limpo(d.quemAjudou);
    const igual = (e: Record<string, any>): boolean => e.decisao === 'nao_avisar' && e.motivo === motivo && (e.quemAjudou ?? null) === quemAjudou;
    const antes = await this.vez.olhar(u, unidade, id, agora);
    const ja = this.vez.repetiu(antes, u, d.versao, 'decidiu', igual);
    if (ja) return ja;
    this.vez.conferirAcao(antes, 'nao_avisar');
    await this.pin.conferir(u, `caso:${antes.c.id}`, d.pin, antes.c.lojaId);
    return this.vez.naVez(u, unidade, id, agora, async (tx, x) => {
      const feito = this.vez.repetiu(x, u, d.versao, 'decidiu', igual);
      if (feito) return feito;
      this.vez.conferirAcao(x, 'nao_avisar');
      return this.vez.mudar(
        tx, x.c, u,
        [
          sql`decisao = 'nao_avisar'`, sql`decidido_dia = ${x.c.hoje}::date`, sql`decidido_em = now()`, sql`decidido_por = ${u.colaboradorId}::uuid`, sql`decidido_por_nome = ${nomeDoAutor(u)}`,
          sql`motivo = ${motivo}`, sql`quem_ajudou = ${quemAjudou}::text`,
        ],
        [{ tipo: 'decidiu', detalhe: { decisao: 'nao_avisar', motivo, ...(quemAjudou ? { quemAjudou } : {}) } }], 'dados.caso_decidiu',
      );
    });
  }

  /** "Já disse à ANPD" que as pessoas receberam. A foto do comprovante é opcional. */
  async declarei(u: AuthUser, unidade: string | null, id: string, d: DeclareiDto, arquivo?: Enviado, agora = new Date()): Promise<Guardado> {
    exigirPresidente(u);
    const foto = this.oArquivo(arquivo);
    return this.marcarODia(u, unidade, id, d, { tipo: 'declarou', acao: 'declarei', trilha: 'dados.caso_declarou', coluna: 'declarou_dia', depoisDe: 'avisouPessoasDia' }, foto, agora);
  }
  /** "Já completei": o que tinha ficado sem resposta no aviso à ANPD. */
  completei(u: AuthUser, unidade: string | null, id: string, d: CompleteiDto, agora = new Date()): Promise<Guardado> {
    exigirPresidente(u);
    return this.marcarODia(u, unidade, id, d, { tipo: 'completou', acao: 'completei', trilha: 'dados.caso_completou', coluna: 'completou_dia', depoisDe: 'avisouAnpdDia' }, null, agora);
  }
  private marcarODia(
    u: AuthUser, unidade: string | null, id: string, d: { versao: number; dia: string },
    o: { tipo: 'declarou' | 'completou'; acao: 'declarei' | 'completei'; trilha: 'dados.caso_declarou' | 'dados.caso_completou'; coluna: string; depoisDe: 'avisouPessoasDia' | 'avisouAnpdDia' },
    foto: Cifrado | null, agora: Date,
  ): Promise<Guardado> {
    return this.vez.naVez(u, unidade, id, agora, async (tx, x) => {
      const ja = this.vez.repetiu(x, u, d.versao, o.tipo, (e) => e.dia === d.dia);
      if (ja) return ja;
      this.vez.conferirAcao(x, o.acao);
      if (d.dia < (x.c[o.depoisDe] as string) || d.dia > x.c.hoje) recusar(TEXTOS.diaDepoisDoAviso, 'DIA_INVALIDO');
      if (foto) await this.guardarArquivo(tx, x.c, u, 'declaracao', foto);
      return this.vez.mudar(tx, x.c, u, [sql`${sql.raw(o.coluna)} = ${d.dia}::date`], [{ tipo: o.tipo, detalhe: { dia: d.dia } }], o.trilha, { dia: d.dia, ...(foto ? { comProva: true } : {}) });
    });
  }

  // ── os arquivos do caso ────────────────────────────────────────────────────────────

  /** O tipo sai dos bytes, nunca do nome (V127). Cifrado aqui: a linha do caso não espera pela conta. */
  private oArquivo(enviado?: Enviado): Cifrado | null {
    if (!enviado) return null;
    const bytes = enviado.buffer ?? Buffer.alloc(0);
    const mime = tipoPelosBytes(bytes);
    return mime ? cifrarArquivo(bytes, mime) : recusar(TEXTOS.provaDoAviso, 'ARQUIVO_INVALIDO');
  }
  /** A prova fica: a mesma, mandada de novo, não entra duas vezes. */
  private async guardarArquivo(tx: Executor, c: CasoLido, u: AuthUser, tipo: AnexoDoCaso['tipo'], a: Cifrado): Promise<void> {
    await tx.execute(sql`
      insert into dados_anexo (tenant_id, caso_id, tipo, conteudo, mime, bytes, sha256, criado_por, criado_por_nome)
      values (${c.tenantId}::uuid, ${c.id}::uuid, ${tipo}, ${a.conteudo}, ${a.mime}, ${a.bytes}, ${a.sha256}, ${u.colaboradorId}::uuid, ${nomeDoAutor(u)})
      on conflict (caso_id, tipo, sha256) where caso_id is not null do nothing`);
  }
}
