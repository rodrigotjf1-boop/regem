import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EstoqueService } from '../estoque/estoque.service';
import { nomeCurto } from '../etiqueta-validade/etiqueta-conteudo';
import { EtiquetaValidadeService } from '../etiqueta-validade/etiqueta-validade.service';
import {
  conferirGrau,
  ehTipoDeEquipamento,
  esfriamento,
  foraDaFaixa,
  grau,
  lerGrau,
  type Limite,
  limiteDoDia,
  type RelogioDaLoja,
  relogioDaLoja,
  type TipoDeEquipamento,
  versaoEm,
  versoesEmOrdem,
} from './cozinha-contas';
import {
  type AjustesDaCozinha,
  type DecisaoGravada,
  JANELA_DAS_MEDIDAS,
  lerAjustes,
  lerAmostras,
  lerEsfriamentos,
  lerInsumo,
  lerMedida,
  lerPorcoesFritas,
  lerRotinas,
  type MedidaGravada,
} from './cozinha-dados';
import { amostraDaRegra, diaInteiro, quandoDito, TIPOS_DO_OLEO, type TipoDoOleo } from './cozinha-textos';
import {
  conflito,
  cortar,
  type CozinhaMudou,
  EVENTO_DA_COZINHA,
  EVENTO_DA_MEDIDA,
  type Executor,
  fotoDaEmpresa,
  instante,
  linhas,
  type LojaDaCozinha,
  lojaDaEscrita,
  lojasVisiveis,
  type MedidaAnotada,
  naoAchei,
  podeMudar,
  proibido,
  type QuemPede,
  recusar,
  TEXTOS,
  travarALoja,
  ufDaLoja,
} from './cozinha.comum';
import type { AmostraDto, AnotarMedidaDto, CorrigirMedidaDto, DecisaoDto, EsfriamentoDto, OleoDto } from './dto/cozinha.dto';
import { numeroOuReferencia } from './regras-da-cozinha';

const MINUTO = 60_000;
/** O relógio do aparelho pode estar adiantado: a margem que ele mesmo mediu e mais isto. */
const FOLGA_DO_RELOGIO = 2 * MINUTO;
/** Quem anota depois diz a que horas saiu do fogo: até 12 horas atrás. */
const SAIU_DO_FOGO_ATE = 12 * 60 * MINUTO;

/** Por onde a medida entrou. No KDS, que é de todos, a pessoa escolhe o nome; na tela e na conversa com o Mister, quem mede é quem está nela. */
export type PortaDaMedida = 'tela' | 'kds' | 'mister';
type OndeMediu = { loja: LojaDaCozinha; tipo: TipoDeEquipamento | null; emUso: boolean };
type MedidaDaLoja = MedidaGravada & { lojaId: string };

/**
 * O QUE A EQUIPE ANOTA: a medida, a correção dela, o que se decidiu da comida, o que está esfriando, o óleo e a amostra. Tudo só se
 * ACRESCENTA, com o id de quem anotou: a mesma anotação que chega duas vezes (a resposta que se perdeu, a fila do aparelho) é uma só, e
 * a que chega com outro conteúdo é recusada. O número que a pessoa escreveu é conferido aqui, nunca na tela.
 */
@Injectable()
export class CozinhaMedidasService {
  private readonly log = new Logger(CozinhaMedidasService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly estoque: EstoqueService,
    private readonly etiquetas: EtiquetaValidadeService,
    private readonly eventos: EventEmitter2,
  ) {}

  // ───────────────────────────────────────────── a medida ───────────────────────────

  async anotar(u: QuemPede, unidade: string | null, dto: AnotarMedidaDto, porta: PortaDaMedida, agora = Date.now()) {
    if (!dto.equipamentoId === !dto.esfriamentoId) recusar('Diga qual é o equipamento, ou o que está esfriando.', 'CORPO_INVALIDO');
    if (dto.lido !== undefined && !dto.fotoRef) recusar('O número lido vem com a foto do visor.', 'CORPO_INVALIDO');
    if ((dto.medidoEm === undefined) !== (dto.margemMs === undefined)) recusar('A hora do aparelho vem com a margem dela.', 'CORPO_INVALIDO');
    // Na tela, quem mede é quem está nela. Só o KDS (que é de todos) e a fila do aparelho (que sobe depois) dizem quem foi.
    if (dto.quemId && porta !== 'kds' && dto.medidoEm === undefined) recusar('Quem mede é quem está na tela.', 'CORPO_INVALIDO');
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const ja = await lerMedida(this.db, u.tenantId, dto.id);
    if (ja) return this.aMesmaMedida(u.tenantId, lojas, ja, dto, agora);

    const onde = dto.equipamentoId ? await this.oEquipamento(u.tenantId, lojas, dto.equipamentoId) : await this.oQueEsfria(u.tenantId, lojas, dto.esfriamentoId!);
    const { loja, tipo } = onde;
    const relogio = relogioDaLoja(loja.fuso);
    const em = this.horaDaMedida(dto, relogio, agora);
    const limite = tipo ? await this.limiteDaHora(u.tenantId, { ...onde, tipo }, dto.equipamentoId!, relogio, em) : null;
    if (!tipo && !(await lerAjustes(this.db, u.tenantId, loja.id)).ligada) throw conflito(TEXTOS.desligada, 'COZINHA_DESLIGADA');
    const valor = this.oNumero(tipo, dto.valor, dto.confirmado);
    const foto = fotoDaEmpresa(dto.fotoRef, u.tenantId);
    const quem = await this.quemFoi(u, loja.id, dto.quemId);
    const fora = !!tipo && !!limite && foraDaFaixa(tipo, limite, valor);
    const nova = linhas(
      await this.db.execute(sql`
        insert into cozinha_medida (id, tenant_id, unidade_id, aparelho_id, esfriamento_id, valor, lido, limite, limite_exclui, fora, medido_em, hora_do_aparelho, margem_ms,
                                    origem, por, por_nome, registrado_por, foto_ref)
        values (${dto.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${dto.equipamentoId ?? null}::uuid, ${dto.esfriamentoId ?? null}::uuid, ${valor}::numeric, ${dto.lido ?? null}::numeric,
                ${limite?.valor ?? null}::numeric, ${limite?.exclui ?? false}, ${fora}, ${instante(em)}, ${dto.medidoEm !== undefined}, ${dto.margemMs ?? null}::integer,
                ${dto.lido !== undefined ? 'foto' : porta}, ${quem.id}::uuid, ${quem.nome}::text, ${u.colaboradorId}::uuid, ${foto}::text)
        on conflict (id) do nothing
        returning id::text as id`),
    ).length;
    const gravada = await lerMedida(this.db, u.tenantId, dto.id);
    // Outro envio da mesma anotação gravou no meio do caminho; ou o id é de outra empresa, e disso não se diz nada.
    if (!nova) return this.aMesmaMedida(u.tenantId, lojas, gravada, dto, agora);
    this.avisar(u.tenantId, gravada!);
    return this.resposta(u.tenantId, loja, gravada!, false, agora);
  }

  private avisar(tenantId: string, m: MedidaDaLoja): void {
    this.eventos.emit(EVENTO_DA_MEDIDA, { tenantId, unidadeId: m.lojaId, aparelhoId: m.aparelhoId, medidaId: m.id, fora: m.fora } satisfies MedidaAnotada);
  }

  private mudou(tenantId: string, unidadeId: string): void {
    this.eventos.emit(EVENTO_DA_COZINHA, { tenantId, unidadeId } satisfies CozinhaMudou);
  }

  private async aMesmaMedida(tenantId: string, lojas: readonly LojaDaCozinha[], ja: MedidaDaLoja | null, dto: AnotarMedidaDto, agora: number) {
    const loja = ja && lojas.find((l) => l.id === ja.lojaId);
    const igual =
      !!ja &&
      !ja.corrigeId &&
      ja.aparelhoId === (dto.equipamentoId?.toLowerCase() ?? null) &&
      ja.esfriamentoId === (dto.esfriamentoId?.toLowerCase() ?? null) &&
      ja.valor === lerGrau(dto.valor) &&
      (ja.lido ?? null) === (dto.lido ?? null) &&
      (!dto.quemId || ja.quemId === dto.quemId.toLowerCase());
    if (!loja || !igual) throw conflito(TEXTOS.outraNoLugar, 'JA_ANOTADA');
    return this.resposta(tenantId, loja, ja, true, agora);
  }

  private async resposta(tenantId: string, loja: LojaDaCozinha, m: MedidaDaLoja, repetida: boolean, agora: number) {
    const relogio = relogioDaLoja(loja.fuso);
    const { deNovoMinutos } = await lerAjustes(this.db, tenantId, loja.id);
    const hora = m.horaDoAparelho ? `com a hora em que foi medida: ${quandoDito(m.em, agora, relogio)}` : 'com a hora de agora';
    return {
      id: m.id,
      repetida,
      fora: m.fora,
      grau: grau(m.valor),
      texto: m.fora ? `Anotado: ${grau(m.valor)}, fora da faixa. Medir de novo ${quandoDito(m.em + deNovoMinutos * MINUTO, agora, relogio)}.` : `Anotado, ${hora}.`,
    };
  }

  /** O número escrito, conferido. O que parece engano volta com a pergunta; a pessoa confirma, e ele entra (`confirmado`). */
  private oNumero(tipo: TipoDeEquipamento | null, escrito: string, confirmado = false): number {
    const lido = conferirGrau(tipo, escrito, confirmado);
    if ('recusa' in lido) recusar(lido.recusa.message, lido.recusa.code, 400, { confirmavel: lido.recusa.confirmavel });
    return (lido as { valor: number }).valor;
  }

  /** O equipamento da loja que a pessoa vê. O de outra loja volta como o que não existe. */
  private async oEquipamento(tenantId: string, lojas: readonly LojaDaCozinha[], id: string): Promise<OndeMediu> {
    const [a] = linhas(
      await this.db.execute(sql`
        select a.tipo, a.unidade_id::text as loja, (a.em_uso and a.deleted_at is null) as "emUso" from aparelho a where a.id = ${id}::uuid and a.tenant_id = ${tenantId}::uuid`),
    );
    const loja = a && ehTipoDeEquipamento(a.tipo) ? lojas.find((l) => l.id === a.loja) : undefined;
    if (!loja) throw naoAchei(TEXTOS.naoAcheiEquipamento, 'EQUIPAMENTO_NAO_ENCONTRADO');
    return { loja, tipo: a.tipo as TipoDeEquipamento, emUso: a.emUso === true };
  }

  /** A comida que está esfriando, na loja que a pessoa vê. */
  private async oQueEsfria(tenantId: string, lojas: readonly LojaDaCozinha[], id: string): Promise<OndeMediu> {
    const [e] = linhas(
      await this.db.execute(sql`select e.unidade_id::text as loja, e.cancelado_em is not null as cancelado from cozinha_esfriamento e where e.id = ${id}::uuid and e.tenant_id = ${tenantId}::uuid`),
    );
    const loja = e ? lojas.find((l) => l.id === e.loja) : undefined;
    if (!loja) throw naoAchei('Não achei o que está esfriando.', 'ESFRIAMENTO_NAO_ENCONTRADO');
    if (e.cancelado) throw conflito('Alguém tirou esta comida da lista.', 'ESFRIAMENTO_CANCELADO');
    return { loja, tipo: null, emUso: true };
  }

  /** Com o servidor à mão, a hora é a dele. Da fila do aparelho, vale a hora em que a pessoa mediu, já acertada pelo relógio do servidor. */
  private horaDaMedida(dto: AnotarMedidaDto, relogio: RelogioDaLoja, agora: number): number {
    if (dto.medidoEm === undefined) return agora;
    const em = Date.parse(dto.medidoEm);
    if (!Number.isFinite(em) || em > agora + (dto.margemMs ?? 0) + FOLGA_DO_RELOGIO)
      recusar('O relógio do aparelho está adiantado. Acerte a hora dele e anote de novo.', 'HORA_NO_FUTURO');
    if (em < agora - JANELA_DAS_MEDIDAS) recusar(`Esta medida é de ${diaInteiro(relogio.dia(em))}. Já passou do tempo de anotar.`, 'HORA_ANTIGA');
    return Math.min(em, agora);
  }

  /** O limite que valia na hora da medida. Equipamento fora de uso ou rotina desligada: só entra a medida de quando era para medir. */
  private async limiteDaHora(tenantId: string, onde: OndeMediu & { tipo: TipoDeEquipamento }, id: string, relogio: RelogioDaLoja, em: number): Promise<Limite> {
    const { loja, tipo, emUso } = onde;
    const versoes = (await lerRotinas(this.db, tenantId, loja.id, em)).filter((v) => v.aparelhoId === id.toLowerCase());
    const versao = versaoEm(versoesEmOrdem(versoes), em);
    const { ligada } = await lerAjustes(this.db, tenantId, loja.id);
    if (!(ligada && emUso) && !versao?.horas.length)
      throw ligada ? conflito('Este equipamento saiu de uso.', 'FORA_DE_USO') : conflito(TEXTOS.desligada, 'COZINHA_DESLIGADA');
    return limiteDoDia(tipo, await ufDaLoja(this.db, tenantId, loja.id), relogio.dia(em), versao?.limite ?? null);
  }

  /** Quem foi: o nome escolhido no KDS (ou guardado na fila do aparelho), desta loja ou da empresa inteira; sem escolha, quem está na tela. */
  private async quemFoi(u: QuemPede, lojaId: string, quemId: string | undefined): Promise<{ id: string; nome: string | null }> {
    if (!quemId) return u.colaboradorId ? { id: u.colaboradorId, nome: u.nome ?? null } : recusar('Escolha o seu nome na lista.', 'FALTA_A_PESSOA');
    const [c] = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome from colaborador c
         where c.id = ${quemId}::uuid and c.tenant_id = ${u.tenantId}::uuid and c.deleted_at is null and (c.unidade_id = ${lojaId}::uuid or c.unidade_id is null)`),
    );
    if (!c) recusar('Não achei esta pessoa na loja. Escolha o nome de novo.', 'PESSOA_INVALIDA');
    return { id: String(c.id), nome: String(c.nome) };
  }

  /**
   * CORRIGIR é uma medida nova que aponta a de antes, com o motivo: a de antes continua à vista, na gaveta e na planilha. Entra na hora
   * da medida corrigida, com o limite que valia nela. A foto fica só na de antes: a do servidor da loja sobe à nuvem uma vez, e quem a
   * envia troca o endereço de uma linha e apaga o arquivo (`midia-reconcile`) — a segunda linha ficaria com uma foto que não abre.
   */
  async corrigir(u: AuthUser, unidade: string | null, id: string, dto: CorrigirMedidaDto, agora = Date.now()) {
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const motivo = cortar(dto.motivo, 200);
    const [nova, repetida] = await repetirNoImpasse(() =>
      this.db.transaction(async (tx): Promise<[MedidaDaLoja, boolean]> => {
        const antes = await lerMedida(tx, u.tenantId, id, true);
        const loja = antes && lojas.find((l) => l.id === antes.lojaId);
        if (!antes || !loja) throw naoAchei(TEXTOS.naoAcheiMedida, 'MEDIDA_NAO_ENCONTRADA');
        const ja = await lerMedida(tx, u.tenantId, dto.id);
        if (ja) {
          if (ja.corrigeId === antes.id && ja.valor === lerGrau(dto.valor) && ja.motivo === motivo) return [ja, true];
          throw conflito(TEXTOS.outraNoLugar, 'JA_ANOTADA');
        }
        if (!podeMudar(u) && (await this.quemMediuPrimeiro(tx, u.tenantId, id)) !== u.colaboradorId)
          throw proibido('Só quem mediu, o gerente da loja e o presidente corrigem uma medida.', 'SEM_ACESSO');
        const [outra] = linhas(await tx.execute(sql`select 1 as ha from cozinha_medida where corrige_id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid limit 1`));
        if (outra) throw conflito('Esta medida já foi corrigida. Confira como ela está agora.', 'JA_CORRIGIDA');
        if (antes.em < agora - JANELA_DAS_MEDIDAS) throw conflito('Esta medida tem mais de 35 dias: ela fica como está.', 'CORRECAO_TARDE');
        const tipo = await this.tipoDoAparelho(tx, u.tenantId, antes.aparelhoId);
        const valor = this.oNumero(tipo, dto.valor, dto.confirmado);
        if (valor === antes.valor) recusar(`A medida já é ${grau(valor)}.`, 'VALOR_IGUAL');
        const fora = !!tipo && !!antes.limite && foraDaFaixa(tipo, antes.limite, valor);
        const gravou = linhas(
          await tx.execute(sql`
            insert into cozinha_medida (id, tenant_id, unidade_id, aparelho_id, esfriamento_id, valor, lido, limite, limite_exclui, fora, medido_em, hora_do_aparelho, margem_ms,
                                        origem, por, por_nome, registrado_por, foto_ref, corrige_id, motivo)
            select ${dto.id}::uuid, m.tenant_id, m.unidade_id, m.aparelho_id, m.esfriamento_id, ${valor}::numeric, m.lido, m.limite, m.limite_exclui, ${fora}, m.medido_em,
                   m.hora_do_aparelho, m.margem_ms, 'tela', ${u.colaboradorId}::uuid, ${u.nome ?? null}::text, ${u.colaboradorId}::uuid, null::text, m.id, ${motivo}
              from cozinha_medida m where m.id = ${id}::uuid and m.tenant_id = ${u.tenantId}::uuid
            on conflict (id) do nothing
            returning id::text as id`),
        ).length;
        if (!gravou) throw conflito(TEXTOS.outraNoLugar, 'JA_ANOTADA');
        await this.anotarNaTrilha(tx, u, loja.id, 'corrigiu_medida_da_cozinha', 'cozinha_medida', dto.id, { medida: id, antes: antes.valor, depois: valor, motivo });
        return [(await lerMedida(tx, u.tenantId, dto.id))!, false];
      }),
    );
    if (!repetida) this.avisar(u.tenantId, nova);
    return { id: nova.id, repetida, fora: nova.fora, grau: grau(nova.valor), texto: `Corrigida para ${grau(nova.valor)}. A de antes continua à vista.` };
  }

  /** Quem leu o visor da primeira vez, atrás das correções. Nulo quando a primeira ainda não chegou deste lado. */
  private async quemMediuPrimeiro(tx: Executor, tenantId: string, id: string): Promise<string | null> {
    const [l] = linhas(
      await tx.execute(sql`
        with recursive cadeia as (
          select m.corrige_id, m.por, 0 as n from cozinha_medida m where m.id = ${id}::uuid and m.tenant_id = ${tenantId}::uuid
          union all
          select a.corrige_id, a.por, c.n + 1 from cadeia c join cozinha_medida a on a.id = c.corrige_id and a.tenant_id = ${tenantId}::uuid where c.n < 50)
        select por::text as por from cadeia where corrige_id is null limit 1`),
    );
    return l?.por ?? null;
  }

  private async tipoDoAparelho(tx: Executor, tenantId: string, id: string | null): Promise<TipoDeEquipamento | null> {
    if (!id) return null;
    const [a] = linhas(await tx.execute(sql`select tipo from aparelho where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`));
    if (!ehTipoDeEquipamento(a?.tipo)) throw naoAchei(TEXTOS.naoAcheiEquipamento, 'EQUIPAMENTO_NAO_ENCONTRADO');
    return a.tipo;
  }

  private anotarNaTrilha(tx: Executor, u: AuthUser, lojaId: string, acao: string, entidadeTipo: string, entidadeId: string, detalhe: unknown): Promise<void> {
    return this.auditoria.registrarNaTransacao(tx, { tenantId: u.tenantId, atorId: u.colaboradorId, atorPerfil: u.categoria, tipo: 'checklist', acao, unidadeId: lojaId, entidadeTipo, entidadeId, detalhe });
  }

  // ───────────────────────────────────────────── a comida que ficou fora ──────────────────────

  /** O que a pessoa decidiu da comida (SA-6), ou o que ela fez no equipamento. O Regem guarda; quem decide é ela. */
  async decidir(u: QuemPede, unidade: string | null, dto: DecisaoDto, porta: PortaDaMedida, agora = Date.now()) {
    if (!dto.medidaId === !dto.esfriamentoId) recusar('Diga de qual medida, ou do que esfriou.', 'CORPO_INVALIDO');
    if (!dto.destino && !dto.nota) recusar('Escolha o que foi feito, ou escreva.', 'CORPO_INVALIDO');
    if (dto.quemId && porta !== 'kds') recusar('Quem decide é quem está na tela.', 'CORPO_INVALIDO');
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const nota = dto.nota ? cortar(dto.nota, 200) : null;
    const lerJa = async () =>
      linhas(
        await this.db.execute(sql`
          select medida_id::text as "medidaId", esfriamento_id::text as "esfriamentoId", destino, nota, por::text as "quemId", unidade_id::text as loja from cozinha_decisao
           where id = ${dto.id}::uuid and tenant_id = ${u.tenantId}::uuid`),
      )[0] as (Pick<DecisaoGravada, 'medidaId' | 'esfriamentoId' | 'destino' | 'nota' | 'quemId'> & { loja: string }) | undefined;
    const ja = await lerJa();
    const resposta = (repetida: boolean) => ({ id: dto.id, repetida, texto: 'Anotado.' });
    const aMesma = (l: typeof ja) =>
      !!l &&
      lojas.some((x) => x.id === l.loja) &&
      l.medidaId === (dto.medidaId?.toLowerCase() ?? null) &&
      l.esfriamentoId === (dto.esfriamentoId?.toLowerCase() ?? null) &&
      l.destino === (dto.destino ?? null) &&
      l.nota === nota &&
      (!dto.quemId || l.quemId === dto.quemId.toLowerCase());
    if (ja) {
      if (aMesma(ja)) return resposta(true);
      throw conflito(TEXTOS.outraNoLugar, 'JA_ANOTADA');
    }
    const { lojaId, aparelhoId } = dto.medidaId ? await this.aMedidaFora(u.tenantId, lojas, dto.medidaId) : await this.oQuePassouDoTempo(u.tenantId, lojas, dto.esfriamentoId!, agora);
    const quem = await this.quemFoi(u, lojaId, dto.quemId);
    const gravou = linhas(
      await this.db.execute(sql`
        insert into cozinha_decisao (id, tenant_id, unidade_id, aparelho_id, esfriamento_id, medida_id, destino, nota, por, por_nome, registrado_por, em)
        values (${dto.id}::uuid, ${u.tenantId}::uuid, ${lojaId}::uuid, ${aparelhoId}::uuid, ${dto.esfriamentoId ?? null}::uuid, ${dto.medidaId ?? null}::uuid, ${dto.destino ?? null}::text, ${nota}::text,
                ${quem.id}::uuid, ${quem.nome}::text, ${u.colaboradorId}::uuid, ${instante(agora)})
        on conflict (id) do nothing returning id::text as id`),
    ).length;
    if (gravou) this.mudou(u.tenantId, lojaId);
    else if (!aMesma(await lerJa())) throw conflito(TEXTOS.outraNoLugar, 'JA_ANOTADA');
    return resposta(!gravou);
  }

  private async aMedidaFora(tenantId: string, lojas: readonly LojaDaCozinha[], id: string): Promise<{ lojaId: string; aparelhoId: string | null }> {
    const m = await lerMedida(this.db, tenantId, id);
    if (!m || !m.aparelhoId || !lojas.some((l) => l.id === m.lojaId)) throw naoAchei(TEXTOS.naoAcheiMedida, 'MEDIDA_NAO_ENCONTRADA');
    const [depois] = linhas(await this.db.execute(sql`select 1 as ha from cozinha_medida where corrige_id = ${id}::uuid and tenant_id = ${tenantId}::uuid limit 1`));
    if (depois) throw conflito('Esta medida foi corrigida. Confira como ela está agora.', 'MEDIDA_MUDOU');
    if (!m.fora) throw conflito('Esta medida está na faixa.', 'MEDIDA_NA_FAIXA');
    return { lojaId: m.lojaId, aparelhoId: m.aparelhoId };
  }

  private async oQuePassouDoTempo(tenantId: string, lojas: readonly LojaDaCozinha[], id: string, agora: number): Promise<{ lojaId: string; aparelhoId: null }> {
    const { loja } = await this.oQueEsfria(tenantId, lojas, id);
    const [x] = await lerEsfriamentos(this.db, tenantId, loja.id, 0, agora + 1, id);
    if (!x || esfriamento(x.saiuEm, x.minutos, x.alvo, x.medidas, agora).situacao !== 'passou') throw conflito('Esta comida ainda está no tempo de esfriar.', 'AINDA_NO_TEMPO');
    return { lojaId: loja.id, aparelhoId: null };
  }

  // ───────────────────────────────────────────── o que está esfriando ─────────────────────────

  async esfriar(u: AuthUser, unidade: string | null, dto: EsfriamentoDto, agora = Date.now()) {
    const loja = await lojaDaEscrita(this.db, u, unidade, dto.lojaId);
    const relogio = relogioDaLoja(loja.fuso);
    const nome = cortar(dto.nome, 60);
    const lerJa = async () =>
      linhas(
        await this.db.execute(sql`
          select e.nome, e.unidade_id::text as loja, floor(extract(epoch from e.saiu_em) * 1000)::float8 as "saiuEm" from cozinha_esfriamento e
           where e.id = ${dto.id}::uuid and e.tenant_id = ${u.tenantId}::uuid`),
      )[0];
    const resposta = (repetida: boolean) => ({ id: dto.id, repetida, texto: 'Anotado. Meça de novo antes de o tempo acabar.' });
    const aMesma = (l: any) => !!l && l.loja === loja.id && l.nome === nome && (!dto.saiuHora || relogio.hora(Number(l.saiuEm)) === dto.saiuHora);
    const ja = await lerJa();
    if (ja) {
      if (aMesma(ja)) return resposta(true);
      throw conflito(TEXTOS.outraNoLugar, 'JA_ANOTADA');
    }
    await this.exigirLigada(u.tenantId, loja.id);
    const saiuEm = this.saiuDoFogo(dto.saiuHora, relogio, agora);
    const uf = await ufDaLoja(this.db, u.tenantId, loja.id);
    const dia = relogio.dia(saiuEm);
    const gravou = linhas(
      await this.db.execute(sql`
        insert into cozinha_esfriamento (id, tenant_id, unidade_id, nome, saiu_em, alvo, minutos, por, por_nome)
        values (${dto.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${nome}, ${instante(saiuEm)}, ${numeroOuReferencia('esfriar_ate', uf, dia).valor}::numeric,
                ${numeroOuReferencia('esfriar_minutos', uf, dia).valor}::integer, ${u.colaboradorId}::uuid, ${u.nome ?? null}::text)
        on conflict (id) do nothing returning id::text as id`),
    ).length;
    if (gravou) this.mudou(u.tenantId, loja.id);
    else if (!aMesma(await lerJa())) throw conflito(TEXTOS.outraNoLugar, 'JA_ANOTADA');
    return resposta(!gravou);
  }

  /** A última vez que o relógio da loja marcou esta hora. Passou de 12 horas, foi engano de digitação. */
  private saiuDoFogo(hora: string | undefined, relogio: RelogioDaLoja, agora: number): number {
    if (!hora) return agora;
    const hoje = relogio.dia(agora);
    const deHoje = relogio.instante(hoje, hora);
    const em = deHoje <= agora ? deHoje : relogio.instante(somarDias(hoje, -1), hora);
    if (agora - em > SAIU_DO_FOGO_ATE) recusar(`Confira a hora: ${hora} ${deHoje > agora ? 'ainda não chegou hoje' : 'já faz mais de 12 horas'}.`, 'HORA_DO_FOGO');
    return em;
  }

  /** Anotado por engano: sai da lista enquanto está esfriando. O que passou do tempo não sai: espera o que foi feito com a comida. */
  async cancelarEsfriamento(u: AuthUser, unidade: string | null, id: string, agora = Date.now()) {
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const { loja } = await this.oQueEsfria(u.tenantId, lojas, id);
    const [x] = await lerEsfriamentos(this.db, u.tenantId, loja.id, 0, agora + 1, id);
    if (!x) throw naoAchei('Não achei o que está esfriando.', 'ESFRIAMENTO_NAO_ENCONTRADO');
    if (!podeMudar(u) && x.porId !== u.colaboradorId) throw proibido('Só quem anotou, o gerente da loja e o presidente tiram da lista.', 'SEM_ACESSO');
    if (esfriamento(x.saiuEm, x.minutos, x.alvo, x.medidas, agora).situacao !== 'esfriando') throw conflito('O tempo desta comida já acabou: anote o que foi feito com ela.', 'JA_PASSOU');
    await this.db.transaction(async (tx) => {
      const saiu = linhas(
        await tx.execute(sql`
          update cozinha_esfriamento set cancelado_em = ${instante(agora)}, cancelado_por = ${u.colaboradorId}::uuid, cancelado_por_nome = ${u.nome ?? null}::text, updated_at = now()
           where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and cancelado_em is null returning id::text as id`),
      ).length;
      if (saiu) await this.anotarNaTrilha(tx, u, loja.id, 'cancelou_esfriamento_da_cozinha', 'cozinha_esfriamento', id, { nome: x.nome });
    });
    this.mudou(u.tenantId, loja.id);
    return { id, texto: 'Saiu da lista.' };
  }

  // ───────────────────────────────────────────── o óleo da fritadeira ─────────────────────────

  /**
   * O óleo: trocado, filtrado ou só olhado. Na troca, guarda quantas porções saíram desde a anterior (é daí que sai o costume da loja) e,
   * quando a loja escolheu o óleo no estoque e a pessoa disse quanto entrou, baixa o estoque. A troca fica anotada mesmo que o estoque
   * recuse; o mesmo pedido, mandado de novo, tenta a baixa outra vez e nunca baixa duas.
   */
  async anotarOleo(u: AuthUser, unidade: string | null, dto: OleoDto, agora = Date.now()) {
    if (dto.quantidade !== undefined && dto.tipo !== 'trocou') recusar('A quantidade é do óleo novo, na troca.', 'CORPO_INVALIDO');
    const loja = await lojaDaEscrita(this.db, u, unidade, dto.lojaId);
    const ajustes = await lerAjustes(this.db, u.tenantId, loja.id);
    const insumo = dto.quantidade !== undefined ? await lerInsumo(this.db, u.tenantId, loja.id, ajustes.oleoInsumoId) : null;
    const chave = `oleo:${dto.id.toLowerCase()}`;
    const { linha, repetida } = await this.gravarOleo(u, loja, ajustes, dto, insumo?.id ?? null, insumo ? uuidDeChave('movimento_manual', u.tenantId, chave) : null, agora);
    const base = { id: dto.id, repetida, texto: linha.tipo === 'trocou' ? 'Troca anotada. Recomecei a contar as porções.' : `Anotado: ${TIPOS_DO_OLEO[linha.tipo].toLowerCase()}.` };
    if (!linha.insumoId || linha.quantidade === null)
      return { ...base, estoque: dto.quantidade !== undefined && linha.tipo === 'trocou' ? { baixou: false, motivo: 'A loja não escolheu o óleo do estoque nos ajustes.' } : null };
    try {
      await this.estoque.createMovimento(
        u.tenantId,
        { itemId: linha.insumoId, tipo: 'saida', quantidade: linha.quantidade, motivo: 'Troca do óleo da fritadeira', chave, unidade: dto.unidade },
        loja.id,
        { colaboradorId: u.colaboradorId, categoria: u.categoria },
      );
      return { ...base, estoque: { baixou: true, motivo: null } };
    } catch (e) {
      const recusa = e instanceof HttpException ? (e.getResponse() as { message?: unknown }) : null;
      this.log.warn(`cozinha: a troca do óleo ${dto.id} ficou sem a baixa no estoque (${e instanceof HttpException ? e.getStatus() : (e as Error)?.name})`);
      return { ...base, estoque: { baixou: false, motivo: typeof recusa?.message === 'string' ? recusa.message : 'O estoque não respondeu. Anote de novo para tentar outra vez.' } };
    }
  }

  private async gravarOleo(u: AuthUser, loja: LojaDaCozinha, ajustes: AjustesDaCozinha, dto: OleoDto, insumoId: string | null, movimentoId: string | null, agora: number) {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        // Duas pessoas anotando a mesma troca: a segunda espera e conta as porções a partir da primeira.
        await travarALoja(tx, loja.id);
        const [ja] = linhas(
          await tx.execute(sql`
            select tipo, unidade_id::text as loja, insumo_id::text as "insumoId", quantidade::float8 as quantidade from cozinha_oleo where id = ${dto.id}::uuid and tenant_id = ${u.tenantId}::uuid`),
        );
        if (ja) {
          const igual = ja.loja === loja.id && ja.tipo === dto.tipo && (ja.quantidade === null ? insumoId === null : Number(ja.quantidade) === dto.quantidade);
          if (!igual) throw conflito(TEXTOS.outraNoLugar, 'JA_ANOTADA');
          return { repetida: true, linha: { tipo: ja.tipo as TipoDoOleo, insumoId: ja.insumoId as string | null, quantidade: ja.quantidade === null ? null : Number(ja.quantidade) } };
        }
        if (!ajustes.ligada) throw conflito(TEXTOS.desligada, 'COZINHA_DESLIGADA');
        const porcoes = dto.tipo === 'trocou' ? await this.porcoesDesdeATroca(tx, u.tenantId, loja.id, ajustes, agora) : null;
        const quantidade = insumoId ? dto.quantidade! : null;
        const gravou = linhas(
          await tx.execute(sql`
            insert into cozinha_oleo (id, tenant_id, unidade_id, tipo, em, porcoes, insumo_id, quantidade, movimento_id, por, por_nome)
            values (${dto.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${dto.tipo}, ${instante(agora)}, ${porcoes}::numeric, ${insumoId}::uuid, ${quantidade}::numeric, ${movimentoId}::uuid,
                    ${u.colaboradorId}::uuid, ${u.nome ?? null}::text)
            on conflict (id) do nothing returning id::text as id`),
        ).length;
        if (!gravou) throw conflito(TEXTOS.outraNoLugar, 'JA_ANOTADA');
        return { repetida: false, linha: { tipo: dto.tipo, insumoId, quantidade } };
      }),
    );
  }

  /** Nula na primeira troca anotada, ou sem produto marcado: não há de onde contar. */
  private async porcoesDesdeATroca(tx: Executor, tenantId: string, lojaId: string, ajustes: AjustesDaCozinha, agora: number): Promise<number | null> {
    const [troca] = linhas(
      await tx.execute(sql`
        select floor(extract(epoch from o.em) * 1000)::float8 as em from cozinha_oleo o
         where o.tenant_id = ${tenantId}::uuid and o.unidade_id = ${lojaId}::uuid and o.tipo = 'trocou' and o.em <= ${instante(agora)} order by o.em desc limit 1`),
    );
    return troca && ajustes.oleoProdutos.length ? lerPorcoesFritas(tx, tenantId, lojaId, ajustes.oleoProdutos, Number(troca.em), agora + 1) : null;
  }

  // ───────────────────────────────────────────── a amostra do almoço por quilo ──────────────────────

  async anotarAmostra(u: AuthUser, unidade: string | null, dto: AmostraDto, agora = Date.now()) {
    const loja = await lojaDaEscrita(this.db, u, unidade, dto.lojaId);
    const pratos = [...new Set(dto.pratos.map((p) => cortar(p, 60)))];
    const lerJa = async () => (await lerAmostras(this.db, u.tenantId, loja.id, sql`and a.id = ${dto.id}::uuid`))[0];
    const aMesma = (a: Awaited<ReturnType<typeof lerJa>> | undefined) => !!a && JSON.stringify(a.pratos) === JSON.stringify(pratos) && (dto.gramas === undefined || a.gramas === dto.gramas);
    const resposta = (repetida: boolean) => ({ id: dto.id, repetida, texto: 'Amostras anotadas.' });
    const ja = await lerJa();
    if (ja) {
      if (aMesma(ja)) return resposta(true);
      throw conflito(TEXTOS.outraNoLugar, 'JA_ANOTADA');
    }
    const relogio = relogioDaLoja(loja.fuso);
    const ajustes = await this.exigirLigada(u.tenantId, loja.id);
    const regra = ajustes.amostra ? amostraDaRegra(await ufDaLoja(this.db, u.tenantId, loja.id), relogio.dia(agora)) : null;
    if (!regra) throw conflito('A amostra do almoço por quilo está desligada nesta loja.', 'AMOSTRA_DESLIGADA');
    const gramas = dto.gramas ?? regra.gramas;
    if (gramas < regra.gramas) recusar(`A regra pede pelo menos ${regra.gramas} gramas de cada prato.`, 'POUCA_AMOSTRA');
    const gravou = linhas(
      await this.db.execute(sql`
        insert into cozinha_amostra (id, tenant_id, unidade_id, colhida_em, guardar_ate, gramas, pratos, por, por_nome)
        values (${dto.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${instante(agora)}, ${instante(agora + regra.horas * 60 * MINUTO)}, ${gramas}, ${JSON.stringify(pratos)}::jsonb,
                ${u.colaboradorId}::uuid, ${u.nome ?? null}::text)
        on conflict (id) do nothing returning id::text as id`),
    ).length;
    if (!gravou && !aMesma(await lerJa())) throw conflito(TEXTOS.outraNoLugar, 'JA_ANOTADA');
    return resposta(!gravou);
  }

  private async aAmostra(u: AuthUser, unidade: string | null, id: string) {
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const [dona] = linhas(await this.db.execute(sql`select unidade_id::text as loja from cozinha_amostra where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`));
    const loja = dona && lojas.find((l) => l.id === dona.loja);
    const [amostra] = loja ? await lerAmostras(this.db, u.tenantId, loja.id, sql`and a.id = ${id}::uuid`) : [];
    if (!loja || !amostra) throw naoAchei('Não achei esta amostra.', 'AMOSTRA_NAO_ENCONTRADA');
    return { loja, amostra, relogio: relogioDaLoja(loja.fuso) };
  }

  /** A pessoa anota que a amostra saiu da geladeira. Antes das horas da regra, a resposta diz até quando guardar. */
  async descartarAmostra(u: AuthUser, unidade: string | null, id: string, agora = Date.now()) {
    const { amostra, relogio } = await this.aAmostra(u, unidade, id);
    if (amostra.descartadaEm === null) {
      if (agora < amostra.guardarAte) throw conflito(`A regra manda guardar esta amostra até ${quandoDito(amostra.guardarAte, agora, relogio).replace(/^às /, 'as ')}.`, 'AINDA_GUARDAR');
      await this.db.execute(sql`
        update cozinha_amostra set descartada_em = ${instante(agora)}, descartada_por = ${u.colaboradorId}::uuid, descartada_por_nome = ${u.nome ?? null}::text, updated_at = now()
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and descartada_em is null`);
    }
    return { id, texto: 'Anotado.' };
  }

  /** Uma etiqueta para cada prato: a loja, o prato, o dia e a hora, quem colheu e até quando guardar. Sai na impressora de etiquetas. */
  async etiquetasDaAmostra(u: AuthUser, unidade: string | null, id: string) {
    const { loja, amostra, relogio } = await this.aAmostra(u, unidade, id);
    const dito = (ms: number) => `${diaInteiro(relogio.dia(ms))} ${relogio.hora(ms)}`;
    const etiquetas = amostra.pratos.map((prato) => [`@B${prato}`, `Amostra: ${dito(amostra.colhidaEm)}`, ...(amostra.por ? [`Resp.: ${nomeCurto(amostra.por)}`] : []), `@BGuardar até ${dito(amostra.guardarAte)}`]);
    const saiu = await this.etiquetas.imprimirAvulsas(u.tenantId, loja.id, etiquetas);
    if (!saiu) throw conflito('Nenhuma impressora cadastrada nesta loja. O cadastro fica em Configurações › Impressoras e cupons.', 'SEM_IMPRESSORA');
    return { id, etiquetas: etiquetas.length, texto: etiquetas.length === 1 ? 'A etiqueta foi para a impressora.' : `As ${etiquetas.length} etiquetas foram para a impressora.` };
  }

  private async exigirLigada(tenantId: string, lojaId: string): Promise<AjustesDaCozinha> {
    const ajustes = await lerAjustes(this.db, tenantId, lojaId);
    if (!ajustes.ligada) throw conflito(TEXTOS.desligada, 'COZINHA_DESLIGADA');
    return ajustes;
  }
}
