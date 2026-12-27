import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { linkWaMe } from '../admissao/comum/mensagem-ao-trabalhador';
import { PedidoEmAndamentoError, esquecerNaTransacao } from '../cliente/esquecer-cliente';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { Pessoa, acharAPessoa } from './a-pessoa';
import { TEXTOS, anotarNoPedido, conflito, exigirPresidente, lerEventos, recusar, type Executor } from './dados.comum';
import * as f from './dados.frases';
import { confirmouEscrevendo, fraseQueConfirma } from './dados.regras';
import type { ApagarDadosDto, AvisarDoCashbackDto } from './dto/dados-da-loja.dto';
import { canalDaPessoa, mandarPeloCanal } from './mandar-a-pessoa';
import { porQuem } from './o-cadastro';
import { Contagem, contarDaPessoa, mesmaContagem } from './o-que-tem';
import type { PedidoComConta, PedidoLido } from './pedido-lido';
import { PedidosLeituraService } from './pedidos-leitura.service';
import { PinDosDadosService } from './pin-dos-dados.service';
import { Guardado, VezDoPedidoService, oGuardado } from './vez-do-pedido.service';

/**
 * A mensagem à pessoa: foi pelo WhatsApp da loja, ou o presidente a manda. `foi` nulo: o mesmo toque de novo, e a primeira vez ainda está mandando.
 * `waMe` leva o telefone dela: vem só nesta resposta, nunca de novo.
 */
export interface MensagemAPessoa { foi: boolean | null; texto: string; waMe: string | null }
export type Apagado = Guardado & { resposta: MensagemAPessoa };
export type CashbackAvisado = Guardado & { mensagem: MensagemAPessoa };

/** O Regem prova que o telefone é dela quando o código que foi a ele voltou certo. */
const celularProvado = (p: PedidoLido, cadastro: { celular: string | null } | null): string | null => (p.prova === 'codigo' ? (cadastro?.celular ?? null) : null);

/**
 * APAGAR OS DADOS DE UMA PESSOA PELA TELA (CD-2): só o presidente (e o C&O), escrevendo "apagar" e o número, com o PIN de aprovação. A limpeza é a
 * da porta única (`esquecer-cliente.ts`): o que sai e o que fica é o mapa que diz. A contagem que a pessoa viu na gaveta volta no corpo e é refeita
 * aqui, com tudo travado: se algo mudou, nada sai.
 */
@Injectable()
export class ApagarService {
  private readonly log = new Logger('DadosApagar');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoPedidoService,
    private readonly leitura: PedidosLeituraService,
    private readonly pin: PinDosDadosService,
    private readonly cloud: WhatsappCloudService,
    private readonly whatsapp: WhatsappService,
  ) {}

  private get deps() {
    return { db: this.db, cloud: this.cloud, whatsapp: this.whatsapp };
  }

  async apagar(u: AuthUser, unidade: string | null, id: string, d: ApagarDadosDto, agora = new Date()): Promise<Apagado> {
    exigirPresidente(u);
    const v = await this.vez.olhar(u, unidade, id, agora);
    if (await this.jaApaguei(this.db, v.p, u, d.versao)) return this.oQueJaFoi(v.p, u);
    this.vez.conferirVersao(v.p, d.versao);
    this.vez.conferirAcao(v, u, 'apagar');
    this.exigirAFrase('apagar', v.p.numero, d.escrito);
    await this.daPessoa(this.db, v.p, d.visto, false);
    await this.pin.conferir(u, `pedido:${v.p.id}`, d.pin, v.p.lojaId);
    // Por onde a resposta vai sair, lido enquanto a conversa ainda existe.
    const celular = celularProvado(v.p, v.cadastro);
    const canal = celular ? await canalDaPessoa(this.db, u.tenantId, celular) : null;

    const r = await this.vez.naVez(u, unidade, id, agora, async (tx, na) => {
      const { p } = na;
      if (await this.jaApaguei(tx, p, u, d.versao)) return { repetido: p };
      this.vez.conferirVersao(p, d.versao);
      this.vez.conferirAcao(na, u, 'apagar');
      const { pessoa, contagem } = await this.daPessoa(tx, p, d.visto, true);
      try {
        await esquecerNaTransacao(tx, pessoa, 'cliente', 'candidato');
      } catch (e) {
        // Um pedido que entrou no meio: a transação inteira volta, e nada muda.
        if (e instanceof PedidoEmAndamentoError) throw emAndamento([null]);
        throw e;
      }
      await this.vez.fecharCodigo(tx, p);
      const feito = await this.vez.mudar(
        tx, p, u,
        [sql`desfecho = 'apagado', feito_dia = ${p.hoje}::date, feito_em = now(), resultado = ${JSON.stringify({ contagem })}::jsonb`, this.vez.quem('feito_por', u)],
        { tipo: 'fechou', detalhe: { como: 'apagado' } }, 'dados.apagou', { contagem },
      );
      return { feito, contagem, nome: p.nome };
    });
    if (r.repetido) return this.oQueJaFoi(r.repetido, u);

    const texto = f.respostaDepoisDeApagar(r.nome, v.p.numero, r.contagem, await this.leitura.assinatura(u, v.p.loja));
    const foi = canal ? await mandarPeloCanal(this.deps, u.tenantId, canal, texto, { naConversa: false }, this.log) : false;
    if (celular) await this.anotar(v.p, u, 'respondeu', foi);
    return { ...r.feito, resposta: { foi, texto, waMe: foi || !celular ? null : linkWaMe(celular, [{ texto }]) } };
  }

  /**
   * Avisar do cashback que some junto, antes de apagar. O texto é o que o presidente deixou na caixa; vai ao celular que o código provou. Não fecha
   * nada, e o prazo continua contando.
   */
  async avisarDoCashback(u: AuthUser, unidade: string | null, id: string, d: AvisarDoCashbackDto, agora = new Date()): Promise<CashbackAvisado> {
    exigirPresidente(u);
    const texto = d.texto.replace(/\r\n/g, '\n').trim();
    if (texto.length < 10) recusar('texto: de 10 a 700 letras.', 'CORPO_INVALIDO');
    const r = await this.vez.naVez(u, unidade, id, agora, async (tx, na) => {
      const { p, cadastro } = na;
      if (await this.vez.jaFoi(tx, p, u, d.versao, 'cashback_avisado')) return { repetido: p };
      this.vez.conferirVersao(p, d.versao);
      const quem = porQuem(p);
      const pessoa = quem ? await acharAPessoa(tx, u.tenantId, quem, { comVaga: true }) : null;
      const contagem = pessoa ? await contarDaPessoa(tx, pessoa) : null;
      this.vez.conferirAcao({ ...na, para: this.leitura.paraAsAcoes(p, cadastro, contagem) }, u, 'cashback');
      this.exigirAFrase('enviar', p.numero, d.escrito);
      // A vez fica reservada pela versão, e a rede vem depois do commit (V167): dois toques não mandam duas mensagens.
      await tx.execute(sql`update dados_pedido set versao = versao + 1, atualizado_em = now() where id = ${p.id}::uuid and tenant_id = ${p.tenantId}::uuid`);
      return { p, celular: celularProvado(p, cadastro) as string };
    });
    if (r.repetido) return { ...oGuardado(r.repetido), mensagem: { foi: await this.foiMesmo(r.repetido, 'cashback_avisado'), texto, waMe: null } };

    const canal = await canalDaPessoa(this.db, u.tenantId, r.celular);
    const foi = canal ? await mandarPeloCanal(this.deps, u.tenantId, canal, texto, { naConversa: true }, this.log) : false;
    await this.anotar(r.p, u, 'cashback_avisado', foi, texto.length);
    return { ...oGuardado(r.p), versao: r.p.versao + 1, mensagem: { foi, texto, waMe: foi ? null : linkWaMe(r.celular, [{ texto }]) } };
  }

  private exigirAFrase(verbo: 'apagar' | 'enviar', numero: number, escrito: string): void {
    if (!confirmouEscrevendo(verbo, numero, escrito)) recusar(`Para confirmar, escreva: ${fraseQueConfirma(verbo, numero)}`, 'FALTA_A_FRASE');
  }

  /** A pessoa e o que a loja tem dela, agora. Recusa com pedido em andamento e quando a contagem não é a que foi vista. */
  private async daPessoa(ex: Executor, p: PedidoComConta, visto: Contagem, travar: boolean): Promise<{ pessoa: Pessoa; contagem: Contagem }> {
    const quem = porQuem(p);
    const pessoa = quem ? await acharAPessoa(ex, p.tenantId, quem, { travar, comVaga: true }) : null;
    if (!pessoa) throw conflito(TEXTOS.mudou, 'MUDOU', { versao: p.versao });
    if (pessoa.emAndamento.length) throw emAndamento(pessoa.emAndamento);
    const contagem = await contarDaPessoa(ex, pessoa);
    if (!mesmaContagem(contagem, visto)) throw conflito(TEXTOS.contagemMudou, 'CONTAGEM_MUDOU');
    return { pessoa, contagem };
  }

  private async jaApaguei(ex: Executor, p: PedidoLido, u: AuthUser, versao: number): Promise<boolean> {
    return p.desfecho === 'apagado' && (await this.vez.jaFoi(ex, p, u, versao, 'fechou', { como: 'apagado' }));
  }

  /** O mesmo toque de novo: o que foi feito, e a resposta para copiar (o telefone já não existe no Regem). */
  private async oQueJaFoi(p: PedidoComConta, u: AuthUser): Promise<Apagado> {
    const texto = f.respostaDepoisDeApagar(null, p.numero, p.resultado.contagem as Contagem, await this.leitura.assinatura(u, p.loja));
    return { ...oGuardado(p), resposta: { foi: await this.foiMesmo(p, 'respondeu'), texto, waMe: null } };
  }

  /** A mensagem foi mesmo? Nulo: não há nada anotado ainda, e ela só não teria por onde ir quando o telefone não foi provado. */
  private async foiMesmo(p: PedidoLido, tipo: 'respondeu' | 'cashback_avisado'): Promise<boolean | null> {
    const e = (await lerEventos(this.db, p.tenantId, p.id)).filter((x) => x.tipo === tipo).pop();
    return e ? e.detalhe.foi === true : p.prova === 'codigo' ? null : false;
  }

  /** O que aconteceu com a mensagem, depois dela. O que já foi feito está gravado: a falha aqui não vira erro na tela. */
  private async anotar(p: PedidoLido, u: AuthUser, tipo: 'respondeu' | 'cashback_avisado', foi: boolean, letras?: number): Promise<void> {
    try {
      await this.db.transaction(async (tx: any) => {
        await anotarNoPedido(tx, p.id, u, tipo, { foi });
        if (tipo === 'cashback_avisado') await this.vez.trilha(tx, u, 'dados.cashback', p, { foi, letras });
      });
    } catch (e: any) {
      this.log.warn(`não deu para anotar "${tipo}" no pedido nº ${p.numero} (${e?.code ?? 'erro'})`);
    }
  }
}

const emAndamento = (numeros: readonly (number | null)[]) => conflito(f.seguraPeloPedido(numeros) as string, 'PEDIDO_EM_ANDAMENTO');
