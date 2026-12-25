import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { Food99Service } from '../integracoes/food99/food99.service';
import { OrzuniPausaService } from '../orzuni/orzuni-pausa.service';
import { situacaoVelha } from '../integracoes/food99/situacao-99';
import { externoDaLinha, pausaReabertaPelaEquipe } from '../../common/pausa-do-canal';
import {
  type AplicativoPerguntado,
  type LeituraDoAplicativo,
  type NoAplicativo,
  leituraDa99,
  leituraDaPausaDoRegem,
  leituraDoIfood,
  respostaDoAplicativo,
} from './situacao-no-aplicativo';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O prazo TOTAL da conferência (V106): o cliente está esperando a resposta do atendente. */
export const PRAZO_DA_CONFERENCIA_MS = 5_000;
/** A leitura de um aplicativo vale por um minuto (perguntas seguidas na mesma conversa, vários clientes juntos). */
export const LEITURA_VALE_MS = 60_000;
const MAX_LEITURAS_GUARDADAS = 1_000;

/**
 * A LOJA NO iFOOD OU NA 99, CONFERIDA NA HORA (05/12/2026; regras em `situacao-no-aplicativo.ts`). Só quando o cliente pergunta
 * de um aplicativo — o `consultar_loja` comum não chama nada de fora. Só na nuvem (a rota do robô é @CloudOnly).
 *
 * A leitura boa fica guardada um minuto por empresa, loja e aplicativo (a que falhou não fica: a próxima pergunta tenta de
 * novo). O prazo é total: passou, a resposta é "não deu para conferir" — a leitura atrasada só serve à próxima pergunta.
 */
@Injectable()
export class SituacaoNoAplicativoService {
  private readonly log = new Logger('SituacaoNoAplicativo');
  private readonly guardadas = new Map<string, { em: number; leitura: Promise<LeituraDoAplicativo | null> }>();
  /** O relógio — os testes trocam. */
  relogio: () => Date = () => new Date();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    // Opcionais: a instância montada só com o banco responde "não sei" do aplicativo que não tem como ler.
    @Optional() private readonly food99?: Food99Service,
    @Optional() private readonly orzuni?: OrzuniPausaService,
  ) {}

  /** O `noAplicativo` do `consultar_loja`. Nunca rejeita. */
  async responder(tenantId: string, unidadeId: string | null, p: AplicativoPerguntado): Promise<NoAplicativo> {
    const agora = this.relogio();
    if (p.chave === 'outro') return respostaDoAplicativo(p, null, agora);
    const leitura = await this.comPrazo(this.lembrada(`${tenantId}|${unidadeId ?? ''}|${p.chave}`, agora, () => this.ler(tenantId, unidadeId, p.chave as 'ifood' | '99', agora)));
    return respostaDoAplicativo(p, leitura, this.relogio());
  }

  private lembrada(chave: string, agora: Date, ler: () => Promise<LeituraDoAplicativo | null>): Promise<LeituraDoAplicativo | null> {
    const t = agora.getTime();
    const g = this.guardadas.get(chave);
    if (g && t - g.em < LEITURA_VALE_MS) return g.leitura;
    if (this.guardadas.size >= MAX_LEITURAS_GUARDADAS) this.guardadas.clear();
    const leitura = ler().catch(() => null);
    this.guardadas.set(chave, { em: t, leitura });
    // A que não deu em nada não fica guardada.
    void leitura.then((l) => {
      if (!l && this.guardadas.get(chave)?.leitura === leitura) this.guardadas.delete(chave);
    });
    return leitura;
  }

  private comPrazo(leitura: Promise<LeituraDoAplicativo | null>): Promise<LeituraDoAplicativo | null> {
    let relogio: NodeJS.Timeout | undefined;
    const prazo = new Promise<null>((resolver) => {
      relogio = setTimeout(() => resolver(null), PRAZO_DA_CONFERENCIA_MS);
    });
    return Promise.race([leitura, prazo]).finally(() => clearTimeout(relogio));
  }

  private async ler(tenantId: string, unidadeId: string | null, chave: 'ifood' | '99', agora: Date): Promise<LeituraDoAplicativo | null> {
    return chave === '99' ? this.lerA99(tenantId, unidadeId, agora) : this.lerOIfood(tenantId, unidadeId, agora);
  }

  /** A 99: o detalhe da loja agora; sem resposta, o último aviso guardado (até 12 h). */
  private async lerA99(tenantId: string, unidadeId: string | null, agora: Date): Promise<LeituraDoAplicativo | null> {
    const viva = await this.food99?.situacaoAgora(tenantId, unidadeId, agora);
    if (viva) return leituraDa99(viva, true);
    const r: any = await this.db.execute(sql`
      select config #> '{situacaoDaLoja}' as s from integracao
       where tenant_id = ${tenantId}::uuid and canal = '99food' and ativo = true
         and (unidade_id is null or unidade_id = ${unidadeId}::uuid)
       order by (unidade_id is null) limit 1`);
    const s = ((r?.rows ?? r ?? []) as any[])[0]?.s ?? null;
    return s && !situacaoVelha(s, agora, 12) ? leituraDa99(s, false) : null;
  }

  /** O iFood: pelo Orzuni com a ligação da loja; sem ela (ou sem resposta), a pausa que o Regem pôs no iFood. */
  private async lerOIfood(tenantId: string, unidadeId: string | null, agora: Date): Promise<LeituraDoAplicativo | null> {
    const loja = unidadeId ?? (await this.lojaLigadaUnica(tenantId));
    if (loja && this.orzuni) {
      const lido = await this.orzuni.situacaoAgora(tenantId, loja);
      const l = lido ? leituraDoIfood(lido.painel, lido.pausas, agora) : null;
      if (l) return l;
    }
    const r: any = await this.db.execute(sql`
      select ate, motivo, externo_situacao, externo_erro from pausa_canal
       where tenant_id = ${tenantId}::uuid and canal = 'ifood' and ate > ${agora.toISOString()}::timestamptz
         and (unidade_id is null or unidade_id = ${unidadeId}::uuid) and coalesce(externo_situacao, '') <> 'erro'
       order by ate desc`);
    // ERR-1939: a pausa que a conferência achou com problema no iFood (outro horário, a loja aberta lá, sem confirmação), ou que a
    // equipe desfez no Gestor de Pedidos, não deixa dizer "pausada até…" ao cliente — sem outra leitura, a resposta é "não sei".
    const seguraOIfood = (p: any) => !externoDaLinha(p).problema && !pausaReabertaPelaEquipe(p);
    return leituraDaPausaDoRegem(((r?.rows ?? r ?? []) as any[]).find(seguraOIfood) ?? null, agora);
  }

  /** O cardápio da empresa sem loja: a loja ligada ao Orzuni, se for uma só (com mais de uma, não adivinha). */
  private async lojaLigadaUnica(tenantId: string): Promise<string | null> {
    if (!this.orzuni) return null;
    const lojas = await this.orzuni.lojasLigadas(tenantId).catch((e: any) => {
      this.log.warn(`as lojas ligadas ao Orzuni (empresa ${tenantId}) não vieram: ${e?.message ?? e}`);
      return [] as string[];
    });
    return lojas.length === 1 ? lojas[0] : null;
  }
}
