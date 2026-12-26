import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { conflito, exigirPresidente, linhas, quemFaz, type QuemFaz } from '../contas-a-pagar/contas.comum';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { anotarNaAgenda, exigirAgenda } from './agenda.comum';
import { nomeNaMensagem, ONDE_FICAM_OS_AJUSTES } from './agenda.textos';
import { BaseDaAgenda } from './base-da-agenda.service';
import { exigirContatoDeAntes, lerContador, linkParaPerguntar, marcaDoContato, perguntaEscrita, perguntaParaLer, type ParaQuemVai, type PerguntaParaLer } from './contador-e-mes';
import { MandarPerguntaDto } from './dto/agenda-obrigacoes.dto';
import { exigirAcao, GravacaoDaAgenda, travar, type SaidaDaAgenda } from './gravacao-da-agenda.service';
import type { Obrigacao } from './obrigacao-da-agenda';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PERGUNTA AO CONTADOR MANDADA PELO REGEM (AO-3 e AO-4), pelo WhatsApp da loja. Só com o "sim" da pessoa, na tela ou na conversa com o
// Mister; só para o contato que ela viu; e uma mensagem por vez: outro toque nos dois minutos seguintes não manda de novo. Vai só o texto da
// pergunta, sem nenhum número da loja. O envio fica entre duas gravações: a vez é reservada antes, e o que aconteceu é anotado depois.

/** O tempo em que outro toque é o mesmo pedido, e em que o envio que ficou sem resposta não se repete. */
export const MINUTOS_DA_VEZ = 2;

const ONDE_LIGAR = 'Delivery › WhatsApp';
const TEXTOS = {
  semContato: `Falta o WhatsApp do contador. Cadastre em ${ONDE_FICAM_OS_AJUSTES}.`,
  desligada: `Mandar pelo WhatsApp da loja está desligado em ${ONDE_FICAM_OS_AJUSTES}.`,
  semWhatsapp: `O WhatsApp da loja não está ligado ao Regem. Nada foi mandado: ligue em ${ONDE_LIGAR}, ou mande do seu.`,
  incerto: 'O WhatsApp da loja não respondeu, e não sei se a mensagem foi. Confira na conversa com o contador antes de mandar de novo.',
  falhou: `O WhatsApp da loja recusou a mensagem. Nada foi mandado: confira em ${ONDE_LIGAR} se ele está ligado, ou mande do seu.`,
} as const;

/** A pergunta pronta, para a pessoa ler antes. Quando não dá para o Regem mandar, o `link` abre o WhatsApp dela. */
export type PerguntaPronta = PerguntaParaLer & { obrigacao: Obrigacao; nome: string; link: string };
/** `repetida`: o pedido de agora há pouco, já mandado. `anotada: false`: a mensagem foi, e o que não deu foi registrar. */
export type PerguntaMandada = ParaQuemVai & { texto: string; repetida: boolean; anotada: boolean };

@Injectable()
export class PerguntaAoContadorService {
  private readonly logger = new Logger(PerguntaAoContadorService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDaAgenda,
    private readonly gravacao: GravacaoDaAgenda,
    private readonly whatsapp: WhatsappService,
  ) {}

  async preparar(user: AuthUser, unidade: string | null, obrigacaoId: string): Promise<PerguntaPronta> {
    exigirAgenda();
    exigirPresidente(user);
    const { v, o } = await this.base.achar(user, unidade, obrigacaoId);
    exigirAcao(o, 'perguntar');
    const contador = await lerContador(this.db, user.tenantId);
    const p = perguntaParaLer(contador, v.ajuste, o);
    return { ...p, obrigacao: o, nome: nomeNaMensagem(o), link: linkParaPerguntar(contador, p.texto) };
  }

  /** "Mandar" na tela: o texto que a pessoa leu e mudou, só para o contato que ela viu. Devolve a gaveta de agora. */
  async pelaTela(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<SaidaDaAgenda & ParaQuemVai & { anotada: boolean }> {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(MandarPerguntaDto, corpo);
    const { para, numero, contato, repetida, anotada } = await this.mandar(user, unidade, id, { contato: d.contato, texto: perguntaEscrita(d.texto) });
    return { ...(await this.gravacao.saida(user, unidade, id, repetida)), para, numero, contato, anotada };
  }

  /** `contato`: a marca do que a pessoa viu; se já é outro, não vai. Sem ela, só para o contato que o presidente confirmou com o PIN. */
  async mandar(user: AuthUser, unidade: string | null, obrigacaoId: string, pedido: { contato?: string | null; texto?: string | null } = {}): Promise<PerguntaMandada> {
    const p = await this.preparar(user, unidade, obrigacaoId);
    exigirContatoDeAntes(p.contato);
    if (!p.numero) throw conflito(TEXTOS.semContato, 'SEM_CONTATO');
    if (!p.peloRegem) throw conflito(TEXTOS.desligada, 'PERGUNTA_DESLIGADA');
    const { para, numero, contato, marca } = p;
    if (pedido.contato ? pedido.contato !== marca : contato !== 'confirmado') {
      const porque = contato === 'confirmado' ? 'O contato do contador mudou depois que você abriu.' : 'Ninguém confirmou este contato ainda.';
      throw conflito(`${porque} Confira se é ele mesmo: ${[para, numero].filter(Boolean).join(', ')}.`, 'CONFIRA_O_CONTATO', { para, numero, marca });
    }

    const texto = pedido.texto?.trim() || p.texto;
    const quem = quemFaz(user);
    const vez = await this.pegarAVezDeMandar(quem, p);
    const foi = { para, numero, contato, texto };
    if (!vez) return { ...foi, repetida: true, anotada: true };
    await this.entregar(quem, vez.obrigacaoId, vez.whatsapp, texto, numero);
    return { ...foi, repetida: false, anotada: await this.anotar(quem, p.obrigacao) };
  }

  /** Um toque só manda: o segundo encontra a vez pega. O contato é relido travado, porque é para ele que vai. */
  private pegarAVezDeMandar(quem: QuemFaz, p: PerguntaPronta): Promise<{ obrigacaoId: string; whatsapp: string } | null> {
    return this.gravacao.naVez(quem.tenantId, async (tx) => {
      const agora = await travar(tx, quem.tenantId, p.obrigacao);
      exigirAcao(agora, 'perguntar');
      const contador = await lerContador(tx, quem.tenantId, true);
      if (!contador.whatsapp || marcaDoContato(contador) !== p.marca) exigirContatoDeAntes('mudou');
      const pegou = await tx.execute(sql`
        update obrigacao set perguntando_em = clock_timestamp()
         where id = ${agora.linha.id}::uuid and tenant_id = ${quem.tenantId}::uuid
           and (perguntando_em is null or perguntando_em < clock_timestamp() - make_interval(mins => ${MINUTOS_DA_VEZ}))
        returning id::text as id`);
      return linhas(pegou).length ? { obrigacaoId: agora.linha.id, whatsapp: contador.whatsapp as string } : null;
    });
  }

  private async entregar(quem: QuemFaz, obrigacaoId: string, whatsapp: string, texto: string, numero: string): Promise<void> {
    try {
      await this.whatsapp.enviar(quem.tenantId, whatsapp, texto);
    } catch (e: any) {
      const motivo = String(e?.response?.message ?? e?.message ?? e);
      this.logger.warn(`a pergunta ao contador não saiu (empresa ${quem.tenantId}): ${motivo.replace(/\d{8,}/g, '(número)').slice(0, 200)}`);
      // Sem resposta, a mensagem pode ter ido: a vez fica pega, e o segundo toque não manda outra.
      if (/\((sem resposta|408|499|502|503|504)\)/.test(motivo)) throw conflito(TEXTOS.incerto, 'ENVIO_INCERTO');
      await this.soltarAVez(quem.tenantId, obrigacaoId);
      if (e instanceof NotFoundException) throw conflito(TEXTOS.semWhatsapp, 'LOJA_SEM_WHATSAPP');
      if (/número inválido|"exists"\s*:\s*false/i.test(motivo))
        throw conflito(`O WhatsApp não reconheceu o número do contador, com final ${numero.slice(-4)}. Nada foi mandado: confira em ${ONDE_FICAM_OS_AJUSTES}.`, 'NUMERO_DO_CONTADOR');
      throw conflito(TEXTOS.falhou, 'ENVIO_FALHOU');
    }
  }

  /** Não saiu, com certeza: a pessoa pode tentar de novo já. Se nem isto gravar, a vez vence sozinha. */
  private async soltarAVez(tenantId: string, obrigacaoId: string): Promise<void> {
    await this.db
      .execute(sql`update obrigacao set perguntando_em = null where id = ${obrigacaoId}::uuid and tenant_id = ${tenantId}::uuid`)
      .catch((e: any) => this.logger.error(`não soltei a vez da pergunta ao contador: ${String(e?.code ?? e?.message ?? e).slice(0, 120)}`));
  }

  /** A mensagem já foi: se a anotação falhar, quem mandou fica sabendo, para não mandar outra. */
  private async anotar(quem: QuemFaz, o: Obrigacao): Promise<boolean> {
    try {
      await this.gravacao.naVez(quem.tenantId, async (tx, depois) => {
        const agora = await travar(tx, quem.tenantId, o);
        await anotarNaAgenda(tx, quem, 'perguntou', { obrigacaoId: agora.linha.id, detalhe: { mandada: true } });
        depois(() => this.gravacao.auditar(quem, 'perguntou', { obrigacao: agora }));
      });
      return true;
    } catch (e: any) {
      this.logger.error(`a pergunta foi mandada ao contador, e não consegui anotar (empresa ${quem.tenantId}): ${String(e?.code ?? e?.message ?? e).slice(0, 160)}`);
      return false;
    }
  }
}
