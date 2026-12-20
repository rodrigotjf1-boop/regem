import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { ITENS_COM_VALIDADE, ITENS_DA_PASTA, NOME_DO_ITEM, type ItemDaPasta } from '../../common/motofrete';
import { ehDia } from '../../common/regras-escala';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { extensaoDo } from '../conta-do-dia/arquivo-do-comprovante';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { abrirArquivo, cifrarArquivo, daAuditoria, exigirMei, iso, linhas, pessoaDoMotofrete, UUID } from './acesso-ao-motofrete';
import { lerArquivo, type ArquivoRecebido } from './arquivo-do-motofrete';
import { DeQuemEODocumentoDto, DocumentoDaPastaDto, semVazios, SubstitutoDto } from './dto/motofrete.dto';
import type { SituacaoDoEntregador } from './situacao-dos-entregadores';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PASTA DO MOTOFRETE E O SUBSTITUTO (frente 5 da contratação, fase 11; mig 594; Lei 12.009/2009, art. 2º, e CTB, art. 139-A): o que a
// loja conferiu de cada entregador, com a validade e, se ela quiser, o arquivo — cifrado, e só o presidente e o gerente leem. O
// substituto é de quem é MEI (um dos cuidados da contabilidade), com a pasta dele à parte; aqui é o lado da LOJA, o do app fica com
// a oferta. A auditoria guarda quem conferiu o quê e quando, nunca o conteúdo.

const SEM_DOCUMENTO = 'Este item não tem arquivo guardado.';
const NAO_ACHOU_O_SUBSTITUTO = 'Este substituto não vale mais. Feche e abra de novo.';

/** O que falta dizer em cada item com validade obrigatória [proposta: a mesma frase da tela]. */
const SEM_VALIDADE: Partial<Record<ItemDaPasta, string>> = {
  cnh: 'Informe até quando a CNH vale.',
  inspecao: 'Informe até quando a inspeção vale.',
};

export interface DocumentoNaGaveta {
  item: ItemDaPasta;
  nome: string;
  situacao: string;
  venceEm: string | null;
  conferidoEm: string | null;
  conferidoPorNome: string | null;
  temArquivo: boolean;
}

@Injectable()
export class PastaDoMotofreteService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ── A leitura da gaveta ────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * A pasta dele e a do substituto que vale, com quem conferiu e quando. A SITUAÇÃO de cada item vem de `situacaoDosEntregadores`,
   * a mesma da lista, do despacho e da convocação (V74); aqui só entram os dados de mostrar.
   */
  async daGaveta(exec: any, tenantId: string, colaboradorId: string, s: SituacaoDoEntregador) {
    const docs = linhas(
      await exec.execute(sql`
        select d.item, d.substituto_id::text as substituto_id, ${iso('d.conferido_em')} as conferido_em, d.conferido_por_nome,
               d.arquivo_mime is not null as tem_arquivo
          from entregador_documento d
         where d.tenant_id = ${tenantId}::uuid and d.colaborador_id = ${colaboradorId}::uuid`),
    );
    const montar = (pasta: SituacaoDoEntregador['pasta'], substitutoId: string | null) => ({
      situacao: pasta.situacao,
      itens: pasta.itens.map((i): DocumentoNaGaveta => {
        const d = docs.find((x) => x.item === i.item && (x.substituto_id ?? null) === substitutoId);
        return {
          item: i.item,
          nome: NOME_DO_ITEM[i.item],
          situacao: i.situacao,
          venceEm: i.venceEm,
          conferidoEm: d?.conferido_em ?? null,
          conferidoPorNome: d?.conferido_por_nome ?? null,
          temArquivo: d?.tem_arquivo === true,
        };
      }),
    });
    const pasta = montar(s.pasta, null);
    if (!s.substituto) return { pasta, substituto: null };
    const [q] = linhas(
      await exec.execute(sql`
        select ${iso('indicado_em')} as indicado_em, indicado_por from entregador_substituto
         where id = ${s.substituto.id}::uuid and tenant_id = ${tenantId}::uuid`),
    );
    return {
      pasta,
      substituto: {
        id: s.substituto.id,
        nome: s.substituto.nome,
        indicadoEm: q?.indicado_em ?? null,
        indicadoPor: q?.indicado_por === 'loja' ? ('loja' as const) : ('app' as const),
        pasta: montar(s.substituto.pasta, s.substituto.id),
      },
    };
  }

  // ── Os documentos ──────────────────────────────────────────────────────────────────────────────────────────────────

  private itemDaRota(item: string): ItemDaPasta {
    if ((ITENS_DA_PASTA as readonly string[]).includes(item)) return item as ItemDaPasta;
    throw new NotFoundException('Este item não é da pasta do motofrete.');
  }

  /** O substituto da consulta ou do formulário tem de ser o que VALE desta pessoa agora (retirado, de outro ou de outra empresa: 404). */
  private async substitutoQueVale(exec: any, tenantId: string, colaboradorId: string, substitutoId: string | undefined): Promise<string | null> {
    if (!substitutoId) return null;
    const [s] = linhas(
      await exec.execute(sql`
        select id::text as id from entregador_substituto
         where id = ${substitutoId}::uuid and colaborador_id = ${colaboradorId}::uuid and tenant_id = ${tenantId}::uuid and retirado_em is null`),
    );
    if (!s) throw new NotFoundException(NAO_ACHOU_O_SUBSTITUTO);
    return String(s.id);
  }

  /**
   * PUT …/documentos/:item — a loja conferiu. Conferir de novo troca a linha (um documento de cada item por pessoa). Sem arquivo
   * novo, o guardado fica enquanto a validade é a mesma; com outra validade ele é do documento antigo, e sai [proposta].
   */
  async conferir(user: AuthUser, unidade: string | null, colaboradorId: string, itemDaUrl: string, corpo: unknown, recebido?: ArquivoRecebido) {
    const item = this.itemDaRota(itemDaUrl);
    const d = lerPelaPorta(DocumentoDaPastaDto, semVazios(corpo, ['venceEm', 'substitutoId']));
    const venceEm = d.venceEm ?? null;
    if (!venceEm && ITENS_COM_VALIDADE.includes(item))
      throw new BadRequestException({ code: 'MOTOFRETE_SEM_VALIDADE', campo: 'venceEm', message: SEM_VALIDADE[item]! });
    if (venceEm && !ehDia(venceEm))
      throw new BadRequestException({ code: 'CORPO_INVALIDO', campo: 'venceEm', message: 'Este dia não existe no calendário.' });
    await pessoaDoMotofrete(this.db, user, unidade, colaboradorId);
    const arquivo = lerArquivo(recebido);
    // A cifra (até 5 MB) fora da transação: a linha da pessoa não espera por ela.
    const cifrado = arquivo ? cifrarArquivo(arquivo.bytes) : null;
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const p = await pessoaDoMotofrete(tx, user, unidade, colaboradorId, true);
        const substitutoId = await this.substitutoQueVale(tx, user.tenantId, p.id, d.substitutoId);
        const alvo = substitutoId
          ? sql`on conflict (substituto_id, item) where substituto_id is not null`
          : sql`on conflict (colaborador_id, item) where substituto_id is null`;
        // Cada coluna do arquivo: a nova; sem arquivo novo, a guardada se a validade não mudou.
        const doArquivo = (col: string) => sql`
          case when excluded.arquivo_mime is not null then ${sql.raw(`excluded.${col}`)}
               when entregador_documento.vence_em is not distinct from excluded.vence_em then ${sql.raw(`entregador_documento.${col}`)} end`;
        const [r] = linhas(
          await tx.execute(sql`
            insert into entregador_documento (tenant_id, colaborador_id, substituto_id, item, vence_em, conferido_por, conferido_por_nome,
                                              arquivo_mime, arquivo_bytes, arquivo_sha256, arquivo_cifrado)
            values (${user.tenantId}::uuid, ${p.id}::uuid, ${substitutoId}::uuid, ${item}, ${venceEm}::date, ${user.colaboradorId ?? null}::uuid,
                    ${String(user.nome ?? '').trim() || null}, ${arquivo?.mime ?? null}, ${arquivo?.bytes.length ?? null}::int,
                    ${arquivo?.sha256 ?? null}, ${cifrado})
            ${alvo} do update set
              vence_em = excluded.vence_em, conferido_em = clock_timestamp(), conferido_por = excluded.conferido_por,
              conferido_por_nome = excluded.conferido_por_nome, arquivo_mime = ${doArquivo('arquivo_mime')},
              arquivo_bytes = ${doArquivo('arquivo_bytes')}, arquivo_sha256 = ${doArquivo('arquivo_sha256')},
              arquivo_cifrado = ${doArquivo('arquivo_cifrado')}
            returning ${iso('conferido_em')} as conferido_em, arquivo_mime is not null as tem_arquivo`),
        );
        await this.auditoria.registrarNaTransacao(
          tx,
          daAuditoria(user, p, 'motofrete.documento.conferir', { item, venceEm, substituto: !!substitutoId, arquivoNovo: !!arquivo }),
        );
        return { item, venceEm, conferidoEm: r.conferido_em, temArquivo: r.tem_arquivo === true };
      }),
    );
  }

  /** DELETE …/documentos/:item — o item volta a faltar, e o arquivo sai junto. Repetir não é erro. */
  async tirar(user: AuthUser, unidade: string | null, colaboradorId: string, itemDaUrl: string, consulta: unknown) {
    const item = this.itemDaRota(itemDaUrl);
    const { substitutoId } = lerPelaPorta(DeQuemEODocumentoDto, semVazios(consulta, ['substitutoId']));
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const p = await pessoaDoMotofrete(tx, user, unidade, colaboradorId, true);
        const substituto = await this.substitutoQueVale(tx, user.tenantId, p.id, substitutoId);
        const tirados = linhas(
          await tx.execute(sql`
            delete from entregador_documento
             where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${p.id}::uuid and item = ${item}
               and ${substituto ? sql`substituto_id = ${substituto}::uuid` : sql`substituto_id is null`}
            returning id`),
        );
        if (tirados.length)
          await this.auditoria.registrarNaTransacao(tx, daAuditoria(user, p, 'motofrete.documento.tirar', { item, substituto: !!substituto }));
        return { item, situacao: 'falta' as const };
      }),
    );
  }

  /** GET …/documentos/:item/arquivo — o arquivo como entrou. O nome é o do item, nunca o da pessoa. Baixar fica na auditoria. */
  async arquivo(user: AuthUser, unidade: string | null, colaboradorId: string, itemDaUrl: string, consulta: unknown) {
    const item = this.itemDaRota(itemDaUrl);
    const { substitutoId } = lerPelaPorta(DeQuemEODocumentoDto, semVazios(consulta, ['substitutoId']));
    const p = await pessoaDoMotofrete(this.db, user, unidade, colaboradorId);
    const substituto = await this.substitutoQueVale(this.db, user.tenantId, p.id, substitutoId);
    const [d] = linhas(
      await this.db.execute(sql`
        select arquivo_mime, arquivo_cifrado from entregador_documento
         where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${p.id}::uuid and item = ${item} and arquivo_cifrado is not null
           and ${substituto ? sql`substituto_id = ${substituto}::uuid` : sql`substituto_id is null`}`),
    );
    if (!d) throw new NotFoundException(SEM_DOCUMENTO);
    const bytes = abrirArquivo(String(d.arquivo_cifrado));
    await this.auditoria.registrar(daAuditoria(user, p, 'motofrete.documento.baixar', { item, substituto: !!substituto }));
    return { arquivo: `${item}.${extensaoDo(String(d.arquivo_mime))}`, mime: String(d.arquivo_mime), bytes };
  }

  // ── O substituto (o lado da loja) ──────────────────────────────────────────────────────────────────────────────────

  /** PUT …/substituto — um de cada vez. O mesmo nome devolve o que já vale (a repetição do botão); outro, só depois de retirar. */
  async indicarSubstituto(user: AuthUser, unidade: string | null, colaboradorId: string, corpo: unknown) {
    const nome = lerPelaPorta(SubstitutoDto, corpo).nome.trim().replace(/\s+/g, ' ');
    if (nome.length < 3 || nome.length > 80)
      throw new BadRequestException({ code: 'CORPO_INVALIDO', campo: 'nome', message: 'O nome do substituto tem de 3 a 80 letras.' });
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const p = await pessoaDoMotofrete(tx, user, unidade, colaboradorId, true);
        exigirMei(p, 'O substituto');
        const gravado = (x: any) => ({ id: String(x.id), nome: String(x.nome), indicadoEm: x.indicado_em, indicadoPor: x.indicado_por });
        // O do app entra pela tabela, sem passar por esta trava: o índice único decide, e quem perdeu relê o que vale (V24).
        const [novo] = linhas(
          await tx.execute(sql`
            insert into entregador_substituto (tenant_id, colaborador_id, nome, indicado_por)
            values (${user.tenantId}::uuid, ${p.id}::uuid, ${nome}, 'loja')
            on conflict (colaborador_id) where retirado_em is null do nothing
            returning id::text as id, nome, indicado_por, ${iso('indicado_em')} as indicado_em`),
        );
        if (novo) {
          await this.auditoria.registrarNaTransacao(tx, daAuditoria(user, p, 'motofrete.substituto.indicar', { substitutoId: novo.id }));
          return gravado(novo);
        }
        const [vale] = linhas(
          await tx.execute(sql`
            select id::text as id, nome, indicado_por, ${iso('indicado_em')} as indicado_em from entregador_substituto
             where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${p.id}::uuid and retirado_em is null`),
        );
        if (vale && String(vale.nome).toLocaleLowerCase('pt-BR') === nome.toLocaleLowerCase('pt-BR')) return gravado(vale);
        throw new ConflictException({
          code: 'SUBSTITUTO_JA_INDICADO',
          message: 'Já há um substituto valendo. Retire esse antes de indicar outro.',
        });
      }),
    );
  }

  /** DELETE …/substituto/:id — deixa de valer. A linha e os documentos ficam: provam quem podia levar. Repetir não é erro. */
  async retirarSubstituto(user: AuthUser, unidade: string | null, colaboradorId: string, substitutoId: string) {
    if (!UUID.test(String(substitutoId))) throw new NotFoundException(NAO_ACHOU_O_SUBSTITUTO);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const p = await pessoaDoMotofrete(tx, user, unidade, colaboradorId, true);
        const [s] = linhas(
          await tx.execute(sql`
            select id::text as id, retirado_em is not null as retirado from entregador_substituto
             where id = ${substitutoId}::uuid and colaborador_id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid
               for update`),
        );
        if (!s) throw new NotFoundException(NAO_ACHOU_O_SUBSTITUTO);
        if (s.retirado !== true) {
          await tx.execute(sql`
            update entregador_substituto set retirado_em = clock_timestamp()
             where id = ${substitutoId}::uuid and tenant_id = ${user.tenantId}::uuid`);
          await this.auditoria.registrarNaTransacao(tx, daAuditoria(user, p, 'motofrete.substituto.retirar', { substitutoId }));
        }
        return { id: String(s.id), retirado: true as const };
      }),
    );
  }
}
