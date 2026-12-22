import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { dataDaLoja } from '../../common/data-da-loja';
import { exigirBooleano } from '../../common/exigir';
import { ehDia } from '../../common/regras-escala';
import { resumoDaRegra, TIPOS_DE_REGRA_DA_LOJA } from '../../common/regras-da-loja';
import {
  contextoDaConversa,
  FORMATO_DA_CONVERSA,
  INSTRUCOES_DA_CONVERSA,
  jsonDaResposta,
  lerConversa,
  MAX_FALAS,
  MAX_LETRAS_DA_FALA,
  MAX_LETRAS_DA_MENSAGEM,
  mensagensDaConversa,
  MENSAGENS_POR_DIA,
  PRAZO_DA_LEITURA_MS,
  PRAZO_TOTAL_MS,
  precisaDeOutraLeitura,
  SAIDA_DA_CONVERSA,
  type CadastroDaConversa,
  type FalaDaConversa,
  type LeituraDaConversa,
} from '../../common/conversa-da-escala';
import { FRASE_DO_MISTER_PARADO } from '../agentes/agentes.regras';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FalhaDaIa, IaEmpresaService } from '../ia/ia-empresa.service';
import { EscalaRegrasDaLojaService } from './escala-regras-da-loja.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

/** O nome no medidor da IA da empresa (Mister › IA e uso): a conversa que a pessoa pede na tela (não é de agente). */
export const RECURSO_DA_CONVERSA = 'escala';
/**
 * A mesma leitura quando quem pede é o Mister (fase E5): o gasto é do Mister (`agentes.regras.ts`), conta no teto dele e não sai com
 * ele parado.
 */
export const RECURSO_DA_CONVERSA_NO_MISTER = 'mister_escala';
/** Quem lê primeiro, e quem lê de novo só quando uma regra não passou na conferência (o maior custa cerca de 20 vezes mais). */
const modeloDaLeitura = (env: NodeJS.ProcessEnv = process.env) => String(env.ESCALA_IA_MODELO ?? '').trim() || 'claude-haiku-5-5';
const modeloDaSegundaLeitura = (env: NodeJS.ProcessEnv = process.env) => String(env.ESCALA_IA_MODELO_DIFICIL ?? '').trim() || 'claude-sonnet-5-5';

function recusar(motivo: string, code: string): never {
  throw new BadRequestException({ message: motivo, code });
}

/**
 * A CONVERSA DA ESCALA (fase E4 de `docs/plano-escala-pela-conversa.md`; EC-4 e EC-10): a pessoa escreve do jeito dela, a IA da
 * empresa lê e devolve regras nos 12 tipos fechados, e o Regem confere cada uma antes de mostrar o cartão. Nada é gravado aqui —
 * guardar é o toque da pessoa (`regras-da-loja/conjunto`) — e o texto da conversa não fica no banco.
 */
@Injectable()
export class EscalaConversaService {
  private readonly logger = new Logger('EscalaConversa');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly regrasDaLoja: EscalaRegrasDaLojaService,
    private readonly ia: IaEmpresaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O que a tela precisa: ligada nesta loja, com IA na empresa, quem liga e quanto resta hoje. */
  async estado(user: AuthUser, unidadeId: string | null | undefined) {
    const loja = await this.regrasDaLoja.lojaDasRegras(user.tenantId, unidadeId);
    const hoje = await dataDaLoja(this.db, user.tenantId, loja.id);
    const [l] = linhas(
      await this.db.execute(sql`
        select ligada, case when dia = ${hoje}::date then mensagens else 0 end as mensagens
          from escala_conversa where unidade_id = ${loja.id}::uuid and tenant_id = ${user.tenantId}::uuid`),
    );
    return {
      loja,
      ligada: l?.ligada === true,
      /** A empresa tem IA (a chave dela ou a que a Regem inclui)? Sem ela, ligar não adianta. */
      temIa: await this.ia.temAcesso(user.tenantId),
      podeLigar: user.categoria === 'presidente',
      porDia: MENSAGENS_POR_DIA,
      restam: Math.max(0, MENSAGENS_POR_DIA - Number(l?.mensagens ?? 0)),
    };
  }

  /** Ligar ou desligar nesta loja (só o presidente — a rota). A mudança vai à auditoria. */
  async ligar(user: AuthUser, unidadeId: string | null | undefined, corpo: unknown) {
    const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {}) as { ligada?: unknown; lojaId?: unknown };
    const sobra = Object.keys(c).filter((k) => k !== 'ligada' && k !== 'lojaId');
    if (sobra.length) recusar(`Campo que esta rota não tem: ${sobra.join(', ')}.`, 'PEDIDO_INVALIDO');
    const ligada = exigirBooleano(c.ligada, 'ligada');
    const loja = await this.regrasDaLoja.lojaDasRegras(user.tenantId, unidadeId);
    if (c.lojaId !== loja.id) throw new ConflictException({ message: `A loja escolhida mudou para ${loja.nome} em outra aba. Abra esta tela de novo.`, code: 'LOJA_MUDOU' });
    await this.db.transaction(async (tx: any) => {
      const mudou = linhas(
        await tx.execute(sql`
          insert into escala_conversa (unidade_id, tenant_id, ligada, mudada_por, mudada_por_nome, mudada_em)
          values (${loja.id}::uuid, ${user.tenantId}::uuid, ${ligada}, ${user.colaboradorId ?? null}, ${user.nome ?? null}, clock_timestamp())
          on conflict (unidade_id) do update
             set ligada = excluded.ligada, mudada_por = excluded.mudada_por, mudada_por_nome = excluded.mudada_por_nome,
                 mudada_em = excluded.mudada_em, updated_at = clock_timestamp()
           where escala_conversa.tenant_id = excluded.tenant_id and escala_conversa.ligada is distinct from excluded.ligada
          returning unidade_id`),
      );
      if (!mudou.length) return;
      await this.auditoria.registrarNaTransacao(tx, {
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'config',
        acao: ligada ? 'ligou_a_conversa_da_escala' : 'desligou_a_conversa_da_escala',
        unidadeId: loja.id,
        entidadeTipo: 'escala_conversa',
        entidadeId: loja.id,
        detalhe: {},
      });
    });
    return this.estado(user, unidadeId);
  }

  private lerPedido(corpo: unknown): { lojaId: unknown; texto: string; antes: FalaDaConversa[]; periodo: { de: string; ate: string } | null } {
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) recusar('Mande a mensagem.', 'PEDIDO_INVALIDO');
    const c = corpo as Record<string, unknown>;
    const sobra = Object.keys(c).filter((k) => !['lojaId', 'texto', 'antes', 'de', 'ate'].includes(k));
    if (sobra.length) recusar(`Campo que esta rota não tem: ${sobra.join(', ')}.`, 'PEDIDO_INVALIDO');
    if (typeof c.texto !== 'string' || !c.texto.trim()) recusar('Escreva a mensagem.', 'SEM_TEXTO');
    const texto = c.texto.trim();
    if (texto.length > MAX_LETRAS_DA_MENSAGEM) recusar(`Uma mensagem vai até ${MAX_LETRAS_DA_MENSAGEM} letras. Mande em partes.`, 'TEXTO_LONGO');
    const lidas = c.antes === undefined ? [] : c.antes;
    if (!Array.isArray(lidas)) recusar('A conversa de antes vem numa lista.', 'PEDIDO_INVALIDO');
    const antes = lidas.slice(-MAX_FALAS).map((f: any): FalaDaConversa => {
      if (!f || (f.de !== 'eu' && f.de !== 'regem') || typeof f.texto !== 'string') recusar('A conversa de antes veio fora do formato.', 'PEDIDO_INVALIDO');
      return { de: f.de, texto: f.texto.slice(0, MAX_LETRAS_DA_FALA) };
    });
    // O período da tela só ajuda a IA a entender ("na segunda semana"); incompleto, vai sem ele.
    const periodo = ehDia(c.de) && ehDia(c.ate) && (c.ate as string) >= (c.de as string) ? { de: c.de as string, ate: c.ate as string } : null;
    return { lojaId: c.lojaId, texto, antes, periodo };
  }

  /** POST /escala/entender — lê a mensagem e devolve os cartões. Nada é gravado, a não ser a contagem do dia. */
  async entender(user: AuthUser, unidadeId: string | null | undefined, corpo: unknown): Promise<LeituraDaConversa & { restam: number }> {
    const p = this.lerPedido(corpo);
    const loja = await this.regrasDaLoja.lojaDasRegras(user.tenantId, unidadeId);
    if (p.lojaId !== loja.id) throw new ConflictException({ message: `A loja escolhida mudou para ${loja.nome} em outra aba. Abra esta tela de novo.`, code: 'LOJA_MUDOU' });
    const hoje = await dataDaLoja(this.db, user.tenantId, loja.id);
    const usadas = await this.reservarMensagem(user.tenantId, loja, hoje);
    const cadastro = await this.cadastro(user.tenantId, loja, hoje, p.periodo);
    const r = await this.lerComIa(user.tenantId, cadastro, p.texto, p.antes);
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'escala',
      acao: 'conversou_sobre_a_escala',
      unidadeId: loja.id,
      entidadeTipo: 'escala_conversa',
      entidadeId: loja.id,
      // Só contagens: o texto da conversa não fica guardado.
      detalhe: { modelo: r.modelo, leituras: r.leituras, propostas: r.leitura.propostas.length, naoVirouRegra: r.leitura.naoVirouRegra.length },
    });
    return { ...r.leitura, restam: Math.max(0, MENSAGENS_POR_DIA - usadas) };
  }

  /**
   * A mesma leitura, pedida pelo Mister (fase E5): `texto` é o pedido inteiro e `falas`, o que a pessoa escreveu de fato (a frase da
   * regra só sai dali). Não usa a contagem da tela: quem limita é o Mister (as perguntas por dia e o teto de gasto). Nada é gravado.
   */
  async entenderPeloMister(tenantId: string, unidadeId: string | null | undefined, texto: string, falas: string[], prazoMs: number): Promise<LeituraDaConversa & { loja: { id: string; nome: string } }> {
    const loja = await this.regrasDaLoja.lojaDasRegras(tenantId, unidadeId);
    const cadastro = await this.cadastro(tenantId, loja, await dataDaLoja(this.db, tenantId, loja.id), null);
    const { leitura } = await this.lerComIa(tenantId, cadastro, texto.slice(0, MAX_LETRAS_DA_MENSAGEM), [], { falas, prazoMs });
    return { ...leitura, loja };
  }

  /** As regras que valem hoje na loja, como o cartão as mostra. */
  async regrasQueValem(tenantId: string, unidadeId: string | null | undefined): Promise<{ loja: { id: string; nome: string }; regras: CadastroDaConversa['regras'] }> {
    const loja = await this.regrasDaLoja.lojaDasRegras(tenantId, unidadeId);
    const cadastro = await this.cadastro(tenantId, loja, await dataDaLoja(this.db, tenantId, loja.id), null);
    return { loja, regras: cadastro.regras };
  }

  /** A vez do dia, reservada na mesma instrução que confere o teto e se a conversa está ligada (V98). */
  private async reservarMensagem(tenantId: string, loja: { id: string; nome: string }, hoje: string): Promise<number> {
    const [vez] = linhas(
      await this.db.execute(sql`
        update escala_conversa
           set mensagens = case when dia = ${hoje}::date then mensagens + 1 else 1 end, dia = ${hoje}::date, updated_at = clock_timestamp()
         where unidade_id = ${loja.id}::uuid and tenant_id = ${tenantId}::uuid and ligada
           and (dia is distinct from ${hoje}::date or mensagens < ${MENSAGENS_POR_DIA})
        returning mensagens`),
    );
    if (vez) return Number(vez.mensagens);
    const [l] = linhas(await this.db.execute(sql`select ligada from escala_conversa where unidade_id = ${loja.id}::uuid and tenant_id = ${tenantId}::uuid`));
    if (l?.ligada !== true) throw new ForbiddenException({ message: 'A conversa com IA está desligada nesta loja. As regras entram pelo formulário.', code: 'CONVERSA_DESLIGADA' });
    // 409, não 429: a tela troca todo 429 pelo aviso geral de "muitas chamadas", e o motivo se perderia.
    throw new ConflictException({ message: `A loja já usou as ${MENSAGENS_POR_DIA} mensagens de hoje. Amanhã a conversa volta; até lá, as regras entram pelo formulário.`, code: 'LIMITE_DO_DIA' });
  }

  /** O cadastro que a IA lê: nomes, funções, turnos e as regras que valem. Nada de documento, salário, sexo ou telefone. */
  private async cadastro(tenantId: string, loja: { id: string; nome: string }, hoje: string, periodo: { de: string; ate: string } | null): Promise<CadastroDaConversa> {
    const [{ nomes }, regras, gente, turnos] = await Promise.all([
      this.regrasDaLoja.cadastroDaLoja(tenantId, loja.id),
      this.regrasDaLoja.regrasVivas(tenantId, loja.id),
      this.db.execute(sql`
        with ultima as (
          select distinct on (a.colaborador_id) a.colaborador_id, e.funcao_id
            from escala_alocacao a
            join etiqueta e on e.id = a.etiqueta_id and e.tenant_id = a.tenant_id
           where a.tenant_id = ${tenantId}::uuid and a.unidade_id = ${loja.id}::uuid and a.deleted_at is null
             and a.colaborador_id is not null and a.data >= ${somarDias(hoje, -60)}::date
           order by a.colaborador_id, a.data desc, a.id
        )
        select u.colaborador_id::text as id, f.nome as funcao
          from ultima u join funcao f on f.id = u.funcao_id and f.tenant_id = ${tenantId}::uuid`),
      this.db.execute(sql`
        select t.id::text as id, t.pausa_inicio::text as pi, t.pausa_fim::text as pf
          from turno t where t.tenant_id = ${tenantId}::uuid and t.unidade_id = ${loja.id}::uuid and t.deleted_at is null`),
    ]);
    const pessoas = [...nomes.pessoas]; // antes de nomear quem saiu: a IA só cita quem está no cadastro
    await this.regrasDaLoja.nomearQuemSaiu(tenantId, regras, nomes);
    const funcaoDe = new Map(linhas(gente).map((g) => [String(g.id), String(g.funcao)]));
    const pausaDe = new Map(linhas(turnos).filter((t) => t.pi && t.pf).map((t) => [String(t.id), `${String(t.pi).slice(0, 5)} às ${String(t.pf).slice(0, 5)}`]));
    return {
      loja: loja.nome,
      hoje,
      periodo,
      pessoas: pessoas.map(([id, nome]) => ({ id, nome, funcao: funcaoDe.get(id) ?? null })),
      funcoes: [...nomes.funcoes].map(([id, nome]) => ({ id, nome })),
      turnos: [...nomes.turnos].map(([id, t]) => ({ id, ...t, pausa: pausaDe.get(id) ?? null })),
      // As que já venceram e as de uma versão mais nova do Regem ficam fora.
      regras: regras
        .filter((r) => r.situacao === 'valendo' && (TIPOS_DE_REGRA_DA_LOJA as readonly string[]).includes(String(r.tipo)) && (!r.vale_ate || r.vale_ate >= hoje))
        .map((r) => ({
          id: String(r.id),
          versao: String(r.versao),
          tipo: r.tipo,
          params: r.params,
          forca: r.forca,
          valeDe: r.vale_de ?? null,
          valeAte: r.vale_ate ?? null,
          resumo: resumoDaRegra(r.tipo, r.params ?? {}, nomes),
        })),
    };
  }

  /**
   * A leitura: o modelo menor primeiro e, só quando uma regra não passou na conferência do Regem, o maior — uma vez, dentro do mesmo
   * prazo total. Vale a que deixou menos coisa sem virar regra.
   */
  private async lerComIa(
    tenantId: string,
    cadastro: CadastroDaConversa,
    texto: string,
    antes: FalaDaConversa[],
    doMister?: { falas: string[]; prazoMs: number },
  ): Promise<{ leitura: LeituraDaConversa; modelo: string; leituras: number }> {
    const ate = Date.now() + (doMister?.prazoMs ?? PRAZO_TOTAL_MS);
    const falas = doMister?.falas ?? [...antes.filter((f) => f.de === 'eu').map((f) => f.texto), texto];
    const recurso = doMister ? RECURSO_DA_CONVERSA_NO_MISTER : RECURSO_DA_CONVERSA;
    const uma = async (modelo: string, prazoMs: number): Promise<LeituraDaConversa | null> => {
      const r = await this.ia.pedir(tenantId, {
        recurso,
        modelo,
        ...SAIDA_DA_CONVERSA,
        prazoMs,
        system: `${INSTRUCOES_DA_CONVERSA}\n\n${contextoDaConversa(cadastro)}`,
        messages: mensagensDaConversa(antes, texto),
        formato: FORMATO_DA_CONVERSA,
      });
      const bruto = r.recusou || r.parou === 'max_tokens' ? null : jsonDaResposta(r.texto);
      return bruto ? lerConversa(bruto, cadastro, falas) : null;
    };
    const primeiro = modeloDaLeitura();
    let leitura: LeituraDaConversa | null;
    try {
      leitura = await uma(primeiro, Math.min(PRAZO_DA_LEITURA_MS, ate - Date.now()));
    } catch (e) {
      throw this.erroDaIa(e);
    }
    let modelo = primeiro;
    let leituras = 1;
    const segundo = modeloDaSegundaLeitura();
    const resta = ate - Date.now();
    if (precisaDeOutraLeitura(leitura) && segundo !== primeiro && resta > 5_000) {
      try {
        const outra = await uma(segundo, resta);
        leituras = 2;
        if (outra && (!leitura || outra.naoVirouRegra.length <= leitura.naoVirouRegra.length)) {
          leitura = outra;
          modelo = segundo;
        }
      } catch (e) {
        // Sem a segunda, vale a primeira (o que não virou regra aparece com o motivo); sem nenhuma, o erro.
        if (!leitura) throw this.erroDaIa(e);
        this.logger.warn(`a segunda leitura não veio (${e instanceof FalhaDaIa ? e.motivo : 'erro'})`);
      }
    }
    if (!leitura) throw new BadGatewayException({ message: 'Não consegui ler esta mensagem. Escreva de outro jeito, ou use o formulário.', code: 'NAO_ENTENDEU' });
    return { leitura, modelo, leituras };
  }

  /** A falha da IA em frase para a tela (o motivo já foi ao log pela porta da IA; a conversa, nunca). */
  private erroDaIa(e: unknown): HttpException {
    if (!(e instanceof FalhaDaIa)) {
      this.logger.error(`a conversa da escala falhou: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
      return new BadGatewayException({ message: 'A conversa não respondeu agora. Tente de novo, ou use o formulário.', code: 'IA_FORA' });
    }
    if (e.motivo === 'limite_por_minuto' || e.motivo === 'indisponivel' || e.motivo === 'pedido_invalido')
      return new ServiceUnavailableException({ message: 'A IA não respondeu agora. Tente de novo em instantes, ou use o formulário.', code: 'IA_FORA' });
    // Só a leitura pedida pelo Mister é de agente: com ele parado, a chamada nem sai (`IaEmpresaService.pedir`).
    if (e.motivo === 'agente_parado') return new ServiceUnavailableException({ message: FRASE_DO_MISTER_PARADO, code: 'MISTER_PARADO' });
    const motivo =
      e.motivo === 'sem_chave'
        ? 'A empresa ainda não tem IA ligada.'
        : e.motivo === 'chave_recusada'
          ? 'A chave de IA da empresa foi recusada.'
          : e.motivo === 'sem_credito'
            ? 'A conta de IA da empresa está sem crédito.'
            : 'O teto de gasto com IA foi atingido.';
    return new ServiceUnavailableException({ message: `${motivo} O presidente vê em Mister › IA e uso. Enquanto isso, as regras entram pelo formulário.`, code: 'IA_SEM_ACESSO' });
  }
}
