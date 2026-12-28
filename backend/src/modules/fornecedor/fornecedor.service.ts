import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { fornecedor } from '../../db/schema';
import { uuidDeChave } from '../../common/id-deterministico';
import { cnpjLimpo } from '../../common/cnpj';
import { comprasProntasLigada, CONTATO_PELAS_COMPRAS } from '../../common/compras-prontas';
import { contasConferidasLigada, RECUSAS_DA_CONTA } from '../../common/contas-conferidas';
import { sqlCnpjLimpo } from '../../common/cnpj-sql';
import { CreateFornecedorDto } from './dto/create-fornecedor.dto';

const chaveValida = (chave: unknown): chave is string => typeof chave === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(chave);

/**
 * O CNPJ como vai ao banco: sem pontuação e com as letras em maiúscula (o CNPJ alfanumérico — `common/cnpj.ts`). Ausente
 * (`undefined`) continua ausente — no `update`, não mexe na coluna (V16); vazio e `null` ficam como vieram.
 */
const cnpjGuardado = (v: string | null | undefined) => (v ? cnpjLimpo(v) : v);

/** Alguma parte do cadastro só muda com o PIN: a que confere uma cobrança (CB-7), ou a que diz para onde vão os pedidos (CF-14). */
const partePedeOPin = (): boolean => contasConferidasLigada() || comprasProntasLigada();

/**
 * O fornecedor já criado com a mesma chave (EST-R1-70, auditoria do Estoque R1b; V149): devolve se é a MESMA intenção — todo
 * campo que as telas mandam (nome, CNPJ, contato, telefone, e-mail, observações), com a mesma leitura (espaços nas pontas e o
 * vazio = não informado; o CNPJ sem pontuação e em maiúscula — também o com letras —; o telefone pelos dígitos; e-mail sem
 * maiúsculas) —; senão 409 com o que foi gravado. Antes a chave reusada com outro nome e outro contato respondia sucesso com o
 * cadastro ANTIGO, e a tela tratava "Atacado A" como o que pediu.
 */
function mesmoFornecedorOuConflito(ja: typeof fornecedor.$inferSelect | undefined, dto: CreateFornecedorDto) {
  if (!ja) throw new ConflictException({ code: 'FORNECEDOR_JA_CRIADO', message: 'Esta chave já foi usada. Feche e confira o cadastro antes de criar de novo.' });
  const texto = (v: unknown) => String(v ?? '').trim() || null;
  const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '') || null;
  const iguais =
    !ja.deletedAt &&
    texto(ja.nome) === texto(dto.nome) &&
    (cnpjLimpo(ja.cnpj) || null) === (cnpjLimpo(dto.cnpj) || null) &&
    texto(ja.contato) === texto(dto.contato) &&
    digitos(ja.telefone) === digitos(dto.telefone) &&
    texto(ja.email)?.toLowerCase() === texto(dto.email)?.toLowerCase() &&
    texto(ja.obs) === texto(dto.obs);
  if (iguais) return ja;
  throw new ConflictException({
    code: 'FORNECEDOR_JA_CRIADO',
    message: ja.deletedAt
      ? `Este fornecedor ("${ja.nome}") já foi criado e depois excluído. Feche e cadastre de novo se ainda precisar.`
      : `Este fornecedor já foi criado com outros dados: "${ja.nome}". Feche e confira no cadastro antes de criar outro.`,
    fornecedor: { id: ja.id, nome: ja.nome, cnpj: ja.cnpj, contato: ja.contato, telefone: ja.telefone, email: ja.email, obs: ja.obs, excluido: !!ja.deletedAt },
  });
}

@Injectable()
export class FornecedorService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Dentro de uma transação de quem chama (o "Cadastrar e lançar" das contas a pagar), `ex` é ela (V136). */
  async create(tenantId: string, dto: CreateFornecedorDto, ex: DrizzleDB = this.db) {
    // Com a chave da intenção (EST-R2-21): o fornecedor nasce com o id dela e o 2º clique/reenvio cai no conflito e
    // devolve o primeiro — antes o duplo clique em "Criar" na ficha do produto gravava dois e a ficha ligava os dois.
    const id = chaveValida(dto.chave) ? uuidDeChave('fornecedor', tenantId, dto.chave) : null;
    const [row] = await ex
      .insert(fornecedor)
      .values({
        ...(id ? { id } : {}),
        tenantId,
        nome: dto.nome,
        cnpj: cnpjGuardado(dto.cnpj),
        contato: dto.contato,
        telefone: dto.telefone,
        email: dto.email,
        obs: dto.obs,
      })
      .onConflictDoNothing({ target: fornecedor.id })
      .returning();
    if (row || !id) return row;
    const [ja] = await ex.select().from(fornecedor).where(and(eq(fornecedor.id, id), eq(fornecedor.tenantId, tenantId)));
    return mesmoFornecedorOuConflito(ja, dto);
  }

  /**
   * A lista de fornecedores DA EMPRESA. Sem opções, o cadastro inteiro (como sempre). Com `busca`, `limite`/`apos` ou `ids`
   * (EST-R3-13 da auditoria do Estoque, rodada 3), só o pedido — a busca e a página saem do banco, na ordem estável (nome, id).
   */
  findAll(tenantId: string, o: { busca?: string; limite?: string | number; apos?: string; ids?: string } = {}) {
    const conds = [eq(fornecedor.tenantId, tenantId), isNull(fornecedor.deletedAt)];
    const busca = String(o.busca ?? '').trim().slice(0, 80);
    if (busca) {
      const padrao = `%${busca.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      // O CNPJ sem a pontuação dos dois lados (EST-R1-106 da auditoria do Estoque, 06/12/2026): o cadastro "12.345.678/0001-90" não
      // achava pela busca "12345678000190" (nem o cadastro só com dígitos pela busca formatada). Com o CNPJ alfanumérico (AG0, C4),
      // só os dígitos não bastam: os dois lados sem pontuação e em maiúscula ("12.abc.345" acha o "12ABC34501DE35"). Só quando a
      // busca tem número e só caracteres de CNPJ — "Atacado 2" segue achando pelo nome (o "ATACADO2" não casa com CNPJ nenhum).
      // A mesma leitura do reenvio (`mesmoFornecedorOuConflito`).
      const doc = /\d/.test(busca) && /^[0-9A-Za-z\s./-]+$/.test(busca) ? cnpjLimpo(busca) : '';
      conds.push(
        doc
          ? sql`(${fornecedor.nome} ilike ${padrao} or coalesce(${fornecedor.cnpj}, '') ilike ${padrao}
                 or ${sqlCnpjLimpo(fornecedor.cnpj)} like ${`%${doc}%`})`
          : sql`(${fornecedor.nome} ilike ${padrao} or coalesce(${fornecedor.cnpj}, '') ilike ${padrao})`,
      );
    }
    const ids = String(o.ids ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter((x) => /^[0-9a-f-]{36}$/i.test(x))
      .slice(0, 100);
    if (o.ids != null) conds.push(ids.length ? inArray(fornecedor.id, ids) : sql`false`);
    const apos = String(o.apos ?? '');
    const corte = apos.lastIndexOf('|');
    if (corte > 0 && /^[0-9a-f-]{36}$/i.test(apos.slice(corte + 1)))
      conds.push(sql`(${fornecedor.nome}, ${fornecedor.id}) > (${apos.slice(0, corte)}, ${apos.slice(corte + 1)}::uuid)`);
    const limite = Number(o.limite);
    const consulta = this.db
      .select()
      .from(fornecedor)
      .where(and(...conds))
      .orderBy(asc(fornecedor.nome), asc(fornecedor.id));
    return Number.isFinite(limite) && limite > 0 ? consulta.limit(Math.min(200, Math.floor(limite))) : consulta;
  }

  /**
   * Com as contas conferidas (CB-7, `common/contas-conferidas.ts`), o CNPJ, o telefone e o e-mail são o que se usa para saber se uma
   * cobrança é de verdade: mudam só com o PIN de aprovação, em "Como ele recebe". O formulário que manda os mesmos de antes passa e
   * não regrava os três (a troca feita com o PIN ao mesmo tempo não se perde); com qualquer um diferente, 409 com o caminho.
   *
   * Com as compras prontas (CF-14, `common/compras-prontas.ts`), o telefone e o e-mail são para onde vão os pedidos, e mudam só pelo presidente, com o
   * PIN dele. Preencher o que estava em branco também é mudar: o pedido seguinte iria para lá sem ninguém ter conferido.
   */
  private async semMudarOQueConfere(tenantId: string, id: string, dto: CreateFornecedorDto): Promise<Partial<CreateFornecedorDto>> {
    const cnpj = cnpjGuardado(dto.cnpj) as string;
    if (!partePedeOPin()) return { cnpj, telefone: dto.telefone, email: dto.email };
    const [ja] = await this.db
      .select({ cnpj: fornecedor.cnpj, telefone: fornecedor.telefone, email: fornecedor.email })
      .from(fornecedor)
      .where(and(eq(fornecedor.id, id), eq(fornecedor.tenantId, tenantId), isNull(fornecedor.deletedAt)));
    const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');
    const minusculo = (v: unknown) => String(v ?? '').trim().toLowerCase();
    const contatoMudou =
      !!ja &&
      ((dto.telefone !== undefined && digitos(dto.telefone) !== digitos(ja.telefone)) || (dto.email !== undefined && minusculo(dto.email) !== minusculo(ja.email)));
    if (contatoMudou && comprasProntasLigada()) throw new ConflictException({ ...CONTATO_PELAS_COMPRAS });
    // Só com as compras ligadas, o CNPJ continua mudando aqui.
    if (!contasConferidasLigada()) return { cnpj };
    const cnpjMudou = !!ja && dto.cnpj !== undefined && cnpjLimpo(dto.cnpj) !== cnpjLimpo(ja.cnpj);
    if (contatoMudou || cnpjMudou) throw new ConflictException({ ...RECUSAS_DA_CONTA.fornecedor });
    return {};
  }

  /** O contato para onde vão os pedidos, na transação de quem já conferiu o PIN do presidente (`modules/compras-prontas`, só na nuvem). */
  async mudarContato(ex: DrizzleDB, tenantId: string, id: string, novo: { contato: string | null; telefone: string | null; email: string | null }): Promise<void> {
    await ex.update(fornecedor).set(novo).where(and(eq(fornecedor.id, id), eq(fornecedor.tenantId, tenantId), isNull(fornecedor.deletedAt)));
  }

  async update(tenantId: string, id: string, dto: CreateFornecedorDto) {
    const conferem = await this.semMudarOQueConfere(tenantId, id, dto);
    const daEmpresa = and(eq(fornecedor.id, id), eq(fornecedor.tenantId, tenantId), isNull(fornecedor.deletedAt));
    const campos = { nome: dto.nome, contato: dto.contato, obs: dto.obs, ...conferem };
    // O pedido que só trazia o CNPJ, o telefone ou o e-mail de antes não tem o que gravar.
    const nadaMudou = partePedeOPin() && Object.values(campos).every((v) => v === undefined);
    const [row] = nadaMudou
      ? await this.db.select().from(fornecedor).where(daEmpresa)
      : await this.db.update(fornecedor).set(campos).where(daEmpresa).returning();
    if (!row) throw new NotFoundException('Fornecedor não encontrado.');
    return row;
  }

  async remove(tenantId: string, id: string) {
    const [row] = await this.db
      .update(fornecedor)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(fornecedor.id, id),
          eq(fornecedor.tenantId, tenantId),
          isNull(fornecedor.deletedAt),
        ),
      )
      .returning({ id: fornecedor.id });
    if (!row) throw new NotFoundException('Fornecedor não encontrado.');
    return { ok: true };
  }

  // Índice de pendências: divergências acumuladas por fornecedor.
  async pendencias(tenantId: string) {
    const r: any = await this.db.execute(sql`
      select f.id, f.nome,
        count(distinct r.id) as "recebimentos",
        count(ri.id) filter (where ri.divergencia <> 'ok') as "divergencias"
      from fornecedor f
      left join recebimento r
        on r.fornecedor_id = f.id and r.deleted_at is null
      left join recebimento_item ri on ri.recebimento_id = r.id
      where f.tenant_id = ${tenantId} and f.deleted_at is null
      group by f.id, f.nome
      order by "divergencias" desc, f.nome
    `);
    return (r.rows ?? r).map((x: any) => ({
      id: x.id,
      nome: x.nome,
      recebimentos: Number(x.recebimentos),
      divergencias: Number(x.divergencias),
    }));
  }
}
