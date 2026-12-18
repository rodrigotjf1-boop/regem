import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { hojeISO } from '../../common/data';
import { FUSO_SQL } from '../../common/fuso-sql';
import { exigirBooleano } from '../../common/exigir';
import { centavosDoSalario } from '../vaga-clt/vaga-clt.service';
import { diaQueExiste } from '../vaga-clt/conferencia-da-vaga';
import { LIMITE_DO_ACORDO, ehPdf, nomeDoArquivo, sha256 } from './arquivo-do-acordo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PESSOAS › CONTRATAÇÃO › AJUSTES (frente 1 da contratação; migs 580 e 581). Só NUVEM. Três grupos:
//  - "Pré-entrevista no WhatsApp": o resumo da ficha pela IA e o atendente com IA, por loja (`contratacao_ajuste`), os dois
//    nascendo desligados (custo mínimo). Ausente no corpo = mantém (V16); cada um com `exigirBooleano` (V15);
//  - "Piso da função" (`funcao_piso`): o valor do mês com a vigência; a vaga usa o MAIOR vigente; excluir = `excluido_em`;
//  - "Convenção ou acordo coletivo" (`acordo_coletivo`): o PDF assinado que libera a 12x36 (CI-7), baixado por rota do
//    servidor, só da empresa e da loja dele.

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CAMPOS_DOS_AJUSTES = ['resumoIa', 'atendenteIa'];
const CAMPOS_DO_PISO = ['funcaoId', 'valorMes', 'vigenciaInicio', 'fonte'];
const CAMPOS_DO_ACORDO = ['tipo', 'permite12x36', 'vigenciaInicio', 'vigenciaFim'];

/** A data de um campo: AAAA-MM-DD de um dia que existe, de 2000 a 2099 ("2027-02-30" é 400, nunca o 500 do `::date`). */
function dataDoCampo(v: unknown, rotulo: string, obrigatoria: boolean): string | null {
  if ((v === undefined || v === null || v === '') && !obrigatoria) return null;
  if (!diaQueExiste(v)) {
    throw new BadRequestException({ message: `${rotulo}: escolha a data no calendário.`, code: 'CONTRATACAO_DATA_INVALIDA' });
  }
  return v;
}

function soOsCampos(d: any, campos: string[]) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new BadRequestException({ message: 'Mande os dados.', code: 'CONTRATACAO_INVALIDO' });
  const fora = Object.keys(d).filter((k) => !campos.includes(k));
  if (fora.length) throw new BadRequestException({ message: `Campo que esta tela não usa: ${fora.join(', ')}.`, code: 'CONTRATACAO_INVALIDO' });
}

@Injectable()
export class ContratacaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * A loja dos ajustes (como a página de vagas — V86/V17): a loja em uso, conferida na empresa; sem loja em uso, a única
   * loja da empresa; com várias, pede para escolher no seletor do topo.
   */
  async lojaDosAjustes(tenantId: string, unidade: string | null): Promise<{ id: string; nome: string }> {
    if (unidade && !UUID.test(unidade)) throw new NotFoundException('Loja não encontrada.');
    const lojas = linhas(
      await this.db.execute(sql`
        select id::text as id, nome from unidade
         where tenant_id = ${tenantId} and deleted_at is null ${unidade ? sql`and id = ${unidade}::uuid` : sql``}
         order by created_at, id limit 2`),
    );
    if (unidade) {
      if (!lojas.length) throw new NotFoundException('Loja não encontrada.');
      return lojas[0];
    }
    if (lojas.length === 1) return lojas[0];
    if (!lojas.length) throw new BadRequestException({ message: 'Cadastre a loja antes dos ajustes da contratação.', code: 'CONTRATACAO_SEM_LOJA' });
    throw new BadRequestException({
      message: 'Escolha a loja no seletor do topo para ver os ajustes da contratação.',
      code: 'CONTRATACAO_ESCOLHA_A_LOJA',
    });
  }

  // ── Pré-entrevista no WhatsApp ───────────────────────────────────────────────────────────────────────────────────
  async ajustes(tenantId: string, unidade: string | null) {
    const loja = await this.lojaDosAjustes(tenantId, unidade);
    const [l] = linhas(
      await this.db.execute(sql`
        select resumo_ia, atendente_ia,
               to_char(atualizado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as atualizado_em
          from contratacao_ajuste where tenant_id = ${tenantId} and unidade_id = ${loja.id}::uuid`),
    );
    return {
      loja,
      valores: { resumoIa: l?.resumo_ia === true, atendenteIa: l?.atendente_ia === true },
      // Informação (não se muda aqui): o pedido de uma pessoa vai pelo Mister ao gerente da loja; o destino se muda em
      // Mister › Avisos e relatórios. A guarda é fixa (CI-15).
      quemRecebe: 'Gerente da loja',
      atualizadoEm: l?.atualizado_em ?? null,
    };
  }

  async salvarAjustes(user: AuthUser, unidade: string | null, dto: any) {
    soOsCampos(dto, CAMPOS_DOS_AJUSTES);
    const resumo = dto.resumoIa === undefined ? null : exigirBooleano(dto.resumoIa, 'resumoIa');
    const atendente = dto.atendenteIa === undefined ? null : exigirBooleano(dto.atendenteIa, 'atendenteIa');
    const loja = await this.lojaDosAjustes(user.tenantId, unidade);
    const antes = await this.ajustes(user.tenantId, loja.id);
    await this.db.execute(sql`
      insert into contratacao_ajuste (tenant_id, unidade_id, resumo_ia, atendente_ia, atualizado_por)
      values (${user.tenantId}, ${loja.id}::uuid, coalesce(${resumo}::boolean, false), coalesce(${atendente}::boolean, false),
              ${user.colaboradorId ?? null}::uuid)
      on conflict (tenant_id, unidade_id) do update set
        resumo_ia = coalesce(${resumo}::boolean, contratacao_ajuste.resumo_ia),
        atendente_ia = coalesce(${atendente}::boolean, contratacao_ajuste.atendente_ia),
        atualizado_por = excluded.atualizado_por, atualizado_em = clock_timestamp()`);
    const depois = await this.ajustes(user.tenantId, loja.id);
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      unidadeId: loja.id,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'pessoas',
      acao: 'contratacao.ajustes',
      entidadeTipo: 'contratacao_ajuste',
      entidadeId: loja.id,
      detalhe: { antes: antes.valores, depois: depois.valores },
      origem: 'web',
    });
    return depois;
  }

  // ── Piso da função ───────────────────────────────────────────────────────────────────────────────────────────────
  /** Os pisos da loja em uso e os da empresa toda (presidente na rede: todos), com as funções para o "Novo piso". */
  async pisos(tenantId: string, unidade: string | null) {
    if (unidade && !UUID.test(unidade)) return { pisos: [], funcoes: [] };
    const pisos = linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.funcao_id::text as "funcaoId", f.nome as "funcaoNome", p.unidade_id::text as "unidadeId",
               u.nome as loja, p.valor_mes::text as "valorMes", p.vigencia_inicio::text as "vigenciaInicio", p.fonte,
               p.criado_por_nome as "criadoPorNome",
               to_char(p.criado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "criadoEm",
               (p.vigencia_inicio <= ${hojeISO()}::date) as vigente
          from funcao_piso p
          join funcao f on f.id = p.funcao_id and f.tenant_id = p.tenant_id
          left join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id
         where p.tenant_id = ${tenantId} and p.excluido_em is null
           ${unidade ? sql`and (p.unidade_id = ${unidade}::uuid or p.unidade_id is null)` : sql``}
         order by f.nome, p.vigencia_inicio desc, p.id
         limit 200`),
    ).map((l) => ({ ...l, valorMes: Number(l.valorMes) }));
    const funcoes = linhas(
      await this.db.execute(sql`
        select id::text as id, nome from funcao where tenant_id = ${tenantId} and deleted_at is null order by nome, id limit 500`),
    );
    return { pisos, funcoes };
  }

  async criarPiso(user: AuthUser, unidade: string | null, dto: any) {
    soOsCampos(dto, CAMPOS_DO_PISO);
    if (typeof dto.funcaoId !== 'string' || !UUID.test(dto.funcaoId)) {
      throw new BadRequestException({ message: 'Escolha a função.', code: 'PISO_SEM_FUNCAO' });
    }
    const valor = centavosDoSalario(dto.valorMes);
    if (valor === null) throw new BadRequestException({ message: 'Informe o piso no mês, em reais.', code: 'PISO_SEM_VALOR' });
    if (valor > 10_000_000) throw new BadRequestException({ message: 'O piso passa de R$ 100.000,00.', code: 'PISO_VALOR_INVALIDO' });
    const vigencia = dataDoCampo(dto.vigenciaInicio, 'Início da vigência', true) as string;
    const fonte = dto.fonte === undefined || dto.fonte === null ? null : String(dto.fonte).trim().slice(0, 120) || null;
    const loja = await this.lojaDosAjustes(user.tenantId, unidade);
    const [f] = linhas(
      await this.db.execute(sql`
        select id::text as id, nome from funcao where id = ${dto.funcaoId}::uuid and tenant_id = ${user.tenantId} and deleted_at is null`),
    );
    if (!f) throw new NotFoundException('Função não encontrada.');
    // O mesmo piso de novo (o duplo toque): devolve o que já está gravado, sem linha a mais (V149).
    const r = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('funcao_piso'), hashtext(${`${user.tenantId}:${f.id}`}))`);
      const [igual] = linhas(
        await tx.execute(sql`
          select id::text as id from funcao_piso
           where tenant_id = ${user.tenantId} and unidade_id = ${loja.id}::uuid and funcao_id = ${f.id}::uuid and excluido_em is null
             and valor_mes = ${(valor / 100).toFixed(2)}::numeric and vigencia_inicio = ${vigencia}::date
           order by id limit 1`),
      );
      if (igual) return { id: igual.id, repetido: true };
      const [novo] = linhas(
        await tx.execute(sql`
          insert into funcao_piso (tenant_id, unidade_id, funcao_id, valor_mes, vigencia_inicio, fonte, criado_por, criado_por_nome)
          values (${user.tenantId}, ${loja.id}::uuid, ${f.id}::uuid, ${(valor / 100).toFixed(2)}::numeric, ${vigencia}::date, ${fonte},
                  ${user.colaboradorId ?? null}::uuid, ${user.nome ?? null})
          returning id::text as id`),
      );
      return { id: novo.id, repetido: false };
    });
    if (!r.repetido) {
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        unidadeId: loja.id,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'pessoas',
        acao: 'contratacao.piso.criar',
        entidadeTipo: 'funcao_piso',
        entidadeId: r.id,
        detalhe: { funcao: f.nome, valorMes: valor / 100, vigenciaInicio: vigencia, fonte },
        origem: 'web',
      });
    }
    return r;
  }

  async excluirPiso(user: AuthUser, unidade: string | null, id: string) {
    if (!UUID.test(id)) throw new NotFoundException('Piso não encontrado.');
    const [p] = linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.unidade_id::text as unidade_id, f.nome as funcao, p.valor_mes::text as valor
          from funcao_piso p join funcao f on f.id = p.funcao_id and f.tenant_id = p.tenant_id
         where p.id = ${id}::uuid and p.tenant_id = ${user.tenantId} and p.excluido_em is null
           ${unidade ? sql`and (p.unidade_id = ${unidade}::uuid or p.unidade_id is null)` : sql``}`),
    );
    if (!p) throw new NotFoundException('Piso não encontrado.');
    // O piso da empresa toda só o presidente tira (o gerente cuida da loja dele).
    if (!p.unidade_id && user.categoria !== 'presidente') {
      throw new ForbiddenException({ message: 'O piso da empresa toda só o presidente exclui.', code: 'PISO_DA_EMPRESA' });
    }
    const r = linhas(
      await this.db.execute(sql`
        update funcao_piso set excluido_em = clock_timestamp(), excluido_por = ${user.colaboradorId ?? null}::uuid
         where id = ${id}::uuid and tenant_id = ${user.tenantId} and excluido_em is null
        returning id`),
    );
    if (r.length) {
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        unidadeId: p.unidade_id,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'pessoas',
        acao: 'contratacao.piso.excluir',
        entidadeTipo: 'funcao_piso',
        entidadeId: id,
        detalhe: { funcao: p.funcao, valorMes: Number(p.valor) },
        origem: 'web',
      });
    }
    return { ok: true };
  }

  // ── Convenção ou acordo coletivo ─────────────────────────────────────────────────────────────────────────────────
  async acordos(tenantId: string, unidade: string | null) {
    if (unidade && !UUID.test(unidade)) return { acordos: [] };
    const hoje = hojeISO();
    const acordos = linhas(
      await this.db.execute(sql`
        select a.id::text as id, a.tipo, a.permite_12x36 as "permite12x36", a.vigencia_inicio::text as "vigenciaInicio",
               a.vigencia_fim::text as "vigenciaFim", a.arquivo_nome as "arquivoNome", a.arquivo_bytes as "arquivoBytes",
               a.unidade_id::text as "unidadeId", u.nome as loja, a.enviado_por_nome as "enviadoPorNome",
               to_char(a.enviado_em at time zone ${FUSO_SQL}, 'YYYY-MM-DD') as "enviadoEm",
               (a.vigencia_inicio <= ${hoje}::date and (a.vigencia_fim is null or a.vigencia_fim >= ${hoje}::date)) as vigente
          from acordo_coletivo a
          left join unidade u on u.id = a.unidade_id and u.tenant_id = a.tenant_id
         where a.tenant_id = ${tenantId} and a.excluido_em is null
           ${unidade ? sql`and (a.unidade_id = ${unidade}::uuid or a.unidade_id is null)` : sql``}
         order by a.enviado_em desc, a.id
         limit 100`),
    ).map((l) => ({ ...l, arquivoBytes: Number(l.arquivoBytes) }));
    return { acordos };
  }

  async enviarAcordo(user: AuthUser, unidade: string | null, dto: any, file?: { buffer?: Buffer; originalname?: string }) {
    soOsCampos(dto ?? {}, CAMPOS_DO_ACORDO);
    const tipo = dto?.tipo;
    if (tipo !== 'convencao' && tipo !== 'acordo') {
      throw new BadRequestException({ message: 'Escolha se é convenção ou acordo coletivo.', code: 'ACORDO_TIPO_INVALIDO' });
    }
    if (dto?.permite12x36 === undefined) {
      throw new BadRequestException({ message: 'Diga se o documento permite a 12x36.', code: 'ACORDO_SEM_12X36' });
    }
    const permite = exigirBooleano(dto.permite12x36, 'permite12x36');
    const inicio = dataDoCampo(dto?.vigenciaInicio, 'Início da vigência', true) as string;
    const fim = dataDoCampo(dto?.vigenciaFim, 'Fim da vigência', false);
    if (fim && fim < inicio) {
      throw new BadRequestException({ message: 'O fim da vigência vem depois do início.', code: 'CONTRATACAO_DATA_INVALIDA' });
    }
    const bytes = file?.buffer;
    if (!bytes || !bytes.length) throw new BadRequestException({ message: 'Escolha o PDF assinado.', code: 'ACORDO_SEM_ARQUIVO' });
    // O multer já parou no limite; esta conta segura o caminho que não passou por ele.
    if (bytes.length > LIMITE_DO_ACORDO) {
      throw new BadRequestException({ message: 'O arquivo passa de 5 MB. Mande o PDF com até 5 MB.', code: 'ACORDO_ARQUIVO_GRANDE' });
    }
    if (!ehPdf(bytes)) {
      throw new BadRequestException({ message: 'O arquivo não é um PDF. Mande o PDF assinado.', code: 'ACORDO_NAO_E_PDF' });
    }
    const loja = await this.lojaDosAjustes(user.tenantId, unidade);
    const nome = nomeDoArquivo(file?.originalname);
    const hash = sha256(bytes);
    const [novo] = linhas(
      await this.db.execute(sql`
        insert into acordo_coletivo (tenant_id, unidade_id, tipo, permite_12x36, vigencia_inicio, vigencia_fim, arquivo, arquivo_nome,
                                     arquivo_bytes, arquivo_sha256, enviado_por, enviado_por_nome)
        values (${user.tenantId}, ${loja.id}::uuid, ${tipo}, ${permite}, ${inicio}::date, ${fim}::date, ${bytes}, ${nome},
                ${bytes.length}, ${hash}, ${user.colaboradorId ?? null}::uuid, ${user.nome ?? null})
        returning id::text as id`),
    );
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      unidadeId: loja.id,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'pessoas',
      acao: 'contratacao.acordo.enviar',
      entidadeTipo: 'acordo_coletivo',
      entidadeId: novo.id,
      detalhe: { tipo, permite12x36: permite, vigenciaInicio: inicio, vigenciaFim: fim, arquivo: nome, bytes: bytes.length, sha256: hash },
      origem: 'web',
    });
    return { id: novo.id };
  }

  /** O PDF para baixar: só da empresa e da loja em uso (ou da empresa toda). Qualquer outro, 404. */
  async arquivoDoAcordo(tenantId: string, unidade: string | null, id: string): Promise<{ nome: string; bytes: Buffer }> {
    if (!UUID.test(id) || (unidade && !UUID.test(unidade))) throw new NotFoundException('Documento não encontrado.');
    const [a] = linhas(
      await this.db.execute(sql`
        select arquivo, arquivo_nome from acordo_coletivo
         where id = ${id}::uuid and tenant_id = ${tenantId} and excluido_em is null
           ${unidade ? sql`and (unidade_id = ${unidade}::uuid or unidade_id is null)` : sql``}`),
    );
    if (!a) throw new NotFoundException('Documento não encontrado.');
    return { nome: String(a.arquivo_nome), bytes: Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo) };
  }

  async excluirAcordo(user: AuthUser, unidade: string | null, id: string) {
    if (!UUID.test(id) || (unidade && !UUID.test(unidade))) throw new NotFoundException('Documento não encontrado.');
    const [a] = linhas(
      await this.db.execute(sql`
        select id::text as id, unidade_id::text as unidade_id, arquivo_nome from acordo_coletivo
         where id = ${id}::uuid and tenant_id = ${user.tenantId} and excluido_em is null
           ${unidade ? sql`and (unidade_id = ${unidade}::uuid or unidade_id is null)` : sql``}`),
    );
    if (!a) throw new NotFoundException('Documento não encontrado.');
    if (!a.unidade_id && user.categoria !== 'presidente') {
      throw new ForbiddenException({ message: 'O documento da empresa toda só o presidente exclui.', code: 'ACORDO_DA_EMPRESA' });
    }
    const r = linhas(
      await this.db.execute(sql`
        update acordo_coletivo set excluido_em = clock_timestamp(), excluido_por = ${user.colaboradorId ?? null}::uuid
         where id = ${id}::uuid and tenant_id = ${user.tenantId} and excluido_em is null
        returning id`),
    );
    if (r.length) {
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        unidadeId: a.unidade_id,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'pessoas',
        acao: 'contratacao.acordo.excluir',
        entidadeTipo: 'acordo_coletivo',
        entidadeId: id,
        detalhe: { arquivo: a.arquivo_nome },
        origem: 'web',
      });
    }
    return { ok: true };
  }
}
