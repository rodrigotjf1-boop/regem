import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { contasConferidasLigada } from '../../../common/contas-conferidas';
import { dataNoFuso } from '../../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService, SO_O_PRESIDENTE_LE } from '../../auditoria/auditoria.service';
import { noRetrato } from '../../conciliacao/conciliacao.comum';
import { mesAnterior, mesDe } from '../../conciliacao/conciliacao.regras';
import { ContasLeituraService } from '../../contas-a-pagar/contas-leitura.service';
import { categoriaDe } from '../../contas-a-pagar/contas.regras';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { ehDia } from '../../cozinha/cozinha-contas';
import { leitorLigado, type TipoDeConsumo } from '../../vencimentos/leitor/leitor.regras';
import { mudancaDaVenda } from '../../vencimentos/leitor/o-que-a-loja-tem';
import { sqlQuemVe } from '../../vencimentos/vencimentos.service';
import { ConsultaDoConsumoDto, IluminacaoDto, InternetDto } from '../dto/consumo.dto';
import { lerAjuste, type Ajuste } from '../lucro-ajustes.service';
import { conflito, ehPresidente, exigirLigado, exigirLojas, exigirPresidente, linhas, naAuditoria, naoAchei, naVezDaEmpresa, proibido, recusa, type Loja } from '../lucro.comum';
import { daEscolhida } from '../taxas/taxas.service';
import { lerAparelhosQueimados, lerContas } from './contas.leitura';
import { lerContratos, lerQuedasDaInternet, lojasComServidor } from './internet.leitura';
import { lerRelogios } from './relogio.leitura';
import {
  contaNaTela, faixaDoConsumo, horariosDaBranca, internetNaTela, pedeNoConsumo, relogioNaTela, type ContaLida, type ContaNaTela, type ContaQueNaoChegou, type TelaDoConsumo,
} from './tela-do-consumo';

const TIPOS: readonly TipoDeConsumo[] = ['luz', 'agua', 'gas'];
/** Das contas de todo mês, as que são de consumo ou da internet. O aluguel que não chegou é assunto de Contas a pagar. */
const DE_CONSUMO: readonly string[] = [...TIPOS, 'internet'];

/**
 * "LUZ, ÁGUA, GÁS E INTERNET" (LP4): por que cada conta mudou, o relógio da água com a loja fechada, as quedas da internet, a fidelidade e o aparelho
 * que queimou. O consumo é o que o leitor de documentos leu; a conta que não chegou vem de Contas a pagar; o aparelho, de Manutenção.
 *
 * O gerente recebe a loja dele, sem nenhum valor em reais: a conta por dia, o relógio da água e o que olhar. A resposta dele já sai assim daqui. A
 * conta guardada como "só presidente" não aparece a ele nem pelo número.
 */
@Injectable()
export class ConsumoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    @Optional() private readonly contas?: ContasLeituraService,
  ) {}

  async ler(u: AuthUser, unidade: string | null, consulta: unknown, agora: Date = new Date()): Promise<TelaDoConsumo> {
    exigirLigado();
    if (!ehPresidente(u) && u.categoria !== 'gerente') throw proibido('As contas de consumo são do presidente e do gerente da loja.', 'SO_GESTAO');
    const visiveis = await exigirLojas(this.db, u, unidade);
    const lojas = daEscolhida(visiveis, lerPelaPorta(ConsultaDoConsumoDto, consulta).loja);
    const tela = await this.dasLojas(u, lojas, agora);
    return { ...tela, lojas: visiveis.map(({ id, nome }) => ({ id, nome })) };
  }

  /** A mesma tela para quem lê sem abrir a aba (o Mister): `u` diz quem lê, e o que cada um pode ver sai daqui. */
  async dasLojas(u: Pick<AuthUser, 'tenantId' | 'categoria'>, lojas: readonly Loja[], agora: Date): Promise<TelaDoConsumo> {
    const { tenantId } = u;
    const presidente = ehPresidente(u);
    const hoje = dataNoFuso(agora);
    const ids = lojas.map((l) => l.id);
    const nome = new Map(lojas.map((l) => [l.id, l.nome]));
    const meses = [mesDe(hoje), mesAnterior(mesDe(hoje))];
    const lido = await noRetrato(this.db, async (ex) => ({
      ajuste: await lerAjuste(ex, tenantId),
      contas: await lerContas(ex, tenantId, ids, hoje, sqlQuemVe(u as AuthUser)),
      relogios: await lerRelogios(ex, tenantId, ids, agora),
      quedas: await lerQuedasDaInternet(ex, tenantId, ids, `${meses[1]}-01`, hoje),
      contratos: presidente ? await lerContratos(ex, tenantId, ids) : [],
      comServidor: await lojasComServidor(ex, tenantId, ids),
      aparelhos: await lerAparelhosQueimados(ex, tenantId, ids),
    }));
    const { ajuste } = lido;

    const base = {
      contas: await this.asContas(tenantId, lojas, lido.contas, { presidente, ajuste, hoje }),
      naoChegaram: await this.asQueFaltam(tenantId, lojas, agora),
      relogios: lojas.flatMap((l) => lido.relogios.filter((r) => r.unidadeId === l.id).map((r) => relogioNaTela(r, l.nome, agora))),
      internet: lojas.map((l) =>
        internetNaTela({
          unidadeId: l.id, loja: l.nome, temServidor: lido.comServidor.has(l.id), quedas: lido.quedas.filter((q) => q.unidadeId === l.id),
          contrato: lido.contratos.find((c) => c.unidadeId === l.id) ?? null, meses, presidente, somar: ajuste.somarQuedas, hoje,
        }),
      ),
      aparelhos: lido.aparelhos.map((a) => ({ ...a, loja: nome.get(a.unidadeId)! })),
    };
    const varias = lojas.length > 1;
    const vista = presidente ? ('presidente' as const) : ('gerente' as const);
    const leitor = leitorLigado();
    return {
      vista, hoje, leitorLigado: leitor, lojas: lojas.map(({ id, nome: n }) => ({ id, nome: n })), ...base,
      faixa: faixaDoConsumo({ leitorLigado: leitor, contas: base.contas, relogios: base.relogios }, varias),
      pede: pedeNoConsumo({ vista, ...base }, varias),
      horariosDaBranca: horariosDaBranca(),
      ajuste: presidente ? { consumoAcima: ajuste.consumoAcima, aguaSemanal: ajuste.aguaSemanal, somarQuedas: ajuste.somarQuedas } : null,
    };
  }

  /** A iluminação da rua escrita na conta de luz de um mês: o leitor não a separa, e sem ela o consumo e o reajuste não se separam. Nulo apaga. */
  async iluminacao(u: AuthUser, unidade: string | null, corpo: unknown, agora: Date = new Date()): Promise<{ loja: string; mes: string; centavos: number | null }> {
    exigirLigado();
    exigirPresidente(u);
    const d = lerPelaPorta(IluminacaoDto, corpo);
    const [loja] = daEscolhida(await exigirLojas(this.db, u, unidade), d.loja);
    const mes = `${d.mes}-01`;
    const conta = (await lerContas(this.db, u.tenantId, [loja.id], dataNoFuso(agora), sqlQuemVe(u), 'luz')).find((c) => c.mes === mes);
    if (!conta) throw naoAchei('Não achei a conta de luz deste mês.', 'CONTA_NAO_ENCONTRADA');
    // A bandeira e a iluminação saem de dentro da conta: as duas juntas não passam dela.
    if (d.centavos !== null && conta.centavos !== null && d.centavos + (conta.bandeiraCentavos ?? 0) > conta.centavos)
      throw recusa('A iluminação da rua não pode ser maior que a conta. Confira o valor.', 'VALOR_MAIOR_QUE_A_CONTA');
    const [mudou] = linhas(
      d.centavos === null
        ? await this.db.execute(sql`delete from lucro_iluminacao where unidade_id = ${loja.id}::uuid and mes = ${mes}::date and tenant_id = ${u.tenantId}::uuid returning mes`)
        : await this.db.execute(sql`
            insert into lucro_iluminacao as x (unidade_id, mes, tenant_id, centavos, quem_id, quem_nome)
            values (${loja.id}::uuid, ${mes}::date, ${u.tenantId}::uuid, ${d.centavos}, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
            on conflict (unidade_id, mes) do update set centavos = excluded.centavos, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, em = clock_timestamp()
              where x.centavos is distinct from excluded.centavos returning mes`),
    );
    // Leva valor em reais: a gerência também lê a trilha, e não recebe esta linha.
    if (mudou) await this.anotar(u, 'iluminacao_da_rua', loja, { mes: d.mes, de: conta.iluminacaoCentavos, para: d.centavos });
    return { loja: loja.id, mes: d.mes, centavos: d.centavos };
  }

  /** O contrato da internet da loja: quanto custa por mês e até quando vai a fidelidade. */
  async internet(u: AuthUser, unidade: string | null, corpo: unknown): Promise<{ loja: string; mensalCentavos: number | null; fidelidadeAte: string | null; versao: number }> {
    exigirLigado();
    exigirPresidente(u);
    const d = lerPelaPorta(InternetDto, corpo);
    if (d.fidelidadeAte !== null && !ehDia(d.fidelidadeAte)) throw recusa('Este dia não existe no calendário.', 'DIA_INVALIDO');
    const [loja] = daEscolhida(await exigirLojas(this.db, u, unidade), d.loja);
    const { versao, antes, mudou } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const [atual] = await lerContratos(tx, u.tenantId, [loja.id], true);
      const igual = !!atual && atual.mensalCentavos === d.mensalCentavos && atual.fidelidadeAte === d.fidelidadeAte;
      // O que já está gravado igual não se grava de novo: é a repetição do mesmo toque, ou quem abriu e não mudou nada.
      if (igual) return { versao: atual.versao, antes: atual, mudou: false };
      if ((atual?.versao ?? 0) !== d.versao) throw conflito('Alguém mudou estes dados enquanto você olhava. Confira como estão agora e tente de novo.', 'INTERNET_MUDOU');
      const [l] = linhas(
        await tx.execute(sql`
          insert into lucro_internet as x (unidade_id, tenant_id, mensal_centavos, fidelidade_ate, quem_id, quem_nome)
          values (${loja.id}::uuid, ${u.tenantId}::uuid, ${d.mensalCentavos}::integer, ${d.fidelidadeAte}::date, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
          on conflict (unidade_id) do update set mensal_centavos = excluded.mensal_centavos, fidelidade_ate = excluded.fidelidade_ate, versao = x.versao + 1,
                 quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = clock_timestamp() returning versao`),
      );
      return { versao: Number(l.versao), antes: atual ?? null, mudou: true };
    });
    if (mudou)
      await this.anotar(u, 'internet_da_loja', loja, {
        de: antes && { mensalCentavos: antes.mensalCentavos, fidelidadeAte: antes.fidelidadeAte }, para: { mensalCentavos: d.mensalCentavos, fidelidadeAte: d.fidelidadeAte },
      });
    return { loja: loja.id, mensalCentavos: d.mensalCentavos, fidelidadeAte: d.fidelidadeAte, versao };
  }

  // ───────────────────────────────────────────── as peças ──────────────────────────────────────────

  private anotar(u: AuthUser, acao: string, loja: Loja, detalhe: Record<string, unknown>): Promise<void> {
    return this.auditoria.registrar({ ...naAuditoria(u, `${SO_O_PRESIDENTE_LE}${acao}`, { loja: loja.nome, ...detalhe }, 'unidade', loja.id), unidadeId: loja.id });
  }

  private async asContas(tenantId: string, lojas: readonly Loja[], lidas: readonly ContaLida[], x: { presidente: boolean; ajuste: Ajuste; hoje: string }): Promise<ContaNaTela[]> {
    const saida: ContaNaTela[] = [];
    for (const l of lojas)
      for (const tipo of TIPOS) {
        const c = contaNaTela(lidas.filter((k) => k.unidadeId === l.id && k.tipo === tipo), { loja: l.nome, presidente: x.presidente, consumoAcima: x.ajuste.consumoAcima, hoje: x.hoje });
        if (!c) continue;
        // A venda só ao lado da conta que subiu: é ela que diz se o consumo subiu junto com o movimento.
        const venda = c.antes && x.presidente && c.conta.situacao === 'subiu' ? await mudancaDaVenda(this.db, tenantId, l.id, noFormatoDoLeitor(c.agora), noFormatoDoLeitor(c.antes)) : null;
        saida.push({ ...c.conta, vendaPct: venda });
      }
    return saida;
  }

  /** As contas de todo mês de luz, água, gás e internet que já deviam ter chegado. Sem Contas a pagar conferidas, ninguém sabe o dia de cada uma. */
  private async asQueFaltam(tenantId: string, lojas: readonly Loja[], agora: Date): Promise<ContaQueNaoChegou[]> {
    if (!this.contas || !contasConferidasLigada()) return [];
    const faltam = await this.contas.faltando(tenantId, lojas, agora);
    return faltam.filter((f) => DE_CONSUMO.includes(categoriaDe(f.nome))).map((f) => ({ unidadeId: f.lojaId, loja: f.loja, nome: f.nome, esperada: f.esperada }));
  }
}

const noFormatoDoLeitor = (c: ContaLida) => ({ tipo: c.tipo, mes: c.mes, dias: c.dias, de: c.de, ate: c.ate, consumo: c.consumo, medida: c.medida, valor: null });
