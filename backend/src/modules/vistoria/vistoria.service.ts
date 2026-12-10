import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, isNull, lte, desc, getTableColumns } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { colaborador, vistoria } from '../../db/schema';
import { condUnidade } from '../../common/filtro-unidade';
import { diaDaLojaDoEstoque, periodoDaListaDoEstoque, type ConsultaDoPeriodo } from '../../common/dia-do-estoque';
import { uuidDeChave } from '../../common/id-deterministico';
import type { Periodo } from '../../common/periodo';
import { CreateVistoriaDto } from './dto/create-vistoria.dto';

/** A chave da intenção que a tela manda (uma por gaveta) — o formato do DTO; fora dele, sem chave (cada envio é uma vistoria). */
const chaveDaVistoria = (c: unknown): c is string => typeof c === 'string' && /^[A-Za-z0-9_:-]{8,100}$/.test(c);
/** Texto vazio e ausente são o mesmo para a comparação da intenção. */
const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '') || null;
const diaBr = (d: unknown) => String(d ?? '').slice(0, 10).split('-').reverse().join('/');
const TIPO_NA_FRASE: Record<string, string> = { abertura: 'abertura', fechamento: 'fechamento', padrao: 'padrão' };

@Injectable()
export class VistoriaService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // `atorId`: quem está logado. A coluna `colaborador_id` existia e nunca era preenchida — a
  // vistoria ficava sem dono. Vem da sessão, não do corpo: ninguém registra em nome de outro.
  //
  // A MESMA VISTORIA REENVIADA (EST-R1-57, auditoria do Estoque, 2º PDF da rodada 1 — V149): a resposta se perdia, a pessoa tocava
  // "Registrar vistoria" de novo e nasciam duas, com os mesmos loja, dia, responsável e observação. Agora a gaveta manda a chave da
  // intenção (`lib/intencao-pendente.ts`, sobrevive ao recarregar) e a vistoria nasce com o id dela (`uuidDeChave`; a tabela
  // sincroniza nos dois sentidos — sem índice, V24/V42): o reenvio cai no conflito do id e devolve a PRIMEIRA, sem gravar outra. A
  // mesma chave com OUTRO conteúdo (tipo, observação, foto, loja, setor, quem, ou a data escolhida) → 409 com o que ficou gravado em
  // `details`. Duas vistorias de verdade e iguais continuam possíveis: cada gaveta tem a sua chave (a resposta libera a anterior).
  async create(tenantId: string, dto: CreateVistoriaDto, atual: string | null = null, atorId?: string | null) {
    const loja = atual ?? dto.unidadeId ?? null;
    // A data escolhida na gaveta fica; sem ela, o DIA DA LOJA (EST-R1-34, auditoria do Estoque, prompt único): o `hojeISO()` é o
    // de São Paulo — às 23h30 de 31/12 em Manaus a vistoria ia para 01/01. A mesma régua da perda e da nota (`diaDaLojaDoEstoque`).
    const dia: string = dto.data ?? (await diaDaLojaDoEstoque(this.db, tenantId, loja));
    const id = chaveDaVistoria(dto.chave) ? uuidDeChave('vistoria', tenantId, dto.chave) : null;
    const [row] = await this.db
      .insert(vistoria)
      .values({
        ...(id ? { id } : {}),
        tenantId,
        unidadeId: loja ?? undefined,
        setorId: dto.setorId,
        colaboradorId: atorId ?? undefined,
        tipo: dto.tipo,
        observacao: dto.observacao,
        fotoRef: dto.fotoRef,
        data: dia,
      })
      .onConflictDoNothing({ target: vistoria.id })
      .returning();
    if (row) return row;
    // Só chega aqui com chave: o id dela já existia — a 1ª tentativa gravou (o `insert` concorrente esperou o commit dela).
    const [ja] = await this.db.select().from(vistoria).where(and(eq(vistoria.id, id!), eq(vistoria.tenantId, tenantId)));
    const mesma =
      !!ja &&
      !ja.deletedAt &&
      ja.tipo === dto.tipo &&
      texto(ja.observacao) === texto(dto.observacao) &&
      texto(ja.fotoRef) === texto(dto.fotoRef) &&
      (ja.unidadeId ?? null) === loja &&
      (ja.setorId ?? null) === (dto.setorId ?? null) &&
      (ja.colaboradorId ?? null) === (atorId ?? null) &&
      // A data só conta quando a pessoa a ESCOLHEU: sem ela, o dia é o do servidor — o reenvio depois da meia-noite é a mesma vistoria.
      (!dto.data || String(ja.data).slice(0, 10) === String(dto.data).slice(0, 10));
    if (mesma) return { ...ja, repetida: true };
    throw new ConflictException({
      statusCode: 409,
      code: 'VISTORIA_JA_REGISTRADA',
      message: ja
        ? `Esta vistoria já foi registrada com outros dados: ${TIPO_NA_FRASE[ja.tipo] ?? ja.tipo} de ${diaBr(ja.data)}${texto(ja.observacao) ? ` com a observação "${texto(ja.observacao)}"` : ' sem observação'}. Feche a gaveta, confira na lista e registre de novo se for outra vistoria.`
        : 'Esta vistoria já foi registrada. Feche a gaveta, confira na lista e registre de novo se for outra vistoria.',
      details: ja
        ? { vistoria: { id: ja.id, tipo: ja.tipo, data: String(ja.data).slice(0, 10), observacao: ja.observacao ?? null, fotoRef: ja.fotoRef ?? null, unidadeId: ja.unidadeId ?? null } }
        : undefined,
    });
  }

  /** O dia de hoje na loja em uso (EST-R1-34): a data que a gaveta mostra enquanto ninguém a escolhe — a régua do registro sem data. */
  hoje(tenantId: string, atual: string | null = null): Promise<string> {
    return diaDaLojaDoEstoque(this.db, tenantId, atual);
  }

  /** O período da lista (EST-R1-97 R2): `dias=N` termina no dia de HOJE da loja em uso — a tela não sabe o fuso dela. */
  periodoDaLista(tenantId: string, atual: string | null, consulta: ConsultaDoPeriodo): Promise<Periodo> {
    return periodoDaListaDoEstoque(this.db, tenantId, atual, consulta);
  }

  // `periodo` (pela DATA da vistoria) é o que a tela pede para a lista não crescer para sempre;
  // sem ele, devolve tudo — como sempre foi para quem não manda.
  findAll(tenantId: string, atual: string | null = null, periodo: Periodo = { inicio: null, fim: null }) {
    return this.db
      .select({
        ...getTableColumns(vistoria),
        // Quem registrou (do MESMO tenant; vistoria antiga, de antes do preenchimento, vem nula).
        registradoPorNome: colaborador.nome,
      })
      .from(vistoria)
      .leftJoin(colaborador, and(eq(colaborador.id, vistoria.colaboradorId), eq(colaborador.tenantId, vistoria.tenantId)))
      .where(
        and(
          eq(vistoria.tenantId, tenantId),
          condUnidade(vistoria.unidadeId, atual),
          isNull(vistoria.deletedAt),
          periodo.inicio ? gte(vistoria.data, periodo.inicio) : undefined,
          periodo.fim ? lte(vistoria.data, periodo.fim) : undefined,
        ),
      )
      .orderBy(desc(vistoria.createdAt));
  }
}
