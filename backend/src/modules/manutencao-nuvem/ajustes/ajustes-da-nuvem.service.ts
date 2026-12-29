import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { comprasProntasLigada } from '../../../common/compras-prontas';
import { uuidDeChave } from '../../../common/id-deterministico';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { relogioDaLoja } from '../../cozinha/cozinha-contas';
import { plural } from '../../cozinha/cozinha-textos';
import { conflito, linhas, type Loja, lojaDaEscrita, lojaDaTela, lojasVisiveis, proibido, recusar, TEXTOS, travarALoja } from '../../manutencao/manutencao.comum';
import { LIMITES_DA_CONTA } from '../consertos/conta-da-troca';
import type { AjustesDaNuvemDto, LojaDto } from '../dto/manutencao-nuvem.dto';
import { MINUTOS_FORA } from '../luz/queda.regras';
import { naTrilha } from '../manutencao-nuvem.comum';
import { type AjustesDaNuvem, EMPRESAS_DE_CADA_VEZ, lerAjustesDaNuvem, type QuemManda } from './ajustes-da-nuvem';

const CAMPOS = ['limitePct', 'quemManda', 'quantasEmpresas', 'perguntaQueda', 'foraMinutos'] as const satisfies readonly (keyof AjustesDaNuvem)[];

const DE_QUEM: readonly { id: QuemManda; nome: string }[] = [
  { id: 'gerente', nome: 'O presidente e o gerente da loja' },
  { id: 'presidente', nome: 'Só o presidente' },
];

/** O que a tela oferece em cada ajuste. */
export const OPCOES = {
  limites: LIMITES_DA_CONTA.map((id) => ({ id, nome: `${id}% do preço de um novo` })),
  quemManda: DE_QUEM,
  empresas: EMPRESAS_DE_CADA_VEZ.map((id) => ({ id, nome: id === 3 ? 'Até 3' : plural(id, 'empresa', 'empresas') })),
  minutos: MINUTOS_FORA.map((id) => ({ id, nome: `${id} minutos` })),
};

/**
 * CONFIGURAÇÕES › MANUTENÇÃO, a parte que é só da nuvem: quando mostrar a conta "consertar ou trocar?", quem manda o pedido de orçamento e a
 * quantas empresas, e a pergunta da queda de luz (nasce desligada). Por loja, e só do presidente. A tela salva junto com os da M1, cada
 * campo no lado dele.
 */
@Injectable()
export class AjustesDaNuvemService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  private exigirOPresidente(u: AuthUser): void {
    if (u.categoria !== 'presidente') throw proibido(TEXTOS.soOPresidente, 'SEM_ACESSO');
  }

  async ler(u: AuthUser, unidade: string | null, q: LojaDto) {
    this.exigirOPresidente(u);
    const lojas = await lojasVisiveis(this.db, u, unidade);
    return this.estado(u, lojas, lojaDaTela(lojas, q.lojaId));
  }

  private async estado(u: AuthUser, lojas: readonly Loja[], loja: Loja) {
    const a = (await lerAjustesDaNuvem(this.db, u.tenantId, [loja.id])).get(loja.id)!;
    const relogio = relogioDaLoja(loja.fuso);
    const [servidor] = linhas(
      await this.db.execute(sql`
        select 1 as ha from equipamento
         where tenant_id = ${u.tenantId}::uuid and tipo = 'servidor_local' and ativo and integrador is null
           and (unidade_id = ${loja.id}::uuid or (unidade_id is null and ${lojas.length === 1})) limit 1`),
    );
    return {
      loja: { id: loja.id, nome: loja.nome },
      lojas: lojas.map(({ id, nome }) => ({ id, nome })),
      ajustes: { versao: a.versao, limitePct: a.limitePct, quemManda: a.quemManda, quantasEmpresas: a.quantasEmpresas, perguntaQueda: a.perguntaQueda, foraMinutos: a.foraMinutos },
      mudado: a.mudadoEm === null ? null : { por: a.mudadoPor, dia: relogio.dia(a.mudadoEm), hora: relogio.hora(a.mudadoEm) },
      opcoes: OPCOES,
      /** Sem o servidor na loja não há quem perceba a queda: a pessoa abre o caso pela ficha do aparelho. */
      temServidor: !!servidor,
      /** Com o envio das compras desligado, o orçamento sai como texto para copiar. */
      comprasLigada: comprasProntasLigada(),
    };
  }

  async mudar(u: AuthUser, unidade: string | null, dto: AjustesDaNuvemDto) {
    this.exigirOPresidente(u);
    if (CAMPOS.every((c) => dto[c] === undefined)) recusar('Nada mudou nos ajustes.', 'NADA_MUDOU');
    const loja = await lojaDaEscrita(this.db, u, unidade, dto.lojaId);
    const id = uuidDeChave('manutencao_ajuste', u.tenantId, loja.id);
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await travarALoja(tx, loja.id);
        const antes = (await lerAjustesDaNuvem(tx, u.tenantId, [loja.id], true)).get(loja.id)!;
        if (antes.versao !== dto.versao) throw conflito('Alguém mudou estes ajustes enquanto você olhava. Confira como estão agora e salve de novo.', 'AJUSTES_MUDARAM');
        const depois: AjustesDaNuvem = {
          ...antes,
          limitePct: dto.limitePct ?? antes.limitePct,
          quemManda: dto.quemManda ?? antes.quemManda,
          quantasEmpresas: dto.quantasEmpresas ?? antes.quantasEmpresas,
          perguntaQueda: dto.perguntaQueda ?? antes.perguntaQueda,
          foraMinutos: dto.foraMinutos ?? antes.foraMinutos,
        };
        await tx.execute(sql`
          insert into manutencao_ajuste (id, tenant_id, unidade_id, limite_pct, quem_manda, quantas_empresas, pergunta_queda, fora_minutos, mudado_por, mudado_por_nome)
          values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${depois.limitePct}, ${depois.quemManda}, ${depois.quantasEmpresas}, ${depois.perguntaQueda}, ${depois.foraMinutos},
                  ${u.colaboradorId}::uuid, ${u.nome ?? null}::text)
          on conflict (tenant_id, unidade_id) do update set
            limite_pct = excluded.limite_pct, quem_manda = excluded.quem_manda, quantas_empresas = excluded.quantas_empresas, pergunta_queda = excluded.pergunta_queda,
            fora_minutos = excluded.fora_minutos, mudado_por = excluded.mudado_por, mudado_por_nome = excluded.mudado_por_nome, updated_at = clock_timestamp()`);
        await naTrilha(this.auditoria, tx, u, {
          lojaId: loja.id,
          entidade: 'manutencao_ajuste',
          id,
          acao: 'mudou_ajustes_da_manutencao',
          detalhe: Object.fromEntries(CAMPOS.filter((c) => dto[c] !== undefined).map((c) => [c, { antes: antes[c], depois: depois[c] }])),
        });
      }),
    );
    return this.estado(u, await lojasVisiveis(this.db, u, unidade), loja);
  }
}
