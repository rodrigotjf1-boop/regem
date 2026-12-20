import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { cnpjLimpo, cnpjValido } from '../../common/cnpj';
import { dataDaLoja } from '../../common/data-da-loja';
import { ehPrestador } from '../../common/prestador';
import { ehDia } from '../../common/regras-escala';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { extensaoDo } from '../conta-do-dia/arquivo-do-comprovante';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import {
  abrirArquivo,
  cifrarArquivo,
  cnpjMascarado,
  daAuditoria,
  exigirMei,
  exigirVerValores,
  iso,
  linhas,
  pessoaDoMotofrete,
  podeVerValores,
  UUID,
} from './acesso-ao-motofrete';
import { lerArquivo, type ArquivoRecebido } from './arquivo-do-motofrete';
import { NotaDoPrestadorDto } from './dto/motofrete.dto';
import { EntregadorService } from './entregador.service';
import { CODIGO_NFSE_CNPJ, CODIGO_NFSE_VALOR } from './pagamento-do-prestador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A NFS-e DO MEI PRESTADOR (frente 5 da contratação, CI-10; mig 594): a nota de serviço que acompanha cada pagamento. Entra a do CNPJ
// do cadastro dele e do valor das entregas em aberto, da mais antiga em diante: são as que ela cobre, e as feitas depois ficam para a
// próxima (a nota do sábado chega no domingo, com entrega nova no meio). Uma de cada vez, e o mesmo número nunca paga duas vezes (os
// índices da mig 594 são a trava; o código, o motivo). Quem paga confere tudo de novo, com a pessoa travada (`notaDoPagamento`). O arquivo fica cifrado e sai só para quem vê valores.

const NAO_ACHOU_A_NOTA = 'NFS-e não encontrada.';
const JA_ANEXADA = { code: 'NFSE_JA_ANEXADA', message: 'Já há uma NFS-e anexada, à espera do pagamento. Tire essa antes de anexar outra.' };
const REPETIDA = { code: 'NFSE_REPETIDA', message: 'Esta NFS-e já está em outro pagamento. Confira o número.' };

/** O número como se guarda: sem espaço nas pontas e, no só de algarismos, sem os zeros da frente ("0037" é a mesma 37 — V24). */
export function numeroDaNota(bruto: string): string {
  const n = String(bruto ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  return /^\d+$/.test(n) ? n.replace(/^0+/, '') : n;
}

/** O nome do arquivo que desce: o número da nota, nunca o da pessoa. */
export function nomeDaNota(numero: string, mime: string): string {
  const limpo = numero.replace(/[^0-9A-Za-z]+/g, '-').replace(/^-+|-+$/g, '');
  return `nfse-${limpo || 'nota'}.${extensaoDo(mime)}`;
}

export interface NotaGravada {
  id: string;
  numero: string;
  emitidaEm: string;
  cnpjMascarado: string | null;
  valorCentavos: number | null;
  anexadaEm: string;
  anexadaPorNome: string | null;
}

@Injectable()
export class NfseDoPrestadorService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly entregadores: EntregadorService,
  ) {}

  private readonly colunas = sql`
    n.id::text as id, n.numero, to_char(n.emitida_em, 'YYYY-MM-DD') as emitida_em, n.cnpj_emissor, n.valor_centavos, n.arquivo_sha256,
    ${iso('n.anexada_em')} as anexada_em, n.anexada_por_nome`;

  private nota(n: any, verFin: boolean): NotaGravada {
    return {
      id: String(n.id),
      numero: String(n.numero),
      emitidaEm: String(n.emitida_em),
      cnpjMascarado: cnpjMascarado(n.cnpj_emissor),
      valorCentavos: verFin ? Number(n.valor_centavos) : null,
      anexadaEm: String(n.anexada_em),
      anexadaPorNome: n.anexada_por_nome ?? null,
    };
  }

  /** A nota à espera do pagamento desta pessoa (no máximo uma). */
  private async aberta(exec: any, tenantId: string, colaboradorId: string): Promise<any | null> {
    const [n] = linhas(
      await exec.execute(sql`
        select ${this.colunas} from entregador_nfse n
         where n.tenant_id = ${tenantId}::uuid and n.colaborador_id = ${colaboradorId}::uuid and n.fechamento_id is null and n.retirada_em is null`),
    );
    return n ?? null;
  }

  // ── A leitura ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A situação da nota de cada um para a lista, numa leitura só. Sem MEI, nem consulta. */
  async situacoes(tenantId: string, pessoas: { id: string; vinculo: string }[]): Promise<Map<string, 'nao_se_aplica' | 'nada_a_pagar' | 'falta' | 'anexada'>> {
    const meis = pessoas.filter((p) => ehPrestador(p.vinculo)).map((p) => p.id);
    const contas = await this.entregadores.pagamentoEmAberto(this.db, tenantId, meis);
    return new Map(
      pessoas.map((p) => {
        if (!ehPrestador(p.vinculo)) return [p.id, 'nao_se_aplica'] as const;
        const conta = contas.get(p.id);
        if (conta?.comNota) return [p.id, 'anexada'] as const;
        return [p.id, (conta?.total ?? 0) > 0 ? 'falta' : 'nada_a_pagar'] as const;
      }),
    );
  }

  /**
   * O bloco "Pagamento" da gaveta do MEI: o que há a pagar agora (com a nota anexada, o que ela cobre), o que ficou para a próxima
   * nota, a nota anexada e a última paga.
   */
  async daGaveta(exec: any, tenantId: string, colaboradorId: string, verFin: boolean) {
    const conta = (await this.entregadores.pagamentoEmAberto(exec, tenantId, [colaboradorId])).get(colaboradorId)!;
    const aberta = await this.aberta(exec, tenantId, colaboradorId);
    const [paga] = linhas(
      await exec.execute(sql`
        select n.id::text as id, n.numero, n.valor_centavos, ${iso('f.criado_em')} as pago_em
          from entregador_nfse n
          join entregador_fechamento f on f.id = n.fechamento_id and f.tenant_id = n.tenant_id
         where n.tenant_id = ${tenantId}::uuid and n.colaborador_id = ${colaboradorId}::uuid
         order by f.criado_em desc, n.id desc
         limit 1`),
    );
    const situacao = aberta ? ('anexada' as const) : conta.total > 0 ? ('falta' as const) : ('nada_a_pagar' as const);
    return {
      situacao,
      periodo: conta.periodo,
      entregas: conta.entregas,
      aPagarCentavos: verFin ? conta.total : null,
      depois: conta.depois && { entregas: conta.depois.entregas, centavos: verFin ? conta.depois.centavos : null },
      nota: aberta ? this.nota(aberta, verFin) : null,
      ultimaPaga: paga
        ? { id: String(paga.id), pagoEm: String(paga.pago_em), numero: String(paga.numero), valorCentavos: verFin ? Number(paga.valor_centavos) : null }
        : null,
    };
  }

  // ── Anexar e tirar ─────────────────────────────────────────────────────────────────────────────────────────────────

  /** POST …/nfse. A repetição do botão (a mesma nota, o mesmo arquivo) devolve a que já entrou. */
  async anexar(user: AuthUser, unidade: string | null, colaboradorId: string, corpo: unknown, recebido?: ArquivoRecebido): Promise<NotaGravada> {
    const d = lerPelaPorta(NotaDoPrestadorDto, corpo ?? {});
    const numero = numeroDaNota(d.numero);
    const recusar = (campo: string, message: string) => new BadRequestException({ code: 'CORPO_INVALIDO', campo, message });
    if (!numero || numero.length > 40) throw recusar('numero', 'Confira o número da nota.');
    if (!ehDia(d.emitidaEm)) throw recusar('emitidaEm', 'Este dia não existe no calendário.');
    const cnpj = cnpjLimpo(d.cnpj);
    if (!cnpjValido(cnpj)) throw recusar('cnpj', 'Confira o CNPJ escrito na nota.');
    const valorCentavos = Number(d.valorCentavos);
    const p0 = await pessoaDoMotofrete(this.db, user, unidade, colaboradorId);
    exigirMei(p0, 'A NFS-e');
    if (d.emitidaEm > (await dataDaLoja(this.db, user.tenantId, unidade ?? p0.unidadeId)))
      throw recusar('emitidaEm', 'A nota não pode ser de um dia que ainda não chegou.');
    const arquivo = lerArquivo(recebido);
    if (!arquivo) throw new BadRequestException({ code: 'NFSE_SEM_ARQUIVO', campo: 'arquivo', message: 'Escolha o arquivo da NFS-e (PDF ou foto).' });
    // A cifra (até 5 MB) fora da transação: a linha da pessoa não espera por ela.
    const cifrado = cifrarArquivo(arquivo.bytes);
    const verFin = podeVerValores(user);

    try {
      return await repetirNoImpasse(() =>
        this.db.transaction(async (tx: any) => {
          // Com a pessoa travada: o pagamento dela e outra nota esperam aqui (V111).
          const p = await pessoaDoMotofrete(tx, user, unidade, colaboradorId, true);
          exigirMei(p, 'A NFS-e');
          const [cad] = linhas(
            await tx.execute(sql`select cnpj from entregador_cadastro where colaborador_id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid`),
          );
          if (!cad?.cnpj) throw new ConflictException({ code: 'NFSE_SEM_CNPJ', message: 'Falta o CNPJ dele no cadastro. Informe o CNPJ antes de anexar a nota.' });
          if (cad.cnpj !== cnpj) throw new BadRequestException({ code: CODIGO_NFSE_CNPJ, campo: 'cnpj', message: 'A nota não é do CNPJ que está no cadastro dele.' });
          const aberta = await this.aberta(tx, user.tenantId, p.id);
          if (aberta) {
            const mesma =
              aberta.numero === numero && aberta.cnpj_emissor === cnpj && aberta.emitida_em === d.emitidaEm &&
              Number(aberta.valor_centavos) === valorCentavos && aberta.arquivo_sha256 === arquivo.sha256;
            if (mesma) return this.nota(aberta, verFin);
            throw new ConflictException(JA_ANEXADA);
          }
          const [outra] = linhas(
            await tx.execute(sql`
              select 1 from entregador_nfse
               where tenant_id = ${user.tenantId}::uuid and cnpj_emissor = ${cnpj} and numero = ${numero} and retirada_em is null limit 1`),
          );
          if (outra) throw new ConflictException(REPETIDA);
          const { pedidos, emAbertoCentavos } = await this.entregadores.entregasDaNota(tx, user.tenantId, p.id, valorCentavos);
          if (!pedidos.length)
            throw new BadRequestException({
              code: CODIGO_NFSE_VALOR,
              campo: 'valorCentavos',
              message:
                emAbertoCentavos > 0
                  ? 'O valor da nota não bate com as entregas em aberto, da mais antiga em diante. Confira as entregas e o valor.'
                  : 'Não há nada a pagar a ele agora: a nota entra quando houver entrega concluída e sem acerto.',
              ...(verFin ? { aPagarCentavos: emAbertoCentavos } : {}),
            });
          const [n] = linhas(
            await tx.execute(sql`
              insert into entregador_nfse as n (tenant_id, colaborador_id, numero, emitida_em, cnpj_emissor, valor_centavos, pedidos,
                                                arquivo_mime, arquivo_bytes, arquivo_sha256, arquivo_cifrado, anexada_por, anexada_por_nome)
              values (${user.tenantId}::uuid, ${p.id}::uuid, ${numero}, ${d.emitidaEm}::date, ${cnpj}, ${valorCentavos}::int,
                      array[${sql.join(pedidos.map((i) => sql`${i}::uuid`), sql`, `)}], ${arquivo.mime}, ${arquivo.bytes.length}::int, ${arquivo.sha256}, ${cifrado}, ${user.colaboradorId ?? null}::uuid,
                      ${String(user.nome ?? '').trim() || null})
              returning ${this.colunas}`),
          );
          await this.auditoria.registrarNaTransacao(tx, daAuditoria(user, p, 'motofrete.nfse.anexar', { nfseId: n.id, numero }));
          return this.nota(n, verFin);
        }),
      );
    } catch (e: any) {
      // Dois anexos ao mesmo tempo do mesmo número em pessoas diferentes: o índice decide, com o motivo certo (V24).
      if ((e?.code ?? e?.cause?.code) !== '23505') throw e;
      const qual = String(e?.constraint ?? e?.cause?.constraint ?? '');
      throw new ConflictException(qual === 'uq_entregador_nfse_numero' ? REPETIDA : JA_ANEXADA);
    }
  }

  /** DELETE …/nfse/:id — só a que ainda não pagou nada. A linha fica, retirada. Repetir não é erro. */
  async tirar(user: AuthUser, unidade: string | null, colaboradorId: string, notaId: string) {
    if (!UUID.test(String(notaId))) throw new NotFoundException(NAO_ACHOU_A_NOTA);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const p = await pessoaDoMotofrete(tx, user, unidade, colaboradorId, true);
        const [n] = linhas(
          await tx.execute(sql`
            select numero, fechamento_id is not null as paga, retirada_em is not null as retirada from entregador_nfse
             where id = ${notaId}::uuid and colaborador_id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid
               for update`),
        );
        if (!n) throw new NotFoundException(NAO_ACHOU_A_NOTA);
        if (n.paga === true)
          throw new ConflictException({ code: 'NFSE_PAGA', message: 'Esta NFS-e já está guardada junto do pagamento e não sai mais.' });
        if (n.retirada !== true) {
          await tx.execute(sql`
            update entregador_nfse set retirada_em = clock_timestamp()
             where id = ${notaId}::uuid and tenant_id = ${user.tenantId}::uuid and fechamento_id is null and retirada_em is null`);
          await this.auditoria.registrarNaTransacao(tx, daAuditoria(user, p, 'motofrete.nfse.tirar', { nfseId: notaId, numero: n.numero }));
        }
        return { id: notaId, retirada: true as const };
      }),
    );
  }

  /** GET …/nfse/:id/arquivo — a nota à espera ou a já paga, só desta pessoa. O arquivo tem o valor: pede "Ver valores em R$". */
  async arquivo(user: AuthUser, unidade: string | null, colaboradorId: string, notaId: string) {
    exigirVerValores(user, 'A NFS-e');
    if (!UUID.test(String(notaId))) throw new NotFoundException(NAO_ACHOU_A_NOTA);
    const p = await pessoaDoMotofrete(this.db, user, unidade, colaboradorId);
    const [n] = linhas(
      await this.db.execute(sql`
        select numero, arquivo_mime, arquivo_cifrado from entregador_nfse
         where id = ${notaId}::uuid and colaborador_id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid and retirada_em is null`),
    );
    if (!n) throw new NotFoundException(NAO_ACHOU_A_NOTA);
    const bytes = abrirArquivo(String(n.arquivo_cifrado));
    await this.auditoria.registrar(daAuditoria(user, p, 'motofrete.nfse.baixar', { nfseId: notaId, numero: n.numero }));
    return { arquivo: nomeDaNota(String(n.numero), String(n.arquivo_mime)), mime: String(n.arquivo_mime), bytes };
  }
}
