import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { cifrar, decifrar, decifrarBytes } from '../../common/cifra-segredo';
import { hojeISO, somarDias } from '../../common/data';
import { sqlUnidade } from '../../common/filtro-unidade';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ColaboradorService } from '../colaborador/colaborador.service';
import { exigirAcimaDaPessoa } from '../colaborador/nivel-do-colaborador';
import { ContratoService } from '../contrato/contrato.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { sha256 } from '../contratacao/arquivo-do-acordo';
import { tipoPelosBytes, LIMITE_DA_ADMISSAO } from './arquivo-da-admissao';
import {
  contaDaAdmissao,
  recalcularAdmissao,
  registrarEventoDaAdmissao,
  type FotoDaAdmissao,
  type VinculoDaAdmissao,
} from './comum/itens-da-admissao';
import { enviarLinkDaAdmissao, exigirQuemAdmite, previaDaAdmissao, type DepsDoContratar } from './contratar';
import { hashDoCodigo, novoCodigo, VALIDADE_DO_LINK_DIAS } from './link-da-admissao';
import { cpfMascarado, pixMascarado } from './mascaras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PESSOAS › CONTRATAÇÃO › ADMISSÕES (frente 2 da contratação, fase 3; protótipo, aba Admissão). A gestão da admissão — só
// presidente ou gerente com a permissão "Admissões", com o módulo "Contratação" ligado e na loja do cabeçalho (V48/V86): a
// lista com a conta de cada linha, a gaveta, o link novo, a foto do documento para conferir, as conferências do documento e
// da chave Pix, o ASO e o encerramento. Dado sensível (CPF, chave Pix, nascimento, ASO) nunca vai a log, auditoria nem
// WhatsApp; a gaveta mostra o CPF e a chave só mascarados.

export const SITUACOES_DA_LISTA = ['todas', 'faltam', 'prontas', 'vencido'] as const;
export const MOTIVOS_DO_ENCERRAMENTO = ['desistiu', 'sem_dados', 'aso_inapto', 'outro'] as const;
const ROTULO_DO_MOTIVO: Record<(typeof MOTIVOS_DO_ENCERRAMENTO)[number], string> = {
  desistiu: 'a pessoa desistiu',
  sem_dados: 'os dados não chegaram',
  aso_inapto: '"inapto" no exame (ASO)',
  outro: 'outro motivo',
};
/** Quantos dias o arquivo da admissão encerrada fica antes do expurgo [confirmar com o jurídico]. */
export const DIAS_ATE_O_EXPURGO = 90;

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const iso = (v: any): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** As colunas que a conta precisa, lidas em lote (a lista) ou de uma admissão (a gaveta) — a mesma forma do `lerFotoDaAdmissao`. */
function sqlDasAdmissoes(tenantId: string, unidade: string | null, so: { id?: string; vivas?: boolean }) {
  return sql`
    select a.*, to_char(a.aso_data, 'YYYY-MM-DD') as aso_data_txt, to_char(a.expurgo_em, 'YYYY-MM-DD') as expurgo_txt,
           coalesce(nullif(btrim(dp.nome_social), ''), c.nome) as nome,
           split_part(btrim(coalesce(dp.nome_social, dp.nome_civil, c.nome, '')), ' ', 1) as primeiro_nome,
           c.telefone,
           (dp.pix_chave_cifrada is not null) as tem_chave_pix,
           coalesce(d.fotos, 0) as fotos,
           e.modo as env_modo, e.situacao as env_situacao, coalesce(e.assinado_em, e.anexado_em) as env_feito_em,
           s.aceito_em as esocial_aceito_em
      from admissao a
      join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
      left join colaborador_dados_pessoais dp on dp.colaborador_id = a.colaborador_id and dp.tenant_id = a.tenant_id
      left join (
        select x.admissao_id, count(*)::int as fotos from admissao_documento x
         where x.tenant_id = ${tenantId}::uuid and x.tipo in ('doc_frente', 'doc_verso') and x.substituido_em is null
         group by x.admissao_id) d on d.admissao_id = a.id
      left join (
        select distinct on (x.admissao_id) x.admissao_id, x.modo, x.situacao, x.assinado_em, x.anexado_em
          from contrato_envelope x
         where x.tenant_id = ${tenantId}::uuid and x.tipo = 'admissao' and x.situacao not in ('cancelado', 'vencido')
         order by x.admissao_id, x.created_at desc, x.id desc) e on e.admissao_id = a.id
      left join (
        select distinct on (y.admissao_id) y.admissao_id, coalesce(y.respondido_em, y.conferido_em, y.updated_at) as aceito_em
          from esocial_envio y
         where y.tenant_id = ${tenantId}::uuid and y.evento = 'S-2200' and y.ambiente = 'producao' and y.situacao = 'aceito'
         order by y.admissao_id, y.created_at desc, y.id desc) s on s.admissao_id = a.id
     where a.tenant_id = ${tenantId}::uuid ${sqlUnidade('a.unidade_id', unidade)}
       ${so.id ? sql`and a.id = ${so.id}::uuid` : sql``}
       ${so.vivas ? sql`and a.situacao <> 'encerrada'` : sql``}`;
}

/** A linha lida → a foto da conta (a mesma régua do `recalcularAdmissao`). */
function fotoDaLinha(x: any): FotoDaAdmissao {
  return {
    vinculo: x.vinculo,
    situacao: x.situacao,
    primeiroNome: x.primeiro_nome || null,
    linkVenceEm: iso(x.link_vence_em),
    linkEnviadoEm: iso(x.link_enviado_em),
    linkEnvio: x.link_envio ?? null,
    linkAbertoEm: iso(x.link_aberto_em),
    dadosRecebidosEm: iso(x.dados_recebidos_em),
    fotosDoDocumento: Number(x.fotos ?? 0),
    documentoConferencia: x.documento_conferencia ?? null,
    documentoConferidoEm: iso(x.documento_conferido_em),
    temChavePix: x.tem_chave_pix === true,
    pixConferencia: x.pix_conferencia ?? null,
    pixConferidoEm: iso(x.pix_conferido_em),
    asoResultado: x.aso_resultado ?? null,
    asoData: x.aso_data_txt ?? null,
    contrato: x.env_situacao ? { modo: x.env_modo, situacao: x.env_situacao, feitoEm: iso(x.env_feito_em) } : null,
    esocialAceitoEm: iso(x.esocial_aceito_em),
    vtQuer: x.vt_quer ?? null,
    vtMeios: Array.isArray(x.vt_meios) ? x.vt_meios.map(String) : null,
    menor18: x.menor_18 === true,
    vagaPede18: x.vaga_pede_18 === true,
  };
}

@Injectable()
export class AdmissaoService {
  private readonly log = new Logger('Admissao');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly colaboradores: ColaboradorService,
    @Optional() private readonly cloud?: WhatsappCloudService,
    @Optional() private readonly whatsapp?: WhatsappService,
    @Optional() private readonly contrato?: ContratoService,
  ) {}

  /** As dependências do "Contratar" e do link (o `VagasService` monta as mesmas). */
  deps(): DepsDoContratar {
    return {
      db: this.db,
      auditoria: this.auditoria,
      colaboradores: this.colaboradores,
      envio: this.cloud && this.whatsapp ? { cloud: this.cloud, whatsapp: this.whatsapp } : null,
      log: this.log,
    };
  }

  previa(user: AuthUser, unidade: string | null, dto: unknown) {
    return previaDaAdmissao({ db: this.db }, user, unidade, dto);
  }

  /** `GET /admissoes` — a lista da loja do cabeçalho, com a conta de cada linha (uma leitura só — V39/V166). */
  async lista(user: AuthUser, unidade: string | null, q: { situacao?: unknown; vinculo?: unknown }) {
    exigirQuemAdmite(user);
    const situacao = q.situacao === undefined || q.situacao === '' ? 'todas' : q.situacao;
    if (!SITUACOES_DA_LISTA.includes(situacao as any))
      throw new BadRequestException('A situação é "todas", "faltam", "prontas" ou "vencido".');
    const vinculo = q.vinculo === undefined || q.vinculo === '' ? null : q.vinculo;
    if (vinculo !== null && !['intermitente', 'clt_12x36', 'clt_5x2'].includes(vinculo as string))
      throw new BadRequestException('O vínculo é "intermitente", "clt_12x36" ou "clt_5x2".');
    const agora = new Date();
    const todas = linhas(
      await this.db.execute(sql`
        ${sqlDasAdmissoes(user.tenantId, unidade, { vivas: true })}
        ${vinculo ? sql`and a.vinculo = ${vinculo}` : sql``}
        order by a.created_at desc, a.id`),
    ).map((x) => {
      const conta = contaDaAdmissao(fotoDaLinha(x), agora);
      return {
        id: String(x.id),
        nome: String(x.nome ?? ''),
        funcao: String(x.funcao_nome ?? ''),
        vinculo: x.vinculo as VinculoDaAdmissao,
        horaDiaCentavos: x.hora_dia_centavos ?? null,
        horaNoiteCentavos: x.hora_noite_centavos ?? null,
        salarioMesCentavos: x.salario_mes_centavos ?? null,
        menor18: x.menor_18 === true,
        situacao: x.situacao as 'em_andamento' | 'pronta',
        prontaEm: iso(x.pronta_em),
        contratadaEm: iso(x.created_at),
        faltam: conta.faltam,
        total: conta.total,
        proximo: conta.proximo,
        linkVencido: conta.linkVencido,
      };
    });
    const ehDa = (s: string, l: (typeof todas)[number]) =>
      s === 'todas' ||
      (s === 'prontas' && l.situacao === 'pronta') ||
      (s === 'vencido' && l.situacao === 'em_andamento' && l.linkVencido) ||
      (s === 'faltam' && l.situacao === 'em_andamento' && !l.linkVencido);
    return {
      itens: todas.filter((l) => ehDa(String(situacao), l)),
      contagem: {
        todas: todas.length,
        faltam: todas.filter((l) => ehDa('faltam', l)).length,
        prontas: todas.filter((l) => ehDa('prontas', l)).length,
        vencido: todas.filter((l) => ehDa('vencido', l)).length,
      },
    };
  }

  /** A admissão da empresa E da loja do cabeçalho, ou 404 (nunca diz que existe noutra loja — V130). */
  private async daLoja(conn: any, user: AuthUser, unidade: string | null, id: string, travar = false): Promise<any> {
    if (!UUID.test(String(id))) throw new NotFoundException('Admissão não encontrada.');
    const [a] = linhas(
      await conn.execute(sql`
        select a.*, c.nome as colaborador_nome, c.telefone, c.perfil_acesso_id as pessoa_perfil_id, c.funcao_id as pessoa_funcao_id
          from admissao a join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
         where a.id = ${id}::uuid and a.tenant_id = ${user.tenantId}::uuid ${sqlUnidade('a.unidade_id', unidade)}
        ${travar ? sql`for update of a` : sql``}`),
    );
    if (!a) throw new NotFoundException('Admissão não encontrada.');
    return a;
  }

  /** `GET /admissoes/:id` — a gaveta. O CPF e a chave Pix só mascarados; nada de nascimento, raça/cor, deficiência nem ASO. */
  async gaveta(user: AuthUser, unidade: string | null, id: string) {
    exigirQuemAdmite(user);
    if (!UUID.test(String(id))) throw new NotFoundException('Admissão não encontrada.');
    const [x] = linhas(await this.db.execute(sqlDasAdmissoes(user.tenantId, unidade, { id })));
    if (!x) throw new NotFoundException('Admissão não encontrada.');
    const [dp] = linhas(
      await this.db.execute(sql`
        select cpf, pix_tipo, pix_chave_cifrada from colaborador_dados_pessoais
         where colaborador_id = ${x.colaborador_id}::uuid and tenant_id = ${user.tenantId}::uuid`),
    );
    let pix: string | null = null;
    if (dp?.pix_chave_cifrada) {
      try {
        pix = pixMascarado(dp.pix_tipo, decifrar(String(dp.pix_chave_cifrada)));
      } catch {
        // A chave que não abre (a SEGREDOS_CHAVE trocada) aparece como "não deu para abrir" — nunca o valor cifrado.
        pix = 'não deu para abrir a chave guardada';
      }
    }
    const [docs, eventos] = await Promise.all([
      this.db.execute(sql`
        select id, tipo, mime, bytes, created_at from admissao_documento
         where admissao_id = ${x.id}::uuid and tenant_id = ${user.tenantId}::uuid and substituido_em is null
         order by created_at, id`),
      this.db.execute(sql`
        select criado_em, texto from admissao_evento
         where admissao_id = ${x.id}::uuid and tenant_id = ${user.tenantId}::uuid
         order by criado_em, id`),
    ]);
    return {
      id: String(x.id),
      nome: String(x.nome ?? ''),
      vinculo: x.vinculo as VinculoDaAdmissao,
      funcao: String(x.funcao_nome ?? ''),
      horaDiaCentavos: x.hora_dia_centavos ?? null,
      horaNoiteCentavos: x.hora_noite_centavos ?? null,
      salarioMesCentavos: x.salario_mes_centavos ?? null,
      cpfMascarado: cpfMascarado(dp?.cpf),
      contratadaEm: iso(x.created_at),
      contratadaPorNome: x.contratada_por_nome ?? null,
      situacao: x.situacao,
      prontaEm: iso(x.pronta_em),
      menor18: x.menor_18 === true,
      vagaPede18: x.vaga_pede_18 === true,
      conta: contaDaAdmissao(fotoDaLinha(x)),
      pixMascarado: pix,
      documentos: linhas(docs).map((d) => ({
        id: String(d.id),
        tipo: d.tipo,
        mime: d.mime,
        bytes: Number(d.bytes),
        enviadoEm: iso(d.created_at),
      })),
      termoImagemPedido: x.termo_imagem_pedido ?? null,
      vt: { quer: x.vt_quer ?? null, meios: Array.isArray(x.vt_meios) ? x.vt_meios.map(String) : [] },
      link: {
        venceEm: iso(x.link_vence_em),
        enviadoEm: iso(x.link_enviado_em),
        envio: x.link_envio ?? null,
        abertoEm: iso(x.link_aberto_em),
      },
      eventos: linhas(eventos).map((e) => ({ em: iso(e.criado_em), texto: String(e.texto) })),
      ...(x.situacao === 'encerrada'
        ? { encerrada: { em: iso(x.encerrada_em), motivo: x.encerramento_motivo, detalhe: x.encerramento_detalhe ?? null } }
        : {}),
    };
  }

  /**
   * `POST /admissoes/:id/link` — um link NOVO (troca o hash: o anterior morre na hora; vale 7 dias) e as 3 partes ao WhatsApp.
   * Só `em_andamento`. Sem os dados ainda: sempre. Com os dados: só quando o documento ou a chave foi recusado na conferência
   * — aí a página nova pede de novo (os dados e as fotos anteriores ficam de lado; a página começa em branco). Com o contrato
   * já montado, antes cancele o envelope (o contrato leva os dados de agora).
   */
  async linkNovo(user: AuthUser, unidade: string | null, id: string) {
    exigirQuemAdmite(user);
    const r = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const a = await this.daLoja(tx, user, unidade, id, true);
        if (a.situacao !== 'em_andamento') throw new ConflictException('Só a admissão em andamento recebe um link novo.');
        const recusado = a.documento_conferencia === 'recusado' || a.pix_conferencia === 'recusado';
        if (a.dados_recebidos_em && !recusado)
          throw new ConflictException('Os dados já chegaram e nada foi recusado na conferência: não precisa de link novo.');
        const [env] = linhas(
          await tx.execute(sql`
            select 1 as tem from contrato_envelope
             where admissao_id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid and tipo = 'admissao'
               and situacao not in ('cancelado', 'vencido')
             limit 1`),
        );
        if (env) throw new ConflictException('O contrato já foi montado com os dados de antes: cancele o envelope antes de pedir os dados de novo.');
        const codigo = novoCodigo();
        const hash = hashDoCodigo(codigo);
        if (a.dados_recebidos_em) {
          // O que foi recusado volta a ser pedido: as fotos e a conferência saem do caminho (o arquivo fica até o expurgo).
          await tx.execute(sql`
            update admissao_documento set substituido_em = clock_timestamp()
             where admissao_id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid
               and tipo in ('doc_frente', 'doc_verso') and substituido_em is null`);
        }
        const [g] = linhas(
          await tx.execute(sql`
            update admissao
               set link_hash = ${hash}, link_vence_em = clock_timestamp() + make_interval(days => ${VALIDADE_DO_LINK_DIAS}::int),
                   link_enviado_em = null, link_envio = null, link_aberto_em = null,
                   dados_recebidos_em = null,
                   documento_conferencia = null, documento_conferido_em = null, documento_conferido_por = null,
                   pix_conferencia = null, pix_conferido_em = null, pix_conferido_por = null
             where id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid
            returning link_vence_em`),
        );
        await registrarEventoDaAdmissao(
          tx,
          user.tenantId,
          String(a.id),
          'link_novo',
          `${String(user.nome ?? '').trim() || 'A loja'} pediu um link novo; o anterior deixou de valer`,
          { id: user.colaboradorId ?? null, nome: user.nome ?? null },
        );
        await recalcularAdmissao(tx, user.tenantId, String(a.id));
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          unidadeId: a.unidade_id ?? null,
          atorId: user.colaboradorId,
          atorPerfil: user.categoria,
          tipo: 'pessoas',
          acao: 'admissao.link_novo',
          entidadeTipo: 'admissao',
          entidadeId: String(a.id),
          detalhe: { pediaDeNovo: !!a.dados_recebidos_em },
          origem: 'web',
        });
        return { a, codigo, hash, venceEm: new Date(g.link_vence_em) };
      }),
    );
    const enviado = await enviarLinkDaAdmissao(this.deps(), {
      tenantId: user.tenantId,
      unidadeId: r.a.unidade_id ?? null,
      admissaoId: String(r.a.id),
      hash: r.hash,
      codigo: r.codigo,
      venceEm: r.venceEm,
      telefone: r.a.telefone ?? null,
      nome: String(r.a.colaborador_nome ?? ''),
      funcao: String(r.a.funcao_nome ?? ''),
      vinculo: r.a.vinculo,
    });
    return { resultado: enviado.resultado, venceEm: r.venceEm.toISOString(), waMe: enviado.waMe };
  }

  /** `GET /admissoes/:id/documentos/:docId` — o arquivo decifrado, só da empresa e da loja dele (senão 404). */
  async arquivo(user: AuthUser, unidade: string | null, id: string, docId: string): Promise<{ mime: string; bytes: Buffer; tipo: string }> {
    exigirQuemAdmite(user);
    if (!UUID.test(String(id)) || !UUID.test(String(docId))) throw new NotFoundException('Arquivo não encontrado.');
    const [d] = linhas(
      await this.db.execute(sql`
        select d.tipo, d.mime, d.conteudo_cifrado
          from admissao_documento d
          join admissao a on a.id = d.admissao_id and a.tenant_id = d.tenant_id
         where d.id = ${docId}::uuid and d.admissao_id = ${id}::uuid and d.tenant_id = ${user.tenantId}::uuid
           ${sqlUnidade('a.unidade_id', unidade)}`),
    );
    if (!d) throw new NotFoundException('Arquivo não encontrado.');
    return { mime: String(d.mime), tipo: String(d.tipo), bytes: decifrarBytes(String(d.conteudo_cifrado)) };
  }

  /** `POST /admissoes/:id/documento` e `/pix` — a conferência ("bateu" ou "não bateu"). */
  async conferir(user: AuthUser, unidade: string | null, id: string, qual: 'documento' | 'pix', dto: unknown) {
    exigirQuemAdmite(user);
    const d = (dto ?? {}) as Record<string, unknown>;
    const fora = Object.keys(d).filter((k) => k !== 'conferencia');
    if (fora.length) throw new BadRequestException(`Campo que a tela não manda: "${fora[0]}".`);
    const conferencia = d.conferencia;
    if (conferencia !== 'ok' && conferencia !== 'recusado') throw new BadRequestException('A conferência é "ok" ou "recusado".');
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const a = await this.daLoja(tx, user, unidade, id, true);
        if (a.situacao === 'encerrada') throw new ConflictException('A admissão foi encerrada.');
        if (!a.dados_recebidos_em) throw new ConflictException('Os dados ainda não chegaram pelo link.');
        if (qual === 'documento') {
          const [f] = linhas(
            await tx.execute(sql`
              select 1 as tem from admissao_documento
               where admissao_id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid and tipo = 'doc_frente' and substituido_em is null`),
          );
          if (!f) throw new ConflictException('A frente do documento não chegou: peça com um link novo.');
          await tx.execute(sql`
            update admissao set documento_conferencia = ${conferencia}, documento_conferido_em = clock_timestamp(),
                                documento_conferido_por = ${user.colaboradorId ?? null}
             where id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
        } else {
          if (a.vinculo !== 'intermitente') throw new ConflictException('Na CLT a chave Pix não vai: o salário sai pela folha.');
          const [p] = linhas(
            await tx.execute(sql`
              select 1 as tem from colaborador_dados_pessoais
               where colaborador_id = ${a.colaborador_id}::uuid and tenant_id = ${user.tenantId}::uuid and pix_chave_cifrada is not null`),
          );
          if (!p) throw new ConflictException('A chave Pix não chegou.');
          await tx.execute(sql`
            update admissao set pix_conferencia = ${conferencia}, pix_conferido_em = clock_timestamp(),
                                pix_conferido_por = ${user.colaboradorId ?? null}
             where id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
        }
        const quem = String(user.nome ?? '').trim() || 'A loja';
        const texto =
          qual === 'documento'
            ? conferencia === 'ok'
              ? `${quem} conferiu o documento: o rosto e o nome batem`
              : `${quem} recusou o documento na conferência: peça fotos novas com um link novo`
            : conferencia === 'ok'
              ? `${quem} conferiu a chave Pix: é do CPF da pessoa`
              : `${quem} recusou a chave Pix na conferência: peça outra com um link novo`;
        await registrarEventoDaAdmissao(tx, user.tenantId, String(a.id), `${qual}_${conferencia}`, texto, {
          id: user.colaboradorId ?? null,
          nome: user.nome ?? null,
        });
        const r = await recalcularAdmissao(tx, user.tenantId, String(a.id));
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          unidadeId: a.unidade_id ?? null,
          atorId: user.colaboradorId,
          atorPerfil: user.categoria,
          tipo: 'pessoas',
          acao: `admissao.${qual}_conferido`,
          entidadeTipo: 'admissao',
          entidadeId: String(a.id),
          detalhe: { conferencia },
          origem: 'web',
        });
        return { ok: true, conta: r?.conta ?? null };
      }),
    );
  }

  /** `POST /admissoes/:id/aso` — o resultado, a data (até hoje) e o arquivo (obrigatório; cifrado). Nunca o diagnóstico. */
  async aso(user: AuthUser, unidade: string | null, id: string, dto: unknown, arquivo: { buffer?: Buffer; size?: number } | undefined) {
    exigirQuemAdmite(user);
    const d = (dto ?? {}) as Record<string, unknown>;
    const fora = Object.keys(d).filter((k) => k !== 'resultado' && k !== 'data');
    if (fora.length) throw new BadRequestException(`Campo que a tela não manda: "${fora[0]}".`);
    if (d.resultado !== 'apto' && d.resultado !== 'inapto') throw new BadRequestException('O resultado do exame é "apto" ou "inapto".');
    const data = typeof d.data === 'string' ? d.data : '';
    const t = Date.parse(`${data}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== data)
      throw new BadRequestException('Escolha a data do exame no calendário.');
    if (data > hojeISO()) throw new BadRequestException('A data do exame não pode ser no futuro.');
    if (data < '2000-01-01') throw new BadRequestException('Confira a data do exame.');
    const bytes = arquivo?.buffer;
    if (!bytes || !bytes.length) throw new BadRequestException('Anexe o ASO: a foto ou o PDF do exame.');
    if (bytes.length > LIMITE_DA_ADMISSAO) throw new BadRequestException('O arquivo passa de 5 MB.');
    const mime = tipoPelosBytes(bytes);
    if (!mime) throw new BadRequestException('O arquivo tem de ser uma foto (JPG, PNG ou WebP) ou um PDF.');
    const cifrado = cifrar(bytes);
    const resultado = d.resultado;
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const a = await this.daLoja(tx, user, unidade, id, true);
        if (a.situacao === 'encerrada') throw new ConflictException('A admissão foi encerrada.');
        await tx.execute(sql`
          update admissao_documento set substituido_em = clock_timestamp()
           where admissao_id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid and tipo = 'aso' and substituido_em is null`);
        await tx.execute(sql`
          insert into admissao_documento (tenant_id, admissao_id, tipo, mime, bytes, sha256, conteudo_cifrado, enviado_por, enviado_por_id)
          values (${user.tenantId}::uuid, ${a.id}::uuid, 'aso', ${mime}, ${bytes.length}, ${sha256(bytes)}, ${cifrado}, 'loja',
                  ${user.colaboradorId ?? null})`);
        await tx.execute(sql`
          update admissao set aso_resultado = ${resultado}, aso_data = ${data}::date, aso_registrado_em = clock_timestamp(),
                              aso_registrado_por = ${user.colaboradorId ?? null}
           where id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
        await registrarEventoDaAdmissao(tx, user.tenantId, String(a.id), 'aso', `ASO "${resultado}" registrado`, {
          id: user.colaboradorId ?? null,
          nome: user.nome ?? null,
        });
        const r = await recalcularAdmissao(tx, user.tenantId, String(a.id));
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          unidadeId: a.unidade_id ?? null,
          atorId: user.colaboradorId,
          atorPerfil: user.categoria,
          tipo: 'pessoas',
          acao: 'admissao.aso_registrado',
          entidadeTipo: 'admissao',
          entidadeId: String(a.id),
          // O QUE mudou — sem o resultado do exame (dado de saúde, LGPD art. 11).
          detalhe: { arquivo: true },
          origem: 'web',
        });
        return { ok: true, conta: r?.conta ?? null };
      }),
    );
  }

  /**
   * `POST /admissoes/:id/encerrar` — `{ motivo, detalhe? }`. A admissão fecha (não volta — 409), o link morre, o colaborador
   * fica INATIVO (`status = 'bloqueado'`, o mesmo efeito do "Bloquear acesso" de Cadastros), os envelopes do contrato que não
   * terminaram viram `cancelado` e a conta tira a pendência da Escala. Os arquivos saem em 90 dias (o expurgo da rotina).
   */
  async encerrar(user: AuthUser, unidade: string | null, id: string, dto: unknown) {
    exigirQuemAdmite(user);
    const d = (dto ?? {}) as Record<string, unknown>;
    const fora = Object.keys(d).filter((k) => k !== 'motivo' && k !== 'detalhe');
    if (fora.length) throw new BadRequestException(`Campo que a tela não manda: "${fora[0]}".`);
    if (!MOTIVOS_DO_ENCERRAMENTO.includes(d.motivo as any)) throw new BadRequestException('Escolha o motivo do encerramento.');
    const motivo = d.motivo as (typeof MOTIVOS_DO_ENCERRAMENTO)[number];
    const detalhe = typeof d.detalhe === 'string' ? d.detalhe.replace(/\s+/g, ' ').trim() : '';
    if (d.detalhe !== undefined && d.detalhe !== null && typeof d.detalhe !== 'string') throw new BadRequestException('O detalhe vai como texto.');
    if (motivo === 'outro' && (detalhe.length < 1 || detalhe.length > 300))
      throw new BadRequestException('Escreva o motivo, com até 300 letras.');
    if (detalhe.length > 300) throw new BadRequestException('O detalhe tem até 300 letras.');
    const expurgo = somarDias(hojeISO(), DIAS_ATE_O_EXPURGO);
    const r = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const a = await this.daLoja(tx, user, unidade, id, true);
        // Encerrar deixa a pessoa inativa: vale a régua de quem tira o acesso de alguém (V96).
        await exigirAcimaDaPessoa(
          tx,
          user,
          { id: String(a.colaborador_id), perfilAcessoId: a.pessoa_perfil_id, funcaoId: a.pessoa_funcao_id },
          { aSiMesmo: 'Você não pode encerrar a sua própria admissão.', oQue: 'encerrar a admissão de' },
        );
        if (a.situacao === 'encerrada') throw new ConflictException('A admissão já foi encerrada.');
        await tx.execute(sql`
          update admissao
             set situacao = 'encerrada', encerrada_em = clock_timestamp(), encerrada_por = ${user.colaboradorId ?? null},
                 encerramento_motivo = ${motivo}, encerramento_detalhe = ${detalhe || null}, expurgo_em = ${expurgo}::date,
                 link_hash = null, link_vence_em = null
           where id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
        await tx.execute(sql`
          update colaborador set status = 'bloqueado', updated_at = now()
           where id = ${a.colaborador_id}::uuid and tenant_id = ${user.tenantId}::uuid`);
        // O envelope que já tem documento na ZapSign entra na fila de fechar lá (a mesma do "Cancelar" do contrato e da
        // rotina `rodarConsultas`): a pendência fica gravada AQUI, na transação do encerramento (V147); a chamada à ZapSign
        // vai depois do commit (V167). O rascunho que estava sendo mandado (a vez do `enviado_em`, sem documento ainda) solta
        // a vez — o `enviar` confere a situação ao gravar e recusa lá o documento que acabou de criar.
        await tx.execute(sql`
          update contrato_envelope
             set situacao = 'cancelado', updated_at = clock_timestamp(), erro = null, consultas = 0,
                 proxima_consulta_em = case when provedor_doc_token is not null then clock_timestamp() else null end,
                 enviado_em = case when provedor_doc_token is not null then enviado_em else null end
           where admissao_id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid
             and situacao in ('pronto', 'impresso', 'rascunho', 'enviado')`);
        await registrarEventoDaAdmissao(
          tx,
          user.tenantId,
          String(a.id),
          'encerrada',
          `${String(user.nome ?? '').trim() || 'A loja'} encerrou a admissão: ${ROTULO_DO_MOTIVO[motivo]}`,
          { id: user.colaboradorId ?? null, nome: user.nome ?? null },
        );
        await recalcularAdmissao(tx, user.tenantId, String(a.id));
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          unidadeId: a.unidade_id ?? null,
          atorId: user.colaboradorId,
          atorPerfil: user.categoria,
          tipo: 'pessoas',
          acao: 'admissao.encerrada',
          entidadeTipo: 'admissao',
          entidadeId: String(a.id),
          detalhe: { motivo },
          origem: 'web',
        });
        return { admissaoId: String(a.id) };
      }),
    );
    // Depois do commit (V167): a primeira tentativa de fechar na ZapSign o documento do envelope cancelado. Falhou (ou o
    // processo caiu antes): a fila gravada na transação acima fica para a rotina do contrato. Nunca lança.
    if (this.contrato) await this.contrato.fecharNoProvedorOsDaAdmissao(user.tenantId, r.admissaoId);
    return { ok: true, expurgoEm: expurgo };
  }
}
