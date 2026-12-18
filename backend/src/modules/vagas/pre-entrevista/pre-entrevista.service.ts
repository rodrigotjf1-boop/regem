/* eslint-disable @typescript-eslint/no-explicit-any */
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { ehServidorLocal } from '../../../common/modo';
import { chaveTelefone } from '../../../common/telefone-chave';
import { ehChaveDeTeste, ehChaveDoChat, ehChaveDoComentario, ehChaveDoDirect, ehChaveDoMessenger, lerConversa } from '../../../common/conversa-do-robo';
import { ModuloService } from '../../modulo/modulo.service';
import { IaEmpresaService } from '../../ia/ia-empresa.service';
import { WhatsappCloudService } from '../../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../../whatsapp/whatsapp.service';
import { menuNumerado } from '../../whatsapp/robo-resposta.service';
import { modeloDoAtendente } from '../../atendente/atendente.regras';
import { assuntosDaEmpresa } from '../../cardapio/assuntos-do-atendente';
import { MODULO_VAGAS, paginaParaORobo } from '../pagina-para-o-robo';
import { CanalDaPreEntrevista, DepsDoPortao, definirDepsDaPreEntrevista, iniciarPreEntrevista, mandarAsMensagens } from './portao';
import { MensagemDoPortao } from './perguntas';

const linhas = (r: any): any[] => r?.rows ?? r ?? [];

/** A conversa da ferramenta (o mesmo formato de `ConversaDaFerramenta` do atendente — sem importar o módulo dele). */
export interface ConversaDaPreEntrevista {
  instancia: string;
  phoneNumberId: string;
  de: string;
  ficha: string;
}

/** O que a ferramenta `iniciar_pre_entrevista` devolve à IA. */
export type ResultadoDaFerramenta =
  | { ok: true; jaMandou: string }
  | { ok: false; motivo: string; orientacao: string };

/**
 * A PRÉ-ENTREVISTA NA NUVEM (frente 1 da contratação, mig 580): registra o que o portão das entradas do WhatsApp usa (o
 * módulo de vagas e a IA da empresa) e faz a ferramenta `iniciar_pre_entrevista` do atendente — confere a conversa (a ficha
 * assinada, nunca o que a IA escreveu — V79), a loja do número e o assunto "vaga" em "Faz a pré-entrevista", cria (ou retoma)
 * a pré-entrevista e manda ela mesma a abertura ou a pergunta da vez (o atendente não escreve as perguntas).
 */
@Injectable()
export class PreEntrevistaService implements OnModuleInit {
  private readonly log = new Logger('PreEntrevista');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly modulos: ModuloService,
    private readonly ia: IaEmpresaService,
    private readonly cloud: WhatsappCloudService,
    private readonly evolution: WhatsappService,
  ) {}

  onModuleInit(): void {
    if (ehServidorLocal()) return;
    definirDepsDaPreEntrevista(this.deps());
  }

  /** O módulo de vagas da loja e a IA da empresa (com o modelo do atendente). */
  deps(): DepsDoPortao {
    return {
      moduloLigado: async (t, u) => !!(await this.modulos.ativo(t, u, MODULO_VAGAS)),
      ia: async (t, p) => {
        const r = await this.ia.pedir(t, { ...p, modelo: modeloDoAtendente() });
        return { texto: r.texto, parou: r.parou };
      },
    };
  }

  /** As mensagens pelo canal da conversa (a API oficial com botões; a conexão por QR Code com o menu numerado). */
  async mandar(tenantId: string, canal: CanalDaPreEntrevista, para: string, mensagens: MensagemDoPortao[]): Promise<void> {
    await mandarAsMensagens(
      mensagens,
      canal === 'cloud'
        ? {
            texto: (t) => this.cloud.enviarTexto(tenantId, para, t),
            opcoes: (t, ops, botao) => this.cloud.enviarOpcoes(tenantId, para, t, ops, botao),
          }
        : { texto: (t) => this.evolution.enviar(tenantId, para, t), menu: (t, ops) => menuNumerado(t, ops) },
    );
  }

  /**
   * A ferramenta `iniciar_pre_entrevista`. Nunca lança: o que não dá volta `ok: false` com o motivo e a orientação (o link
   * da ficha quando a página está no ar; senão, o recado da vaga para o responsável).
   */
  async iniciar(c: ConversaDaPreEntrevista): Promise<ResultadoDaFerramenta> {
    const recado = 'Deixe o RECADO PARA O RESPONSÁVEL da vaga (chamar_atendente com tipo = vaga), como no passo a passo das instruções.';
    if (ehServidorLocal()) return { ok: false, motivo: 'servidor_da_loja', orientacao: recado };
    const outroCanal = [c.instancia, c.de].some((v) => ehChaveDeTeste(v) || ehChaveDoChat(v) || ehChaveDoComentario(v) || ehChaveDoMessenger(v) || ehChaveDoDirect(v));
    const conversa = lerConversa(c.ficha);
    if (outroCanal || !conversa || chaveTelefone(c.de) !== conversa.chave)
      return { ok: false, motivo: 'canal', orientacao: `A pré-entrevista é só no WhatsApp da loja. ${recado}` };

    // A loja do número que recebeu a conversa (a mesma regra do robô): a API oficial pelo phone_number_id, a conexão por QR
    // Code pela instância. A empresa da ficha tem de ser a do número.
    const pid = String(c.phoneNumberId ?? '').trim();
    const inst = String(c.instancia ?? '').trim();
    let cfg: any = null;
    try {
      [cfg] = linhas(
        await this.db.execute(sql`
          select tenant_id::text as tenant_id, unidade_id::text as unidade_id, nome_publico
            from cardapio_config
           where ${pid ? sql`wa_cloud_phone_id = ${pid}` : sql`evolution_instancia = ${inst}`}
           limit 1`),
      );
    } catch (e: any) {
      this.log.warn(`pré-entrevista: a loja do número não foi lida (${String(e?.message ?? e).slice(0, 160)}).`);
    }
    if ((!pid && !inst) || !cfg || cfg.tenant_id !== conversa.tenantId) return { ok: false, motivo: 'loja', orientacao: recado };
    const tenantId = conversa.tenantId;
    const canal: CanalDaPreEntrevista = pid ? 'cloud' : 'evolution';

    const orientacaoSemPre = async (motivo: string): Promise<ResultadoDaFerramenta> => {
      let vagas: Awaited<ReturnType<typeof paginaParaORobo>> = null;
      try {
        vagas = await paginaParaORobo(this.db, tenantId, cfg.unidade_id ?? null, async (t, u) => !!(await this.modulos.ativo(t, u, MODULO_VAGAS)));
      } catch {
        vagas = null;
      }
      return vagas
        ? {
            ok: false,
            motivo,
            orientacao: `A pré-entrevista não está disponível agora. Em poucas linhas, diga as vagas como a loja publicou (${vagas.resumo}) e mande o link da ficha, exatamente: ${vagas.url}?o=whatsapp — não peça dados aqui e não prometa vaga, entrevista, salário nem prazo.`,
          }
        : { ok: false, motivo, orientacao: `A pré-entrevista não está disponível agora. ${recado}` };
    };

    try {
      const assuntos = await assuntosDaEmpresa(this.db, tenantId);
      if (assuntos.vaga.modo !== 'pre') return await orientacaoSemPre('assunto');
      const r = await iniciarPreEntrevista(
        this.db,
        { tenantId, unidadeId: cfg.unidade_id ?? null, canal, de: c.de, nomeDaLoja: cfg.nome_publico ?? null },
        this.deps(),
      );
      if (!r.ok) return await orientacaoSemPre(r.motivo);
      // Depois de gravar (V167), fora da transação. O envio que falha encerra esta vez da pré-entrevista ('vencida': as
      // respostas já gravadas ficam na ficha e a próxima vez retoma da primeira sem resposta) e a IA segue a orientação —
      // senão o portão pegaria a próxima mensagem num passo que a pessoa nunca viu.
      try {
        await this.mandar(tenantId, canal, String(c.de).replace(/\D/g, ''), r.mensagens);
      } catch (e: any) {
        this.log.warn(`pré-entrevista: a mensagem não saiu (${String(e?.message ?? e).slice(0, 200)}).`);
        await this.db
          .execute(
            sql`update pre_entrevista set situacao = 'vencida'
                 where tenant_id = ${tenantId} and telefone = ${chaveTelefone(c.de)} and situacao = 'ativa'`,
          )
          .catch(() => undefined);
        return await orientacaoSemPre('envio');
      }
      return { ok: true, jaMandou: r.mensagens.map((m) => m.texto).join('\n\n') };
    } catch (e: any) {
      this.log.warn(`pré-entrevista: a ferramenta não começou (${String(e?.message ?? e).slice(0, 200)}).`);
      return orientacaoSemPre('falha');
    }
  }
}
