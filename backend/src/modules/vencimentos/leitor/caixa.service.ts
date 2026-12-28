import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuthUser } from '../../../auth/auth-user';
import { idDoAutor, nomeDoAutor } from '../../../common/autor-da-acao';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { acaoDoPapelDeFiscal } from '../../fiscalizacao/alinhar';
import { sha256, type MimeDoPapel } from '../arquivo-do-papel';
import { LIMITE_DO_PAPEL, tipoDePapel } from '../vencimentos.regras';
import { fotosEmPdf } from './pdf-minimo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITOR DE DOCUMENTOS (LD1) — A CAIXA DO PRESIDENTE (LD-5; mig 617, `vencimento_mandado`). O papel que o gerente recebeu e não
// pode abrir (contrato, seguro, auto de infração, papel de sócio) vai para cá, pelas duas portas: a tela e a conversa do Mister.
// Quem manda recebe só "mandado": nenhum campo do papel volta para ele, e a lista, o arquivo e o destino são do presidente e do
// C&O. O arquivo só existe enquanto espera; guardado ou descartado, sai daqui, com o que foi lido dele.

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Quantos papéis de uma loja esperam ao mesmo tempo: o arquivo fica no banco até o presidente resolver. */
export const MAX_ESPERANDO = 30;
const MAX_NA_LISTA = 100;
/** Quem manda várias fotos manda uma atrás da outra: com até este intervalo entre elas, são as páginas de um papel só. */
export const INTERVALO_DAS_PAGINAS_S = 120;
/** Depois da última foto, quanto se espera pela próxima antes de ler. */
export const ESPERA_DAS_PAGINAS_S = 45;
const MAX_PAGINAS_EM_FOTO = 10;
/** Quantas vezes o Mister tenta ler sozinho, e quanto uma tentativa pode durar antes de outra poder começar. */
export const TENTATIVAS_DE_LER = 3;
export const TENTATIVA_VENCE_S = 180;

export interface ArquivoDaCaixa {
  bytes: Buffer;
  mime: MimeDoPapel;
  nome: string;
  hash: string;
}
/** O papel que espera, sem o arquivo, com o que saiu da última leitura dele. */
export interface MandadoLido {
  id: string;
  unidadeId: string;
  tipo: string | null;
  mandadoPor: string | null;
  hash: string;
  /** `null` = ninguém leu ainda. */
  leitura: Record<string, any> | null;
  /** Muda a cada leitura: o botão de uma mensagem antiga não guarda o que a pessoa não viu. */
  versao: string | null;
}
/** O papel que espera, com o arquivo: o que a leitura e o "Guardar" usam no lugar do arquivo que viria da tela. */
export interface PapelMandado extends MandadoLido, ArquivoDaCaixa {}
/** Quem manda pela conversa: a hora em que a foto chegou, que é a ordem das páginas. */
export type QuemMandaPelaConversa = AuthUser & { recebidoEm?: Date };

/** A versão da leitura (alias `m`): a mesma na mensagem, no aviso e no toque do botão. */
export const VERSAO_DO_LIDO = `to_char(m.lido_em at time zone 'UTC', 'YYYYMMDDHH24MISSUS')`;
const COLUNAS_DO_LIDO = sql.raw(`m.id::text as id, m.unidade_id::text as "unidadeId", m.tipo, m.mandado_por_nome as "mandadoPor", m.arquivo_sha256 as hash, m.leitura,
  ${VERSAO_DO_LIDO} as versao`);
const mandadoLido = (m: any): MandadoLido => ({
  id: m.id,
  unidadeId: m.unidadeId,
  tipo: m.tipo ?? null,
  mandadoPor: m.mandadoPor ?? null,
  hash: String(m.hash),
  leitura: m.leitura ?? null,
  versao: m.versao ?? null,
});

/** As fotos em volta desta que chegaram com até dois minutos entre uma e a seguinte: no máximo dez. Vazio = esta não é foto do WhatsApp. */
function seguidas(fotos: ReadonlyArray<{ id: string; em: number; idade: number }>, id: string): Array<{ id: string; em: number; idade: number }> {
  const i = fotos.findIndex((f) => f.id === id);
  if (i < 0) return [];
  const longe = (a: number, b: number): boolean => Number(fotos[b].em) - Number(fotos[a].em) > INTERVALO_DAS_PAGINAS_S;
  let de = i;
  while (de > 0 && !longe(de - 1, de)) de--;
  let ate = i;
  while (ate < fotos.length - 1 && !longe(ate, ate + 1)) ate++;
  // Mais de dez seguidas: esta fica no grupo de dez em que ela cai.
  const grupo = de + Math.floor((i - de) / MAX_PAGINAS_EM_FOTO) * MAX_PAGINAS_EM_FOTO;
  return fotos.slice(grupo, Math.min(ate + 1, grupo + MAX_PAGINAS_EM_FOTO));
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
           and (m.situacao = 'esperando' or (m.situacao = 'guardado' and p.id is not null and p.apagado_em is null)
                -- A foto que entrou num arquivo só com as outras páginas vale o que ele vale.
                or (m.situacao = 'juntado' and exists (
                      select 1 from vencimento_mandado j left join vencimento_papel jp on jp.id = j.papel_id and jp.tenant_id = j.tenant_id
                       where j.id = m.junto_de and j.tenant_id = m.tenant_id
                         and (j.situacao = 'esperando' or (j.situacao = 'guardado' and jp.id is not null and jp.apagado_em is null)))))
         order by m.criado_em
         limit 1`),
    );
    return m?.id ?? null;
  }

  /** Põe o papel na caixa. O mesmo arquivo mandado de novo, mesmo ao mesmo tempo, não vira outro (`repetido`). */
  async guardarNaCaixa(user: QuemMandaPelaConversa, lojaId: string, arq: ArquivoDaCaixa, tipo: string | null, porOnde: 'web' | 'whatsapp'): Promise<{ id: string; repetido: boolean }> {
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
          insert into vencimento_mandado (tenant_id, unidade_id, tipo, arquivo, arquivo_nome, arquivo_mime, arquivo_bytes, arquivo_sha256, por_onde, mandado_por, mandado_por_nome,
                                          criado_em)
          values (${user.tenantId}::uuid, ${lojaId}::uuid, ${tipo}, ${arq.bytes}, ${arq.nome}, ${arq.mime}, ${arq.bytes.length}, ${arq.hash}, ${porOnde},
                  ${idDoAutor(user)}::uuid, ${nomeDoAutor(user)}, coalesce(${user.recebidoEm?.toISOString() ?? null}::timestamptz, clock_timestamp()))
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
              select m.situacao, m.arquivo, m.arquivo_nome as nome, m.arquivo_mime as mime, ${COLUNAS_DO_LIDO}
                from vencimento_mandado m
               where m.id = ${id}::uuid and m.tenant_id = ${user.tenantId}::uuid and ${this.lojasDaqui(lojaIds)}`),
          )
        : [];
    if (!m) throw new NotFoundException({ message: 'Papel não encontrado na caixa.', code: 'LEITOR_MANDADO_NAO_ENCONTRADO' });
    if (m.situacao !== 'esperando' || !m.arquivo) throw this.jaResolvido();
    return { ...mandadoLido(m), bytes: Buffer.isBuffer(m.arquivo) ? m.arquivo : Buffer.from(m.arquivo), nome: String(m.nome ?? 'papel'), mime: m.mime as MimeDoPapel };
  }

  /** O que se sabe de um papel que espera, sem trazer o arquivo. `null` = não é destas lojas, ou já saiu da caixa. */
  async ver(user: AuthUser, lojaIds: readonly string[], id: string): Promise<MandadoLido | null> {
    this.soPresidente(user);
    if (!UUID.test(String(id ?? '')) || !lojaIds.length) return null;
    const [m] = linhas(
      await this.db.execute(sql`
        select ${COLUNAS_DO_LIDO} from vencimento_mandado m
         where m.id = ${id}::uuid and m.tenant_id = ${user.tenantId}::uuid and m.situacao = 'esperando' and ${this.lojasDaqui(lojaIds)}`),
    );
    return m ? mandadoLido(m) : null;
  }

  // ───────────────────────────── a leitura do papel que espera ─────────────────────────────

  /** O que saiu da leitura deste arquivo: a tela e o Mister usam a mesma, e a empresa não paga duas vezes. */
  async anotarLeitura(user: Pick<AuthUser, 'tenantId'>, m: Pick<MandadoLido, 'id' | 'hash'>, leitura: { situacao: string; tipo?: string; motivo?: string | null }): Promise<void> {
    await this.db.execute(sql`
      update vencimento_mandado set leitura = ${JSON.stringify(leitura)}::jsonb, lido_em = clock_timestamp(), lendo_em = null, tipo = coalesce(${leitura.tipo ?? null}::text, tipo)
       where id = ${m.id}::uuid and tenant_id = ${user.tenantId}::uuid and situacao = 'esperando' and arquivo_sha256 = ${m.hash}`);
  }

  /** A vez de ler sozinho: uma rodada por vez, até três tentativas. Devolve qual é esta, ou `null` quando não é a vez. */
  async pegarAVez(tenantId: string, id: string): Promise<number | null> {
    const [m] = linhas(
      await this.db.execute(sql`
        update vencimento_mandado set lendo_em = clock_timestamp(), tentativas = tentativas + 1
         where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'esperando' and lido_em is null and tentativas < ${TENTATIVAS_DE_LER}
           and (lendo_em is null or lendo_em < clock_timestamp() - make_interval(secs => ${TENTATIVA_VENCE_S}))
        returning tentativas`),
    );
    return m ? Number(m.tentativas) : null;
  }

  /**
   * As fotos que a mesma pessoa mandou uma atrás da outra pelo WhatsApp são as páginas de um papel só: viram um PDF, e cada foto
   * fica apontando para ele. Devolve o papel que espera a leitura (o PDF, ou a própria foto quando está sozinha) ou `null` quando
   * ainda pode chegar outra página.
   */
  async juntarAsPaginas(tenantId: string, id: string): Promise<string | null> {
    return this.db.transaction(async (tx: any) => {
      const [este] = linhas(
        await tx.execute(sql`
          select unidade_id::text as "unidadeId", mandado_por::text as "mandadoPor", mandado_por_nome as "mandadoPorNome", tipo from vencimento_mandado
           where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'esperando'`),
      );
      if (!este) return null;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`vencimento:${este.unidadeId}:caixa`}))`);
      const fotos = linhas(
        await tx.execute(sql`
          select id::text as id, extract(epoch from criado_em)::float8 as em, extract(epoch from clock_timestamp() - criado_em)::float8 as idade
            from vencimento_mandado
           where tenant_id = ${tenantId}::uuid and unidade_id = ${este.unidadeId}::uuid and mandado_por = ${este.mandadoPor}::uuid and tipo is not distinct from ${este.tipo}
             and situacao = 'esperando' and por_onde = 'whatsapp' and arquivo_mime = 'image/jpeg' and lido_em is null
           order by criado_em, id`),
      );
      const paginas = seguidas(fotos, id);
      if (!paginas.length) return id;
      if (paginas[paginas.length - 1].idade < ESPERA_DAS_PAGINAS_S) return null;
      if (paginas.length === 1) return id;
      const ids = sql`(${sql.join(
        paginas.map((f) => sql`${f.id}::uuid`),
        sql`, `,
      )})`;
      const arquivos = linhas(await tx.execute(sql`select arquivo from vencimento_mandado where tenant_id = ${tenantId}::uuid and id in ${ids} order by criado_em, id`));
      const pdf = fotosEmPdf(arquivos.map((a) => (Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo))));
      if (!pdf || pdf.length > LIMITE_DO_PAPEL) return id;
      const [novo] = linhas(
        await tx.execute(sql`
          insert into vencimento_mandado (tenant_id, unidade_id, tipo, arquivo, arquivo_nome, arquivo_mime, arquivo_bytes, arquivo_sha256, por_onde, mandado_por, mandado_por_nome, criado_em)
          select tenant_id, unidade_id, tipo, ${pdf}, 'paginas.pdf', 'application/pdf', ${pdf.length}, ${sha256(pdf)}, por_onde, mandado_por, mandado_por_nome, criado_em
            from vencimento_mandado where id = ${paginas[0].id}::uuid and tenant_id = ${tenantId}::uuid
          returning id::text as id`),
      );
      await tx.execute(sql`
        update vencimento_mandado set situacao = 'juntado', junto_de = ${novo.id}::uuid, arquivo = null
         where tenant_id = ${tenantId}::uuid and id in ${ids}`);
      return novo.id as string;
    });
  }

  // ───────────────────────────── a saída da caixa ─────────────────────────────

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
        update vencimento_mandado set situacao = ${situacao}, papel_id = ${papelId}::uuid, arquivo = null, leitura = null, resolvido_em = clock_timestamp(),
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
      acao: acaoDoPapelDeFiscal(acao, detalhe.tipo),
      entidadeTipo: 'vencimento_mandado',
      entidadeId,
      detalhe,
      origem: porOnde ?? 'web',
    });
  }
}
