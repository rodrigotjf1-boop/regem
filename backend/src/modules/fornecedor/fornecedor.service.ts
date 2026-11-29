import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { fornecedor } from '../../db/schema';
import { uuidDeChave } from '../../common/id-deterministico';
import { CreateFornecedorDto } from './dto/create-fornecedor.dto';

const chaveValida = (chave: unknown): chave is string => typeof chave === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(chave);

@Injectable()
export class FornecedorService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async create(tenantId: string, dto: CreateFornecedorDto) {
    // Com a chave da intenção (EST-R2-21): o fornecedor nasce com o id dela e o 2º clique/reenvio cai no conflito e
    // devolve o primeiro — antes o duplo clique em "Criar" na ficha do produto gravava dois e a ficha ligava os dois.
    const id = chaveValida(dto.chave) ? uuidDeChave('fornecedor', tenantId, dto.chave) : null;
    const [row] = await this.db
      .insert(fornecedor)
      .values({
        ...(id ? { id } : {}),
        tenantId,
        nome: dto.nome,
        cnpj: dto.cnpj,
        contato: dto.contato,
        telefone: dto.telefone,
        email: dto.email,
        obs: dto.obs,
      })
      .onConflictDoNothing({ target: fornecedor.id })
      .returning();
    if (row || !id) return row;
    const [ja] = await this.db.select().from(fornecedor).where(and(eq(fornecedor.id, id), eq(fornecedor.tenantId, tenantId)));
    return ja;
  }

  findAll(tenantId: string) {
    return this.db
      .select()
      .from(fornecedor)
      .where(and(eq(fornecedor.tenantId, tenantId), isNull(fornecedor.deletedAt)))
      .orderBy(asc(fornecedor.nome));
  }

  async update(tenantId: string, id: string, dto: CreateFornecedorDto) {
    const [row] = await this.db
      .update(fornecedor)
      .set({
        nome: dto.nome,
        cnpj: dto.cnpj,
        contato: dto.contato,
        telefone: dto.telefone,
        email: dto.email,
        obs: dto.obs,
      })
      .where(
        and(
          eq(fornecedor.id, id),
          eq(fornecedor.tenantId, tenantId),
          isNull(fornecedor.deletedAt),
        ),
      )
      .returning();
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
