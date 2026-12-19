import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { dataDaLoja } from '../../common/data-da-loja';
import { turnoTocaANoite } from '../../common/regras-escala';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { chaveTelefone, telefoneCadastro } from '../../common/telefone-chave';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { MODULO_CONTRATACAO } from '../admissao/contratar';
import { linkWaMe, type ParteDaMensagem } from '../admissao/comum/mensagem-ao-trabalhador';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ModuloService } from '../modulo/modulo.service';
import { sqlConversaNaJanela } from '../whatsapp/janela-da-conversa';
import { estadoDaPausa } from '../whatsapp/robo-pausa';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { AlocacaoDaOfertaDto, lerPelaPorta } from './dto/oferta.dto';
import { criarLinksDoTrabalhador, linkDoTrabalhador, lojaParaOTrabalhador } from './link-do-trabalhador';
import {
  antecedenciaDoTurno,
  corpoDoAviso,
  CUSTO_DO_AVISO,
  detalheDeQuemRecebe,
  diaComAno,
  faixaDaOferta,
  horaNoFusoDaLoja,
  horarioComIntervalo,
  horarioCurto,
  motivoDoAviso,
  ninguemRecebe,
  NOTA_DE_QUEM_RECEBE,
  payloadsDoAviso,
  previaDaMensagem,
  rodapeDaOferta,
  textoDoPrazo,
  variaveisDoAviso,
  type Antecedencia,
  type PorQueSemModelo,
  type ResultadoDoAviso,
} from './textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TURNO OFERECIDO AOS INTERMITENTES (frente 3 da contratação, fase 6; protótipo `regem-contratacao-intermitente.html`, aba
// "Convocação", seções 1 e 2; migs 588 e 589). Na Escala, a vaga aberta ganha "Oferecer aos intermitentes": a gaveta mostra o
// turno, a antecedência, o prazo, quem recebe o aviso, a mensagem e o custo (`previa`); "Oferecer o turno" grava a oferta e
// manda o aviso com "Posso" e "Não posso" (`oferecer`); o turno mostra as contagens e "Quem disse que pode" (`ver`). Ninguém
// fica convocado por isso — a convocação é a fase 7.
//
// Só NUVEM (as tabelas dos avisos e dos links são `@cloud-only`; `turno_oferecido` desce à loja só com as contagens). Só o
// presidente e o gerente com a permissão "Admissões", com o módulo "Contratação" ligado na loja do TURNO (conferido aqui de
// novo: com "Todas as lojas" a guarda olha o padrão da rede — V96/V130).
//
// A gravação (uma transação, V118): a alocação travada e conferida de novo (viva, sem pessoa, sem oferta, a antecedência pelo
// dia da LOJA — V46), a oferta (o índice único da alocação: a 2ª vira 409 — V24), um aviso por pessoa com `envio = 'reservado'`,
// um link por pessoa e a auditoria sem telefone (V5). Depois do commit, a rede (V167): cada aviso sai pelo WhatsApp da loja
// (os botões dentro da janela de 24 h, o modelo `turno_disponivel` fora dela) e o resultado é gravado logo depois do envio
// DAQUELE aviso — o "failed" que a Meta manda depois acha o aviso pelo `wamid` (ERR-1769). O que não sai pelo WhatsApp da
// loja (o QR Code nunca manda mensagem fria; a equipe na conversa; o modelo ainda sem a aprovação da Meta) volta na resposta
// com o `wa.me` pronto, por pessoa, e o motivo (fora do protótipo).

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O modelo da Meta do aviso (`CATALOGO_UTILIDADE`). */
export const MODELO_DO_AVISO = 'turno_disponivel';
/** Quantos avisos saem ao mesmo tempo (a loja tem poucos intermitentes por função; o limite só não deixa a Meta em rajada). */
const ENVIOS_AO_MESMO_TEMPO = 4;
const NAO_ACHOU = 'Turno não encontrado.';

/** Quem oferece (e, na fase 7, convoca): o presidente, ou o gerente com a permissão "Admissões" (a supervisão nunca — V96). */
export function exigirQuemOferece(user: AuthUser): void {
  if (user.categoria === 'presidente') return;
  if (user.categoria === 'gerente' && podeAcessar(user.permissoes, 'admissoes')) return;
  throw new ForbiddenException(
    'Oferecer e convocar turnos é do presidente ou do gerente com a permissão "Admissões". Quem muda o perfil é o presidente.',
  );
}

/** O turno da Escala como a oferta lê: o horário EFETIVO do dia (a troca do dia vence o turno) e a função da vaga. */
export interface TurnoLido {
  id: string;
  unidadeId: string;
  data: string;
  colaboradorId: string | null;
  inicio: string;
  fim: string;
  pausaInicio: string | null;
  pausaFim: string | null;
  funcaoId: string | null;
  funcao: string;
  setor: string | null;
  fuso: string | null;
  ofertaId: string | null;
}

/** Uma pessoa que recebe o aviso (o telefone só fica no servidor: vai ao envio e ao `wa.me`). */
interface QuemRecebe {
  colaboradorId: string;
  nome: string;
  telefone: string;
}

/** Por onde o aviso sai nesta loja (a configuração do número principal, a mesma da frente 2). */
interface CanalDaLoja {
  tipo: 'cloud' | 'qr' | 'sem_whatsapp';
  /** A situação do modelo `turno_disponivel` (`aprovado`, `pendente`, `rascunho`…) ou nula (não existe). */
  modelo: string | null;
}

export interface EnvioDoAviso {
  colaboradorId: string;
  nome: string;
  resultado: ResultadoDoAviso;
  /** Por que não saiu (nulo = saiu). Fora do protótipo. */
  motivo: string | null;
  /** O link do `wa.me` com o texto pronto, quando o aviso não saiu pelo WhatsApp da loja e há telefone. */
  waMe: string | null;
}

@Injectable()
export class OfertaService {
  private readonly log = new Logger('Oferta');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly modulos: ModuloService,
    // O WhatsApp oficial da loja. Opcional: os testes passam um falso (ou nenhum — aí nada sai e volta o `wa.me`).
    @Optional() private readonly cloud?: WhatsappCloudService,
  ) {}

  // ── A loja ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * A loja da tela para ESCREVER (V86): a do cabeçalho (a fixa do gerente, a escolhida pelo presidente); sem ela, a única loja
   * da empresa; com "Todas as lojas" e mais de uma loja, recusa. Id fora do formato = nada achado.
   */
  private async lojaParaEscrever(tenantId: string, unidade: string | null): Promise<string> {
    if (unidade) {
      if (!UUID.test(unidade)) throw new NotFoundException(NAO_ACHOU);
      return unidade;
    }
    const lojas = linhas(
      await this.db.execute(sql`
        select id::text as id from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null order by id limit 2`),
    );
    if (lojas.length === 1) return String(lojas[0].id);
    if (!lojas.length) throw new NotFoundException(NAO_ACHOU);
    throw new BadRequestException({
      message: 'Escolha a loja no seletor do topo para oferecer o turno.',
      code: 'CONVOCACAO_ESCOLHA_A_LOJA',
    });
  }

  /** O módulo "Contratação" ligado na loja DO TURNO (a guarda olhou a loja do cabeçalho, que com "Todas" é a rede). */
  private async exigirModulo(tenantId: string, unidadeId: string, conn: any): Promise<void> {
    if (!(await this.modulos.ativo(tenantId, unidadeId, MODULO_CONTRATACAO, conn)))
      throw new ForbiddenException(`Módulo "${MODULO_CONTRATACAO}" está desativado para esta unidade.`);
  }

  // ── As leituras ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A alocação viva da loja, com o horário efetivo, a função, o fuso da loja e a oferta (se houver). `travar` = `for update`. */
  async lerTurno(conn: any, tenantId: string, alocacaoId: string, unidadeId: string | null, travar: boolean): Promise<TurnoLido> {
    if (!UUID.test(String(alocacaoId))) throw new NotFoundException(NAO_ACHOU);
    const [r] = linhas(
      await conn.execute(sql`
        select a.id::text as id, a.unidade_id::text as unidade_id, to_char(a.data, 'YYYY-MM-DD') as data,
               a.colaborador_id::text as colaborador_id,
               to_char(coalesce(a.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio,
               to_char(coalesce(a.hora_fim_override, t.hora_fim), 'HH24:MI') as fim,
               to_char(coalesce(a.pausa_inicio_override, t.pausa_inicio), 'HH24:MI') as pausa_inicio,
               to_char(coalesce(a.pausa_fim_override, t.pausa_fim), 'HH24:MI') as pausa_fim,
               e.funcao_id::text as funcao_id, coalesce(f.nome, e.sigla) as funcao, s.nome as setor,
               u.timezone as fuso, o.id::text as oferta_id
          from escala_alocacao a
          join turno t on t.id = a.turno_id and t.tenant_id = a.tenant_id
          join etiqueta e on e.id = a.etiqueta_id and e.tenant_id = a.tenant_id
          join unidade u on u.id = a.unidade_id and u.tenant_id = a.tenant_id
          left join funcao f on f.id = e.funcao_id and f.tenant_id = a.tenant_id
          left join setor s on s.id = e.setor_id and s.tenant_id = a.tenant_id
          left join turno_oferecido o on o.escala_alocacao_id = a.id and o.tenant_id = a.tenant_id
         where a.id = ${alocacaoId}::uuid and a.tenant_id = ${tenantId}::uuid
           and a.deleted_at is null and a.status = 'ativa'
           ${unidadeId ? sql`and a.unidade_id = ${unidadeId}::uuid` : sql``}
         ${travar ? sql`for update of a` : sql``}`),
    );
    if (!r) throw new NotFoundException(NAO_ACHOU);
    return {
      id: String(r.id),
      unidadeId: String(r.unidade_id),
      data: String(r.data),
      colaboradorId: r.colaborador_id ? String(r.colaborador_id) : null,
      inicio: String(r.inicio),
      fim: String(r.fim),
      pausaInicio: r.pausa_inicio ? String(r.pausa_inicio) : null,
      pausaFim: r.pausa_fim ? String(r.pausa_fim) : null,
      funcaoId: r.funcao_id ? String(r.funcao_id) : null,
      funcao: String(r.funcao ?? '').trim(),
      setor: r.setor ? String(r.setor) : null,
      fuso: r.fuso ? String(r.fuso) : null,
      ofertaId: r.oferta_id ? String(r.oferta_id) : null,
    };
  }

  /**
   * Quem recebe o aviso (A:84): o intermitente da loja, vivo e ativo, com a admissão não encerrada na função da vaga; menos
   * quem está de férias no dia (o `dia_especial` dele) e menos o menor de 18 quando o turno toca a noite (22h às 5h).
   */
  async quemRecebe(conn: any, tenantId: string, t: TurnoLido): Promise<QuemRecebe[]> {
    if (!t.funcaoId) return [];
    const noite = turnoTocaANoite({ horaInicio: t.inicio, horaFim: t.fim });
    const r = linhas(
      await conn.execute(sql`
        select c.id::text as id, coalesce(nullif(btrim(dp.nome_social), ''), c.nome) as nome, coalesce(c.telefone, '') as telefone
          from colaborador c
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
          left join colaborador_regra_trabalho rt on rt.id = c.id and rt.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.unidade_id = ${t.unidadeId}::uuid
           and c.deleted_at is null and c.status = 'ativo' and c.vinculo = 'intermitente'
           and exists (
             select 1 from admissao ad
              where ad.colaborador_id = c.id and ad.tenant_id = c.tenant_id
                and ad.situacao <> 'encerrada' and ad.funcao_id = ${t.funcaoId}::uuid)
           and not exists (
             select 1 from dia_especial de
              where de.tenant_id = c.tenant_id and de.colaborador_id = c.id and de.tipo = 'ferias' and de.deleted_at is null
                and ${t.data}::date between de.data and coalesce(de.data_fim, de.data))
           ${noite ? sql`and coalesce(rt.menor_18, false) = false` : sql``}
         order by 2, 1`),
    );
    return r.map((p) => ({ colaboradorId: String(p.id), nome: String(p.nome ?? '').trim(), telefone: String(p.telefone ?? '') }));
  }

  /** Por onde o aviso sai: o número principal (a configuração sem loja, como a frente 2) e a situação do modelo da Meta. */
  private async canalDaLoja(conn: any, tenantId: string): Promise<CanalDaLoja> {
    const [cfg] = linhas(
      await conn.execute(sql`
        select c.provedor, coalesce(c.wa_cloud_phone_id, '') as phone_id, coalesce(c.evolution_instancia, '') as instancia,
               (select w.status from whatsapp_template w
                 where w.tenant_id = c.tenant_id and w.nome = ${MODELO_DO_AVISO} and w.idioma = 'pt_BR') as modelo
          from cardapio_config c
         where c.tenant_id = ${tenantId}::uuid and c.unidade_id is null
         limit 1`),
    );
    if (!cfg) return { tipo: 'sem_whatsapp', modelo: null };
    const modelo = cfg.modelo ? String(cfg.modelo) : null;
    if (cfg.provedor === 'cloud') return { tipo: cfg.phone_id ? 'cloud' : 'sem_whatsapp', modelo };
    return { tipo: cfg.instancia ? 'qr' : 'sem_whatsapp', modelo };
  }

  /** O aviso da gaveta ANTES de oferecer, quando a mensagem não vai sair sozinha para todos (fora do protótipo). */
  private avisoDoCanal(canal: CanalDaLoja): string | null {
    if (canal.tipo === 'qr')
      return (
        'A loja usa a conexão por QR Code: o aviso não sai sozinho por ela (arrisca o número da loja). Depois de oferecer, ' +
        'mande pelo seu WhatsApp: o Regem monta a mensagem de cada pessoa.'
      );
    if (canal.tipo === 'sem_whatsapp')
      return 'A loja não tem o WhatsApp ligado ao Regem. Depois de oferecer, mande pelo seu WhatsApp: o Regem monta a mensagem de cada pessoa.';
    if (canal.modelo !== 'aprovado')
      return (
        'O modelo do aviso ainda espera a aprovação da Meta: agora o aviso só sai para quem falou com a loja nas últimas 24 ' +
        'horas. Para os outros, o Regem monta a mensagem para você mandar pelo seu WhatsApp.'
      );
    return null;
  }

  // ── A prévia (a gaveta) ─────────────────────────────────────────────────────────────────────────────────────────────

  /** GET /turnos-oferecidos/previa?alocacaoId — a gaveta "Oferecer aos intermitentes" (A:63–92). */
  async previa(user: AuthUser, unidade: string | null, consulta: unknown) {
    exigirQuemOferece(user);
    const { alocacaoId } = lerPelaPorta(AlocacaoDaOfertaDto, consulta);
    const loja = await this.lojaParaEscrever(user.tenantId, unidade);
    const t = await this.lerTurno(this.db, user.tenantId, alocacaoId, loja, false);
    await this.exigirModulo(user.tenantId, t.unidadeId, this.db);
    if (t.ofertaId) throw new ConflictException({ message: 'Este turno já foi oferecido.', code: 'OFERTA_JA_FEITA' });
    if (t.colaboradorId) throw new ConflictException({ message: 'Este turno já tem pessoa.', code: 'TURNO_COM_PESSOA' });
    const hoje = await dataDaLoja(this.db, user.tenantId, t.unidadeId);
    const antecedencia = antecedenciaDoTurno(hoje, t.data);
    const pessoas = await this.quemRecebe(this.db, user.tenantId, t);
    const nomeDaLoja = await lojaParaOTrabalhador(this.db, user.tenantId, t.unidadeId);
    const canal = await this.canalDaLoja(this.db, user.tenantId);
    const bloqueio = antecedencia.ok === false ? antecedencia.frase : !pessoas.length ? ninguemRecebe(t.funcao) : null;
    return {
      turno: this.turnoDaResposta(t),
      antecedencia,
      prazo: textoDoPrazo(t.data),
      quemRecebe: pessoas.map((p) => {
        const temCelular = telefoneCadastro(p.telefone).length >= 10;
        return { colaboradorId: p.colaboradorId, nome: p.nome, detalhe: detalheDeQuemRecebe(t.funcao, temCelular), temCelular };
      }),
      nota: NOTA_DE_QUEM_RECEBE,
      mensagem: previaDaMensagem({ loja: nomeDaLoja, data: t.data, inicio: t.inicio, fim: t.fim, funcao: t.funcao }),
      botoes: ['Posso', 'Não posso'],
      custo: CUSTO_DO_AVISO,
      rodape: rodapeDaOferta(pessoas.length),
      aviso: this.avisoDoCanal(canal),
      bloqueio,
      podeOferecer: bloqueio === null,
    };
  }

  /** O turno como a gaveta e a resposta mostram (o título "sáb., 30/01/2027 · 19h às 3h" e as linhas de "O turno"). */
  private turnoDaResposta(t: TurnoLido) {
    return {
      alocacaoId: t.id,
      unidadeId: t.unidadeId,
      data: t.data,
      dia: diaComAno(t.data),
      horario: horarioComIntervalo({ inicio: t.inicio, fim: t.fim, pausaInicio: t.pausaInicio, pausaFim: t.pausaFim }),
      titulo: `${diaComAno(t.data)} · ${horarioCurto(t.inicio, t.fim)}`,
      inicio: t.inicio,
      fim: t.fim,
      pausaInicio: t.pausaInicio,
      pausaFim: t.pausaFim,
      funcao: t.funcao,
      setor: t.setor,
    };
  }

  // ── Oferecer ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** POST /turnos-oferecidos — "Oferecer o turno": grava e manda os avisos. */
  async oferecer(user: AuthUser, unidade: string | null, corpo: unknown) {
    exigirQuemOferece(user);
    const { alocacaoId } = lerPelaPorta(AlocacaoDaOfertaDto, corpo);
    const loja = await this.lojaParaEscrever(user.tenantId, unidade);
    const gravado = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const t = await this.lerTurno(tx, user.tenantId, alocacaoId, loja, true);
        await this.exigirModulo(user.tenantId, t.unidadeId, tx);
        if (t.ofertaId) throw new ConflictException({ message: 'Este turno já foi oferecido.', code: 'OFERTA_JA_FEITA' });
        if (t.colaboradorId) throw new ConflictException({ message: 'Este turno já tem pessoa.', code: 'TURNO_COM_PESSOA' });
        const antecedencia: Antecedencia = antecedenciaDoTurno(await dataDaLoja(tx, user.tenantId, t.unidadeId), t.data);
        if (antecedencia.ok === false)
          throw new BadRequestException({ message: antecedencia.frase, code: 'OFERTA_ANTECEDENCIA' });
        const pessoas = await this.quemRecebe(tx, user.tenantId, t);
        if (!pessoas.length) throw new BadRequestException({ message: ninguemRecebe(t.funcao), code: 'OFERTA_SEM_QUEM_RECEBA' });

        const [o] = linhas(
          await tx.execute(sql`
            insert into turno_oferecido (tenant_id, unidade_id, escala_alocacao_id, oferecido_por, oferecido_por_nome, avisados)
            values (${user.tenantId}::uuid, ${t.unidadeId}::uuid, ${t.id}::uuid, ${user.colaboradorId ?? null}::uuid,
                    ${String(user.nome ?? '').trim() || null}, ${pessoas.length})
            on conflict (escala_alocacao_id) do nothing
            returning id::text as id, oferecido_em`),
        );
        // A outra oferta do mesmo turno passou antes (a trava da alocação não enxerga a linha nova na mesma leitura): 409.
        if (!o) throw new ConflictException({ message: 'Este turno já foi oferecido.', code: 'OFERTA_JA_FEITA' });
        const ids = sql.join(pessoas.map((p) => sql`${p.colaboradorId}::uuid`), sql`, `);
        const avisos = linhas(
          await tx.execute(sql`
            insert into turno_oferecido_aviso (tenant_id, unidade_id, turno_oferecido_id, colaborador_id)
            select ${user.tenantId}::uuid, ${t.unidadeId}::uuid, ${o.id}::uuid, x.colaborador_id
              from unnest(array[${ids}]::uuid[]) as x(colaborador_id)
            returning id::text as id, colaborador_id::text as colaborador_id`),
        );
        const codigos = await criarLinksDoTrabalhador(tx, {
          tenantId: user.tenantId,
          unidadeId: t.unidadeId,
          colaboradorIds: pessoas.map((p) => p.colaboradorId),
        });
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          unidadeId: t.unidadeId,
          atorId: user.colaboradorId ?? null,
          atorPerfil: user.categoria,
          tipo: 'pessoas',
          acao: 'turno.oferecer',
          entidadeTipo: 'turno_oferecido',
          entidadeId: String(o.id),
          detalhe: { alocacaoId: t.id, data: t.data, funcao: t.funcao, avisados: pessoas.length },
          origem: 'web',
        });
        const avisoDe = new Map(avisos.map((a) => [String(a.colaborador_id), String(a.id)]));
        return {
          id: String(o.id),
          oferecidoEm: o.oferecido_em instanceof Date ? o.oferecido_em : new Date(o.oferecido_em),
          turno: t,
          envios: pessoas.map((p) => ({ ...p, avisoId: avisoDe.get(p.colaboradorId)!, codigo: codigos.get(p.colaboradorId)! })),
        };
      }),
    );

    // Depois do commit: a rede (V167). Nunca lança — cada aviso vira um resultado.
    const t = gravado.turno;
    const nomeDaLoja = await lojaParaOTrabalhador(this.db, user.tenantId, t.unidadeId).catch(() => '');
    const canal = await this.canalDaLoja(this.db, user.tenantId).catch(
      (e: any): CanalDaLoja => (this.log.warn(`o canal do WhatsApp não foi lido (o aviso vai pelo wa.me): ${e?.message ?? e}`), { tipo: 'sem_whatsapp', modelo: null }),
    );
    const texto = { loja: nomeDaLoja, data: t.data, inicio: t.inicio, fim: t.fim, funcao: t.funcao };
    const envios = await emPartes(gravado.envios, ENVIOS_AO_MESMO_TEMPO, (p) => this.mandarAviso(user.tenantId, canal, texto, p));
    // A loja que ligou a API oficial antes do modelo existir: pede o modelo à Meta (na próxima oferta ele já pode estar aprovado).
    if (canal.tipo === 'cloud' && (!canal.modelo || canal.modelo === 'rascunho') && this.cloud)
      await this.cloud
        .garantirModeloUtilidade(user.tenantId, MODELO_DO_AVISO)
        .catch((e: any) => this.log.warn(`o modelo "${MODELO_DO_AVISO}" não foi pedido à Meta: ${String(e?.message ?? e).slice(0, 200)}`));

    const sairam = envios.filter((e) => e.resultado === 'enviado').map((e) => e.nome);
    return {
      id: gravado.id,
      avisados: envios.length,
      nomes: envios.map((e) => e.nome),
      enviadoEm: gravado.oferecidoEm.toISOString(),
      faixa: faixaDaOferta(sairam, horaNoFusoDaLoja(gravado.oferecidoEm, t.fuso), envios.length - sairam.length),
      envios,
    };
  }

  /**
   * Manda o aviso de UMA pessoa e grava o resultado na linha dela, logo depois do envio (só se ainda está `reservado`). A
   * ordem: sem telefone; a loja sem a API oficial (o QR Code nunca manda mensagem fria — MAT:15-17); a equipe na conversa; a
   * janela de 24 h aberta (a mensagem com os botões, sem modelo); o modelo aprovado; senão, sem modelo. Nunca lança (V3).
   */
  private async mandarAviso(
    tenantId: string,
    canal: CanalDaLoja,
    texto: { loja: string; data: string; inicio: string; fim: string; funcao: string },
    p: QuemRecebe & { avisoId: string; codigo: string },
  ): Promise<EnvioDoAviso> {
    const tel = telefoneCadastro(p.telefone);
    const link = linkDoTrabalhador(p.codigo);
    const corpo = corpoDoAviso(texto);
    const partes: ParteDaMensagem[] = [
      { texto: corpo },
      { texto: 'Para responder "Posso" ou "Não posso", abra:', link: { url: link, rotulo: 'Ver meus turnos' } },
    ];
    const waMe = linkWaMe(tel, partes);
    let resultado: ResultadoDoAviso;
    let porque: PorQueSemModelo | null = null;
    let wamid: string | null = null;
    try {
      if (tel.length < 10) resultado = 'sem_telefone';
      else if (canal.tipo !== 'cloud' || !this.cloud) {
        resultado = 'sem_modelo';
        porque = canal.tipo === 'qr' ? 'qr' : 'sem_whatsapp';
      } else if (await this.equipeNaConversa(tenantId, tel)) resultado = 'equipe_na_conversa';
      else {
        const para = await this.conversaNaJanela(tenantId, tel);
        const { posso, naoPosso } = payloadsDoAviso(p.avisoId);
        if (para) {
          const r = await this.cloud.enviarOpcoes(
            tenantId,
            para,
            `${corpo}\n\nVer meus turnos: ${link}`,
            [
              { id: posso, titulo: 'Posso' },
              { id: naoPosso, titulo: 'Não posso' },
            ],
            'Ver opções',
            true, // interna: o trabalhador não é cliente, a mensagem não entra na caixa de conversas
          );
          wamid = r.id ?? null;
          resultado = 'enviado';
        } else if (canal.modelo === 'aprovado') {
          const r = await this.cloud.enviarInterno(tenantId, `55${tel}`, {
            modelo: MODELO_DO_AVISO,
            variaveis: variaveisDoAviso(texto),
            botoes: { payloads: [posso, naoPosso], urlSufixo: p.codigo },
          });
          wamid = r.id ?? null;
          resultado = 'enviado';
        } else {
          resultado = 'sem_modelo';
          porque = 'modelo_pendente';
        }
      }
    } catch (e: any) {
      this.log.warn(`o aviso do turno oferecido não saiu (vai pelo wa.me): ${String(e?.message ?? e).slice(0, 200)}`);
      resultado = 'falhou';
    }
    try {
      await this.db.execute(sql`
        update turno_oferecido_aviso set envio = ${resultado}, wamid = ${wamid}
         where id = ${p.avisoId}::uuid and tenant_id = ${tenantId}::uuid and envio = 'reservado'`);
    } catch (e: any) {
      this.log.warn(`o resultado do aviso do turno oferecido não foi gravado: ${String(e?.message ?? e).slice(0, 200)}`);
    }
    return {
      colaboradorId: p.colaboradorId,
      nome: p.nome,
      resultado,
      motivo: motivoDoAviso(resultado, p.nome, porque),
      waMe: resultado === 'enviado' ? null : waMe,
    };
  }

  /** A equipe está na conversa com a pessoa (o robô calado): o aviso não sai pelo WhatsApp da loja. Lido sem lançar. */
  private async equipeNaConversa(tenantId: string, tel: string): Promise<boolean> {
    try {
      return (await estadoDaPausa(this.db, tenantId, `55${tel}`)).pausado;
    } catch (e: any) {
      this.log.warn(`a pausa da conversa não foi lida (segue sem ela): ${e?.code ?? e?.message ?? e}`);
      return false;
    }
  }

  /** O número como está na conversa aberta nas últimas 24 h (a janela da Meta), ou nulo. */
  private async conversaNaJanela(tenantId: string, tel: string): Promise<string | null> {
    const chave = chaveTelefone(tel);
    if (!chave) return null;
    const [j] = linhas(
      await this.db.execute(sql`
        select conversa.para from (select ${tenantId}::uuid as tenant_id, ${chave}::text as chave) b
        join ${sqlConversaNaJanela(sql`b.tenant_id`, sql`b.chave`)} conversa on true`),
    );
    return j?.para ? String(j.para) : null;
  }

  // ── O turno oferecido (as contagens e quem disse que pode) ──────────────────────────────────────────────────────────

  /** GET /turnos-oferecidos/:id — as contagens, "Quem disse que pode" (nome e hora) e o aviso de cada pessoa. */
  async ver(user: AuthUser, unidade: string | null, id: string) {
    exigirQuemOferece(user);
    if (!UUID.test(String(id)) || (unidade && !UUID.test(unidade))) throw new NotFoundException('Oferta não encontrada.');
    const [o] = linhas(
      await this.db.execute(sql`
        select o.id::text as id, o.escala_alocacao_id::text as alocacao_id, o.unidade_id::text as unidade_id,
               o.oferecido_em, o.oferecido_por_nome, o.avisados, o.pode, o.nao_pode
          from turno_oferecido o
         where o.id = ${id}::uuid and o.tenant_id = ${user.tenantId}::uuid
           ${unidade ? sql`and o.unidade_id = ${unidade}::uuid` : sql``}`),
    );
    if (!o) throw new NotFoundException('Oferta não encontrada.');
    await this.exigirModulo(user.tenantId, String(o.unidade_id), this.db);
    const pessoas = linhas(
      await this.db.execute(sql`
        select av.colaborador_id::text as colaborador_id, coalesce(nullif(btrim(dp.nome_social), ''), c.nome) as nome,
               av.resposta, av.respondido_em, av.respondido_por, av.envio
          from turno_oferecido_aviso av
          join colaborador c on c.id = av.colaborador_id and c.tenant_id = av.tenant_id
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
         where av.turno_oferecido_id = ${o.id}::uuid and av.tenant_id = ${user.tenantId}::uuid
         order by av.respondido_em nulls last, 2, 1`),
    );
    const iso = (v: unknown) => (v ? new Date(v as any).toISOString() : null);
    const avisados = Number(o.avisados ?? 0);
    const pode = Number(o.pode ?? 0);
    const naoPode = Number(o.nao_pode ?? 0);
    return {
      id: String(o.id),
      alocacaoId: String(o.alocacao_id),
      unidadeId: String(o.unidade_id),
      oferecidoEm: iso(o.oferecido_em),
      oferecidoPorNome: o.oferecido_por_nome ?? null,
      avisados,
      pode,
      naoPode,
      semResposta: Math.max(0, avisados - pode - naoPode),
      quemPode: pessoas
        .filter((p) => p.resposta === 'posso')
        .map((p) => ({ colaboradorId: String(p.colaborador_id), nome: String(p.nome ?? ''), respondidoEm: iso(p.respondido_em) })),
      pessoas: pessoas.map((p) => ({
        colaboradorId: String(p.colaborador_id),
        nome: String(p.nome ?? ''),
        resposta: p.resposta ?? null,
        respondidoEm: iso(p.respondido_em),
        respondidoPor: p.respondido_por ?? null,
        envio: String(p.envio),
        motivo: motivoDoAviso(String(p.envio), String(p.nome ?? '')),
      })),
    };
  }
}

/** Roda `f` em cada item, no máximo `n` ao mesmo tempo, devolvendo na ordem dos itens. */
async function emPartes<T, R>(itens: T[], n: number, f: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(itens.length);
  let proximo = 0;
  const trabalhador = async () => {
    while (proximo < itens.length) {
      const i = proximo++;
      out[i] = await f(itens[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, trabalhador));
  return out;
}
