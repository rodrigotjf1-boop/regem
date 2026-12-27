import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { emailADiretoria, escaparHtml } from '../../common/email-a-diretoria';
import { emailLigado, mandarEmail } from '../../common/mailer';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { emailParaEnvio, linkDoWhatsapp } from '../compras/pedido-texto';
import { codigoDoErro, lerAdvogado } from '../governo/governo.comum';
import { CasoInteiro, EnvioDoCaso, ParaOnde, avisouADms } from './caso-lido';
import { DeQuemFala, comOsRascunhos, comoEleEscreveu, oQueVaiADms, osRascunhos } from './caso-textos';
import { TEXTOS, conflito, exigirPresidente, linhas, nomeDoAutor, recusar } from './dados.comum';
import { confirmouEscrevendo, fraseQueConfirma } from './dados.regras';
import { deQuemFala } from './de-quem-fala';
import type { MandarAoAdvogadoDto, SoAVersaoDto } from './dto/casos.dto';
import { PinDosDadosService } from './pin-dos-dados.service';
import { VezDoCasoService } from './vez-do-caso.service';
import { Guardado, oGuardado } from './vez-do-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O mesmo texto, já mandado há menos que isto, não sai de novo: a resposta da primeira vez se perdeu no caminho. */
const JA_FOI_MS = 10 * 60_000;
/** O endereço que abre o WhatsApp tem um tamanho que cabe. Passou dele, vai só o texto, e os rascunhos se copiam na tela. */
const CABE_NO_ENDERECO = 6000;

/** Como acabou: `mandado`; `nao_saiu` (dá para tentar de novo); `nao_sei` (pode ter saído); `aberto` (o WhatsApp de quem clicou, com o texto escrito). */
export type ComoFoi = 'mandado' | 'nao_saiu' | 'nao_sei' | 'aberto';
interface DetalheDoEnvio { nome?: string | null; porOnde?: 'email' | 'whatsapp' }
export interface Mandado extends Guardado {
  situacao: ComoFoi;
  /** Só do WhatsApp: o endereço que a tela abre. `semRascunhos`: eles não couberam nele. */
  link?: string;
  semRascunhos?: boolean;
}

/**
 * O QUE SAI DA LOJA POR AQUI num caso de vazamento: o aviso à DMS e o pedido de ajuda ao advogado (CD-11). Só do presidente, só com um toque dele, e
 * nada mais: o aviso às pessoas e à ANPD é ele quem manda, por fora (CD-12).
 *
 * A ordem é a dos outros envios do Regem: confere, reserva a linha, manda FORA da transação (V167) e grava como acabou. Ninguém manda duas vezes ao
 * mesmo tempo (o índice único do "mandando"), e o que não teve resposta aparece como "não sei", nunca como feito (V142). O envio não muda o caso: a
 * versão continua a mesma.
 */
@Injectable()
export class CasoEnviosService {
  private readonly log = new Logger('DadosCasos');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoCasoService,
    private readonly pin: PinDosDadosService,
  ) {}

  /** "Avisar a DMS": as linhas que a tela mostrou, e só elas, à Diretoria. Já avisada, devolve como está. */
  async dms(u: AuthUser, unidade: string | null, id: string, d: SoAVersaoDto, agora = new Date()): Promise<Mandado> {
    exigirPresidente(u);
    const x = await this.vez.olhar(u, unidade, id, agora);
    if (avisouADms(x.envios)) return { ...oGuardado(x.c), situacao: 'mandado' };
    this.cabe(x, d.versao, 'dms');
    if (!emailLigado()) throw this.semEmail();
    const { marca } = await deQuemFala(this.db, u, x.c.lojaId);
    const texto = oQueVaiADms(x.c, { marca }).map((l) => `${l.rotulo}: ${l.valor}`).join('\n');
    const envio = await this.reservar(u, unidade, id, d.versao, { para: 'dms', texto, ja: (y) => !!avisouADms(y.envios) }, agora);
    if (!envio) return { ...oGuardado(x.c), situacao: 'mandado' };
    let semResposta = false;
    const r = await emailADiretoria(this.db, { assunto: this.assunto(x, marca), texto, html: this.corpo(texto) }, async (para, assunto, html, comoTexto) => {
      const { situacao } = await mandarEmail({ para, assunto, html, texto: comoTexto });
      semResposta ||= situacao === 'nao_sei';
      return situacao === 'mandado';
    });
    return this.acabou(u, x, 'dms', envio, r === 'enviado' || r === 'parcial' ? 'mandado' : semResposta ? 'nao_sei' : 'nao_saiu');
  }

  /**
   * "Mandar ao advogado": o texto que o presidente conferiu, com os rascunhos de agora embaixo. Por e-mail, quem manda é o Regem, com a frase escrita e
   * o PIN; pelo WhatsApp, só abre a conversa no aparelho de quem clica, e quem manda é ele.
   */
  async advogado(u: AuthUser, unidade: string | null, id: string, d: MandarAoAdvogadoDto, agora = new Date()): Promise<Mandado> {
    exigirPresidente(u);
    const x = await this.vez.olhar(u, unidade, id, agora);
    this.cabe(x, d.versao, 'advogado');
    const quem = await lerAdvogado(this.db, u.tenantId);
    if (!quem) throw conflito(TEXTOS.semAdvogado, 'SEM_ADVOGADO');
    const texto = comoEleEscreveu(d.texto);
    if (texto.length < 10) recusar(TEXTOS.escrevaOTexto, 'FALTA_O_TEXTO');
    const fala = await deQuemFala(this.db, u, x.c.lojaId);
    return d.porOnde === 'whatsapp' ? this.pelaConversa(u, x, texto, fala, quem) : this.porEmail(u, unidade, x, d, texto, fala, quem, agora);
  }

  private async pelaConversa(u: AuthUser, x: CasoInteiro, texto: string, fala: DeQuemFala, quem: { escritorio: string | null; whatsapp: string | null }): Promise<Mandado> {
    if (!quem.whatsapp) throw conflito(TEXTOS.semWhatsappDoAdvogado, 'SEM_WHATSAPP');
    const inteiro = comOsRascunhos(texto, osRascunhos(x.c, x.feitos, fala));
    const cabe = encodeURIComponent(inteiro).length <= CABE_NO_ENDERECO;
    const vai = cabe ? inteiro : texto;
    await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`
        insert into dados_caso_envio (tenant_id, caso_id, para, por_onde, texto, situacao, por_id, por_nome, resolvido_em)
        values (${x.c.tenantId}::uuid, ${x.c.id}::uuid, 'advogado', 'whatsapp', ${vai}, 'aberto', ${u.colaboradorId}::uuid, ${nomeDoAutor(u)}, now())`);
      await this.anotar(tx, u, x, 'advogado', 'aberto', { nome: quem.escritorio, porOnde: 'whatsapp' });
    });
    return { ...oGuardado(x.c), situacao: 'aberto', link: linkDoWhatsapp(quem.whatsapp, vai), ...(cabe ? {} : { semRascunhos: true }) };
  }

  private async porEmail(
    u: AuthUser, unidade: string | null, x: CasoInteiro, d: MandarAoAdvogadoDto, texto: string, fala: DeQuemFala, quem: { escritorio: string | null; email: string | null }, agora: Date,
  ): Promise<Mandado> {
    const { c } = x;
    if (!quem.email) throw conflito(TEXTOS.semEmailDoAdvogado, 'SEM_EMAIL');
    if (!emailLigado()) throw this.semEmail();
    const inteiro = comOsRascunhos(texto, osRascunhos(c, x.feitos, fala));
    if (this.jaFoi(x, u, inteiro, agora)) return { ...oGuardado(c), situacao: 'mandado' };
    if (!confirmouEscrevendo('enviar', c.numero, d.escrito)) recusar(`Para confirmar, escreva: ${fraseQueConfirma('enviar', c.numero)}`, 'FALTA_A_FRASE');
    await this.pin.conferir(u, `caso:${c.id}`, d.pin, c.lojaId);
    const envio = await this.reservar(u, unidade, c.id, d.versao, { para: 'advogado', texto: inteiro, ja: (y) => this.jaFoi(y, u, inteiro, agora) }, agora);
    if (!envio) return { ...oGuardado(c), situacao: 'mandado' };
    const [eu] = linhas(await this.db.execute(sql`select email from colaborador where id = ${u.colaboradorId}::uuid and tenant_id = ${u.tenantId}::uuid`));
    const responderPara = emailParaEnvio(eu?.email);
    const pe = `Esta mensagem saiu pelo Regem, o sistema da loja. ${responderPara ? `A sua resposta vai para ${responderPara}.` : 'Responda a quem mandou, e não a este endereço.'}`;
    const r = await mandarEmail({
      para: quem.email, assunto: this.assunto(x, fala.marca), texto: `${inteiro}\n\n${pe}`, html: this.corpo(inteiro, pe), ...(responderPara ? { responderPara } : {}), chave: envio,
    });
    return this.acabou(u, x, 'advogado', envio, r.situacao === 'mandado' ? 'mandado' : r.situacao === 'nao_sei' ? 'nao_sei' : 'nao_saiu', { nome: quem.escritorio, porOnde: 'email' });
  }

  /** O mesmo texto, mandado por esta pessoa há pouco, e que saiu. */
  private jaFoi(x: CasoInteiro, u: AuthUser, texto: string, agora: Date): boolean {
    const mesmo = (e: EnvioDoCaso): boolean => e.para === 'advogado' && e.porOnde === 'email' && e.situacao === 'mandado' && e.porId === u.colaboradorId && e.texto === texto;
    return x.envios.some((e) => mesmo(e) && agora.getTime() - e.em.getTime() < JA_FOI_MS);
  }

  private cabe(x: CasoInteiro, versao: number, acao: 'dms' | 'advogado'): void {
    this.vez.conferirVersao(x, versao);
    this.vez.conferirAcao(x, acao);
  }

  /**
   * A linha do envio, antes da rede: é ela que impede o segundo. Nulo: enquanto este toque esperava a vez, o mesmo envio já saiu (`ja`). O que ficou
   * parado sem resposta vira "não sei".
   */
  private reservar(u: AuthUser, unidade: string | null, id: string, versao: number, o: { para: ParaOnde; texto: string; ja: (x: CasoInteiro) => boolean }, agora: Date): Promise<string | null> {
    return this.vez.naVez(u, unidade, id, agora, async (tx, x) => {
      if (o.ja(x)) return null;
      this.cabe(x, versao, o.para);
      if (x.envios.some((e) => e.para === o.para && e.situacao === 'mandando')) throw conflito(TEXTOS.envioEmCurso, 'ENVIO_EM_CURSO');
      await tx.execute(sql`
        update dados_caso_envio set situacao = 'nao_sei', resolvido_em = now()
         where tenant_id = ${x.c.tenantId}::uuid and caso_id = ${x.c.id}::uuid and para = ${o.para} and situacao = 'mandando'`);
      const [l] = linhas(
        await tx.execute(sql`
          insert into dados_caso_envio (tenant_id, caso_id, para, por_onde, texto, por_id, por_nome)
          values (${x.c.tenantId}::uuid, ${x.c.id}::uuid, ${o.para}, 'email', ${o.texto}, ${u.colaboradorId}::uuid, ${nomeDoAutor(u)}) returning id::text as id`),
      );
      return String(l.id);
    });
  }

  /** Como acabou, gravado depois da rede. Sem conseguir gravar, a resposta é "não sei": é o que a tela vai ler. */
  private async acabou(u: AuthUser, x: CasoInteiro, para: ParaOnde, envio: string, foi: Exclude<ComoFoi, 'aberto'>, detalhe: DetalheDoEnvio = {}): Promise<Mandado> {
    try {
      await this.db.transaction(async (tx: any) => {
        await tx.execute(sql`
          update dados_caso_envio set situacao = ${foi}, resolvido_em = now()
           where id = ${envio}::uuid and tenant_id = ${x.c.tenantId}::uuid and situacao in ('mandando', 'nao_sei')`);
        await this.anotar(tx, u, x, para, foi, detalhe);
      });
      return { ...oGuardado(x.c), situacao: foi };
    } catch (e) {
      this.log.error(`o envio (${para}) acabou como "${foi}" e isso não entrou no banco: ${codigoDoErro(e)}`);
      return { ...oGuardado(x.c), situacao: foi === 'mandado' ? 'nao_sei' : foi };
    }
  }

  /** O nome de quem recebeu fica no caso; na trilha, só por onde foi e como acabou. */
  private async anotar(tx: any, u: AuthUser, x: CasoInteiro, para: ParaOnde, situacao: ComoFoi, { nome, porOnde }: DetalheDoEnvio): Promise<void> {
    const como = { situacao, ...(porOnde ? { porOnde } : {}) };
    await this.vez.anotar(tx, x.c, u, { tipo: para, detalhe: { ...como, ...(nome ? { nome } : {}) } });
    await this.vez.trilha(tx, x.c, u, para === 'dms' ? 'dados.caso_dms' : 'dados.caso_advogado', como);
  }

  private assunto(x: CasoInteiro, marca: string): string {
    return `Caso de dados nº ${x.c.numero}, ${marca}`.replace(/\s+/g, ' ');
  }
  private corpo(texto: string, pe = ''): string {
    const letra = 'font-family:Helvetica,Arial,sans-serif';
    const corpo = `<div style="${letra};font-size:15px;line-height:1.5;color:#0F2230;white-space:pre-line">${escaparHtml(texto)}</div>`;
    return pe ? `${corpo}<p style="${letra};font-size:12px;color:#5B6B78;margin-top:24px">${escaparHtml(pe)}</p>` : corpo;
  }
  private semEmail() {
    return new ServiceUnavailableException({ message: TEXTOS.emailDesligado, code: 'EMAIL_DESLIGADO' });
  }
}
