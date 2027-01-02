import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  type Conversa, chaveDoAssunto, ehChaveDeTeste, ehChaveDoChat, ehChaveDoComentario, ehChaveDoDirect, ehChaveDoMessenger, lerConversa,
} from '../../common/conversa-do-robo';
import { chaveTelefone } from '../../common/telefone-chave';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { testeDaChave } from '../atendimento/teste-do-atendente';
import { codigoDoErro } from '../governo/governo.comum';
import { uuids } from './a-pessoa';
import { linhas } from './dados.comum';
import { naLoja } from './dados.frases';
import { lerAjustes } from './os-ajustes';
import { PedidosService } from './pedidos.service';
import {
  type PedidoDito, type RespostaDoPedido, anotado, foraDaqui, jaAnotado, lerPedidoDito, nomeDeQuemPede, oferecerOCardapio, perguntarOQue, perguntarSePode, sairDasOfertas, semAnotar,
} from './pela-conversa';

/** A conversa como a ferramenta recebe (a mesma forma da `ConversaDaFerramenta` do atendente, sem importar o módulo dele). */
export interface ConversaDoPedido {
  instancia: string;
  phoneNumberId: string;
  de: string;
  /** O nome do perfil do WhatsApp: é a pessoa quem escolhe. */
  nome: string;
  ficha: string;
}

interface DeQuem {
  tenantId: string;
  lojaId: string | null;
  fuso: string | null;
  /** `null` na conversa de teste do atendente: ali nada se grava. */
  conversa: Conversa | null;
}

/** Quantas vezes o mesmo número pede a mesma coisa antes de a equipe entrar. */
const VEZES = 12;
const DE_OUTRO_CANAL = [ehChaveDeTeste, ehChaveDoChat, ehChaveDoComentario, ehChaveDoMessenger, ehChaveDoDirect];
type DaConversa = Pick<Conversa, 'tenantId' | 'chave'>;
const chavesDe = (c: DaConversa, quer: string): string[] =>
  Array.from({ length: VEZES }, (_, n) => chaveDoAssunto(c, 'pedido-dos-dados', quer, n)).filter((k): k is string => k !== null);
/** Os pedidos desta conversa, de qualquer coisa que ela tenha pedido: a avaliação do atendente os acha por aqui, porque a linha não guarda o telefone. */
export const chavesDaConversa = (c: DaConversa): string[] => ['apagar', 'copia', 'corrigir'].flatMap((quer) => chavesDe(c, quer));

/**
 * A ferramenta `pedido_dos_dados` do atendente (fase CD4): oferece o cardápio, ou guarda o pedido pela MESMA porta da tela (`PedidosService.registrar`).
 * De quem é o pedido sai da ficha assinada da conversa e do número que a recebeu, nunca do que a IA escreveu (V79). Nunca lança: o que não deu volta
 * com a orientação de chamar a equipe.
 */
@Injectable()
export class PedidoPelaConversaService {
  private readonly log = new Logger('PedidoPelaConversa');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pedidos: PedidosService,
  ) {}

  async pedir(c: ConversaDoPedido, corpo: Readonly<Record<string, unknown>>, agora = new Date()): Promise<RespostaDoPedido> {
    try {
      const de = await this.deQuem(c);
      if (!de) return foraDaqui();
      const d = lerPedidoDito(corpo);
      if (d.quer === 'ofertas') return sairDasOfertas();
      if (!d.quer) return perguntarOQue();
      const usadas = de.conversa ? await this.usadas(de.tenantId, chavesDe(de.conversa, d.quer)) : new Map<string, boolean>();
      if ([...usadas.values()].some((aberto) => aberto)) return jaAnotado(d.quer);
      if (!d.aLojaFaz) {
        const { oferecerCardapio } = await lerAjustes(this.db, de.tenantId);
        return d.quer === 'apagar' && d.quem === 'cliente' && oferecerCardapio ? oferecerOCardapio() : perguntarSePode(d.quer, d.quem);
      }
      if (!de.conversa) return anotado(d.quer, { simulado: true });
      return await this.anotar(de, de.conversa, { ...d, quer: d.quer }, c.nome, usadas, agora);
    } catch (e) {
      this.log.warn(`o pedido sobre os dados não foi anotado pela conversa (${codigoDoErro(e)}).`);
      return semAnotar('falha');
    }
  }

  private async anotar(
    de: DeQuem, conversa: Conversa, d: PedidoDito & { quer: 'apagar' | 'copia' | 'corrigir' }, perfil: string, usadas: ReadonlyMap<string, boolean>, agora: Date,
  ): Promise<RespostaDoPedido> {
    const chave = chavesDe(conversa, d.quer).find((k) => !usadas.has(k));
    if (!chave) return semAnotar('muitas_vezes');
    const { dia, hora } = naLoja(agora, de.fuso);
    try {
      const r = await this.pedidos.registrar(
        { tenantId: de.tenantId, colaboradorId: null, categoria: null },
        { chave, nome: nomeDeQuemPede(d.nome, perfil), quem: d.quem, quer: d.quer, porOnde: 'whatsapp', dia, telefone: conversa.telefone },
        { lojaId: de.lojaId, hora },
      );
      // A mesma pessoa já tinha pedido, no balcão ou por telefone.
      return r.tipo === 'ja_aberto' ? jaAnotado(d.quer) : anotado(d.quer);
    } catch (e: any) {
      // Duas mensagens ao mesmo tempo, com nomes diferentes: a outra já anotou.
      if (e?.getResponse?.()?.code === 'CHAVE_USADA') return jaAnotado(d.quer);
      throw e;
    }
  }

  /** Os pedidos que esta conversa já fez sobre isto, e se ainda estão abertos. Quem não tem cadastro também não pede em dobro. */
  private async usadas(tenantId: string, chaves: readonly string[]): Promise<Map<string, boolean>> {
    if (!chaves.length) return new Map();
    const r = linhas(
      await this.db.execute(sql`select chave::text as chave, feito_em is null as aberto from dados_pedido where tenant_id = ${tenantId}::uuid and chave = any(${uuids(chaves)})`),
    );
    return new Map(r.map((l) => [l.chave as string, l.aberto === true]));
  }

  /** De quem é a conversa: a empresa e o telefone da ficha, e a loja do número que a recebeu. Fora do WhatsApp, ou com uma coisa que não bate com a outra, ninguém. */
  private async deQuem(c: ConversaDoPedido): Promise<DeQuem | null> {
    if (ehChaveDeTeste(c.instancia)) {
      const teste = await testeDaChave(this.db, c.instancia);
      return teste?.canal === 'whatsapp' ? { tenantId: teste.tenantId, lojaId: null, fuso: null, conversa: null } : null;
    }
    if (DE_OUTRO_CANAL.some((e) => e(c.instancia) || e(c.de))) return null;
    const conversa = lerConversa(c.ficha);
    if (!conversa || chaveTelefone(c.de) !== conversa.chave) return null;
    const loja = await this.lojaDoNumero(c);
    return loja?.tenantId === conversa.tenantId ? { ...loja, conversa } : null;
  }

  /** A loja do número: o da API oficial, ou o da conexão por QR Code. O número da empresa inteira é da única loja, quando ela só tem uma. */
  private async lojaDoNumero(c: ConversaDoPedido): Promise<Omit<DeQuem, 'conversa'> | null> {
    const oficial = String(c.phoneNumberId ?? '').trim();
    const porQr = String(c.instancia ?? '').trim();
    if (!oficial && !porQr) return null;
    const [l] = linhas(
      await this.db.execute(sql`
        select n.tenant_id::text as tenant_id, u.id::text as loja, u.timezone as fuso
          from (select tenant_id, unidade_id from cardapio_config where ${oficial ? sql`wa_cloud_phone_id = ${oficial}` : sql`evolution_instancia = ${porQr}`} limit 1) n
          left join unidade u on u.tenant_id = n.tenant_id and u.deleted_at is null
                and (u.id = n.unidade_id
                     or (n.unidade_id is null and not exists (select 1 from unidade o where o.tenant_id = u.tenant_id and o.deleted_at is null and o.id <> u.id)))`),
    );
    return l ? { tenantId: l.tenant_id, lojaId: l.loja ?? null, fuso: l.fuso ?? null } : null;
  }
}
