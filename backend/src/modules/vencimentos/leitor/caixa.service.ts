import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuthUser } from '../../../auth/auth-user';
import { idDoAutor, nomeDoAutor } from '../../../common/autor-da-acao';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import type { MimeDoPapel } from '../arquivo-do-papel';
import { tipoDePapel } from '../vencimentos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITOR DE DOCUMENTOS (LD1) — A CAIXA DO PRESIDENTE (LD-5; mig 617, `vencimento_mandado`). O papel que o gerente recebeu e não
// pode abrir (contrato, seguro, auto de infração, papel de sócio) vai para cá, pelas duas portas: a tela e a conversa do Mister.
// Quem manda recebe só "mandado": nenhum campo do papel volta para ele, e a lista, o arquivo e o destino são do presidente e do
// C&O. O arquivo só existe enquanto espera; guardado ou descartado, sai daqui.

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Quantos papéis de uma loja esperam ao mesmo tempo: o arquivo fica no banco até o presidente resolver. */
export const MAX_ESPERANDO = 30;
const MAX_NA_LISTA = 100;

export interface ArquivoDaCaixa {
  bytes: Buffer;
  mime: MimeDoPapel;
  nome: string;
  hash: string;
}
/** O papel que espera, com o arquivo: o que a leitura e o "Guardar" usam no lugar do arquivo que viria da tela. */
export interface PapelMandado extends ArquivoDaCaixa {
  id: string;
  unidadeId: string;
  tipo: string | null;
  mandadoPor: string | null;
}

@Injectable()
export class CaixaDoPresidenteService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Este arquivo já foi mandado por esta loja? Esperando, ou já guardado pelo presidente. O descartado pode ser mandado de novo. */
  async jaMandado(user: Pick<AuthUser, 'tenantId'>, lojaId: string, hash: string, tx?: any): Promise<string | null> {
    const [m] = linhas(
      await (tx ?? this.db).execute(sql`
        select m.id::text as id from vencimento_mandado m
          left join vencimento_papel p on p.id = m.papel_id and p.tenant_id = m.tenant_id
         where m.tenant_id = ${user.tenantId}::uuid and m.unidade_id = ${lojaId}::uuid and m.arquivo_sha256 = ${hash}
           and (m.situacao = 'esperando' or (m.situacao = 'guardado' and p.id is not null and p.apagado_em is null))
         order by m.criado_em
         limit 1`),
    );
    return m?.id ?? null;
  }

  /** Põe o papel na caixa. O mesmo arquivo mandado de novo, mesmo ao mesmo tempo, não vira outro (`repetido`). */
  async guardarNaCaixa(user: AuthUser, lojaId: string, arq: ArquivoDaCaixa, tipo: string | null, porOnde: 'web' | 'whatsapp'): Promise<{ id: string; repetido: boolean }> {
    const r = await this.db.transaction(async (tx: any) => {
      // Os envios de uma loja, um de cada vez: a repetição e o teto se decidem aqui dentro.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`vencimento:${lojaId}:caixa`}))`);
      const ja = await this.jaMandado(user, lojaId, arq.hash, tx);
      if (ja) return { id: ja, repetido: true };
      const [{ n }] = linhas(
        await tx.execute(sql`select count(*)::int as n from vencimento_mandado where tenant_id = ${user.tenantId}::uuid and unidade_id = ${lojaId}::uuid and situacao = 'esperando'`),
      );
      if (Number(n) >= MAX_ESPERANDO)
        throw new ConflictException({ message: `A caixa do presidente já tem ${MAX_ESPERANDO} papéis desta loja esperando. Peça para ele olhar antes de mandar outro.`, code: 'LEITOR_CAIXA_CHEIA' });
      const [novo] = linhas(
        await tx.execute(sql`
          insert into vencimento_mandado (tenant_id, unidade_id, tipo, arquivo, arquivo_nome, arquivo_mime, arquivo_bytes, arquivo_sha256, por_onde, mandado_por, mandado_por_nome)
          values (${user.tenantId}::uuid, ${lojaId}::uuid, ${tipo}, ${arq.bytes}, ${arq.nome}, ${arq.mime}, ${arq.bytes.length}, ${arq.hash}, ${porOnde},
                  ${idDoAutor(user)}::uuid, ${nomeDoAutor(user)})
          returning id::text as id`),
      );
      return { id: novo.id as string, repetido: false };
    });
    if (!r.repetido) await this.auditar(user, lojaId, 'vencimento.mandar', r.id, { tipo }, porOnde);
    return r;
  }

  // ───────────────────────────── o lado do presidente ─────────────────────────────

  private soPresidente(user: AuthUser): void {
    if (user.categoria !== 'presidente') throw new ForbiddenException({ message: 'A caixa dos papéis mandados é do presidente e do C&O.', code: 'VENCIMENTO_SO_PRESIDENTE' });
  }

  private readonly lojasDaqui = (lojaIds: readonly string[]) =>
    sql`m.unidade_id in (${sql.join(
      lojaIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})`;

  /** Quantos papéis esperam nestas lojas (o número na tela do presidente). */
  async quantos(user: AuthUser, lojaIds: readonly string[]): Promise<number> {
    this.soPresidente(user);
    if (!lojaIds.length) return 0;
    const [r] = linhas(
      await this.db.execute(sql`select count(*)::int as n from vencimento_mandado m where m.tenant_id = ${user.tenantId}::uuid and m.situacao = 'esperando' and ${this.lojasDaqui(lojaIds)}`),
    );
    return Number(r?.n ?? 0);
  }

  /** A caixa: o que espera, do que chegou primeiro ao último. */
  async listar(user: AuthUser, lojas: ReadonlyArray<{ id: string; nome: string }>) {
    this.soPresidente(user);
    if (!lojas.length) return { total: 0, itens: [] };
    const lidos = linhas(
      await this.db.execute(sql`
        select m.id::text as id, m.unidade_id::text as "unidadeId", m.tipo, m.arquivo_nome as nome, m.arquivo_mime as mime, m.arquivo_bytes as bytes,
               m.por_onde as "porOnde", m.mandado_por_nome as "mandadoPor",
               to_char(m.criado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "mandadoEm", count(*) over ()::int as total
          from vencimento_mandado m
         where m.tenant_id = ${user.tenantId}::uuid and m.situacao = 'esperando' and ${this.lojasDaqui(lojas.map((l) => l.id))}
         order by m.criado_em, m.id
         limit ${MAX_NA_LISTA}`),
    );
    return {
      total: Number(lidos[0]?.total ?? 0),
      itens: lidos.map((m) => ({
        id: m.id as string,
        unidadeId: m.unidadeId as string,
        loja: lojas.find((l) => l.id === m.unidadeId)?.nome ?? '',
        tipo: (m.tipo ?? null) as string | null,
        tipoNome: tipoDePapel(m.tipo)?.nome ?? 'Papel',
        arquivo: { nome: String(m.nome ?? 'papel'), mime: String(m.mime), bytes: Number(m.bytes) },
        porOnde: m.porOnde as 'web' | 'whatsapp',
        mandadoPor: (m.mandadoPor ?? null) as string | null,
        mandadoEm: m.mandadoEm as string,
      })),
    };
  }

  /** Um papel que espera, com o arquivo. O que não é destas lojas não existe (404); o já resolvido é 409. */
  async abrir(user: AuthUser, lojaIds: readonly string[], id: string): Promise<PapelMandado> {
    this.soPresidente(user);
    const [m] =
      UUID.test(String(id ?? '')) && lojaIds.length
        ? linhas(
            await this.db.execute(sql`
              select m.id::text as id, m.unidade_id::text as "unidadeId", m.tipo, m.situacao, m.mandado_por_nome as "mandadoPor",
                     m.arquivo, m.arquivo_nome as nome, m.arquivo_mime as mime, m.arquivo_sha256 as hash
                from vencimento_mandado m
               where m.id = ${id}::uuid and m.tenant_id = ${user.tenantId}::uuid and ${this.lojasDaqui(lojaIds)}`),
          )
        : [];
    if (!m) throw new NotFoundException({ message: 'Papel não encontrado na caixa.', code: 'LEITOR_MANDADO_NAO_ENCONTRADO' });
    if (m.situacao !== 'esperando' || !m.arquivo) throw this.jaResolvido();
    return {
      id: m.id,
      unidadeId: m.unidadeId,
      tipo: m.tipo ?? null,
      mandadoPor: m.mandadoPor ?? null,
      bytes: Buffer.isBuffer(m.arquivo) ? m.arquivo : Buffer.from(m.arquivo),
      nome: String(m.nome ?? 'papel'),
      mime: m.mime as MimeDoPapel,
      hash: String(m.hash),
    };
  }

  private readonly jaResolvido = () => new ConflictException({ message: 'Este papel já saiu da caixa. Atualize a lista.', code: 'LEITOR_MANDADO_RESOLVIDO' });

  /** "Ver o arquivo" do papel que espera: a abertura fica na auditoria. */
  async arquivo(user: AuthUser, lojaIds: readonly string[], id: string): Promise<ArquivoDaCaixa> {
    const m = await this.abrir(user, lojaIds, id);
    await this.auditar(user, m.unidadeId, 'vencimento.mandado.abrir', m.id, { tipo: m.tipo });
    return m;
  }

  /** O papel saiu da caixa para Vencimentos, na transação que o guarda: o arquivo daqui sai junto. Já resolvido é 409. */
  async resolver(tx: any, user: AuthUser, id: string, papelId: string): Promise<void> {
    if (!(await this.tirar(tx, user, id, 'guardado', papelId))) throw this.jaResolvido();
  }

  /** "Descartar": o arquivo sai na hora. Repetir não muda nada; o que já foi guardado é 409. */
  async descartar(user: AuthUser, lojaIds: readonly string[], id: string): Promise<{ id: string; descartado: true }> {
    this.soPresidente(user);
    const [m] =
      UUID.test(String(id ?? '')) && lojaIds.length
        ? linhas(
            await this.db.execute(sql`select m.id::text as id, m.unidade_id::text as "unidadeId", m.tipo from vencimento_mandado m
                                       where m.id = ${id}::uuid and m.tenant_id = ${user.tenantId}::uuid and ${this.lojasDaqui(lojaIds)}`),
          )
        : [];
    if (!m) throw new NotFoundException({ message: 'Papel não encontrado na caixa.', code: 'LEITOR_MANDADO_NAO_ENCONTRADO' });
    if (await this.tirar(this.db, user, m.id, 'descartado', null)) {
      await this.auditar(user, m.unidadeId, 'vencimento.mandado.descartar', m.id, { tipo: m.tipo });
      return { id: m.id, descartado: true };
    }
    // Quem chegou antes pode ter descartado também (o segundo toque) ou guardado o papel.
    const [agora] = linhas(await this.db.execute(sql`select situacao from vencimento_mandado where id = ${m.id}::uuid and tenant_id = ${user.tenantId}::uuid`));
    if (agora?.situacao !== 'descartado') throw this.jaResolvido();
    return { id: m.id, descartado: true };
  }

  private async tirar(exec: any, user: AuthUser, id: string, situacao: 'guardado' | 'descartado', papelId: string | null): Promise<boolean> {
    const r = linhas(
      await exec.execute(sql`
        update vencimento_mandado set situacao = ${situacao}, papel_id = ${papelId}::uuid, arquivo = null, resolvido_em = clock_timestamp(),
               resolvido_por = ${idDoAutor(user)}::uuid, resolvido_por_nome = ${nomeDoAutor(user)}
         where id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid and situacao = 'esperando'
         returning id`),
    );
    return r.length > 0;
  }

  private async auditar(user: AuthUser, unidadeId: string, acao: string, entidadeId: string, detalhe: Record<string, unknown>, porOnde?: 'web' | 'whatsapp'): Promise<void> {
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      unidadeId,
      atorId: idDoAutor(user),
      atorPerfil: user.categoria,
      tipo: 'gestao',
      acao,
      entidadeTipo: 'vencimento_mandado',
      entidadeId,
      detalhe,
      origem: porOnde ?? 'web',
    });
  }
}
