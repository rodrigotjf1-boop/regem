import { Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { instanteDoCanal } from '../../common/hora-do-canal';
import { ehServidorLocal } from '../../common/modo';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { Food99Service } from '../integracoes/food99/food99.service';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { OrzuniPausaService } from '../orzuni/orzuni-pausa.service';
import {
  ASSENTAR_DA_TENTATIVA_MS,
  ERRNO_FORA_DO_HORARIO_DA_99,
  FOLGA_DA_TENTATIVA_MS,
  MINUTOS_SEM_CONFIRMACAO,
  MOTIVOS_DA_PAUSA,
  PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD,
  PAUSA_ESPERA_A_99_ABRIR,
  PAUSA_SAIU_DO_IFOOD,
  VINCULO_DA_99_MUDOU_NA_PAUSA,
  VINCULO_DA_99_MUDOU_NA_REABERTURA,
  causaDoProblema,
  descricaoNoIfood,
  ehPausaDoFimDoDiaDa99,
  ehPausaDoRegemNoIfood,
  fechaDaAberturaDeAgora,
  fimDaPausaNa99,
  fimDaSerie,
  horarioDaSemanaDaLoja,
  lojaDa99NaMarca,
  lojaDaIntencao,
  lojaDaMarcaDa99,
  marcaDa99,
  marcaDaTentativa,
  modalidadeDaLinha99,
  pausaReabertaPelaEquipe,
  pauseTimeDa99,
  recusaDa99,
  tentativaDaMarca,
  textoDa99SemConfirmarMasFechada,
  textoDaPausaComOutraHora,
  textoDaPausaDeForaQueCobre,
  textoSemConfirmacao,
  voltaDaPausa,
  type MotivoDaPausa,
  type TentativaNoCanal,
} from '../../common/pausa-do-canal';
import { pausaApareceuNoIfood } from '../../common/reabertura-do-canal';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O vínculo da pausa na 99 (INT-R1-45): a loja do Regem da linha, a loja da 99 da marca e a da intenção. */
type VinculoDa99 = { unidadeId: string | null; loja99: string | null; lojaDaIntencao: string | null };

/** Uma linha de `pausa_canal` do iFood ou da 99, como a rotina lê. */
type Linha = {
  id: string;
  tenant_id: string;
  unidade_id: string | null;
  canal: 'ifood' | 'food99';
  ate: Date | null;
  motivo: string | null;
  motivo_texto: string | null;
  pausado_em: Date | null;
  externo_situacao: string | null;
  externo_id: string | null;
  externo_erro: string | null;
  /** Só a 99 (mig 540): a modalidade escolhida e o fim para o qual ela vale (`modalidadeDaLinha99`). */
  modalidade?: string | null;
  modalidade_ate?: Date | null;
  /** Só a 99 (mig 551): a loja da 99 ligada no clique e o `pausado_em` a que ela pertence (`lojaDaIntencao`). */
  loja_externa?: string | null;
  loja_externa_em?: Date | null;
  /** Só na conferência: a última gravação da linha — a ida ao iFood que a deixou 'aplicada', ou o que a conferência escreveu depois. */
  updated_at?: Date | null;
};

/**
 * O que a ida ao canal deixou: `situacao` nula = repetir (falha passageira, ou a pausa mudou no meio); `externoId`
 * ausente = não mexe na coluna; nulo = apaga.
 */
type Feito = {
  situacao: 'aplicada' | 'reaberta' | 'erro' | null;
  externoId?: string | null;
  erro: string | null;
  /**
   * Só na auditoria: por que a reabertura terminou sem a 99 abrir agora (`fora_do_horario_na_99`), ou como a TENTATIVA
   * cuja resposta se perdeu se resolveu (INT-R1-72: `tentativa_conferida` — estava lá e saiu; `tentativa_nao_ficou`;
   * `tentativa_ja_acabou` — toda pausa que ela podia ter deixado já tinha acabado).
   */
  nota?: string;
  /** Só na auditoria (ERR-1939): o código que a 99 deu, e como ela mostrava a loja quando a pausa não se confirmava. */
  codigo?: number | null;
  lojaNa99?: string | null;
  /**
   * ERR-1939: o `erro` é o texto da CONFERÊNCIA desta pausa (o horário que não bateu; o canal que não a confirma). Se ela mudou
   * enquanto a chamada saía (estendeu, reabriu), o texto não passa para a linha da pausa nova.
   */
  soDestaPausa?: true;
};

/** ERR-1939: a pausa que o canal não confirma — desde quando, e os textos que já foram à auditoria (um de cada, não um por minuto). */
type SemResposta = { pausa: string; ate: number; desde: number; auditados: Set<string> };

/** ERR-1939: o que a conferência já viu de uma pausa aplicada no iFood (na memória: o que se conclui vai para a linha). */
type Conferencia = {
  tenantId: string;
  /** Qual pausa é esta (o id do iFood, o fim e quando foi pedida): mudou um deles, a conferência recomeça. */
  pausa: string;
  /** Desde quando a pausa está assim: a última gravação da linha, para o reinício da API não recomeçar os tempos. */
  vistaEm: number;
  proxima: number;
  /** O início que o iFood gravou, quando a lista já disse: a loja só fecha depois dele. */
  inicio: number | null;
  /** A lista já mostrou esta pausa? Só a que apareceu pode ter sido tirada por alguém. */
  apareceu: boolean;
  /** A auditoria já guarda que ela apareceu? É por lá que o processo novo sabe. Nulo = ainda não perguntou, ou a leitura falhou. */
  naAuditoria: boolean | null;
  /** A 1ª leitura boa em que a pausa não estava na lista, e a 1ª em que a loja apareceu aberta: a 2ª é que confirma. */
  sumiuEm: number | null;
  abertaEm: number | null;
};
/**
 * A pausa na lista do iFood: `saiu` = já apareceu e não está mais (a equipe a tirou no Gestor); `nunca_apareceu` = o iFood a aceitou e
 * não a mostra — quem diz se ela vale é a loja; `a_confirmar` = fora da lista, mas ainda não dá para concluir; `sem_hora` = está lá, com
 * o horário que não deu para ler; `nao_li` = a lista não veio.
 */
type NaLista = 'certa' | 'outra_hora' | 'sem_hora' | 'saiu' | 'nunca_apareceu' | 'a_confirmar' | 'nao_li';

// INT-R1-72: o que a reabertura diz enquanto confere a tentativa cuja resposta se perdeu (o painel mostra "Conferindo no
// canal se a pausa do Regem ficou lá…" com isto entre parênteses). Nunca "reaberta" antes de concluir.
export const CONFERIR_NAO_LEU_A_99 = 'não deu para ler a situação da loja na 99 agora — o Regem confere de novo';
export const CONFERIR_AINDA_NAO_APARECE = 'o canal ainda não mostra a pausa, e ela pode chegar em instantes — o Regem confere de novo';
export const CONFERIR_SAIU_CONFERE_DE_NOVO = 'a pausa do Regem saiu do iFood — o Regem confere mais uma vez em instantes';
export const CONFERIR_99_PAUSADA_COM_OUTRO_FIM =
  'a 99 está pausada, mas com outro horário de volta — parece pausa feita no app da 99, e o Regem não reabre o que não fez. Para receber pedidos já, abra a loja no app da 99';
export const CONFERIR_99_PAUSADA_SEM_CONFIRMAR =
  'a 99 está pausada e não dá para confirmar se é a pausa do Regem — o Regem não reabre o que pode não ser dele. Para receber pedidos já, abra a loja no app da 99';
/** Estender e pausar de novo tiram a pausa do Regem e criam outra; o iFood que ainda mostra a que saiu recusa a nova por instantes. */
export const IFOOD_AINDA_MOSTRA_A_ANTERIOR = 'O iFood ainda mostra a pausa anterior do Regem — o Regem tenta de novo em instantes.';
const SITUACAO_QUE_ESCONDE_A_PAUSA: Record<string, string> = {
  desconectada: 'desconectada (o app da loja caiu)',
  bloqueada: 'bloqueada',
  sem_entregador: 'sem entregador',
};
/** A 99 mostra outra situação por cima da pausa (desconectada, bloqueada, sem entregador): não dá para saber se ela ficou. */
export const conferirComALoja99 = (estado: string) =>
  `a 99 mostra a loja ${SITUACAO_QUE_ESCONDE_A_PAUSA[estado] ?? estado} — não dá para saber agora se a pausa do Regem ficou lá; o Regem confere de novo`;

/** A reabertura com a loja fechada à mão no app da 99 (o 56101, ou o detalhe que diz "fechada"): só reabre por lá (INT-R4-07). */
const REABERTURA_COM_A_LOJA_FECHADA_NA_99 = 'a loja está FECHADA no app da 99 e, pela regra da 99, só reabre por lá: abra a loja no app da 99.';

/**
 * Um canal de fora no "⏸ Pausar": se dá para pausar daqui e em que loja a pausa fica. `naoLido` (INT-R1-55): a conexão não
 * pôde ser conferida agora (a leitura falhou, ou o servidor da loja está sem a nuvem) — não é "desligado": a pausa recusa
 * com o motivo e a tela oferece "Tentar de novo".
 */
export type CanalExterno = {
  disponivel: boolean;
  unidadeId: string | null;
  motivo: string | null;
  naoLido?: boolean;
  /**
   * Só a 99 (INT-R1-45 da rodada 2, mig 551): a loja da 99 ligada AGORA (o resumo do `app_shop_id`) — a pausa grava com a
   * intenção, e a rotina só pausa e reabre essa loja. Vai também ao servidor da loja pela rota da loja.
   */
  lojaExterna?: string | null;
};
export type CanaisExternos = { ifood: CanalExterno; food99: CanalExterno };

/** O motivo do canal cuja conexão não foi conferida agora (INT-R1-55): a pausa não sai e a tela oferece "Tentar de novo". */
export const NAO_LI_A_99 = 'Não deu para conferir a 99 desta loja agora: toque em "Tentar de novo".';
export const NAO_LI_O_IFOOD = 'Não deu para conferir o iFood desta loja agora: toque em "Tentar de novo".';

/** Tabela ou coluna ausente (42P01/42703) é "não tem"; qualquer outra falha da leitura é "não li" (V37). */
const ehAusenciaDoEsquema = (e: any) => e?.code === '42P01' || e?.code === '42703' || e?.cause?.code === '42P01' || e?.cause?.code === '42703';

const LOTE = 20;
/** Depois de uma falha passageira, a próxima tentativa espera isto (a rotina roda a cada 15 s). */
const ESPERA_DEPOIS_DA_FALHA_S = 60;
/** O iFood pausa de 1 minuto a 7 dias: com menos que isto pela frente, não vale pedir. */
const MENOS_QUE_ISTO_NAO_PAUSA_MS = 70_000;

// ERR-1939: quando a hora que o canal guardou é a pedida. O início pode ficar até um minuto à frente (o Orzuni repete assim
// quando o iFood recusa o "agora"), e o canal pode guardar só os minutos.
const FOLGA_DO_INICIO_MS = 60_000;
const FOLGA_DO_FIM_MS = 90_000;
const jaComecou = (inicio: Date, agora: Date): boolean => inicio.getTime() <= agora.getTime() + FOLGA_DO_INICIO_MS;
const mesmoFim = (fim: Date, pedido: Date): boolean => Math.abs(fim.getTime() - pedido.getTime()) <= FOLGA_DO_FIM_MS;

// ERR-1939: os tempos da conferência da pausa aplicada no iFood (`conferirAplicadas`).
const LER_A_LISTA_DEPOIS_MS = 30_000;
const LER_A_LOJA_DEPOIS_MS = 3 * 60_000;
/** A loja só fecha no iFood depois do início que ele gravou: antes disso, lida aberta não diria nada. */
const lerALojaDesde = (c: Conferencia): number => Math.max(c.vistaEm, c.inicio ?? 0) + LER_A_LOJA_DEPOIS_MS;
const LER_DE_NOVO_MS = 5 * 60_000;
const LER_DEPOIS_DA_FALHA_MS = 60_000;
/** A pausa que já apareceu e saiu da lista só conclui na 2ª leitura boa, passados 2 min. */
const SUMIU_ENTRE_LEITURAS_MS = 30_000;
const SUMIU_DEPOIS_DE_MS = 2 * 60_000;
/**
 * A que nunca apareceu espera mais: a doc do iFood fala em até 60 s para a lista mostrar a recém-criada, e há relatos públicos de até
 * 4 min. Antes disto, não estar lá não diz nada.
 */
const NAO_APARECEU_DEPOIS_DE_MS = 6 * 60_000;
/** A loja aberta só conclui na 2ª leitura: o iFood demora a mudar a situação dela. */
const ABERTA_ENTRE_LEITURAS_MS = 60_000;
const LOJAS_POR_VOLTA = 20;
/** Quantas empresas a conferência lê ao mesmo tempo (V12): a loja lenta não segura as outras. */
const EMPRESAS_JUNTAS = 3;

/** ERR-1939: o texto da linha já diz que o canal não confirmou ESTA pausa (há mais de 10 min, ou com a loja parada lá)? */
const JA_DIZIA_SEM_CONFIRMAR = /^(A 99|O iFood) não confirmou a pausa/;

// A 99 não tem id da pausa: `marcaDa99` (common/pausa-do-canal) é a marca de que FOI o Regem que pausou lá (só então ele
// reabre), com a loja da 99 onde ficou (INT-R1-45).

const isoOuNulo = (v: unknown): string | null => (v == null ? null : new Date(v as any).toISOString());
/** O horário que ficou no iFood, como a auditoria guarda. */
const horaNoIfood = (la: { inicio: Date | null; fim: Date | null }) => ({ inicioNoIfood: isoOuNulo(la.inicio), fimNoIfood: isoOuNulo(la.fim) });

/** INT-R1-45: o vínculo da pausa na 99 — a loja do Regem da linha (a da integração quando o gestor pausou), a loja da 99 da marca e a do CLIQUE. */
const vinculoDa99 = (l: Linha): VinculoDa99 => ({ unidadeId: l.unidade_id ?? null, loja99: lojaDaMarcaDa99(l.externo_id), lojaDaIntencao: lojaDaIntencao(l) });

/**
 * A PAUSA NO iFOOD E NA 99 PELA API DE CADA UM (F5 da pausa por canal; protótipo `mockups/regem-pausa.html`). O gestor
 * pausa no painel (a linha de `pausa_canal`, nos dois sentidos do sync — a pausa feita no servidor da loja chega aqui pelo
 * sync); esta rotina da NUVEM (onde ficam as credenciais) leva cada mudança ao canal e anota o resultado na própria linha
 * (`externo_*`), que volta ao servidor da loja pelo sync. Quem já fez está na linha (V42): `externo_situacao` nula = a
 * fazer (pausar, estender e reabrir zeram); 'aplicada' = pausada no canal; 'reaberta' = nada mais a fazer; 'erro' = o canal
 * recusou de vez (a tela mostra o motivo; pausar de novo tenta outra vez).
 *
 *  • 99 direto (`setStatus`, doc 1949): `store_status` 3 com o `pause_time` mais perto do que falta e o código do motivo;
 *    reabrir = `store_status` 1, só se foi o Regem que pausou (a marca em `externo_id`) — nunca reabre o que a loja pausou
 *    no app da 99. Fora do horário de funcionamento lá (58001) a reabertura termina: a 99 abre sozinha no próximo horário.
 *  • iFood pelo Orzuni (`interrupcao_criar`/`_remover`): a pausa velha sai antes da nova (estender = remover e criar); a
 *    `interrupcao_sobreposta` que é do Regem (descrição "(pelo Regem)") com o mesmo fim é adotada, com outro fim sai e entra
 *    a nova; a que acabou de sair e o iFood ainda mostra não é adotada nem é "de fora" — a volta seguinte tenta de novo; a de
 *    fora do Regem não se toca (erro: a equipe acerta a de lá ou fecha a loja no Gestor — ou, se ela já cobre a nossa, só até quando vai).
 *
 * A gravação do resultado é CONDICIONAL: se a pausa mudou enquanto a chamada saía (estendeu, reabriu), o id do canal fica
 * gravado e a situação volta a nula — a volta seguinte acerta. Só nuvem; uma volta por vez neste processo.
 *
 * A RESPOSTA QUE SE PERDE (INT-R1-72, auditoria de Integrações R1 d8e23ffe): logo antes de pedir a pausa, a rotina grava em
 * `externo_id` a marca da TENTATIVA (`marcaDaTentativa`: quando saiu, o fim que pode ter deixado, a loja da 99); a resposta
 * troca pela marca de sempre, a recusa de vez devolve a de antes, e sem resposta que conclua a marca fica. Assim "a pausa
 * pode estar no canal" (tentativa) não se confunde com "a pausa nunca saiu" (sem marca). Na reabertura, a tentativa se
 * confere no canal — o iFood pela lista de pausas da loja (tira só as "(pelo Regem)"), a 99 pelo detalhe da loja (reabre só
 * a pausa com o fim da tentativa) — e, até concluir, o painel mostra "conferindo", nunca "reaberta". A pausa feita fora do
 * Regem não se toca.
 *
 * O "OK" DO CANAL NÃO BASTA (ERR-1939, 24/12/2026): o iFood aceitou a pausa das 18:00 e a gravou para as 21:00, e três pedidos
 * entraram com o painel dizendo "Pausado no iFood pelo Regem"; na mesma noite a 99 ficou mais de 4 horas sem confirmar. A mesma
 * rotina agora lê de volta o que ficou no iFood (`conferirAplicadas`) e conta há quanto tempo o canal não confirma
 * (`semConfirmacao`). O que não bate fica escrito em `externo_erro`, de onde a tela e o aviso à equipe leem — a pausa aceita com
 * problema segue 'aplicada', porque só ela é reaberta no fim.
 */
@Injectable()
export class PausaNosCanaisService {
  private readonly log = new Logger('PausaNosCanais');
  private rodando = false;
  private deNovo = false;
  // ERR-1939: a conferência tem guarda própria — a leitura lenta não segura o envio, nem o envio a segura. A conta de cada pausa
  // fica na memória (a rotina roda num processo só). O reinício não desdiz o que está na linha, os tempos contam da última gravação
  // dela, e a auditoria lembra que a pausa já tinha aparecido no iFood (`jaTinhaAparecido`).
  private conferindo = false;
  private readonly conferencias = new Map<string, Conferencia>();
  private readonly semResposta = new Map<string, SemResposta>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() @Inject(forwardRef(() => Food99Service)) private readonly food99?: Food99Service,
    @Optional() private readonly orzuni?: OrzuniPausaService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  @Cron('*/15 * * * * *')
  rotina() {
    if (ehServidorLocal() || process.env.NODE_ENV === 'test') return;
    void this.acordar();
    void this.conferirAplicadas();
  }

  /** Leva ao canal agora (o painel da nuvem chama depois de pausar, estender ou reabrir). Nunca rejeita (V3). */
  async acordar(): Promise<void> {
    if (ehServidorLocal()) return;
    if (this.rodando) {
      this.deNovo = true;
      return;
    }
    this.rodando = true;
    try {
      for (let voltas = 0; voltas < 10; voltas++) {
        this.deNovo = false;
        const n = await this.processar();
        if (n < LOTE && !this.deNovo) break;
      }
    } catch (e: any) {
      this.log.error(`pausa no iFood e na 99: a volta falhou — ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }

  /**
   * Uma volta: as linhas que têm algo a fazer — a fazer (sem falha recente) ou pausadas no canal com o tempo acabado ou
   * reabertas no painel. `tenantIds` restringe às empresas dadas (testes: o CI divide o banco — V32). Devolve quantas viu.
   */
  async processar(o: { tenantIds?: string[]; agora?: Date; relogio?: () => Date } = {}): Promise<number> {
    if (ehServidorLocal()) return 0;
    // INT-R1-62: o relógio se lê de novo para CADA linha (e logo antes do envio à 99) — com a hora do início do lote, a
    // pausa da 99 que vencia enquanto o iFood respondia saía depois do fim. `relogio` = o relógio simulado dos testes.
    const relogio = o.relogio ?? (o.agora ? () => o.agora as Date : () => new Date());
    const agora = relogio();
    const escopo = o.tenantIds?.length ? sql`and p.tenant_id in (${sql.join(o.tenantIds.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
    const r: any = await this.db.execute(sql`
      select p.id, p.tenant_id, p.unidade_id, p.canal, p.ate, p.motivo, p.motivo_texto, p.pausado_em,
             p.externo_situacao, p.externo_id, p.externo_erro, p.modalidade, p.modalidade_ate, p.loja_externa, p.loja_externa_em
        from pausa_canal p
       where p.canal in ('ifood', 'food99') ${escopo}
         and ((p.externo_situacao is null
               and (p.externo_erro is null
                    or p.updated_at < ${agora.toISOString()}::timestamptz - make_interval(secs => ${ESPERA_DEPOIS_DA_FALHA_S})))
           or (p.externo_situacao = 'aplicada' and (p.ate is null or p.ate <= ${agora.toISOString()}::timestamptz)))
       order by p.updated_at
       limit ${LOTE}`);
    const linhas = (r.rows ?? r) as Linha[];
    for (const l of linhas) await this.reconciliar(l, relogio);
    return linhas.length;
  }

  private async reconciliar(l: Linha, relogio: () => Date): Promise<void> {
    const agora = relogio(); // a hora DESTA linha, não a do início do lote (INT-R1-62)
    const vigente = !!l.ate && new Date(l.ate).getTime() > agora.getTime();
    // ERR-1849: a 99 "até o fim do dia" que acabou com a loja AINDA aberta (a pausa feita por um servidor de loja sem esta
    // versão termina às 23:59) não reabre no meio do horário: o fim vai para a hora em que a loja fecha. A que a equipe já reabriu no
    // app da 99 (ERR-1939) não tem o que adiar.
    if (l.canal === 'food99' && !vigente && l.externo_situacao === 'aplicada' && l.ate && ehPausaDoFimDoDiaDa99(l) && !pausaReabertaPelaEquipe(l)) {
      const adiada = await this.adiarAteALojaFechar(l, agora).catch((e: any) => {
        this.log.warn(`pausa ${l.id} (food99): não deu para conferir o horário da loja — ${e?.message ?? e}`);
        return false;
      });
      if (adiada) return;
    }
    let f: Feito;
    try {
      f = l.canal === 'food99' ? await this.na99(l, vigente, agora, relogio) : await this.noIfood(l, vigente, agora);
    } catch (e: any) {
      this.log.error(`pausa ${l.id} (${l.canal}): ${e?.message ?? e}`);
      f = { situacao: null, erro: 'O Regem não conseguiu falar com o canal agora — tenta de novo.' };
    }
    f = await this.semConfirmacao(l, f, relogio);
    try {
      await this.gravar(l, f);
    } catch (e: any) {
      this.log.error(`pausa ${l.id} (${l.canal}): o resultado não foi gravado — ${e?.message ?? e}`);
      return;
    }
    if (f.situacao === 'aplicada' || f.situacao === 'erro' || (f.situacao === 'reaberta' && l.externo_id) || this.naoConfirmouAinda(l, f))
      await this.auditar(l, f).catch((e: any) => this.log.warn(`auditoria da pausa ${l.id}: ${e?.message ?? e}`));
  }

  /**
   * A PAUSA QUE O CANAL NÃO CONFIRMA (ERR-1939): na noite de 24/12/2026 foram mais de 4 horas de "A 99 não respondeu agora — o
   * Regem tenta de novo", sem o código e sem ninguém saber. A falha que se repete conta desde a PRIMEIRA seguida; com 10 minutos ou
   * mais, a linha diz há quanto tempo e com que código. Na 99, antes de dizer que a loja pode estar vendendo, lê como ela está lá:
   * parada (fechada, fora do horário, pausada…) não é problema, e o texto diz isso. O que NÃO é falha zera a conta: o sucesso, a
   * recusa de vez, a pausa que mudou no meio e a 99 que ainda não abriu (ela respondeu, e a pausa entra quando abrir). Nunca rejeita.
   */
  private async semConfirmacao(l: Linha, f: Feito, relogio: () => Date): Promise<Feito> {
    const agora = relogio().getTime();
    const ate = l.ate ? new Date(l.ate).getTime() : 0;
    if (f.situacao !== null || !f.erro || f.erro === PAUSA_ESPERA_A_99_ABRIR || ate <= agora) {
      this.semResposta.delete(l.id);
      return f;
    }
    const pausa = `${isoOuNulo(l.ate)}|${isoOuNulo(l.pausado_em)}`;
    let c = this.semResposta.get(l.id);
    if (c?.pausa !== pausa) {
      for (const [id, x] of this.semResposta) if (x.ate <= agora) this.semResposta.delete(id); // a pausa que acabou sem voltar aqui
      // A API reiniciou no meio (todo deploy): o texto que está na linha é desta pausa — pausar, estender e reabrir o apagam —, e a
      // conta não volta a zero. Senão a tela desdizia o problema por mais 10 minutos.
      const jaDizia = JA_DIZIA_SEM_CONFIRMAR.test(l.externo_erro ?? '');
      c = {
        pausa,
        ate,
        desde: agora - (jaDizia ? MINUTOS_SEM_CONFIRMACAO * 60_000 : 0),
        auditados: new Set(jaDizia ? [l.externo_erro as string] : []),
      };
      this.semResposta.set(l.id, c);
    }
    if (agora - c.desde < MINUTOS_SEM_CONFIRMACAO * 60_000) return f;
    if (l.canal === 'ifood') return { ...f, erro: textoSemConfirmacao('ifood', {}), soDestaPausa: true };
    const codigo = f.codigo ?? null;
    const lojaNa99 = await this.lojaNa99(l);
    const erro = lojaNa99 ? textoDa99SemConfirmarMasFechada(codigo, lojaNa99) : textoSemConfirmacao('food99', { codigo });
    return { ...f, erro, lojaNa99, soDestaPausa: true };
  }

  /** O canal não confirmou a pausa e este texto ainda não foi à auditoria? Um registro por texto (o código e como a loja está lá). */
  private naoConfirmouAinda(l: Linha, f: Feito): boolean {
    const c = f.situacao === null && f.soDestaPausa && f.erro ? this.semResposta.get(l.id) : undefined;
    if (!c || c.auditados.has(f.erro as string)) return false;
    c.auditados.add(f.erro as string);
    return true;
  }

  /** Como a 99 mostra a loja desta pausa agora (o estado de `situacao-99.ts`); nulo = não deu para ler. */
  private async lojaNa99(l: Linha): Promise<string | null> {
    try {
      return (await this.food99?.situacaoDaLoja(l.tenant_id, { ler: true }, vinculoDa99(l)))?.situacao?.estado ?? null;
    } catch (e: any) {
      this.log.warn(`pausa ${l.id} (food99): a situação da loja não foi lida — ${e?.message ?? e}`);
      return null;
    }
  }

  // ── 99 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  private async na99(l: Linha, vigente: boolean, agora: Date, relogio: () => Date = () => new Date()): Promise<Feito> {
    if (!this.food99) return { situacao: 'erro', erro: 'A 99 não está disponível nesta instalação.' };
    // INT-R1-45: o vínculo desta pausa — a loja do Regem da linha (a da integração quando o gestor pausou), a loja da 99 do
    // CLIQUE (mig 551; a pausa antiga, sem ela, segue a regra de antes) e, se a pausa já ficou na 99, a loja de lá (a
    // marca). Ligada a outra loja depois: nada sai, e a marca fica (a pendência identificada).
    const vinculo = vinculoDa99(l);
    // INT-R1-72: a marca pode ser de uma TENTATIVA cuja resposta se perdeu (a pausa pode estar na 99) — não é a marca da
    // pausa confirmada lá.
    const tentativa = tentativaDaMarca(l.externo_id);
    if (vigente) {
      // "10 min" × "até o fim do dia" pela MODALIDADE gravada com o fim (mig 540; INT-R1-22) — sem ela, a regra de antes.
      const pauseTime = pauseTimeDa99(new Date(l.ate as Date), agora, modalidadeDaLinha99(l));
      const motivo = MOTIVOS_DA_PAUSA[l.motivo as MotivoDaPausa]?.codigo99 ?? MOTIVOS_DA_PAUSA.outro.codigo99;
      // INT-R1-72: a tentativa se grava LOGO ANTES do POST (depois das conferências do vínculo e do prazo) — sem a resposta,
      // é por ela que a reabertura confere a 99. A pausa já CONFIRMADA lá (a marca de sempre) já garante a reabertura: a
      // nova ida não troca a marca antes da resposta.
      const marcar =
        l.externo_id && !tentativa
          ? undefined
          : (loja99: string) => {
              const em = relogio();
              return this.marcarTentativa(l, marcaDaTentativa({ em, fim: fimDaSerie(tentativa, fimDaPausaNa99(em, pauseTime)), pauseTime, loja99 }));
            };
      const r = await this.food99.situacaoDaLoja(
        l.tenant_id,
        { pausar: { pauseTime, motivo } },
        vinculo,
        { ate: new Date(l.ate as Date), relogio },
        marcar,
      );
      if (r.vinculoMudou) return { situacao: 'erro', erro: VINCULO_DA_99_MUDOU_NA_PAUSA, nota: 'vinculo_da_99_mudou' };
      // INT-R1-62: o fim chegou antes do envio (a leitura do token, o iFood do mesmo lote): pausa nova não sai — reconcilia
      // já como a pausa acabada (sem a marca: nada a reabrir; com ela: reabre a loja de lá).
      if (r.venceu) return this.na99(l, false, relogio(), relogio);
      // A pausa mudou entre a leitura e o envio (estendeu, reabriu): nada saiu — a volta seguinte acerta.
      if (r.mudou) return { situacao: null, erro: null };
      if (r.ok) return { situacao: 'aplicada', externoId: marcaDa99(pauseTime, r.loja99), erro: null };
      const x = recusaDa99(r.errno, r.errmsg);
      // ERR-1849: fora do horário da 99 (58001) a pausa não ficou lá — volta a marca de antes — e a rotina tenta de novo a
      // cada minuto: entra quando a 99 abrir (a do dia especial sai 1 hora antes da abertura).
      if (r.errno === ERRNO_FORA_DO_HORARIO_DA_99) return { situacao: null, externoId: l.externo_id ?? null, erro: x.erro };
      // INT-R1-72: sem resposta que conclua (a rede, o sistema ou o limite da 99), a marca da tentativa FICA — a pausa pode
      // ter ficado lá. A recusa de vez diz que não ficou: volta a marca de antes (a tentativa anterior, ou nada).
      if (x.repetir) return { situacao: null, erro: x.erro, codigo: r.errno };
      return { situacao: 'erro', externoId: l.externo_id ?? null, erro: x.erro, codigo: r.errno };
    }
    // Reabrir só o que o Regem pausou: sem a marca, a 99 nunca foi pausada por aqui (ou já reabriu).
    if (!l.externo_id) return { situacao: 'reaberta', erro: null };
    // ERR-1939: a loja já tinha aberto na 99 antes do fim. Se a equipe a fechou de novo por lá, reabrir agora desfaria a escolha dela: no
    // fim da pausa, nada vai à 99. O "Reabrir agora" do painel (o `ate` nulo) continua pedindo.
    if (l.ate && pausaReabertaPelaEquipe(l)) return { situacao: 'reaberta', externoId: null, erro: null, nota: 'a_loja_ja_tinha_aberto_na_99' };
    // INT-R1-72: a resposta da pausa se perdeu — confere na 99 antes de reabrir (ou de dizer que reabriu).
    if (tentativa) return this.conferirTentativaNa99(l, tentativa, vinculo, agora);
    return this.reabrirNa99(l, vinculo);
  }

  /**
   * INT-R1-72 (auditoria de Integrações R1 d8e23ffe): a reabertura de uma pausa cuja resposta se perdeu. A 99 não dá id de
   * pausa: confere pelo detalhe da loja (doc 1943) da MESMA loja da 99 para onde a tentativa saiu (o vínculo). Não pausada —
   * passado o tempo de a 99 aplicar — não há o que reabrir; pausada com o fim que a tentativa daria (10/20/30 min a partir do
   * envio) é a do Regem: reabre; pausada com outro fim, ou sem como confirmar ("até o fim do dia"), não toca — a pausa pode
   * ser do app da 99 — e fica conferindo até ela acabar. Toda pausa que a série podia ter deixado já acabou: nada a fazer.
   */
  private async conferirTentativaNa99(l: Linha, t: TentativaNoCanal, vinculo: VinculoDa99, agora: Date): Promise<Feito> {
    if (t.fim && agora.getTime() >= t.fim.getTime() + FOLGA_DA_TENTATIVA_MS)
      return { situacao: 'reaberta', externoId: null, erro: null, nota: 'tentativa_ja_acabou' };
    const r = await this.food99!.situacaoDaLoja(l.tenant_id, { ler: true }, vinculo);
    if (r.vinculoMudou) return { situacao: 'erro', erro: VINCULO_DA_99_MUDOU_NA_REABERTURA, nota: 'vinculo_da_99_mudou' };
    const s = r.situacao;
    if (!s) return { situacao: null, erro: CONFERIR_NAO_LEU_A_99 };
    // O `sub_biz_status` inteiro (doc 1943; `situacao-99.ts`), valor a valor (V20).
    switch (s.estado) {
      case 'aberta':
      case 'fora_do_horario':
        // A pausa do Regem não está lá (fora do horário a 99 segue o horário dela e volta sozinha — ERR-1255). Antes de a 99
        // ter tempo de aplicar a tentativa, ainda não conclui.
        if (agora.getTime() - t.em.getTime() < ASSENTAR_DA_TENTATIVA_MS) return { situacao: null, erro: CONFERIR_AINDA_NAO_APARECE };
        return { situacao: 'reaberta', externoId: null, erro: null, nota: s.estado === 'aberta' ? 'tentativa_nao_ficou' : 'fora_do_horario_na_99' };
      case 'fechada':
        // Fechada à mão no app da 99: pela regra da 99 só reabre por lá — o mesmo do 56101 na reabertura (INT-R4-07).
        return { situacao: 'erro', erro: REABERTURA_COM_A_LOJA_FECHADA_NA_99 };
      case 'pausada': {
        // É a do Regem? A 99 não dá id de pausa: a identidade é o fim que a última tentativa daria (10/20/30 min do envio).
        const esperado = t.pauseTime != null ? fimDaPausaNa99(t.em, t.pauseTime) : null;
        const fimLa = s.ate ? Date.parse(s.ate) : NaN;
        if (!esperado || !Number.isFinite(fimLa)) return { situacao: null, erro: CONFERIR_99_PAUSADA_SEM_CONFIRMAR };
        if (Math.abs(fimLa - esperado.getTime()) > FOLGA_DA_TENTATIVA_MS) return { situacao: null, erro: CONFERIR_99_PAUSADA_COM_OUTRO_FIM };
        const f = await this.reabrirNa99(l, vinculo);
        return f.situacao === 'reaberta' && !f.nota ? { ...f, nota: 'tentativa_conferida' } : f;
      }
      default:
        // Desconectada, bloqueada, sem entregador: a 99 mostra outra situação por cima — não dá para saber se a pausa ficou.
        return { situacao: null, erro: conferirComALoja99(s.estado) };
    }
  }

  /** O `store_status` 1 (doc 1949 "Set Store Online") à loja da 99 desta pausa, e o que a resposta quer dizer. */
  private async reabrirNa99(l: Linha, vinculo: VinculoDa99): Promise<Feito> {
    const r = await this.food99!.situacaoDaLoja(l.tenant_id, { reabrir: true }, vinculo);
    // Nunca "reaberta" sem a 99 de ANTES reabrir: a linha fica em erro com a marca, e o painel da loja da pausa mostra.
    if (r.vinculoMudou) return { situacao: 'erro', erro: VINCULO_DA_99_MUDOU_NA_REABERTURA, nota: 'vinculo_da_99_mudou' };
    if (r.ok) return { situacao: 'reaberta', externoId: null, erro: null };
    // Fora do horário de funcionamento na 99 (58001): a pausa acabou e lá a loja segue o horário — abre sozinha no próximo.
    // Não há o que reabrir (antes: "Continua pausado no canal" até alguém abrir a loja; ERR-1255).
    if (r.errno === ERRNO_FORA_DO_HORARIO_DA_99) return { situacao: 'reaberta', externoId: null, erro: null, nota: 'fora_do_horario_na_99' };
    const x = recusaDa99(r.errno, r.errmsg);
    // Na reabertura, o 56101 é a loja fechada à mão no app da 99 — pela regra da 99, só reabre por lá (a frase da pausa não
    // serve aqui). O painel mostra este texto na faixa da reabertura (INT-R4-07).
    const erro = r.errno === 56101 ? REABERTURA_COM_A_LOJA_FECHADA_NA_99 : x.erro;
    return { situacao: x.repetir ? null : 'erro', erro, codigo: r.errno };
  }

  // ── iFood (pelo Orzuni) ─────────────────────────────────────────────────────────────────────────────────────────

  private async noIfood(l: Linha, vigente: boolean, agora: Date): Promise<Feito> {
    if (!this.orzuni) return { situacao: 'erro', erro: 'O iFood pelo Orzuni não está disponível nesta instalação.' };
    if (!l.unidade_id) return { situacao: 'erro', erro: 'Escolha a loja no topo da tela para pausar o iFood dela.' };
    const u = l.unidade_id;
    // INT-R1-72: a marca pode ser de uma TENTATIVA cuja resposta se perdeu — não é id de pausa no iFood (nada a remover por
    // ela: a pausa, se ficou, se acha pela lista ou pela recusa `interrupcao_sobreposta`).
    const tentativa = tentativaDaMarca(l.externo_id);
    // A pausa velha sai antes de tudo (reabrir, estender ou pausar de novo).
    let removida: string | null = null;
    if (l.externo_id && !tentativa) {
      const rm = await this.orzuni.remover(l.tenant_id, u, l.externo_id);
      if (!rm.ok) return { situacao: rm.repetir ? null : 'erro', erro: rm.erro };
      removida = l.externo_id;
    }
    if (!vigente) return tentativa ? this.conferirTentativaNoIfood(l, u, tentativa, agora) : { situacao: 'reaberta', externoId: null, erro: null };
    const fim = new Date(l.ate as Date);
    // Com uma tentativa que pode estar lá, não é erro de vez: a pausa acaba em instantes e a reabertura a confere.
    if (fim.getTime() - agora.getTime() < MENOS_QUE_ISTO_NAO_PAUSA_MS)
      return { situacao: tentativa ? null : 'erro', ...(removida ? { externoId: null } : {}), erro: 'Falta menos de um minuto: o iFood não pausa por tão pouco.' };
    const descricao = descricaoNoIfood(l.motivo, l.motivo_texto);
    const base = [l.id, isoOuNulo(l.pausado_em) ?? '', fim.toISOString()];
    // INT-R1-72: a tentativa se grava LOGO ANTES de pedir a pausa ao iFood — sem a resposta, é por ela que a reabertura confere
    // (e tira) a pausa do Regem que pode ter ficado lá. A pausa que mudou no meio não sai.
    if (!(await this.marcarTentativa(l, marcaDaTentativa({ em: agora, fim: fimDaSerie(tentativa, fim), pauseTime: null, loja99: null }))))
      return { situacao: null, erro: null, ...(removida ? { externoId: null } : {}) };
    // O que fica do Regem no iFood se esta tentativa for recusada de vez: a tentativa de antes (pode estar lá), ou nada.
    const semEsta = tentativa ? l.externo_id : null;
    let r = await this.orzuni.criar(l.tenant_id, u, { inicio: agora, fim, descricao, chave: base });
    if (!r.ok && r.sobreposta && ehPausaDoRegemNoIfood(r.sobreposta.descricao)) {
      const s = r.sobreposta;
      const [inicioDela, fimDela] = [instanteDoCanal(s.inicio), instanteDoCanal(s.fim)];
      // A pausa é do Regem (uma criação cuja resposta se perdeu, ou uma pausa antiga): com o mesmo fim, vale ela — a que só começa
      // mais tarde deixaria a loja aberta até lá (ERR-1939): sai, e entra a nova. A que esta volta acabou de tirar nunca vale.
      if (s.id !== removida && fimDela && mesmoFim(fimDela, fim) && (!inicioDela || jaComecou(inicioDela, agora)))
        return { situacao: 'aplicada', externoId: s.id, erro: null };
      const rm = await this.orzuni.remover(l.tenant_id, u, s.id);
      // A pausa do Regem que está lá não saiu: a marca da tentativa FICA — a reabertura a acha pela lista e a tira.
      if (!rm.ok) return { situacao: rm.repetir ? null : 'erro', erro: rm.erro };
      // Outra chave: o Orzuni devolveria a recusa guardada para a mesma chave e o mesmo pedido.
      r = await this.orzuni.criar(l.tenant_id, u, { inicio: agora, fim, descricao, chave: [...base, 'de-novo'] });
    }
    if (r.ok) {
      // ERR-1939: gravada com OUTRO horário, a pausa segue 'aplicada' (só ela sai no fim) com o texto — a loja pode estar vendendo.
      // Sem saber (`confere` nulo: não leu de volta, ou o Orzuni é o de antes), quem decide é a conferência da rotina.
      if (r.confere !== false) return { situacao: 'aplicada', externoId: r.id, erro: null };
      const erro = textoDaPausaComOutraHora({ inicio: instanteDoCanal(r.inicio), fim: instanteDoCanal(r.fim), ate: fim });
      return { situacao: 'aplicada', externoId: r.id, erro, soDestaPausa: true };
    }
    if (r.sobreposta) {
      // Ainda é do Regem (a que acabou de sair, ou outra antiga): não é recusa. A marca da tentativa fica, e a volta seguinte resolve.
      if (ehPausaDoRegemNoIfood(r.sobreposta.descricao)) return { situacao: null, erro: IFOOD_AINDA_MOSTRA_A_ANTERIOR };
      const [inicioDela, fimDela] = [instanteDoCanal(r.sobreposta.inicio), instanteDoCanal(r.sobreposta.fim)];
      // A de fora já vale e vai até o nosso fim, ou além (ERR-1939): a loja está parada lá, e não há o que a equipe precise fazer.
      if (inicioDela && jaComecou(inicioDela, agora) && fimDela && fimDela.getTime() >= fim.getTime() - FOLGA_DO_FIM_MS)
        return { situacao: 'erro', externoId: semEsta, erro: textoDaPausaDeForaQueCobre(fimDela, agora) };
      const ate = fimDela ? ` até ${voltaDaPausa(fimDela, agora).texto.replace(/^às /, '')}` : '';
      return {
        situacao: 'erro',
        externoId: semEsta,
        // Nada de "reabra": com a loja fechada, tirar a pausa de lá é abrir para os pedidos (ERR-1939).
        erro: `O iFood já tem uma pausa feita fora do Regem${ate} e não aceita outra por cima. No Gestor de Pedidos do iFood, deixe uma pausa que cubra o tempo todo ou feche a loja.`,
      };
    }
    // INT-R1-72: sem resposta que conclua (a rede, o Orzuni ocupado), a marca da tentativa FICA — a pausa pode ter ficado no
    // iFood. A recusa de vez diz que não ficou.
    return r.repetir ? { situacao: null, erro: r.erro } : { situacao: 'erro', externoId: semEsta, erro: r.erro };
  }

  /**
   * INT-R1-72 (auditoria de Integrações R1 d8e23ffe): a reabertura de uma pausa do iFood cuja resposta se perdeu. Lê as
   * pausas da loja pelo Orzuni (`interrupcoes_listar`, a ligação da loja) e tira SÓ as do Regem (a descrição "(pelo Regem)")
   * que ainda valem — a feita no Gestor de Pedidos não se toca. Sem nenhuma, passado o tempo de a chamada perdida chegar e de a
   * lista mostrar a pausa (os mesmos 6 min da conferência — ERR-1939), não há o que reabrir; tiradas logo depois da chamada,
   * confere mais uma vez. A leitura que falha fica conferindo (nunca "reaberta").
   * Toda pausa que a série podia ter deixado já acabou (o iFood tira a pausa no fim dela): nada a fazer.
   */
  private async conferirTentativaNoIfood(l: Linha, u: string, t: TentativaNoCanal, agora: Date): Promise<Feito> {
    if (t.fim && agora.getTime() >= t.fim.getTime() + FOLGA_DA_TENTATIVA_MS)
      return { situacao: 'reaberta', externoId: null, erro: null, nota: 'tentativa_ja_acabou' };
    const lida = await this.orzuni!.pausasDaLoja(l.tenant_id, u);
    if (!lida.ok) return { situacao: lida.repetir ? null : 'erro', erro: `não deu para conferir no iFood se a pausa do Regem ficou lá: ${lida.erro}` };
    const passou = agora.getTime() - t.em.getTime();
    const jaAcabou = (p: { fim: string | null }) => (instanteDoCanal(p.fim)?.getTime() ?? Infinity) <= agora.getTime(); // sem o fim lido, confere
    const nossas = lida.pausas.filter((p) => ehPausaDoRegemNoIfood(p.descricao) && !jaAcabou(p));
    if (!nossas.length) {
      // A volta anterior já tirou a pausa do Regem (o aviso dela ficou na linha): só falta assentar, e a auditoria diz que estava lá e
      // saiu. A que não apareceu espera o tempo de a lista mostrá-la: dada por "não ficou" antes disso, ela seguraria a loja até o fim.
      const tirou = l.externo_erro === CONFERIR_SAIU_CONFERE_DE_NOVO;
      if (passou < (tirou ? ASSENTAR_DA_TENTATIVA_MS : NAO_APARECEU_DEPOIS_DE_MS))
        return { situacao: null, erro: tirou ? CONFERIR_SAIU_CONFERE_DE_NOVO : CONFERIR_AINDA_NAO_APARECE };
      return { situacao: 'reaberta', externoId: null, erro: null, nota: tirou ? 'tentativa_conferida' : 'tentativa_nao_ficou' };
    }
    for (const p of nossas) {
      const rm = await this.orzuni!.remover(l.tenant_id, u, p.id);
      if (!rm.ok) return { situacao: rm.repetir ? null : 'erro', erro: rm.erro };
    }
    if (passou < ASSENTAR_DA_TENTATIVA_MS) return { situacao: null, erro: CONFERIR_SAIU_CONFERE_DE_NOVO };
    return { situacao: 'reaberta', externoId: null, erro: null, nota: 'tentativa_conferida' };
  }

  // ── a conferência da pausa aplicada no iFood (ERR-1939) ─────────────────────────────────────────────────────────

  /**
   * LÊ DE VOLTA a pausa do iFood que o Regem diz aplicada, enquanto ela vale (pela rotina de 15 s; só nuvem). Nunca rejeita (V3).
   *
   *  • 30 s depois de vista, a lista de pausas da loja: a nossa está lá, já começou e termina no fim pedido? Com outro horário, a
   *    linha diz. A que já apareceu e está fora da lista em duas leituras boas (30 s ou mais entre elas, passados 2 min), a equipe
   *    tirou no Gestor: a linha diz, e o Regem NÃO pausa de novo (V25). A que nunca apareceu não vira "a equipe reabriu": a lista
   *    demora a mostrar a recém-criada, e, passados 6 min, quem diz se a pausa vale é a loja. Que ela apareceu fica na auditoria: a API
   *    que reinicia no meio (todo deploy) não toma a pausa que a equipe tirou por uma que nunca valeu.
   *  • 3 min depois (de vista e do início gravado), a loja: ABERTA em duas leituras com 1 min ou mais entre elas, a linha diz para
   *    fechar no Gestor; lida fechada depois, o texto sai. Sem a lista, a loja aberta não conclui nada da pausa que já apareceu: quem
   *    abriu pode ter sido a equipe.
   *  • Daí em diante, de 5 em 5 min. A leitura que falha não conta, não escreve e não apaga nada (V37, V153): volta em 1 min.
   *
   * Só lê: nunca cria, estende nem remove pausa. No máximo 20 lojas por volta, a que está vencida há mais tempo primeiro — a lida
   * vai para o fim da fila, e nenhuma fica de fora (V84). Devolve quantas leu. `tenantIds` e `relogio`: os testes (V32).
   */
  async conferirAplicadas(o: { tenantIds?: string[]; agora?: Date; relogio?: () => Date } = {}): Promise<number> {
    if (ehServidorLocal() || !this.orzuni || this.conferindo) return 0;
    this.conferindo = true;
    try {
      const relogio = o.relogio ?? (o.agora ? () => o.agora as Date : () => new Date());
      const agora = relogio();
      const aLer = this.acompanhar(await this.aplicadasNoIfood(agora, o.tenantIds), agora, o.tenantIds)
        .filter((x) => x.c.proxima <= agora.getTime())
        .sort((a, b) => a.c.proxima - b.c.proxima || (a.l.id < b.l.id ? -1 : 1))
        .slice(0, LOJAS_POR_VOLTA);
      await porEmpresaComLimite(aLer, EMPRESAS_JUNTAS, ({ l, c }) =>
        this.conferirUma(l, c, relogio).catch((e: any) => this.log.error(`pausa ${l.id} (ifood): a conferência falhou — ${e?.message ?? e}`)),
      );
      return aLer.length;
    } catch (e: any) {
      this.log.error(`pausa no iFood: a volta da conferência falhou — ${e?.message ?? e}`);
      return 0;
    } finally {
      this.conferindo = false;
    }
  }

  /**
   * As pausas do iFood que o Regem diz aplicadas e ainda valem — TODAS (sem `limit`: quem escolhe a vez é a hora da próxima leitura,
   * na memória). Sem as que estão no último minuto e meio: a pausa certa pode acabar lá com essa folga antes da nossa, e aí a loja
   * aberta, ou a pausa fora da lista, não é problema.
   */
  private async aplicadasNoIfood(agora: Date, tenantIds?: string[]): Promise<Linha[]> {
    const escopo = tenantIds?.length ? sql`and p.tenant_id in (${sql.join(tenantIds.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
    const r: any = await this.db.execute(sql`
      select p.id, p.tenant_id, p.unidade_id, p.canal, p.ate, p.motivo, p.motivo_texto, p.pausado_em,
             p.externo_situacao, p.externo_id, p.externo_erro, p.updated_at
        from pausa_canal p
       where p.canal = 'ifood' and p.externo_situacao = 'aplicada' and p.unidade_id is not null ${escopo}
         and p.externo_id is not null and p.externo_id not like 'tentativa:%'
         and p.ate > ${new Date(agora.getTime() + FOLGA_DO_FIM_MS).toISOString()}::timestamptz`);
    return (r.rows ?? r) as Linha[];
  }

  /** A conta de cada pausa da lista: nova quando a pausa é nova (ou mudou); a que saiu da lista se esquece. */
  private acompanhar(linhas: Linha[], agora: Date, tenantIds?: string[]): Array<{ tenantId: string; l: Linha; c: Conferencia }> {
    const vivas = new Set(linhas.map((l) => l.id));
    for (const [id, c] of this.conferencias)
      if (!vivas.has(id) && (!tenantIds?.length || tenantIds.includes(c.tenantId))) this.conferencias.delete(id);
    return linhas.map((l) => {
      const pausa = `${l.externo_id}|${isoOuNulo(l.ate)}|${isoOuNulo(l.pausado_em)}`;
      let c = this.conferencias.get(l.id);
      if (c?.pausa !== pausa) {
        const t = agora.getTime();
        const vistaEm = l.updated_at ? Math.min(t, new Date(l.updated_at).getTime()) : t;
        const proxima = Math.max(t, vistaEm + LER_A_LISTA_DEPOIS_MS);
        c = { tenantId: l.tenant_id, pausa, vistaEm, proxima, inicio: null, apareceu: false, naAuditoria: null, sumiuEm: null, abertaEm: null };
        this.conferencias.set(l.id, c);
      }
      return { tenantId: l.tenant_id, l, c };
    });
  }

  /** Uma leitura de uma pausa: o que o iFood mostra, o texto que a linha deve ter e quando ler de novo. */
  private async conferirUma(l: Linha, c: Conferencia, relogio: () => Date): Promise<void> {
    const agora = relogio(); // a hora DESTA leitura: a da loja anterior pode ter demorado (como em INT-R1-62)
    const t = agora.getTime();
    const ate = new Date(l.ate as Date);
    if (ate.getTime() - t <= FOLGA_DO_FIM_MS) return; // acabou enquanto as outras lojas eram lidas
    c.proxima = t + LER_DEPOIS_DA_FALHA_MS; // até concluir: a leitura que falha, ou cai no meio, volta em 1 min

    const lerALoja = t >= lerALojaDesde(c);
    const loja = lerALoja ? await this.orzuni!.situacaoAgora(l.tenant_id, l.unidade_id as string) : null;
    // A lista vem com a leitura da loja. Sem ela (ainda não é hora de ler a loja, ou aquela leitura não a trouxe), lê só a lista.
    let pausas: any[] | null = loja?.pausas ?? null;
    if (!pausas) {
      const lida = await this.orzuni!.pausasDaLoja(l.tenant_id, l.unidade_id as string);
      pausas = lida.ok ? lida.pausas : null;
    }
    const { naLista, inicio, fim } = await this.acharNaLista(l, c, pausas, agora);

    // A loja: `status.aberta` é o `available` do iFood; fora do booleano, não li.
    const aberta = (loja?.painel as any)?.status?.aberta;
    if (aberta === true) c.abertaEm ??= t;
    else if (aberta === false) c.abertaEm = null;
    const abertaDeVerdade = aberta === true && t - (c.abertaEm as number) >= ABERTA_ENTRE_LEITURAS_MS;
    // Sem a lista, a loja aberta só diz algo da pausa que nunca apareceu lá: a que apareceu, a equipe pode ter tirado agora.
    const podeSerAEquipe = naLista === 'nao_li' && (c.apareceu || c.naAuditoria !== false);

    // O texto da linha, nesta ordem: saiu > outro horário > aberta. Cada um só sai pela leitura que o desmente — a lista, os dois
    // primeiros; a loja lida fechada, o terceiro. Sem essa leitura, fica o que está lá (`undefined`).
    const antes = causaDoProblema(l.externo_erro);
    const veioDaLista = antes === 'saiu_do_canal' || antes === 'outra_hora';
    let texto: string | null | undefined;
    if (naLista === 'saiu') texto = PAUSA_SAIU_DO_IFOOD;
    else if (naLista === 'outra_hora') texto = textoDaPausaComOutraHora({ inicio, fim, ate });
    else if (abertaDeVerdade && naLista !== 'a_confirmar' && !podeSerAEquipe && (naLista === 'certa' || !veioDaLista)) texto = PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD;
    else if (antes === 'aberta_no_canal' ? aberta === false : naLista === 'certa') texto = null;
    if (texto !== undefined && texto !== (l.externo_erro ?? null)) await this.gravarConferencia(l, texto, { inicio, fim }, agora);

    if (naLista === 'nao_li' || (lerALoja && typeof aberta !== 'boolean')) return; // volta em 1 min
    if (naLista === 'a_confirmar') c.proxima = Math.max(t + (c.apareceu ? SUMIU_ENTRE_LEITURAS_MS : LER_DEPOIS_DA_FALHA_MS), c.vistaEm + SUMIU_DEPOIS_DE_MS);
    else if (aberta === true && !abertaDeVerdade) c.proxima = t + ABERTA_ENTRE_LEITURAS_MS;
    else c.proxima = lerALoja ? t + LER_DE_NOVO_MS : Math.min(t + LER_DE_NOVO_MS, lerALojaDesde(c));
  }

  /** A nossa pausa na lista do iFood, pelo id (`pausas` nula = a lista não veio). */
  private async acharNaLista(
    l: Linha,
    c: Conferencia,
    pausas: any[] | null,
    agora: Date,
  ): Promise<{ naLista: NaLista; inicio: Date | null; fim: Date | null }> {
    const t = agora.getTime();
    const nossa = pausas?.find((p) => p?.id != null && String(p.id) === l.externo_id);
    if (!nossa) {
      if (!c.apareceu && (await this.jaTinhaAparecido(l, c, agora))) c.apareceu = true;
      if (!pausas) return { naLista: 'nao_li', inicio: null, fim: null };
      c.sumiuEm ??= t;
      const espera = c.apareceu ? SUMIU_DEPOIS_DE_MS : NAO_APARECEU_DEPOIS_DE_MS;
      const semSaber = !c.apareceu && c.naAuditoria === null; // a auditoria não foi lida: fora da lista, ainda não conclui
      const cedo = t - c.sumiuEm < SUMIU_ENTRE_LEITURAS_MS || t - c.vistaEm < espera || semSaber;
      return { naLista: cedo ? 'a_confirmar' : c.apareceu ? 'saiu' : 'nunca_apareceu', inicio: null, fim: null };
    }
    c.sumiuEm = null;
    if (!c.apareceu) {
      c.apareceu = true;
      c.abertaEm = null; // a loja lida aberta antes de a pausa chegar lá não diz nada dela
    }
    const [inicio, fim] = [instanteDoCanal(nossa.inicio), instanteDoCanal(nossa.fim)];
    if (inicio) c.inicio = inicio.getTime();
    if (!(await this.jaTinhaAparecido(l, c, agora)) && c.naAuditoria === false) {
      c.naAuditoria = true;
      await this.auditarConferencia(l, 'pausa_no_canal_conferida', { idNoIfood: l.externo_id, ...horaNoIfood({ inicio, fim }) }, agora);
    }
    if ((inicio && !jaComecou(inicio, agora)) || (fim && !mesmoFim(fim, new Date(l.ate as Date)))) return { naLista: 'outra_hora', inicio, fim };
    if (inicio && fim) return { naLista: 'certa', inicio, fim };
    this.log.warn(`pausa ${l.id} (ifood): está no iFood, mas o horário que ficou lá não deu para ler`);
    return { naLista: 'sem_hora', inicio, fim };
  }

  /**
   * Esta pausa já tinha aparecido na lista do iFood (`pausaApareceuNoIfood`)? O processo que começou agora pergunta uma vez por pausa; a
   * leitura que falha não é "não": pergunta de novo na volta seguinte.
   */
  private async jaTinhaAparecido(l: Linha, c: Conferencia, agora: Date): Promise<boolean> {
    if (c.naAuditoria === null) {
      try {
        c.naAuditoria = await pausaApareceuNoIfood(this.db, { tenantId: l.tenant_id, id: l.id, pausadoEm: l.pausado_em, idNoIfood: l.externo_id }, agora);
      } catch (e: any) {
        this.log.warn(`pausa ${l.id} (ifood): não deu para saber se ela já tinha aparecido no iFood — ${e?.message ?? e}`);
      }
    }
    return c.naAuditoria === true;
  }

  /**
   * O que a conferência concluiu, na linha e na auditoria. Só se a pausa ainda é a que se leu e continua aplicada (mudou no meio —
   * estendeu, reabriu, acabou —: o que se leu era da outra). Nunca mexe na situação nem no id: a pausa sai no fim como sempre.
   */
  private async gravarConferencia(l: Linha, texto: string | null, noIfood: { inicio: Date | null; fim: Date | null }, agora: Date): Promise<void> {
    const r: any = await this.db.execute(sql`
      update pausa_canal set externo_erro = ${texto}
       where id = ${l.id}::uuid and tenant_id = ${l.tenant_id}::uuid
         and externo_situacao = 'aplicada' and externo_id = ${l.externo_id}
         and date_trunc('milliseconds', ate) is not distinct from ${isoOuNulo(l.ate)}::timestamptz
         and date_trunc('milliseconds', pausado_em) is not distinct from ${isoOuNulo(l.pausado_em)}::timestamptz
         and externo_erro is distinct from ${texto}
      returning id`);
    if (!((r.rows ?? r) as any[]).length) return;
    const causa = causaDoProblema(texto ?? l.externo_erro);
    const hora = horaNoIfood(noIfood);
    this.log[texto ? 'warn' : 'log'](
      `pausa ${l.id} (ifood): ${texto ? 'não vale no canal' : 'voltou a valer no canal'} (${causa ?? 'sem causa'}) — lá de ${hora.inicioNoIfood ?? '?'} a ${hora.fimNoIfood ?? '?'}; o pedido vai até ${isoOuNulo(l.ate)}`,
    );
    await this.auditarConferencia(l, texto ? 'pausa_no_canal_nao_vale' : 'pausa_no_canal_voltou_a_valer', { causa, erro: texto, ...hora }, agora);
  }

  /** `em` = a hora em que a conferência viu: no dia fechado, é ela que diz que a equipe já tinha reaberto o canal (`lerReaberturas`). */
  private async auditarConferencia(l: Linha, acao: string, detalhe: Record<string, unknown>, agora: Date): Promise<void> {
    await this.auditoria
      ?.registrar({
        tenantId: l.tenant_id,
        unidadeId: l.unidade_id,
        atorId: null,
        atorPerfil: 'sistema',
        tipo: 'delivery',
        acao,
        entidadeTipo: 'pausa_canal',
        entidadeId: l.id,
        origem: 'orzuni',
        detalhe: { canal: 'ifood', ate: isoOuNulo(l.ate), em: agora.toISOString(), ...detalhe },
      })
      .catch((e: any) => this.log.warn(`auditoria da pausa ${l.id}: ${e?.message ?? e}`));
  }

  // ── o resultado na linha ────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Grava o que a ida ao canal deixou. O id do canal grava sempre (é um fato de lá); a situação só se a pausa ainda é a que
   * foi lida — mudou no meio (estendeu, reabriu, pausou de novo): fica nula e a volta seguinte acerta. Milissegundos: o
   * `ate` e o `pausado_em` vêm do relógio do serviço (ms), e o `pg` lê com ms. O texto da conferência (`soDestaPausa`) também só
   * vai se a pausa é a mesma: na linha da pausa nova ele falaria da outra, e ainda seguraria a volta seguinte por 1 min.
   */
  private async gravar(l: Linha, f: Feito): Promise<void> {
    const id = f.externoId !== undefined ? sql`${f.externoId}` : sql`externo_id`;
    const aMesma = sql`date_trunc('milliseconds', ate) is not distinct from ${isoOuNulo(l.ate)}::timestamptz
           and date_trunc('milliseconds', pausado_em) is not distinct from ${isoOuNulo(l.pausado_em)}::timestamptz
           and externo_situacao is not distinct from ${l.externo_situacao}`;
    await this.db.execute(sql`
      update pausa_canal set
        externo_id = ${id},
        externo_erro = case when ${aMesma} then ${f.erro}::text else ${f.soDestaPausa ? null : f.erro}::text end,
        externo_situacao = case when ${aMesma} then ${f.situacao} else null end
       where id = ${l.id}::uuid and tenant_id = ${l.tenant_id}::uuid`);
  }

  /**
   * ERR-1849: a pausa da 99 "até o fim do dia" acabou e a loja ainda está aberta pelo horário da semana — o fim passa para a
   * hora em que ela fecha (a modalidade junto, amarrada ao fim novo — mig 540), na mesma gravação condicional de `gravar`
   * (a pausa mudou no meio: nada muda e a volta seguinte decide). A pausa continua `aplicada` na 99: nada vai à 99 agora.
   * true = adiou; false = a loja não está aberta agora (ou fecha em menos de 1 min) — segue a reabertura de sempre.
   */
  private async adiarAteALojaFechar(l: Linha, agora: Date): Promise<boolean> {
    const fecha = fechaDaAberturaDeAgora(agora, await horarioDaSemanaDaLoja(this.db, l.tenant_id, l.unidade_id));
    if (!fecha || fecha.getTime() - agora.getTime() < 60_000) return false;
    const r: any = await this.db.execute(sql`
      update pausa_canal set ate = ${fecha.toISOString()}::timestamptz, modalidade = 'fim_do_dia',
                             modalidade_ate = ${fecha.toISOString()}::timestamptz
       where id = ${l.id}::uuid and tenant_id = ${l.tenant_id}::uuid
         and date_trunc('milliseconds', ate) is not distinct from ${isoOuNulo(l.ate)}::timestamptz
         and date_trunc('milliseconds', pausado_em) is not distinct from ${isoOuNulo(l.pausado_em)}::timestamptz
         and externo_situacao is not distinct from ${l.externo_situacao}
      returning id`);
    // A pausa mudou no meio (estendeu, reabriu, pausou de novo): nada sai agora — a volta seguinte decide pela linha nova.
    if (!((r.rows ?? r) as any[]).length) return true;
    this.log.log(`pausa ${l.id} (food99): a loja ainda está aberta — a 99 fica pausada até ${fecha.toISOString()}`);
    await this.auditoria
      ?.registrar({
        tenantId: l.tenant_id,
        unidadeId: l.unidade_id,
        atorId: null,
        atorPerfil: 'sistema',
        tipo: 'delivery',
        acao: 'adiou_a_reabertura_no_canal',
        entidadeTipo: 'pausa_canal',
        entidadeId: l.id,
        detalhe: { canal: 'food99', de: isoOuNulo(l.ate), para: fecha.toISOString(), motivo: 'loja_aberta' },
      })
      .catch((e: any) => this.log.warn(`auditoria da pausa ${l.id}: ${e?.message ?? e}`));
    return true;
  }

  /**
   * INT-R1-72: grava a marca da tentativa em `externo_id` LOGO ANTES de pedir a pausa ao canal — só se a pausa ainda é a que
   * a volta leu (a mesma condição de `gravar`); mudou no meio (estendeu, reabriu, pausou de novo): nada sai e a volta seguinte
   * acerta. É a linha durável do que talvez tenha ficado no canal (V147): a resposta pode se perder depois daqui.
   */
  private async marcarTentativa(l: Linha, marca: string): Promise<boolean> {
    const r: any = await this.db.execute(sql`
      update pausa_canal set externo_id = ${marca}
       where id = ${l.id}::uuid and tenant_id = ${l.tenant_id}::uuid
         and date_trunc('milliseconds', ate) is not distinct from ${isoOuNulo(l.ate)}::timestamptz
         and date_trunc('milliseconds', pausado_em) is not distinct from ${isoOuNulo(l.pausado_em)}::timestamptz
         and externo_situacao is not distinct from ${l.externo_situacao}
      returning id`);
    return ((r.rows ?? r) as any[]).length > 0;
  }

  private async auditar(l: Linha, f: Feito) {
    if (!this.auditoria) return;
    const causa = causaDoProblema(f.erro); // ERR-1939: a mesma palavra da conferência e do aviso
    await this.auditoria.registrar({
      tenantId: l.tenant_id,
      unidadeId: l.unidade_id,
      atorId: null,
      atorPerfil: 'sistema',
      tipo: 'delivery',
      acao:
        f.situacao === 'aplicada'
          ? 'pausou_no_canal'
          : f.situacao === 'reaberta'
            ? 'reabriu_no_canal'
            : f.situacao === 'erro'
              ? 'canal_recusou_a_pausa'
              : 'canal_nao_confirmou_a_pausa',
      entidadeTipo: 'pausa_canal',
      entidadeId: l.id,
      origem: l.canal === 'ifood' ? 'orzuni' : '99food',
      detalhe: {
        canal: l.canal,
        ate: isoOuNulo(l.ate),
        erro: f.erro,
        ...(f.nota ? { nota: f.nota } : {}),
        ...(causa ? { causa } : {}),
        ...(f.codigo != null ? { codigo: f.codigo } : {}),
        ...(f.lojaNa99 ? { lojaNa99: f.lojaNa99 } : {}),
      },
    });
  }

  // ── o que dá para pausar daqui ──────────────────────────────────────────────────────────────────────────────────

  /**
   * O iFood e a 99 no "⏸ Pausar" da loja em uso: dá para pausar quando a empresa tem o canal ligado PARA esta loja (a 99:
   * a integração ativa — da loja ou da empresa toda; o iFood: a ligação viva da loja com o Orzuni e o direito ligado). A
   * pausa fica na loja da integração. Só nuvem (o servidor da loja pergunta pela rota da loja — `canaisExternosDaLoja`).
   */
  /**
   * A rota da loja (`GET /delivery/pausas/canais/loja`): a empresa vem do TOKEN do servidor; a loja que a tela pediu só vale
   * se for desta empresa (V86 — a do cabeçalho é conferida); sem ela, a do token. A resposta leva a empresa, que o
   * servidor da loja confere.
   */
  async canaisExternosParaALoja(tenantId: string, unidadePedida: unknown, unidadeDoToken: string | null) {
    const pedida = typeof unidadePedida === 'string' && /^[0-9a-f-]{36}$/i.test(unidadePedida) ? unidadePedida : null;
    let unidade = unidadeDoToken;
    if (pedida) {
      const r: any = await this.db.execute(sql`
        select 1 from unidade where id = ${pedida}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`);
      if ((r.rows ?? r).length) unidade = pedida;
    }
    return { tenantId, ...(await this.canaisExternos(tenantId, unidade)) };
  }

  /**
   * INT-R1-55: a leitura que FALHA (a integração da 99 ou as ligações do Orzuni) é "não li" — `naoLido` com o motivo —,
   * nunca "sem integração": antes as duas viravam disponível=false com motivo nulo e a pausa dizia "não está ligada".
   */
  async canaisExternos(tenantId: string, unidadeAtual: string | null): Promise<CanaisExternos> {
    const nao = (motivo: string | null): CanalExterno => ({ disponivel: false, unidadeId: null, motivo });
    const naoLi = (motivo: string): CanalExterno => ({ disponivel: false, unidadeId: null, motivo, naoLido: true });
    let food99: CanalExterno = nao(null);
    let ig: Awaited<ReturnType<Food99Service['integracaoDoTenant']>> = null;
    let leu99 = true;
    try {
      ig = (await this.food99?.integracaoDoTenant(tenantId)) ?? null;
    } catch (e: any) {
      if (!ehAusenciaDoEsquema(e)) {
        leu99 = false;
        this.log.warn(`"Pausar": a integração da 99 da empresa ${tenantId} não foi lida — ${e?.message ?? e}`);
      }
    }
    if (!leu99) food99 = naoLi(NAO_LI_A_99);
    else if (ig) {
      const daLoja = !unidadeAtual || !ig.unidadeId || ig.unidadeId === unidadeAtual;
      // A loja da 99 de agora vai junto: a pausa a grava com a intenção (INT-R1-45 da rodada 2, mig 551).
      food99 = daLoja
        ? { disponivel: true, unidadeId: ig.unidadeId ?? null, motivo: null, lojaExterna: lojaDa99NaMarca(ig.appShopId) }
        : nao('A 99 desta empresa é de outra loja.');
    }
    let ifood: CanalExterno = nao(null);
    let lojas: string[] | null = [];
    try {
      lojas = (await this.orzuni?.lojasLigadas(tenantId)) ?? [];
    } catch (e: any) {
      if (!ehAusenciaDoEsquema(e)) {
        lojas = null;
        this.log.warn(`"Pausar": as ligações do Orzuni da empresa ${tenantId} não foram lidas — ${e?.message ?? e}`);
      }
    }
    if (lojas === null) ifood = naoLi(NAO_LI_O_IFOOD);
    else if (unidadeAtual) ifood = lojas.includes(unidadeAtual) ? { disponivel: true, unidadeId: unidadeAtual, motivo: null } : nao(null);
    else if (lojas.length === 1) ifood = { disponivel: true, unidadeId: lojas[0], motivo: null };
    else if (lojas.length > 1) ifood = nao('Escolha a loja no topo da tela para pausar o iFood dela.');
    return { ifood, food99 };
  }
}
